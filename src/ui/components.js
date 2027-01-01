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

// Circular photo: the person's own photo (uploaded in the admin dashboard), else their initials. Never someone else's
// face: a new nurse or expert without a photo shows initials until one is uploaded.
export function Avatar({ person, size = 48, onClick, name }) {
  const photo = person?.photo || null;
  const [failed, setFailed] = useState(null); // the photo that could not be loaded; a new photo is tried again
  const label = person?.name ?? name ?? '';
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px`;
  const src = photo && photo !== failed ? photo : null;
  const inner = src
    ? html`<img src=${src} alt="" loading="lazy" onError=${() => setFailed(src)} />`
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

// The link the Join button opens: the session's Join link on the experts dashboard when there is one (the family
// types their email there, which marks them present, then it opens the meeting), else the meeting link itself.
export const joinLink = (session) => session.joinUrl || session.meetUrl;

// Opens the meeting inside the app: the phone app shows it full screen (see mobile/App.js),
// the web app on its own page with a Close button.
function openMeeting(session) {
  if (!joinLink(session)) { navigate(`/appointment/${session.id}/join`); return; } // no link here (Hashboard emails it): that page says so
  if (window.ReactNativeWebView) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'open', url: joinLink(session), back: `/appointment/${session.id}` }));
  } else {
    // Web: a new tab (Google Meet refuses to show inside another page). Blocked by the browser: a page with the link.
    const tab = window.open(joinLink(session), '_blank');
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

// Horizontal date selector. statusOf(date) -> 'available' | 'full' | 'leave' | 'off' | 'past' | 'loading' | 'unknown'
// Only the days with a free time are shown (plus the days still loading): a day the expert is booked, off or on leave
// is left out, not shown greyed.
export function DateStrip({ start, days = 14, selected, onSelect, statusOf }) {
  const all = Array.from({ length: days }, (_, i) => addDays(start, i)).map((d) => [d, statusOf(d)]);
  const dates = all.filter(([, st]) => st === 'available' || st === 'loading');
  // loading: an expert's live calendar is still coming; unknown: it could not be loaded.
  const label = { available: '', full: 'Full', leave: 'Leave', off: 'Off', past: '', loading: '…', unknown: '' };
  const said = { ...label, loading: 'loading', unknown: 'times not loaded' };
  if (!dates.length && !all.some(([, st]) => st === 'unknown')) return html`<p class="muted small">No free times in the next ${Math.round(days / 7)} weeks.</p>`;
  return html`<div class="hscroll" role="listbox" aria-label="Choose a date">
    ${dates.map(([d, st]) => {
      const disabled = st !== 'available';
      return html`<button class=${`datechip ${selected === d ? 'selected' : ''}`} disabled=${disabled} role="option" aria-selected=${selected === d}
        onClick=${() => onSelect(d)} aria-label=${`${fmtDate(d, 'long')}${disabled ? ` (${said[st] || 'unavailable'})` : ''}`}>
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
    // The flat / house number the family typed is kept: only an empty one gets the building Google knows there.
    setForm((f) => ({ ...f, lat: a.lat, lng: a.lng, line1: f.line1?.trim() ? f.line1 : a.building || '', line2: a.street || f.line2, area: a.area || f.area, pincode: a.pincode || f.pincode, ...(a.city && { city: a.city }) }));
    setState({ ok: true, text: a.area ? 'Address filled from the map. Add your flat or house number and check the details.' : 'Location saved, but we could not read the address there. Please type it.' });
  };
  return html`<div class="stack-sm">
    <button type="button" class="btn secondary block" disabled=${state === 'busy'} onClick=${locate}>
      ${state === 'busy' ? html`<span class="spin dark" aria-hidden="true"></span> Finding your exact location…` : html`<${Icon} name="locate-fixed" size=${18} /> Use my current location`}
    </button>
    ${state && state !== 'busy' && html`<div class=${`alert small ${state.ok ? 'info' : 'warn'}`} role="status"><${Icon} name=${state.ok ? 'map-pin' : 'triangle-alert'} size=${18} /><span>${state.text}</span></div>`}
    ${spot && html`<${OnTop}><${MapPicker} start=${spot} onDone=${done} onClose=${() => setSpot(null)} /><//>`}
  </div>`;
}

// The app's own "Are you sure?" box, used instead of the browser's confirm(): that one is titled with the web address
// ("admin.cradlewell.com says"), or the phone app's hidden one. Answers true (yes) or false (no, the backdrop, Esc).
export function ask(text, { yes = 'OK', no = 'Cancel', danger = false } = {}) {
  return new Promise((done) => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const esc = (e) => { if (e.key === 'Escape') close(false); };
    const close = (v) => { removeEventListener('keydown', esc); render(null, el); el.remove(); done(v); };
    addEventListener('keydown', esc);
    render(html`<div class="ack-back ask-back" onClick=${(e) => e.target === e.currentTarget && close(false)}>
      <div class="ask-box" role="alertdialog" aria-modal="true" aria-labelledby="ask-t">
        <p id="ask-t">${text}</p>
        <div class="ask-btns">
          <button class="btn" onClick=${() => close(false)}>${no}</button>
          <button class=${`btn ${danger ? 'danger-solid' : 'primary'}`} onClick=${() => close(true)}>${yes}</button>
        </div>
      </div>
    </div>`, el);
    el.querySelector('.ask-btns .btn:last-child')?.focus();
  });
}

// Shows its children in a layer of their own on <body>, above the app's screens and bottom menu.
function OnTop({ children }) {
  const el = useRef(null);
  if (!el.current) { el.current = document.createElement('div'); document.body.appendChild(el.current); }
  useEffect(() => { render(children, el.current); });
  useEffect(() => () => { render(null, el.current); el.current.remove(); }, []);
  return null;
}

// The map: Google Maps whenever the server has a key for it (always on the live server). When Google does not load or
// refuses the key, the screen says the map could not load: never another map. Only without any key (the offline demo
// and tests on a PC) is it Leaflet (vendor/leaflet.js) with OpenStreetMap. Either is loaded only when a map is first opened.
let googleMaps = null;
let googleRefused = false; // Google turned the key down: no map until the app is reloaded
const NO_GOOGLE = 'Google Maps did not load';
const loadGoogle = (key) => (googleMaps ??= new Promise((ok, no) => {
  window.cradlewellMapsReady = () => ok(window.google.maps);
  const s = document.createElement('script');
  s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&callback=cradlewellMapsReady&loading=async&language=en&region=IN`;
  s.onerror = () => { googleMaps = null; s.remove(); no(new Error('Google Maps did not load')); };
  document.head.appendChild(s);
}));

// The tracking map (Track nurse, Visit Details): Google Maps, the same map reused for as long as the app is open, so
// opening tracking again does not load (and pay for) a new map: Google counts each new map, not what moves on it. The
// pins, tags and route are our own drawings on it (no Google lookups: the route comes from our server, the address from
// the booking). Without a Google key: OpenStreetMap (offline demo only). Same answer as openMap below.
let shared = null; // { div, m, g }: the one Google tracking map
export async function openTrackMap(el, start, onRefused) {
  const key = await mapsKey();
  if (key) {
    if (googleRefused) throw new Error(NO_GOOGLE);
    const g = await loadGoogle(key);
    window.gm_authFailure = () => { googleRefused = true; shared?.div.remove(); shared = null; onRefused(); };
    if (!shared) {
      const div = document.createElement('div');
      div.className = 'gm-canvas';
      el.appendChild(div);
      const m = new g.Map(div, { center: start, zoom: 16, disableDefaultUI: true, gestureHandling: 'greedy', clickableIcons: false, keyboardShortcuts: false });
      shared = { div, m, g };
    } else { el.appendChild(shared.div); shared.m.setCenter(start); }
    return googleTracking(shared);
  }
  return openMap(el, start, () => {}, () => {});
}

// pin(), line(), fit(), touched(), follow() and remove() on the shared Google map; remove() keeps the map for next time.
function googleTracking({ div, m, g }) {
  class Mark extends g.OverlayView { // our own HTML on the map (same look as on OpenStreetMap)
    constructor(inner, z) { super(); this.el = document.createElement('div'); this.el.className = 'gm-mark'; this.el.style.zIndex = z; this.el.innerHTML = inner; this.at = null; this.setMap(m); }
    onAdd() { this.getPanes().overlayMouseTarget.appendChild(this.el); }
    draw() { const p = this.at && this.getProjection()?.fromLatLngToDivPixel(new g.LatLng(this.at.lat, this.at.lng)); if (p) { this.el.style.left = `${p.x}px`; this.el.style.top = `${p.y}px`; } }
    onRemove() { this.el.remove(); }
  }
  let fitting = false, touched = false;
  const ls = [m.addListener('dragstart', () => { touched = true; }), m.addListener('zoom_changed', () => { if (!fitting) touched = true; }), m.addListener('idle', () => { fitting = false; })];
  const marks = [], lines = {};
  return {
    center: () => ({ lat: m.getCenter().lat(), lng: m.getCenter().lng() }), go: (p) => { m.setCenter(p); m.setZoom(18); },
    pin: pins(({ kind, color, label }) => {
      const ride = kind === 'nurse';
      const mk = new Mark(ride ? RIDE_HTML : `<div class="map-pin" style="background:${color}">${PIN_SVG[kind]}</div>`, ride ? 2 : 1);
      marks.push(mk);
      const tag = document.createElement('div');
      tag.className = `gm-tag ${ride ? 'map-eta' : 'map-home'}`;
      const setLabel = (t) => { tag.innerHTML = t ?? ''; if (t) mk.el.appendChild(tag); else tag.remove(); };
      setLabel(label);
      return {
        set: (p) => { mk.at = p; mk.draw(); },
        crawl: (on, dx) => crawl(mk.el.querySelector('.map-ride'), on, dx),
        color: (c) => { const b = mk.el.firstElementChild; if (b && !ride) b.style.background = c; },
        label: setLabel,
        drop: () => mk.setMap(null),
      };
    }),
    line(name, ps, { color, dashed } = {}) {
      if (!ps?.length) { lines[name]?.setMap(null); delete lines[name]; return; }
      const style = dashed ? { strokeOpacity: 0, icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.6, strokeColor: color, scale: 3 }, offset: '0', repeat: '12px' }] }
        : { strokeColor: color, strokeOpacity: 0.9, strokeWeight: 6, icons: [] };
      if (lines[name]) { lines[name].setPath(ps); lines[name].setOptions(style); } else lines[name] = new g.Polyline({ path: ps, map: m, clickable: false, ...style });
    },
    fit: (ps) => {
      fitting = true;
      if (ps.length === 1) { m.setCenter(ps[0]); m.setZoom(16); return; }
      const b = new g.LatLngBounds(); ps.forEach((p) => b.extend(p));
      m.fitBounds(b, { top: 70, left: 100, right: 100, bottom: 40 }); // room for the tags above the pins
      g.event.addListenerOnce(m, 'idle', () => { if (m.getZoom() > 17) { fitting = true; m.setZoom(17); } });
    },
    touched: () => touched,
    follow: () => { touched = false; },
    remove: () => { ls.forEach((l) => l.remove()); marks.forEach((mk) => mk.setMap(null)); Object.values(lines).forEach((l) => l.setMap(null)); div.remove(); },
  };
}

// Opens a map on el at start; onMoved runs each time it stops moving. Google with a key, else OpenStreetMap (see above).
// Answers { center(), go(spot), remove() }; the OpenStreetMap map also pin(), line() and fit() (tracking):
//   pin(name, spot, { kind: 'nurse' | 'home', color, label? }): the home is a round pin, the nurse a crawling baby;
//     label: a dark tag above it (HTML; changes when a new one is given).
//     Same name again: slides there over a second (as on a delivery app); spot null: removed.
//   line(name, spots, { color, dashed }): a route line; same name again: redrawn; spots null: removed.
async function openMap(el, start, onMoved, onRefused) {
  const key = await mapsKey();
  if (key) {
    if (googleRefused) throw new Error(NO_GOOGLE);
    const g = await loadGoogle(key);
    window.gm_authFailure = () => { googleRefused = true; onRefused(); };
    const m = new g.Map(el, { center: start, zoom: 18, disableDefaultUI: true, zoomControl: true, zoomControlOptions: { position: g.ControlPosition.RIGHT_CENTER }, gestureHandling: 'greedy', clickableIcons: false });
    m.addListener('idle', onMoved);
    return {
      center: () => ({ lat: m.getCenter().lat(), lng: m.getCenter().lng() }), go: (p) => { m.setCenter(p); m.setZoom(18); },
      remove: () => { g.event.clearInstanceListeners(m); el.replaceChildren(); },
    };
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
      const ride = kind === 'nurse';
      const icon = ride ? L.divIcon({ className: '', iconSize: [73, 58], iconAnchor: [36, 29], html: RIDE_HTML })
        : L.divIcon({ className: '', iconSize: [36, 36], iconAnchor: [18, 18], html: `<div class="map-pin" style="background:${color}">${PIN_SVG[kind]}</div>` });
      const mk = L.marker([0, 0], { icon, zIndexOffset: ride ? 1000 : 0, keyboard: false }).addTo(m);
      // The nurse: a dark bubble above her ("8 mins away"); the home: a dark tag above it ("Your home | address").
      const tip = { permanent: true, direction: 'top', offset: [0, ride ? -29 : -18], className: ride ? 'map-eta' : 'map-home' };
      const setLabel = (t) => { if (!t) mk.unbindTooltip(); else if (mk.getTooltip()) mk.setTooltipContent(t); else mk.bindTooltip(t, tip); };
      setLabel(label);
      const box = () => mk.getElement()?.firstElementChild;
      return {
        set: (p) => { mk.setLatLng([p.lat, p.lng]); },
        crawl: (on, dx) => crawl(mk.getElement()?.querySelector('.map-ride'), on, dx),
        color: (c) => { const b = box(); if (b && !ride) b.style.background = c; },
        label: setLabel,
        drop: () => mk.remove(),
      };
    }),
    line(name, ps, { color, dashed } = {}) {
      if (!ps?.length) { lines[name]?.remove(); delete lines[name]; return; }
      const style = { color, weight: dashed ? 5 : 6, opacity: dashed ? 0.55 : 0.9, dashArray: dashed ? '1 10' : null, lineCap: 'round', lineJoin: 'round' };
      if (lines[name]) lines[name].setLatLngs(ps.map((p) => [p.lat, p.lng])).setStyle(style);
      else lines[name] = L.polyline(ps.map((p) => [p.lat, p.lng]), style).addTo(m);
    },
    fit: (ps) => { fitting = true; if (ps.length === 1) m.setView([ps[0].lat, ps[0].lng], 16); else m.fitBounds(ps.map((p) => [p.lat, p.lng]), { paddingTopLeft: [100, 70], paddingBottomRight: [100, 40], maxZoom: 17 }) /* room for the tags above the pins */; },
    touched: () => touched,
    follow: () => { touched = false; }, // the re-centre button: follow her again
    remove: () => m.remove(),
  };
}

// The nurse on the map: a crawling baby (assets/map/baby-crawl.png, from the owner), sliding as she moves.
// The picture is shown four times, each cut to one part (styles.css, .map-ride): the body, and the two hands and the
// foot, which swing while she is moving (class "moving"). The picture faces left; "east" turns it to face right.
const RIDE_IMG = '<img src="assets/map/baby-crawl.png" width="73" height="58" alt="" draggable="false" class="';
const RIDE_HTML = `<div class="map-ride"><div class="map-crawl">${['ride-body', 'ride-far', 'ride-leg', 'ride-near'].map((c) => `${RIDE_IMG}${c}" />`).join('')}</div></div>`;
// on: crawling or still; dx: how far east she went (a clear move east or west turns the baby that way).
function crawl(el, on, dx) {
  if (!el) return;
  el.classList.toggle('moving', on);
  if (Math.abs(dx) > 1e-5) el.classList.toggle('east', dx > 0);
}
const PIN_SVG = {
  home: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" fill="#fff"/></svg>',
};

// Pins that slide to a new spot over a second instead of jumping (marker: makes one).
function pins(marker) {
  const all = {};
  return (name, p, opts) => {
    const d = all[name];
    if (!p) { if (d) { cancelAnimationFrame(d.raf); clearTimeout(d.still); d.mark.drop(); } delete all[name]; return; }
    if (!d) { all[name] = { mark: marker(opts), at: p, color: opts.color, label: opts.label }; all[name].mark.set(p); return; }
    if (opts.color !== d.color) { d.color = opts.color; d.mark.color(opts.color); }
    if (opts.label !== d.label) { d.label = opts.label; d.mark.label(opts.label); }
    const from = d.at;
    // The nurse moved (more than about 2 m): the baby crawls, and stops 20 seconds after her last move
    // (her phone sends a new spot every few seconds while she travels).
    if (d.mark.crawl && Math.abs(p.lat - from.lat) + Math.abs(p.lng - from.lng) > 2e-5) {
      d.mark.crawl(true, p.lng - from.lng);
      clearTimeout(d.still);
      d.still = setTimeout(() => d.mark.crawl(false, 0), 20e3);
    }
    cancelAnimationFrame(d.raf);
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 1000);
      d.at = { lat: from.lat + (p.lat - from.lat) * k, lng: from.lng + (p.lng - from.lng) * k };
      d.mark.set(d.at);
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
  const [refused, setRefused] = useState(false); // Google said no: opened again, which then shows "could not load"
  const at = useRef({ lat: start.lat, lng: start.lng });
  const [busy, setBusy] = useState(true); // looking up the address under the pin
  useEffect(() => {
    let alive = true; let timer = null; let asked = 0; let last = null;
    const lookUp = () => {
      if (!map.current) return;
      const { lat, lng } = map.current.center();
      const spot = { lat: +lat.toFixed(6), lng: +lng.toFixed(6) };
      // The map also settles without being moved (the screen resizes when the keyboard closes): same spot, nothing to do.
      if (last && Math.abs(spot.lat - last.lat) < 3e-5 && Math.abs(spot.lng - last.lng) < 3e-5) return;
      last = spot;
      at.current = spot;
      setBusy(true); // the address shown stays until the new one comes, so the sheet does not flicker
      clearTimeout(timer);
      const n = ++asked;
      timer = setTimeout(async () => { const a = await addressAt(at.current.lat, at.current.lng); if (alive && n === asked) { setPlace(a); setBusy(false); } }, 500);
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
  const rough = start.approximate || start.accuracy > 50; // not exact: "Approximate location" on Android, or a weak GPS signal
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
      ${rough && !error && html`<div class="alert warn small" role="status"><${Icon} name="triangle-alert" size=${18} /><span>${start.approximate
        ? html`Your phone shares only an <b>approximate</b> location with Cradlewell. For the exact spot, turn on <b>Use precise location</b> (phone Settings > Apps > Cradlewell > Permissions > Location), or move the map so the pin is on your home.`
        : `Your location is accurate to about ${start.accuracy >= 1000 ? `${Math.round(start.accuracy / 1000)} km` : `${Math.round(start.accuracy / 10) * 10} m`}. Move the map so the pin is exactly on your home${start.accuracy > 150 ? ', or go near a window or outdoors and try again' : ''}.`}</span></div>`}
      ${error ? html`<div class="alert warn small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`
        : html`<div class="row" style="gap:10px;align-items:flex-start"><${Icon} name="map-pin" size=${20} />
          <span class="grow small" aria-live="polite">${place ? (text || 'No address found here. You can still use this spot and type the address.') : ''}${busy ? html`${place ? html`<br />` : ''}<span class="muted">Finding the address…</span>` : ''}</span></div>`}
      <button class="btn primary block" disabled=${busy && !error} onClick=${() => onDone({ ...at.current, ...(place ?? {}) })}>Confirm this location</button>
    </div>
  </div>`;
}
