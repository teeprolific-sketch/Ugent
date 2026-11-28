/* Admin console: staff roles, what each role may do, the registry of agent actions and the policy the phone receives.
 * Shared by the backend (which enforces it on every request), the admin console (which hides what a role can't use)
 * and the phone app (which refuses actions that are switched off). Pure data and functions only. */

export const STAFF_ROLES = ['super', 'support', 'quality', 'tns', 'ops', 'finance', 'growth', 'analyst'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const ROLE_INFO: Record<StaffRole, { name: string; does: string }> = {
  super: { name: 'Super Admin', does: 'Everything, including staff, access keys and approvals.' },
  support: { name: 'Support', does: 'Helps users: tickets, account status and privacy requests. Sees masked details only.' },
  quality: { name: 'AI Quality', does: 'Watches how well Ugent answers: activity and AI usage.' },
  tns: { name: 'Trust & Safety', does: 'Stops abuse: suspends accounts, switches off risky actions, runs incidents.' },
  ops: { name: 'Integrations & Ops', does: 'Keeps connections healthy: switches integrations off and on, runs incidents.' },
  finance: { name: 'Finance', does: 'Money and AI cost. No access to users or their activity.' },
  growth: { name: 'Growth', does: 'Aggregate numbers and product analytics only.' },
  analyst: { name: 'Analyst', does: 'Read-only aggregate dashboards and product analytics.' },
};

export const PERMISSIONS = [
  'overview.view',
  'users.view', 'users.suspend', 'users.ban', 'users.logout', 'users.disconnect', 'users.trust_lower', 'users.note',
  'activity.view',
  'controls.view', 'controls.kill_action', 'controls.kill_integration', 'controls.request_high_risk',
  'approvals.view', 'approvals.decide',
  'support.view', 'support.reply',
  'privacy.view', 'privacy.process',
  'incidents.view', 'incidents.manage',
  'usage.view', 'usage.configure',
  'audit.view',
  'staff.manage',
  'prompts.view', 'prompts.edit',
  'errors.view', 'errors.manage',
  'retention.view', 'retention.configure',
  'content.view_shared', 'emergency.request',
  'alerts.view', 'alerts.manage', 'analytics.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = [...PERMISSIONS];
export const ROLE_PERMISSIONS: Record<StaffRole, readonly Permission[]> = {
  super: ALL,
  support: ['overview.view', 'users.view', 'users.suspend', 'users.logout', 'users.disconnect', 'users.trust_lower', 'users.note', 'activity.view',
    'approvals.view', 'support.view', 'support.reply', 'privacy.view', 'privacy.process', 'content.view_shared', 'retention.view'],
  quality: ['overview.view', 'activity.view', 'controls.view', 'usage.view', 'approvals.view', 'prompts.view', 'prompts.edit', 'errors.view', 'alerts.view', 'analytics.view'],
  tns: ['overview.view', 'users.view', 'users.suspend', 'users.ban', 'users.logout', 'users.trust_lower', 'users.note', 'activity.view',
    'controls.view', 'controls.kill_action', 'controls.kill_integration', 'approvals.view', 'incidents.view', 'incidents.manage', 'audit.view',
    'content.view_shared', 'emergency.request', 'alerts.view'],
  ops: ['overview.view', 'controls.view', 'controls.kill_integration', 'incidents.view', 'incidents.manage', 'approvals.view', 'prompts.view', 'errors.view', 'errors.manage', 'alerts.view', 'alerts.manage'],
  finance: ['overview.view', 'usage.view', 'usage.configure', 'approvals.view'],
  growth: ['overview.view', 'analytics.view'],
  analyst: ['overview.view', 'usage.view', 'analytics.view'],
};

export const roleCan = (role: StaffRole, perm: Permission) => ROLE_PERMISSIONS[role].includes(perm);
export const staffCan = (roles: readonly StaffRole[], perm: Permission) => roles.some((r) => roleCan(r, perm));

/** Everything the agent can do, or will be able to do. Money actions start switched off. */
export type Risk = 'low' | 'medium' | 'high';
export interface ActionTypeInfo { key: string; name: string; risk: Risk; confirm: boolean; limit: string; live: boolean; money?: boolean; note?: string }
export const ACTION_TYPES: readonly ActionTypeInfo[] = [
  { key: 'addTask', name: 'Add a task', risk: 'low', confirm: false, limit: '60 an hour', live: true },
  { key: 'addEvent', name: 'Add a plan', risk: 'low', confirm: false, limit: '60 an hour', live: true },
  { key: 'reschedule', name: 'Reschedule the day', risk: 'low', confirm: true, limit: '20 a day', live: true },
  { key: 'moveEvent', name: 'Move one plan', risk: 'low', confirm: true, limit: '40 a day', live: true },
  { key: 'completeTask', name: 'Mark a task done', risk: 'low', confirm: false, limit: '100 a day', live: true },
  { key: 'focus', name: 'Start focus mode', risk: 'low', confirm: false, limit: '10 a day', live: true },
  { key: 'remember', name: 'Remember a fact', risk: 'low', confirm: true, limit: '30 a day', live: true },
  { key: 'directions', name: 'Open directions', risk: 'low', confirm: true, limit: '30 a day', live: true },
  { key: 'call', name: 'Start a phone call', risk: 'medium', confirm: true, limit: '30 a day', live: true },
  { key: 'message', name: 'Send a WhatsApp or SMS', risk: 'medium', confirm: true, limit: '200 a day', live: true },
  { key: 'waAutoReply', name: 'WhatsApp Business auto-reply', risk: 'medium', confirm: false, limit: '1 per customer an hour', live: true, note: 'The user turns this on in advance; it runs only during Focus.' },
  { key: 'ecosystem', name: 'Me AI product request', risk: 'low', confirm: true, limit: '10 a day', live: true, note: 'Saved as a request until the products launch.' },
  { key: 'payBill', name: 'Pay a bill', risk: 'high', confirm: true, limit: '3 a day, up to ₦50,000', live: false, money: true },
  { key: 'buyAirtime', name: 'Buy airtime or data', risk: 'high', confirm: true, limit: '5 a day, up to ₦10,000', live: false, money: true },
  { key: 'transfer', name: 'Send money', risk: 'high', confirm: true, limit: '2 a day, up to ₦100,000', live: false, money: true },
];
export const actionInfo = (key: string) => ACTION_TYPES.find((a) => a.key === key);

/** Things a kill switch can turn off, apart from single action types. */
export const KILL_TARGETS = {
  integration: [
    { key: 'googleCalendar', name: 'Google Calendar' },
    { key: 'gmail', name: 'Gmail' },
    { key: 'googleTasks', name: 'Google Tasks' },
    { key: 'googleMaps', name: 'Google Maps travel times' },
    { key: 'whatsappBusiness', name: 'WhatsApp Business' },
  ],
  channel: [
    { key: 'cloudChat', name: 'Cloud AI chat (falls back to the on-phone assistant)' },
  ],
} as const;
export type KillTargetType = 'action' | 'integration' | 'channel';

/** Trust levels: users unlock automation gradually. Staff can only lower a level. */
export const TRUST_LEVELS = [
  { level: 0, name: 'Drafts only', does: 'Ugent suggests, nothing runs without the user tapping it.' },
  { level: 1, name: 'Low risk automatic', does: 'Low-risk actions such as adding a task run straight away.' },
  { level: 2, name: 'Medium risk with confirmation', does: 'Calls and messages are allowed after the user confirms.' },
] as const;

/** What the phone receives from GET /api/config. */
export interface AppPolicy {
  version: number;
  disabledActions: string[];
  disabledIntegrations: string[];
  cloudChat: boolean;
  trustLevel: number;
  status: 'active' | 'suspended' | 'banned';
}

/** Is this action allowed for a user right now? Shared by the server (chat) and the phone (before running). */
export function actionAllowed(policy: Pick<AppPolicy, 'disabledActions' | 'trustLevel' | 'status'>, actionType: string): { ok: true } | { ok: false; reason: string } {
  if (policy.status !== 'active') return { ok: false, reason: 'account_suspended' };
  if (policy.disabledActions.includes(actionType)) return { ok: false, reason: 'action_disabled' };
  const info = actionInfo(actionType);
  if (!info) return { ok: true };
  if (!info.live) return { ok: false, reason: 'action_disabled' };
  if (info.risk === 'medium' && policy.trustLevel < 2) return { ok: false, reason: 'trust_level' };
  return { ok: true };
}

/** Plain, content-free summary of an action for the admin activity log. Never includes text, names or numbers. */
export function actionSummary(a: { type: string } & Record<string, unknown>): string {
  switch (a.type) {
    case 'addTask': return 'Add a task';
    case 'addEvent': return `Add a plan · ${Number(a.dur) || 0} min`;
    case 'reschedule': return `Reschedule (${String(a.reason)}) · ${Array.isArray(a.moves) ? a.moves.length : 0} plans`;
    case 'moveEvent': return 'Move one plan';
    case 'completeTask': return 'Mark a task done';
    case 'focus': return `Focus · ${Number(a.mins) || 0} min`;
    case 'call': return 'Call a contact';
    case 'message': return `${a.channel === 'sms' ? 'SMS' : 'WhatsApp'} to a contact · ${typeof a.text === 'string' ? a.text.length : 0} characters`;
    case 'directions': return 'Directions to a place';
    case 'remember': return 'Remember a fact';
    case 'ecosystem': return `Me AI request · ${String(a.product)}`;
    default: return a.type;
  }
}


/* ---------- AI prompts and model routing ---------- */

/** Models staff may route Ugent's cloud chat to. Prices in USD per million tokens (input, output), as published. */
export const CHAT_MODELS = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', note: 'Most capable. The default.', inUsd: 4, outUsd: 20 },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', note: 'Faster and cheaper; strong for everyday chat.', inUsd: 2, outUsd: 10 },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: 'Fastest and cheapest; check quality first.', inUsd: 0.1, outUsd: 0.5 },
] as const;
export type ChatModelId = (typeof CHAT_MODELS)[number]['id'];
export const EFFORTS = ['low', 'medium', 'high'] as const;

/** How cloud chat runs. When the cloud is off, slow or fails, the on-phone assistant answers: that fallback can't be turned off. */
export interface ChatRouting { model: ChatModelId; effort: (typeof EFFORTS)[number]; maxTokens: number; timeoutMs: number; cloudEnabled: boolean }
export const DEFAULT_ROUTING: ChatRouting = { model: 'claude-opus-5-5', effort: 'low', maxTokens: 4096, timeoutMs: 30000, cloudEnabled: true };
export const ROUTING_LIMITS = { maxTokens: [1024, 16000], timeoutMs: [5000, 60000] } as const;
export const PROMPT_LIMITS = { min: 200, max: 20000 } as const;
/** A prompt can be sent for approval only if its automatic tests score at least this (percent of cases passed),
 *  and no more than PROMPT_EVAL_MAX_DROP points below the live prompt's latest score. */
export const PROMPT_EVAL_PASS = 90;
export const PROMPT_EVAL_MAX_DROP = 5;

/* ---------- Data retention ---------- */

/** How long detailed records are kept before the daily clean-up removes them. Totals per day are kept. */
export interface RetentionPolicy {
  actionEventsDays: number; usageRecordsDays: number; appEventsDays: number; waInboxDays: number; errorEventsDays: number;
  closedTicketDays: number; sessionsDays: number; auditYears: number;
}
export const DEFAULT_RETENTION: RetentionPolicy = { actionEventsDays: 30, usageRecordsDays: 30, appEventsDays: 90, waInboxDays: 30, errorEventsDays: 30, closedTicketDays: 14, sessionsDays: 30, auditYears: 7 };
export const RETENTION_LIMITS: Record<keyof RetentionPolicy, [number, number]> = {
  actionEventsDays: [7, 365], usageRecordsDays: [30, 365], appEventsDays: [35, 400], waInboxDays: [1, 90], errorEventsDays: [7, 90], closedTicketDays: [1, 90], sessionsDays: [1, 90], auditYears: [7, 10],
};
export const RETENTION_INFO: Record<keyof RetentionPolicy, string> = {
  actionEventsDays: 'Agent activity (one row per action). Daily totals are kept.',
  usageRecordsDays: 'AI usage (one row per cloud request). Daily totals per model are kept.',
  appEventsDays: 'Product analytics (which features each person used, per day). Daily totals are kept.',
  waInboxDays: 'Customer messages on connected WhatsApp Business numbers.',
  errorEventsDays: 'Individual error reports. Error groups and counts are kept.',
  closedTicketDays: 'Support conversations and anything a user shared, counted from when the ticket closed. The ticket itself is kept without its text.',
  sessionsDays: 'Ended staff sign-in sessions.',
  auditYears: 'The audit log, in years. The database refuses to delete newer entries.',
};

/* ---------- Alerts ---------- */

/** What can page someone. Thresholds are set in the console; delivery is PagerDuty, a chat webhook (Slack, Teams) and/or email. */
export const ALERT_RULES = [
  { key: 'error_spike', name: 'Error spike', does: 'Errors in the last 15 minutes are well above normal.', unit: 'errors in 15 min' },
  { key: 'app_crash', name: 'New app crash', does: 'A crash that started in the last day is reported several times in an hour.', unit: 'crash reports in an hour' },
  { key: 'action_failures', name: 'Actions failing', does: 'Too many of the things Ugent does are failing in the last hour.', unit: '% failed' },
  { key: 'cloud_fallback', name: 'Cloud AI failing', does: 'Cloud chat keeps falling back to the on-phone assistant.', unit: '% fell back' },
  { key: 'sev1_incident', name: 'SEV-1 incident', does: 'Someone opened a SEV-1 incident.', unit: '' },
  { key: 'cleanup_missed', name: 'Clean-up missed', does: 'The daily data clean-up failed or has not run for two days.', unit: '' },
] as const;
export type AlertRuleKey = (typeof ALERT_RULES)[number]['key'];
export interface AlertRuleConfig { on: boolean; threshold: number; minVolume: number; page: boolean }
/** threshold: error_spike = times the normal rate; app_crash = crash reports in the last hour; action_failures and cloud_fallback = percent.
 *  minVolume: ignore quiet periods (fewer events than this). page: wake someone up (PagerDuty) or only notify the chat channel. */
export const DEFAULT_ALERT_RULES: Record<AlertRuleKey, AlertRuleConfig> = {
  error_spike: { on: true, threshold: 3, minVolume: 20, page: true },
  app_crash: { on: true, threshold: 5, minVolume: 0, page: true },
  action_failures: { on: true, threshold: 10, minVolume: 50, page: false },
  cloud_fallback: { on: true, threshold: 30, minVolume: 50, page: false },
  sev1_incident: { on: true, threshold: 0, minVolume: 0, page: true },
  cleanup_missed: { on: true, threshold: 0, minVolume: 0, page: false },
};

/* ---------- Product analytics ---------- */

/** The only events the app may send: a fixed name plus, for some, one value from a fixed list. No text, no ids, no content. */
export const ONBOARDING_STEPS = ['welcome', 'language', 'rhythm', 'hustle', 'control', 'done'] as const;
export const FEATURES = ['chat', 'voice', 'live', 'quick_capture', 'focus', 'reschedule', 'brief', 'search', 'tasks', 'schedule',
  'memory', 'insights', 'connections', 'team', 'ecosystem', 'low_data'] as const;
export const SCREENS_VIEWED = ['pricing', 'help', 'privacy', 'settings', 'offline', 'appearance'] as const;
export const APP_EVENTS = ['app_open', 'onboarding_step', 'onboarding_done', 'feature_used', 'screen_viewed', 'upgrade_started'] as const;
