// My Bookings tab (Upcoming / Completed / Rescheduled online consultations) and the reschedule screen.
// Home nursing shows as one card per plan (not one per day), with View plan and Extend care.
import { html, useState, Icon, navigate, replace } from '../core.js';
import { useStore } from '../../store.js';
import { AppointmentCard, Empty, TopBar, ProLine, DateStrip, Avatar, Progress } from '../components.js';
import { fmtDate, fmtTime, fmtTimeRange, toMin } from '../../lib/dates.js';
import { getPerson, getService, bookingTitle } from '../../lib/catalog.js';
import { displayStatus, canReschedule, expertCtx, nursingPlans, careSummary, packageProgress } from '../../lib/bookings.js';
import { NursingCareCard } from './nursing-care.js';
import { daySlots, dayStatus } from '../../lib/slots.js';
import { useCalSlots, calDayStatus, rescheduleOnCal } from '../cal.js';

// The selected tab is kept while moving around the app.
let bookingsTab = 'upcoming';
export const setBookingsTab = (t) => { bookingsTab = t; };

// Tabs shown as count tiles: [id, label, icon, section title].
const TABS = [
  ['upcoming', 'Upcoming', 'calendar-clock', 'Upcoming appointments'],
  ['completed', 'Completed', 'circle-check', 'Completed appointments'],
  ['rescheduled', 'Rescheduled', 'history', 'Rescheduled appointments'],
];
const EMPTY = {
  upcoming: ['No upcoming sessions.', 'Book a consultation and it will appear here.'],
  completed: ['No completed sessions yet.', 'Sessions you have finished will appear here.'],
  rescheduled: ['No rescheduled sessions.', 'Sessions you move to a new time will appear here.'],
};

export function MyBookings() {
  const { db, now } = useStore();
  const [tab, setTab] = useState(bookingsTab);
  const choose = (t) => { bookingsTab = t; setTab(t); };
  const mine = db.sessions.filter((s) => s.customerId === db.customer.id && s.mode === 'online');
  const byTime = (a, b) => (a.date + a.start).localeCompare(b.date + b.start);
  const lists = {
    upcoming: mine.filter((s) => displayStatus(s, now) === 'confirmed').sort(byTime),
    completed: mine.filter((s) => displayStatus(s, now) === 'completed').sort(byTime).reverse(),
    rescheduled: mine.filter((s) => s.rescheduledFrom && s.status !== 'cancelled').sort(byTime),
  };
  const items = lists[tab];
  // Home nursing: one card per plan. Upcoming shows plans with days left, Completed the ones that have ended.
  const plans = nursingPlans(db).filter((p) => p.customerId === db.customer.id);
  const activeNursing = plans.filter((p) => careSummary(db, p, now).remaining > 0);
  const endedNursing = plans.filter((p) => careSummary(db, p, now).remaining === 0);
  const planCards = tab === 'upcoming' ? activeNursing : tab === 'completed' ? endedNursing : [];
  // Pregnancy combination packages: active while sessions are left to schedule or still to come.
  const pkgBookings = db.bookings.filter((b) => b.type === 'package' && b.customerId === db.customer.id && b.status !== 'cancelled');
  const pkgDone = (b) => packageProgress(db, b).left === 0 && !lists.upcoming.some((s) => s.bookingId === b.id);
  const pkgCards = tab === 'upcoming' ? pkgBookings.filter((b) => !pkgDone(b)) : tab === 'completed' ? pkgBookings.filter(pkgDone) : [];
  const counts = { upcoming: lists.upcoming.length, completed: lists.completed.length + endedNursing.length, rescheduled: lists.rescheduled.length };
  const [, , , listTitle] = TABS.find(([id]) => id === tab);

  return html`<div>
    <div class="home-head bookings-head">
      <div class="row between">
        <h1 class="greet">My Bookings</h1>
        <button class="icon-btn round" aria-label="Contact the care team" onClick=${() => navigate('/profile/help')}><${Icon} name="headset" size=${20} /></button>
      </div>
      <p class="sub" style="margin-top:-8px">View and manage your care appointments.</p>
      <div class="stat-tabs" role="tablist" aria-label="Bookings">
        ${TABS.map(([id, label, icon]) => html`<button role="tab" aria-selected=${tab === id} class=${tab === id ? 'active' : ''} onClick=${() => choose(id)}>
          <${Icon} name=${icon} size=${20} />
          <span class="count">${counts[id]}</span>
          <span class="label">${label}</span>
        </button>`)}
      </div>
    </div>
    <div class="page">
      ${planCards.length > 0 && html`<section class="stack-sm">
        <h2 class="section-title">${tab === 'upcoming' ? 'Active nursing package' : 'Nursing packages'}</h2>
        <div class="card-grid">${planCards.map((p) => html`<${NursingCareCard} plan=${p} />`)}</div>
      </section>`}
      ${pkgCards.length > 0 && html`<section class="stack-sm">
        <h2 class="section-title">${tab === 'upcoming' ? 'Care packages' : 'Completed packages'}</h2>
        <div class="card-grid">${pkgCards.map((b) => html`<${PackageCard} booking=${b} />`)}</div>
      </section>`}
      ${items.length === 0 && planCards.length === 0 && pkgCards.length === 0
        ? html`<${Empty} title=${EMPTY[tab][0]} body=${EMPTY[tab][1]}>
            <button class="btn primary" style="margin-top:8px" onClick=${() => navigate('/book')}>Book Care</button>
          <//>`
        : items.length > 0 && html`<section class="stack-sm">
            <h2 class="section-title">${listTitle}</h2>
            <div class="card-grid">${items.map((s) => html`<${AppointmentCard} session=${s}
              note=${tab === 'rescheduled' && s.rescheduledFrom ? `Moved from ${fmtDate(s.rescheduledFrom.date)} · ${fmtTime(s.rescheduledFrom.start)}` : null} />`)}</div>
          </section>`}
      <button class="help-row" onClick=${() => navigate('/profile/help')}>
        <span class="ic"><${Icon} name="headset" size=${22} /></span>
        <span class="grow"><span class="strong">Need help with your booking?</span><br /><span class="small muted">We're here to assist you.</span></span>
        <${Icon} name="chevron-right" size=${18} />
      </button>
    </div>
  </div>`;
}

// A pregnancy combination package: what is included and how much is scheduled. The care team
// schedules each session; scheduled sessions also show as appointments below.
function PackageCard({ booking }) {
  const { db } = useStore();
  const pr = packageProgress(db, booking);
  const coordinator = getPerson(booking.proId);
  return html`<article class="card stack pkg-booking">
    <div class="row between">
      <span class="eyebrow">Pregnancy care package</span>
      <span class=${`chip ${pr.left ? 'warn' : 'ok'}`}>${pr.left ? `${pr.left} to schedule` : 'All scheduled'}</span>
    </div>
    <div class="strong" style="font-size:17px;margin-top:-6px">${bookingTitle(booking)}</div>
    <div class="shift-progress">
      <div class="row between"><span class="small">${pr.scheduled} of ${pr.total} sessions scheduled</span><span class="small strong" style="color:var(--primary)">Valid until ${fmtDate(booking.validUntil, 'short')}</span></div>
      <${Progress} value=${pr.scheduled} total=${pr.total} />
    </div>
    <ul class="pkg-includes">
      ${pr.items.map((i) => { const sv = getService(i.serviceId); return html`<li class=${i.scheduled >= i.sessions ? 'done' : ''}>
        <${Icon} name=${i.scheduled >= i.sessions ? 'circle-check' : (sv?.icon ?? 'calendar')} size=${16} />
        <span class="grow">${sv?.name ?? i.serviceId}</span><span class="muted">${Math.min(i.scheduled, i.sessions)} of ${i.sessions}</span>
      </li>`; })}
    </ul>
    ${pr.left > 0 && html`<div class="row small" style="gap:10px">
      <${Avatar} person=${coordinator} size=${36} />
      <span class="grow">${coordinator?.name ?? 'Your care coordinator'} will call you to schedule ${pr.scheduled ? 'the remaining sessions' : 'your sessions'} with our experts.</span>
    </div>`}
  </article>`;
}

export function Reschedule({ id }) {
  const { db, now, reschedule } = useStore();
  const [date, setDate] = useState(null);
  const [time, setTime] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const s = db.sessions.find((x) => x.id === id);
  // Booked on Cal.com: show the expert's real free times and move the booking there too.
  const cal = useCalSlots(s?.calUid ? getPerson(s.proId) : null, now.date);
  if (!s) return html`<div><${TopBar} title="Reschedule" back="/bookings" /><div class="page"><${Empty} title="Appointment not found." /></div></div>`;
  const pro = getPerson(s.proId);
  const duration = toMin(s.end) - toMin(s.start);
  // Availability ignores this session itself, so its current slot can be chosen by others but not kept.
  const ctx = { ...expertCtx(db, now), sessions: db.sessions.filter((x) => x.id !== s.id) };
  const allowed = canReschedule(s, now);
  const slots = !date ? [] : cal ? (cal.slots[date] ?? []).map((t) => ({ time: t, available: true })) : daySlots(pro, date, duration, ctx).map((x) => (x.time === s.start && date === s.date ? { ...x, available: false, reason: 'Current time' } : x));

  const done = (out) => {
    if (out.error) { setError(out.error); return; }
    replace(`/appointment/${s.id}/rescheduled`);
  };
  const confirm = () => {
    setError(null);
    if (!cal) { done(reschedule(s.id, date, time)); return; }
    if (date === s.date && time === s.start) { setError('Choose a different date or time.'); return; }
    setBusy(true);
    rescheduleOnCal({ uid: s.calUid, date, time })
      .then((moved) => { setBusy(false); done(reschedule(s.id, moved.date, moved.start, moved)); })
      .catch((e) => { setBusy(false); setError(`Could not move this session. ${e.message}`); });
  };

  return html`<div>
    <${TopBar} title="Reschedule" back=${`/appointment/${s.id}`} />
    <div class="page">
      <div class="card stack-sm">
        <${ProLine} person=${pro} sub=${`${s.title} · ${duration} min`} />
        <div class="small"><span class="muted">Currently:</span> <strong>${fmtDate(s.date, 'long')} · ${fmtTimeRange(s.start, s.end)}</strong></div>
      </div>
      ${!allowed
        ? html`<div class="alert bad small" role="alert"><${Icon} name="clock" size=${18} /><span>This session can no longer be rescheduled. Changes close 1 hour before the start time.</span></div>`
        : html`
          <div class="section-title">Choose a new date</div>
          <${DateStrip} start=${now.date} days=${21} selected=${date} onSelect=${(d) => { setDate(d); setTime(null); setError(null); }}
            statusOf=${(d) => (cal ? calDayStatus(cal, d, now.date) : dayStatus(pro, d, duration, ctx))} />
          ${cal?.status === 'loading' && html`<div class="row small muted" role="status"><span class="spin"></span> Loading the live calendar…</div>`}
          ${cal?.status === 'error' && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>Could not load the live calendar. ${cal.error}</span></div>`}
          ${date && html`<div class="section-title">${fmtDate(date, 'long')}</div>
            <div class="slots">
              ${slots.map((x) => html`<button class=${`slot ${time === x.time ? 'selected' : ''}`} disabled=${!x.available}
                aria-label=${`${fmtTime(x.time)}${x.reason ? `, unavailable: ${x.reason}` : ''}`} title=${x.reason || ''}
                onClick=${() => { setTime(x.time); setError(null); }}>${fmtTime(x.time)}</button>`)}
            </div>`}
          ${!date && html`<p class="muted small">Pick a date to see ${pro.name.split(' ')[0]}'s free times.</p>`}
          ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}
          <div class="sticky-cta">
            <button class="btn primary block" disabled=${!date || !time || busy} onClick=${confirm}>
              ${busy ? html`<span class="spin"></span> Moving…` : date && time ? `Confirm ${fmtDate(date, 'short')} · ${fmtTime(time)}` : 'Confirm new time'}
            </button>
          </div>`}
    </div>
  </div>`;
}

// Shown after a reschedule: same card as "Booking Confirmed!", with the new and the original time.
export function Rescheduled({ id }) {
  const { db } = useStore();
  const s = db.sessions.find((x) => x.id === id);
  if (!s) return html`<div class="page"><${Empty} title="Appointment not found." /></div>`;
  const pro = getPerson(s.proId);
  const booking = db.bookings.find((b) => b.id === s.bookingId);
  const service = booking?.serviceId ? getService(booking.serviceId)?.name : null;
  return html`<div class="page" style="padding-top:28px">
    <div class="center stack-sm">
      <div class="success-badge"><${Icon} name="circle-check" size=${40} /></div>
      <h1 class="page-title">Reschedule Confirmed!</h1>
      <p class="muted">We've moved this session in your schedule and told your expert.</p>
    </div>
    <div class="card stack">
      <div class="row">
        <${Avatar} person=${pro} size=${56} />
        <div class="grow"><div class="strong">${pro.name}</div><div class="small muted">${pro.designation}</div></div>
      </div>
      <dl class="kv">
        ${booking && html`<dt>Booking ID</dt><dd>${booking.id}</dd>`}
        <dt>Service</dt><dd>${service ?? s.title}</dd>
        <dt>New time</dt><dd>${fmtDate(s.date)} · ${fmtTime(s.start)}</dd>
        ${s.rescheduledFrom && html`<dt>Originally</dt><dd>${fmtDate(s.rescheduledFrom.date)} · ${fmtTime(s.rescheduledFrom.start)}</dd>`}
      </dl>
    </div>
    <div class="stack-sm">
      <button class="btn primary block" onClick=${() => { setBookingsTab('upcoming'); navigate('/bookings'); }}>View My Bookings</button>
      <button class="btn secondary block" onClick=${() => navigate(`/appointment/${s.id}`)}>View Appointment</button>
    </div>
  </div>`;
}
