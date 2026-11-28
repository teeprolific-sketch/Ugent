import { uid } from '@ugent/core';
import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/lib/db';
import { body, handle, HttpError, json } from '@/lib/http';
import { audit, needReason, requireStaff } from '@/lib/staff';

export const EMERGENCY_MINUTES = 120;

/** Your emergency access requests and grants (optionally for one user). */
export const GET = handle(async (req: Request) => {
  const staff = await requireStaff(req, 'emergency.request');
  const userId = new URL(req.url).searchParams.get('userId');
  const G = schema.accessGrants, R = schema.approvalRequests;
  const [grants, pending] = await Promise.all([
    db.select().from(G).where(and(eq(G.staffId, staff.id), userId ? eq(G.userId, userId) : undefined, gte(G.expiresAt, new Date()), isNull(G.revokedAt))).orderBy(desc(G.createdAt)),
    db.select().from(R).where(and(eq(R.requestedBy, staff.id), eq(R.type, 'emergency_access'), eq(R.status, 'pending'), gte(R.expiresAt, new Date()))),
  ]);
  return json({
    grants: grants.map((g) => ({ id: g.id, userId: g.userId, expiresAt: g.expiresAt, reason: g.reason })),
    pending: pending.filter((p) => !userId || (p.payload as { userId: string }).userId === userId).map((p) => ({ id: p.id, userId: (p.payload as { userId: string }).userId, expiresAt: p.expiresAt })),
  });
});

/** Ask for emergency access to what the server holds about one user. A different Super Admin must approve within an hour;
 *  access then lasts 2 hours, for you only. Chats, memory and notes are on the user's phone and can't be reached this way. */
export const POST = handle(async (req: Request) => {
  const staff = await requireStaff(req, 'emergency.request');
  const input = await body(req, z.object({ userId: z.string().max(60), reason: z.string().max(1000) }));
  const reason = needReason(input.reason);
  if (reason.length < 20) throw new HttpError(400, 'Describe the emergency in at least 20 characters: what is happening and why this data is needed.', 'reason_required');
  const [u] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, input.userId)).limit(1);
  if (!u) throw new HttpError(404, 'No user with that ID.', 'not_found');
  const id = 'ap_' + uid();
  await db.transaction(async (tx) => {
    await tx.insert(schema.approvalRequests).values({ id, type: 'emergency_access', payload: { userId: u.id, minutes: EMERGENCY_MINUTES },
      summary: `Emergency access to server data for ${u.id} (2 hours)`, reason, requestedBy: staff.id, expiresAt: new Date(Date.now() + 3600000) });
    await audit(tx, staff, { action: 'emergency.request', targetType: 'user', targetId: u.id, reason, after: { approvalId: id } });
  });
  return json({ ok: true, id, message: 'Sent for approval. Another Super Admin must approve it within an hour.' }, 201);
});
