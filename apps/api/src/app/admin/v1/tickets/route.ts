import { desc, eq, inArray } from 'drizzle-orm';
import { db, schema } from '@/lib/db';
import { handle, json } from '@/lib/http';
import { maskContact, maskName, redactTicket } from '@/lib/adminview';
import { requireStaff } from '@/lib/staff';
import { supportChannels } from '@/lib/support';

/** Support inbox across the app, WhatsApp and email. Messages are shown redacted (numbers, emails, codes and names removed). */
export const GET = handle(async (req: Request) => {
  await requireStaff(req, 'support.view');
  const status = new URL(req.url).searchParams.get('status');
  const T = schema.supportRequests;
  const rows = await db.select().from(T).where(status ? eq(T.status, status) : undefined).orderBy(desc(T.createdAt)).limit(100);
  const userIds = [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))];
  const ids = rows.map((r) => r.id);
  const [users, shared, inbound] = await Promise.all([
    userIds.length ? db.select({ id: schema.users.id, name: schema.users.name, plan: schema.users.plan }).from(schema.users).where(inArray(schema.users.id, userIds)) : [],
    ids.length ? db.select({ ticketId: schema.sharedContent.ticketId }).from(schema.sharedContent).where(inArray(schema.sharedContent.ticketId, ids)) : [],
    ids.length ? db.select({ ticketId: schema.ticketMessages.ticketId }).from(schema.ticketMessages).where(inArray(schema.ticketMessages.ticketId, ids)) : [],
  ]);
  return json({ channels: supportChannels(), tickets: rows.map((t) => {
    const u = users.find((x) => x.id === t.userId);
    return { id: t.id, userId: t.userId, userName: u ? maskName(u.name) : t.channel === 'app' ? 'Deleted user' : maskContact(t.contact) ?? 'Unknown', plan: u?.plan ?? null,
      channel: t.channel, topic: t.topic, status: t.status, priority: t.priority, assignedTo: t.assignedTo,
      preview: redactTicket(t.message, u?.name ?? '').slice(0, 140), messages: 1 + inbound.filter((m) => m.ticketId === t.id).length,
      hasShared: shared.some((s) => s.ticketId === t.id), createdAt: t.createdAt };
  }) });
});
