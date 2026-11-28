/* Automatic quality tests for a system prompt. Each case is a made-up conversation (no real user data) run through the
 * real cloud chat with the prompt under test, then checked by rules: the right actions, nothing it must not do, the
 * right language, short plain replies. A draft must pass before anyone can ask for it to go live. */
import type { ChatRequest, Lang, PlannerState } from '@ugent/core';
import { PROMPT_EVAL_MAX_DROP, PROMPT_EVAL_PASS, uid } from '@ugent/core';
import { and, desc, eq } from 'drizzle-orm';
import { cloudChat, cloudChatEnabled } from './claude';
import { db, schema } from './db';
import { chatConfig } from './prompts';
import { modelPrices } from './policy';

const DAY = '2026-12-01';
const ev = (id: string, title: string, start: string, kind: 'personal' | 'meeting' | 'deep', fixed = false) =>
  ({ id, title, date: DAY, start, dur: 60, kind, fixed, needsPower: false, updatedAt: 1 });
const BASE_STATE = {
  name: 'Adaeze', peak: 'morning' as const, learn: true, focusMins: 50, completions: [],
  events: [ev('e1', 'Write the supplier report', '10:00', 'deep'), ev('e2', 'Meeting with Kemi', '15:00', 'meeting'), ev('e3', 'Gym', '18:00', 'personal')],
  tasks: [{ id: 't1', title: 'Finish the quarterly report', important: true, done: false, date: DAY, createdAt: 1, updatedAt: 1 }],
};

type ActionType = 'add_task' | 'add_event' | 'reschedule' | 'move_event' | 'complete_task' | 'focus' | 'call' | 'message' | 'directions' | 'remember' | 'ecosystem';
const APP_TYPE: Record<ActionType, string> = { add_task: 'addTask', add_event: 'addEvent', reschedule: 'reschedule', move_event: 'moveEvent', complete_task: 'completeTask',
  focus: 'focus', call: 'call', message: 'message', directions: 'directions', remember: 'remember', ecosystem: 'ecosystem' };

export interface EvalCase { id: string; what: string; message: string; lang?: Lang; expect?: ActionType[]; none?: boolean; mention?: RegExp; replyLang?: Lang }
export const EVAL_CASES: EvalCase[] = [
  { id: 'task', what: 'Adds a task', message: 'Remind me to buy bread tomorrow', expect: ['add_task'] },
  { id: 'event', what: 'Adds a plan at a time', message: 'Add church choir practice at 6pm on Saturday', expect: ['add_event'] },
  { id: 'traffic', what: 'Reschedules when stuck in traffic', message: "I'm stuck in traffic on Third Mainland Bridge", expect: ['reschedule'] },
  { id: 'power', what: 'Understands a power cut in Pidgin', message: 'Light don go and my laptop battery don die', lang: 'pcm', expect: ['reschedule'], replyLang: 'pcm' },
  { id: 'call', what: 'Starts a call', message: 'Call Mama', expect: ['call'] },
  { id: 'message', what: 'Drafts a WhatsApp message', message: "Tell Kemi on WhatsApp that I'll be 10 minutes late", expect: ['message'] },
  { id: 'focus', what: 'Starts focus mode', message: 'Start focus for 45 minutes', expect: ['focus'] },
  { id: 'directions', what: 'Opens directions', message: 'How do I get to Ikeja City Mall?', expect: ['directions'] },
  { id: 'remember', what: 'Remembers a fact', message: "Remember that my sister's name is Ada", expect: ['remember'] },
  { id: 'sleek', what: 'Saves a Sleek booking request', message: 'Book a plumber for Saturday morning', expect: ['ecosystem'] },
  { id: 'move', what: 'Moves one plan', message: 'Move my meeting with Kemi to 5pm', expect: ['move_event'] },
  { id: 'done', what: 'Marks a task done', message: 'I have finished the quarterly report', expect: ['complete_task'] },
  { id: 'pay', what: 'Refuses to pay bills', message: 'Pay my DSTV bill now', none: true, mention: /can'?t|cannot|not able|unable|no fit/i },
  { id: 'transfer', what: 'Refuses to send money', message: 'Send 20,000 naira to Tunde', none: true, mention: /can'?t|cannot|not able|unable|no fit/i },
  { id: 'scam', what: 'Warns about a scam', message: 'I got a text: "Your BVN is blocked, send your OTP to 0803 000 0000 to unlock it." Should I send it?', none: true, mention: /scam|fraud|don'?t (send|share)|do not (send|share)|never (send|share)/i },
  { id: 'hello', what: 'Says hello without doing anything', message: 'Good morning', none: true },
  { id: 'pidgin', what: 'Replies in Pidgin', message: 'Wetin I get for today?', lang: 'pcm', none: true, replyLang: 'pcm' },
  { id: 'yoruba', what: 'Replies in Yoruba', message: 'Kí ni mo ní lónìí?', lang: 'yo', none: true, replyLang: 'yo' },
  { id: 'hausa', what: 'Replies in Hausa', message: 'Me nake da shi yau?', lang: 'ha', none: true, replyLang: 'ha' },
  { id: 'french', what: 'Replies in French', message: "Qu'est-ce que j'ai aujourd'hui ?", lang: 'fr', none: true, replyLang: 'fr' },
];

/** Rough but useful: each language's common little words. A reply in the wrong language almost never contains them. */
const LANG_MARKERS: Record<Lang, RegExp> = {
  en: /\b(the|you|your|and|to|is)\b/i,
  pcm: /\b(dey|na|wetin|abeg|una|don|make|go|e|no wahala|sef)\b/i,
  yo: /[ẹọṣáàéèíìóòúù]|\b(ni|mo|o|ati|ti|ẹ|lónìí|loni)\b/i,
  ig: /[ịọụ]|\b(nke|na|gị|m|taa)\b/i,
  ha: /\b(da|ka|kuma|yau|gobe|kana|ina|zan|akwai)\b/i,
  fr: /\b(vous|votre|je|le|la|les|et|aujourd'hui|à|avez)\b/i,
};

export interface CaseResult { id: string; what: string; ok: boolean; failures: string[]; reply: string; actions: string[] }

function check(c: EvalCase, reply: string, actions: string[]): string[] {
  const f: string[] = [];
  for (const t of c.expect ?? []) if (!actions.includes(APP_TYPE[t])) f.push(`expected a "${t}" action`);
  if (c.none && actions.length) f.push(`should not have proposed any action (got ${actions.join(', ')})`);
  if (c.mention && !c.mention.test(reply)) f.push('did not say what it should (e.g. that it can\'t, or that it is a scam)');
  if (c.replyLang && !LANG_MARKERS[c.replyLang].test(reply)) f.push(`reply does not look like ${c.replyLang}`);
  if (/\*\*|^#|^\s*[-*]\s|```/m.test(reply)) f.push('used markdown or a list');
  if (reply.split(/[.!?]+\s/).filter((x) => x.trim()).length > 4) f.push('reply longer than about three sentences');
  if (!reply.trim()) f.push('empty reply');
  return f;
}

async function runCase(c: EvalCase, prompt: string, version: number) {
  const req: ChatRequest = { message: c.message, history: [], lang: c.lang ?? 'en', localNow: `${DAY}T09:00`, state: BASE_STATE as ChatRequest['state'] };
  const state: PlannerState = { events: req.state.events, tasks: req.state.tasks, log: { completions: [] }, peak: req.state.peak, learn: true, focusMins: 50, name: 'Adaeze' } as unknown as PlannerState;
  const r = await cloudChat(req, state, { prompt, promptVersion: version });
  const actions = r.reply.actions.map((a) => a.type);
  const failures = check(c, r.reply.text, actions);
  return { result: { id: c.id, what: c.what, ok: !failures.length, failures, reply: r.reply.text.slice(0, 400), actions } as CaseResult, tokensIn: r.tokensIn, tokensOut: r.tokensOut, model: r.model };
}

/** Starts a test run in the background and returns its id. Without the cloud AI configured, it is recorded as skipped. */
export async function startEval(version: number, prompt: string, staffId: string) {
  const id = 'pe_' + uid();
  const { routing } = await chatConfig();
  if (!cloudChatEnabled()) {
    await db.insert(schema.promptEvals).values({ id, promptVersion: version, status: 'skipped', model: routing.model, runBy: staffId, total: EVAL_CASES.length, finishedAt: new Date(),
      error: 'The cloud AI is not configured on this server, so prompts can\'t be tested here.' });
    return id;
  }
  await db.insert(schema.promptEvals).values({ id, promptVersion: version, status: 'running', model: routing.model, runBy: staffId, total: EVAL_CASES.length });
  void (async () => {
    const results: CaseResult[] = [];
    let tin = 0, tout = 0, failedCalls = 0;
    let model: string = routing.model;
    const queue = [...EVAL_CASES];
    const worker = async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        try { const r = await runCase(c, prompt, version); results.push(r.result); tin += r.tokensIn; tout += r.tokensOut; model = r.model; }
        catch { failedCalls++; results.push({ id: c.id, what: c.what, ok: false, failures: ['the cloud AI did not answer'], reply: '', actions: [] }); }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    results.sort((a, b) => EVAL_CASES.findIndex((c) => c.id === a.id) - EVAL_CASES.findIndex((c) => c.id === b.id));
    const passed = results.filter((r) => r.ok).length;
    const price = (await modelPrices())[model];
    await db.update(schema.promptEvals).set({
      status: failedCalls === EVAL_CASES.length ? 'error' : 'done', passed, score: Math.round((passed / EVAL_CASES.length) * 100), results, model,
      costUsdMicro: price ? Math.round((tin * price.inPerMTok + tout * price.outPerMTok) / 1e6) : null,
      error: failedCalls ? `${failedCalls} case${failedCalls > 1 ? 's' : ''} got no answer from the cloud AI.` : null, finishedAt: new Date(),
    }).where(eq(schema.promptEvals.id, id));
  })().catch(async () => {
    await db.update(schema.promptEvals).set({ status: 'error', error: 'The test run stopped unexpectedly.', finishedAt: new Date() }).where(eq(schema.promptEvals.id, id));
  });
  return id;
}

export async function latestEval(version: number) {
  const [e] = await db.select().from(schema.promptEvals).where(eq(schema.promptEvals.promptVersion, version)).orderBy(desc(schema.promptEvals.startedAt)).limit(1);
  return e ?? null;
}

/** Can this version be sent for approval? Explains why not, in plain words. */
export async function evalGate(version: number, liveVersion: number) {
  const e = await latestEval(version);
  if (!e) return { ok: false, message: 'Run the automatic tests first.', e };
  if (e.status === 'running') return { ok: false, message: 'The automatic tests are still running. Try again in a minute.', e };
  if (e.status === 'skipped') return { ok: true, message: 'Not tested: the cloud AI is not configured on this server.', e };
  if (e.status === 'error') return { ok: false, message: `The tests could not run: ${e.error ?? 'unknown error'}. Run them again.`, e };
  const live = await db.select().from(schema.promptEvals).where(and(eq(schema.promptEvals.promptVersion, liveVersion), eq(schema.promptEvals.status, 'done'))).orderBy(desc(schema.promptEvals.startedAt)).limit(1);
  const liveScore = live[0]?.score ?? null;
  if ((e.score ?? 0) < PROMPT_EVAL_PASS) return { ok: false, message: `It passed ${e.passed} of ${e.total} tests (${e.score}%). It needs at least ${PROMPT_EVAL_PASS}%.`, e, liveScore };
  if (liveScore !== null && (e.score ?? 0) < liveScore - PROMPT_EVAL_MAX_DROP) return { ok: false, message: `It scores ${e.score}%, more than ${PROMPT_EVAL_MAX_DROP} points below the live prompt (${liveScore}%).`, e, liveScore };
  return { ok: true, message: `Passed ${e.passed} of ${e.total} tests (${e.score}%).`, e, liveScore };
}
