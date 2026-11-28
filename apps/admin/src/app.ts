/* The Ugent admin console. Plain TypeScript and DOM, no framework.
 * Every screen asks the admin API for data and every button calls the admin API; the server decides what each role may do.
 * The console only hides buttons a role can't use, so people aren't offered things that would be refused. */
import type { Permission, StaffRole } from '@ugent/core/admin';
import { ROLE_INFO, STAFF_ROLES } from '@ugent/core/admin';
import { ApiError, type Session } from './api';

/* ---------- small helpers ---------- */
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const n = (v: number | null | undefined) => (v == null ? '–' : Number(v).toLocaleString('en-GB'));
const usd = (v: number | null | undefined) => (v == null ? 'Not set' : `$${v < 10 ? v.toFixed(2) : Math.round(v).toLocaleString('en-GB')}`);
const ngn = (v: number | null | undefined, rate: number | null) => (v == null || !rate ? '' : `₦${Math.round(v * rate).toLocaleString('en-GB')}`);
const when = (iso: string | null | undefined) => {
  if (!iso) return '–';
  const d = Date.now() - Date.parse(iso), m = Math.round(d / 60000);
  if (d < 0) { const h = Math.round(-d / 3600000); return h < 48 ? `in ${h} h` : `in ${Math.round(h / 24)} days`; }
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24); return days < 14 ? `${days} day${days > 1 ? 's' : ''} ago` : new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
const PILL: Record<string, string> = {
  active: 'good', executed: 'good', done: 'good', approved: 'good', resolved: 'good', closed: 'plain', on: 'good',
  open: 'warn', waiting: 'info', pending: 'warn', proposed: 'info', monitoring: 'info', investigating: 'crit', undone: 'plain',
  suspended: 'warn', banned: 'crit', failed: 'crit', blocked: 'crit', rejected: 'plain', expired: 'plain', off: 'crit',
  high: 'crit', medium: 'warn', low: 'plain', normal: 'plain', 'SEV-1': 'crit', 'SEV-2': 'warn', 'SEV-3': 'info',
};
const WORD: Record<string, string> = { executed: 'done', proposed: 'suggested', waAutoReply: 'auto-reply', consent_withdrawal: 'consent withdrawn' };
const pill = (s: string, label?: string) => `<span class="pill p-${PILL[s] ?? 'plain'}">${esc(label ?? WORD[s] ?? s)}</span>`;
const planName = (p: string) => ({ free: 'Free', pro: 'Pro', team: 'Team' })[p] ?? p;
const LANG: Record<string, string> = { en: 'English', pcm: 'Pidgin', yo: 'Yoruba', ha: 'Hausa', ig: 'Igbo', fr: 'French', sw: 'Swahili' };
const SERVICE: Record<string, string> = { googleCalendar: 'Google Calendar', gmail: 'Gmail', googleTasks: 'Google Tasks', googleMaps: 'Google Maps', whatsappBusiness: 'WhatsApp Business' };
const service = (c: string) => c.replace(/^\w+/, (k) => SERVICE[k] ?? k);
const plural = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;
const PLATFORM: Record<string, string> = { android: 'Android', ios: 'iPhone', web: 'Web' };
const CHANNEL: Record<string, string> = { app: 'App', whatsapp: 'WhatsApp', email: 'Email' };
const DELIVERY: Record<string, string> = { app: 'shown in the app', sent: 'sent', failed: 'not sent', not_configured: 'saved, not sent (channel not set up)', received: 'received' };
/** Line-by-line differences between two texts, for reviewing prompt changes. */
function lineDiff(a: string, b: string) {
  const x = a.split('\n'), y = b.split('\n');
  const L = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: string[] = [];
  let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { out.push(`<div class="d-same">${esc(x[i]) || '&nbsp;'}</div>`); i++; j++; }
    else if (j < y.length && (i >= x.length || L[i][j + 1] >= L[i + 1][j])) { out.push(`<div class="d-add">+ ${esc(y[j])}</div>`); j++; }
    else { out.push(`<div class="d-del">− ${esc(x[i])}</div>`); i++; }
  }
  return out.join('');
}
const roleName = (r: string) => ROLE_INFO[r as StaffRole]?.name ?? r;
const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];

/* ---------- navigation ---------- */
interface Page { key: string; title: string; sub: string; perm: Permission; badge?: keyof Overview['open'] }
const PAGES: Page[] = [
  { key: 'home', title: 'Home', sub: 'What needs you today', perm: 'overview.view' },
  { key: 'users', title: 'Users', sub: 'Find someone, fix their account', perm: 'users.view' },
  { key: 'support', title: 'Support', sub: 'App, WhatsApp and email', perm: 'support.view', badge: 'tickets' },
  { key: 'controls', title: 'Agent controls', sub: 'Pause what Ugent can do', perm: 'controls.view', badge: 'killSwitches' },
  { key: 'activity', title: 'Activity', sub: 'What Ugent did, without content', perm: 'activity.view' },
  { key: 'privacy', title: 'Privacy requests', sub: 'Exports and deletions', perm: 'privacy.view', badge: 'privacyRequests' },
  { key: 'incidents', title: 'Incidents', sub: 'Outages and how we handle them', perm: 'incidents.view', badge: 'incidents' },
  { key: 'approvals', title: 'Approvals', sub: 'Changes that need a second person', perm: 'approvals.view', badge: 'approvals' },
  { key: 'usage', title: 'AI usage & cost', sub: 'Requests, tokens, money', perm: 'usage.view' },
  { key: 'prompts', title: 'AI prompts & routing', sub: 'How Ugent talks, which model', perm: 'prompts.view' },
  { key: 'errors', title: 'Errors', sub: 'What broke, where, how often', perm: 'errors.view' },
  { key: 'alerts', title: 'Alerts', sub: 'Who gets paged, and when', perm: 'alerts.view', badge: 'alerts' },
  { key: 'analytics', title: 'Product analytics', sub: 'How people use Ugent', perm: 'analytics.view' },
  { key: 'staff', title: 'Staff & access keys', sub: 'Who can sign in here', perm: 'staff.manage' },
  { key: 'audit', title: 'Audit log', sub: 'Every change, who and why', perm: 'audit.view' },
  { key: 'retention', title: 'Data clean-up', sub: 'How long we keep things', perm: 'retention.view' },
];

interface Me { staff: { id: string; name: string; roles: StaffRole[] }; permissions: Permission[] }
interface Overview {
  people: { total: number; activeToday: number; newThisWeek: number; byPlan: Record<string, number> };
  usage: { chatsToday: number; aiRequests24h: number; tokensIn24h: number; tokensOut24h: number; costUsd24h: number | null };
  actions: { last24h: Record<string, number>; successRate: number | null };
  open: { tickets: number; approvals: number; killSwitches: number; incidents: number; privacyRequests: number; alerts?: number };
  attention: { level: string; title: string; detail: string; go: string }[];
}
type OkMsg = { ok: boolean; message: string; accessKey?: string; id?: string };

export interface AppOptions { session: Session; demo: boolean; demoKeys?: { name: string; role: StaffRole; key: string }[] }

export function startApp(root: HTMLElement, layer: HTMLElement, opt: AppOptions) {
  const S = opt.session;
  let me: Me | null = null;
  let counts: Overview['open'] | null = null;
  const can = (p: Permission) => !!me?.permissions.includes(p);
  const demoBar = opt.demo ? '<div class="demo-bar"><b>Demo console.</b> Everything here is made up and resets when you reload. The real console signs in to the real admin API.</div>' : '';

  /* ---------- toast and dialogs ---------- */
  let toastTimer = 0;
  function toast(msg: string, err = false) {
    $$('.toast').forEach((t) => t.remove());
    const t = document.createElement('div');
    t.className = `toast${err ? ' err' : ''}`; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.append(t);
    clearTimeout(toastTimer); toastTimer = window.setTimeout(() => t.remove(), 4200);
  }

  interface Field { name: string; label: string; type?: 'text' | 'textarea' | 'select' | 'number' | 'checks'; options?: [string, string][]; value?: string; placeholder?: string; hint?: string }
  interface Ask { title: string; intro?: string; blast?: string; fields?: Field[]; reason?: boolean; reasonHint?: string; confirm: string; danger?: boolean; run: (v: Record<string, string>) => Promise<OkMsg | void> }
  /** Opens a dialog. A reason is asked for every sensitive change; it goes in the audit log. */
  function ask(a: Ask) {
    const fields = [...(a.fields ?? []), ...(a.reason === false ? [] : [{ name: 'reason', label: 'Reason', type: 'textarea' as const, placeholder: a.reasonHint ?? 'Why are you doing this? Saved in the audit log.' }])];
    const fieldHtml = (f: Field) => {
      const id = `f_${f.name}`;
      const control = f.type === 'textarea' ? `<textarea id="${id}" name="${f.name}" placeholder="${esc(f.placeholder)}">${esc(f.value)}</textarea>`
        : f.type === 'select' ? `<select id="${id}" name="${f.name}">${f.options!.map(([v, l]) => `<option value="${esc(v)}"${v === f.value ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`
        : f.type === 'checks' ? `<div class="stack" style="gap:6px">${f.options!.map(([v, l]) => `<label class="small"><input type="checkbox" name="${f.name}" value="${esc(v)}"${(f.value ?? '').split(',').includes(v) ? ' checked' : ''}> ${esc(l)}</label>`).join('')}</div>`
        : `<input id="${id}" name="${f.name}" type="${f.type ?? 'text'}" value="${esc(f.value)}" placeholder="${esc(f.placeholder)}">`;
      return `<div class="field"><label for="${id}">${esc(f.label)}</label>${control}${f.hint ? `<div class="small muted">${esc(f.hint)}</div>` : ''}</div>`;
    };
    layer.innerHTML = `<div class="scrim"><form class="modal" role="dialog" aria-modal="true" aria-labelledby="dlg-t">
      <h2 id="dlg-t">${esc(a.title)}</h2>${a.intro ? `<p class="muted" style="margin:8px 0 0">${a.intro}</p>` : ''}
      ${a.blast ? `<div class="blast">${esc(a.blast)}</div>` : ''}
      ${fields.map(fieldHtml).join('')}
      <div class="error" hidden></div>
      <div class="actions"><button type="button" class="btn" data-x>Cancel</button><button type="submit" class="btn ${a.danger ? 'danger solid' : 'primary'}">${esc(a.confirm)}</button></div>
    </form></div>`;
    const form = $<HTMLFormElement>('form', layer);
    const close = () => { layer.innerHTML = ''; document.removeEventListener('keydown', onKey); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    $('[data-x]', layer).onclick = close;
    $('.scrim', layer).addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) close(); });
    ($('textarea, input, select', form) as HTMLElement | null)?.focus();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const v: Record<string, string> = {};
      for (const f of fields) v[f.name] = f.type === 'checks' ? $$<HTMLInputElement>(`[name="${f.name}"]:checked`, form).map((c) => c.value).join(',') : (form.elements.namedItem(f.name) as HTMLInputElement).value;
      const err = $('.error', form);
      if (a.reason !== false && v.reason.trim().length < 5) { err.hidden = false; err.textContent = 'Write a short reason (at least 5 characters). It is saved in the audit log.'; return; }
      const btn = $<HTMLButtonElement>('[type=submit]', form); btn.disabled = true;
      try {
        const r = await a.run(v);
        close();
        if (r?.accessKey) showKey(r.accessKey, r.message);
        else if (r?.message) toast(r.message);
        await render();
      } catch (x) {
        btn.disabled = false; err.hidden = false; err.textContent = x instanceof ApiError ? x.message : 'Something went wrong.';
        if (x instanceof ApiError && x.status === 401) { close(); signedOut(x.message); }
      }
    };
  }
  /** A read-only window for content that was opened with a reason (shared messages, emergency view). */
  function showInfo(title: string, html: string, footer = '') {
    layer.innerHTML = `<div class="scrim"><div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="i-t"><h2 id="i-t">${esc(title)}</h2>${html}
      <div class="actions">${footer}<button class="btn primary" data-x>Close</button></div></div></div>`;
    const close = () => { layer.innerHTML = ''; };
    $('[data-x]', layer).onclick = close;
    $('.scrim', layer).addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) close(); });
  }
  function showKey(key: string, message: string) {
    layer.innerHTML = `<div class="scrim"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="k-t">
      <h2 id="k-t">Copy this access key now</h2><p class="muted">${esc(message)}</p>
      <div class="key-reveal" id="newkey">${esc(key)}</div>
      <div class="note" style="margin-top:12px">Give it to the person privately, never in a group chat or email thread. It works only for them, and only until it is revoked or expires. Ugent stores only a fingerprint of it, so nobody can look it up later.</div>
      <div class="actions"><button class="btn" data-copy>Copy key</button><button class="btn primary" data-x>I've copied it</button></div></div></div>`;
    $('[data-copy]', layer).onclick = () => navigator.clipboard?.writeText(key).then(() => toast('Copied.'), () => toast('Select the key and copy it.', true));
    $('[data-x]', layer).onclick = () => { layer.innerHTML = ''; };
  }

  /* ---------- sign in ---------- */
  function signedOut(message?: string) {
    S.set(null); me = null;
    root.innerHTML = `${demoBar}<main class="signin"><div class="signin-card">
      <div class="wordmark">Ugent<span>Admin</span></div>
      <h1 style="margin-top:18px">Sign in</h1>
      <p class="muted" style="margin:6px 0 0">Enter your personal access key. A Super Admin gives each staff member their own key; it decides what you can see and do here.</p>
      <form id="signin"><div class="field"><label for="key">Access key</label>
        <input id="key" class="key-input" type="password" autocomplete="off" spellcheck="false" placeholder="ugk_xxxxxxxx_…"></div>
        <div class="error" ${message ? '' : 'hidden'}>${esc(message)}</div>
        <div class="btns" style="margin-top:16px"><button class="btn primary" type="submit">Sign in</button><label class="small muted"><input type="checkbox" id="show"> Show key</label></div>
      </form>
      <p class="small muted" style="margin-top:16px">Never share your key. If you think someone else has it, tell a Super Admin so they can revoke it. Sessions end after 12 hours, or 30 minutes without use.</p>
      ${opt.demoKeys ? `<div class="demo-keys"><h3>Demo keys, one per person</h3><p class="small muted" style="margin:4px 0 8px">Try a few: each role sees different screens and buttons.</p>
        ${opt.demoKeys.map((k) => `<div class="demo-key"><div class="who"><b>${esc(k.name)}</b> · ${esc(roleName(k.role))}<div class="small muted">${esc(ROLE_INFO[k.role].does)}</div></div><button class="btn small" data-key="${esc(k.key)}">Use</button></div>`).join('')}</div>` : ''}
    </div></main>`;
    const input = $<HTMLInputElement>('#key');
    $<HTMLInputElement>('#show').onchange = (e) => { input.type = (e.target as HTMLInputElement).checked ? 'text' : 'password'; };
    $$('[data-key]').forEach((b) => (b.onclick = () => { input.value = b.dataset.key!; input.type = 'text'; $<HTMLInputElement>('#show').checked = true; input.focus(); }));
    $<HTMLFormElement>('#signin').onsubmit = async (e) => {
      e.preventDefault();
      const err = $('.error');
      try {
        const r = await S.post<{ token: string }>('/admin/v1/auth/login', { accessKey: input.value.trim() });
        S.set(r.token); input.value = '';
        if (!location.hash || location.hash === '#') location.hash = '#home';
        await boot();
      } catch (x) { err.hidden = false; err.textContent = x instanceof ApiError ? x.message : 'Something went wrong.'; }
    };
    input.focus();
  }

  /* ---------- shell ---------- */
  async function boot() {
    if (!S.token) return signedOut();
    try { me = await S.get<Me>('/admin/v1/me'); } catch (x) { return signedOut(x instanceof ApiError && x.status !== 401 ? x.message : undefined); }
    window.onhashchange = () => render();
    await render();
  }
  const route = () => { const [page = 'home', ...rest] = location.hash.replace(/^#/, '').split('/'); return { page, id: rest.join('/') || null }; };

  async function render() {
    if (!me) return;
    const { page, id } = route();
    const allowed = PAGES.filter((p) => can(p.perm));
    const current = allowed.find((p) => p.key === page) ?? allowed[0];
    if (can('overview.view')) S.get<Overview>('/admin/v1/overview').then((o) => { counts = o.open; paintBadges(); }).catch(() => {});
    if (!$('.shell', root)) {
      root.innerHTML = `${demoBar}<div class="shell"><aside class="side"><div class="wordmark">Ugent<span>Admin</span></div>
        <nav class="nav" aria-label="Sections"></nav>
        <div class="me"><div><div class="name">${esc(me.staff.name)}</div><div class="small muted">${me.staff.roles.map(roleName).map(esc).join(', ')}</div></div>
        <button class="btn small" id="out">Sign out</button></div></aside><main class="main" id="main"></main></div>`;
      $('#out').onclick = async () => { await S.post('/admin/v1/auth/logout', {}).catch(() => {}); location.hash = ''; signedOut(); };
    }
    $('.nav', root).innerHTML = allowed.map((p) => `<a href="#${p.key}" class="${p === current ? 'on' : ''}" ${p === current ? 'aria-current="page"' : ''} data-page="${p.key}"><b>${esc(p.title)}<i class="badge" hidden></i></b><span>${esc(p.sub)}</span></a>`).join('');
    paintBadges();
    const main = $('#main', root);
    try { await SCREENS[current.key](main, id); }
    catch (x) {
      if (x instanceof ApiError && x.status === 401) return signedOut(x.message);
      main.innerHTML = `<div class="panel"><h2>That didn't load</h2><p class="muted">${esc(x instanceof ApiError ? x.message : 'Something went wrong.')}</p><button class="btn" id="retry">Try again</button></div>`;
      $('#retry').onclick = () => render();
    }
  }
  function paintBadges() {
    if (!counts) return;
    for (const p of PAGES) {
      const b = $(`[data-page="${p.key}"] .badge`, root) as HTMLElement | null;
      if (!b || !p.badge) continue;
      const v = counts[p.badge] ?? 0; b.hidden = !v; b.textContent = String(v);
    }
  }
  const head = (title: string, intro: string, actions = '') => `<div class="head"><div><h1>${esc(title)}</h1><p>${intro}</p></div>${actions ? `<div class="btns">${actions}</div>` : ''}</div>`;
  const post = (path: string, body: unknown) => S.post<OkMsg>(`/admin/v1${path}`, body);

  /* ---------- screens ---------- */
  const SCREENS: Record<string, (el: HTMLElement, id: string | null) => Promise<void>> = {
    async home(el) {
      const o = await S.get<Overview>('/admin/v1/overview');
      counts = o.open; paintBadges();
      const need = o.attention.filter((a) => PAGES.some((p) => p.key === a.go && can(p.perm)));
      const hour = new Date().getHours();
      const hello = `${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}, ${me!.staff.name.split(' ')[0]}`;
      const done = o.actions.last24h.executed ?? 0, failed = o.actions.last24h.failed ?? 0, blocked = o.actions.last24h.blocked ?? 0;
      const plans = Object.entries(o.people.byPlan).map(([p, v]) => `${n(v)} ${planName(p)}`).join(' · ');
      const quick: [Permission, string, string][] = [
        ['users.view', '#users', 'Find a user'], ['support.view', '#support', 'Answer tickets'], ['controls.kill_action', '#controls', 'Pause something Ugent does'],
        ['controls.kill_integration', '#controls', 'Pause an integration'], ['incidents.manage', '#incidents', 'Open an incident'], ['privacy.process', '#privacy', 'Handle a privacy request'],
        ['usage.view', '#usage', 'See AI cost'], ['prompts.edit', '#prompts', 'Edit the AI prompt'], ['errors.view', '#errors', 'Check errors'], ['staff.manage', '#staff', 'Add a staff member'], ['audit.view', '#audit', 'Check the audit log'],
      ];
      const seen = new Set<string>();
      const quickHtml = quick.filter(([p, href]) => can(p) && !seen.has(href) && seen.add(href)).map(([, href, label]) => `<a class="btn" href="${href}">${esc(label)}</a>`).join('');
      el.innerHTML = `${head(hello, `You're signed in as <b>${me!.staff.roles.map(roleName).map(esc).join(', ')}</b>. ${esc(ROLE_INFO[me!.staff.roles[0]].does)}`)}
      <div class="stack">
        <div class="status-line ${need.length ? 'attention' : 'ok'}"><span class="dot"></span><div><b>${need.length ? `${need.length} thing${need.length > 1 ? 's' : ''} need${need.length > 1 ? '' : 's'} you` : 'Everything is running normally'}</b>
          <div class="small">${need.length ? 'Start with the top one. Each item opens the screen where you can deal with it.' : 'No open incidents, nothing paused and nobody waiting on you.'}</div></div></div>
        ${need.length ? `<section class="panel"><div class="panel-head"><h2>Needs you</h2></div>${need.map((a) => `<div class="todo">${pill(a.level === 'critical' ? 'high' : a.level === 'warning' ? 'medium' : 'waiting', a.level === 'critical' ? 'urgent' : a.level === 'warning' ? 'soon' : 'when you can')}
          <div class="txt"><b>${esc(a.title)}</b><span class="small muted">${esc(a.detail)}</span></div><a class="btn small" href="#${esc(a.go)}">Open</a></div>`).join('')}</section>` : ''}
        <section><h2 style="margin-bottom:10px">Ugent today</h2><div class="numbers">
          <div class="number"><div class="v">${n(o.people.activeToday)}</div><div class="l">People used Ugent today</div><div class="e">Out of ${n(o.people.total)} accounts: ${esc(plans)}</div></div>
          <div class="number"><div class="v">${n(o.people.newThisWeek)}</div><div class="l">New this week</div><div class="e">Accounts created in the last 7 days</div></div>
          <div class="number"><div class="v">${n(o.usage.chatsToday)}</div><div class="l">Chats today</div><div class="e">Messages people sent to Ugent. ${n(o.usage.aiRequests24h)} went to the cloud AI; the rest were answered on the phone.</div></div>
          <div class="number"><div class="v">${o.actions.successRate == null ? '–' : `${Math.round(o.actions.successRate * 100)}%`}</div><div class="l">Actions that worked</div><div class="e">${n(done)} done, ${n(failed)} failed, ${n(blocked)} stopped by a rule (last 24 h)</div></div>
          ${can('usage.view') ? `<div class="number"><div class="v">${usd(o.usage.costUsd24h)}</div><div class="l">AI cost, last 24 h</div><div class="e">${o.usage.costUsd24h == null ? 'Set model prices in AI usage & cost to see this.' : `${n(o.usage.tokensIn24h + o.usage.tokensOut24h)} tokens`}</div></div>` : ''}
        </div></section>
        ${quickHtml ? `<section class="panel"><div class="panel-head"><h2>Shortcuts for your role</h2></div><div class="btns">${quickHtml}</div></section>` : ''}
        <div class="note plain small">What you can't see here, by design: people's chats, memory, notes and habits. They live only on their phones. Names, numbers and emails are masked.</div>
      </div>`;
    },

    async users(el, id) {
      if (id) return userDetail(el, id);
      const q = new URLSearchParams(location.search).get('q') ?? (el.dataset.q ?? '');
      const { users } = await S.get<{ users: any[] }>(`/admin/v1/users${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      el.innerHTML = `${head('Users', 'Search by name or user ID. Names are shortened and phone numbers hidden; open someone to see what you can do for them.')}
      <section class="panel"><form id="uq" class="btns" style="margin-bottom:12px"><input type="search" id="q" value="${esc(q)}" placeholder="Name or user ID" style="max-width:340px"><button class="btn">Search</button></form>
      ${users.length ? `<div class="tbl"><table><thead><tr><th>Person</th><th>Plan</th><th>Account</th><th>Trust</th><th>Language</th><th>Last seen</th></tr></thead><tbody>
      ${users.map((u) => `<tr class="click ${u.status === 'banned' ? 'stripe-crit' : u.status === 'suspended' ? 'stripe-warn' : ''}" data-go="#users/${esc(u.id)}"><td><b>${esc(u.name)}</b><div class="mono muted">${esc(u.id)}</div></td><td>${esc(planName(u.plan))}</td><td>${pill(u.status)}</td><td>Level ${u.trustLevel}</td><td>${esc(LANG[u.lang] ?? u.lang)}</td><td>${when(u.lastSeenAt)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">Nobody matches that search.</div>'}</section>`;
      $<HTMLFormElement>('#uq').onsubmit = (e) => { e.preventDefault(); el.dataset.q = $<HTMLInputElement>('#q').value.trim(); SCREENS.users(el, null); };
      bindRows(el);
    },

    async support(el, id) {
      if (id) return ticketDetail(el, id);
      const { tickets, channels } = await S.get<{ tickets: any[]; channels: { whatsapp: { receive: boolean; send: boolean }; email: { receive: boolean; send: boolean } } }>('/admin/v1/tickets');
      const filter = el.dataset.f ?? 'open';
      const list = tickets.filter((t) => filter === 'all' || t.status === filter);
      const off = (['whatsapp', 'email'] as const).filter((c) => !channels?.[c]?.receive || !channels?.[c]?.send);
      el.innerHTML = `${head('Support', 'Messages from the app, WhatsApp and email in one place. Replies go back the way the message came. Phone numbers, emails, card numbers and codes are removed before you see them.')}
      ${off.length ? `<div class="note small" style="margin-bottom:16px">${off.map((c) => CHANNEL[c]).join(' and ')} ${off.length > 1 ? 'are' : 'is'} not fully set up yet, so ${off.length > 1 ? 'those messages' : 'messages there'} may not arrive or replies may not go out. See ADMIN_CONFIG.md.</div>` : ''}
      <section class="panel"><div class="chips" style="margin-bottom:12px">${['open', 'waiting', 'closed', 'all'].map((f) => `<button class="chip ${f === filter ? 'on' : ''}" data-f="${f}">${f === 'all' ? 'All' : f[0].toUpperCase() + f.slice(1)} (${f === 'all' ? tickets.length : tickets.filter((t) => t.status === f).length})</button>`).join('')}</div>
      ${list.length ? `<div class="tbl"><table><thead><tr><th>Ticket</th><th>From</th><th>Via</th><th>Priority</th><th>Status</th><th>Received</th></tr></thead><tbody>
      ${list.map((t) => `<tr class="click ${t.priority === 'high' ? 'stripe-crit' : ''}" data-go="#support/${esc(t.id)}"><td><b>${esc(t.topic[0].toUpperCase() + t.topic.slice(1))}</b>${t.hasShared ? ' <span class="pill p-info">shared chat</span>' : ''}<div class="small muted">${esc(t.preview)}</div></td><td>${esc(t.userName)}<div class="small muted">${t.plan ? esc(planName(t.plan)) : t.channel === 'app' ? '' : 'No Ugent account linked'}</div></td><td>${esc(CHANNEL[t.channel] ?? 'App')}${t.messages > 1 ? `<div class="small muted">${t.messages} messages</div>` : ''}</td><td>${pill(t.priority)}</td><td>${pill(t.status)}${t.assignedTo ? `<div class="small muted">${t.assignedTo === me!.staff.id ? 'yours' : 'taken'}</div>` : ''}</td><td>${when(t.createdAt)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No tickets here. Nice.</div>'}</section>`;
      $$('[data-f]', el).forEach((b) => (b.onclick = () => { el.dataset.f = b.dataset.f!; SCREENS.support(el, null); }));
      bindRows(el);
    },

    async controls(el) {
      const c = await S.get<{ actions: any[]; integrations: any[]; channels: any[]; history: any[] }>('/admin/v1/controls');
      const canAct = can('controls.kill_action'), canInt = can('controls.kill_integration');
      const sw = (type: string, t: any, allowed: boolean) => {
        const off = !!t.killSwitch;
        if (!allowed) return off ? pill('off', 'paused') : pill('on', 'on');
        return off ? `<button class="btn small" data-clear="${esc(t.killSwitch.id)}" data-name="${esc(t.name)}">Turn back on</button>` : `<button class="btn small danger" data-kill="${type}:${esc(t.key)}" data-name="${esc(t.name)}" data-aff="${t.affectedUsers}">Pause</button>`;
      };
      const row = (type: string, t: any, allowed: boolean, extra = '') => `<tr class="${t.killSwitch ? 'stripe-crit' : ''}"><td><b>${esc(t.name)}</b>${t.killSwitch ? `<div class="small" style="color:var(--crit)">Paused ${when(t.killSwitch.createdAt)}: ${esc(t.killSwitch.reason)}</div>` : ''}${t.note ? `<div class="small muted">${esc(t.note)}</div>` : ''}</td>${extra}<td class="num">${n(t.affectedUsers)}</td><td>${sw(type, t, allowed)}</td></tr>`;
      const live = c.actions.filter((a) => a.live), money = c.actions.filter((a) => !a.live);
      el.innerHTML = `${head('Agent controls', 'Pause something Ugent does, for everyone, within a minute. Use it when something is going wrong; you can turn it back on at any time. People see a plain message that it is paused.')}
      <div class="stack">
      <section class="panel"><div class="panel-head"><h2>Things Ugent can do</h2><span class="small muted">"People" = used it in the last 7 days</span></div><div class="tbl"><table><thead><tr><th>Action</th><th>Risk</th><th>Asks first</th><th>Limit</th><th>People</th><th></th></tr></thead><tbody>
        ${live.map((a) => row('action', a, canAct, `<td>${pill(a.risk)}</td><td>${a.confirm ? 'Yes' : 'No'}</td><td class="small">${esc(a.limit)}</td>`)).join('')}</tbody></table></div></section>
      <section class="panel"><div class="panel-head"><h2>Integrations</h2></div><div class="tbl"><table><thead><tr><th>Service</th><th>People</th><th></th></tr></thead><tbody>
        ${c.integrations.map((t) => row('integration', t, canInt)).join('')}${c.channels.map((t) => row('channel', t, canInt)).join('')}</tbody></table></div></section>
      <section class="panel"><div class="panel-head"><h2>Money actions</h2>${pill('off', 'off until approved')}</div>
        <p class="muted small" style="margin-top:0">These move money, so they stay off until a Super Admin asks and a <b>different</b> Super Admin approves. Even then, people must confirm every payment on their phone; nobody here can remove that.</p>
        <div class="tbl"><table><thead><tr><th>Action</th><th>Limit</th><th>Status</th><th></th></tr></thead><tbody>
        ${money.map((a) => `<tr><td><b>${esc(a.name)}</b></td><td class="small">${esc(a.limit)}</td><td>${a.enabled ? pill('on', 'approved, on') : pill('off', 'off')}</td><td>${!a.enabled && can('controls.request_high_risk') ? `<button class="btn small" data-req="${esc(a.key)}" data-name="${esc(a.name)}">Ask to switch on</button>` : ''}</td></tr>`).join('')}</tbody></table></div></section>
      <section class="panel"><div class="panel-head"><h2>Recent pauses</h2></div>${c.history.length ? `<ul class="timeline">${c.history.slice(0, 12).map((h) => `<li><b>${esc(nameOfTarget(c, h.targetType, h.targetKey))}</b> ${h.clearedAt ? `paused for ${dur(h.createdAt, h.clearedAt)}, back on ${when(h.clearedAt)}` : `paused ${when(h.createdAt)}, still off`}<div class="small muted">${esc(h.reason)}</div></li>`).join('')}</ul>` : '<div class="empty">Nothing has been paused yet.</div>'}</section>
      </div>`;
      $$('[data-kill]', el).forEach((b) => (b.onclick = () => {
        const [targetType, targetKey] = b.dataset.kill!.split(':');
        ask({ title: `Pause "${b.dataset.name}"?`, intro: 'Ugent stops doing this for everyone within a minute. The app tells people it is paused, and nothing else changes.',
          blast: `This affects about ${n(Number(b.dataset.aff))} people who used it this week.`, confirm: 'Pause it now', danger: true,
          reasonHint: 'What is going wrong? e.g. "Messages sent to wrong contacts, INC-8"',
          run: (v) => post('/controls', { op: 'kill', targetType, targetKey, reason: v.reason }) });
      }));
      $$('[data-clear]', el).forEach((b) => (b.onclick = () => ask({ title: `Turn "${b.dataset.name}" back on?`, intro: 'Phones and the server start using it again within a minute.', confirm: 'Turn back on',
        reasonHint: 'Why is it safe now?', run: (v) => post('/controls', { op: 'clear', id: b.dataset.clear, reason: v.reason }) })));
      $$('[data-req]', el).forEach((b) => (b.onclick = () => ask({ title: `Ask to switch on "${b.dataset.name}"`, intro: 'Another Super Admin has 48 hours to approve or reject this. You can\'t approve your own request.', confirm: 'Send for approval',
        reasonHint: 'Who is it for and why now?', run: (v) => post('/controls', { op: 'request_enable', key: b.dataset.req, reason: v.reason }) })));
    },

    async activity(el) {
      const f = el.dataset.f ?? '';
      const { events } = await S.get<{ events: any[] }>(`/admin/v1/activity${f ? `?status=${f}` : ''}`);
      el.innerHTML = `${head('Activity', 'What Ugent suggested and did, newest first. You see the type of action and its outcome, never what anyone wrote.')}
      <section class="panel"><div class="chips" style="margin-bottom:12px">${[['', 'Everything'], ['executed', 'Done'], ['proposed', 'Suggested'], ['failed', 'Failed'], ['blocked', 'Stopped by a rule'], ['undone', 'Undone']].map(([k, l]) => `<button class="chip ${k === f ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
      ${events.length ? `<div class="tbl"><table><thead><tr><th>When</th><th>What</th><th>Outcome</th><th>Where</th><th>User</th></tr></thead><tbody>
      ${events.map((e) => `<tr class="${e.status === 'failed' || e.status === 'blocked' ? 'stripe-crit' : ''}"><td class="small">${when(e.at)}</td><td><b>${esc(e.summary)}</b><div class="small muted">${pill(e.risk, `${e.risk} risk`)}</div></td><td>${pill(e.status)}${e.errorCode ? `<div class="small muted">${esc(explain(e.errorCode))}</div>` : ''}</td><td class="small">${esc(e.source === 'cloud' ? 'Cloud AI' : e.source === 'device' ? 'On the phone' : 'Server')}${e.latencyMs ? `<div class="muted">${(e.latencyMs / 1000).toFixed(1)} s</div>` : ''}</td><td>${can('users.view') ? `<a class="mono" href="#users/${esc(e.userId)}">${esc(e.userId)}</a>` : `<span class="mono">${esc(e.userId)}</span>`}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">Nothing matches.</div>'}</section>`;
      $$('[data-f]', el).forEach((b) => (b.onclick = () => { el.dataset.f = b.dataset.f!; SCREENS.activity(el, null); }));
    },

    async privacy(el) {
      const { requests } = await S.get<{ requests: any[] }>('/admin/v1/privacy');
      const canDo = can('privacy.process');
      const TYPE: Record<string, string> = { export: 'Copy of their data', deletion: 'Delete their account', correction: 'Correct their data', consent_withdrawal: 'Withdraw consent' };
      el.innerHTML = `${head('Privacy requests', 'People asking for a copy of their data, or for it to be deleted. We answer within 30 days (Nigeria Data Protection Act). Requests made in the app arrive here automatically.', canDo ? '<button class="btn primary" id="newreq">Log a request</button>' : '')}
      <section class="panel">${requests.length ? `<div class="tbl"><table><thead><tr><th>Request</th><th>Person</th><th>Status</th><th>Due</th><th></th></tr></thead><tbody>
      ${requests.map((r) => { const late = r.status === 'open' && Date.parse(r.dueAt) < Date.now() + 5 * 86400000;
        return `<tr class="${late ? 'stripe-warn' : ''}"><td><b>${esc(TYPE[r.type] ?? r.type)}</b><div class="small muted">From ${r.source === 'app' ? 'the app' : 'staff'} · ${when(r.createdAt)}</div></td><td>${esc(r.userName)}<div class="mono muted">${esc(r.userId)}</div></td><td>${pill(r.status)}</td><td>${r.status === 'open' ? `<b${late ? ' style="color:var(--warn)"' : ''}>${when(r.dueAt)}</b>` : `<span class="small muted">Closed ${when(r.completedAt)}</span>`}</td>
        <td>${canDo && r.status === 'open' ? `<div class="btns">${r.type === 'deletion' ? `<button class="btn small danger" data-del="${esc(r.id)}">Run deletion</button>` : `<button class="btn small" data-done="${esc(r.id)}">Mark done</button>`}<button class="btn small" data-rej="${esc(r.id)}">Reject</button></div>` : ''}</td></tr>`; }).join('')}
      </tbody></table></div>` : '<div class="empty">No privacy requests.</div>'}</section>
      <div class="note plain small" style="margin-top:16px">A copy of their data is downloaded by the person in the app (Settings, Privacy), so we never send files by email. Deletion removes their account and everything on our servers; activity counts are kept without their ID.</div>`;
      $('#newreq', el)?.addEventListener('click', () => ask({ title: 'Log a privacy request', intro: 'For requests that reach us outside the app, e.g. by email to privacy@.', confirm: 'Log it',
        fields: [{ name: 'userId', label: 'User ID', placeholder: 'u_…' }, { name: 'type', label: 'They want', type: 'select', options: Object.entries(TYPE) }],
        run: (v) => post('/privacy', { userId: v.userId.trim(), type: v.type, reason: v.reason }) }));
      $$('[data-del]', el).forEach((b) => (b.onclick = () => ask({ title: 'Delete this account for good?', blast: 'This can\'t be undone. Their account, plans, tasks, connections and tickets are deleted from our servers.', confirm: 'Delete everything', danger: true,
        reasonHint: 'e.g. "Requested in app, identity confirmed by their signed-in device"', run: (v) => post(`/privacy/${b.dataset.del}`, { action: 'run_deletion', reason: v.reason }) })));
      $$('[data-done]', el).forEach((b) => (b.onclick = () => ask({ title: 'Mark this request as done?', confirm: 'Mark done', run: (v) => post(`/privacy/${b.dataset.done}`, { action: 'complete', reason: v.reason }) })));
      $$('[data-rej]', el).forEach((b) => (b.onclick = () => ask({ title: 'Reject this request?', intro: 'Only when we can\'t confirm who is asking, or the law lets us refuse. Say which.', confirm: 'Reject', danger: true, run: (v) => post(`/privacy/${b.dataset.rej}`, { action: 'reject', reason: v.reason }) })));
    },

    async incidents(el) {
      const { incidents } = await S.get<{ incidents: any[] }>('/admin/v1/incidents');
      const canDo = can('incidents.manage');
      const open = incidents.filter((i) => !i.resolvedAt), past = incidents.filter((i) => i.resolvedAt);
      const card = (i: any) => `<section class="panel"><div class="panel-head"><div><h2>${esc(i.id)} · ${esc(i.title)}</h2><div class="small muted">${esc(i.components)} · owner ${esc(i.ownerName ?? '–')} · started ${when(i.startedAt)}${i.resolvedAt ? `, resolved after ${dur(i.startedAt, i.resolvedAt)}` : ''}</div></div><div class="btns">${pill(i.severity)}${pill(i.status)}</div></div>
        <dl class="kv" style="margin-bottom:12px"><dt>What users were told</dt><dd>${esc(i.userComms ?? 'Not yet')}</dd></dl>
        <ul class="timeline">${i.updates.map((u: any) => `<li>${esc(u.body)}<div class="small muted">${when(u.at)} · ${esc(u.by ?? '')}</div></li>`).join('')}</ul>
        ${canDo && !i.resolvedAt ? `<div class="btns" style="margin-top:8px"><button class="btn small" data-upd="${esc(i.id)}">Add update</button><button class="btn small" data-comms="${esc(i.id)}">Tell users</button><button class="btn small primary" data-res="${esc(i.id)}">Resolve</button></div>` : ''}</section>`;
      el.innerHTML = `${head('Incidents', 'When something is broken for many people. Open one, keep a timeline, tell users what is happening, then resolve it. SEV-1 = Ugent is down or unsafe; SEV-2 = a main feature is broken; SEV-3 = degraded.', canDo ? '<button class="btn primary" id="newinc">Open an incident</button>' : '')}
      <div class="stack">${open.length ? open.map(card).join('') : '<div class="status-line ok"><span class="dot"></span><b>No open incidents</b></div>'}
      ${past.length ? `<h2>Resolved</h2>${past.map(card).join('')}` : ''}</div>`;
      $('#newinc', el)?.addEventListener('click', () => ask({ title: 'Open an incident', confirm: 'Open incident', reasonHint: 'What are people seeing? e.g. "Chat replies taking over 20 s"',
        fields: [{ name: 'title', label: 'Short title', placeholder: 'e.g. Google Calendar not syncing' },
          { name: 'severity', label: 'How bad?', type: 'select', value: 'SEV-2', options: [['SEV-1', 'SEV-1: Ugent is down or unsafe'], ['SEV-2', 'SEV-2: a main feature is broken'], ['SEV-3', 'SEV-3: slower or partly broken']] },
          { name: 'components', label: 'What is affected', placeholder: 'e.g. Cloud chat, Google Calendar' }],
        run: (v) => post('/incidents', { title: v.title, severity: v.severity, components: v.components, reason: v.reason }) }));
      const upd = (sel: string, action: string, title: string, label: string, confirm: string) => $$(`[${sel}]`, el).forEach((b) => (b.onclick = () => ask({ title, confirm, reason: false,
        fields: [{ name: 'body', label, type: 'textarea' }], run: (v) => post(`/incidents/${b.getAttribute(sel)}`, { action, body: v.body }) })));
      upd('data-upd', 'update', 'Add an update', 'What changed?', 'Add update');
      upd('data-comms', 'comms', 'What are we telling users?', 'Message shown to users (in-app banner, status page)', 'Save');
      upd('data-res', 'resolve', 'Resolve this incident', 'What fixed it?', 'Resolve');
    },

    async prompts(el) {
      const d = await S.get<any>('/admin/v1/prompts');
      const canEdit = can('prompts.edit');
      const r = d.routing, model = d.models.find((m: any) => m.id === r.model);
      const drafts = d.versions.filter((v: any) => v.status === 'draft' || v.status === 'pending');
      const past = d.versions.filter((v: any) => v.publishedAt && v.version !== d.live.version);
      const evalOf = (v: number) => d.evals?.find((e: any) => e.promptVersion === v);
      const testPill = (v: number) => {
        const e = evalOf(v);
        if (!e) return pill('plain', 'not tested');
        if (e.status === 'running') return pill('waiting', 'testing…');
        if (e.status === 'skipped') return pill('plain', 'tests skipped');
        if (e.status === 'error') return pill('failed', 'tests could not run');
        return pill(e.score >= d.tests.passMark ? 'done' : 'failed', `${e.passed}/${e.total} tests passed`);
      };
      const STATUS: Record<string, [string, string]> = { draft: ['plain', 'draft'], pending: ['pending', 'waiting for approval'], live: ['on', 'live'], retired: ['plain', 'was live'], rejected: ['plain', 'discarded'] };
      el.innerHTML = `${head('AI prompts & routing', 'The instructions every cloud reply follows, and which model answers. A new prompt needs a second person to approve it; going back to an earlier one is a single step. What Ugent can actually do is fixed in code, so a prompt can change how it talks, never which actions exist.',
        canEdit ? '<button class="btn primary" id="newdraft">New draft</button>' : '')}
      <div class="stack">
        <div class="numbers">
          <div class="number"><div class="v">${d.live.version === 0 ? 'Built-in' : `v${d.live.version}`}</div><div class="l">Live prompt</div><div class="e">${d.live.version === 0 ? 'The prompt that ships with Ugent.' : esc(d.versions.find((v: any) => v.version === d.live.version)?.note ?? '')}</div></div>
          <div class="number"><div class="v">${esc(model?.name ?? r.model)}</div><div class="l">Model for chat</div><div class="e">${esc(model?.note ?? '')}</div></div>
          <div class="number"><div class="v">${r.cloudEnabled ? esc(r.effort[0].toUpperCase() + r.effort.slice(1)) : 'Off'}</div><div class="l">${r.cloudEnabled ? 'Effort' : 'Cloud chat'}</div><div class="e">${r.cloudEnabled ? `Up to ${n(r.maxTokens)} tokens, gives up after ${r.timeoutMs / 1000} s` : 'Everyone is answered by the on-phone assistant.'}</div></div>
        </div>
        ${drafts.length ? `<section class="panel"><div class="panel-head"><h2>Drafts</h2></div>${drafts.map((v: any) => `<div class="todo"><div class="txt"><b>v${v.version}: ${esc(v.note)}</b><span class="small muted">by ${esc(v.createdByName ?? '')} · ${when(v.createdAt)} · ${n(v.text.length)} characters</span></div>
          ${pill(STATUS[v.status][0], STATUS[v.status][1])}${testPill(v.version)}<button class="btn small" data-diff="${v.version}">Compare with live</button>${evalOf(v.version) ? `<button class="btn small" data-results="${v.version}">Test results</button>` : ''}
          ${canEdit && v.status === 'draft' ? `${evalOf(v.version)?.status === 'running' ? '' : `<button class="btn small" data-test="${v.version}">Test again</button>`}<button class="btn small primary" data-pub="${esc(v.id)}" ${evalOf(v.version) && (evalOf(v.version).status === 'skipped' || (evalOf(v.version).status === 'done' && evalOf(v.version).score >= d.tests.passMark)) ? '' : 'disabled title="Needs passing tests first"'}>Ask to make live</button><button class="btn small" data-discard="${esc(v.id)}">Discard</button>` : ''}</div>`).join('')}
          <p class="small muted" style="margin-bottom:0">Every draft is tested automatically against ${d.tests.cases.length} made-up conversations (actions, refusals, scams, five languages). It can go for approval at ${d.tests.passMark}% or more, and no more than ${d.tests.maxDrop} points below the live prompt.</p></section>` : ''}
        <section class="panel"><div class="panel-head"><h2>Live prompt</h2><div class="btns">${testPill(d.live.version)}${evalOf(d.live.version) ? `<button class="btn small" data-results="${d.live.version}">Test results</button>` : ''}${canEdit ? `<button class="btn small" data-test="${d.live.version}">Test it</button>` : ''}<button class="btn small" data-view-live>Read it</button></div></div>
          <p class="small muted" style="margin:0">${n(d.live.text.length)} characters. Dates and each person's details are added per message, so this text stays the same for everyone (and cheaper to send).</p>
          ${past.length || d.live.version !== 0 ? `<h3 style="margin-top:14px">Earlier live versions</h3>${[...past.map((v: any) => ({ version: v.version, note: v.note, at: v.publishedAt })), ...(d.live.version !== 0 ? [{ version: 0, note: 'The prompt that ships with Ugent', at: null }] : [])].map((v: any) => `<div class="todo"><div class="txt"><b>${v.version === 0 ? 'Built-in' : `v${v.version}`}: ${esc(v.note)}</b>${v.at ? `<span class="small muted">went live ${when(v.at)}</span>` : ''}</div><button class="btn small" data-diff="${v.version}">Compare</button>${canEdit ? `<button class="btn small" data-rollback="${v.version}">Go back to this</button>` : ''}</div>`).join('')}` : ''}</section>
        <section class="panel"><div class="panel-head"><h2>Routing</h2>${canEdit ? '<button class="btn small" id="route">Change</button>' : ''}</div>
          <dl class="kv"><dt>Model</dt><dd>${esc(model?.name ?? r.model)} <span class="small muted">$${model?.inUsd ?? '?'} in / $${model?.outUsd ?? '?'} out per million tokens</span></dd><dt>Effort</dt><dd>${esc(r.effort)} <span class="small muted">higher thinks more, costs more and is slower</span></dd>
          <dt>Longest reply</dt><dd>${n(r.maxTokens)} tokens</dd><dt>Give up after</dt><dd>${r.timeoutMs / 1000} seconds, then the on-phone assistant answers</dd><dt>Cloud chat</dt><dd>${r.cloudEnabled ? pill('on', 'on') : pill('off', 'off for everyone')}</dd></dl>
          ${d.routingHistory.length ? `<h3 style="margin-top:14px">Changes</h3><ul class="timeline">${d.routingHistory.map((h: any) => `<li>v${h.version}: ${esc(d.models.find((m: any) => m.id === h.value.model)?.name ?? h.value.model)}, ${esc(h.value.effort)} effort${h.value.cloudEnabled ? '' : ', cloud off'}<div class="small muted">${esc(h.reason)} · ${esc(h.by ?? '')} · ${when(h.at)}</div></li>`).join('')}</ul>` : ''}</section>
      </div>`;
      const textOf = (v: number) => (v === 0 ? d.builtIn.text : v === d.live.version ? d.live.text : d.versions.find((x: any) => x.version === v)?.text ?? '');
      $$('[data-results]', el).forEach((b) => (b.onclick = () => {
        const e = evalOf(Number(b.dataset.results));
        showInfo(`Test results: ${Number(b.dataset.results) === 0 ? 'built-in' : `v${b.dataset.results}`}`, e.status === 'skipped' || e.status === 'error' ? `<p>${esc(e.error ?? '')}</p>`
          : `<p class="small muted">${e.passed} of ${e.total} passed (${e.score}%) on ${esc(e.model)} · ${when(e.finishedAt ?? e.startedAt)}${e.costUsdMicro != null ? ` · cost $${(e.costUsdMicro / 1e6).toFixed(2)}` : ''}. The conversations are made up; no user data is used.</p>
          <div class="tbl"><table><thead><tr><th>Test</th><th>Result</th><th>What Ugent said</th></tr></thead><tbody>${(e.results ?? []).map((r: any) => `<tr class="${r.ok ? '' : 'stripe-crit'}"><td><b>${esc(r.what)}</b><div class="small muted">${esc(d.tests.cases.find((c: any) => c.id === r.id)?.message ?? '')}</div></td>
          <td>${r.ok ? pill('done', 'passed') : `${pill('failed', 'failed')}<div class="small">${r.failures.map(esc).join('<br>')}</div>`}</td><td class="small">${esc(r.reply)}${r.actions.length ? `<div class="muted">Actions: ${r.actions.map(esc).join(', ')}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>`);
      }));
      $$('[data-test]', el).forEach((b) => (b.onclick = async () => {
        try { const r = await post('/prompts', { op: 'test', version: Number(b.dataset.test) }); toast(r.message); await render(); } catch (x) { toast(x instanceof ApiError ? x.message : 'Something went wrong.', true); }
      }));
      if (d.evals?.some((e: any) => e.status === 'running')) setTimeout(() => { if (route().page === 'prompts') void render(); }, 3000);
      $('[data-view-live]', el).onclick = () => showInfo(`Live prompt (${d.live.version === 0 ? 'built-in' : `v${d.live.version}`})`, `<pre class="prompt-text">${esc(d.live.text)}</pre>`);
      $$('[data-diff]', el).forEach((b) => (b.onclick = () => { const v = Number(b.dataset.diff); showInfo(`${v === 0 ? 'Built-in' : `v${v}`} compared with the live prompt`, `<p class="small muted">Green lines are only in ${v === 0 ? 'the built-in prompt' : `v${v}`}; red lines are only in the live prompt.</p><div class="diff">${lineDiff(d.live.text, textOf(v))}</div>`); }));
      $('#newdraft', el)?.addEventListener('click', () => ask({ title: 'New prompt draft', reason: false, confirm: 'Save draft',
        intro: 'Starts from the live prompt. Saving does not change anything for users: a draft goes live only after another person approves it.',
        fields: [{ name: 'text', label: 'Prompt', type: 'textarea', value: d.live.text }, { name: 'note', label: 'What changed, in a few words', placeholder: 'e.g. Shorter replies in Pidgin' }],
        run: (v) => post('/prompts', { op: 'draft', text: v.text, note: v.note }) }));
      $$('[data-pub]', el).forEach((b) => (b.onclick = () => ask({ title: 'Ask to make this live?', confirm: 'Send for approval', intro: 'A Super Admin other than you must approve it within 48 hours.', reasonHint: 'Why is it better? e.g. "Tested on 40 Pidgin chats, replies shorter"',
        run: (v) => post('/prompts', { op: 'request_publish', id: b.dataset.pub, reason: v.reason }) })));
      $$('[data-discard]', el).forEach((b) => (b.onclick = () => ask({ title: 'Discard this draft?', confirm: 'Discard', run: (v) => post('/prompts', { op: 'discard', id: b.dataset.discard, reason: v.reason }) })));
      $$('[data-rollback]', el).forEach((b) => (b.onclick = () => ask({ title: `Go back to ${b.dataset.rollback === '0' ? 'the built-in prompt' : `v${b.dataset.rollback}`}?`, danger: true, confirm: 'Go back now',
        intro: 'It was live before, so no second approval is needed. Chat uses it within a minute.', reasonHint: 'What went wrong with the current one?',
        run: (v) => post('/prompts', { op: 'rollback', version: Number(b.dataset.rollback), reason: v.reason }) })));
      $('#route', el)?.addEventListener('click', () => ask({ title: 'Change routing', confirm: 'Save routing',
        intro: 'Saved as a new version and used within a minute. Whatever you choose, the on-phone assistant answers when the cloud is off, slow or failing.',
        fields: [
          { name: 'model', label: 'Model', type: 'select', value: r.model, options: d.models.map((m: any) => [m.id, `${m.name}: ${m.note} ($${m.inUsd} / $${m.outUsd} per million tokens)`]) },
          { name: 'effort', label: 'Effort', type: 'select', value: r.effort, options: d.efforts.map((e: string) => [e, e === 'low' ? 'Low: quickest, best for chat' : e === 'medium' ? 'Medium' : 'High: slowest, most thorough']) },
          { name: 'maxTokens', label: `Longest reply in tokens (${d.limits.routing.maxTokens[0]} to ${d.limits.routing.maxTokens[1]})`, type: 'number', value: String(r.maxTokens) },
          { name: 'timeout', label: `Give up after, in seconds (${d.limits.routing.timeoutMs[0] / 1000} to ${d.limits.routing.timeoutMs[1] / 1000})`, type: 'number', value: String(r.timeoutMs / 1000) },
          { name: 'cloud', label: 'Cloud chat', type: 'select', value: r.cloudEnabled ? 'on' : 'off', options: [['on', 'On'], ['off', 'Off: everyone gets the on-phone assistant']] },
        ],
        reasonHint: 'e.g. "Sonnet is fast enough for chat; halves cost"',
        run: (v) => post('/prompts', { op: 'routing', reason: v.reason, routing: { model: v.model, effort: v.effort, maxTokens: Number(v.maxTokens), timeoutMs: Math.round(Number(v.timeout) * 1000), cloudEnabled: v.cloud === 'on' } }) }));
    },

    async errors(el) {
      const f = el.dataset.f ?? 'open';
      const d = await S.get<{ groups: any[]; hourly: { h: string; n: number }[] }>(`/admin/v1/errors${f === 'all' ? '' : `?status=${f}`}`);
      const canDo = can('errors.manage');
      const total = d.hourly.reduce((a, x) => a + x.n, 0);
      const hours = Array.from({ length: 24 }, (_, i) => { const t = new Date(Date.now() - (23 - i) * 3600000); const key = t.toISOString().slice(0, 13); return d.hourly.find((x) => x.h === key)?.n ?? 0; });
      const max = Math.max(1, ...hours);
      el.innerHTML = `${head('Errors', 'Things that broke on our servers or in the app, grouped by what went wrong and where. Nothing a person typed is stored here: app reports carry no message at all, and server messages have values removed.')}
      <div class="stack">
        <section class="panel"><div class="panel-head"><h2>Last 24 hours</h2><span class="small muted">${n(total)} error${total === 1 ? '' : 's'}</span></div>
          <div class="bars" role="img" aria-label="Errors per hour, last 24 hours">${hours.map((h, i) => `<div class="${i === 23 ? 'last' : ''}" style="height:${Math.max(2, (h / max) * 100)}%" title="${h} errors"></div>`).join('')}</div>
          <div class="bar-labels"><span>24 h ago</span><span>now</span></div></section>
        <section class="panel"><div class="chips" style="margin-bottom:12px">${[['open', 'Open'], ['resolved', 'Resolved'], ['ignored', 'Ignored'], ['all', 'All']].map(([k, l]) => `<button class="chip ${k === f ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
        ${d.groups.length ? `<div class="tbl"><table><thead><tr><th>Error</th><th>Where</th><th>Last 24 h</th><th>Total</th><th>Last seen</th><th></th></tr></thead><tbody>
        ${d.groups.map((g) => `<tr class="${g.fatal24h ? 'stripe-crit' : g.isNew ? 'stripe-warn' : ''}"><td><b>${esc(g.name)}</b>${g.isNew ? ' <span class="pill p-warn">new</span>' : ''}${g.fatal24h ? ' <span class="pill p-crit">crashed the app</span>' : ''}${g.message ? `<div class="small muted">${esc(g.message)}</div>` : ''}<div class="mono muted">${esc((g.frames as string[]).slice(0, 3).join(' ← '))}</div></td>
          <td>${esc(g.source === 'app' ? 'App' : 'Server')}<div class="mono muted">${esc(g.place)}</div>${g.lastVersion ? `<div class="small muted">app ${esc(g.lastVersion)}</div>` : ''}</td><td class="num">${n(g.last24h)}</td><td class="num">${n(g.count)}</td><td>${when(g.lastSeen)}</td>
          <td>${canDo ? (g.status === 'open' ? `<div class="btns"><button class="btn small" data-res="${esc(g.fingerprint)}">Resolved</button><button class="btn small" data-ign="${esc(g.fingerprint)}">Ignore</button></div>` : `<button class="btn small" data-reopen="${esc(g.fingerprint)}">Open again</button>`) : pill(g.status === 'open' ? 'open' : 'closed', g.status)}${g.resolvedByName ? `<div class="small muted">${esc(g.resolvedByName)}</div>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : `<div class="empty">${f === 'open' ? 'No open errors. Good.' : 'Nothing here.'}</div>`}</section>
      </div>`;
      $$('[data-f]', el).forEach((b) => (b.onclick = () => { el.dataset.f = b.dataset.f!; SCREENS.errors(el, null); }));
      const act = (sel: string, action: string, title: string, intro: string) => $$(`[${sel}]`, el).forEach((b) => (b.onclick = () => ask({ title, intro, confirm: 'Save', run: (v) => post(`/errors/${b.getAttribute(sel)}`, { action, reason: v.reason }) })));
      act('data-res', 'resolve', 'Mark as resolved?', 'If it happens again, it opens again on its own.');
      act('data-ign', 'ignore', 'Ignore this error?', 'It stays counted but won\'t show on Home or reopen. Use for known, harmless errors.');
      act('data-reopen', 'reopen', 'Open this error again?', '');
    },

    async retention(el) {
      const d = await S.get<any>('/admin/v1/retention');
      const canDo = can('retention.configure');
      const unit = (k: string) => (k === 'auditYears' ? 'years' : 'days');
      const LABEL: Record<string, string> = { actionEventsDays: 'Agent activity', usageRecordsDays: 'AI usage', appEventsDays: 'Product analytics', waInboxDays: 'WhatsApp Business messages', errorEventsDays: 'Error reports', closedTicketDays: 'Closed support conversations', sessionsDays: 'Staff sign-in sessions', auditYears: 'Audit log' };
      const last = d.runs[0];
      el.innerHTML = `${head('Data clean-up', 'We keep detailed records only as long as we need them. Once a day, older detail is added to daily totals and removed. Chats and memory never reach our servers, so they are not part of this.',
        canDo ? '<button class="btn" id="runnow">Run now</button><button class="btn primary" id="editpol">Change</button>' : '')}
      <div class="stack">
        <div class="status-line ${last && last.ok && Date.now() - Date.parse(last.startedAt) < 2 * 86400000 ? 'ok' : 'attention'}"><span class="dot"></span><div><b>${!last ? 'The clean-up has not run yet' : last.ok ? `Last clean-up ${when(last.startedAt)}` : `The last clean-up failed (${when(last.startedAt)})`}</b>
          <div class="small">${d.scheduled ? 'A scheduler runs it daily.' : 'No scheduler is set up yet (CRON_SECRET). Until then, run it from here.'}</div></div></div>
        <section class="panel"><div class="panel-head"><h2>How long we keep things</h2><span class="small muted">Policy v${d.version}</span></div><div class="tbl"><table><thead><tr><th>Data</th><th>Kept for</th><th>What happens</th></tr></thead><tbody>
          ${Object.keys(d.policy).map((k) => `<tr><td><b>${esc(LABEL[k] ?? k)}</b></td><td class="num">${d.policy[k]} ${unit(k)}</td><td class="small">${esc(d.info[k])}</td></tr>`).join('')}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>Recent runs</h2></div>${d.runs.length ? `<ul class="timeline">${d.runs.map((r: any) => { const total = Object.entries(r.result).filter(([k]) => k !== 'failed').reduce((a, [, v]) => a + Number(v), 0);
          return `<li>${r.ok ? pill('done') : pill('failed')} ${n(total)} records removed or cleared<div class="small muted">${when(r.startedAt)} · ${r.trigger.startsWith('console') ? 'run from the console' : 'scheduled'} · ${Object.entries(r.result).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k} ${v}`).join(', ') || 'nothing old enough'}</div></li>`; }).join('')}</ul>` : '<div class="empty">No runs yet.</div>'}</section>
      </div>`;
      $('#runnow', el)?.addEventListener('click', () => ask({ title: 'Run the clean-up now?', intro: 'Removes everything older than the policy allows. Daily totals are kept.', confirm: 'Run now', run: (v) => post('/retention', { op: 'run', reason: v.reason }) }));
      $('#editpol', el)?.addEventListener('click', () => ask({ title: 'Change how long we keep things', confirm: 'Save policy', intro: 'Shorter is more private. The limits come from what the console needs and the law (the audit log is kept at least 7 years).',
        fields: Object.keys(d.policy).map((k) => ({ name: k, label: `${LABEL[k] ?? k} (${d.limits[k][0]} to ${d.limits[k][1]} ${unit(k)})`, type: 'number' as const, value: String(d.policy[k]) })),
        run: (v) => post('/retention', { op: 'set', reason: v.reason, policy: Object.fromEntries(Object.keys(d.policy).map((k) => [k, Number(v[k])])) }) }));
    },

    async alerts(el) {
      const d = await S.get<any>('/admin/v1/alerts');
      const canDo = can('alerts.manage');
      const firing = d.alerts.filter((a: any) => a.status === 'firing' && a.rule !== 'test'), past = d.alerts.filter((a: any) => a.status !== 'firing' || a.rule === 'test');
      const chans = [['pagerduty', 'PagerDuty (pages the on-call phone)'], ['webhook', 'Team chat (Slack or Teams)'], ['email', 'Email']] as const;
      el.innerHTML = `${head('Alerts', 'Ugent checks itself every 5 minutes. When something goes wrong for many people, the on-call person is paged and the team chat is told. Alerts carry counts and places only, never anyone\'s data.',
        canDo ? '<button class="btn" id="check">Check now</button><button class="btn" id="testpage">Send a test page</button><button class="btn primary" id="editrules">Change rules</button>' : '')}
      <div class="stack">
        <div class="status-line ${firing.length ? 'attention' : 'ok'}"><span class="dot"></span><div><b>${firing.length ? `${firing.length} alert${firing.length > 1 ? 's' : ''} firing` : 'Nothing is firing'}</b>
          <div class="small">${d.lastCheck ? `Last check ${when(d.lastCheck)}.` : 'No check has run yet.'} ${d.scheduled ? '' : 'No scheduler is set up yet (CRON_SECRET), so checks only run from here.'}</div></div></div>
        ${firing.length ? `<section class="panel"><div class="panel-head"><h2>Firing now</h2></div>${firing.map((a: any) => `<div class="todo">${a.page ? pill('high', 'paging') : pill('medium', 'notice')}
          <div class="txt"><b>${esc(a.title)}</b><span class="small muted">${esc(a.detail)} · since ${when(a.firstAt)}${a.ackByName ? ` · ${esc(a.ackByName)} is on it` : ''}</span></div>
          ${a.ackBy ? '' : `<button class="btn small primary" data-ack="${esc(a.id)}">I'm on it</button>`}</div>`).join('')}</section>` : ''}
        <section class="panel"><div class="panel-head"><h2>Where alerts go</h2></div><dl class="kv">${chans.map(([k, l]) => `<dt>${esc(l)}</dt><dd>${d.channels[k] ? pill('on', 'set up') : pill('off', 'not set up')}</dd>`).join('')}</dl>
          ${Object.values(d.channels).some(Boolean) ? '' : '<p class="small muted">Nothing is set up yet, so alerts only show here. See ADMIN_CONFIG.md.</p>'}</section>
        <section class="panel"><div class="panel-head"><h2>Rules</h2><span class="small muted">v${d.version}</span></div><div class="tbl"><table><thead><tr><th>Rule</th><th>When</th><th>Who hears</th><th></th></tr></thead><tbody>
          ${d.info.map((r: any) => { const c = d.rules[r.key]; return `<tr><td><b>${esc(r.name)}</b><div class="small muted">${esc(r.does)}</div></td>
            <td class="small">${r.key === 'error_spike' ? `${c.threshold}× the normal rate, at least ${c.minVolume} errors` : r.key === 'app_crash' ? `${c.threshold}+ crash reports in an hour` : r.key === 'action_failures' || r.key === 'cloud_fallback' ? `${c.threshold}% or more, at least ${c.minVolume} in the hour` : 'Whenever it happens'}</td>
            <td>${!c.on ? pill('off', 'off') : c.page ? pill('high', 'pages on-call') : pill('waiting', 'team chat')}</td><td></td></tr>`; }).join('')}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>Recent</h2></div>${past.length ? `<ul class="timeline">${past.slice(0, 20).map((a: any) => `<li>${esc(a.title)} ${a.rule === 'test' ? pill('plain', 'test') : pill('done', 'resolved')}<div class="small muted">${when(a.firstAt)}${a.resolvedAt ? `, resolved after ${dur(a.firstAt, a.resolvedAt)}` : ''}${a.ackByName ? ` · ${esc(a.ackByName)}` : ''} · ${Object.entries(a.notified ?? {}).filter(([k]) => k !== 'resolved').map(([k, v]) => `${k}: ${v}`).join(', ') || 'shown here only'}</div></li>`).join('')}</ul>` : '<div class="empty">No alerts yet.</div>'}</section>
      </div>`;
      $$('[data-ack]', el).forEach((b) => (b.onclick = async () => { try { const r = await post(`/alerts/${b.dataset.ack}`, { action: 'ack' }); toast(r.message); await render(); } catch (x) { toast(x instanceof ApiError ? x.message : 'Something went wrong.', true); } }));
      $('#check', el)?.addEventListener('click', () => ask({ title: 'Check the rules now?', confirm: 'Check now', run: (v) => post('/alerts', { op: 'check', reason: v.reason }) }));
      $('#testpage', el)?.addEventListener('click', () => ask({ title: 'Send a test page?', intro: 'The on-call phone, the team chat and the alert email all get a clearly marked test.', confirm: 'Send test', reasonHint: 'e.g. "New on-call rota starts today"',
        run: (v) => post('/alerts', { op: 'test', reason: v.reason }) }));
      $('#editrules', el)?.addEventListener('click', () => ask({ title: 'Change alert rules', confirm: 'Save rules', intro: 'Saved as a new version. "Pages" wakes the on-call person; otherwise only the team chat and email hear about it.',
        fields: d.info.flatMap((r: any) => { const c = d.rules[r.key]; return [
          { name: `${r.key}.mode`, label: r.name, type: 'select' as const, value: !c.on ? 'off' : c.page ? 'page' : 'chat', options: [['page', 'Pages on-call'], ['chat', 'Team chat and email only'], ['off', 'Off']] as [string, string][] },
          ...(['sev1_incident', 'cleanup_missed'].includes(r.key) ? [] : [{ name: `${r.key}.threshold`, label: `${r.name}: threshold (${r.unit})`, type: 'number' as const, value: String(c.threshold) }]),
          ...(['error_spike', 'action_failures', 'cloud_fallback'].includes(r.key) ? [{ name: `${r.key}.minVolume`, label: `${r.name}: ignore when fewer than`, type: 'number' as const, value: String(c.minVolume) }] : []),
        ]; }),
        run: (v) => post('/alerts', { op: 'rules', reason: v.reason, rules: Object.fromEntries(d.info.map((r: any) => [r.key, {
          on: v[`${r.key}.mode`] !== 'off', page: v[`${r.key}.mode`] === 'page',
          threshold: Number(v[`${r.key}.threshold`] ?? d.rules[r.key].threshold), minVolume: Math.round(Number(v[`${r.key}.minVolume`] ?? d.rules[r.key].minVolume)) }])) }) }));
    },

    async analytics(el) {
      const d = await S.get<any>('/admin/v1/analytics');
      const fmt = (v: number | null) => (v === null ? `<span class="muted" title="Fewer than ${d.minGroup} people">&lt;${d.minGroup}</span>` : n(v));
      const pct = (v: number | null | undefined) => (v === undefined ? '<span class="muted">–</span>' : v === null ? `<span class="muted" title="Too few people">&lt;${d.minGroup}</span>` : `${v}%`);
      const max = Math.max(1, ...d.daily.map((x: any) => x.users ?? 0));
      const top = d.onboarding[0].users || 0;
      const FEATURE: Record<string, string> = { chat: 'Chat', voice: 'Voice', live: 'Live conversation', quick_capture: 'Quick capture', focus: 'Focus mode', reschedule: 'Reschedule my day', brief: 'Morning brief', search: 'Search',
        tasks: 'Tasks', schedule: 'Schedule', memory: 'Memory', insights: 'Insights', connections: 'Connected apps', team: 'Team', ecosystem: 'Me AI products', low_data: 'Data saver' };
      const STEP: Record<string, string> = { welcome: 'Opened the app', language: 'Chose a language', rhythm: 'Set their daily rhythm', hustle: 'Picked their hustle', control: 'Chose privacy settings', done: 'Finished' };
      el.innerHTML = `${head('Product analytics', `How people use Ugent, from anonymous counts the app sends: which features were used on which day, never what anyone wrote. Groups smaller than ${d.minGroup} people are hidden. People can turn this off in the app.`)}
      <div class="stack">
        <div class="numbers">
          <div class="number"><div class="v">${fmt(d.active.today)}</div><div class="l">Opened Ugent today</div><div class="e">About ${fmt(d.active.avgDaily7)} a day this week</div></div>
          <div class="number"><div class="v">${fmt(d.active.weekly)}</div><div class="l">This week</div><div class="e">People who opened it in the last 7 days</div></div>
          <div class="number"><div class="v">${fmt(d.active.monthly)}</div><div class="l">This month</div><div class="e">Last 30 days</div></div>
          <div class="number"><div class="v">${d.active.stickiness === null ? '–' : `${d.active.stickiness}%`}</div><div class="l">Come back daily</div><div class="e">Daily users as a share of monthly users</div></div>
          <div class="number"><div class="v">${d.aha.reached === null ? '–' : `${d.aha.reached}%`}</div><div class="l">Reached the "aha" moment</div><div class="e">${esc(d.aha.definition)}</div></div>
        </div>
        <section class="panel"><div class="panel-head"><h2>People opening Ugent each day</h2><span class="small muted">Last 30 days</span></div>
          <div class="bars" role="img" aria-label="Daily active people, last 30 days">${d.daily.map((x: any, i: number) => `<div class="${i === d.daily.length - 1 ? 'last' : ''}" style="height:${Math.max(2, ((x.users ?? 0) / max) * 100)}%" title="${esc(x.day)}: ${x.users ?? `fewer than ${d.minGroup}`}"></div>`).join('')}</div>
          <div class="bar-labels"><span>${esc(d.daily[0].day)}</span><span>today</span></div></section>
        <div class="row2">
          <section class="panel"><div class="panel-head"><h2>Getting started</h2><span class="small muted">Last 30 days</span></div>
            ${d.onboarding.map((s2: any) => `<div class="todo"><div class="txt"><b>${esc(STEP[s2.step] ?? s2.step)}</b><div class="meter"><i style="width:${top ? Math.round(((s2.users ?? 0) / top) * 100) : 0}%"></i></div></div><span class="num">${fmt(s2.users)}</span></div>`).join('')}</section>
          <section class="panel"><div class="panel-head"><h2>Features used this week</h2><span class="small muted">Share of weekly people</span></div>
            ${d.features.filter((f: any) => f.users !== 0).map((f: any) => `<div class="todo"><div class="txt"><b>${esc(FEATURE[f.feature] ?? f.feature)}</b><div class="meter"><i style="width:${f.share ?? 0}%"></i></div></div><span class="num">${f.share === null ? fmt(f.users) : `${f.share}%`}</span></div>`).join('') || '<div class="empty">No feature use reported yet.</div>'}</section>
        </div>
        <section class="panel"><div class="panel-head"><h2>Do people come back?</h2><span class="small muted">By the week they joined</span></div><div class="tbl"><table><thead><tr><th>Joined week of</th><th>People</th><th>Week 1</th><th>Week 2</th><th>Week 3</th><th>Week 4</th></tr></thead><tbody>
          ${d.cohorts.length ? d.cohorts.map((c: any) => `<tr><td>${esc(new Date(c.week).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}</td><td class="num">${fmt(c.size)}</td><td class="num">${pct(c.w1)}</td><td class="num">${pct(c.w2)}</td><td class="num">${pct(c.w3)}</td><td class="num">${pct(c.w4)}</td></tr>`).join('') : '<tr><td colspan="6" class="muted">No sign-ups yet.</td></tr>'}</tbody></table></div>
          <p class="small muted" style="margin-bottom:0">Week 1 means the week after they joined. A dash means that week hasn't happened yet.</p></section>
        <section class="panel"><div class="panel-head"><h2>Plans</h2></div><dl class="kv">${Object.entries(d.plans).map(([k, v]) => `<dt>${esc(planName(k))}</dt><dd>${fmt(v as number | null)} accounts</dd>`).join('')}
          <dt>Started an upgrade (30 days)</dt><dd>Pro ${fmt(d.upgradesStarted.pro)} · Team ${fmt(d.upgradesStarted.team)}</dd></dl></section>
      </div>`;
    },

    async approvals(el) {
      const { approvals } = await S.get<{ approvals: any[] }>('/admin/v1/approvals');
      const canDecide = can('approvals.decide');
      el.innerHTML = `${head('Approvals', 'Risky changes need two people: one asks, a different Super Admin approves. Requests expire after 48 hours.')}
      <section class="panel">${approvals.length ? `<div class="tbl"><table><thead><tr><th>Change</th><th>Asked by</th><th>Status</th><th></th></tr></thead><tbody>
      ${approvals.map((a) => `<tr><td><b>${esc(a.summary)}</b><div class="small muted">Reason: ${esc(a.reason)}</div>${a.decisionReason ? `<div class="small muted">Decision: ${esc(a.decisionReason)} (${esc(a.decidedByName ?? '')})</div>` : ''}</td>
        <td>${esc(a.requestedByName ?? '')}${a.mine ? ' <span class="small muted">(you)</span>' : ''}<div class="small muted">${when(a.createdAt)}</div></td><td>${pill(a.status)}${a.status === 'pending' ? `<div class="small muted">expires ${when(a.expiresAt)}</div>` : ''}</td>
        <td>${a.status === 'pending' && canDecide ? (a.mine ? '<span class="small muted">Someone else must decide</span>' : `<div class="btns"><button class="btn small primary" data-yes="${esc(a.id)}">Approve</button><button class="btn small" data-no="${esc(a.id)}">Reject</button></div>`) : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No approval requests.</div>'}</section>`;
      const INTRO: Record<string, string> = {
        enable_action_type: 'It goes live straight away. People will still have to confirm each payment on their phone.',
        publish_prompt: 'This prompt becomes what every cloud reply is based on, within a minute. Read it in AI prompts & routing first. It can be rolled back in one step.',
        emergency_access: 'They get 2 hours of access to what our servers hold about this person. Check the reason is a real emergency.',
      };
      $$('[data-yes]', el).forEach((b) => (b.onclick = () => ask({ title: 'Approve this change?', intro: INTRO[approvals.find((a) => a.id === b.dataset.yes)?.type] ?? 'It goes live straight away.', confirm: 'Approve', danger: true,
        run: (v) => post(`/approvals/${b.dataset.yes}`, { decision: 'approve', reason: v.reason }) })));
      $$('[data-no]', el).forEach((b) => (b.onclick = () => ask({ title: 'Reject this change?', confirm: 'Reject', run: (v) => post(`/approvals/${b.dataset.no}`, { decision: 'reject', reason: v.reason }) })));
    },

    async usage(el) {
      const u = await S.get<{ daily: any[]; byModel: any[]; prices: Record<string, { inPerMTok: number; outPerMTok: number }>; ngnPerUsd: number | null }>('/admin/v1/usage');
      const max = Math.max(1, ...u.daily.map((d) => d.requests));
      const total = u.daily.reduce((a, d) => a + (d.costUsd ?? 0), 0), priced = u.daily.some((d) => d.costUsd != null);
      const today = u.daily[u.daily.length - 1];
      const models = [...new Set([...u.byModel.map((m) => m.model), ...Object.keys(u.prices), 'claude-opus-5-5'])].filter((m) => m !== 'on-device');
      el.innerHTML = `${head('AI usage & cost', 'How much Ugent uses the cloud AI and what it costs. Messages answered on the phone are free and not counted here.', can('usage.configure') ? '<button class="btn primary" id="setp">Set prices</button>' : '')}
      <div class="stack">
        <div class="numbers">
          <div class="number"><div class="v">${n(today?.requests ?? 0)}</div><div class="l">Cloud AI requests today</div><div class="e">From ${n(today?.users ?? 0)} people</div></div>
          <div class="number"><div class="v">${priced ? usd(today?.costUsd) : 'Not set'}</div><div class="l">Cost today</div><div class="e">${priced ? ngn(today?.costUsd, u.ngnPerUsd) : 'Set model prices to see cost'}</div></div>
          <div class="number"><div class="v">${priced ? usd(total) : 'Not set'}</div><div class="l">Cost, last 14 days</div><div class="e">${priced ? ngn(total, u.ngnPerUsd) : ''}</div></div>
          <div class="number"><div class="v">${u.ngnPerUsd ? `₦${n(u.ngnPerUsd)}` : 'Not set'}</div><div class="l">Naira per dollar</div><div class="e">Used to show costs in naira</div></div>
        </div>
        <section class="panel"><div class="panel-head"><h2>Cloud AI requests per day</h2><span class="small muted">Last 14 days</span></div>
          ${u.daily.length ? `<div class="bars" role="img" aria-label="Requests per day">${u.daily.map((d, i) => `<div class="${i === u.daily.length - 1 ? 'last' : ''}" style="height:${Math.max(2, (d.requests / max) * 100)}%" title="${esc(d.day)}: ${n(d.requests)} requests${d.costUsd != null ? `, ${usd(d.costUsd)}` : ''}"></div>`).join('')}</div>
          <div class="bar-labels"><span>${esc(u.daily[0].day)}</span><span>${esc(u.daily[u.daily.length - 1].day)}</span></div>` : '<div class="empty">No cloud AI requests yet.</div>'}</section>
        <section class="panel"><div class="panel-head"><h2>By model, last 30 days</h2></div><div class="tbl"><table><thead><tr><th>Model</th><th>Requests</th><th>Tokens in</th><th>Tokens out</th><th>Avg reply</th><th>Cost</th></tr></thead><tbody>
          ${u.byModel.length ? u.byModel.map((m) => `<tr><td class="mono">${esc(m.model)}</td><td class="num">${n(m.requests)}</td><td class="num">${n(m.tokensIn)}</td><td class="num">${n(m.tokensOut)}</td><td class="num">${(m.avgMs / 1000).toFixed(1)} s</td><td class="num">${usd(m.costUsd)}<div class="small muted">${ngn(m.costUsd, u.ngnPerUsd)}</div></td></tr>`).join('') : '<tr><td colspan="6" class="empty">No data yet.</td></tr>'}</tbody></table></div>
          <p class="small muted">Prices: ${models.map((m) => u.prices[m] ? `${esc(m)} $${u.prices[m].inPerMTok / 1e6} in / $${u.prices[m].outPerMTok / 1e6} out per million tokens` : `${esc(m)} not set`).join(' · ')}</p></section>
      </div>`;
      $('#setp', el)?.addEventListener('click', () => {
        const m = models[0];
        ask({ title: 'Set AI prices', intro: 'Prices are saved as a new version; old ones are kept. New usage is costed with these prices from now on.', confirm: 'Save prices',
          fields: [{ name: 'model', label: 'Model', type: 'select', value: m, options: models.map((x) => [x, x]) },
            { name: 'in', label: 'USD per million input tokens', type: 'number', value: u.prices[m] ? String(u.prices[m].inPerMTok / 1e6) : '' },
            { name: 'out', label: 'USD per million output tokens', type: 'number', value: u.prices[m] ? String(u.prices[m].outPerMTok / 1e6) : '' },
            { name: 'fx', label: 'Naira per US dollar', type: 'number', value: u.ngnPerUsd ? String(u.ngnPerUsd) : '' }],
          reasonHint: 'e.g. "Provider price list, 1 Nov"',
          run: (v) => post('/usage', { ...(v.in && v.out ? { prices: { [v.model]: { inUsdPerMTok: Number(v.in), outUsdPerMTok: Number(v.out) } } } : {}), ...(v.fx ? { ngnPerUsd: Number(v.fx) } : {}), reason: v.reason }) });
      });
    },

    async staff(el) {
      const { staff } = await S.get<{ staff: any[] }>('/admin/v1/staff');
      const roleOpts = STAFF_ROLES.map((r) => [r, `${ROLE_INFO[r].name}: ${ROLE_INFO[r].does}`] as [string, string]);
      el.innerHTML = `${head('Staff & access keys', 'Everyone who can sign in to this console. Each person has their own access key; their role decides what they can see and do. Revoke a key the moment it may have leaked.', '<button class="btn primary" id="add">Add staff member</button>')}
      <div class="stack">${staff.map((s) => `<section class="panel"><div class="panel-head"><div><h2>${esc(s.name)}${s.id === me!.staff.id ? ' <span class="small muted">(you)</span>' : ''}</h2><div class="small muted">${s.roles.map((r: string) => esc(roleName(r))).join(', ')}${s.email ? ` · ${esc(s.email)}` : ''} · added ${when(s.createdAt)}</div></div>
        <div class="btns">${s.disabledAt ? pill('suspended', 'disabled') : pill('active')}<button class="btn small" data-roles="${esc(s.id)}" data-cur="${esc(s.roles.join(','))}">Change role</button><button class="btn small" data-issue="${esc(s.id)}">New key</button>
        ${s.id !== me!.staff.id ? (s.disabledAt ? `<button class="btn small" data-en="${esc(s.id)}">Re-enable</button>` : `<button class="btn small danger" data-dis="${esc(s.id)}">Disable</button>`) : ''}</div></div>
        <div class="tbl"><table><thead><tr><th>Key</th><th>Label</th><th>Last used</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody>
        ${s.keys.map((k: any) => { const expired = k.expiresAt && Date.parse(k.expiresAt) < Date.now();
          return `<tr><td class="mono">${esc(k.hint)}</td><td>${esc(k.label)}</td><td>${when(k.lastUsedAt)}</td><td>${k.expiresAt ? when(k.expiresAt) : 'Never'}</td><td>${k.revokedAt ? pill('rejected', 'revoked') : expired ? pill('expired') : pill('active')}</td><td>${!k.revokedAt && !expired ? `<button class="btn small danger" data-rev="${esc(s.id)}:${esc(k.id)}" data-hint="${esc(k.hint)}">Revoke</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="6" class="muted">No keys yet.</td></tr>'}
        </tbody></table></div></section>`).join('')}</div>`;
      const days: [string, string][] = [['30', '30 days'], ['90', '90 days (recommended)'], ['180', '180 days'], ['365', '1 year']];
      $('#add', el).onclick = () => ask({ title: 'Add a staff member', intro: 'They get their own access key, shown once on the next screen. Give the smallest role that lets them do their job.', confirm: 'Add and create key',
        fields: [{ name: 'name', label: 'Full name' }, { name: 'email', label: 'Work email (optional)', placeholder: 'name@meai.africa' },
          { name: 'role', label: 'Role', type: 'select', value: 'support', options: roleOpts }, { name: 'days', label: 'Key expires after', type: 'select', value: '90', options: days }],
        reasonHint: 'e.g. "New support hire, starts Monday"',
        run: (v) => post('/staff', { name: v.name, email: v.email.trim() || undefined, role: v.role, expiresInDays: Number(v.days), reason: v.reason }) });
      $$('[data-issue]', el).forEach((b) => (b.onclick = () => ask({ title: 'Issue a new access key', intro: 'Their existing keys keep working until you revoke them.', confirm: 'Create key',
        fields: [{ name: 'days', label: 'Expires after', type: 'select', value: '90', options: days }], reasonHint: 'e.g. "Lost laptop, replacing key"',
        run: (v) => post(`/staff/${b.dataset.issue}`, { action: 'issue_key', expiresInDays: Number(v.days), reason: v.reason }) })));
      $$('[data-rev]', el).forEach((b) => { const [sid, keyId] = b.dataset.rev!.split(':'); b.onclick = () => ask({ title: `Revoke ${b.dataset.hint}?`, intro: 'Anyone using this key is signed out straight away and can\'t sign in with it again.', confirm: 'Revoke key', danger: true,
        run: (v) => post(`/staff/${sid}`, { action: 'revoke_key', keyId, reason: v.reason }) }); });
      $$('[data-roles]', el).forEach((b) => (b.onclick = () => ask({ title: 'Change role', intro: 'Takes effect on their next click.', confirm: 'Save roles',
        fields: [{ name: 'roles', label: 'Roles', type: 'checks', value: b.dataset.cur, options: roleOpts }],
        run: (v) => post(`/staff/${b.dataset.roles}`, { action: 'set_roles', roles: v.roles.split(',').filter(Boolean), reason: v.reason }) })));
      $$('[data-dis]', el).forEach((b) => (b.onclick = () => ask({ title: 'Disable this staff member?', intro: 'They are signed out and none of their keys work until re-enabled.', confirm: 'Disable', danger: true,
        run: (v) => post(`/staff/${b.dataset.dis}`, { action: 'disable', reason: v.reason }) })));
      $$('[data-en]', el).forEach((b) => (b.onclick = () => ask({ title: 'Re-enable this staff member?', confirm: 'Re-enable', run: (v) => post(`/staff/${b.dataset.en}`, { action: 'enable', reason: v.reason }) })));
    },

    async audit(el) {
      const view = el.dataset.v ?? '';
      const { entries } = await S.get<{ entries: any[] }>(`/admin/v1/audit${view ? `?view=${view}` : ''}`);
      el.innerHTML = `${head('Audit log', 'Every change made in this console: who, when, why, and what it was before and after. Entries can\'t be edited or deleted, by anyone.')}
      <section class="panel"><div class="chips" style="margin-bottom:12px">${[['', 'Everything'], ['users', 'User accounts'], ['controls', 'Controls & approvals'], ['staff', 'Staff & keys'], ['money', 'Prices & money']].map(([k, l]) => `<button class="chip ${k === view ? 'on' : ''}" data-v="${k}">${l}</button>`).join('')}</div>
      ${entries.length ? `<div class="tbl"><table><thead><tr><th>When</th><th>Who</th><th>Did</th><th>Reason</th><th>Change</th></tr></thead><tbody>
      ${entries.map((a) => `<tr><td class="small">${when(a.at)}<div class="muted">${esc(new Date(a.at).toLocaleString('en-GB'))}</div></td><td>${esc(a.staffName)}<div class="small muted">${esc(roleName(a.role))}</div></td><td><b>${esc(a.action)}</b><div class="mono muted">${esc(a.targetType)} ${esc(a.targetId)}</div></td><td>${esc(a.reason)}</td><td class="mono small">${a.before || a.after ? `${esc(JSON.stringify(a.before))} → ${esc(JSON.stringify(a.after))}` : '–'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">Nothing yet.</div>'}</section>`;
      $$('[data-v]', el).forEach((b) => (b.onclick = () => { el.dataset.v = b.dataset.v!; SCREENS.audit(el, null); }));
    },
  };

  async function userDetail(el: HTMLElement, id: string) {
    const [d, em] = await Promise.all([
      S.get<any>(`/admin/v1/users/${encodeURIComponent(id)}`),
      can('emergency.request') ? S.get<{ grants: any[]; pending: any[] }>(`/admin/v1/emergency?userId=${encodeURIComponent(id)}`) : Promise.resolve(null),
    ]);
    const u = d.user;
    const grant = em?.grants[0], waiting = em?.pending[0];
    const btn = (perm: Permission, action: string, label: string, danger = false, show = true) => (can(perm) && show ? `<button class="btn ${danger ? 'danger' : ''}" data-act="${action}">${esc(label)}</button>` : '');
    const lvl = d.trust.levels.find((l: any) => l.level === u.trustLevel);
    el.innerHTML = `<p><a href="#users">← All users</a></p>
      ${head(u.name, `<span class="mono">${esc(u.id)}</span> · ${esc(planName(u.plan))} plan · joined ${when(u.createdAt)} · last seen ${when(u.lastSeenAt)}`, pill(u.status))}
      <div class="row2"><div class="stack">
        <section class="panel"><div class="panel-head"><h2>Account</h2></div><dl class="kv">
          <dt>Status</dt><dd>${pill(u.status)} ${u.status === 'suspended' ? '<span class="small muted">Can\'t use the cloud or do actions until restored.</span>' : u.status === 'banned' ? '<span class="small muted">Can\'t sign in.</span>' : ''}</dd>
          <dt>Trust level</dt><dd><b>${u.trustLevel}: ${esc(lvl?.name ?? '')}</b><div class="small muted">${esc(lvl?.does ?? '')}</div></dd>
          <dt>Language</dt><dd>${esc(LANG[u.lang] ?? u.lang)}</dd><dt>Phone</dt><dd>${esc(PLATFORM[u.platform] ?? u.platform ?? '–')}</dd>
          <dt>On our servers</dt><dd>${plural(d.counts.tasks, 'task')} · ${plural(d.counts.plans, 'plan')} · ${plural(d.counts.tickets, 'ticket')} · ${plural(u.chatsToday ?? 0, 'chat')} today</dd>
          <dt>Connected</dt><dd>${d.connected.length ? d.connected.map((c: string) => `<span class="pill p-info">${esc(service(c))}</span>`).join(' ') : '<span class="muted">Nothing</span>'}</dd>
        </dl><div class="note plain small" style="margin-top:14px">${esc(d.onPhoneOnly)}</div></section>
        <section class="panel"><div class="panel-head"><h2>Recent activity</h2></div>${d.activity.length ? `<ul class="timeline">${d.activity.map((e: any) => `<li>${esc(e.summary)} ${pill(e.status)}${e.errorCode ? ` <span class="small muted">${esc(explain(e.errorCode))}</span>` : ''}<div class="small muted">${when(e.at)}</div></li>`).join('')}</ul>` : '<div class="empty">No activity recorded.</div>'}</section>
      </div><div class="stack">
        <section class="panel"><div class="panel-head"><h2>What you can do</h2></div>
          <div class="stack" style="gap:8px">
          ${btn('users.logout', 'logout', 'Sign out on all devices')}
          ${btn('users.disconnect', 'disconnect', 'Disconnect Google and WhatsApp', false, d.connected.length > 0)}
          ${btn('users.trust_lower', 'trust_lower', 'Lower trust level', false, u.trustLevel > 0)}
          ${btn('users.suspend', 'suspend', 'Suspend account', true, u.status === 'active')}
          ${btn('users.suspend', 'restore', 'Restore account', false, u.status !== 'active')}
          ${btn('users.ban', 'ban', 'Ban account', true, u.status !== 'banned')}
          ${btn('users.note', 'note', 'Add a staff note')}
          ${can('privacy.process') ? '<button class="btn" data-priv>Log a privacy request</button>' : ''}
          </div>
          <p class="small muted">Nobody here can raise a trust level or skip the confirmations people see on their phone.</p></section>
        <section class="panel"><div class="panel-head"><h2>Staff notes</h2></div>${d.notes.length ? d.notes.map((x: any) => `<div class="todo"><div class="txt">${esc(x.note)}<div class="small muted">${when(x.createdAt)}</div></div></div>`).join('') : '<div class="empty">No notes.</div>'}</section>
        ${em ? `<section class="panel"><div class="panel-head"><h2>Emergency access</h2>${grant ? pill('investigating', 'open now') : waiting ? pill('pending', 'waiting for approval') : ''}</div>
          ${grant ? `<p class="small" style="margin-top:0">You can see what the server holds about this person until ${esc(new Date(grant.expiresAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))}. Every view is logged, and they can see it in their data export.</p><div class="btns"><button class="btn danger solid" data-em-open="${esc(grant.id)}">Open emergency view</button><button class="btn" data-em-end="${esc(grant.id)}">End access now</button></div>`
            : waiting ? `<p class="small" style="margin-top:0">Your request is waiting for another Super Admin. It expires ${when(waiting.expiresAt)}.</p>`
            : `<p class="small muted" style="margin-top:0">Only for a real emergency, such as a safety threat or a legal order. Another Super Admin must approve; access lasts 2 hours and only reaches what our servers hold, never chats or memory on their phone.</p><button class="btn danger" data-em-req>Request emergency access</button>`}</section>` : ''}
        ${d.privacyRequests.length ? `<section class="panel"><div class="panel-head"><h2>Privacy requests</h2></div>${d.privacyRequests.map((r: any) => `<div class="todo"><div class="txt"><b>${esc(r.type)}</b><span class="small muted">due ${when(r.dueAt)}</span></div>${pill(r.status)}</div>`).join('')}</section>` : ''}
      </div></div>`;
    const ACT: Record<string, Partial<Ask>> = {
      logout: { title: 'Sign them out everywhere?', intro: 'The app signs them in again quietly next time they open it. Use this if a phone was lost or stolen.', confirm: 'Sign out' },
      disconnect: { title: 'Disconnect their services?', intro: 'Google and WhatsApp Business are unlinked. They can reconnect in the app.', confirm: 'Disconnect' },
      trust_lower: { title: 'Lower their trust level?', intro: `From ${u.trustLevel} to ${u.trustLevel - 1}. Ugent will do less on its own for them. Only they can raise it again, from the app.`, confirm: 'Lower trust' },
      suspend: { title: 'Suspend this account?', intro: 'They are signed out, the cloud AI and all actions stop for them, and WhatsApp auto-replies pause. Their data stays.', confirm: 'Suspend', danger: true, reasonHint: 'e.g. "Mass messaging, 290 contacts in 2 days"' },
      restore: { title: 'Restore this account?', confirm: 'Restore' },
      ban: { title: 'Ban this account?', intro: 'They can\'t sign in again on any device. Use for serious or repeated abuse.', blast: 'Banning is for serious abuse. Write down the evidence in the reason.', confirm: 'Ban', danger: true },
      note: { title: 'Add a staff note', intro: 'Only staff see notes. Don\'t paste anything the user wrote.', confirm: 'Add note', fields: [{ name: 'note', label: 'Note', type: 'textarea' }] },
    };
    $$('[data-act]', el).forEach((b) => (b.onclick = () => {
      const action = b.dataset.act!;
      ask({ confirm: 'Confirm', ...ACT[action], title: ACT[action].title!, run: (v) => post(`/users/${encodeURIComponent(u.id)}`, { action, reason: v.reason, ...(v.note ? { note: v.note } : {}) }) } as Ask);
    }));
    $('[data-priv]', el)?.addEventListener('click', () => ask({ title: 'Log a privacy request', confirm: 'Log it',
      fields: [{ name: 'type', label: 'They want', type: 'select', options: [['export', 'Copy of their data'], ['deletion', 'Delete their account'], ['correction', 'Correct their data'], ['consent_withdrawal', 'Withdraw consent']] }],
      run: (v) => post('/privacy', { userId: u.id, type: v.type, reason: v.reason }) }));
    $('[data-em-req]', el)?.addEventListener('click', () => ask({ title: 'Request emergency access', danger: true, confirm: 'Send for approval',
      intro: 'Use this only when someone may be harmed or the law requires it. A different Super Admin must approve within an hour. You alone get access, for 2 hours.',
      blast: 'The person will see in their data export that Ugent staff opened their account, when, and why.',
      reasonHint: 'What is happening, and why you need this data now (at least 20 characters). Include any case or police reference.',
      run: (v) => post('/emergency', { userId: u.id, reason: v.reason }) }));
    $('[data-em-end]', el)?.addEventListener('click', async (e) => {
      try { const r = await post(`/emergency/${(e.currentTarget as HTMLElement).dataset.emEnd}`, { action: 'end' }); toast(r.message); await render(); } catch (x) { toast(x instanceof ApiError ? x.message : 'Something went wrong.', true); }
    });
    $('[data-em-open]', el)?.addEventListener('click', async (e) => {
      try {
        const x = await S.get<any>(`/admin/v1/emergency/${(e.currentTarget as HTMLElement).dataset.emOpen}`);
        const list = (rows: string[], empty: string) => (rows.length ? `<ul class="timeline">${rows.join('')}</ul>` : `<p class="small muted">${empty}</p>`);
        showInfo(`Emergency view: ${x.user?.name ?? u.id}`, `<div class="blast">Logged. Access ends ${esc(new Date(x.grant.expiresAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))}. Don't copy anything out of this window.</div>
          <dl class="kv" style="margin-top:14px"><dt>Full name</dt><dd>${esc(x.user?.name)}</dd><dt>Plan, status</dt><dd>${esc(planName(x.user?.plan ?? ''))} · ${esc(x.user?.status)}</dd><dt>Last seen</dt><dd>${when(x.user?.lastSeenAt)}</dd>
          <dt>Connected</dt><dd>${x.connections.map((c: any) => esc(service(c.provider))).join(', ') || 'Nothing'}</dd></dl>
          <h3 style="margin-top:16px">Plans</h3>${list(x.events.slice(0, 30).map((e2: any) => `<li>${esc(e2.title)}<div class="small muted">${esc(e2.date)} ${esc(e2.start)}${e2.location ? ` · ${esc(e2.location)}` : ''}</div></li>`), 'None on the server.')}
          <h3>Tasks</h3>${list(x.tasks.slice(0, 30).map((t2: any) => `<li>${esc(t2.title)}<div class="small muted">${esc(t2.date)}${t2.done ? ' · done' : ''}</div></li>`), 'None on the server.')}
          <h3>WhatsApp Business messages</h3>${list(x.whatsappBusiness.map((m: any) => `<li>${esc(m.text)}<div class="small muted">from ${esc(m.from)} · ${when(m.at)}</div></li>`), 'None.')}
          <h3>Support</h3>${list(x.tickets.map((t2: any) => `<li>${esc(t2.message)}<div class="small muted">${esc(t2.topic)} · ${esc(t2.status)} · ${when(t2.createdAt)}</div></li>`), 'None.')}
          ${x.shared.length ? `<h3>Shared with support</h3>${list(x.shared.map((m: any) => `<li>${esc(m.text)}<div class="small muted">${m.from === 'user' ? 'Them' : 'Ugent'}</div></li>`), '')}` : ''}
          <div class="note plain small">${esc(x.notOnServer)}</div>`);
      } catch (x) { toast(x instanceof ApiError ? x.message : 'Something went wrong.', true); await render(); }
    });
  }

  async function ticketDetail(el: HTMLElement, id: string) {
    const d = await S.get<any>(`/admin/v1/tickets/${encodeURIComponent(id)}`);
    const t = d.ticket, canReply = can('support.reply') && !t.purged;
    const via = CHANNEL[t.channel] ?? 'App';
    const who = d.user?.name ?? (t.channel === 'app' ? 'a deleted user' : t.contact ?? 'someone');
    const thread = [{ direction: 'in', body: t.message, createdAt: t.createdAt, delivery: 'received' }, ...(d.thread ?? [])];
    const sendNote = t.channel === 'whatsapp'
      ? (!d.channels?.whatsapp?.send ? 'WhatsApp sending is not set up: replies are saved but not sent.' : t.waWindowOpen ? 'They wrote in the last 24 hours, so WhatsApp lets you reply.' : 'Their last message was over 24 hours ago, so WhatsApp won\'t deliver a reply until they write again.')
      : t.channel === 'email' ? (!d.channels?.email?.send ? 'Email sending is not set up: replies are saved but not sent.' : 'Your reply is emailed to them.') : 'They see your reply in the app, under Help.';
    el.innerHTML = `<p><a href="#support">← All tickets</a></p>
      ${head(`${t.topic[0].toUpperCase()}${t.topic.slice(1)} from ${who}`, `<span class="mono">${esc(t.id)}</span> · by ${esc(via)} · received ${when(t.createdAt)} · ${t.assignedTo ? (t.assignedTo === me!.staff.id ? 'assigned to you' : 'assigned to a teammate') : 'not assigned'}`, `${pill(t.priority)}${pill(t.status)}`)}
      <div class="row2"><div class="stack">
        <section class="panel"><div class="panel-head"><h2>Conversation</h2><span class="small muted">Personal details removed from their messages</span></div>
          ${t.purged ? '<div class="note plain small">This conversation was removed by the clean-up after the ticket closed.</div>' : `<div class="thread">${thread.map((m: any) => `<div class="bubble ${m.direction === 'in' ? 'in' : 'out'}"><div style="white-space:pre-wrap">${esc(m.body)}</div>
            <div class="meta">${m.direction === 'in' ? 'Them' : esc(m.by ?? 'Support')} · ${when(m.createdAt)}${m.direction === 'out' ? ` · <span class="${m.delivery === 'failed' || m.delivery === 'not_configured' ? 'warn-text' : ''}">${esc(DELIVERY[m.delivery] ?? m.delivery)}</span>` : ''}</div></div>`).join('')}</div>`}
          ${canReply ? `<form id="rep" class="field"><label for="rb">Reply by ${esc(via)}</label><textarea id="rb" placeholder="Plain words. Never ask for codes, PINs or passwords."></textarea><div class="small muted">${esc(sendNote)}</div><div class="btns" style="margin-top:8px"><button class="btn primary">Send reply</button></div></form>` : ''}</section>
        ${d.shared?.length ? `<section class="panel"><div class="panel-head"><h2>Shared by the user</h2>${pill('waiting', 'with consent')}</div>
          <p class="small" style="margin-top:0">They chose to share ${d.shared.reduce((a: number, x: any) => a + x.items, 0)} chat messages with this ticket on ${esc(new Date(d.shared[0].consentAt).toLocaleString('en-GB'))}. They are stored encrypted and deleted after the ticket closes.</p>
          ${can('content.view_shared') ? '<button class="btn" data-shared>Open shared messages</button><div class="small muted" style="margin-top:6px">Needs a reason. Opening is recorded in the audit log.</div>' : '<div class="small muted">Your role can\'t open shared content.</div>'}</section>` : ''}
      </div><div class="stack">
        ${d.user ? `<section class="panel"><div class="panel-head"><h2>Person</h2>${can('users.view') ? `<a class="btn small" href="#users/${esc(d.user.id)}">Open account</a>` : ''}</div><dl class="kv"><dt>Name</dt><dd>${esc(d.user.name)}</dd><dt>Plan</dt><dd>${esc(planName(d.user.plan))}</dd><dt>Account</dt><dd>${pill(d.user.status)}</dd><dt>Language</dt><dd>${esc(LANG[d.user.lang] ?? d.user.lang)}</dd></dl></section>`
          : `<section class="panel"><div class="panel-head"><h2>Contact</h2></div><dl class="kv"><dt>${esc(via)}</dt><dd class="mono">${esc(t.contact ?? 'removed')}</dd></dl><p class="small muted">Not linked to a Ugent account. Don't ask them for codes or passwords to "prove" who they are.</p></section>`}
        ${canReply ? `<section class="panel"><div class="panel-head"><h2>Ticket</h2></div><div class="stack" style="gap:8px">
          ${t.assignedTo !== me!.staff.id ? '<button class="btn" data-mine>Take this ticket</button>' : ''}
          <button class="btn" data-status>Change status</button><button class="btn" data-prio>Change priority</button></div></section>` : ''}
        ${d.user ? `<section class="panel"><div class="panel-head"><h2>Their recent activity</h2></div>${d.activity.length ? `<ul class="timeline">${d.activity.map((e: any) => `<li>${esc(e.summary)} ${pill(e.status)}<div class="small muted">${when(e.at)}</div></li>`).join('')}</ul>` : '<div class="empty">None.</div>'}</section>` : ''}
      </div></div>`;
    $('[data-shared]', el)?.addEventListener('click', () => ask({ title: 'Open what they shared?', intro: 'Only to help with this ticket. Codes, card numbers, phone numbers and emails stay hidden.', confirm: 'Open', reasonHint: 'e.g. "Checking what Ugent did with the meeting they mention"',
      run: async (v) => {
        const r = await S.post<{ items: { from: string; text: string }[] }>(`/admin/v1/tickets/${encodeURIComponent(t.id)}/shared`, { reason: v.reason });
        setTimeout(() => showInfo('Shared chat messages', `<p class="small muted">Opened by you just now. This is in the audit log.</p><div class="thread">${r.items.map((m) => `<div class="bubble ${m.from === 'user' ? 'in' : 'out'}"><div style="white-space:pre-wrap">${esc(m.text)}</div><div class="meta">${m.from === 'user' ? 'Them' : 'Ugent'}</div></div>`).join('')}</div>`), 0);
        return { ok: true, message: '' };
      } }));
    const p = (body: unknown) => post(`/tickets/${encodeURIComponent(t.id)}`, body);
    $('#rep', el)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = $<HTMLTextAreaElement>('#rb', el).value.trim();
      if (!text) return toast('Write the reply first.', true);
      try { const r = await p({ action: 'reply', body: text }); toast(r.message); await render(); } catch (x) { toast(x instanceof ApiError ? x.message : 'Something went wrong.', true); }
    });
    $('[data-mine]', el)?.addEventListener('click', async () => { try { const r = await p({ action: 'assign_me' }); toast(r.message); await render(); } catch (x) { toast(x instanceof ApiError ? x.message : 'Something went wrong.', true); } });
    $('[data-status]', el)?.addEventListener('click', () => ask({ title: 'Change status', confirm: 'Save', fields: [{ name: 'status', label: 'Status', type: 'select', value: t.status, options: [['open', 'Open: we owe them a reply'], ['waiting', 'Waiting: on the user'], ['closed', 'Closed']] }],
      run: (v) => p({ action: 'status', status: v.status, reason: v.reason }) }));
    $('[data-prio]', el)?.addEventListener('click', () => ask({ title: 'Change priority', confirm: 'Save', fields: [{ name: 'priority', label: 'Priority', type: 'select', value: t.priority, options: [['low', 'Low'], ['normal', 'Normal'], ['high', 'High']] }],
      run: (v) => p({ action: 'priority', priority: v.priority, reason: v.reason }) }));
  }

  function bindRows(el: HTMLElement) {
    $$('tr[data-go]', el).forEach((r) => { r.tabIndex = 0; r.onclick = () => { location.hash = r.dataset.go!; }; r.onkeydown = (e) => { if (e.key === 'Enter') location.hash = r.dataset.go!; }; });
  }
  function nameOfTarget(c: { actions: any[]; integrations: any[]; channels: any[] }, type: string, key: string) {
    const list = type === 'action' ? c.actions : type === 'integration' ? c.integrations : c.channels;
    return list.find((x) => x.key === key)?.name ?? key;
  }
  const dur = (a: string, b: string) => { const m = Math.round((Date.parse(b) - Date.parse(a)) / 60000); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`; };
  const explain = (code: string) => ({ ACTION_DISABLED: 'paused or not switched on', TRUST_LEVEL: 'needs a higher trust level', ACCOUNT_SUSPENDED: 'account suspended', CONTACT_NOT_FOUND: 'contact not found' } as Record<string, string>)[code] ?? code.toLowerCase().replace(/_/g, ' ');

  boot();
}
