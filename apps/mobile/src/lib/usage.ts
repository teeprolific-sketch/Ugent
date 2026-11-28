/* Anonymous usage counts for Ugent's product analytics: which features were used on which day, never what was written.
 * At most one of each event per day is kept, so the server learns "used chat on Tuesday", not how often or when.
 * Sent with the normal refresh. Nothing is recorded when "Help improve Ugent" is off in Privacy and memory. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { FEATURES, ONBOARDING_STEPS, SCREENS_VIEWED } from '@ugent/core';
import { useApp } from '@/store';
import { apiConfigured, hasSession, request } from './api';

type Feature = (typeof FEATURES)[number];
type Event =
  | { name: 'app_open' } | { name: 'onboarding_done' }
  | { name: 'onboarding_step'; value: (typeof ONBOARDING_STEPS)[number] }
  | { name: 'feature_used'; value: Feature }
  | { name: 'screen_viewed'; value: (typeof SCREENS_VIEWED)[number] }
  | { name: 'upgrade_started'; value: 'pro' | 'team' };

const KEY = 'ugent.usage';
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let pending: (Event & { day: string })[] | null = null;
let seen = new Set<string>();

async function load() {
  if (pending) return pending;
  try { pending = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]'); } catch { pending = []; }
  seen = new Set(pending!.map((e) => `${e.day}|${e.name}|${'value' in e ? e.value : ''}`));
  return pending!;
}

export async function track(e: Event) {
  try {
    if (!apiConfigured() || !useApp.getState().settings.analytics) return;
    const list = await load();
    const day = localDay();
    const k = `${day}|${e.name}|${'value' in e ? e.value : ''}`;
    if (seen.has(k)) return;
    seen.add(k);
    list.push({ ...e, day });
    if (list.length > 300) list.splice(0, list.length - 300);
    await AsyncStorage.setItem(KEY, JSON.stringify(list));
  } catch { /* counting must never get in the way */ }
}

export async function flushUsage() {
  try {
    if (!apiConfigured() || !hasSession()) return;
    const list = await load();
    if (!useApp.getState().settings.analytics) { list.length = 0; await AsyncStorage.removeItem(KEY); return; }
    if (!list.length) return;
    const batch = list.slice(0, 100);
    await request('POST', '/api/telemetry/events', { events: batch }, 10000);
    list.splice(0, batch.length);
    await AsyncStorage.setItem(KEY, JSON.stringify(list));
  } catch { /* offline: try again next refresh */ }
}

/** Screen changes mapped to features and screens; anything not listed is not counted. */
const PATHS: [RegExp, Event][] = [
  [/^\/$/, { name: 'feature_used', value: 'brief' }], [/^\/schedule/, { name: 'feature_used', value: 'schedule' }], [/^\/tasks/, { name: 'feature_used', value: 'tasks' }],
  [/^\/live/, { name: 'feature_used', value: 'live' }], [/^\/search/, { name: 'feature_used', value: 'search' }], [/^\/memory/, { name: 'feature_used', value: 'memory' }],
  [/^\/analytics/, { name: 'feature_used', value: 'insights' }], [/^\/connections/, { name: 'feature_used', value: 'connections' }], [/^\/team/, { name: 'feature_used', value: 'team' }],
  [/^\/ecosystem/, { name: 'feature_used', value: 'ecosystem' }], [/^\/focus$/, { name: 'feature_used', value: 'focus' }],
  [/^\/pricing/, { name: 'screen_viewed', value: 'pricing' }], [/^\/help/, { name: 'screen_viewed', value: 'help' }], [/^\/privacy/, { name: 'screen_viewed', value: 'privacy' }],
  [/^\/settings/, { name: 'screen_viewed', value: 'settings' }], [/^\/offline/, { name: 'screen_viewed', value: 'offline' }], [/^\/appearance/, { name: 'screen_viewed', value: 'appearance' }],
];
export function trackPath(path: string) {
  if (!useApp.getState().onboarded) return;
  const hit = PATHS.find(([re]) => re.test(path));
  if (hit) void track(hit[1]);
}
