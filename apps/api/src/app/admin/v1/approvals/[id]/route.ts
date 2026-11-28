import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/lib/db';
import { body, handle, HttpError, json } from '@/lib/http';
import { invalidateSwitches } from '@/lib/policy';
import { invalidateChatConfig } from '@/lib/prompts';
import { uid } from '@ugent/core';
import { audit, needReason, requireStaff } from '@/lib/staff';

/** Approve or reject. The person who asked can never approve their own request. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const staff = await requireStaff(req, 'approvals.decide');
  const { decision, reason: r } = await body(req, z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().max(500) }));
  const reason = needReason(r);
  const { id } = await ctx.params;
  const R = schema.approvalRequests;
  const [a] = await db.select().from(R).where(eq(R.id, id)).limit(1);
  if (!a) throw new HttpError(404, 'No such approval request.', 'not_found');
  if (a.status !== 'pending') throw new HttpError(409, 'This request has already been decided.', 'conflict');
  if (a.expiresAt.getTime() < Date.now()) throw new HttpError(409, 'This request expired. Ask for it again.', 'expired');
  if (a.requestedBy === staff.id) throw new HttpError(403, 'You made this request, so someone else must approve it.', 'own_request');
  await db.transaction(async (tx) => {
    const updated = await tx.update(R).set({ status: decision === 'approve' ? 'approved' : 'rejected', decidedBy: staff.id, decisionReason: reason, decidedAt: new Date() })
      .where(and(eq(R.id, id), eq(R.status, 'pending'))).returning({ id: R.id });
    if (!updated.length) throw new HttpError(409, 'This request has already been decided.', 'conflict');
    if (decision === 'approve' && a.type === 'enable_action_type') {
      const key = String((a.payload as { key: string }).key);
      await tx.insert(schema.enabledActionTypes).values({ key, enabledBy: staff.id, approvalId: a.id }).onConflictDoNothing();
    }
    if (a.type === 'publish_prompt') {
      const P = schema.promptVersions;
      const promptId = String((a.payload as { promptId: string }).promptId);
      if (decision === 'approve') {
        await tx.update(P).set({ status: 'retired' }).where(eq(P.status, 'live'));
        await tx.update(P).set({ status: 'live', publishedAt: new Date() }).where(eq(P.id, promptId));
      } else {
        await tx.update(P).set({ status: 'draft', approvalId: null }).where(eq(P.id, promptId));
      }
    }
    if (decision === 'approve' && a.type === 'emergency_access') {
      const p = a.payload as { userId: string; minutes?: number };
      await tx.insert(schema.accessGrants).values({ id: 'ag_' + uid(), staffId: a.requestedBy, userId: p.userId, approvalId: a.id, reason: a.reason,
        expiresAt: new Date(Date.now() + (p.minutes ?? 120) * 60000) });
    }
    await audit(tx, staff, { action: `approval.${decision}`, targetType: 'approval', targetId: id, reason, before: { status: 'pending' }, after: { status: decision === 'approve' ? 'approved' : 'rejected', type: a.type, payload: a.payload } });
  });
  invalidateSwitches();
  invalidateChatConfig();
  const done = a.type === 'emergency_access' ? 'Approved. They have access for 2 hours, and every view is logged.'
    : a.type === 'publish_prompt' ? 'Approved. The new prompt is live; chat uses it within a minute.' : 'Approved. The change is live.';
  return json({ ok: true, message: decision === 'approve' ? done : a.type === 'publish_prompt' ? 'Rejected. The prompt is back to a draft.' : 'Rejected.' });
});
