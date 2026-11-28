import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { db, schema } from '@/lib/db';
import { handle, json } from '@/lib/http';
import { since } from '@/lib/adminview';
import { requireStaff } from '@/lib/staff';

/** Errors grouped by type and place, newest first, with counts for the last 24 hours. No user content. */
export const GET = handle(async (req: Request) => {
  await requireStaff(req, 'errors.view');
  const q = new URL(req.url).searchParams;
  const G = schema.errorGroups, E = schema.errorEvents;
  const status = q.get('status');
  const [groups, recent, staff] = await Promise.all([
    db.select().from(G).where(and(status ? eq(G.status, status) : undefined, q.get('source') ? eq(G.source, q.get('source')!) : undefined)).orderBy(desc(G.lastSeen)).limit(100),
    db.select({ fp: E.fingerprint, n: sql<number>`count(*)::int`, fatal: sql<number>`count(*) filter (where ${E.fatal})::int` }).from(E).where(gte(E.at, since(1))).groupBy(E.fingerprint),
    db.select({ id: schema.staffUsers.id, name: schema.staffUsers.name }).from(schema.staffUsers),
  ]);
  const hourly = await db.select({ h: sql<string>`to_char(date_trunc('hour', ${E.at}), 'YYYY-MM-DD"T"HH24')`, n: sql<number>`count(*)::int` }).from(E).where(gte(E.at, since(1))).groupBy(sql`1`).orderBy(sql`1`);
  return json({
    groups: groups.map((g) => ({ ...g, last24h: recent.find((r) => r.fp === g.fingerprint)?.n ?? 0, fatal24h: recent.find((r) => r.fp === g.fingerprint)?.fatal ?? 0,
      isNew: Date.now() - g.firstSeen.getTime() < 86400000, resolvedByName: staff.find((s) => s.id === g.resolvedBy)?.name ?? null })),
    hourly,
  });
});
