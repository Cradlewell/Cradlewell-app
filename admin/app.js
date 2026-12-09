// Cradlewell admin dashboard (Preact + htm, no build step). Data comes from the MySQL API.
import { h, html, render, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import ICONS from './icons.js';
import { fmtDate, fmtTime, fmtTimeRange, fmtDateRuns, addDays, dow, realNowIST } from '../src/lib/dates.js';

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
  ['/experts', 'Expert calendar', 'calendar-clock'],
  ['/expert-bookings', 'Expert bookings', 'chart-column'],
  ['/team', 'Nurses & experts', 'users'],
  ['/bookings', 'Bookings', 'receipt'],
  ['/payments', 'Payments', 'indian-rupee'],
  ['/families', 'Families', 'house'],
  ['/nurse-app', 'Nurse app', 'smartphone'],
  ['/messages', 'Messages', 'message-square'],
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

  const outbox = useData(auth ? '/admin/messages' : null);
  serverToday = useData(auth ? '/admin/me' : null).data?.now?.date; // pages re-render with App, so they see a new date
  if (auth === null) return null;
  if (!auth) return html`<${Login} onDone=${() => setAuth(true)} />${msg && html`<div class="toast" role="status">${msg}</div>`}`;
  const page = PAGES.find(([p]) => p === path) ?? PAGES[0];
  const View = { '/': Overview, '/nurses': NurseBoard, '/experts': ExpertCalendar, '/expert-bookings': ExpertBookings, '/team': Team, '/bookings': Bookings, '/payments': Payments, '/families': Families, '/nurse-app': NurseApp, '/messages': Messages }[page[0]];
  return html`<div class="shell">
    <aside class="side">
      <div class="brand"><img src="/assets/brand/logo-icon.webp" alt="" /><b><strong>Cradle</strong>well</b><span>Admin</span></div>
      ${PAGES.map(([p, label, icon]) => html`<a class=${`nav ${p === page[0] ? 'on' : ''}`} href=${`#${p}`} aria-current=${p === page[0] ? 'page' : undefined}><${Icon} name=${icon} />${label}${p === '/messages' && outbox.data?.toSend + outbox.data?.alerts > 0 && html`<span class="count" aria-label=${`${outbox.data.toSend + outbox.data.alerts} need attention`}>${outbox.data.toSend + outbox.data.alerts}</span>`}</a>`)}
      <div class="side-foot">
        <button class="nav" style="border:0;background:none;width:100%" onClick=${() => api('/admin/logout', { method: 'POST' }).finally(() => setAuth(false))}><${Icon} name="log-out" />Sign out</button>
      </div>
    </aside>
    <main class="main">
      <header class="top">
        <h1>${page[1]}</h1>
        <${LiveClock} />
      </header>
      <div class="content"><${View} /></div>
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
  const d = state.data;
  if (!d) return html`<${Loading} state=${state} />`;
  const k = d.kpis, m = d.money, dl = d.downloads;
  const change = m.collectedLastMonth ? Math.round((m.collectedMonth - m.collectedLastMonth) / m.collectedLastMonth * 100) : null;
  const up = (n) => html`<span class="up">+${n}</span>`;
  return html`
    <div class="kpis">
      <${Kpi} icon="video" label="Sessions today" value=${k.sessionsToday} />
      <${Kpi} icon="house" label="Nurses on duty today" value=${k.nursesOnDuty} />
      <${Kpi} icon="baby" label="Active nursing plans" value=${k.activePlans} />
      <${Kpi} icon="indian-rupee" label="Collected today" value=${rupees(k.collectedToday)} sub=${`${k.paymentsToday} payment${k.paymentsToday === 1 ? '' : 's'}`} />
      <${Kpi} icon="triangle-alert" label="Needs action" value=${k.actions} alerting=${k.actions > 0} />
    </div>
    <div class="kpis" style="grid-template-columns:repeat(3,1fr)">
      <${Kpi} icon="indian-rupee" label="Collected this month" value=${rupees(m.collectedMonth)}
        sub=${change === null ? `Nothing collected in ${monthName(m.lastMonth).split(' ')[0]}` : html`<span class=${change >= 0 ? 'up' : 'down'}>${change >= 0 ? '▲' : '▼'} ${Math.abs(change)}%</span> vs ${monthName(m.lastMonth).split(' ')[0]} (${rupees(m.collectedLastMonth)})`} />
      <${Kpi} icon="refresh-cw" label="Refunds this month" value=${rupees(m.refundsMonth)}
        sub=${m.refunds ? `${m.refunds} refund${m.refunds === 1 ? '' : 's'} · ${m.refundedTo.slice(0, 2).join(', ')}${m.refundedTo.length > 2 ? '…' : ''}` : 'No refunds'} />
      <${Kpi} icon="smartphone" label="App downloads" value=${dl.total.toLocaleString('en-IN')}
        sub=${html`${up(dl.thisMonth)} this month · Android ${dl.android} · iPhone ${dl.ios}${dl.web ? ` · ${dl.web} on the web (not counted)` : ''}`} />
    </div>
    <${Checkins} list=${d.checkins} />
    <div style="margin-top:20px"><${Actions} actions=${d.actions} /></div>
    <div class="cols-3">
      <${PackageCard} title="Pregnancy packages" month=${m.month} p=${d.packages.pregnancy} second=${['Sessions to schedule', d.packages.pregnancy.toSchedule, true]} color="var(--primary)" />
      <${PackageCard} title="Nursing care packages" month=${m.month} p=${d.packages.nursing} second=${['Active plans now', d.packages.nursing.activePlans]} color="var(--teal)" />
      <${PackageCard} title="Expert session packages" month=${m.month} p=${d.packages.expert} second=${['Sessions to schedule', d.packages.expert.toSchedule, true]} color="#8B6BC7" />
    </div>
    <div class="cols-2">
      <section class="card"><div class="card-h"><h2>New bookings, last 14 days</h2><div class="legend" style="margin-left:auto"><span><i style="background:var(--primary)"></i>Consultations</span><span><i style="background:var(--teal)"></i>Nursing</span></div></div>
        <div class="card-b chart"><${StackedBars} data=${d.charts.bookingsByDay} /></div></section>
      <section class="card"><div class="card-h"><h2>Revenue by service</h2><span class="muted small">${monthName(m.month)}</span></div>
        <div class="card-b"><${HBars} data=${d.charts.revenueByService} /></div></section>
    </div>`;
}

function Kpi({ icon, label, value, alerting, sub }) {
  return html`<div class=${`card kpi ${alerting ? 'alerting' : ''}`}><div class="label"><${Icon} name=${icon} size=${16} />${label}</div><div class="value num">${value}</div>${sub && html`<div class="small muted sub">${sub}</div>`}</div>`;
}

// Today's home visits: has the nurse checked in with the family's PIN?
const CHECK = { late: ['bad', 'Not checked in'], cover: ['bad', 'Needs backup'], in: ['ok', 'Checked in'], later: ['', 'Later today'], out: ['', 'Checked out'] };
function Checkins({ list }) {
  const n = (st) => list.filter((c) => c.status === st).length;
  const summary = [`${list.length} visit${list.length === 1 ? '' : 's'}`, n('in') && `${n('in')} checked in`, n('late') && `${n('late')} late`, n('later') && `${n('later')} later today`, n('out') && `${n('out')} done`].filter(Boolean).join(' · ');
  const late = (min) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min late` : `${min} min late`);
  return html`<section class="card" aria-labelledby="ci-h">
    <div class="card-h"><h2 id="ci-h">Today's nurse check-ins</h2><span class="muted small" style="margin-left:auto">${summary}</span></div>
    ${list.length === 0 ? html`<div class="empty">No home visits today.</div>` : html`<ul class="sched checkins">${list.map((c) => html`<li>
      <span class="when">${fmtTimeRange(c.start, c.end)}</span>
      <div><div class="strong">${c.nurse} · ${c.customer}</div><div class="small muted">${c.area}</div></div>
      <div class="small">${c.status === 'late' ? html`<span class="late">${late(c.lateMin)}</span>${c.nursePhone && html` · <a class="link" href=${`tel:${c.nursePhone}`}>Call nurse</a>`} · <a class="link" href="#/nurses">Find backup</a>`
        : c.status === 'cover' ? html`Nurse is away · <a class="link" href="#/nurses">Find backup</a>`
        : c.status === 'in' ? `In at ${fmtTime(c.inAt)} · check-out PIN opens ${fmtTime(c.pinOpens)}`
        : c.status === 'out' ? `In ${fmtTime(c.inAt)} · out ${fmtTime(c.outAt)}`
        : `Check-in PIN opens ${fmtTime(c.pinOpens)}`}</div>
      <span class=${`chip ${CHECK[c.status][0]}`}>${CHECK[c.status][1]}</span>
    </li>`)}</ul>`}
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
  const [replace, setReplace] = useState(null);
  const [pkg, setPkg] = useState(null);
  const [busy, setBusy] = useState(false);
  const packages = a.packages ?? [];
  const empty = !a.cover.length && !a.replacements.length && !a.enquiries.length && !a.endingSoon.length && !a.reschedules.length && !packages.length;
  const auto = async () => {
    setBusy(true);
    try {
      const { results } = await api('/admin/cover/auto', { method: 'POST' });
      const done = results.filter((r) => r.to).length;
      const missing = results.filter((r) => !r.to);
      toast(missing.length ? `Assigned ${done}. No nurse free for ${missing.map((m) => fmtDateRuns(m.dates)).join(', ')}.` : `Backup nurses assigned (${done}). Family told in the app; WhatsApp messages for the nurses are ready in Messages.`);
      refreshAll();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  return html`<section class="card" aria-labelledby="act-h">
    <div class="card-h"><h2 id="act-h">Action needed</h2></div>
    ${empty && html`<div class="empty"><${Icon} name="circle-check" /> Nothing needs attention right now.</div>`}
    ${a.cover.length > 0 && html`<div class="act-group">
      <h3><span class="chip bad">${a.cover.length}</span> Nurse absent: send a backup nurse
        <button class="btn sm primary" style="margin-left:auto" disabled=${busy} onClick=${auto}><${Icon} name="wand-sparkles" size=${15} />${busy ? 'Assigning…' : 'Auto-assign all'}</button></h3>
      ${a.cover.map((c) => html`<${CoverItem} item=${c} key=${`${c.bookingId}|${c.nurseId}`} />`)}
    </div>`}
    ${a.replacements.length > 0 && html`<div class="act-group">
      <h3><span class="chip info">${a.replacements.length}</span> Nurse replacement requests</h3>
      ${a.replacements.map((r) => html`<div class="act">
        <div class="strong">${r.customer} wants a new nurse (currently ${r.nurse})</div>
        <div class="small muted">${r.reason}${r.details ? ` · “${r.details}”` : ''} · ${r.when === 'date' ? `from ${fmtDate(r.from)}` : 'as soon as possible'} · ${r.id}</div>
        <div class="row" style="margin-top:8px">
          <button class="btn sm primary" onClick=${() => setReplace(r)}><${Icon} name="arrow-right-left" size=${15} />Choose new nurse</button>
          <button class="btn sm" onClick=${() => act(() => api(`/admin/replacements/${r.id}/close`, { method: 'POST' }), 'Request closed. Family notified.')}>Close (keep nurse)</button>
        </div>
      </div>`)}
    </div>`}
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
    ${replace && html`<${ReplaceModal} request=${replace} onClose=${() => setReplace(null)} />`}
    ${pkg && html`<${PackageModal} id=${pkg} onClose=${() => setPkg(null)} />`}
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
      `${x.name} assigned for ${fmtDateRuns(x.freeDates)}. Family told in the app; WhatsApp messages for the nurses are ready in Messages.`)) setAll(false);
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

function ReplaceModal({ request: r, onClose }) {
  const state = useData(`/admin/replacements/${r.id}/candidates`);
  const d = state.data;
  const assign = async (x) => { if (await act(() => api(`/admin/replacements/${r.id}/resolve`, { method: 'POST', body: { toNurseId: x.id } }), `${x.name} assigned. Family notified.`)) onClose(); };
  return html`<${Modal} title=${`New nurse for ${r.customer}`} onClose=${onClose}>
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

// ---------- charts ----------
function StackedBars({ data }) {
  const W = 640, H = 200, pad = { l: 26, r: 6, t: 10, b: 26 };
  const max = Math.max(2, ...data.map((d) => d.consult + d.nursing));
  const bw = (W - pad.l - pad.r) / data.length;
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, Math.ceil(max / 2), max];
  return html`<svg viewBox=${`0 0 ${W} ${H}`} role="img" aria-label="New bookings per day for the last 14 days">
    ${ticks.map((t) => html`<g><line class="grid" x1=${pad.l} x2=${W - pad.r} y1=${y(t)} y2=${y(t)} /><text class="axis" x=${pad.l - 6} y=${y(t) + 4} text-anchor="end">${t}</text></g>`)}
    ${data.map((d, i) => {
      const x = pad.l + i * bw + bw * 0.2;
      const w = bw * 0.6;
      return html`<g>
        <title>${fmtDate(d.date, 'short')}: ${d.consult} consultation${d.consult === 1 ? '' : 's'}, ${d.nursing} nursing</title>
        <rect x=${x} y=${y(d.consult)} width=${w} height=${y(0) - y(d.consult)} rx="3" fill="var(--primary)" />
        <rect x=${x} y=${y(d.consult + d.nursing)} width=${w} height=${y(d.consult) - y(d.consult + d.nursing)} rx="3" fill="var(--teal)" />
        ${(i % 2 === 1 || i === data.length - 1) && html`<text class="axis" x=${x + w / 2} y=${H - 8} text-anchor="middle">${fmtDate(d.date, 'short')}</text>`}
      </g>`;
    })}
  </svg>`;
}

function HBars({ data }) {
  if (!data.length) return html`<div class="empty">No payments this month yet.</div>`;
  const max = Math.max(...data.map((d) => d.amount));
  return html`<div class="hbars">${data.map((d) => html`<div class="hbar">
    <span>${d.name.replace(' Consultation', '')}</span>
    <span class="track"><span class="fill" style=${`display:block;width:${(d.amount / max) * 100}%`}></span></span>
    <span class="num strong" style="text-align:right">${rupees(d.amount)}</span>
  </div>`)}</div>`;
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
      if (out.cover.length) setCover(out.cover); else { toast(`${nurse.name} marked absent. No bookings affected. A WhatsApp message for ${nurse.name} is ready in Messages.`); onClose(); }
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
    <div class="alert info" style="margin-bottom:14px"><${Icon} name="info" /><div>Demo calendar: each expert's working days and slot times are set here. Add their Cal.com link now; when Cal.com sync is switched on, availability will come from Cal.com instead.</div></div>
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
    <div class="grow"><div class="strong">${s.title}</div><div class="small muted">${s.people.join(', ')}</div></div>
    <span class=${`chip ${s.count > 1 ? 'lav' : ''}`}>${people(s.count)}</span>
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
  const openDay = (date) => { setDay(date); setMode('day'); };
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
      <div class="table-wrap"><table>
        <thead><tr><th>Expert</th><th class="num">Sessions</th><th class="num">People scheduled</th><th class="num">Different families</th><th class="num">New bookings made</th><th>${mode === 'day' ? 'Sessions' : ''}</th></tr></thead>
        <tbody>${d.experts.map((e) => html`<tr class=${e.sessions ? '' : 'quiet'}>
          <td><div class="row"><${Avatar} person=${e} size=${32} /><div><div class="strong">${e.name}</div><div class="small muted">${e.designation}</div></div></div></td>
          <td class="num strong">${e.sessions}</td><td class="num">${e.bookings}</td><td class="num">${e.people}</td><td class="num">${e.newBookings}</td>
          <td style="min-width:340px">${e.list.length === 0 ? html`<span class="muted small">No sessions</span>`
            : mode === 'day' ? html`<ul class="stat-list">${e.list.map((s) => html`<${SessionLine} s=${s} />`)}</ul>`
            : html`<details><summary class="small">Show ${e.list.length} session${e.list.length === 1 ? '' : 's'}</summary><ul class="stat-list">${e.list.map((s) => html`<${SessionLine} s=${s} showDate />`)}</ul></details>`}</td>
        </tr>`)}</tbody>
      </table></div>
    </section>
    ${mode === 'month' && html`<section class="card" style="margin-top:20px" aria-labelledby="daily-h">
      <div class="card-h"><h2 id="daily-h">Daily record</h2><span class="muted small">Sessions / people scheduled for each expert. Click a day to see its sessions.</span></div>
      <div class="table-wrap"><table class="daily">
        <thead><tr><th>Date</th><th class="num">Sessions</th><th class="num">People</th><th class="num">New bookings</th>${d.experts.map((e) => html`<th class="num">${e.name}</th>`)}</tr></thead>
        <tbody>${d.days.map((x) => html`<tr class=${`${x.sessions || x.newBookings ? '' : 'quiet'} ${x.date === today ? 'today' : ''}`}>
          <td><button class="link" onClick=${() => openDay(x.date)}>${DAYS[dow(x.date)]}, ${fmtDate(x.date, 'short')}</button></td>
          <td class="num strong">${x.sessions}</td><td class="num">${x.bookings}</td><td class="num">${x.newBookings}</td>
          ${d.experts.map((e) => { const c = x.byExpert[e.id]; return html`<td class="num">${c.sessions ? `${c.sessions} / ${c.bookings}` : html`<span class="muted">–</span>`}</td>`; })}
        </tr>`)}</tbody>
        <tfoot><tr><th>Total</th><th class="num">${tt.sessions}</th><th class="num">${tt.bookings}</th><th class="num">${tt.newBookings}</th>${d.experts.map((e) => html`<th class="num">${e.sessions} / ${e.bookings}</th>`)}</tr></tfoot>
      </table></div>
    </section>`}`}`;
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
    .filter((p) => !q || `${p.name} ${p.designation} ${p.id}`.toLowerCase().includes(q.toLowerCase()));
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
        <td class="muted small">${p.id}</td>
        <td>${p.role === 'nurse' ? p.shiftTypes.map(cap).join(', ') : p.services.map(svc).join(', ')}</td>
        <td class="small">${p.role === 'nurse' ? p.weeklyOff.map((x) => DAYS[x]).join(' ') || 'None' : p.schedule.workDays.map((x) => DAYS[x]).join(' ')}</td>
        <td class="num">${p.experience} yrs</td>
        <td>${p.calUrl ? html`<span class="chip ok">Cal.com</span>` : html`<span class="chip">Demo</span>`}</td>
        <td>${p.active ? html`<span class="chip ok">Active</span>` : html`<span class="chip">Inactive</span>`}</td>
      </tr>`)}
      ${rows.length === 0 && html`<tr><td colspan="7" class="empty">No matches.</td></tr>`}</tbody></table></div>`}
    ${edit && html`<${ProForm} pro=${edit} leaves=${d?.leaves ?? []} onClose=${() => setEdit(null)} />`}`;
}

const SERVICES_FOR_EXPERTS = () => import('../src/data/services.js').then((m) => m.default.filter((s) => s.kind !== 'nursing' || s.id === 'free-consult'));

function ProForm({ pro, leaves, onClose }) {
  const isNew = !pro.id;
  const nurse = pro.role === 'nurse';
  const [f, setF] = useState(() => ({
    role: pro.role, name: pro.name ?? '', designation: pro.designation ?? (nurse ? 'Newborn Nurse' : ''), qualification: pro.qualification ?? '',
    experience: pro.experience ?? '', phone: pro.phone ?? '', email: pro.email ?? '', photo: pro.photo ?? '',
    languages: (pro.languages ?? ['English']).join(', '), specialisations: (pro.specialisations ?? []).join(', '),
    education: (pro.education ?? []).join(', '), certifications: (pro.certifications ?? []).join(', '), about: pro.about ?? '',
    verified: pro.verified ?? false, active: pro.active ?? true, calUrl: pro.calUrl ?? '',
    shiftTypes: pro.shiftTypes ?? ['day'], weeklyOff: pro.weeklyOff ?? [0],
    services: pro.services ?? [], workDays: pro.schedule?.workDays ?? [1, 2, 3, 4, 5, 6], slots: (pro.schedule?.slots ?? ['10:00', '11:00', '15:00']).join(', '),
  }));
  // An expert with a Cal.com link is booked from that calendar (src/ui/cal.js): no demo calendar or leave here.
  const liveCal = !nurse && /^https:\/\/(app\.)?cal\.com\/\S+$/i.test(f.calUrl.trim());
  const [svcs, setSvcs] = useState([]);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  useEffect(() => { if (!nurse) SERVICES_FOR_EXPERTS().then(setSvcs); }, []);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const toggle = (k, v) => setF((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));

  // Resize to at most 800 px, JPEG, before upload (keeps photos light on phones).
  const upload = async (file) => {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { setErr('Choose a JPG, PNG or WebP photo.'); return; }
    const img = await createImageBitmap(file).catch(() => null);
    if (!img) { setErr('That photo could not be read.'); return; }
    const scale = Math.min(1, 800 / Math.max(img.width, img.height));
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    try { const { path } = await api('/admin/upload', { method: 'POST', body: { dataUrl: canvas.toDataURL('image/jpeg', 0.86) } }); setF((x) => ({ ...x, photo: path })); setErr(null); } catch (e) { setErr(e.message); }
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
        ? html`<label class="f">Nurse ID<input class="input" value=${pro.id ?? ''} readonly placeholder="Given when you add the nurse" /></label>`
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
// Bookings
// ---------- date filter, monthly record and page numbers (Bookings and Payments) ----------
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

function PeriodFilter({ f, setF, pick, what }) {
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

// Shown only when the Month filter is picked: one row per month (newest first); clicking a month shows it above.
function MonthlyRecord({ rows, dateOf, cols, onPick, current }) {
  const months = [...new Set(rows.map(dateOf).filter(Boolean).map((d) => d.slice(0, 7)))].sort().reverse();
  return html`<section class="card" style="margin-top:20px" aria-labelledby="monthly-h">
    <div class="card-h"><h2 id="monthly-h">Monthly record</h2><span class="muted small">Click a month to see only that month above.</span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Month</th>${cols.map(([l, , right]) => html`<th style=${right ? 'text-align:right' : ''}>${l}</th>`)}</tr></thead>
      <tbody>${months.map((m) => { const mine = rows.filter((r) => dateOf(r)?.startsWith(m)); return html`<tr class=${current === m ? 'picked' : ''}>
        <td><button class="link" onClick=${() => onPick(m)}>${monthName(m)}</button></td>
        ${cols.map(([, fn, right]) => html`<td class="num" style=${right ? 'text-align:right' : ''}>${fn(mine)}</td>`)}
      </tr>`; })}
      ${months.length === 0 && html`<tr><td colspan=${cols.length + 1} class="empty">Nothing yet.</td></tr>`}</tbody>
    </table></div>
  </section>`;
}

// The family asked (e.g. on WhatsApp) to move their nursing days: every day from "First day to move" that has not
// started moves to start on "New date" (Sundays skipped, same number of days). The family app and the nurse app follow.
function MoveDaysModal({ b, today, onClose }) {
  const [from, setFrom] = useState(b.start > today ? b.start : today);
  const [start, setStart] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    let out;
    const ok = await act(async () => { out = await api(`/admin/bookings/${b.id}/move-days`, { method: 'POST', body: { from, start } }); });
    setSaving(false);
    if (!ok) return;
    const n = out.moves.length;
    toast(`${n} day${n === 1 ? '' : 's'} moved. The family and ${b.pro} see the new dates now; ${b.pro}'s WhatsApp message is in Messages.`
      + (out.onLeave.length ? ` ${b.pro} is on leave on ${out.onLeave.map((d) => fmtDate(d, 'short')).join(', ')}: assign a backup on the Overview page.` : ''));
    onClose();
  };
  const footer = html`<button class="btn primary" disabled=${!from || !start || saving} onClick=${save}>${saving ? 'Moving…' : 'Move the days'}</button>`;
  return html`<${Modal} title=${`Change dates · ${b.customer}`} onClose=${onClose} footer=${footer}>
    <p class="muted" style="margin-top:0">${b.option ?? b.service} with ${b.pro} · now ${fmtDate(b.start, 'short')} – ${fmtDate(b.end, 'short')}, ${b.sessions} days.
      Every day from the first day to move that has not started moves, in order, to start on the new date. Sundays are skipped and the number of days stays the same. Days already checked in never move.</p>
    <div class="fgrid">
      <label class="f">First day to move<input class="input" type="date" min=${today} value=${from} onInput=${(e) => setFrom(e.target.value)} /></label>
      <label class="f">New date<input class="input" type="date" min=${today} value=${start} onInput=${(e) => setStart(e.target.value)} /></label>
    </div>
    <p class="small muted">To pause care, choose the first missed day and the day care starts again. ${b.pro} must be free on the new days; on a leave day you assign a backup on the Overview page.</p>
  <//>`;
}

function Bookings() {
  const state = useData('/admin/bookings');
  const [moving, setMoving] = useState(null);
  const today = useToday();
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [pkg, setPkg] = useState(null);
  const [period, setPeriod, pickPeriod] = usePeriod(today);
  const d = state.data;
  const t = today ?? '';
  const F = {
    all: () => true, consult: (b) => b.type === 'consult', nursing: (b) => b.type === 'nursing', package: (b) => b.type === 'package',
    upcoming: (b) => b.status !== 'cancelled' && (b.next || (b.end && b.end >= t)), cancelled: (b) => b.status === 'cancelled',
  };
  const rows = (d ?? []).filter((b) => inPeriod(b.createdAt, period)).filter(F[filter])
    .filter((b) => !q || `${b.id} ${b.customer} ${b.pro} ${b.service}`.toLowerCase().includes(q.toLowerCase()));
  const pg = usePages(rows, `${filter}|${q}|${JSON.stringify(period)}`);
  const amount = rows.filter((b) => b.status !== 'cancelled').reduce((a, b) => a + (b.amount || 0), 0);
  const count = (fn) => (l) => l.filter(fn).length;
  return html`
    <${PeriodFilter} f=${period} setF=${setPeriod} pick=${pickPeriod} what="Booked on" />
    <div class="toolbar">
      <div class="seg" role="tablist">${[['all', 'All'], ['upcoming', 'Upcoming'], ['consult', 'Consultations'], ['nursing', 'Nursing'], ['package', 'Packages'], ['cancelled', 'Cancelled']].map(([k, l]) =>
        html`<button role="tab" aria-selected=${filter === k} class=${filter === k ? 'on' : ''} onClick=${() => setFilter(k)}>${l}</button>`)}</div>
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search</span><input placeholder="Search family, professional, booking ID" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
      <span class="muted" style="margin-left:auto">${rows.length} booking${rows.length === 1 ? '' : 's'} · ${rupees(amount)}${period.kind !== 'all' ? ` · ${periodLabel(period)}` : ''}</span>
    </div>
    ${!d ? html`<${Loading} state=${state} />` : html`<div class="card table-wrap"><table>
      <thead><tr><th>Booking</th><th>Family</th><th>Service</th><th>Professional</th><th>Dates</th><th>Amount</th><th>Payment</th><th>Status</th></tr></thead>
      <tbody>${pg.rows.map((b) => html`<tr>
        <td><div class="strong small">${b.id}</div><div class="small muted">${fmtDate(b.createdAt, 'short')}</div></td>
        <td>${b.customer}</td>
        <td><div>${b.service}</div><div class="small muted">${b.extendsBookingId ? `Extension of ${b.extendsBookingId}` : b.option ?? ''}${b.shiftType ? ` · ${cap(b.shiftType)}` : ''}</div></td>
        <td>${b.pro}${b.type === 'package' && b.status !== 'cancelled' ? html`<div><button class="btn sm" style="margin-top:4px" onClick=${() => setPkg(b.id)}>Schedule sessions</button></div>` : ''}</td>
        <td class="small">${b.type === 'nursing' ? `${fmtDate(b.start, 'short')} – ${fmtDate(b.end, 'short')}` : b.next ? `Next ${fmtDate(b.next.slice(0, 10), 'short')}, ${fmtTime(b.next.slice(11))}` : b.start ? fmtDate(b.start, 'short') : '—'}
          ${b.sessions > 1 ? html`<div class="muted">${b.sessions} ${b.type === 'nursing' ? 'days' : 'sessions'}</div>` : ''}
          ${b.type === 'nursing' && b.status !== 'cancelled' && b.end >= t ? html`<div><button class="btn sm" style="margin-top:4px" onClick=${() => setMoving(b)}>Change dates</button></div>` : ''}</td>
        <td class="num">${b.amount ? rupees(b.amount) : 'Free'}</td>
        <td><${StatusChip} status=${b.paymentStatus} /></td>
        <td><${StatusChip} status=${b.status} /></td>
      </tr>`)}
      ${rows.length === 0 && html`<tr><td colspan="8" class="empty">No bookings${period.kind !== 'all' ? ` for ${periodLabel(period)}` : ''}.</td></tr>`}</tbody></table></div>
      <${Pager} p=${pg} noun="bookings" />
      ${period.kind === 'month' && html`<${MonthlyRecord} rows=${d} dateOf=${(b) => b.createdAt} current=${period.kind === 'month' ? period.month : null}
        onPick=${(m) => setPeriod((x) => ({ ...x, kind: 'month', month: m }))}
        cols=${[['Bookings', (l) => l.length], ['Consultations', count((b) => b.type === 'consult')], ['Nursing', count((b) => b.type === 'nursing')],
          ['Packages', count((b) => b.type === 'package')], ['Cancelled', count((b) => b.status === 'cancelled')],
          ['Amount', (l) => rupees(l.filter((b) => b.status !== 'cancelled').reduce((a, b) => a + (b.amount || 0), 0)), true]]} />`}`}
    ${pkg && html`<${PackageModal} id=${pkg} onClose=${() => setPkg(null)} />`}
    ${moving && html`<${MoveDaysModal} b=${moving} today=${t} onClose=${() => setMoving(null)} />`}`;
}

// Payments
// Messages about nurse changes: families get them in the app at once; nurses get theirs on WhatsApp
// (one click opens WhatsApp with the message filled in, then it is marked as sent).
function Messages() {
  const state = useData('/admin/messages');
  const [show, setShow] = useState('to_send');
  const d = state.data;
  const list = (d?.items ?? []).filter((m) => show === 'all' || (show === 'to_send' ? m.status === 'to_send' || m.status === 'new' : m.kind === show));
  const pg = usePages(list, show);
  if (!d) return html`<${Loading} state=${state} />`;
  const mark = (m, status) => act(() => api(`/admin/messages/${m.id}`, { method: 'POST', body: { status } }), status === 'sent' ? `Marked as sent to ${m.toName}.` : null);
  const STATUS = { delivered: ['ok', 'Delivered in app'], to_send: ['warn', 'To send'], sent: ['ok', 'Sent on WhatsApp'], new: ['bad', 'Needs action'], read: ['', 'Done'] };
  const WHO = { nurse: ['teal', 'Nurse'], family: ['lav', 'Family'], team: ['bad', 'Care team'] };
  return html`
    <div class="alert info" style="margin-bottom:14px"><${Icon} name="info" /><div>When you mark a nurse away or send a backup nurse, the family is told in the app at once. Nurses have no app, so their messages wait here: <b>Send on WhatsApp</b> opens WhatsApp with the message ready to send. If no backup is chosen within 5 minutes, one is assigned automatically; if no nurse is free, the care team gets an alert here.</div></div>
    <div class="row between" style="margin-bottom:12px">
      <div class="seg" role="tablist">${[['to_send', `Needs attention (${d.toSend + d.alerts})`], ['team', 'Care team'], ['nurse', 'Nurses'], ['family', 'Families'], ['all', 'All']].map(([k, label]) =>
        html`<button role="tab" aria-selected=${show === k} class=${show === k ? 'on' : ''} onClick=${() => setShow(k)}>${label}</button>`)}</div>
    </div>
    ${list.length === 0 ? html`<div class="card card-b muted">${show === 'to_send' ? 'Nothing needs attention. Every nurse has been told.' : 'No messages yet.'}</div>`
      : html`<div class="stack">${pg.rows.map((m) => html`<div class="card card-b msg" key=${m.id}>
        <div class="row between wrap">
          <div class="row wrap"><span class=${`chip ${WHO[m.kind][0]}`}>${WHO[m.kind][1]}</span>
            <span class="strong">${m.toName}</span>${m.phone && html`<span class="small muted">${m.phone}</span>`}
            <span class="small muted">· ${m.subject}</span></div>
          <div class="row"><span class="small muted">${m.at}</span><span class=${`chip ${STATUS[m.status][0]}`}>${STATUS[m.status][1]}</span></div>
        </div>
        <p class="msg-body">${m.body}</p>
        ${m.channel === 'dashboard' && html`<div class="row wrap">${m.status === 'new'
          ? html`<button class="btn" onClick=${() => mark(m, 'read')}><${Icon} name="check" size=${16} />Mark as done</button>`
          : html`<button class="link small" onClick=${() => mark(m, 'new')}>Mark as not done</button>`}</div>`}
        ${m.channel === 'whatsapp' && html`<div class="row wrap">
          ${m.status === 'to_send'
            ? html`${m.whatsapp
                ? html`<a class="btn primary" href=${m.whatsapp} target="_blank" rel="noopener" onClick=${() => mark(m, 'sent')}><${Icon} name="send" size=${16} />Send on WhatsApp</a>`
                : html`<span class="small" style="color:var(--bad)">Add a phone number for ${m.toName} in Nurses & experts to send on WhatsApp, or call them.</span>`}
              <button class="btn" onClick=${() => mark(m, 'sent')}><${Icon} name="check" size=${16} />Mark as sent</button>`
            : html`<button class="link small" onClick=${() => mark(m, 'to_send')}>Not sent? Move back to To send</button>`}
        </div>`}
      </div>`)}</div>
      <${Pager} p=${pg} noun="messages" />`}`;
}

function Payments() {
  const state = useData('/admin/payments');
  const today = useToday();
  const [period, setPeriod, pickPeriod] = usePeriod(today);
  const d = state.data;
  const rows = (d ?? []).filter((p) => inPeriod(p.date, period));
  const pg = usePages(rows, JSON.stringify(period));
  if (!d) return html`<${Loading} state=${state} />`;
  const sum = (l, st) => l.filter((p) => p.status === st).reduce((a, p) => a + p.amount, 0);
  const thisMonth = (today ?? '').slice(0, 7);
  const [label, list] = period.kind === 'all' ? [thisMonth ? `in ${monthName(thisMonth).split(' ')[0]}` : 'this month', d.filter((p) => p.date.startsWith(thisMonth))] : [periodLabel(period), rows];
  return html`
    <${PeriodFilter} f=${period} setF=${setPeriod} pick=${pickPeriod} what="Payment date" />
    <div class="kpis" style="grid-template-columns:repeat(4,1fr)">
      <${Kpi} icon="indian-rupee" label=${period.kind === 'all' ? `Collected ${label}` : `Collected · ${label}`} value=${rupees(sum(list, 'paid'))} />
      <${Kpi} icon="indian-rupee" label="Collected, all time" value=${rupees(sum(d, 'paid'))} />
      <${Kpi} icon="refresh-cw" label=${period.kind === 'all' ? 'Refunded, all time' : `Refunded · ${label}`} value=${rupees(sum(rows, 'refunded'))} />
      <${Kpi} icon="receipt" label=${period.kind === 'all' ? 'Payments' : `Payments · ${label}`} value=${rows.length} />
    </div>
    <div class="alert info" style="margin-bottom:14px"><${Icon} name="info" /><div>Demo payments only: no money was collected. Real payments will come from the payment gateway's verified webhooks.</div></div>
    <div class="card table-wrap"><table>
      <thead><tr><th>Date</th><th>Payment</th><th>Family</th><th>Service</th><th>Method</th><th style="text-align:right">Amount</th><th>Status</th></tr></thead>
      <tbody>${pg.rows.map((p) => html`<tr>
        <td class="small">${fmtDate(p.date)}</td>
        <td><div class="small strong">${p.invoiceNo ?? p.id}</div><div class="small muted">${p.bookingId}</div></td>
        <td>${p.customer}</td><td>${p.service}</td><td>${p.method ?? '—'}</td>
        <td class="num strong" style="text-align:right">${rupees(p.amount)}</td>
        <td><${StatusChip} status=${p.status} /></td>
      </tr>`)}
      ${rows.length === 0 && html`<tr><td colspan="7" class="empty">No payments for ${periodLabel(period)}.</td></tr>`}</tbody></table></div>
    <${Pager} p=${pg} noun="payments" />
    ${period.kind === 'month' && html`<${MonthlyRecord} rows=${d} dateOf=${(p) => p.date} current=${period.kind === 'month' ? period.month : null}
      onPick=${(m) => setPeriod((x) => ({ ...x, kind: 'month', month: m }))}
      cols=${[['Payments', (l) => l.length], ['Collected', (l) => rupees(sum(l, 'paid')), true], ['Refunded', (l) => rupees(sum(l, 'refunded')), true]]} />`}`;
}

// The Cradlewell nurse app: who can use it, phones saved for notifications, and today's check-ins and check-outs.
// A nurse gets in when her mobile number and email match her row in Nurses & experts and her account is approved on the
// nurse app's own server (approval is given there, not here).
const NURSE_STATE = { approved: ['Approved', 'ok'], pending: ['Waiting for approval', 'warn'], none: ['Not signed in yet', ''] };
function NurseApp() {
  const state = useData('/admin/nurse-app');
  const [q, setQ] = useState('');
  const d = state.data;
  const rows = (d?.nurses ?? []).filter((n) => !q || `${n.id} ${n.name} ${n.phone} ${n.email}`.toLowerCase().includes(q.toLowerCase()));
  const pg = usePages(rows, q);
  if (!d) return html`<${Loading} state=${state} />`;
  const count = (s) => d.nurses.filter((n) => n.state === s).length;
  const nowMin = toMinutes(d.now.time);
  const visitState = (v) => v.checkedOutAt ? ['Done', 'ok'] : v.checkedInAt ? ['On shift', 'info']
    : v.date === d.now.date && toMinutes(v.start) < nowMin ? ['Not checked in', 'bad'] : ['Upcoming', ''];
  const late = d.visits.filter((v) => visitState(v)[0] === 'Not checked in').length;
  const name = Object.fromEntries(d.nurses.map((n) => [n.id, n.name]));
  const hhmm = (dt) => (dt ? fmtTime(dt.slice(11, 16)) : '—');
  return html`
    <div class="kpis" style="grid-template-columns:repeat(4,1fr)">
      <${Kpi} icon="circle-check" label="Approved in the app" value=${count('approved')} sub=${`of ${d.nurses.length} active nurse${d.nurses.length === 1 ? '' : 's'}`} />
      <${Kpi} icon="clock" label="Waiting for approval" value=${count('pending')} alerting=${count('pending') > 0} sub="Approve on the nurse app's server" />
      <${Kpi} icon="calendar-days" label="Visits today" value=${d.visits.length} sub=${`${d.visits.filter((v) => v.checkedOutAt).length} done · ${d.visits.filter((v) => v.checkedInAt && !v.checkedOutAt).length} on shift`} />
      <${Kpi} icon="triangle-alert" label="Not checked in yet" value=${late} alerting=${late > 0} sub="Shift has started, no PIN entered" />
    </div>
    <section class="card" style="margin-bottom:20px"><div class="card-h"><h2>Today's visits</h2><span class="muted small" style="margin-left:auto">Check-in and check-out with the family's PIN</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Shift</th><th>Nurse</th><th>Family</th><th>Checked in</th><th>Checked out</th><th>Status</th></tr></thead>
        <tbody>${d.visits.map((v) => { const [label, tone] = visitState(v); return html`<tr>
          <td class="small">${v.date === d.now.date ? '' : 'Yesterday · '}${fmtTimeRange(v.start, v.end)}</td>
          <td><div class="strong">${name[v.nurseId] ?? v.nurseId}</div>${v.backup && html`<span class="chip lav">Backup</span>`}</td>
          <td class="small">${v.family}</td><td class="small">${hhmm(v.checkedInAt)}</td><td class="small">${hhmm(v.checkedOutAt)}</td>
          <td><span class=${`chip ${tone}`}>${label}</span></td></tr>`; })}
        ${d.visits.length === 0 && html`<tr><td colspan="6" class="empty">No nurse visits today.</td></tr>`}</tbody></table></div>
    </section>
    <div class="toolbar">
      <label class="search"><${Icon} name="search" size=${16} /><span class="sr">Search</span><input placeholder="Search nurse name, mobile, email" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
    </div>
    <div class="card table-wrap" style="margin-bottom:8px"><table>
      <thead><tr><th>Nurse</th><th>Mobile</th><th>Email</th><th>Nurse app</th><th>Last opened</th><th class="num">Phones for alerts</th></tr></thead>
      <tbody>${pg.rows.map((n) => { const [label, tone] = NURSE_STATE[n.state] ?? NURSE_STATE.none; return html`<tr>
        <td><div class="strong">${n.name}</div><div class="small muted">${n.id}</div></td>
        <td class="small">${n.phone || html`<span class="chip bad">Missing</span>`}</td><td class="small">${n.email || html`<span class="chip bad">Missing</span>`}</td>
        <td><span class=${`chip ${tone}`}>${label}</span></td>
        <td class="small">${n.linkedAt ? `${fmtDate(n.linkedAt.slice(0, 10))} · ${fmtTime(n.linkedAt.slice(11, 16))}` : '—'}</td>
        <td class="num">${n.phones}</td></tr>`; })}
      ${rows.length === 0 && html`<tr><td colspan="6" class="empty">No nurses found.</td></tr>`}</tbody></table></div>
    <${Pager} p=${pg} noun="nurses" />
    <p class="hint">A nurse sees her visits only when the mobile number and email she uses in the nurse app are the same as here, and her account is approved on the nurse app's server. She stays signed in until that server ends her session.</p>
    ${d.unmatched.length > 0 && html`<section class="card" style="margin-top:20px"><div class="card-h"><h2>Sign-ins that matched no nurse</h2><span class="muted small" style="margin-left:auto">Last 30 days: fix the mobile number or email in Nurses & experts</span></div>
      <div class="table-wrap"><table><thead><tr><th>Name in the nurse app</th><th>Mobile</th><th>Email</th><th>Tried</th></tr></thead>
      <tbody>${d.unmatched.map((u) => html`<tr><td>${u.name || '—'}</td><td class="small">${u.phone}</td><td class="small">${u.email}</td>
        <td class="small">${fmtDate(u.triedAt.slice(0, 10))} · ${fmtTime(u.triedAt.slice(11, 16))}</td></tr>`)}</tbody></table></div></section>`}`;
}
const toMinutes = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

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
