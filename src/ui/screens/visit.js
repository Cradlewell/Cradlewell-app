// Visit Details: one home nursing visit (one shift). Opened from Home > Nurse visits and from the
// nursing package card in My Bookings. Visit status follows the clock (there is no nurse check-in yet):
// before the start the nurse is expected, during the shift it is in progress, after the end it is completed.
import { html, Icon, navigate } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty } from '../components.js';
import { getPerson, getNursingPackage } from '../../lib/catalog.js';
import { careSummary } from '../../lib/bookings.js';
import { fmtDate, fmtTime, fmtTimeRange, toMin, addDays, absMin } from '../../lib/dates.js';
import { NURSING_INCLUDES } from '../../config.js';

const isNight = (s) => toMin(s.end) <= toMin(s.start);
const endDate = (s) => (isNight(s) ? addDays(s.date, 1) : s.date);
const shiftHours = (s) => ((toMin(s.end) - toMin(s.start) + 1440) % 1440) / 60;

// The plan a visit belongs to: the first booking (extensions point to it).
export function rootPlanId(db, s) {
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
export function visitWhen(s, now) {
  const night = isNight(s);
  if (s.date === now.date) return night ? 'Tonight' : 'Today';
  if (s.date === addDays(now.date, -1) && night) return visitPhase(s, now) === 'done' ? 'Last night' : 'Tonight';
  if (s.date === addDays(now.date, 1)) return night ? 'Tomorrow night' : 'Tomorrow';
  return fmtDate(s.date).replace(/ \d{4}$/, '');
}
export const visitTitle = (s, now) => {
  const when = visitWhen(s, now);
  return /^(Today|Tonight|Tomorrow|Tomorrow night|Last night)$/.test(when) ? `${when}'s visit` : `Visit on ${when}`;
};

// The current or next visit of a nursing plan (its extensions included), or null.
export function nextVisit(db, planId, now) {
  const ids = db.bookings.filter((b) => b.id === planId || b.extendsBookingId === planId).map((b) => b.id);
  return db.sessions.filter((s) => s.mode === 'home' && ids.includes(s.bookingId) && ['upcoming', 'live'].includes(visitPhase(s, now)))
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))[0] ?? null;
}

export function VisitDetails({ id }) {
  const { db, now } = useStore();
  const s = db.sessions.find((x) => x.id === id && x.mode === 'home');
  const top = html`<${TopBar} title="Visit Details" back="/home"
    right=${html`<button class="icon-btn" aria-label="Contact the care team" onClick=${() => navigate('/profile/help')}><${Icon} name="headset" size=${20} /></button>`} />`;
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
  const dayLabel = (d) => `${fmtDate(d, 'long').split(',')[0]}, ${fmtDate(d, 'short')}`;
  const relDay = (d) => (d === now.date ? 'today' : d === addDays(now.date, 1) ? 'tomorrow' : fmtDate(d, 'short'));
  const address = plan?.address;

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
        <div class="small muted">${night ? `${dayLabel(s.date)} – ${dayLabel(endDate(s))}` : dayLabel(s.date)}</div>
        <div class="divider"></div>
        <div class="row between small">
          <span class="row" style="gap:8px"><${Icon} name="clock" size=${16} />${shiftHours(s)}-hour ${night ? 'night' : 'day'} shift</span>
          ${shiftNo > 0 && html`<span style="color:var(--primary)">Shift ${shiftNo} of ${sum.dates.length}</span>`}
        </div>
      </section>

      <section class="stack-sm">
        <h2 class="section-title">Your nurse ${lower === 'tonight' || lower === 'today' ? lower : 'for this visit'}</h2>
        <div class="card stack">
          <div class="row" style="gap:14px">
            <${Avatar} person=${nurse} size=${76} />
            <div class="grow" style="display:flex;flex-direction:column;gap:2px">
              <span class="strong" style="font-size:17px">${nurse?.name ?? 'Nurse'}</span>
              <span class="small muted">Newborn Care Nurse</span>
              ${nurse?.qualification && html`<span class="small">${nurse.qualification}</span>`}
              ${nurse?.experience && html`<span class="tiny" style="color:var(--primary)">${nurse.experience} years experience</span>`}
              <span class="small muted">${usual ? `Backup nurse · covering for ${usual.name}` : 'Primary assigned nurse'}</span>
            </div>
          </div>
          ${nurse && html`<button class="btn outline block" onClick=${() => navigate(`/pro/${nurse.id}/visit`)}>View nurse profile <${Icon} name="chevron-right" size=${18} /></button>`}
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

      ${plan && sum && html`<div class="card stack">
        <div class="row top" style="gap:12px">
          <span style="color:var(--primary);margin-top:2px"><${Icon} name="calendar" size=${20} /></span>
          <div class="grow">
            <div class="strong">${getNursingPackage(plan.packageId).name}${sum.extended ? ' + extension' : ''}</div>
            <div class="small muted">${fmtDate(sum.start, 'short')} – ${fmtDate(sum.end, 'short')} ${sum.end.slice(0, 4)}</div>
            <div class="tiny" style="color:var(--primary)">${sum.remaining} shift${sum.remaining === 1 ? '' : 's'} left in this plan</div>
          </div>
        </div>
        <button class="btn outline block" onClick=${() => navigate(`/care/plan/${plan.id}`)}>View complete care plan</button>
      </div>`}
    </div>
  </div>`;
}
