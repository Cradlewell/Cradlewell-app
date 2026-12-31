// "Use my current location" on the address forms.
// The phone's position comes from the browser, or (inside the phone app) from the app itself, which asks for
// location permission. The family then checks the spot on a map (MapPicker) and the server turns it into an address.
import { apiBase, authHeaders, authConfig } from './sync.js';
import { placeParts } from './place.js';

// Inside the phone app the page asks the app (see mobile/App.js), which answers through window.cradlewellLocated.
function fromPhoneApp() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Your location took too long. Please try again.')), 30000);
    window.cradlewellLocated = (r) => {
      clearTimeout(timer);
      if (r?.lat != null) resolve({ lat: r.lat, lng: r.lng, accuracy: r.accuracy ?? null, approximate: !!r.approximate });
      else reject(new Error(r?.error || 'Could not get your location.'));
    };
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'locate' }));
  });
}

function fromBrowser() {
  return new Promise((resolve, reject) => {
    // Browsers share the location only with https pages (or localhost), not with http://<PC IP>:5173.
    if (window.isSecureContext === false) return reject(new Error('Location works in the Cradlewell phone app or on the https website. Please type the address here.'));
    if (!navigator.geolocation) return reject(new Error('This device cannot share its location. Please type the address.'));
    // Listens to the GPS for up to 15 seconds and keeps the most exact reading; stops as soon as one is within 20 m.
    let best = null;
    const stop = (fn) => { navigator.geolocation.clearWatch(id); clearTimeout(timer); fn(); };
    const give = () => resolve({ lat: best.coords.latitude, lng: best.coords.longitude, accuracy: best.coords.accuracy ?? null });
    const timer = setTimeout(() => stop(() => (best ? give() : reject(new Error('Could not get your location. Turn on location (GPS) and try again, or type the address.')))), 15000);
    const id = navigator.geolocation.watchPosition(
      (p) => { if (!best || p.coords.accuracy < best.coords.accuracy) best = p; if (p.coords.accuracy <= 20) stop(give); },
      (e) => { if (e.code === 1) stop(() => reject(new Error('Location permission is off. Allow location for Cradlewell, or type the address.'))); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }, // fresh GPS readings: the exact spot, not one from earlier
    );
  });
}

// The phone's position { lat, lng, accuracy } (accuracy: metres, or null). Throws an Error with a message to show.
export const currentPosition = () => (window.ReactNativeWebView ? fromPhoneApp() : fromBrowser());

// The address at a spot: { building, street, area, city, pincode, text } (see place.js); empty fields if not found.
// From the server (Google) only; empty fields when it has no answer, and the family types the address. Only without a
// server (the offline demo on a PC) does the phone ask OpenStreetMap.
export async function addressAt(lat, lng) {
  const base = apiBase();
  const ask = async (url, headers = {}) => {
    const r = await fetch(url, { headers }).catch(() => null);
    if (r && !r.ok) console.warn(`Address lookup: HTTP ${r.status} from ${url.split('?')[0]}`);
    const data = r?.ok ? await r.json().catch(() => null) : null;
    const out = data?.address ? placeParts(data) : data; // the map service's own answer, or the server's (already in fields)
    return out && (out.area || out.street || out.pincode) ? out : null;
  };
  return (base !== null ? await ask(`${base}/api/app/geocode?lat=${lat}&lng=${lng}`, authHeaders())
    : await ask(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}`))
    || { building: '', street: '', area: '', city: '', pincode: '', text: '' };
}

// The spot { lat, lng } of a typed address, or null when the map service cannot place it more exactly than the city.
export async function spotOf(a) {
  const q = [a.line2, a.area, 'Bengaluru', `Karnataka ${a.pincode ?? ''}`.trim(), 'India'].filter(Boolean).join(', ');
  const base = apiBase();
  const url = base === null
    ? `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(q)}`
    : `${base}/api/app/geocode?q=${encodeURIComponent(q)}`;
  const r = await fetch(url, { headers: base === null ? {} : authHeaders() }).catch(() => null);
  const data = r?.ok ? await r.json().catch(() => null) : null;
  const hit = Array.isArray(data) ? data[0] : data; // the map service's own list, or the server's one answer
  if (!hit || ['city', 'state', 'country', 'county', 'state_district'].includes(hit.addresstype)) return null;
  const lat = Number(hit.lat), lng = Number(hit.lng ?? hit.lon);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

// The Google map key from the server (null: no server, so the offline demo's map is OpenStreetMap). Asked once.
let keyAsk = null;
export const mapsKey = () => (keyAsk ??= apiBase() === null ? Promise.resolve(null) : authConfig(apiBase()).then((c) => c.mapsKey || null, () => { keyAsk = null; return null; }));
