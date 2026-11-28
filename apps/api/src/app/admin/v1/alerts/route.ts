import { ALERT_RULES, uid } from '@ugent/core';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { alertChannels, cleanRules, currentRules, evaluateAlerts, notify } from '@/lib/alerts';
import { db, schema } from '@/lib/db';
import { body, handle, json } from '@/lib/http';
import { audit, needReason, requireStaff } from '@/lib/staff';

/** Firing and recent alerts, the rules and where alerts are sent. */
export const GET = handle(async (req: Request) => {
  await requireStaff(req, 'alerts.view');
  const [recent, { rules, version }, [lastCheck], staff] = await Promise.all([
    db.select().from(schema.alerts).orderBy(desc(schema.alerts.firstAt)).limit(50),
    currentRules(),
    db.select().from(schema.jobRuns).where(eq(schema.jobRuns.job, 'alerts')).orderBy(desc(schema.jobRuns.startedAt)).limit(1),
    db.select({ id: schema.staffUsers.id, name: schema.staffUsers.name }).from(schema.staffUsers),
  ]);
  return json({ alerts: recent.map((a) => ({ ...a, ackByName: staff.find((s) => s.id === a.ackBy)?.name ?? null })), rules, version, info: ALERT_RULES,
    channels: alertChannels(), lastCheck: lastCheck?.startedAt ?? null, scheduled: !!process.env.CRON_SECRET });
});

const Rule = z.object({ on: z.boolean(), threshold: z.number().min(0).max(10000), minVolume: z.number().int().min(0).max(100000), page: z.boolean() }).strict();

export const POST = handle(async (req: Request) => {
  const staff = await requireStaff(req, 'alerts.manage');
  const input = await body(req, z.discriminatedUnion('op', [
    z.object({ op: z.literal('rules'), rules: z.partialRecord(z.enum(ALERT_RULES.map((r) => r.key) as [string, ...string[]]), Rule), reason: z.string().max(500) }),
    z.object({ op: z.literal('test'), reason: z.string().max(500) }),
    z.object({ op: z.literal('check'), reason: z.string().max(500) }),
  ]));
  const reason = needReason(input.reason);
  if (input.op === 'test') {
    const a = { rule: 'test', key: uid(), title: 'Test alert from the Ugent admin console', detail: `Sent by ${staff.name} to check alerts reach the on-call person. No action needed.`, page: true };
    const notified = await notify(a, 'trigger');
    await notify(a, 'resolve');
    await db.transaction(async (tx) => {
      await tx.insert(schema.alerts).values({ id: 'al_' + uid(), ...a, status: 'resolved', resolvedAt: new Date(), notified });
      await audit(tx, staff, { action: 'alerts.test', targetType: 'alerts', targetId: 'test', reason, after: notified });
    });
    const sent = Object.entries(notified);
    return json({ ok: sent.length > 0 && sent.every(([, v]) => v === 'sent'), notified,
      message: sent.length ? sent.map(([k, v]) => `${k === 'pagerduty' ? 'PagerDuty' : k === 'webhook' ? 'Chat' : 'Email'}: ${v}`).join(', ') : 'No alert channel is set up yet, so nothing was sent.' });
  }
  if (input.op === 'check') {
    const r = await evaluateAlerts(`console:${staff.id}`);
    await db.transaction(async (tx) => { await audit(tx, staff, { action: 'alerts.check', targetType: 'alerts', targetId: 'all', reason, after: { fired: r.fired.length, resolved: r.resolved.length } }); });
    return json({ ok: true, ...r, message: `Checked. ${r.fired.length} new, ${r.updated} still firing, ${r.resolved.length} resolved.` });
  }
  const before = await currentRules();
  const next = cleanRules({ ...before.rules, ...input.rules });
  await db.transaction(async (tx) => {
    await tx.insert(schema.configVersions).values({ id: 'cv_' + uid(), key: 'alert_rules', version: before.version + 1, value: next, createdBy: staff.id, reason });
    await audit(tx, staff, { action: 'config.alert_rules', targetType: 'config', targetId: 'alert_rules', reason, before: before.rules, after: next });
  });
  return json({ ok: true, message: 'Saved as a new version. The next check (within 5 minutes) uses it.' });
});
