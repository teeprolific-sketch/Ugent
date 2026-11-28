import { SupportRequest, uid } from '@ugent/core';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { requireUser } from '@/lib/auth';
import { encrypt } from '@/lib/crypto';
import { db, schema } from '@/lib/db';
import { body, handle, json } from '@/lib/http';

/** "Report a problem" and other support requests from the Help screen. The user may share recent chat messages:
 *  only with explicit consent, stored encrypted, and deleted by the clean-up after the ticket closes. */
export const POST = handle(async (req: Request) => {
  const user = await requireUser(req);
  const input = await body(req, SupportRequest);
  const id = 's_' + uid();
  // Encrypt first: if sharing is unavailable the request fails and the app can send it without the messages.
  const sealed = input.shared ? encrypt(JSON.stringify(input.shared.messages)) : null;
  await db.transaction(async (tx) => {
    await tx.insert(schema.supportRequests).values({ id, userId: user.id, topic: input.topic, message: input.message, contact: input.contact ?? null, channel: 'app', lastInboundAt: new Date() });
    if (sealed && input.shared) {
      await tx.insert(schema.sharedContent).values({ id: 'sc_' + uid(), ticketId: id, userId: user.id, kind: 'chat_messages', items: input.shared.messages.length, ...sealed, consentAt: new Date() });
    }
  });
  return json({ id, received: true, shared: !!sealed }, 201);
});

/** The user's own requests and the replies from support. */
export const GET = handle(async (req: Request) => {
  const user = await requireUser(req);
  const T = schema.supportRequests;
  const tickets = await db.select().from(T).where(and(eq(T.userId, user.id), eq(T.channel, 'app'))).orderBy(desc(T.createdAt)).limit(20);
  const msgs = tickets.length ? await db.select().from(schema.ticketMessages).where(inArray(schema.ticketMessages.ticketId, tickets.map((t) => t.id))).orderBy(asc(schema.ticketMessages.createdAt)) : [];
  return json({ requests: tickets.map((t) => ({
    id: t.id, topic: t.topic, status: t.status, createdAt: t.createdAt, message: t.purgedAt ? null : t.message,
    messages: msgs.filter((m) => m.ticketId === t.id).map((m) => ({ id: m.id, from: m.direction === 'in' ? 'you' : 'support', body: m.body, at: m.createdAt })),
  })) });
});
