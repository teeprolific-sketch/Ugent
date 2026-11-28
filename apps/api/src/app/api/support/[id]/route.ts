import { uid } from '@ugent/core';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { db, schema } from '@/lib/db';
import { body, handle, HttpError, json } from '@/lib/http';

/** The user answers support in the app. A closed request opens again. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser(req);
  const { text } = await body(req, z.object({ text: z.string().trim().min(1).max(4000) }));
  const T = schema.supportRequests;
  const [t] = await db.select().from(T).where(and(eq(T.id, (await ctx.params).id), eq(T.userId, user.id))).limit(1);
  if (!t) throw new HttpError(404, 'No such request.', 'not_found');
  await db.transaction(async (tx) => {
    await tx.insert(schema.ticketMessages).values({ id: 'tm_' + uid(), ticketId: t.id, staffId: null, body: text, direction: 'in', delivery: 'received' });
    await tx.update(T).set({ status: 'open', closedAt: null, lastInboundAt: new Date() }).where(eq(T.id, t.id));
  });
  return json({ ok: true });
});
