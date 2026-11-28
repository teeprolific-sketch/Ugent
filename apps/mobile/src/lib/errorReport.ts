/* Crash and error reports for Ugent's error tracking. Deliberately content-free: only the error's type,
 * the screen it happened on and code locations from the stack. Never the message, which can quote what the
 * person typed. Saved on the phone and sent with the next refresh, so crashes that close the app still arrive.
 * Can be turned off in Privacy and memory. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { useApp } from '@/store';
import { apiConfigured, hasSession, request } from './api';

const KEY = 'ugent.errors';
let screen = '/';
/** Called by the root layout whenever the screen changes. */
export const setCurrentScreen = (path: string) => { screen = path.replace(/[^a-z0-9/_()[\].-]/gi, '').slice(0, 80) || '/'; };

interface Report { name: string; screen: string; frames: string[]; fatal: boolean; appVersion: string; platform: 'ios' | 'android' | 'web' }

const framesOf = (stack: string | undefined) => (stack ?? '').split('\n')
  .map((l) => l.match(/([\w./@<>-]{1,80}):(\d{1,6})(?::(\d{1,6}))?\)?\s*$/))
  .filter((m): m is RegExpMatchArray => !!m)
  .map((m) => `${m[1].split('/').pop()!.slice(0, 80)}:${m[2]}${m[3] ? `:${m[3]}` : ''}`)
  .filter((f) => /^[\w./@<>-]{1,80}:\d{1,6}(:\d{1,6})?$/.test(f))
  .slice(0, 8);

export async function reportError(error: unknown, fatal = false) {
  try {
    if (!apiConfigured() || !useApp.getState().settings.crashReports) return;
    const e = error as { name?: string; stack?: string };
    const name = /^[A-Za-z][A-Za-z0-9_.]{0,59}$/.test(e?.name ?? '') ? e.name! : 'Error';
    const report: Report = { name, screen, frames: framesOf(e?.stack), fatal, appVersion: (Constants.expoConfig?.version ?? '0').replace(/[^\w.+-]/g, '').slice(0, 30) || '0',
      platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web' };
    const saved: Report[] = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
    await AsyncStorage.setItem(KEY, JSON.stringify([...saved, report].slice(-20)));
    if (!fatal) void flushErrors();
  } catch { /* reporting must never cause another error */ }
}

export async function flushErrors() {
  try {
    if (!apiConfigured() || !hasSession()) return;
    const saved: Report[] = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
    if (!saved.length) return;
    await AsyncStorage.removeItem(KEY);
    await request('POST', '/api/telemetry/errors', { errors: saved }, 10000).catch(async (e: { status?: number }) => {
      // Offline: keep them for next time. Rejected by the server: drop them.
      if (!e?.status) await AsyncStorage.setItem(KEY, JSON.stringify(saved));
    });
  } catch { /* best effort */ }
}

/** Catches errors nothing else handled (native builds), reports them, then lets the normal crash handling run. */
export function installGlobalHandler() {
  const g = globalThis as { ErrorUtils?: { getGlobalHandler: () => (e: unknown, fatal?: boolean) => void; setGlobalHandler: (h: (e: unknown, fatal?: boolean) => void) => void } };
  if (!g.ErrorUtils) return;
  const previous = g.ErrorUtils.getGlobalHandler();
  g.ErrorUtils.setGlobalHandler((e, fatal) => { void reportError(e, !!fatal); previous(e, fatal); });
}
