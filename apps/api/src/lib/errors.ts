/* Built-in error tracking. Errors are grouped by type and place; nothing a user typed is stored.
 * Server errors keep a scrubbed message (no numbers, emails or quoted values); phone errors send no message at all. */
import { redactText, uid } from '@ugent/core';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db, schema } from './db';

/** Keeps the shape of a message, drops anything that could be data: quoted values, numbers, emails, ids. */
export function scrubMessage(msg: string | undefined) {
  if (!msg) return null;
  return redactText(msg.split('\n')[0], [])
    .replace(/(["'`])(?:(?!\1).){1,200}\1/g, '"…"')
    .replace(/\b[0-9a-f]{8,}\b/gi, '…')
    .replace(/\d{2,}/g, '#')
    .slice(0, 200);
}

/** Stack frames as "file:line", inside our own code only (node_modules and Next internals are dropped). */
export function framesOf(stack: string | undefined) {
  return (stack ?? '').split('\n').map((l) => l.match(/\(?((?:[^()\s]*\/)?([\w.@-]+\.[cm]?[jt]sx?)):(\d+):\d+\)?$/))
    .filter((m): m is RegExpMatchArray => !!m && !m[1].includes('node_modules') && !m[1].includes('next/dist'))
    .slice(0, 6).map((m) => `${m[2]}:${m[3]}`);
}

export async function recordError(e: { source: 'api' | 'app'; name: string; place: string; frames: string[]; message: string | null;
  requestId?: string | null; platform?: string | null; appVersion?: string | null; fatal?: boolean }) {
  const fingerprint = createHash('sha256').update([e.source, e.name, e.place, ...e.frames.slice(0, 3)].join('|')).digest('hex').slice(0, 24);
  const G = schema.errorGroups;
  await db.insert(G).values({ fingerprint, source: e.source, name: e.name, place: e.place, frames: e.frames, message: e.message, count: 1, lastVersion: e.appVersion ?? null })
    .onConflictDoUpdate({ target: G.fingerprint, set: {
      count: sql`${G.count} + 1`, lastSeen: new Date(), lastVersion: e.appVersion ?? null,
      // A resolved error that happens again is reopened; an ignored one stays ignored.
      status: sql`case when ${G.status} = 'resolved' then 'open' else ${G.status} end`,
    } });
  await db.insert(schema.errorEvents).values({ id: 'er_' + uid(), fingerprint, requestId: e.requestId ?? null, platform: e.platform ?? null, appVersion: e.appVersion ?? null, fatal: !!e.fatal });
  return fingerprint;
}
