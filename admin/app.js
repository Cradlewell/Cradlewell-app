// Cradlewell admin dashboard (Preact + htm, no build step). Data comes from the MySQL API.
import { h, html, render, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import ICONS from './icons.js';
import { fmtDate, fmtTime, fmtTimeRange, fmtDateRuns, addDays, dow, realNowIST, toMin } from '../src/lib/dates.js';
import { INVOICE_LOGO } from '../src/lib/invoice-logo.js';
import { esc } from '../src/lib/invoice.js';
import { xlsxBlob } from './xlsx.js';
import { NURSE_TOPICS } from '../src/lib/feedback.js';
import { videoEmbed } from '../src/lib/video.js';
import { calLink } from '../src/lib/callink.js';

// ---------- small helpers ----------
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
// Search for every tab: each typed word must appear; dashes, spaces and dots don't matter (cwbk0006 finds CW-BK-0006).
const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const matches = (fields, q) => {
  const text = fields.filter((x) => x != null).join(' ').toLowerCase(), flat = squash(text);
  return q.toLowerCase().trim().split(/\s+/).filter(Boolean).every((w) => text.includes(w) || (squash(w) && flat.includes(squash(w))));
};
const initials = (name = '') => name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

function Icon({ name, size = 18 }) {
  const nodes = ICONS[name] || ICONS.info;
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    nodes.map(([tag, attrs], i) => h(tag, { ...attrs, key: i })));
}

function Avatar({ person, size = 36 }) {
  const [broken, setBroken] = useState(null); // the photo that could not be loaded; a new photo is tried again
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size / 2.8)}px`;
  if (person?.photo && person.photo !== broken) return html`<img class="avatar" src=${`/${person.photo}`} alt="" style=${style} onError=${() => setBroken(person.photo)} />`;
  return html`<span class="avatar" style=${style} aria-hidden="true">${initials(person?.name)}</span>`;
}

// ---------- API, live refresh, toasts ----------
const bus = { listeners: new Set(), version: 0, onAuth: null, toast: null };

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(`/api${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.endsWith('/login')) bus.onAuth?.(false);
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status}).`);
  return data;
}

// Bookings made in the app show up here within a few seconds.
setInterval(async () => {
  try {
    const { version } = await fetch('/api/version').then((r) => r.json());
    if (bus.version && version !== bus.version) bus.listeners.forEach((f) => f());
    bus.version = version;
  } catch { /* server or database offline: try again */ }
}, 4000);

function useData(path) {
  const [state, setState] = useState({ loading: true });
  const load = () => (path ? api(path) : Promise.resolve(null)).then((data) => setState({ data }), (e) => setState((s) => ({ ...s, error: e.message, loading: false })));
  useEffect(() => { setState({ loading: true }); load(); bus.listeners.add(load); return () => bus.listeners.delete(load); }, [path]);
  return { ...state, reload: load };
}

const refreshAll = () => bus.listeners.forEach((f) => f());
const toast = (msg) => bus.toast?.(msg);

// Runs an action, shows the result, refreshes every view.
async function act(fn, ok) {
  try { await fn(); if (ok) toast(ok); refreshAll(); return true; } catch (e) { toast(e.message); return false; }
}

// A payment's invoice: printed from a hidden frame, so the print window can save it as a PDF (same invoice as the app).
async function downloadInvoice(id) {
  try {
    const { html: doc } = await api(`/admin/payments/${encodeURIComponent(id)}/invoice`);
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    document.body.appendChild(frame);
    frame.contentDocument.open(); frame.contentDocument.write(doc); frame.contentDocument.close();
    setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 1000); }, 150);
  } catch (e) { toast(e.message); }
}
const InvoiceButton = ({ id }) => html`<button class="btn sm" onClick=${(e) => { e.stopPropagation(); downloadInvoice(id); }}><${Icon} name="download" size=${15} />Invoice</button>`;

function Loading({ state }) {
  if (state.error) return html`<div class="error-box"><b>Could not load.</b> ${state.error}</div>`;
  return html`<div class="empty">Loading…</div>`;
}

// ---------- router ----------
// [path, label, icon, group]. Pages of one group share one sidebar item and switch with tabs at the top of the page.
const GROUPS = { customers: ['Customers', 'house'], nurses: ['Nurses', 'users'], experts: ['Experts', 'graduation-cap'] };
const PAGES = [
  ['/', 'Overview', 'layout-dashboard'],
  ['/paid-customers', 'Paid customers', 'wallet', 'customers'],
  ['/families', 'Unpaid customers', 'house', 'customers'],
  ['/nurses', 'Nurse availability', 'calendar-days', 'nurses'],
  ['/nurse-list', 'Nurses', 'users', 'nurses'],
  ['/experts', 'Expert calendar', 'calendar-clock', 'experts'],
  ['/expert-list', 'Experts', 'graduation-cap', 'experts'],
  ['/expert-changes', 'Expert changes', 'repeat', 'experts'],
  ['/nurse-requests', 'Nurse requests', 'clipboard-list'],
  ['/missed-pins', 'Missed PINs', 'key-round'],
  ['/services', 'Services & packages', 'stethoscope'],
  ['/payments', 'Payments & invoices', 'indian-rupee'],
  ['/attendance', 'Attendance', 'calendar-check'],
  ['/travel', 'Travel allowance', 'bus'],
  ['/reports', 'Reports', 'chart-column'],
];
// The nurse app's admin pages (nurse server), under 'Nurse app' in the sidebar: #/nurse-app/<tab>.
const NURSE_PAGES = [
  ['overview', 'Overview', 'layout-dashboard'],
  ['nurses', 'Nurses', 'users'],
  ['schedules', 'Schedules', 'calendar-days'],
  ['attendance', 'Attendance', 'calendar-check'],
  ['leave', 'Leave requests', 'calendar-x'],
  ['edits', 'Profile edits', 'user-round'],
];

function useHash() {
  const read = () => location.hash.replace(/^#/, '') || '/';
  const [path, setPath] = useState(read);
  useEffect(() => { const f = () => setPath(read()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return path;
}

// =================================================================================================
// Real current date and time (IST), refreshed every 15 seconds.
function LiveClock() {
  const [t, setT] = useState(realNowIST);
  useEffect(() => { const id = setInterval(() => setT(realNowIST()), 15000); return () => clearInterval(id); }, []);
  return html`<div class="clock" title="Current date and time (IST)"><${Icon} name="clock" size=${16} /> ${fmtDate(t.date, 'long')} · ${fmtTime(t.time)}</div>`;
}

function App() {
  const [auth, setAuth] = useState(null);
  const [msg, setMsg] = useState(null);
  const path = useHash();
  useEffect(() => { bus.onAuth = setAuth; api('/admin/me').then((r) => setAuth(r.signedIn), () => setAuth(false)); }, []);
  useEffect(() => { bus.toast = setMsg; }, []);
  const [q, setQ] = useState(null);
  useEffect(() => { bus.ask = setQ; }, []);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 3600); return () => clearTimeout(t); }, [msg]);

  const missed = useData(auth ? '/admin/missed-pins' : null);
  const reqs = useData(auth ? '/admin/nurse-requests/count' : null);
  const reqCount = reqs.data ? reqs.data.create + reqs.data.leave + reqs.data.edit : 0;
  const rated = useData(auth ? '/admin/ratings' : null);
  const travelWaiting = useData(auth ? '/admin/travel/count' : null);
  // Today's ratings under 4 stars the admin has not opened yet on the Nurse availability board (remembered in this browser).
  const [seen, setSeen] = useState(seenRatings);
  useEffect(() => { const f = () => setSeen(seenRatings()); addEventListener('cw-rating-seen', f); return () => removeEventListener('cw-rating-seen', f); }, []);
  const lowToday = (rated.data ?? []).filter((r) => r.start && r.stars < LOW_STARS && r.ratedOn === (serverToday ?? realNowIST().date) && !seen.has(rateKey(r))).length; // r.start: the visit is still on the board to click
  // Leave and profile edits come in on the nurse server, and ratings from families' phones; neither bumps this server's
  // version: check every 30 s.
  useEffect(() => { if (!auth) return; const id = setInterval(() => { reqs.reload(); rated.reload(); travelWaiting.reload(); }, 30000); return () => clearInterval(id); }, [auth]);
  serverToday = useData(auth ? '/admin/me' : null).data?.now?.date; // pages re-render with App, so they see a new date
  if (auth === null) return null;
  if (!auth || /^#\/reset\//.test(location.hash)) return html`<${Login} onDone=${() => setAuth(true)} />${msg && html`<div class="toast" role="status">${msg}</div>`}`;
  const nurseTab = path.startsWith('/nurse-app') ? (NURSE_PAGES.find(([t]) => path === '/nurse-app/' + t) ?? NURSE_PAGES[0])[0] : null;
  const page = nurseTab ? ['/nurse-app', 'Nurse app · ' + NURSE_PAGES.find(([t]) => t === nurseTab)[1]] : PAGES.find(([p]) => p === ({ '/expert-bookings': '/experts', '/bookings': '/payments', '/packages': '/services', '/offers': '/services', '/team': '/nurse-list' }[path] ?? path)) ?? PAGES[0];
  // Red counts: per page, and on a group's sidebar item the sum of its pages.
  const counts = { '/nurse-requests': reqCount, '/nurses': lowToday, '/travel': travelWaiting.data?.waiting ?? 0, '/missed-pins': missed.data?.list?.length ?? 0 };
  const countLabel = { '/nurse-requests': (n) => `${n} nurse requests waiting`, '/nurses': (n) => `${n} new rating${n === 1 ? '' : 's'} under 4 stars today`,
    '/travel': (n) => `${n} travel bills or requests waiting for approval`, '/missed-pins': (n) => `${n} visits with missed PINs` };
  const badge = (paths) => {
    const n = paths.reduce((a, p) => a + (counts[p] ?? 0), 0);
    return n > 0 && html`<span class="count" aria-label=${countLabel[paths.find((p) => counts[p] > 0)](n)}>${n}</span>`;
  };
  const group = page[3];
  const members = group ? PAGES.filter((x) => x[3] === group) : [];
  const nav = PAGES.filter((x, i) => !x[3] || PAGES.findIndex((y) => y[3] === x[3]) === i); // a group shows once, linking to its first page
  const View = { '/': Overview, '/reports': Reports, '/nurses': NurseBoard, '/experts': Experts, '/services': Catalog, '/payments': Payments, '/attendance': Attendance, '/families': Families, '/paid-customers': PaidCustomers, '/nurse-list': Nurses, '/expert-list': ExpertsList, '/expert-changes': ExpertChanges, '/nurse-requests': NurseRequests, '/missed-pins': MissedPins, '/travel': TravelAllowance, '/nurse-app': NurseApp }[page[0]];
  return html`<div class="shell">
    <aside class="side">
      <div class="brand"><img src="/assets/brand/logo-icon.webp" alt="" /><b><strong>Cradle</strong>well</b><span>Admin</span></div>
      ${nav.map(([p, label, icon, g]) => {
        const on = g ? g === group : p === page[0];
        return html`<a class=${`nav ${on ? 'on' : ''}`} href=${`#${p}`} aria-current=${on ? 'page' : undefined}><${Icon} name=${g ? GROUPS[g][1] : icon} />${g ? GROUPS[g][0] : label}${badge(g ? PAGES.filter((x) => x[3] === g).map((x) => x[0]) : [p])}</a>`;
      })}
      <div class="side-foot">
        <button class="nav" style="border:0;background:none;width:100%" onClick=${() => api('/admin/logout', { method: 'POST' }).finally(() => setAuth(false))}><${Icon} name="log-out" />Sign out</button>
      </div>
    </aside>
    <main class="main">
      <header class="top">
        <div><h1>${group ? GROUPS[group][0] : page[1]}</h1></div>
        <${LiveClock} />
      </header>
      <div class="content">
        ${group && html`<div class="seg page-tabs" role="tablist" aria-label=${GROUPS[group][0]}>${members.map(([p, label, icon]) => html`<button role="tab" class=${p === page[0] ? 'on' : ''} aria-selected=${p === page[0]} onClick=${() => { location.hash = p; }}>
          <${Icon} name=${icon} size=${16} />${label}${badge([p])}</button>`)}</div>`}
        <${View} path=${path} tab=${nurseTab} /></div>
    </main>
  </div>
  ${q && html`<${AskBox} q=${q} onDone=${() => setQ(null)} />`}
  ${msg && html`<div class="toast" role="status">${msg}</div>`}`;
}

// Sign in. "Forgot password?" (#/forgot) emails a reset link (#/reset/<token>, which opens ResetPassword). Both have
// their own address, so the browser's Back button returns to the sign-in screen.
function Login({ onDone }) {
  const path = useHash();
  const resetToken = path.match(/^\/reset\/([\w-]+)$/)?.[1];
  const mode = resetToken ? 'reset' : path === '/forgot' ? 'forgot' : 'in';
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [note, setNote] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const opened = useRef(false); // "Forgot password?" was clicked here, so "Back to sign in" is the browser's Back
  useEffect(() => { setErr(null); setSent(false); }, [mode]);
  // Replace the address without a new Back step (the used reset link must not come back).
  const replace = (p) => { history.replaceState(null, '', `${location.pathname}#${p}`); dispatchEvent(new HashChangeEvent('hashchange')); };
  const toForgot = () => { setNote(null); opened.current = true; location.hash = '/forgot'; };
  const toSignIn = () => { if (opened.current) { opened.current = false; history.back(); } else replace('/'); };
  const run = (fn) => async (e) => { e.preventDefault(); setBusy(true); setErr(null); try { await fn(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const brand = html`<div class="brand"><img src="/assets/brand/logo-icon.webp" alt="" /><b><strong>Cradle</strong>well</b><span>Admin</span></div>`;
  const error = err && html`<div class="alert bad" role="alert">${err}</div>`;
  const back = html`<button type="button" class="link-btn" onClick=${toSignIn}>Back to sign in</button>`;
  if (mode === 'reset') {
    return html`<main class="login"><${ResetPassword} token=${resetToken} brand=${brand}
      done=${() => { replace('/'); setNote('Password changed. Sign in with your new password.'); }} /></main>`;
  }
  if (mode === 'forgot') {
    return html`<main class="login"><form class="card stack" onSubmit=${run(async () => { await api('/admin/forgot', { method: 'POST', body: { email } }); setSent(true); })}>
      ${brand}
      <h1 style="font-size:18px;margin:0">Forgot password?</h1>
      ${sent
        ? html`<div class="alert ok" role="status">If ${email} is the admin email, a reset link is on its way. It works for 30 minutes. Check your spam folder too.</div>`
        : html`<label class="f">Email<input class="input" type="email" autocomplete="username" value=${email} onInput=${(e) => setEmail(e.target.value)} autofocus /></label>
          ${error}
          <button class="btn primary" style="width:100%" disabled=${busy || !email}>${busy ? 'Sending…' : 'Send reset link'}</button>`}
      ${back}
    </form></main>`;
  }
  return html`<main class="login"><form class="card stack" onSubmit=${run(async () => { await api('/admin/login', { method: 'POST', body: { email, password: pw } }); onDone(); })}>
    ${brand}
    ${note && html`<div class="alert ok" role="status">${note}</div>`}
    <label class="f">Email<input class="input" type="email" autocomplete="username" value=${email} onInput=${(e) => setEmail(e.target.value)} autofocus /></label>
    <label class="f">Password<${PasswordInput} autocomplete="current-password" value=${pw} onInput=${(e) => setPw(e.target.value)} /></label>
    ${error}
    <button class="btn primary" style="width:100%" disabled=${busy || !pw || !email}>${busy ? 'Signing in…' : 'Sign in'}</button>
    <button type="button" class="link-btn" onClick=${toForgot}>Forgot password?</button>
  </form></main>`;
}

// Password box with an eye button to show or hide what was typed.
function PasswordInput({ value, onInput, ...rest }) {
  const [shown, setShown] = useState(false);
  return html`<span class="pw-box">
    <input class="input" type=${shown ? 'text' : 'password'} value=${value} onInput=${onInput} ...${rest} />
    <button type="button" class="pw-eye" aria-label=${shown ? 'Hide password' : 'Show password'} aria-pressed=${shown}
      onClick=${() => setShown(!shown)}><${Icon} name=${shown ? 'eye-off' : 'eye'} /></button>
  </span>`;
}

function ResetPassword({ token, brand, done }) {
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const mismatch = again && pw !== again;
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api('/admin/reset-password', { method: 'POST', body: { token, password: pw } }); done(); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return html`<form class="card stack" onSubmit=${submit}>
    ${brand}
    <h1 style="font-size:18px;margin:0">Set a new password</h1>
    <label class="f">New password <span class="hint">at least 10 characters</span><${PasswordInput} autocomplete="new-password" minlength="10" value=${pw} onInput=${(e) => setPw(e.target.value)} autofocus /></label>
    <label class="f">Type it again<${PasswordInput} autocomplete="new-password" value=${again} onInput=${(e) => setAgain(e.target.value)} /></label>
    ${mismatch && html`<div class="hint" role="alert">The two passwords are not the same.</div>`}
    ${err && html`<div class="alert bad" role="alert">${err}</div>`}
    <button class="btn primary" style="width:100%" disabled=${busy || pw.length < 10 || pw !== again}>${busy ? 'Saving…' : 'Save new password'}</button>
  </form>`;
}

// =================================================================================================
// Overview
// No nurse can cover: move the missed days to the end of the plan with the family's own nurse.
const addExtraDays = async (c) => {
  const n = c.dates.length;
  if (!await ask(`Add ${n === 1 ? 'an extra day' : `${n} extra days`} for ${c.customerName}? ${fmtDateRuns(c.dates)} ${n === 1 ? 'comes' : 'come'} off the plan and ${c.nurseName} comes on the first free ${n === 1 ? 'day' : 'days'} after the plan ends. The family and ${c.nurseName} are told.`, n === 1 ? 'Add extra day' : 'Add extra days')) return false;
  try {
    const r = await api('/admin/cover/extra-days', { method: 'POST', body: { bookingId: c.bookingId, nurseId: c.nurseId, dates: c.dates } });
    toast(`${c.nurseName} comes on ${fmtDateRuns(r.dates)} instead. Family and nurse told.`); refreshAll(); return true;
  } catch (e) { toast(e.message); return false; }
};
const extraLabel = (c) => (c.dates.length === 1 ? 'Add extra day' : `Add ${c.dates.length} extra days`);

function Overview() {
  const state = useData('/admin/overview');
  // The period filter above the number cards (nurse visits, expert sessions, collected).
  const today = useToday() ?? realNowIST().date;
  const [per, setPer] = useState('today');
  const [range, setRange] = useState(null);
  const cu = range ?? { from: `${today.slice(0, 7)}-01`, to: today };
  const [from, to] = rpPeriod({ today: 'day' }[per] ?? per, today, cu);
  const rep = useData(`/admin/reports?from=${from}&to=${to}`);
  const d = state.data;
  if (!d) return html`<${Loading} state=${state} />`;
  const k = d.kpis;
  const r = rep.data?.from === from && rep.data?.to === to ? rep.data : null;
  const when = { today: 'today', week: 'this week', month: 'this month', year: 'this year' }[per] ?? (from === to ? fmtDate(from, 'short') : `${fmtDate(from, 'short')} – ${fmtDate(to, 'short')}`);
  const setC = (key) => (e) => e.target.value && setRange((x) => { const y = { ...(x ?? cu), [key]: e.target.value }; if (y.from > y.to) key === 'from' ? (y.to = y.from) : (y.from = y.to); return y; });
  return html`
    <div class="ov-filter-bar">
      ${per === 'custom' && html`<input class="input ov-date" type="date" aria-label="From" value=${cu.from} onInput=${setC('from')} />
        <span class="muted">to</span><input class="input ov-date" type="date" aria-label="To" value=${cu.to} min=${cu.from} onInput=${setC('to')} />`}
      <label class="ov-filter"><span class="small muted">Filter</span>
        <span class="ov-select"><select value=${per} onChange=${(e) => setPer(e.target.value)}>
          ${[['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['custom', 'Custom']].map(([val, t]) => html`<option value=${val}>${t}</option>`)}
        </select><${Icon} name="chevron-down" size=${14} /></span></label>
    </div>
    <div class="ov-kpis">
      <${OvKpi} icon="users" label="Registered families" split=${[['Paid', k.familiesPaid, 'paid', '#/paid-customers'], ['Unpaid', k.families - k.familiesPaid, 'unpaid', '#/families']]} />
      <${OvKpi} icon="calendar-check" label=${`Nurse visits ${when}`} value=${r ? r.care.visits : '…'} />
      <${OvKpi} icon="stethoscope" label=${`Expert sessions ${when}`} value=${r ? r.care.sessions.total : '…'} />
      <${OvKpi} icon="indian-rupee" label=${`Collected ${when}`} value=${r ? rupees(r.financials.collected) : '…'} />
    </div>
    <${PackageSales} p=${r?.packages} when=${cap(when)} />
    <${CoverTable} list=${d.actions.cover} />
    <${Replacements} list=${d.actions.replacements} />
    <${Actions} actions=${d.actions} />
    <${CareSchedule} list=${d.checkins} />
`;
}

// split: [label, number, colour] boxes shown instead of one number (e.g. Paid / Unpaid families).
function OvKpi({ icon, label, value, sub, split }) {
  return html`<div class="card ov-kpi">
    <div class="ov-kpi-h"><span class="ov-ic"><${Icon} name=${icon} size=${18} /></span><span class="ov-label">${label}</span></div>
    ${split ? html`<div class="ov-split">${split.map(([l, n, c, href]) => href ? html`<a class=${`ov-box ${c}`} href=${href}><span>${l}</span><b class="num">${n}</b></a>`
      : html`<div class=${`ov-box ${c}`}><span>${l}</span><b class="num">${n}</b></div>`)}</div>`
    : html`<div class="ov-value num">${value}</div>`}
    ${sub && html`<div class="small muted">${sub}</div>`}
  </div>`;
}

function Kpi({ icon, label, value, alerting, sub }) {
  return html`<div class=${`card kpi ${alerting ? 'alerting' : ''}`}><div class="label"><${Icon} name=${icon} size=${16} />${label}</div><div class="value num">${value}</div>${sub && html`<div class="small muted sub">${sub}</div>`}</div>`;
}

// Today's home visits: nurse and family, shift, area, and whether the nurse has checked in with the family's PIN.
const CHECK = { late: ['bad', 'Not checked in'], cover: ['bad', 'Needs backup'], in: ['ok', 'Checked in'], later: ['', 'Scheduled'], out: ['', 'Completed'] };
function CareSchedule({ list }) {
  const late = (min) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min late` : `${min} min late`);
  return html`<section class="card ov-card" aria-labelledby="cs-h">
    <div class="card-h ov-card-h"><h2 id="cs-h">Today's care schedule</h2><a class="ov-link" href="#/nurses">View schedule <${Icon} name="chevron-right" size=${15} /></a></div>
    ${list.length === 0 ? html`<div class="empty">No home visits today.</div>` : html`<div class="table-wrap"><table class="ov-table">
      <thead><tr><th>Nurse / Family</th><th>Shift</th><th>Area</th><th>Status</th></tr></thead>
      <tbody>${list.map((c) => html`<tr>
        <td><div class="row" style="gap:10px"><span class="ov-avatar">${String(c.nurse ?? '?').trim()[0]?.toUpperCase()}</span>
          <div><div class="strong">${c.nurse}</div><div class="small muted">Family: ${c.customer}</div></div></div></td>
        <td><div class="strong">${fmtTimeRange(c.start, c.end)}</div><div class="small muted">${c.status === 'late' ? html`<span class="late">${late(c.lateMin)}</span>${c.nursePhone && html` · <a class="link" href=${`tel:${c.nursePhone}`}>Call nurse</a>`} · <a class="link" href="#/nurses">Find backup</a>`
          : c.status === 'cover' ? html`Nurse is away · <a class="link" href="#/nurses">Find backup</a>`
          : c.blockedBy ? html`<span class="late">Not shown to the family: the visit on ${fmtDate(c.blockedBy, 'short')} is not finished · <a class="link" href="#/missed-pins">Missed PINs</a></span>`
          : c.status === 'in' ? `In at ${fmtTime(c.inAt)} · check-out PIN opens ${fmtTime(c.pinOpens)}`
          : c.status === 'out' ? `In ${fmtTime(c.inAt)} · out ${fmtTime(c.outAt)}`
          : `PIN opens at ${fmtTime(c.pinOpens)}`}</div></td>
        <td>${c.area || '—'}</td>
        <td><span class=${`chip ${CHECK[c.status][0]}`}>${CHECK[c.status][1]}</span></td>
      </tr>`)}</tbody></table></div>`}
  </section>`;
}

// Packages sold in the chosen month, one line per category.
// Packages booked in the period picked in the Overview filter.
function PackageSales({ p, when }) {
  const rows = [['heart', 'Pregnancy care', p?.pregnancy], ['user-round', 'Nurse only', p?.nurseOnly], ['briefcase-medical', 'Nurse + Expert', p?.nurseExpert]];
  return html`<section class="card ov-card" aria-labelledby="ps-h">
    <div class="card-h ov-card-h"><h2 id="ps-h">Package sales <span class="muted" style="font-weight:500">· ${when}</span></h2></div>
    <div class="table-wrap"><table class="ov-table">
      <thead><tr><th>Package</th><th class="r">Packages sold</th><th class="r">Sales value</th></tr></thead>
      <tbody>${rows.map(([icon, label, x]) => html`<tr>
        <td><span class="row" style="gap:10px"><span class="ov-cat"><${Icon} name=${icon} size=${16} /></span><span class="strong">${label}</span></span></td>
        <td class="r num strong">${x ? x.count : '…'}</td><td class="r num strong">${x ? rupees(x.amount) : '…'}</td>
      </tr>`)}</tbody></table></div>
    <div class="ov-foot"><span class="muted">Package breakdown and detailed reports</span><a class="ov-link" href="#/reports">View reports <${Icon} name="chevron-right" size=${15} /></a></div>
  </section>`;
}

// Packages sold in the period, one line per package: how many and for how much.
function PackageCard({ title, when, p }) {
  return html`<section class="card">
    <div class="card-h"><h2>${title}</h2><span class="muted small" style="margin-left:auto">${when}</span></div>
    <div class="pkg-top">
      <div><div class="small muted">Sold</div><div class="big">${p.count}</div></div>
      <div class="r"><div class="small muted">Total value</div><div class="big">${rupees(p.amount)}</div></div>
    </div>
    <div class="pkg-rows">${p.rows.map((r) => html`<div class="pkg-row">
      <span class="small">${r.label}</span>
      <span class="small num strong">${r.count}</span>
      <span class="small num muted">${rupees(r.amount ?? 0)}</span>
    </div>`)}</div>
  </section>`;
}

const STATUS = {
  confirmed: ['Confirmed', 'lav'], completed: ['Completed', ''], cancelled: ['Cancelled', 'bad'], backup: ['Backup nurse', 'teal'],
  needs_cover: ['Needs cover', 'bad'], paid: ['Paid', 'ok'], refunded: ['Refunded', 'warn'], not_required: ['Free', ''], received: ['New', 'info'],
};
function StatusChip({ status }) {
  const [label, tone] = STATUS[status] ?? [cap(status), ''];
  return html`<span class=${`chip ${tone}`}>${label}</span>`;
}

// ---------- Action needed ----------
function Actions({ actions: a }) {
  const [pkg, setPkg] = useState(null);
  const packages = a.packages ?? [];
  const empty = !a.enquiries.length && !a.endingSoon.length && !a.reschedules.length && !packages.length;
  const [open, setOpen] = useState(true);
  if (empty) return null; // shown only when something needs the care team
  const count = a.enquiries.length + a.endingSoon.length + a.reschedules.length + packages.length;
  return html`<section class="card ov-card" aria-labelledby="act-h">
    <div class="card-h ov-card-h act-h">
      <span class="act-warn"><${Icon} name="triangle-alert" size=${19} /></span>
      <h2 id="act-h">Action needed</h2><span class="act-count" aria-label=${`${count} items`}>${count}</span>
      <button class="icon-btn act-toggle" style="margin-left:auto" aria-expanded=${open} aria-controls="act-body" aria-label=${open ? 'Hide actions' : 'Show actions'} onClick=${() => setOpen(!open)}>
        <span class=${open ? 'flip' : ''} style="display:inline-grid"><${Icon} name="chevron-down" size=${18} /></span></button>
    </div>
    ${open && html`<div id="act-body">
    ${a.enquiries.length > 0 && html`<div class="act-group">
      <h3><span class="chip info">${a.enquiries.length}</span> Nursing enquiries</h3>
      ${a.enquiries.map((e) => html`<div class="act row">
        <div class="grow"><div class="strong">${e.customer}${e.phone ? html` · <span class="muted">${e.phone}</span>` : ''}</div><div class="small muted">${e.note ?? e.message ?? 'Call back to plan care.'}</div></div>
        <button class="btn sm" onClick=${() => act(() => api(`/admin/enquiries/${e.id}`, { method: 'POST', body: { status: 'contacted' } }), 'Marked as contacted.')}><${Icon} name="phone" size=${15} />Mark contacted</button>
      </div>`)}
    </div>`}
    ${a.endingSoon.length > 0 && html`<div class="act-group">
      <h3><span class="chip warn">${a.endingSoon.length}</span> Nursing care ending soon: offer an extension</h3>
      ${a.endingSoon.map((p) => html`<div class="act"><span class="strong">${p.customer}</span> <span class="muted">· ${p.nurse} · ends ${fmtDate(p.end, 'long')}</span></div>`)}
    </div>`}
    ${packages.length > 0 && html`<div class="act-group">
      <h3><span class="chip info">${packages.length}</span> Pregnancy packages: schedule sessions</h3>
      ${packages.map((x) => html`<div class="act row">
        <div class="grow"><div class="strong">${x.customer}${x.phone ? html` · <span class="muted">${x.phone}</span>` : ''}</div>
          <div class="small muted">${x.name} · ${x.left} of ${x.total} sessions to schedule · paid ${fmtDate(x.createdAt, 'short')} · ${x.bookingId}</div></div>
        <button class="btn sm primary" onClick=${() => setPkg(x.bookingId)}><${Icon} name="calendar-plus" size=${15} />Schedule sessions</button>
      </div>`)}
    </div>`}
    ${a.reschedules.length > 0 && html`<div class="act-group">
      <h3><span class="chip">${a.reschedules.length}</span> Rescheduled by families</h3>
      ${a.reschedules.map((s) => html`<div class="act small"><span class="strong">${s.title}</span> with ${s.pro} · ${s.customer}<br /><span class="muted">Now ${fmtDate(s.date)} ${fmtTime(s.start)} (was ${fmtDate(s.from.date)} ${fmtTime(s.from.start)})</span></div>`)}
    </div>`}
    </div>`}
    ${pkg && html`<${PackageModal} id=${pkg} onClose=${() => setPkg(null)} />`}
  </section>`;
}

// Nurses away: its own card, one row per absent nurse with the family, area, day and time, and the best free backup.
// No nurse free: see every nurse, or add the missed days at the end of the plan.
function CoverTable({ list }) {
  const [pick, setPick] = useState(null); // cover item whose full nurse list is open
  const [busy, setBusy] = useState(false);
  const today = useToday();
  if (!list?.length) return null;
  const rel = (d) => (d === today ? 'Today' : today && d === addDays(today, 1) ? 'Tomorrow' : '');
  const waiting = list.filter((c) => !c.alerted);
  const next = waiting.length ? Math.min(...waiting.map((c) => c.autoInSec)) : null;
  const at = (sec) => new Date(Date.now() + sec * 1000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toUpperCase();
  const auto = async () => {
    if (!await askSend(`Send the best free nurse for every backup needed (${list.length})? The nurses and families are told.`)) return;
    setBusy(true);
    try {
      const { results } = await api('/admin/cover/auto', { method: 'POST' });
      const done = results.filter((r) => r.to).length;
      const missing = results.filter((r) => !r.to);
      toast(missing.length ? `Assigned ${done}. No nurse free for ${missing.map((m) => fmtDateRuns(m.dates)).join(', ')}.` : `Backup nurses assigned (${done}). Family told in the app.`);
      refreshAll();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const assign = async (c, x) => {
    if (!await askSend(`Send ${x.name} as backup for ${c.customerName} on ${fmtDateRuns(x.freeDates)}? ${x.name} and the family are told.`)) return;
    if (await act(() => api('/admin/cover', { method: 'POST', body: { bookingId: c.bookingId, nurseId: c.nurseId, dates: x.freeDates, toNurseId: x.id } }),
      `${x.name} assigned for ${fmtDateRuns(x.freeDates)}. Family told in the app.`)) setPick(null);
  };
  return html`<section class="card ov-card" aria-labelledby="cover-h">
    <div class="card-h ov-card-h act-h">
      <span class="act-warn"><${Icon} name="triangle-alert" size=${19} /></span>
      <h2 id="cover-h">Backup nurse required</h2><span class="act-count" aria-label=${`${list.length} visits`}>${list.length}</span>
      <button class="btn sm" style="margin-left:auto" disabled=${busy} onClick=${auto}><${Icon} name="wand-sparkles" size=${15} />${busy ? 'Assigning…' : 'Auto-assign all'}</button>
    </div>
    <div class="table-wrap"><table class="ov-table">
      <thead><tr><th>Nurse</th><th>Customer</th><th>Area</th><th>Date & time</th><th>Coverage</th><th>Action</th></tr></thead>
      <tbody>${list.map((c) => {
        const best = c.candidates[0]?.freeDates.length ? c.candidates[0] : null;
        const part = best && best.freeDates.length < c.dates.length;
        const day = c.dates.length === 1 && rel(c.dates[0]);
        return html`<tr key=${`${c.bookingId}|${c.nurseId}`}>
          <td><div class="strong">${c.nurseName}</div></td>
          <td><div class="strong">${c.customerName}</div></td>
          <td>${c.area || '—'}</td>
          <td><div class="strong">${fmtDateRuns(c.dates)}${day ? html` <span class="small muted">· ${day}</span>` : ''}</div><div class="small muted">${fmtTimeRange(c.start, c.end)}</div></td>
          <td>${best ? html`<div class="row" style="gap:10px"><${Avatar} person=${best} size=${32} />
              <div><div class="strong">${best.name}</div><div class="small muted">${part ? `Free ${fmtDateRuns(best.freeDates)} only` : 'Free on all days'}</div></div></div>`
            : html`<span class="chip bad">No nurse free</span>`}</td>
          <td>${best ? html`<button class="btn sm pill" onClick=${() => setPick(c)}>Find backup</button>`
            : html`<button class="btn sm pill" onClick=${() => addExtraDays(c)}>${extraLabel(c)}</button>`}</td>
        </tr>`;
      })}</tbody></table></div>
    ${list.some((c) => c.alerted) && html`<div class="cover-foot bad"><${Icon} name="triangle-alert" size=${15} />Auto-assign found no free nurse for ${list.filter((c) => c.alerted).map((c) => c.nurseName).join(', ')}. The nurse and the care team were sent a message.</div>`}
    ${next !== null && html`<div class="cover-foot"><${Icon} name="clock" size=${15} />${next > 0 ? `Automatic assignment scheduled for ${at(next)} today.` : 'Assigning a backup automatically…'}</div>`}
    ${pick && html`<${Modal} title=${`Backup for ${pick.customerName} · ${fmtDateRuns(pick.dates)}`} onClose=${() => setPick(null)}>
      <p class="muted" style="margin:0">${cap(pick.shiftType)} shift ${fmtTimeRange(pick.start, pick.end)}${pick.area ? ` in ${pick.area}` : ''} · replacing ${pick.nurseName}</p>
      <${CandidateList} list=${pick.candidates} total=${pick.dates.length} partialOk onAssign=${(x) => assign(pick, x)} label="Send" />
    <//>`}
  </section>`;
}

// Schedule the sessions of a paid pregnancy package: pick a service, an expert, a day and a free time.
// The family sees each session in the app (My Bookings and Home) as soon as it is saved.
function PackageModal({ id, onClose }) {
  const state = useData(`/admin/packages/${id}`);
  const d = state.data;
  const [serviceId, setServiceId] = useState(null);
  const [proId, setProId] = useState(null);
  const [date, setDate] = useState('');
  const [slots, setSlots] = useState(null);
  const [time, setTime] = useState(null);
  const [saving, setSaving] = useState(false);
  const item = d?.items.find((i) => i.serviceId === serviceId);
  useEffect(() => {
    setSlots(null); setTime(null);
    if (!serviceId || !proId || !date) return;
    api(`/admin/packages/${id}/slots?${new URLSearchParams({ serviceId, proId, date })}`).then((r) => setSlots(r.slots)).catch((e) => toast(e.message));
  }, [serviceId, proId, date]);
  const pickService = (sid) => { setServiceId(sid); const it = d.items.find((i) => i.serviceId === sid); setProId(it?.experts.length === 1 ? it.experts[0].id : null); };
  const save = async () => {
    setSaving(true);
    const ok = await act(() => api(`/admin/packages/${id}/sessions`, { method: 'POST', body: { serviceId, proId, date, start: time } }), 'Session scheduled. The family sees it in the app.');
    setSaving(false);
    if (ok) { state.reload?.(); setTime(null); setSlots(null); setDate(''); }
  };
  const footer = d && item && html`<button class="btn primary" disabled=${!time || saving} onClick=${save}>
    ${saving ? 'Saving…' : time ? `Schedule ${item.name} · ${fmtDate(date, 'short')}, ${fmtTime(time)}` : 'Choose a free time'}</button>`;
  return html`<${Modal} title=${d ? `${d.name} · ${d.customer}` : 'Schedule sessions'} onClose=${onClose} footer=${footer}>
    ${!d ? html`<${Loading} state=${state} />` : html`
      <p class="muted" style="margin-top:0">${d.left} of ${d.total} sessions left to schedule · valid until ${fmtDate(d.validUntil)}${d.phone ? ` · ${d.phone}` : ''}</p>
      <div class="pkg-items">${d.items.map((i) => html`<button class=${`pkg-item ${serviceId === i.serviceId ? 'on' : ''}`} disabled=${i.scheduled >= i.sessions} onClick=${() => pickService(i.serviceId)}>
        <span class="strong">${i.name}</span><span class="small muted">${i.scheduled} of ${i.sessions} scheduled · ${i.duration} min</span></button>`)}</div>
      ${item && html`<div class="fgrid" style="margin-top:14px">
        <label class="f">Expert<select class="input" value=${proId ?? ''} onChange=${(e) => setProId(e.target.value || null)}>
          <option value="">Choose an expert</option>${item.experts.map((x) => html`<option value=${x.id}>${x.name}</option>`)}</select></label>
        <label class="f">Date<input class="input" type="date" min=${d.now.date} max=${d.validUntil} value=${date} onInput=${(e) => setDate(e.target.value)} /></label>
      </div>`}
      ${item && item.experts.length === 0 && html`<div class="error-box">No active expert offers ${item.name}. Add one in the Experts tab first.</div>`}
      ${slots && html`<div class="slot-grid" style="margin-top:12px">${slots.map((x) => html`<button class=${`btn sm ${time === x.time ? 'primary' : ''}`} disabled=${!x.available} title=${x.reason ?? ''} onClick=${() => setTime(x.time)}>${fmtTime(x.time)}</button>`)}
        ${slots.length === 0 && html`<span class="muted small">No working hours on this day.</span>`}</div>`}
      ${d.sessions.length > 0 && html`<h3 style="margin:18px 0 6px;font-size:14px">Scheduled</h3>
        <ul class="small" style="margin:0;padding-left:18px">${d.sessions.map((x) => html`<li>${fmtDate(x.date, 'short')} · ${fmtTimeRange(x.start, x.end)} · ${x.title} with ${x.pro}</li>`)}</ul>`}`}
  <//>`;
}

// Every nurse for a cover or replacement, grouped: free on every day, free on some days only,
// and not available (with why). Nurses work anywhere in Bengaluru.
function CandidateRow({ x, total, partialOk, onAssign, label }) {
  const full = x.freeDates.length === total;
  const can = full || (partialOk && x.freeDates.length > 0);
  const note = full ? 'Free on every day'
    : x.freeDates.length ? `Free on ${fmtDateRuns(x.freeDates)} only · ${x.why}` : x.why;
  return html`<div class="cand">
    <${Avatar} person=${x} size=${40} />
    <div class="grow"><div class="strong">${x.name} <span class="muted small" style="font-weight:400">· ${x.experience} yrs</span></div>
      <div class=${`small ${can ? 'muted' : ''}`} style=${can ? '' : 'color:var(--bad)'}>${note}</div></div>
    ${can && html`<button class=${`btn sm ${x.available ? 'primary' : ''}`} onClick=${() => onAssign(x)}>${full ? label : `Send for ${x.freeDates.length} day${x.freeDates.length > 1 ? 's' : ''}`}</button>`}
  </div>`;
}

// Only the best group is listed: nurses free on every day; if none, those free on some days; if none, the rest.
function CandidateList({ list, total, partialOk, onAssign, label }) {
  const someoneFree = list.some((x) => x.freeDates.length > 0), allDays = list.some((x) => x.available);
  const groups = [
    ['Free on every day', list.filter((x) => x.available)],
    ['Free on some days only', allDays ? [] : list.filter((x) => x.freeDates.length > 0 && x.freeDates.length < total)],
    ['Not available', someoneFree ? [] : list.filter((x) => x.freeDates.length === 0)],
  ].filter(([, l]) => l.length);
  return html`${groups.map(([title, l]) => html`<h3 style="margin:14px 0 2px">${title} <span class="muted small">(${l.length})</span></h3>
    ${l.map((x) => html`<${CandidateRow} x=${x} total=${total} partialOk=${partialOk} onAssign=${onAssign} label=${label} key=${x.id} />`)}`)}`;
}

// One booking whose nurse is absent: the best backup first, every other nurse one click away.
function CoverItem({ item: c, onDone, inDay }) {
  const [all, setAll] = useState(false);
  const best = c.candidates[0]?.freeDates.length ? c.candidates[0] : null;
  // The full list shows one group only (see CandidateList), so the link counts that group.
  const free = c.candidates.filter((x) => x.available).length;
  const shown = free || c.candidates.filter((x) => x.freeDates.length).length || c.candidates.length;
  const assign = async (x) => {
    if (!await askSend(`Send ${x.name} as backup for ${c.customerName} on ${fmtDateRuns(x.freeDates)}? ${x.name} and the family are told.`)) return;
    if (await act(() => api('/admin/cover', { method: 'POST', body: { bookingId: c.bookingId, nurseId: c.nurseId, dates: x.freeDates, toNurseId: x.id } }),
      `${x.name} assigned for ${fmtDateRuns(x.freeDates)}. Family told in the app.`)) { setAll(false); onDone?.(); }
  };
  // Cancel the absence (or leave): the nurse is back on these days and no backup is needed.
  const what = c.kind === 'absence' ? 'absence' : 'leave';
  // The leave ids come with the cover item; if not (an older server), look up this nurse's leaves on these days.
  const leaveIds = async () => c.leaveIds?.length ? c.leaveIds : (await api('/admin/pros')).leaves
    .filter((l) => l.proId === c.nurseId && c.dates.some((d) => d >= String(l.from).slice(0, 10) && d <= String(l.to).slice(0, 10))).map((l) => l.id);
  const cancel = async () => {
    const reason = await askReason(`Cancel ${c.nurseName}'s ${what}? ${c.nurseName} goes back to the booked days and no backup nurse is sent.`, `Cancel ${what}`);
    if (reason && await act(async () => {
      const ids = await leaveIds();
      if (!ids.length) throw new Error(`No ${what} found for ${c.nurseName} on these days.`);
      await Promise.all(ids.map((id) => api(`/admin/leaves/${id}`, { method: 'DELETE', body: { reason } })));
    }, `${c.nurseName}'s ${what} was cancelled.`)) onDone?.();
  };
  return html`<div class="act">
    ${!inDay && html`<div class="strong">${c.nurseName} ${c.kind === 'absence' ? 'absent' : 'on leave'} · ${fmtDateRuns(c.dates)}</div>`}
    <dl class="day-info">
      <dt>Family</dt><dd>${c.customerName}</dd>
      ${c.area && html`<dt>Area</dt><dd>${c.area}</dd>`}
      <dt>Timing</dt><dd>${cap(c.shiftType)} shift, ${fmtTimeRange(c.start, c.end)}</dd>
      ${c.reason && !/^(absent|leave)$/i.test(c.reason.trim()) && html`<dt>Reason</dt><dd>${c.reason}</dd>`}
    </dl>
    ${c.alerted ? html`<div class="small" style="color:var(--bad);margin-top:4px">Auto-assign found no free nurse. ${c.nurseName} and the care team were sent a message.</div>`
      : html`<div class="small muted" style="margin-top:4px"><${Icon} name="clock" size=${13} /> ${c.autoInSec > 0 ? `If no one is chosen, a backup is assigned automatically at ${new Date(Date.now() + c.autoInSec * 1000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}.` : 'Assigning a backup automatically…'}</div>`}
    ${best ? html`<${CandidateRow} x=${best} total=${c.dates.length} partialOk onAssign=${assign} label="Send backup nurse" />`
      : html`<div class="alert bad" style="margin-top:8px">No nurse is free on these days. Add the days at the end of the plan instead.</div>
        <button class="btn sm primary" style="margin-top:8px" onClick=${async () => { if (await addExtraDays(c)) onDone?.(); }}><${Icon} name="calendar-plus" size=${15} />${extraLabel(c)}</button>`}
    <div class="row wrap" style="margin-top:6px;justify-content:space-between">
      <button class="link small" onClick=${() => setAll(true)}>See all ${shown}${free ? ' free' : ''} nurse${shown === 1 ? '' : 's'}</button>
      ${html`<button class="btn sm danger" onClick=${cancel}><${Icon} name="x" size=${15} />Cancel ${what}</button>`}
    </div>
    ${all && html`<${Modal} title=${`Backup for ${c.customerName} · ${fmtDateRuns(c.dates)}`} onClose=${() => setAll(false)}>
      <p class="muted" style="margin:0">${cap(c.shiftType)} shift ${fmtTimeRange(c.start, c.end)}${c.area ? ` in ${c.area}` : ''} · replacing ${c.nurseName}</p>
      <${CandidateList} list=${c.candidates} total=${c.dates.length} partialOk onAssign=${assign} label="Send" />
    <//>`}
  </div>`;
}

// Families asking for a different nurse. A card of its own, shown only while a request is open.
function Replacements({ list }) {
  const [open, setOpen] = useState(null);
  if (!list?.length) return null;
  return html`<section class="card ov-card" aria-labelledby="rr-h">
    <div class="card-h ov-card-h act-h"><span class="ov-cat"><${Icon} name="refresh-cw" size=${18} /></span><h2 id="rr-h">Nurse replacement requests</h2><span class="chip warn rr-count">${list.length}</span></div>
    <div class="table-wrap"><table class="ov-table">
      <thead><tr><th>Nurse</th><th>Customer</th><th>Area</th><th>Reason</th><th>Required by</th><th>Action</th></tr></thead>
      <tbody>${list.map((r) => html`<tr key=${r.id}>
        <td><div class="strong">${r.nurse}</div><div class="small muted">Current nurse</div></td>
        <td><div class="strong">${r.customer}</div></td>
        <td>${r.area || '—'}</td>
        <td><div class="strong small">${r.reason}</div>${r.details && html`<div class="small muted">${r.details}</div>`}</td>
        <td>${r.when === 'date' ? html`<span class="strong">${fmtDate(r.from, 'short')}</span>` : html`<span class="chip warn">ASAP</span>`}</td>
        <td><button class="btn sm pill" onClick=${() => setOpen(r)}>Review</button></td>
      </tr>`)}</tbody></table></div>
    ${open && html`<${ReplaceModal} request=${open} onClose=${() => setOpen(null)} />`}
  </section>`;
}

function ReplaceModal({ request: r, onClose }) {
  const state = useData(`/admin/replacements/${r.id}/candidates`);
  const d = state.data;
  const assign = async (x) => { if (!await askSend(`Send ${x.name} to ${r.customer} instead of ${r.nurse}?`)) return; if (await act(() => api(`/admin/replacements/${r.id}/resolve`, { method: 'POST', body: { toNurseId: x.id } }), `${x.name} assigned. Family notified.`)) onClose(); };
  const keep = async () => { if (!await ask(`Keep ${r.nurse} for ${r.customer}? The replacement request is closed and the family is told ${r.nurse} stays.`, 'Keep nurse')) return; if (await act(() => api(`/admin/replacements/${r.id}/close`, { method: 'POST' }), 'Request closed. Family notified.')) onClose(); };
  return html`<${Modal} title=${`Replacement request · ${r.customer}`} onClose=${onClose}
    footer=${html`<span class="grow small muted">Keeping ${r.nurse} closes the request and tells the family.</span><button class="btn" onClick=${keep}>Close (keep nurse)</button>`}>
    <dl class="rr-facts">
      <dt>Current nurse</dt><dd>${r.nurse}</dd>
      <dt>Reason</dt><dd>${r.reason}${r.details ? html`<div class="muted">“${r.details}”</div>` : ''}</dd>
      <dt>New nurse needed</dt><dd>${r.when === 'date' ? `From ${fmtDate(r.from, 'long')}` : 'As soon as possible'}</dd>
      ${d?.dates.length > 0 && html`<dt>Dates</dt><dd>${d.dates.length === 1 ? fmtDate(d.dates[0], 'full') : `${fmtDate(d.dates[0], 'full')} – ${fmtDate(d.dates.at(-1), 'full')}`}</dd>`}
      <dt>Request</dt><dd class="muted">${r.id}${r.createdAt ? ` · sent ${fmtDate(r.createdAt, 'short')}` : ''}</dd>
    </dl>
    <h3 style="margin:16px 0 0">Choose a new nurse</h3>
    ${!d ? html`<${Loading} state=${state} />` : d.dates.length === 0 ? html`<div class="empty">No upcoming shifts left with ${r.nurse}.</div>` : html`
      <${CandidateList} list=${d.candidates} total=${d.dates.length} onAssign=${assign} label="Assign" />`}
  <//>`;
}

// Our own yes/no box instead of the browser's confirm(). The text up to the first "?" is the heading.
function ask(text, ok) { return new Promise((resolve) => (bus.ask ? bus.ask({ text, ok, resolve }) : resolve(confirm(text)))); }
// Asks before sending a nurse to a family: Send or Cancel, in the blue (not a warning).
function askSend(text) { return new Promise((resolve) => (bus.ask ? bus.ask({ text, ok: 'Send', no: 'Cancel', send: true, resolve }) : resolve(confirm(text)))); }
// The same box with a reason to write: answers the reason, or false when the admin goes back.
function askReason(text, ok) { return new Promise((resolve) => (bus.ask ? bus.ask({ text, ok, resolve, reason: true }) : resolve(prompt(text)?.trim() || false))); }
function AskBox({ q, onDone }) {
  const i = q.text.indexOf('?') + 1;
  const title = i ? q.text.slice(0, i) : q.text, body = i ? q.text.slice(i).trim() : '';
  const [why, setWhy] = useState('');
  const done = (v) => { q.resolve(v && q.reason ? why.trim() : v); onDone(); };
  return html`<div class="scrim center ask" onClick=${(e) => e.target === e.currentTarget && done(false)}>
    <div class="modal ask-box" role="alertdialog" aria-modal="true" aria-label=${title}>
      <div class=${`ask-i ${q.send ? 'send' : ''}`}><${Icon} name=${q.send ? 'user-check' : 'triangle-alert'} size=${22} /></div>
      <h2>${title}</h2>
      ${body && html`<p>${body}</p>`}
      ${q.reason && html`<label class="f ask-why">Reason<textarea class="input" rows="2" maxlength="120" placeholder="Why is it removed? The nurse sees this." ref=${(t) => t && !t.dataset.f && (t.dataset.f = 1, t.focus())}
        value=${why} onInput=${(e) => setWhy(e.target.value)}></textarea></label>`}
      <div class="ask-f"><button class="btn" onClick=${() => done(false)}>${q.no || 'Go back'}</button>
        <button class=${`btn ${q.send ? 'primary' : 'danger-solid'}`} ref=${(b) => !q.reason && b?.focus()} disabled=${q.reason && why.trim().length < 3} onClick=${() => done(true)}>${q.ok || title.split(' ')[0]}</button></div>
    </div>
  </div>`;
}

function Modal({ title, onClose, children, footer, drawer, wide, xl }) {
  useEffect(() => { const f = (e) => e.key === 'Escape' && onClose(); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);
  return html`<div class=${`scrim ${drawer ? '' : 'center'}`} onClick=${(e) => e.target === e.currentTarget && onClose()}>
    <div class=${drawer ? 'drawer' : `modal${wide ? ' wide' : ''}${xl ? ' xl' : ''}`} role="dialog" aria-modal="true" aria-label=${title}>
      <div class="drawer-h"><h2 class="grow">${title}</h2><button class="icon-btn" aria-label="Close" onClick=${onClose}><${Icon} name="x" size=${16} /></button></div>
      <div class="drawer-b">${children}</div>
      ${footer && html`<div class="drawer-f">${footer}</div>`}
    </div>
  </div>`;
}

// =================================================================================================
// Nurse availability board
const CELL_LABEL = { free: 'Free', off: 'Weekly off', leave: 'Leave', absent: 'Absent', inactive: 'Inactive', booked: 'Booked', cover: 'Backup', needs_cover: 'Needs cover' };

// Half a month: the 1st to the 15th, or the 16th to the month's last day. half(date) -> { from, to, days }.
const half = (date) => {
  const ym = date.slice(0, 7);
  const last = addDays(`${addDays(`${ym}-28`, 4).slice(0, 7)}-01`, -1); // the month's last day
  return Number(date.slice(8)) <= 15 ? { from: `${ym}-01`, to: `${ym}-15`, days: 15 } : { from: `${ym}-16`, to: last, days: Number(last.slice(8)) - 15 };
};

function NurseBoard() {
  // Opens on the half month with today in it (the server's date); null follows the real date.
  const [picked, setFrom] = useState(null);
  const today = useToday();
  const h = (picked ?? today) ? half(picked ?? today) : null;
  const state = useData(h ? `/admin/board?from=${h.from}&days=${h.days}` : null);
  const [cell, setCell] = useState(null);
  const [rated, setRated] = useState(null); // { nurse, r }: a visit's rating, open in the pop-up
  const ratings = useData('/admin/ratings').data ?? [];
  const ratingOf = (n, date, c) => c.bookingId && ratings.find((r) => r.nurseId === n.id && r.bookingId === c.bookingId && r.date === date);
  const d = state.data;
  return html`
    <div class="toolbar">
      <button class="icon-btn" aria-label="Previous half month" disabled=${!h} onClick=${() => setFrom(addDays(h.from, -1))}><${Icon} name="chevron-left" size=${16} /></button>
      <label class="date-pick"><span class="sr">Go to a month</span><input class="input" type="month" value=${h?.from.slice(0, 7) ?? ''} onChange=${(e) => e.target.value && setFrom(`${e.target.value}-01`)} /></label>
      <button class="icon-btn" aria-label="Next half month" disabled=${!h} onClick=${() => setFrom(addDays(h.to, 1))}><${Icon} name="chevron-right" size=${16} /></button>
      ${h && html`<span class="strong">${fmtDate(h.from, 'short')} – ${fmtDate(h.to, 'short')} ${h.to.slice(0, 4)}</span>`}
      <div class="board-legend" style="margin-left:auto">
        <span><i style="background:var(--b-booked)"></i>Booked</span><span><i style="background:var(--b-done)"></i>Completed</span><span><i style="background:var(--b-past)"></i>Not assigned (past)</span>
        <span><i style="background:var(--b-cover)"></i>Backup</span><span><i style="background:var(--bad)"></i>Needs cover</span>
        <span><i style="background:var(--b-leave)"></i>Leave</span><span><i style="background:var(--b-absent)"></i>Absent</span>
      </div>
    </div>
    ${!d ? html`<${Loading} state=${state} />` : html`<div class="card table-wrap">
      <table class="board">
        <thead><tr><th class="who">Nurse</th>${d.dates.map((x) => html`<th class=${`d ${x === d.now.date ? 'today' : ''}`}><span class="wd">${DAYS[dow(x)]}</span>${fmtDate(x, 'short')}</th>`)}</tr></thead>
        <tbody>${d.rows.map((r) => html`<tr>
          <td class="who"><div class="row"><${Avatar} person=${r.nurse} size=${32} /><div class="strong">${r.nurse.name}</div></div></td>
          ${r.cells.map((c, i) => { const got = ratingOf(r.nurse, d.dates[i], c); return got
            // A visit the family rated: their first name and stars; opens the rating.
            ? html`<td><button class=${`cell ${c.status} done rated`} onClick=${() => { markRatingSeen(got); setRated({ nurse: r.nurse, r: got }); }}
                aria-label=${`${r.nurse.name}, ${fmtDate(d.dates[i])}: ${c.customer} rated ${got.stars} out of 5. Show the rating`}>
                ${c.customer.split(' ')[0]}<span class=${`sub cell-stars ${got.stars < LOW_STARS ? 'low' : ''}`}><${StarIcon} on size=${11} />${got.stars}</span></button></td>`
            // A day before today with no visit assigned shows purple.
            : html`<td><button class=${`cell ${c.status}${c.done ? ' done' : ''}${c.status === 'free' && d.dates[i] < d.now.date ? ' past' : ''}`} onClick=${() => setCell({ nurse: r.nurse, date: d.dates[i], c,
            backups: d.rows.flatMap((o) => o.cells[i].coverFor === r.nurse.name ? [{ name: o.nurse.name, ...o.cells[i] }] : []) })}
            aria-label=${`${r.nurse.name}, ${fmtDate(d.dates[i])}: ${c.done ? 'Completed' : CELL_LABEL[c.status]}${c.customer ? `, ${c.customer}` : ''}`}>
            ${c.customer ? html`${c.customer.split(' ')[0]}<span class="sub">${c.done ? 'Done' : c.status === 'needs_cover' ? 'Needs cover' : c.status === 'cover' ? 'Backup' : cap(c.shiftType)}</span>` : CELL_LABEL[c.status]}
          </button></td>`; })}
        </tr>`)}</tbody>
      </table>
    </div>`}
    ${cell && html`<${DayPanel} cell=${cell} onClose=${() => setCell(null)} />`}
    ${rated && html`<${VisitRatingModal} ...${rated} onClose=${() => setRated(null)} />`}`;
}

function DayPanel({ cell: { nurse, date, c, backups = [] }, onClose }) {
  const today = useToday();
  const [to, setTo] = useState(date);
  const [reason, setReason] = useState('');
  const [cover, setCover] = useState(null);
  const [looked, setLooked] = useState(c.status !== 'needs_cover');
  // A day that needs cover opens straight on its backup card (send a backup, or cancel the absence).
  useEffect(() => {
    if (c.status !== 'needs_cover') return;
    api('/admin/cover').then((all) => setCover(all.filter((x) => x.nurseId === nurse.id && x.dates.includes(date))), (e) => toast(e.message)).finally(() => setLooked(true));
  }, []);
  const [busy, setBusy] = useState(false); // one click only: a second would mark the absence (and message the nurse) twice
  const markAbsent = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const out = await api(`/admin/pros/${nurse.id}/leave`, { method: 'POST', body: { from: date, to, reason: reason || 'Absent', kind: 'absence' } });
      refreshAll();
      if (out.cover.length) setCover(out.cover); else { toast(`${nurse.name} marked absent. No bookings affected.`); onClose(); }
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    const reason = await askReason(`Remove this ${c.status === 'absent' ? 'absence' : 'leave'}? ${nurse.name} will show as working on these days again.`, 'Remove');
    if (!reason) return;
    if (await act(() => api(`/admin/leaves/${c.leaveId}`, { method: 'DELETE', body: { reason } }), 'Removed. The nurse is available again.')) onClose();
  };
  return html`<${Modal} title=${`${nurse.name} · ${fmtDate(date, 'long')}`} onClose=${onClose}>
    ${cover?.length ? html`<div class="alert" style="margin-bottom:8px"><${Icon} name="triangle-alert" /><div>${nurse.name} is away but still booked. Send a backup nurse:</div></div>
      ${cover.map((x) => html`<${CoverItem} item=${x} key=${x.bookingId} onDone=${onClose} inDay />`)}`
    : !looked ? html`<div class="empty">Loading…</div>`
    : html`<div class="stack">
      ${!['booked', 'absent', 'leave'].includes(c.status) && html`<div class="row"><span class=${`cell ${c.status}`} style="width:auto;height:auto;padding:4px 10px;margin:0">${CELL_LABEL[c.status]}</span>
        ${c.reason && html`<span class="muted">${c.reason}</span>`}</div>`}
      ${c.customer && html`<dl class="day-info">
        <dt>Family</dt><dd>${c.customer}</dd>
        ${c.area && html`<dt>Area</dt><dd>${c.area}</dd>`}
        ${c.start && html`<dt>Timing</dt><dd>${fmtTimeRange(c.start, c.end)}</dd>`}
      </dl>`}
      ${c.coverFor && html`<p class="muted" style="margin:0">Backup for ${c.coverFor}.</p>`}
      ${(c.status === 'absent' || c.status === 'leave') && html`<dl class="day-info">
        ${c.reason && !/^(absent|leave)$/i.test(c.reason.trim()) && html`<dt>Reason</dt><dd>${c.reason}</dd>`}
        ${backups.length ? backups.map((b) => html`<dt>Backup nurse</dt><dd>${b.name}</dd>
          ${b.customer && html`<dt>Family</dt><dd>${b.customer}</dd>`}
          ${b.area && html`<dt>Area</dt><dd>${b.area}</dd>`}
          ${b.start && html`<dt>Timing</dt><dd>${fmtTimeRange(b.start, b.end)}</dd>`}`)
          : html`<dt>Backup</dt><dd class="muted" style="font-weight:400">Not needed: no family booked this day</dd>`}
      </dl>`}
      ${c.status === 'needs_cover' && html`<p style="margin:0">This nurse is away but still booked. Choose a backup nurse on the Overview page, or use <b>Auto-assign all</b>. If no one is chosen within 30 minutes of marking the absence, a backup is assigned automatically.</p>`}
      ${(c.status === 'leave' || c.status === 'absent') && html`<button class="btn danger" onClick=${remove}><${Icon} name="trash-2" size=${16} />Remove this ${c.status === 'absent' ? 'absence' : 'leave'}</button>`}
      ${['free', 'booked', 'cover', 'off'].includes(c.status) && today && date >= today && html`<fieldset style="margin:0"><legend>Mark absent</legend>
        <div class="fgrid">
          <label class="f">From<input class="input" type="date" value=${date} disabled /></label>
          <label class="f">To<input class="input" type="date" min=${date} value=${to} onInput=${(e) => setTo(e.target.value || date)} /></label>
          <label class="f full">Reason<input class="input" placeholder="e.g. Unwell, family emergency" value=${reason} onInput=${(e) => setReason(e.target.value)} /></label>
        </div>
        <button class="btn primary" style="margin-top:12px" disabled=${busy} onClick=${markAbsent}><${Icon} name="user-x" size=${16} />${busy ? 'Saving…' : 'Mark absent and find backup'}</button>
      </fieldset>`}
    </div>`}
  <//>`;
}

// =================================================================================================
// Experts: the month calendar. (#/expert-bookings is an old link and opens it too.)
const Experts = ExpertCalendar;

// Services, packages and offers on one page. #/packages and #/offers open their tab.
function Catalog({ path }) {
  const [tab, setTab] = useState(path.slice(1));
  useEffect(() => { if (['/services', '/packages', '/offers'].includes(path)) setTab(path.slice(1)); }, [path]);
  return html`
    <div class="seg page-tabs" role="tablist" aria-label="Services, packages and offers">${[['services', 'Services', 'stethoscope'], ['packages', 'Packages', 'package'], ['offers', 'Offers', 'badge-percent']].map(([k, l, i]) =>
      html`<button role="tab" aria-selected=${tab === k} class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}><${Icon} name=${i} size=${15} />${l}</button>`)}</div>
    ${tab === 'packages' ? html`<${PackagesPage} />` : tab === 'offers' ? html`<${OffersPage} />` : html`<${ServicesPage} />`}`;
}

// Expert calendar: one month, one row per expert, each day as its open and booked counts. Pick a day to see its times
// below: a booked time opens the session (move, cancel, call), an open time books it for a family or keeps it free.
// Filter by service.
function ExpertCalendar() {
  const [picked, setFrom] = useState(null); // first day of the month shown; null: this month
  const [svc, setSvc] = useState('');
  const [sel, setSel] = useState(null); // { id: expert id, i: day index }
  const [half, setHalf] = useState(null); // 1: days 1-15, 2: days 16-end; null: the half with today
  const today = useToday();
  const from = picked ?? (today ? `${today.slice(0, 7)}-01` : '');
  const monthDays = from ? new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0)).getUTCDate() : 0;
  const shift = (k) => { const dt = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1 + k, 1)); return dt.toISOString().slice(0, 10); };
  const state = useData(from ? `/admin/experts/calendar?days=${monthDays}&from=${from}` : null);
  const d = state.data;
  // The month shows in two halves, so every day fits without scrolling.
  const h = half ?? (today && from.startsWith(today.slice(0, 7)) && Number(today.slice(8)) > 15 ? 2 : 1);
  const idx = d ? d.dates.map((_, i) => i).filter((i) => (h === 1 ? i < 15 : i >= 15)) : [];
  const rows = d ? d.rows.filter((r) => !svc || r.expert.services.includes(svc)) : [];
  const n = (day, st) => (day.slots ?? []).filter((x) => x.status === st).length;
  const cur = rows.find((r) => r.expert.id === sel?.id) ?? rows[0];
  const ci = cur ? (sel?.id === cur.expert.id && idx.includes(sel.i) ? sel.i : idx.includes(d.dates.indexOf(d.now.date)) ? d.dates.indexOf(d.now.date) : idx[0]) : 0;
  const day = cur?.days[ci];
  const date = d?.dates[ci];
  const week = (x) => { setFrom(x && today?.startsWith(x.slice(0, 7)) ? null : x); setSel(null); setHalf(null); };
  const unleave = async () => {
    const reason = await askReason(`Remove ${cur.expert.name}'s leave on ${fmtDate(date, 'short')}? If the leave covers more days, all of it is removed.`, 'Remove leave');
    if (reason) act(() => api(`/admin/leaves/${day.leaveId}`, { method: 'DELETE', body: { reason } }), 'Leave removed.');
  };
  const STATE = { free: ['ok', 'Available'], booked: ['bk', 'Booked'], blocked: ['bl', 'Kept free'], busy: ['bl', 'Busy in their Google Calendar'], past: ['past', 'Past'] };
  return html`
    <div class="toolbar">
      <div class="month-nav">
        <button class="round-btn" aria-label="Previous month" disabled=${!from} onClick=${() => week(shift(-1))}><${Icon} name="chevron-left" size=${18} /></button>
        <label class="month-box">
          <span>${from && monthName(from.slice(0, 7))}</span><${Icon} name="calendar" size=${16} />
          <input type="month" aria-label="Choose month" value=${from.slice(0, 7)} onClick=${(e) => e.target.showPicker?.()} onChange=${(e) => e.target.value && week(`${e.target.value}-01`)} />
        </label>
        <button class="round-btn" aria-label="Next month" disabled=${!from} onClick=${() => week(shift(1))}><${Icon} name="chevron-right" size=${18} /></button>
      </div>
      <div class="seg" role="tablist" aria-label="Days" style="margin-left:12px">${[[1, '1 – 15'], [2, `16 – ${monthDays}`]].map(([k, l]) =>
        html`<button role="tab" aria-selected=${h === k} class=${h === k ? 'on' : ''} onClick=${() => setHalf(k)}>${l}</button>`)}</div>
      <div class="board-legend" style="margin-left:16px"><span><i style="background:var(--ok-bg);border:1px solid #BFE0C9"></i>Open</span><span><i style="background:var(--lavender)"></i>Booked</span><span><i style="background:var(--info-bg)"></i>Past</span><span><i style="background:var(--warn-bg)"></i>Off / leave</span></div>
      <select class="input" style="width:auto;min-width:220px;margin-left:auto" aria-label="Service" value=${svc} onChange=${(e) => { setSvc(e.target.value); setSel(null); }}>
        <option value="">All services</option>${(d?.services ?? []).map((s) => html`<option value=${s.id}>${s.name}</option>`)}</select>
    </div>
    ${!d ? html`<${Loading} state=${state} />` : html`<div class="card">
      <div class="table-wrap"><table class="xcal">
        <thead><tr><th class="who">Expert</th>${idx.map((i) => d.dates[i]).map((x) => html`<th class=${`${x === d.now.date ? 'today' : ''} ${dow(x) === 0 ? 'sun' : ''}`}><span class="wd">${DAYS[dow(x)].slice(0, 2)}</span><span class="dn">${Number(x.slice(8))}</span></th>`)}</tr></thead>
        <tbody>${rows.map((r) => html`<tr>
          <td class="who"><div class="strong">${r.expert.name}</div><div class="small muted">${r.expert.designation}</div></td>
          ${idx.map((i) => { const x = r.days[i], on = cur?.expert.id === r.expert.id && ci === i; return html`<td>
            <button class=${`xday ${x.status} ${d.dates[i] < d.now.date && x.status === 'work' ? 'gone' : ''} ${d.dates[i] >= d.now.date && x.status === 'work' && !n(x, 'free') ? 'full' : ''} ${on ? 'on' : ''}`} aria-pressed=${on} onClick=${() => setSel({ id: r.expert.id, i })}>
              ${x.status !== 'work' ? (x.status === 'leave' ? 'Leave' : 'Off')
                : d.dates[i] < d.now.date ? (n(x, 'booked') ? html`<span class="xb" title=${`${n(x, 'booked')} sessions held`}>${n(x, 'booked')}✓</span>` : '–')
                : !n(x, 'free') ? html`<span class="xf" title="No open times left">Full</span>${n(x, 'booked') > 0 && html`<span class="xb">${n(x, 'booked')} bk</span>`}`
                : html`<span class="xo" title=${`${n(x, 'free')} open`}>${n(x, 'free')}</span>${n(x, 'booked') > 0 && html`<span class="xb" title=${`${n(x, 'booked')} booked`}>${n(x, 'booked')} bk</span>`}`}
            </button></td>`; })}
        </tr>`)}
        ${rows.length === 0 && html`<tr><td colspan="8" class="empty">No expert offers this service.</td></tr>`}</tbody></table></div>
      ${cur && day && html`<div class="xpanel">
        <div class="xpanel-h"><div><h2>${cur.expert.name} · ${fmtDate(date, 'long')}</h2><div class="muted">${cur.expert.designation}</div></div>
          ${day.status === 'leave' && day.leaveId && html`<button class="btn sm danger" style="margin-left:auto" onClick=${unleave}>Remove leave</button>`}</div>
        ${day.status === 'off' ? html`<div class="muted">Weekly off. The expert sets their working days on the experts dashboard (My times).</div>`
          : day.status === 'leave' ? html`<div class="muted">On leave${day.reason && day.reason !== 'Leave' ? `: ${day.reason}` : ''}. No family can book this day.</div>`
          : html`<h3 class="xslots-h">Time slots</h3><div class="xslots">${day.slots.map((x) => html`<div class=${`xslot ${STATE[x.status][0]}`}>
              <span class="xt">${fmtTime(x.time)}</span><span class="xs">${x.status === 'booked' ? x.customer ?? 'Booked' : STATE[x.status][1]}</span>
              ${x.status === 'booked' && html`<span class="xs muted">${x.title}</span>`}</div>`)}</div>`}
      </div>`}
    </div>`}`;
}

const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// =================================================================================================
// Nurses: ID, name, phone, email, experience; add a nurse, edit one (click the row) or delete one.
function Nurses() {
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const [rated, setRated] = useState(null); // { nurse, list, when }: the ratings open in the pop-up
  const state = useData('/admin/pros');
  const ratings = useData('/admin/ratings').data ?? [];
  const d = state.data;
  const all = (d?.pros ?? []).filter((p) => p.role === 'nurse');
  const rows = all.filter((p) => matches([p.staffId, p.name, p.phone, p.email], q));
  const period = useRatePeriod();
  const ratingsOf = (p) => ratings.filter((r) => r.nurseId === p.id && period.has(r));
  const remove = async (p) => {
    if (!await ask(`Delete ${p.name}? Families' past bookings keep ${p.name}'s name. This cannot be undone.`)) return;
    try { await api(`/admin/pros/${p.id}`, { method: 'DELETE' }); toast(`${p.name} was deleted.`); refreshAll(); }
    catch (e) { toast(e.message); }
  };
  return html`
    <div class="toolbar">
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search</span><input placeholder="Search ID, name, phone, email" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
      ${d && html`<span class="muted small">${all.length} nurse${all.length === 1 ? '' : 's'}</span>`}
      <div class="ov-filter-bar" style="margin:0 0 0 auto">${period.filter}</div>
      <button class="btn primary" onClick=${() => setEdit({ role: 'nurse' })}><${Icon} name="user-plus" size=${16} />Add nurse</button>
    </div>
    ${!d ? html`<${Loading} state=${state} />` : html`<div class="card table-wrap"><table>
      <thead><tr><th>ID</th><th>Name</th><th>Rating</th><th>Phone number</th><th>Email</th><th>Experience</th><th></th></tr></thead>
      <tbody>${rows.map((p) => html`<tr class="click" onClick=${() => setEdit(p)} tabindex="0" onKeyDown=${(e) => e.key === 'Enter' && setEdit(p)}>
        <td class="small strong">${p.staffId || html`<span class="muted" style="font-weight:400">Not set</span>`}</td>
        <td><div class="row"><${Avatar} person=${p} size=${32} /><span class="strong">${p.name}</span>${!p.active && html`<span class="chip">Inactive</span>`}</div></td>
        <td>${(() => { const list = ratingsOf(p), low = list.filter((r) => r.stars < LOW_STARS).length; return list.length
          ? html`<button class="rating-btn" aria-label=${`${p.name}: ${avgStars(list)} out of 5 from ${list.length} rating${list.length === 1 ? '' : 's'} ${period.when}. Show them`} onClick=${(e) => { e.stopPropagation(); setRated({ nurse: p, list, when: period.when }); }}>
              <${StarIcon} on /><b>${avgStars(list)}</b><span class="muted">(${list.length})</span>${low ? html`<span class="chip bad">${low} under 4</span>` : ''}</button>`
          : html`<span class="small muted">No ratings</span>`; })()}</td>
        <td class="small">${p.phone || '—'}</td><td class="small">${p.email || '—'}</td>
        <td>${p.experience} yr${p.experience === 1 ? '' : 's'}</td>
        <td><button class="btn sm danger" onClick=${(e) => { e.stopPropagation(); remove(p); }}><${Icon} name="trash-2" size=${15} />Delete</button></td>
      </tr>`)}
      ${rows.length === 0 && html`<tr><td colspan="7" class="empty">${all.length ? 'No nurse matches your search.' : 'No nurses yet. Add one.'}</td></tr>`}</tbody></table></div>`}
    ${rated && html`<${NurseRatings} ...${rated} onClose=${() => setRated(null)} />`}
    ${edit && html`<${ProForm} pro=${edit} leaves=${d?.leaves ?? []} services=${d?.services ?? []} catalog=${d?.consultation ?? {}} onClose=${() => setEdit(null)} />`}`;
}

// ---------- Visit feedback (families rate a nurse visit when she checks out: the first of a plan, every 3rd and the last: src/ui/rating.js) ----------
// Ratings the admin opened on the board: they no longer count on the Nurse availability tab.
const rateKey = (r) => `${r.bookingId}|${r.date}`;
const seenRatings = () => { try { return new Set(JSON.parse(localStorage.getItem('cw-ratings-opened') ?? '[]')); } catch { return new Set(); } };
const markRatingSeen = (r) => { const s = seenRatings(); s.add(rateKey(r)); localStorage.setItem('cw-ratings-opened', JSON.stringify([...s].slice(-500))); dispatchEvent(new Event('cw-rating-seen')); };
const LOW_STARS = 4; // a rating under this is counted on the Nurse availability tab and marked in red
const avgStars = (list) => (list.reduce((t, r) => t + r.stars, 0) / list.length).toFixed(1);
const STAR_PATH = 'M12 2.8l2.8 5.7 6.3.9-4.55 4.43 1.07 6.27L12 17.1l-5.62 2.96 1.07-6.27L2.9 9.4l6.3-.9z';
const StarIcon = ({ on, size = 16 }) => html`<svg class=${`star ${on ? 'on' : ''}`} width=${size} height=${size} viewBox="0 0 24 24" aria-hidden="true"><path d=${STAR_PATH} /></svg>`;
const StarRow = ({ n }) => html`<span class="star-row" role="img" aria-label=${`${n} out of 5 stars`}>${[1, 2, 3, 4, 5].map((i) => html`<${StarIcon} on=${i <= n} />`)}</span>`;
// What the family picked, as a chip; "Other" shows the words they typed.
const Picked = ({ choice, reason }) => (choice
  ? html`<div class="rate-chips"><span class=${`chip ${choice === 'satisfied' ? 'ok' : 'warn'}`}>${(NURSE_TOPICS.find(([k]) => k === choice) ?? [choice, choice])[1]}</span></div>
    ${reason && html`<p class="rate-reason">“${reason}”</p>`}`
  : html`<div class="small muted">Nothing picked</div>`);

// All ratings one nurse got, newest first: her stars and what she could do better.
function NurseRatings({ nurse, list, when, onClose }) {
  const count = (n) => list.filter((r) => r.stars === n).length;
  return html`<${Modal} wide title=${`${nurse.name}: ratings, ${when}`} onClose=${onClose}>
    <div class="rate-sum">
      <div class="rate-avg"><b>${avgStars(list)}</b><${StarRow} n=${Math.round(avgStars(list))} /><span class="small muted">${list.length} rating${list.length === 1 ? '' : 's'}</span></div>
      <div class="rate-bars">${[5, 4, 3, 2, 1].map((n) => html`<div class="rate-bar"><span class="small">${n}</span><${StarIcon} on size=${12} />
        <span class="bar"><i style=${`width:${(count(n) / list.length) * 100}%`}></i></span><span class="small muted num">${count(n)}</span></div>`)}</div>
    </div>
    <div class="stack">${list.map((r) => html`<div class="rate-item">
      <${RateHead} r=${r} date />
      <${Picked} choice=${r.choice} reason=${r.reason} />
    </div>`)}</div>
  <//>`;
}

// The Rating column's period (by the day the family rated). All time by default; a date range picks From and To.
const RATE_PERIODS = [['all', 'All time'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['custom', 'Date range']];
function useRatePeriod() {
  const today = useToday() ?? realNowIST().date;
  const [per, setPer] = useState('all');
  const [range, setRange] = useState(null);
  const cu = range ?? { from: `${today.slice(0, 7)}-01`, to: today };
  const [from, to] = per === 'all' ? ['', '9999'] : rpPeriod(per === 'today' ? 'day' : per, today, cu);
  const when = { all: 'all time', today: 'today', week: 'this week', month: 'this month', year: 'this year' }[per] ?? (from === to ? fmtDate(from, 'short') : `${fmtDate(from, 'short')} – ${fmtDate(to, 'short')}`);
  const setC = (key) => (e) => e.target.value && setRange((x) => { const y = { ...(x ?? cu), [key]: e.target.value }; if (y.from > y.to) key === 'from' ? (y.to = y.from) : (y.from = y.to); return y; });
  const filter = html`${per === 'custom' && html`<input class="input ov-date" type="date" aria-label="From" value=${cu.from} onInput=${setC('from')} />
      <span class="muted">to</span><input class="input ov-date" type="date" aria-label="To" value=${cu.to} min=${cu.from} onInput=${setC('to')} />`}
    <label class="ov-filter"><span class="small muted">Rating</span>
      <span class="ov-select"><select value=${per} onChange=${(e) => setPer(e.target.value)}>
        ${RATE_PERIODS.map(([val, t]) => html`<option value=${val}>${t}</option>`)}
      </select><${Icon} name="chevron-down" size=${14} /></span></label>`;
  return { when, filter, has: (r) => r.ratedOn >= from && r.ratedOn <= to };
}

// One visit's rating, from the availability board: the family's stars, what they picked and their words.
// A rated visit, one fact a line: the family, their area, (the date,) the shift and its hours; the stars on the right.
function RateHead({ r, date }) {
  const lines = [date && fmtDate(r.date, 'long'), r.area, r.shift === 'night' ? 'Night shift' : r.shift === 'day' ? 'Day shift' : '', r.start && r.end ? fmtTimeRange(r.start, r.end) : ''].filter(Boolean);
  return html`<div class="rate-item-h"><div><div class="strong">${r.family}</div>${lines.map((t) => html`<div class="small muted">${t}</div>`)}</div><${StarRow} n=${r.stars} /></div>`;
}

function VisitRatingModal({ nurse, r, onClose }) {
  return html`<${Modal} title=${`${nurse.name} · ${fmtDate(r.date, 'long')}`} onClose=${onClose}>
    <div class="rate-item">
      <${RateHead} r=${r} />
      <${Picked} choice=${r.choice} reason=${r.reason} />
    </div>
  <//>`;
}

// Experts (consultants and care coordinators): ID, name, phone, email; add an expert, edit one (click the row) or delete one.
function ExpertsList() {
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const state = useData('/admin/pros');
  const xd = useData('/admin/experts-dashboard').data; // who is blocked from the experts dashboard
  const d = state.data;
  const all = (d?.pros ?? []).filter((p) => p.role !== 'nurse');
  // The experts dashboard (the experts' own site): every active expert with an email can sign in, unless blocked here.
  const setAccess = async (p, enabled) => {
    if (!enabled && !await ask(`Block ${p.name} from the experts dashboard? They are signed out at once and cannot sign in until you unblock them.`, 'Block')) return;
    try { await api('/admin/experts-dashboard/access', { method: 'POST', body: { proId: p.id, enabled } }); toast(enabled ? `${p.name} can sign in again.` : `${p.name} is blocked and signed out.`); refreshAll(); }
    catch (e) { toast(e.message); }
  };
  const signIn = (p) => {
    if (!xd?.ready) return html`<span class="muted">—</span>`;
    if (xd.blocked.includes(p.id)) return html`<div class="row"><span class="chip bad">Blocked</span><button class="btn sm" onClick=${(e) => { e.stopPropagation(); setAccess(p, true); }}>Unblock</button></div>`;
    if (!p.active || !p.email) return html`<span class="small muted">${p.active ? 'No email' : 'Inactive'}</span>`;
    return html`<div class="row"><span class="chip ok">Can sign in</span><button class="btn sm" onClick=${(e) => { e.stopPropagation(); setAccess(p, false); }}>Block</button></div>`;
  };
  const svcName = Object.fromEntries((d?.services ?? []).map((s) => [s.id, s.name]));
  const rows = all.filter((p) => matches([p.name, p.designation, p.phone, p.email], q));
  const remove = async (p) => {
    if (!await ask(`Delete ${p.name}? Families' past bookings keep ${p.name}'s name. This cannot be undone.`)) return;
    try {
      const out = await api(`/admin/pros/${p.id}`, { method: 'DELETE' });
      toast(`${p.name} was deleted.${out.noExpert?.length ? ` No expert now offers ${out.noExpert.join(', ')}: add one so families can book it.` : ''}`);
      refreshAll();
    } catch (e) { toast(e.message); }
  };
  return html`
    <div class="toolbar">
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search</span><input placeholder="Search name, phone, email" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
      ${d && html`<span class="muted small">${all.length} expert${all.length === 1 ? '' : 's'}</span>`}
      <button class="btn primary" style="margin-left:auto" onClick=${() => setEdit({ role: 'consultant' })}><${Icon} name="user-plus" size=${16} />Add expert</button>
    </div>
    ${!d ? html`<${Loading} state=${state} />` : html`<div class="card table-wrap"><table>
      <thead><tr><th>Name</th><th>Services</th><th>Phone number</th><th>Email</th><th>Experience</th><th>Experts dashboard</th><th></th></tr></thead>
      <tbody>${rows.map((p) => html`<tr class="click" onClick=${() => setEdit(p)} tabindex="0" onKeyDown=${(e) => e.key === 'Enter' && setEdit(p)}>
        <td><div class="row"><${Avatar} person=${p} size=${32} /><div><div class="strong">${p.name}${!p.active && html` <span class="chip">Inactive</span>`}</div><div class="small muted">${p.designation}</div></div></div></td>
        <td class="small">${(() => { const names = (p.services ?? []).map((id) => svcName[id]).filter(Boolean); return names.length ? names.map((n) => html`<div>${n}</div>`) : html`<span class="muted">None</span>`; })()}</td>
        <td class="small">${p.phone || '—'}</td><td class="small">${p.email || '—'}</td>
        <td>${p.experience} yr${p.experience === 1 ? '' : 's'}</td>
        <td>${signIn(p)}</td>
        <td><button class="btn sm danger" onClick=${(e) => { e.stopPropagation(); remove(p); }}><${Icon} name="trash-2" size=${15} />Delete</button></td>
      </tr>`)}
      ${rows.length === 0 && html`<tr><td colspan="7" class="empty">${all.length ? 'No expert matches your search.' : 'No experts yet. Add one.'}</td></tr>`}</tbody></table></div>`}
    ${edit && html`<${ProForm} pro=${edit} leaves=${d?.leaves ?? []} services=${d?.services ?? []} catalog=${d?.consultation ?? {}} onClose=${() => setEdit(null)} />`}`;
}

// ---------- Expert changes: sessions experts moved, cancelled or added on the experts dashboard ----------
// The experts dashboard changes the app's sessions but does not tell the family or change Cal.com: do that, then Mark done.
const CHANGE_WHAT = { change: 'Moved or changed', cancel: 'Cancelled', add: 'Added' };
const slotText = (x) => (x ? `${fmtDate(x.date, 'short')}, ${fmtTimeRange(x.start, x.end)}` : '—');
function ExpertChanges() {
  const state = useData('/admin/experts-dashboard');
  const d = state.data;
  if (!d) return html`<${Loading} state=${state} />`;
  if (!d.ready) return html`<div class="card empty">The experts dashboard is not set up on this server yet.</div>`;
  const done = async (x) => {
    try { await api('/admin/experts-dashboard/changes/done', { method: 'POST', body: { id: x.id } }); toast('Marked done.'); refreshAll(); } catch (e) { toast(e.message); }
  };
  const open = d.changes.filter((x) => x.status === 'open'); const closed = d.changes.filter((x) => x.status !== 'open');
  const when = (ms) => new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  const table = (rows, isOpen) => html`<div class="card table-wrap"><table>
    <thead><tr><th>When</th><th>Expert</th><th>What</th><th>Session</th><th>Was</th><th>Now</th><th></th></tr></thead>
    <tbody>${rows.map((x) => html`<tr>
      <td class="small">${when(x.at)}</td><td>${x.expert}</td><td class="small">${CHANGE_WHAT[x.action] ?? x.action}</td>
      <td><div class="strong">${x.title}</div><div class="small muted">${x.client || `${x.people} ${x.people === 1 ? 'person' : 'people'}`}${x.kind === 'group' ? ' · group class' : ''}</div></td>
      <td class="small">${slotText(x.before)}</td>
      <td class="small">${x.action === 'cancel' ? html`<span class="chip bad">Cancelled</span>` : slotText(x.after)}${x.before && x.after && x.before.meetUrl !== x.after.meetUrl ? html`<div class="muted">New link: ${x.after.meetUrl || 'none'}</div>` : ''}</td>
      <td>${isOpen ? html`<button class="btn sm" onClick=${() => done(x)}>Mark done</button>` : html`<span class="chip ok">Done</span>`}</td></tr>`)}</tbody></table></div>`;
  return html`<p class="hint" style="margin:0 0 12px">Sessions experts moved, cancelled or added on the experts dashboard. Tell the family (and change Cal.com if needed), then Mark done.</p>
    ${open.length ? table(open, true) : html`<div class="card empty">Nothing waiting.</div>`}
    ${closed.length > 0 && html`<h2 class="section-title" style="margin:20px 0 10px">Done in the last 30 days</h2>${table(closed, false)}`}`;
}

// ---------- Services: the built-in ones and the ones the care team adds ----------
function ServicesPage() {
  const state = useData('/admin/services');
  const [edit, setEdit] = useState(null);
  const [stage, setStage] = useState(''); // '' | 'pregnancy' | 'postpartum'
  const d = state.data;
  if (!d) return html`<${Loading} state=${state} />`;
  const forStage = (s) => !stage || (stage === 'pregnancy' ? !!s.pregnancy : !!s.postpartum?.length);
  // Each option on its own row: sessions and length on the left, price on the right.
  const prices = (s) => (s.options.length ? html`<div class="prices">${s.options.map((o) => html`<div>
    <span>${o.sessions > 1 ? `${o.sessions} sessions · ${o.duration} min each` : `1 session · ${o.duration} min`}</span><b class="num">${rupees(o.price)}</b></div>`)}</div>` : '—');
  const lines = (l) => (l.length ? l.map((x) => html`<div>${x}</div>`) : '—'); // one item per line
  const removed = d.services.filter((s) => s.removed && forStage(s));
  return html`
    <div class="toolbar">
      <div class="seg" role="tablist" aria-label="Who can book">${[['', 'All'], ['pregnancy', 'Pregnancy'], ['postpartum', 'Postpartum']].map(([k, label]) => html`<button role="tab" class=${stage === k ? 'on' : ''} aria-selected=${stage === k} onClick=${() => setStage(k)}>${label}</button>`)}</div>
      <button class="btn primary" style="margin-left:auto" onClick=${() => setEdit({})}><${Icon} name="calendar-plus" size=${16} />Add service</button>
    </div>
    <div class="card table-wrap"><table>
      <thead><tr><th>Service</th><th>Service prices</th><th>Experts</th><th>Delete</th></tr></thead>
      <tbody>${d.services.filter((s) => !s.removed && forStage(s)).map((s) => {
        const experts = d.experts.filter((p) => p.services.includes(s.id)).map((p) => p.name);
        return html`<tr class="click" tabindex="0" onClick=${() => setEdit(s)} onKeyDown=${(e) => e.key === 'Enter' && setEdit(s)}>
          <td><div class="strong">${s.name}</div></td>
          <td>${prices(s)}</td>
          <td class="small lines">${experts.length ? lines(experts) : html`<span class="chip warn">No expert yet</span>`}</td>
          <td><button class="btn sm danger" title="Delete" aria-label=${`Remove ${s.name}`} onClick=${(e) => { e.stopPropagation(); removeService(s, d.packaged); }}><${Icon} name="trash-2" size=${15} /></button></td>
        </tr>`;
      })}</tbody></table></div>
    ${removed.length > 0 && html`<h3 style="margin:22px 0 10px;font-size:15px">Removed services</h3>
      <div class="card table-wrap"><table>
        <thead><tr><th>Service</th><th>Service prices</th><th>Restore</th></tr></thead>
        <tbody>${removed.map((s) => html`<tr>
          <td><div class="strong">${s.name}</div><div class="small muted">Families cannot book it on its own</div></td>
          <td>${prices(s)}</td>
          <td><button class="btn sm" aria-label=${`Restore ${s.name}`} onClick=${() => restoreService(s)}><${Icon} name="refresh-cw" size=${15} />Restore</button></td>
        </tr>`)}</tbody></table></div>`}
    ${edit && html`<${ServiceForm} svc=${edit} all=${d.services} babyAges=${d.babyAges} onClose=${() => setEdit(null)} />`}`;
}

// Restoring a removed service: families can book it on its own again, with its experts and prices as before.
async function restoreService(s) {
  try { await api(`/admin/services/${s.id}/restore`, { method: 'POST' }); toast(`${s.name} restored. Families can book it again.`); refreshAll(); } catch (e) { toast(e.message); }
}

// Removing a service hides it from families (it can no longer be booked on its own). Nothing is deleted: past
// bookings keep it, experts keep it ticked, and packages that include it still have it.
async function removeService(s, packaged) {
  const inPackages = packaged.includes(s.id) ? ' Packages that include it still have it.' : '';
  if (!await ask(`Remove "${s.name}"? Families can no longer book it on its own.${inPackages} Bookings already made stay.`)) return;
  try { await api(`/admin/services/${s.id}`, { method: 'DELETE' }); toast(`${s.name} removed.`); refreshAll(); } catch (e) { toast(e.message); }
}
// Same rule as the server: names that differ only in capitals, spaces or punctuation are the same name.
const nameKey = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const takenBy = (all, name, id) => nameKey(name) && all.find((s) => s.id !== id && (nameKey(s.name) === nameKey(name) || nameKey(s.short) === nameKey(name)));

function ServiceForm({ svc, all, babyAges, onClose }) {
  const isNew = !svc.id;
  const builtIn = !isNew && !svc.custom; // its names, booking options and class times change; who can book it stays
  const [f, setF] = useState(() => ({
    name: svc.name ?? '', short: svc.short ?? '', about: svc.about ?? '', active: svc.active ?? true,
    preg: !!svc.pregnancy, from: svc.pregnancy?.[0] ?? 1, to: svc.pregnancy?.[1] ?? 9, postpartum: svc.postpartum ?? [],
    options: (svc.options ?? [{ label: 'Single session', sessions: 1, duration: 45, price: '' }]).map((o) => ({ ...o })),
    isGroup: !!svc.group || svc.classTimes === 'required', days: svc.group?.days ?? [1], start: svc.group?.start ?? '11:00', start2: svc.group?.times?.[1]?.start ?? '',
    minutes: svc.group ? toMin(svc.group.end) - toMin(svc.group.start) : 45,
  }));
  const toggleDay = (d) => setF((x) => ({ ...x, days: x.days.includes(d) ? x.days.filter((y) => y !== d) : [...x.days, d] }));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const setOpt = (i, k, v) => setF((x) => ({ ...x, options: x.options.map((o, j) => (j === i ? { ...o, [k]: v } : o)) }));
  const toggleAge = (a) => setF((x) => ({ ...x, postpartum: x.postpartum.includes(a) ? x.postpartum.filter((y) => y !== a) : [...x.postpartum, a] }));
  const save = async () => {
    setBusy(true); setErr(null);
    const group = f.isGroup ? { days: f.days, start: f.start, start2: f.start2, minutes: Number(f.minutes) } : null;
    const body = builtIn ? { name: f.name, short: f.short, about: f.about, options: f.options, ...(svc.classTimes && { group }) } : { name: f.name, short: f.short, about: f.about, active: f.active, postpartum: f.postpartum,
      pregnancy: f.preg ? [Number(f.from), Number(f.to)] : null, options: f.options,
      group };
    try {
      if (isNew) await api('/admin/services', { method: 'POST', body }); else await api(`/admin/services/${svc.id}`, { method: 'PUT', body });
      toast(isNew ? `${f.name} added. Now tick it on the experts who offer it.` : 'Saved. The app updates within a few seconds.');
      refreshAll(); onClose();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const months = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const fixedLen = f.isGroup && !builtIn; // an added group class: every option is the class's length
  const dupName = takenBy(all, f.name, svc.id);
  return html`<${Modal} wide title=${isNew ? 'Add service' : `Edit ${svc.name}`} onClose=${onClose}
    footer=${html`${err && html`<div class="alert bad grow" role="alert" style="padding:8px 12px">${err}</div>`}<button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy || !!dupName} onClick=${save}>${busy ? 'Saving…' : isNew ? 'Add service' : 'Save changes'}</button>`}>
    <fieldset><legend>Service</legend><div class="fgrid">
      <label class="f full">Name<input class="input" value=${f.name} maxlength="60" aria-invalid=${!!dupName} onInput=${set('name')} placeholder="e.g. Baby Sleep Coaching" />
        ${dupName && html`<span class="field-err" role="alert">There is already a service called ${dupName.name}.</span>`}</label>
      ${!isNew && !builtIn && html`<div class="full"><label class=${`check ${f.active ? 'on' : ''}`}><input type="checkbox" checked=${f.active} onChange=${set('active')} />Active (families can book it)</label></div>`}
    </div></fieldset>
    ${builtIn && svc.classTimes && html`<fieldset><legend>${Object.keys(svc.daysByCount ?? {}).length ? 'Class times' : 'Class days and time'}</legend><div class="stack">
      ${svc.id === 'garbha-samskar' && html`<p class="hint" style="margin:0">A teacher with a Cal.com link: families book at the times in her Cal.com (weekly from the first class), not at this time.</p>`}
      ${svc.classTimes === 'optional'
        ? html`<label class=${`check ${f.isGroup ? 'on' : ''}`} style="align-self:flex-start"><input type="checkbox" checked=${f.isGroup} onChange=${set('isGroup')} />Group class at a fixed time</label>`
        : ''}
      ${f.isGroup ? html`
        ${Object.keys(svc.daysByCount ?? {}).length
          ? html`<p class="hint" style="margin:0">The days follow how many classes the family buys: ${Object.entries(svc.daysByCount).map(([n, d]) => `${n} class${n === '1' ? '' : 'es'} on ${d.map((i) => DAYS[i]).join(', ')}`).join('; ')}.</p>`
          : html`<div class="checks">${DAYS.map((name, i) => html`<label class=${`check ${f.days.includes(i) ? 'on' : ''}`}><input type="checkbox" checked=${f.days.includes(i)} onChange=${() => toggleDay(i)} />${name}</label>`)}</div>`}
        <div class="fgrid"><label class="f">Start time<input class="input" type="time" value=${f.start} onInput=${set('start')} /></label>
          <label class="f">Second start time (optional)<input class="input" type="time" value=${f.start2} onInput=${set('start2')} /></label>
          <label class="f">Class length (minutes)<input class="input" type="number" min="15" max="180" step="5" value=${f.minutes} onInput=${set('minutes')} /></label></div>`
        : ''}
    </div></fieldset>`}
    ${!builtIn && html`
    <fieldset><legend>Who can book it</legend><div class="stack">
      <div class="row wrap"><label class=${`check ${f.preg ? 'on' : ''}`}><input type="checkbox" checked=${f.preg} onChange=${set('preg')} />During pregnancy</label>
        ${f.preg && html`<span class="small">from month</span><select class="input" style="width:76px" value=${f.from} onChange=${set('from')}>${months.map((m) => html`<option value=${m}>${m}</option>`)}</select>
          <span class="small">to</span><select class="input" style="width:76px" value=${f.to} onChange=${set('to')}>${months.map((m) => html`<option value=${m}>${m}</option>`)}</select>`}</div>
      <div><div class="f" style="margin-bottom:6px">After birth: baby's age</div><div class="checks">
        ${babyAges.map((a) => html`<label class=${`check ${f.postpartum.includes(a.id) ? 'on' : ''}`}><input type="checkbox" checked=${f.postpartum.includes(a.id)} onChange=${() => toggleAge(a.id)} />${a.label}</label>`)}</div></div>
    </div></fieldset>
    <fieldset><legend>Group sessions</legend><div class="stack">
      <label class=${`check ${f.isGroup ? 'on' : ''}`} style="align-self:flex-start"><input type="checkbox" checked=${f.isGroup} onChange=${set('isGroup')} />Yes, this is a group class at a fixed time</label>
      ${f.isGroup ? html`
        <div class="checks">${DAYS.map((name, i) => html`<label class=${`check ${f.days.includes(i) ? 'on' : ''}`}><input type="checkbox" checked=${f.days.includes(i)} onChange=${() => toggleDay(i)} />${name}</label>`)}</div>
        <div class="fgrid"><label class="f">Start time<input class="input" type="time" value=${f.start} onInput=${set('start')} /></label>
          <label class="f">Second start time (optional)<input class="input" type="time" value=${f.start2} onInput=${set('start2')} /></label>
          <label class="f">Class length (minutes)<input class="input" type="number" min="15" max="180" step="5" value=${f.minutes} onInput=${set('minutes')} /></label></div>`
        : ''}
    </div></fieldset>`}
    <fieldset><legend>Booking options</legend>
      ${!isNew && html`<p class="hint" style="margin:0 0 10px">Families see these in the app as soon as you save. Experts on the standard price move to the new price; an expert with a price of her own keeps it (change it on the expert).${Object.keys(svc.daysByCount ?? {}).length ? ` Only ${Object.keys(svc.daysByCount).join(', ').replace(/, ([^,]*)$/, ' and $1')} classes have days of their own; any other number runs on every class day.` : ''}</p>`}
      <div class="opt-h small muted"><span>Option name</span><span>Sessions</span><span>Minutes</span><span>Price (₹)</span><span></span></div>
      ${f.options.map((o, i) => html`<div class="opt-row">
        <input class="input" aria-label="Option name" value=${o.label} maxlength="40" onInput=${(e) => setOpt(i, 'label', e.target.value)} placeholder="e.g. 1-to-1 session" />
        <input class="input" aria-label="Sessions" type="number" min="1" max="30" value=${o.sessions} onInput=${(e) => setOpt(i, 'sessions', e.target.value)} />
        <input class="input" aria-label="Minutes per session" type="number" min="15" max="180" step="5" value=${fixedLen ? f.minutes : o.duration} disabled=${fixedLen} title=${fixedLen ? 'Same as the class length' : ''} onInput=${(e) => setOpt(i, 'duration', e.target.value)} />
        <input class="input" aria-label="Price in rupees" type="number" min="1" value=${o.price} onInput=${(e) => setOpt(i, 'price', e.target.value)} />
        <button class="btn sm" title="Remove option" aria-label="Remove option" disabled=${f.options.length === 1} onClick=${() => setF((x) => ({ ...x, options: x.options.filter((_, j) => j !== i) }))}><${Icon} name="trash-2" size=${15} /></button>
      </div>`)}
      ${f.options.length < 8 && html`<button class="btn sm" style="margin-top:8px" onClick=${() => setF((x) => ({ ...x, options: [...x.options, { label: '', sessions: 1, duration: x.options[0]?.duration ?? 45, price: '' }] }))}>+ Add option</button>`}
    </fieldset>
  <//>`;
}

// --- Packages: nursing care and pregnancy care. Change names and prices, take one off sale, or add a new one. ---
// Packages are never deleted (past bookings keep them). Bookings already made keep the price they paid.
const perDay = (price, days) => (price && days ? `${rupees(Math.round(price / days))}/day` : '');
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
// Price of n sessions of a service inside a pregnancy package (same rule as the app and the server).
const pregPrice = (prices, id, n) => (prices[id]?.each ? n * prices[id].each : prices[id]?.[String(n)] ?? null);

function PackagesPage() {
  const state = useData('/admin/package-list');
  const [tab, setTab] = useState('nursing');
  const [edit, setEdit] = useState(null);
  const [pricesOpen, setPricesOpen] = useState(false);
  const d = state.data;
  if (!d) return html`<${Loading} state=${state} />`;
  const svc = Object.fromEntries(d.services.map((s) => [s.id, s.name]));
  const delBtn = (p) => html`<button class="btn sm danger" title="Delete" aria-label=${`Delete ${p.name}`} onClick=${(e) => { e.stopPropagation(); deletePackage(p); }}><${Icon} name="trash-2" size=${15} /></button>`;
  const status = (p) => (p.enabled ? html`<span class="chip ok">On sale</span>` : html`<span class="chip">Off sale</span>`);
  return html`
    <div class="toolbar">
      <div class="seg" role="tablist">${[['nursing', 'Nursing care'], ['pregnancy', 'Pregnancy care']].map(([k, l]) =>
        html`<button role="tab" aria-selected=${tab === k} class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${l}</button>`)}</div>
      ${tab === 'pregnancy' && html`<button class="btn" style="margin-left:auto" onClick=${() => setPricesOpen(true)}><${Icon} name="indian-rupee" size=${16} />Session prices</button>`}
      <button class="btn primary" style=${tab === 'nursing' ? 'margin-left:auto' : ''} onClick=${() => setEdit({ kind: tab })}><${Icon} name="plus" size=${16} />Add package</button>
    </div>
    ${tab === 'nursing' ? html`<div class="card table-wrap"><table>
      <thead><tr><th>Package</th><th class="num">Service days</th><th style="text-align:right">Day shift</th><th style="text-align:right">Night shift</th><th>Comes with</th><th>Status</th><th><span class="sr">Delete</span></th></tr></thead>
      <tbody>${d.nursing.map((p) => html`<tr class="click" tabindex="0" onClick=${() => setEdit({ kind: 'nursing', ...p })} onKeyDown=${(e) => e.key === 'Enter' && setEdit({ kind: 'nursing', ...p })}>
        <td><div class="strong">${p.name}${p.badge && html` <span class="chip lav">${p.badge}</span>`}</div><div class="small muted">${p.withExpert ? 'Nurse + Expert' : 'Nurse only'}</div></td>
        <td class="num">${p.serviceDays}</td>
        <td style="text-align:right">${!p.shiftTypes.includes('day') ? html`<span class="small muted">Not offered</span>` : html`<div class="strong">${rupees(p.price)}</div><div class="small muted">${perDay(p.price, p.serviceDays)}</div>`}</td>
        <td style="text-align:right">${!p.shiftTypes.includes('night') ? html`<span class="small muted">Not offered</span>` : p.nightPrice ? html`<div class="strong">${rupees(p.nightPrice)}</div><div class="small muted">${perDay(p.nightPrice, p.serviceDays).replace('day', 'night')}</div>` : html`<span class="small muted">Same as day</span>`}</td>
        <td class="small">${(p.includes ?? []).join(', ') || '—'}</td>
        <td>${status(p)}</td>
        <td>${delBtn(p)}</td>
      </tr>`)}</tbody></table></div>`
    : html`<div class="card table-wrap"><table>
      <thead><tr><th>Package</th><th>Months</th><th>Includes</th><th style="text-align:right">Price (as suggested)</th><th>Status</th><th><span class="sr">Delete</span></th></tr></thead>
      <tbody>${d.pregnancy.map((p) => html`<tr class="click" tabindex="0" onClick=${() => setEdit({ kind: 'pregnancy', ...p })} onKeyDown=${(e) => e.key === 'Enter' && setEdit({ kind: 'pregnancy', ...p })}>
        <td><div class="strong">${p.name}</div></td>
        <td class="small">${p.months[0] === p.months[1] ? `Month ${p.months[0]}` : `Months ${p.months[0]}–${p.months[1]}`}</td>
        <td class="small">${p.includes.map((i) => `${i.sessions} × ${svc[i.serviceId] ?? i.serviceId}`).join(', ')}</td>
        <td class="strong" style="text-align:right">${p.from != null ? rupees(p.from) : '—'}</td>
        <td>${status(p)}</td>
        <td>${delBtn(p)}</td>
      </tr>`)}</tbody></table></div>
      `}
    ${edit?.kind === 'nursing' && html`<${NursingPackageForm} pkg=${edit} d=${d} onClose=${() => setEdit(null)} />`}
    ${edit?.kind === 'pregnancy' && html`<${PregnancyPackageForm} pkg=${edit} d=${d} onClose=${() => setEdit(null)} />`}
    ${pricesOpen && html`<${PregnancyPricesForm} d=${d} onClose=${() => setPricesOpen(false)} />`}`;
}

// Deleting a package: families can no longer book it; bookings already made with it keep it.
async function deletePackage(p) {
  if (!await ask(`Delete "${p.name}"? Families can no longer book it. Bookings already made with it stay. This cannot be undone.`)) return;
  try { await api(`/admin/package-list/${p.id}`, { method: 'DELETE' }); toast(`${p.name} deleted.`); refreshAll(); } catch (e) { toast(e.message); }
}

// Saves a package (new or changed) and closes the form; the error stays in the form.
function usePackageSave(isNew, id, onClose) {
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async (body, done) => {
    setBusy(true); setErr(null);
    try {
      if (isNew) await api('/admin/package-list', { method: 'POST', body }); else await api(`/admin/package-list/${id}`, { method: 'PUT', body });
      toast(done); refreshAll(); onClose();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return { err, busy, save };
}
const formFooter = (s, onClose, label) => html`${s.err && html`<div class="alert bad grow" role="alert" style="padding:8px 12px">${s.err}</div>`}<button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${s.busy} onClick=${label[1]}>${s.busy ? 'Saving…' : label[0]}</button>`;

// How a package looks in the family app, built from the form as it is now (same layout as the app's card).
function PreviewBox({ children }) {
  return html`<fieldset class="pv"><legend><${Icon} name="smartphone" size=${15} /> Preview in the app</legend><div class="pv-screen">${children}</div></fieldset>`;
}
function NursingPreview({ f }) {
  const offered = f.shifts === 'both' ? ['day', 'night'] : [f.shifts];
  const [picked, setShift] = useState('day');
  const shift = offered.includes(picked) ? picked : offered[0];
  const days = Number(f.serviceDays) || 0;
  const price = shift === 'night' && Number(f.nightPrice) ? Number(f.nightPrice) : Number(f.price);
  const name = f.withExpert ? f.name.replace(/\s*\+\s*Expert$/, '') : f.name;
  const includes = f.withExpert ? f.includes.split('\n').map((x) => x.trim()).filter(Boolean) : [];
  const swaps = f.swapLabels ?? [];
  return html`<${PreviewBox}>
    <div class="pv-seg">${[['day', 'Day', 'sun'], ['night', 'Night', 'moon']].filter(([k]) => offered.includes(k)).map(([k, l, i]) =>
      html`<button class=${shift === k ? 'on' : ''} onClick=${() => setShift(k)}><${Icon} name=${i} size=${15} /> ${l}</button>`)}</div>
    <div class="pv-card">
      <div class="pv-row"><span class="pv-name">${name || 'Package name'}</span>${f.badge && html`<span class="pv-badge"><${Icon} name="thumbs-up" size=${12} /> ${f.badge}</span>`}</div>
      <div class="pv-row"><span class="pv-sub">${f.withExpert ? '' : 'Trained newborn nurse at home'}</span>
        <span><b class="pv-price">${price && days ? rupees(Math.round(price / days)) : '₹—'}</b><span class="pv-sub"> / ${shift === 'night' ? 'night' : 'day'}</span></span></div>
      <div class="pv-line"></div>
      <div class="pv-list"><span><${Icon} name=${shift === 'night' ? 'moon' : 'sun'} size=${15} />${shift === 'night' ? '9 hrs/night' : '8 hrs/day'}</span>
        ${includes.map((x) => html`<span class="pv-inc"><${Icon} name=${/yoga/i.test(x) ? 'flower-2' : /night/i.test(x) ? 'moon-star' : 'video'} size=${15} />${x}</span>`)}</div>
      ${swaps.length > 0 && html`<div class="pv-sub row" style="gap:6px"><${Icon} name="repeat" size=${13} /> Swap the ${f.swapWhat} for ${swaps.join(', or ')}</div>`}
    </div>
    ${!f.enabled && ''}
  <//>`;
}
function PregnancyPreview({ f, d, counts }) {
  const name = (id) => d.services.find((s) => s.id === id)?.name ?? id;
  const [picks, setPicks] = useState({});
  useEffect(() => setPicks({}), [JSON.stringify(f.includes)]); // the form changed the suggested sessions
  const pick = (i) => picks[i.serviceId] ?? Number(i.sessions);
  const rows = f.includes.map((i) => ({ i, n: pick(i), price: pregPrice(d.prices, i.serviceId, pick(i)) }));
  const total = rows.every((r) => r.price != null) ? rows.reduce((a, r) => a + r.price, 0) : null;
  const sessions = rows.reduce((a, r) => a + r.n, 0);
  return html`<${PreviewBox}>
    <div class="pv-name" style="margin-bottom:8px">${f.name || 'Package name'}</div>
    <div class="pv-card">
      <div class="pv-sub strong" style="text-align:center">Choose your sessions</div>
      ${rows.map(({ i, n, price }) => html`<div class="pv-preg">
        <div class="pv-row"><span class="strong small">${name(i.serviceId)}</span><span class="pv-sub">${price != null ? rupees(price) : 'No price'}</span></div>
        <div class="pv-opts">${counts(i.serviceId).map((c) => html`<button class=${c === n ? 'on' : ''} onClick=${() => setPicks((p) => ({ ...p, [i.serviceId]: c }))}>${c}</button>`)}</div>
      </div>`)}
      <div class="pv-line"></div>
      <div class="pv-row"><div><b class="pv-price">${total != null ? rupees(total) : '—'}</b>
        <div class="pv-sub tiny">${sessions} online session${sessions === 1 ? '' : 's'} · use within ${f.validityDays || '—'} days</div></div>
        <span class="pv-btn">Continue</span></div>
    </div>
  <//>`;
}

const SWAP_CHOICES = [['lactation', 'lactation sessions'], ['mental-health', 'mental health sessions'], ['nutrition', 'nutrition sessions'], ['rescue-nights', 'rescue nights'], ['extra-shifts', 'extra shifts (days or nights, like the plan)']];
// What a package's swap can replace: one of the online sessions it comes with (same words as the app).
const SWAP_FROM = [['postnatal-yoga', 'yoga classes', /yoga/i, null], ['lactation', 'lactation sessions', /lactation/i, 'lactation'],
  ['mental-wellness', 'mental wellness sessions', /wellness|mental/i, 'mental-health'], ['nutrition', 'nutrition sessions', /nutrition/i, 'nutrition']];
// The ones this "Comes with" text has (rescue nights are nurse visits, not sessions).
const swapFroms = (includes) => SWAP_FROM.filter(([, , re]) => includes.split('\n').some((x) => !/rescue night/i.test(x) && re.test(x)));
const swapFromLabel = (id) => SWAP_FROM.find(([v]) => v === (id ?? 'postnatal-yoga'))?.[1] ?? 'yoga classes';
const swapLabel = (o) => { const n = Number(o.count) || 0; const w = SWAP_CHOICES.find(([v]) => v === o.type)?.[1].split(' (')[0] ?? ''; return `${n} ${n === 1 ? w.replace(/s$/, '') : w}`; };

function NursingPackageForm({ pkg, d, onClose }) {
  const isNew = !pkg.id;
  // Shift timings: ticked = families can choose it with this package. A timing for every package starts ticked.
  const [tm, setTm] = useState(() => {
    const mine = (type) => d.shiftTimings[type].filter((t) => !t.packages || (!isNew && t.packages.includes(pkg.id))).map((t) => t.id);
    return { day: mine('day'), night: mine('night'), add: [], remove: [] }; // remove: timings deleted for every package
  });
  const [newTime, setNewTime] = useState({ day: { start: '', end: '' }, night: { start: '', end: '' } });
  const shifts0 = !pkg.shiftTypes || pkg.shiftTypes.length > 1 ? 'both' : pkg.shiftTypes[0];
  const [f, setF] = useState({ name: pkg.name ?? '', badge: pkg.badge ?? '', price: shifts0 === 'night' ? '' : pkg.price ?? '', enabled: pkg.enabled ?? true, shifts: shifts0,
    nightPrice: pkg.nightPrice ?? pkg.price ?? '', // no night price of its own: the same as the day price
    serviceDays: pkg.serviceDays ?? 30, withExpert: !!pkg.withExpert, includes: (pkg.includes ?? []).join('\n'), swaps: [], swapFrom: 'postnatal-yoga' });
  // What the swap can replace, and what it gives (not the same sessions it replaces).
  const froms = f.withExpert ? swapFroms(f.includes) : [];
  const from = froms.find(([v]) => v === f.swapFrom) ?? froms[0];
  const choices = SWAP_CHOICES.filter(([v]) => v !== from?.[3]);
  const swaps = from ? f.swaps.filter((o) => choices.some(([v]) => v === o.type)) : [];
  const setSwap = (i, k, v) => setF((x) => ({ ...x, swaps: x.swaps.map((o, j) => (j === i ? { ...o, [k]: v } : o)) }));
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  // The night price follows the day price until it is changed on its own (empty, or the same as the day price).
  const setDayPrice = (e) => { const v = e.target.value; setF((x) => ({ ...x, price: v, ...(x.nightPrice === '' || String(x.nightPrice) === String(x.price) ? { nightPrice: v } : {}) })); };
  const s = usePackageSave(isNew, pkg.id, onClose);
  const go = () => s.save({ kind: 'nursing', ...f, includes: f.includes.split('\n'), yogaSwap: swaps, swapFrom: from?.[0], timings: tm }, isNew ? `${f.name} added. Families can book it now.` : 'Saved. The app updates within a few seconds.');
  const days = Number(f.serviceDays) || 0;
  return html`<${Modal} wide title=${isNew ? 'Add nursing package' : `Edit ${pkg.name}`} onClose=${onClose} footer=${formFooter(s, onClose, [isNew ? 'Add package' : 'Save changes', go])}>
    <${NursingPreview} f=${{ ...f, swapLabels: isNew ? swaps.map(swapLabel) : pkg.yogaSwap?.map((o) => o.label) ?? [], swapWhat: swapFromLabel(isNew ? from?.[0] : pkg.swapFrom) }} />
    <fieldset><legend>Package</legend><div class="fgrid">
      <label class="f">Name<input class="input" value=${f.name} maxlength="60" onInput=${set('name')} placeholder="e.g. 60-Day Care" /></label>
      <label class="f">Badge<input class="input" value=${f.badge} maxlength="24" onInput=${set('badge')} /></label>
      ${isNew ? html`<div class="f full">Type<div class="checks" style="margin-top:6px">${[[false, 'Nurse only'], [true, 'Nurse + Expert']].map(([v, l]) =>
          html`<label class=${`check ${f.withExpert === v ? 'on' : ''}`}><input type="radio" name="pk-type" checked=${f.withExpert === v} onChange=${() => setF((x) => ({ ...x, withExpert: v }))} />${l}</label>`)}</div></div>
        <label class="f">Service days<input class="input" type="number" min="1" max="90" value=${f.serviceDays} onInput=${set('serviceDays')} /></label>`
      : html``}
      ${isNew && f.withExpert && html`<label class="f full">Comes with
        <textarea class="input" rows="4" value=${f.includes} onInput=${set('includes')}></textarea>
       </label>`}
      ${isNew && from && html`<div class="f full">Swap
        <div class="row" style="gap:8px;margin-top:8px"><span class="small">Swap the</span>
          <select class="input" style="width:auto" aria-label="What can be swapped" value=${from[0]} onChange=${(e) => setF((x) => ({ ...x, swapFrom: e.target.value }))}>${froms.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select>
          <span class="small">for one of:</span></div>
        ${swaps.map((o) => { const i = f.swaps.indexOf(o); return html`<div class="row" style="gap:8px;margin-top:8px">
          <input class="input" style="width:80px" type="number" min="1" max="10" aria-label="How many" value=${o.count} onInput=${(e) => setSwap(i, 'count', e.target.value)} />
          <select class="input grow" aria-label="What it gives" value=${o.type} onChange=${(e) => setSwap(i, 'type', e.target.value)}>${choices.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select>
          <button class="btn sm" aria-label="Remove swap option" onClick=${() => setF((x) => ({ ...x, swaps: x.swaps.filter((_, j) => j !== i) }))}><${Icon} name="trash-2" size=${15} /></button>
        </div>`; })}
        ${swaps.length < 3 && html`<button class="btn sm" style="margin-top:8px;align-self:flex-start" onClick=${() => setF((x) => ({ ...x, swaps: [...swaps, { type: choices.find(([v]) => !swaps.some((o) => o.type === v))[0], count: 2 }] }))}>+ Add swap option</button>`}
      </div>`}
      ${!isNew && pkg.yogaSwap?.length > 0 && ''}
    </div></fieldset>
    <fieldset><legend>Shifts and prices</legend><div class="fgrid">
      <div class="f full">Sold for<div class="checks" style="margin-top:6px">${[['both', 'Day and night'], ['day', 'Day only'], ['night', 'Night only']].map(([v, l]) =>
        html`<label class=${`check ${f.shifts === v ? 'on' : ''}`}><input type="radio" name="pk-shifts" checked=${f.shifts === v} onChange=${() => setF((x) => ({ ...x, shifts: v,
          ...(v === 'night' && !x.nightPrice ? { nightPrice: x.price } : {}), ...(v !== 'night' && !x.price ? { price: x.nightPrice } : {}) }))} />${l}</label>`)}</div></div>
      ${f.shifts !== 'night' && html`<label class="f">Day shift price (₹) <span class="hint" style="min-height:15px">${perDay(Number(f.price), days)}</span><input class="input" type="number" min="1" value=${f.price} onInput=${setDayPrice} /></label>`}
      ${f.shifts !== 'day' && html`<label class="f">Night shift price (₹) <span class="hint" style="min-height:15px">${perDay(Number(f.nightPrice), days).replace('day', 'night')}</span><input class="input" type="number" min="1" value=${f.nightPrice} onInput=${set('nightPrice')} /></label>`}
      <div class="full"><label class=${`check ${f.enabled ? 'on' : ''}`}><input type="checkbox" checked=${f.enabled} onChange=${set('enabled')} />On sale (families can book it)</label></div>
    </div></fieldset>
    <${PackageTimings} types=${f.shifts === 'both' ? ['day', 'night'] : [f.shifts]} all=${d.shiftTimings} tm=${tm} setTm=${setTm} newTime=${newTime} setNewTime=${setNewTime} />
  <//>`;
}

// A nursing package's shift timings: tick the ones families can choose with it, or add a new one for it.
function PackageTimings({ types, all, tm, setTm, newTime, setNewTime }) {
  const toggle = (type, id) => setTm((x) => ({ ...x, [type]: x[type].includes(id) ? x[type].filter((v) => v !== id) : [...x[type], id] }));
  const shown = (type) => all[type].filter((t) => !tm.remove.includes(t.id));
  // Deleting a timing takes it away from every package (when the package is saved); booked visits keep their times.
  const del = async (e, type, t) => {
    e.preventDefault(); e.stopPropagation();
    if (!await ask(`Delete ${fmtTimeRange(t.start, t.end)}? Families can no longer choose it with any package. Visits already booked keep their times. It is deleted when you save this package.`, 'Delete')) return;
    setTm((x) => ({ ...x, [type]: x[type].filter((v) => v !== t.id), remove: [...x.remove, t.id] }));
  };
  const hours = (a, b) => { const m = (toMin(b) - toMin(a) + 1440) % 1440; return `${+(m / 60).toFixed(2)} hrs`; };
  const add = (type) => {
    const { start, end } = newTime[type];
    const same = all[type].find((t) => t.start === start && t.end === end);
    if (same) setTm((x) => ({ ...x, [type]: x[type].includes(same.id) ? x[type] : [...x[type], same.id] }));
    else if (!tm.add.some((a) => a.shiftType === type && a.start === start && a.end === end)) setTm((x) => ({ ...x, add: [...x.add, { shiftType: type, start, end }] }));
    setNewTime((x) => ({ ...x, [type]: { start: '', end: '' } }));
  };
  return html`<fieldset><legend>Shift timings</legend>
    <p class="hint" style="margin:-4px 0 10px">Families choose one of the ticked timings when they book this package. Other packages keep their own.</p>
    ${types.map((type) => { const nt = newTime[type]; return html`<div class="f full" style="margin-bottom:14px">
      <span class="row" style="gap:6px"><${Icon} name=${type === 'day' ? 'sun' : 'moon'} size=${15} />${type === 'day' ? 'Day shift timings' : 'Night shift timings'}</span>
      <div class="checks" style="margin-top:8px">
        ${shown(type).map((t) => { const on = tm[type].includes(t.id); return html`<label class=${`check ${on ? 'on' : ''}`}><input type="checkbox" checked=${on} onChange=${() => toggle(type, t.id)} />${fmtTimeRange(t.start, t.end)}<span class="muted" style="font-weight:400">· ${hours(t.start, t.end)}</span>
          <button type="button" class="timing-del" title="Delete this timing" aria-label=${`Delete ${fmtTimeRange(t.start, t.end)}`} disabled=${shown(type).length === 1} onClick=${(e) => del(e, type, t)}><${Icon} name="x" size=${13} /></button></label>`; })}
        ${tm.add.filter((a) => a.shiftType === type).map((a) => html`<label class="check on"><input type="checkbox" checked onChange=${() => setTm((x) => ({ ...x, add: x.add.filter((y) => y !== a) }))} />${fmtTimeRange(a.start, a.end)}<span class="chip lav" style="height:20px">New</span></label>`)}
      </div>
      <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
        <span class="small">Add a ${type} timing</span>
        <input class="input" style="width:130px" type="time" step="900" aria-label=${`New ${type} timing starts`} value=${nt.start} onInput=${(e) => setNewTime((x) => ({ ...x, [type]: { ...x[type], start: e.target.value } }))} />
        <span class="small">to</span>
        <input class="input" style="width:130px" type="time" step="900" aria-label=${`New ${type} timing ends`} value=${nt.end} onInput=${(e) => setNewTime((x) => ({ ...x, [type]: { ...x[type], end: e.target.value } }))} />
        <button class="btn sm" disabled=${!nt.start || !nt.end || nt.start === nt.end} onClick=${() => add(type)}>+ Add</button>
      </div>
    </div>`; })}
  </fieldset>`;
}

function PregnancyPackageForm({ pkg, d, onClose }) {
  const isNew = !pkg.id;
  const [f, setF] = useState({ name: pkg.name ?? '', label: pkg.label ?? '', about: pkg.about ?? '', from: pkg.months?.[0] ?? 3, to: pkg.months?.[1] ?? 3,
    validityDays: pkg.validityDays ?? 30, enabled: pkg.enabled ?? true,
    // a new package starts with one service: the first that has a price
    includes: (pkg.includes ?? [d.services.map((x) => ({ serviceId: x.id, sessions: x.counts?.[0] ?? 1 })).find((i) => pregPrice(d.prices, i.serviceId, i.sessions) != null)].filter(Boolean)).map((i) => ({ ...i })) });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const setInc = (i, k, v) => setF((x) => ({ ...x, includes: x.includes.map((o, j) => (j === i ? { ...o, [k]: v } : o)) }));
  const counts = (id) => d.services.find((s) => s.id === id)?.counts ?? [1, 2, 3, 4, 5, 6];
  const s = usePackageSave(isNew, pkg.id, onClose);
  const go = () => s.save({ kind: 'pregnancy', ...f, months: [Number(f.from), Number(f.to)], includes: f.includes.map((i) => ({ serviceId: i.serviceId, sessions: Number(i.sessions) })) },
    isNew ? `${f.name} added. Families see it in those months.` : 'Saved. The app updates within a few seconds.');
  const prices = f.includes.map((i) => pregPrice(d.prices, i.serviceId, Number(i.sessions)));
  const total = prices.every((p) => p != null) ? prices.reduce((a, p) => a + p, 0) : null;
  const free = d.services.filter((x) => !f.includes.some((i) => i.serviceId === x.id));
  return html`<${Modal} wide title=${isNew ? 'Add pregnancy package' : `Edit ${pkg.name}`} onClose=${onClose} footer=${formFooter(s, onClose, [isNew ? 'Add package' : 'Save changes', go])}>
    <${PregnancyPreview} f=${f} d=${d} counts=${counts} />
    <fieldset><legend>Package</legend><div class="fgrid">
      <label class="f">Name<input class="input" value=${f.name} maxlength="60" onInput=${set('name')} placeholder="e.g. Month 10 Pregnancy Care" /></label>
      <label class="f">Card label<input class="input" value=${f.label} maxlength="20" onInput=${set('label')} /></label>
      <div class="f full">For pregnancy month<div class="row" style="gap:8px;margin-top:6px"><span class="small">from</span>
        <select class="input" style="width:76px" value=${f.from} onChange=${set('from')}>${MONTHS.map((m) => html`<option value=${m}>${m}</option>`)}</select>
        <span class="small">to</span><select class="input" style="width:76px" value=${f.to} onChange=${set('to')}>${MONTHS.map((m) => html`<option value=${m}>${m}</option>`)}</select></div></div>
      <label class="f">Valid for (days)<input class="input" type="number" min="7" max="365" value=${f.validityDays} onInput=${set('validityDays')} /></label>
      <div class="full"><label class=${`check ${f.enabled ? 'on' : ''}`}><input type="checkbox" checked=${f.enabled} onChange=${set('enabled')} />On sale (families can book it)</label></div>
    </div></fieldset>
    <fieldset><legend>Services and suggested sessions</legend>
      ${f.includes.map((inc, i) => html`<div class="row" style="gap:8px;margin-bottom:8px">
        <select class="input grow" aria-label="Service" value=${inc.serviceId} onChange=${(e) => { setInc(i, 'serviceId', e.target.value); setInc(i, 'sessions', counts(e.target.value)[0]); }}>
          ${[d.services.find((x) => x.id === inc.serviceId), ...free].filter(Boolean).map((x) => html`<option value=${x.id}>${x.name}</option>`)}</select>
        <select class="input" style="width:110px" aria-label="Sessions" value=${inc.sessions} onChange=${(e) => setInc(i, 'sessions', Number(e.target.value))}>
          ${counts(inc.serviceId).map((n) => html`<option value=${n}>${n} session${n === 1 ? '' : 's'}</option>`)}</select>
        <span class="small" style="width:90px;text-align:right">${prices[i] != null ? rupees(prices[i]) : html`<span class="chip warn">No price</span>`}</span>
        <button class="btn sm" aria-label="Remove service" disabled=${f.includes.length === 1} onClick=${() => setF((x) => ({ ...x, includes: x.includes.filter((_, j) => j !== i) }))}><${Icon} name="trash-2" size=${15} /></button>
      </div>`)}
      ${f.includes.length < 8 && free.length > 0 && html`<button class="btn sm" onClick=${() => setF((x) => ({ ...x, includes: [...x.includes, { serviceId: free[0].id, sessions: counts(free[0].id)[0] }] }))}>+ Add service</button>`}
      <div class="row" style="margin-top:12px;justify-content:space-between"><span class="strong">Price with these sessions</span><span class="strong">${total != null ? rupees(total) : '—'}</span></div>
      ${total == null && html`<p class="hint" style="margin:4px 0 0">A service has no price for that many sessions. Set it in Session prices first.</p>`}
    </fieldset>
  <//>`;
}

// Prices of the sessions inside pregnancy packages: group classes per number of classes, the rest per session.
function PregnancyPricesForm({ d, onClose }) {
  const [f, setF] = useState(() => Object.fromEntries(d.services.map((s) => [s.id, { ...(d.prices[s.id] ?? {}) }])));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const setP = (id, k, v) => setF((x) => ({ ...x, [id]: { ...x[id], [k]: v } }));
  const save = async () => {
    setBusy(true); setErr(null);
    try { await api('/admin/pregnancy-prices', { method: 'PUT', body: { prices: f } }); toast('Session prices saved. New bookings use them.'); refreshAll(); onClose(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const list = [...d.services].sort((a, b) => b.inUse - a.inUse);
  return html`<${Modal} wide title="Session prices in pregnancy packages" onClose=${onClose}
    footer=${html`${err && html`<div class="alert bad grow" role="alert" style="padding:8px 12px">${err}</div>`}<button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy} onClick=${save}>${busy ? 'Saving…' : 'Save prices'}</button>`}>
    ${list.map((s) => html`<div class="price-svc"><div class="strong small">${s.name}${s.inUse ? '' : html``}</div>
      ${s.counts && !f[s.id]?.each ? s.counts.map((n) => html`<div class="price-row"><span class="small">${n} classes</span>
          <label class="price-in"><span class="sr">${s.name} ${n} classes price</span>₹<input class="input" type="number" min="1" value=${f[s.id]?.[n] ?? ''} onInput=${(e) => setP(s.id, n, e.target.value)} /></label>
          <span class="hint price-std">${f[s.id]?.[n] ? `${rupees(Math.round(f[s.id][n] / n))}/class` : ''}</span></div>`)
      : html`<div class="price-row"><span class="small">Per session</span>
          <label class="price-in"><span class="sr">${s.name} price per session</span>₹<input class="input" type="number" min="1" value=${f[s.id]?.each ?? ''} onInput=${(e) => setP(s.id, 'each', e.target.value)} /></label>
          <span class="hint price-std"></span></div>`}
    </div>`)}
  <//>`;
}

// Resizes a chosen photo to at most maxPx (default 1000 px) (JPEG, light on phones), uploads it and returns its path.
async function uploadPhoto(file, maxPx = 1000) {
  if (!file) return null;
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose a JPG, PNG or WebP photo.');
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) throw new Error('That photo could not be read.');
  const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return (await api('/admin/upload', { method: 'POST', body: { dataUrl: canvas.toDataURL('image/jpeg', 0.86) } })).path;
}
// Shapes an uploaded banner image can have on the app's Home, with the size to design it at.
const RATIOS = [['16:9', 'Wide', '1200 × 675'], ['3:2', 'Standard', '1200 × 800'], ['4:3', 'Taller', '1200 × 900'], ['1:1', 'Square', '1080 × 1080']];
const ratioNum = (r) => { const [w, h] = r.split(':').map(Number); return w / h; };
const nearestRatio = (w, h) => RATIOS.map(([r]) => r).sort((a, b) => Math.abs(Math.log(w / h / ratioNum(a))) - Math.abs(Math.log(w / h / ratioNum(b))))[0];
const offerPhoto = (p) => (p.includes('/') ? `/${p}` : `/assets/home/banners/${p}.jpg`);

// --- Offers: money off expert services between two dates. A live one is the first banner on the app's Home. ---
const offerOff = (o) => (o.kind === 'none' ? 'No offer' : o.kind === 'percent' ? `${o.value}% off` : `${rupees(o.value)} off`);
const offerState = (o, today) => (!o.active ? ['Switched off', ''] : o.to < today ? ['Ended', ''] : o.from > today ? [`Starts ${fmtDate(o.from)}`, 'warn'] : ['Live', 'ok']);

// Asks first, then deletes; Bookings already made keep their price.
async function deleteOffer(o) {
  if (!await ask(`Delete "${o.title || (o.kind === 'none' ? 'Marketing banner' : 'Offer banner')}"? It disappears from the app. Bookings already made keep their price.`)) return false;
  try { await api(`/admin/offers/${o.id}`, { method: 'DELETE' }); toast('Deleted.'); refreshAll(); return true; } catch (e) { toast(e.message); return false; }
}

function OffersPage() {
  const state = useData('/admin/offers');
  const [edit, setEdit] = useState(null);
  const d = state.data;
  if (!d) return html`<${Loading} state=${state} />`;
  const name = Object.fromEntries([...d.packages, ...d.services].map((s) => [s.id, s.name]));
  return html`
    <div class="toolbar">
      <button class="btn primary" style="margin-left:auto" onClick=${() => setEdit({})}><${Icon} name="badge-percent" size=${16} />Add offer or banner</button>
    </div>
    <div class="card table-wrap"><table>
      <thead><tr><th>Offer</th><th>Discount</th><th>Services</th><th>Dates</th><th>Status</th><th><span class="sr">Delete</span></th></tr></thead>
      <tbody>${d.offers.map((o) => {
        const [st, tone] = offerState(o, d.today);
        return html`<tr class="click" tabindex="0" onClick=${() => setEdit(o)} onKeyDown=${(e) => e.key === 'Enter' && setEdit(o)}>
          <td><div class="strong">${o.title || (o.kind === 'none' ? 'Marketing banner' : 'Offer banner')}</div><div class="small muted">${[o.image && 'Your designed image', o.shift !== 'any' && (o.shift === 'day' ? 'Day shifts only' : 'Night shifts only'), o.firstOnly && 'First booking only', o.months && (o.months[0] === o.months[1] ? `Month ${o.months[0]}` : `Months ${o.months[0]}–${o.months[1]}`), o.packages?.length && o.packages.map((id) => d.nursing.find((p) => p.id === id)?.name ?? id).join(', ')].filter(Boolean).join(' · ')}</div></td>
          <td class="strong">${offerOff(o)}</td>
          <td class="small">${o.services.map((id) => name[id] ?? id).join(', ')}</td>
          <td class="small">${fmtDate(o.from)} – ${fmtDate(o.to)}</td>
          <td><span class=${`chip ${tone}`}>${st}</span></td>
          <td><button class="btn sm danger" title="Delete" aria-label=${`Delete ${o.title || 'banner'}`} onClick=${(e) => { e.stopPropagation(); deleteOffer(o); }}><${Icon} name="trash-2" size=${15} /></button></td>
        </tr>`;
      })}
      ${d.offers.length === 0 && html`<tr><td colspan="6" class="empty">No offers yet. Add one to show it on the app's Home.</td></tr>`}</tbody></table></div>
    ${edit && html`<${OfferForm} offer=${edit} data=${d} onClose=${() => setEdit(null)} />`}`;
}

const MONTHS9 = [3, 4, 5, 6, 7, 8, 9]; // the months the app books (src/ui/screens/book.js)

function OfferForm({ offer, data, onClose }) {
  const isNew = !offer.id;
  const [f, setF] = useState(() => ({
    title: offer.title ?? '', text: offer.text ?? '', services: offer.services ?? [], kind: offer.kind ?? 'percent', value: offer.value || '',
    from: offer.from ?? data.today, to: offer.to ?? addDays(data.today, 13), firstOnly: !!offer.firstOnly, photo: offer.photo ?? 'care',
    shift: offer.shift ?? 'any', image: offer.image ?? null, ratio: offer.ratio ?? '3:2', design: offer.image || !offer.id ? 'image' : 'text', active: offer.active ?? true,
    months: offer.months ?? null, packages: offer.packages ?? [], pickPkgs: !!offer.packages?.length,
  }));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const pick = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const toggle = (id) => setF((x) => ({ ...x, services: x.services.includes(id) ? x.services.filter((y) => y !== id) : [...x.services, id] }));
  const photoRef = useRef(null), imageRef = useRef(null);
  const [uploading, setUploading] = useState(null);
  const fresh = useRef(false); // a new image was just uploaded: pick the shape that shows it complete
  const imageLoaded = (e) => {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    if (fresh.current) { fresh.current = false; pick('ratio', nearestRatio(w, h)); }
  };
  // field: 'photo' (the right third of a headline banner) or 'image' (a whole banner designed as one picture, kept sharper)
  const upload = async (file, field) => {
    setUploading(field);
    try { const path = await uploadPhoto(file, field === 'image' ? 1600 : 1000); if (path) { fresh.current = field === 'image'; setF((x) => ({ ...x, [field]: path })); } setErr(null); } catch (e) { setErr(e.message); } finally { setUploading(null); }
  };
  const save = async () => {
    setBusy(true); setErr(null);
    const nursePkgs = data.nursing.filter((p) => f.services.includes(p.target)).map((p) => p.id);
    const body = { ...f, value: Number(f.value), image: f.design === 'image' ? f.image : null,
      months: f.services.includes('pregnancy-care') ? f.months : null, packages: f.pickPkgs ? f.packages.filter((id) => nursePkgs.includes(id)) : [] };
    try {
      if (f.design === 'image' && !f.image) throw new Error('Upload your banner image, or choose Headline and photo.');
      if (!none && f.pickPkgs && nurse && !body.packages.length) throw new Error('Tick at least one nurse package, or choose All packages.');
      if (isNew) await api('/admin/offers', { method: 'POST', body }); else await api(`/admin/offers/${offer.id}`, { method: 'PUT', body });
      toast(isNew ? 'Added. Families see it in the app within a few seconds.' : 'Saved. The app updates within a few seconds.');
      refreshAll(); onClose();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const none = f.kind === 'none';
  const nurse = f.services.includes('nurse-expert') || f.services.includes('nurse-only');
  const off = none ? '' : f.value ? offerOff({ kind: f.kind, value: f.value }) : (f.kind === 'percent' ? '–% off' : '₹– off');
  // A marketing banner links to nothing in particular: tapping it opens Book Care.
  const setType = (marketing) => setF((x) => ({ ...x, kind: marketing ? 'none' : x.kind === 'none' ? 'percent' : x.kind, ...(marketing && { services: [] }) }));
  const radio = (k, v, label) => html`<label class=${`check ${f[k] === v ? 'on' : ''}`}><input type="radio" name=${k} checked=${f[k] === v} onChange=${() => pick(k, v)} />${label}</label>`;
  return html`<${Modal} wide title=${isNew ? 'Add offer or banner' : none ? 'Edit marketing banner' : 'Edit offer'} onClose=${onClose}
    footer=${html`${!isNew && html`<button class="btn danger" style="margin-right:auto" onClick=${async () => { if (await deleteOffer(offer)) onClose(); }}><${Icon} name="trash-2" size=${15} />Delete</button>`}${err && html`<div class="alert bad grow" role="alert" style="padding:8px 12px">${err}</div>`}<button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy || !!uploading} onClick=${save}>${busy ? 'Saving…' : isNew ? 'Add' : 'Save changes'}</button>`}>
    <div class="offer-form"><fieldset><legend>What is it?</legend><div class="row wrap">
      <label class=${`check ${!none ? 'on' : ''}`}><input type="radio" name="type" checked=${!none} onChange=${() => setType(false)} />Offer</label>
      <label class=${`check ${none ? 'on' : ''}`}><input type="radio" name="type" checked=${none} onChange=${() => setType(true)} />Marketing banner</label>
    </div></fieldset>
    <fieldset hidden=${none}><legend>Discount</legend><div class="stack">
      ${!none && html`<div class="disc-row">
        <div class="disc-seg" role="radiogroup" aria-label="Discount type">
          ${[['percent', '% off'], ['amount', '₹ off']].map(([v, l]) => html`<button type="button" role="radio" aria-checked=${f.kind === v} class=${f.kind === v ? 'on' : ''} onClick=${() => pick('kind', v)}>${l}</button>`)}
        </div>
        <label class="disc-val">${f.kind === 'amount' && html`<span>₹</span>`}<input type="number" min="1" max=${f.kind === 'percent' ? 90 : 100000} inputmode="numeric" placeholder=${f.kind === 'percent' ? '20' : '500'} aria-label=${f.kind === 'percent' ? 'Percent off' : 'Rupees off'} value=${f.value} onInput=${set('value')} />${f.kind === 'percent' && html`<span>%</span>`}</label>
        <span class="small muted">${f.kind === 'percent' ? '1 to 90%' : 'Rupees off the price'}</span>
      </div>`}
      ${[['On these packages', data.packages], ['On these expert services', data.services]].map(([label, items]) => html`<div><div class="f sub">${label}</div><div class="checks">
        ${items.map((s) => html`<label class=${`check ${f.services.includes(s.id) ? 'on' : ''}`}><input type="checkbox" checked=${f.services.includes(s.id)} onChange=${() => toggle(s.id)} />${s.name}</label>`)}</div></div>`)}
      ${!none && f.services.includes('pregnancy-care') && html`<div><div class="f sub">Pregnancy months</div><div class="row wrap">
        <label class=${`check ${!f.months ? 'on' : ''}`}><input type="radio" name="months" checked=${!f.months} onChange=${() => pick('months', null)} />All months</label>
        <label class=${`check ${f.months ? 'on' : ''}`}><input type="radio" name="months" checked=${!!f.months} onChange=${() => pick('months', f.months ?? [3, 9])} />Choose months</label>
        ${f.months && html`<label class="f" style="width:110px">From<select class="input" value=${f.months[0]} onChange=${(e) => { const a = Number(e.target.value); pick('months', [a, Math.max(a, f.months[1])]); }}>${MONTHS9.map((m) => html`<option value=${m}>Month ${m}</option>`)}</select></label>
          <label class="f" style="width:110px">To<select class="input" value=${f.months[1]} onChange=${(e) => { const z = Number(e.target.value); pick('months', [Math.min(z, f.months[0]), z]); }}>${MONTHS9.map((m) => html`<option value=${m}>Month ${m}</option>`)}</select></label>`}
      </div></div>`}
      ${!none && nurse && html`<div><div class="f sub">Nurse packages</div><div class="row wrap">
        <label class=${`check ${!f.pickPkgs ? 'on' : ''}`}><input type="radio" name="pkgs" checked=${!f.pickPkgs} onChange=${() => pick('pickPkgs', false)} />All packages</label>
        <label class=${`check ${f.pickPkgs ? 'on' : ''}`}><input type="radio" name="pkgs" checked=${f.pickPkgs} onChange=${() => pick('pickPkgs', true)} />Choose packages</label></div>
        ${f.pickPkgs && html`<div class="checks" style="margin-top:8px">${data.nursing.filter((p) => f.services.includes(p.target)).map((p) => html`<label class=${`check ${f.packages.includes(p.id) ? 'on' : ''}`}><input type="checkbox" checked=${f.packages.includes(p.id)} onChange=${() => pick('packages', f.packages.includes(p.id) ? f.packages.filter((y) => y !== p.id) : [...f.packages, p.id])} />${p.name}${f.services.includes('nurse-expert') && f.services.includes('nurse-only') ? ` (${p.target === 'nurse-only' ? 'Nurse only' : 'Nurse + Expert'})` : ''}</label>`)}</div>`}</div>`}
      ${!none && nurse && html`<div><div class="f sub">Nurse package shifts</div><div class="row wrap">${radio('shift', 'any', 'Day and night')}${radio('shift', 'day', 'Day only')}${radio('shift', 'night', 'Night only')}</div></div>`}
      ${!none && html`
      <label class=${`check ${f.firstOnly ? 'on' : ''}`} style="align-self:flex-start"><input type="checkbox" checked=${f.firstOnly} onChange=${set('firstOnly')} />Only for a family's first booking</label>`}
    </div></fieldset>
    <fieldset><legend>Dates</legend><div class="fgrid">
      <label class="f">First day<input class="input" type="date" value=${f.from} onInput=${set('from')} /></label>
      <label class="f">Last day<input class="input" type="date" value=${f.to} onInput=${set('to')} /></label>
    </div></fieldset>
    <fieldset><legend>Home banner</legend><div class="stack">
      <div class="row wrap">${radio('design', 'image', 'My own image')}${radio('design', 'text', 'Headline and photo')}</div>
      ${f.design === 'text' ? html`
        <label class="f">Headline<input class="input" value=${f.title} maxlength="80" onInput=${set('title')} placeholder=${none ? 'e.g. Free breastfeeding workshop this Saturday' : 'e.g. 20% off lactation consultations'} /></label>
        <label class="f">Line below<input class="input" value=${f.text} maxlength="160" onInput=${set('text')} placeholder="e.g. Book any lactation session this month." /></label>
        <div><div class="f sub">Photo</div><div class="offer-photos" role="radiogroup" aria-label="Banner photo">
          ${[...(f.photo.includes('/') ? [f.photo] : []), ...data.photos].map((p) => html`<button role="radio" aria-checked=${f.photo === p} aria-label=${p.includes('/') ? 'Your photo' : p} class=${f.photo === p ? 'on' : ''} onClick=${() => pick('photo', p)}><img src=${offerPhoto(p)} alt="" /></button>`)}
          <input type="file" accept="image/jpeg,image/png,image/webp" ref=${photoRef} hidden onChange=${(e) => { upload(e.target.files[0], 'photo'); e.target.value = ''; }} />
          <button class="offer-upload" disabled=${!!uploading} onClick=${() => photoRef.current.click()}><${Icon} name="upload" size=${18} /><span>${uploading === 'photo' ? 'Uploading…' : 'Your photo'}</span></button></div>
          </div>
        <div><div class="f" style="margin-bottom:6px;text-align:center">Preview</div>
          <div class="offer-preview"><div class="ob-body">${off && html`<span class="ob-tag">${off} · till ${fmtDate(f.to, 'short')}</span>`}
            <div class="ob-title">${f.title || 'Your headline'}</div><div class="ob-sub">${f.text || `On ${f.services.map((id) => [...data.packages, ...data.services].find((s) => s.id === id)?.name).filter(Boolean).join(', ') || 'what you chose'}.`}</div>
            <span class="ob-btn">Book now</span></div><img src=${offerPhoto(f.photo)} alt="" /></div></div>`
      : html`<div>
          <input type="file" accept="image/jpeg,image/png,image/webp" ref=${imageRef} hidden onChange=${(e) => { upload(e.target.files[0], 'image'); e.target.value = ''; }} />
          ${f.image && html`<div class="f" style="margin-bottom:6px;text-align:center">Preview</div>`}
          ${f.image ? html`<${BannerPreview} image=${f.image} ratio=${f.ratio} alt=${f.title} onLoad=${imageLoaded} />` : html`<button class="offer-image empty" disabled=${!!uploading} onClick=${() => imageRef.current.click()}><${Icon} name="upload" size=${22} /><span>${uploading === 'image' ? 'Uploading…' : 'Upload your banner image'}</span></button>`}
          ${f.image && html`<button class="btn sm" style="margin-top:8px" disabled=${!!uploading} onClick=${() => imageRef.current.click()}><${Icon} name="upload" size=${15} />${uploading === 'image' ? 'Uploading…' : 'Change image'}</button>`}
        </div>`}
      ${!isNew && html`<label class=${`check ${f.active ? 'on' : ''}`} style="align-self:flex-start"><input type="checkbox" checked=${f.active} onChange=${set('active')} />On</label>`}
    </div></fieldset>
  </div><//>`;
}

// How a designed banner image looks on the family app's Home: phone width, edge to edge, in the chosen shape.
function BannerPreview({ image, ratio, alt, onLoad }) {
  // Drawn at the app's real size (390 px wide, as src/ui/screens/home.js lays it out) and scaled down to fit.
  return html`<div class="phone-prev" aria-label="Preview on the app's Home"><div class="app-prev">
    <div class="ap-head"><span class="ap-av">PS</span><b>Priya</b><span class="ap-bell"><${Icon} name="bell" size=${20} /></span></div>
    <div class="ap-banner" style=${`aspect-ratio:${ratio.replace(':', ' / ')}`}><img src=${`/${image}`} alt=${alt || 'Your banner'} onLoad=${onLoad} /></div>
    <div class="ap-dots"><i class="on"></i><i></i><i></i><i></i></div>
    <h3>How can we care for you?</h3>
    <div class="ap-tiles">${[['Pregnancy Care', 'pregnancy'], ['Book an Expert', 'expert'], ['Book a Nurse', 'nurse']].map(([label, pic]) => html`<div><img src=${`/assets/home/illustrations/${pic}.jpg`} alt="" /><span>${label}</span></div>`)}</div>
    <nav class="ap-nav">${[['house', 'Home'], ['calendar-check', 'My Bookings'], ['heart', 'Book Care'], ['user-round', 'Profile']].map(([ic, label], i) => html`<span class=${i ? '' : 'on'}><i><${Icon} name=${ic} size=${21} /></i>${label}</span>`)}</nav>
  </div></div>`;
}

// An expert's own price for each paid option of the services she offers. Filled in with her price (the standard
// one until changed). The server keeps only prices that differ from the standard. Package prices do not change.
// The expert's own price for every paid option of the services she offers. The boxes start empty: families pay what is
// entered here, never a standard price.
function SessionPrices({ services, catalog, prices, onChange }) {
  const offered = services.filter((s) => (catalog[s.id] ?? []).some((o) => o.price > 0));
  if (!offered.length) return null;
  return html`<fieldset><legend>Prices <span class="req">*</span></legend>
    <p class="hint" style="margin:0 0 6px">Families pay exactly these prices for this expert. For a pack, enter the price of the whole pack.</p>
    ${offered.map((s) => html`<div class="price-svc"><div class="strong small">${s.name}</div>
      ${catalog[s.id].filter((o) => o.price > 0).map((o) => {
        const v = prices[o.id] ?? '';
        return html`<div class="price-row">
          <span class="small">${o.label}<span class="hint"> · ${o.sessions > 1 ? `${o.sessions} sessions` : '1 session'}</span></span>
          <label class="price-in"><span class="sr">${s.name} ${o.label} price</span>₹<input class="input" type="number" min="1" step="1" inputmode="numeric" required placeholder="Price" value=${v} onInput=${(e) => onChange(o.id, e.target.value)} /></label>
          <span class="hint price-std">${o.sessions > 1 && Number(v) > 0 ? `${rupees(Math.round(v / o.sessions))}/session` : ''}</span>
        </div>`;
      })}</div>`)}
  </fieldset>`;
}

// A group class's days and times, as entered with the expert who teaches it. One timetable per class type.
const classForm = (g) => ({ days: g?.days ?? [1], start: g?.start ?? '11:00', start2: g?.times?.[1]?.start ?? '', minutes: g ? toMin(g.end) - toMin(g.start) : 45 });
// cal: the times found on the teacher's Cal.com ([{ start, days }], "Get times from Cal.com"): tap one or two to make
// them the class's batches; a class whose days are not fixed by the number of classes takes the days they run on.
function ClassTimes({ svc, value, onChange, cal }) {
  // onChange gets a change to make to the latest value (two quick edits never undo each other).
  const set = (k, v) => onChange((c) => ({ ...c, [k]: v }));
  const toggleDay = (d) => onChange((c) => ({ ...c, days: c.days.includes(d) ? c.days.filter((y) => y !== d) : [...c.days, d].sort() }));
  const fixedDays = Object.keys(svc.daysByCount ?? {}).length > 0;
  const picked = [value.start, value.start2].filter(Boolean);
  const pick = (t) => onChange((c) => {
    const now = [c.start, c.start2].filter(Boolean);
    const next = now.includes(t) ? now.filter((x) => x !== t) : [...now, t].sort().slice(-2);
    const days = fixedDays ? c.days : [...new Set(next.flatMap((x) => cal.find((y) => y.start === x)?.days ?? []))].sort();
    return { ...c, start: next[0] ?? '', start2: next[1] ?? '', days: days.length ? days : c.days };
  });
  return html`<div class="price-svc"><div class="strong small">${svc.name}</div>
    ${cal?.length > 0 && html`<div style="margin:6px 0"><div class="hint" style="margin:0 0 6px">Times on her Cal.com: tap the class time (two for a morning and an evening batch).</div>
      <div class="checks">${cal.map((x) => html`<label class=${`check ${picked.includes(x.start) ? 'on' : ''}`}><input type="checkbox" checked=${picked.includes(x.start)} onChange=${() => pick(x.start)} />${fmtTime(x.start)}<span class="muted small" style="margin-left:4px">${x.days.map((i) => DAYS[i]).join(', ')}</span></label>`)}</div></div>`}
    ${Object.keys(svc.daysByCount ?? {}).length
      ? html`<p class="hint" style="margin:6px 0">The days follow how many classes the family buys: ${Object.entries(svc.daysByCount).map(([n, d]) => `${n} classes on ${d.map((i) => DAYS[i]).join(', ')}`).join('; ')}.</p>`
      : html`<div class="checks" style="margin:6px 0">${DAYS.map((name, i) => html`<label class=${`check ${value.days.includes(i) ? 'on' : ''}`}><input type="checkbox" checked=${value.days.includes(i)} onChange=${() => toggleDay(i)} />${name}</label>`)}</div>`}
    <div class="fgrid"><label class="f">Start time<input class="input" type="time" value=${value.start} onInput=${(e) => set('start', e.target.value)} /></label>
      <label class="f">Second batch start (optional)<input class="input" type="time" value=${value.start2} onInput=${(e) => set('start2', e.target.value)} /></label>
      <label class="f">Class length (minutes)<input class="input" type="number" min="15" max="180" step="5" value=${value.minutes} onInput=${(e) => set('minutes', e.target.value)} /></label></div>
  </div>`;
}

function ProForm({ pro, leaves, services, catalog, onClose }) {
  const isNew = !pro.id;
  const nurse = pro.role === 'nurse';
  const [f, setF] = useState(() => ({
    role: pro.role, name: pro.name ?? '', designation: pro.designation ?? (nurse ? 'Newborn Nurse' : ''), qualification: pro.qualification ?? '',
    experience: pro.experience ?? '', phone: pro.phone ?? '', email: pro.email ?? '', photo: pro.photo ?? '',
    languages: (pro.languages ?? ['English']).join(', '), specialisations: (pro.specialisations ?? []).join(', '),
    education: (pro.education ?? []).join(', '), certifications: (pro.certifications ?? []).join(', '), about: pro.about ?? '',
    verified: pro.verified ?? false, active: pro.active ?? true, calUrl: pro.calUrl ?? '', videoUrl: pro.videoUrl ?? '',
    calKey: '', calKeyClear: false, // her Cal.com API key: typed only, never shown (the server keeps it and sends back only whether one is saved)
    shiftTypes: pro.shiftTypes ?? ['day'], weeklyOff: pro.weeklyOff ?? [0], staffId: pro.staffId ?? '',
    services: pro.services ?? [], prices: { ...(pro.prices ?? {}) }, classes: {}, workDays: pro.schedule?.workDays ?? [1, 2, 3, 4, 5, 6], slots: (pro.schedule?.slots ?? ['10:00', '11:00', '15:00']).join(', '),
  }));
  // Where families book the expert: the Cradlewell calendar (the expert sets days, times and leave on the experts
  // dashboard, which also makes the meeting links in the expert's own Google or Zoom) or Cal.com (their Cal.com link).
  const [calendar, setCalendar] = useState(() => (pro.calUrl ? 'cal' : 'own'));
  // An expert with a Cal.com or Hashboard link is booked from that calendar (src/ui/cal.js): no demo calendar or leave here.
  const link = calLink(f.calUrl);
  const liveCal = !nurse && calendar === 'cal' && (link || /^https:\/\/(app\.)?cal\.com\/\S+$/i.test(f.calUrl.trim()));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  // "Get times from Cal.com": the start times her Cal.com event offers in the next 4 weeks, for the class times below.
  const [calT, setCalT] = useState(null);
  const getCalTimes = async () => {
    if (calendar !== 'cal' || !f.calUrl.trim()) { setCalT({ status: 'error', error: 'Choose Cal.com / Hashboard under Calendar and paste her Cal.com link first.' }); return; }
    setCalT({ status: 'loading' });
    try { setCalT({ status: 'ready', ...(await api(`/admin/cal-times?url=${encodeURIComponent(f.calUrl.trim())}`)) }); }
    catch (e) { setCalT({ status: 'error', error: e.message }); }
  };
  // Expert services and the free call; a service switched off in Services shows only while she still has it.
  const svcs = services.filter((s) => s.kind !== 'nursing' && ((s.active !== false && !s.removed) || f.services.includes(s.id)));
  // One-to-one sessions are booked at the times the expert sets in Cal.com; group classes (yoga, Garbha Samskar) run at
  // the class times set in Services.
  const isClass = (s) => !!s.group || s.classTimes === 'required';
  // First question for an expert: one-to-one sessions or group classes. A new expert starts with neither chosen.
  const paid = svcs.filter((s) => s.id !== 'free-consult');
  const [kind, setKind] = useState(() => {
    const mine = paid.filter((s) => (pro.services ?? []).includes(s.id));
    return !mine.length ? '' : mine.every(isClass) ? 'group' : 'individual';
  });
  // A care coordinator takes the free care call (one-to-one): no session type to choose.
  useEffect(() => { if (f.role === 'coordinator' && kind !== 'individual') chooseKind('individual'); }, [f.role]);
  // The free care call is one-to-one, never a group class.
  const fits = (k, s) => (k === 'group' ? s.id !== 'free-consult' && isClass(s) : !isClass(s));
  const ofKind = (s) => fits(kind, s);
  const chooseKind = (k) => { setKind(k); setErr(null); setF((x) => ({ ...x, services: x.services.filter((id) => { const s = svcs.find((y) => y.id === id); return s && fits(k, s); }) })); };
  const picked = svcs.filter((s) => f.services.includes(s.id));
  const classOf = (s) => f.classes[s.id] ?? classForm(s.group);
  const needsCal = !nurse && calendar === 'cal' && picked.some((s) => !isClass(s));
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const toggle = (k, v) => setF((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));

  const upload = async (file) => {
    try { const path = await uploadPhoto(file); if (path) setF((x) => ({ ...x, photo: path })); setErr(null); } catch (e) { setErr(e.message); }
  };

  const save = async () => {
    if (!f.phone.trim() || !f.email.trim()) { setErr('Phone and email are required.'); return; }
    if (!nurse && f.role !== 'coordinator' && !kind) { setErr('Choose the session type: individual or group.'); return; }
    if (!nurse && !picked.length) { setErr(kind === 'group' ? 'Choose the group class this expert teaches.' : 'Choose at least one service.'); return; }
    const noPrice = !nurse && picked.flatMap((s) => (catalog[s.id] ?? []).filter((o) => o.price > 0 && !(Number(f.prices[o.id]) > 0)).map((o) => `${s.short} · ${o.label}`));
    if (noPrice?.length) { setErr(`Enter the price for ${noPrice[0]}.`); return; }
    if (f.videoUrl.trim() && !videoEmbed(f.videoUrl)) { setErr('Paste a YouTube, Vimeo or Google Drive video link, or a link to an .mp4 file.'); return; }
    if (needsCal && !liveCal) { setErr("Add the expert's Cal.com or Hashboard booking link: they set the days and times they take sessions there."); return; }
    setBusy(true); setErr(null);
    try {
      // Every nurse works day and night shifts, every day but Sunday, from the app's own calendar (no Cal.com).
      // Class days and times of every group class she teaches (saved to that class's timetable).
      const classes = Object.fromEntries(picked.filter(isClass).map((s) => { const c = classOf(s); return [s.id, { ...c, minutes: Number(c.minutes) }]; }));
      const body = { ...f, classes, experience: Number(f.experience) || 0, key: pro.key, ...(calendar === 'own' && { calUrl: '' }), ...(nurse && { shiftTypes: ['day', 'night'], weeklyOff: [0], calUrl: '' }) }; // key: the profile as it was opened (see server)
      if (isNew) await api('/admin/pros', { method: 'POST', body }); else await api(`/admin/pros/${pro.id}`, { method: 'PUT', body });
      toast(isNew ? `${f.name} added. They now appear in the app.` : 'Saved. The app updates within a few seconds.');
      refreshAll(); onClose();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const myLeaves = leaves.filter((l) => l.proId === pro.id);
  return html`<${Modal} wide title=${isNew ? `Add ${nurse ? 'nurse' : 'expert'}` : `Edit ${pro.name}`} onClose=${onClose}
    footer=${html`${err && html`<div class="alert bad grow" role="alert" style="padding:8px 12px">${err}</div>`}<button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy} onClick=${save}>${busy ? 'Saving…' : isNew ? 'Add' : 'Save changes'}</button>`}>
    <fieldset><legend>Profile photo</legend>
      <div class="photo-row"><${Avatar} person=${{ name: f.name, photo: f.photo }} size=${84} />
        <div class="stack"><input type="file" accept="image/jpeg,image/png,image/webp" ref=${fileRef} hidden onChange=${(e) => upload(e.target.files[0])} />
          <button class="btn" onClick=${() => fileRef.current.click()}><${Icon} name="upload" size=${16} />${f.photo ? 'Change photo' : 'Upload photo'}</button>
          <div class="hint">JPG, PNG or WebP, under 5 MB.</div></div></div>
    </fieldset>
    <fieldset><legend>Details</legend><div class="fgrid">
      <label class="f">Full name<input class="input" value=${f.name} onInput=${set('name')} placeholder="e.g. Rekha T." /></label>
      ${isNew && !nurse && html`<label class="f">Role<select class="input" value=${f.role} onChange=${set('role')}><option value="consultant">Expert / consultant</option><option value="coordinator">Care coordinator</option></select></label>`}
      ${nurse
        ? html`<label class="f">Nurse ID<input class="input" value=${f.staffId} onInput=${set('staffId')} maxlength="30" placeholder="e.g. your staff number" /></label>`
        : html`<label class="f">Designation<input class="input" value=${f.designation} onInput=${set('designation')} placeholder="e.g. Lactation Consultant" /></label>`}
      <label class="f">Qualification<input class="input" value=${f.qualification} onInput=${set('qualification')} placeholder="e.g. GNM Nursing, IBCLC" /></label>
      <label class="f">Experience (years)<input class="input" type="number" min="0" max="60" value=${f.experience} onInput=${set('experience')} /></label>
      <label class="f"><span>Phone <span class="req">*</span></span><input class="input" type="tel" required inputmode="tel" value=${f.phone} onInput=${set('phone')} placeholder="10-digit mobile, not shown to families" /></label>
      <label class="f"><span>Email <span class="req">*</span></span><input class="input" type="email" required value=${f.email} onInput=${set('email')} placeholder="Not shown to families" /></label>
      <label class="f full">Languages <span class="hint">comma separated</span><input class="input" value=${f.languages} onInput=${set('languages')} /></label>
      <label class="f full">About <span class="hint">shown on the profile in the app</span><textarea class="input" value=${f.about} onInput=${set('about')}></textarea></label>
      <div class="full row wrap">
        <label class=${`check ${f.active ? 'on' : ''}`}><input type="checkbox" checked=${f.active} onChange=${set('active')} />Active (bookable in the app)</label>
        <label class=${`check ${f.verified ? 'on' : ''}`}><input type="checkbox" checked=${f.verified} onChange=${set('verified')} />Documents verified</label>
      </div>
    </div></fieldset>

    ${nurse ? html`<fieldset><legend>Intro video</legend>
      <label class="f">Video link<input class="input" type="url" value=${f.videoUrl} onInput=${set('videoUrl')} placeholder="https://youtu.be/…" /></label>
      <p class=${`hint${f.videoUrl.trim() && !videoEmbed(f.videoUrl) ? ' bad-text' : ''}`} style="margin:6px 0 0">${!f.videoUrl.trim()
        ? 'Optional. A YouTube, Vimeo or Google Drive link (shared with "Anyone with the link"), or a link to an .mp4 file. Families watch it on her profile, inside the app.'
        : videoEmbed(f.videoUrl) ? 'Families watch this video on her profile, inside the app.' : 'This link cannot be played. Use a YouTube, Vimeo or Google Drive video link, or a link to an .mp4 file.'}</p>
    </fieldset>
    <fieldset><legend>Nursing</legend>
      <p class="hint" style="margin:0">Works day and night shifts, Monday to Saturday (Sunday off).</p>
    </fieldset>`
    : html`${f.role !== 'coordinator' && html`<fieldset><legend>Session type <span class="req">*</span></legend>
        <div class="seg" role="radiogroup" aria-label="Session type">${[['individual', 'Individual (one-to-one)'], ['group', 'Group class']].map(([k, l]) => html`
          <button type="button" role="radio" aria-checked=${kind === k} class=${kind === k ? 'on' : ''} onClick=${() => chooseKind(k)}>${l}</button>`)}</div>
        ${!kind && html`<p class="hint" style="margin:6px 0 0">Does this expert take one-to-one sessions or teach a group class?</p>`}
      </fieldset>`}
      ${kind && html`<fieldset><legend>${kind === 'group' ? 'Which group class?' : 'Services'} <span class="req">*</span></legend><div class="checks">
        ${svcs.filter(ofKind).map((s) => html`<label class=${`check ${f.services.includes(s.id) ? 'on' : ''}`}><input type="checkbox" checked=${f.services.includes(s.id)} onChange=${() => toggle('services', s.id)} />${s.short}</label>`)}</div>
        ${kind === 'group' && !svcs.some((s) => s.id !== 'free-consult' && isClass(s)) && html`<p class="hint" style="margin:6px 0 0">No group classes yet. Add one in Services & packages (tick "group class").</p>`}
        ${kind === 'individual' && f.role !== 'coordinator' && paid.some(isClass) && html`<p class="hint" style="margin:6px 0 0">${paid.filter(isClass).map((s) => s.short).join(', ').replace(/, ([^,]*)$/, ' and $1')} are group classes.${' '}<button type="button" class="link" onClick=${() => chooseKind('group')}>Choose Group class</button> to add them.</p>`}
      </fieldset>`}
      <${SessionPrices} services=${picked} catalog=${catalog} prices=${f.prices}
        onChange=${(id, v) => setF((x) => ({ ...x, prices: { ...x.prices, [id]: v } }))} />
      ${picked.some(isClass) && html`<fieldset><legend>Class days and timings <span class="req">*</span></legend>
        <p class="hint" style="margin:0 0 6px">Families join the class at these times. Every teacher of a class shares one timetable.</p>
        <div class="row" style="gap:10px;align-items:center;margin:0 0 8px;flex-wrap:wrap">
          <button type="button" class="btn sm" disabled=${calT?.status === 'loading'} onClick=${getCalTimes}><${Icon} name="calendar" size=${15} />${calT?.status === 'loading' ? 'Reading her Cal.com…' : 'Get times from Cal.com'}</button>
          <span class="hint" style="margin:0">${calendar === 'cal' && f.calUrl.trim() ? 'Reads the class times from the Cal.com link below.' : 'Choose Cal.com / Hashboard under Calendar below and paste her Cal.com link first.'}</span>
        </div>
        ${calT?.status === 'error' && html`<div class="alert bad" role="alert" style="margin:0 0 8px;padding:8px 12px">${calT.error}</div>`}
        ${picked.filter(isClass).map((s) => html`<${ClassTimes} svc=${s} value=${classOf(s)} cal=${calT?.status === 'ready' ? calT.times : null} onChange=${(change) => setF((x) => ({ ...x, classes: { ...x.classes, [s.id]: change(x.classes[s.id] ?? classForm(s.group)) } }))} />`)}
      </fieldset>`}`}

    ${!nurse && html`<fieldset><legend>Calendar</legend>
      <div class="seg" role="radiogroup" aria-label="Calendar">${[['own', 'Cradlewell calendar'], ['cal', 'Cal.com / Hashboard']].map(([k, l]) =>
        html`<button type="button" role="radio" aria-checked=${calendar === k} class=${calendar === k ? 'on' : ''} onClick=${() => { setCalendar(k); setErr(null); }}>${l}</button>`)}</div>
      ${calendar === 'own' ? html`<p class="hint" style="margin:8px 0 0">The expert sets the days and times they take sessions, and their leave, on the experts dashboard (My times). When a family books, the meeting link is made in the expert's own account (Google Meet; Zoom for yoga) and the family gets a calendar invite. The expert connects that account once, on their experts dashboard.</p>`
        : html`<label class="f" style="margin-top:8px"><span>Cal.com or Hashboard booking link${needsCal && html` <span class="req">*</span>`}</span><input class="input" type="url" value=${f.calUrl} onInput=${set('calUrl')} placeholder="https://cal.com/name/session or https://cal.hashboard.in/name/session" /></label>
      <p class="hint" style="margin:6px 0 0">${liveCal
        ? link?.kind === 'hb'
          ? 'Families book from this Hashboard calendar: the days and times the expert takes sessions are set there. The Hashboard event must be free and ask no required questions. Hashboard emails the meeting link. Hashboard cannot cancel or move a booking for the app: do that in Hashboard.'
          : 'Families book from this Cal.com calendar: the days and times the expert takes sessions, days off and leave are all set there. Sessions are online video calls.'
        : 'The expert sets the days and times they take sessions in their own Cal.com or Hashboard account. Paste their booking link here: families then see only those times. Sessions are online video calls.'}</p>
      ${liveCal && link?.kind !== 'hb' && html`<label class="f" style="margin-top:12px"><span>Cal.com API key <span class="muted" style="font-weight:400">(optional)</span></span>
        <input class="input" type="password" autocomplete="off" spellcheck="false" value=${f.calKey} disabled=${f.calKeyClear}
          onInput=${set('calKey')} placeholder=${pro.calKeySet && !f.calKeyClear ? 'A key is saved. Paste a new one to replace it' : 'cal_live_…'} /></label>
      ${pro.calKeySet && html`<label class="check" style="margin-top:6px"><input type="checkbox" checked=${f.calKeyClear} onChange=${(e) => setF((x) => ({ ...x, calKeyClear: e.target.checked, calKey: '' }))} /> Remove the saved key</label>`}
      <p class="hint" style="margin:6px 0 0">From the expert's own Cal.com: Settings → Developer → API keys → New (no expiry). With it, the app books, moves and cancels their sessions as their own Cal.com account. It is checked with Cal.com when you save, kept on the server and never shown again.</p>`}`}
    </fieldset>`}

    ${!isNew && !liveCal && !nurse && html`<${LeaveEditor} pro=${pro} leaves=${myLeaves} />`}
    ${!isNew && html`<${RemoveAccount} pro=${pro} onDone=${onClose} />`}
  <//>`;
}

function RemoveAccount({ pro, onDone }) {
  const [ask, setAsk] = useState(false);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true); setErr(null);
    try {
      const out = await api(`/admin/pros/${pro.id}`, { method: 'DELETE' });
      toast(`${pro.name}'s account was removed.${out.noExpert?.length ? ` No expert now offers ${out.noExpert.join(', ')}: add one so families can book it.` : ''}`);
      refreshAll(); onDone();
    }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return html`<fieldset class="danger-zone"><legend>Remove account</legend>
    <p class="hint" style="margin:0 0 10px">Deletes ${pro.name}'s profile, photo, calendar and leave from the database. Families' past bookings stay in their history with ${pro.name}'s name. This cannot be undone.</p>
    ${err && html`<div class="alert bad" role="alert" style="margin-bottom:10px">${err}</div>`}
    ${ask ? html`<div class="row wrap"><span class="strong">Remove ${pro.name} permanently?</span>
        <button class="btn danger-solid" disabled=${busy} onClick=${remove}><${Icon} name="trash-2" size=${16} />${busy ? 'Removing…' : 'Yes, remove account'}</button>
        <button class="btn" onClick=${() => setAsk(false)}>Keep</button></div>`
      : html`<button class="btn danger" onClick=${() => setAsk(true)}><${Icon} name="user-x" size=${16} />Remove account</button>`}
  </fieldset>`;
}

function LeaveEditor({ pro, leaves }) {
  const today = useToday(); // leave cannot start in the past
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [kind, setKind] = useState('leave');
  const [busy, setBusy] = useState(false); // one click only
  const add = async () => {
    if (busy) return;
    setBusy(true);
    if (await act(() => api(`/admin/pros/${pro.id}/leave`, { method: 'POST', body: { from, to: to || from, reason, kind } }), 'Added. Those days are blocked in the app.')) { setFrom(''); setTo(''); setReason(''); }
    setBusy(false);
  };
  const removeLeave = async (l) => {
    const reason = await askReason(`Remove this ${l.kind === 'absence' ? 'absence' : 'leave'} (${l.from === l.to ? fmtDate(l.from) : `${fmtDate(l.from)} – ${fmtDate(l.to)}`})?`, 'Remove');
    if (reason) act(() => api(`/admin/leaves/${l.id}`, { method: 'DELETE', body: { reason } }), 'Removed.');
  };
  return html`<fieldset><legend>Leave and absence</legend>
    ${leaves.length > 0 && html`<ul class="leave-list">${leaves.map((l) => html`<li>
      <span class=${`chip ${l.kind === 'absence' ? 'bad' : 'warn'}`}>${l.kind === 'absence' ? 'Absent' : 'Leave'}</span>
      <span class="grow">${l.from === l.to ? fmtDate(l.from) : `${fmtDate(l.from)} – ${fmtDate(l.to)}`} <span class="muted">· ${l.reason}</span></span>
      <button class="icon-btn" aria-label="Remove" onClick=${() => removeLeave(l)}><${Icon} name="trash-2" size=${15} /></button>
    </li>`)}</ul>`}
    <div class="fgrid">
      <label class="f">From<input class="input" type="date" min=${today} value=${from} onInput=${(e) => setFrom(e.target.value)} /></label>
      <label class="f">To<input class="input" type="date" min=${from} value=${to} onInput=${(e) => setTo(e.target.value)} /></label>
      <label class="f">Type<select class="input" value=${kind} onChange=${(e) => setKind(e.target.value)}><option value="leave">Planned leave</option><option value="absence">Absent (unplanned)</option></select></label>
      <label class="f">Reason<input class="input" value=${reason} onInput=${(e) => setReason(e.target.value)} placeholder="Optional" /></label>
    </div>
    <button class="btn" style="margin-top:10px" disabled=${!from || busy} onClick=${add}><${Icon} name="calendar-x" size=${16} />Add leave</button>
    ${pro.role === 'nurse' && html`<p class="hint" style="margin:8px 0 0">If the nurse is booked on these days, they appear under Action needed so you can send a backup nurse.</p>`}
  </fieldset>`;
}

// =================================================================================================
// ---------- date filter, monthly record and page numbers (Payments) ----------
// Today's date from the server (the test server can pin the clock).
// The server's date, loaded once for the whole dashboard (in App) and read by every page.
let serverToday;
const useToday = () => serverToday;

const PERIODS = [['all', 'All time'], ['day', 'Day'], ['month', 'Month'], ['range', 'Date range']];
const inPeriod = (date, f) => !date ? f.kind === 'all'
  : f.kind === 'day' ? date === f.day : f.kind === 'month' ? date.startsWith(f.month) : f.kind === 'range' ? date >= f.from && date <= f.to : true;
const periodLabel = (f) => f.kind === 'day' ? fmtDate(f.day, 'long') : f.kind === 'month' ? monthName(f.month)
  : f.kind === 'range' ? `${fmtDate(f.from, 'short')} – ${fmtDate(f.to, 'short')}` : 'All time';

function usePeriod(today) {
  const [f, setF] = useState({ kind: 'all' });
  const t = today ?? '2026-01-01';
  // Fill in sensible dates the first time a kind is picked.
  const pick = (kind) => setF((x) => ({ day: t, month: t.slice(0, 7), from: `${t.slice(0, 7)}-01`, to: t, ...x, kind }));
  return [f, setF, pick];
}

function PeriodFilter({ f, setF, pick, what, children }) {
  const set = (k) => (e) => e.target.value && setF((x) => {
    const y = { ...x, [k]: e.target.value };
    if (y.kind === 'range' && y.from > y.to) k === 'from' ? (y.to = y.from) : (y.from = y.to);
    return y;
  });
  return html`<div class="card period">
    <${Icon} name="calendar-days" size=${18} />
    <span class="strong">${what}</span>
    <div class="seg" role="tablist" aria-label="Date filter">${PERIODS.map(([k, l]) =>
      html`<button role="tab" aria-selected=${f.kind === k} class=${f.kind === k ? 'on' : ''} onClick=${() => pick(k)}>${l}</button>`)}</div>
    ${f.kind === 'day' && html`<input class="input" type="date" aria-label="Day" value=${f.day} onInput=${set('day')} />`}
    ${f.kind === 'month' && html`<input class="input" type="month" aria-label="Month" value=${f.month} onInput=${set('month')} />`}
    ${f.kind === 'range' && html`<label class="row small muted">From <input class="input" type="date" aria-label="From" value=${f.from} onInput=${set('from')} /></label>
      <label class="row small muted">To <input class="input" type="date" aria-label="To" value=${f.to} min=${f.from} onInput=${set('to')} /></label>`}
    ${f.kind !== 'all' && html`<button class="btn sm" style="margin-left:auto" onClick=${() => setF((x) => ({ ...x, kind: 'all' }))}>Clear filter</button>`}
    ${children && html`<div style=${f.kind === 'all' ? 'margin-left:auto' : ''}>${children}</div>`}
  </div>`;
}

// Page numbers: all of them up to 7 pages, then 1 … 6 7 8 … 20.
const pageList = (page, pages) => {
  if (pages <= 7) return Array.from({ length: pages }, (_, k) => k + 1);
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  const out = []; let last = 0;
  for (const n of [...keep].sort((a, b) => a - b)) { if (n - last > 1) out.push('…'); out.push(n); last = n; }
  return out;
};

function usePages(rows, resetKey) {
  const [page, setPage] = useState(1);
  const [per, setPer] = useState(10);
  useEffect(() => setPage(1), [resetKey, per]);
  const pages = Math.max(1, Math.ceil(rows.length / per));
  const cur = Math.min(page, pages);
  return { rows: rows.slice((cur - 1) * per, cur * per), page: cur, pages, per, setPage, setPer, total: rows.length };
}

function Pager({ p, noun }) {
  if (p.total === 0) return null;
  const from = (p.page - 1) * p.per + 1, to = Math.min(p.page * p.per, p.total);
  return html`<nav class="pager" aria-label="Pages">
    <span class="muted">Showing <b>${from}–${to}</b> of <b>${p.total}</b> ${noun}</span>
    <div class="pages">
      <button class="btn sm" disabled=${p.page === 1} onClick=${() => p.setPage(p.page - 1)}>‹ Previous</button>
      ${pageList(p.page, p.pages).map((n) => n === '…' ? html`<span class="muted gap">…</span>`
        : html`<button class=${`btn sm pg ${n === p.page ? 'on' : ''}`} aria-current=${n === p.page ? 'page' : undefined} onClick=${() => p.setPage(n)}>${n}</button>`)}
      <button class="btn sm" disabled=${p.page === p.pages} onClick=${() => p.setPage(p.page + 1)}>Next ›</button>
    </div>
    <label class="row muted">Rows per page <select class="input" value=${p.per} onChange=${(e) => p.setPer(Number(e.target.value))}>${[10, 25, 50].map((n) => html`<option value=${n}>${n}</option>`)}</select></label>
  </nav>`;
}

// Payments
// Missed PINs: visits whose check-in or check-out PIN was still not entered when the shift ended, and visits
// whose PINs the family's app holds back because the same nurse has an earlier visit there not finished. Both PINs are
// shown so the care team can give them to the nurse to enter in her app; a visit leaves the list once both are entered.
// The nurse app's admin dashboard (attendance, schedules, leave and profile edits) from the nurse server, inside this page.
// A one-time pass from this server signs it in, so the admin signs in here only.
// tab: the nurse page picked in the sidebar. The frame signs in once; after that a new tab only changes its #page
// (no reload), and the frame tells us when its own links change the page, so the sidebar follows.
function NurseApp({ tab, follow = true }) {
  const [src, setSrc] = useState(null);
  const [err, setErr] = useState(null);
  const base = useRef(null);
  useEffect(() => {
    api('/admin/nurse-pass').then((r) => { base.current = r.url; setSrc(r.url + '/admin/sso?t=' + encodeURIComponent(r.pass) + '&to=' + tab); }, (e) => setErr(e.message));
    const seen = (e) => {
      if (!follow || !base.current || e.origin !== new URL(base.current).origin || !NURSE_PAGES.some(([t]) => t === e.data?.nurseTab)) return;
      if (location.hash === '#/nurse-app/' + e.data.nurseTab) return;
      history.replaceState(null, '', '#/nurse-app/' + e.data.nurseTab);
      dispatchEvent(new HashChangeEvent('hashchange'));
    };
    addEventListener('message', seen);
    return () => removeEventListener('message', seen);
  }, []);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } if (base.current) setSrc(base.current + '/admin?embed=1#' + tab); }, [tab]);
  if (err) return html`<div class="alert bad" role="alert">${err}</div>`;
  if (!src) return null;
  return html`<iframe class="nurse-frame" title="Nurse app dashboard" src=${src}></iframe>`;
}

// Nurse requests: new profiles made in the nurse app (here, ProfileRequests), and profile edits and leave (the nurse
// server's pages 'edits' and 'leave', shown here).
const REQ_TABS = [['create', 'Profile creation'], ['edits', 'Profile edits'], ['leave', 'Leave requests']];
// The nurse server's attendance page, shown here as a main page.
const Attendance = () => html`<${NurseApp} tab="attendance" follow=${false} />`;

function NurseRequests() {
  const [tab, setTab] = useState('create');
  const counts = useData('/admin/nurse-requests/count');
  useEffect(() => { const id = setInterval(() => counts.reload(), 30000); return () => clearInterval(id); }, []);
  const waiting = { create: counts.data?.create, edits: counts.data?.edit, leave: counts.data?.leave };
  return html`
    <div class="toolbar"><div class="seg" role="tablist">
      ${REQ_TABS.map(([t, label]) => html`<button role="tab" class=${tab === t ? 'on' : ''} aria-selected=${tab === t} onClick=${() => setTab(t)}>${label}${waiting[t] > 0 && html`<span class="count" aria-label=${`${waiting[t]} waiting`}>${waiting[t]}</span>`}</button>`)}
    </div></div>
    ${tab === 'create' ? html`<${ProfileRequests} />` : html`<${NurseApp} tab=${tab} follow=${false} />`}`;
}

// New nurses who signed up in the nurse app with their own mobile number (the nurse server keeps their profiles in this
// database). Approve adds her to the nurses at once with the details she sent, so the app shows her to families and her
// nurse app lets her in. If a detail needs fixing (e.g. her email), the nurse form opens with her details instead.
function ProfileRequests() {
  const state = useData('/admin/nurse-requests');
  const pros = useData('/admin/pros');
  const [edit, setEdit] = useState(null);
  const [q, setQ] = useState('');
  const [when, setWhen] = useState('');
  const d = state.data;
  if (!d) return html`<${Loading} state=${state} />`;
  const day = (ms) => new Date(ms).toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
  const since = when === '' ? '' : day(Date.now() - Number(when) * 864e5);
  const rows = d.filter((r) => String(r.lastSeen).slice(0, 10) >= since && matches([r.name, r.mobile, r.email], q));
  const approve = async (r) => {
    if (!await ask(`Approve ${r.name || 'this nurse'}? She is added to your nurses now, families can book her, and her nurse app lets her in.`, 'Approve')) return;
    try {
      await api(`/admin/nurse-requests/${r.id}/approve`, { method: 'POST', body: {} });
      toast(`${r.name || 'The nurse'} is added to Nurses.`);
      refreshAll();
    } catch (e) { toast(`${e.message} Check her details and save.`); setEdit({ role: 'nurse', name: r.name, phone: r.mobile, email: r.email }); }
  };
  const dismiss = async (r) => (await ask(`Dismiss ${r.name || 'this request'}? Her nurse app will say her profile was not approved.`, 'Dismiss'))
    && act(() => api(`/admin/nurse-requests/${r.id}`, { method: 'DELETE' }), 'Request dismissed.');
  return html`
    <div class="card">
    <div class="card-tools">
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search</span><input placeholder="Search name, mobile, email" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
      <select class="input" style="width:auto;margin-left:auto" aria-label="Asked on" value=${when} onChange=${(e) => setWhen(e.target.value)}><option value="">All time</option><option value="0">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Name</th><th>Mobile</th><th>Email</th><th>Documents</th><th></th></tr></thead>
      <tbody>${rows.map((r) => html`<tr>
        <td class="strong">${r.name || html`<span class="muted">No name</span>`}</td>
        <td>${r.mobile}</td><td>${r.email}</td>
        <td class="small">${r.documents?.length ? r.documents.map((x) => html`<div><a class="link" href=${x.url} target="_blank" rel="noopener noreferrer">${x.name}</a></div>`) : html`<span class="muted">None</span>`}</td>
        <td style="text-align:right;white-space:nowrap">
          <button class="btn sm primary" onClick=${() => approve(r)}><${Icon} name="user-check" size=${15} />Approve</button>
          <button class="btn sm danger" style="margin-left:6px" onClick=${() => dismiss(r)}>Dismiss</button>
        </td>
      </tr>`)}
      ${d.length > 0 && rows.length === 0 && html`<tr><td colspan="5" class="empty">No requests match your search.</td></tr>`}
      ${d.length === 0 && html`<tr><td colspan="5" class="empty">No new profile requests. A nurse shows up here when she creates her profile in the nurse app.</td></tr>`}</tbody></table></div></div>
    ${edit && html`<${ProForm} pro=${edit} leaves=${pros.data?.leaves ?? []} services=${pros.data?.services ?? []} catalog=${pros.data?.consultation ?? {}} onClose=${() => setEdit(null)} />`}`;
}

function MissedPins() {
  const state = useData('/admin/missed-pins');
  const [q, setQ] = useState('');
  const d = state.data;
  if (!d) return html`<${Loading} state=${state} />`;
  const rows = d.list.filter((m) => matches([m.nurse, m.nurseId, m.nursePhone, m.family, m.customerId, m.familyPhone, m.bookingId, m.date, fmtDate(m.date, 'short')], q));
  const pinCell = (pin, done) => (done ? html`<span class="small muted">Entered ${fmtTime(done)}</span>` : html`<b class="num" style="font-size:16px;letter-spacing:2px">${pin}</b>`);
  const why = (m) => (m.why === 'held' ? ['', `Waiting for ${fmtDate(m.blockedBy, 'short')}`] : m.step === 'check-out' ? ['bad', 'Check-out missed'] : ['bad', 'Check-in & check-out missed']); // listed only after the shift ended: no check-in means neither
  return html`
    <div class="toolbar">
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search</span><input placeholder="Search nurse, family, mobile, booking ID, date" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
      <span class="muted" style="margin-left:auto">${rows.length} visit${rows.length === 1 ? '' : 's'}</span>
    </div>
    <div class="card table-wrap"><table>
      <thead><tr><th>Shift</th><th>Nurse</th><th>Family</th><th>Check-in PIN</th><th>Check-out PIN</th><th>Status</th></tr></thead>
      <tbody>${rows.map((m) => html`<tr key=${`${m.bookingId}-${m.date}`}>
        <td><div class="strong">${fmtDate(m.date, 'short')}</div><div class="small muted">${fmtTimeRange(m.start, m.end)}</div></td>
        <td><div class="strong">${m.nurse}</div>${m.nursePhone && html`<a class="link small" href=${`tel:${m.nursePhone}`}>${m.nursePhone}</a>`}</td>
        <td><div class="strong">${m.family}</div>${m.familyPhone && html`<a class="link small" href=${`tel:${m.familyPhone}`}>${m.familyPhone}</a>`}</td>
        <td>${pinCell(m.checkInPin, m.checkedInAt)}</td>
        <td>${pinCell(m.checkOutPin, null)}</td>
        <td><span class=${`chip ${why(m)[0]}`}>${why(m)[1]}</span></td>
      </tr>`)}
      ${rows.length === 0 && html`<tr><td colspan="6" class="empty">${d.list.length ? 'No missed PINs match your search.' : 'No missed PINs.'}</td></tr>`}</tbody></table></div>`;
}

// =================================================================================================
// Travel allowance: the bills and requests nurses send from the nurse app. A bill that was read cleanly is added at
// once; a bill with a problem, and every request, waits for approval (the sidebar badge counts them).
const TRAVEL_PERIODS = [['day', 'Today'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Date range']];
const travelState = (x) => x.state === 'added' || x.status === 'approved' ? ['ok', x.paid ? 'Paid' : x.status ? 'Approved' : 'Added']
  : x.state === 'waiting' || x.status === 'waiting' ? ['warn', 'Waiting for approval'] : ['bad', 'Rejected'];
const travelWaits = (x) => x.state === 'waiting' || x.status === 'waiting';
// Money a document adds: a counted bill, or an approved request with an amount (as the nurse server pays it).
const travelMoney = (x) => (x.kind === 'bill' ? x.state === 'added' : x.status === 'approved') ? x.amount ?? 0 : 0;
function TravelAllowance() {
  const state = useData('/admin/travel');
  const pros = useData('/admin/pros').data;
  const today = useToday() ?? realNowIST().date;
  const [per, setPer] = useState('day'); // today by default
  const [range, setRange] = useState(null);
  const [docs, setDocs] = useState(null); // { id, date? }: the nurse whose documents are open (date: only that day)
  const [photo, setPhoto] = useState(null); // the bill open large
  const [deciding, setDeciding] = useState(null); // { x, approve }
  const nurses = (pros?.pros ?? []).filter((p) => p.role === 'nurse');
  const nurse = (id) => nurses.find((p) => p.id === id) ?? { id, name: id, staffId: '' };
  if (!state.data) return html`<${Loading} state=${state} />`;
  const cu = range ?? { from: `${today.slice(0, 7)}-01`, to: today };
  const [from, to] = rpPeriod(per, today, cu);
  const label = { day: 'today', week: 'this week', month: 'this month' }[per] ?? rpLabel(from, to);
  const setC = (key) => (e) => e.target.value && setRange((x) => { const y = { ...(x ?? cu), [key]: e.target.value }; if (y.from > y.to) key === 'from' ? (y.to = y.from) : (y.from = y.to); return y; });
  const all = [...state.data.bills.map((b) => ({ ...b, kind: 'bill' })), ...state.data.requests.map((r) => ({ ...r, kind: 'request' }))]
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  // Rejected bills and requests add nothing, so they are not listed or counted.
  const rows = all.filter((x) => x.date >= from && x.date <= to && (x.kind === 'bill' ? x.state : x.status) !== 'rejected');
  const sum = (l) => l.reduce((a, x) => a + travelMoney(x), 0);
  const waiting = all.filter(travelWaits); // every day, so nothing waiting is missed
  const waitSum = waiting.reduce((a, x) => a + (x.amount ?? 0), 0);
  const ids = [...new Set(rows.map((x) => x.nurseId))];
  const byNurse = ids.map((id) => ({ p: nurse(id), l: rows.filter((x) => x.nurseId === id) })).sort((a, b) => a.p.name.localeCompare(b.p.name));
  const what = (x) => x.kind === 'bill'
    ? html`<div>Bill${x.why && html`<span class="small bad-text"> · ${x.why}</span>`}</div>${x.state === 'rejected' && x.note && html`<div class="small muted">${x.note}</div>`}`
    : html`<div>Request · ${x.label}${x.sameBill && x.status === 'waiting' && html`<span class="small bad-text"> · Same amount as her bill that day</span>`}</div><div class="small muted">${x.details}</div>${x.status === 'rejected' && x.reply && html`<div class="small muted">Reply: ${x.reply}</div>`}`;
  const amt = (x) => x.amount != null ? rupees(x.amount) : html`<span class="muted">${x.kind === 'bill' ? 'Not read' : '—'}</span>`;
  // A bill's photo, or the photo she sent with a request.
  const photoSrc = (x) => x.kind === 'bill' ? `/api/admin/travel/photo?id=${x.id}` : `/api/admin/travel/request-photo?id=${x.id}`;
  const thumb = (x) => x.kind === 'bill' || x.hasPhoto ? html`<button class="ticket-thumb" aria-label=${x.kind === 'bill' ? 'Open the bill photo' : 'Open the photo sent with the request'} onClick=${() => setPhoto(x)}><img src=${photoSrc(x)} alt="" loading="lazy" /></button>` : html`<span class="small muted">—</span>`;
  const yesNo = (x) => html`<button class="btn sm primary" onClick=${() => setDeciding({ x, approve: true })}>Approve</button> <button class="btn sm" onClick=${() => setDeciding({ x, approve: false })}>Reject</button>`;
  // One nurse's documents on one day (the waiting table), not rejected.
  const dayDocs = (id, date) => all.filter((y) => y.nurseId === id && y.date === date && (y.kind === 'bill' ? y.state : y.status) !== 'rejected');
  const open = docs && (docs.date ? { p: nurse(docs.id), l: dayDocs(docs.id, docs.date) } : byNurse.find((n) => n.p.id === docs.id));
  const docsBtn = (n, onClick) => html`<button class="btn sm" onClick=${onClick}><${Icon} name="image" size=${14} />${n} document${n === 1 ? '' : 's'}</button>`;
  return html`
    <div class="card period">
      <${Icon} name="calendar-days" size=${18} /><span class="strong">Travel date</span>
      <div class="seg" role="tablist" aria-label="Date filter">${TRAVEL_PERIODS.map(([k, l]) =>
        html`<button role="tab" aria-selected=${per === k} class=${per === k ? 'on' : ''} onClick=${() => setPer(k)}>${l}</button>`)}</div>
      ${per === 'custom' && html`<label class="row small muted">From <input class="input" type="date" aria-label="From" value=${cu.from} onInput=${setC('from')} /></label>
        <label class="row small muted">To <input class="input" type="date" aria-label="To" value=${cu.to} min=${cu.from} onInput=${setC('to')} /></label>`}
    </div>
    <div class="kpis" style="grid-template-columns:repeat(2,1fr)">
      <${Kpi} icon="bus" label=${`Travel allowance · ${label}`} value=${rupees(sum(rows))} sub=${`${rows.filter((x) => travelMoney(x) > 0).length} added`} />
      <${Kpi} icon="clock" label="Waiting for approval" value=${rupees(waitSum)} alerting=${waiting.length > 0} sub=${`${waiting.length} waiting · not added yet`} />
    </div>
    ${waiting.length > 0 && html`<div class="card table-wrap" style="margin-bottom:16px">
      <div class="card-h"><b>Waiting for approval</b><span class="small muted">The money is added only when you approve.</span></div>
      <table><thead><tr><th>Date</th><th>Nurse</th><th>What</th><th style="text-align:right">Amount</th><th>Bill</th><th></th></tr></thead>
      <tbody>${waiting.map((x) => html`<tr key=${x.kind + x.id}>
        <td class="small">${fmtDate(x.date, 'short')} ${x.date.slice(0, 4)}</td><td class="strong">${nurse(x.nurseId).name}</td><td>${what(x)}</td>
        <td class="num strong" style="text-align:right">${amt(x)}</td><td>${thumb(x)}</td>
        <td style="text-align:right;white-space:nowrap">${yesNo(x)}</td></tr>`)}</tbody></table></div>`}
    <div class="card table-wrap"><table>
      <thead><tr><th>Nurse ID</th><th>Nurse name</th><th>Documents</th><th style="text-align:right">Total money</th></tr></thead>
      <tbody>${byNurse.map(({ p, l }) => { const w = l.filter(travelWaits); return html`<tr key=${p.id}>
        <td class="small strong">${p.staffId || html`<span class="muted" style="font-weight:400">${p.id}</span>`}</td>
        <td><div class="row">${p.role && html`<${Avatar} person=${p} size=${32} />`}<span class="strong">${p.name}</span></div></td>
        <td>${docsBtn(l.length, () => setDocs({ id: p.id }))}
          ${w.length > 0 && html` <span class="chip warn">${w.length} waiting</span>`}</td>
        <td class="num strong" style="text-align:right">${rupees(sum(l))}
          ${w.some((x) => x.amount > 0) && html`<div class="small muted" style="font-weight:400">+ ${rupees(w.reduce((a, x) => a + (x.amount ?? 0), 0))} waiting</div>`}</td>
      </tr>`; })}
      ${byNurse.length === 0 && html`<tr><td colspan="4" class="empty">No travel bills ${label === 'today' ? 'today' : `for ${label}`}.</td></tr>`}</tbody></table></div>
    ${open && !photo && !deciding && html`<${Modal} wide title=${`${open.p.name} · documents · ${docs.date ? fmtDate(docs.date, 'long') : label}`} onClose=${() => setDocs(null)}>
      <div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>What</th><th style="text-align:right">Amount</th><th>Bill</th><th>Status</th><th></th></tr></thead>
        <tbody>${open.l.map((x) => html`<tr key=${x.kind + x.id}>
          <td class="small">${fmtDate(x.date, 'short')} ${x.date.slice(0, 4)}</td><td>${what(x)}</td>
          <td class="num strong" style="text-align:right">${amt(x)}</td><td>${thumb(x)}</td>
          <td><span class=${`chip ${travelState(x)[0]}`}>${travelState(x)[1]}</span></td>
          <td style="text-align:right;white-space:nowrap">${travelWaits(x) && yesNo(x)}</td>
        </tr>`)}</tbody></table></div><//>`}
    ${photo && html`<${Modal} wide title=${`${nurse(photo.nurseId).name} · ${fmtDate(photo.date, 'long')}${photo.amount != null ? ` · ${rupees(photo.amount)}` : ''}`} onClose=${() => setPhoto(null)}>
      <img class="ticket-big" src=${photoSrc(photo)} alt=${photo.kind === 'bill' ? 'Travel bill photo' : 'Photo sent with the request'} /><//>`}
    ${deciding && html`<${TravelDecide} ...${deciding} who=${nurse(deciding.x.nurseId).name} onClose=${() => setDeciding(null)} />`}`;
}

// Approve (a bill needs its amount: the one read is filled in) or reject (with the reason she will see).
function TravelDecide({ x, approve, who, onClose }) {
  const [v, setV] = useState(approve && x.kind === 'bill' && x.amount != null ? String(x.amount) : '');
  const [busy, setBusy] = useState(false);
  const needs = approve ? x.kind === 'bill' : true;
  const ok = !needs || (approve ? /^\d{1,5}(\.\d{1,2})?$/.test(v.trim()) && Number(v) > 0 : v.trim().length >= 3);
  const save = async () => {
    setBusy(true);
    // A request is approved with the amount shown here: if the nurse changed it meanwhile, the server refuses.
    const body = x.kind === 'bill' ? { id: x.id, approve, ...(approve ? { amount: v.trim() } : { note: v }) } : { id: x.id, approve, reply: v, amount: x.amount ?? null };
    if (await act(() => api(`/admin/travel/${x.kind}`, { method: 'POST', body }), approve ? 'Approved: the money is added.' : 'Rejected.')) onClose(); else setBusy(false);
  };
  return html`<${Modal} title=${`${approve ? 'Approve' : 'Reject'} ${x.kind === 'bill' ? 'bill' : 'request'} · ${who} · ${fmtDate(x.date, 'short')}`} onClose=${onClose}
    footer=${html`<span class="grow"></span><button class="btn" onClick=${onClose}>Cancel</button><button class=${`btn ${approve ? 'primary' : 'danger'}`} disabled=${!ok || busy} onClick=${save}>${approve ? 'Approve' : 'Reject'}</button>`}>
    ${x.kind === 'request' && html`<p style="margin-top:0"><b>${x.label}</b>${x.amount != null ? ` · ${rupees(x.amount)}` : ''}<br /><span class="muted">${x.details}</span></p>`}
    ${x.kind === 'bill' && x.why && html`<p style="margin-top:0" class="small bad-text">${x.why}</p>`}
    ${x.sameBill && html`<p class="small bad-text">She already sent a bill for ${rupees(x.amount)} that day. If it is the same bill, reject this request so it is not paid twice.</p>`}
    ${needs && (approve
      ? html`<label class="f">Amount (₹)<input class="input" inputmode="decimal" placeholder="e.g. 41.50" value=${v} onInput=${(e) => setV(e.target.value)} /></label>`
      : html`<label class="f">Reason (the nurse sees this)<input class="input" maxlength="200" placeholder=${x.kind === 'bill' ? 'e.g. Too blurry to read' : 'e.g. No bill for this trip'} value=${v} onInput=${(e) => setV(e.target.value)} /></label>`)}
    ${approve && x.kind === 'request' && html`<p class="small muted">${x.amount != null ? `${rupees(x.amount)} is added to her travel allowance.` : 'No amount: nothing is added. Her bills for this day can then be added.'}</p>`}
  <//>`;
}

function Payments() {
  const state = useData('/admin/payments');
  const today = useToday();
  const [period, setPeriod, pickPeriod] = usePeriod(today);
  const [q, setQ] = useState('');
  // Payments for cancelled bookings are left out (refunded ones stay, so refunds still add up).
  const d = state.data?.filter((p) => !(p.bookingCancelled && p.status === 'paid'));
  const rows = (d ?? []).filter((p) => inPeriod(p.date, period));
  const shown = rows.filter((p) => matches([p.invoiceNo, p.id, p.bookingId, p.extendsBookingId, p.customer, p.service, p.option, p.pro, p.method, p.status, p.amount], q));
  const pg = usePages(shown, JSON.stringify(period) + q);
  if (!d) return html`<${Loading} state=${state} />`;
  const sum = (l, st) => l.filter((p) => p.status === st).reduce((a, p) => a + p.amount, 0);
  const all = period.kind === 'all', label = all ? '' : periodLabel(period);
  return html`
    <${PeriodFilter} f=${period} setF=${setPeriod} pick=${pickPeriod} what="Payment date">
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search payments</span><input placeholder="Search invoice, booking ID, family, service" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
    <//>
    <div class="kpis" style="grid-template-columns:repeat(3,1fr)">
      <${Kpi} icon="indian-rupee" label=${all ? 'Collected, all time' : `Collected · ${label}`} value=${rupees(sum(rows, 'paid'))} />
      <${Kpi} icon="refresh-cw" label=${all ? 'Refunded, all time' : `Refunded · ${label}`} value=${rupees(sum(rows, 'refunded'))} />
      <${Kpi} icon="receipt" label=${all ? 'Payments' : `Payments · ${label}`} value=${rows.length} />
    </div>
    <div class="card table-wrap"><table>
      <thead><tr><th>Date</th><th>Booking ID</th><th>Payment ID</th><th>Family</th><th>Service</th><th>Professional</th><th>Method</th><th style="text-align:right">Amount</th><th>Status</th><th>Invoice</th></tr></thead>
      <tbody>${pg.rows.map((p) => html`<tr>
        <td class="small">${fmtDate(p.date, 'short')} ${p.date.slice(0, 4)}</td>
        <td class="small">${p.bookingId}</td>
        <td class="small strong">${p.invoiceNo ?? p.id}</td>
        <td>${p.customer}</td>
        <td><div>${p.service}</div><div class="small muted">${[p.extendsBookingId ? `Extension of ${p.extendsBookingId}` : p.option, p.shiftType && cap(p.shiftType)].filter(Boolean).join(' · ')}</div></td>
        <td>${p.pro ?? '—'}</td><td>${p.method ?? '—'}</td>
        <td class="num strong" style="text-align:right">${rupees(p.amount)}</td>
        <td><${StatusChip} status=${p.status} /></td>
        <td><${InvoiceButton} id=${p.id} /></td>
      </tr>`)}
      ${shown.length === 0 && html`<tr><td colspan="10" class="empty">${rows.length ? 'No payments match your search.' : `No payments for ${periodLabel(period)}.`}</td></tr>`}</tbody></table></div>
    <${Pager} p=${pg} noun="payments" />`;
}

// Families who paid for at least one service. Active: visits or sessions still to come. Repeat: more than one purchase.
function PaidCustomers() {
  const state = useData('/admin/paid-customers');
  const [q, setQ] = useState('');
  const [stage, setStage] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);
  const d = state.data;
  const rows = (d ?? []).filter((c) => (!stage || c.stage === stage) && (!status || c.status === status) && matches([c.id, c.name, c.area, c.mobile, ...c.services.map((s) => s.name)], q));
  const pg = usePages(rows, q + stage + status);
  if (open) return html`<${CustomerProfile} id=${open.id} onBack=${() => setOpen(null)} />`;
  if (!d) return html`<${Loading} state=${state} />`;
  return html`
    <div class="kpis" style="grid-template-columns:repeat(3,1fr)">
      <${Kpi} icon="wallet" label="Total paid customers" value=${d.length} />
      <${Kpi} icon="user-check" label="Active customers" value=${d.filter((c) => c.status === 'active').length} />
      <${Kpi} icon="repeat" label="Repeat customers" value=${d.filter((c) => c.purchases > 1).length} />
    </div>
    <div class="card">
    <div class="card-tools">
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search</span><input placeholder="Search name, customer ID, service" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
      <select class="input" style="width:auto;margin-left:auto" aria-label="Care stage" value=${stage} onChange=${(e) => setStage(e.target.value)}><option value="">All stages</option><option value="Pregnancy">Pregnancy</option><option value="Postpartum">Postpartum</option></select>
      <select class="input" style="width:auto" aria-label="Status" value=${status} onChange=${(e) => setStatus(e.target.value)}><option value="">All statuses</option><option value="active">Active</option><option value="completed">Completed</option></select>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>ID</th><th>Name</th><th>Care stage</th><th>Services purchased</th><th style="text-align:right">Total paid</th><th style="text-align:right">Purchases</th><th>Status</th><th></th></tr></thead>
      <tbody>${pg.rows.map((c) => html`<tr class="click" tabindex="0" onClick=${() => setOpen(c)} onKeyDown=${(e) => e.key === 'Enter' && setOpen(c)}>
        <td class="small strong">${c.id}</td>
        <td>${c.name}</td>
        <td>${c.stage ?? html`<span class="muted">—</span>`}</td>
        <td><div class="svc-chips">${c.services.map((s) => html`<span class=${`chip ${s.nursing ? 'lav' : ''}`}>${s.name} × ${s.n}</span>`)}</div></td>
        <td class="num strong" style="text-align:right">${rupees(c.paid)}</td>
        <td class="num" style="text-align:right">${c.purchases}</td>
        <td>${c.status === 'active' ? html`<span class="chip ok">Active</span>` : html`<span class="chip">Completed</span>`}</td>
        <td class="muted" style="width:28px" aria-hidden="true"><${Icon} name="chevron-right" size=${16} /></td>
      </tr>`)}
      ${rows.length === 0 && html`<tr><td colspan="8" class="empty">${d.length ? 'No customer matches.' : 'No paid customers yet.'}</td></tr>`}</tbody></table></div></div>
    <${Pager} p=${pg} noun="customers" />`;
}

// A paid customer's profile: services (sessions or nurse days done and left), purchases, payments, contact details.
const PROFILE_TABS = [['services', 'Services'], ['history', 'Purchase history'], ['payments', 'Payments'], ['profile', 'Profile']];
function CustomerProfile({ id, onBack }) {
  const state = useData(`/admin/paid-customers/${encodeURIComponent(id)}`);
  const [tab, setTab] = useState('services');
  const [q, setQ] = useState('');
  const d = state.data;
  const back = html`<button class="btn sm" style="margin-bottom:14px" onClick=${onBack}><${Icon} name="chevron-left" size=${15} />Paid customers</button>`;
  if (!d) return html`${back}<${Loading} state=${state} />`;
  const c = d.customer;
  const chip = (on) => on ? html`<span class="chip ok">Active</span>` : html`<span class="chip">Completed</span>`;
  const day = (x) => x ? `${fmtDate(String(x).slice(0, 10), 'short')} ${String(x).slice(0, 4)}` : '—';
  const history = d.history.filter((h) => matches([h.date, day(h.date), h.bookingId, h.service, h.option, h.pro, h.amount, h.bookingStatus], q));
  const svcs = d.services.filter((s) => matches([s.name, s.plan, ...s.people], q));
  const pays = d.payments.filter((p) => matches([p.date, day(p.date), p.invoiceNo, p.bookingId, p.method, p.amount, p.status], q));
  const none = (n, what) => n === 0 && html`<div class="empty">${q ? `No ${what} match your search.` : `No ${what} yet.`}</div>`;
  return html`${back}
    <div class="row" style="gap:16px;margin-bottom:18px">
      <${Avatar} person=${{ name: c.name }} size=${60} />
      <div><div class="row" style="gap:10px"><h2 style="margin:0;font-size:24px">${c.name}</h2>${chip(c.active)}</div>
        <div class="muted">${c.id}${c.stage ? ` · ${c.stage}` : ''}</div></div>
    </div>
    <div class="kpis" style="grid-template-columns:repeat(3,1fr)">
      <${Kpi} icon="wallet" label="Total paid" value=${rupees(d.paid)} />
      <${Kpi} icon="receipt" label="Purchases" value=${d.purchases} />
      <${Kpi} icon="calendar" label="Customer since" value=${day(d.since)} />
    </div>
    <div class="card">
      <div class="ptabs" role="tablist">${PROFILE_TABS.map(([t, label]) => html`<button role="tab" class=${tab === t ? 'on' : ''} aria-selected=${tab === t} onClick=${() => setTab(t)}>${label}</button>`)}
        ${tab !== 'profile' && html`<label class="search" style="margin-left:auto;align-self:center"><${Icon} name="search" size=${16} /><span class="sr">Search</span><input placeholder=${tab === 'services' ? 'Search service, expert, nurse' : 'Search booking ID, payment ID, service'} value=${q} onInput=${(e) => setQ(e.target.value)} /></label>`}</div>
      <div style="padding:20px">
      ${tab === 'services' && html`${none(svcs.length, 'services')}<div class="svc-grid">${svcs.map((s) => html`<div class="svc-card">
        <div class="row"><div class="svc-i"><${Icon} name=${s.unit === 'days' ? 'baby' : 'heart'} size=${18} /></div>
          <div class="grow"><div class="strong" style="font-size:16px">${s.name}</div><div class="small muted">${s.plan ?? `${s.purchases} purchase${s.purchases > 1 ? 's' : ''}`}</div></div>${chip(s.active)}</div>
        ${s.extensions?.length > 0 && html`<div class="svc-ext"><${Icon} name="calendar-plus" size=${14} />Extended ${s.extensions.map((x) => `+${x.days} days`).join(', ')}</div>`}
        <dl class="svc-facts"><div><dt>${s.unit === 'days' ? 'Nurse' : 'Expert'}</dt><dd>${s.people.join(', ') || '—'}</dd></div>
          <div><dt>${s.unit === 'days' ? 'Days remaining' : 'Remaining sessions'}</dt><dd>${s.left}</dd></div></dl>
        <div class="row small"><span class="grow muted">${s.unit === 'days' ? 'Days completed' : 'Sessions completed'}</span><b class="num">${s.done} / ${s.total}</b></div>
        <div class="svc-bar"><i style=${`width:${s.total ? Math.round((s.done / s.total) * 100) : 0}%`}></i></div>
      </div>`)}</div>`}
      ${tab === 'history' && html`
        <div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Booking ID</th><th>Service</th><th>Professional</th><th style="text-align:right">Amount</th><th>Status</th></tr></thead>
        <tbody>${history.length === 0 && html`<tr><td colspan="6" class="empty">${q ? 'No purchases match your search.' : 'No purchases yet.'}</td></tr>`}${history.map((h) => html`<tr><td class="small">${day(h.date)}</td><td class="small">${h.bookingId}</td>
          <td><div>${h.service}</div>${h.option && html`<div class="small muted">${h.option}</div>`}</td><td>${h.pro ?? '—'}</td>
          <td class="num strong" style="text-align:right">${rupees(h.amount)}</td><td><${StatusChip} status=${h.bookingStatus} /></td></tr>`)}</tbody></table></div>`}
      ${tab === 'payments' && html`<div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Payment ID</th><th>Booking ID</th><th>Method</th><th style="text-align:right">Amount</th><th>Status</th><th>Invoice</th></tr></thead>
        <tbody>${pays.length === 0 && html`<tr><td colspan="7" class="empty">${q ? 'No payments match your search.' : 'No payments yet.'}</td></tr>`}${pays.map((p) => html`<tr><td class="small">${day(p.date)}</td><td class="small strong">${p.invoiceNo}</td><td class="small">${p.bookingId}</td>
          <td>${p.method ?? '—'}</td><td class="num strong" style="text-align:right">${rupees(p.amount)}</td><td><${StatusChip} status=${p.status} /></td><td><${InvoiceButton} id=${p.id} /></td></tr>`)}</tbody></table></div>`}
      ${tab === 'profile' && html`<dl class="pfacts">
        ${[['Customer ID', c.id], ['Care stage', c.stage], ['Name', c.name], ['Location', c.area && `${c.area}, Bengaluru`], ['Mobile', c.mobile], ['First purchase', d.since && day(d.since)], ['Email', c.email]]
          .map(([k, v]) => html`<div><dt>${k}</dt><dd>${v || '—'}</dd></div>`)}</dl>`}
      </div>
    </div>`;
}

// Families who signed up but have not booked any service or session yet. "Delete" removes the account from the database.
// =================================================================================================
// Reports: one period (a day, week, month, year or chosen dates) across five views of the business.
const RP_VIEWS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['custom', 'Custom']];
const RP_TABS = [['sales', 'Sales'], ['care', 'Nurse visits'], ['financials', 'Money']];
const monthEnd = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
const shiftMonth = (d, n) => { const t = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1 + n, 1)); return t.toISOString().slice(0, 10); };
function rpPeriod(view, d, custom) {
  if (view === 'week') { const s = addDays(d, -((dow(d) + 6) % 7)); return [s, addDays(s, 6)]; } // Monday to Sunday
  if (view === 'month') return [`${d.slice(0, 7)}-01`, monthEnd(d.slice(0, 7))];
  if (view === 'year') return [`${d.slice(0, 4)}-01-01`, `${d.slice(0, 4)}-12-31`];
  if (view === 'custom') return [custom.from, custom.to];
  return [d, d];
}
const rpLabel = (from, to) => from === to ? fmtDate(from, 'full')
  : from.slice(0, 4) === to.slice(0, 4) ? `${fmtDate(from, 'short')} – ${fmtDate(to, 'short')} ${to.slice(0, 4)}` : `${fmtDate(from, 'full')} – ${fmtDate(to, 'full')}`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

// The open tab's report for the period as a printable page: previewed first, then
// printed from the preview frame so the print window saves it as a PDF (the same way as invoices).
// tab: which tab's report (sales, care or financials) — only that one is put in the PDF.
const RP_TITLE = { sales: 'Sales report', care: 'Nurse visits report', financials: 'Money report' };
function reportDocument(d, tab) {
  const s = d.sales, c = d.care, f = d.financials, pk = d.packageDetail, period = rpLabel(d.from, d.to);
  const kpis = (l) => `<div class="kpis">${l.map(([k, v, sub]) => `<div class="kpi"><p class="k">${esc(k)}</p><p class="v">${esc(v)}</p>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}</div>`).join('')}</div>`;
  const table = (title, head, rows, right = [], empty = 'Nothing in this period.') => `<h3>${esc(title)}</h3><table class="t"><thead><tr>${head.map((x, i) => `<th${right.includes(i) ? ' class="r"' : ''}>${esc(x)}</th>`).join('')}</tr></thead>
    <tbody>${rows.length ? rows.map((r) => `<tr>${r.map((x, i) => `<td${right.includes(i) ? ' class="r"' : ''}>${esc(x)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${head.length}" class="empty">${esc(empty)}</td></tr>`}</tbody></table>`;
  const date = (x) => `${fmtDate(x, 'short')} ${x.slice(0, 4)}`;
  const visits = (c.byDay ?? []).flatMap((x) => x.list.map((v) => [date(x.date), v.nurse, v.customer, v.area || '—', `${cap(v.shiftType)} · ${fmtTimeRange(v.start, v.end)}`]));
  const pkgTable = (title, p) => table(title, ['Package', 'Number sold'], p.rows.map((r) => [r.label, r.count]), [1]);
  const noDaily = '<p class="note">Day-by-day lists are shown for periods of up to two months.</p>';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Cradlewell ${esc(RP_TITLE[tab].toLowerCase())} · ${esc(period)}</title><style>
@page{size:A4;margin:0}
body{margin:0;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#1F1B2D;font-size:12.5px;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}
*{box-sizing:border-box}p{margin:0}
.pg{width:100%;border-collapse:collapse}.pg>thead td,.pg>tfoot td{height:12mm;padding:0}.pg>tbody>tr>td{padding:0 12mm}
.top{display:flex;justify-content:space-between;align-items:center;padding-bottom:12px;border-bottom:1px solid #E4E8F5}
.brand-row{display:flex;align-items:center;gap:10px}.logo{width:38px}.brand{font-size:24px;font-weight:700;color:#5674FC;letter-spacing:-.5px}
.title{text-align:right}.title h1{margin:0 0 2px;font-size:16px;letter-spacing:.5px;text-transform:uppercase}.muted{color:#6B6578}
h2{font-size:16px;color:#5674FC;margin:22px 0 10px;padding-bottom:6px;border-bottom:2px solid #EEF1FF;break-after:avoid}
h3{font-size:13px;margin:14px 0 6px;break-after:avoid}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;break-inside:avoid}.kpi{border:1px solid #E4E8F5;border-radius:8px;padding:8px 10px}
.kpi .k{color:#6B6578;font-size:11.5px}.kpi .v{font-size:17px;font-weight:700;margin-top:2px}.kpi .sub{color:#6B6578;font-size:11px}
.t{width:100%;border-collapse:collapse}.t th{background:#EEF1FF;color:#5674FC;font-weight:600;text-align:left;padding:7px 8px;font-size:11.5px}
.t td{padding:7px 8px;border-bottom:1px solid #E4E8F5}.t tr{break-inside:avoid}.t .r{text-align:right;white-space:nowrap}.empty{color:#6B6578;text-align:center}
.cols{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.note{color:#6B6578;font-size:11.5px;margin-top:8px}
.foot{margin-top:22px;color:#6B6578;font-size:11px;text-align:center}
</style></head><body><table class="pg"><thead><tr><td></td></tr></thead><tfoot><tr><td></td></tr></tfoot><tbody><tr><td>
<div class="top"><div class="brand-row"><img class="logo" src="${INVOICE_LOGO}" alt="" /><p class="brand">Cradlewell</p></div>
  <div class="title"><h1>${esc(RP_TITLE[tab])}</h1><p class="muted">${esc(period)}</p></div></div>
${tab === 'sales' ? `
${kpis([['Bookings', s.count], ['Total sales', rupees(s.amount)], ['Care extensions', s.extensions]])}
${table('Sales by service type', ['Type', 'Bookings', 'Amount'], s.byType.map((x) => [x.name, x.count, rupees(x.amount)]), [1, 2])}
${table('Daily bookings', ['Date', 'Package', 'Number sold', 'Amount'], salesByDay(s.list).map((x) => [date(x.date), x.pkg, x.count, rupees(x.amount)]), [2, 3], 'No bookings were sold in this period.')}
` : tab === 'care' ? `
${kpis([['Total visits', c.visits, `${c.day} day · ${c.night} night`], ['Completed visits', c.done, `${pct(c.done, c.visits)}% checked out`], ['Missed check-outs', c.missed, 'Past visits'], ['Backup nurse visits', c.covered, 'Covered by another nurse']])}
${c.byDay ? table('All nurse visits', ['Date', 'Nurse', 'Family', 'Area', 'Shift time'], visits, [], 'No nurse visits in this period.') : noDaily}
` : `
${kpis([['Money received', rupees(f.collected), `${f.payments} payment${f.payments === 1 ? '' : 's'}`], ['Money returned', rupees(f.refunded), `${f.refunds} refund${f.refunds === 1 ? '' : 's'}`], ['Final amount', rupees(f.collected - f.refunded), 'Received minus returned']])}
${f.byDay ? table('Daily money received', ['Date', 'Amount received'], f.byDay.filter((x) => x.amount).map((x) => [date(x.date), rupees(x.amount)]), [1], 'No money was collected in this period.') : noDaily}
${table('Sales by package type', ['Type', 'Number sold', 'Amount'], [['Pregnancy packages', pk.pregnancy], ['Nursing care packages', pk.nursing], ['Expert sessions', pk.expert]].map(([k, p]) => [k, p.count, rupees(p.amount)]), [1, 2])}
${pkgTable('Nursing packages sold', pk.nursing)}
${pkgTable('Pregnancy packages sold', pk.pregnancy)}
${pkgTable('Expert sessions sold', { rows: pk.expert.rows.filter((r) => r.count) })}
`}
<p class="foot">Cradlewell · report made on ${esc(fmtDate(d.today, 'full'))}</p>
</td></tr></tbody></table></body></html>`;
}
// The previewed report as an Excel file: the same cards and tables, read from the preview,
// with amounts and counts as real numbers so they can be added up in Excel.
function downloadReportExcel(doc, d, tab) {
  const cell = (t) => { t = t.trim(); const m = t.match(/^₹(-?[\d,]+(?:\.\d+)?)$/);
    return m ? { v: Number(m[1].replace(/,/g, '')), s: 2 } : /^-?\d+$/.test(t) ? Number(t) : t; };
  const rows = [[{ v: `Cradlewell ${RP_TITLE[tab]}`, s: 4 }], [rpLabel(d.from, d.to)], []];
  for (const k of doc.querySelectorAll('.kpi')) rows.push([{ v: k.querySelector('.k').textContent, s: 1 }, cell(k.querySelector('.v').textContent), k.querySelector('.sub')?.textContent ?? '']);
  for (const el of doc.querySelectorAll('h3, table.t, .note')) {
    if (el.tagName === 'H3') rows.push([], [{ v: el.textContent, s: 1 }]);
    else if (el.tagName === 'P') rows.push([], [el.textContent]);
    else for (const tr of el.rows) rows.push([...tr.cells].map((c) => (c.tagName === 'TH' ? { v: c.textContent, s: 3 } : cell(c.textContent))));
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(xlsxBlob(RP_TITLE[tab], rows, [26, 24, 22, 18, 26]));
  a.download = `Cradlewell ${RP_TITLE[tab].toLowerCase()} ${d.from}${d.to !== d.from ? ` to ${d.to}` : ''}.xlsx`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function ReportPreview({ d, tab, onClose }) {
  const frame = useRef(null);
  return html`<${Modal} title=${`${RP_TITLE[tab]} preview`} xl onClose=${onClose} footer=${html`
    <button class="btn" onClick=${onClose}>Cancel</button>
    <button class="btn" onClick=${() => downloadReportExcel(frame.current.contentDocument, d, tab)}><${Icon} name="download" size=${16} />Download Excel</button>
    <button class="btn primary" onClick=${() => { frame.current.contentWindow.focus(); frame.current.contentWindow.print(); }}><${Icon} name="download" size=${16} />Download PDF</button>`}>
    <iframe ref=${frame} class="rp-frame" title="Report preview" srcdoc=${reportDocument(d, tab)}></iframe>
  <//>`;
}

function Reports() {
  const today = useToday() ?? realNowIST().date;
  const [view, setView] = useState('day');
  const [day, setDay] = useState(null);
  const [custom, setCustom] = useState(null);
  const [tab, setTab] = useState('sales');
  const [preview, setPreview] = useState(false);
  const d0 = day ?? today, cu = custom ?? { from: `${today.slice(0, 7)}-01`, to: today };
  const [from, to] = rpPeriod(view, d0, cu);
  const state = useData(`/admin/reports?from=${from}&to=${to}`);
  const step = (n) => view === 'custom' ? setCustom({ from: addDays(cu.from, n * (diffD(cu.from, cu.to) + 1)), to: addDays(cu.to, n * (diffD(cu.from, cu.to) + 1)) })
    : setDay(view === 'day' ? addDays(d0, n) : view === 'week' ? addDays(d0, 7 * n) : view === 'month' ? shiftMonth(d0, n) : `${+d0.slice(0, 4) + n}-01-01`);
  const isCurrent = view === 'custom' ? false : rpPeriod(view, today, cu)[0] === from;
  const setC = (k) => (e) => e.target.value && setCustom((x) => { const y = { ...(x ?? cu), [k]: e.target.value }; if (y.from > y.to) k === 'from' ? (y.to = y.from) : (y.from = y.to); return y; });
  const d = state.data?.from === from && state.data?.to === to ? state.data : null;
  return html`
    <div class="card rp-bar">
      <div class="rp-field"><span class="small muted">View by</span>
        <div class="seg" role="tablist" aria-label="View by">${RP_VIEWS.map(([k, l]) => html`<button role="tab" aria-selected=${view === k} class=${view === k ? 'on' : ''} onClick=${() => setView(k)}>${l}</button>`)}</div></div>
      ${view === 'custom' ? html`
        <label class="rp-field"><span class="small muted">From</span><input class="input" type="date" value=${cu.from} onInput=${setC('from')} /></label>
        <label class="rp-field"><span class="small muted">To</span><input class="input" type="date" value=${cu.to} min=${cu.from} onInput=${setC('to')} /></label>`
      : html`<div class="rp-field"><span class="small muted">${view === 'year' ? 'Select year' : view === 'month' ? 'Select month' : view === 'week' ? 'Select week' : 'Select day'}</span>
        <div class="row">
          <button class="btn rp-step" aria-label="Previous" onClick=${() => step(-1)}><${Icon} name="chevron-left" size=${16} /></button>
          ${view === 'month' ? html`<input class="input rp-date" type="month" aria-label="Month" value=${d0.slice(0, 7)} onInput=${(e) => e.target.value && setDay(`${e.target.value}-01`)} />`
          : view === 'year' ? html`<select class="input rp-date" aria-label="Year" value=${d0.slice(0, 4)} onChange=${(e) => setDay(`${e.target.value}-01-01`)}>${Array.from({ length: 6 }, (_, i) => +today.slice(0, 4) - 4 + i).map((y) => html`<option value=${y}>${y}</option>`)}</select>`
          : html`<input class="input rp-date" type="date" aria-label=${view === 'week' ? 'A day in the week' : 'Day'} value=${d0} onInput=${(e) => e.target.value && setDay(e.target.value)} />`}
          <button class="btn rp-step" aria-label="Next" onClick=${() => step(1)}><${Icon} name="chevron-right" size=${16} /></button>
          <button class="btn" disabled=${isCurrent} onClick=${() => setDay(null)}>Current</button>
        </div></div>`}
      <button class="btn primary rp-export" disabled=${!d} onClick=${() => setPreview(true)}><${Icon} name="download" size=${16} />Export</button>
    </div>
    <div class="ptabs rp-tabs" role="tablist">${RP_TABS.map(([t, l]) => html`<button role="tab" aria-selected=${tab === t} class=${tab === t ? 'on' : ''} onClick=${() => setTab(t)}>${l}</button>`)}</div>
    ${!d ? html`<${Loading} state=${state} />` : html`<${({ sales: RpSales, care: RpCare, financials: RpMoney })[tab]} d=${d} />`}
    ${preview && d && html`<${ReportPreview} d=${d} tab=${tab} onClose=${() => setPreview(false)} />`}`;
}
const diffD = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

function RpTable({ title, sub, head, rows, empty, right = [] }) {
  return html`<div class="card"><div class="ov-card-h"><h2>${title}</h2>${sub && html`<div class="small muted">${sub}</div>`}</div>
    <div class="table-wrap"><table class="ov-table"><thead><tr>${head.map((h, i) => html`<th class=${right.includes(i) ? 'r' : ''}>${h}</th>`)}</tr></thead>
    <tbody>${rows.map((r) => html`<tr>${r.map((v, i) => html`<td class=${right.includes(i) ? 'r num' : ''}>${v}</td>`)}</tr>`)}
    ${rows.length === 0 && html`<tr><td colspan=${head.length} class="empty">${empty}</td></tr>`}</tbody></table></div></div>`;
}
// Day-by-day columns (up to two months).
// With onPick, each bar is a button and the picked day is highlighted.
function RpChart({ title, list, value, fmt = (v) => v, onPick, picked }) {
  if (!list) return null;
  const max = Math.max(1, ...list.map(value));
  const Col = onPick ? 'button' : 'div';
  return html`<div class="card" style="margin-bottom:20px"><div class="ov-card-h"><h2>${title}</h2>${onPick && html`<div class="small muted">Click a day to see its visits</div>`}</div>
    <div class="rp-chart" role=${onPick ? null : 'img'} aria-label=${title}>${list.map((x) => html`<${Col} class=${`rp-col${onPick ? ' pick' : ''}${picked === x.date ? ' on' : ''}`}
      title=${`${fmtDate(x.date, 'short')}: ${fmt(value(x))}`} onClick=${onPick && (() => onPick(x.date))} aria-pressed=${onPick ? picked === x.date : null}>
      <span class="rp-v">${value(x) ? fmt(value(x)) : ''}</span><span class="rp-fill" style=${`height:${Math.max(value(x) ? 4 : 0, (value(x) / max) * 100)}%`}></span>
      <span class="rp-x">${list.length <= 16 ? fmtDate(x.date, 'short') : x.date.slice(8)}</span></${Col}>`)}</div></div>`;
}

function RpSales({ d }) {
  const s = d.sales;
  const pg = usePages(salesByDay(s.list), d.from + d.to);
  return html`
    <div class="ov-kpis">
      <${OvKpi} icon="receipt" label="Bookings" value=${s.count} />
      <${OvKpi} icon="indian-rupee" label="Total sales" value=${rupees(s.amount)} />
      <${OvKpi} icon="arrow-left-right" label="Care extensions" value=${s.extensions} />
    </div>
    <div class="rp-1"><${RpTable} title="Sales by service type" head=${['Type', 'Bookings', 'Amount']} right=${[1, 2]} empty="No sales."
      rows=${s.byType.map((x) => [x.name, x.count, rupees(x.amount)])} /></div>
    <${RpTable} title="Daily bookings" head=${['Date', 'Package', 'Number sold', 'Amount']} right=${[2, 3]} empty="No bookings were sold in this period."
      rows=${pg.rows.map((x) => [`${fmtDate(x.date, 'short')} ${x.date.slice(0, 4)}`, html`<span class="strong">${x.pkg}</span>`, x.count, rupees(x.amount)])} />
    <${Pager} p=${pg} noun="rows" />`;
}
// One row per day and package: two families buying the same package on the same day make one row with count 2.
function salesByDay(list) {
  const m = new Map();
  for (const b of list) {
    const k = `${b.date.slice(0, 10)}|${b.pkg}`;
    if (!m.has(k)) m.set(k, { date: b.date.slice(0, 10), pkg: b.pkg, count: 0, amount: 0 });
    const r = m.get(k); r.count += 1; r.amount += b.amount;
  }
  return [...m.values()];
}

function RpCare({ d }) {
  const c = d.care;
  const [pick, setPick] = useState(null);
  // One day selected (Day view): its visits are shown straight away.
  const day = c.byDay?.length === 1 ? c.byDay[0] : c.byDay?.find((x) => x.date === pick);
  return html`
    <div class="ov-kpis">
      <${OvKpi} icon="calendar-check" label="Total visits" value=${c.visits} sub=${`${c.day} day · ${c.night} night`} />
      <${OvKpi} icon="thumbs-up" label="Completed visits" value=${c.done} sub=${`${pct(c.done, c.visits)}% checked out with the family's PIN`} />
      <${OvKpi} icon="key-round" label="Missed check-outs" value=${c.missed} sub="Past visits without a check-out" />
      <${OvKpi} icon="repeat" label="Backup nurse visits" value=${c.covered} sub="Covered by another nurse" />
    </div>
    ${c.byDay && c.byDay.length > 1 && html`<${RpChart} title="Visits per day" list=${c.byDay} value=${(x) => x.visits} picked=${pick} onPick=${(x) => setPick(x === pick ? null : x)} />`}
    ${day && html`<${RpTable} title=${`Nurse visits · ${fmtDate(day.date, 'full')}`} head=${['Nurse', 'Family', 'Area', 'Shift time']} empty="No nurse visits on this day."
      rows=${day.list.map((v) => [html`<span class="strong">${v.nurse}</span>`, v.customer, v.area || '—', `${cap(v.shiftType)} · ${fmtTimeRange(v.start, v.end)}`])} />`}`;
}

function RpMoney({ d }) {
  const f = d.financials, pk = d.packageDetail;
  return html`
    <div class="ov-kpis">
      <${OvKpi} icon="indian-rupee" label="Money received" value=${rupees(f.collected)} sub=${`${f.payments} payment${f.payments === 1 ? '' : 's'}`} />
      <${OvKpi} icon="refresh-cw" label="Money returned" value=${rupees(f.refunded)} sub=${`${f.refunds} refund${f.refunds === 1 ? '' : 's'}`} />
      <${OvKpi} icon="wallet" label="Final amount" value=${rupees(f.collected - f.refunded)} sub="Received minus returned" />
    </div>
    ${f.byDay && f.byDay.length > 1 && html`<${RpChart} title="Daily money received" list=${f.byDay} value=${(x) => x.amount} fmt=${(v) => (v >= 1000 ? `₹${Math.round(v / 100) / 10}k` : rupees(v))} />`}
    <div class="cols-3" style="margin:0 0 20px">
      <${PackageCard} title="Pregnancy packages" when=${rpLabel(d.from, d.to)} p=${pk.pregnancy} />
      <${PackageCard} title="Nursing care packages" when=${rpLabel(d.from, d.to)} p=${pk.nursing} />
      <${PackageCard} title="Expert sessions" when=${rpLabel(d.from, d.to)} p=${pk.expert} />
    </div>`;
}

// Where a family stopped booking (server: /admin/customers, from the app's booking steps and payment orders).
// [label, chip colour]; the furthest steps are the families most worth a call.
const STOP_STEPS = [['Only signed up', ''], ['Looked at services', ''], ['Chose a service', 'info'], ['Picking date & time', 'info'],
  ['Choosing a nurse', 'warn'], ['At review & pay', 'warn'], ['Opened payment, did not pay', 'bad']];
const stopWhen = (ms) => new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
function Families() {
  const state = useData('/admin/customers');
  const [q, setQ] = useState('');
  const [step, setStep] = useState('');
  const [del, setDel] = useState(null);
  const d = state.data && state.data.filter((c) => c.signedUp && c.bookings === 0);
  const rows = (d ?? []).filter((c) => (step === '' || c.stopped.step === Number(step))
    && matches([c.id, c.name, c.mobile, c.email, STOP_STEPS[c.stopped.step][0], c.stopped.service], q));
  const pg = usePages(rows, q + step);
  if (!d) return html`<${Loading} state=${state} />`;
  return html`
    <div class="toolbar">
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search</span><input placeholder="Search ID, name, mobile, email" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
      <select class="input" style="width:auto" aria-label="Status" value=${step} onChange=${(e) => setStep(e.target.value)}>
        <option value="">All statuses</option>${STOP_STEPS.map(([label], i) => html`<option value=${i}>${label} (${d.filter((c) => c.stopped.step === i).length})</option>`)}</select>    </div>
    <div class="card table-wrap"><table>
      <thead><tr><th>ID</th><th>Name</th><th>Mobile</th><th>Email</th><th>Status</th><th></th></tr></thead>
      <tbody>${pg.rows.map((c) => html`<tr>
        <td class="small strong">${c.id}</td>
        <td>${c.name}${c.deleteAsked && html` <span class="chip bad">Asked to delete</span>`}</td>
        <td class="small">${c.mobile || '—'}</td><td class="small">${c.email || '—'}</td>
        <td><span class=${`chip ${STOP_STEPS[c.stopped.step][1]}`}>${STOP_STEPS[c.stopped.step][0]}</span>
          ${(c.stopped.service || c.stopped.at) && html`<div class="small muted" style="margin-top:4px">${[c.stopped.service, c.stopped.at && stopWhen(c.stopped.at)].filter(Boolean).join(' · ')}</div>`}</td>
        <td><button class="btn sm danger" onClick=${() => setDel(c)}><${Icon} name="trash-2" size=${15} />Delete</button></td>
      </tr>`)}
      ${rows.length === 0 && html`<tr><td colspan="6" class="empty">${d.length ? 'No family matches your search.' : 'No families waiting: everyone who signed up has booked.'}</td></tr>`}</tbody></table></div>
    <${Pager} p=${pg} noun="accounts" />
    ${del && html`<${DeleteFamily} c=${del} onClose=${() => setDel(null)} />`}`;
}

// Typing the account ID first, so an account is never deleted by a stray click.
function DeleteFamily({ c, onClose }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const upcoming = c.visitsLeft + c.sessionsLeft;
  const remove = async () => {
    setBusy(true); setErr(null);
    try { await api(`/admin/customers/${encodeURIComponent(c.id)}`, { method: 'DELETE' }); toast(`${c.name}'s account was deleted permanently.`); refreshAll(); onClose(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  const footer = html`<button class="btn" onClick=${onClose}>Keep account</button>
    <button class="btn danger-solid" disabled=${busy || typed.trim() !== c.id} onClick=${remove}><${Icon} name="trash-2" size=${16} />${busy ? 'Deleting…' : 'Delete permanently'}</button>`;
  return html`<${Modal} title=${`Delete ${c.name}'s account`} onClose=${onClose} footer=${footer}>
    <div class="stack">
      <p style="margin:0">This deletes the account and everything linked to it from the database: sign-in, profile, addresses, ${c.bookings} booking${c.bookings === 1 ? '' : 's'}, payments, nurse visits, requests and messages. <b>This cannot be undone.</b></p>
      ${upcoming > 0 && html`<div class="alert bad"><${Icon} name="triangle-alert" /><div>${c.name} still has ${upcoming} upcoming visit${upcoming === 1 ? '' : 's'} or session${upcoming === 1 ? '' : 's'}. They will be cancelled and the nurses' and experts' time freed. Tell the nurses on WhatsApp.</div></div>`}
      ${err && html`<div class="alert bad" role="alert">${err}</div>`}
      <label class="f">Type <b>${c.id}</b> to confirm<input class="input" aria-label="Account ID to confirm" value=${typed} onInput=${(e) => setTyped(e.target.value)} /></label>
    </div>
  <//>`;
}

render(html`<${App} />`, document.getElementById('root'));
