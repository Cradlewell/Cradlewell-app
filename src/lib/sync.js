// Keeps the app's data in step with the Cradlewell server (MySQL), when one is reachable.
// - Web: the server that serves the app.  Expo: window.CRADLEWELL_API (set at build time).
// - No server (or localStorage "cradlewell:api" = "off"): the app works on its own, as before.
// The server only ever sends other families' bookings as busy dates and times.
import { setCatalog, setRemoved } from './catalog.js';

const SHARED = ['nurseShifts', 'nurseLeaves', 'externalExpertSlots', 'reservations', 'demoClock', 'version'];

export function apiBase() {
  try { if (localStorage.getItem('cradlewell:api') === 'off') return null; } catch { /* storage blocked */ }
  if (typeof window !== 'undefined' && window.CRADLEWELL_API) return String(window.CRADLEWELL_API).replace(/\/$/, '');
  return typeof location !== 'undefined' && /^https?:$/.test(location.protocol) ? '' : null;
}

// What this customer owns (compared to decide whether there is anything to save).
export const ownKey = (db) => JSON.stringify(Object.fromEntries(Object.entries(db).filter(([k]) => !SHARED.includes(k))));

// Merges the server's copy into the local db: the customer's own data plus everyone's busy times.
export function adopt(local, server, base) {
  const { version, ...mine } = server.customer;
  // Photo paths from the server are relative to the server. On the phone (base set) they must point at it,
  // or the photo cannot load (and the app would fall back to a demo photo of someone else).
  const pros = server.shared.pros.map((p) => (base && p.photo && !/^(https?:|data:)/.test(p.photo) ? { ...p, photo: `${base}/${p.photo}` } : p));
  setCatalog(pros);
  setRemoved([...mine.bookings, ...mine.sessions]);
  return {
    db: {
      ...local, ...mine,
      demoClock: local.demoClock,
      reservations: local.reservations,
      nurseShifts: [...server.shared.nurseShifts, ...mine.nurseShifts],
      nurseLeaves: server.shared.nurseLeaves,
      externalExpertSlots: server.shared.externalExpertSlots,
    },
    customerVersion: version,
  };
}

async function call(base, path, init) {
  const r = await fetch(`${base}/api${path}`, { ...init, headers: { 'Content-Type': 'application/json' } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

export const fetchState = (base, customerId) => call(base, `/app/state?customer=${encodeURIComponent(customerId)}`);
export const fetchVersion = (base) => call(base, '/version').then((r) => r.version);
// Experts with a Cal.com link: real free times, and booking / moving a session on Cal.com (through the server).
export const calSlots = (base, pro, start, end) => call(base, `/app/cal/slots?${new URLSearchParams({ pro, start, end })}`).then((r) => r.slots);
export const calBook = (base, body) => call(base, '/app/cal/book', { method: 'POST', body: JSON.stringify(body) });
export const calReschedule = (base, body) => call(base, '/app/cal/reschedule', { method: 'POST', body: JSON.stringify(body) });
export const pushState = (base, db, baseVersion, force) => call(base, '/app/state', { method: 'PUT', body: JSON.stringify({ db, baseVersion, force }) });
