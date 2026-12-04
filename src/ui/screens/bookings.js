// My Bookings tab (Upcoming / Completed / Rescheduled online consultations) and the reschedule screen.
// Home nursing shows as one card per plan (not one per day), with Replace nurse and Extend care.
import { html, useState, Icon, navigate, replace } from '../core.js';
import { useStore } from '../../store.js';
import { AppointmentCard, Empty, TopBar, ProLine, DateStrip } from '../components.js';
import { fmtDate, fmtTime, fmtTimeRange, toMin } from '../../lib/dates.js';
import { getPerson } from '../../lib/catalog.js';
import { displayStatus, canReschedule, expertCtx, nursingPlans, careSummary } from '../../lib/bookings.js';
import { NursingCareCard } from './nursing-care.js';
import { daySlots, dayStatus } from '../../lib/slots.js';

// The selected tab is kept while moving around the app.
let bookingsTab = 'upcoming';
export const setBookingsTab = (t) => { bookingsTab = t; };

const TABS = [['upcoming', 'Upcoming'], ['completed', 'Completed'], ['rescheduled', 'Rescheduled']];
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
  const plans = nursingPlans(db).filter((p) => p.customerId === db.customer.id);
  const planCards = tab === 'upcoming' ? plans.filter((p) => careSummary(db, p, now).remaining > 0)
    : tab === 'completed' ? plans.filter((p) => careSummary(db, p, now).remaining === 0) : [];
  let lastDate = null;

  return html`<div>
    <div class="home-head">
      <h1 class="greet">My Bookings</h1>
      <div class="seg" role="tablist" aria-label="Bookings">
        ${TABS.map(([id, label]) => html`<button role="tab" aria-selected=${tab === id} class=${tab === id ? 'active' : ''} onClick=${() => choose(id)}>${label}</button>`)}
      </div>
    </div>
    <div class="page">
      ${planCards.map((p) => html`<${NursingCareCard} plan=${p} />`)}
      ${planCards.length > 0 && items.length > 0 && html`<div class="section-title" style="margin-top:4px">Consultations</div>`}
      ${items.length === 0 && planCards.length === 0
        ? html`<${Empty} title=${EMPTY[tab][0]} body=${EMPTY[tab][1]}>
            <button class="btn primary" style="margin-top:8px" onClick=${() => navigate('/book')}>Book Care</button>
          <//>`
        : items.map((s) => {
            const header = s.date !== lastDate ? html`<div class="strong muted small" style="margin-top:4px">${fmtDate(s.date, 'long')}</div>` : null;
            lastDate = s.date;
            const moved = tab === 'rescheduled' && s.rescheduledFrom
              ? `Moved from ${fmtDate(s.rescheduledFrom.date)} · ${fmtTime(s.rescheduledFrom.start)}` : null;
            return html`${header}<${AppointmentCard} session=${s} note=${moved} />`;
          })}
    </div>
  </div>`;
}

export function Reschedule({ id }) {
  const { db, now, reschedule, toast } = useStore();
  const [date, setDate] = useState(null);
  const [time, setTime] = useState(null);
  const [error, setError] = useState(null);
  const s = db.sessions.find((x) => x.id === id);
  if (!s) return html`<div><${TopBar} title="Reschedule" back="/bookings" /><div class="page"><${Empty} title="Appointment not found." /></div></div>`;
  const pro = getPerson(s.proId);
  const duration = toMin(s.end) - toMin(s.start);
  // Availability ignores this session itself, so its current slot can be chosen by others but not kept.
  const ctx = { ...expertCtx(db, now), sessions: db.sessions.filter((x) => x.id !== s.id) };
  const allowed = canReschedule(s, now);
  const slots = date ? daySlots(pro, date, duration, ctx).map((x) => (x.time === s.start && date === s.date ? { ...x, available: false, reason: 'Current time' } : x)) : [];

  const confirm = () => {
    const out = reschedule(s.id, date, time);
    if (out.error) { setError(out.error); return; }
    toast('Appointment rescheduled.');
    replace(`/appointment/${s.id}`);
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
            statusOf=${(d) => dayStatus(pro, d, duration, ctx)} />
          ${date && html`<div class="section-title">${fmtDate(date, 'long')}</div>
            <div class="slots">
              ${slots.map((x) => html`<button class=${`slot ${time === x.time ? 'selected' : ''}`} disabled=${!x.available}
                aria-label=${`${fmtTime(x.time)}${x.reason ? `, unavailable: ${x.reason}` : ''}`} title=${x.reason || ''}
                onClick=${() => { setTime(x.time); setError(null); }}>${fmtTime(x.time)}</button>`)}
            </div>`}
          ${!date && html`<p class="muted small">Pick a date to see ${pro.name.split(' ')[0]}'s free times.</p>`}
          ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}
          <div class="sticky-cta">
            <button class="btn primary block" disabled=${!date || !time} onClick=${confirm}>
              ${date && time ? `Confirm ${fmtDate(date, 'short')} · ${fmtTime(time)}` : 'Confirm new time'}
            </button>
          </div>`}
    </div>
  </div>`;
}
