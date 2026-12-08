// Nurse screens: what a nurse sees after signing in. Not used by the family app any more (kept for the separate nurse app).
// Home (next visit with Check in / Check out), My Visits, one visit with the PIN entry, Profile.
// The server says which visits are hers and whether check-in or check-out is open (from 1 hour before
// the shift starts / ends); the PIN is the one the family sees in their app.
import { html, useState, useEffect, Icon, navigate, useRoute, match } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty } from '../components.js';
import { Logo } from './home.js';
import { nurseVisits, nurseCheck } from '../../lib/sync.js';
import { fmtDate, fmtTime, fmtTimeRange, toMin, addDays, absMin } from '../../lib/dates.js';

const isNight = (v) => toMin(v.end) <= toMin(v.start);
const endAbs = (v) => absMin(v.date, v.end) + (isNight(v) ? 1440 : 0);
const visitPath = (v) => `/nurse-visit/${encodeURIComponent(v.bookingId)}/${v.date}`;
const stepWord = (v) => (v.step === 'check-out' ? 'Check out' : 'Check in');

// "Today", "Tonight", "Tomorrow", "Tomorrow night" or "Mon, 7 Dec".
function when(v, today) {
  const night = isNight(v);
  if (v.date === today || (v.date === addDays(today, -1) && night)) return night ? 'Tonight' : 'Today';
  if (v.date === addDays(today, 1)) return night ? 'Tomorrow night' : 'Tomorrow';
  return fmtDate(v.date).replace(/ \d{4}$/, '');
}

// Visits that are not finished, current one first. A visit whose time passed without a check-in is left out.
function upcoming(data) {
  const n = absMin(data.now.date, data.now.time);
  return data.visits.filter((v) => v.step === 'check-out' || (v.step === 'check-in' && endAbs(v) > n))
    .sort((a, b) => (b.step === 'check-out') - (a.step === 'check-out') || absMin(a.date, a.start) - absMin(b.date, b.start));
}

// Loads the nurse's visits now, every 30 seconds, and when the app comes back to the screen.
function useVisits() {
  const { apiBase, nurse, nurseLogout } = useStore();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const load = async () => {
    try { setData(await nurseVisits(apiBase, nurse.token)); setErr(''); } catch (e) {
      if (e.status === 401) { nurseLogout(); return; }
      setErr(e.status ? e.message : 'Could not reach Cradlewell. Check your internet connection.');
    }
  };
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    const back = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back); };
  }, []);
  return { data, err, load };
}

const callLink = (phone) => (phone ? `tel:+91${String(phone).replace(/\D/g, '').slice(-10)}` : null);

// The big blue card on Home: the visit going on now, or the next one.
function NextVisit({ v, today }) {
  const chip = v.step === 'check-out' ? `On visit · checked in ${fmtTime(v.checkedInAt)}`
    : v.open ? 'Check-in is open' : `Next visit · ${when(v, today).toLowerCase()}`;
  const tel = callLink(v.familyPhone);
  return html`<section class="nurse-hero">
    <div class="row between"><span class="nh-chip">${chip}</span>
      <button class="nh-more" onClick=${() => navigate(visitPath(v))}>Details<${Icon} name="chevron-right" size=${16} /></button></div>
    <div class="nh-title">${v.family} · ${v.care}</div>
    <div class="nh-line"><${Icon} name="clock" size=${16} />${v.step === 'check-out' ? `Ends at ${fmtTime(v.end)}` : `${when(v, today)} · ${fmtTimeRange(v.start, v.end)}`}</div>
    ${v.address && html`<div class="nh-line"><${Icon} name="map-pin" size=${16} />${v.address}</div>`}
    <div class="nh-btns">
      <button class="btn nh-main" disabled=${!v.open} onClick=${() => navigate(visitPath(v))}>
        ${v.open ? stepWord(v) : `${stepWord(v)} opens at ${fmtTime(v.opensAt)}`}</button>
      ${tel && html`<a class="btn nh-call" href=${tel}><${Icon} name="phone" size=${16} />Call family</a>`}
    </div>
  </section>`;
}

function VisitRow({ v, today }) {
  const tag = v.step === 'done' ? html`<span class="chip grey">Done · out ${fmtTime(v.checkedOutAt)}</span>`
    : v.step === 'check-out' ? html`<span class="chip ok">Checked in ${fmtTime(v.checkedInAt)}</span>`
    : v.open ? html`<span class="chip lav">Check-in is open</span>`
    : html`<span class="chip grey">Check-in opens ${v.date === today ? '' : `${when(v, today).toLowerCase()} `}${fmtTime(v.opensAt)}</span>`;
  return html`<button class="card selectable nurse-row-card" onClick=${() => navigate(visitPath(v))}>
    <span class="strong">${v.family} · ${v.care}</span>
    <span class="small muted">${when(v, today)} · ${fmtTimeRange(v.start, v.end)}</span>
    ${tag}
  </button>`;
}

function NurseHome({ data, err }) {
  const { nurse } = useStore();
  const first = (data?.nurse.name ?? nurse.name).split(' ')[0];
  const h = data ? toMin(data.now.time) / 60 : 9;
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const today = data?.now.date;
  const list = data ? upcoming(data) : [];
  const [next, ...rest] = list;
  const todayCount = data ? data.visits.filter((v) => v.date === today).length : 0;
  const week = data ? data.visits.filter((v) => v.date >= today && v.date <= addDays(today, 6)).length : 0;
  return html`<div class="home">
    <header class="home-bar">
      <${Logo} />
      <button class="me" aria-label="Your profile" onClick=${() => navigate('/profile')}><${Avatar} name=${data?.nurse.name ?? nurse.name} size=${40} /></button>
    </header>
    <div class="page">
      <div><div class="greet">${greet}, ${first}</div>
        <p class="sub">${today ? `${fmtDate(today)} · ${todayCount === 1 ? '1 visit' : `${todayCount} visits`} today` : 'Loading your visits…'}</p></div>
      ${err && html`<div class="alert warn small">${err}</div>`}
      ${data && (next ? html`<${NextVisit} v=${next} today=${today} />`
        : html`<${Empty} icon="calendar" title="No visits coming up" body="New visits show here as soon as a family is assigned to you." />`)}
      ${rest.length > 0 && html`<section class="stack-sm">
        <h2 class="section-title">Coming up</h2>
        ${rest.slice(0, 3).map((v) => html`<${VisitRow} key=${v.bookingId + v.date} v=${v} today=${today} />`)}
        ${rest.length > 3 && html`<button class="link-btn" onClick=${() => navigate('/visits')}>See all ${list.length} visits</button>`}
      </section>`}
      ${data && html`<div class="nurse-stats">
        <div><b>${todayCount}</b><span>Today</span></div>
        <div><b>${week}</b><span>Next 7 days</span></div>
        <div><b>${data.done}</b><span>Done</span></div>
      </div>`}
    </div>
  </div>`;
}

function NurseVisitList({ data, err }) {
  const today = data?.now.date;
  const days = data ? [...new Set(data.visits.map((v) => v.date))] : [];
  return html`<div>
    <${TopBar} title="My Visits" back="/home" />
    <div class="page">
      ${err && html`<div class="alert warn small">${err}</div>`}
      ${data && !data.visits.length && html`<${Empty} icon="calendar" title="No visits in the next 2 weeks" />`}
      ${days.map((d) => html`<section class="stack-sm" key=${d}>
        <h2 class="section-title">${d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : d < today ? 'Yesterday' : fmtDate(d)}</h2>
        ${data.visits.filter((v) => v.date === d).map((v) => html`<${VisitRow} key=${v.bookingId} v=${v} today=${today} />`)}
      </section>`)}
    </div>
  </div>`;
}

// One visit: details, and the PIN box for check-in / check-out once it is open.
function NurseVisit({ bookingId, date, data, reload }) {
  const { apiBase, nurse, toast } = useStore();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const v = data?.visits.find((x) => x.bookingId === bookingId && x.date === date);
  const top = html`<${TopBar} title="Visit Details" back="/home" />`;
  if (!data) return html`<div>${top}<div class="page"><p class="sub">Loading…</p></div></div>`;
  if (!v) return html`<div>${top}<div class="page"><${Empty} title="This visit is not assigned to you." /></div></div>`;
  const today = data.now.date;
  const tel = callLink(v.familyPhone);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!/^\d{4}$/.test(pin)) { setErr('The PIN has 4 digits. Ask the family for the PIN in their Cradlewell app.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await nurseCheck(apiBase, nurse.token, { bookingId, date, step: v.step, pin });
      if (!r.ok) setErr(r.error);
      else { setPin(''); toast(v.step === 'check-in' ? 'Checked in. Have a good shift.' : 'Checked out. Visit complete.'); await reload(); }
    } catch (x) { setErr(x.status ? x.message : 'Could not reach Cradlewell. Check your internet connection and try again.'); }
    setBusy(false);
  };
  return html`<div>
    ${top}
    <div class="page">
      <section class="visit-hero">
        <div class="row between">
          <span class="visit-when" style="font-size:14px"><${Icon} name=${isNight(v) ? 'moon' : 'sun'} size=${18} stroke=${2} />${when(v, today)}</span>
          ${v.step === 'done' ? html`<span class="chip grey">Completed</span>` : v.step === 'check-out' ? html`<span class="chip ok">On visit</span>` : html`<span class="chip lav">Assigned to you</span>`}
        </div>
        <div class="visit-time">${fmtTimeRange(v.start, v.end)}</div>
        <div class="divider"></div>
        <div class="strong">${v.family} · ${v.care}</div>
        ${v.coverFor && html`<div class="small muted">You are the backup nurse for this visit.</div>`}
      </section>

      <section class="stack-sm">
        <h2 class="section-title">${v.step === 'done' ? 'Visit complete' : v.step === 'check-in' ? 'Check in' : 'Check out'}</h2>
        <div class="card stack">
          ${v.checkedInAt && html`<div class="row" style="gap:8px"><${Icon} name="circle-check" size=${18} /><span>Checked in at ${fmtTime(v.checkedInAt)}</span></div>`}
          ${v.checkedOutAt && html`<div class="row" style="gap:8px"><${Icon} name="circle-check" size=${18} /><span>Checked out at ${fmtTime(v.checkedOutAt)}</span></div>`}
          ${v.step !== 'done' && (v.open
            ? html`<form class="stack" onSubmit=${submit} novalidate>
                <label class="auth-f"><span>Enter the family's ${v.step} PIN</span>
                  <input class=${`auth-code${err ? ' bad' : ''}`} value=${pin} inputmode="numeric" autocomplete="off" maxlength="4" aria-invalid=${!!err}
                    onInput=${(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setErr(''); }} /></label>
                ${err && html`<div class="auth-err" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${err}</span></div>`}
                <button class="btn primary block" disabled=${busy}>${busy ? 'Checking…' : stepWord(v)}</button>
                <p class="tiny muted">The family sees this 4-digit PIN in their Cradlewell app.</p>
              </form>`
            : html`<button class="btn block" disabled>${stepWord(v)} opens at ${fmtTime(v.opensAt)}</button>
                <p class="tiny muted">${v.step === 'check-in' ? 'Check-in opens 1 hour before the shift starts.' : 'Check-out opens 1 hour before the shift ends.'}</p>`)}
        </div>
      </section>

      <section class="stack-sm">
        <h2 class="section-title">Family</h2>
        <div class="card stack">
          ${v.address && html`<div class="row" style="gap:14px"><span class="loc-ic"><${Icon} name="map-pin" size=${22} /></span>
            <div class="grow"><div class="strong">Care address</div><div class="small muted">${v.address}</div></div></div>`}
          ${tel && html`<a class="btn secondary block" href=${tel}><${Icon} name="phone" size=${18} />Call ${v.family}</a>`}
        </div>
      </section>
    </div>
  </div>`;
}

function NurseProfile({ data }) {
  const { nurse, nurseLogout } = useStore();
  const me = data?.nurse ?? { name: nurse.name };
  return html`<div>
    <${TopBar} title="Profile" back="/home" />
    <div class="page">
      <div class="card row" style="gap:14px"><${Avatar} name=${me.name} size=${56} />
        <div class="grow"><div class="strong" style="font-size:17px">${me.name}</div><div class="small muted">Cradlewell nurse</div></div></div>
      <div class="card stack">
        ${me.phone && html`<div class="row" style="gap:10px"><${Icon} name="phone" size=${18} /><span>${me.phone}</span></div>`}
        ${me.email && html`<div class="row" style="gap:10px"><${Icon} name="mail" size=${18} /><span>${me.email}</span></div>`}
        <p class="tiny muted">To change these, please ask the care team.</p>
      </div>
      <button class="btn outline block" onClick=${nurseLogout}><${Icon} name="log-out" size=${18} />Sign out</button>
    </div>
  </div>`;
}

const TABS = [['home', '/home', 'house', 'Home'], ['visits', '/visits', 'calendar', 'My Visits'], ['profile', '/profile', 'user', 'Profile']];

export function NurseApp() {
  const path = useRoute();
  const { data, err, load } = useVisits();
  const v = match('/nurse-visit/:bookingId/:date', path);
  const tab = v ? null : path.startsWith('/visits') ? 'visits' : path.startsWith('/profile') ? 'profile' : 'home';
  const screen = v ? html`<${NurseVisit} key=${path} bookingId=${v.bookingId} date=${v.date} data=${data} reload=${load} />`
    : tab === 'visits' ? html`<${NurseVisitList} data=${data} err=${err} />`
    : tab === 'profile' ? html`<${NurseProfile} data=${data} />`
    : html`<${NurseHome} data=${data} err=${err} />`;
  return html`<div class="app with-nav">
    <main>${screen}</main>
    <nav class="bottom-nav nurse-nav" aria-label="Main">
      <div class="nav-brand" aria-hidden="true"><${Logo} /></div>
      ${TABS.map(([id, to, icon, label]) => html`<button class=${tab === id ? 'active' : ''} aria-current=${tab === id ? 'page' : undefined} onClick=${() => navigate(to)}>
        <span class="nav-ic"><${Icon} name=${icon} size=${22} stroke=${tab === id ? 2.1 : 1.75} /></span>${label}
      </button>`)}
    </nav>
  </div>`;
}
