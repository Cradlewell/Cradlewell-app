import { html, useState, Icon, navigate, goBack } from './core.js';
import { useStore } from '../store.js';
import { getPerson, getNursingPackage } from '../lib/catalog.js';
import { fmtTime, fmtTimeRange, fmtDate, fmtRange, addDays, absMin, monthGrid, fromMin } from '../lib/dates.js';
import { displayStatus } from '../lib/bookings.js';
import { JOIN_WINDOW_MIN } from '../config.js';

const initials = (name) => name.replace(/\./g, '').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

// Circular professional photo with initials fallback. Same file per person on every screen.
export function Avatar({ person, size = 48, onClick, name }) {
  const [failed, setFailed] = useState(false);
  const label = person?.name ?? name ?? '';
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px`;
  const inner = person?.photo && !failed
    ? html`<img src=${person.photo} alt="" loading="lazy" onError=${() => setFailed(true)} />`
    : html`<span aria-hidden="true">${initials(label)}</span>`;
  if (onClick) return html`<button class="avatar" style=${style} onClick=${onClick} aria-label=${`View ${label}'s profile`}>${inner}</button>`;
  return html`<div class="avatar" style=${style} role="img" aria-label=${label}>${inner}</div>`;
}

export function TopBar({ title, back = '/home', right, onBack }) {
  return html`<header class="topbar">
    <button class="icon-btn" aria-label="Back" onClick=${() => (onBack ? onBack() : goBack(back))}><${Icon} name="chevron-left" size=${24} /></button>
    <h1>${title}</h1>
    ${right}
  </header>`;
}

export const SampleTag = () => html`<span class="demo-tag" title="Fictional demonstration profile">Sample profile</span>`;

export function StatusChip({ status }) {
  const map = {
    confirmed: ['ok', 'Confirmed'], completed: ['grey', 'Completed'], cancelled: ['bad', 'Cancelled'],
    reserved: ['warn', 'Reserved'], paid: ['ok', 'Paid'], refunded: ['grey', 'Refunded'], not_required: ['grey', 'Free'],
    received: ['lav', 'Received'], in_progress: ['lav', 'In progress'],
  };
  const [cls, label] = map[status] ?? ['grey', status];
  return html`<span class=${`chip ${cls}`}>${label}</span>`;
}

// Join button state for an online appointment.
export function joinState(session, now) {
  const st = displayStatus(session, now);
  if (st !== 'confirmed' || session.mode !== 'online') return { state: st };
  const start = absMin(session.date, session.start);
  const end = absMin(session.date, session.end);
  const n = absMin(now.date, now.time);
  const opens = start - JOIN_WINDOW_MIN;
  if (n >= opens && n < end) return { state: 'open' };
  const openTime = fmtTime(fromMin(opens));
  return { state: 'waiting', openTime, sameDay: session.date === now.date };
}

export function JoinButton({ session, block = true }) {
  const { now } = useStore();
  const j = joinState(session, now);
  if (j.state === 'open') {
    return html`<div class="stack-sm">
      <a class=${`btn primary ${block ? 'block' : ''}`} href=${session.meetUrl} target="_blank" rel="noopener noreferrer"><${Icon} name="video" /> Join session</a>
      <span class="tiny muted center">Demo test link: opens the Google Meet homepage, not a real meeting.</span>
    </div>`;
  }
  if (j.state === 'waiting') {
    return html`<button class=${`btn ${block ? 'block' : ''}`} disabled>
      <${Icon} name="clock" /> ${j.sameDay ? `Join at ${j.openTime}` : `Join on ${fmtDate(session.date, 'short')} at ${j.openTime}`}
    </button>`;
  }
  return null;
}

export function AppointmentCard({ session }) {
  const { now } = useStore();
  const pro = getPerson(session.proId);
  const status = displayStatus(session, now);
  const openPro = () => navigate(`/pro/${pro.id}`);
  const details = () => navigate(`/appointment/${session.id}`);
  const isHome = session.mode === 'home';
  const j = joinState(session, now);
  return html`<article class="card appt">
    <div class="row between">
      <span class="time">${fmtTimeRange(session.start, session.end)}</span>
      <${StatusChip} status=${status} />
    </div>
    <div class="who">
      <${Avatar} person=${pro} size=${52} onClick=${openPro} />
      <div class="grow">
        <div class="svc">${session.title}${session.of > 1 && !isHome ? html` <span class="muted small">· ${session.seq} of ${session.of}</span>` : ''}</div>
        <button class="name-link" onClick=${openPro}>${pro.name}</button><span class="muted"> — ${pro.designation}</span>
        <div class="meta" style="margin-top:4px">
          <${Icon} name=${isHome ? 'house' : 'video'} size=${15} />${isHome ? 'Home nursing visit' : 'Online · Google Meet'}
        </div>
      </div>
    </div>
    ${isHome
      ? html`<button class="btn secondary block" onClick=${openPro}>View Nurse Details</button>`
      : status === 'cancelled'
        ? html`<button class="btn soft block" onClick=${details}>Cancelled · View details</button>`
        : status === 'completed'
          ? html`<button class="btn soft block" onClick=${details}>Completed · View details</button>`
          : j.state === 'open' || j.sameDay
            ? html`<${JoinButton} session=${session} />`
            : html`<button class="btn secondary block" onClick=${details}>View details</button>`}
  </article>`;
}

// One card per nursing service day, for an active nursing package.
export function NursingShiftCard({ session, booking }) {
  const { now } = useStore();
  const nurse = getPerson(session.proId);
  const pkg = getNursingPackage(booking.packageId);
  const status = displayStatus(session, now);
  const openNurse = () => navigate(`/pro/${nurse.id}`);
  return html`<article class="card appt">
    <div class="row between">
      <span class="time">${fmtTimeRange(session.start, session.end)}</span>
      <${StatusChip} status=${status} />
    </div>
    <div class="who">
      <${Avatar} person=${nurse} size=${52} onClick=${openNurse} />
      <div class="grow">
        <div class="svc">${session.title}</div>
        <button class="name-link" onClick=${openNurse}>${nurse.name}</button><span class="muted"> — Newborn Nurse</span>
        <div class="meta" style="margin-top:4px"><${Icon} name="calendar" size=${15} />${pkg.name} · ${fmtRange(booking.start, booking.end)} · Day ${session.seq} of ${session.of}</div>
      </div>
    </div>
    <button class="btn secondary block" onClick=${openNurse}>View Nurse Details</button>
  </article>`;
}

export function Empty({ icon = 'calendar', title, body, children }) {
  return html`<div class="card empty">
    <div class="ic"><${Icon} name=${icon} size=${26} /></div>
    <div class="strong">${title}</div>
    ${body && html`<div class="muted">${body}</div>`}
    ${children}
  </div>`;
}

export const Progress = ({ value, total }) =>
  html`<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax=${total} aria-valuenow=${value}><i style=${`width:${total ? (value / total) * 100 : 0}%`}></i></div>`;

export function Pills({ items }) {
  return html`<div class="pill-list">${items.map((x) => html`<span>${x}</span>`)}</div>`;
}

// Horizontal date selector. statusOf(date) -> 'available' | 'full' | 'leave' | 'off' | 'past'
export function DateStrip({ start, days = 14, selected, onSelect, statusOf }) {
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  const label = { available: '', full: 'Full', leave: 'Leave', off: 'Off', past: '' };
  return html`<div class="hscroll" role="listbox" aria-label="Choose a date">
    ${dates.map((d) => {
      const st = statusOf(d);
      const disabled = st !== 'available';
      return html`<button class=${`datechip ${selected === d ? 'selected' : ''}`} disabled=${disabled} role="option" aria-selected=${selected === d}
        onClick=${() => onSelect(d)} aria-label=${`${fmtDate(d, 'long')}${disabled ? ` (${label[st] || 'unavailable'})` : ''}`}>
        <span class="wd">${fmtDate(d, 'weekdayShort')}</span>
        <span class="dd">${Number(d.slice(8))}</span>
        <span class="st">${label[st]}</span>
      </button>`;
    })}
  </div>`;
}

// Month calendar. statusOf(date) -> css class; selectedDates outlined in purple.
export function MonthCalendar({ initialMonth, statusOf, selectedDates = [], onPick, legend }) {
  const [ym, setYm] = useState(initialMonth); // 'YYYY-MM'
  const [y, m] = ym.split('-').map(Number);
  const shift = (k) => { const d = new Date(Date.UTC(y, m - 1 + k, 1)); setYm(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`); };
  const weeks = monthGrid(y, m);
  return html`<div class="cal">
    <div class="cal-head">
      <button class="icon-btn" aria-label="Previous month" onClick=${() => shift(-1)}><${Icon} name="chevron-left" /></button>
      <span class="strong">${fmtDate(`${ym}-01`, 'monthYear')}</span>
      <button class="icon-btn" aria-label="Next month" onClick=${() => shift(1)}><${Icon} name="chevron-right" /></button>
    </div>
    <div class="cal-grid">
      ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => html`<div class="wd">${d}</div>`)}
      ${weeks.flat().map((d) => {
        if (!d) return html`<div></div>`;
        const st = statusOf(d);
        const cls = `cal-day ${st} ${selectedDates.includes(d) ? 'sel' : ''}`;
        const n = Number(d.slice(8));
        return onPick && st === 'available'
          ? html`<button class=${cls} onClick=${() => onPick(d)} aria-label=${fmtDate(d, 'long')}>${n}</button>`
          : html`<div class=${cls} aria-label=${`${fmtDate(d, 'long')}: ${st}`}>${n}</div>`;
      })}
    </div>
    ${legend && html`<div class="legend">${legend.map(([cls, label, style]) => html`<span><i class=${`cal-day ${cls}`} style=${style || ''}></i>${label}</span>`)}</div>`}
  </div>`;
}

export const nurseLegend = [
  ['available', 'Available'], ['booked', 'Booked'], ['off', 'Weekly off / unavailable'], ['reserved', 'Temporarily reserved'],
  ['', 'Your selected dates', 'border:2px solid var(--primary);background:#fff'],
];

export function ProLine({ person, sub }) {
  return html`<div class="row">
    <${Avatar} person=${person} size=${48} onClick=${() => navigate(`/pro/${person.id}`)} />
    <div class="grow">
      <div class="strong">${person.name}</div>
      <div class="muted small">${sub ?? person.designation}</div>
    </div>
  </div>`;
}

