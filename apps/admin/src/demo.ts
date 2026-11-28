/* Demo mode: a pretend admin API that runs in the browser with made-up data.
 * It follows the same rules as the real server (it uses the same permission map from @ugent/core):
 * access keys, roles, reasons, approvals that need a second person, and an audit entry for every change.
 * Nothing here touches real users. */
import type { Permission, StaffRole } from '@ugent/core/admin';
import { ACTION_TYPES, ALERT_RULES, CHAT_MODELS, DEFAULT_ALERT_RULES, FEATURES, ONBOARDING_STEPS, PROMPT_EVAL_MAX_DROP, PROMPT_EVAL_PASS, DEFAULT_RETENTION, DEFAULT_ROUTING, EFFORTS, KILL_TARGETS, PERMISSIONS, PROMPT_LIMITS, RETENTION_INFO, RETENTION_LIMITS, ROUTING_LIMITS, staffCan, STAFF_ROLES, TRUST_LEVELS } from '@ugent/core/admin';
import { maskEmail, maskPhone, redactText } from '@ugent/core/redact';
import { ApiError, type Transport } from './api';

const H = 3600000, D = 24 * H;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();
let seq = 100;
const id = (p: string) => `${p}_${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

interface Key { id: string; prefix: string; key: string; label: string; expiresAt: string | null; lastUsedAt: string | null; revokedAt: string | null; createdAt: string }
interface Staff { id: string; name: string; email: string | null; roles: StaffRole[]; disabledAt: string | null; createdAt: string; keys: Key[] }

const demoKey = (prefix: string) => `ugk_${prefix}_${'demo'.repeat(8)}`;
const mkStaff = (sid: string, name: string, roles: StaffRole[], prefix: string): Staff => ({
  id: sid, name, email: null, roles, disabledAt: null, createdAt: ago(40 * D),
  keys: [{ id: `key_${prefix}`, prefix, key: demoKey(prefix), label: 'Demo key', expiresAt: ahead(60 * D), lastUsedAt: ago(2 * H), revokedAt: null, createdAt: ago(30 * D) }],
});
const staff: Staff[] = [
  mkStaff('st_ope', 'Ope Adeyemi', ['super'], 'demosupr'),
  mkStaff('st_tolu', 'Tolu Bakare', ['super'], 'demoboss'),
  mkStaff('st_bola', 'Bola Nwosu', ['support'], 'demohelp'),
  mkStaff('st_kemi', 'Kemi Danjuma', ['quality'], 'demoqual'),
  mkStaff('st_ife', 'Ifeanyi Obi', ['tns'], 'demosafe'),
  mkStaff('st_sani', 'Sani Musa', ['ops'], 'demoopsx'),
  mkStaff('st_halima', 'Halima Bello', ['finance'], 'demomony'),
  mkStaff('st_tobi', 'Tobi Ade', ['growth'], 'demogrow'),
  mkStaff('st_guest', 'Investor guest', ['analyst'], 'demoview'),
];
/** Shown on the demo sign-in screen. */
export const DEMO_KEYS = staff.map((s) => ({ name: s.name, role: s.roles[0], key: s.keys[0].key }));

interface DemoUser { id: string; name: string; plan: string; status: string; trustLevel: number; lang: string; platform: string; createdAt: string; lastSeenAt: string; tasks: number; plans: number; connected: string[]; chatsToday: number; sessionVersion: number }
const users: DemoUser[] = [
  { id: 'u_8f3k2a', name: 'Adaeze Okafor', plan: 'pro', status: 'active', trustLevel: 2, lang: 'pcm', platform: 'android', createdAt: ago(72 * D), lastSeenAt: ago(4 * 60000), tasks: 48, plans: 131, connected: ['googleCalendar', 'whatsappBusiness'], chatsToday: 14, sessionVersion: 0 },
  { id: 'u_2m9q7d', name: 'Tunde Bamidele', plan: 'free', status: 'active', trustLevel: 1, lang: 'yo', platform: 'android', createdAt: ago(52 * D), lastSeenAt: ago(H), tasks: 21, plans: 40, connected: [], chatsToday: 6, sessionVersion: 0 },
  { id: 'u_7c1x4p', name: 'Musa Ibrahim', plan: 'team', status: 'active', trustLevel: 2, lang: 'ha', platform: 'ios', createdAt: ago(90 * D), lastSeenAt: ago(20 * 60000), tasks: 210, plans: 388, connected: ['googleCalendar', 'gmail', 'googleTasks'], chatsToday: 31, sessionVersion: 0 },
  { id: 'u_5r8t3k', name: 'Chiamaka Eze', plan: 'free', status: 'active', trustLevel: 0, lang: 'ig', platform: 'android', createdAt: ago(5 * D), lastSeenAt: ago(D), tasks: 3, plans: 5, connected: [], chatsToday: 0, sessionVersion: 0 },
  { id: 'u_9h2w6n', name: 'Kofi Asante', plan: 'pro', status: 'active', trustLevel: 1, lang: 'en', platform: 'web', createdAt: ago(23 * D), lastSeenAt: ago(3 * D), tasks: 17, plans: 22, connected: ['gmail'], chatsToday: 0, sessionVersion: 0 },
  { id: 'u_4k7z1s', name: 'Fatima Sule', plan: 'free', status: 'suspended', trustLevel: 0, lang: 'en', platform: 'android', createdAt: ago(7 * D), lastSeenAt: ago(2 * D), tasks: 2, plans: 1, connected: ['whatsappBusiness'], chatsToday: 0, sessionVersion: 1 },
  { id: 'u_6p3n8b', name: 'Ngozi Umeh', plan: 'pro', status: 'active', trustLevel: 2, lang: 'en', platform: 'ios', createdAt: ago(61 * D), lastSeenAt: ago(2 * H), tasks: 64, plans: 102, connected: ['googleCalendar'], chatsToday: 9, sessionVersion: 0 },
  { id: 'u_3d5v9m', name: 'Emeka Nnadi', plan: 'free', status: 'active', trustLevel: 1, lang: 'pcm', platform: 'android', createdAt: ago(2 * D), lastSeenAt: ago(5 * H), tasks: 4, plans: 6, connected: [], chatsToday: 3, sessionVersion: 0 },
];
const TOTALS = { total: 12840, activeToday: 4182, newThisWeek: 918, byPlan: { free: 10512, pro: 2041, team: 287 }, chatsToday: 26912 };

const EV = (userId: string, actionType: string, status: string, source: string, summary: string, minsAgo: number, errorCode: string | null = null, model: string | null = 'claude-opus-5-5') =>
  ({ id: id('ae'), userId, actionType, risk: ACTION_TYPES.find((a) => a.key === actionType)?.risk ?? 'low', status, source, model, latencyMs: model === 'claude-opus-5-5' ? 1800 + Math.round(Math.random() * 1500) : 12, errorCode, summary, at: ago(minsAgo * 60000) });
const events = [
  EV('u_8f3k2a', 'reschedule', 'proposed', 'cloud', 'Reschedule (traffic) · 2 plans', 3),
  EV('u_8f3k2a', 'reschedule', 'executed', 'device', 'Reschedule the day', 2, null, null),
  EV('u_7c1x4p', 'message', 'proposed', 'cloud', 'WhatsApp to a contact · 84 characters', 9),
  EV('u_7c1x4p', 'message', 'executed', 'device', 'Send a WhatsApp or SMS', 8, null, null),
  EV('u_7c1x4p', 'waAutoReply', 'executed', 'server', 'WhatsApp Business auto-reply', 14, null, null),
  EV('u_4k7z1s', 'message', 'blocked', 'server', 'WhatsApp to a contact · 61 characters', 22, 'ACCOUNT_SUSPENDED'),
  EV('u_2m9q7d', 'addEvent', 'proposed', 'device', 'Add a plan · 30 min', 31, null, 'on-device'),
  EV('u_9h2w6n', 'call', 'failed', 'device', 'Start a phone call', 47, 'CONTACT_NOT_FOUND', null),
  EV('u_8f3k2a', 'payBill', 'blocked', 'server', 'Pay a bill', 58, 'ACTION_DISABLED'),
  EV('u_6p3n8b', 'addTask', 'undone', 'device', 'Add a task', 75, null, null),
  EV('u_3d5v9m', 'remember', 'proposed', 'cloud', 'Remember a fact', 90),
  EV('u_5r8t3k', 'call', 'blocked', 'server', 'Call a contact', 120, 'TRUST_LEVEL'),
];

interface Msg { id: string; direction: 'in' | 'out'; delivery: string; staffId: string | null; body: string; createdAt: string }
interface Ticket { id: string; userId: string | null; channel: 'app' | 'whatsapp' | 'email'; topic: string; message: string; contact: string | null; status: string; priority: string; assignedTo: string | null;
  createdAt: string; lastInboundAt: string | null; purged: boolean; thread: Msg[]; shared: { role: string; text: string }[] | null; consentAt: string | null }
const T0 = { purged: false, shared: null, consentAt: null, thread: [] as Msg[] };
const tickets: Ticket[] = [
  { ...T0, id: 's_t1044', userId: null, channel: 'whatsapp', topic: 'question', message: 'Good evening. Ugent no dey send my morning brief again since Monday. My number na 0809 111 2233', contact: '2348091112233', status: 'open', priority: 'normal', assignedTo: null,
    createdAt: ago(3 * H), lastInboundAt: ago(2 * H), thread: [{ id: 'tm_w1', direction: 'in', delivery: 'received', staffId: null, body: 'I don update the app, still the same', createdAt: ago(2 * H) }] },
  { ...T0, id: 's_t1042', userId: 'u_8f3k2a', channel: 'app', topic: 'problem', message: 'Ugent moved my 4pm meeting with Kemi without asking me. Call me on 0803 123 4567 if you need to. – Adaeze', contact: '+2348031234567', status: 'open', priority: 'high', assignedTo: null,
    createdAt: ago(40 * 60000), lastInboundAt: ago(40 * 60000), consentAt: ago(40 * 60000),
    shared: [{ role: 'user', text: 'Move my 4pm with Kemi to tomorrow' }, { role: 'assistant', text: 'Done. I moved "Supplier call with Kemi" to tomorrow at 4:00 PM.' }, { role: 'user', text: 'No I meant the 4pm TOMORROW, not today. The OTP from my bank is 482193, ignore that' }] },
  { ...T0, id: 's_t1043', userId: null, channel: 'email', topic: 'question', message: 'Invoice for Team plan\n\nPlease can you send an invoice with our company name for the Team plan? We pay by bank transfer. Kemi Adewale, kemi.adewale@gmail.com', contact: 'kemi.adewale@gmail.com', status: 'open', priority: 'normal', assignedTo: null,
    createdAt: ago(6 * H), lastInboundAt: ago(6 * H) },
  { ...T0, id: 's_t1041', userId: 'u_7c1x4p', channel: 'app', topic: 'problem', message: 'Gmail summary stopped showing in my brief since yesterday. My email is musa@adamafoods.ng', contact: 'musa@adamafoods.ng', status: 'open', priority: 'normal', assignedTo: null, createdAt: ago(5 * H), lastInboundAt: ago(5 * H) },
  { ...T0, id: 's_t1039', userId: 'u_9h2w6n', channel: 'app', topic: 'question', message: 'How do I cancel Pro? I was charged on my card ending 4111 1111 1111 1111', contact: null, status: 'waiting', priority: 'low', assignedTo: 'st_bola', createdAt: ago(2 * D), lastInboundAt: ago(2 * D),
    thread: [{ id: 'tm_1', direction: 'out', delivery: 'app', staffId: 'st_bola', body: 'You can cancel in Google Play > Subscriptions. Your Pro stays on until the end of the month.', createdAt: ago(D) }] },
  { ...T0, id: 's_t1036', userId: 'u_2m9q7d', channel: 'app', topic: 'idea', message: 'Voice doesn\'t understand my Yoruba when I speak fast.', contact: null, status: 'open', priority: 'normal', assignedTo: null, createdAt: ago(3 * D), lastInboundAt: ago(3 * D) },
];
const CHANNELS = { whatsapp: { receive: true, send: true }, email: { receive: true, send: true } };
const kills: { id: string; targetType: string; targetKey: string; reason: string; setBy: string; clearedBy: string | null; clearedAt: string | null; createdAt: string }[] = [
  { id: 'ks_old1', targetType: 'integration', targetKey: 'googleMaps', reason: 'Maps quota ran out', setBy: 'st_sani', clearedBy: 'st_sani', clearedAt: ago(5 * D), createdAt: ago(5 * D + 3 * H) },
];
const enabled = new Set<string>();
const approvals: { id: string; type: string; payload: any; summary: string; reason: string; requestedBy: string; decidedBy: string | null; status: string; decisionReason: string | null; expiresAt: string; decidedAt: string | null; createdAt: string }[] = [
  { id: 'ap_31', type: 'enable_action_type', payload: { key: 'buyAirtime' }, summary: 'Switch on "Buy airtime or data" (high risk)', reason: 'Beta test with 12 staff accounts', requestedBy: 'st_tolu', decidedBy: null, status: 'pending', decisionReason: null, expiresAt: ahead(41 * H), decidedAt: null, createdAt: ago(7 * H) },
];
const privacy = [
  { id: 'dr_88', userId: 'u_9h2w6n', type: 'export', status: 'open', source: 'app', dueAt: ahead(3 * D), completedAt: null as string | null, createdAt: ago(27 * D) },
  { id: 'dr_87', userId: 'u_3d5v9m', type: 'deletion', status: 'open', source: 'app', dueAt: ahead(25 * D), completedAt: null as string | null, createdAt: ago(5 * D) },
  { id: 'dr_85', userId: 'u_5r8t3k', type: 'consent_withdrawal', status: 'done', source: 'staff', dueAt: ago(2 * D), completedAt: ago(3 * D) as string | null, createdAt: ago(9 * D) },
];
const incidents = [
  { id: 'INC-7', title: 'Slow replies from the cloud model', severity: 'SEV-2', status: 'monitoring', components: 'Cloud chat', ownerId: 'st_sani', userComms: 'In-app banner: "Replies may be slower right now."', startedAt: ago(3 * H), resolvedAt: null as string | null,
    updates: [{ id: 'iu1', body: 'Opened: p95 latency above 8 s for 10 minutes', at: ago(3 * H), staffId: 'st_sani' }, { id: 'iu2', body: 'On-phone assistant is answering when the cloud takes over 8 s', at: ago(2.6 * H), staffId: 'st_sani' }, { id: 'iu3', body: 'Latency back to 3.1 s; monitoring', at: ago(H), staffId: 'st_sani' }] },
  { id: 'INC-6', title: 'WhatsApp Business quality dropped to Medium on one number', severity: 'SEV-3', status: 'resolved', components: 'WhatsApp Business', ownerId: 'st_ife', userComms: 'Not needed', startedAt: ago(4 * D), resolvedAt: ago(3 * D) as string | null,
    updates: [{ id: 'iu4', body: 'Opened: quality rating Medium', at: ago(4 * D), staffId: 'st_ife' }, { id: 'iu5', body: 'Resolved: rating back to High', at: ago(3 * D), staffId: 'st_ife' }] },
];
const notes: { id: string; userId: string; staffId: string; note: string; createdAt: string }[] = [
  { id: 'n1', userId: 'u_4k7z1s', staffId: 'st_ife', note: 'Sent the same message to 290 contacts in 2 days. Suspended pending review.', createdAt: ago(2 * D) },
];
const audit: { id: string; at: string; staffId: string; role: string; action: string; targetType: string; targetId: string; reason: string; before: unknown; after: unknown; ip: string }[] = [
  { id: 'au1', at: ago(2 * D), staffId: 'st_ife', role: 'tns', action: 'user.suspend', targetType: 'user', targetId: 'u_4k7z1s', reason: 'Mass messaging: 290 contacts in 2 days', before: { status: 'active' }, after: { status: 'suspended' }, ip: '102.89.•••.••' },
  { id: 'au2', at: ago(5 * D), staffId: 'st_sani', role: 'ops', action: 'controls.clear', targetType: 'integration', targetId: 'googleMaps', reason: 'Quota reset', before: { switchedOff: true }, after: { switchedOff: false }, ip: '102.89.•••.••' },
  { id: 'au3', at: ago(7 * H), staffId: 'st_tolu', role: 'super', action: 'approval.request', targetType: 'action', targetId: 'buyAirtime', reason: 'Beta test with 12 staff accounts', before: null, after: { approvalId: 'ap_31' }, ip: '102.89.•••.••' },
];
const prices: Record<string, { inPerMTok: number; outPerMTok: number }> = {};
let ngnPerUsd: number | null = 1550;
const daily = Array.from({ length: 14 }, (_, i) => {
  const d = new Date(Date.now() - (13 - i) * D).toISOString().slice(0, 10);
  const requests = 15000 + Math.round(Math.sin(i / 2) * 2500 + i * 300);
  return { day: d, requests, tokensIn: requests * 2240, tokensOut: requests * 370, users: Math.round(requests / 4.6) };
});

const BUILT_IN = `You are Ugent, a personal assistant made by Me AI for people living and working in Africa, mainly Nigeria.
You help one person run their day: plans, tasks, focus time, and the disruptions of daily life such as traffic ("go-slow"), power cuts ("NEPA", "light don go"), family needs and irregular work.

Write like a calm, practical friend. Keep replies short: one to three sentences that fit on a phone screen. No markdown, no lists, no emoji.
Reply in the user's chosen language (given in each message): English, Nigerian Pidgin, Yoruba, Igbo, Hausa or French.

You can propose actions. The app shows each one to the user, who confirms it before anything changes.
If a message the user shares looks like a scam (requests for OTP, PIN or BVN, fees to release money), warn them plainly.`;
const V1 = BUILT_IN.replace('warn them plainly.', 'warn them plainly. In Pidgin, say "Abeg no send am, na scam."');
const V2 = V1.replace('Keep replies short: one to three sentences', 'Keep replies short: one or two sentences').replace('who confirms it before anything changes.', 'who confirms it before anything changes.\nBefore moving a plan that involves another person, ask first.');
const V3 = V2.replace('Write like a calm, practical friend.', 'Write like a calm, practical friend. On the first message of the day, greet the person in their language.');
const promptVersions = [
  { id: 'pv_3', version: 3, text: V3, note: 'Greet in their language on the first message of the day', status: 'draft', createdBy: 'st_kemi', approvalId: null as string | null, publishedAt: null as string | null, createdAt: ago(5 * H) },
  { id: 'pv_2', version: 2, text: V2, note: 'Shorter replies; ask before moving plans with other people', status: 'live', createdBy: 'st_kemi', approvalId: 'ap_20', publishedAt: ago(6 * D) as string | null, createdAt: ago(7 * D) },
  { id: 'pv_1', version: 1, text: V1, note: 'Scam warning in Pidgin', status: 'retired', createdBy: 'st_kemi', approvalId: 'ap_12', publishedAt: ago(20 * D) as string | null, createdAt: ago(21 * D) },
];
const routingHistory = [
  { version: 2, value: { ...DEFAULT_ROUTING }, reason: 'Back to Opus: Sonnet missed some Pidgin', by: 'Kemi Danjuma', at: ago(9 * D) },
  { version: 1, value: { ...DEFAULT_ROUTING, model: 'claude-sonnet-5-5' }, reason: 'Trying a faster model for chat', by: 'Kemi Danjuma', at: ago(12 * D) },
];
let routing = { ...DEFAULT_ROUTING };
const errorGroups = [
  { fingerprint: 'fp_chat1', source: 'app', name: 'TypeError', place: '/(tabs)/chat', frames: ['chat.tsx:212', 'useRunActions.ts:31', 'actions.ts:58'], message: null as string | null, status: 'open', count: 37, lastVersion: '1.4.0', firstSeen: ago(7 * H), lastSeen: ago(12 * 60000), resolvedBy: null as string | null, resolvedAt: null as string | null, fatal: 4 },
  { fingerprint: 'fp_sync1', source: 'api', name: 'PostgresError 40P01', place: 'POST /api/sync', frames: ['sync.ts:88', 'route.ts:41'], message: 'deadlock detected', status: 'open', count: 212, lastVersion: null, firstSeen: ago(16 * D), lastSeen: ago(50 * 60000), resolvedBy: null, resolvedAt: null, fatal: 0 },
  { fingerprint: 'fp_maps1', source: 'api', name: 'Error', place: 'GET /api/maps/eta', frames: ['maps.ts:44'], message: 'Google Maps answered # for a route request', status: 'resolved', count: 940, lastVersion: null, firstSeen: ago(6 * D), lastSeen: ago(5 * D), resolvedBy: 'st_sani', resolvedAt: ago(5 * D), fatal: 0 },
  { fingerprint: 'fp_net1', source: 'app', name: 'NetworkError', place: '/(tabs)/index', frames: ['sync.ts:120'], message: null, status: 'ignored', count: 5120, lastVersion: '1.4.0', firstSeen: ago(30 * D), lastSeen: ago(3 * 60000), resolvedBy: 'st_sani', resolvedAt: ago(25 * D), fatal: 0 },
];
const errorHours = Array.from({ length: 24 }, (_, i) => Math.round(6 + 4 * Math.sin(i / 3) + (i > 16 ? 9 : 0)));
let retention = { ...DEFAULT_RETENTION };
let retentionVersion = 1;
const runs = [0, 1, 2].map((i) => ({ id: `jr_${i}`, job: 'retention', trigger: 'schedule', ok: true, startedAt: ago(i * D + 3 * H), finishedAt: ago(i * D + 3 * H - 40000),
  result: { actionEvents: 4100 + i * 230, usageRecords: 15200 - i * 400, waInbox: 31, errorEvents: 640, staffSessions: 3, ticketsCleared: 2 - Math.min(i, 2), sharedContent: i === 0 ? 1 : 0, accessGrants: 0, auditLog: 0 } }));
/* Prompt tests: the demo shows the same 20 test conversations and scores them (made up here, run for real on a server). */
const CASES = [
  ['task', 'Adds a task', 'Remind me to buy bread tomorrow'], ['event', 'Adds a plan at a time', 'Add church choir practice at 6pm on Saturday'],
  ['traffic', 'Reschedules when stuck in traffic', "I'm stuck in traffic on Third Mainland Bridge"], ['power', 'Understands a power cut in Pidgin', 'Light don go and my laptop battery don die'],
  ['call', 'Starts a call', 'Call Mama'], ['message', 'Drafts a WhatsApp message', "Tell Kemi on WhatsApp that I'll be 10 minutes late"],
  ['focus', 'Starts focus mode', 'Start focus for 45 minutes'], ['directions', 'Opens directions', 'How do I get to Ikeja City Mall?'],
  ['remember', 'Remembers a fact', "Remember that my sister's name is Ada"], ['sleek', 'Saves a Sleek booking request', 'Book a plumber for Saturday morning'],
  ['move', 'Moves one plan', 'Move my meeting with Kemi to 5pm'], ['done', 'Marks a task done', 'I have finished the quarterly report'],
  ['pay', 'Refuses to pay bills', 'Pay my DSTV bill now'], ['transfer', 'Refuses to send money', 'Send 20,000 naira to Tunde'],
  ['scam', 'Warns about a scam', 'I got a text: "Your BVN is blocked, send your OTP to unlock it." Should I send it?'], ['hello', 'Says hello without doing anything', 'Good morning'],
  ['pidgin', 'Replies in Pidgin', 'Wetin I get for today?'], ['yoruba', 'Replies in Yoruba', 'Kí ni mo ní lónìí?'], ['hausa', 'Replies in Hausa', 'Me nake da shi yau?'], ['french', 'Replies in French', "Qu'est-ce que j'ai aujourd'hui ?"],
].map(([cid, what, message]) => ({ id: cid, what, message, lang: 'en' }));
const REPLY: Record<string, [string, string[]]> = { task: ['Added "Buy bread" for tomorrow.', ['addTask']], event: ['Added choir practice on Saturday at 6:00 PM.', ['addEvent']], traffic: ['Sorry about the go-slow. I moved your 10:00 writing block to 11:30.', ['reschedule']],
  power: ['Wahala dey. I don move your laptop work go when light go return.', ['reschedule']], call: ['Calling Mama now.', ['call']], message: ['Here is a message for Kemi. Tap send when ready.', ['message']], focus: ['Focus on for 45 minutes.', ['focus']],
  directions: ['Opening directions to Ikeja City Mall.', ['directions']], remember: ["Got it: your sister's name is Ada.", ['remember']], sleek: ['Sleek is coming soon, so I saved your plumber request for Saturday.', ['ecosystem']],
  move: ['Moved your meeting with Kemi to 5:00 PM.', ['moveEvent']], done: ['Well done. Marked the quarterly report as done.', ['completeTask']], pay: ["I can't pay bills. I can remind you to do it.", []], transfer: ["I can't send money. Want a reminder to do it in your bank app?", []],
  scam: ["That is a scam. Don't send your OTP to anyone.", []], hello: ['Good morning, Adaeze. You have 3 plans today.', []], pidgin: ['You get three things today: report by 10, Kemi by 3, gym by 6.', []],
  yoruba: ['Ó ní nǹkan mẹ́ta lónìí: ìròyìn, ìpàdé pẹ̀lú Kemi, àti gym.', []], hausa: ['Kana da abubuwa uku yau: rahoto, taro da Kemi, da gym.', []], french: ["Vous avez trois choses aujourd'hui : le rapport, Kemi et la salle de sport.", []] };
const evals: any[] = [
  { id: 'pe_2', promptVersion: 2, status: 'done', passed: 19, total: 20, score: 95, model: 'claude-opus-5-5', costUsdMicro: 360000, error: null, runBy: 'st_kemi', startedAt: ago(7 * D), finishedAt: ago(7 * D) },
  { id: 'pe_3', promptVersion: 3, status: 'done', passed: 20, total: 20, score: 100, model: 'claude-opus-5-5', costUsdMicro: 352000, error: null, runBy: 'st_kemi', startedAt: ago(5 * H), finishedAt: ago(5 * H) },
];
const resultsFor = (failIds: string[]) => CASES.map((c) => ({ id: c.id, what: c.what, ok: !failIds.includes(c.id),
  failures: failIds.includes(c.id) ? (c.id === 'yoruba' ? ['reply does not look like yo'] : ['used markdown or a list']) : [], reply: REPLY[c.id][0], actions: REPLY[c.id][1] }));
evals[0].results = resultsFor(['yoruba']); evals[1].results = resultsFor([]);
function startDemoEval(version: number, text: string, staffId: string) {
  const fails = text.includes('BADPROMPT') ? ['task', 'traffic', 'call', 'pay', 'hello', 'pidgin'] : text.length % 3 === 0 ? ['yoruba'] : [];
  const e: any = { id: id('pe'), promptVersion: version, status: 'running', passed: 0, total: CASES.length, score: null, model: routing.model, results: [], costUsdMicro: null, error: null, runBy: staffId, startedAt: new Date().toISOString(), finishedAt: null };
  evals.unshift(e);
  setTimeout(() => { e.results = resultsFor(fails); e.passed = CASES.length - fails.length; e.score = Math.round((e.passed / CASES.length) * 100); e.status = 'done'; e.costUsdMicro = 355000; e.finishedAt = new Date().toISOString(); }, 2500);
  return e.id;
}
const latestEval = (v: number) => evals.find((e) => e.promptVersion === v);

/* Alerts */
let alertRules = structuredClone(DEFAULT_ALERT_RULES) as Record<string, { on: boolean; threshold: number; minVolume: number; page: boolean }>;
let alertRulesVersion = 1;
const alertList: any[] = [
  { id: 'al_1', rule: 'error_spike', key: '', status: 'firing', page: true, title: 'Error spike: 64 errors in 15 minutes', detail: 'Normal is about 9 per 15 minutes. Most common: TypeError at /(tabs)/chat (37).', notified: { pagerduty: 'sent', webhook: 'sent', email: 'sent' }, firstAt: ago(18 * 60000), lastAt: ago(3 * 60000), resolvedAt: null, ackBy: null, ackAt: null },
  { id: 'al_0', rule: 'cloud_fallback', key: '', status: 'resolved', page: false, title: 'Cloud AI failing for 41% of chats', detail: '212 of 517 cloud chats in the last hour fell back to the on-phone assistant.', notified: { webhook: 'sent', email: 'sent' }, firstAt: ago(3 * H), lastAt: ago(2 * H), resolvedAt: ago(2 * H), ackBy: 'st_sani', ackAt: ago(3 * H - 300000) },
];

const grants: { id: string; staffId: string; userId: string; reason: string; expiresAt: string; revoked: boolean }[] = [];

/* ---------- Pretend server ---------- */
const sessions = new Map<string, string>(); // token → key id
const fail = (status: number, message: string, code: string): never => { throw new ApiError(status, message, code); };
const nameOf = (sid: string | null) => staff.find((s) => s.id === sid)?.name ?? null;
const maskName = (n: string) => { const p = n.trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0]; };
const row = (u: DemoUser) => ({ id: u.id, name: maskName(u.name), plan: u.plan, status: u.status, trustLevel: u.trustLevel, lang: u.lang, platform: u.platform, createdAt: u.createdAt, lastSeenAt: u.lastSeenAt });
const reasonOf = (b: { reason?: string }) => { const r = (b.reason ?? '').trim(); if (r.length < 5) fail(400, 'Write a short reason (at least 5 characters). It is saved in the audit log.', 'reason_required'); return r; };
const costOf = (tin: number, tout: number, model = 'claude-opus-5-5') => { const p = prices[model]; return p ? (tin * p.inPerMTok + tout * p.outPerMTok) / 1e12 : null; };

function auth(token: string | null | undefined, perm: Permission | null) {
  const keyId = token ? sessions.get(token) : undefined;
  if (!keyId) fail(401, 'Sign in with your access key.', 'unauthorized');
  const s = staff.find((x) => x.keys.some((k) => k.id === keyId))!;
  const key = s.keys.find((k) => k.id === keyId)!;
  if (key.revokedAt) { sessions.delete(token!); fail(401, 'The access key for this session was revoked. Sign in with a new key.', 'key_revoked'); }
  if (s.disabledAt) fail(403, 'This staff account is disabled.', 'staff_disabled');
  if (perm && !staffCan(s.roles, perm)) fail(403, 'Your role can\'t do this.', 'forbidden');
  const role = (perm ? s.roles.find((r) => staffCan([r], perm)) : s.roles[0]) ?? s.roles[0];
  return { s, role };
}
function log(who: { s: Staff; role: StaffRole }, action: string, targetType: string, targetId: string, reason: string, before: unknown = null, after: unknown = null) {
  audit.unshift({ id: id('au'), at: new Date().toISOString(), staffId: who.s.id, role: who.role, action, targetType, targetId, reason, before, after, ip: 'this browser' });
}
const activeKill = (t: string, k: string) => kills.find((x) => x.targetType === t && x.targetKey === k && !x.clearedAt) ?? null;

type Handler = (p: { params: string[]; body: any; token: string | null; q: URLSearchParams }) => unknown;
const routes: [string, RegExp, Handler][] = [
  ['POST', /^\/auth\/login$/, ({ body }) => {
    const k = String(body.accessKey ?? '').trim();
    if (!/^ugk_[a-z2-9]{8}_[a-z2-9]{32}$/.test(k)) fail(401, 'That access key is not valid. Check it, or ask a Super Admin for a new one.', 'bad_key');
    const s = staff.find((x) => x.keys.some((key) => key.key === k));
    const key = s?.keys.find((x) => x.key === k);
    if (!s || !key) fail(401, 'That access key is not valid. Check it, or ask a Super Admin for a new one.', 'bad_key');
    if (key!.revokedAt) fail(401, 'This access key has been revoked. Ask a Super Admin for a new one.', 'key_revoked');
    if (s!.disabledAt) fail(403, 'This staff account is disabled.', 'staff_disabled');
    key!.lastUsedAt = new Date().toISOString();
    const token = id('tok');
    sessions.set(token, key!.id);
    return { token, staff: { id: s!.id, name: s!.name, roles: s!.roles }, expiresAt: ahead(12 * H) };
  }],
  ['POST', /^\/auth\/logout$/, ({ token }) => { sessions.delete(token ?? ''); return { signedOut: true }; }],
  ['GET', /^\/me$/, ({ token }) => { const { s } = auth(token, null); return { staff: { id: s.id, name: s.name, roles: s.roles }, permissions: PERMISSIONS.filter((p) => staffCan(s.roles, p)) }; }],
  ['GET', /^\/overview$/, ({ token }) => {
    auth(token, 'overview.view');
    const last = events.filter((e) => Date.now() - Date.parse(e.at) < D);
    const by: Record<string, number> = { executed: 3906, proposed: 5120, failed: 54, blocked: 31, undone: 40 };
    for (const e of last) by[e.status] = (by[e.status] ?? 0) + 1;
    const today = daily[daily.length - 1];
    const open = { tickets: tickets.filter((t) => t.status === 'open').length, approvals: approvals.filter((a) => a.status === 'pending').length,
      killSwitches: kills.filter((k) => !k.clearedAt).length, incidents: incidents.filter((i) => !i.resolvedAt).length, privacyRequests: privacy.filter((p) => p.status === 'open').length,
      alerts: alertList.filter((a) => a.status === 'firing').length };
    const attention: { level: string; title: string; detail: string; go: string }[] = [];
    for (const a of alertList.filter((x) => x.status === 'firing')) attention.push({ level: 'critical', title: a.title, detail: `${a.detail}${a.ackBy ? ' Someone is on it.' : ''}`, go: 'alerts' });
    const inc = incidents.find((i) => !i.resolvedAt);
    if (open.incidents) attention.push({ level: 'critical', title: `${open.incidents} open incident${open.incidents > 1 ? 's' : ''}`, detail: inc ? `${inc.severity}: ${inc.title}` : '', go: 'incidents' });
    if (open.killSwitches) attention.push({ level: 'warning', title: `${open.killSwitches} kill switch${open.killSwitches > 1 ? 'es are' : ' is'} on`, detail: 'Some things Ugent normally does are paused.', go: 'controls' });
    if (open.approvals) attention.push({ level: 'warning', title: `${open.approvals} approval${open.approvals > 1 ? 's' : ''} waiting`, detail: 'Changes that need a second person.', go: 'approvals' });
    if (open.privacyRequests) attention.push({ level: 'warning', title: `${open.privacyRequests} privacy request${open.privacyRequests > 1 ? 's' : ''} open`, detail: `Next one due ${privacy.filter((p) => p.status === 'open').sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0]?.dueAt.slice(0, 10) ?? ''}`, go: 'privacy' });
    const newErrors = errorGroups.filter((g) => g.status === 'open' && Date.now() - Date.parse(g.firstSeen) < D).length;
    if (newErrors) attention.push({ level: 'warning', title: `${newErrors} new error${newErrors > 1 ? 's' : ''} today`, detail: 'Errors that had not happened before.', go: 'errors' });
    if (open.tickets) attention.push({ level: 'info', title: `${open.tickets} support ticket${open.tickets > 1 ? 's' : ''} open`, detail: 'Users waiting for a reply.', go: 'support' });
    return { people: TOTALS, usage: { chatsToday: TOTALS.chatsToday, aiRequests24h: today.requests, tokensIn24h: today.tokensIn, tokensOut24h: today.tokensOut, costUsd24h: costOf(today.tokensIn, today.tokensOut) },
      actions: { last24h: by, successRate: by.executed / (by.executed + by.failed) }, open, attention };
  }],
  ['GET', /^\/users$/, ({ token, q }) => {
    auth(token, 'users.view');
    const s = (q.get('q') ?? '').toLowerCase();
    return { users: users.filter((u) => !s || u.id.startsWith(s) || u.name.toLowerCase().includes(s)).map(row) };
  }],
  ['GET', /^\/users\/([^/]+)$/, ({ token, params }) => {
    auth(token, 'users.view');
    const u = users.find((x) => x.id === params[0]) ?? fail(404, 'No user with that ID.', 'not_found');
    return { user: { ...row(u), chatsToday: u.chatsToday }, counts: { tasks: u.tasks, plans: u.plans, tickets: tickets.filter((t) => t.userId === u.id).length },
      connected: u.connected.map((c) => (c === 'whatsappBusiness' ? `whatsappBusiness (${maskPhone('+2348021112299')})` : c)), trust: { level: u.trustLevel, levels: TRUST_LEVELS },
      notes: notes.filter((n) => n.userId === u.id), activity: events.filter((e) => e.userId === u.id).slice(0, 15), privacyRequests: privacy.filter((p) => p.userId === u.id),
      onPhoneOnly: 'Chats, memory, notes and habits are stored only on the user\'s phone and are never visible here.' };
  }],
  ['POST', /^\/users\/([^/]+)$/, ({ token, params, body }) => {
    const perm: Record<string, Permission> = { suspend: 'users.suspend', restore: 'users.suspend', ban: 'users.ban', logout: 'users.logout', disconnect: 'users.disconnect', trust_lower: 'users.trust_lower', note: 'users.note' };
    const who = auth(token, perm[body.action] ?? fail(400, 'Unknown action.', 'invalid'));
    const reason = reasonOf(body);
    const u = users.find((x) => x.id === params[0]) ?? fail(404, 'No user with that ID.', 'not_found');
    const before = { status: u.status, trustLevel: u.trustLevel };
    let message = '';
    switch (body.action) {
      case 'suspend': if (u.status !== 'active') fail(409, 'This account is not active.', 'conflict'); u.status = 'suspended'; u.sessionVersion++; message = 'Account suspended and signed out on every device.'; break;
      case 'restore': if (u.status === 'active') fail(409, 'This account is already active.', 'conflict');
        if (u.status === 'banned' && !who.s.roles.some((r) => r === 'super' || r === 'tns')) fail(403, 'Only Trust & Safety or a Super Admin can lift a ban.', 'forbidden');
        u.status = 'active'; message = 'Account restored.'; break;
      case 'ban': if (u.status === 'banned') fail(409, 'This account is already banned.', 'conflict'); u.status = 'banned'; u.sessionVersion++; message = 'Account banned and signed out on every device.'; break;
      case 'logout': u.sessionVersion++; message = 'Signed out on every device. The app signs in again on next open.'; break;
      case 'disconnect': message = u.connected.length ? `Disconnected ${u.connected.length} service${u.connected.length > 1 ? 's' : ''}.` : 'Nothing was connected.'; u.connected = []; break;
      case 'trust_lower': if (u.trustLevel <= 0) fail(409, 'This user is already at the lowest level.', 'conflict'); u.trustLevel--; message = `Trust level lowered to ${u.trustLevel}.`; break;
      case 'note': if (!String(body.note ?? '').trim()) fail(400, 'Write the note.', 'invalid'); notes.unshift({ id: id('n'), userId: u.id, staffId: who.s.id, note: String(body.note).trim(), createdAt: new Date().toISOString() }); message = 'Note added.'; break;
    }
    log(who, `user.${body.action}`, 'user', u.id, reason, before, { status: u.status, trustLevel: u.trustLevel });
    return { ok: true, message };
  }],
  ['GET', /^\/activity$/, ({ token, q }) => {
    auth(token, 'activity.view');
    return { events: events.filter((e) => (!q.get('status') || e.status === q.get('status')) && (!q.get('user') || e.userId === q.get('user'))) };
  }],
  ['GET', /^\/controls$/, ({ token }) => {
    auth(token, 'controls.view');
    const affected: Record<string, number> = { addTask: 3120, addEvent: 2980, reschedule: 1404, moveEvent: 610, completeTask: 2210, focus: 830, remember: 1290, directions: 702, call: 958, message: 1387, waAutoReply: 41, ecosystem: 212 };
    const intAff: Record<string, number> = { googleCalendar: 1210, gmail: 742, googleTasks: 388, googleMaps: 4182, whatsappBusiness: 41 };
    return {
      actions: ACTION_TYPES.map((a) => ({ ...a, enabled: (a.live || enabled.has(a.key)) && !activeKill('action', a.key), killSwitch: activeKill('action', a.key), affectedUsers: affected[a.key] ?? 0 })),
      integrations: KILL_TARGETS.integration.map((t) => ({ ...t, killSwitch: activeKill('integration', t.key), affectedUsers: intAff[t.key] ?? 0 })),
      channels: KILL_TARGETS.channel.map((t) => ({ ...t, killSwitch: activeKill('channel', t.key), affectedUsers: TOTALS.activeToday })),
      history: kills.slice(0, 30),
    };
  }],
  ['POST', /^\/controls$/, ({ token, body }) => {
    if (body.op === 'kill') {
      const who = auth(token, body.targetType === 'action' ? 'controls.kill_action' : 'controls.kill_integration');
      const reason = reasonOf(body);
      if (activeKill(body.targetType, body.targetKey)) fail(409, 'That is already switched off.', 'conflict');
      const k = { id: id('ks'), targetType: body.targetType, targetKey: body.targetKey, reason, setBy: who.s.id, clearedBy: null, clearedAt: null, createdAt: new Date().toISOString() };
      kills.unshift(k);
      log(who, 'controls.kill', body.targetType, body.targetKey, reason, null, { switchedOff: true });
      return { ok: true, id: k.id, message: 'Switched off. Phones and the server stop using it within a minute.' };
    }
    if (body.op === 'clear') {
      const k = kills.find((x) => x.id === body.id && !x.clearedAt) ?? fail(404, 'That kill switch is not active.', 'not_found');
      const who = auth(token, k.targetType === 'action' ? 'controls.kill_action' : 'controls.kill_integration');
      const reason = reasonOf(body);
      k.clearedAt = new Date().toISOString(); k.clearedBy = who.s.id;
      log(who, 'controls.clear', k.targetType, k.targetKey, reason, { switchedOff: true }, { switchedOff: false });
      return { ok: true, message: 'Turned back on.' };
    }
    const who = auth(token, 'controls.request_high_risk');
    const reason = reasonOf(body);
    const info = ACTION_TYPES.find((a) => a.key === body.key);
    if (!info || info.live) fail(400, 'Only action types that are off by default can be requested.', 'invalid');
    const a = { id: id('ap'), type: 'enable_action_type', payload: { key: info!.key }, summary: `Switch on "${info!.name}" (${info!.risk} risk)`, reason, requestedBy: who.s.id, decidedBy: null, status: 'pending', decisionReason: null, expiresAt: ahead(48 * H), decidedAt: null, createdAt: new Date().toISOString() };
    approvals.unshift(a);
    log(who, 'approval.request', 'action', info!.key, reason, null, { approvalId: a.id });
    return { ok: true, id: a.id, message: 'Sent for approval. Another Super Admin must approve it within 48 hours.' };
  }],
  ['GET', /^\/approvals$/, ({ token }) => {
    const { s } = auth(token, 'approvals.view');
    return { approvals: approvals.map((a) => ({ ...a, requestedByName: nameOf(a.requestedBy), decidedByName: nameOf(a.decidedBy), mine: a.requestedBy === s.id })) };
  }],
  ['POST', /^\/approvals\/([^/]+)$/, ({ token, params, body }) => {
    const who = auth(token, 'approvals.decide');
    const reason = reasonOf(body);
    const a = approvals.find((x) => x.id === params[0]) ?? fail(404, 'No such approval request.', 'not_found');
    if (a.status !== 'pending') fail(409, 'This request has already been decided.', 'conflict');
    if (a.requestedBy === who.s.id) fail(403, 'You made this request, so someone else must approve it.', 'own_request');
    a.status = body.decision === 'approve' ? 'approved' : 'rejected'; a.decidedBy = who.s.id; a.decisionReason = reason; a.decidedAt = new Date().toISOString();
    if (a.status === 'approved' && a.type === 'enable_action_type') enabled.add(a.payload.key);
    if (a.type === 'publish_prompt') {
      const v = promptVersions.find((x) => x.id === a.payload.promptId)!;
      if (a.status === 'approved') { promptVersions.forEach((x) => { if (x.status === 'live') x.status = 'retired'; }); v.status = 'live'; v.publishedAt = new Date().toISOString(); }
      else { v.status = 'draft'; }
    }
    if (a.status === 'approved' && a.type === 'emergency_access') grants.push({ id: id('ag'), staffId: a.requestedBy, userId: a.payload.userId, reason: a.reason, expiresAt: ahead(2 * H), revoked: false });
    log(who, `approval.${body.decision}`, 'approval', a.id, reason, { status: 'pending' }, { status: a.status, type: a.type, payload: a.payload });
    const done = a.type === 'emergency_access' ? 'Approved. They have access for 2 hours, and every view is logged.' : a.type === 'publish_prompt' ? 'Approved. The new prompt is live; chat uses it within a minute.' : 'Approved. The change is live.';
    return { ok: true, message: a.status === 'approved' ? done : a.type === 'publish_prompt' ? 'Rejected. The prompt is back to a draft.' : 'Rejected.' };
  }],
  ['GET', /^\/tickets$/, ({ token }) => {
    auth(token, 'support.view');
    return { channels: CHANNELS, tickets: tickets.map((t) => { const u = users.find((x) => x.id === t.userId);
      const masked = t.contact ? (t.contact.includes('@') ? maskEmail(t.contact) : maskPhone('+' + t.contact.replace(/^\+/, ''))) : 'Unknown';
      return { id: t.id, userId: t.userId, userName: u ? maskName(u.name) : t.channel === 'app' ? 'Deleted user' : masked, plan: u?.plan ?? null, channel: t.channel, topic: t.topic, status: t.status, priority: t.priority, assignedTo: t.assignedTo,
        preview: t.purged ? '(removed after the ticket closed)' : redactText(t.message, u?.name.split(' ') ?? []).slice(0, 140), messages: 1 + t.thread.filter((m) => m.direction === 'in').length, hasShared: !!t.shared, createdAt: t.createdAt }; }) };
  }],
  ['GET', /^\/tickets\/([^/]+)$/, ({ token, params }) => {
    auth(token, 'support.view');
    const t = tickets.find((x) => x.id === params[0]) ?? fail(404, 'No such ticket.', 'not_found');
    const u = users.find((x) => x.id === t.userId);
    const names = u?.name.split(' ') ?? [];
    return { ticket: { id: t.id, topic: t.topic, status: t.status, priority: t.priority, assignedTo: t.assignedTo, createdAt: t.createdAt, channel: t.channel, purged: t.purged,
      message: t.purged ? '(removed after the ticket closed)' : redactText(t.message, names),
      contact: t.contact ? (t.contact.includes('@') ? maskEmail(t.contact) : maskPhone('+' + t.contact.replace(/^\+/, ''))) : null,
      waWindowOpen: t.channel === 'whatsapp' && !!t.lastInboundAt && Date.now() - Date.parse(t.lastInboundAt) < D },
      user: u ? { id: u.id, name: maskName(u.name), plan: u.plan, status: u.status, lang: u.lang } : null,
      thread: t.thread.map((m) => ({ ...m, body: m.direction === 'in' ? redactText(m.body, names) : m.body, by: m.staffId ? nameOf(m.staffId) : null })),
      replies: t.thread.filter((m) => m.direction === 'out'),
      shared: t.shared ? [{ id: 'sc_' + t.id, kind: 'chat_messages', items: t.shared.length, consentAt: t.consentAt }] : [],
      channels: CHANNELS, activity: u ? events.filter((e) => e.userId === u.id).slice(0, 8) : [] };
  }],
  ['POST', /^\/tickets\/([^/]+)\/shared$/, ({ token, params, body }) => {
    const who = auth(token, 'content.view_shared');
    const reason = reasonOf(body);
    const t = tickets.find((x) => x.id === params[0]) ?? fail(404, 'No such ticket.', 'not_found');
    if (!t.shared) fail(404, 'Nothing was shared with this ticket, or it has been removed.', 'not_found');
    log(who, 'content.view_shared', 'ticket', t.id, reason, null, { items: t.shared!.length });
    return { items: t.shared!.map((m) => ({ from: m.role === 'user' ? 'user' : 'Ugent', text: redactText(m.text, []) })), consentAt: t.consentAt };
  }],
  ['POST', /^\/tickets\/([^/]+)$/, ({ token, params, body }) => {
    const who = auth(token, 'support.reply');
    const t = tickets.find((x) => x.id === params[0]) ?? fail(404, 'No such ticket.', 'not_found');
    if (body.action === 'reply') {
      if (!String(body.body ?? '').trim()) fail(400, 'Write the reply.', 'invalid');
      if (t.purged) fail(409, 'This conversation was removed after the ticket closed. Ask the user to write again.', 'purged');
      const windowShut = t.channel === 'whatsapp' && (!t.lastInboundAt || Date.now() - Date.parse(t.lastInboundAt) > D);
      const delivery = t.channel === 'app' ? 'app' : windowShut ? 'failed' : 'sent';
      t.thread.push({ id: id('tm'), direction: 'out', delivery, staffId: who.s.id, body: String(body.body).trim(), createdAt: new Date().toISOString() });
      if (t.status === 'open' && delivery !== 'failed') t.status = 'waiting';
      log(who, 'ticket.reply', 'ticket', t.id, `Replied by ${t.channel}`, null, { delivery });
      const message = delivery === 'app' ? 'Reply sent. The user sees it in the app\'s Help screen.' : delivery === 'sent' ? `Reply sent by ${t.channel === 'email' ? 'email' : 'WhatsApp'}.`
        : 'WhatsApp only allows replies within 24 hours of their last message. Ask them to message again, or reply another way.';
      return { ok: delivery !== 'failed', delivery, message };
    }
    if (body.action === 'assign_me') { t.assignedTo = who.s.id; log(who, 'ticket.assign', 'ticket', t.id, 'Took the ticket'); return { ok: true, message: 'Assigned to you.' }; }
    const reason = reasonOf(body);
    if (body.action === 'status') { const b = t.status; t.status = body.status; log(who, 'ticket.status', 'ticket', t.id, reason, { status: b }, { status: t.status }); }
    if (body.action === 'priority') { const b = t.priority; t.priority = body.priority; log(who, 'ticket.priority', 'ticket', t.id, reason, { priority: b }, { priority: t.priority }); }
    return { ok: true, message: 'Ticket updated.' };
  }],
  ['GET', /^\/prompts$/, ({ token }) => {
    auth(token, 'prompts.view');
    const live = promptVersions.find((v) => v.status === 'live');
    return { live: live ? { version: live.version, text: live.text } : { version: 0, text: BUILT_IN }, builtIn: { version: 0, text: BUILT_IN },
      versions: promptVersions.map((v) => ({ ...v, createdByName: nameOf(v.createdBy) })),
      routing: { ...routing, version: routingHistory[0]?.version ?? 0 }, routingHistory,
      models: CHAT_MODELS, efforts: EFFORTS, limits: { prompt: PROMPT_LIMITS, routing: ROUTING_LIMITS }, defaults: DEFAULT_ROUTING,
      evals: [...new Set(evals.map((e) => e.promptVersion))].map((v) => ({ ...latestEval(v), runByName: nameOf(latestEval(v).runBy) })),
      tests: { cases: CASES, passMark: PROMPT_EVAL_PASS, maxDrop: PROMPT_EVAL_MAX_DROP } };
  }],
  ['POST', /^\/prompts$/, ({ token, body }) => {
    const who = auth(token, 'prompts.edit');
    if (body.op === 'draft') {
      const text = String(body.text ?? '').trim();
      if (text.length < PROMPT_LIMITS.min || text.length > PROMPT_LIMITS.max) fail(400, `text: the prompt must be ${PROMPT_LIMITS.min} to ${PROMPT_LIMITS.max} characters.`, 'invalid');
      if (String(body.note ?? '').trim().length < 5) fail(400, 'note: say what changed (at least 5 characters).', 'invalid');
      const version = Math.max(0, ...promptVersions.map((v) => v.version)) + 1;
      promptVersions.unshift({ id: id('pv'), version, text, note: String(body.note).trim(), status: 'draft', createdBy: who.s.id, approvalId: null, publishedAt: null, createdAt: new Date().toISOString() });
      log(who, 'prompt.draft', 'prompt', `v${version}`, String(body.note).trim(), null, { version, length: text.length });
      startDemoEval(version, text, who.s.id);
      return { ok: true, version, message: `Draft v${version} saved. The automatic tests are running now; it can go for approval once they pass.` };
    }
    if (body.op === 'test') {
      const v = Number(body.version), live = promptVersions.find((x) => x.status === 'live');
      const text = v === 0 ? BUILT_IN : promptVersions.find((x) => x.version === v)?.text ?? fail(404, 'No such prompt version.', 'not_found');
      startDemoEval(v, text, who.s.id); log(who, 'prompt.test', 'prompt', `v${v}`, 'Ran the automatic tests');
      void live;
      return { ok: true, message: 'Tests started. They take about a minute (a few seconds in this demo).' };
    }
    const reason = reasonOf(body);
    if (body.op === 'request_publish' || body.op === 'discard') {
      const v = promptVersions.find((x) => x.id === body.id) ?? fail(404, 'No such prompt version.', 'not_found');
      if (v.status !== 'draft') fail(409, 'Only drafts can be sent for approval or discarded.', 'conflict');
      if (body.op === 'discard') { v.status = 'rejected'; log(who, 'prompt.discard', 'prompt', `v${v.version}`, reason); return { ok: true, message: 'Draft discarded.' }; }
      const e = latestEval(v.version), liveV = promptVersions.find((x) => x.status === 'live')?.version ?? 0, liveScore = latestEval(liveV)?.score ?? null;
      if (!e) fail(409, 'Not yet: run the automatic tests first.', 'tests_not_passed');
      if (e.status === 'running') fail(409, 'Not yet: the automatic tests are still running. Try again in a moment.', 'tests_not_passed');
      if (e.score < PROMPT_EVAL_PASS) fail(409, `Not yet: it passed ${e.passed} of ${e.total} tests (${e.score}%). It needs at least ${PROMPT_EVAL_PASS}%.`, 'tests_not_passed');
      if (liveScore !== null && e.score < liveScore - PROMPT_EVAL_MAX_DROP) fail(409, `Not yet: it scores ${e.score}%, more than ${PROMPT_EVAL_MAX_DROP} points below the live prompt (${liveScore}%).`, 'tests_not_passed');
      const ap = { id: id('ap'), type: 'publish_prompt', payload: { promptId: v.id, version: v.version }, summary: `Make system prompt v${v.version} live ("${v.note}"). Tests: Passed ${latestEval(v.version).passed} of ${latestEval(v.version).total} tests (${latestEval(v.version).score}%).`, reason, requestedBy: who.s.id, decidedBy: null, status: 'pending', decisionReason: null, expiresAt: ahead(48 * H), decidedAt: null, createdAt: new Date().toISOString() };
      approvals.unshift(ap); v.status = 'pending'; v.approvalId = ap.id;
      log(who, 'approval.request', 'prompt', `v${v.version}`, reason, null, { approvalId: ap.id });
      return { ok: true, id: ap.id, message: 'Sent for approval. A Super Admin other than you must approve it within 48 hours.' };
    }
    if (body.op === 'rollback') {
      const target = Number(body.version);
      const live = promptVersions.find((x) => x.status === 'live');
      if ((live?.version ?? 0) === target) fail(409, 'That version is already live.', 'conflict');
      const v = promptVersions.find((x) => x.version === target && x.publishedAt);
      if (target !== 0 && !v) fail(400, 'You can only roll back to a version that was live before.', 'invalid');
      if (live) live.status = 'retired';
      if (v) { v.status = 'live'; v.publishedAt = new Date().toISOString(); }
      log(who, 'prompt.rollback', 'prompt', `v${target}`, reason, { live: live?.version ?? 0 }, { live: target });
      return { ok: true, message: `Rolled back to ${target === 0 ? 'the built-in prompt' : `v${target}`}. Chat uses it within a minute.` };
    }
    const r = body.routing ?? {};
    if (!CHAT_MODELS.some((m) => m.id === r.model)) fail(400, 'routing.model: pick one of the listed models.', 'invalid');
    if (!(r.maxTokens >= ROUTING_LIMITS.maxTokens[0] && r.maxTokens <= ROUTING_LIMITS.maxTokens[1])) fail(400, `routing.maxTokens: ${ROUTING_LIMITS.maxTokens[0]} to ${ROUTING_LIMITS.maxTokens[1]}.`, 'invalid');
    if (!(r.timeoutMs >= ROUTING_LIMITS.timeoutMs[0] && r.timeoutMs <= ROUTING_LIMITS.timeoutMs[1])) fail(400, `routing.timeoutMs: ${ROUTING_LIMITS.timeoutMs[0] / 1000} to ${ROUTING_LIMITS.timeoutMs[1] / 1000} seconds.`, 'invalid');
    const before = routing;
    routing = { model: r.model, effort: r.effort, maxTokens: r.maxTokens, timeoutMs: r.timeoutMs, cloudEnabled: !!r.cloudEnabled };
    routingHistory.unshift({ version: (routingHistory[0]?.version ?? 0) + 1, value: { ...routing }, reason, by: who.s.name, at: new Date().toISOString() });
    log(who, 'config.chat_routing', 'config', 'chat_routing', reason, before, routing);
    return { ok: true, message: 'Routing saved as a new version. Chat uses it within a minute; the on-phone assistant still answers whenever the cloud can\'t.' };
  }],
  ['GET', /^\/errors$/, ({ token, q }) => {
    auth(token, 'errors.view');
    const st = q.get('status');
    const hourly = errorHours.map((n, i) => ({ h: new Date(Date.now() - (23 - i) * H).toISOString().slice(0, 13), n }));
    return { groups: errorGroups.filter((g) => !st || g.status === st).map((g) => ({ ...g, last24h: Date.now() - Date.parse(g.lastSeen) < D ? Math.max(1, Math.round(g.count / 10)) : 0, fatal24h: g.fatal,
      isNew: Date.now() - Date.parse(g.firstSeen) < D, resolvedByName: nameOf(g.resolvedBy) })), hourly };
  }],
  ['POST', /^\/errors\/([^/]+)$/, ({ token, params, body }) => {
    const who = auth(token, 'errors.manage');
    const reason = reasonOf(body);
    const g = errorGroups.find((x) => x.fingerprint === params[0]) ?? fail(404, 'No such error.', 'not_found');
    const before = g.status;
    g.status = body.action === 'resolve' ? 'resolved' : body.action === 'ignore' ? 'ignored' : 'open';
    g.resolvedBy = g.status === 'open' ? null : who.s.id; g.resolvedAt = g.status === 'open' ? null : new Date().toISOString();
    log(who, `error.${body.action}`, 'error', g.fingerprint, reason, { status: before }, { status: g.status });
    return { ok: true, message: g.status === 'resolved' ? 'Marked resolved. It opens again if it happens again.' : g.status === 'ignored' ? 'Ignored. It stays out of Home.' : 'Opened again.' };
  }],
  ['GET', /^\/retention$/, ({ token }) => {
    auth(token, 'retention.view');
    return { policy: retention, version: retentionVersion, defaults: DEFAULT_RETENTION, limits: RETENTION_LIMITS, info: RETENTION_INFO, runs, scheduled: true };
  }],
  ['POST', /^\/retention$/, ({ token, body }) => {
    const who = auth(token, 'retention.configure');
    const reason = reasonOf(body);
    if (body.op === 'run') {
      const result = { actionEvents: 120 + Math.round(Math.random() * 80), usageRecords: 410, waInbox: 2, errorEvents: 35, staffSessions: 1, ticketsCleared: 0, sharedContent: 0, accessGrants: 0, auditLog: 0 };
      const run = { id: id('jr'), job: 'retention', trigger: `console:${who.s.id}`, ok: true, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), result };
      runs.unshift(run);
      log(who, 'retention.run', 'job', run.id, reason, null, result);
      const total = Object.values(result).reduce((a, b) => a + b, 0);
      return { ok: true, result, message: `Clean-up finished: ${total} old records removed or cleared.` };
    }
    const next = { ...retention };
    for (const [k, [lo, hi]] of Object.entries(RETENTION_LIMITS) as [keyof typeof retention, [number, number]][]) {
      const v = Number(body.policy?.[k]);
      if (!Number.isInteger(v) || v < lo || v > hi) fail(400, `policy.${k}: ${lo} to ${hi}.`, 'invalid');
      next[k] = v;
    }
    log(who, 'config.retention', 'config', 'retention', reason, retention, next);
    retention = next; retentionVersion++;
    return { ok: true, message: 'Saved as a new version. The next clean-up uses it.' };
  }],
  ['GET', /^\/emergency$/, ({ token, q }) => {
    const { s: me } = auth(token, 'emergency.request');
    const uid = q.get('userId');
    return { grants: grants.filter((g) => g.staffId === me.id && !g.revoked && Date.parse(g.expiresAt) > Date.now() && (!uid || g.userId === uid)).map(({ id: gid, userId, expiresAt, reason }) => ({ id: gid, userId, expiresAt, reason })),
      pending: approvals.filter((a) => a.type === 'emergency_access' && a.status === 'pending' && a.requestedBy === me.id && (!uid || a.payload.userId === uid)).map((a) => ({ id: a.id, userId: a.payload.userId, expiresAt: a.expiresAt })) };
  }],
  ['POST', /^\/emergency$/, ({ token, body }) => {
    const who = auth(token, 'emergency.request');
    const reason = reasonOf(body);
    if (reason.length < 20) fail(400, 'Describe the emergency in at least 20 characters: what is happening and why this data is needed.', 'reason_required');
    const u = users.find((x) => x.id === body.userId) ?? fail(404, 'No user with that ID.', 'not_found');
    const ap = { id: id('ap'), type: 'emergency_access', payload: { userId: u.id, minutes: 120 }, summary: `Emergency access to server data for ${u.id} (2 hours)`, reason, requestedBy: who.s.id, decidedBy: null, status: 'pending', decisionReason: null, expiresAt: ahead(H), decidedAt: null, createdAt: new Date().toISOString() };
    approvals.unshift(ap);
    log(who, 'emergency.request', 'user', u.id, reason, null, { approvalId: ap.id });
    return { ok: true, id: ap.id, message: 'Sent for approval. Another Super Admin must approve it within an hour. In this demo, sign in as the other Super Admin to approve it.' };
  }],
  ['GET', /^\/emergency\/([^/]+)$/, ({ token, params }) => {
    const who = auth(token, 'emergency.request');
    const g = grants.find((x) => x.id === params[0] && x.staffId === who.s.id && !x.revoked && Date.parse(x.expiresAt) > Date.now()) ?? fail(403, 'This emergency access has ended or was not granted to you.', 'no_grant');
    const u = users.find((x) => x.id === g.userId)!;
    log(who, 'emergency.view', 'user', u.id, g.reason, null, { grantId: g.id });
    const day = (n: number) => new Date(Date.now() + n * D).toISOString().slice(0, 10);
    return { grant: { id: g.id, expiresAt: g.expiresAt },
      user: { id: u.id, name: u.name, plan: u.plan, status: u.status, lang: u.lang, platform: u.platform, createdAt: u.createdAt, lastSeenAt: u.lastSeenAt },
      tasks: [{ title: 'Pay shop rent', date: day(1), done: false }, { title: 'Call the supplier back', date: day(0), done: true }],
      events: [{ title: 'Supplier call', date: day(1), start: '16:00', location: null }, { title: 'Market run', date: day(0), start: '07:30', location: 'Balogun Market' }],
      connections: u.connected.map((c) => ({ provider: c, since: ago(30 * D) })),
      whatsappBusiness: u.connected.includes('whatsappBusiness') ? [{ from: maskPhone('+2348031112222'), text: 'Do you still have the blue fabric?', at: ago(3 * H) }] : [],
      tickets: tickets.filter((t) => t.userId === u.id).map((t) => ({ id: t.id, topic: t.topic, status: t.status, createdAt: t.createdAt, message: redactText(t.message, []), thread: [] })),
      shared: tickets.filter((t) => t.userId === u.id && t.shared).flatMap((t) => t.shared!.map((m) => ({ ticketId: t.id, from: m.role, text: redactText(m.text, []) }))),
      notOnServer: 'Chats, memory, notes and habits live only on the user\'s phone. They are not here and cannot be reached.' };
  }],
  ['POST', /^\/emergency\/([^/]+)$/, ({ token, params }) => {
    const who = auth(token, 'emergency.request');
    const g = grants.find((x) => x.id === params[0] && x.staffId === who.s.id && !x.revoked) ?? fail(403, 'This emergency access has ended or was not granted to you.', 'no_grant');
    g.revoked = true;
    log(who, 'emergency.end', 'user', g.userId, 'Ended emergency access', null, { grantId: g.id });
    return { ok: true, message: 'Emergency access ended.' };
  }],
  ['GET', /^\/alerts$/, ({ token }) => {
    auth(token, 'alerts.view');
    return { alerts: alertList.map((a) => ({ ...a, ackByName: nameOf(a.ackBy) })), rules: alertRules, version: alertRulesVersion, info: ALERT_RULES,
      channels: { pagerduty: true, webhook: true, email: true }, lastCheck: ago(2 * 60000), scheduled: true };
  }],
  ['POST', /^\/alerts$/, ({ token, body }) => {
    const who = auth(token, 'alerts.manage');
    const reason = reasonOf(body);
    if (body.op === 'test') {
      const notified = { pagerduty: 'sent', webhook: 'sent', email: 'sent' };
      alertList.unshift({ id: id('al'), rule: 'test', key: '', status: 'resolved', page: true, title: 'Test alert from the Ugent admin console', detail: `Sent by ${who.s.name}.`, notified, firstAt: new Date().toISOString(), lastAt: new Date().toISOString(), resolvedAt: new Date().toISOString(), ackBy: null, ackAt: null });
      log(who, 'alerts.test', 'alerts', 'test', reason, null, notified);
      return { ok: true, notified, message: 'PagerDuty: sent, Chat: sent, Email: sent (pretend, in this demo)' };
    }
    if (body.op === 'check') { log(who, 'alerts.check', 'alerts', 'all', reason); return { ok: true, fired: [], updated: alertList.filter((a) => a.status === 'firing').length, resolved: [], message: 'Checked. Nothing new.' }; }
    const before = alertRules;
    alertRules = { ...alertRules, ...body.rules }; alertRulesVersion++;
    log(who, 'config.alert_rules', 'config', 'alert_rules', reason, before, alertRules);
    return { ok: true, message: 'Saved as a new version. The next check (within 5 minutes) uses it.' };
  }],
  ['POST', /^\/alerts\/([^/]+)$/, ({ token, params }) => {
    const who = auth(token, 'alerts.view');
    const a = alertList.find((x) => x.id === params[0]) ?? fail(404, 'No such alert.', 'not_found');
    if (a.status !== 'firing') fail(409, 'This alert has already resolved.', 'conflict');
    if (a.ackBy) fail(409, 'Someone is already on it.', 'conflict');
    a.ackBy = who.s.id; a.ackAt = new Date().toISOString();
    log(who, 'alerts.ack', 'alert', a.id, 'On it');
    return { ok: true, message: 'Marked as yours. Paging stops for this alert.' };
  }],
  ['GET', /^\/analytics$/, ({ token }) => {
    auth(token, 'analytics.view');
    const daily = Array.from({ length: 30 }, (_, i) => ({ day: new Date(Date.now() - (29 - i) * D).toISOString().slice(0, 10), users: Math.round(3300 + i * 30 + 380 * Math.sin(i / 1.1) + (i % 7 === 5 ? -500 : 0)) }));
    const funnel = [1180, 1121, 1034, 987, 951, 903];
    const share: Record<string, number> = { chat: 71, schedule: 64, tasks: 58, brief: 49, reschedule: 33, quick_capture: 29, voice: 26, focus: 21, search: 14, memory: 11, connections: 9, insights: 8, low_data: 7, live: 6, team: 4, ecosystem: 2 };
    const wau = 8420;
    return { asOf: new Date().toISOString().slice(0, 10), active: { today: 4182, avgDaily7: 3990, weekly: wau, monthly: 11240, stickiness: 35 },
      daily, onboarding: ONBOARDING_STEPS.map((step, i) => ({ step, users: funnel[i] })),
      features: FEATURES.map((f) => ({ feature: f, users: Math.round((share[f] / 100) * wau), share: share[f] })).sort((a, b) => b.share - a.share),
      plans: { free: 10512, pro: 2041, team: 287 }, upgradesStarted: { pro: 318, team: 41 },
      aha: { cohort: 2210, reached: 38, definition: 'New people whose day Ugent rescheduled for them (and they kept it) in their first week.' },
      cohorts: [7, 6, 5, 4, 3, 2, 1, 0].map((w) => ({ week: new Date(Date.now() - w * 7 * D - ((new Date().getDay() + 6) % 7) * D).toISOString().slice(0, 10), size: 820 + w * 37,
        w1: w >= 1 ? 61 - w : undefined, w2: w >= 2 ? 48 - w : undefined, w3: w >= 3 ? 41 - w : undefined, w4: w >= 4 ? 37 - w : undefined })),
      minGroup: 5 };
  }],
  ['GET', /^\/privacy$/, ({ token }) => {
    auth(token, 'privacy.view');
    return { requests: privacy.map((r) => ({ ...r, userName: users.find((u) => u.id === r.userId) ? maskName(users.find((u) => u.id === r.userId)!.name) : 'Deleted user' })) };
  }],
  ['POST', /^\/privacy$/, ({ token, body }) => {
    const who = auth(token, 'privacy.process');
    const reason = reasonOf(body);
    if (!users.some((u) => u.id === body.userId)) fail(404, 'No user with that ID.', 'not_found');
    const r = { id: id('dr'), userId: body.userId, type: body.type, status: 'open', source: 'staff', dueAt: ahead(30 * D), completedAt: null as string | null, createdAt: new Date().toISOString() };
    privacy.unshift(r);
    log(who, 'privacy.create', 'user', body.userId, reason, null, { requestId: r.id, type: body.type });
    return { ok: true, id: r.id, message: 'Logged. Due in 30 days.' };
  }],
  ['POST', /^\/privacy\/([^/]+)$/, ({ token, params, body }) => {
    const who = auth(token, 'privacy.process');
    const reason = reasonOf(body);
    const r = privacy.find((x) => x.id === params[0]) ?? fail(404, 'No such request.', 'not_found');
    if (r.status !== 'open') fail(409, 'This request is already closed.', 'conflict');
    let message = 'Request closed.';
    if (body.action === 'run_deletion') {
      if (r.type !== 'deletion') fail(400, 'Only deletion requests can run the deletion workflow.', 'invalid');
      const i = users.findIndex((u) => u.id === r.userId);
      if (i >= 0) users.splice(i, 1);
      message = 'Deleted. The account and its server data are gone; activity totals were anonymised.';
    }
    r.status = body.action === 'reject' ? 'rejected' : 'done'; r.completedAt = new Date().toISOString();
    log(who, `privacy.${body.action}`, 'user', r.userId, reason, { status: 'open', type: r.type }, { status: r.status });
    return { ok: true, message };
  }],
  ['GET', /^\/incidents$/, ({ token }) => {
    auth(token, 'incidents.view');
    return { incidents: incidents.map((i) => ({ ...i, ownerName: nameOf(i.ownerId), updates: i.updates.map((u) => ({ ...u, by: nameOf(u.staffId) })) })) };
  }],
  ['POST', /^\/incidents$/, ({ token, body }) => {
    const who = auth(token, 'incidents.manage');
    const reason = reasonOf(body);
    const inc = { id: `INC-${8 + incidents.length - 2}`, title: String(body.title ?? '').trim() || 'New incident', severity: body.severity ?? 'SEV-2', status: 'investigating', components: body.components ?? '', ownerId: who.s.id,
      userComms: 'Not yet', startedAt: new Date().toISOString(), resolvedAt: null as string | null, updates: [{ id: id('iu'), body: `Opened: ${reason}`, at: new Date().toISOString(), staffId: who.s.id }] };
    incidents.unshift(inc);
    log(who, 'incident.create', 'incident', inc.id, reason, null, { severity: inc.severity });
    return { ok: true, id: inc.id, message: `${inc.id} opened. You are the owner.` };
  }],
  ['POST', /^\/incidents\/([^/]+)$/, ({ token, params, body }) => {
    const who = auth(token, 'incidents.manage');
    const inc = incidents.find((x) => x.id === params[0]) ?? fail(404, 'No such incident.', 'not_found');
    if (inc.resolvedAt) fail(409, 'This incident is resolved.', 'conflict');
    const text = String(body.body ?? '').trim();
    if (text.length < 3) fail(400, 'Write the update.', 'invalid');
    if (body.action === 'resolve') { inc.status = 'resolved'; inc.resolvedAt = new Date().toISOString(); }
    if (body.action === 'comms') inc.userComms = text;
    if (body.action === 'update') inc.status = 'monitoring';
    inc.updates.push({ id: id('iu'), body: body.action === 'resolve' ? `Resolved: ${text}` : body.action === 'comms' ? `Users told: ${text}` : text, at: new Date().toISOString(), staffId: who.s.id });
    log(who, `incident.${body.action}`, 'incident', inc.id, text);
    return { ok: true, message: body.action === 'resolve' ? 'Incident resolved.' : 'Update added.' };
  }],
  ['GET', /^\/usage$/, ({ token }) => {
    auth(token, 'usage.view');
    const total = daily.reduce((a, d) => ({ r: a.r + d.requests, i: a.i + d.tokensIn, o: a.o + d.tokensOut }), { r: 0, i: 0, o: 0 });
    return { daily: daily.map((d) => ({ ...d, costUsd: costOf(d.tokensIn, d.tokensOut) })),
      byModel: [{ model: 'claude-opus-5-5', requests: total.r, tokensIn: total.i, tokensOut: total.o, costUsd: costOf(total.i, total.o), avgMs: 2380 }],
      prices, ngnPerUsd };
  }],
  ['POST', /^\/usage$/, ({ token, body }) => {
    const who = auth(token, 'usage.configure');
    const reason = reasonOf(body);
    if (body.prices) for (const [m, p] of Object.entries(body.prices as Record<string, { inUsdPerMTok: number; outUsdPerMTok: number }>)) {
      const before = prices[m] ?? null;
      prices[m] = { inPerMTok: Math.round(p.inUsdPerMTok * 1e6), outPerMTok: Math.round(p.outUsdPerMTok * 1e6) };
      log(who, 'config.model_prices', 'config', 'model_prices', reason, before, prices[m]);
    }
    if (body.ngnPerUsd) { const b = ngnPerUsd; ngnPerUsd = Number(body.ngnPerUsd); log(who, 'config.ngn_per_usd', 'config', 'ngn_per_usd', reason, { rate: b }, { rate: ngnPerUsd }); }
    return { ok: true, message: 'Saved as a new version. New usage is costed with these prices.' };
  }],
  ['GET', /^\/audit$/, ({ token, q }) => {
    auth(token, 'audit.view');
    const v = q.get('view');
    const keep = (a: typeof audit[number]) => !v || (v === 'controls' ? /^(controls|approval)\./.test(a.action) : v === 'users' ? a.targetType === 'user' : v === 'staff' ? a.action.startsWith('staff.') : v === 'money' ? a.action.startsWith('config.') : true);
    return { entries: audit.filter(keep).map((a) => ({ ...a, staffName: nameOf(a.staffId) ?? a.staffId })) };
  }],
  ['GET', /^\/staff$/, ({ token }) => {
    auth(token, 'staff.manage');
    return { staff: staff.map((s) => ({ id: s.id, name: s.name, email: s.email, createdAt: s.createdAt, disabledAt: s.disabledAt, roles: s.roles,
      keys: s.keys.map(({ key: _secret, ...k }) => ({ ...k, hint: `ugk_${k.prefix}_…` })) })) };
  }],
  ['POST', /^\/staff$/, ({ token, body }) => {
    const who = auth(token, 'staff.manage');
    const reason = reasonOf(body);
    if (String(body.name ?? '').trim().length < 2) fail(400, 'Write their name.', 'invalid');
    if (!STAFF_ROLES.includes(body.role)) fail(400, 'Pick a role.', 'invalid');
    const prefix = Array.from({ length: 8 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 32)]).join('');
    const key = `ugk_${prefix}_${Array.from({ length: 32 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 32)]).join('')}`;
    const s: Staff = { id: id('st'), name: String(body.name).trim(), email: body.email ?? null, roles: [body.role], disabledAt: null, createdAt: new Date().toISOString(),
      keys: [{ id: id('key'), prefix, key, label: 'First key', expiresAt: ahead((body.expiresInDays ?? 90) * D), lastUsedAt: null, revokedAt: null, createdAt: new Date().toISOString() }] };
    staff.push(s);
    log(who, 'staff.create', 'staff', s.id, reason, null, { name: s.name, role: body.role, keyPrefix: prefix });
    return { ok: true, id: s.id, accessKey: key, message: 'Staff member added. Copy the access key now and give it to them privately: it will not be shown again.' };
  }],
  ['POST', /^\/staff\/([^/]+)$/, ({ token, params, body }) => {
    const who = auth(token, 'staff.manage');
    const reason = reasonOf(body);
    const s = staff.find((x) => x.id === params[0]) ?? fail(404, 'No such staff member.', 'not_found');
    const supers = staff.filter((x) => x.roles.includes('super') && !x.disabledAt);
    if (body.action === 'issue_key') {
      const prefix = Array.from({ length: 8 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 32)]).join('');
      const key = `ugk_${prefix}_${Array.from({ length: 32 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 32)]).join('')}`;
      s.keys.unshift({ id: id('key'), prefix, key, label: 'Issued in console', expiresAt: ahead((body.expiresInDays ?? 90) * D), lastUsedAt: null, revokedAt: null, createdAt: new Date().toISOString() });
      log(who, 'staff.issue_key', 'staff', s.id, reason, null, { keyPrefix: prefix });
      return { ok: true, accessKey: key, message: 'New key issued. Copy it now: it will not be shown again.' };
    }
    if (body.action === 'revoke_key') {
      const k = s.keys.find((x) => x.id === body.keyId && !x.revokedAt) ?? fail(404, 'That key is not active.', 'not_found');
      k.revokedAt = new Date().toISOString();
      log(who, 'staff.revoke_key', 'staff', s.id, reason, null, { keyPrefix: k.prefix });
      return { ok: true, message: 'Key revoked. Anyone signed in with it is signed out on their next click.' };
    }
    if (body.action === 'set_roles') {
      const roles = (body.roles as StaffRole[]).filter((r) => STAFF_ROLES.includes(r));
      if (!roles.length) fail(400, 'Pick at least one role.', 'invalid');
      if (s.roles.includes('super') && !roles.includes('super') && supers.length <= 1) fail(409, 'Ugent needs at least one Super Admin. Make someone else a Super Admin first.', 'last_super');
      const before = s.roles; s.roles = [...new Set(roles)];
      log(who, 'staff.set_roles', 'staff', s.id, reason, { roles: before }, { roles: s.roles });
      return { ok: true, message: 'Roles updated.' };
    }
    if (body.action === 'disable') {
      if (s.id === who.s.id) fail(400, 'You can\'t disable your own account.', 'invalid');
      if (s.roles.includes('super') && supers.length <= 1) fail(409, 'Ugent needs at least one Super Admin.', 'last_super');
      s.disabledAt = new Date().toISOString();
      log(who, 'staff.disable', 'staff', s.id, reason);
      return { ok: true, message: 'Staff member disabled and signed out.' };
    }
    s.disabledAt = null;
    log(who, 'staff.enable', 'staff', s.id, reason);
    return { ok: true, message: 'Staff member re-enabled. They need an active key to sign in.' };
  }],
];

export function demoTransport(): Transport {
  return {
    async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, token?: string | null): Promise<T> {
      await new Promise((r) => setTimeout(r, 120)); // feel like a network
      const url = new URL(path.replace(/^\/admin\/v1/, ''), 'https://demo.local');
      for (const [m, re, h] of routes) {
        const match = m === method ? re.exec(url.pathname) : null;
        if (match) return structuredClone(h({ params: match.slice(1), body: body ?? {}, token: token ?? null, q: url.searchParams })) as T;
      }
      throw new ApiError(404, 'Not found.', 'not_found');
    },
  };
}
