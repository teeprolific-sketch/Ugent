/* The daily clean-up. Keeps detailed records only as long as the retention policy says, after rolling them up
 * into daily totals, and removes support conversations and shared content after a ticket has been closed a while.
 * Runs from POST /api/cron/retention (a scheduler) or "Run now" in the console. Records counts only. */
import type { RetentionPolicy } from '@ugent/core';
import { DEFAULT_RETENTION, RETENTION_LIMITS, uid } from '@ugent/core';
import { and, desc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { db, schema } from './db';

export function cleanPolicy(v: unknown): RetentionPolicy {
  const p = { ...DEFAULT_RETENTION, ...(v && typeof v === 'object' ? v : {}) } as RetentionPolicy;
  const out = { ...DEFAULT_RETENTION };
  for (const k of Object.keys(RETENTION_LIMITS) as (keyof RetentionPolicy)[]) {
    const [lo, hi] = RETENTION_LIMITS[k];
    const n = Number(p[k]);
    out[k] = Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : DEFAULT_RETENTION[k];
  }
  return out;
}

export async function currentPolicy() {
  const [row] = await db.select().from(schema.configVersions).where(eq(schema.configVersions.key, 'retention')).orderBy(desc(schema.configVersions.version)).limit(1);
  return { policy: cleanPolicy(row?.value), version: row?.version ?? 0 };
}

const daysAgo = (d: number) => new Date(Date.now() - d * 86400000);
const day = (col: unknown) => sql<string>`to_char(${col}, 'YYYY-MM-DD')`;

export async function runRetention(trigger: string) {
  const startedAt = new Date();
  const { policy } = await currentPolicy();
  const result: Record<string, number> = {};
  let ok = true;
  try {
    // 1. Agent activity: add older rows to the daily totals, then delete them.
    const A = schema.actionEvents, AD = schema.actionDaily;
    const aCut = daysAgo(policy.actionEventsDays);
    await db.transaction(async (tx) => {
      const rows = await tx.select({ day: day(A.at), actionType: A.actionType, status: A.status, n: sql<number>`count(*)::int` }).from(A).where(lt(A.at, aCut)).groupBy(day(A.at), A.actionType, A.status);
      for (const r of rows) {
        await tx.insert(AD).values({ day: r.day, actionType: r.actionType, status: r.status, count: r.n })
          .onConflictDoUpdate({ target: [AD.day, AD.actionType, AD.status], set: { count: sql`${AD.count} + ${r.n}` } });
      }
      result.actionEvents = (await tx.delete(A).where(lt(A.at, aCut)).returning({ id: A.id })).length;
    });

    // 2. AI usage: same, per day and model.
    const U = schema.usageRecords, UD = schema.usageDaily;
    const uCut = daysAgo(policy.usageRecordsDays);
    await db.transaction(async (tx) => {
      const rows = await tx.select({ day: day(U.at), model: U.model, requests: sql<number>`count(*)::int`, tin: sql<number>`sum(${U.tokensIn})::bigint`, tout: sql<number>`sum(${U.tokensOut})::bigint`,
        cost: sql<number | null>`sum(${U.costUsdMicro})::bigint`, users: sql<number>`count(distinct ${U.userId})::int` }).from(U).where(lt(U.at, uCut)).groupBy(day(U.at), U.model);
      for (const r of rows) {
        await tx.insert(UD).values({ day: r.day, model: r.model, requests: r.requests, tokensIn: Number(r.tin), tokensOut: Number(r.tout), costUsdMicro: r.cost == null ? null : Number(r.cost), users: r.users })
          .onConflictDoUpdate({ target: [UD.day, UD.model], set: { requests: sql`${UD.requests} + ${r.requests}`, tokensIn: sql`${UD.tokensIn} + ${Number(r.tin)}`, tokensOut: sql`${UD.tokensOut} + ${Number(r.tout)}`,
            costUsdMicro: sql`coalesce(${UD.costUsdMicro}, 0) + ${r.cost == null ? 0 : Number(r.cost)}` } });
      }
      result.usageRecords = (await tx.delete(U).where(lt(U.at, uCut)).returning({ id: U.id })).length;
    });

    // 2b. Product analytics: daily totals per event and value, then delete the per-person rows.
    const E = schema.appEvents, ED = schema.appEventDaily;
    const eCut = daysAgo(policy.appEventsDays).toISOString().slice(0, 10);
    await db.transaction(async (tx) => {
      const rows = await tx.select({ day: E.day, name: E.name, value: E.value, n: sql<number>`count(distinct ${E.userId})::int` }).from(E).where(lt(E.day, eCut)).groupBy(E.day, E.name, E.value);
      for (const r of rows) {
        await tx.insert(ED).values({ day: r.day, name: r.name, value: r.value, users: r.n }).onConflictDoUpdate({ target: [ED.day, ED.name, ED.value], set: { users: sql`${ED.users} + ${r.n}` } });
      }
      result.appEvents = (await tx.delete(E).where(lt(E.day, eCut)).returning({ d: E.day })).length;
    });
    result.jobRuns = (await db.delete(schema.jobRuns).where(lt(schema.jobRuns.startedAt, daysAgo(30))).returning({ id: schema.jobRuns.id })).length;

    // 3. WhatsApp Business customer messages, error events, ended staff sessions.
    result.waInbox = (await db.delete(schema.waInbox).where(lt(schema.waInbox.at, daysAgo(policy.waInboxDays))).returning({ id: schema.waInbox.id })).length;
    result.errorEvents = (await db.delete(schema.errorEvents).where(lt(schema.errorEvents.at, daysAgo(policy.errorEventsDays))).returning({ id: schema.errorEvents.id })).length;
    const S = schema.staffSessions;
    result.staffSessions = (await db.delete(S).where(lt(S.expiresAt, daysAgo(policy.sessionsDays))).returning({ id: S.id })).length;

    // 4. Support: closed a while ago → remove the conversation text and anything shared; keep the ticket row for counts.
    const T = schema.supportRequests;
    const old = await db.select({ id: T.id }).from(T).where(and(eq(T.status, 'closed'), isNotNull(T.closedAt), lt(T.closedAt, daysAgo(policy.closedTicketDays)), isNull(T.purgedAt)));
    const ids = old.map((t) => t.id);
    result.ticketsCleared = ids.length;
    result.sharedContent = 0;
    if (ids.length) {
      await db.transaction(async (tx) => {
        await tx.delete(schema.ticketMessages).where(inArray(schema.ticketMessages.ticketId, ids));
        result.sharedContent = (await tx.delete(schema.sharedContent).where(inArray(schema.sharedContent.ticketId, ids)).returning({ id: schema.sharedContent.id })).length;
        await tx.update(T).set({ message: '(removed after the ticket closed)', contact: null, purgedAt: new Date() }).where(inArray(T.id, ids));
      });
    }
    // Shared content on tickets that never close is removed after 90 days anyway.
    result.sharedContent += (await db.delete(schema.sharedContent).where(lt(schema.sharedContent.createdAt, daysAgo(90))).returning({ id: schema.sharedContent.id })).length;

    // 5. Emergency access grants and the audit log (the database only allows deleting entries past the minimum of 7 years).
    result.accessGrants = (await db.delete(schema.accessGrants).where(lt(schema.accessGrants.expiresAt, daysAgo(400))).returning({ id: schema.accessGrants.id })).length;
    result.auditLog = (await db.delete(schema.auditLog).where(lt(schema.auditLog.at, daysAgo(policy.auditYears * 365 + 2))).returning({ id: schema.auditLog.id })).length;
  } catch (e) {
    ok = false;
    result.failed = 1;
    const { logError } = await import('./http');
    logError('retention', e, 'job retention');
  }
  const run = { id: 'jr_' + uid(), job: 'retention', trigger, ok, result, startedAt };
  await db.insert(schema.jobRuns).values(run);
  return run;
}
