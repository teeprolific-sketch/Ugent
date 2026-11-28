import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/lib/db';
import { body, handle, HttpError, json } from '@/lib/http';
import { audit, needReason, requireStaff } from '@/lib/staff';

/** Mark an error group resolved (it reopens if it happens again), ignored, or open again. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ fp: string }> }) => {
  const staff = await requireStaff(req, 'errors.manage');
  const input = await body(req, z.object({ action: z.enum(['resolve', 'ignore', 'reopen']), reason: z.string().max(500) }));
  const reason = needReason(input.reason);
  const G = schema.errorGroups;
  const [g] = await db.select().from(G).where(eq(G.fingerprint, (await ctx.params).fp)).limit(1);
  if (!g) throw new HttpError(404, 'No such error.', 'not_found');
  const status = input.action === 'resolve' ? 'resolved' : input.action === 'ignore' ? 'ignored' : 'open';
  await db.transaction(async (tx) => {
    await tx.update(G).set({ status, resolvedBy: status === 'open' ? null : staff.id, resolvedAt: status === 'open' ? null : new Date() }).where(eq(G.fingerprint, g.fingerprint));
    await audit(tx, staff, { action: `error.${input.action}`, targetType: 'error', targetId: g.fingerprint, reason, before: { status: g.status }, after: { status } });
  });
  return json({ ok: true, message: status === 'resolved' ? 'Marked resolved. It opens again if it happens again.' : status === 'ignored' ? 'Ignored. It stays out of Home.' : 'Opened again.' });
});
