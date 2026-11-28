/* Product analytics from content-free app events (one row per person, event and day) plus account and activity data.
 * Aggregates only: no screen shows an individual, and any group smaller than MIN_GROUP is hidden. */
import { FEATURES, ONBOARDING_STEPS } from '@ugent/core';
import { and, count, eq, gte, sql } from 'drizzle-orm';
import { db, schema } from './db';

export const MIN_GROUP = 5;
const dayStr = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (n: number) => dayStr(new Date(Date.now() - n * 86400000));

/** Hides small numbers so no one can be singled out. */
const safe = (n: number) => (n > 0 && n < MIN_GROUP ? null : n);

export async function analyticsDashboard() {
  const E = schema.appEvents, U = schema.users;
  const from30 = daysAgo(29), from7 = daysAgo(6), today = dayStr(new Date());

  const [daily, [wau], [mau], funnel, features, upgrades, plans, cohortUsers] = await Promise.all([
    db.select({ day: E.day, n: sql<number>`count(distinct ${E.userId})::int` }).from(E).where(and(eq(E.name, 'app_open'), gte(E.day, from30))).groupBy(E.day).orderBy(E.day),
    db.select({ n: sql<number>`count(distinct ${E.userId})::int` }).from(E).where(and(eq(E.name, 'app_open'), gte(E.day, from7))),
    db.select({ n: sql<number>`count(distinct ${E.userId})::int` }).from(E).where(and(eq(E.name, 'app_open'), gte(E.day, from30))),
    db.select({ step: E.value, n: sql<number>`count(distinct ${E.userId})::int` }).from(E).where(and(eq(E.name, 'onboarding_step'), gte(E.day, from30))).groupBy(E.value),
    db.select({ feature: E.value, n: sql<number>`count(distinct ${E.userId})::int` }).from(E).where(and(eq(E.name, 'feature_used'), gte(E.day, from7))).groupBy(E.value),
    db.select({ plan: E.value, n: sql<number>`count(distinct ${E.userId})::int` }).from(E).where(and(eq(E.name, 'upgrade_started'), gte(E.day, from30))).groupBy(E.value),
    db.select({ plan: U.plan, n: count() }).from(U).groupBy(U.plan),
    // Weekly signup cohorts (last 8 weeks) and the weeks after signup in which they opened the app.
    db.execute(sql`
      with c as (select id, date_trunc('week', created_at) as wk from users where created_at >= date_trunc('week', now()) - interval '7 weeks'),
      o as (select distinct e.user_id, floor(extract(epoch from (e.day::date - c.wk::date) * interval '1 day') / 604800)::int as w
            from app_events e join c on c.id = e.user_id where e.name = 'app_open')
      select to_char(c.wk, 'YYYY-MM-DD') as week, count(distinct c.id)::int as size,
        count(distinct o.user_id) filter (where o.w = 1)::int as w1, count(distinct o.user_id) filter (where o.w = 2)::int as w2,
        count(distinct o.user_id) filter (where o.w = 3)::int as w3, count(distinct o.user_id) filter (where o.w = 4)::int as w4
      from c left join o on o.user_id = c.id group by c.wk order by c.wk`),
  ]);

  // DAU: today's number, and a 30-day series with gaps filled.
  const series = Array.from({ length: 30 }, (_, i) => { const d = daysAgo(29 - i); return { day: d, users: daily.find((x) => x.day === d)?.n ?? 0 }; });
  const dauToday = series[series.length - 1].users;
  const avgDau = series.slice(-7).reduce((a, x) => a + x.users, 0) / 7;

  // The "aha" moment: new people (signed up 7 to 37 days ago) whose day Ugent rescheduled for them within their first week.
  const aha = await db.execute(sql`
    select count(*)::int as cohort, count(*) filter (where exists (
      select 1 from action_events a where a.user_id = u.id and a.action_type = 'reschedule' and a.status = 'executed' and a.at < u.created_at + interval '7 days'))::int as reached
    from users u where u.created_at between now() - interval '37 days' and now() - interval '7 days'`);
  const ahaRow = (aha as unknown as { cohort: number; reached: number }[])[0] ?? { cohort: 0, reached: 0 };

  const cohorts = (cohortUsers as unknown as { week: string; size: number; w1: number; w2: number; w3: number; w4: number }[]).map((c) => {
    const weeksOld = Math.floor((Date.now() - Date.parse(c.week)) / 604800000);
    const pct = (n: number, w: number) => (c.size < MIN_GROUP ? null : w > weeksOld - 1 ? undefined : Math.round((n / c.size) * 100));
    return { week: c.week, size: safe(c.size), w1: pct(c.w1, 1), w2: pct(c.w2, 2), w3: pct(c.w3, 3), w4: pct(c.w4, 4) };
  });

  return {
    asOf: today,
    active: { today: safe(dauToday), avgDaily7: safe(Math.round(avgDau)), weekly: safe(wau.n), monthly: safe(mau.n), stickiness: mau.n >= MIN_GROUP ? Math.round((avgDau / mau.n) * 100) : null },
    daily: series.map((d) => ({ day: d.day, users: safe(d.users) })),
    onboarding: ONBOARDING_STEPS.map((step) => ({ step, users: safe(funnel.find((f) => f.step === step)?.n ?? 0) })),
    features: FEATURES.map((f) => { const n = features.find((x) => x.feature === f)?.n ?? 0; return { feature: f, users: safe(n), share: wau.n >= MIN_GROUP && n >= MIN_GROUP ? Math.round((n / wau.n) * 100) : null }; })
      .sort((a, b) => (b.users ?? 0) - (a.users ?? 0)),
    plans: Object.fromEntries(plans.map((p) => [p.plan, safe(p.n)])),
    upgradesStarted: { pro: safe(upgrades.find((u) => u.plan === 'pro')?.n ?? 0), team: safe(upgrades.find((u) => u.plan === 'team')?.n ?? 0) },
    aha: { cohort: safe(ahaRow.cohort), reached: ahaRow.cohort >= MIN_GROUP ? Math.round((ahaRow.reached / ahaRow.cohort) * 100) : null,
      definition: 'New people whose day Ugent rescheduled for them (and they kept it) in their first week.' },
    cohorts, minGroup: MIN_GROUP,
  };
}
