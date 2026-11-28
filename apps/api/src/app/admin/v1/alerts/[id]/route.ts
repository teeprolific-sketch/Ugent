import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { notify } from '@/lib/alerts';
import { db, schema } from '@/lib/db';
import { body, handle, HttpError, json } from '@/lib/http';
import { audit, requireStaff } from '@/lib/staff';

/** "I'm on it": acknowledges the alert here and in PagerDuty, so nobody else is paged for it. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const staff = await requireStaff(req, 'alerts.view');
  await body(req, z.object({ action: z.literal('ack') }));
  const [a] = await db.select().from(schema.alerts).where(eq(schema.alerts.id, (await ctx.params).id)).limit(1);
  if (!a) throw new HttpError(404, 'No such alert.', 'not_found');
  if (a.status !== 'firing') throw new HttpError(409, 'This alert has already resolved.', 'conflict');
  if (a.ackBy) throw new HttpError(409, 'Someone is already on it.', 'conflict');
  await notify(a, 'acknowledge');
  await db.transaction(async (tx) => {
    await tx.update(schema.alerts).set({ ackBy: staff.id, ackAt: new Date() }).where(eq(schema.alerts.id, a.id));
    await audit(tx, staff, { action: 'alerts.ack', targetType: 'alert', targetId: a.id, reason: 'On it' });
  });
  return json({ ok: true, message: 'Marked as yours. Paging stops for this alert.' });
});
