import { DEFAULT_RETENTION, RETENTION_INFO, RETENTION_LIMITS, uid } from '@ugent/core';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/lib/db';
import { body, handle, json } from '@/lib/http';
import { cleanPolicy, currentPolicy, runRetention } from '@/lib/retention';
import { audit, needReason, requireStaff } from '@/lib/staff';

/** How long data is kept, and the clean-up runs. */
export const GET = handle(async (req: Request) => {
  await requireStaff(req, 'retention.view');
  const [{ policy, version }, runs] = await Promise.all([
    currentPolicy(),
    db.select().from(schema.jobRuns).where(eq(schema.jobRuns.job, 'retention')).orderBy(desc(schema.jobRuns.startedAt)).limit(10),
  ]);
  return json({ policy, version, defaults: DEFAULT_RETENTION, limits: RETENTION_LIMITS, info: RETENTION_INFO, runs, scheduled: !!process.env.CRON_SECRET });
});

const Policy = z.object(Object.fromEntries(Object.entries(RETENTION_LIMITS).map(([k, [lo, hi]]) => [k, z.number().int().min(lo).max(hi)]))).strict();

export const POST = handle(async (req: Request) => {
  const staff = await requireStaff(req, 'retention.configure');
  const input = await body(req, z.discriminatedUnion('op', [
    z.object({ op: z.literal('set'), policy: Policy, reason: z.string().max(500) }),
    z.object({ op: z.literal('run'), reason: z.string().max(500) }),
  ]));
  const reason = needReason(input.reason);
  if (input.op === 'run') {
    const run = await runRetention(`console:${staff.id}`);
    await db.transaction(async (tx) => { await audit(tx, staff, { action: 'retention.run', targetType: 'job', targetId: run.id, reason, after: run.result }); });
    const removed = Object.entries(run.result).filter(([k]) => k !== 'failed').reduce((a, [, n]) => a + n, 0);
    return json({ ok: run.ok, result: run.result, message: run.ok ? `Clean-up finished: ${removed} old record${removed === 1 ? '' : 's'} removed or cleared.` : 'The clean-up failed. See Errors.' });
  }
  const before = await currentPolicy();
  const next = cleanPolicy(input.policy);
  await db.transaction(async (tx) => {
    await tx.insert(schema.configVersions).values({ id: 'cv_' + uid(), key: 'retention', version: before.version + 1, value: next, createdBy: staff.id, reason });
    await audit(tx, staff, { action: 'config.retention', targetType: 'config', targetId: 'retention', reason, before: before.policy, after: next });
  });
  return json({ ok: true, message: 'Saved as a new version. The next clean-up uses it.' });
});
