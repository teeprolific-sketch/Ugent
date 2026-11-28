import { CHAT_MODELS, DEFAULT_ROUTING, EFFORTS, PROMPT_EVAL_MAX_DROP, PROMPT_EVAL_PASS, PROMPT_LIMITS, ROUTING_LIMITS, uid } from '@ugent/core';
import { EVAL_CASES, evalGate, startEval } from '@/lib/evals';
import { and, desc, eq, inArray, isNotNull, lt, max } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/lib/db';
import { body, handle, HttpError, json } from '@/lib/http';
import { cleanRouting, currentRouting, invalidateChatConfig, livePrompt } from '@/lib/prompts';
import { audit, needReason, requireStaff } from '@/lib/staff';
import { DEFAULT_SYSTEM_PROMPT } from '@/lib/systemPrompt';

/** A version whose approval request expired goes back to being a draft. */
async function releaseExpired() {
  const R = schema.approvalRequests;
  const expired = await db.select({ id: R.id }).from(R).where(and(eq(R.type, 'publish_prompt'), eq(R.status, 'pending'), lt(R.expiresAt, new Date())));
  if (expired.length) await db.update(schema.promptVersions).set({ status: 'draft', approvalId: null }).where(and(eq(schema.promptVersions.status, 'pending'), inArray(schema.promptVersions.approvalId, expired.map((e) => e.id))));
}

/** The cloud system prompt (versions, which one is live) and how chat is routed. */
export const GET = handle(async (req: Request) => {
  await requireStaff(req, 'prompts.view');
  await releaseExpired();
  const P = schema.promptVersions;
  const [versions, live, routing, staff, history, evals] = await Promise.all([
    db.select().from(P).orderBy(desc(P.version)).limit(50),
    livePrompt(),
    currentRouting(),
    db.select({ id: schema.staffUsers.id, name: schema.staffUsers.name }).from(schema.staffUsers),
    db.select().from(schema.configVersions).where(eq(schema.configVersions.key, 'chat_routing')).orderBy(desc(schema.configVersions.version)).limit(10),
    db.select().from(schema.promptEvals).orderBy(desc(schema.promptEvals.startedAt)).limit(100),
  ]);
  // The latest test run per version.
  const latest: Record<number, typeof evals[number]> = {};
  for (const e of evals) if (!latest[e.promptVersion]) latest[e.promptVersion] = e;
  const nameOf = (id: string | null) => staff.find((s) => s.id === id)?.name ?? null;
  return json({
    live: { version: live.version, text: live.text },
    builtIn: { version: 0, text: DEFAULT_SYSTEM_PROMPT },
    versions: versions.map((v) => ({ ...v, createdByName: nameOf(v.createdBy) })),
    routing: { ...routing.routing, version: routing.version },
    routingHistory: history.map((h) => ({ version: h.version, value: cleanRouting(h.value), reason: h.reason, by: nameOf(h.createdBy), at: h.createdAt })),
    models: CHAT_MODELS, efforts: EFFORTS, limits: { prompt: PROMPT_LIMITS, routing: ROUTING_LIMITS }, defaults: DEFAULT_ROUTING,
    evals: Object.values(latest).map((e) => ({ ...e, runByName: nameOf(e.runBy) })),
    tests: { cases: EVAL_CASES.map((c) => ({ id: c.id, what: c.what, message: c.message, lang: c.lang ?? 'en' })), passMark: PROMPT_EVAL_PASS, maxDrop: PROMPT_EVAL_MAX_DROP },
  });
});

const Op = z.discriminatedUnion('op', [
  z.object({ op: z.literal('draft'), text: z.string().min(PROMPT_LIMITS.min).max(PROMPT_LIMITS.max), note: z.string().trim().min(5).max(200) }),
  z.object({ op: z.literal('request_publish'), id: z.string().max(60), reason: z.string().max(500) }),
  z.object({ op: z.literal('discard'), id: z.string().max(60), reason: z.string().max(500) }),
  z.object({ op: z.literal('rollback'), version: z.number().int().min(0), reason: z.string().max(500) }),
  z.object({ op: z.literal('test'), version: z.number().int().min(0) }),
  z.object({ op: z.literal('routing'), reason: z.string().max(500), routing: z.object({
    model: z.enum(CHAT_MODELS.map((m) => m.id) as [string, ...string[]]), effort: z.enum(EFFORTS),
    maxTokens: z.number().int().min(ROUTING_LIMITS.maxTokens[0]).max(ROUTING_LIMITS.maxTokens[1]),
    timeoutMs: z.number().int().min(ROUTING_LIMITS.timeoutMs[0]).max(ROUTING_LIMITS.timeoutMs[1]),
    cloudEnabled: z.boolean(),
  }).strict() }),
]);

export const POST = handle(async (req: Request) => {
  const staff = await requireStaff(req, 'prompts.edit');
  const input = await body(req, Op);
  await releaseExpired();
  const P = schema.promptVersions;

  if (input.op === 'draft') {
    const id = 'pv_' + uid();
    const version = await db.transaction(async (tx) => {
      const [{ n }] = await tx.select({ n: max(P.version) }).from(P);
      const v = (n ?? 0) + 1;
      await tx.insert(P).values({ id, version: v, text: input.text.trim(), note: input.note, createdBy: staff.id });
      await audit(tx, staff, { action: 'prompt.draft', targetType: 'prompt', targetId: `v${v}`, reason: input.note, after: { version: v, length: input.text.length } });
      return v;
    });
    // Every new draft is tested straight away against Ugent's test conversations.
    await startEval(version, input.text.trim(), staff.id);
    return json({ ok: true, id, version, message: `Draft v${version} saved. The automatic tests are running now; it can go for approval once they pass.` }, 201);
  }

  if (input.op === 'test') {
    const live = await livePrompt();
    const text = input.version === 0 ? DEFAULT_SYSTEM_PROMPT : input.version === live.version ? live.text
      : (await db.select().from(P).where(eq(P.version, input.version)).limit(1))[0]?.text;
    if (!text) throw new HttpError(404, 'No such prompt version.', 'not_found');
    const id = await startEval(input.version, text, staff.id);
    await db.transaction(async (tx) => { await audit(tx, staff, { action: 'prompt.test', targetType: 'prompt', targetId: `v${input.version}`, reason: 'Ran the automatic tests', after: { evalId: id } }); });
    return json({ ok: true, id, message: 'Tests started. They take about a minute.' }, 201);
  }

  if (input.op === 'request_publish' || input.op === 'discard') {
    const reason = needReason(input.reason);
    const [v] = await db.select().from(P).where(eq(P.id, input.id)).limit(1);
    if (!v) throw new HttpError(404, 'No such prompt version.', 'not_found');
    if (v.status !== 'draft') throw new HttpError(409, 'Only drafts can be sent for approval or discarded.', 'conflict');
    if (input.op === 'discard') {
      await db.transaction(async (tx) => {
        await tx.update(P).set({ status: 'rejected' }).where(eq(P.id, v.id));
        await audit(tx, staff, { action: 'prompt.discard', targetType: 'prompt', targetId: `v${v.version}`, reason });
      });
      return json({ ok: true, message: 'Draft discarded.' });
    }
    const gate = await evalGate(v.version, (await livePrompt()).version);
    if (!gate.ok) throw new HttpError(409, `Not yet: ${gate.message}`, 'tests_not_passed');
    const approvalId = 'ap_' + uid();
    await db.transaction(async (tx) => {
      await tx.insert(schema.approvalRequests).values({ id: approvalId, type: 'publish_prompt',
        payload: { promptId: v.id, version: v.version, tests: { score: gate.e?.score ?? null, passed: gate.e?.passed ?? 0, total: gate.e?.total ?? 0, status: gate.e?.status, liveScore: gate.liveScore ?? null } },
        summary: `Make system prompt v${v.version} live ("${v.note}"). Tests: ${gate.message}`, reason, requestedBy: staff.id, expiresAt: new Date(Date.now() + 48 * 3600000) });
      await tx.update(P).set({ status: 'pending', approvalId }).where(eq(P.id, v.id));
      await audit(tx, staff, { action: 'approval.request', targetType: 'prompt', targetId: `v${v.version}`, reason, after: { approvalId } });
    });
    return json({ ok: true, id: approvalId, message: 'Sent for approval. A Super Admin other than you must approve it within 48 hours.' }, 201);
  }

  if (input.op === 'rollback') {
    // Going back to a version that was live before is safe and fast in an incident, so it needs no second approval.
    const reason = needReason(input.reason);
    const live = await livePrompt();
    if (input.version === live.version) throw new HttpError(409, 'That version is already live.', 'conflict');
    if (input.version !== 0) {
      const [v] = await db.select().from(P).where(and(eq(P.version, input.version), isNotNull(P.publishedAt))).limit(1);
      if (!v) throw new HttpError(400, 'You can only roll back to a version that was live before.', 'invalid');
    }
    await db.transaction(async (tx) => {
      await tx.update(P).set({ status: 'retired' }).where(eq(P.status, 'live'));
      if (input.version !== 0) await tx.update(P).set({ status: 'live', publishedAt: new Date() }).where(eq(P.version, input.version));
      await audit(tx, staff, { action: 'prompt.rollback', targetType: 'prompt', targetId: `v${input.version}`, reason, before: { live: live.version }, after: { live: input.version } });
    });
    invalidateChatConfig();
    return json({ ok: true, message: `Rolled back to ${input.version === 0 ? 'the built-in prompt' : `v${input.version}`}. Chat uses it within a minute.` });
  }

  const reason = needReason(input.reason);
  const before = await currentRouting();
  const C = schema.configVersions;
  await db.transaction(async (tx) => {
    await tx.insert(C).values({ id: 'cv_' + uid(), key: 'chat_routing', version: before.version + 1, value: input.routing, createdBy: staff.id, reason });
    await audit(tx, staff, { action: 'config.chat_routing', targetType: 'config', targetId: 'chat_routing', reason, before: before.routing, after: input.routing });
  });
  invalidateChatConfig();
  return json({ ok: true, message: 'Routing saved as a new version. Chat uses it within a minute; the on-phone assistant still answers whenever the cloud can\'t.' });
});
