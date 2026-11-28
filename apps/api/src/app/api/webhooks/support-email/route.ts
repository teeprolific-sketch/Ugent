import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { handle, HttpError, json } from '@/lib/http';
import { receiveInbound } from '@/lib/support';

/* Postmark inbound email for support@ (set the inbound webhook URL to
 * https://<api host>/api/webhooks/support-email?token=<SUPPORT_EMAIL_INBOUND_TOKEN>). */
const Inbound = z.object({
  From: z.string().email(),
  Subject: z.string().max(300).optional().default(''),
  TextBody: z.string().optional().default(''),
  StrippedTextReply: z.string().optional().default(''),
});

export const POST = handle(async (req: Request) => {
  const expected = process.env.SUPPORT_EMAIL_INBOUND_TOKEN;
  const given = new URL(req.url).searchParams.get('token') ?? '';
  if (!expected || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) throw new HttpError(401, 'Not allowed.', 'unauthorized');
  const raw = await req.json().catch(() => null);
  const parsed = Inbound.safeParse(raw);
  if (!parsed.success) return json({ ignored: true });
  const m = parsed.data;
  const from = m.From.toLowerCase();
  // Never loop on our own replies.
  if (from === (process.env.SUPPORT_EMAIL_FROM ?? '').toLowerCase()) return json({ ignored: true });
  const text = (m.StrippedTextReply || m.TextBody).trim();
  const r = await receiveInbound({ channel: 'email', contact: from, text: m.Subject ? `${m.Subject}\n\n${text}` : text });
  return json({ received: true, created: r.created });
});
