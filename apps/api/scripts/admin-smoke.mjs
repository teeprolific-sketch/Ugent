// End-to-end checks for the admin console API: access keys, roles, real actions and their effect on users, audit.
// Run against a live API with two Super Admin keys from `npm run admin:create-staff`:
//   SUPER_KEY=ugk_… SUPER2_KEY=ugk_… node scripts/admin-smoke.mjs [baseUrl]
// Load apps/api/.env.local first (the support-inbox checks sign webhooks and talk to a mock WhatsApp/email service on
// :8099, so the API must run with WA_API_BASE and POSTMARK_API_BASE pointing there).
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import postgres from 'postgres';

const BASE = process.argv[2] ?? 'http://localhost:3000';
let passed = 0;
const step = (name) => { passed++; console.log(`  ok ${passed} - ${name}`); };
async function call(method, path, { token, body } = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const login = async (accessKey) => { const r = await call('POST', '/admin/v1/auth/login', { body: { accessKey } }); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.token; };
const today = new Date().toISOString().slice(0, 10);

// Access keys
let r = await call('GET', '/admin/v1/me');
assert.equal(r.status, 401);
r = await call('POST', '/admin/v1/auth/login', { body: { accessKey: 'ugk_aaaaaaaa_' + 'b'.repeat(32) } });
assert.equal(r.status, 401);
const S1 = await login(process.env.SUPER_KEY);
const S2 = await login(process.env.SUPER2_KEY);
r = await call('GET', '/admin/v1/me', { token: S1 });
assert.ok(r.data.permissions.includes('staff.manage'));
step('access keys: no key and a wrong key are refused; a Super Admin key signs in');

// Super Admin adds staff; each gets a personal key, shown once
const add = async (name, role) => { const x = await call('POST', '/admin/v1/staff', { token: S1, body: { name, role, reason: 'Smoke test staff' } }); assert.equal(x.status, 201, JSON.stringify(x.data)); assert.match(x.data.accessKey, /^ugk_/); return x.data; };
const support = await add('Bola Support', 'support');
const finance = await add('Halima Finance', 'finance');
const tns = await add('Ifeanyi Safety', 'tns');
const ops = await add('Sani Ops', 'ops');
const SUP = await login(support.accessKey), FIN = await login(finance.accessKey), TNS = await login(tns.accessKey), OPS = await login(ops.accessKey);
r = await call('GET', '/admin/v1/staff', { token: S1 });
assert.ok(r.data.staff.every((s) => s.keys.every((k) => !('keyHash' in k) && k.hint.endsWith('…'))));
r = await call('GET', '/admin/v1/staff', { token: SUP });
assert.equal(r.status, 403);
step('staff: Super Admin adds Support, Finance, Trust & Safety and Ops; keys are never listed; Support can\'t manage staff');

// A real user to act on
const dev = randomUUID();
r = await call('POST', '/api/auth/device', { body: { deviceId: dev, platform: 'android', name: 'Adaeze Okafor' } });
const U = r.data.token; const uid = r.data.me.id;
r = await call('POST', '/api/support', { token: U, body: { topic: 'problem', message: 'Ugent moved my meeting. Call me on 0803 123 4567 or ada@gmail.com, I am Adaeze', contact: '+2348031234567' } });
assert.equal(r.status, 201);

// Role boundaries, enforced by the server
r = await call('GET', '/admin/v1/users', { token: FIN });
assert.equal(r.status, 403);
r = await call('GET', '/admin/v1/tickets', { token: FIN });
assert.equal(r.status, 403);
r = await call('GET', '/admin/v1/usage', { token: FIN });
assert.equal(r.status, 200);
r = await call('GET', `/admin/v1/users?q=${uid}`, { token: SUP });
assert.equal(r.data.users[0].name, 'Adaeze O.');
step('roles: Finance is refused users and tickets but sees usage; Support sees users with masked names');

// Support ticket is redacted
r = await call('GET', '/admin/v1/tickets', { token: SUP });
const ticket = r.data.tickets.find((t) => t.userId === uid);
r = await call('GET', `/admin/v1/tickets/${ticket.id}`, { token: SUP });
for (const leak of ['0803', 'ada@gmail.com', 'Adaeze']) assert.equal(JSON.stringify(r.data.ticket).includes(leak), false, leak);
assert.match(r.data.ticket.contact, /•••/);
r = await call('POST', `/admin/v1/tickets/${ticket.id}`, { token: SUP, body: { action: 'reply', body: 'Thanks, we are looking into it.' } });
assert.equal(r.status, 200);
step('support: ticket text and contact are redacted; Support replies');

// Suspend really stops the user; restore lets them back
r = await call('POST', `/admin/v1/users/${uid}`, { token: SUP, body: { action: 'ban', reason: 'Trying to ban as Support' } });
assert.equal(r.status, 403);
r = await call('POST', `/admin/v1/users/${uid}`, { token: SUP, body: { action: 'suspend', reason: 'x' } });
assert.equal(r.status, 400);
r = await call('POST', `/admin/v1/users/${uid}`, { token: SUP, body: { action: 'suspend', reason: 'Checking a report about this account' } });
assert.equal(r.status, 200);
r = await call('GET', '/api/me', { token: U });
assert.equal(r.status, 401); // suspension also signed them out everywhere
r = await call('POST', '/api/auth/device', { body: { deviceId: dev, platform: 'android' } });
const U2 = r.data.token;
r = await call('GET', '/api/me', { token: U2 });
assert.equal(r.status, 403); assert.equal(r.data.error, 'account_suspended');
r = await call('POST', `/admin/v1/users/${uid}`, { token: SUP, body: { action: 'restore', reason: 'Report checked, all fine' } });
r = await call('GET', '/api/me', { token: U2 });
assert.equal(r.status, 200);
step('users: Support can\'t ban; a reason is required; suspend signs the user out and blocks them; restore lets them back');

// Force logout
r = await call('POST', `/admin/v1/users/${uid}`, { token: SUP, body: { action: 'logout', reason: 'User lost their phone' } });
r = await call('GET', '/api/me', { token: U2 });
assert.equal(r.status, 401); assert.equal(r.data.error, 'signed_out');
r = await call('POST', '/api/auth/device', { body: { deviceId: dev, platform: 'android' } });
const U3 = r.data.token;
step('users: force logout invalidates every existing session');

// Kill switches reach the user's policy and chat
r = await call('GET', '/api/config', { token: U3 });
assert.equal(r.data.policy.disabledActions.includes('addTask'), false);
assert.ok(r.data.policy.disabledActions.includes('payBill'));
r = await call('POST', '/admin/v1/controls', { token: OPS, body: { op: 'kill', targetType: 'action', targetKey: 'addTask', reason: 'Ops trying an action switch' } });
assert.equal(r.status, 403);
r = await call('POST', '/admin/v1/controls', { token: TNS, body: { op: 'kill', targetType: 'action', targetKey: 'addTask', reason: 'Testing the kill switch' } });
assert.equal(r.status, 200); const ks = r.data.id;
await new Promise((res) => setTimeout(res, 11000)); // the server caches switches for 10 s
r = await call('GET', '/api/config', { token: U3 });
assert.ok(r.data.policy.disabledActions.includes('addTask'));
r = await call('POST', '/api/chat', { token: U3, body: { message: 'Remind me to buy bread tomorrow', history: [], lang: 'en', localNow: `${today}T10:00`, state: { name: 'Ada', peak: 'morning', learn: true, focusMins: 50, events: [], tasks: [], completions: [] } } });
assert.equal(r.status, 200);
assert.equal(r.data.reply.actions.some((a) => a.type === 'addTask'), false);
assert.match(r.data.reply.text, /add a task is paused/);
r = await call('GET', `/admin/v1/activity?user=${uid}&status=blocked`, { token: TNS });
assert.ok(r.data.events.some((e) => e.actionType === 'addTask' && e.errorCode === 'ACTION_DISABLED'));
assert.equal(JSON.stringify(r.data).toLowerCase().includes('bread'), false);
r = await call('POST', '/admin/v1/controls', { token: TNS, body: { op: 'clear', id: ks, reason: 'Test finished' } });
assert.equal(r.status, 200);
step('kill switch: Ops can\'t switch off actions; Trust & Safety can; the phone\'s policy and chat drop the action; activity shows it blocked, with no content');

r = await call('POST', '/admin/v1/controls', { token: OPS, body: { op: 'kill', targetType: 'integration', targetKey: 'googleMaps', reason: 'Maps quota exhausted' } });
assert.equal(r.status, 200); const ks2 = r.data.id;
await new Promise((res) => setTimeout(res, 11000));
r = await call('POST', '/api/maps/eta', { token: U3, body: { origin: 'Yaba', destination: 'Ikeja' } });
assert.equal(r.status, 503); assert.equal(r.data.error, 'integration_paused');
await call('POST', '/admin/v1/controls', { token: OPS, body: { op: 'clear', id: ks2, reason: 'Quota reset' } });
step('kill switch: Ops pauses an integration and the server refuses it');

// Maker-checker: money actions need a second Super Admin
r = await call('POST', '/admin/v1/controls', { token: S1, body: { op: 'request_enable', key: 'buyAirtime', reason: 'Beta test of airtime' } });
assert.equal(r.status, 201); const ap = r.data.id;
r = await call('POST', `/admin/v1/approvals/${ap}`, { token: S1, body: { decision: 'approve', reason: 'Approving my own request' } });
assert.equal(r.status, 403); assert.equal(r.data.error, 'own_request');
r = await call('POST', `/admin/v1/approvals/${ap}`, { token: FIN, body: { decision: 'approve', reason: 'Finance approving' } });
assert.equal(r.status, 403);
r = await call('POST', `/admin/v1/approvals/${ap}`, { token: S2, body: { decision: 'approve', reason: 'Checked the limits, fine for beta' } });
assert.equal(r.status, 200);
await new Promise((res) => setTimeout(res, 11000));
r = await call('GET', '/api/config', { token: U3 });
assert.equal(r.data.policy.disabledActions.includes('buyAirtime'), false);
step('approvals: a money action needs a second Super Admin; nobody approves their own request; Finance can\'t approve');

// Trust level: new accounts may do calls and messages (after confirming); staff can only lower it; only the user raises it
r = await call('GET', '/api/config', { token: U3 });
assert.equal(r.data.policy.trustLevel, 2);
r = await call('POST', `/admin/v1/users/${uid}`, { token: TNS, body: { action: 'trust_lower', reason: 'Too many sends' } });
assert.equal(r.status, 200);
r = await call('GET', '/api/config', { token: U3 });
assert.equal(r.data.policy.trustLevel, 1);
r = await call('POST', '/api/me/trust', { token: U3, body: { level: 2 } });
assert.equal(r.status, 200);
assert.equal(r.data.policy.trustLevel, 2);
r = await call('POST', '/api/me/trust', { token: U3, body: { level: 5 } });
assert.equal(r.status, 400);
step('trust level: starts at 2; staff can lower it and the phone sees it; only the user can raise it again');

// Telemetry takes no free text
r = await call('POST', '/api/telemetry/actions', { token: U3, body: { events: [{ type: 'message', status: 'executed', text: 'hello Mum' }] } });
assert.equal(r.status, 400);
r = await call('POST', '/api/telemetry/actions', { token: U3, body: { events: [{ type: 'message', status: 'executed', latencyMs: 900 }] } });
assert.equal(r.status, 200);
step('telemetry: free text is rejected, content-free events are accepted');

// Incidents
r = await call('POST', '/admin/v1/incidents', { token: OPS, body: { title: 'Slow cloud replies', severity: 'SEV-2', components: 'Cloud chat', reason: 'p95 latency above 8 s' } });
assert.equal(r.status, 201); const inc = r.data.id;
r = await call('POST', `/admin/v1/incidents/${inc}`, { token: OPS, body: { action: 'resolve', body: 'Provider recovered' } });
assert.equal(r.status, 200);
r = await call('POST', '/admin/v1/incidents', { token: SUP, body: { title: 'x', severity: 'SEV-3', reason: 'Support trying' } });
assert.equal(r.status, 403);
step('incidents: Ops opens and resolves; Support can\'t');

// Privacy: deletion request processed by Support
r = await call('POST', '/api/privacy/requests', { token: U3, body: { type: 'deletion' } });
assert.equal(r.status, 201); const dr = r.data.id;
r = await call('POST', `/admin/v1/privacy/${dr}`, { token: SUP, body: { action: 'run_deletion', reason: 'User asked to delete their account' } });
assert.equal(r.status, 200);
r = await call('GET', '/api/me', { token: U3 });
assert.equal(r.status, 401);
step('privacy: the user asks for deletion; Support runs the workflow; the account is gone');

// ---------- Phase 2 ----------
const quality = await add('Kemi Quality', 'quality');
const QUAL = await login(quality.accessKey);
const dev4 = randomUUID();
r = await call('POST', '/api/auth/device', { body: { deviceId: dev4, platform: 'android', name: 'Ngozi Umeh' } });
const U4 = r.data.token; const uid4 = r.data.me.id;

// Prompts and routing: AI Quality drafts, a Super Admin approves, rollback is one step; routing is versioned
const promptText = 'You are Ugent, a calm personal assistant for people in Nigeria. '.repeat(6);
r = await call('POST', '/admin/v1/prompts', { token: QUAL, body: { op: 'draft', text: 'too short', note: 'Test draft' } });
assert.equal(r.status, 400);
r = await call('POST', '/admin/v1/prompts', { token: QUAL, body: { op: 'draft', text: promptText, note: 'Shorter Pidgin replies' } });
assert.equal(r.status, 201); const pv = r.data;
r = await call('GET', '/admin/v1/prompts', { token: SUP });
assert.equal(r.status, 403);
r = await call('POST', '/admin/v1/prompts', { token: QUAL, body: { op: 'request_publish', id: pv.id, reason: 'Evals look good' } });
assert.equal(r.status, 201); const pap = r.data.id;
r = await call('POST', `/admin/v1/approvals/${pap}`, { token: QUAL, body: { decision: 'approve', reason: 'Approving my own' } });
assert.equal(r.status, 403);
r = await call('POST', `/admin/v1/approvals/${pap}`, { token: S1, body: { decision: 'approve', reason: 'Read it, looks right' } });
assert.equal(r.status, 200);
r = await call('GET', '/admin/v1/prompts', { token: QUAL });
assert.equal(r.data.live.version, pv.version);
assert.equal(r.data.live.text, promptText.trim());
r = await call('POST', '/admin/v1/prompts', { token: QUAL, body: { op: 'rollback', version: 0, reason: 'Replies got worse' } });
assert.equal(r.status, 200);
r = await call('GET', '/admin/v1/prompts', { token: QUAL });
assert.equal(r.data.live.version, 0);
r = await call('POST', '/admin/v1/prompts', { token: QUAL, body: { op: 'routing', reason: 'Try a faster model', routing: { model: 'gpt-4', effort: 'low', maxTokens: 4096, timeoutMs: 20000, cloudEnabled: true } } });
assert.equal(r.status, 400);
r = await call('POST', '/admin/v1/prompts', { token: FIN, body: { op: 'routing', reason: 'Cheaper', routing: { model: 'claude-haiku-5-5', effort: 'low', maxTokens: 4096, timeoutMs: 20000, cloudEnabled: true } } });
assert.equal(r.status, 403);
r = await call('POST', '/admin/v1/prompts', { token: QUAL, body: { op: 'routing', reason: 'Try a faster model', routing: { model: 'claude-sonnet-5-5', effort: 'low', maxTokens: 4096, timeoutMs: 20000, cloudEnabled: true } } });
assert.equal(r.status, 200);
r = await call('GET', '/admin/v1/prompts', { token: QUAL });
assert.equal(r.data.routing.model, 'claude-sonnet-5-5');
await call('POST', '/admin/v1/prompts', { token: QUAL, body: { op: 'routing', reason: 'Back to the default', routing: { model: 'claude-opus-5-5', effort: 'low', maxTokens: 4096, timeoutMs: 30000, cloudEnabled: true } } });
r = await call('POST', '/api/chat', { token: U4, body: { message: 'Remind me to buy bread tomorrow', history: [], lang: 'en', localNow: `${today}T09:00`, state: { events: [], tasks: [], completions: [], peak: 'morning', learn: true, focusMins: 50, name: 'Ngozi' } } });
assert.equal(r.status, 200);
step('prompts: AI Quality drafts, only another person approves it live, rollback is immediate; routing is checked, versioned and limited to allowed models');

// Support inboxes: a mock WhatsApp/email service records what Ugent sends
const sent = [];
const waFrom = '23480' + String(Date.now()).slice(-8), mailFrom = `kofi${Date.now()}@example.com`;
const mock = createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { sent.push({ url: req.url, headers: req.headers, body: JSON.parse(b || '{}') }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); }); });
await new Promise((res) => mock.listen(8099, '127.0.0.1', res));
const waPost = async (text) => {
  const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: process.env.SUPPORT_WA_PHONE_NUMBER_ID }, messages: [{ from: waFrom, type: 'text', text: { body: text } }] } }] }] });
  const sig = 'sha256=' + createHmac('sha256', process.env.WA_APP_SECRET).update(raw).digest('hex');
  const res = await fetch(BASE + '/api/webhooks/whatsapp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
  return res.status;
};
assert.equal(await waPost('Hello, Ugent is not syncing. My code is 482193'), 200);
assert.equal(await waPost('Still not working'), 200);
r = await call('GET', '/admin/v1/tickets', { token: SUP });
const waT = r.data.tickets.find((t) => t.channel === 'whatsapp' && t.status === 'open');
assert.ok(waT && waT.messages === 2 && !waT.preview.includes('482193') && !JSON.stringify(r.data).includes(waFrom));
r = await call('POST', `/admin/v1/tickets/${waT.id}`, { token: SUP, body: { action: 'reply', body: 'Sorry about that. Please update the app.' } });
assert.equal(r.data.delivery, 'sent');
assert.ok(sent.some((x) => x.url.includes(`/${process.env.SUPPORT_WA_PHONE_NUMBER_ID}/messages`) && x.body.to === waFrom));
const emailHook = (token, b) => fetch(`${BASE}/api/webhooks/support-email?token=${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
assert.equal((await emailHook('wrong', { From: 'kofi@example.com', Subject: 'x', TextBody: 'y' })).status, 401);
assert.equal((await emailHook(process.env.SUPPORT_EMAIL_INBOUND_TOKEN, { From: mailFrom.replace('kofi', 'Kofi'), Subject: 'Cancel Pro', TextBody: 'How do I cancel?' })).status, 200);
r = await call('GET', '/admin/v1/tickets', { token: SUP });
const emT = r.data.tickets.find((t) => t.channel === 'email' && t.status === 'open');
r = await call('POST', `/admin/v1/tickets/${emT.id}`, { token: SUP, body: { action: 'reply', body: 'Open Google Play, then Subscriptions.' } });
assert.equal(r.data.delivery, 'sent');
assert.ok(sent.some((x) => x.url === '/email' && x.body.To === mailFrom && x.headers['x-postmark-server-token']));
step('support inboxes: WhatsApp and email messages become tickets (redacted, threaded by contact); replies go out on the same channel');

// Shared content: the user shares chat messages with consent; staff open them only with a reason, and it is logged
r = await call('POST', '/api/support', { token: U4, body: { topic: 'problem', message: 'It moved my meeting without asking', shared: { consent: true, messages: [{ role: 'user', text: 'Move my 4pm with Kemi, OTP 482193' }, { role: 'assistant', text: 'Done, moved to 5pm.' }] } } });
assert.equal(r.status, 201); assert.equal(r.data.shared, true); const appT = r.data.id;
r = await call('GET', `/admin/v1/tickets/${appT}`, { token: SUP });
assert.equal(r.data.shared[0].items, 2); assert.ok(!JSON.stringify(r.data).includes('Kemi'));
r = await call('POST', `/admin/v1/tickets/${appT}/shared`, { token: FIN, body: { reason: 'Curious about it' } });
assert.equal(r.status, 403);
r = await call('POST', `/admin/v1/tickets/${appT}/shared`, { token: SUP, body: { reason: '' } });
assert.equal(r.status, 400);
r = await call('POST', `/admin/v1/tickets/${appT}/shared`, { token: SUP, body: { reason: 'Checking what Ugent did with the meeting' } });
assert.equal(r.status, 200); assert.equal(r.data.items.length, 2); assert.ok(r.data.items[0].text.includes('Kemi') && !r.data.items[0].text.includes('482193'));
r = await call('POST', `/admin/v1/tickets/${appT}`, { token: SUP, body: { action: 'reply', body: 'We found the cause, thank you.' } });
assert.equal(r.data.delivery, 'app');
r = await call('GET', '/api/support', { token: U4 });
assert.ok(r.data.requests[0].messages.some((m) => m.from === 'support' && m.body.includes('found the cause')));
r = await call('POST', `/api/support/${appT}`, { token: U4, body: { text: 'Thanks!' } });
assert.equal(r.status, 200);
step('shared content: stored encrypted with consent; staff need the right role and a reason to open it; replies reach the app and the user can answer');

// Error tracking: content-free phone reports, grouped; Ops resolves; it reopens if it happens again
const crash = { name: 'TypeError', screen: '/(tabs)/chat', frames: ['chat.tsx:120', 'useRunActions.ts:31'], fatal: false, appVersion: '1.4.0', platform: 'android' };
r = await call('POST', '/api/telemetry/errors', { token: U4, body: { errors: [{ ...crash, message: 'Cannot read name of Ngozi' }] } });
assert.equal(r.status, 400);
r = await call('POST', '/api/telemetry/errors', { token: U4, body: { errors: [crash, crash] } });
assert.equal(r.status, 200);
r = await call('GET', '/admin/v1/errors', { token: OPS });
const grp = r.data.groups.find((g) => g.source === 'app' && g.place === '/(tabs)/chat');
assert.ok(grp && grp.count >= 2 && grp.last24h >= 2);
r = await call('POST', `/admin/v1/errors/${grp.fingerprint}`, { token: QUAL, body: { action: 'resolve', reason: 'Fixed in 1.4.1' } });
assert.equal(r.status, 403);
r = await call('POST', `/admin/v1/errors/${grp.fingerprint}`, { token: OPS, body: { action: 'resolve', reason: 'Fixed in 1.4.1' } });
assert.equal(r.status, 200);
await call('POST', '/api/telemetry/errors', { token: U4, body: { errors: [crash] } });
r = await call('GET', '/admin/v1/errors', { token: OPS });
assert.equal(r.data.groups.find((g) => g.fingerprint === grp.fingerprint).status, 'open');
step('errors: phone reports carry no message text, group by place, and a resolved error reopens when it happens again');

// Retention: policy is versioned and bounded; the scheduled job rolls up and removes old detail, and clears closed tickets
const sql = postgres(process.env.DATABASE_URL, { max: 1 });
await sql`update action_events set at = now() - interval '40 days' where user_id = ${uid4}`;
await call('POST', `/admin/v1/tickets/${appT}`, { token: SUP, body: { action: 'status', status: 'closed', reason: 'Answered' } });
await sql`update support_requests set closed_at = now() - interval '20 days' where id = ${appT}`;
r = await call('POST', '/admin/v1/retention', { token: SUP, body: { op: 'run', reason: 'Trying it' } });
assert.equal(r.status, 403);
r = await call('POST', '/admin/v1/retention', { token: S1, body: { op: 'set', reason: 'Shorter audit', policy: { actionEventsDays: 30, usageRecordsDays: 30, waInboxDays: 30, errorEventsDays: 30, closedTicketDays: 14, sessionsDays: 30, auditYears: 3 } } });
assert.equal(r.status, 400);
assert.equal((await fetch(BASE + '/api/cron/retention', { method: 'POST', headers: { authorization: 'Bearer wrong' } })).status, 401);
const cron = await fetch(BASE + '/api/cron/retention', { method: 'POST', headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
const cr = await cron.json();
assert.equal(cron.status, 200); assert.ok(cr.result.actionEvents >= 1 && cr.result.ticketsCleared >= 1 && cr.result.sharedContent >= 1);
const [rolled] = await sql`select coalesce(sum(count), 0)::int as n from action_daily`;
assert.ok(rolled.n >= 1);
r = await call('GET', `/admin/v1/tickets/${appT}`, { token: S1 });
assert.equal(r.data.ticket.purged, true); assert.equal(r.data.shared.length, 0); assert.equal(r.data.thread.length, 0);
r = await call('GET', '/admin/v1/retention', { token: SUP });
assert.equal(r.status, 200); assert.ok(r.data.runs[0].ok);
step('retention: bounded, versioned policy; the scheduled clean-up keeps daily totals, removes old activity and clears closed conversations and shared content');

// Emergency access: two people, a strong reason, 2 hours, the requester only, every view logged, visible to the user
r = await call('POST', '/admin/v1/emergency', { token: SUP, body: { userId: uid4, reason: 'Need to see their data now please' } });
assert.equal(r.status, 403);
r = await call('POST', '/admin/v1/emergency', { token: TNS, body: { userId: uid4, reason: 'Urgent' } });
assert.equal(r.status, 400);
r = await call('POST', '/admin/v1/emergency', { token: TNS, body: { userId: uid4, reason: 'Police report: account used to threaten someone; need server-held messages now' } });
assert.equal(r.status, 201); const eap = r.data.id;
r = await call('POST', `/admin/v1/approvals/${eap}`, { token: TNS, body: { decision: 'approve', reason: 'Approving myself' } });
assert.equal(r.status, 403);
r = await call('POST', `/admin/v1/approvals/${eap}`, { token: S2, body: { decision: 'approve', reason: 'Saw the police reference' } });
assert.equal(r.status, 200);
r = await call('GET', `/admin/v1/emergency?userId=${uid4}`, { token: TNS });
const grant = r.data.grants[0]; assert.ok(grant);
r = await call('GET', `/admin/v1/emergency/${grant.id}`, { token: S1 });
assert.equal(r.status, 403);
r = await call('GET', `/admin/v1/emergency/${grant.id}`, { token: TNS });
assert.equal(r.status, 200); assert.equal(r.data.user.name, 'Ngozi Umeh'); assert.ok(r.data.notOnServer);
r = await call('GET', '/api/me/export', { token: U4 });
assert.equal(r.data.emergencyAccessByUgentStaff.length, 1);
r = await call('POST', `/admin/v1/emergency/${grant.id}`, { token: TNS, body: { action: 'end' } });
assert.equal(r.status, 200);
r = await call('GET', `/admin/v1/emergency/${grant.id}`, { token: TNS });
assert.equal(r.status, 403);
r = await call('GET', `/admin/v1/audit?target=${uid4}`, { token: S1 });
assert.ok(['emergency.request', 'emergency.view', 'emergency.end'].every((a) => r.data.entries.some((e) => e.action === a)));
step('emergency access: needs a strong reason and a second Super Admin, works for the requester only, is logged on every view, ends early, and the user sees it in their export');
await sql.end(); mock.close();

// Audit trail and revoking a key
r = await call('GET', '/admin/v1/audit?view=controls', { token: S1 });
assert.ok(r.data.entries.some((e) => e.action === 'controls.kill' && e.reason === 'Testing the kill switch'));
assert.ok(r.data.entries.some((e) => e.action === 'approval.approve'));
r = await call('GET', '/admin/v1/audit', { token: SUP });
assert.equal(r.status, 403);
const sup = (await call('GET', '/admin/v1/staff', { token: S1 })).data.staff.find((s) => s.name === 'Bola Support');
r = await call('POST', `/admin/v1/staff/${sup.id}`, { token: S1, body: { action: 'revoke_key', keyId: sup.keys[0].id, reason: 'Laptop lost' } });
assert.equal(r.status, 200);
r = await call('GET', '/admin/v1/users', { token: SUP });
assert.equal(r.status, 401);
step('audit: every change is logged with its reason; Support can\'t read the audit log; a revoked key ends its session');

console.log(`\nAll ${passed} admin checks passed.`);
