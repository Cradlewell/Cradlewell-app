// Visit Details: one home nursing visit (one shift). Opened from Home > Nurse visits and from the
// nursing package card in My Bookings. Visit status follows the clock: before the start the nurse is expected,
// during the shift it is in progress, after the end it is completed. With the server, today's visit also shows the
// check-in PIN (then the check-out PIN) that the family gives the nurse; she types it in her Visit Details (nurse.js).
import { html, Icon } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty } from '../components.js';
import { getPerson } from '../../lib/catalog.js';
import { careSummary } from '../../lib/bookings.js';
import { fmtDate, fmtTime, fmtTimeRange, toMin, addDays, absMin } from '../../lib/dates.js';
import { NURSING_INCLUDES } from '../../config.js';
import { visitInfo } from './home.js';

const isNight = (s) => toMin(s.end) <= toMin(s.start);
const endDate = (s) => (isNight(s) ? addDays(s.date, 1) : s.date);
const shiftHours = (s) => ((toMin(s.end) - toMin(s.start) + 1440) % 1440) / 60;

// The plan a visit belongs to: the first booking (extensions point to it).
function rootPlanId(db, s) {
  const b = db.bookings.find((x) => x.id === s.bookingId);
  return b?.extendsBookingId ?? b?.id;
}

// 'upcoming' | 'live' | 'done' | 'cancelled', by the clock.
export function visitPhase(s, now) {
  if (s.status === 'cancelled') return 'cancelled';
  const n = absMin(now.date, now.time);
  if (n < absMin(s.date, s.start)) return 'upcoming';
  return n < absMin(endDate(s), s.end) ? 'live' : 'done';
}

// "Tonight", "Today", "Tomorrow", "Tomorrow night", "Last night" or "Mon, 7 Dec".
function visitWhen(s, now) {
  const night = isNight(s);
  if (s.date === now.date) return night ? 'Tonight' : 'Today';
  if (s.date === addDays(now.date, -1) && night) return visitPhase(s, now) === 'done' ? 'Last night' : 'Tonight';
  if (s.date === addDays(now.date, 1)) return night ? 'Tomorrow night' : 'Tomorrow';
  return fmtDate(s.date).replace(/ \d{4}$/, '');
}
const visitTitle = (s, now) => {
  const when = visitWhen(s, now);
  return /^(Today|Tonight|Tomorrow|Tomorrow night|Last night)$/.test(when) ? `${when}'s visit` : `Visit on ${when}`;
};

export function VisitDetails({ id }) {
  const { db, now } = useStore();
  const s = db.sessions.find((x) => x.id === id && x.mode === 'home');
  const top = html`<${TopBar} title="Visit Details" back="/home" />`;
  if (!s) return html`<div>${top}<div class="page"><${Empty} title="Visit not found." /></div></div>`;

  const planId = rootPlanId(db, s);
  const plan = db.bookings.find((b) => b.id === planId);
  const sum = plan ? careSummary(db, plan, now) : null;
  const nurse = getPerson(s.proId);
  const usual = s.coverFor && getPerson(s.coverFor);
  const night = isNight(s);
  const phase = visitPhase(s, now);
  const when = visitWhen(s, now);
  const lower = when.charAt(0).toLowerCase() + when.slice(1);
  const shiftNo = sum ? sum.dates.indexOf(s.date) + 1 : 0;
  const onLeave = !s.coverFor && (db.nurseLeaves ?? []).some((l) => l.nurseId === s.proId && s.date >= l.from && s.date <= l.to);
  const chip = { upcoming: ['ok', 'Confirmed'], live: ['lav', 'In progress'], done: ['grey', 'Completed'], cancelled: ['bad', 'Cancelled'] }[phase];
  const relDay = (d) => (d === now.date ? 'today' : d === addDays(now.date, 1) ? 'tomorrow' : fmtDate(d, 'short'));
  const address = plan?.address;
  const { pin } = visitInfo(db, s, now);

  // Visit status steps: done (tick), current (filled dot), todo (grey dot), warn.
  const steps = [
    onLeave
      ? ['warn', 'Arranging a backup nurse', `${nurse?.name ?? 'Your nurse'} is away this day. We'll confirm a backup nurse soon.`]
      : ['done', 'Nurse assigned', usual ? `${nurse?.name} · covering for ${usual.name}` : nurse?.name],
    ['done', 'Shift confirmed', phase === 'upcoming' ? `Ready for ${lower === 'today' || lower === 'tonight' ? `${lower}'s` : 'your'} visit` : 'Confirmed'],
    phase === 'upcoming' ? ['current', 'Nurse arrives', `Expected at ${fmtTime(s.start)}`]
      : ['done', 'Shift started', phase === 'live' ? `With you since ${fmtTime(s.start)}` : `Started at ${fmtTime(s.start)}`],
    phase === 'done' ? ['done', 'Shift completed', `Completed at ${fmtTime(s.end)}`]
      : [phase === 'live' ? 'current' : 'todo', 'Shift completed', `${phase === 'live' ? 'Ends' : 'Scheduled for'} ${relDay(endDate(s))}, ${fmtTime(s.end)}`],
  ];

  return html`<div>
    ${top}
    <div class="page">
      <section class="visit-hero">
        <div class="row between">
          <span class="visit-when" style="font-size:14px"><${Icon} name=${night ? 'moon' : 'sun'} size=${18} stroke=${2} />${visitTitle(s, now)}</span>
          <span class=${`chip ${chip[0]}`}>${chip[1]}</span>
        </div>
        <div class="visit-time">${fmtTimeRange(s.start, s.end)}</div>
        <div class="divider"></div>
        <div class="row between small">
          <span class="row" style="gap:8px"><${Icon} name="clock" size=${16} />${shiftHours(s)}-hour ${night ? 'night' : 'day'} shift</span>
          ${shiftNo > 0 && html`<span style="color:var(--primary)">Shift ${shiftNo} of ${sum.dates.length}</span>`}
        </div>
      </section>

      ${pin && html`<section class="card pin-card">
        <span class="strong pin-title">${pin.step === 'check-in' ? 'Check-in PIN' : 'Check-out PIN'}</span>
        ${pin.pin ? html`<div class="pin-digits" aria-label=${pin.pin.split('').join(' ')}>${pin.pin.split('').map((d) => html`<span aria-hidden="true">${d}</span>`)}</div>
          <span class="small muted">${pin.step === 'check-in' ? 'Tell this PIN to your nurse when she arrives. Share it only in person.' : 'Tell this PIN to your nurse when the shift ends. It is different from the check-in PIN.'}</span>`
        : html`<span class="small muted">The PIN appears here at ${pin.at}, 1 hour before the shift ${pin.step === 'check-in' ? 'starts' : 'ends'}.</span>`}
      </section>`}

      <section class="stack-sm">
        <h2 class="section-title">Your nurse ${lower === 'tonight' || lower === 'today' ? lower : 'for this visit'}</h2>
        <div class="card stack">
          <div class="row" style="gap:14px">
            <${Avatar} person=${nurse} size=${76} />
            <div class="grow" style="display:flex;flex-direction:column;gap:2px">
              <span class="strong" style="font-size:17px">${nurse?.name ?? 'Nurse'}</span>
              ${nurse?.qualification && html`<span class="small">${nurse.qualification}</span>`}
              ${nurse?.experience && html`<span class="tiny" style="color:var(--primary)">${nurse.experience} years experience</span>`}
              <span class="small muted">${usual ? `Backup nurse · covering for ${usual.name}` : 'Primary assigned nurse'}</span>
            </div>
          </div>
        </div>
      </section>

      ${phase === 'cancelled'
        ? html`<div class="alert bad small">This visit was cancelled.</div>`
        : html`<section class="stack-sm">
          <h2 class="section-title">Visit status</h2>
          <ol class="card timeline">
            ${steps.map(([state, title, sub]) => html`<li class=${state}>
              <span class="dot">${state === 'done' && html`<${Icon} name="check" size=${13} stroke=${3} />`}${state === 'warn' && html`<${Icon} name="triangle-alert" size=${13} stroke=${2.5} />`}</span>
              <div><div class="strong">${title}</div>${sub && html`<div class="small muted">${sub}</div>`}</div>
            </li>`)}
          </ol>
          <p class="tiny muted">Status follows the shift times.</p>
        </section>`}

      ${address && html`<section class="stack-sm">
        <h2 class="section-title">Care location</h2>
        <div class="card row" style="gap:14px">
          <span class="loc-ic"><${Icon} name="map-pin" size=${22} /></span>
          <div class="grow">
            <div class="strong">${address.label ?? 'Home'}</div>
            <div class="small muted">${[address.line1, address.area, address.city].filter(Boolean).join(', ')}</div>
            <div class="tiny" style="color:var(--primary)">Saved care address</div>
          </div>
        </div>
      </section>`}

      <details class="card included">
        <summary><span class="strong">What's included in ${lower === 'tonight' ? "tonight's care" : 'this visit'}?</span><${Icon} name="chevron-right" size=${18} /></summary>
        <ul>${NURSING_INCLUDES[night ? 'night' : 'day'].map((x) => html`<li>${x}</li>`)}</ul>
      </details>
    </div>
  </div>`;
}
