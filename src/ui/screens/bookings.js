// My Bookings tab: Upcoming / Completed / Rescheduled, All / Nursing / Experts. Ongoing care (nursing plans,
// pregnancy packages) first, then the online appointments as a list. New customers see a welcome instead.
import { html, useState, useEffect, Icon, navigate, replace } from '../core.js';
import { useStore } from '../../store.js';
import { Empty, TopBar, ProLine, DateStrip, Avatar, Progress, StatusChip, joinState } from '../components.js';
import { fmtDate, fmtTime, fmtTimeRange, toMin, addDays } from '../../lib/dates.js';
import { getPerson, getService, bookingTitle, expertsForService, sessionMinutes } from '../../lib/catalog.js';
import { displayStatus, canReschedule, rescheduleClosedText, classMoveDays, expertCtx, nursingPlans, careSummary, packageProgress, sessionsToSchedule, classesToPlan, yogaTeacher, bookedBySelf, itemName, nextSwapSession, waitingOn } from '../../lib/bookings.js';
import { NursingCareCard } from './nursing-care.js';
import { chatContact } from '../../lib/sync.js';
import { daySlots, dayStatus } from '../../lib/slots.js';
import { useCalSlots, calDayStatus, calTimes } from '../cal.js';

// The selected tab and filter are kept while moving around the app.
let bookingsTab = 'upcoming';
let bookingsFilter = 'all';
export const setBookingsTab = (t, filter) => { bookingsTab = t; if (filter) bookingsFilter = filter; };

// [id, label, list title]
const TABS = [
  ['upcoming', 'Upcoming', 'Upcoming appointments'],
  ['completed', 'Completed', 'Completed appointments'],
];
// Empty tab for a customer who already has bookings: [title, text].
const EMPTY = {
  upcoming: ['Nothing coming up.', 'Your upcoming bookings will appear here.'],
  completed: ['No completed bookings yet.', 'Sessions you have finished will appear here.'],
  rescheduled: ['No rescheduled sessions.', 'Sessions you move to a new time will appear here.'],
};
const FILTERS = [['all', 'All'], ['nursing', 'Nursing'], ['experts', 'Experts']];

export function MyBookings() {
  const { db, now } = useStore();
  const [tab, setTab] = useState(TABS.some(([id]) => id === bookingsTab) ? bookingsTab : 'upcoming');
  const [filter, setFilterState] = useState(bookingsFilter);
  const choose = (t) => { bookingsTab = t; setTab(t); };
  const setFilter = (f) => { bookingsFilter = f; setFilterState(f); };
  const mine = db.sessions.filter((s) => s.customerId === db.customer.id && s.mode === 'online');
  const byTime = (a, b) => (a.date + a.start).localeCompare(b.date + b.start);
  const lists = {
    upcoming: mine.filter((s) => displayStatus(s, now) === 'confirmed').sort(byTime),
    completed: mine.filter((s) => displayStatus(s, now) === 'completed').sort(byTime).reverse(),
    rescheduled: mine.filter((s) => s.rescheduledFrom && s.status !== 'cancelled').sort(byTime),
  };
  // Home nursing: one card per plan. Upcoming shows plans with shifts left, Completed the ones that have ended.
  const plans = nursingPlans(db).filter((p) => p.customerId === db.customer.id);
  const activeNursing = plans.filter((p) => careSummary(db, p, now).remaining > 0);
  const endedNursing = plans.filter((p) => careSummary(db, p, now).remaining === 0);
  // Pregnancy combination packages: active while sessions are left to schedule or still to come.
  const pkgBookings = db.bookings.filter((b) => b.type === 'package' && b.customerId === db.customer.id && b.status !== 'cancelled');
  const pkgDone = (b) => packageProgress(db, b).left === 0 && !lists.upcoming.some((s) => s.bookingId === b.id);
  const counts = { upcoming: lists.upcoming.length + activeNursing.length, completed: lists.completed.length + endedNursing.length, rescheduled: lists.rescheduled.length };
  // A new customer (nothing booked yet) sees the welcome instead of tabs content.
  const isNew = !mine.length && !plans.length && !pkgBookings.length;

  const showNursing = filter !== 'experts';
  const showExperts = filter !== 'nursing';
  const planCards = !showNursing ? [] : tab === 'upcoming' ? activeNursing : tab === 'completed' ? endedNursing : [];
  const pkgCards = !showExperts ? [] : tab === 'upcoming' ? pkgBookings.filter((b) => !pkgDone(b)) : tab === 'completed' ? pkgBookings.filter(pkgDone) : [];
  const items = showExperts ? lists[tab] : [];
  const [, , listTitle] = TABS.find(([id]) => id === tab);
  const nothing = !items.length && !planCards.length && !pkgCards.length;

  return html`<div>
    <div class="home-head bookings-head">
      <div class="row between">
        <div>
          <h1 class="greet">My Bookings</h1>
          <p class="sub" style="margin-top:2px">All your care, in one place.</p>
        </div>
      </div>
      <div class="bk-tabs" role="tablist" aria-label="Bookings">
        ${TABS.map(([id, label]) => html`<button role="tab" aria-selected=${tab === id} class=${tab === id ? 'active' : ''} onClick=${() => choose(id)}>
          <span class="count">${counts[id]}</span>
          <span class="label">${label}</span>
        </button>`)}
      </div>
    </div>
    <div class="page">
      ${isNew ? html`<${BookingsEmpty} title="Your care journey starts here." text=${EMPTY[tab][1]} explore />` : html`
        <div class="bk-filters" role="group" aria-label="Show">
          ${FILTERS.map(([id, label]) => html`<button class=${filter === id ? 'active' : ''} aria-pressed=${filter === id} onClick=${() => setFilter(id)}>${label}</button>`)}
        </div>
        ${(planCards.length > 0 || pkgCards.length > 0) && html`<section class="stack-sm">
          <h2 class="section-title">${tab === 'upcoming' ? 'Your ongoing care' : 'Past care'}</h2>
          <div class="card-grid">
            ${planCards.map((p) => html`<${NursingCareCard} plan=${p} />`)}
            ${pkgCards.map((b) => html`<${PackageCard} booking=${b} />`)}
          </div>
        </section>`}
        ${tab === 'upcoming' && showExperts && html`<${ScheduleCards} items=${toPlan(db, now)} />`}
        ${items.length > 0 && html`<${AppointmentList} key=${tab + filter} title=${listTitle} items=${items} tab=${tab} />`}
        ${nothing && html`<${BookingsEmpty} title=${EMPTY[tab][0]} text=${EMPTY[tab][1]} explore=${tab === 'upcoming'} />`}`}
    </div>
  </div>`;
}

// Calendar with a heart: shown when there is nothing to list.
const CALENDAR_ART = html`<svg viewBox="0 0 120 120" width="92" height="92" aria-hidden="true">
  <defs>
    <linearGradient id="cw-cal-top" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#93A8F2" /><stop offset="1" stop-color="#5878DF" /></linearGradient>
    <linearGradient id="cw-cal-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" /><stop offset="1" stop-color="#E2E8FA" /></linearGradient>
    <linearGradient id="cw-cal-heart" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF9AD0" /><stop offset="1" stop-color="#EC4899" /></linearGradient>
  </defs>
  <ellipse cx="60" cy="106" rx="34" ry="5" fill="#5878DF" opacity="0.13" />
  <rect x="20" y="26" width="80" height="74" rx="17" fill="url(#cw-cal-body)" stroke="#D4DCF5" />
  <path d="M20 43a17 17 0 0 1 17-17h46a17 17 0 0 1 17 17v5H20z" fill="url(#cw-cal-top)" />
  <rect x="38" y="15" width="9" height="21" rx="4.5" fill="#C7D2F6" stroke="#AEBCEB" />
  <rect x="73" y="15" width="9" height="21" rx="4.5" fill="#C7D2F6" stroke="#AEBCEB" />
  <path d="M60 89C44 78 41 66 49 60.5c5.5-3.7 9.6-.6 11 2.6 1.4-3.2 5.5-6.3 11-2.6C79 66 76 78 60 89z" fill="url(#cw-cal-heart)" />
  <ellipse cx="51.5" cy="66" rx="3.2" ry="2.2" fill="#fff" opacity="0.65" />
</svg>`;

function BookingsEmpty({ title, text, explore }) {
  return html`<div class="bk-empty">
    <div class="bk-art">${CALENDAR_ART}</div>
    <h2>${title}</h2>
    <p class="muted">${text}</p>
    ${explore && html`<button class="btn dark block" onClick=${() => navigate('/book')}>Explore care</button>`}
  </div>`;
}

// Unread messages from each expert on the cards ({ [expertId]: count }), asked once per expert when the list shows and
// every 30 seconds after. An expert missing here cannot be messaged (no server, or no session together): no icon.
function useExpertUnread(ids) {
  const { db, apiBase } = useStore();
  const [unread, setUnread] = useState({});
  const key = [...new Set(ids)].sort().join(',');
  useEffect(() => {
    if (apiBase == null || !key) return undefined;
    let alive = true;
    const ask = () => Promise.all(key.split(',').map((pro) => chatContact(apiBase, { customer: db.customer.id, nurse: pro })
      .then((c) => [pro, c.unread ?? 0], () => null)))
      .then((rows) => alive && setUnread(Object.fromEntries(rows.filter(Boolean))));
    ask();
    const t = setInterval(ask, 30e3);
    return () => { alive = false; clearInterval(t); };
  }, [apiBase, key, db.customer.id]);
  return unread;
}

// Appointments as cards: the first few (3 here, 5 in Care details), then View all for the rest.
export function AppointmentList({ title, items, tab, first = 3 }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, first);
  const unread = useExpertUnread(shown.filter((s) => s.status !== 'cancelled' && s.proId).map((s) => s.proId));
  // One message button per expert: on the first of their sessions in the list (two lactation, three nutrition: two buttons).
  const live = shown.filter((s) => s.status !== 'cancelled' && s.proId);
  const chatOn = new Set(live.filter((s, i) => live.findIndex((x) => x.proId === s.proId) === i).map((s) => s.id));
  return html`<section class="stack-sm appt-section">
    <h2 class="section-title">${title}</h2>
    <div class="card-grid appt-cards">${shown.map((s) => html`<${AppointmentCard} session=${s} chat=${chatOn.has(s.id) ? unread[s.proId] : undefined}
      note=${tab === 'rescheduled' && s.rescheduledFrom ? `Moved from ${fmtDate(s.rescheduledFrom.date)} · ${fmtTime(s.rescheduledFrom.start)}` : null} />`)}</div>
    ${items.length > first && html`<button class="link-btn view-all" onClick=${() => setAll(!all)}>${all ? 'Show less' : `View all (${items.length})`}</button>`}
  </section>`;
}

// One online appointment: day and time, service, expert. Tapping anywhere (photo included) opens the appointment details.
// chat: unread messages from the expert (a number) puts a small message button in the top corner, over the card (a
// button cannot hold another button), which opens the chat with them.
function AppointmentCard({ session, note, chat }) {
  const { now } = useStore();
  const pro = getPerson(session.proId);
  const status = displayStatus(session, now);
  const tomorrow = addDays(now.date, 1);
  const day = session.date === now.date ? 'Today' : session.date === tomorrow ? 'Tomorrow' : `${fmtDate(session.date, 'weekdayShort')}, ${fmtDate(session.date, 'short')}`;
  const joinOpen = status === 'confirmed' && joinState(session, now).state === 'open';
  const name = pro?.name ?? 'your expert';
  return html`<div class="visit-wrap"><button class=${`card visit appt-card${chat != null ? ' has-chat' : ''}`} onClick=${() => navigate(`/appointment/${session.id}`)}
    aria-label=${`${day} ${fmtTimeRange(session.start, session.end)}: ${session.title} with ${pro?.name ?? 'your expert'}`}>
    <${Avatar} person=${pro} size=${56} />
    <span class="grow stack-sm" style="gap:2px">
      <span class="visit-when"><${Icon} name="video" size=${14} stroke=${2} /><span>${day} · <span class="nowrap">${fmtTimeRange(session.start, session.end)}</span></span></span>
      <span class="strong">${session.title}</span>
      <span class="small muted">${pro?.name ?? 'Expert'}</span>
      ${note && html`<span class="moved-note"><${Icon} name="calendar" size=${15} />${note}</span>`}
      ${joinOpen ? html`<span class="chip ok" style="align-self:flex-start;margin-top:4px">Join now</span>`
        : status !== 'confirmed' && html`<span style="align-self:flex-start;margin-top:4px"><${StatusChip} status=${status} /></span>`}
    </span>
    <${Icon} name="chevron-right" size=${18} />
  </button>
  ${chat != null && html`<button class="visit-chat appt-chat" onClick=${() => navigate(`/chat/${encodeURIComponent(session.proId)}`)}
    aria-label=${`Message ${name}${chat ? `, ${chat} unread` : ''}`}>
    <${Icon} name="message-circle" size=${16} />${chat > 0 && html`<span class="vd-badge">${chat > 99 ? '99+' : chat}</span>`}</button>`}
  </div>`;
}

// A pregnancy combination package: what is included and how much is scheduled. The customer schedules
// each consultation (Schedule cards); the care team arranges yoga. Scheduled sessions also show as appointments.
function PackageCard({ booking }) {
  const { db } = useStore();
  const pr = packageProgress(db, booking);
  return html`<article class="care-panel pkg-booking">
    <div class="row between">
      <span class="cp-eyebrow">Pregnancy care package</span>
      <span class=${`cp-status ${pr.left ? 'warn' : 'ok'}`}>${pr.left ? `${pr.left} to schedule` : 'All scheduled'}</span>
    </div>
    <h3 class="cp-title">${bookingTitle(booking)}</h3>
    <div class="shift-progress">
      <${Progress} value=${pr.scheduled} total=${pr.total} />
      <div class="row between"><span class="small">${pr.scheduled} of ${pr.total} sessions scheduled</span><span class="small muted">Valid until ${fmtDate(booking.validUntil, 'short')}</span></div>
    </div>
    <ul class="pkg-includes">
      ${pr.items.map((i) => { const sv = getService(i.serviceId); return html`<li class=${i.scheduled >= i.sessions ? 'done' : ''}>
        <${Icon} name=${i.scheduled >= i.sessions ? 'circle-check' : (sv?.icon ?? 'calendar')} size=${16} />
        <span class="grow">${sv?.name ?? i.serviceId}</span><span class="muted">${Math.min(i.scheduled, i.sessions)} of ${i.sessions}</span>
      </li>`; })}
    </ul>
  </article>`;
}

// The expert who gives a booking's sessions of a service: the one already booked for it if they still offer it
// (they may have left or been made inactive), else the first who offers it. None: null.
const usualExpert = (db, booking, serviceId) => {
  const experts = expertsForService(serviceId);
  const before = db.sessions.find((s) => s.bookingId === booking.id && s.serviceId === serviceId && s.status !== 'cancelled')?.proId;
  return experts.find((p) => p.id === before) ?? experts[0] ?? null;
};

// "Schedule your consultation" cards: one per included service the customer still has to book (Home and My Bookings).
// Everything the family still has to schedule: included consultations, then group classes (choose the first class; postnatal yoga can be swapped).
export const toPlan = (db, now) => [...sessionsToSchedule(db, now), ...classesToPlan(db, now)];

export function ScheduleCards({ items, title = 'Schedule your consultations' }) {
  const { db } = useStore();
  if (!items.length) return null;
  return html`<section class="stack-sm schedule-cards">
    <h2 class="section-title">${title}</h2>
    <div class="card-grid">${items.map((i) => {
      if (i.cls) { const post = i.serviceId === 'postnatal-yoga', cname = post ? 'Yoga classes' : `${getService(i.serviceId)?.name ?? 'Group'} classes`;
        return html`<button class="card sched-card" onClick=${() => navigate(post && !i.booking.extendsBookingId ? `/yoga/${i.booking.id}` : `/class/${i.booking.id}/${i.serviceId}`)} aria-label=${`Plan your ${cname.toLowerCase()}`}>
        <${Avatar} person=${yogaTeacher(i.serviceId)} size=${40} />
        <span class="grow stack-sm" style="gap:1px">
          <span class="strong">${cname}</span>
          <span class="small muted">${i.left} class${i.left === 1 ? '' : 'es'} · ${post ? 'choose a time or swap' : 'choose your first class'}</span>
        </span>
        <span class="sched-go">Schedule</span>
      </button>`; }
      const pro = usualExpert(db, i.booking, i.serviceId);
      const name = itemName(i);
      return html`<button class="card sched-card" onClick=${() => navigate(`/schedule/${i.booking.id}/${i.serviceId}`)} aria-label=${`Schedule your ${name}`}>
        <${Avatar} person=${pro} size=${40} />
        <span class="grow stack-sm" style="gap:1px">
          <span class="strong">${name}</span>
          <span class="small muted">${i.left === i.sessions ? `${i.sessions} session${i.sessions === 1 ? '' : 's'} to schedule` : `${i.left} of ${i.sessions} left to schedule`}</span>
        </span>
        <span class="sched-go">Schedule</span>
      </button>`;
    })}</div>
  </section>`;
}

// The customer picks the expert (when more than one gives it), a date and a free time for one included session.
// Times that overlap any of the customer's other sessions cannot be chosen.
// done: after a yoga swap, the sessions already booked in this run ('-' for none); each swapped-in service is asked
// for one by one (one session of each), then one Booking Confirmed screen shows them all.
export function ScheduleSession({ bookingId, serviceId, done }) {
  const { db, now, scheduleSession } = useStore();
  const booking = db.bookings.find((b) => b.id === bookingId);
  const item = booking && packageProgress(db, booking).items.find((i) => i.serviceId === serviceId);
  const service = getService(serviceId);
  // A pack of sessions bought with one expert stays with her; package sessions can be with any expert who gives them.
  const experts = item?.proId ? expertsForService(serviceId).filter((p) => p.id === item.proId) : expertsForService(serviceId);
  const [proId, setProId] = useState(() => (booking ? usualExpert(db, booking, serviceId)?.id : null));
  const [date, setDate] = useState(null);
  const [time, setTime] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // An expert on Cal.com: her real free times (the server books the session there).
  const cal = useCalSlots(experts.find((p) => p.id === proId) ?? experts[0] ?? null, now.date);
  const top = html`<${TopBar} title="Schedule session" />`;
  if (!booking || !item || !service) return html`<div>${top}<div class="page"><${Empty} title="Nothing to schedule." /></div></div>`;
  if (!bookedBySelf(item)) return html`<div>${top}<div class="page"><${Empty} title="These are group classes." body="Choose your first class from My Bookings; the others follow at the same time." /></div></div>`;
  if (item.scheduled >= item.sessions) return html`<div>${top}<div class="page"><${Empty} title=${`All ${service.name} sessions are scheduled.`} /></div></div>`;
  const waiting = waitingOn(db, booking, serviceId, now);
  if (waiting) return html`<div>${top}<div class="page"><${Empty} title=${`Your next ${itemName(item)} opens after your session on ${fmtDate(waiting.date)}.`} body="Sessions in your package are booked one at a time." /></div></div>`;
  const pro = experts.find((p) => p.id === proId) ?? experts[0];
  if (!pro) return html`<div>${top}<div class="page"><${Empty} title=${`No ${service.name} expert is available right now.`} body="Our care team will call you to arrange this session." /></div></div>`;
  const duration = sessionMinutes(serviceId);
  const ctx = expertCtx(db, now);
  const last = booking.validUntil;
  const statusOf = (d) => (last && d > last ? 'off' : cal ? calDayStatus(cal, d, now.date, duration, db.sessions) : dayStatus(pro, d, duration, ctx));
  const slots = !date ? [] : cal ? calTimes(cal, date, duration, db.sessions) : daySlots(pro, date, duration, ctx);
  const confirm = async () => {
    setBusy(true);
    const out = await scheduleSession({ bookingId, serviceId, proId: pro.id, date, start: time });
    setBusy(false);
    if (out.error) { setError(out.error); return; }
    const ids = [...(done && done !== '-' ? done.split(',') : []), out.session.id];
    const next = done ? nextSwapSession(out.db, out.db.bookings.find((b) => b.id === bookingId), now) : null;
    if (next) { replace(`/schedule/${bookingId}/${next}/${ids.join(',')}`); return; }
    replace(`/scheduled/${ids.join(',')}`);
  };
  return html`<div>
    ${top}
    <div class="page">
      <div class="card stack-sm">
        <div class="strong">${itemName(item)}</div>
        <div class="small muted">Session ${item.scheduled + 1} of ${item.sessions} · ${duration} min online · ${bookingTitle(booking)}</div>
      </div>
      ${experts.length > 1 && html`<div class="section-title">Choose your expert</div>
        <div class="expert-pick" role="radiogroup" aria-label="Expert">
          ${experts.map((p) => html`<button role="radio" aria-checked=${p.id === pro.id} class=${p.id === pro.id ? 'active' : ''} onClick=${() => { setProId(p.id); setDate(null); setTime(null); setError(null); }}>
            <${Avatar} person=${p} size=${40} /><span><span class="strong">${p.name}</span><span class="small muted">${p.designation}</span></span>
          </button>`)}
        </div>`}
      ${experts.length === 1 && html`<div class="card"><${ProLine} person=${pro} sub=${pro.designation} /></div>`}
      <div class="section-title">Choose a date</div>
      <${DateStrip} start=${now.date} days=${21} selected=${date} onSelect=${(d) => { setDate(d); setTime(null); setError(null); }} statusOf=${statusOf} onlyOpen=${!!cal} />
      ${cal?.status === 'loading' && html`<div class="row small muted" role="status"><span class="spin"></span> Loading the live calendar…</div>`}
      ${cal?.status === 'error' && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>Could not load the live calendar. ${cal.error}</span></div>`}
      ${date && html`<div class="section-title">${fmtDate(date, 'long')}</div>
        ${slots.some((x) => x.available) ? html`<div class="slots">
          ${slots.filter((x) => x.available).map((x) => html`<button class=${`slot ${time === x.time ? 'selected' : ''}`}
            onClick=${() => { setTime(x.time); setError(null); }}>${fmtTime(x.time)}</button>`)}
        </div>` : html`<p class="muted small">No free times on this day. Please choose another date.</p>`}`}
      ${!date && html`<p class="muted small">Pick a date to see ${pro.name.split(' ')[0]}'s free times.</p>`}
      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}
      <div class="sticky-cta">
        <button class="btn primary block" disabled=${!date || !time || busy} onClick=${confirm}>${date && time ? `Confirm ${fmtDate(date, 'short')} · ${fmtTime(time)}` : 'Confirm time'}</button>
      </div>
    </div>
  </div>`;
}

export function Reschedule({ id }) {
  const { db, now, reschedule } = useStore();
  const [date, setDate] = useState(null);
  const [time, setTime] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const s = db.sessions.find((x) => x.id === id);
  // Booked on Cal.com: show the expert's real free times and move the booking there too. A group class with a teacher
  // on Cal.com: the class days Cal.com still offers.
  const cal = useCalSlots(s?.calUid || s?.group ? getPerson(s.proId) : null, now.date, s?.group ? 60 : 21);
  if (!s) return html`<div><${TopBar} title="Reschedule" /><div class="page"><${Empty} title="Appointment not found." /></div></div>`;
  if (s.group) return html`<${MoveClass} s=${s} cal=${cal} />`;
  const pro = getPerson(s.proId);
  const duration = toMin(s.end) - toMin(s.start);
  const lastDay = db.bookings.find((b) => b.id === s.bookingId)?.validUntil; // a package session cannot move past the package's end
  // Availability ignores this session itself, so its current slot can be chosen by others but not kept.
  const ctx = { ...expertCtx(db, now), sessions: db.sessions.filter((x) => x.id !== s.id) };
  const allowed = canReschedule(s, now);
  const slots = !date ? [] : cal ? calTimes(cal, date, duration, ctx.sessions) : daySlots(pro, date, duration, ctx).map((x) => (x.time === s.start && date === s.date ? { ...x, available: false, reason: 'Current time' } : x));

  const done = (out) => {
    if (out.error) { setError(out.error); return; }
    replace(`/appointment/${s.id}/rescheduled`);
  };
  // Cal.com sessions: the server checks the app's rules first and only then moves the booking on Cal.com.
  const confirm = () => {
    setError(null);
    setBusy(true);
    reschedule(s.id, date, time).then((out) => { setBusy(false); done(out); });
  };

  return html`<div>
    <${TopBar} title="Reschedule" />
    <div class="page">
      <div class="card stack-sm">
        <${ProLine} person=${pro} sub=${`${s.title} · ${duration} min`} />
        <div class="small"><span class="muted">Currently:</span> <strong>${fmtDate(s.date, 'long')} · ${fmtTimeRange(s.start, s.end)}</strong></div>
      </div>
      ${!allowed
        ? html`<div class="alert bad small" role="alert"><${Icon} name="clock" size=${18} /><span>${rescheduleClosedText(s)}</span></div>`
        : html`
          <div class="section-title">Choose a new date</div>
          <${DateStrip} start=${now.date} days=${21} selected=${date} onSelect=${(d) => { setDate(d); setTime(null); setError(null); }}
            statusOf=${(d) => (lastDay && d > lastDay ? 'off' : cal ? calDayStatus(cal, d, now.date, duration, ctx.sessions) : dayStatus(pro, d, duration, ctx))} onlyOpen=${!!cal} />
          ${cal?.status === 'loading' && html`<div class="row small muted" role="status"><span class="spin"></span> Loading the live calendar…</div>`}
          ${cal?.status === 'error' && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>Could not load the live calendar. ${cal.error}</span></div>`}
          ${date && html`<div class="section-title">${fmtDate(date, 'long')}</div>
            ${slots.some((x) => x.available) ? html`<div class="slots">
              ${slots.filter((x) => x.available).map((x) => html`<button class=${`slot ${time === x.time ? 'selected' : ''}`}
                onClick=${() => { setTime(x.time); setError(null); }}>${fmtTime(x.time)}</button>`)}
            </div>` : html`<p class="muted small">No free times on this day. Please choose another date.</p>`}`}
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

// A group class (yoga, Garbha Samskar): moved to another day of the same class, at the same time, with the others
// in that day's class (classMoveDays).
function MoveClass({ s, cal }) {
  const { db, now, reschedule } = useStore();
  const [date, setDate] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const pro = getPerson(s.proId);
  const allowed = canReschedule(s, now);
  const m = classMoveDays(db, s, now, cal?.status === 'ready' ? cal.slots : null);
  const confirm = () => {
    setError(null);
    setBusy(true);
    reschedule(s.id, date, m.start).then((out) => { setBusy(false); if (out.error) setError(out.error); else replace(`/appointment/${s.id}/rescheduled`); });
  };
  return html`<div>
    <${TopBar} title="Reschedule" />
    <div class="page">
      <div class="card stack-sm">
        <${ProLine} person=${pro} sub=${s.title} />
        <div class="small"><span class="muted">Currently:</span> <strong>${fmtDate(s.date, 'long')} · ${fmtTimeRange(s.start, s.end)}</strong></div>
      </div>
      ${!allowed ? html`<div class="alert bad small" role="alert"><${Icon} name="clock" size=${18} /><span>${rescheduleClosedText(s)}</span></div>`
        : cal?.status === 'loading' ? html`<div class="row small muted" role="status"><span class="spin"></span> Loading the class days…</div>`
        : html`
          <div class="section-title">Choose another class day</div>
          <p class="small muted">Same time, ${fmtTimeRange(m.start ?? s.start, m.end ?? s.end)}, with the others in that day's class.${m.limit ? ` All your classes must be done by ${fmtDate(m.limit, 'short')}.` : ''}</p>
          ${cal?.status === 'error' && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>Could not load the live calendar. ${cal.error}</span></div>`}
          ${m.dates.length ? html`<div class="slots">
            ${m.dates.map((d) => html`<button class=${`slot ${date === d ? 'selected' : ''}`} aria-pressed=${date === d} onClick=${() => { setDate(d); setError(null); }}>${fmtDate(d, 'weekdayShort')}, ${fmtDate(d, 'short')}</button>`)}
          </div>` : html`<p class="muted small">There is no other class day you can move to${m.limit ? ` before ${fmtDate(m.limit, 'short')}` : ''}. Please call us.</p>`}
          ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}
          <div class="sticky-cta">
            <button class="btn primary block" disabled=${!date || busy} onClick=${confirm}>
              ${busy ? html`<span class="spin"></span> Moving…` : date ? `Move to ${fmtDate(date, 'short')} · ${fmtTime(m.start)}` : 'Choose a class day'}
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
