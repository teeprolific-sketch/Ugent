/* Alerts that page someone. Every 5 minutes (POST /api/cron/alerts) the rules below are checked; a rule that trips
 * fires one alert (repeat checks update it instead of sending again), and the alert resolves itself when the condition
 * clears. Delivery: PagerDuty Events v2 for alerts that page, a chat webhook (Slack or Teams "incoming webhook") and
 * email for all. Alert texts carry counts and places only, never user data. */
import type { AlertRuleConfig, AlertRuleKey } from '@ugent/core';
import { ALERT_RULES, DEFAULT_ALERT_RULES, uid } from '@ugent/core';
import { and, count, desc, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import { db, schema } from './db';

const env = (k: string) => process.env[k] || '';
export const alertChannels = () => ({
  pagerduty: !!env('ALERT_PAGERDUTY_ROUTING_KEY'),
  webhook: !!env('ALERT_WEBHOOK_URL'),
  email: !!(env('ALERT_EMAIL_TO') && env('POSTMARK_SERVER_TOKEN') && env('SUPPORT_EMAIL_FROM')),
});

export function cleanRules(v: unknown): Record<AlertRuleKey, AlertRuleConfig> {
  const saved = (v && typeof v === 'object' ? v : {}) as Partial<Record<AlertRuleKey, Partial<AlertRuleConfig>>>;
  const out = {} as Record<AlertRuleKey, AlertRuleConfig>;
  for (const r of ALERT_RULES) {
    const d = DEFAULT_ALERT_RULES[r.key], s = saved[r.key] ?? {};
    const num = (x: unknown, lo: number, hi: number, def: number) => (typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi ? x : def);
    out[r.key] = { on: typeof s.on === 'boolean' ? s.on : d.on, page: typeof s.page === 'boolean' ? s.page : d.page,
      threshold: num(s.threshold, 0, 10000, d.threshold), minVolume: num(s.minVolume, 0, 100000, d.minVolume) };
  }
  return out;
}

export async function currentRules() {
  const [row] = await db.select().from(schema.configVersions).where(eq(schema.configVersions.key, 'alert_rules')).orderBy(desc(schema.configVersions.version)).limit(1);
  return { rules: cleanRules(row?.value), version: row?.version ?? 0 };
}

type Alert = typeof schema.alerts.$inferSelect;
const consoleLink = () => (env('ADMIN_CONSOLE_URL') ? `${env('ADMIN_CONSOLE_URL').replace(/\/$/, '')}/#alerts` : '');

/** Sends to every configured channel. Returns what happened per channel; never throws. */
export async function notify(a: Pick<Alert, 'rule' | 'key' | 'title' | 'detail' | 'page'>, action: 'trigger' | 'resolve' | 'acknowledge') {
  const result: Record<string, string> = {};
  const ch = alertChannels();
  const send = async (name: string, url: string, init: RequestInit) => {
    try { const res = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) }); result[name] = res.ok ? 'sent' : `failed (${res.status})`; }
    catch { result[name] = 'failed (unreachable)'; }
  };
  const word = action === 'trigger' ? 'FIRING' : action === 'resolve' ? 'RESOLVED' : 'ACKNOWLEDGED';
  if (ch.pagerduty && (a.page || action !== 'trigger')) {
    await send('pagerduty', `${env('PAGERDUTY_API_BASE') || 'https://events.pagerduty.com'}/v2/enqueue`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ routing_key: env('ALERT_PAGERDUTY_ROUTING_KEY'), event_action: action, dedup_key: `ugent:${a.rule}:${a.key}`,
        ...(action === 'trigger' ? { payload: { summary: `Ugent: ${a.title}`, source: 'ugent-api', severity: a.page ? 'critical' : 'warning', custom_details: { detail: a.detail, console: consoleLink() } } } : {}) }),
    });
  }
  if (ch.webhook && action !== 'acknowledge') {
    const link = consoleLink();
    await send('webhook', env('ALERT_WEBHOOK_URL'), { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: `[Ugent] ${word}: ${a.title}. ${a.detail}${link ? ` Open: ${link}` : ''}` }) });
  }
  if (ch.email && action === 'trigger') {
    await send('email', `${env('POSTMARK_API_BASE') || 'https://api.postmarkapp.com'}/email`, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'x-postmark-server-token': env('POSTMARK_SERVER_TOKEN') },
      body: JSON.stringify({ From: env('SUPPORT_EMAIL_FROM'), To: env('ALERT_EMAIL_TO'), Subject: `[Ugent ${a.page ? 'PAGE' : 'alert'}] ${a.title}`,
        TextBody: `${a.detail}\n\n${consoleLink()}`, MessageStream: 'outbound' }),
    });
  }
  return result;
}

const minutesAgo = (m: number) => new Date(Date.now() - m * 60000);

/** Checks every rule once. Returns what fired, updated and resolved (counts and titles only). */
export async function evaluateAlerts(trigger: string) {
  const { rules } = await currentRules();
  const firing: { rule: AlertRuleKey; key: string; title: string; detail: string }[] = [];
  const E = schema.errorEvents, G = schema.errorGroups;

  if (rules.error_spike.on) {
    const [[now], [day]] = await Promise.all([
      db.select({ n: count() }).from(E).where(gte(E.at, minutesAgo(15))),
      db.select({ n: count() }).from(E).where(and(gte(E.at, minutesAgo(24 * 60)), lt(E.at, minutesAgo(15)))),
    ]);
    const normal = day.n / 95; // 15-minute windows in the rest of the day
    if (now.n >= Math.max(1, rules.error_spike.minVolume) && now.n >= rules.error_spike.threshold * Math.max(normal, 1)) {
      const [top] = await db.select({ name: G.name, place: G.place, n: count() }).from(E).innerJoin(G, eq(G.fingerprint, E.fingerprint))
        .where(gte(E.at, minutesAgo(15))).groupBy(G.name, G.place).orderBy(desc(count())).limit(1);
      firing.push({ rule: 'error_spike', key: '', title: `Error spike: ${now.n} errors in 15 minutes`,
        detail: `Normal is about ${Math.round(normal)} per 15 minutes.${top ? ` Most common: ${top.name} at ${top.place} (${top.n}).` : ''}` });
    }
  }
  if (rules.app_crash.on) {
    const rows = await db.select({ fp: G.fingerprint, name: G.name, place: G.place, n: count() }).from(E).innerJoin(G, eq(G.fingerprint, E.fingerprint))
      .where(and(eq(G.source, 'app'), eq(E.fatal, true), gte(G.firstSeen, minutesAgo(24 * 60)), gte(E.at, minutesAgo(60)), eq(G.status, 'open')))
      .groupBy(G.fingerprint, G.name, G.place);
    for (const r of rows) if (r.n >= Math.max(1, rules.app_crash.threshold)) {
      firing.push({ rule: 'app_crash', key: r.fp, title: `New app crash: ${r.name} on ${r.place}`, detail: `${r.n} crash reports in the last hour. It first appeared in the last day.` });
    }
  }
  if (rules.action_failures.on) {
    const A = schema.actionEvents;
    const rows = await db.select({ status: A.status, n: count() }).from(A).where(gte(A.at, minutesAgo(60))).groupBy(A.status);
    const failed = rows.find((r) => r.status === 'failed')?.n ?? 0, done = rows.find((r) => r.status === 'executed')?.n ?? 0;
    const pct = done + failed ? (failed / (done + failed)) * 100 : 0;
    if (done + failed >= rules.action_failures.minVolume && pct >= rules.action_failures.threshold) {
      firing.push({ rule: 'action_failures', key: '', title: `${Math.round(pct)}% of actions failing`, detail: `${failed} of ${done + failed} actions failed in the last hour.` });
    }
  }
  if (rules.cloud_fallback.on) {
    const U = schema.usageRecords;
    const [r] = await db.select({ total: count(), fell: sql<number>`count(*) filter (where ${U.fallback})::int` }).from(U).where(and(gte(U.at, minutesAgo(60)), eq(U.taskType, 'chat')));
    const pct = r.total ? (r.fell / r.total) * 100 : 0;
    if (r.total >= rules.cloud_fallback.minVolume && pct >= rules.cloud_fallback.threshold) {
      firing.push({ rule: 'cloud_fallback', key: '', title: `Cloud AI failing for ${Math.round(pct)}% of chats`, detail: `${r.fell} of ${r.total} cloud chats in the last hour fell back to the on-phone assistant.` });
    }
  }
  if (rules.sev1_incident.on) {
    const open = await db.select().from(schema.incidents).where(and(eq(schema.incidents.severity, 'SEV-1'), isNull(schema.incidents.resolvedAt)));
    for (const i of open) firing.push({ rule: 'sev1_incident', key: i.id, title: `${i.id} (SEV-1): ${i.title}`.slice(0, 200), detail: `Opened ${i.startedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC. Affects: ${i.components || 'not stated'}.` });
  }
  if (rules.cleanup_missed.on && env('CRON_SECRET')) {
    const [last] = await db.select().from(schema.jobRuns).where(eq(schema.jobRuns.job, 'retention')).orderBy(desc(schema.jobRuns.startedAt)).limit(1);
    if (!last || !last.ok || Date.now() - last.startedAt.getTime() > 48 * 3600000) {
      firing.push({ rule: 'cleanup_missed', key: '', title: 'The daily data clean-up is not running', detail: !last ? 'It has never run.' : !last.ok ? 'The last run failed.' : 'It has not run for two days.' });
    }
  }

  const A = schema.alerts;
  const open = await db.select().from(A).where(eq(A.status, 'firing'));
  const summary = { fired: [] as string[], updated: 0, resolved: [] as string[] };
  for (const f of firing) {
    const existing = open.find((a) => a.rule === f.rule && a.key === f.key);
    if (existing) {
      await db.update(A).set({ lastAt: new Date(), detail: f.detail, title: f.title }).where(eq(A.id, existing.id));
      summary.updated++;
      continue;
    }
    const row = { id: 'al_' + uid(), rule: f.rule, key: f.key, title: f.title, detail: f.detail, page: rules[f.rule].page };
    const notified = await notify(row, 'trigger');
    await db.insert(A).values({ ...row, notified });
    summary.fired.push(f.title);
  }
  for (const a of open) {
    if (a.rule === 'test' || firing.some((f) => f.rule === a.rule && f.key === a.key)) continue;
    if (!rules[a.rule as AlertRuleKey]) continue;
    const notified = await notify(a, 'resolve');
    await db.update(A).set({ status: 'resolved', resolvedAt: new Date(), notified: { ...(a.notified as object), resolved: notified } }).where(eq(A.id, a.id));
    summary.resolved.push(a.title);
  }
  await db.insert(schema.jobRuns).values({ id: 'jr_' + uid(), job: 'alerts', trigger, ok: true, result: { fired: summary.fired.length, updated: summary.updated, resolved: summary.resolved.length }, startedAt: new Date() });
  return summary;
}
