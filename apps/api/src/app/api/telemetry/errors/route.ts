import { AppErrorReport } from '@ugent/core';
import { requireUser } from '@/lib/auth';
import { recordError } from '@/lib/errors';
import { body, handle, json } from '@/lib/http';

/** Crashes and errors from the phone. The shape is strict: error type, screen and code locations only, never message text. */
export const POST = handle(async (req: Request) => {
  await requireUser(req);
  const { errors } = await body(req, AppErrorReport);
  for (const e of errors) {
    await recordError({ source: 'app', name: e.name, place: e.screen || '/', frames: e.frames, message: null, platform: e.platform, appVersion: e.appVersion, fatal: e.fatal });
  }
  return json({ received: errors.length });
});
