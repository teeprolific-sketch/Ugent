import { maskPhone, redactText } from '@ugent/core';
import { and, asc, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { decrypt } from '@/lib/crypto';
import { db, schema } from '@/lib/db';
import { body, handle, HttpError, json } from '@/lib/http';
import { audit, requireStaff, type StaffContext } from '@/lib/staff';

async function grantFor(staff: StaffContext, id: string) {
  const G = schema.accessGrants;
  const [g] = await db.select().from(G).where(and(eq(G.id, id), eq(G.staffId, staff.id), gte(G.expiresAt, new Date()), isNull(G.revokedAt))).limit(1);
  if (!g) throw new HttpError(403, 'This emergency access has ended or was not granted to you.', 'no_grant');
  return g;
}

/** Everything the server holds about the user, for the staff member the grant was approved for. Each opening is audited.
 *  Codes, card and account numbers are still removed. */
export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const staff = await requireStaff(req, 'emergency.request');
  const g = await grantFor(staff, (await ctx.params).id);
  const [[u], tasks, events, conns, wa, tickets, shared] = await Promise.all([
    db.select().from(schema.users).where(eq(schema.users.id, g.userId)).limit(1),
    db.select({ title: schema.tasks.title, date: schema.tasks.date, done: schema.tasks.done }).from(schema.tasks).where(eq(schema.tasks.ownerId, g.userId)).orderBy(desc(schema.tasks.date)).limit(100),
    db.select({ title: schema.events.title, date: schema.events.date, start: schema.events.start, location: schema.events.location }).from(schema.events).where(eq(schema.events.ownerId, g.userId)).orderBy(desc(schema.events.date)).limit(100),
    db.select({ provider: schema.connections.provider, since: schema.connections.createdAt }).from(schema.connections).where(eq(schema.connections.userId, g.userId)),
    db.select({ from: schema.waInbox.from, text: schema.waInbox.text, at: schema.waInbox.at }).from(schema.waInbox).where(eq(schema.waInbox.userId, g.userId)).orderBy(desc(schema.waInbox.at)).limit(50),
    db.select().from(schema.supportRequests).where(eq(schema.supportRequests.userId, g.userId)).orderBy(desc(schema.supportRequests.createdAt)).limit(20),
    db.select().from(schema.sharedContent).where(eq(schema.sharedContent.userId, g.userId)),
  ]);
  const msgs = tickets.length ? await db.select().from(schema.ticketMessages).where(inArray(schema.ticketMessages.ticketId, tickets.map((t) => t.id))).orderBy(asc(schema.ticketMessages.createdAt)) : [];
  const clean = (s: string) => redactText(s, []);
  await db.transaction(async (tx) => { await audit(tx, staff, { action: 'emergency.view', targetType: 'user', targetId: g.userId, reason: g.reason, after: { grantId: g.id } }); });
  return json({
    grant: { id: g.id, expiresAt: g.expiresAt },
    user: u ? { id: u.id, name: u.name, plan: u.plan, status: u.status, lang: u.lang, platform: u.platform, createdAt: u.createdAt, lastSeenAt: u.lastSeenAt } : null,
    tasks: tasks.map((t) => ({ ...t, title: clean(t.title) })), events: events.map((e) => ({ ...e, title: clean(e.title) })), connections: conns,
    // Customers' numbers belong to third parties: masked even here.
    whatsappBusiness: wa.map((m) => ({ ...m, from: maskPhone('+' + m.from.replace(/^\+/, '')), text: clean(m.text) })),
    tickets: tickets.map((t) => ({ id: t.id, topic: t.topic, status: t.status, createdAt: t.createdAt, message: clean(t.message),
      thread: msgs.filter((m) => m.ticketId === t.id).map((m) => ({ direction: m.direction, body: clean(m.body), at: m.createdAt })) })),
    shared: shared.flatMap((s) => { try { return (JSON.parse(decrypt(s)) as { role: string; text: string }[]).map((m) => ({ ticketId: s.ticketId, from: m.role, text: clean(m.text) })); } catch { return []; } }),
    notOnServer: 'Chats, memory, notes and habits live only on the user\'s phone. They are not here and cannot be reached.',
  });
});

/** End the access early. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const staff = await requireStaff(req, 'emergency.request');
  await body(req, z.object({ action: z.literal('end') }));
  const g = await grantFor(staff, (await ctx.params).id);
  await db.transaction(async (tx) => {
    await tx.update(schema.accessGrants).set({ revokedAt: new Date() }).where(eq(schema.accessGrants.id, g.id));
    await audit(tx, staff, { action: 'emergency.end', targetType: 'user', targetId: g.userId, reason: 'Ended emergency access', after: { grantId: g.id } });
  });
  return json({ ok: true, message: 'Emergency access ended.' });
});
