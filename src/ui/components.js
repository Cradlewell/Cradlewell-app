import { html, useState, Icon, navigate, goBack } from './core.js';
import { useStore } from '../store.js';
import { getPerson } from '../lib/catalog.js';
import { fmtTime, fmtTimeRange, fmtDate, addDays, absMin, monthGrid, fromMin } from '../lib/dates.js';
import { displayStatus } from '../lib/bookings.js';
import { JOIN_WINDOW_MIN } from '../config.js';

const initials = (name) => name.replace(/\./g, '').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

// Circular professional photo with initials fallback. Same file per person on every screen.
// Demo photos for nurses and experts who have no photo yet (or whose photo cannot be loaded).
// A photo uploaded in the admin dashboard always wins. Paths are written out in full so the phone build packs them.
const DEMO_PHOTOS = {
  nurse: ['assets/profiles/nurse-001.jpg', 'assets/profiles/nurse-002.jpg', 'assets/profiles/nurse-003.jpg', 'assets/profiles/nurse-004.jpg',
    'assets/profiles/nurse-005.jpg', 'assets/profiles/nurse-006.jpg', 'assets/profiles/nurse-007.jpg'],
  expert: ['assets/profiles/expert-001.jpg', 'assets/profiles/expert-002.jpg', 'assets/profiles/expert-003.jpg', 'assets/profiles/expert-004.jpg',
    'assets/profiles/expert-005.jpg', 'assets/profiles/expert-006.jpg', 'assets/profiles/expert-007.jpg', 'assets/profiles/expert-008.jpg',
    'assets/profiles/expert-009.jpg'],
};
// Same demo photo for the same person every time (picked from their id). Customers and removed people get initials.
export function demoPhoto(person) {
  if (!person?.id || person.removed || !['nurse', 'consultant', 'coordinator'].includes(person.role)) return null;
  const pool = person.role === 'nurse' ? DEMO_PHOTOS.nurse : DEMO_PHOTOS.expert;
  // A sample person whose own photo is one of these never gets someone else's face: initials instead.
  if ([...DEMO_PHOTOS.nurse, ...DEMO_PHOTOS.expert].some((x) => person.photo?.endsWith(x))) return null;
  const n = [...person.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return pool[n % pool.length];
}

export function Avatar({ person, size = 48, onClick, name }) {
  const [failed, setFailed] = useState(0); // 0: own photo, 1: own photo failed (use demo), 2: demo failed too (initials)
  const label = person?.name ?? name ?? '';
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px`;
  const src = [person?.photo && !failed ? person.photo : null, failed < 2 ? demoPhoto(person) : null].find(Boolean);
  const inner = src
    ? html`<img src=${src} alt="" loading="lazy" onError=${() => setFailed(src === person?.photo ? 1 : 2)} />`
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

// Built-in sample people are fictional; people added in the admin dashboard have sample: false.
export const isSample = (person) => person?.sample !== false;
export const SampleTag = ({ person }) => (isSample(person) ? html`<span class="demo-tag" title="Fictional demonstration profile">Sample profile</span>` : null);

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

export function JoinButton({ session, block = true, note = true }) {
  const { now } = useStore();
  const j = joinState(session, now);
  if (j.state === 'open') {
    const link = html`<a class=${`btn primary ${block ? 'block' : ''}`} href=${session.meetUrl} target="_blank" rel="noopener noreferrer"><${Icon} name="video" /> Join session</a>`;
    if (!note) return link;
    return html`<div class="stack-sm">${link}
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

export function AppointmentCard({ session, note }) {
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
    ${note && html`<div class="moved-note"><${Icon} name="calendar" size=${15} />${note}</div>`}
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
          : j.state === 'open'
            ? html`<div class="btn-pair"><${JoinButton} session=${session} note=${false} /><button class="btn secondary" onClick=${details}>View details</button></div>
                <span class="tiny muted center">Demo test link: opens the Google Meet homepage, not a real meeting.</span>`
            : html`<button class="btn secondary block" onClick=${details}>View details</button>`}
  </article>`;
}

export function Steps({ steps, current }) {
  return html`<ol class="steps" aria-label=${`Step ${current + 1} of ${steps.length}`}>
    ${steps.map((s, i) => html`<li class=${i <= current ? 'done' : ''} aria-current=${i === current ? 'step' : undefined}><span class="bar"></span><span class="lbl">${s}</span></li>`)}
  </ol>`;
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

