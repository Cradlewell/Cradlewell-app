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
      if (r?.lat != null) resolve({ lat: r.lat, lng: r.lng });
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
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => reject(new Error(e.code === 1
        ? 'Location permission is off. Allow location for Cradlewell, or type the address.'
        : 'Could not get your location. Turn on location (GPS) and try again, or type the address.')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }, // a fresh GPS fix: the exact spot, not one from earlier
    );
  });
}

// The phone's position { lat, lng }. Throws an Error with a message to show.
export const currentPosition = () => (window.ReactNativeWebView ? fromPhoneApp() : fromBrowser());

// The address at a spot: { building, street, area, city, pincode, text } (see place.js); empty fields if not found.
export async function addressAt(lat, lng) {
  const base = apiBase();
  const url = base === null
    ? `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}` // no server: ask the map service directly
    : `${base}/api/app/geocode?lat=${lat}&lng=${lng}`;
  const r = await fetch(url, { headers: base === null ? {} : authHeaders() }).catch(() => null);
  const data = r?.ok ? await r.json().catch(() => null) : null;
  if (!data) return { building: '', street: '', area: '', city: '', pincode: '', text: '' };
  return data.address ? placeParts(data) : data; // the map service's own answer, or the server's (already in fields)
}

// The Google map key from the server (null: no server, or none set up, so the map is OpenStreetMap). Asked once.
let keyAsk = null;
export const mapsKey = () => (keyAsk ??= apiBase() === null ? Promise.resolve(null) : authConfig(apiBase()).then((c) => c.mapsKey || null, () => { keyAsk = null; return null; }));
