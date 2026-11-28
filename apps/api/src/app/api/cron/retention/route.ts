import { timingSafeEqual } from 'node:crypto';
import { handle, HttpError, json } from '@/lib/http';
import { runRetention } from '@/lib/retention';

/* The daily clean-up, called by a scheduler (Vercel Cron, a cron job or Cloud Scheduler) with
 * "Authorization: Bearer <CRON_SECRET>". Without CRON_SECRET set, this route refuses everything. */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) throw new HttpError(401, 'Not allowed.', 'unauthorized');
  const r = await runRetention('schedule');
  return json({ ok: r.ok, result: r.result }, r.ok ? 200 : 500);
}
export const GET = handle(run);
export const POST = handle(run);
