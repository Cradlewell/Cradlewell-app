// Keeps the app's data in step with the Cradlewell server (MySQL), when one is reachable.
// - Web: the server that serves the app.  Expo: window.CRADLEWELL_API (set at build time).
// - No server (or localStorage "cradlewell:api" = "off"): the app works on its own, as before.
// The server only ever sends other families' bookings as busy dates and times.
import { setCatalog, setRemoved, setCustomServices, setPackageEdits } from './catalog.js';
import { setOffers } from './offers.js';

const SHARED = ['nurseShifts', 'nurseLeaves', 'externalExpertSlots', 'reservations', 'demoClock', 'version', 'visitPins'];

// Live: a store build of the phone app (CRADLEWELL_RELEASE, set by mobile/App.js) or the website over https.
// A live app always uses the server and never the built-in demo data.
export const isLive = () => typeof window !== 'undefined' && (window.CRADLEWELL_RELEASE === true
  || (typeof location !== 'undefined' && location.protocol === 'https:' && !location.hostname.endsWith('.invalid')));

export function apiBase() {
  const live = isLive();
  try { if (!live && localStorage.getItem('cradlewell:api') === 'off') return null; } catch { /* storage blocked */ }
  if (typeof window !== 'undefined' && window.CRADLEWELL_API) return String(window.CRADLEWELL_API).replace(/\/$/, '');
  // The phone app's page is built in (at the website's address in a store build, a private .invalid one in development). A store build without a
  // server address still asks for sign-in (and shows "Could not reach Cradlewell") instead of opening the demo.
  if (live) return '';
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
  setCustomServices(server.shared.services ?? []);
  setPackageEdits(server.shared.packages ?? []); // packages edited or added in the dashboard
  // An offer photo uploaded in the dashboard lives on the server (built-in banner photos are in the app).
  const onServer = (p) => (base && p?.startsWith('assets/uploads/') ? `${base}/${p}` : p);
  setOffers((server.shared.offers ?? []).map((o) => ({ ...o, photo: onServer(o.photo), image: onServer(o.image) })));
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

// Whether the Cradlewell server answers, for the "Cradlewell isn't responding" screen (src/ui/offline.js). Down after two
// requests in a row got no answer while the phone is online (the app asks every 4 seconds), or when the web server in
// front of it says the app server is not running (502, 503, 504); up again with the first answer. A phone without a
// connection is the "No Internet Connection" pop-up instead, so its failed requests do not count here.
let misses = 0;
export let serverDown = false;
function answered(ok) {
  misses = ok ? 0 : misses + 1;
  if ((misses >= 2) !== serverDown) { serverDown = misses >= 2; dispatchEvent(new Event('cradlewell:server')); }
}
// Asks the server at once (Try again, and every 10 seconds while it is down). Answers whether it is up.
export async function checkServer(base) {
  try {
    const r = await fetch(`${base}/api/health`, { cache: 'no-store' });
    answered(r.ok);
    return r.ok;
  } catch { if (navigator.onLine !== false) answered(false); return false; }
}

async function call(base, path, init, auth = token) {
  let r;
  try { r = await fetch(`${base}/api${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...(auth && { Authorization: `Bearer ${auth}` }) } }); }
  catch (e) { if (navigator.onLine !== false) answered(false); throw e; }
  answered(![502, 503, 504].includes(r.status));
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `HTTP ${r.status}`), { status: r.status });
  return data;
}

// Sign up and sign in. Each answers { customerId, name, token }.
const post = (base, path, body) => call(base, path, { method: 'POST', body: JSON.stringify(body) });
export const authConfig = (base) => call(base, '/app/auth/config');
// Sign in with the mobile number: an SMS code, then (new numbers only) name and email.
export const otpStart = (base, body) => post(base, '/app/otp/start', body);
export const otpVerify = (base, body) => post(base, '/app/otp/verify', body);
export const otpSignup = (base, body) => post(base, '/app/otp/signup', body);
// Nurses: same sign-in as families; an account whose email is a nurse's gets a nurse token for her visits and check-in / check-out.
// Live nurse tracking (src/lib/tracking.js): the nurse's phone sends its position; the family's map reads it.
export const trackNurse = (base, q) => call(base, `/app/track?${new URLSearchParams(q)}`);
// Visit ratings (src/ui/rating.js): the next nurse visit to rate, and the family's stars.
export const ratingDue = (base, q) => call(base, `/app/rating?${new URLSearchParams(q)}`);
export const ratingSend = (base, body) => post(base, '/app/rating', body);

export const fetchState = (base, customerId) => call(base, `/app/state?customer=${encodeURIComponent(customerId)}`);
export const fetchVersion = (base, customerId) => call(base, `/version?customer=${encodeURIComponent(customerId)}`).then((r) => r.version);
// Experts with a Cal.com link: real free times, and booking / moving a session on Cal.com (through the server).
export const calSlots = (base, pro, start, end) => call(base, `/app/cal/slots?${new URLSearchParams({ pro, start, end })}`).then((r) => r.slots);
export const pushState = (base, db, baseVersion) => call(base, '/app/state', { method: 'PUT', body: JSON.stringify({ db, baseVersion }) });
// A booking action run by the server (it checks prices, payments and free nurses, then saves).
export const postAction = (base, body) => call(base, '/app/act', { method: 'POST', body: JSON.stringify(body) });
// Razorpay, step 1: the server prices the booking and makes an order for Razorpay Checkout (see server/api.mjs).
export const payOrder = (base, body) => post(base, '/app/pay/order', body);
// How far the family got in booking (server keeps the furthest step). Nothing to do if it fails.
export const sendStep = (base, body) => post(base, '/app/step', body).catch(() => {});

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

// Push alerts on the phone app: once signed in, the page asks the app shell (mobile/App.js) for the phone's push token
// and registers it for this family. Sign-out removes it, so a shared phone stops getting this family's alerts.
const PUSH_KEY = 'cradlewell:push';
export function registerPush(base, customerId) {
  if (typeof window === 'undefined' || !window.ReactNativeWebView) return;
  window.cradlewellPush = (pushToken) => {
    if (!pushToken) return; // no permission, Expo Go, or no EAS project yet
    try { localStorage.setItem(PUSH_KEY, pushToken); } catch { /* storage blocked */ }
    call(base, '/app/device', { method: 'POST', body: JSON.stringify({ customer: customerId, token: pushToken }) }).catch(() => {});
  };
  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'push' }));
}
export function forgetPush(base, customerId) {
  let pushToken = null;
  try { pushToken = localStorage.getItem(PUSH_KEY); localStorage.removeItem(PUSH_KEY); } catch { /* storage blocked */ }
  if (pushToken && base != null && customerId) {
    call(base, '/app/device', { method: 'POST', body: JSON.stringify({ customer: customerId, token: pushToken, remove: true }) }).catch(() => {});
  }
}

// Sign out on the server too: the account's sign-in stops working on every phone (see /api/app/logout).
export function signOutServer(base, customerId) {
  if (base != null && customerId) call(base, '/app/logout', { method: 'POST', body: JSON.stringify({ customer: customerId }) }).catch(() => {});
}

// Chat between a family and a nurse who visits them (server/api.mjs). Family: the session token; nurse: her nurse token.
export const chatContact = (base, q) => call(base, `/app/chat/contact?${new URLSearchParams(q)}`);
export const chatRead = (base, q) => call(base, `/app/chat?${new URLSearchParams(q)}`);
export const chatSend = (base, body) => call(base, '/app/chat', { method: 'POST', body: JSON.stringify(body) });
// Chat: send a file ({ name, data: base64 }), edit or delete the family's own message, pin or unpin any message.
export const chatFile = (base, body) => call(base, '/app/chat/file', { method: 'POST', body: JSON.stringify(body) });
export const chatEdit = (base, body) => call(base, '/app/chat/edit', { method: 'POST', body: JSON.stringify(body) });
export const chatDelete = (base, body) => call(base, '/app/chat/delete', { method: 'POST', body: JSON.stringify(body) });
export const chatPin = (base, body) => call(base, '/app/chat/pin', { method: 'POST', body: JSON.stringify(body) });
