// Track your nurse, like a delivery app: from 1 hour before a home nursing visit until the nurse checks in at the home (rules:
// src/lib/tracking.js), a Google map (one map reused while the app is open; OpenStreetMap without a key) with the family's home, the nurse's live phone GPS position
// (an arrow sliding the way she moves), the road route still to go (from OSRM: faded when she takes another road, then
// recalculated), about how long she needs, and the steps On the way > Arriving > Reached > Checked in.
// Opened from Home > Nurse visits and from Visit Details ("Track nurse"). Needs the server (her position is there).
import { html, useState, useEffect, useRef, Icon, navigate } from '../core.js';
import { useStore } from '../../store.js';
import { TopBar, Empty, openTrackMap } from '../components.js';
import { getPerson } from '../../lib/catalog.js';
import { trackNurse } from '../../lib/sync.js';
import { trackOpen, TRACK_BEFORE_MIN } from '../../lib/tracking.js';
import { fmtTime, fromMin, toMin } from '../../lib/dates.js';
import { esc } from '../../lib/invoice.js';

const NURSE_COLOR = '#5965C9';
const ROUTE_COLOR = '#1F7AEC'; // the road still to go, bright blue
const OFF_ROUTE_COLOR = '#D9822B'; // she took another road
const OLD_ROUTE_COLOR = '#9AA2C4';
const HOME_COLOR = '#1F7AEC';

// The care address of the visit, short ("Flat 4B, Rose Apartments, BTM Layout"), for the home tag on the map.
export const homePlace = (db, s) => { const a = db.bookings?.find((b) => b.id === s.bookingId)?.address; return a ? [a.line1, a.area].filter(Boolean).join(', ') : ''; };

// Can the family track the nurse for this visit now? (Server connected: its visit PINs are there.)
export function canTrack(db, s, now) {
  const v = (db.visitPins ?? []).find((x) => x.bookingId === s.bookingId && x.date === s.date);
  return !!v && s.status !== 'cancelled' && trackOpen(s, v.checkedInAt, now); // ends when she checks in with the PIN (not when she reaches the home)
}

const ago = (sec) => (sec < 45 ? 'just now' : sec < 90 ? '1 min ago' : sec < 3600 ? `${Math.round(sec / 60)} min ago` : 'over an hour ago');

// The server's tracking answer for visit s (see GET /api/app/track), now and every 5 seconds: { info, err }.
// on: false (not connected, or tracking not possible for this visit) asks nothing.
export function useTrip(s, on = true) {
  const { db, apiBase } = useStore();
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!s || !on || apiBase == null) return undefined;
    let alive = true;
    const load = () => trackNurse(apiBase, { customer: db.customer.id, booking: s.bookingId, date: s.date })
      .then((r) => { if (alive) { setInfo(r); setErr(''); } }, () => alive && setErr('Could not reach Cradlewell. Trying again…'));
    load();
    const timer = setInterval(load, 5000);
    return () => { alive = false; clearInterval(timer); };
  }, [s?.id, on, apiBase]);
  return { info, err };
}

// The bubble above the crawling baby (her position): "8 mins away", "Arriving", "Reached"...
function etaText(info, name) {
  const t = info?.trip ?? {};
  const mins = t.sec != null ? Math.max(1, Math.round(t.sec / 60)) : null;
  if (t.status === 'reached') return 'Reached';
  if (t.offRoute) return 'Finding a new route';
  if (t.status === 'arriving') return mins && mins > 1 ? `${mins} mins away` : 'Arriving now';
  return mins ? `${mins} min${mins === 1 ? '' : 's'} away` : esc(name);
}

// The live map (Google, one map reused while the app is open: see openTrackMap), like a ride app: the family's home with a dark "Your home | address" tag,
// the nurse as a crawling baby with a blue "8 mins away" bubble (orange when she is off the route),
// the road still to go (dark, or faded while a new one is found), a "Live" tag and a re-centre button. The view follows
// her: it fits both pins and the road still to go, until the family moves or zooms the map (the button follows again).
export function TripMap({ info, name, place, onError }) {
  const box = useRef(null);
  const map = useRef(null);
  const fitted = useRef('');
  const [ready, setReady] = useState(false);
  const [refused, setRefused] = useState(false); // Google refused the key: open again on OpenStreetMap
  const where = info?.live ?? info?.home;
  useEffect(() => {
    if (!where || !box.current) return undefined;
    let alive = true;
    openTrackMap(box.current, where, () => alive && setRefused(true)).then((m) => {
      if (!alive) return m.remove();
      map.current = m; fitted.current = ''; setReady(true);
    }).catch(() => alive && onError?.('The map could not load. Check the internet connection.'));
    return () => { alive = false; map.current?.remove(); map.current = null; setReady(false); };
  }, [!!where, refused]);
  useEffect(() => {
    const m = map.current;
    if (!m || !info?.open) return;
    const off = !!info.trip?.offRoute;
    m.pin('home', info.home, { kind: 'home', color: HOME_COLOR, label: `<b>Your home</b>${place ? `<span>${esc(place)}</span>` : ''}` });
    m.line('route', info.trip?.line, off ? { color: OLD_ROUTE_COLOR, dashed: true } : { color: ROUTE_COLOR });
    m.pin('nurse', info.live, { kind: 'nurse', color: off ? OFF_ROUTE_COLOR : NURSE_COLOR, label: etaText(info, name) });
    const shown = [info.home, info.live].filter(Boolean);
    const key = `${!!info.home}${!!info.live}`;
    if (shown.length && (fitted.current !== key || !m.touched())) { m.fit([...shown, ...(info.trip?.line ?? [])]); fitted.current = key; }
  }, [info, ready]);
  if (!where) return null;
  const live = info.live && info.live.agoSec <= 180;
  const recenter = () => { const m = map.current; if (!m) return; m.follow(); m.fit([info.home, info.live, ...(info.trip?.line ?? [])].filter(Boolean)); };
  return html`<div class="track-map"><div ref=${box} class="track-canvas"></div>
    ${info.live && html`<span class=${`map-live${live ? '' : ' stale'}`}><span class="map-live-dot"></span>${live ? 'Live' : 'Last seen'}</span>`}
    ${ready && html`<button class="map-recenter" aria-label="Show the nurse and your home" onClick=${recenter}><${Icon} name="locate-fixed" size=${20} /></button>`}</div>`;
}

export function TrackNurse({ id }) {
  const { db, apiBase } = useStore();
  const s = db.sessions.find((x) => x.id === id && x.mode === 'home');
  const connected = apiBase != null;
  const { info, err: loadErr } = useTrip(s, connected);
  const [mapErr, setMapErr] = useState('');
  const err = loadErr || mapErr;

  const top = html`<${TopBar} title="Track nurse" />`;
  if (!s) return html`<div>${top}<div class="page"><${Empty} title="Visit not found." /></div></div>`;
  if (!connected) return html`<div>${top}<div class="page"><${Empty} title="Live tracking works when the app is connected to Cradlewell." /></div></div>`;
  const name = info?.nurseName ?? getPerson(s.proId)?.name ?? 'Your nurse';
  const opensAt = fmtTime(fromMin((toMin(s.start) - TRACK_BEFORE_MIN + 1440) % 1440));

  const trip = info?.trip ?? {};
  const mins = trip.sec != null ? Math.max(1, Math.round(trip.sec / 60)) : null;
  const away = trip.leftM != null ? `${(trip.leftM / 1000).toFixed(1)} km away` : info?.km != null ? `${info.km} km away` : null;
  const stale = info?.live && info.live.agoSec > 180;
  let line = null;
  if (info?.open) {
    const updated = info.live && html`<span class=${`small ${stale ? 'warn-text' : 'muted'}`}>${[away, `Updated ${ago(info.live.agoSec)}`].filter(Boolean).join(' · ')}${stale ? '. Her phone may be offline.' : ''}</span>`;
    line = {
      starting: html`<span class="strong">${name} has not started sharing her live location yet</span>
        <span class="small muted">${info.from === 'start' && info.km != null ? `She sets out about ${info.km} km from your home. ` : ''}Her position shows here as soon as she is on the way.</span>`,
      on_the_way: trip.offRoute ? html`<span class="strong">${name} took a different road</span><span class="small muted">Finding a new route…</span>${updated}`
        : html`<span class="strong">${mins ? `Arriving in about ${mins} min` : `${name} is on the way`}</span>${trip.rerouted ? html`<span class="small route-new">Route updated · new arrival time ${mins} min</span>` : null}${updated}`,
      arriving: html`<span class="strong">${name} is arriving${mins && mins > 1 ? ` in ${mins} min` : ' now'}</span>${updated}`,
      reached: html`<span class="strong">${info.arrivedAt ? `${name} reached your home at ${fmtTime(info.arrivedAt)}` : `${name} has reached your home`}</span>
        <span class="small muted">The map stays on until she checks in with your PIN.</span>${updated}`,
    }[trip.status ?? 'starting'];
  }
  const STEPS = [['on_the_way', 'On the way'], ['arriving', 'Arriving'], ['reached', 'Reached'], ['checked_in', 'Checked in']];
  const stepAt = info?.checkedInAt ? 3 : info?.arrivedAt ? 2 : STEPS.findIndex(([k]) => k === trip.status);
  const steps = html`<ol class="trip-steps" aria-label="Visit progress">
    ${STEPS.map(([k, label], i) => html`<li class=${i < stepAt ? 'done' : i === stepAt ? 'now' : ''} aria-current=${i === stepAt ? 'step' : undefined}>${label}</li>`)}
  </ol>`;

  return html`<div>
    ${top}
    <div class="page">
      ${err && html`<div class="alert warn small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${err}</span></div>`}
      ${!info && !err && html`<div class="card small muted">Loading…</div>`}
      ${info?.checkedInAt && html`<section class="card stack-sm" aria-live="polite">
        <div class="row" style="gap:12px;align-items:flex-start">
          <span class="loc-ic"><${Icon} name="house" size=${22} /></span>
          <div class="grow" style="display:flex;flex-direction:column;gap:2px">
            <span class="strong">${name} has arrived and checked in at ${fmtTime(info.checkedInAt)}</span>
            <span class="small muted">Live tracking has ended for this visit.</span>
          </div>
        </div>
        ${steps}
      </section>`}
      ${info?.arrivedAt && !info.open && !info.checkedInAt && html`<section class="card stack-sm" aria-live="polite">
        <div class="row" style="gap:12px;align-items:flex-start">
          <span class="loc-ic"><${Icon} name="house" size=${22} /></span>
          <div class="grow" style="display:flex;flex-direction:column;gap:2px">
            <span class="strong">${name} reached your home at ${fmtTime(info.arrivedAt)}</span>
            <span class="small muted">Live tracking has ended for this visit.</span>
          </div>
        </div>
        ${steps}
      </section>`}
      ${info && !info.open && !info.checkedInAt && !info.arrivedAt && html`<section class="card stack-sm">
        <span class="strong">Tracking is not on right now</span>
        <span class="small muted">You can see where ${name} is from ${opensAt}, ${TRACK_BEFORE_MIN / 60} hour${TRACK_BEFORE_MIN === 60 ? '' : 's'} before the shift starts, until she checks in at your home.</span>
      </section>`}
      ${info?.open && html`<section class="stack-sm">
        <${TripMap} info=${info} name=${name} place=${homePlace(db, s)} onError=${setMapErr} />
        <div class="card stack-sm" aria-live="polite">
          <div class="row" style="gap:12px;align-items:flex-start">
            <span class="loc-ic"><${Icon} name="navigation" size=${22} /></span>
            <div class="grow" style="display:flex;flex-direction:column;gap:2px">${line}</div>
          </div>
          ${steps}
          <div class="row tiny muted" style="gap:16px">
            <span class="row" style="gap:6px"><span class="track-key" style=${`background:${NURSE_COLOR}`}></span>${name}</span>
            ${info.trip?.line && html`<span class="row" style="gap:6px"><span class="track-key line" style=${`background:${ROUTE_COLOR}`}></span>Her route</span>`}
            ${info.home && html`<span class="row" style="gap:6px"><span class="track-key" style=${`background:${HOME_COLOR}`}></span>Your home</span>`}
          </div>
          ${!info.home && html`<span class="tiny muted">Your care address has no map position, so the distance is not shown. Next time, add the address with "Use my current location".</span>`}
        </div>
        <button class="btn secondary block" onClick=${() => navigate(`/visit/${s.id}`)}>Visit details</button>
      </section>`}
    </div>
  </div>`;
}
