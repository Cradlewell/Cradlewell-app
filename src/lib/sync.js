// Keeps the app's data in step with the Cradlewell server (MySQL), when one is reachable.
// - Web: the server that serves the app.  Expo: window.CRADLEWELL_API (set at build time).
// - No server (or localStorage "cradlewell:api" = "off"): the app works on its own, as before.
// The server only ever sends other families' bookings as busy dates and times.
import { setCatalog, setRemoved } from './catalog.js';

const SHARED = ['nurseShifts', 'nurseLeaves', 'externalExpertSlots', 'reservations', 'demoClock', 'version', 'visitPins'];

export function apiBase() {
  try { if (localStorage.getItem('cradlewell:api') === 'off') return null; } catch { /* storage blocked */ }
  if (typeof window !== 'undefined' && window.CRADLEWELL_API) return String(window.CRADLEWELL_API).replace(/\/$/, '');
  // The phone app loads the page from https://cradlewell-app.invalid/, which is not a server.
  return typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && !location.hostname.endsWith('.invalid') ? '' : null;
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
      visitPins: server.shared.visitPins ?? [], // check-in / check-out PINs for nurse visits (only with the server)
    },
    customerVersion: version,
  };
}

// The signed-in customer's token (see server/accounts.mjs), sent with every call.
let token = null;
export const setToken = (t) => { token = t; };
// The sign-in header for calls made outside this file (e.g. the address lookup).
export const authHeaders = () => (token ? { Authorization: `Bearer ${token}` } : {});

async function call(base, path, init, auth = token) {
  const r = await fetch(`${base}/api${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...(auth && { Authorization: `Bearer ${auth}` }) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `HTTP ${r.status}`), { status: r.status });
  return data;
}

// Sign up, sign in and Continue with Google. Each answers { customerId, name, token }
// (Google: { needsMobile, name, email } first when the person is new).
const post = (base, path, body) => call(base, path, { method: 'POST', body: JSON.stringify(body) });
export const authConfig = (base) => call(base, '/app/auth/config');
// Sign up and forgot password send a 6-digit code to the email first.
export const signUpStart = (base, body) => post(base, '/app/signup/start', body);
export const signUpVerify = (base, body) => post(base, '/app/signup/verify', body);
export const passwordStart = (base, body) => post(base, '/app/password/start', body);
export const passwordVerify = (base, body) => post(base, '/app/password/verify', body);
export const passwordReset = (base, body) => post(base, '/app/password/reset', body);
export const signIn = (base, body) => post(base, '/app/signin', body);
export const googleSignIn = (base, body) => post(base, '/app/google', body);
// Nurses: same sign-in as families; an account whose email is a nurse's gets a nurse token for her visits and check-in / check-out.
export const nurseMe = (base, customerId) => call(base, `/app/nurse/me?customer=${encodeURIComponent(customerId)}`).then((r) => r.nurse);
export const nurseVisits = (base, auth) => call(base, '/app/nurse/visits', undefined, auth);
export const nurseCheck = (base, auth, body) => call(base, '/app/nurse/check', { method: 'POST', body: JSON.stringify(body) }, auth);

export const fetchState = (base, customerId) => call(base, `/app/state?customer=${encodeURIComponent(customerId)}`);
export const fetchVersion = (base, customerId) => call(base, `/version?customer=${encodeURIComponent(customerId)}`).then((r) => r.version);
// Experts with a Cal.com link: real free times, and booking / moving a session on Cal.com (through the server).
export const calSlots = (base, pro, start, end) => call(base, `/app/cal/slots?${new URLSearchParams({ pro, start, end })}`).then((r) => r.slots);
export const pushState = (base, db, baseVersion) => call(base, '/app/state', { method: 'PUT', body: JSON.stringify({ db, baseVersion }) });
// A booking action run by the server (it checks prices, payments and free nurses, then saves).
export const postAction = (base, body) => call(base, '/app/act', { method: 'POST', body: JSON.stringify(body) });

// Counts this phone or browser once for "App downloads" on the dashboard (sent once per launch).
// The ID is random and made here the first time; it says nothing about the person.
export function registerInstall(base, customerId) {
  let installId;
  try {
    installId = localStorage.getItem('cradlewell:install');
    if (!installId) {
      installId = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
      localStorage.setItem('cradlewell:install', installId);
    }
  } catch { return; /* storage blocked: not counted */ }
  // The phone app shows this page inside a WebView; a plain browser is "web".
  const platform = typeof window !== 'undefined' && window.ReactNativeWebView ? (/iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'ios' : 'android') : 'web';
  call(base, '/app/install', { method: 'POST', body: JSON.stringify({ installId, platform, customerId }) }).catch(() => {});
}
