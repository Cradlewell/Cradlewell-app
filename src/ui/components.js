import { html, useState, Icon, navigate, goBack } from './core.js';
import { useStore } from '../store.js';
import { fmtDate, addDays, absMin, monthGrid } from '../lib/dates.js';
import { displayStatus } from '../lib/bookings.js';
import { JOIN_WINDOW_MIN } from '../config.js';
import { currentAddress } from '../lib/location.js';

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
function demoPhoto(person) {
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
  // No title: no bar background, only a floating back button (the page scrolls under it, nothing covers it).
  return html`<header class=${title ? 'topbar' : 'topbar bare'}>
    <button class="icon-btn" aria-label="Back" onClick=${() => (onBack ? onBack() : goBack(back))}><${Icon} name="chevron-left" size=${24} /></button>
    <h1>${title}</h1>
    ${right}
  </header>`;
}

// Built-in sample people are fictional; people added in the admin dashboard have sample: false.
const isSample = (person) => person?.sample !== false;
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
  return { state: n >= opens && n < end ? 'open' : 'waiting' };
}

// Opens the meeting inside the app: the phone app shows it full screen (see mobile/App.js),
// the web app on its own page with a Close button.
function openMeeting(session) {
  if (window.ReactNativeWebView) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'open', url: session.meetUrl, back: `/appointment/${session.id}` }));
  } else navigate(`/appointment/${session.id}/join`);
}

export function JoinButton({ session, block = true, note = true }) {
  const { now } = useStore();
  const j = joinState(session, now);
  if (j.state !== 'open' && j.state !== 'waiting') return null;
  // Always just "Join session": it can be tapped once the join window opens.
  const btn = html`<button class=${`btn primary ${block ? 'block' : ''}`} disabled=${j.state !== 'open'} onClick=${() => openMeeting(session)}>
    <${Icon} name="video" /> Join session</button>`;
  if (!note || j.state !== 'open' || session.calUid) return btn;
  return html`<div class="stack-sm">${btn}
    <span class="tiny muted center">Demo test link: opens the Google Meet homepage, not a real meeting.</span>
  </div>`;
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

// Month calendar. statusOf(date) -> css class; selectedDates outlined in the brand colour.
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

// A person's photo, name and role. Not a link: profiles open only from Book an Expert.
export function ProLine({ person, sub }) {
  return html`<div class="row">
    <${Avatar} person=${person} size=${48} />
    <div class="grow">
      <div class="strong">${person.name}</div>
      <div class="muted small">${sub ?? person.designation}</div>
    </div>
  </div>`;
}


// "Use my current location" for an address form. Fills street, area and pincode with what it finds
// (the flat / house number is always typed), and saves the exact spot (lat, lng) for the nurse.
export function LocateButton({ setForm }) {
  const [state, setState] = useState(null); // null | 'busy' | { ok, text }
  const locate = async () => {
    setState('busy');
    try {
      const a = await currentAddress();
      setForm((f) => ({ ...f, lat: a.lat, lng: a.lng, line2: a.street || f.line2, area: a.area || f.area, pincode: a.pincode || f.pincode }));
      setState({ ok: true, text: a.area ? 'Location found. Add your flat or house number and check the details.' : 'Location saved, but we could not read the address. Please type it.' });
    } catch (e) {
      setState({ ok: false, text: e.message });
    }
  };
  return html`<div class="stack-sm">
    <button type="button" class="btn secondary block" disabled=${state === 'busy'} onClick=${locate}>
      ${state === 'busy' ? html`<span class="spin dark" aria-hidden="true"></span> Finding your location…` : html`<${Icon} name="locate-fixed" size=${18} /> Use my current location`}
    </button>
    ${state && state !== 'busy' && html`<div class=${`alert small ${state.ok ? 'info' : 'warn'}`} role="status"><${Icon} name=${state.ok ? 'map-pin' : 'triangle-alert'} size=${18} /><span>${state.text}</span></div>`}
  </div>`;
}
