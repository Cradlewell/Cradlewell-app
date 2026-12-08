// Nurses use the same app as families: same sign-in, same screens, same tabs. When the signed-in account's email is
// the email the care team saved for an active nurse (see store.js and GET /api/app/nurse/me), she also sees:
//  - Home > "Your visits": the visits assigned to her, in the same cards as a family's nurse visits;
//  - Visit Details for each of them (same layout as a family's), with Check in / Check out.
// To check in or out she types the 4-digit PIN the family sees in their app. The PIN opens 1 hour before the
// shift starts (check-in) or ends (check-out); the server decides and checks everything.
import { html, useState, Icon, navigate } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty } from '../components.js';
import { fmtDate, fmtTime, fmtTimeRange, toMin, addDays } from '../../lib/dates.js';
import { NURSING_INCLUDES } from '../../config.js';

const isNight = (v) => toMin(v.end) <= toMin(v.start);
const shiftHours = (v) => ((toMin(v.end) - toMin(v.start) + 1440) % 1440) / 60;
export const nurseVisitPath = (v) => `/nurse-visit/${encodeURIComponent(v.bookingId)}/${v.date}`;
const stepWord = (step) => (step === 'check-out' ? 'Check out' : 'Check in');

// "Today", "Tonight", "Tomorrow", "Tomorrow night" or "Mon, 7 Dec".
function when(v, today) {
  const night = isNight(v);
  if (v.date === today || (v.date === addDays(today, -1) && night)) return night ? 'Tonight' : 'Today';
  if (v.date === addDays(today, 1)) return night ? 'Tomorrow night' : 'Tomorrow';
  return fmtDate(v.date).replace(/ \d{4}$/, '');
}

// Where the visit stands for the nurse: [chip class, text], or null.
function status(v, today) {
  if (v.step === 'done') return ['grey', `Checked out at ${fmtTime(v.checkedOutAt)}`];
  if (v.step === 'check-out') return ['ok', `Checked in at ${fmtTime(v.checkedInAt)}`];
  if (v.open) return ['lav', 'Check-in is open'];
  return v.date <= today ? ['grey', `Check-in opens at ${fmtTime(v.opensAt)}`] : null;
}

// Home > Your visits: today's and tomorrow's (and a night shift still going), else the next one.
export function NurseOwnVisits() {
  const { nurse } = useStore();
  if (!nurse) return null;
  const today = nurse.now.date;
  const soon = nurse.visits.filter((v) => v.date <= addDays(today, 1));
  const list = soon.length ? soon : nurse.visits.slice(0, 1);
  return html`<section class="stack-sm nurse-visits nurse-own">
    <div class="section-head"><h2 class="section-title">Your visits</h2></div>
    ${list.length ? html`<div class="card-grid">
      ${list.map((v) => {
        const st = status(v, today);
        const w = when(v, today);
        return html`<button class="card visit" key=${v.bookingId + v.date} onClick=${() => navigate(nurseVisitPath(v))} aria-label=${`${w}: ${v.family}, ${fmtTimeRange(v.start, v.end)}`}>
          <${Avatar} name=${v.family} size=${56} />
          <span class="grow stack-sm" style="gap:2px">
            <span class="visit-when"><${Icon} name=${isNight(v) ? 'moon' : 'sun'} size=${14} stroke=${2} />${w}</span>
            <span class="strong">${v.family}</span>
            <span class="small muted">${isNight(v) ? 'Night shift' : 'Day shift'} · ${fmtTimeRange(v.start, v.end)}</span>
            ${v.coverFor && html`<span class="tiny muted">You are the backup nurse</span>`}
            ${st && html`<span class=${`chip ${st[0]}`} style="align-self:flex-start;margin-top:4px">${st[1]}</span>`}
          </span>
          <${Icon} name="chevron-right" size=${18} />
        </button>`;
      })}
    </div>` : html`<div class="card small muted">No visits in the next 2 weeks. New visits show here as soon as a family is assigned to you.</div>`}
  </section>`;
}

// The Check in / Check out box: the PIN field once it is open, else when it opens.
function CheckBox({ v }) {
  const { nurseCheckPin, toast } = useStore();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (v.step === 'done') {
    return html`<section class="card pin-card">
      <span class="strong pin-title ok"><${Icon} name="circle-check" size=${20} />Visit complete</span>
      <span class="small muted">Checked in at ${fmtTime(v.checkedInAt)} · checked out at ${fmtTime(v.checkedOutAt)}</span>
    </section>`;
  }
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!/^\d{4}$/.test(pin)) { setErr('The PIN has 4 digits. Ask the family for the PIN in their Cradlewell app.'); return; }
    setBusy(true); setErr('');
    const r = await nurseCheckPin({ bookingId: v.bookingId, date: v.date, step: v.step, pin });
    setBusy(false);
    if (r.error) { setErr(r.error); return; }
    setPin('');
    toast(v.step === 'check-in' ? 'Checked in. Have a good shift.' : 'Checked out. Visit complete.');
  };
  const out = v.step === 'check-out';
  return html`<section class="card pin-card">
    ${out && html`<span class="strong pin-title ok"><${Icon} name="circle-check" size=${20} />Checked in at ${fmtTime(v.checkedInAt)}</span>`}
    <span class="strong pin-title">${stepWord(v.step)}</span>
    ${v.open ? html`<form class="stack" onSubmit=${submit} novalidate>
        <label class="auth-f"><span class="small muted">${out ? 'At the end of the shift, ask the family for the check-out PIN. It is different from the check-in PIN.'
          : 'Ask the family for the 4-digit check-in PIN. They see it in their Cradlewell app.'}</span>
          <input class=${`auth-code${err ? ' bad' : ''}`} value=${pin} inputmode="numeric" autocomplete="off" maxlength="4" aria-invalid=${!!err}
            aria-label=${`${out ? 'Check-out' : 'Check-in'} PIN`} onInput=${(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setErr(''); }} /></label>
        ${err && html`<div class="auth-err" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${err}</span></div>`}
        <button class=${`btn block primary${out ? ' ok-btn' : ''}`} disabled=${busy}>${busy ? 'Checking…' : stepWord(v.step)}</button>
      </form>`
      : html`<button class="btn block" disabled>${stepWord(v.step)} opens at ${fmtTime(v.opensAt)}</button>
        <span class="tiny muted">${out ? 'Check-out opens 1 hour before the shift ends.' : 'Check-in opens 1 hour before the shift starts. The family gets the PIN then.'}</span>`}
  </section>`;
}

// Visit Details for the nurse: same screen as the family's, with Check in / Check out, and the family instead of the nurse.
export function NurseVisitDetails({ bookingId, date }) {
  const { nurse } = useStore();
  const top = html`<${TopBar} title="Visit Details" back="/home" />`;
  const v = nurse?.visits.find((x) => x.bookingId === bookingId && x.date === date);
  if (!v) return html`<div>${top}<div class="page"><${Empty} title=${nurse ? 'This visit is not assigned to you.' : 'Loading…'} /></div></div>`;
  const today = nurse.now.date;
  const night = isNight(v);
  const w = when(v, today);
  const chip = v.step === 'done' ? ['grey', 'Completed'] : v.step === 'check-out' ? ['lav', 'In progress'] : ['ok', 'Confirmed'];
  const tel = v.familyPhone ? `tel:+91${String(v.familyPhone).replace(/\D/g, '').slice(-10)}` : null;
  const steps = [
    ['done', 'Assigned to you', v.coverFor ? 'You are the backup nurse for this visit' : v.care],
    [v.checkedInAt ? 'done' : 'current', 'Checked in', v.checkedInAt ? `At ${fmtTime(v.checkedInAt)}` : `Shift starts at ${fmtTime(v.start)}`],
    [v.checkedOutAt ? 'done' : v.checkedInAt ? 'current' : 'todo', 'Checked out', v.checkedOutAt ? `At ${fmtTime(v.checkedOutAt)}` : `Shift ends at ${fmtTime(v.end)}`],
  ];
  return html`<div>
    ${top}
    <div class="page">
      <section class="visit-hero">
        <div class="row between">
          <span class="visit-when" style="font-size:14px"><${Icon} name=${night ? 'moon' : 'sun'} size=${18} stroke=${2} />${/^(Today|Tonight|Tomorrow|Tomorrow night)$/.test(w) ? `${w}'s visit` : `Visit on ${w}`}</span>
          <span class=${`chip ${chip[0]}`}>${chip[1]}</span>
        </div>
        <div class="visit-time">${fmtTimeRange(v.start, v.end)}</div>
        <div class="divider"></div>
        <div class="row between small">
          <span class="row" style="gap:8px"><${Icon} name="clock" size=${16} />${shiftHours(v)}-hour ${night ? 'night' : 'day'} shift</span>
        </div>
      </section>

      <${CheckBox} v=${v} />

      <section class="stack-sm">
        <h2 class="section-title">Family</h2>
        <div class="card stack">
          <div class="row" style="gap:14px">
            <${Avatar} name=${v.family} size=${76} />
            <div class="grow" style="display:flex;flex-direction:column;gap:2px">
              <span class="strong" style="font-size:17px">${v.family}</span>
              <span class="small">${v.care}</span>
            </div>
          </div>
          ${tel && html`<a class="btn secondary block" href=${tel}><${Icon} name="phone" size=${18} />Call ${v.family}</a>`}
        </div>
      </section>

      <section class="stack-sm">
        <h2 class="section-title">Visit status</h2>
        <ol class="card timeline">
          ${steps.map(([state, title, sub]) => html`<li class=${state}>
            <span class="dot">${state === 'done' && html`<${Icon} name="check" size=${13} stroke=${3} />`}</span>
            <div><div class="strong">${title}</div>${sub && html`<div class="small muted">${sub}</div>`}</div>
          </li>`)}
        </ol>
      </section>

      ${v.address && html`<section class="stack-sm">
        <h2 class="section-title">Care location</h2>
        <div class="card row" style="gap:14px">
          <span class="loc-ic"><${Icon} name="map-pin" size=${22} /></span>
          <div class="grow"><div class="strong">Home</div><div class="small muted">${v.address}</div></div>
        </div>
      </section>`}

      <details class="card included">
        <summary><span class="strong">What's included in this visit?</span><${Icon} name="chevron-right" size=${18} /></summary>
        <ul>${NURSING_INCLUDES[night ? 'night' : 'day'].map((x) => html`<li>${x}</li>`)}</ul>
      </details>
    </div>
  </div>`;
}
