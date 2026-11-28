import { uid } from '@ugent/core';
import { asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/lib/db';
import { body, handle, HttpError, json } from '@/lib/http';
import { maskContact, maskName, redactTicket } from '@/lib/adminview';
import { audit, needReason, requireStaff } from '@/lib/staff';
import { deliverReply, supportChannels } from '@/lib/support';

async function load(id: string) {
  const [t] = await db.select().from(schema.supportRequests).where(eq(schema.supportRequests.id, id)).limit(1);
  if (!t) throw new HttpError(404, 'No such ticket.', 'not_found');
  return t;
}

/** A ticket: the conversation (incoming messages redacted), masked contact, the user's plan and recent agent activity,
 *  and whether the user shared anything (shown only on request, with a reason). */
export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  await requireStaff(req, 'support.view');
  const t = await load((await ctx.params).id);
  const [[u], thread, activity, shared, staff] = await Promise.all([
    t.userId ? db.select().from(schema.users).where(eq(schema.users.id, t.userId)).limit(1) : Promise.resolve([]),
    db.select().from(schema.ticketMessages).where(eq(schema.ticketMessages.ticketId, t.id)).orderBy(asc(schema.ticketMessages.createdAt)),
    t.userId ? db.select().from(schema.actionEvents).where(eq(schema.actionEvents.userId, t.userId)).orderBy(desc(schema.actionEvents.at)).limit(8) : Promise.resolve([]),
    db.select({ id: schema.sharedContent.id, kind: schema.sharedContent.kind, items: schema.sharedContent.items, consentAt: schema.sharedContent.consentAt }).from(schema.sharedContent).where(eq(schema.sharedContent.ticketId, t.id)),
    db.select({ id: schema.staffUsers.id, name: schema.staffUsers.name }).from(schema.staffUsers),
  ]);
  const name = u?.name ?? '';
  const waWindowOpen = t.channel === 'whatsapp' && !!t.lastInboundAt && Date.now() - t.lastInboundAt.getTime() < 24 * 3600000;
  return json({
    ticket: { id: t.id, topic: t.topic, status: t.status, priority: t.priority, assignedTo: t.assignedTo, createdAt: t.createdAt, channel: t.channel,
      message: redactTicket(t.message, name), contact: maskContact(t.contact), waWindowOpen, purged: !!t.purgedAt },
    user: u ? { id: u.id, name: maskName(u.name), plan: u.plan, status: u.status, lang: u.lang } : null,
    thread: thread.map((m) => ({ id: m.id, direction: m.direction, delivery: m.delivery, createdAt: m.createdAt,
      body: m.direction === 'in' ? redactTicket(m.body, name) : m.body, by: m.staffId ? staff.find((s) => s.id === m.staffId)?.name ?? 'Staff' : null })),
    // Older clients read replies.
    replies: thread.filter((m) => m.direction === 'out').map((m) => ({ id: m.id, staffId: m.staffId, body: m.body, createdAt: m.createdAt })),
    shared, channels: supportChannels(), activity,
  });
});

const Act = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reply'), body: z.string().min(1).max(4000) }),
  z.object({ action: z.literal('status'), status: z.enum(['open', 'waiting', 'closed']), reason: z.string().max(500) }),
  z.object({ action: z.literal('priority'), priority: z.enum(['low', 'normal', 'high']), reason: z.string().max(500) }),
  z.object({ action: z.literal('assign_me') }),
]);

export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const staff = await requireStaff(req, 'support.reply');
  const input = await body(req, Act);
  const t = await load((await ctx.params).id);
  const T = schema.supportRequests;
  let message = 'Ticket updated.';
  if (input.action === 'reply') {
    if (t.purgedAt) throw new HttpError(409, 'This conversation was removed after the ticket closed. Ask the user to write again.', 'purged');
    const text = input.body.trim();
    const sent = await deliverReply(t, text);
    await db.transaction(async (tx) => {
      await tx.insert(schema.ticketMessages).values({ id: 'tm_' + uid(), ticketId: t.id, staffId: staff.id, body: text, direction: 'out', delivery: sent.delivery });
      if (t.status === 'open' && (sent.delivery === 'sent' || sent.delivery === 'app')) await tx.update(T).set({ status: 'waiting' }).where(eq(T.id, t.id));
      await audit(tx, staff, { action: 'ticket.reply', targetType: 'ticket', targetId: t.id, reason: `Replied by ${t.channel}`, after: { delivery: sent.delivery } });
    });
    message = sent.delivery === 'app' ? 'Reply sent. The user sees it in the app\'s Help screen.'
      : sent.delivery === 'sent' ? `Reply sent by ${t.channel === 'email' ? 'email' : 'WhatsApp'}.` : sent.note ?? 'Reply saved but not sent.';
    return json({ ok: sent.delivery === 'sent' || sent.delivery === 'app', delivery: sent.delivery, message });
  }
  await db.transaction(async (tx) => {
    if (input.action === 'status') {
      const reason = needReason(input.reason);
      await tx.update(T).set({ status: input.status, closedAt: input.status === 'closed' ? new Date() : null }).where(eq(T.id, t.id));
      await audit(tx, staff, { action: 'ticket.status', targetType: 'ticket', targetId: t.id, reason, before: { status: t.status }, after: { status: input.status } });
    } else if (input.action === 'priority') {
      const reason = needReason(input.reason);
      await tx.update(T).set({ priority: input.priority }).where(eq(T.id, t.id));
      await audit(tx, staff, { action: 'ticket.priority', targetType: 'ticket', targetId: t.id, reason, before: { priority: t.priority }, after: { priority: input.priority } });
    } else {
      await tx.update(T).set({ assignedTo: staff.id }).where(eq(T.id, t.id));
      await audit(tx, staff, { action: 'ticket.assign', targetType: 'ticket', targetId: t.id, reason: 'Took the ticket', after: { assignedTo: staff.id } });
      message = 'Assigned to you.';
    }
  });
  return json({ ok: true, message });
});
