import { html, render, useState, useEffect, useRef, Icon, navigate, goBack } from './core.js';
import { useStore } from '../store.js';
import { fmtDate, addDays, absMin, monthGrid } from '../lib/dates.js';
import { displayStatus } from '../lib/bookings.js';
import { JOIN_WINDOW_MIN } from '../config.js';
import { currentPosition, addressAt, mapsKey } from '../lib/location.js';
import { withOffer, offerLabel } from '../lib/offers.js';

// A price with today's offer (admin dashboard): the full price crossed out, the offer price and e.g. "20% off".
// target: the expert service id or package type (lib/offers.js). stack: one above the other, for narrow columns.
// per: show the price per day (total ÷ per). shift: a nurse package's day or night.
export function OfferPrice({ target, price, from, stack, per = 1, shift, scope }) {
  const { db, now } = useStore();
  if (price === 0) return 'Free';
  const d = withOffer(db, now.date, target, price, shift, scope);
  const rs = (v) => `₹${Math.round(v / per).toLocaleString('en-IN')}`;
  if (d.offer && stack) return html`<span class="offer-stack"><s class="was">${rs(price)}</s><span>${rs(d.price)}</span><span class="offer-chip">${offerLabel(d.offer)}</span></span>`;
  return d.offer
    ? html`${from ? 'From ' : ''}<s class="was">${rs(price)}</s> ${rs(d.price)} <span class="offer-chip">${offerLabel(d.offer)}</span>`
    : `${from ? 'From ' : ''}${rs(price)}`;
}

const initials = (name) => name.replace(/\./g, '').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

// Circular professional photo with initials fallback. Same file per person on every screen.
// Demo photos for nurses and experts who have no photo yet (or whose photo cannot be loaded).
// A photo uploaded in the admin dashboard always wins. Paths are written out in full so the phone build packs them.
const DEMO_PHOTOS = {
  nurse: ['assets/profiles/nurse-001.jpg', 'assets/profiles/nurse-002.jpg', 'assets/profiles/nurse-003.jpg', 'assets/profiles/nurse-004.jpg',
    'assets/profiles/nurse-005.jpg', 'assets/profiles/nurse-006.jpg', 'assets/profiles/nurse-007.jpg'],
  expert: ['assets/profiles/expert-001.jpg', 'assets/profiles/expert-002.jpg', 'assets/profiles/expert-003.jpg', 'assets/profiles/expert-004.jpg',
    'assets/profiles/expert-006.jpg', 'assets/profiles/expert-007.jpg'],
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

export function TopBar({ title, right, onBack }) { // Back: one page back, Home when there is none (goBack)
  // No title: no bar background, only a floating back button (the page scrolls under it, nothing covers it).
  return html`<header class=${title ? 'topbar' : 'topbar bare'}>
    <button class="icon-btn" aria-label="Back" onClick=${() => (onBack ? onBack() : goBack())}><${Icon} name="chevron-left" size=${24} /></button>
    <h1>${title}</h1>
    ${right}
  </header>`;
}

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
  } else {
    // Web: a new tab (Google Meet refuses to show inside another page). Blocked by the browser: a page with the link.
    const tab = window.open(session.meetUrl, '_blank');
    if (tab) tab.opener = null; else navigate(`/appointment/${session.id}/join`);
  }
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
// "Use my current location": finds the phone's position, opens a map with a pin on that exact spot (the family can move
// the map to put the pin on their door), then fills the address form with what is there. Only the flat number is left.
export function LocateButton({ setForm }) {
  const [state, setState] = useState(null); // null | 'busy' | { ok, text }
  const [spot, setSpot] = useState(null); // the phone's position while the map is open
  const locate = async () => {
    setState('busy');
    try { setSpot(await currentPosition()); setState(null); } catch (e) { setState({ ok: false, text: e.message }); }
  };
  const done = (a) => {
    setSpot(null);
    setForm((f) => ({ ...f, lat: a.lat, lng: a.lng, line1: a.building || f.line1, line2: a.street || f.line2, area: a.area || f.area, pincode: a.pincode || f.pincode, ...(a.city && { city: a.city }) }));
    setState({ ok: true, text: a.area ? 'Address filled from the map. Add your flat or house number and check the details.' : 'Location saved, but we could not read the address there. Please type it.' });
  };
  return html`<div class="stack-sm">
    <button type="button" class="btn secondary block" disabled=${state === 'busy'} onClick=${locate}>
      ${state === 'busy' ? html`<span class="spin dark" aria-hidden="true"></span> Finding your location…` : html`<${Icon} name="locate-fixed" size=${18} /> Use my current location`}
    </button>
    ${state && state !== 'busy' && html`<div class=${`alert small ${state.ok ? 'info' : 'warn'}`} role="status"><${Icon} name=${state.ok ? 'map-pin' : 'triangle-alert'} size=${18} /><span>${state.text}</span></div>`}
    ${spot && html`<${OnTop}><${MapPicker} start=${spot} onDone=${done} onClose=${() => setSpot(null)} /><//>`}
  </div>`;
}

// Shows its children in a layer of their own on <body>, above the app's screens and bottom menu.
function OnTop({ children }) {
  const el = useRef(null);
  if (!el.current) { el.current = document.createElement('div'); document.body.appendChild(el.current); }
  useEffect(() => { render(children, el.current); });
  useEffect(() => () => { render(null, el.current); el.current.remove(); }, []);
  return null;
}

// The map: Google Maps when the server has a key for it (the map families know, with shops and buildings named),
// otherwise Leaflet (vendor/leaflet.js) with OpenStreetMap. Either is loaded only when a map is first opened.
let googleMaps = null;
let googleRefused = false; // Google turned the key down: OpenStreetMap until the app is reloaded
const loadGoogle = (key) => (googleMaps ??= new Promise((ok, no) => {
  window.cradlewellMapsReady = () => ok(window.google.maps);
  const s = document.createElement('script');
  s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&callback=cradlewellMapsReady&loading=async&language=en&region=IN`;
  s.onerror = () => { googleMaps = null; s.remove(); no(new Error('Google Maps did not load')); };
  document.head.appendChild(s);
}));

// Opens a map on el at start; onMoved runs each time it stops moving. google: false always uses OpenStreetMap (free).
// Answers { center(), go(spot), remove() }; the OpenStreetMap map also pin(), line() and fit() (tracking):
//   pin(name, spot, { kind: 'nurse' | 'home', color, label? }): a round pin (label: a name tag beside it); the nurse's is an
//     arrow that turns the way she moves.
//     Same name again: slides there over a second (as on a delivery app); spot null: removed.
//   line(name, spots, { color, dashed }): a route line; same name again: redrawn; spots null: removed.
export async function openMap(el, start, onMoved, onRefused, { google = true } = {}) {
  const key = google && !googleRefused && await mapsKey();
  if (key) {
    try {
      const g = await loadGoogle(key);
      window.gm_authFailure = () => { googleRefused = true; onRefused(); };
      const m = new g.Map(el, { center: start, zoom: 18, disableDefaultUI: true, zoomControl: true, zoomControlOptions: { position: g.ControlPosition.RIGHT_CENTER }, gestureHandling: 'greedy', clickableIcons: false });
      m.addListener('idle', onMoved);
      return {
        center: () => ({ lat: m.getCenter().lat(), lng: m.getCenter().lng() }), go: (p) => { m.setCenter(p); m.setZoom(18); },
        remove: () => { g.event.clearInstanceListeners(m); el.replaceChildren(); },
      };
    } catch { /* no internet to Google: OpenStreetMap below */ }
  }
  const L = await loadLeaflet();
  const m = L.map(el, { zoomControl: false, attributionControl: true }).setView([start.lat, start.lng], 18);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(m);
  L.control.zoom({ position: 'bottomright' }).addTo(m);
  m.on('moveend', onMoved);
  // The family moved or zoomed the map themselves (not our own fit): the map then stops following on its own.
  let fitting = false, touched = false;
  m.on('dragstart', () => { touched = true; });
  m.on('zoomstart', () => { if (!fitting) touched = true; });
  m.on('moveend', () => { fitting = false; });
  const lines = {};
  return {
    center: () => m.getCenter(), go: (p) => m.setView([p.lat, p.lng], 18),
    pin: pins(({ kind, color, label }) => {
      const mk = L.marker([0, 0], { icon: L.divIcon({ className: '', iconSize: [36, 36], iconAnchor: [18, 18], html: `<div class="map-pin" style="background:${color}">${PIN_SVG[kind]}</div>` }), zIndexOffset: kind === 'nurse' ? 1000 : 0, keyboard: false }).addTo(m);
      if (label) mk.bindTooltip(label, { permanent: true, direction: 'right', offset: [20, 0], className: 'map-label' });
      const box = () => mk.getElement()?.firstElementChild;
      return {
        set: (p, angle) => { mk.setLatLng([p.lat, p.lng]); const svg = box()?.firstElementChild; if (svg && kind === 'nurse') svg.style.transform = `rotate(${angle}deg)`; },
        color: (c) => { const b = box(); if (b) b.style.background = c; },
        drop: () => mk.remove(),
      };
    }),
    line(name, ps, { color, dashed } = {}) {
      if (!ps?.length) { lines[name]?.remove(); delete lines[name]; return; }
      const style = { color, weight: dashed ? 5 : 6, opacity: dashed ? 0.55 : 0.9, dashArray: dashed ? '1 10' : null, lineCap: 'round', lineJoin: 'round' };
      if (lines[name]) lines[name].setLatLngs(ps.map((p) => [p.lat, p.lng])).setStyle(style);
      else lines[name] = L.polyline(ps.map((p) => [p.lat, p.lng]), style).addTo(m);
    },
    fit: (ps) => { fitting = true; if (ps.length === 1) m.setView([ps[0].lat, ps[0].lng], 16); else m.fitBounds(ps.map((p) => [p.lat, p.lng]), { padding: [60, 60], maxZoom: 17 }); },
    touched: () => touched,
    remove: () => m.remove(),
  };
}

const PIN_SVG = {
  nurse: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3 19 20 12 16 5 20Z" fill="#fff"/></svg>',
  home: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" fill="#fff"/></svg>',
};

// Pins that slide to a new spot over a second instead of jumping, turned the way they move (marker: makes one).
function pins(marker) {
  const all = {};
  return (name, p, opts) => {
    const d = all[name];
    if (!p) { if (d) { cancelAnimationFrame(d.raf); d.mark.drop(); } delete all[name]; return; }
    if (!d) { all[name] = { mark: marker(opts), at: p, angle: 0, color: opts.color }; all[name].mark.set(p, 0); return; }
    if (opts.color !== d.color) { d.color = opts.color; d.mark.color(opts.color); }
    const from = d.at;
    const dy = p.lat - from.lat; const dx = (p.lng - from.lng) * Math.cos(p.lat * Math.PI / 180);
    if (Math.hypot(dx, dy) > 3e-5) d.angle = Math.atan2(dx, dy) * 180 / Math.PI; // moved over ~3 m: face that way
    cancelAnimationFrame(d.raf);
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 1000);
      d.at = { lat: from.lat + (p.lat - from.lat) * k, lng: from.lng + (p.lng - from.lng) * k };
      d.mark.set(d.at, d.angle);
      if (k < 1) d.raf = requestAnimationFrame(step);
    };
    d.raf = requestAnimationFrame(step);
  };
}

let leaflet = null;
const loadLeaflet = () => (leaflet ??= Promise.all([import('../../vendor/leaflet.js'), import('../../vendor/leaflet-css.js')]).then(([L, css]) => {
  const style = document.createElement('style');
  style.textContent = css.default;
  document.head.appendChild(style);
  return L;
}));

// Full-screen map with a pin fixed in the middle: the family drags the map until the pin is on their home.
// The address under the pin is looked up each time the map stops moving. onDone({ lat, lng, building, street, area, city, pincode }).
function MapPicker({ start, onDone, onClose }) {
  const box = useRef(null);
  const map = useRef(null);
  const [place, setPlace] = useState(null); // null while looking up
  const [error, setError] = useState(null);
  const [refused, setRefused] = useState(false); // Google said no: open the OpenStreetMap map instead
  const at = useRef(start);
  useEffect(() => {
    let alive = true; let timer = null; let asked = 0;
    const lookUp = () => {
      if (!map.current) return;
      const { lat, lng } = map.current.center();
      at.current = { lat: +lat.toFixed(6), lng: +lng.toFixed(6) };
      setPlace(null);
      clearTimeout(timer);
      const n = ++asked;
      timer = setTimeout(async () => { const a = await addressAt(at.current.lat, at.current.lng); if (alive && n === asked) setPlace(a); }, 500);
    };
    openMap(box.current, at.current, lookUp, () => alive && setRefused(true)).then((m) => {
      if (!alive) return m.remove();
      map.current = m;
      lookUp();
    }).catch(() => alive && setError('The map could not load. Check the internet connection, or close this and type the address.'));
    return () => { alive = false; clearTimeout(timer); map.current?.remove(); map.current = null; };
  }, [refused]);
  const recenter = () => map.current?.go(start);
  const text = place && [place.building, place.street, place.area, place.city, place.pincode].filter(Boolean).join(', ');
  return html`<div class="map-pick" role="dialog" aria-label="Choose your location on the map">
    <div class="map-pick-top">
      <button class="icon-btn" aria-label="Close" onClick=${onClose}><${Icon} name="x" /></button>
      <span class="strong">Move the map to put the pin on your home</span>
    </div>
    <div class="map-pick-map">
      <div ref=${box} class="map-pick-canvas"></div>
      <span class="map-pick-pin" aria-hidden="true"><${Icon} name="map-pin" size=${40} stroke=${2} /></span>
      <button class="map-pick-me" aria-label="Back to my location" onClick=${recenter}><${Icon} name="locate-fixed" size=${20} /></button>
    </div>
    <div class="map-pick-sheet stack-sm">
      ${error ? html`<div class="alert warn small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`
        : html`<div class="row" style="gap:10px;align-items:flex-start"><${Icon} name="map-pin" size=${20} />
          <span class="grow small" aria-live="polite">${place ? (text || 'No address found here. You can still use this spot and type the address.') : html`<span class="muted">Finding the address…</span>`}</span></div>`}
      <button class="btn primary block" disabled=${!place && !error} onClick=${() => onDone({ ...at.current, ...(place ?? {}) })}>Confirm this location</button>
    </div>
  </div>`;
}
