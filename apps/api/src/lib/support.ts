/* Support conversations over three channels: the app, WhatsApp (a dedicated Ugent support number on Meta's
 * Cloud API) and email (Postmark inbound and outbound). Messages from the same contact join their open ticket. */
import { uid } from '@ugent/core';
import { and, desc, eq, gte, ne } from 'drizzle-orm';
import { db, schema } from './db';

export type Channel = 'app' | 'whatsapp' | 'email';
export type Delivery = 'app' | 'sent' | 'failed' | 'not_configured';

const env = (k: string) => process.env[k] || '';
export const supportChannels = () => ({
  whatsapp: { receive: !!(env('SUPPORT_WA_PHONE_NUMBER_ID') && env('WA_APP_SECRET')), send: !!(env('SUPPORT_WA_PHONE_NUMBER_ID') && env('META_WA_TOKEN')) },
  email: { receive: !!env('SUPPORT_EMAIL_INBOUND_TOKEN'), send: !!(env('POSTMARK_SERVER_TOKEN') && env('SUPPORT_EMAIL_FROM')) },
});
export const isSupportNumber = (phoneNumberId: string) => !!env('SUPPORT_WA_PHONE_NUMBER_ID') && phoneNumberId === env('SUPPORT_WA_PHONE_NUMBER_ID');

/** A message arrived on WhatsApp or email: add it to the contact's open ticket (last 30 days) or open a new one. */
export async function receiveInbound(m: { channel: 'whatsapp' | 'email'; contact: string; text: string }) {
  const T = schema.supportRequests;
  const text = m.text.trim().slice(0, 4000) || '(empty message)';
  const [open] = await db.select().from(T)
    .where(and(eq(T.channel, m.channel), eq(T.contact, m.contact), ne(T.status, 'closed'), gte(T.createdAt, new Date(Date.now() - 30 * 86400000))))
    .orderBy(desc(T.createdAt)).limit(1);
  if (open) {
    await db.transaction(async (tx) => {
      await tx.insert(schema.ticketMessages).values({ id: 'tm_' + uid(), ticketId: open.id, staffId: null, body: text, direction: 'in', delivery: 'received' });
      await tx.update(T).set({ status: 'open', lastInboundAt: new Date() }).where(eq(T.id, open.id));
    });
    return { ticketId: open.id, created: false };
  }
  const id = 's_' + uid();
  await db.insert(T).values({ id, userId: null, topic: 'question', message: text, contact: m.contact, channel: m.channel, lastInboundAt: new Date() });
  return { ticketId: id, created: true };
}

/** Sends a staff reply on the ticket's own channel. App replies are shown in the user's Help screen. */
export async function deliverReply(t: { channel: string; contact: string | null; lastInboundAt: Date | null }, body: string): Promise<{ delivery: Delivery; note?: string }> {
  if (t.channel === 'app' || !t.contact) return { delivery: 'app' };
  const ch = supportChannels();
  try {
    if (t.channel === 'whatsapp') {
      if (!ch.whatsapp.send) return { delivery: 'not_configured', note: 'WhatsApp support sending is not set up, so the reply was saved but not sent.' };
      // Meta allows free-form replies only within 24 hours of the customer's last message.
      if (!t.lastInboundAt || Date.now() - t.lastInboundAt.getTime() > 24 * 3600000) {
        return { delivery: 'failed', note: 'WhatsApp only allows replies within 24 hours of their last message. Ask them to message again, or reply another way.' };
      }
      const res = await fetch(`${env('WA_API_BASE') || 'https://graph.facebook.com'}/v21.0/${env('SUPPORT_WA_PHONE_NUMBER_ID')}/messages`, {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env('META_WA_TOKEN')}` },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: t.contact, type: 'text', text: { body } }),
      });
      return res.ok ? { delivery: 'sent' } : { delivery: 'failed', note: `WhatsApp refused the message (${res.status}).` };
    }
    if (t.channel === 'email') {
      if (!ch.email.send) return { delivery: 'not_configured', note: 'Email sending is not set up, so the reply was saved but not sent.' };
      const res = await fetch(`${env('POSTMARK_API_BASE') || 'https://api.postmarkapp.com'}/email`, {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { 'content-type': 'application/json', accept: 'application/json', 'x-postmark-server-token': env('POSTMARK_SERVER_TOKEN') },
        body: JSON.stringify({ From: env('SUPPORT_EMAIL_FROM'), To: t.contact, Subject: 'Re: your message to Ugent', TextBody: body, MessageStream: 'outbound' }),
      });
      return res.ok ? { delivery: 'sent' } : { delivery: 'failed', note: `The email service refused the message (${res.status}).` };
    }
  } catch {
    return { delivery: 'failed', note: 'Could not reach the sending service. The reply is saved; try again later.' };
  }
  return { delivery: 'app' };
}
