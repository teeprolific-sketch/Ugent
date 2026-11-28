import { redactText } from '@ugent/core';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { decrypt } from '@/lib/crypto';
import { db, schema } from '@/lib/db';
import { body, handle, HttpError, json } from '@/lib/http';
import { audit, needReason, requireStaff } from '@/lib/staff';

/** Open what the user chose to share with this ticket. Needs a reason; every opening is in the audit log.
 *  Codes, card numbers, phone numbers and emails are still removed before display. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const staff = await requireStaff(req, 'content.view_shared');
  const reason = needReason((await body(req, z.object({ reason: z.string().max(500) }))).reason);
  const ticketId = (await ctx.params).id;
  const rows = await db.select().from(schema.sharedContent).where(eq(schema.sharedContent.ticketId, ticketId));
  if (!rows.length) throw new HttpError(404, 'Nothing was shared with this ticket, or it has been removed.', 'not_found');
  const items = rows.flatMap((r) => (JSON.parse(decrypt(r)) as { role: string; text: string }[]).map((m) => ({ from: m.role === 'user' ? 'user' : 'Ugent', text: redactText(m.text, []) })));
  await db.transaction(async (tx) => {
    await audit(tx, staff, { action: 'content.view_shared', targetType: 'ticket', targetId: ticketId, reason, after: { items: items.length } });
  });
  return json({ items, consentAt: rows[0].consentAt });
});
