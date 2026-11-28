import { timingSafeEqual } from 'node:crypto';
import { evaluateAlerts } from '@/lib/alerts';
import { handle, HttpError, json } from '@/lib/http';

/* Checks the alert rules. Call every 5 minutes with "Authorization: Bearer <CRON_SECRET>". */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) throw new HttpError(401, 'Not allowed.', 'unauthorized');
  return json({ ok: true, ...(await evaluateAlerts('schedule')) });
}
export const GET = handle(run);
export const POST = handle(run);
