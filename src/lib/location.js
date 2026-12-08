// "Use my current location" on the address forms.
// The phone's position comes from the browser, or (inside the phone app) from the app itself,
// which asks for location permission. The server then turns it into an address.
import { apiBase, authHeaders } from './sync.js';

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
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 },
    );
  });
}

// Answers { lat, lng, street, area, pincode, text }. Throws an Error with a message to show.
export async function currentAddress() {
  const pos = await (window.ReactNativeWebView ? fromPhoneApp() : fromBrowser());
  const base = apiBase();
  const url = base === null
    ? `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${pos.lat}&lon=${pos.lng}` // no server: ask the map service directly
    : `${base}/api/app/geocode?lat=${pos.lat}&lng=${pos.lng}`;
  const r = await fetch(url, { headers: base === null ? {} : authHeaders() }).catch(() => null);
  const data = r?.ok ? await r.json().catch(() => null) : null;
  if (!data) return { ...pos, street: '', area: '', pincode: '', text: '' }; // position found, address not: still saved
  if (data.address) { // direct answer from the map service (same rules as server/api.mjs placeParts)
    const a = data.address;
    const area = a.suburb || a.neighbourhood || a.quarter || a.city_district || a.village || a.town || '';
    return { ...pos, street: [a.house_number, a.road, a.neighbourhood !== area && a.neighbourhood].filter(Boolean).join(', '), area, pincode: /^\d{6}$/.test(a.postcode ?? '') ? a.postcode : '', text: data.display_name ?? '' };
  }
  return { ...pos, ...data };
}
