// Cradlewell admin dashboard (Preact + htm, no build step). Data comes from the MySQL API.
import { h, html, render, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import ICONS from './icons.js';
import { fmtDate, fmtTime, fmtTimeRange, fmtDateRuns, addDays, dow, realNowIST, toMin } from '../src/lib/dates.js';

// ---------- small helpers ----------
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const initials = (name = '') => name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

function Icon({ name, size = 18 }) {
  const nodes = ICONS[name] || ICONS.info;
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    nodes.map(([tag, attrs], i) => h(tag, { ...attrs, key: i })));
}

function Avatar({ person, size = 36 }) {
  const [broken, setBroken] = useState(false);
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size / 2.8)}px`;
  if (person?.photo && !broken) return html`<img class="avatar" src=${`/${person.photo}`} alt="" style=${style} onError=${() => setBroken(true)} />`;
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

function Loading({ state }) {
  if (state.error) return html`<div class="error-box"><b>Could not load.</b> ${state.error}</div>`;
  return html`<div class="empty">Loading…</div>`;
}

// ---------- router ----------
const PAGES = [
  ['/', 'Overview', 'layout-dashboard'],
  ['/nurses', 'Nurse availability', 'calendar-days'],
  ['/experts', 'Experts', 'calendar-clock'],
  ['/team', 'Nurses & experts', 'users'],
  ['/services', 'Services & offers', 'stethoscope'],
  ['/payments', 'Payments', 'indian-rupee'],
  ['/families', 'Families', 'house'],
  ['/missed-pins', 'Missed PINs', 'key-round'],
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
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 3600); return () => clearTimeout(t); }, [msg]);

  const missed = useData(auth ? '/admin/missed-pins' : null);
  serverToday = useData(auth ? '/admin/me' : null).data?.now?.date; // pages re-render with App, so they see a new date
  if (auth === null) return null;
  if (!auth) return html`<${Login} onDone=${() => setAuth(true)} />${msg && html`<div class="toast" role="status">${msg}</div>`}`;
  const nurseTab = path.startsWith('/nurse-app') ? (NURSE_PAGES.find(([t]) => path === '/nurse-app/' + t) ?? NURSE_PAGES[0])[0] : null;
  const page = nurseTab ? ['/nurse-app', 'Nurse app'] : PAGES.find(([p]) => p === ({ '/expert-bookings': '/experts', '/bookings': '/payments', '/packages': '/services', '/offers': '/services' }[path] ?? path)) ?? PAGES[0];
  const View = { '/': Overview, '/nurses': NurseBoard, '/experts': Experts, '/team': Team, '/services': Catalog, '/payments': Payments, '/families': Families, '/missed-pins': MissedPins, '/nurse-app': NurseApp }[page[0]];
  return html`<div class="shell">
    <aside class="side">
      <div class="brand"><img src="/assets/brand/logo-icon.webp" alt="" /><b><strong>Cradle</strong>well</b><span>Admin</span></div>
      ${PAGES.map(([p, label, icon]) => html`<a class=${`nav ${p === page[0] ? 'on' : ''}`} href=${`#${p}`} aria-current=${p === page[0] ? 'page' : undefined}><${Icon} name=${icon} />${label}${p === '/missed-pins' && missed.data?.list?.length > 0 && html`<span class="count" aria-label=${`${missed.data.list.length} visits with missed PINs`}>${missed.data.list.length}</span>`}</a>`)}
      <div class="side-label">Nurse app</div>
      ${NURSE_PAGES.map(([t, label, icon]) => html`<a class=${`nav ${t === nurseTab ? 'on' : ''}`} href=${`#/nurse-app/${t}`} aria-current=${t === nurseTab ? 'page' : undefined}><${Icon} name=${icon} />${label}</a>`)}
      <div class="side-foot">
        <button class="nav" style="border:0;background:none;width:100%" onClick=${() => api('/admin/logout', { method: 'POST' }).finally(() => setAuth(false))}><${Icon} name="log-out" />Sign out</button>
      </div>
    </aside>
    <main class="main">
      <header class="top">
        <div><h1>${page[1]}</h1>${page[0] === "/" && html`<div class="small muted">Manage your care operations and business performance.</div>`}</div>
        <${LiveClock} />
      </header>
      <div class="content"><${View} path=${path} tab=${nurseTab} /></div>
    </main>
  </div>
  ${msg && html`<div class="toast" role="status">${msg}</div>`}`;
}

function Login({ onDone }) {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api('/admin/login', { method: 'POST', body: { email, password: pw } }); onDone(); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return html`<main class="login"><form class="card stack" onSubmit=${submit}>
    <div class="brand"><img src="/assets/brand/logo-icon.webp" alt="" /><b><strong>Cradle</strong>well</b><span>Admin</span></div>
    <p class="muted" style="margin:0">Sign in to manage nurses, experts and bookings.</p>
    <label class="f">Email<input class="input" type="email" autocomplete="username" value=${email} onInput=${(e) => setEmail(e.target.value)} autofocus /></label>
    <label class="f">Password<input class="input" type="password" autocomplete="current-password" value=${pw} onInput=${(e) => setPw(e.target.value)} /></label>
    ${err && html`<div class="alert bad" role="alert">${err}</div>`}
    <button class="btn primary" style="width:100%" disabled=${busy || !pw || !email}>${busy ? 'Signing in…' : 'Sign in'}</button>
  </form></main>`;
}

// =================================================================================================
// Overview
function Overview() {
  const state = useData('/admin/overview');
  const [month, setMonth] = useState(null); // Package sales month; null: this month
  const sales = useData(`/admin/packages${month ? `?month=${month}` : ''}`);
  const d = state.data;
  if (!d) return html`<${Loading} state=${state} />`;
  const k = d.kpis, m = d.money;
  const pk = sales.data ?? { month: m.month, ...d.packages };
  return html`
    <div class="ov-kpis">
      <${OvKpi} icon="baby" label="Active nursing plans" value=${k.activePlans} sub="Ongoing care packages" />
      <${OvKpi} icon="calendar-check" label="Nurse visits today" value=${d.checkins.length} sub="Scheduled care visits" />
      <${OvKpi} icon="stethoscope" label="Expert sessions today" value=${k.sessionsToday} sub=${k.sessionsToday ? 'Online sessions scheduled' : 'No sessions scheduled'} />
      <${OvKpi} icon="indian-rupee" label="Collections this month" value=${rupees(m.collectedMonth)}
        sub=${`${rupees(k.collectedToday)} collected today · ${k.paymentsToday} payment${k.paymentsToday === 1 ? '' : 's'} today`} />
    </div>
    <${Actions} actions=${d.actions} />
    <${Replacements} list=${d.actions.replacements} />
    <${CareSchedule} list=${d.checkins} />
    <${PackageSales} p=${pk} month=${pk.month} thisMonth=${m.month} onMonth=${setMonth} />
    <div class="cols-3">
      <${PackageCard} title="Pregnancy packages" month=${pk.month} p=${pk.pregnancy} second=${['Sessions to schedule', pk.pregnancy.toSchedule, true]} color="var(--primary)" />
      <${PackageCard} title="Nursing care packages" month=${pk.month} p=${pk.nursing} second=${['Active plans now', pk.nursing.activePlans]} color="var(--teal)" />
      <${PackageCard} title="Expert sessions" month=${pk.month} p=${pk.expert} second=${['Sessions to schedule', pk.expert.toSchedule, true]} color="#8B6BC7" />
    </div>`;
}

function OvKpi({ icon, label, value, sub }) {
  return html`<div class="card ov-kpi">
    <div class="ov-kpi-h"><span class="ov-ic"><${Icon} name=${icon} size=${18} /></span><span class="ov-label">${label}</span></div>
    <div class="ov-value num">${value}</div>
    <div class="small muted">${sub}</div>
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
function PackageSales({ p, month, thisMonth, onMonth }) {
  const months = Array.from({ length: 12 }, (_, i) => { const [y, mo] = thisMonth.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 - i, 1)); return d.toISOString().slice(0, 7); });
  const rows = [['heart', 'Pregnancy care', p.pregnancy], ['briefcase-medical', 'Nursing care', p.nursing], ['stethoscope', 'Expert sessions', p.expert]];
  return html`<section class="card ov-card" aria-labelledby="ps-h">
    <div class="card-h ov-card-h"><h2 id="ps-h">Package sales</h2>
      <label class="ov-select"><span class="sr">Month</span><select value=${month} onChange=${(e) => onMonth(e.target.value === thisMonth ? null : e.target.value)}>
        ${months.map((x) => html`<option value=${x}>${monthName(x)}</option>`)}</select><${Icon} name="chevron-down" size=${15} /></label></div>
    <div class="table-wrap"><table class="ov-table">
      <thead><tr><th>Service category</th><th class="r">Packages sold</th><th class="r">Sales value</th></tr></thead>
      <tbody>${rows.map(([icon, label, x]) => html`<tr>
        <td><span class="row" style="gap:10px"><span class="ov-cat"><${Icon} name=${icon} size=${16} /></span><span class="strong">${label}</span></span></td>
        <td class="r num strong">${x.count}</td><td class="r num strong">${rupees(x.amount)}</td>
      </tr>`)}</tbody></table></div>
    <div class="ov-foot"><span class="muted">Package breakdown and detailed reports</span><a class="ov-link" href="#/payments">View payments <${Icon} name="chevron-right" size=${15} /></a></div>
  </section>`;
}

// Packages sold this month, one line per package.
function PackageCard({ title, month, p, second, color }) {
  const max = Math.max(...p.rows.map((r) => r.count), 1);
  return html`<section class="card">
    <div class="card-h"><h2>${title}</h2><span class="muted small" style="margin-left:auto">${monthName(month)}</span></div>
    <div class="pkg-top">
      <div><div class="small muted">Sold this month</div><div class="big">${p.count} <span class="small muted">${rupees(p.amount)}</span></div></div>
      <div><div class="small muted">${second[0]}</div><div class=${`big ${second[2] && second[1] ? 'warn' : ''}`}>${second[1]}</div></div>
    </div>
    <div class="pkg-rows">${p.rows.map((r) => html`<div class="pkg-row">
      <span class="small">${r.label}</span>
      <div class="bar"><div style=${`width:${r.count / max * 100}%;background:${color}`}></div></div>
      <span class="small num strong">${r.count}</span>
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
  const [busy, setBusy] = useState(false);
  const packages = a.packages ?? [];
  const empty = !a.cover.length && !a.enquiries.length && !a.endingSoon.length && !a.reschedules.length && !packages.length;
  const auto = async () => {
    setBusy(true);
    try {
      const { results } = await api('/admin/cover/auto', { method: 'POST' });
      const done = results.filter((r) => r.to).length;
      const missing = results.filter((r) => !r.to);
      toast(missing.length ? `Assigned ${done}. No nurse free for ${missing.map((m) => fmtDateRuns(m.dates)).join(', ')}.` : `Backup nurses assigned (${done}). Family told in the app.`);
      refreshAll();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const [open, setOpen] = useState(true);
  if (empty) return null; // shown only when something needs the care team
  const count = a.cover.length + a.enquiries.length + a.endingSoon.length + a.reschedules.length + packages.length;
  return html`<section class="card ov-card" aria-labelledby="act-h">
    <div class="card-h ov-card-h act-h">
      <span class="act-warn"><${Icon} name="triangle-alert" size=${19} /></span>
      <h2 id="act-h">Action needed</h2><span class="act-count" aria-label=${`${count} items`}>${count}</span>
      <button class="icon-btn act-toggle" style="margin-left:auto" aria-expanded=${open} aria-controls="act-body" aria-label=${open ? 'Hide actions' : 'Show actions'} onClick=${() => setOpen(!open)}>
        <span class=${open ? 'flip' : ''} style="display:inline-grid"><${Icon} name="chevron-down" size=${18} /></span></button>
    </div>
    ${open && html`<div id="act-body">
    ${a.cover.length > 0 && html`<${CoverTable} list=${a.cover} busy=${busy} onAuto=${auto} />`}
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

// Nurses away: one row per absent nurse with the best free backup. The date line says "Today" / "Tomorrow".
function CoverTable({ list, busy, onAuto }) {
  const [pick, setPick] = useState(null); // cover item whose full nurse list is open
  const today = useToday();
  const dates = [...new Set(list.flatMap((c) => c.dates))].sort();
  const rel = (d) => (d === today ? 'Today' : today && d === addDays(today, 1) ? 'Tomorrow' : '');
  const sameDates = list.every((c) => c.dates.join() === list[0].dates.join());
  const head = sameDates ? `${dates.length === 1 ? fmtDate(dates[0], 'long') : fmtDateRuns(dates)}${dates.length === 1 && rel(dates[0]) ? ` · ${rel(dates[0])}` : ''}` : `${list.length} nurses away · ${fmtDateRuns(dates)}`;
  const waiting = list.filter((c) => !c.alerted);
  const next = waiting.length ? Math.min(...waiting.map((c) => c.autoInSec)) : null;
  const at = (sec) => new Date(Date.now() + sec * 1000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toUpperCase();
  const assign = async (c, x) => {
    if (await act(() => api('/admin/cover', { method: 'POST', body: { bookingId: c.bookingId, nurseId: c.nurseId, dates: x.freeDates, toNurseId: x.id } }),
      `${x.name} assigned for ${fmtDateRuns(x.freeDates)}. Family told in the app.`)) setPick(null);
  };
  return html`<div class="act-group cover-t">
    <div class="cover-h">
      <div><h3>Backup nurse required</h3><div class="muted">${head}</div></div>
      <button class="btn sm dark" disabled=${busy} onClick=${onAuto}><${Icon} name="wand-sparkles" size=${15} />${busy ? 'Assigning…' : 'Auto-assign all'}</button>
    </div>
    <div class="table-wrap"><table class="ov-table">
      <thead><tr><th>Absent nurse</th><th>Family & area</th><th>Shift</th><th>Suggested backup</th><th>Action</th></tr></thead>
      <tbody>${list.map((c) => {
        const best = c.candidates[0]?.freeDates.length ? c.candidates[0] : null;
        const part = best && best.freeDates.length < c.dates.length;
        return html`<tr key=${`${c.bookingId}|${c.nurseId}`}>
          <td><div class="row" style="gap:10px"><span class="ov-avatar away">${initials(c.nurseName)}</span>
            <div><div class="strong">${c.nurseName}</div><div class="small away-t">${c.kind === 'absence' ? 'Absent' : 'On leave'}</div></div></div></td>
          <td><div class="strong">${c.customerName}</div><div class="small muted">${c.area || '—'}</div></td>
          <td><div class="strong small">${fmtTimeRange(c.start, c.end)}</div><div class="small muted">${cap(c.shiftType)} shift${sameDates ? '' : ` · ${fmtDateRuns(c.dates)}`}</div></td>
          <td>${best ? html`<div class="row" style="gap:10px"><${Avatar} person=${best} size=${34} />
              <div><div class="strong">${best.name}</div><div class="small muted">${part ? `Free ${fmtDateRuns(best.freeDates)} only` : `${best.experience} years experience`}</div></div></div>`
            : html`<span class="small away-t">No nurse free</span>`}</td>
          <td><div class="cover-act">
            ${best && html`<button class="btn sm" onClick=${() => assign(c, best)}>${part ? `Assign for ${best.freeDates.length} day${best.freeDates.length > 1 ? 's' : ''}` : 'Assign backup'}</button>`}
            <button class="link small" onClick=${() => setPick(c)}>${best ? 'Choose another' : `See all ${c.candidates.length} nurses`}</button>
          </div></td>
        </tr>`;
      })}</tbody></table></div>
    ${list.some((c) => c.alerted) && html`<div class="cover-foot bad"><${Icon} name="triangle-alert" size=${15} />Auto-assign found no free nurse for ${list.filter((c) => c.alerted).map((c) => c.nurseName).join(', ')}. The nurse and the care team were sent a message.</div>`}
    ${next !== null && html`<div class="cover-foot"><${Icon} name="clock" size=${15} />${next > 0 ? `Automatic assignment scheduled for ${at(next)} today.` : 'Assigning a backup automatically…'}</div>`}
    ${pick && html`<${Modal} title=${`Backup for ${pick.customerName} · ${fmtDateRuns(pick.dates)}`} onClose=${() => setPick(null)}>
      <p class="muted" style="margin:0">${cap(pick.shiftType)} shift ${fmtTimeRange(pick.start, pick.end)}${pick.area ? ` in ${pick.area}` : ''} · replacing ${pick.nurseName}</p>
      <${CandidateList} list=${pick.candidates} total=${pick.dates.length} partialOk onAssign=${(x) => assign(pick, x)} label="Send" />
    <//>`}
  </div>`;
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
      ${item && item.experts.length === 0 && html`<div class="error-box">No active expert offers ${item.name}. Add one in Team first.</div>`}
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

function CandidateList({ list, total, partialOk, onAssign, label }) {
  const groups = [
    ['Free on every day', list.filter((x) => x.available)],
    ['Free on some days only', list.filter((x) => x.freeDates.length > 0 && x.freeDates.length < total)],
    ['Not available', list.filter((x) => x.freeDates.length === 0)],
  ].filter(([, l]) => l.length);
  return html`${groups.map(([title, l]) => html`<h3 style="margin:14px 0 2px">${title} <span class="muted small">(${l.length})</span></h3>
    ${l.map((x) => html`<${CandidateRow} x=${x} total=${total} partialOk=${partialOk} onAssign=${onAssign} label=${label} key=${x.id} />`)}`)}`;
}

// One booking whose nurse is absent: the best backup first, every other nurse one click away.
function CoverItem({ item: c }) {
  const [all, setAll] = useState(false);
  const best = c.candidates[0]?.freeDates.length ? c.candidates[0] : null;
  const assign = async (x) => {
    if (await act(() => api('/admin/cover', { method: 'POST', body: { bookingId: c.bookingId, nurseId: c.nurseId, dates: x.freeDates, toNurseId: x.id } }),
      `${x.name} assigned for ${fmtDateRuns(x.freeDates)}. Family told in the app.`)) setAll(false);
  };
  return html`<div class="act">
    <div class="strong">${c.nurseName} ${c.kind === 'absence' ? 'absent' : 'on leave'} · ${fmtDateRuns(c.dates)}</div>
    <div class="small muted">${c.customerName}${c.area ? ` · ${c.area}` : ''} · ${cap(c.shiftType)} shift ${fmtTimeRange(c.start, c.end)} · ${c.reason}</div>
    ${c.alerted ? html`<div class="small" style="color:var(--bad);margin-top:4px">Auto-assign found no free nurse. ${c.nurseName} and the care team were sent a message.</div>`
      : html`<div class="small muted" style="margin-top:4px"><${Icon} name="clock" size=${13} /> ${c.autoInSec > 0 ? `If no one is chosen, a backup is assigned automatically at ${new Date(Date.now() + c.autoInSec * 1000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}.` : 'Assigning a backup automatically…'}</div>`}
    ${best ? html`<${CandidateRow} x=${best} total=${c.dates.length} partialOk onAssign=${assign} label="Send backup nurse" />`
      : html`<div class="alert bad" style="margin-top:8px">No nurse is free on these days. Check the list for nurses on leave or booked elsewhere.</div>`}
    <button class="link small" style="margin-top:6px" onClick=${() => setAll(true)}>See all ${c.candidates.length} nurses</button>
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
    <div class="card-h ov-card-h act-h"><span class="ov-cat"><${Icon} name="refresh-cw" size=${18} /></span><h2 id="rr-h">Nurse replacement requests (${list.length})</h2></div>
    <div class="table-wrap"><table class="ov-table">
      <thead><tr><th>Customer</th><th>Current nurse</th><th>Reason</th><th>Action</th></tr></thead>
      <tbody>${list.map((r) => html`<tr key=${r.id}>
        <td><div class="strong">${r.customer}</div><div class="small muted">${r.when === 'date' ? `From ${fmtDate(r.from, 'full')}` : 'As soon as possible'}</div></td>
        <td>${r.nurse}</td>
        <td><div class="strong small">${r.reason}</div>${r.details && html`<div class="small muted">${r.details}</div>`}</td>
        <td><button class="btn sm pill" onClick=${() => setOpen(r)}>Review request</button></td>
      </tr>`)}</tbody></table></div>
    ${open && html`<${ReplaceModal} request=${open} onClose=${() => setOpen(null)} />`}
  </section>`;
}

function ReplaceModal({ request: r, onClose }) {
  const state = useData(`/admin/replacements/${r.id}/candidates`);
  const d = state.data;
  const assign = async (x) => { if (await act(() => api(`/admin/replacements/${r.id}/resolve`, { method: 'POST', body: { toNurseId: x.id } }), `${x.name} assigned. Family notified.`)) onClose(); };
  const keep = async () => { if (await act(() => api(`/admin/replacements/${r.id}/close`, { method: 'POST' }), 'Request closed. Family notified.')) onClose(); };
  return html`<${Modal} title=${`Replacement request · ${r.customer}`} onClose=${onClose}
    footer=${html`<span class="grow small muted">Keeping ${r.nurse} closes the request and tells the family.</span><button class="btn" onClick=${keep}>Close (keep nurse)</button>`}>
    <dl class="rr-facts">
      <dt>Current nurse</dt><dd>${r.nurse}</dd>
      <dt>Reason</dt><dd>${r.reason}${r.details ? html`<div class="muted">“${r.details}”</div>` : ''}</dd>
      <dt>New nurse needed</dt><dd>${r.when === 'date' ? `From ${fmtDate(r.from, 'long')}` : 'As soon as possible'}</dd>
      <dt>Request</dt><dd class="muted">${r.id}${r.createdAt ? ` · sent ${fmtDate(r.createdAt, 'short')}` : ''}</dd>
    </dl>
    <h3 style="margin:16px 0 0">Choose a new nurse</h3>
    ${!d ? html`<${Loading} state=${state} />` : d.dates.length === 0 ? html`<div class="empty">No upcoming shifts left with ${r.nurse}.</div>` : html`
      <p class="muted" style="margin-top:0">Replaces ${r.nurse} on ${d.dates.length} upcoming day${d.dates.length > 1 ? 's' : ''} (${fmtDateRuns(d.dates)}). The new nurse's calendar is blocked automatically.</p>
      <${CandidateList} list=${d.candidates} total=${d.dates.length} onAssign=${assign} label="Assign" />`}
  <//>`;
}

function Modal({ title, onClose, children, footer, drawer }) {
  useEffect(() => { const f = (e) => e.key === 'Escape' && onClose(); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);
  return html`<div class=${`scrim ${drawer ? '' : 'center'}`} onClick=${(e) => e.target === e.currentTarget && onClose()}>
    <div class=${drawer ? 'drawer' : 'modal'} role="dialog" aria-modal="true" aria-label=${title}>
      <div class="drawer-h"><h2 class="grow">${title}</h2><button class="icon-btn" aria-label="Close" onClick=${onClose}><${Icon} name="x" size=${16} /></button></div>
      <div class="drawer-b">${children}</div>
      ${footer && html`<div class="drawer-f">${footer}</div>`}
    </div>
  </div>`;
}

// =================================================================================================
// Nurse availability board
const CELL_LABEL = { free: 'Free', off: 'Weekly off', leave: 'Leave', absent: 'Absent', inactive: 'Inactive', booked: 'Booked', cover: 'Backup', needs_cover: 'Needs cover' };

function NurseBoard() {
  // Opens on today (the server's date); null means "today", so the board follows the real date.
  const [picked, setFrom] = useState(null);
  const today = useToday();
  const from = picked ?? today ?? '';
  const state = useData(`/admin/board?days=14${picked ? `&from=${picked}` : ''}`);
  const [cell, setCell] = useState(null);
  const d = state.data;
  return html`
    <div class="toolbar">
      <button class="icon-btn" aria-label="Previous 2 weeks" disabled=${!from} onClick=${() => setFrom(addDays(from, -14))}><${Icon} name="chevron-left" size=${16} /></button>
      <button class="btn sm" onClick=${() => setFrom(null)}>Today</button>
      <button class="icon-btn" aria-label="Next 2 weeks" disabled=${!from} onClick=${() => setFrom(addDays(from, 14))}><${Icon} name="chevron-right" size=${16} /></button>
      ${from && html`<span class="strong">${fmtDate(from, 'short')} – ${fmtDate(addDays(from, 13), 'short')}</span>`}
      <div class="board-legend" style="margin-left:auto">
        <span><i style="background:#fff;border:1px dashed #D5D9E3"></i>Free</span><span><i style="background:var(--lavender)"></i>Booked</span>
        <span><i style="background:var(--teal-bg)"></i>Backup</span><span><i style="background:var(--bad)"></i>Needs cover</span>
        <span><i style="background:var(--warn-bg)"></i>Leave</span><span><i style="background:var(--bad-bg)"></i>Absent</span><span><i style="background:var(--grey-bg)"></i>Off</span>
      </div>
    </div>
    <p class="muted small" style="margin:-4px 0 14px">Booked days are blocked automatically when a family books, extends or gets a replacement nurse. Click a day to mark a nurse absent and send a backup.</p>
    ${!d ? html`<${Loading} state=${state} />` : html`<div class="card table-wrap">
      <table class="board">
        <thead><tr><th class="who">Nurse</th>${d.dates.map((x) => html`<th class=${`d ${x === d.now.date ? 'today' : ''}`}><span class="wd">${DAYS[dow(x)]}</span>${fmtDate(x, 'short')}</th>`)}</tr></thead>
        <tbody>${d.rows.map((r) => html`<tr>
          <td class="who"><div class="row"><${Avatar} person=${r.nurse} size=${32} /><div><div class="strong">${r.nurse.name}</div><div class="small muted">${r.nurse.shiftTypes.map(cap).join(' & ')} shift${r.nurse.shiftTypes.length > 1 ? 's' : ''}</div></div></div></td>
          ${r.cells.map((c, i) => html`<td><button class=${`cell ${c.status}`} onClick=${() => setCell({ nurse: r.nurse, date: d.dates[i], c })}
            aria-label=${`${r.nurse.name}, ${fmtDate(d.dates[i])}: ${CELL_LABEL[c.status]}${c.customer ? `, ${c.customer}` : ''}`}>
            ${c.customer ? html`${c.customer.split(' ')[0]}<span class="sub">${c.status === 'needs_cover' ? 'Needs cover' : c.status === 'cover' ? 'Backup' : cap(c.shiftType)}</span>` : CELL_LABEL[c.status]}
          </button></td>`)}
        </tr>`)}</tbody>
      </table>
    </div>`}
    ${cell && html`<${DayPanel} cell=${cell} onClose=${() => setCell(null)} />`}`;
}

function DayPanel({ cell: { nurse, date, c }, onClose }) {
  const today = useToday();
  const [to, setTo] = useState(date);
  const [reason, setReason] = useState('');
  const [cover, setCover] = useState(null);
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
    if (!confirm(`Remove this ${c.status === 'absent' ? 'absence' : 'leave'}? ${nurse.name} will show as working on these days again.`)) return;
    if (await act(() => api(`/admin/leaves/${c.leaveId}`, { method: 'DELETE' }), 'Removed. The nurse is available again.')) onClose();
  };
  return html`<${Modal} title=${`${nurse.name} · ${fmtDate(date, 'long')}`} onClose=${onClose}>
    ${cover ? html`<div class="alert" style="margin-bottom:8px"><${Icon} name="triangle-alert" /><div>${nurse.name} had ${cover.length} booking${cover.length > 1 ? 's' : ''} on these days. Send a backup nurse:</div></div>
      ${cover.map((x) => html`<${CoverItem} item=${x} key=${x.bookingId} />`)}`
    : html`<div class="stack">
      <div class="row"><span class=${`cell ${c.status}`} style="width:auto;height:auto;padding:4px 10px;margin:0">${CELL_LABEL[c.status]}</span>
        ${c.customer && html`<span>${c.customer}${c.area ? ` · ${c.area}` : ''}${c.start ? ` · ${fmtTimeRange(c.start, c.end)}` : ''}</span>`}
        ${c.reason && html`<span class="muted">${c.reason}</span>`}</div>
      ${c.coverFor && html`<p class="muted" style="margin:0">Backup for ${c.coverFor}.</p>`}
      ${c.status === 'needs_cover' && html`<p style="margin:0">This nurse is away but still booked. Choose a backup nurse on the Overview page, or use <b>Auto-assign all</b>. If no one is chosen within 5 minutes of marking the absence, a backup is assigned automatically.</p>`}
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
// Experts: the weekly calendar and the booking records on one page. #/expert-bookings opens the Bookings tab.
function Experts({ path }) {
  const [tab, setTab] = useState(path === '/expert-bookings' ? 'bookings' : 'calendar');
  return html`
    <div class="seg page-tabs" role="tablist" aria-label="Expert views">${[['calendar', 'Calendar', 'calendar-clock'], ['bookings', 'Bookings', 'chart-column']].map(([k, l, i]) =>
      html`<button role="tab" aria-selected=${tab === k} class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}><${Icon} name=${i} size=${15} />${l}</button>`)}</div>
    ${tab === 'calendar' ? html`<${ExpertCalendar} />` : html`<${ExpertBookings} />`}`;
}

// Services, packages and offers on one page. #/packages and #/offers open their tab.
function Catalog({ path }) {
  const [tab, setTab] = useState(path.slice(1));
  useEffect(() => { if (['/services', '/packages', '/offers'].includes(path)) setTab(path.slice(1)); }, [path]);
  return html`
    <div class="seg page-tabs" role="tablist" aria-label="Services, packages and offers">${[['services', 'Services', 'stethoscope'], ['packages', 'Packages', 'package'], ['offers', 'Offers', 'badge-percent']].map(([k, l, i]) =>
      html`<button role="tab" aria-selected=${tab === k} class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}><${Icon} name=${i} size=${15} />${l}</button>`)}</div>
    ${tab === 'packages' ? html`<${PackagesPage} />` : tab === 'offers' ? html`<${OffersPage} />` : html`<${ServicesPage} />`}`;
}

// Expert calendar (demo calendar now; Cal.com later)
function ExpertCalendar() {
  const [picked, setFrom] = useState(null); // null: today
  const today = useToday();
  const from = picked ?? today ?? '';
  const state = useData(`/admin/experts/calendar?days=7${picked ? `&from=${picked}` : ''}`);
  const [edit, setEdit] = useState(null);
  const pros = useData('/admin/pros');
  const d = state.data;
  return html`
    <div class="toolbar">
      <button class="icon-btn" aria-label="Previous week" disabled=${!from} onClick=${() => setFrom(addDays(from, -7))}><${Icon} name="chevron-left" size=${16} /></button>
      <button class="btn sm" onClick=${() => setFrom(null)}>Today</button>
      <button class="icon-btn" aria-label="Next week" disabled=${!from} onClick=${() => setFrom(addDays(from, 7))}><${Icon} name="chevron-right" size=${16} /></button>
      ${from && html`<span class="strong">${fmtDate(from, 'short')} – ${fmtDate(addDays(from, 6), 'short')}</span>`}
      <div class="board-legend" style="margin-left:auto"><span><i style="background:var(--primary)"></i>Booked</span><span><i style="background:#fff;border:1px solid #D5D9E3"></i>Open slot</span><span><i style="background:var(--warn-bg)"></i>Leave</span></div>
    </div>
    ${!d ? html`<${Loading} state=${state} />` : html`<div class="card table-wrap"><table class="board">
      <thead><tr><th class="who">Expert</th>${d.dates.map((x) => html`<th class=${`d cal-th ${x === d.now.date ? 'today' : ''}`}><span class="wd">${DAYS[dow(x)]}</span>${fmtDate(x, 'short')}</th>`)}</tr></thead>
      <tbody>${d.rows.map((r) => html`<tr>
        <td class="who"><button class="row link" style="color:inherit;text-align:left" onClick=${() => setEdit(pros.data?.pros.find((p) => p.id === r.expert.id))}>
          <${Avatar} person=${r.expert} size=${32} /><div><div class="strong">${r.expert.name}</div><div class="small muted">${r.expert.designation}</div>
          <div class="small">${r.expert.calUrl ? html`<span class="chip ok"><${Icon} name="link" size=${12} />Cal.com linked</span>` : html`<span class="chip">Demo calendar</span>`}</div></div></button></td>
        ${r.days.map((x) => html`<td style="vertical-align:top">${x.status === 'work'
          ? html`<div class="slots">${x.slots.map((s) => html`<span class=${`slot ${s.status}`} title=${s.status === 'booked' ? `${s.title} · ${s.customer}` : s.status === 'past' ? 'Past' : 'Open'}>${fmtTime(s.time).replace(':00', '')}</span>`)}</div>`
          : html`<span class=${`day-note ${x.status}`}>${x.status === 'leave' ? 'Leave' : 'Off'}</span>`}</td>`)}
      </tr>`)}</tbody></table></div>`}
    ${edit && html`<${ProForm} pro=${edit} leaves=${pros.data.leaves} onClose=${() => setEdit(null)} />`}`;
}

// =================================================================================================
// Expert bookings: daily and monthly records. Day: every session with how many people are booked into it.
// Month: totals per expert and a day-by-day record.
const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;

function SessionLine({ s, showDate }) {
  return html`<li class="stat-sess">
    <span class="when">${showDate ? `${fmtDate(s.date, 'short')}, ` : ''}${fmtTimeRange(s.start, s.end)}</span>
    <div class="grow"><div class="strong">${s.title}</div>${s.people.length > 3 ? html`
      <div class="small muted">${s.people.slice(0, 3).join(', ')} + ${s.people.length - 3} more</div>
      <details class="small"><summary class="link">Show all</summary>
        <ul class="who-list">${(s.refs ?? []).map((r) => html`<li>${r.who ?? ''} <span class="muted">· ${r.booking}</span></li>`)}</ul></details>` : html`
      <div class="small muted">${s.people.join(', ')}</div>
      <div class="tiny muted">${(s.refs ?? []).map((r) => r.booking).join(', ')}</div>`}</div>
    ${s.count > 1 && html`<span class="chip lav">${people(s.count)}</span>`}
    ${s.done && html`<span class="chip ok">Done</span>`}
  </li>`;
}

function ExpertBookings() {
  const [mode, setMode] = useState('day');
  const [day, setDay] = useState(null);
  const [month, setMonth] = useState(null);
  const [today, setToday] = useState(null);
  const state = useData(mode === 'day' ? `/admin/experts/stats${day ? `?date=${day}` : ''}` : month ? `/admin/experts/stats?month=${month}` : null);
  const d = state.data;
  useEffect(() => { if (d && !today) setToday(d.now.date); }, [d]);
  const curDay = day ?? today;
  const curMonth = month ?? (curDay ?? '').slice(0, 7);
  const go = (n) => (mode === 'day' ? setDay(addDays(curDay, n)) : setMonth(n < 0 ? addDays(`${curMonth}-01`, -1).slice(0, 7) : addDays(`${curMonth}-28`, 4).slice(0, 7)));
  const tt = d?.totals;
  return html`
    <div class="toolbar">
      <div class="seg" role="tablist">${[['day', 'Daily'], ['month', 'Monthly']].map(([k, l]) =>
        html`<button role="tab" aria-selected=${mode === k} class=${mode === k ? 'on' : ''} onClick=${() => { if (k === 'month') setMonth(curMonth); setMode(k); }}>${l}</button>`)}</div>
      <button class="icon-btn" aria-label=${mode === 'day' ? 'Previous day' : 'Previous month'} disabled=${!curDay} onClick=${() => go(-1)}><${Icon} name="chevron-left" size=${16} /></button>
      <button class="btn sm" disabled=${!today} onClick=${() => (mode === 'day' ? setDay(today) : setMonth(today.slice(0, 7)))}>${mode === 'day' ? 'Today' : 'This month'}</button>
      <button class="icon-btn" aria-label=${mode === 'day' ? 'Next day' : 'Next month'} disabled=${!curDay} onClick=${() => go(1)}><${Icon} name="chevron-right" size=${16} /></button>
      <span class="strong">${mode === 'day' ? curDay && `${fmtDate(curDay, 'long')}${curDay === today ? ' (today)' : ''}` : curMonth && monthName(curMonth)}</span>
      ${mode === 'day'
        ? html`<input class="input" style="margin-left:auto;width:auto" type="date" aria-label="Choose a day" value=${curDay ?? ''} onInput=${(e) => e.target.value && setDay(e.target.value)} />`
        : html`<input class="input" style="margin-left:auto;width:auto" type="month" aria-label="Choose a month" value=${curMonth} onInput=${(e) => e.target.value && setMonth(e.target.value)} />`}
    </div>
    ${!d || state.loading ? html`<${Loading} state=${state} />` : html`
    <div class="kpis">
      <${Kpi} icon="video" label="Sessions" value=${tt.sessions} />
      <${Kpi} icon="users" label="People scheduled" value=${tt.bookings} />
      <${Kpi} icon="user-round" label="Different families" value=${tt.people} />
      <${Kpi} icon="calendar-plus" label="New bookings made" value=${tt.newBookings} />
      <${Kpi} icon="calendar-x" label="Cancelled" value=${tt.cancelled} />
    </div>
    <section class="card" aria-labelledby="by-exp-h">
      <div class="card-h"><h2 id="by-exp-h">By expert</h2><span class="muted small">${mode === 'day' ? 'Every session and who is booked into it' : 'Open an expert to see every session this month'}</span></div>
      ${d.experts.some((e) => e.list.length) && html`<div class="table-wrap"><table>
        <tbody>${d.experts.filter((e) => e.list.length).map((e) => html`<tr>
          <td style="width:240px"><div class="row"><${Avatar} person=${e} size=${32} /><div><div class="strong">${e.name}</div><div class="small muted">${e.designation} · ${e.sessions} session${e.sessions === 1 ? '' : 's'}</div></div></div></td>
          <td>${mode === 'day' ? html`<ul class="stat-list">${e.list.map((s) => html`<${SessionLine} s=${s} />`)}</ul>`
            : html`<details><summary class="small">Show ${e.list.length} session${e.list.length === 1 ? '' : 's'}</summary><ul class="stat-list">${e.list.map((s) => html`<${SessionLine} s=${s} showDate />`)}</ul></details>`}</td>
        </tr>`)}</tbody>
      </table></div>`}
      ${(() => { const idle = d.experts.filter((e) => !e.list.length); return idle.length > 0 && html`<p class="muted small" style="padding:12px 20px;margin:0">No sessions ${mode === 'day' ? 'this day' : 'this month'}: ${idle.map((e) => e.name).join(', ')}</p>`; })()}
    </section>
`}`;
}

// =================================================================================================
// Nurses & experts: list, add, edit
function Team() {
  const [tab, setTab] = useState('nurse');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const state = useData('/admin/pros');
  const d = state.data;
  const rows = (d?.pros ?? []).filter((p) => (tab === 'nurse') === (p.role === 'nurse'))
    .filter((p) => !q || `${p.name} ${p.designation} ${p.id} ${p.staffId ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  const svc = (id) => d.services.find((s) => s.id === id)?.short ?? id;
  return html`
    <div class="toolbar">
      <div class="seg" role="tablist">
        <button role="tab" class=${tab === 'nurse' ? 'on' : ''} aria-selected=${tab === 'nurse'} onClick=${() => setTab('nurse')}>Nurses</button>
        <button role="tab" class=${tab === 'expert' ? 'on' : ''} aria-selected=${tab === 'expert'} onClick=${() => setTab('expert')}>Experts</button>
      </div>
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search</span><input placeholder="Search by name or ID" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
      <button class="btn primary" style="margin-left:auto" onClick=${() => setEdit({ role: tab === 'nurse' ? 'nurse' : 'consultant' })}><${Icon} name="user-plus" size=${16} />Add ${tab === 'nurse' ? 'nurse' : 'expert'}</button>
    </div>
    ${!d ? html`<${Loading} state=${state} />` : html`<div class="card table-wrap"><table>
      <thead><tr><th>Name</th><th>ID</th><th>${tab === 'nurse' ? 'Shifts' : 'Services'}</th><th>${tab === 'nurse' ? 'Weekly off' : 'Working days'}</th><th>Experience</th><th>Calendar</th><th>Status</th></tr></thead>
      <tbody>${rows.map((p) => html`<tr class="click" onClick=${() => setEdit(p)} tabindex="0" onKeyDown=${(e) => e.key === 'Enter' && setEdit(p)}>
        <td><div class="row"><${Avatar} person=${p} size=${36} /><div><div class="strong">${p.name}</div><div class="small muted">${p.designation}</div></div></div></td>
        <td class="small">${p.staffId ? html`<div class="strong">${p.staffId}</div><div class="muted">${p.id}</div>` : html`<span class="muted">${p.id}</span>`}</td>
        <td>${p.role === 'nurse' ? p.shiftTypes.map(cap).join(', ') : p.services.map(svc).join(', ')}</td>
        <td class="small">${p.role === 'nurse' ? p.weeklyOff.map((x) => DAYS[x]).join(' ') || 'None' : p.schedule.workDays.map((x) => DAYS[x]).join(' ')}</td>
        <td class="num">${p.experience} yrs</td>
        <td>${p.calUrl ? html`<span class="chip ok">Cal.com</span>` : html`<span class="chip">Demo</span>`}</td>
        <td>${p.active ? html`<span class="chip ok">Active</span>` : html`<span class="chip">Inactive</span>`}</td>
      </tr>`)}
      ${rows.length === 0 && html`<tr><td colspan="7" class="empty">No matches.</td></tr>`}</tbody></table></div>`}
    ${edit && html`<${ProForm} pro=${edit} leaves=${d?.leaves ?? []} services=${d?.services ?? []} catalog=${d?.consultation ?? {}} onClose=${() => setEdit(null)} />`}`;
}


// ---------- Services: the built-in ones and the ones the care team adds ----------
function ServicesPage() {
  const state = useData('/admin/services');
  const [edit, setEdit] = useState(null);
  const d = state.data;
  if (!d) return html`<${Loading} state=${state} />`;
  const age = Object.fromEntries(d.babyAges.map((a) => [a.id, a.label]));
  const who = (s) => [
    s.pregnancy && `Pregnancy, month ${s.pregnancy[0]}–${s.pregnancy[1]}`,
    s.postpartum?.length && `Baby ${s.postpartum.length >= d.babyAges.length - 1 ? 'any age' : s.postpartum.map((a) => age[a]).join(', ')}`,
  ].filter(Boolean).join(' · ') || '—';
  const opts = (s) => s.options.map((o) => `${o.sessions > 1 ? `${o.sessions} × ` : ''}${o.duration} min ${rupees(o.price)}`).join(' · ');
  return html`
    <div class="toolbar">
      <p class="muted small" style="margin:0">Expert services families can book. Add a new one here, then tick it on each expert who offers it in Nurses & experts.</p>
      <button class="btn primary" style="margin-left:auto" onClick=${() => setEdit({})}><${Icon} name="calendar-plus" size=${16} />Add service</button>
    </div>
    <div class="card table-wrap"><table>
      <thead><tr><th>Service</th><th>Who can book</th><th>Options and standard prices</th><th>Experts</th><th>Status</th><th><span class="sr">Remove</span></th></tr></thead>
      <tbody>${d.services.filter((s) => !s.removed).map((s) => {
        const experts = d.experts.filter((p) => p.services.includes(s.id)).map((p) => p.name);
        return html`<tr class="click" tabindex="0" onClick=${() => setEdit(s)} onKeyDown=${(e) => e.key === 'Enter' && setEdit(s)}>
          <td><div class="strong">${s.name}</div>${s.custom ? '' : html`<div class="small muted">Built-in · ${s.classTimes ? 'rename, class times' : 'rename only'}</div>`}</td>
          <td class="small">${who(s)}</td>
          <td class="small">${s.group && html`<div class="strong">Group class · ${s.group.days.map((x) => DAYS[x]).join(', ')} ${(s.group.times ?? [s.group]).map((t) => `${fmtTime(t.start)} – ${fmtTime(t.end)}`).join(' or ')}</div>`}${opts(s)}</td>
          <td class="small">${experts.join(', ') || html`<span class="chip warn">No expert yet</span>`}</td>
          <td>${s.active ? html`<span class="chip ok">Active</span>` : html`<span class="chip">Inactive</span>`}</td>
          <td><button class="btn sm danger" title="Remove" aria-label=${`Remove ${s.name}`} onClick=${(e) => { e.stopPropagation(); removeService(s, d.packaged); }}><${Icon} name="trash-2" size=${15} /></button></td>
        </tr>`;
      })}</tbody></table></div>
    ${edit && html`<${ServiceForm} svc=${edit} all=${d.services} babyAges=${d.babyAges} onClose=${() => setEdit(null)} />`}`;
}

// Removing a service hides it from families (it can no longer be booked on its own). Nothing is deleted: past
// bookings keep it, experts keep it ticked, and packages that include it still have it.
async function removeService(s, packaged) {
  const inPackages = packaged.includes(s.id) ? ' Packages that include it still have it.' : '';
  if (!confirm(`Remove "${s.name}"? Families can no longer book it on its own.${inPackages} Bookings already made stay.`)) return;
  try { await api(`/admin/services/${s.id}`, { method: 'DELETE' }); toast(`${s.name} removed.`); refreshAll(); } catch (e) { toast(e.message); }
}
// Same rule as the server: names that differ only in capitals, spaces or punctuation are the same name.
const nameKey = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const takenBy = (all, name, id) => nameKey(name) && all.find((s) => s.id !== id && (nameKey(s.name) === nameKey(name) || nameKey(s.short) === nameKey(name)));

function ServiceForm({ svc, all, babyAges, onClose }) {
  const isNew = !svc.id;
  const builtIn = !isNew && !svc.custom; // only its names can change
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
    const body = builtIn ? { name: f.name, short: f.short, about: f.about, ...(svc.classTimes && { group }) } : { name: f.name, short: f.short, about: f.about, active: f.active, postpartum: f.postpartum,
      pregnancy: f.preg ? [Number(f.from), Number(f.to)] : null, options: f.options,
      group };
    try {
      if (isNew) await api('/admin/services', { method: 'POST', body }); else await api(`/admin/services/${svc.id}`, { method: 'PUT', body });
      toast(isNew ? `${f.name} added. Now tick it on the experts who offer it.` : 'Saved. The app updates within a few seconds.');
      refreshAll(); onClose();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const months = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const dupName = takenBy(all, f.name, svc.id);
  const dupShort = f.short.trim() && nameKey(f.short) !== nameKey(f.name) && takenBy(all, f.short, svc.id);
  return html`<${Modal} drawer title=${isNew ? 'Add service' : `Edit ${svc.name}`} onClose=${onClose}
    footer=${html`${err && html`<div class="alert bad grow" role="alert" style="padding:8px 12px">${err}</div>`}<button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy || !!dupName || !!dupShort} onClick=${save}>${busy ? 'Saving…' : isNew ? 'Add service' : 'Save changes'}</button>`}>
    <fieldset><legend>Service</legend><div class="fgrid">
      <label class="f">Name<input class="input" value=${f.name} maxlength="60" aria-invalid=${!!dupName} onInput=${set('name')} placeholder="e.g. Baby Sleep Coaching" />
        ${dupName && html`<span class="field-err" role="alert">There is already a service called ${dupName.name}.</span>`}</label>
      <label class="f">Short name <span class="hint">for small labels</span><input class="input" value=${f.short} maxlength="30" aria-invalid=${!!dupShort} onInput=${set('short')} placeholder="e.g. Sleep Coaching" />
        ${dupShort && html`<span class="field-err" role="alert">${dupShort.name} already uses this name.</span>`}</label>
      <label class="f full">About <span class="hint">optional</span><textarea class="input" maxlength="300" value=${f.about} onInput=${set('about')}></textarea></label>
      ${!isNew && !builtIn && html`<div class="full"><label class=${`check ${f.active ? 'on' : ''}`}><input type="checkbox" checked=${f.active} onChange=${set('active')} />Active (families can book it)</label></div>`}
      ${builtIn && svc.classTimes && html`<p class="hint full" style="margin:0">This service came with the app. You can rename it and set its class days and time below. Its prices are fixed (you can still give an expert her own prices in Nurses & experts).</p>`}
      ${builtIn && !svc.classTimes && html`<p class="hint full" style="margin:0">This service came with the app. You can rename it here; families see the new name everywhere, and past bookings keep the name they were booked under. Who can book it and its prices are fixed (you can still give an expert her own prices in Nurses & experts).</p>`}
    </div></fieldset>
    ${builtIn && svc.classTimes && html`<fieldset><legend>Class days and time</legend><div class="stack">
      ${svc.classTimes === 'optional'
        ? html`<label class=${`check ${f.isGroup ? 'on' : ''}`} style="align-self:flex-start"><input type="checkbox" checked=${f.isGroup} onChange=${set('isGroup')} />Group class at a fixed time</label>`
        : html`<p class="hint" style="margin:0">Packages book these classes, so they always have a day and time.</p>`}
      ${f.isGroup ? html`<p class="hint" style="margin:0">Everyone who books joins the same class at this time: single bookings and packages. With a second start time the family chooses one of the two, and all their classes are at that time. The family picks the first class and the others follow on the next class days. The expert's calendar is closed at this time for other sessions. Classes already booked keep their time.</p>
        <div class="checks">${DAYS.map((name, i) => html`<label class=${`check ${f.days.includes(i) ? 'on' : ''}`}><input type="checkbox" checked=${f.days.includes(i)} onChange=${() => toggleDay(i)} />${name}</label>`)}</div>
        <div class="fgrid"><label class="f">Start time<input class="input" type="time" value=${f.start} onInput=${set('start')} /></label>
          <label class="f">Second start time (optional)<input class="input" type="time" value=${f.start2} onInput=${set('start2')} /></label>
          <label class="f">Class length (minutes)<input class="input" type="number" min="15" max="180" step="5" value=${f.minutes} onInput=${set('minutes')} /></label></div>`
        : html`<p class="hint" style="margin:0">No fixed time yet: families pick a free time in the expert's calendar, and the care team arranges package classes. Tick the box to set the class days and time.</p>`}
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
      ${f.isGroup ? html`<p class="hint" style="margin:0">Families do not choose a time: they join the next classes on these days. The expert's calendar is closed at this time for other sessions.</p>
        <div class="checks">${DAYS.map((name, i) => html`<label class=${`check ${f.days.includes(i) ? 'on' : ''}`}><input type="checkbox" checked=${f.days.includes(i)} onChange=${() => toggleDay(i)} />${name}</label>`)}</div>
        <div class="fgrid"><label class="f">Start time<input class="input" type="time" value=${f.start} onInput=${set('start')} /></label>
          <label class="f">Second start time (optional)<input class="input" type="time" value=${f.start2} onInput=${set('start2')} /></label>
          <label class="f">Class length (minutes)<input class="input" type="number" min="15" max="180" step="5" value=${f.minutes} onInput=${set('minutes')} /></label></div>`
        : html`<p class="hint" style="margin:0">One-to-one: families pick a free time in the expert's calendar.</p>`}
    </div></fieldset>
    <fieldset><legend>Booking options</legend>
      <p class="hint" style="margin:0 0 8px">Standard prices. You can give an expert her own prices in Nurses & experts. ${f.isGroup ? "Each option is a number of classes, every class as long as the class length." : "Courses are booked one session a week."}</p>
      <div class="opt-h small muted"><span>Option name</span><span>Sessions</span><span>Minutes</span><span>Price (₹)</span><span></span></div>
      ${f.options.map((o, i) => html`<div class="opt-row">
        <input class="input" aria-label="Option name" value=${o.label} maxlength="40" onInput=${(e) => setOpt(i, 'label', e.target.value)} placeholder="e.g. Single session" />
        <input class="input" aria-label="Sessions" type="number" min="1" max="30" value=${o.sessions} onInput=${(e) => setOpt(i, 'sessions', e.target.value)} />
        <input class="input" aria-label="Minutes per session" type="number" min="15" max="180" step="5" value=${f.isGroup ? f.minutes : o.duration} disabled=${f.isGroup} title=${f.isGroup ? 'Same as the class length' : ''} onInput=${(e) => setOpt(i, 'duration', e.target.value)} />
        <input class="input" aria-label="Price in rupees" type="number" min="1" value=${o.price} onInput=${(e) => setOpt(i, 'price', e.target.value)} />
        <button class="btn sm" title="Remove option" aria-label="Remove option" disabled=${f.options.length === 1} onClick=${() => setF((x) => ({ ...x, options: x.options.filter((_, j) => j !== i) }))}><${Icon} name="trash-2" size=${15} /></button>
      </div>`)}
      ${f.options.length < 8 && html`<button class="btn sm" style="margin-top:8px" onClick=${() => setF((x) => ({ ...x, options: [...x.options, { label: '', sessions: 1, duration: x.options[0]?.duration ?? 45, price: '' }] }))}>+ Add option</button>`}
    </fieldset>`}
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
    <p class="muted small" style="margin:0 0 12px">Click a package to change it. New prices apply to new bookings; bookings already made keep the price they paid.</p>
    ${tab === 'nursing' ? html`<div class="card table-wrap"><table>
      <thead><tr><th>Package</th><th class="num">Service days</th><th style="text-align:right">Day shift</th><th style="text-align:right">Night shift</th><th>Comes with</th><th>Status</th><th><span class="sr">Delete</span></th></tr></thead>
      <tbody>${d.nursing.map((p) => html`<tr class="click" tabindex="0" onClick=${() => setEdit({ kind: 'nursing', ...p })} onKeyDown=${(e) => e.key === 'Enter' && setEdit({ kind: 'nursing', ...p })}>
        <td><div class="strong">${p.name}${p.badge && html` <span class="chip lav">${p.badge}</span>`}</div><div class="small muted">${p.withExpert ? 'Nurse + Expert' : 'Nurse only'}${p.builtIn ? '' : ' · added here'}</div></td>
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
        <td><div class="strong">${p.name}</div><div class="small muted">${p.label ? `Card: ${p.label}` : ''}${p.builtIn ? '' : `${p.label ? ' · ' : ''}added here`}</div></td>
        <td class="small">${p.months[0] === p.months[1] ? `Month ${p.months[0]}` : `Months ${p.months[0]}–${p.months[1]}`}</td>
        <td class="small">${p.includes.map((i) => `${i.sessions} × ${svc[i.serviceId] ?? i.serviceId}`).join(', ')}</td>
        <td class="strong" style="text-align:right">${p.from != null ? rupees(p.from) : '—'}</td>
        <td>${status(p)}</td>
        <td>${delBtn(p)}</td>
      </tr>`)}</tbody></table></div>
      <p class="hint" style="margin:10px 0 0">Families choose how many sessions of each service they want, so the price they pay is worked out from the session prices. The price shown is for the suggested sessions.</p>`}
    ${edit?.kind === 'nursing' && html`<${NursingPackageForm} pkg=${edit} onClose=${() => setEdit(null)} />`}
    ${edit?.kind === 'pregnancy' && html`<${PregnancyPackageForm} pkg=${edit} d=${d} onClose=${() => setEdit(null)} />`}
    ${pricesOpen && html`<${PregnancyPricesForm} d=${d} onClose=${() => setPricesOpen(false)} />`}`;
}

// Deleting a package: families can no longer book it; bookings already made with it keep it.
async function deletePackage(p) {
  if (!confirm(`Delete "${p.name}"? Families can no longer book it. Bookings already made with it stay. This cannot be undone.`)) return;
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
    ${!f.enabled && html`<p class="hint" style="margin:8px 0 0">Off sale: families do not see this package.</p>`}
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
    <p class="hint" style="margin:8px 0 0">Shown to families in pregnancy month ${f.from === f.to ? f.from : `${f.from}–${f.to}`}.${f.enabled ? '' : ' Off sale: families do not see it.'} Tap the numbers to try it.</p>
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

function NursingPackageForm({ pkg, onClose }) {
  const isNew = !pkg.id;
  const shifts0 = !pkg.shiftTypes || pkg.shiftTypes.length > 1 ? 'both' : pkg.shiftTypes[0];
  const [f, setF] = useState({ name: pkg.name ?? '', badge: pkg.badge ?? '', price: shifts0 === 'night' ? '' : pkg.price ?? '', enabled: pkg.enabled ?? true, shifts: shifts0,
    nightPrice: pkg.nightPrice ?? (shifts0 === 'night' ? pkg.price : '') ?? '',
    serviceDays: pkg.serviceDays ?? 30, withExpert: !!pkg.withExpert, includes: (pkg.includes ?? []).join('\n'), swaps: [], swapFrom: 'postnatal-yoga' });
  // What the swap can replace, and what it gives (not the same sessions it replaces).
  const froms = f.withExpert ? swapFroms(f.includes) : [];
  const from = froms.find(([v]) => v === f.swapFrom) ?? froms[0];
  const choices = SWAP_CHOICES.filter(([v]) => v !== from?.[3]);
  const swaps = from ? f.swaps.filter((o) => choices.some(([v]) => v === o.type)) : [];
  const setSwap = (i, k, v) => setF((x) => ({ ...x, swaps: x.swaps.map((o, j) => (j === i ? { ...o, [k]: v } : o)) }));
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const s = usePackageSave(isNew, pkg.id, onClose);
  const go = () => s.save({ kind: 'nursing', ...f, includes: f.includes.split('\n'), yogaSwap: swaps, swapFrom: from?.[0] }, isNew ? `${f.name} added. Families can book it now.` : 'Saved. The app updates within a few seconds.');
  const days = Number(f.serviceDays) || 0;
  return html`<${Modal} drawer title=${isNew ? 'Add nursing package' : `Edit ${pkg.name}`} onClose=${onClose} footer=${formFooter(s, onClose, [isNew ? 'Add package' : 'Save changes', go])}>
    <${NursingPreview} f=${{ ...f, swapLabels: isNew ? swaps.map(swapLabel) : pkg.yogaSwap?.map((o) => o.label) ?? [], swapWhat: swapFromLabel(isNew ? from?.[0] : pkg.swapFrom) }} />
    <fieldset><legend>Package</legend><div class="fgrid">
      <label class="f">Name<input class="input" value=${f.name} maxlength="60" onInput=${set('name')} placeholder="e.g. 60-Day Care" /></label>
      <label class="f">Badge <span class="hint">optional, e.g. Most recommended</span><input class="input" value=${f.badge} maxlength="24" onInput=${set('badge')} /></label>
      ${isNew ? html`<div class="f full">Type<div class="checks" style="margin-top:6px">${[[false, 'Nurse only'], [true, 'Nurse + Expert']].map(([v, l]) =>
          html`<label class=${`check ${f.withExpert === v ? 'on' : ''}`}><input type="radio" name="pk-type" checked=${f.withExpert === v} onChange=${() => setF((x) => ({ ...x, withExpert: v }))} />${l}</label>`)}</div></div>
        <label class="f">Service days <span class="hint">Sundays off, added at the end</span><input class="input" type="number" min="1" max="90" value=${f.serviceDays} onInput=${set('serviceDays')} /></label>`
      : html`<p class="hint full" style="margin:0">${pkg.withExpert ? 'Nurse + Expert' : 'Nurse only'} · ${pkg.serviceDays} service days${pkg.withExpert ? ` · comes with ${(pkg.includes ?? []).join(', ')}` : ''}. The days and what comes with it are fixed, because families who booked it use them.</p>`}
      ${isNew && f.withExpert && html`<label class="f full">Comes with <span class="hint">one per line, e.g. 1 online lactation session, 4 postnatal yoga classes, 1 rescue night</span>
        <textarea class="input" rows="4" value=${f.includes} onInput=${set('includes')}></textarea>
        <span class="hint">Start each line with the number. Lactation, mental health, nutrition and postnatal yoga become online sessions the family books; "rescue night" becomes a night nurse visit.</span></label>`}
      ${isNew && from && html`<div class="f full">Swap <span class="hint">optional: a family may take one of these instead of all of those sessions, once, before the first one.</span>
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
      ${!isNew && pkg.yogaSwap?.length > 0 && html`<p class="hint full" style="margin:0">Swap the ${swapFromLabel(pkg.swapFrom)} for ${pkg.yogaSwap.map((o) => o.label).join(', or ')}. Fixed, like what comes with it.</p>`}
    </div></fieldset>
    <fieldset><legend>Shifts and prices</legend><div class="fgrid">
      <div class="f full">Sold for<div class="checks" style="margin-top:6px">${[['both', 'Day and night'], ['day', 'Day only'], ['night', 'Night only']].map(([v, l]) =>
        html`<label class=${`check ${f.shifts === v ? 'on' : ''}`}><input type="radio" name="pk-shifts" checked=${f.shifts === v} onChange=${() => setF((x) => ({ ...x, shifts: v,
          ...(v === 'night' && !x.nightPrice ? { nightPrice: x.price } : {}), ...(v !== 'night' && !x.price ? { price: x.nightPrice } : {}) }))} />${l}</label>`)}</div></div>
      ${f.shifts !== 'night' && html`<label class="f">Day shift price (₹) <span class="hint">${perDay(Number(f.price), days)}</span><input class="input" type="number" min="1" value=${f.price} onInput=${set('price')} /></label>`}
      ${f.shifts !== 'day' && html`<label class="f">Night shift price (₹) <span class="hint">${f.nightPrice ? perDay(Number(f.nightPrice), days).replace('day', 'night') : f.shifts === 'both' ? 'empty = same as day' : ''}</span><input class="input" type="number" min="1" value=${f.nightPrice} onInput=${set('nightPrice')} /></label>`}
      <div class="full"><label class=${`check ${f.enabled ? 'on' : ''}`}><input type="checkbox" checked=${f.enabled} onChange=${set('enabled')} />On sale (families can book it)</label></div>
    </div></fieldset>
  <//>`;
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
  return html`<${Modal} drawer title=${isNew ? 'Add pregnancy package' : `Edit ${pkg.name}`} onClose=${onClose} footer=${formFooter(s, onClose, [isNew ? 'Add package' : 'Save changes', go])}>
    <${PregnancyPreview} f=${f} d=${d} counts=${counts} />
    <fieldset><legend>Package</legend><div class="fgrid">
      <label class="f">Name<input class="input" value=${f.name} maxlength="60" onInput=${set('name')} placeholder="e.g. Month 10 Pregnancy Care" /></label>
      <label class="f">Card label <span class="hint">optional, e.g. Month 3–4</span><input class="input" value=${f.label} maxlength="20" onInput=${set('label')} /></label>
      <label class="f full">About <span class="hint">one line families see</span><textarea class="input" maxlength="200" value=${f.about} onInput=${set('about')}></textarea></label>
      <div class="f full">For pregnancy month<div class="row" style="gap:8px;margin-top:6px"><span class="small">from</span>
        <select class="input" style="width:76px" value=${f.from} onChange=${set('from')}>${MONTHS.map((m) => html`<option value=${m}>${m}</option>`)}</select>
        <span class="small">to</span><select class="input" style="width:76px" value=${f.to} onChange=${set('to')}>${MONTHS.map((m) => html`<option value=${m}>${m}</option>`)}</select></div></div>
      <label class="f">Valid for (days) <span class="hint">time to use the sessions</span><input class="input" type="number" min="7" max="365" value=${f.validityDays} onInput=${set('validityDays')} /></label>
      <div class="full"><label class=${`check ${f.enabled ? 'on' : ''}`}><input type="checkbox" checked=${f.enabled} onChange=${set('enabled')} />On sale (families can book it)</label></div>
    </div></fieldset>
    <fieldset><legend>Services and suggested sessions</legend>
      <p class="hint" style="margin:0 0 8px">Families can change the number of sessions or leave a service out. Bookings already made keep what they chose.</p>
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
  return html`<${Modal} drawer title="Session prices in pregnancy packages" onClose=${onClose}
    footer=${html`${err && html`<div class="alert bad grow" role="alert" style="padding:8px 12px">${err}</div>`}<button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy} onClick=${save}>${busy ? 'Saving…' : 'Save prices'}</button>`}>
    <p class="hint" style="margin:0 0 12px">A pregnancy package costs the sum of its sessions. Group classes have a price for each number of classes; other services a price per session. Leave a box empty for no price. Bookings already made keep their price.</p>
    ${list.map((s) => html`<div class="price-svc"><div class="strong small">${s.name}${s.inUse ? '' : html` <span class="hint">not in a package yet</span>`}</div>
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
  if (!confirm(`Delete "${o.title || (o.kind === 'none' ? 'Marketing banner' : 'Offer banner')}"? It disappears from the app. Bookings already made keep their price.`)) return false;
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
      <p class="muted small" style="margin:0">A live offer is the first banner on the family app's Home, and families see and pay the offer price on the packages and services it is for.</p>
      <button class="btn primary" style="margin-left:auto" onClick=${() => setEdit({})}><${Icon} name="badge-percent" size=${16} />Add offer or banner</button>
    </div>
    <div class="card table-wrap"><table>
      <thead><tr><th>Offer</th><th>Discount</th><th>Services</th><th>Dates</th><th>Status</th><th><span class="sr">Delete</span></th></tr></thead>
      <tbody>${d.offers.map((o) => {
        const [st, tone] = offerState(o, d.today);
        return html`<tr class="click" tabindex="0" onClick=${() => setEdit(o)} onKeyDown=${(e) => e.key === 'Enter' && setEdit(o)}>
          <td><div class="strong">${o.title || (o.kind === 'none' ? 'Marketing banner' : 'Offer banner')}</div><div class="small muted">${[o.image && 'Your designed image', o.shift !== 'any' && (o.shift === 'day' ? 'Day shifts only' : 'Night shifts only'), o.firstOnly && 'First booking only'].filter(Boolean).join(' · ')}</div></td>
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

function OfferForm({ offer, data, onClose }) {
  const isNew = !offer.id;
  const [f, setF] = useState(() => ({
    title: offer.title ?? '', text: offer.text ?? '', services: offer.services ?? [], kind: offer.kind ?? 'percent', value: offer.value || '',
    from: offer.from ?? data.today, to: offer.to ?? addDays(data.today, 13), firstOnly: !!offer.firstOnly, photo: offer.photo ?? 'care',
    shift: offer.shift ?? 'any', image: offer.image ?? null, ratio: offer.ratio ?? '3:2', design: offer.image || !offer.id ? 'image' : 'text', active: offer.active ?? true,
  }));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const pick = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const toggle = (id) => setF((x) => ({ ...x, services: x.services.includes(id) ? x.services.filter((y) => y !== id) : [...x.services, id] }));
  const photoRef = useRef(null), imageRef = useRef(null);
  const [uploading, setUploading] = useState(null);
  const [dims, setDims] = useState(null); // the banner image's own width and height
  const fresh = useRef(false); // a new image was just uploaded: pick the shape that shows it complete
  const imageLoaded = (e) => {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    setDims([w, h]);
    if (fresh.current) { fresh.current = false; pick('ratio', nearestRatio(w, h)); }
  };
  // field: 'photo' (the right third of a headline banner) or 'image' (a whole banner designed as one picture, kept sharper)
  const upload = async (file, field) => {
    setUploading(field);
    try { const path = await uploadPhoto(file, field === 'image' ? 1600 : 1000); if (path) { fresh.current = field === 'image'; setF((x) => ({ ...x, [field]: path })); } setErr(null); } catch (e) { setErr(e.message); } finally { setUploading(null); }
  };
  const save = async () => {
    setBusy(true); setErr(null);
    const body = { ...f, value: Number(f.value), image: f.design === 'image' ? f.image : null };
    try {
      if (f.design === 'image' && !f.image) throw new Error('Upload your banner image, or choose Headline and photo.');
      if (isNew) await api('/admin/offers', { method: 'POST', body }); else await api(`/admin/offers/${offer.id}`, { method: 'PUT', body });
      toast(isNew ? 'Added. Families see it in the app within a few seconds.' : 'Saved. The app updates within a few seconds.');
      refreshAll(); onClose();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const none = f.kind === 'none';
  const nurse = f.services.includes('nurse-expert') || f.services.includes('nurse-only');
  const off = none ? '' : f.value ? offerOff({ kind: f.kind, value: f.value }) : (f.kind === 'percent' ? '–% off' : '₹– off');
  const setType = (marketing) => setF((x) => ({ ...x, kind: marketing ? 'none' : x.kind === 'none' ? 'percent' : x.kind }));
  const radio = (k, v, label) => html`<label class=${`check ${f[k] === v ? 'on' : ''}`}><input type="radio" name=${k} checked=${f[k] === v} onChange=${() => pick(k, v)} />${label}</label>`;
  return html`<${Modal} drawer title=${isNew ? 'Add offer or banner' : none ? 'Edit marketing banner' : 'Edit offer'} onClose=${onClose}
    footer=${html`${!isNew && html`<button class="btn danger" style="margin-right:auto" onClick=${async () => { if (await deleteOffer(offer)) onClose(); }}><${Icon} name="trash-2" size=${15} />Delete</button>`}${err && html`<div class="alert bad grow" role="alert" style="padding:8px 12px">${err}</div>`}<button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy || !!uploading} onClick=${save}>${busy ? 'Saving…' : isNew ? 'Add' : 'Save changes'}</button>`}>
    <fieldset><legend>What is it?</legend><div class="row wrap">
      <label class=${`check ${!none ? 'on' : ''}`}><input type="radio" name="type" checked=${!none} onChange=${() => setType(false)} />Offer (money off)</label>
      <label class=${`check ${none ? 'on' : ''}`}><input type="radio" name="type" checked=${none} onChange=${() => setType(true)} />Marketing banner (no offer)</label>
    </div>${none && html`<p class="hint" style="margin:6px 0 0">Shows your banner on Home. No prices change.</p>`}</fieldset>
    <fieldset><legend>${none ? 'Tapping the banner opens' : 'Discount'}</legend><div class="stack">
      ${!none && html`<div class="row wrap">
        ${radio('kind', 'percent', '% off')}${radio('kind', 'amount', '₹ off')}
        <label class="f" style="width:150px">${f.kind === 'percent' ? 'Percent (1–90)' : 'Rupees off'}<input class="input" type="number" min="1" max=${f.kind === 'percent' ? 90 : 100000} inputmode="numeric" value=${f.value} onInput=${set('value')} /></label>
      </div>`}
      ${none && html`<p class="hint" style="margin:0">Optional. Tick a package or service, or nothing to open Book Care.</p>`}
      ${[[none ? 'Packages' : 'On these packages', data.packages], [none ? 'Expert services' : 'On these expert services', data.services]].map(([label, items]) => html`<div><div class="f" style="margin-bottom:6px">${label}</div><div class="checks">
        ${items.map((s) => html`<label class=${`check ${f.services.includes(s.id) ? 'on' : ''}`}><input type="checkbox" checked=${f.services.includes(s.id)} onChange=${() => toggle(s.id)} />${s.name}</label>`)}</div></div>`)}
      ${!none && nurse && html`<div><div class="f" style="margin-bottom:6px">Nurse package shifts</div><div class="row wrap">${radio('shift', 'any', 'Day and night')}${radio('shift', 'day', 'Day only')}${radio('shift', 'night', 'Night only')}</div></div>`}
      ${!none && html`<p class="hint" style="margin:0">Packages: taken off the package price. Expert services: taken off each expert's own price, single sessions and courses. Extending a nurse booking keeps its price. At least ₹1 is always paid.</p>
      <label class=${`check ${f.firstOnly ? 'on' : ''}`} style="align-self:flex-start"><input type="checkbox" checked=${f.firstOnly} onChange=${set('firstOnly')} />Only for a family's first booking</label>`}
    </div></fieldset>
    <fieldset><legend>Dates</legend><div class="fgrid">
      <label class="f">First day<input class="input" type="date" value=${f.from} onInput=${set('from')} /></label>
      <label class="f">Last day<input class="input" type="date" value=${f.to} onInput=${set('to')} /></label>
    </div><p class="hint" style="margin:6px 0 0">The banner shows from the first day and disappears after the last day.</p></fieldset>
    <fieldset><legend>Home banner</legend><div class="stack">
      <div class="row wrap">${radio('design', 'image', 'My own image (covers the whole banner)')}${radio('design', 'text', 'Headline and photo')}</div>
      <label class="f">${f.design === 'image' ? html`Title <span class="hint">optional · for this list, and read aloud for people who cannot see the image</span>` : 'Headline'}
        <input class="input" value=${f.title} maxlength="80" onInput=${set('title')} placeholder=${none ? 'e.g. Free breastfeeding workshop this Saturday' : 'e.g. 20% off lactation consultations'} /></label>
      ${f.design === 'text' ? html`
        <label class="f">Line below <span class="hint">optional</span><input class="input" value=${f.text} maxlength="160" onInput=${set('text')} placeholder="e.g. Book any lactation session this month." /></label>
        <div><div class="f" style="margin-bottom:6px">Photo</div><div class="offer-photos" role="radiogroup" aria-label="Banner photo">
          ${[...(f.photo.includes('/') ? [f.photo] : []), ...data.photos].map((p) => html`<button role="radio" aria-checked=${f.photo === p} aria-label=${p.includes('/') ? 'Your photo' : p} class=${f.photo === p ? 'on' : ''} onClick=${() => pick('photo', p)}><img src=${offerPhoto(p)} alt="" /></button>`)}
          <input type="file" accept="image/jpeg,image/png,image/webp" ref=${photoRef} hidden onChange=${(e) => { upload(e.target.files[0], 'photo'); e.target.value = ''; }} />
          <button class="offer-upload" disabled=${!!uploading} onClick=${() => photoRef.current.click()}><${Icon} name="upload" size=${18} /><span>${uploading === 'photo' ? 'Uploading…' : 'Your photo'}</span></button></div>
          <p class="hint" style="margin:6px 0 0">Upload your own photo, or pick one of the app's. A tall (portrait) photo fits best; the right third of the banner shows it.</p></div>
        <div><div class="f" style="margin-bottom:6px">Preview</div>
          <div class="offer-preview"><div class="ob-body">${off && html`<span class="ob-tag">${off} · till ${fmtDate(f.to, 'short')}</span>`}
            <div class="ob-title">${f.title || 'Your headline'}</div><div class="ob-sub">${f.text || `On ${f.services.map((id) => [...data.packages, ...data.services].find((s) => s.id === id)?.name).filter(Boolean).join(', ') || 'what you chose'}.`}</div>
            <span class="ob-btn">Book now</span></div><img src=${offerPhoto(f.photo)} alt="" /></div></div>`
      : html`<div>
          <input type="file" accept="image/jpeg,image/png,image/webp" ref=${imageRef} hidden onChange=${(e) => { upload(e.target.files[0], 'image'); e.target.value = ''; }} />
          ${f.image ? html`<${BannerPreview} image=${f.image} ratio=${f.ratio} alt=${f.title} onLoad=${imageLoaded} />` : html`<button class="offer-image empty" disabled=${!!uploading} onClick=${() => imageRef.current.click()}><${Icon} name="upload" size=${22} /><span>${uploading === 'image' ? 'Uploading…' : 'Upload your banner image'}</span></button>`}
          ${f.image && html`<button class="btn sm" style="margin-top:8px" disabled=${!!uploading} onClick=${() => imageRef.current.click()}><${Icon} name="upload" size=${15} />${uploading === 'image' ? 'Uploading…' : 'Change image'}</button>`}
          <div class="f" style="margin:14px 0 6px">Banner shape</div>
          <div class="ratio-pick" role="radiogroup" aria-label="Banner shape">${RATIOS.map(([r, label, size]) => html`<button role="radio" aria-checked=${f.ratio === r} class=${f.ratio === r ? 'on' : ''} onClick=${() => pick('ratio', r)}>
            <i style=${`aspect-ratio:${r.replace(':', ' / ')}`}></i><b>${label}</b><span>${r} · ${size}</span></button>`)}</div>
          <p class="hint" style="margin:6px 0 0">${!f.image ? html`Design your image at the size of the shape you want; after uploading, the shape that shows it complete is chosen for you.`
            : !dims ? '' : Math.abs(Math.log(dims[0] / dims[1] / ratioNum(f.ratio))) < 0.03 ? html`Your image (${dims[0]} × ${dims[1]}) fits this shape: it shows complete.`
            : html`Your image is ${dims[0]} × ${dims[1]}, so its ${dims[0] / dims[1] > ratioNum(f.ratio) ? 'left and right edges' : 'top and bottom'} are trimmed, as in the preview. <button class="link" onClick=${() => pick('ratio', nearestRatio(...dims))}>Use ${RATIOS.find(([r]) => r === nearestRatio(...dims))[1]} (${nearestRatio(...dims)})</button> to show more of it.`}</p></div>`}
      ${!isNew && html`<label class=${`check ${f.active ? 'on' : ''}`} style="align-self:flex-start"><input type="checkbox" checked=${f.active} onChange=${set('active')} />On (untick to stop it now)</label>`}
    </div></fieldset>
  <//>`;
}

// How a designed banner image looks on the family app's Home: phone width, edge to edge, in the chosen shape.
function BannerPreview({ image, ratio, alt, onLoad }) {
  return html`<div class="phone-prev" aria-label="Preview on the app's Home">
    <div class="pp-head"><span class="pp-hi">Good morning</span><span class="pp-bell"></span></div>
    <div class="pp-banner" style=${`aspect-ratio:${ratio.replace(':', ' / ')}`}><img src=${`/${image}`} alt=${alt || 'Your banner'} onLoad=${onLoad} /></div>
    <div class="pp-dots"><i class="on"></i><i></i><i></i></div>
    <div class="pp-row"><i></i><i></i><i></i></div><div class="pp-card"></div>
  </div>`;
}

// An expert's own price for each paid option of the services she offers. Filled in with her price (the standard
// one until changed). The server keeps only prices that differ from the standard. Package prices do not change.
function SessionPrices({ services, catalog, prices, onChange }) {
  const offered = services.filter((s) => (catalog[s.id] ?? []).some((o) => o.price > 0));
  if (!offered.length) return null;
  return html`<fieldset><legend>Session prices</legend>
    <p class="hint" style="margin:0 0 10px">Families see and pay these prices when they book this expert. Keep the standard price or change it. Prices inside pregnancy and postpartum packages stay the same.</p>
    ${offered.map((s) => html`<div class="price-svc"><div class="strong small">${s.name}</div>
      ${catalog[s.id].filter((o) => o.price > 0).map((o) => {
        const v = prices[o.id] ?? o.price;
        const changed = String(v) !== String(o.price);
        return html`<div class="price-row">
          <span class="small">${o.label}<span class="hint"> · ${o.sessions > 1 ? `${o.sessions} sessions × ` : ''}${o.duration} min</span></span>
          <label class="price-in"><span class="sr">${s.name} ${o.label} price</span>₹<input class="input" type="number" min="1" step="1" inputmode="numeric" value=${v} onInput=${(e) => onChange(o.id, e.target.value)} /></label>
          <span class="hint price-std">${changed ? html`Standard ${rupees(o.price)} · <button class="link" onClick=${() => onChange(o.id, o.price)}>Reset</button>` : o.sessions > 1 ? `${rupees(Math.round(v / o.sessions))}/session` : 'Standard'}</span>
        </div>`;
      })}</div>`)}
  </fieldset>`;
}

function ProForm({ pro, leaves, services, catalog, onClose }) {
  const isNew = !pro.id;
  const nurse = pro.role === 'nurse';
  const [f, setF] = useState(() => ({
    role: pro.role, name: pro.name ?? '', designation: pro.designation ?? (nurse ? 'Newborn Nurse' : ''), qualification: pro.qualification ?? '',
    experience: pro.experience ?? '', phone: pro.phone ?? '', email: pro.email ?? '', photo: pro.photo ?? '',
    languages: (pro.languages ?? ['English']).join(', '), specialisations: (pro.specialisations ?? []).join(', '),
    education: (pro.education ?? []).join(', '), certifications: (pro.certifications ?? []).join(', '), about: pro.about ?? '',
    verified: pro.verified ?? false, active: pro.active ?? true, calUrl: pro.calUrl ?? '',
    shiftTypes: pro.shiftTypes ?? ['day'], weeklyOff: pro.weeklyOff ?? [0], staffId: pro.staffId ?? '',
    services: pro.services ?? [], prices: { ...(pro.prices ?? {}) }, workDays: pro.schedule?.workDays ?? [1, 2, 3, 4, 5, 6], slots: (pro.schedule?.slots ?? ['10:00', '11:00', '15:00']).join(', '),
  }));
  // An expert with a Cal.com link is booked from that calendar (src/ui/cal.js): no demo calendar or leave here.
  const liveCal = !nurse && /^https:\/\/(app\.)?cal\.com\/\S+$/i.test(f.calUrl.trim());
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  // Expert services and the free call; a service switched off in Services shows only while she still has it.
  const svcs = services.filter((s) => s.kind !== 'nursing' && ((s.active !== false && !s.removed) || f.services.includes(s.id)));
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const toggle = (k, v) => setF((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));

  const upload = async (file) => {
    try { const path = await uploadPhoto(file); if (path) setF((x) => ({ ...x, photo: path })); setErr(null); } catch (e) { setErr(e.message); }
  };

  const save = async () => {
    if (!f.phone.trim() || !f.email.trim()) { setErr('Phone and email are required.'); return; }
    setBusy(true); setErr(null);
    try {
      const body = { ...f, experience: Number(f.experience) || 0, key: pro.key }; // key: the profile as it was opened (see server)
      if (isNew) await api('/admin/pros', { method: 'POST', body }); else await api(`/admin/pros/${pro.id}`, { method: 'PUT', body });
      toast(isNew ? `${f.name} added. They now appear in the app.` : 'Saved. The app updates within a few seconds.');
      refreshAll(); onClose();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const myLeaves = leaves.filter((l) => l.proId === pro.id);
  return html`<${Modal} drawer title=${isNew ? `Add ${nurse ? 'nurse' : 'expert'}` : `Edit ${pro.name}`} onClose=${onClose}
    footer=${html`${err && html`<div class="alert bad grow" role="alert" style="padding:8px 12px">${err}</div>`}<button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy} onClick=${save}>${busy ? 'Saving…' : isNew ? 'Add' : 'Save changes'}</button>`}>
    <fieldset><legend>Profile photo</legend>
      <div class="photo-row"><${Avatar} person=${{ name: f.name, photo: f.photo }} size=${84} />
        <div class="stack"><input type="file" accept="image/jpeg,image/png,image/webp" ref=${fileRef} hidden onChange=${(e) => upload(e.target.files[0])} />
          <button class="btn" onClick=${() => fileRef.current.click()}><${Icon} name="upload" size=${16} />${f.photo ? 'Change photo' : 'Upload photo'}</button>
          <div class="hint">JPG, PNG or WebP, under 5 MB. Shown in the app on profiles and booking screens.</div></div></div>
    </fieldset>
    <fieldset><legend>Details</legend><div class="fgrid">
      <label class="f">Full name<input class="input" value=${f.name} onInput=${set('name')} placeholder="e.g. Rekha T." /></label>
      ${isNew && !nurse && html`<label class="f">Role<select class="input" value=${f.role} onChange=${set('role')}><option value="consultant">Expert / consultant</option><option value="coordinator">Care coordinator</option></select></label>`}
      ${nurse
        ? html`<label class="f">Nurse ID<input class="input" value=${f.staffId} onInput=${set('staffId')} maxlength="30" placeholder="e.g. your staff number" />
            <span class="hint">${pro.id ? `System ID ${pro.id} (links bookings and shifts, does not change)` : 'A system ID (CW-N-…) is also given when you add the nurse.'}</span></label>`
        : html`<label class="f">Designation<input class="input" value=${f.designation} onInput=${set('designation')} placeholder="e.g. Lactation Consultant" /></label>`}
      <label class="f">Qualification<input class="input" value=${f.qualification} onInput=${set('qualification')} placeholder="e.g. GNM Nursing, IBCLC" /></label>
      <label class="f">Experience (years)<input class="input" type="number" min="0" max="60" value=${f.experience} onInput=${set('experience')} /></label>
      <label class="f"><span>Phone <span class="req">*</span></span><input class="input" type="tel" required inputmode="tel" value=${f.phone} onInput=${set('phone')} placeholder="10-digit mobile, not shown to families" /></label>
      <label class="f"><span>Email <span class="req">*</span></span><input class="input" type="email" required value=${f.email} onInput=${set('email')} placeholder="Not shown to families" /></label>
      <label class="f full">Languages <span class="hint">comma separated</span><input class="input" value=${f.languages} onInput=${set('languages')} /></label>
      <label class="f full">Specialisations <span class="hint">comma separated</span><input class="input" value=${f.specialisations} onInput=${set('specialisations')} /></label>
      <label class="f">Education<input class="input" value=${f.education} onInput=${set('education')} /></label>
      <label class="f">Certifications<input class="input" value=${f.certifications} onInput=${set('certifications')} /></label>
      <label class="f full">About <span class="hint">shown on the profile in the app</span><textarea class="input" value=${f.about} onInput=${set('about')}></textarea></label>
      <div class="full row wrap">
        <label class=${`check ${f.active ? 'on' : ''}`}><input type="checkbox" checked=${f.active} onChange=${set('active')} />Active (bookable in the app)</label>
        <label class=${`check ${f.verified ? 'on' : ''}`}><input type="checkbox" checked=${f.verified} onChange=${set('verified')} />Documents verified</label>
      </div>
    </div></fieldset>

    ${nurse ? html`<fieldset><legend>Nursing</legend><div class="stack">
      <div><div class="f" style="margin-bottom:6px">Shifts</div><div class="checks">
        ${['day', 'night'].map((s) => html`<label class=${`check ${f.shiftTypes.includes(s) ? 'on' : ''}`}><input type="checkbox" checked=${f.shiftTypes.includes(s)} onChange=${() => toggle('shiftTypes', s)} />${cap(s)} shift</label>`)}</div></div>
      <div><div class="f" style="margin-bottom:6px">Weekly off</div><div class="checks">
        ${DAYS.map((name, i) => html`<label class=${`check ${f.weeklyOff.includes(i) ? 'on' : ''}`}><input type="checkbox" checked=${f.weeklyOff.includes(i)} onChange=${() => toggle('weeklyOff', i)} />${name}</label>`)}</div></div>
    </div></fieldset>`
    : html`<fieldset><legend>Services</legend><div class="checks">
        ${svcs.map((s) => html`<label class=${`check ${f.services.includes(s.id) ? 'on' : ''}`}><input type="checkbox" checked=${f.services.includes(s.id)} onChange=${() => toggle('services', s.id)} />${s.short}</label>`)}</div></fieldset>
      <${SessionPrices} services=${svcs.filter((s) => f.services.includes(s.id))} catalog=${catalog} prices=${f.prices}
        onChange=${(id, v) => setF((x) => ({ ...x, prices: { ...x.prices, [id]: v } }))} />
      ${!liveCal && html`<fieldset><legend>Availability (demo calendar)</legend><div class="stack">
        <div><div class="f" style="margin-bottom:6px">Working days</div><div class="checks">
          ${DAYS.map((name, i) => html`<label class=${`check ${f.workDays.includes(i) ? 'on' : ''}`}><input type="checkbox" checked=${f.workDays.includes(i)} onChange=${() => toggle('workDays', i)} />${name}</label>`)}</div></div>
        <label class="f">Slot start times <span class="hint">24-hour, comma separated, e.g. 09:00, 11:30, 16:00</span><input class="input" value=${f.slots} onInput=${set('slots')} /></label>
      </div></fieldset>`}`}

    <fieldset><legend>Cal.com</legend>
      <label class="f">Booking link <span class="hint">optional for now, e.g. https://cal.com/meera/consultation</span><input class="input" type="url" value=${f.calUrl} onInput=${set('calUrl')} placeholder="https://cal.com/…" /></label>
      <p class="hint" style="margin:6px 0 0">${liveCal
        ? 'Families book from this Cal.com calendar: its free times, days off and leave are used, so the demo calendar and leave here are not needed.'
        : `Saved for later. Until Cal.com sync is switched on, the ${nurse ? 'availability board' : 'demo calendar above'} is used and booked dates are blocked automatically.`}</p>
    </fieldset>

    ${!isNew && !liveCal && html`<${LeaveEditor} pro=${pro} leaves=${myLeaves} />`}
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
  const removeLeave = (l) => {
    if (!confirm(`Remove this ${l.kind === 'absence' ? 'absence' : 'leave'} (${l.from === l.to ? fmtDate(l.from) : `${fmtDate(l.from)} – ${fmtDate(l.to)}`})?`)) return;
    act(() => api(`/admin/leaves/${l.id}`, { method: 'DELETE' }), 'Removed.');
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
// Missed PINs: visits whose check-in or check-out PIN was still not entered 3 hours after the shift ended, and visits
// whose PINs the family's app holds back because the same nurse has an earlier visit there not finished. Both PINs are
// shown so the care team can give them to the nurse to enter in her app; a visit leaves the list once both are entered.
// The nurse app's admin dashboard (attendance, schedules, leave and profile edits) from the nurse server, inside this page.
// A one-time pass from this server signs it in, so the admin signs in here only.
// tab: the nurse page picked in the sidebar. The frame signs in once; after that a new tab only changes its #page
// (no reload), and the frame tells us when its own links change the page, so the sidebar follows.
function NurseApp({ tab }) {
  const [src, setSrc] = useState(null);
  const [err, setErr] = useState(null);
  const base = useRef(null);
  useEffect(() => {
    api('/admin/nurse-pass').then((r) => { base.current = r.url; setSrc(r.url + '/admin/sso?t=' + encodeURIComponent(r.pass) + '&to=' + tab); }, (e) => setErr(e.message));
    const seen = (e) => {
      if (!base.current || e.origin !== new URL(base.current).origin || !NURSE_PAGES.some(([t]) => t === e.data?.nurseTab)) return;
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

function MissedPins() {
  const state = useData('/admin/missed-pins');
  const [q, setQ] = useState('');
  const d = state.data;
  if (!d) return html`<${Loading} state=${state} />`;
  const words = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const rows = d.list.filter((m) => {
    const text = `${m.nurse} ${m.nurseId} ${m.nursePhone ?? ''} ${m.family} ${m.customerId} ${m.familyPhone ?? ''} ${m.bookingId} ${m.date} ${fmtDate(m.date, 'short')}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const pinCell = (pin, done) => (done ? html`<span class="small muted">Entered ${fmtTime(done)}</span>` : html`<b class="num" style="font-size:16px;letter-spacing:2px">${pin}</b>`);
  const why = (m) => (m.why === 'held' ? ['', `Waiting for ${fmtDate(m.blockedBy, 'short')}`] : m.step === 'check-out' ? ['bad', 'Check-out missed'] : ['bad', 'Check-in missed']);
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

function Payments() {
  const state = useData('/admin/payments');
  const today = useToday();
  const [period, setPeriod, pickPeriod] = usePeriod(today);
  const [q, setQ] = useState('');
  // Payments for cancelled bookings are left out (refunded ones stay, so refunds still add up).
  const d = state.data?.filter((p) => !(p.bookingCancelled && p.status === 'paid'));
  const rows = (d ?? []).filter((p) => inPeriod(p.date, period));
  const words = q.trim().toLowerCase();
  const shown = words ? rows.filter((p) => [p.invoiceNo, p.id, p.bookingId, p.extendsBookingId, p.customer, p.service, p.option, p.pro, p.method, p.status, p.amount].join(' ').toLowerCase().includes(words)) : rows;
  const pg = usePages(shown, JSON.stringify(period) + words);
  if (!d) return html`<${Loading} state=${state} />`;
  const sum = (l, st) => l.filter((p) => p.status === st).reduce((a, p) => a + p.amount, 0);
  const thisMonth = (today ?? '').slice(0, 7);
  const [label, list] = period.kind === 'all' ? [thisMonth ? `in ${monthName(thisMonth).split(' ')[0]}` : 'this month', d.filter((p) => p.date.startsWith(thisMonth))] : [periodLabel(period), rows];
  return html`
    <${PeriodFilter} f=${period} setF=${setPeriod} pick=${pickPeriod} what="Payment date">
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search payments</span><input placeholder="Search invoice, booking ID, family, service" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
    <//>
    <div class="kpis" style="grid-template-columns:repeat(4,1fr)">
      <${Kpi} icon="indian-rupee" label=${period.kind === 'all' ? `Collected ${label}` : `Collected · ${label}`} value=${rupees(sum(list, 'paid'))} />
      <${Kpi} icon="indian-rupee" label="Collected, all time" value=${rupees(sum(d, 'paid'))} />
      <${Kpi} icon="refresh-cw" label=${period.kind === 'all' ? 'Refunded, all time' : `Refunded · ${label}`} value=${rupees(sum(rows, 'refunded'))} />
      <${Kpi} icon="receipt" label=${period.kind === 'all' ? 'Payments' : `Payments · ${label}`} value=${rows.length} />
    </div>
    <div class="card table-wrap"><table>
      <thead><tr><th>Date</th><th>Payment</th><th>Family</th><th>Service</th><th>Professional</th><th>Method</th><th style="text-align:right">Amount</th><th>Status</th></tr></thead>
      <tbody>${pg.rows.map((p) => html`<tr>
        <td class="small">${fmtDate(p.date, 'short')} ${p.date.slice(0, 4)}</td>
        <td><div class="small strong">${p.invoiceNo ?? p.id}</div><div class="small muted">${p.bookingId}</div></td>
        <td>${p.customer}</td>
        <td><div>${p.service}</div><div class="small muted">${[p.extendsBookingId ? `Extension of ${p.extendsBookingId}` : p.option, p.shiftType && cap(p.shiftType)].filter(Boolean).join(' · ')}</div></td>
        <td>${p.pro ?? '—'}</td><td>${p.method ?? '—'}</td>
        <td class="num strong" style="text-align:right">${rupees(p.amount)}</td>
        <td><${StatusChip} status=${p.status} /></td>
      </tr>`)}
      ${shown.length === 0 && html`<tr><td colspan="8" class="empty">${rows.length ? 'No payments match your search.' : `No payments for ${periodLabel(period)}.`}</td></tr>`}</tbody></table></div>
    <${Pager} p=${pg} noun="payments" />`;
}

// Family accounts. "Delete permanently" removes the account and everything linked to it from the database.
function Families() {
  const state = useData('/admin/customers');
  const [q, setQ] = useState('');
  const [del, setDel] = useState(null);
  const d = state.data;
  const rows = (d ?? []).filter((c) => !q || `${c.id} ${c.name} ${c.mobile ?? ''} ${c.email ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  const pg = usePages(rows, q);
  if (!d) return html`<${Loading} state=${state} />`;
  return html`
    <div class="toolbar">
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search</span><input placeholder="Search name, mobile, email, account ID" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
      <span class="muted small">${d.length} account${d.length === 1 ? '' : 's'}</span>
    </div>
    <div class="card table-wrap"><table>
      <thead><tr><th>Account</th><th>Mobile</th><th>Email</th><th class="num">Bookings</th><th>Upcoming</th><th></th></tr></thead>
      <tbody>${pg.rows.map((c) => html`<tr>
        <td><div class="strong">${c.name}</div><div class="small muted">${c.id}${c.area ? ` · ${c.area}` : ''}${c.signedUp ? '' : ' · demo / not signed up'}</div>
          ${c.deleteAsked && html`<span class="chip bad">Asked to delete</span>`}</td>
        <td class="small">${c.mobile || '—'}</td><td class="small">${c.email || '—'}</td>
        <td class="num">${c.bookings}</td>
        <td class="small">${[c.visitsLeft && `${c.visitsLeft} nurse visit${c.visitsLeft === 1 ? '' : 's'}`, c.sessionsLeft && `${c.sessionsLeft} session${c.sessionsLeft === 1 ? '' : 's'}`].filter(Boolean).join(', ') || '—'}</td>
        <td><button class="btn sm danger" onClick=${() => setDel(c)}><${Icon} name="trash-2" size=${15} />Delete permanently</button></td>
      </tr>`)}
      ${rows.length === 0 && html`<tr><td colspan="6" class="empty">No accounts found.</td></tr>`}</tbody></table></div>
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
