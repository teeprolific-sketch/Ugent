import { AppEventsReport } from '@ugent/core';
import { requireUser } from '@/lib/auth';
import { db, schema } from '@/lib/db';
import { body, handle, json } from '@/lib/http';

/** Product analytics from the phone. Fixed names and values only, one row per person, event and day.
 *  The app sends nothing when the person turns "Help improve Ugent" off. */
export const POST = handle(async (req: Request) => {
  const user = await requireUser(req);
  const { events } = await body(req, AppEventsReport);
  const now = Date.now();
  const rows = events.filter((e) => { const t = Date.parse(e.day); return t >= now - 8 * 86400000 && t <= now + 86400000; })
    .map((e) => ({ userId: user.id, name: e.name, value: 'value' in e ? e.value : '', day: e.day }));
  if (rows.length) await db.insert(schema.appEvents).values(rows).onConflictDoNothing();
  return json({ received: rows.length });
});
