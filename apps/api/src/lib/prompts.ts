/* What cloud chat runs with: the live system prompt version and the routing (model, effort, limits).
 * Both are changed from the admin console and cached here for 60 seconds. */
import type { ChatRouting } from '@ugent/core';
import { CHAT_MODELS, DEFAULT_ROUTING, EFFORTS, ROUTING_LIMITS } from '@ugent/core';
import { desc, eq } from 'drizzle-orm';
import { DEFAULT_SYSTEM_PROMPT } from './systemPrompt';
import { db, schema } from './db';

let cache: { at: number; value: { prompt: string; promptVersion: number; routing: ChatRouting } } | null = null;
export const invalidateChatConfig = () => { cache = null; };

/** Routing as stored, checked against the allowed models and limits; anything odd falls back to the default. */
export function cleanRouting(v: unknown): ChatRouting {
  const r = { ...DEFAULT_ROUTING, ...(v && typeof v === 'object' ? v : {}) } as ChatRouting;
  const within = (n: number, [lo, hi]: readonly [number, number], d: number) => (Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : d);
  return {
    model: CHAT_MODELS.some((m) => m.id === r.model) ? r.model : DEFAULT_ROUTING.model,
    effort: EFFORTS.includes(r.effort) ? r.effort : DEFAULT_ROUTING.effort,
    maxTokens: within(r.maxTokens, ROUTING_LIMITS.maxTokens, DEFAULT_ROUTING.maxTokens),
    timeoutMs: within(r.timeoutMs, ROUTING_LIMITS.timeoutMs, DEFAULT_ROUTING.timeoutMs),
    cloudEnabled: r.cloudEnabled !== false,
  };
}

export async function currentRouting() {
  const [row] = await db.select().from(schema.configVersions).where(eq(schema.configVersions.key, 'chat_routing')).orderBy(desc(schema.configVersions.version)).limit(1);
  return { routing: cleanRouting(row?.value), version: row?.version ?? 0 };
}

export async function livePrompt() {
  const [live] = await db.select().from(schema.promptVersions).where(eq(schema.promptVersions.status, 'live')).limit(1);
  return live ? { text: live.text, version: live.version } : { text: DEFAULT_SYSTEM_PROMPT, version: 0 };
}

export async function chatConfig() {
  if (cache && Date.now() - cache.at < 60_000) return cache.value;
  const [{ text, version }, { routing }] = await Promise.all([livePrompt(), currentRouting()]);
  cache = { at: Date.now(), value: { prompt: text, promptVersion: version, routing } };
  return cache.value;
}
