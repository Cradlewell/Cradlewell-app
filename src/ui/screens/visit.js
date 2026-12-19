// Visit Details: one home nursing visit (one shift). Opened from Home > Nurse visits and from the nursing package card
// in My Bookings. The top follows the visit: confirmed, the nurse on the way (live map, arrival time, from 3 hours before
// the shift), with you after check-in, completed. Call (her own number) and chat with the nurse need the server.
// The check-in / check-out PINs are on Home (Nurse visits).
import { html, Icon, navigate, useState, useEffect } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty } from '../components.js';
import { getPerson } from '../../lib/catalog.js';
import { careSummary } from '../../lib/bookings.js';
import { fmtDate, fmtTime, fmtTimeRange, toMin, fromMin, addDays, absMin } from '../../lib/dates.js';
import { NURSING_INCLUDES } from '../../config.js';
import { canTrack, useTrip, TripMap, homePlace } from './track.js';
import { telLink } from './chat.js';
import { chatContact } from '../../lib/sync.js';
import { TRACK_BEFORE_MIN } from '../../lib/tracking.js';
import { backupFor } from '../../lib/cover.js';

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
  const { db, now, apiBase, toast } = useStore();
  const s = db.sessions.find((x) => x.id === id && x.mode === 'home');
  const trackable = !!s && canTrack(db, s, now);
  const { info } = useTrip(s, trackable);
  const [contact, setContact] = useState(null); // { phone, unread } from the server: the nurse's own number
  useEffect(() => {
    if (!s?.proId || apiBase == null || s.status === 'cancelled') return;
    chatContact(apiBase, { customer: db.customer.id, nurse: s.proId }).then(setContact, () => {});
  }, [s?.proId, apiBase]);
  const top = html`<${TopBar} title="Visit Details" />`;
  if (!s) return html`<div>${top}<div class="page"><${Empty} title="Visit not found." /></div></div>`;

  const planId = rootPlanId(db, s);
  const plan = db.bookings.find((b) => b.id === planId);
  const sum = plan ? careSummary(db, plan, now) : null;
  const nurse = getPerson(s.proId);
  const name = nurse?.name ?? 'Your nurse';
  const night = isNight(s);
  const phase = visitPhase(s, now);
  const when = visitWhen(s, now);
  const lower = when.charAt(0).toLowerCase() + when.slice(1);
  const shiftNo = sum ? sum.dates.indexOf(s.date) + 1 : 0;
  const onLeave = !s.coverFor && (db.nurseLeaves ?? []).some((l) => l.nurseId === s.proId && s.date >= l.from && s.date <= l.to);
  const v = (db.visitPins ?? []).find((x) => x.bookingId === s.bookingId && x.date === s.date);
  const checkedIn = info?.checkedInAt ?? v?.checkedInAt?.slice(11, 16) ?? null;
  const arrived = info?.arrivedAt ?? v?.arrivedAt?.slice(11, 16) ?? null; // reached the home (from her live position)

  // The top of the screen: a status line, a big title and one line under it.
  const trip = info?.open ? info.trip ?? {} : null;
  const mins = trip?.sec != null ? Math.max(1, Math.round(trip.sec / 60)) : null;
  const eta = mins ? fmtTime(fromMin((toMin(now.time) + mins) % 1440)) : null;
  const away = trip?.leftM != null ? `${(trip.leftM / 1000).toFixed(1)} km away` : null;
  let head;
  if (phase === 'cancelled') head = ['bad', 'Cancelled', visitTitle(s, now), fmtTimeRange(s.start, s.end)];
  else if (onLeave) head = ['warn', 'Arranging a backup nurse', visitTitle(s, now), `${name} is away this day. We'll confirm a backup nurse soon.`];
  else if (v?.checkedOutAt || phase === 'done') head = ['grey', 'Completed', 'Visit completed', fmtTimeRange(s.start, s.end)];
  else if (checkedIn) head = ['ok', 'Visit in progress', `${name} is with you`, `Checked in at ${fmtTime(checkedIn)} · until ${fmtTime(s.end)}`];
  else if (arrived) head = ['ok', 'Nurse has reached', 'At your door', `${name} reached your home at ${fmtTime(arrived)}`];
  else if (trip && trip.status === 'reached') head = ['ok', 'Nurse has reached', 'At your door', `${name} has reached your home`];
  else if (trip && trip.status === 'arriving') head = ['ok', 'Nurse is arriving', mins > 1 ? `Arriving in ${mins} min` : 'Arriving now', [eta && `Expected arrival · ${eta}`, away].filter(Boolean).join(' · ')];
  else if (trip && trip.status === 'on_the_way') {
    head = trip.offRoute ? ['warn', 'Nurse is on the way', 'Took a different road', 'Finding a new route…']
      : ['ok', 'Nurse is on the way', mins ? `Arriving in ${mins} min` : `${name} is on the way`, [eta && `Expected arrival · ${eta}`, away].filter(Boolean).join(' · ')];
  } else if (phase === 'live') head = ['ok', 'Visit in progress', 'Visit in progress', `Until ${fmtTime(s.end)}`];
  else head = ['ok', 'Confirmed', visitTitle(s, now), `Expected arrival · ${fmtTime(s.start)}`];
  const opensAt = fmtTime(fromMin((toMin(s.start) - TRACK_BEFORE_MIN + 1440) % 1440));

  const tel = telLink(contact?.phone);
  const canChat = apiBase != null && !!contact;
  const rows = [
    ['Date', `${when === 'Today' || when === 'Tonight' ? 'Today' : when === 'Tomorrow' || when === 'Tomorrow night' ? 'Tomorrow' : fmtDate(s.date, 'weekdayShort')}, ${fmtDate(s.date, 'short')}`],
    ['Shift', `${night ? 'Night' : 'Day'} care · ${shiftHours(s)} hours`],
    ['Timing', fmtTimeRange(s.start, s.end)],
    shiftNo > 0 && ['Visit', `${shiftNo} of ${sum.dates.length}`],
  ].filter(Boolean);

  return html`<div>
    ${top}
    <div class="page">
      <section class="vd-head" aria-live="polite">
        <span class=${`vd-status ${head[0]}`}><span class="vd-dot"></span>${head[1]}</span>
        <h2 class="vd-title">${head[2]}</h2>
        ${head[3] && html`<p class="vd-sub">${head[3]}</p>`}
        ${trip?.rerouted && html`<p class="small route-new">Route updated · new arrival time ${mins} min</p>`}
        ${!trip && !checkedIn && !arrived && phase === 'upcoming' && !onLeave && html`<p class="tiny muted">Live tracking starts at ${opensAt}.</p>`}
      </section>

      ${trip && html`<div class="vd-map"><${TripMap} info=${info} name=${name} place=${homePlace(db, s)} /></div>`}

      <section class="card vd-nurse">
        <${Avatar} person=${nurse} size=${56} />
        <div class="grow" style="display:flex;flex-direction:column;gap:2px;min-width:0">
          <span class="strong" style="font-size:17px">${name}</span>
          <span class=${`vd-role ${backupFor(db, s) ? 'backup' : ''}`}>${backupFor(db, s) ? 'Backup nurse' : 'Primary nurse'}</span>
        </div>
        ${phase !== 'cancelled' && (tel ? html`<a class="vd-round" href=${tel} aria-label=${`Call ${name}`}><${Icon} name="phone" size=${20} /></a>`
          : html`<button class="vd-round" aria-label=${`Call ${name}`} onClick=${() => toast(apiBase == null ? 'Calling works when you are online.' : `${name}'s phone number isn't added yet. Please use chat for now.`)}><${Icon} name="phone" size=${20} /></button>`)}
        ${canChat && html`<button class="vd-round" aria-label=${`Chat with ${name}${contact.unread ? `, ${contact.unread} new` : ''}`} onClick=${() => navigate(`/chat/${encodeURIComponent(s.proId)}`)}>
          <${Icon} name="message-circle" size=${20} />${contact.unread > 0 && html`<span class="vd-badge">${contact.unread}</span>`}</button>`}
      </section>

      <section class="stack-sm">
        <h2 class="section-title">Shift details</h2>
        <div class="card vd-rows">
          ${rows.map(([k, val]) => html`<div class="vd-row"><span class="muted">${k}</span><span class="strong">${val}</span></div>`)}        </div>
      </section>

      <details class="card included">
        <summary><span class="strong">What's included in ${lower === 'tonight' ? "tonight's care" : 'this visit'}?</span><${Icon} name="chevron-right" size=${18} /></summary>
        <ul>${NURSING_INCLUDES[night ? 'night' : 'day'].map((x) => html`<li>${x}</li>`)}</ul>
      </details>
    </div>
  </div>`;
}
