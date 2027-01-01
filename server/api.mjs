// REST API: /api/app/* for the phone app (sync), /api/admin/* for the dashboard (login required).
import { randomBytes, randomUUID, timingSafeEqual, createHash, createHmac, scrypt } from 'node:crypto';
import { writeFile, mkdir, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { connect, db, insertPro, proToRow, bumpVersion } from './db.mjs';
import { mailOn, sendMail, outbox } from './mail.mjs';
import { familyPins, missedPins, heldVisits } from './visit-codes.mjs';
import { razorpayOn, createOrder, fetchPayment, orderPayments, capturePayment, refundPayment, signatureOk, methodLabel, paymentRef } from './razorpay.mjs';
import {
  sessionToken, tokenClaim, tokenValid, bearer, signupTicket, readSignupTicket,
  cleanMobile, cleanEmail, cleanName, rateLimit, clientIp, newAccountData,
  sendCode, useCode, lastTestCode,
} from './accounts.mjs';
import { loadPros, loadServices, loadOffers, loadLeaves, allShifts, shiftRow, loadCustomer, saveCustomer, onNewNotifications, saveProfile, changeCustomer, sharedFor, googleBusy, currentVersion, appVersion, adminVersion, tx } from './repo.mjs';
import { coverNeeds, coverCandidates, autoPlan, assignCover, moveToExtraDays, coveringFor, nurseCoverMessages, nurseAwayMessage, noCoverMessages } from '../src/lib/cover.js';
import { DEMO_CLOCK, DEMO_MEET_URL, PIN_OPENS_BEFORE_MIN, COMPANY, SHIFT_OPTIONS } from '../src/config.js';
import { addDays, diffDays, dow, toMin, fromMin, absMin, datesBetween, realNowIST, fmtDateRuns, fmtTimeRange, fmtDate, fmtTime } from '../src/lib/dates.js';
import services from '../src/data/services.js';
import packageData from '../src/data/packages.js';
import rules from '../src/data/eligibility.js';
import {
  schedulePackageSession, packageProgress, confirmConsultBooking, confirmNursingBooking, confirmPackageBooking, reserveNurse, nursingRequest,
  requestReplacement, swapYoga, scheduleClasses, rescheduleSession, submitEnquiry, shiftOption, nursingDatesError,
  bookRescueNights, bookSelfShifts, adminMoveSession, adminCancelSession, makeupClass, undoMakeupClass, moveClassSessions,
} from '../src/lib/bookings.js';
import { daySlots, calTimes, slotsOn, worksOn } from '../src/lib/slots.js';
import { classTimes, consultOptions, sessionMinutes, getNursingPackage, nursingPackages, bookingTitle, groupClass, isBuiltIn, sameNamed, getService, CLASS_SERVICES, CLASS_REQUIRED, classDaysFor, MAKEUP_SERVICES, isBuiltInPackage, pregnancyChoices, pregnancyPrice, pregnancySelection, expertIncludes } from '../src/lib/catalog.js';
import { googleParts } from '../src/lib/place.js';
import { invoiceDocument } from '../src/lib/invoice.js';
import { PACKAGE_TARGETS, BANNER_RATIOS, nursingTarget, withOffer } from '../src/lib/offers.js';
import { trackOpen, distanceKm, snapToRoute, tripStatus, TRACK_BEFORE_MIN } from '../src/lib/tracking.js';
import { servedArea } from '../src/lib/areas.js';
import { videoEmbed } from '../src/lib/video.js';
import { calLink, isHashboardUid } from '../src/lib/callink.js';
import { asksFeedback } from '../src/lib/feedback.js';
import { weekOf, hoursOf, hoursForClassChange, slotsFromHours, classMoves } from '../src/lib/classhours.js';

// Real current IST date and time, read on every call. A test server can pin it with CRADLEWELL_FIXED_CLOCK=1.
const now = () => (process.env.CRADLEWELL_FIXED_CLOCK === '1' ? { ...DEMO_CLOCK } : realNowIST());
const nurseCtx = (shifts, leaves) => ({ shifts, leaves, reservations: [], nowMs: 0 });
// Shifts from 90 days ago on: enough for rest times, upcoming cover and "nurses this family already knows", without
// reading every shift ever booked on each dashboard page.
const recentShifts = () => allShifts(addDays(now().date, -90));

// --- helpers --------------------------------------------------------------------------------
const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
const fail = (status, message) => Object.assign(new Error(message), { status });

async function readJson(req, limit = 8 * 1024 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw fail(413, 'Too large.'); chunks.push(c); }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail(400, 'Invalid JSON.'); }
}

// --- admin login (one shared password from .env.local) --------------------------------------------
// The sign-in is a signed cookie, not a list in memory: a server restart (pm2 restart on every update) or a second
// server copy keeps it. The signing key mixes AUTH_SECRET with the admin email and password, so changing either one
// ends every sign-in. Token: <kind>-<expiry ms, base 36>-<random hex>-<signature hex> (also the reset link's token).
const SESSION_HOURS = 12;
const digest = (s) => createHash('sha256').update(String(s)).digest();
const scryptAsync = promisify(scrypt);

// A password set with "Forgot password?" is kept in the database (admin_password: a scrypt hash), so every server copy
// (pm2 cluster) and every restart uses it, also when ADMIN_PASSWORD comes from pm2's own settings. It counts while
// ADMIN_PASSWORD stays what it was at the reset: changing ADMIN_PASSWORD by hand and restarting picks that one again.
// Each copy reads it at most every 5 seconds, and always on sign-in, "Forgot password?" and the reset itself.
let saved = { row: null, at: 0 };
const envMark = () => createHmac('sha256', process.env.AUTH_SECRET).update(`admin-env:${process.env.ADMIN_PASSWORD ?? ''}`).digest('hex');
async function loadSavedPassword(fresh = false) {
  if (!fresh && Date.now() - saved.at < 5e3) return;
  try {
    await connect();
    const [[row]] = await db().query('SELECT hash, env_mark FROM admin_password WHERE id = 1');
    saved = { row: row ?? null, at: Date.now() };
  } catch { saved.at = Date.now(); } // database down: keep what this copy knew, try again in 5 seconds
}
const savedHash = () => (saved.row && saved.row.env_mark === envMark() ? saved.row.hash : null);
async function passwordIs(pw) {
  const h = savedHash();
  if (!h) return !!process.env.ADMIN_PASSWORD && timingSafeEqual(digest(pw), digest(process.env.ADMIN_PASSWORD));
  const [, salt, hex] = h.split(':');
  return timingSafeEqual(await scryptAsync(String(pw), Buffer.from(salt, 'hex'), 32), Buffer.from(hex, 'hex'));
}
const adminSig = (s) => createHmac('sha256', process.env.AUTH_SECRET)
  .update(`admin:${(process.env.ADMIN_EMAIL ?? '').toLowerCase()}:${savedHash() ?? process.env.ADMIN_PASSWORD ?? ''}:${s}`).digest('hex');
function adminToken(kind, minutes) {
  const s = `${kind}-${(Date.now() + minutes * 60e3).toString(36)}-${randomBytes(12).toString('hex')}`;
  return `${s}-${adminSig(s)}`;
}
function adminTokenOk(token, kind) {
  const m = /^([a-z]+)-([0-9a-z]+)-([0-9a-f]{24})-([0-9a-f]{64})$/.exec(token ?? '');
  if (!m || m[1] !== kind || parseInt(m[2], 36) < Date.now() || !process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) return false;
  return timingSafeEqual(Buffer.from(adminSig(`${m[1]}-${m[2]}-${m[3]}`), 'hex'), Buffer.from(m[4], 'hex'));
}
// Signed-out and used tokens, until they expire anyway (this server copy; the cookie itself is also cleared).
const spent = new Map();
const spend = (token) => {
  const until = parseInt(token.split('-')[1], 36);
  for (const [t, u] of spent) if (u < Date.now()) spent.delete(t);
  spent.set(token, until);
};
// Over HTTPS (PUBLIC_URL https://…, or a trusted proxy that says so) the cookie is never sent over plain HTTP.
const secure = (req) => (/^https:/i.test(process.env.PUBLIC_URL ?? '') || (process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-proto'] === 'https') ? '; Secure' : '');
const cookieToken = (req) => (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith('cw_admin='))?.slice(9);
function isAdmin(req) {
  const t = cookieToken(req);
  return adminTokenOk(t, 'session') && !spent.has(t);
}
// Changes made with the care team's sign-in must come from the dashboard's own page. The browser says where a request
// comes from (Sec-Fetch-Site, Origin): another website is refused, also another *.cradlewell.com one (the cookie counts
// those as the same site). A body must be JSON: a plain form or a text/plain post from another page cannot send that.
const ownHosts = (req) => [req.headers.host, process.env.TRUST_PROXY === '1' ? req.headers['x-forwarded-host'] : null,
  (() => { try { return new URL(process.env.PUBLIC_URL).host; } catch { return null; } })()].filter(Boolean);
function fromDashboard(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (origin) { let host; try { host = new URL(origin).host; } catch { return false; } if (!ownHosts(req).includes(host)) return false; }
  const type = req.headers['content-type'];
  return !type || /^application\/json\b/i.test(type);
}
const writes = (req) => !['GET', 'HEAD', 'OPTIONS'].includes(req.method);

// --- routing ----------------------------------------------------------------------------------
const routes = [];
const route = (method, pattern, handler, { admin = true } = {}) => {
  const keys = [];
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
  routes.push({ method, re, keys, handler, admin });
};

// The phone app (Expo WebView) calls from another origin: allow it for the app endpoints only.
// Admin endpoints use a same-site cookie and get no CORS headers.
const PUBLIC = /^\/api\/(app\/|version$|health$)/;

export async function handleApi(req, res, url) {
  if (PUBLIC.test(url.pathname)) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  }
  const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
  if (!r) return send(res, 404, { error: 'Not found.' });
  try {
    // A broken address (e.g. "%E0") is a bad request, never a crash.
    let params;
    try { params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(url.pathname.match(r.re)[i + 1])])); } catch { throw fail(400, 'Bad address.'); }
    if (cookieToken(req)) await loadSavedPassword();
    if (r.admin && !isAdmin(req)) return send(res, 401, { error: 'Please sign in.' });
    const p = url.pathname;
    if (p.startsWith('/api/admin/') && writes(req) && !fromDashboard(req)) return send(res, 403, { error: 'This change must be made from the dashboard.' });
    if (r.handler.needsDb !== false) {
      try { await connect(); } catch (e) { return send(res, 503, { error: `Database not connected (${e.code ?? e.message}). Start MySQL with: npm run db` }); }
    }
    // Sign-in forms (the app's and the dashboard's) are small; the app's data is under 1 MB; chat files (10 MB, sent as
    // base64) and admin photo uploads are bigger.
    // A chat file upload without a valid family sign-in (checked, not just read) is refused before its (up to 14 MB) body
    // is read into memory.
    if (p === '/api/app/chat/file' && req.method === 'POST' && !await familyFromToken(req) && !isAdmin(req)) return send(res, 401, { error: 'Please sign in again.' });
    const maxBody = /^\/api\/app\/otp/.test(p) || (!r.admin && p.startsWith('/api/admin/')) ? 16e3 : p === '/api/app/chat/file' ? 14e6 : p.startsWith('/api/app/') ? 1e6 : 8e6;
    const body = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await readJson(req, maxBody) : {};
    const out = await r.handler({ req, res, params, query: url.searchParams, body });
    if (out !== undefined) send(res, 200, out);
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status ?? 500, { error: e.status ? e.message : 'Something went wrong on the server.' });
  }
}

const noDb = (fn) => Object.assign(fn, { needsDb: false });

// ===== Phone app ===============================================================================
route('GET', '/api/health', noDb(async () => {
  try { await connect(); return { ok: true, db: true }; } catch (e) { return { ok: true, db: false, error: e.code ?? e.message }; }
}), { admin: false });

// ?customer=<id> (with that family's sign-in): the phone's version. Without: the dashboard's.
route('GET', '/api/version', async ({ req, query }) => {
  const id = query.get('customer');
  if (!id) return { version: await adminVersion() };
  await ownOnly(req, id);
  return { version: await appVersion(id) };
}, { admin: false });

route('GET', '/api/app/state', async ({ req, query }) => {
  const id = query.get('customer');
  if (!id) throw fail(400, 'customer is required.');
  await ownOnly(req, id);
  return { version: await appVersion(id), customer: hideCalIds(await loadCustomer(id)), shared: await sharedOut(id) };
}, { admin: false });

// The family's app gets no Cal.com booking IDs (calUid, calSeatUid): with one, Cal.com's public API can cancel or move the
// booking, and a group class's ID is the same for every family in it. The app only needs to know a session is on Cal.com.
const hideCalIds = (v) => (Array.isArray(v) ? v.map(hideCalIds) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'calSeatUid').map(([k, x]) => [k, k === 'calUid' ? (x ? 'cal' : x) : hideCalIds(x)])) : v);

// Other families' busy times, plus this family's check-in / check-out PINs for nurse visits.
const sharedOut = async (id) => ({ ...await sharedFor(id, addDays(now().date, -1)), visitPins: await familyPins(id, now().date, now()) });

// ===== Nurses ======================================================================================================
// Nurses use only the nurse app, which talks to its own server (nurse.cradlewell.com, repo Cradlewell-Nurse): her
// sign-in, visits, PIN check-in / check-out, live location and chat. Both servers share this database.
const mobile10 = (v) => String(v ?? '').replace(/\D/g, '').slice(-10);

// Push alerts through Expo's push service (EXPO_PUSH_URL: a stand-in for tests). Android needs the app's Firebase (FCM V1)
// key uploaded to EAS once; until then Expo answers an error and the alert is skipped (the message is still saved).
// Answers true when Expo accepted the alert for at least one of her phones.
// Only an active nurse's phones (a nurse taken off the team gets no more family messages or addresses).
const pushNurse = async (nurseId, msg) => {
  const [[n]] = await db().query("SELECT id FROM professionals WHERE id = ? AND kind = 'nurse' AND active = 1", [String(nurseId ?? '')]).catch(() => [[null]]);
  return n ? pushTo('nurse_devices', 'nurse_id', nurseId, msg, 'Nurse') : false;
};
// The same for a family's phones (the Cradlewell app): their new notifications and nurses' chat messages.
const pushFamily = (customerId, msg) => pushTo('customer_devices', 'customer_id', customerId, msg, 'Family');
async function pushTo(table, column, ownerId, { title, body, data }, who) {
  try { // never throws: a failed alert must not break sending the message
    const [rows] = await db().query(`SELECT token FROM ${table} WHERE ${column} = ?`, [ownerId]);
    if (!rows.length) return false;
    const url = process.env.EXPO_PUSH_URL || 'https://exp.host/--/api/v2/push/send';
    const msgs = rows.map((r) => ({ to: r.token, title, body, data, sound: 'default', priority: 'high', channelId: 'default' }));
    const res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(msgs) });
    const out = await res.json().catch(() => ({}));
    const gone = (out?.data ?? []).map((x, i) => (x?.details?.error === 'DeviceNotRegistered' ? rows[i].token : null)).filter(Boolean);
    if (gone.length) await db().query(`DELETE FROM ${table} WHERE token IN (?)`, [gone]);
    const bad = (out?.data ?? []).find((x) => x?.status === 'error' && x?.details?.error !== 'DeviceNotRegistered');
    if (bad || !res.ok) console.log(`${who} push failed:`, bad?.message ?? res.status);
    return res.ok && (out?.data ?? []).some((x) => x?.status === 'ok');
  } catch (e) { console.log(`${who} push failed:`, e.message); return false; }
}
// A family's new in-app notifications (booking confirmed, nurse arriving, nurse changed …) also reach their phone.
// At most the 3 newest of one change, so a big change never floods the phone. Tapping opens the notification's screen.
onNewNotifications((customerId, notes) => {
  for (const n of notes.slice(0, 3)) {
    pushFamily(customerId, { title: n.title ?? 'Cradlewell', body: n.body ?? '', data: { type: n.type ?? 'notification', link: n.link ?? '/notifications' } });
  }
});

// ===== Live nurse tracking (rules: src/lib/tracking.js) =========================================================
// Shifts from yesterday (a night shift may still be going) to today, with check-in / check-out times.
// arrived_at: she reached the home (nurse_arrivals). The map stays on until she checks in with the family's PIN.
const trackShifts = (where, args, today) => db().query(`SELECT s.booking_id, s.date, s.start, s.end, s.nurse_id, s.customer_id, c.checked_in_at, c.checked_out_at, a.arrived_at
  FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date
  LEFT JOIN nurse_arrivals a ON a.booking_id = s.booking_id AND a.date = s.date
  WHERE ${where} AND s.date BETWEEN ? AND ?`, [...args, addDays(today, -1), today]).then(([rows]) => rows);
const nurseLocation = (id) => db().query('SELECT * FROM nurse_locations WHERE nurse_id = ?', [id]).then(([[r]]) => r ?? null);
// The family's home for a booking: { lat, lng } when the address was chosen on the map, else null.
async function homeOf(bookingId) {
  const [[b]] = await db().query('SELECT data FROM bookings WHERE id = ?', [bookingId]);
  const a = (typeof b?.data === 'string' ? JSON.parse(b.data) : b?.data)?.address;
  return a?.lat != null && a?.lng != null ? { lat: Number(a.lat), lng: Number(a.lng) } : null;
}

// Road route from her live phone GPS position to the family's home, from Google (Routes API, GOOGLE_GEOCODE_KEY, the same
// key as the address lookup; one paid request each time): by two-wheeler, with today's traffic. Asked once when she sets
// out, and again only when she leaves the route by more than 80 m (at most every 30 seconds): "route recalculated".
// Time left: the metres still to go at the speed Google expects on that route (traffic included). Without a route (no
// key, Google not reachable): roads about 1.35 times the straight line at about 18 km/h.
// shortcut: routes are kept in this server's memory (one server); several servers would share them in Redis.
const OFF_ROUTE_M = 80;
const roadRoutes = new Map(); // `${bookingId}|${date}` -> { line, secPerM, tried (ms), reroutedAt (ms) | null }
let routeWarned = false;
async function googleRoute(from, to) {
  const key = process.env.GOOGLE_GEOCODE_KEY;
  if (!key) return null;
  const at = (p) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
  const r = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline' },
    body: JSON.stringify({ origin: at(from), destination: at(to), travelMode: 'TWO_WHEELER', routingPreference: 'TRAFFIC_AWARE' }),
  }).catch(() => null);
  const x = r?.ok ? (await r.json().catch(() => null))?.routes?.[0] : null;
  const line = x?.polyline?.encodedPolyline ? decodePolyline(x.polyline.encodedPolyline) : [];
  if (line.length > 1) return { line, secPerM: x.distanceMeters > 0 ? parseFloat(x.duration) / x.distanceMeters : 0.2 };
  if (!routeWarned) { routeWarned = true; console.log(`Google route lookup failed (${r?.status ?? 'no answer'}); tracking shows estimates without a route line. Turn on the Routes API for GOOGLE_GEOCODE_KEY.`); }
  return null;
}
// Google's encoded polyline -> [{ lat, lng }] (developers.google.com/maps/documentation/utilities/polylinealgorithm).
function decodePolyline(s) {
  const out = []; let i = 0, lat = 0, lng = 0;
  const next = () => { let shift = 0, v = 0, b; do { b = s.charCodeAt(i++) - 63; v |= (b & 31) << shift; shift += 5; } while (b >= 32 && i < s.length); return v & 1 ? ~(v >> 1) : v >> 1; };
  while (i < s.length) { lat += next(); lng += next(); out.push({ lat: lat / 1e5, lng: lng / 1e5 }); }
  return out;
}
const estimate = (from, to) => { const m = distanceKm(from, to) * 1350; return { leftM: Math.round(m), sec: Math.round(m / 5) }; }; // 18 km/h = 5 m/s

// The trip for one visit now: her position (dot, on the road when on the route), the route still to go (line),
// metres and seconds left, offRoute (she left the route and the new one is not there yet), rerouted (a new route
// within the last minute), status.
async function tripNow(s, home, live) {
  const checkedIn = !!s.checked_in_at;
  if (!home || !live || checkedIn) return { dot: live, line: null, leftM: null, sec: null, offRoute: false, rerouted: false, status: tripStatus({ checkedIn, live }) };
  const key = `${s.booking_id}|${s.date}`;
  let r = roadRoutes.get(key);
  let snap = r?.line ? snapToRoute(live, r.line) : null;
  if ((!snap || snap.offM > OFF_ROUTE_M) && !(r && Date.now() - r.tried < 30e3)) {
    r = { line: r?.line ?? null, secPerM: r?.secPerM ?? 0.2, reroutedAt: r?.reroutedAt ?? null, tried: Date.now() };
    if (roadRoutes.size > 2000) roadRoutes.clear();
    roadRoutes.set(key, r); // before asking, so updates arriving meanwhile do not ask again
    const found = await googleRoute(live, home);
    if (found) { if (r.line) r.reroutedAt = Date.now(); r.line = found.line; r.secPerM = found.secPerM; snap = snapToRoute(live, found.line); }
  }
  const rerouted = !!r?.reroutedAt && Date.now() - r.reroutedAt < 60e3;
  let out;
  if (snap && snap.offM <= OFF_ROUTE_M) {
    out = { dot: snap.point, line: [snap.point, ...r.line.slice(snap.k + 1)], leftM: Math.round(snap.leftM), sec: Math.round(snap.leftM * r.secPerM), offRoute: false };
  } else if (snap) {
    out = { dot: live, line: [snap.point, ...r.line.slice(snap.k + 1)], ...estimate(live, home), offRoute: true }; // the old route, shown faded
  } else out = { dot: live, line: null, ...estimate(live, home), offRoute: false };
  return { ...out, rerouted: rerouted && !out.offRoute, status: tripStatus({ checkedIn, live, leftM: out.leftM, sec: out.sec }) };
}

// The family's map: where their nurse is for one visit, only while its tracking is on.
// Query: customer, booking, date. Answers { open: false, checkedInAt? (HH:MM, she entered the PIN), arrivedAt? } or
// { open: true, nurseName, home, live, km, from, trip, arrivedAt (HH:MM she reached the home, or null) }:
//   home { lat, lng } | null; live { lat, lng (on the road when on the route), accuracy, agoSec } | null;
//   km: straight line from her live position, else from her starting point (whose place is never sent); from: 'live' | 'start' | null;
//   trip { status, line ([{ lat, lng }] still to go) | null, leftM, sec, offRoute, rerouted } (see tripNow).
route('GET', '/api/app/track', async ({ req, query }) => {
  const id = query.get('customer');
  await ownOnly(req, id);
  rateLimit(id, 'track', 60, 60e3); // the map and the visit screen each ask every 3 seconds
  const t = now();
  const s = (await trackShifts('s.customer_id = ? AND s.booking_id = ? AND s.date = ?', [id, query.get('booking'), query.get('date')], t.date))[0];
  if (s?.checked_in_at) return { open: false, checkedInAt: s.checked_in_at.slice(11, 16) }; // she checked in with the PIN: tracking is over
  // Reaching the home does not end it: the family keeps the map until she checks in.
  const arrivedAt = s?.arrived_at ? s.arrived_at.slice(11, 16) : null;
  if (!s || !trackOpen(s, null, t)) return { open: false, ...(arrivedAt && { arrivedAt }) };
  const [[pro]] = await db().query('SELECT name FROM professionals WHERE id = ?', [s.nurse_id]);
  const home = await homeOf(s.booking_id);
  const loc = await nurseLocation(s.nurse_id);
  // A position from before this visit's tracking began belongs to another day: not shown.
  const since = Date.now() - (absMin(t.date, t.time) - (absMin(s.date, s.start) - TRACK_BEFORE_MIN)) * 60e3;
  const start = loc?.start_lat != null ? { lat: Number(loc.start_lat), lng: Number(loc.start_lng) } : null;
  // Her live position shows only once she is more than 300 m from her starting point (normally her own home), so the
  // family never sees where she lives, only that she has not set out yet. Near the family's own home (within 300 m) or
  // once she has reached it, it always shows: she is at their door, whatever her starting point (it may be close by).
  const fresh = loc?.at_ms != null && Number(loc.at_ms) >= since ? { lat: Number(loc.lat), lng: Number(loc.lng) } : null;
  const atDoor = fresh && (arrivedAt || (home && distanceKm(fresh, home) <= 0.3));
  const raw = fresh && (atDoor || !start || distanceKm(fresh, start) > 0.3) ? fresh : null;
  const trip = await tripNow(s, home, raw);
  const live = raw && { ...trip.dot, accuracy: loc.accuracy, agoSec: Math.max(0, Math.round((Date.now() - Number(loc.at_ms)) / 1000)) };
  const from = raw ? 'live' : start ? 'start' : null;
  const km = home && from ? Math.round(distanceKm(raw ?? start, home) * 10) / 10 : null;
  return { open: true, nurseName: pro?.name ?? 'Your nurse', home, live, km, from, arrivedAt, trip: { status: arrivedAt ? 'arriving' : trip.status, line: trip.line, leftM: trip.leftM, sec: trip.sec, offRoute: trip.offRoute, rerouted: trip.rerouted } };
}, { admin: false });

// ===== Visit feedback: the nurse's 1 to 5 stars and what she could do better, asked as soon as she checks out =====
// Asked for the first visit of a plan (a booking with its extra days), then every 3rd visit and the last one
// (asksFeedback, src/lib/feedback.js). The family's app covers every screen with the question until Submit or Cancel;
// Cancel skips that visit (visit_rating_skips). Visits checked out more than RATE_WITHIN_DAYS ago are not asked any more,
// so a family back after a long break is not met by a long queue.
const RATE_WITHIN_DAYS = 7;
// GET /api/app/rating?customer -> { visit: { bookingId, date, start, end, nurseId, nurseName } | null }: the oldest visit due.
route('GET', '/api/app/rating', async ({ req, query }) => {
  const id = query.get('customer');
  await ownOnly(req, id);
  rateLimit(id, 'rating-read', 30, 60e3);
  const t = now(); const at = `${t.date} ${t.time}:00`;
  const [open] = await db().query(`SELECT c.booking_id, c.date, c.checked_out_by AS nurse_id, s.start, s.end, p.name, COALESCE(b.extends_booking_id, b.id) AS plan
    FROM shift_checks c JOIN bookings b ON b.id = c.booking_id AND b.customer_id = ?
    LEFT JOIN visit_ratings r ON r.booking_id = c.booking_id AND r.date = c.date
    LEFT JOIN visit_rating_skips k ON k.booking_id = c.booking_id AND k.date = c.date
    LEFT JOIN nurse_shifts s ON s.booking_id = c.booking_id AND s.date = c.date
    LEFT JOIN professionals p ON p.id = c.checked_out_by
    WHERE r.booking_id IS NULL AND k.booking_id IS NULL AND c.checked_out_at IS NOT NULL AND c.checked_out_at >= DATE_SUB(?, INTERVAL ? DAY)
    ORDER BY c.checked_out_at`, [id, at, RATE_WITHIN_DAYS]);
  if (!open.length) return { visit: null };
  // Each plan's visit days: its nurse shifts, plus the days checked in (in case a shift row has gone since).
  const [days] = await db().query(`SELECT COALESCE(b.extends_booking_id, b.id) AS plan, s.date FROM nurse_shifts s JOIN bookings b ON b.id = s.booking_id
    WHERE b.customer_id = ? AND (b.status IS NULL OR b.status <> 'cancelled')
    UNION SELECT COALESCE(b.extends_booking_id, b.id), c.date FROM shift_checks c JOIN bookings b ON b.id = c.booking_id WHERE b.customer_id = ?`, [id, id]);
  const v = open.find((o) => asksFeedback([...new Set(days.filter((d) => d.plan === o.plan).map((d) => d.date))].sort(), o.date));
  return { visit: v ? { bookingId: v.booking_id, date: v.date, start: v.start, end: v.end, nurseId: v.nurse_id, nurseName: v.name ?? 'your nurse' } : null };
}, { admin: false });
// "What could {nurse} do better?": one choice (labels in src/lib/feedback.js); 'other' needs a few words.
const NURSE_TOPICS = ['behaviour', 'hygiene', 'punctuality', 'feeding', 'satisfied', 'other'];
// POST /api/app/rating { customer, booking, date, stars (1-5), choice?, reason? (with 'other', up to 500 characters) } -> { ok }
// or { customer, booking, date, skip: true }: the family cancelled, that visit is not asked again.
route('POST', '/api/app/rating', async ({ req, body }) => {
  const id = body?.customer;
  await ownOnly(req, id);
  rateLimit(id, 'rating-send', 20, 60e3);
  const [[c]] = await db().query(`SELECT c.booking_id, c.date, c.checked_out_by FROM shift_checks c JOIN bookings b ON b.id = c.booking_id AND b.customer_id = ?
    WHERE c.booking_id = ? AND c.date = ? AND c.checked_out_at IS NOT NULL`, [id, String(body?.booking ?? ''), String(body?.date ?? '')]);
  if (!c) throw fail(404, 'This visit is not finished yet.');
  if (body?.skip === true) {
    await db().query('INSERT IGNORE INTO visit_rating_skips (booking_id, date, customer_id, created_ms) VALUES (?,?,?,?)', [c.booking_id, c.date, id, Date.now()]);
    return { ok: true };
  }
  const stars = Number(body?.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw fail(400, 'Please choose 1 to 5 stars.');
  const choice = NURSE_TOPICS.includes(body?.choice) ? body.choice : null;
  const reason = choice === 'other' && typeof body?.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
  if (choice === 'other' && !reason) throw fail(400, 'Please tell us what went wrong.');
  // A second tap (or a second phone) keeps the first answer.
  await db().query(`INSERT IGNORE INTO visit_ratings (booking_id, date, customer_id, nurse_id, stars, choice, reason, created_ms)
    VALUES (?,?,?,?,?,?,?,?)`, [c.booking_id, c.date, id, c.checked_out_by, stars, choice, reason || null, Date.now()]);
  return { ok: true };
}, { admin: false });
// GET /api/admin/ratings -> [{ nurseId, bookingId, date, start, end, shift (day | night | ''), family, area, stars, choice, reason, at, ratedOn }], newest first.
// date: the visit; ratedOn: the day (IST) the family sent it.
route('GET', '/api/admin/ratings', async () => {
  const [rows] = await db().query(`SELECT r.*, cu.name AS family, cu.area, s.start, s.end, s.shift_type FROM visit_ratings r
    LEFT JOIN customers cu ON cu.id = r.customer_id
    LEFT JOIN nurse_shifts s ON s.booking_id = r.booking_id AND s.date = r.date
    ORDER BY r.created_ms DESC`);
  return rows.map((r) => ({ nurseId: r.nurse_id, bookingId: r.booking_id, date: r.date, start: r.start, end: r.end, shift: r.shift_type ?? '', family: r.family ?? 'Removed family', area: r.area ?? '',
    stars: r.stars, choice: r.choice, reason: r.reason, at: Number(r.created_ms), ratedOn: new Date(Number(r.created_ms) + 330 * 60e3).toISOString().slice(0, 10) }));
});

// ===== Admin: travel allowance: the bills and requests nurses send from the nurse app ==================================
// The nurse server (its travel.mjs) writes nurse_travel_bills and nurse_travel_requests in this same database; this
// dashboard reads them and decides. A submitted bill counts at once when its amount was read, its date matches, it is
// not a copy and is under the limit for one bill, and she has no open request for that day; otherwise it waits for
// approval. Her requests wait for approval too; an approved request with an amount is money, as on the nurse server.
const BILL_LIMIT = Number(process.env.TRAVEL_BILL_LIMIT ?? 500); // the nurse server's limit for one bill
const noTable = (e) => { if (e.errno === 1146) return [[]]; throw e; }; // the nurse server has not made the tables yet
const REQUEST_LABELS = { date: 'Bill dated a different day', nobill: 'Travelled without a bill', amount: 'Amount read is wrong',
  unread: 'Bill could not be read', limit: 'Allow more than the limit' };
const money2 = (v) => (v == null ? null : Math.round(Number(v) * 100) / 100);
async function travelAll() {
  const [bills] = await db().query(`SELECT id, nurse_id, date, status, amount, ocr_state, ocr_amount, ocr_date, copy_of, note
    FROM nurse_travel_bills WHERE status <> 'draft' ORDER BY date DESC, id DESC`).catch(noTable);
  // has_photo: she sent a photo with the request (the nurse server keeps it in nurse_travel_request_photos; until that
  // table is made, the requests are read without it).
  const REQ = 'SELECT r.id, r.nurse_id, r.date, r.type, r.other, r.details, r.amount, r.status, r.reply';
  const [reqs] = await db().query(`${REQ}, EXISTS(SELECT 1 FROM nurse_travel_request_photos x WHERE x.request_id = r.id) AS has_photo
    FROM nurse_travel_requests r ORDER BY r.date DESC, r.id DESC`)
    .catch((e) => (e.errno === 1146 ? db().query(`${REQ} FROM nurse_travel_requests r ORDER BY r.date DESC, r.id DESC`).catch(noTable) : Promise.reject(e)));
  const open = new Set(reqs.filter((r) => r.status === 'open').map((r) => `${r.nurse_id}|${r.date}`));
  // A request asking for the amount of a bill she sent that day (not sent back): maybe the same bill twice.
  const billed = new Set(bills.filter((b) => b.status !== 'returned').map((b) => `${b.nurse_id}|${b.date}|${money2(b.amount ?? b.ocr_amount)}`));
  return {
    bills: bills.map((b) => {
      const read = money2(b.ocr_amount);
      const why = b.status !== 'pending' ? '' : open.has(`${b.nurse_id}|${b.date}`) ? 'She sent a request for this day'
        : b.ocr_state === 'waiting' ? 'Still being read' : read == null ? 'Amount could not be read' : b.copy_of ? 'Same as a bill uploaded before'
        : b.ocr_date && b.ocr_date !== b.date ? `Bill is dated ${b.ocr_date}` : BILL_LIMIT > 0 && read > BILL_LIMIT ? `Over the ₹${BILL_LIMIT} limit for one bill` : '';
      const state = ['approved', 'paid'].includes(b.status) || (b.status === 'pending' && !why) ? 'added' : b.status === 'pending' ? 'waiting' : 'rejected';
      return { id: b.id, nurseId: b.nurse_id, date: b.date, state, paid: b.status === 'paid', amount: money2(b.amount) ?? read, read, why, note: b.note ?? '' };
    }),
    requests: reqs.map((r) => ({ id: r.id, nurseId: r.nurse_id, date: r.date, type: r.type, label: r.type === 'other' ? r.other : REQUEST_LABELS[r.type] ?? r.type,
      details: r.details, amount: money2(r.amount), status: r.status === 'open' ? 'waiting' : ['accepted', 'paid'].includes(r.status) ? 'approved' : 'rejected',
      paid: r.status === 'paid', reply: r.reply ?? '', hasPhoto: !!r.has_photo, sameBill: r.amount != null && billed.has(`${r.nurse_id}|${r.date}|${money2(r.amount)}`) })),
  };
}
// GET /api/admin/travel -> { bills: [{ id, nurseId, date, state: added | waiting | rejected, paid, amount, read, why, note }],
//   requests: [{ id, nurseId, date, type, label, details, amount, status: waiting | approved | rejected, paid, reply, hasPhoto, sameBill }] }
route('GET', '/api/admin/travel', travelAll);
// GET /api/admin/travel/count -> { waiting }: bills and requests waiting for approval (the sidebar badge).
route('GET', '/api/admin/travel/count', async () => {
  const t = await travelAll();
  return { waiting: t.bills.filter((b) => b.state === 'waiting').length + t.requests.filter((r) => r.status === 'waiting').length };
});
// GET /api/admin/travel/photo?id -> the bill photo.
route('GET', '/api/admin/travel/photo', async ({ res, query }) => {
  const [[b]] = await db().query('SELECT photo FROM nurse_travel_bills WHERE id = ?', [Number(query.get('id')) || 0]).catch(noTable);
  if (!b?.photo) throw fail(404, 'Photo not found.'); // also a photo let go 90 days after the bill was paid
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': b.photo.length, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
  res.end(b.photo);
});
// GET /api/admin/travel/request-photo?id -> the photo she sent with a request.
route('GET', '/api/admin/travel/request-photo', async ({ res, query }) => {
  const [[p]] = await db().query('SELECT photo FROM nurse_travel_request_photos WHERE request_id = ?', [Number(query.get('id')) || 0]).catch(noTable);
  if (!p?.photo) throw fail(404, 'Photo not found.');
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': p.photo.length, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
  res.end(p.photo);
});
// POST /api/admin/travel/bill { id, approve: true, amount } | { id, approve: false, note } -> { ok }: a waiting bill.
route('POST', '/api/admin/travel/bill', async ({ body }) => {
  const id = Number(body?.id) || 0;
  if (body?.approve === true) {
    const amount = Number(body?.amount);
    if (!/^\d{1,5}(\.\d{1,2})?$/.test(String(body?.amount ?? '').trim()) || amount <= 0 || amount > 20000) throw fail(400, 'Type the amount in rupees (for example 41.50), up to 20,000.');
    const [r] = await db().query("UPDATE nurse_travel_bills SET status = 'approved', amount = ?, note = NULL, decided_at = NOW() WHERE id = ? AND status = 'pending' AND copy_of IS NULL", [amount, id]);
    if (!r.affectedRows) throw fail(409, 'This bill was already answered, or it is a copy of another bill (reject it). Reload the page.');
    return { ok: true };
  }
  const note = String(body?.note ?? '').trim().slice(0, 200);
  if (note.length < 3) throw fail(400, 'Write why the bill is rejected, for example: too blurry to read.');
  const [r] = await db().query("UPDATE nurse_travel_bills SET status = 'returned', amount = NULL, note = ?, decided_at = NOW() WHERE id = ? AND status = 'pending'", [note, id]);
  if (!r.affectedRows) throw fail(409, 'This bill was already answered. Reload the page.');
  await db().query('UPDATE nurse_travel_bills SET copy_of = NULL WHERE copy_of = ?', [id]);
  return { ok: true };
});
// POST /api/admin/travel/request { id, approve, amount (the amount shown, null for none), reply? } -> { ok }: an open
// request (a reply is needed to reject). An approved request with an amount adds that amount, so it is approved only
// while its amount is still the one the care team saw (the nurse server could change it meanwhile).
route('POST', '/api/admin/travel/request', async ({ body }) => {
  const reply = String(body?.reply ?? '').trim().slice(0, 200);
  const approve = body?.approve === true;
  if (!approve && reply.length < 3) throw fail(400, 'Write why the request is rejected.');
  const shown = body?.amount == null ? null : money2(body.amount);
  if (approve && shown != null && !Number.isFinite(shown)) throw fail(400, 'Reload the page and try again.');
  const [r] = await db().query(`UPDATE nurse_travel_requests SET status = ?, reply = ?, decided_at = NOW() WHERE id = ? AND status = 'open'${approve ? ' AND ROUND(amount, 2) <=> ?' : ''}`,
    [approve ? 'accepted' : 'declined', reply || null, Number(body?.id) || 0, ...(approve ? [shown] : [])]);
  if (!r.affectedRows) throw fail(409, approve ? 'This request was already answered, or its amount changed. Reload the page.' : 'This request was already answered. Reload the page.');
  return { ok: true };
});

// ===== Chat: a family and the nurses who visit them (any time) =====================================================
// Messages between a family and a nurse who has (or had) a shift with them, kept in chat_messages. Open 24/7.
// Text, files (chat_files: photo, PDF or Word, up to 10 MB), edits, deletes and one pinned message per chat. Messages
// and their files are deleted 48 hours after they were sent (sweepChats, every hour).
// Each side reads the latest 200 messages every few seconds (so edits and deletes show); reading marks the other side's
// messages read. The phone button calls the nurse's own number (decided 2026-12-12), given only to her families.
// An expert chats with families who have a session with them (not cancelled); they answer on the experts dashboard's
// Messages tab, which writes to this same table (sender 'expert', nurse_id = the expert's id).
const chatPair = async (customerId, nurseId) => (await db().query(
  `SELECT 1 FROM nurse_shifts s JOIN bookings b ON b.id = s.booking_id WHERE s.customer_id = ? AND s.nurse_id = ? AND b.status <> 'cancelled'
   UNION ALL SELECT 1 FROM sessions WHERE customer_id = ? AND pro_id = ? AND status <> 'cancelled' LIMIT 1`,
  [customerId, nurseId, customerId, nurseId]))[0].length > 0;
const chatBody = (body) => {
  const text = String(body?.text ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) throw fail(400, 'Type a message.');
  if (text.length > 1000) throw fail(400, 'Messages can be up to 1000 characters.');
  return text;
};
// A chat file opens through a link signed for 24 hours, so an <img> or a new tab can load it without the sign-in header.
const chatFileSig = (id, exp) => createHmac('sha256', process.env.AUTH_SECRET).update(`chat-file:${id}:${exp}`).digest('base64url');
function chatFileOut(id, name, type, size) {
  const exp = Date.now() + 24 * 3600e3;
  return { name, type, size: Number(size), url: `/api/app/chat/file?id=${id}&exp=${exp}&sig=${chatFileSig(id, exp)}` };
}
const CHAT_MSG = `SELECT m.id, m.sender, m.body, m.at_ms, m.read_ms, m.delivered_ms, m.edited_ms, m.pinned_ms, m.deleted_ms, f.name AS file_name, f.type AS file_type, f.size AS file_size
  FROM chat_messages m LEFT JOIN chat_files f ON f.message_id = m.id`;
// status (the sender's ticks): 'sent' (one tick: the nurse is offline), 'delivered' (two ticks: it reached her app),
// 'read' (two green ticks: she opened the chat).
const chatStatus = (r) => (r.read_ms != null ? 'read' : r.delivered_ms != null ? 'delivered' : 'sent');
const chatOut = (r) => (r.deleted_ms != null ? { id: r.id, from: r.sender, text: r.body, atMs: Number(r.at_ms), deleted: true }
  : { id: r.id, from: r.sender, text: r.body, atMs: Number(r.at_ms), edited: r.edited_ms != null, pinned: r.pinned_ms != null, status: chatStatus(r),
    file: r.file_name ? chatFileOut(r.id, r.file_name, r.file_type, r.file_size) : null });
// Messages after id `after` (the latest 200 when after is 0), oldest first; the reader's unread ones from the other side are marked read.
async function chatRead(customerId, nurseId, after, reader) {
  const [rows] = await db().query(`${CHAT_MSG} WHERE m.customer_id = ? AND m.nurse_id = ? AND m.id > ? ORDER BY m.id DESC LIMIT 200`, [customerId, nurseId, Number(after) || 0]);
  const t = Date.now();
  await db().query('UPDATE chat_messages SET read_ms = ?, delivered_ms = COALESCE(delivered_ms, ?) WHERE customer_id = ? AND nurse_id = ? AND sender <> ? AND read_ms IS NULL', [t, t, customerId, nurseId, reader]);
  return rows.reverse().map(chatOut);
}
// The pinned message of a chat, or null.
const chatPinned = async (customerId, nurseId) => {
  const [[r]] = await db().query(`${CHAT_MSG} WHERE m.customer_id = ? AND m.nurse_id = ? AND m.pinned_ms IS NOT NULL AND m.deleted_ms IS NULL ORDER BY m.pinned_ms DESC LIMIT 1`, [customerId, nurseId]);
  return r ? chatOut(r) : null;
};
const chatUnread = async (customerId, nurseId, reader) => (await db().query(
  'SELECT COUNT(*) AS n FROM chat_messages WHERE customer_id = ? AND nurse_id = ? AND sender <> ? AND read_ms IS NULL', [customerId, nurseId, reader]))[0][0].n;
async function chatSend(customerId, nurseId, sender, text) {
  const at = Date.now(); // delivered once her nurse app calls in (the nurse server marks it)
  const [r] = await db().query('INSERT INTO chat_messages (customer_id, nurse_id, sender, body, at_ms) VALUES (?,?,?,?,?)', [customerId, nurseId, sender, text, at]);
  return { id: r.insertId, from: sender, text, atMs: at, status: 'sent' };
}

// Deletes chat messages (and their files) sent more than 48 hours ago. Runs every hour; without MySQL it tries again next time.
const CHAT_KEEP_MS = 48 * 3600e3;
async function sweepChats() {
  const before = Date.now() - CHAT_KEEP_MS;
  await tx(async (conn) => {
    await conn.query('DELETE f FROM chat_files f JOIN chat_messages m ON m.id = f.message_id WHERE m.at_ms < ?', [before]);
    await conn.query('DELETE FROM chat_messages WHERE at_ms < ?', [before]);
  });
}
setInterval(() => connect().then(sweepChats).catch((e) => console.log('Chat clean-up failed:', e.message)), 3600e3).unref();

// Family side. Query/body: customer, nurse.
// GET /api/app/chat/contact -> { name, phone, unread }: the nurse's name and own number, unread messages from her.
route('GET', '/api/app/chat/contact', async ({ req, query }) => {
  const id = query.get('customer'); const nurseId = query.get('nurse');
  await ownOnly(req, id);
  rateLimit(id, 'chat-read', 120, 60e3);
  if (!await chatPair(id, nurseId)) throw fail(404, 'This nurse has no visits with you.');
  const [[pro]] = await db().query('SELECT name, phone, kind FROM professionals WHERE id = ?', [nurseId]);
  // An expert's own number is not given out: the family messages them here.
  const expert = pro?.kind === 'expert';
  return { name: pro?.name ?? (expert ? 'Your expert' : 'Your nurse'), phone: expert ? '' : pro?.phone ?? '', kind: expert ? 'expert' : 'nurse', unread: await chatUnread(id, nurseId, 'family') };
}, { admin: false });
route('GET', '/api/app/chat', async ({ req, query }) => {
  const id = query.get('customer'); const nurseId = query.get('nurse');
  await ownOnly(req, id);
  rateLimit(id, 'chat-read', 120, 60e3);
  if (!await chatPair(id, nurseId)) throw fail(404, 'This nurse has no visits with you.');
  return { messages: await chatRead(id, nurseId, query.get('after'), 'family'), pinned: await chatPinned(id, nurseId) };
}, { admin: false });
// GET /api/app/chat/file?id&exp&sig: a chat file, through the signed link the chat gives.
route('GET', '/api/app/chat/file', async ({ res, query }) => {
  const id = Number(query.get('id')), exp = Number(query.get('exp')), sig = Buffer.from(String(query.get('sig') ?? ''));
  const want = Buffer.from(chatFileSig(id, exp));
  if (!id || !(exp > Date.now()) || sig.length !== want.length || !timingSafeEqual(sig, want)) throw fail(404, 'This link has expired. Open the chat again.');
  const [[f]] = await db().query('SELECT name, type, data FROM chat_files WHERE message_id = ?', [id]);
  if (!f) throw fail(404, 'This file was deleted.');
  res.writeHead(200, { 'Content-Type': CHAT_FILE_TYPES.some(([t]) => t === f.type) ? f.type : 'application/octet-stream', 'Content-Length': f.data.length,
    'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    'Content-Disposition': `inline; filename="${f.name.replace(/[^\w .()-]/g, '_')}"` });
  res.end(f.data);
}, { admin: false });
// GET /api/app/video/:id: a nurse's or expert's Google Drive intro video (the link set in the dashboard), passed
// through. Drive refuses to let another website's video player stream its files, but answers a server; so the app plays
// it in its own player from here (no Drive buttons over the video). Seeking works (Range is passed on). Only the video
// set on that profile, nothing else; anything but a video from Drive (e.g. its "too big to scan" page) is refused (the
// app then says the video cannot be played).
route('GET', '/api/app/video/:id', async ({ req, res, params }) => {
  const [[p]] = await db().query('SELECT video_url FROM professionals WHERE id = ?', [params.id]);
  const v = videoEmbed(p?.video_url);
  if (!v?.drive) throw fail(404, 'No video.');
  const range = /^bytes=\d*-\d*$/.test(req.headers.range ?? '') ? req.headers.range : null;
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  let r;
  try { r = await fetch(v.src, { headers: range ? { Range: range } : {}, signal: stop.signal }); } catch { throw fail(404, 'The video could not be loaded.'); }
  const type = r.headers.get('content-type') ?? '';
  if (![200, 206].includes(r.status) || !type.startsWith('video/')) { await r.body?.cancel(); throw fail(404, 'The video could not be loaded.'); }
  const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' };
  for (const k of ['content-length', 'content-range']) if (r.headers.get(k)) head[k] = r.headers.get(k);
  res.writeHead(r.status, head);
  await pipeline(Readable.fromWeb(r.body), res).catch(() => {}); // the family closed the video or skipped ahead
}, { admin: false });
route('POST', '/api/app/chat', async ({ req, body }) => {
  const id = body?.customer; const nurseId = body?.nurse;
  await ownOnly(req, id);
  rateLimit(id, 'chat-send', 30, 60e3);
  const text = chatBody(body);
  if (!await chatPair(id, nurseId)) throw fail(404, 'This nurse has no visits with you.');
  const message = await chatSend(id, nurseId, 'family', text);
  const [[cu]] = await db().query('SELECT name FROM customers WHERE id = ?', [id]);
  pushNurse(nurseId, { title: cu?.name ?? 'Family', body: text.length > 140 ? `${text.slice(0, 137)}...` : text, data: { type: 'chat', customerId: id } }); // not awaited: the reply is not held up
  return { message };
}, { admin: false });

// Files a family can send (the same as the nurse app): the type is worked out from the file's first bytes, never taken
// from the app, so nothing else (a web page, a script) can be stored and opened from this server.
const CHAT_FILE_TYPES = [
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['image/webp', (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
  ['application/pdf', (b) => b.toString('latin1', 0, 5) === '%PDF-'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', (b, name) => /\.docx$/i.test(name) && b.toString('latin1', 0, 4) === 'PK\x03\x04'],
  ['application/msword', (b, name) => /\.doc$/i.test(name) && b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))],
];
// POST /api/app/chat/file { customer, nurse, name, data (base64) } -> { message }
route('POST', '/api/app/chat/file', async ({ req, body }) => {
  const id = body?.customer; const nurseId = body?.nurse;
  await ownOnly(req, id);
  rateLimit(id, 'chat-file', 10, 60e3);
  const name = String(body?.name ?? '').replace(/[\\/\u0000-\u001f]/g, '').trim().slice(-160) || 'file';
  const buf = Buffer.from(String(body?.data ?? ''), 'base64');
  if (!buf.length) throw fail(400, 'Choose a file.');
  if (buf.length > 10 * 1024 * 1024) throw fail(400, 'Files can be up to 10 MB.');
  const type = CHAT_FILE_TYPES.find(([, is]) => is(buf, name))?.[0];
  if (!type) throw fail(400, 'Send a photo (JPG, PNG, WebP), a PDF or a Word file.');
  if (!await chatPair(id, nurseId)) throw fail(404, 'This nurse has no visits with you.');
  // Storage: files are kept 48 hours; at most 100 MB a family and CHAT_FILES_MAX_MB (default 5000) for everyone in that time.
  const [[{ mine, total }]] = await db().query('SELECT COALESCE(SUM(CASE WHEN m.customer_id = ? THEN f.size END), 0) AS mine, COALESCE(SUM(f.size), 0) AS total FROM chat_files f JOIN chat_messages m ON m.id = f.message_id', [id]);
  if (Number(mine) + buf.length > 100 * 1024 * 1024) throw fail(429, 'You have sent a lot of files in the last 2 days. Please try again later.');
  if (Number(total) + buf.length > (Number(process.env.CHAT_FILES_MAX_MB) || 5000) * 1024 * 1024) {
    console.error('Chat file storage is full (CHAT_FILES_MAX_MB).');
    throw fail(503, 'Files cannot be sent right now. Please try again later.');
  }
  const at = Date.now();
  const msgId = await tx(async (conn) => {
    const [r] = await conn.query('INSERT INTO chat_messages (customer_id, nurse_id, sender, body, at_ms) VALUES (?,?,?,?,?)', [id, nurseId, 'family', name, at]);
    await conn.query('INSERT INTO chat_files (message_id, name, type, size, data) VALUES (?,?,?,?,?)', [r.insertId, name, type, buf.length, buf]);
    return r.insertId;
  });
  const [[cu]] = await db().query('SELECT name FROM customers WHERE id = ?', [id]);
  pushNurse(nurseId, { title: cu?.name ?? 'Family', body: `${type.startsWith('image/') ? 'Photo' : 'File'}: ${name}`, data: { type: 'chat', customerId: id } });
  return { message: { id: msgId, from: 'family', text: name, atMs: at, status: 'sent', file: chatFileOut(msgId, name, type, buf.length) } };
}, { admin: false });

// A message of this chat that is not deleted, or 404. own: only one the family sent.
async function chatMessage(customerId, nurseId, msgId, own) {
  const [[m]] = await db().query('SELECT m.id, m.sender, m.deleted_ms, f.message_id AS has_file FROM chat_messages m LEFT JOIN chat_files f ON f.message_id = m.id WHERE m.id = ? AND m.customer_id = ? AND m.nurse_id = ?',
    [Number(msgId) || 0, customerId, nurseId]);
  if (!m || m.deleted_ms != null || (own && m.sender !== 'family')) throw fail(404, 'This message is not there any more.');
  return m;
}
const chatChange = async (req, body) => {
  await ownOnly(req, body?.customer);
  rateLimit(body.customer, 'chat-send', 30, 60e3);
  return [body.customer, body?.nurse];
};
// POST /api/app/chat/edit { customer, nurse, id, text } -> { message }: the family's own text message.
route('POST', '/api/app/chat/edit', async ({ req, body }) => {
  const [id, nurseId] = await chatChange(req, body);
  const text = chatBody(body);
  const m = await chatMessage(id, nurseId, body.id, true);
  if (m.has_file) throw fail(400, 'A file cannot be edited. Delete it and send it again.');
  await db().query('UPDATE chat_messages SET body = ?, edited_ms = ? WHERE id = ?', [text, Date.now(), m.id]);
  const [[r]] = await db().query(`${CHAT_MSG} WHERE m.id = ?`, [m.id]);
  return { message: chatOut(r) };
}, { admin: false });
// POST /api/app/chat/delete { customer, nurse, id } -> { ok }: the family's own message, and its file. It stays in the chat
// as "This message was deleted." (the nurse app shows that text too).
route('POST', '/api/app/chat/delete', async ({ req, body }) => {
  const [id, nurseId] = await chatChange(req, body);
  const m = await chatMessage(id, nurseId, body.id, true);
  await tx(async (conn) => {
    await conn.query("UPDATE chat_messages SET body = 'This message was deleted.', pinned_ms = NULL, deleted_ms = ? WHERE id = ?", [Date.now(), m.id]);
    await conn.query('DELETE FROM chat_files WHERE message_id = ?', [m.id]);
  });
  return { ok: true };
}, { admin: false });
// POST /api/app/chat/pin { customer, nurse, id, pin } -> { ok }: pins any message of the chat (one per chat), or unpins it.
route('POST', '/api/app/chat/pin', async ({ req, body }) => {
  const [id, nurseId] = await chatChange(req, body);
  const m = await chatMessage(id, nurseId, body.id, false);
  await tx(async (conn) => {
    await conn.query('UPDATE chat_messages SET pinned_ms = NULL WHERE customer_id = ? AND nurse_id = ? AND pinned_ms IS NOT NULL', [id, nurseId]);
    if (body.pin) await conn.query('UPDATE chat_messages SET pinned_ms = ? WHERE id = ?', [Date.now(), m.id]);
  });
  return { ok: true };
}, { admin: false });

// The Cradlewell app on a phone registers its push token for the signed-in family, and removes it on sign-out.
// Body: { customer, token: 'ExponentPushToken[…]', remove? }. A phone used by another family moves to that family.
route('POST', '/api/app/device', async ({ req, body }) => {
  const id = body?.customer;
  await ownOnly(req, id);
  rateLimit(id, 'device', 20, 3600e3);
  const token = String(body?.token ?? '');
  if (!/^Expo(nent)?PushToken\[[\w-]{10,200}\]$/.test(token)) throw fail(400, 'A push token is required.');
  if (body.remove) { await db().query('DELETE FROM customer_devices WHERE token = ? AND customer_id = ?', [token, id]); return { ok: true }; }
  await db().query(`INSERT INTO customer_devices (token, customer_id, updated_at) VALUES (?,?,NOW())
    ON DUPLICATE KEY UPDATE customer_id = VALUES(customer_id), updated_at = NOW()`, [token, id]);
  await db().query('DELETE FROM customer_devices WHERE customer_id = ? AND token NOT IN (SELECT t FROM (SELECT token AS t FROM customer_devices WHERE customer_id = ? ORDER BY updated_at DESC LIMIT 3) x)', [id, id]);
  return { ok: true };
}, { admin: false });

// The app says "I'm here" once per launch: counts phones (Android, iPhone) and browsers for App downloads.
// Body: { installId (random, made by the app), platform: 'android' | 'ios' | 'web', customerId? }.
route('POST', '/api/app/install', async ({ req, body }) => {
  rateLimit(clientIp(req), 'install', 20, 3600e3); // 20 an hour from one place: a script cannot fill the table
  const { installId, platform, customerId } = body ?? {};
  if (!/^[A-Za-z0-9-]{8,40}$/.test(installId ?? '') || !['android', 'ios', 'web'].includes(platform)) throw fail(400, 'installId and platform are required.');
  const d = now().date;
  await db().query(`INSERT INTO app_installs (install_id, platform, customer_id, first_seen, last_seen) VALUES (?,?,?,?,?)
    ON DUPLICATE KEY UPDATE last_seen = VALUES(last_seen), customer_id = COALESCE(VALUES(customer_id), customer_id)`,
  [installId, platform, /^[A-Za-z0-9-]{1,20}$/.test(customerId ?? '') ? customerId : null, d, d]);
  return { ok: true };
}, { admin: false });

// The furthest booking step this family reached (1 services … 5 review and pay) and what they were booking then.
// Only ever goes up, so the dashboard shows where a family who never paid stopped (src/main.js sends it).
route('POST', '/api/app/step', async ({ req, body }) => {
  const id = String(body.customer ?? '');
  await ownOnly(req, id);
  rateLimit(clientIp(req), 'step', 300, 3600e3);
  const step = Number(body.step);
  if (!Number.isInteger(step) || step < 1 || step > 5) throw fail(400, 'step must be 1 to 5.');
  const service = String(body.service ?? '').slice(0, 80);
  // MySQL sets these left to right: step must come last, so the two IFs still compare with the old step.
  await db().query(`INSERT INTO booking_steps (customer_id, step, service, at_ms) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE
    service = IF(VALUES(step) >= step, VALUES(service), service), at_ms = IF(VALUES(step) >= step, VALUES(at_ms), at_ms), step = GREATEST(step, VALUES(step))`,
  [id, step, service, Date.now()]);
  return { ok: true };
}, { admin: false });

// Saves what the app may change itself: profile, addresses, family, settings, notifications (see saveProfile).
// Refused (409) if the data changed on the server since the app last loaded it; the app then reloads.
route('PUT', '/api/app/state', async ({ req, body }) => {
  const data = body.db;
  const id = data?.customer?.id;
  if (!id) throw fail(400, 'db.customer.id is required.');
  await ownOnly(req, id);
  try {
    const customerVersion = await tx(async (conn) => {
      const [[row]] = await conn.query('SELECT version FROM customers WHERE id = ? FOR UPDATE', [id]);
      if (!row) throw fail(404, 'Account not found. Please sign in again.');
      if (body.baseVersion !== row.version) throw fail(409, 'Your bookings were updated by the care team.');
      await saveProfile(conn, id, data, await loadCustomer(id, conn));
      return row.version + 1;
    });
    return { customerVersion, version: await appVersion(id) };
  } catch (e) {
    if (e.status === 409) return { conflict: e.message, version: await appVersion(id), customer: hideCalIds(await loadCustomer(id)), shared: await sharedOut(id) };
    throw e;
  }
}, { admin: false });

// Bookings, payments and other changes to care run here, on the server's own copy of the family's data,
// with the same booking rules the app uses (src/lib/bookings.js). Prices come from the catalogue, never
// from the app, and a nurse already booked by another family is refused before anything is confirmed.
// Body: { customer, action, args, clock? }. Answers { result, customer, shared, version } or an error.
const testClock = (c) => (process.env.CRADLEWELL_FIXED_CLOCK === '1' && /^\d{4}-\d{2}-\d{2}$/.test(c?.date ?? '') && /^\d{2}:\d{2}$/.test(c?.time ?? '') ? { date: c.date, time: c.time } : now());
// One payment (see ACTIONS.pay).
async function payOnce(d, { draft = {}, method = 'UPI' }, ctx) {
    const m = String(method).slice(0, 20);
    if (draft.kind === 'nursing') {
      const home = draft.nursing && d.addresses.find((a) => a.id === draft.nursing.addressId);
      if (!home) return { error: 'Choose the address where the nurse will come.' };
      // An address on the map outside every served area (src/lib/areas.js); extending care already given keeps its home.
      if (!draft.extendsBookingId && servedArea(home) === null) return { error: "We don't provide nursing care at this address yet. Please choose an address in one of our service areas." };
      const pkg = getNursingPackage(draft.nursing.packageId);
      if (!pkg || !shiftOption(draft.nursing.shiftType, draft.nursing.shiftId)) return { error: 'Choose a care package and a shift again.' };
      const datesError = nursingDatesError(pkg, draft.nursing, ctx.now, !!draft.extendsBookingId); // before any day-by-day work on dates from the app
      if (datesError) return { error: datesError };
      const req = nursingRequest(d, draft.nursing);
      if (!req.pkg || !req.dates.length) return { error: 'Choose the care dates again.' };
      const held = reserveNurse(d, draft.nurseId, req, ctx.nowMs);
      if (held.error) return held;
      return confirmNursingBooking(held.db, { ...draft, reservationId: held.reservation.id }, { ...ctx, method: m });
    }
    if (draft.kind === 'package') return confirmPackageBooking(d, draft, { ...ctx, method: m });
    // A Cal.com booking (and the teacher's free times) is only ever made or read here, never taken from the app.
    const { cal: _clientCal, calOpen: _o, classCals: _c, ...plain } = draft;
    const pro = await calEventOf(plain.proId, ctx.conn);
    if (!pro) return confirmConsultBooking(d, plain, { ...ctx, method: m });
    // A group class with a Cal.com teacher: only class days Cal.com still offers at the class time, and each class is a
    // seat for this family on Cal.com (the event has seats on, so other families join the same class).
    if (groupClass(plain.serviceId)) {
      const calOpen = ctx.once.open ??= await calOpenTimesFor(d.customer.id, pro, ctx.now.date);
      const trial = confirmConsultBooking(d, { ...plain, calOpen }, { ...ctx, method: m });
      if (trial.error || ctx.trial) return trial;
      if (ctx.unpaid && trial.booking.amount > 0) return { error: 'Please complete the payment first.' };
      const classCals = await calSeats(pro, d.customer.id, trial.db.sessions.filter((s) => s.bookingId === trial.booking.id), ctx);
      return confirmConsultBooking(d, { ...plain, calOpen, classCals }, { ...ctx, method: m });
    }
    // Expert with a Cal.com calendar: every rule is checked first. Only a booking that would be paid and
    // saved is made on Cal.com, so a refused or failed payment never takes the expert's time.
    const trial = confirmConsultBooking(d, { ...plain, cal: { uid: 'pending', date: plain.date, start: plain.time, end: plain.time } }, { ...ctx, method: m });
    if (trial.error || ctx.trial) return trial;
    // Not paid yet (Razorpay is on and no payment came with this request): refused here, so Cal.com is never booked for it.
    if (ctx.unpaid && trial.booking.amount > 0) return { error: 'Please complete the payment first.' };
    const cal = ctx.once.booked ??= await calBook(pro, d.customer.id, plain.date, plain.time, trial.db.sessions.at(-1).title, ctx.conn);
    ctx.undo.push(() => calCancel(cal.uid, 'Booking not completed in the Cradlewell app', undefined, pro));
    return confirmConsultBooking(d, { ...plain, cal }, { ...ctx, method: m });
}

const ACTIONS = {
  // payKey: made by the app once per purchase. If the answer to the first try was lost and the family taps
  // Pay again, the booking that try made is returned instead of booking (and charging) a second time.
  // With Razorpay (razorpayOn): a paid booking needs args.razorpay, Razorpay's answer for an order from /pay/order.
  // Booked only when the payment is checked; if booking then fails, the payment is refunded (ctx.undo).
  async pay(d, args, ctx) {
    const key = typeof args.draft?.payKey === 'string' ? args.draft.payKey.slice(0, 60) : null;
    const done = key && d.bookings.find((b) => b.payKey === key);
    if (done) return { db: d, booking: done };
    if (ctx.order?.status === 'paid') { // the same payment sent again (lost answer): its booking
      const b = d.bookings.find((x) => x.id === ctx.order.booking_id);
      return b ? { db: d, booking: b } : { error: 'This payment was already used.' };
    }
    if (ctx.order && ctx.order.status !== 'created') { // closed by the sweep (see sweepOrders): this late payment goes back too
      const rz = args.razorpay;
      // Being refunded right now ('refunding': a booking with it just failed; 'closing': the sweep) or refunded already:
      // nothing more to do here, so one payment is never refunded twice.
      const refundedAlready = ['refunding', 'closing'].includes(ctx.order.status) || (ctx.order.status === 'refunded' && ctx.order.payment_id === rz.paymentId);
      if (!refundedAlready && ctx.order.customer_id === ctx.customerId && signatureOk(ctx.order.order_id, rz.paymentId, rz.signature)) {
        ctx.undo.push(() => refundPayment(String(rz.paymentId), { reason: 'Paid after the order was closed' }).catch((e) => console.error('Refund failed for a late payment:', ctx.order.order_id, e.message)));
      }
      return { error: 'This payment came too late to book. It will be refunded. Please book again.' };
    }
    let paid = null;
    if (razorpayOn() && args.razorpay) {
      paid = await razorpayPaid(args.razorpay, ctx);
      if (paid.error) return paid;
      const orderId = ctx.order.order_id; const paymentId = paid.id;
      ctx.undo.push(async () => { // not booked: the money goes back
        // The order is claimed first ('refunding'), in one database step that waits for any other try booking with this
        // payment right now. Booked meanwhile: nothing is refunded. Claimed: no other try can book with it any more, so
        // a family can never keep both the booking and the refund.
        const [claim] = await db().query("UPDATE payment_orders SET status = 'refunding', payment_id = ? WHERE order_id = ? AND status = 'created'", [paymentId, orderId]);
        if (!claim.affectedRows) return;
        try {
          await refundPayment(paymentId, { reason: 'Booking could not be completed' });
          await db().query("UPDATE payment_orders SET status = 'refunded' WHERE order_id = ? AND status = 'refunding'", [orderId]);
        } catch (e) {
          // Back to 'created': the payment sweep (sweepOrders) finds the payment on this order and refunds it.
          await db().query("UPDATE payment_orders SET status = 'created' WHERE order_id = ? AND status = 'refunding'", [orderId]).catch(() => {});
          console.error('Refund failed for an order (the payment sweep will try again):', orderId, e.message);
        }
      });
    }
    const r = await payOnce(d, { ...args, method: paid?.method ?? args.method }, { ...ctx, demo: !paid, unpaid: razorpayOn() && !paid });
    if (r.error || !r.booking) return paid && r.error ? { error: `${r.error} Your payment will be refunded.` } : r;
    if (razorpayOn() && r.booking.amount > 0 && !paid) return { error: 'Please complete the payment first.' };
    if (paid && Math.round(r.booking.amount * 100) !== Number(ctx.order.amount)) return { error: 'The price has changed. Your payment will be refunded. Please book again.' };
    let db2 = r.db;
    if (paid) {
      db2 = { ...db2, payments: db2.payments.map((x) => (x.id === r.booking.paymentId ? { ...x, gateway: 'razorpay', razorpayPaymentId: paid.id, razorpayOrderId: ctx.order.order_id, razorpayRef: paid.ref } : x)) };
      await ctx.conn.query("UPDATE payment_orders SET status = 'paid', payment_id = ?, booking_id = ? WHERE order_id = ?", [paid.id, r.booking.id, ctx.order.order_id]);
    }
    if (r.booking.paymentId) { // the invoice number comes from the one running series, never from the app
      const invoiceNo = await nextInvoiceNo(ctx.conn);
      db2 = { ...db2, payments: db2.payments.map((x) => (x.id === r.booking.paymentId ? { ...x, invoiceNo } : x)) };
      // What the invoice says, kept with the booking as it was when paid: the family's name, what was booked and the
      // address chosen when booking (nurse care: its care address). An issued invoice never changes when the family
      // edits their profile or addresses later, or the catalogue renames a service.
      const a = r.booking.address ?? d.addresses?.find((x) => x.id === args.draft?.billingAddressId) ?? d.addresses?.[0] ?? {};
      const billingAddress = { name: d.customer?.name ?? '', title: bookingTitle(r.booking) ?? '',
        line1: a.line1 ?? '', line2: a.line2 ?? '', area: a.area ?? '', city: a.city ?? '', pincode: a.pincode ?? '' };
      db2 = { ...db2, bookings: db2.bookings.map((x) => (x.id === r.booking.id ? { ...x, billingAddress } : x)) };
    }
    if (!key) return { ...r, db: db2 };
    return { ...r, booking: { ...r.booking, payKey: key }, db: { ...db2, bookings: db2.bookings.map((b) => (b.id === r.booking.id ? { ...b, payKey: key } : b)) } };
  },
  replace: (d, { planId, data = {} }, ctx) => requestReplacement(d, planId, data, ctx.now),
  // A package session with an expert on Cal.com: the app's rules first, then the booking on Cal.com (undone if not saved).
  async scheduleSession(d, input = {}, ctx) {
    const pro = await calEventOf(input.proId, ctx.conn);
    if (!pro) return schedulePackageSession(d, input, ctx.now, d.externalExpertSlots, { byCustomer: true });
    const pending = { uid: 'pending', date: input.date, start: input.start, end: input.start };
    const trial = schedulePackageSession(d, input, ctx.now, [], { byCustomer: true, cal: pending });
    if (trial.error) return trial;
    const cal = ctx.once.booked ??= await calBook(pro, d.customer.id, input.date, input.start, trial.session.title, ctx.conn);
    ctx.undo.push(() => calCancel(cal.uid, 'Booking not completed in the Cradlewell app', undefined, pro));
    return schedulePackageSession(d, { ...input, date: cal.date, start: cal.start }, ctx.now, [], { byCustomer: true, cal });
  },
  // Yoga classes already booked on Cal.com: the family's seat in each is cancelled there once the swap is saved.
  swapYoga(d, { bookingId, optionId }, ctx) {
    const r = swapYoga(d, bookingId, optionId, ctx.now, ctx.nowMs);
    if (r.error) return r;
    const was = new Map(d.sessions.map((s) => [s.id, s.status]));
    for (const s of r.db.sessions) {
      if (s.status === 'cancelled' && was.get(s.id) !== 'cancelled' && s.calUid) ctx.after.push(() => calCancel(s.calUid, 'Yoga classes swapped in the Cradlewell app', s.calSeatUid, s.proId));
    }
    return r;
  },
  rescue: (d, { bookingId, dates, nurseId }, ctx) => bookRescueNights(d, bookingId, dates, nurseId, ctx.now, ctx.nowMs),
  extraShift: (d, { bookingId, dates, nurseId }, ctx) => bookSelfShifts(d, bookingId, 'extra', dates, nurseId, ctx.now, ctx.nowMs),
  // Any group class in a package (name kept for older apps). A teacher with Cal.com: as in payOnce, only class days
  // Cal.com offers, and a seat on Cal.com for each class.
  async scheduleYoga(d, input = {}, ctx) {
    const { calOpen: _o, classCals: _c, ...plain } = input;
    const first = scheduleClasses(d, plain, ctx.now);
    const pro = !first.error && await calEventOf(first.sessions[0]?.proId, ctx.conn);
    if (!pro) return first;
    const calOpen = ctx.once.open ??= await calOpenTimesFor(d.customer.id, pro, ctx.now.date);
    const trial = scheduleClasses(d, { ...plain, calOpen }, ctx.now);
    if (trial.error) return trial;
    const classCals = await calSeats(pro, d.customer.id, trial.sessions, ctx);
    return scheduleClasses(d, { ...plain, calOpen, classCals }, ctx.now);
  },
  async reschedule(d, { sessionId, date, time }, ctx) {
    const s = d.sessions.find((x) => x.id === sessionId);
    if (s?.group) return moveGroupClass(d, s, date, time, ctx);
    if (!s?.calUid) return rescheduleSession(d, sessionId, date, time, ctx.now, null);
    // Booked on Cal.com: the app's rules first (1 hour before, not finished, package end), then the move there.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !/^\d{2}:\d{2}$/.test(time ?? '')) return { error: 'Choose a date and time.' };
    const trial = rescheduleSession(d, sessionId, date, time, ctx.now, { uid: s.calUid, end: s.end, location: s.meetUrl });
    if (trial.error) return trial;
    // On Hashboard, which cannot move a booking: the new time is booked there now (so nobody else takes it), and
    // cancelling the old one goes on the care team's Hashboard to-do once the move is saved.
    if (isHashboardUid(s.calUid)) {
      const pro = await calEventOf(s.proId, ctx.conn);
      if (pro?.kind !== 'hb') return { error: 'This session cannot be moved in the app. Please call us.' };
      const moved = ctx.once.moved ??= await hbBook(pro, d.customer.id, date, time, ctx.conn);
      ctx.undo.push(() => hbCancel(moved.uid, 'Reschedule not completed in the Cradlewell app'));
      ctx.after.push(() => hbCancel(s.calUid, `Family moved it to ${fmtDate(moved.date, 'short')}, ${fmtTime(moved.start)} in the Cradlewell app (the new time is already booked on Hashboard)`,
        { proId: s.proId, customerId: d.customer.id, date: s.date, start: s.start }));
      return rescheduleSession(d, sessionId, moved.date, moved.start, ctx.now, moved);
    }
    const calPro = ctx.once.calPro ??= await calEventOf(s.proId, ctx.conn);
    const moved = ctx.once.moved ??= await calMove(s.calUid, date, time, calPro);
    ctx.undo.push(() => calMove(moved.uid, s.date, s.start, calPro).catch((e) => console.log('Cal.com move back failed:', e.message)));
    return rescheduleSession(d, sessionId, moved.date, moved.start, ctx.now, moved);
  },
  // At most 10 open enquiries a family, each a few short text fields (the form's hospital, discharge date and notes).
  enquire: (d, data = {}, ctx) => {
    if (d.enquiries.filter((e) => e.status === 'received').length >= 10) return { error: 'You already have 10 open requests. The care team will call you soon.' };
    return { db: submitEnquiry(d, { ...enquiryFields(data), customerId: d.customer.id }, ctx.now) };
  },
};
// What a family's enquiry may say: up to 10 fields of short text, numbers or yes/no (never its ID, status or date).
const enquiryFields = (data) => Object.fromEntries(Object.entries(data && typeof data === 'object' ? data : {})
  .filter(([k, v]) => !['id', 'status', 'createdAt', 'customerId'].includes(k) && /^\w{1,40}$/.test(k) && ['string', 'number', 'boolean'].includes(typeof v))
  .slice(0, 10).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 1000) : v]));
route('POST', '/api/app/act', async ({ req, body }) => {
  const id = String(body.customer ?? '');
  await ownOnly(req, id);
  rateLimit(id, 'act', 60, 60e3, 'Too many changes at once. Please wait a minute and try again.');
  const act = Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
  if (!act) throw fail(400, 'Unknown action.');
  const clock = testClock(body.clock);
  const shared = await sharedFor(id, addDays(clock.date, -1)); // also loads the team for the booking rules
  // Cal.com changes made by the action: kept across a database retry (once), undone if nothing is saved (undo),
  // or made only once it is saved (after).
  const calWork = { once: {}, undo: [], after: [] };
  const out = await tx(async (conn) => {
    const [[row]] = await conn.query('SELECT id FROM customers WHERE id = ? FOR UPDATE', [id]);
    if (!row) throw fail(404, 'Account not found. Please sign in again.');
    // A Razorpay payment books what its order priced, never a draft changed in the app afterwards.
    const ordered = body.action === 'pay' && body.args?.razorpay?.orderId
      ? (await conn.query('SELECT * FROM payment_orders WHERE order_id = ? FOR UPDATE', [String(body.args.razorpay.orderId).slice(0, 40)]))[0][0] : null;
    const draft = ordered ? JSON.parse(typeof ordered.draft === 'string' ? ordered.draft : JSON.stringify(ordered.draft)) : body.args?.draft;
    // Booking a nurse (a nursing package, rescue nights or the extra shift) locks her first.
    const lockNurse = body.action === 'pay' && draft?.kind === 'nursing' ? draft.nurseId : ['rescue', 'extraShift'].includes(body.action) ? body.args?.nurseId : '';
    // Booking or moving an expert's session locks her too, so two families cannot take the same time at the same moment.
    // Not for a group class: many families join the same class (seats), so they need not wait for each other.
    const lockExpert = body.action === 'pay' ? (!['nursing', 'package'].includes(draft?.kind) && !groupClass(draft?.serviceId) ? draft?.proId : '')
      : body.action === 'scheduleSession' ? body.args?.proId
      : body.action === 'reschedule' ? (await conn.query('SELECT pro_id FROM sessions WHERE id = ? AND customer_id = ?', [String(body.args?.sessionId ?? ''), id]))[0][0]?.pro_id : '';
    const d = await familyData(conn, id, clock, shared, String(lockNurse ?? ''), true, String(lockExpert ?? ''));
    // Booking numbers: one sequence for all families (CW-BK-0001 ...). Only booking actions take the next one. The
    // counter is read first and locked only after the action (which may wait on Cal.com), so one slow booking never holds
    // up everyone else's. If another booking took the number meanwhile, this is run again: Cal.com answers are kept
    // (once), so the second run is quick. A failed booking uses no number.
    const books = ['pay', 'rescue', 'extraShift'].includes(body.action);
    if (books) {
      d.bookingSeq = Number((await conn.query(`SELECT v FROM meta WHERE k = 'booking-seq'`))[0][0].v);
    } else d.bookingSeq = null;
    calWork.undo.length = 0; calWork.after.length = 0;
    const r = await act(d, { ...(body.args ?? {}), ...(ordered && { draft }) }, { now: clock, nowMs: Date.now(), ...calWork, conn, customerId: id, order: ordered });
    if (r.error) throw fail(409, r.error);
    if (books) {
      const seq = Number((await conn.query(`SELECT v FROM meta WHERE k = 'booking-seq' FOR UPDATE`))[0][0].v);
      if (seq !== d.bookingSeq) throw Object.assign(new Error('Another booking took this booking number. Please try again.'), { code: 'CW_RETRY', status: 409 });
      if (r.db.bookingSeq > seq) await conn.query(`UPDATE meta SET v = ? WHERE k = 'booking-seq'`, [r.db.bookingSeq]);
    }
    await saveCustomer(conn, id, r.db);
    return r;
  }, 5).catch((e) => { // 5 tries: a busy moment can move the booking number more than once
    for (const undo of calWork.undo) undo(); // not saved: the expert's Cal.com calendar goes back as it was
    throw e;
  });
  for (const then of calWork.after) then(); // saved: Cal.com follows
  const { db: _ignored, ...result } = out;
  return { result: hideCalIds(result), version: await appVersion(id), customer: hideCalIds(await loadCustomer(id)), shared: await sharedOut(id) };
}, { admin: false });

// The family's data with what the booking rules need from everyone else (other families' nurse shifts, leaves,
// experts' Cal.com free times). Booking a nurse (nurseId): she is locked first, then other families' shifts with her
// are read again. A locking read sees what was saved meanwhile, so a booking that just took her is not missed.
// Outside a transaction (conn = db(), lock false) nothing is locked: for pricing only.
async function familyData(conn, id, clock, shared, nurseId, lock = true, expertId = '') {
  let others = shared.nurseShifts;
  let external = shared.externalExpertSlots;
  if (expertId && lock) external = [...external.filter((x) => x.proId !== expertId), ...await expertBusy(conn, expertId, id, addDays(clock.date, -1))];
  if (nurseId) {
    if (lock) await conn.query('SELECT id FROM professionals WHERE id = ? FOR UPDATE', [nurseId]);
    const [fresh] = await conn.query(`SELECT nurse_id, date, start, end, shift_type FROM nurse_shifts WHERE nurse_id = ? AND customer_id <> ? AND date >= ?${lock ? ' FOR SHARE' : ''}`, [nurseId, id, addDays(clock.date, -1)]);
    others = [...others.filter((x) => x.nurseId !== nurseId),
      ...fresh.map((r) => ({ nurseId: r.nurse_id, date: r.date, start: r.start, end: r.end, shiftType: r.shift_type, customerId: 'other', bookingId: 'other' }))];
  }
  const mine = await loadCustomer(id, conn);
  return { ...mine, nurseShifts: [...mine.nurseShifts, ...others], nurseLeaves: shared.nurseLeaves,
    externalExpertSlots: external, reservations: [], demoClock: clock };
}

// Booking an expert (inside a transaction): she is locked first, then other families' online sessions with her are read
// again. Like the nurse lock above: a booking that just took her time is seen, never missed.
async function expertBusy(conn, proId, customerId, from) {
  await conn.query('SELECT id FROM professionals WHERE id = ? FOR UPDATE', [proId]);
  const [rows] = await conn.query(`SELECT date, start, end FROM sessions WHERE pro_id = ? AND customer_id <> ? AND mode = 'online' AND status <> 'cancelled' AND date >= ? FOR SHARE`, [proId, customerId, from]);
  return [...rows.map((r) => ({ proId, date: r.date, time: r.start, duration: toMin(r.end) - toMin(r.start) })), ...await blockedBusy(proId, from, conn)];
}

// ===== Razorpay ==================================================================================
// Step 1 of a real payment. Body: { customer, draft, clock? }. Every booking rule is checked and the price comes
// from the catalogue (a trial booking, nothing saved, no Cal.com booking). Answers what Razorpay Checkout needs.
// Step 2 is the pay action with { razorpay: { orderId, paymentId, signature } } (see ACTIONS.pay).
route('POST', '/api/app/pay/order', async ({ req, body }) => {
  const id = String(body.customer ?? '');
  await ownOnly(req, id);
  if (!razorpayOn()) throw fail(400, 'Online payment is not set up on the server.');
  rateLimit(clientIp(req), 'order', 60, 3600e3);
  rateLimit(id, 'order-family', 30, 3600e3, 'Too many payment tries. Please wait a while and try again.'); // whatever address they use
  const clock = testClock(body.clock);
  const shared = await sharedFor(id, addDays(clock.date, -1));
  const draft = body.draft ?? {};
  const d = await familyData(db(), id, clock, shared, draft.kind === 'nursing' ? String(draft.nurseId ?? '') : '', false);
  const trial = await payOnce(d, { draft }, { now: clock, nowMs: Date.now(), once: {}, undo: [], trial: true });
  if (trial.error) throw fail(409, trial.error);
  const amount = Math.round(Number(trial.booking?.amount ?? 0) * 100);
  if (!(amount > 0)) return { free: true }; // a free consultation: booked without Razorpay
  const payKey = typeof draft.payKey === 'string' ? draft.payKey.slice(0, 60) : null;
  const order = await createOrder(amount, `${id}-${Date.now().toString(36)}`, { customer: id });
  await db().query('INSERT INTO payment_orders (order_id, customer_id, pay_key, amount, draft, created_at) VALUES (?,?,?,?,?,?)',
    [order.id, id, payKey, amount, JSON.stringify(draft), Date.now()]);
  const c = d.customer;
  return { keyId: process.env.RAZORPAY_KEY_ID, orderId: order.id, amount, currency: 'INR', name: 'Cradlewell', description: trial.booking.optionLabel ?? 'Cradlewell care',
    prefill: { name: c.name, email: c.email, contact: c.mobile ? `+91${c.mobile}` : '' } };
}, { admin: false });

// Razorpay's answer, checked: genuine signature, this family's order, Razorpay says paid in full. The money is
// captured if Razorpay only authorised it. Answers the payment ({ id, method }) or { error }.
// Invoice numbers: one running series, one up each time: INV-000072, INV-000073, ... (COMPANY.firstInvoiceNo first).
// The row stays locked until the booking is saved, so two payments never get the same number; a booking that is
// not saved gives its number back (rolled back), so the series has no gaps.
async function nextInvoiceNo(conn) {
  await conn.query("INSERT INTO invoice_series (fy, last_no) VALUES ('INV', LAST_INSERT_ID(?)) ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1)", [COMPANY.firstInvoiceNo]);
  const [[{ n }]] = await conn.query('SELECT LAST_INSERT_ID() AS n');
  return `INV-${String(n).padStart(6, '0')}`;
}

async function razorpayPaid(rz, ctx) {
  const o = ctx.order;
  if (!o || o.customer_id !== ctx.customerId) return { error: 'This payment does not belong to this account.' };
  if (!signatureOk(o.order_id, rz.paymentId, rz.signature)) return { error: 'The payment could not be verified. If money was taken, it will be refunded.' };
  const p = ctx.once.payment ??= await fetchPayment(String(rz.paymentId));
  if (p.order_id !== o.order_id || Number(p.amount) !== Number(o.amount) || p.currency !== 'INR') return { error: 'The payment does not match this booking. If money was taken, it will be refunded.' };
  if (p.status === 'authorized') ctx.once.captured ??= await capturePayment(p.id, Number(o.amount));
  else if (p.status !== 'captured') return { error: 'The payment did not go through. You have not been charged.' };
  return { id: p.id, method: methodLabel(p.method), ref: paymentRef(p) };
}

// Paid but never booked (the app was closed during payment, or its answer was lost): orders left open longer than
// `age` are closed, and any payment taken for them is refunded. Each order is claimed first (status 'closing') in one
// database step, which waits for a payment being booked at that moment, so a booked payment is never refunded.
async function sweepOrders(age = 30 * 60e3) {
  const [rows] = await db().query("SELECT order_id FROM payment_orders WHERE status = 'created' AND created_at < ? ORDER BY created_at LIMIT 50", [Date.now() - age]);
  for (const { order_id: id } of rows) {
    const [claim] = await db().query("UPDATE payment_orders SET status = 'closing' WHERE order_id = ? AND status = 'created'", [id]);
    if (!claim.affectedRows) continue;
    try {
      const taken = (await orderPayments(id)).filter((x) => x.status === 'captured' || x.status === 'authorized');
      for (const x of taken) {
        if (x.status === 'authorized') await capturePayment(x.id, Number(x.amount)); // an authorised payment can only be returned once captured
        await refundPayment(x.id, { reason: 'Booking was not completed' });
      }
      await db().query('UPDATE payment_orders SET status = ?, payment_id = ? WHERE order_id = ?', [taken.length ? 'refunded' : 'expired', taken[0]?.id ?? null, id]);
      if (taken.length) console.log('Refunded a payment whose booking was never completed:', id);
    } catch (e) {
      await db().query("UPDATE payment_orders SET status = 'created' WHERE order_id = ? AND status = 'closing'", [id]); // try again next round
      console.error('Payment sweep:', id, e.message);
    }
  }
  // Orders never paid ('expired'): after 30 days their saved drafts are emptied (the row stays: the Families page shows
  // from it that the family opened the payment).
  await db().query("UPDATE payment_orders SET draft = JSON_OBJECT() WHERE status = 'expired' AND created_at < ? AND JSON_LENGTH(draft) > 0", [Date.now() - 30 * 864e5]);
}
if (razorpayOn() && process.env.CRADLEWELL_MAIL_TEST !== '1') setInterval(() => sweepOrders().catch((e) => console.error('Payment sweep:', e.message)), 10 * 60e3).unref();

// Test servers only (CRADLEWELL_MAIL_TEST=1): test set-up replaces a family's whole data (signed in as the care team).
// The dashboard never needs it, so a live server does not offer it.
if (process.env.CRADLEWELL_MAIL_TEST === '1') {
  route('PUT', '/api/admin/customers/:id/state', async ({ params, body }) => {
    if (body.db?.customer?.id !== params.id) throw fail(400, 'db.customer.id must match.');
    await tx(async (conn) => { await saveCustomer(conn, params.id, body.db); });
    return { ok: true, version: await currentVersion() };
  });
}

// ===== Customer accounts (sign up and sign in by SMS code) ==================================
// A customer's data can only be read or changed with their own sign-in token (or by the care team
// signed in to the dashboard). Without a server the demo families still work in the app on their own.
// The family's app reached this server (it checks in every 4 seconds while open), so they are online: the nurse's and
// experts' messages waiting for them count as delivered (two ticks in the nurse app and on the experts dashboard).
function familySeenNow(id) {
  db().query("UPDATE chat_messages SET delivered_ms = ? WHERE customer_id = ? AND sender <> 'family' AND delivered_ms IS NULL", [Date.now(), id])
    .catch((e) => console.log('Chat delivered mark failed:', e.message));
}
// The family whose sign-in token this request carries, checked (signature, account, not signed out), or null.
async function familyFromToken(req, id) {
  const claim = tokenClaim(bearer(req));
  if (!claim || (id && claim.id !== id)) return null;
  const [[row]] = await db().query('SELECT password_hash, token_ver FROM customers WHERE id = ?', [claim.id]);
  return row && tokenValid(claim, row.password_hash, row.token_ver) ? claim.id : null;
}
async function ownOnly(req, id) {
  if (id && await familyFromToken(req, id)) { familySeenNow(id); return; }
  // The care team's sign-in also opens a family's data, but only from the dashboard itself (see fromDashboard).
  if (isAdmin(req) && (!writes(req) || fromDashboard(req))) return;
  throw fail(401, 'Please sign in again.');
}

const signedIn = (id, name, passwordHash = null, ver = 0) => ({ customerId: id, name, token: sessionToken(id, passwordHash, ver) });

// Is this mobile number already used by someone? (An email may be on more than one account: sign-in is by mobile
// number only, and the email is never checked, so it cannot be held back from its owner by someone who typed it first.)
async function taken(conn, { mobile }) {
  if (mobile) { const [[m]] = await conn.query('SELECT id FROM customers WHERE mobile = ? LIMIT 1', [mobile]); if (m) throw fail(409, 'This mobile number already has an account. Please sign in.'); }
}

// Makes the customer row (with their empty app data) for a new account, inside a transaction.
async function createAccount(conn, who) {
  await taken(conn, who);
  await conn.query(`INSERT IGNORE INTO meta (k, v) VALUES ('account-seq', 10000)`);
  // Customer IDs CW-C-0001, CW-C-0002, ...: account-seq 10001 is CW-C-0001 (the seq also sets the account's own range of
  // booking IDs, see newAccountData). An ID already in use by an older account is skipped.
  for (;;) {
    await conn.query(`UPDATE meta SET v = LAST_INSERT_ID(v + 1) WHERE k = 'account-seq'`);
    const [[{ seq }]] = await conn.query('SELECT LAST_INSERT_ID() AS seq');
    const id = `CW-C-${String(Number(seq) - 10000).padStart(4, '0')}`;
    const [[used]] = await conn.query('SELECT 1 AS x FROM customers WHERE id = ?', [id]);
    if (used) continue;
    await saveCustomer(conn, id, newAccountData({ id, seq: Number(seq), ...who }, now().date));
    return id;
  }
}

// mapsKey: the Google key for the map in "Use my current location" (GOOGLE_MAPS_BROWSER_KEY, Maps JavaScript API). It is
// sent to every phone, so restrict it in Google Cloud to that API and the Cradlewell websites; none (a PC demo only) = the OpenStreetMap map.
route('GET', '/api/app/auth/config', noDb(async () => ({ razorpay: razorpayOn(), mapsKey: process.env.GOOGLE_MAPS_BROWSER_KEY || null })), { admin: false });

// Sign in, step 1. Body: { mobile }. Sends a 6-digit code by SMS. Answers { sent: true, mobile }.
// The same for a new or a known number (whether a number has an account is not told before the code is right).
route('POST', '/api/app/otp/start', async ({ req, body }) => {
  const ip = clientIp(req);
  rateLimit(ip, 'code', 10, 3600e3, 'Too many codes asked from this device. Please try again in an hour.');
  const mobile = cleanMobile(body.mobile);
  await sendCode(mobile, ip);
  return { sent: true, mobile };
}, { admin: false });

// Sign in, step 2. Body: { mobile, code }. A known number is signed in: { customerId, name, token }.
// A new number: { needsProfile: true, signupToken } for step 3 (valid 30 minutes).
route('POST', '/api/app/otp/verify', async ({ req, body }) => {
  rateLimit(clientIp(req), 'verify', 30, 15 * 60e3);
  const mobile = cleanMobile(body.mobile);
  await useCode(mobile, body.code);
  const [[row]] = await db().query('SELECT id, name, password_hash, token_ver FROM customers WHERE mobile = ? LIMIT 1', [mobile]);
  return row ? signedIn(row.id, row.name, row.password_hash, row.token_ver) : { needsProfile: true, signupToken: signupTicket(mobile) };
}, { admin: false });

// Sign out (the app's Sign out). Body: { customer }. Ends this account's sign-ins on the server, on every phone it is
// signed in on (a lost phone stops working too), and stops push alerts to them.
route('POST', '/api/app/logout', async ({ req, body }) => {
  const id = String(body?.customer ?? '');
  if (!id || !await familyFromToken(req, id)) return { ok: true }; // already signed out
  await db().query('UPDATE customers SET token_ver = token_ver + 1 WHERE id = ?', [id]);
  await db().query('DELETE FROM customer_devices WHERE customer_id = ?', [id]);
  return { ok: true };
}, { admin: false });

// Sign in, step 3 (new number only). Body: { signupToken, name, email }. Makes the account and signs in.
route('POST', '/api/app/otp/signup', async ({ req, body }) => {
  rateLimit(clientIp(req), 'verify', 30, 15 * 60e3);
  const t = readSignupTicket(body.signupToken);
  if (!t) throw fail(401, 'This sign-in has expired. Please start again.');
  const who = { name: cleanName(body.name), mobile: t.mobile, email: cleanEmail(body.email) };
  const id = await tx((conn) => createAccount(conn, who));
  return signedIn(id, who.name);
}, { admin: false });

// Test servers only (CRADLEWELL_MAIL_TEST=1): the last code "sent" to a number, so tests can type it.
if (process.env.CRADLEWELL_MAIL_TEST === '1') {
  route('GET', '/api/app/test/code', noDb(async ({ query }) => ({ code: lastTestCode(query.get('mobile')) })), { admin: false });
  // The emails a test server would have sent (server/mail.mjs), newest last.
  route('GET', '/api/app/test/outbox', noDb(async () => ({ mails: outbox })), { admin: false });
  // Forgets a number's code and its send count, so a test can sign the same number in again without waiting.
  route('DELETE', '/api/app/test/code', async ({ query }) => { await db().query('DELETE FROM sms_codes WHERE mobile = ?', [cleanMobile(query.get('mobile'))]); return { ok: true }; }, { admin: false });
  // Runs the payment sweep now, for orders older than ageMs (the live server runs it every 10 minutes).
  route('POST', '/api/app/test/sweep-payments', async ({ body }) => { await sweepOrders(Number(body.ageMs ?? 0)); return { ok: true }; }, { admin: false });
  // Moves a number's last send 31 seconds back, so a test can ask again without waiting (the hourly count stays).
  route('POST', '/api/app/test/age-code', async ({ body }) => { await db().query('UPDATE sms_codes SET sent_at = sent_at - 31000 WHERE mobile = ?', [cleanMobile(body.mobile)]); return { ok: true }; }, { admin: false });
  // A family's sessions as stored, with the Cal.com IDs the app no longer gets.
  route('GET', '/api/app/test/sessions', async ({ query }) => (await loadCustomer(query.get('customer'))).sessions, { admin: false });
  // An attendance mark as the experts dashboard saves it ({ sessionId, status }), then the extra-class check at once.
  route('POST', '/api/app/test/attendance', async ({ body }) => {
    await db().query(`CREATE TABLE IF NOT EXISTS xd_attendance (session_id VARCHAR(40) PRIMARY KEY, pro_id VARCHAR(20) NOT NULL, customer_id VARCHAR(20) NOT NULL,
      status VARCHAR(10) NOT NULL, marked_by VARCHAR(120) NOT NULL, marked_at BIGINT NOT NULL)`);
    const [[s]] = await db().query('SELECT pro_id, customer_id FROM sessions WHERE id = ?', [String(body.sessionId)]);
    await db().query('REPLACE INTO xd_attendance VALUES (?,?,?,?,?,?)', [String(body.sessionId), s.pro_id, s.customer_id, String(body.status), 'test', Date.now()]);
    await makeupTick();
    return { ok: true };
  }, { admin: false });
  // What the nurse server writes when a nurse enters a PIN ({ bookingId, date, step, nurseId }), or when her app calls in
  // ({ chat: 'delivered' | 'read', nurseId, customer }): for testing this server's side of PINs and chat ticks.
  route('POST', '/api/app/test/nurse', async ({ body }) => {
    const at = `${now().date} ${now().time}:00`, ms = Date.now();
    if (body.chat === 'delivered') await db().query("UPDATE chat_messages SET delivered_ms = ? WHERE nurse_id = ? AND sender = 'family' AND delivered_ms IS NULL", [ms, body.nurseId]);
    else if (body.chat === 'read') await db().query("UPDATE chat_messages SET read_ms = ?, delivered_ms = COALESCE(delivered_ms, ?) WHERE customer_id = ? AND nurse_id = ? AND sender = 'family' AND read_ms IS NULL", [ms, ms, body.customer, body.nurseId]);
    else if (body.step === 'check-out') await db().query('UPDATE shift_checks SET checked_out_at = ?, checked_out_by = ? WHERE booking_id = ? AND date = ? AND checked_out_at IS NULL', [at, body.nurseId, body.bookingId, body.date]);
    else await db().query('INSERT IGNORE INTO shift_checks (booking_id, date, checked_in_at, checked_in_by) VALUES (?,?,?,?)', [body.bookingId, body.date, at, body.nurseId]);
    await db().query("UPDATE customers SET version = version + 1 WHERE id IN (SELECT customer_id FROM nurse_shifts WHERE booking_id = ? AND date = ?)", [String(body.bookingId ?? ''), String(body.date ?? '')]);
    return { ok: true };
  }, { admin: false });
}

// "Use my current location" on the address forms: turns the phone's position into an address.
// Google only (GOOGLE_GEOCODE_KEY). Answers { building, street, area, city, pincode, text } (see src/lib/place.js).
// Signed-in families only, and at most 30 lookups a minute from one place, so nobody can run up the Google bill through
// the server. The map picker asks again each time the pin stops moving; the same spot shares a cache entry.
const placeCache = new Map();
// Google (GOOGLE_GEOCODE_KEY in .env.local, Geocoding API turned on): building and street names are more exact in India.
// Each lookup is a Google Geocoding request plus a Places Nearby request (both paid per request after the monthly free use).
// Null when not set up or Google refuses: the family is asked to type the address.
let googleWarned = false;
async function googleAddress(lat, lng) {
  const key = process.env.GOOGLE_GEOCODE_KEY;
  if (!key) return null;
  const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&language=en&key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  const data = r?.ok ? await r.json().catch(() => null) : null;
  if (data?.status === 'OK') return googleParts(data.results);
  if (!googleWarned && data?.status !== 'ZERO_RESULTS') { googleWarned = true; console.log(`Google address lookup refused (${data?.status ?? 'no answer'}). Turn on the Geocoding API for GOOGLE_GEOCODE_KEY.`); }
  return null;
}
// The nearest named place to the spot (a shop, office, building...: "BTM Sub-Registrar Office"), from Google Places
// (Nearby Search, same key, Places API (New) turned on). Null when there is none within 60 m or Google refuses.
async function googlePlace(lat, lng) {
  const key = process.env.GOOGLE_GEOCODE_KEY;
  if (!key) return null;
  const r = await fetch("https://places.googleapis.com/v1/places:searchNearby", {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.displayName" },
    body: JSON.stringify({ maxResultCount: 1, rankPreference: "DISTANCE", languageCode: "en", locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius: 60 } } }),
  }).catch(() => null);
  const data = r?.ok ? await r.json().catch(() => null) : null;
  return data?.places?.[0]?.displayName?.text?.trim() || null;
}
// A typed address -> { lat, lng } (the care address check, src/lib/areas.js), from Google, or null when Google can
// only place it as the whole city (or has no answer) (that would put every unknown address in the city centre).
async function spotOfText(q) {
  const key = process.env.GOOGLE_GEOCODE_KEY;
  if (key) {
    const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&components=country:IN&language=en&key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    const data = r?.ok ? await r.json().catch(() => null) : null;
    if (data?.status === 'ZERO_RESULTS') return null;
    const hit = data?.results?.[0];
    if (hit) return hit.types.some((t) => /^(locality|administrative_area|country)/.test(t)) ? null : hit.geometry.location;
  }
  return null;
}
route('GET', '/api/app/geocode', async ({ req, query }) => {
  rateLimit(clientIp(req), 'geocode', 30, 60e3);
  const who = tokenClaim(bearer(req))?.id;
  await ownOnly(req, who);
  const q = query.get('q');
  if (q != null) {
    const text = String(q).trim().slice(0, 300);
    if (!text) throw fail(400, 'Type the address first.');
    const key = `q:${text.toLowerCase()}`;
    if (placeCache.has(key)) return placeCache.get(key);
    rateLimit(who ?? 'admin', 'geocode-family', 100, 3600e3, 'Too many address lookups. Please try again later.');
    const out = (await spotOfText(text)) ?? {}; // {}: cannot tell where it is
    if (placeCache.size > 500) placeCache.clear();
    placeCache.set(key, out);
    return out;
  }
  const lat = Number(query.get('lat')), lng = Number(query.get('lng'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw fail(400, 'That location is not valid.');
  const key = `${lat.toFixed(5)},${lng.toFixed(5)}`; // about 1 metre: the exact spot under the pin
  if (placeCache.has(key)) return placeCache.get(key);
  // Each new spot costs two paid Google requests: at most 100 an hour per family as well, whatever address they use.
  rateLimit(who ?? 'admin', 'geocode-family', 100, 3600e3, 'Too many address lookups. Please type the address in, or try again later.');
  const [g, near] = await Promise.all([googleAddress(lat, lng), googlePlace(lat, lng)]);
  let out = g;
  // The nearest named place goes in "Flat / house, building", so the family sees exactly where the pin is (they can edit it).
  if (out && near && !out.building.includes(near)) out = { ...out, place: near, building: [out.building, near].filter(Boolean).join(", ") };
  if (!out) throw fail(502, 'Could not find the address for your location. Please type it in.');
  if (placeCache.size > 500) placeCache.clear();
  placeCache.set(key, out);
  return out;
}, { admin: false });

// ===== Cal.com (experts with a Cal.com link) ===================================================
// The app shows the expert's real Cal.com free times and books inside the app: the server books on
// Cal.com with the signed-in customer's own name, email and phone (from the database, never typed
// again). Cal.com then emails the confirmation to the customer and the expert. No API key is needed:
// these Cal.com endpoints are public for public event types.
const CAL_API = 'https://api.cal.com/v2';
const IST = 'Asia/Kolkata';

// The expert's Cal.com or Hashboard event (kind 'cal' or 'hb'), or null when they use the app's own calendar.
// conn: the caller's transaction, when there is one: a second pool connection taken while it holds its locks could wait
// for ever when every connection is busy the same way.
async function calEventOf(proId, conn = db()) {
  const [[r]] = await conn.query('SELECT id, name, cal_url, cal_key FROM professionals WHERE id = ?', [String(proId ?? '')]);
  const link = calLink(r?.cal_url);
  if (!link) return null;
  // key: her own Cal.com API key, if one was saved in the dashboard. Not enumerable, so it is never written into a reply.
  return Object.defineProperty({ id: r.id, name: r.name, kind: link.kind, username: link.username, slug: link.slug }, 'key', { value: link.kind === 'cal' ? r.cal_key || null : null });
}
async function calExpert(proId) {
  const pro = await calEventOf(proId);
  if (!pro) throw fail(400, 'This expert has no Cal.com or Hashboard booking link.');
  return pro;
}

// Test servers only (CRADLEWELL_MAIL_TEST=1): CRADLEWELL_CAL_TEST_URL points Cal.com calls at a local stand-in.
const calApi = () => (process.env.CRADLEWELL_MAIL_TEST === '1' && process.env.CRADLEWELL_CAL_TEST_URL) || CAL_API;
async function calFetch(path, { method = 'GET', body, version = '2024-08-13', key } = {}) {
  let r;
  try {
    // key: the expert's own Cal.com API key (saved with her in the dashboard), else CAL_API_KEY (one Cradlewell key).
    // With her key, her bookings are made, moved and cancelled as her own Cal.com account, and Cal.com can be set to
    // refuse changes made without it.
    const auth = key || process.env.CAL_API_KEY;
    r = await fetch(`${calApi()}${path}`, { method, headers: { 'cal-api-version': version, 'Content-Type': 'application/json', ...(auth && { Authorization: `Bearer ${auth}` }) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  } catch { throw fail(502, 'Could not reach Cal.com. Check the internet connection and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.status === 'error') {
    const msg = data.error?.message ?? data.message ?? `Cal.com error ${r.status}`;
    throw fail(r.status >= 500 ? 502 : 400, `Cal.com: ${String(msg).trim()}`);
  }
  return data.data;
}

// "2026-12-05T09:30:00.000+05:30" or a UTC time -> { date: '2026-12-05', time: '09:30' } in India time.
const istParts = (iso) => {
  const d = new Date(new Date(iso).getTime() + 330 * 60000).toISOString();
  return { date: d.slice(0, 10), time: d.slice(11, 16) };
};
// India date and time -> UTC ISO, as Cal.com wants it.
const istToUtc = (date, time) => new Date(`${date}T${time}:00+05:30`).toISOString();

// Customer's contact details for Cal.com, from the database.
async function calAttendee(customerId, conn = db()) {
  const [[row]] = await conn.query('SELECT state FROM customers WHERE id = ?', [customerId]);
  const state = typeof row?.state === 'string' ? JSON.parse(row.state) : row?.state;
  const me = state?.customer;
  if (!me?.name) throw fail(400, 'Customer not found.');
  const email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(me.email ?? '') && !/@example\.(com|org)$/i.test(me.email) ? me.email : null;
  const digits = String(me.mobile ?? '').replace(/\D/g, '');
  const phone = digits.length === 10 ? `+91${digits}` : digits.length === 12 && digits.startsWith('91') ? `+${digits}` : null;
  if (!email && !phone) throw fail(400, 'Add your email or mobile number in Profile before booking.');
  return { name: me.name, timeZone: IST, language: 'en', ...(email && { email }), ...(phone && { phoneNumber: phone }) };
}

// seatUid: a seat in a group class: only that family's seat is cancelled, never the class for everyone.
// who: the expert (from calEventOf) or her ID, so her own Cal.com API key is used.
function calCancel(uid, reason, seatUid, who) {
  if (isHashboardUid(uid)) { hbCancel(uid, reason); return; }
  (async () => {
    const key = typeof who === 'string' ? (await calEventOf(who))?.key : who?.key;
    await calFetch(`/bookings/${encodeURIComponent(uid)}/cancel`, { method: 'POST', version: '2026-02-25', key, body: seatUid ? { seatUid, cancellationReason: reason } : { cancellationReason: reason } });
  })().catch((e) => console.log('Cal.com cancel failed:', e.message));
}

const calBookingOut = (b) => {
  const s = istParts(b.start); const e = istParts(b.end);
  return { uid: b.uid, date: s.date, start: s.time, end: e.time, status: b.status, location: typeof b.location === 'string' ? b.location : null,
    ...(b.seatUid && { seatUid: b.seatUid }) };
};

// The expert's free Cal.com times from `from` for `days` days, in India time: { 'YYYY-MM-DD': ['08:00', ...] }.
async function calOpenTimes(pro, from, days) {
  if (pro.kind === 'hb') return hbOpenTimes(pro, from, days);
  const qs = new URLSearchParams({ eventTypeSlug: pro.slug, username: pro.username, start: from, end: addDays(from, days), timeZone: IST });
  const data = await calFetch(`/slots?${qs}`, { version: '2024-09-04', key: pro.key });
  const slots = {};
  for (const list of Object.values(data ?? {})) for (const x of list) { const p = istParts(x.start); (slots[p.date] ??= []).push(p.time); }
  return slots;
}

// The class times on a teacher's Cal.com (the expert form's "Get times from Cal.com"): every start time her event offers
// in the next 4 weeks, and on which weekdays. Group classes need Cal.com (Hashboard cannot seat many families).
route('GET', '/api/admin/cal-times', async ({ query }) => {
  const link = calLink(query.get('url'));
  if (!link) throw fail(400, 'Paste the expert\'s Cal.com link first, like https://cal.com/name/yoga-class');
  noHashboardClasses({ ...link, name: 'This expert' });
  const open = await calOpenTimes(link, now().date, 28);
  const byTime = {};
  for (const [date, times] of Object.entries(open)) for (const t of times) (byTime[t] ??= new Set()).add(dow(date));
  const times = Object.keys(byTime).sort().map((start) => ({ start, days: [...byTime[start]].sort() }));
  if (!times.length) throw fail(404, 'Her Cal.com event has no free times in the next 4 weeks. Set her class times in Cal.com first.');
  return { times };
});

// The class teacher's free times for a family's class booking: at most 20 lookups a minute per family (each one asks
// Cal.com for 200 days), the same kind of limit as GET /api/app/cal/slots.
function calOpenTimesFor(customerId, pro, from) {
  noHashboardClasses(pro);
  rateLimit(customerId, 'cal-open', 20, 60e3, 'Too many tries. Please wait a minute and try again.');
  return calOpenTimes(pro, from, 200);
}

// A seat for the family in each class (sessions: the classes worked out by the booking rules). Kept across a database
// retry (ctx.once); if the booking is not saved, every seat is cancelled again (ctx.undo). The teacher's Cal.com event
// must have seats on: without them the first family would take the whole class time.
async function calSeats(pro, customerId, sessions, ctx) {
  noHashboardClasses(pro);
  const done = ctx.once.seats ??= [];
  try {
    for (const s of sessions.slice(done.length)) {
      const c = await calBook(pro, customerId, s.date, s.start, s.title, ctx.conn);
      if (!c.seatUid) { calCancel(c.uid, 'Group class booked without seats', undefined, pro); throw fail(409, `${pro.name}'s Cal.com event has no seats, so only one family could join a class. Please call us.`); }
      done.push(c);
    }
  } catch (e) {
    for (const c of done.splice(0)) calCancel(c.uid, 'Booking not completed in the Cradlewell app', c.seatUid, pro);
    throw e;
  }
  for (const c of done) ctx.undo.push(() => calCancel(c.uid, 'Booking not completed in the Cradlewell app', c.seatUid, pro));
  return done;
}

// Books the expert's Cal.com time for a family. Called only from the pay action, after every rule passed,
// so nothing unpaid is ever on the expert's calendar. Cal.com emails the customer and the expert.
async function calBook(pro, customerId, date, time, title, conn) {
  if (pro.kind === 'hb') return hbBook(pro, customerId, date, time, conn);
  const b = await calFetch('/bookings', { method: 'POST', version: '2026-02-25', key: pro.key, body: {
    eventTypeSlug: pro.slug, username: pro.username, start: istToUtc(date, time),
    attendee: await calAttendee(customerId, conn),
    metadata: { cradlewellCustomer: customerId, service: String(title).slice(0, 200) },
  } });
  return calBookingOut(Array.isArray(b) ? b[0] : b);
}

// Moves a Cal.com booking. Called only from the reschedule action, after the app's rules passed.
async function calMove(uid, date, time, pro) {
  return calBookingOut(await calFetch(`/bookings/${encodeURIComponent(uid)}/reschedule`, { method: 'POST', version: '2026-02-25', key: pro?.key,
    body: { start: istToUtc(date, time), reschedulingReason: 'Rescheduled in the Cradlewell app' } }));
}

// ===== Hashboard (cal.hashboard.in) ============================================================
// Experts whose booking link is on Hashboard. Hashboard's booking page reads free times and books through public
// addresses (no key). It has none to cancel or move a booking, so those wait in the dashboard's "Hashboard to-do" list
// (hashboard_cancels) for the care team to do in Hashboard.
const HB_API = 'https://calapi.hashboard.in/api/v1';
// Test servers only (CRADLEWELL_MAIL_TEST=1): CRADLEWELL_HASHBOARD_TEST_URL points at a local stand-in.
const hbApi = () => (process.env.CRADLEWELL_MAIL_TEST === '1' && process.env.CRADLEWELL_HASHBOARD_TEST_URL) || HB_API;
async function hbFetch(path, { method = 'GET', body } = {}) {
  let r;
  try {
    r = await fetch(`${hbApi()}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  } catch { throw fail(502, 'Could not reach Hashboard. Check the internet connection and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw fail(r.status >= 500 ? 502 : 400, `Hashboard: ${String(data.error ?? data.message ?? `error ${r.status}`).trim()}`);
  return data;
}

// The expert's Hashboard event (its ID, how far ahead it can be booked, price and questions), kept 5 minutes.
const hbPages = new Map();
async function hbPage(pro) {
  const key = `${pro.username}/${pro.slug}`;
  const hit = hbPages.get(key);
  if (hit && Date.now() - hit.at < 5 * 60e3) return hit.page;
  const page = await hbFetch(`/public/${encodeURIComponent(pro.username)}/${encodeURIComponent(pro.slug)}`);
  if (!page?.id) throw fail(502, `Hashboard did not find ${pro.name}'s booking page. Check the link in the dashboard.`);
  hbPages.set(key, { at: Date.now(), page });
  return page;
}

// Free times from `from` for `days` days, in India time: { 'YYYY-MM-DD': ['11:00', ...] }. Hashboard answers one day at
// a time, so up to 6 days are asked at once, each day kept a minute, and never past the last day the event takes.
const hbDays = new Map();
async function hbOpenTimes(pro, from, days) {
  const page = await hbPage(pro);
  const last = addDays(now().date, Number(page.maxDays) || 60);
  const dates = [];
  for (let d = from; d <= addDays(from, Math.max(1, days)) && d <= last; d = addDays(d, 1)) dates.push(d);
  if (hbDays.size > 2000) hbDays.clear();
  const slots = {};
  const one = async (date) => {
    const key = `${page.id}/${date}`;
    const hit = hbDays.get(key);
    const list = hit && Date.now() - hit.at < 60e3 ? hit.list
      : (await hbFetch(`/calendar/availability?bookingPageId=${encodeURIComponent(page.id)}&date=${date}&timezone=${encodeURIComponent(IST)}`)).slots ?? [];
    hbDays.set(key, { at: Date.now(), list });
    for (const x of list) { const p = istParts(x.start); (slots[p.date] ??= []).push(p.time); }
  };
  const queue = [...dates];
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => { while (queue.length) await one(queue.shift()); }));
  for (const d of Object.keys(slots)) slots[d].sort();
  return slots;
}

// Books the expert's Hashboard time for a family, as Hashboard's own booking page does. Hashboard emails the family
// and the expert (with the meeting link). Only free events without questions: a paid one is paid on Hashboard.
const hbMade = new Map(); // bookings made in the last 10 minutes: who and when, for the to-do if one is not saved
async function hbBook(pro, customerId, date, time, conn) {
  const page = await hbPage(pro);
  if (page.pricingType && page.pricingType !== 'free') throw fail(409, `${pro.name}'s Hashboard event takes payment on Hashboard. Make it free in Hashboard, then try again.`);
  if ((page.questions ?? []).some((q) => q.required)) throw fail(409, `${pro.name}'s Hashboard event asks required questions. Remove them in Hashboard, then try again.`);
  const who = await calAttendee(customerId, conn);
  if (!who.email) throw fail(400, 'Add your email in Profile before booking this expert.');
  const data = await hbFetch('/bookings/public', { method: 'POST', body: {
    bookingPageId: page.id, bookerName: who.name, bookerEmail: who.email, startTime: istToUtc(date, time), timezone: IST, answers: [], tracking: {},
    ...(who.phoneNumber && { bookerPhone: who.phoneNumber }), idempotencyKey: randomUUID() } });
  const b = data.booking;
  if (data.requiresPayment || !b?.id) throw fail(409, `${pro.name}'s Hashboard event did not confirm the booking. Please call us.`);
  const s = istParts(b.startTime ?? istToUtc(date, time));
  const e = b.endTime ? istParts(b.endTime) : null;
  const link = [b.metadata?.meetingUrl, b.locationValue].find((x) => /^https:\/\//.test(x ?? '')) ?? null;
  const out = { uid: `hb:${b.id}`, date: s.date, start: s.time, end: e?.time ?? fromMin(toMin(s.time) + (Number(page.duration) || 30)), status: b.status ?? 'accepted', location: link };
  for (const [k, v] of hbMade) if (Date.now() - v.at > 10 * 60e3) hbMade.delete(k);
  hbMade.set(out.uid, { at: Date.now(), proId: pro.id, customerId, date: out.date, start: out.start });
  return out;
}

// A Hashboard booking to cancel: added to the care team's "Hashboard to-do" list (Hashboard has no way for the app to
// cancel it). who: the expert, family, date and time, when the caller knows them (else from the session or hbMade).
async function hbCancel(uid, reason, who = null) {
  try {
    const [[s]] = who ? [[null]] : await db().query("SELECT pro_id AS proId, customer_id AS customerId, DATE_FORMAT(date, '%Y-%m-%d') AS date, start FROM sessions WHERE JSON_UNQUOTE(JSON_EXTRACT(data, '$.calUid')) = ? LIMIT 1", [uid]);
    const w = who ?? s ?? hbMade.get(uid) ?? {};
    await db().query(`INSERT INTO hashboard_cancels (uid, pro_id, customer_id, date, start, reason) VALUES (?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE reason = VALUES(reason), done_at = NULL`, [uid, w.proId ?? null, w.customerId ?? null, w.date ?? null, w.start ?? null, String(reason).slice(0, 200)]);
  } catch (e) { console.log('Hashboard to-do not saved:', uid, e.message); }
}

// Group classes need seats (many families in one class); Hashboard has none.
function noHashboardClasses(pro) {
  if (pro?.kind === 'hb') throw fail(409, `${pro.name}'s calendar is on Hashboard, which cannot take a group class. Please call us.`);
}

route('GET', '/api/admin/hashboard-todo', async () => {
  const [rows] = await db().query(`SELECT h.uid, h.pro_id AS proId, p.name AS expert, h.customer_id AS customerId,
      JSON_UNQUOTE(JSON_EXTRACT(c.state, '$.customer.name')) AS family, DATE_FORMAT(h.date, '%Y-%m-%d') AS date, h.start, h.reason, h.created_at AS createdAt
    FROM hashboard_cancels h LEFT JOIN professionals p ON p.id = h.pro_id LEFT JOIN customers c ON c.id = h.customer_id
    WHERE h.done_at IS NULL ORDER BY h.date IS NULL, h.date, h.start`);
  return { list: rows.map((r) => ({ ...r, bookingId: r.uid.slice(3) })) };
});
route('POST', '/api/admin/hashboard-todo/done', async ({ body }) => {
  const [r] = await db().query('UPDATE hashboard_cancels SET done_at = NOW() WHERE uid = ? AND done_at IS NULL', [String(body.uid ?? '')]);
  if (!r.affectedRows) throw fail(404, 'Already done.');
  return { ok: true };
});

// Signed-in families only, and at most 60 a minute from one place, so nobody can get the server blocked by Cal.com.
route('GET', '/api/app/cal/slots', async ({ req, query }) => {
  rateLimit(clientIp(req), 'cal', 60, 60e3);
  await ownOnly(req, tokenClaim(bearer(req))?.id);
  const pro = await calExpert(query.get('pro'));
  const start = query.get('start'); const end = query.get('end');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(end ?? '')) throw fail(400, 'start and end dates are required.');
  const days = diffDays(start, end);
  if (!(days >= 0 && days <= 200)) throw fail(400, 'Ask for at most 200 days of times.');
  return { slots: await calOpenTimes(pro, start, days) };
}, { admin: false });

// ===== Admin: login ============================================================================
route('POST', '/api/admin/login', noDb(async ({ req, body, res }) => {
  rateLimit(clientIp(req), 'admin', 10, 15 * 60e3, 'Too many sign-in tries. Please wait 15 minutes.');
  await loadSavedPassword(true);
  const emailOk = timingSafeEqual(digest(String(body.email ?? '').trim().toLowerCase()), digest((process.env.ADMIN_EMAIL ?? '').toLowerCase()));
  const passOk = await passwordIs(String(body.password ?? ''));
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD || !emailOk || !passOk) { await new Promise((r) => setTimeout(r, 400)); throw fail(401, 'Wrong email or password.'); }
  const token = adminToken('session', SESSION_HOURS * 60);
  res.setHeader('Set-Cookie', `cw_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}${secure(req)}`);
  return { ok: true };
}), { admin: false });

// "Forgot password?": a link to ADMIN_EMAIL (server/mail.mjs), good for 30 minutes and once. The new password is saved
// in the database (admin_password, see loadSavedPassword) and every dashboard sign-in ends. The answer is the same
// whether or not the email is the admin's. The link always uses PUBLIC_URL, never the request's own address.
// The link's token is signed with the current password (adminToken), so once the password changes it no longer works,
// on every server copy and after a restart; the new password must differ from the old one for that.
const RESET_MIN = 30;
route('POST', '/api/admin/forgot', noDb(async ({ req, body }) => {
  rateLimit(clientIp(req), 'admin-forgot', 5, 60 * 60e3, 'Too many requests. Please try again in an hour.');
  if (!mailOn()) throw fail(503, 'Email is not set up on the server yet (SMTP settings in .env.local). Until then, change ADMIN_PASSWORD in .env.local and restart the server.');
  const admin = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  if (admin && timingSafeEqual(digest(String(body.email ?? '').trim().toLowerCase()), digest(admin))) {
    await loadSavedPassword(true);
    const token = adminToken('reset', RESET_MIN);
    const base = (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 5173}`).replace(/\/$/, '');
    await sendMail({ to: process.env.ADMIN_EMAIL, subject: 'Reset your Cradlewell admin password',
      text: `Someone asked to reset the Cradlewell admin dashboard password.\n\nSet a new password here (the link works once, for ${RESET_MIN} minutes):\n${base}/admin/#/reset/${token}\n\nIf this was not you, ignore this email: your password stays the same.` })
      .catch((e) => { console.error('Reset email failed:', e.message); throw fail(502, 'Could not send the email. Check the SMTP settings in .env.local.'); });
  }
  return { ok: true };
}), { admin: false });
// POST /api/admin/reset-password { token, password (10 to 200 characters) } -> { ok }
route('POST', '/api/admin/reset-password', noDb(async ({ req, body }) => {
  rateLimit(clientIp(req), 'admin-reset', 10, 15 * 60e3, 'Too many tries. Please wait 15 minutes.');
  await loadSavedPassword(true);
  const token = String(body.token ?? '');
  if (!adminTokenOk(token, 'reset') || spent.has(token)) throw fail(400, 'This link has expired or was already used. Ask for a new one.');
  const pw = String(body.password ?? '');
  if (pw.length < 10 || pw.length > 200) throw fail(400, 'Use 10 to 200 characters.');
  if (/[\u0000-\u001f\u007f]/.test(pw)) throw fail(400, 'The password cannot contain line breaks or tabs.');
  if (await passwordIs(pw)) throw fail(400, 'Choose a password different from the current one.');
  const salt = randomBytes(16);
  const row = { hash: `scrypt:${salt.toString('hex')}:${(await scryptAsync(pw, salt, 32)).toString('hex')}`, env_mark: envMark() };
  spend(token);
  try {
    await connect();
    await db().query(`INSERT INTO admin_password (id, hash, env_mark) VALUES (1, ?, ?)
      ON DUPLICATE KEY UPDATE hash = VALUES(hash), env_mark = VALUES(env_mark)`, [row.hash, row.env_mark]);
  } catch (e) {
    spent.delete(token); // not saved: the link can be used again
    console.error('Saving the new admin password failed:', e.message);
    throw fail(503, 'Could not save the new password (database not reachable). Please try again.');
  }
  saved = { row, at: Date.now() }; // new signing key: every sign-in and reset link so far stops working
  return { ok: true };
}), { admin: false });

route('POST', '/api/admin/logout', noDb(async ({ req, res }) => {
  const t = cookieToken(req);
  if (adminTokenOk(t, 'session')) spend(t);
  res.setHeader('Set-Cookie', `cw_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure(req)}`);
  return { ok: true };
}), { admin: false });

route('GET', '/api/admin/me', noDb(async ({ req }) => ({ signedIn: isAdmin(req), now: now() })), { admin: false });

// The nurse app's admin dashboard (nurse server at NURSE_ADMIN_URL) shown inside this one, with this sign-in only:
// a pass signed with NURSE_SSO_SECRET (the same in the nurse server's .env.local), good for 60 seconds and once.
route('GET', '/api/admin/nurse-pass', noDb(async () => {
  const secret = process.env.NURSE_SSO_SECRET ?? '';
  if (secret.length < 16) throw fail(503, 'Set NURSE_SSO_SECRET in .env.local (the same value as in nurse-server/.env.local).');
  const body = `${Math.floor(Date.now() / 1000) + 60}.${randomBytes(9).toString('base64url')}`;
  return { url: (process.env.NURSE_ADMIN_URL || 'http://localhost:5180').replace(/\/$/, ''),
    pass: `${body}.${createHmac('sha256', secret).update(`nurse-admin.${body}`).digest('base64url')}` };
}));

// ===== Admin: shared lookups =====================================================================
async function lookups() {
  const pros = await loadPros();
  // Names saved on bookings of people who were removed.
  const [gone] = await db().query(`SELECT DISTINCT pro_id, JSON_UNQUOTE(JSON_EXTRACT(data, '$.proName')) AS name FROM bookings WHERE JSON_EXTRACT(data, '$.proName') IS NOT NULL
    UNION SELECT DISTINCT pro_id, JSON_UNQUOTE(JSON_EXTRACT(data, '$.proName')) FROM sessions WHERE JSON_EXTRACT(data, '$.proName') IS NOT NULL`);
  const former = Object.fromEntries(gone.map((g) => [g.pro_id, `${g.name} (removed)`]));
  const [cust] = await db().query('SELECT id, name, area, mobile FROM customers');
  const customers = Object.fromEntries(cust.map((c) => [c.id, c]));
  const proName = (id) => pros.find((p) => p.id === id)?.name ?? former[id] ?? id;
  const serviceName = (id) => services.find((s) => s.id === id)?.name ?? (id === 'pregnancy-package' ? 'Pregnancy packages' : id);
  const serviceShort = (id) => services.find((s) => s.id === id)?.short || serviceName(id);
  return { pros, customers, proName, serviceName, serviceShort };
}

const candidateOut = (x) => ({ id: x.nurse.id, name: x.nurse.name, photo: x.nurse.photo, experience: x.nurse.experience,
  available: x.available, freeDates: x.freeDates, why: x.why });

async function coverItems(L) {
  const t = now();
  const shifts = await recentShifts();
  const leaves = await loadLeaves();
  const ctx = nurseCtx(shifts, leaves);
  const age = await leaveAges();
  const [alerts] = await db().query('SELECT booking_id, nurse_id, date FROM cover_alerts');
  return coverNeeds(shifts, leaves, t.date).map((g) => {
    const c = L.customers[g.customerId];
    const familiar = shifts.filter((s) => s.customerId === g.customerId).map((s) => s.nurseId);
    const candidates = coverCandidates(g.shifts, ctx, { exclude: [g.nurseId], familiar }).map(candidateOut);
    return { ...g, shifts: undefined, nurseName: L.proName(g.nurseId), customerName: c?.name ?? g.customerId, area: c?.area,
      shiftType: g.shifts[0].shiftType, start: g.shifts[0].start, end: g.shifts[0].end, candidates,
      autoInSec: Math.max(0, Math.ceil(AUTO_COVER_SEC - groupAge(g, leaves, age))),
      alerted: alerts.some((a) => a.booking_id === g.bookingId && a.nurse_id === g.nurseId && g.dates.includes(a.date)) };
  });
}

// ===== Automatic backup nurses ====================================================================
// If nobody picks a backup within AUTO_COVER_MINUTES (default 30) of a nurse being marked away, the
// server assigns the best free nurse itself. If no nurse is free, the nurse who is away and the
// care team get a message (once per uncovered day); it keeps trying in case a nurse becomes free.
const AUTO_COVER_SEC = Number(process.env.AUTO_COVER_MINUTES ?? 30) * 60;
const leaveAges = async () => Object.fromEntries((await db().query('SELECT id, TIMESTAMPDIFF(SECOND, created_at, NOW()) AS age FROM leaves'))[0].map((r) => [r.id, r.age]));
// Seconds since the newest absence/leave behind this need was recorded.
const groupAge = (g, leaves, age) => Math.min(...leaves.filter((l) => l.nurseId === g.nurseId && g.dates.some((d) => d >= l.from && d <= l.to)).map((l) => age[l.id] ?? 0));

// Covers the given needs with the best free nurses; returns what was done and what nobody could take.
async function autoCoverGroups(groups) {
  const L = await lookups();
  const results = [];
  for (const g of groups) {
    const shifts = await recentShifts();
    const ctx = nurseCtx(shifts, await loadLeaves());
    const familiar = shifts.filter((s) => s.customerId === g.customerId).map((s) => s.nurseId);
    const { plan, uncovered } = autoPlan(g.shifts, ctx, { exclude: [g.nurseId], familiar });
    for (const p of plan) {
      await coverOne({ bookingId: g.bookingId, nurseId: g.nurseId, dates: p.dates, toNurseId: p.nurseId });
      results.push({ bookingId: g.bookingId, customer: L.customers[g.customerId]?.name, from: L.proName(g.nurseId), to: L.proName(p.nurseId), dates: p.dates });
    }
    if (uncovered.length) results.push({ bookingId: g.bookingId, customerId: g.customerId, nurseId: g.nurseId, customer: L.customers[g.customerId]?.name, from: L.proName(g.nurseId), to: null, dates: uncovered, shifts: g.shifts.filter((s) => uncovered.includes(s.date)) });
  }
  return results;
}

// Tells the nurse who is away and the care team about days nobody can cover (each day once).
async function alertNoCover(missing) {
  const L = await lookups();
  const pros = await loadPros();
  for (const m of missing) {
    const fresh = [];
    for (const d of m.dates) {
      const [r] = await db().query('INSERT IGNORE INTO cover_alerts (booking_id, nurse_id, date) VALUES (?,?,?)', [m.bookingId, m.nurseId, d]);
      if (r.affectedRows) fresh.push(d);
    }
    if (!fresh.length) continue;
    const nurse = pros.find((p) => p.id === m.nurseId) ?? { id: m.nurseId, name: L.proName(m.nurseId) };
    const c = L.customers[m.customerId];
    const [toNurse, toTeam] = noCoverMessages({ nurse, family: { name: c?.name ?? m.customerId }, area: c?.area, shifts: m.shifts.filter((s) => fresh.includes(s.date)) });
    await saveMessages([
      { ...toNurse, kind: 'nurse', bookingId: m.bookingId },
      { ...toTeam, kind: 'team', channel: 'dashboard', status: 'new', bookingId: m.bookingId },
    ]);
  }
  if (missing.length) await bumpVersion();
}

let ticking = false;
async function autoCoverTick() {
  if (ticking) return;
  ticking = true;
  try {
    await connect();
    const shifts = await allShifts(now().date); // today on only: the full list is loaded below only when something is due
    const leaves = await loadLeaves();
    const age = await leaveAges();
    const due = coverNeeds(shifts, leaves, now().date).filter((g) => groupAge(g, leaves, age) >= AUTO_COVER_SEC);
    if (!due.length) return;
    await loadPros();
    const results = await autoCoverGroups(due);
    for (const r of results.filter((x) => x.to)) console.log(`Auto-assigned ${r.to} for ${r.customer} (${r.dates.join(', ')}), covering ${r.from}.`);
    await alertNoCover(results.filter((x) => !x.to));
  } catch (e) { if (db()) console.log('Auto-assign check failed:', e.message); /* no MySQL yet: tried again next tick */ }
  finally { ticking = false; }
}
export function startAutoCover() {
  setInterval(autoCoverTick, Number(process.env.AUTO_COVER_TICK_MS ?? 30000)).unref();
  setInterval(makeupTick, Number(process.env.MAKEUP_TICK_MS ?? 5 * 60e3)).unref();
}

// ===== Extra classes for missed prenatal yoga classes ===========================================
// The experts dashboard keeps who came to each class (its xd_attendance table). A class marked absent gets one extra
// class inside the mother's valid days, or a note that none is left (makeupClass); a mark changed back to present
// takes the extra class away again if it has not started (undoMakeupClass). Nothing when that table is not there.
let makingUp = false;
export async function makeupTick() {
  if (makingUp) return;
  makingUp = true;
  try {
    await connect();
    let rows;
    try {
      [rows] = await db().query(
        `SELECT s.id, s.customer_id, s.pro_id, a.status FROM sessions s JOIN xd_attendance a ON a.session_id = s.id
         WHERE s.service_id IN (?) AND s.status <> 'cancelled' AND s.date >= ?
           AND ((a.status = 'absent' AND JSON_EXTRACT(s.data, '$.makeup') IS NULL)
             OR (a.status = 'present' AND JSON_UNQUOTE(JSON_EXTRACT(s.data, '$.makeup')) LIKE 'CW-S-%'))`, [MAKEUP_SERVICES, addDays(now().date, -60)]);
    } catch (e) { if (e.code === 'ER_NO_SUCH_TABLE') return; throw e; }
    if (!rows.length) return;
    await loadPros();
    for (const r of rows) {
      try { await (r.status === 'absent' ? giveMakeup(r) : takeBackMakeup(r)); }
      catch (e) { console.log(`Extra class for ${r.id} failed:`, e.message); }
    }
  } catch (e) { if (db()) console.log('Extra class check failed:', e.message); }
  finally { makingUp = false; }
}

// The family moves one group class to another class day (rescheduleSession checks which days). A teacher on Cal.com:
// only days Cal.com offers, a seat in the new class (kept across a database retry, given back if nothing is saved), and
// the old seat freed once the move is saved. Else the meeting link the others in that class already have.
async function moveGroupClass(d, s, date, time, ctx) {
  const pro = await calEventOf(s.proId, ctx.conn);
  if (!pro) {
    const trial = rescheduleSession(d, s.id, date, time, ctx.now);
    if (trial.error) return trial;
    const link = await classLinkOf(s.proId, s.serviceId, trial.session.date, trial.session.start, d.customer.id, ctx.conn);
    return rescheduleSession(d, s.id, date, time, ctx.now, null, { link });
  }
  const open = ctx.once.open ??= await calOpenTimesFor(d.customer.id, pro, ctx.now.date);
  const trial = rescheduleSession(d, s.id, date, time, ctx.now, null, { open });
  if (trial.error) return trial;
  const seat = ctx.once.seat ??= await calBook(pro, d.customer.id, trial.session.date, trial.session.start, s.title, ctx.conn);
  if (!seat.seatUid) { calCancel(seat.uid, 'Group class booked without seats', undefined, pro); delete ctx.once.seat; throw fail(409, `${pro.name}'s Cal.com event has no seats. Please call us.`); }
  ctx.undo.push(() => calCancel(seat.uid, 'Class move not completed in the Cradlewell app', seat.seatUid, pro));
  if (s.calUid) ctx.after.push(() => calCancel(s.calUid, `Family moved this class to ${fmtDate(trial.session.date, 'short')} in the Cradlewell app`, s.calSeatUid, pro));
  return rescheduleSession(d, s.id, date, time, ctx.now, null, { open, seat });
}

// The meeting link the other families in a class (teacher, service, day, time) already have: made by the experts
// dashboard (xdLink) or given by the expert. null when nobody else has a real one yet.
async function classLinkOf(proId, serviceId, date, start, customerId, conn = db()) {
  const [[o]] = await conn.query(
    `SELECT JSON_UNQUOTE(JSON_EXTRACT(data, '$.meetUrl')) AS meetUrl, JSON_EXTRACT(data, '$.xdLink') = CAST('true' AS JSON) AS xdLink FROM sessions
     WHERE pro_id = ? AND service_id = ? AND date = ? AND start = ? AND status <> 'cancelled' AND customer_id <> ?
       AND JSON_EXTRACT(data, '$.meetUrl') IS NOT NULL AND JSON_UNQUOTE(JSON_EXTRACT(data, '$.meetUrl')) <> ? LIMIT 1`,
    [proId, serviceId, date, start, customerId, DEMO_MEET_URL]);
  return o ? { meetUrl: o.meetUrl, xdLink: !!Number(o.xdLink) } : null;
}

async function giveMakeup(r) {
  // A teacher on Cal.com: only a class day Cal.com still offers, and a seat in it, as when the classes were booked.
  const pro = await calEventOf(r.pro_id);
  let open = null, seat = null;
  noHashboardClasses(pro);
  if (pro) {
    open = await calOpenTimes(pro, now().date, 60);
    const trial = makeupClass(await loadCustomer(r.customer_id), r.id, now(), open);
    if (trial.session) {
      seat = await calBook(pro, r.customer_id, trial.session.date, trial.session.start, trial.session.title);
      if (!seat.seatUid) { calCancel(seat.uid, 'Group class booked without seats', undefined, pro); throw new Error(`${pro.name}'s Cal.com event has no seats.`); }
    }
  }
  // The meeting link the others in that class already have (made by the experts dashboard, or given by the expert).
  let link = null;
  if (!seat) {
    const trial = makeupClass(await loadCustomer(r.customer_id), r.id, now(), open);
    if (trial.session) link = await classLinkOf(r.pro_id, trial.session.serviceId, trial.session.date, trial.session.start, r.customer_id);
  }
  try {
    const out = await changeCustomer(r.customer_id, (data) => makeupClass(data, r.id, now(), open, seat, link));
    if (out.session) console.log(`Extra class ${out.session.id} on ${out.session.date} for missed class ${r.id}.`);
  } catch (e) {
    if (seat) calCancel(seat.uid, 'Extra class not saved in the Cradlewell app', seat.seatUid, pro);
    throw e;
  }
}

async function takeBackMakeup(r) {
  const out = await changeCustomer(r.customer_id, (data) => undoMakeupClass(data, r.id, now()));
  if (out.session?.calUid) calCancel(out.session.calUid, 'Extra class not needed: the class was attended', out.session.calSeatUid, out.session.proId);
}

// ===== Admin: overview ===========================================================================
route('GET', '/api/admin/overview', async () => {
  const t = now();
  const L = await lookups();
  const shifts = await recentShifts();
  const leaves = await loadLeaves();
  const [bookings] = await db().query('SELECT * FROM bookings');
  const [payments] = await db().query('SELECT * FROM payments');
  const [requests] = await db().query(`SELECT * FROM replacement_requests WHERE status = 'received' ORDER BY created_at`);
  const [enquiries] = await db().query(`SELECT * FROM enquiries WHERE status = 'received' ORDER BY created_at LIMIT 500`);
  const [moved] = await db().query(`SELECT * FROM sessions WHERE JSON_EXTRACT(data, '$.rescheduledFrom') IS NOT NULL AND date >= ? ORDER BY date, start`, [t.date]);

  // Night shifts that started yesterday are still running this morning.
  const homeToday = shifts.filter((s) => s.date === t.date || (s.date === addDays(t.date, -1) && toMin(s.end) <= toMin(s.start) && toMin(t.time) < toMin(s.end)));

  // Nursing plans (first booking + extensions) that end within 3 days.
  const roots = bookings.filter((b) => b.type === 'nursing' && !b.extends_booking_id && b.status !== 'cancelled');
  const endingSoon = roots.map((b) => {
    const group = bookings.filter((x) => (x.id === b.id || x.extends_booking_id === b.id) && x.status !== 'cancelled');
    const end = group.map((x) => x.end_date).sort().at(-1);
    return { bookingId: b.id, customer: L.customers[b.customer_id]?.name, customerId: b.customer_id, phone: L.customers[b.customer_id]?.mobile ?? '', nurse: L.proName(b.pro_id), end };
  }).filter((p) => p.end >= t.date && p.end <= addDays(t.date, 3)).sort((a, b) => a.end.localeCompare(b.end));

  const bookingById = new Map(bookings.map((b) => [b.id, b]));
  // Collections: payments for bookings that are not cancelled (a cancelled booking's money is not counted as kept).
  const paid = payments.filter((p) => p.status === 'paid' && bookingById.get(p.booking_id)?.status !== 'cancelled');
  const cover = await coverItems(L);
  const toSchedule = await packagesToSchedule(L, bookings);

  // Registered families (signed up), and how many of them paid for a booking they kept.
  const [fam] = await db().query(`SELECT id FROM customers WHERE password_hash IS NOT NULL OR JSON_UNQUOTE(JSON_EXTRACT(state, '$.persona')) = 'account'`);
  const payers = new Set(paid.map((p) => p.customer_id));

  return {
    now: t,
    kpis: {
      families: fam.length, familiesPaid: fam.filter((c) => payers.has(c.id)).length,
    },
    ...await pinBoard(L, homeToday, leaves, t),
    actions: {
      cover,
      replacements: requests.map((r) => ({ id: r.id, bookingId: r.booking_id, customer: L.customers[r.customer_id]?.name, area: L.customers[r.customer_id]?.area ?? '', nurse: L.proName(r.nurse_id), reason: r.reason, details: r.details, when: r.when_type, from: r.from_date, createdAt: r.created_at })),
      enquiries: enquiries.map((e) => ({ id: e.id, customer: L.customers[e.customer_id]?.name ?? e.customer_id, phone: L.customers[e.customer_id]?.mobile, createdAt: e.created_at, ...e.data })),
      reschedules: moved.map((s) => ({ id: s.id, title: s.title, pro: L.proName(s.pro_id), customer: L.customers[s.customer_id]?.name, date: s.date, start: s.start, from: s.data.rescheduledFrom })),
      endingSoon,
      packages: toSchedule,
    },
  };
});

// Today's check-ins. A visit whose nurse has an earlier visit to that family not finished gets blockedBy (the family's
// app holds its PINs back; the care team has them in Missed PINs).
async function pinBoard(L, homeToday, leaves, t) {
  const held = await heldVisits(t);
  const checkins = (await todaysCheckins(L, homeToday, leaves, t)).map((c) => ({ ...c,
    blockedBy: held.find((h) => h.bookingId === c.bookingId && h.date === c.date)?.blockedBy ?? null }));
  return { checkins };
}

// ===== Admin: missed PINs =======================================================================
// Visits whose check-in or check-out PIN was still not entered when the shift ended (MISSED_PIN_AFTER_MIN), and visits whose PINs the
// family's app holds back (the same nurse has an earlier visit there not finished): nurse, family, shift and both PINs,
// so the care team can give the nurse the PIN to enter in her app.
route('GET', '/api/admin/missed-pins', async () => {
  const L = await lookups();
  const list = (await missedPins(now())).map((m) => ({ ...m, nurse: L.proName(m.nurseId), nursePhone: L.pros.find((p) => p.id === m.nurseId)?.phone ?? '' }));
  return { now: now(), list };
});

// Today's home visits and whether the nurse has checked in with the family's PIN.
// status: late (shift started, no check-in) | in | out | later (not started) | cover (nurse away, no backup yet).
async function todaysCheckins(L, homeToday, leaves, t) {
  if (!homeToday.length) return [];
  const [checks] = await db().query('SELECT * FROM shift_checks WHERE (booking_id, date) IN (?)', [homeToday.map((s) => [s.bookingId, s.date])]);
  const nowAbs = absMin(t.date, t.time);
  return homeToday.map((s) => {
    const c = checks.find((x) => x.booking_id === s.bookingId && x.date === s.date);
    const startAbs = absMin(s.date, s.start);
    const away = leaves.some((l) => l.nurseId === s.nurseId && s.date >= l.from && s.date <= l.to);
    const status = c?.checked_out_at ? 'out' : c?.checked_in_at ? 'in' : away ? 'cover' : nowAbs > startAbs ? 'late' : 'later';
    const nurse = L.pros.find((p) => p.id === s.nurseId);
    return {
      bookingId: s.bookingId, date: s.date, start: s.start, end: s.end, status, customerId: s.customerId, nurseId: s.nurseId,
      nurse: L.proName(s.nurseId), nursePhone: nurse?.phone ?? '', customer: L.customers[s.customerId]?.name ?? s.customerId, area: L.customers[s.customerId]?.area ?? '', customerPhone: L.customers[s.customerId]?.mobile ?? '',
      inAt: c?.checked_in_at?.slice(11, 16) ?? null, outAt: c?.checked_out_at?.slice(11, 16) ?? null,
      lateMin: status === 'late' ? nowAbs - startAbs : 0,
      pinOpens: fromMin(((toMin(status === 'in' ? s.end : s.start) - PIN_OPENS_BEFORE_MIN) % 1440 + 1440) % 1440),
    };
  }).sort((a, b) => ['late', 'cover', 'in', 'later', 'out'].indexOf(a.status) - ['late', 'cover', 'in', 'later', 'out'].indexOf(b.status) || a.start.localeCompare(b.start));
}

// Packages sold this month: pregnancy (by month), nursing care (by package, plus extensions), expert session packages.
// Packages sold in one month (?month=YYYY-MM, up to this month; this month by default), for the overview's Package sales
// table and package cards.

// inPeriod(date): whether a booking made on that date counts.
function packagesSold(bookings, inPeriod) {
  const sold = bookings.filter((b) => inPeriod(b.created_at) && b.status !== 'cancelled');
  const total = (l) => ({ count: l.length, amount: l.reduce((a, b) => a + b.amount, 0) });
  const pkgOf = (b) => b.data?.packageId;

  const preg = sold.filter((b) => b.type === 'package');
  const pregnancy = {
    ...total(preg),
    rows: packageData.pregnancy.filter((p) => p.enabled).map((p) => ({ label: p.label ?? `Month ${p.months[0]}`, ...total(preg.filter((b) => pkgOf(b) === p.id)) })),
  };

  const care = sold.filter((b) => b.type === 'nursing');
  const nursing = {
    ...total(care),
    rows: [...packageData.nursing.filter((p) => p.enabled && !p.extension).map((p) => ({ label: p.name, ...total(care.filter((b) => !b.extends_booking_id && pkgOf(b) === p.id)) })),
      { label: 'Care extensions', ...total(care.filter((b) => b.extends_booking_id)) }],
  };

  // Expert sessions sold: one row per service; each booking counts once, whatever number of sessions it holds.
  // The free care consultation is not a sale.
  const expertSold = sold.filter((b) => b.type === 'consult' && b.service_id !== 'free-consult');
  // Removed or switched-off services are not listed (anything sold of them still counts, as "Other").
  const onSale = (id) => services.some((x) => x.id === id && !x.removed && x.active !== false);
  const expertRows = Object.entries(packageData.consultation).filter(([id, opts]) => onSale(id) && opts.some((o) => o.price > 0)).map(([serviceId]) => ({
    label: services.find((x) => x.id === serviceId).name.replace(/ Consultation$/, ''),
    ...total(expertSold.filter((b) => b.service_id === serviceId)),
  }));
  // Packages no longer on sale (or renamed) still count: shown as "Other".
  const withOther = (x) => { const rest = x.count - x.rows.reduce((n, r) => n + r.count, 0); return rest > 0 ? { ...x, rows: [...x.rows, { label: 'Other', count: rest, amount: x.amount - x.rows.reduce((n, r) => n + r.amount, 0) }] } : x; };
  return { pregnancy: withOther(pregnancy), nursing: withOther(nursing), expert: withOther({ ...total(expertSold), rows: expertRows }) };
}

// ===== Admin: pregnancy combination packages (paid in the app; the care team schedules each session) ====
// A package booking row as the shared booking rules expect it.
const pkgBooking = (b) => ({ ...b.data, id: b.id, proId: b.pro_id, status: b.status, customerId: b.customer_id });
async function packagesToSchedule(L, bookings) {
  const pkgs = bookings.filter((b) => b.type === 'package' && b.status !== 'cancelled');
  if (!pkgs.length) return [];
  const [sess] = await db().query(`SELECT booking_id AS bookingId, service_id AS serviceId, status FROM sessions WHERE booking_id IN (?)`, [pkgs.map((b) => b.id)]);
  return pkgs.map((b) => {
    const pr = packageProgress({ sessions: sess }, pkgBooking(b));
    return { bookingId: b.id, name: b.option_label, customer: L.customers[b.customer_id]?.name ?? b.customer_id, phone: L.customers[b.customer_id]?.mobile,
      left: pr.left, total: pr.total, createdAt: b.created_at };
  }).filter((x) => x.left > 0).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
async function loadPackage(id) {
  const [[b]] = await db().query(`SELECT * FROM bookings WHERE id = ? AND type = 'package'`, [id]);
  if (!b) throw fail(404, 'Package booking not found.');
  return b;
}
// Other families' sessions with this expert: busy times only.
async function othersBusy(proId, customerId) {
  const [rows] = await db().query(`SELECT date, start, end FROM sessions WHERE pro_id = ? AND customer_id <> ? AND status <> 'cancelled'`, [proId, customerId]);
  return [...rows.map((r) => ({ proId, date: r.date, time: r.start, duration: toMin(r.end) - toMin(r.start) })), ...await blockedBusy(proId, addDays(now().date, -1))];
}
// Times the care team keeps this expert free: busy for every booking.
async function blockedBusy(proId, from, conn = db()) {
  const [rows] = await conn.query('SELECT date, start, end FROM expert_blocks WHERE pro_id = ? AND date >= ?', [proId, from]);
  // And the times she is busy in her own Google Calendar (experts dashboard).
  return [...rows, ...await googleBusy(from, proId)].map((r) => ({ proId, date: r.date, time: r.start, duration: toMin(r.end) - toMin(r.start) }));
}

route('GET', '/api/admin/packages/:id', async ({ params }) => {
  const L = await lookups();
  const b = await loadPackage(params.id);
  const [sess] = await db().query('SELECT * FROM sessions WHERE booking_id = ? ORDER BY date, start', [b.id]);
  const pr = packageProgress({ sessions: sess.map((s) => ({ bookingId: s.booking_id, serviceId: s.service_id, status: s.status })) }, pkgBooking(b));
  return {
    id: b.id, name: b.option_label, customer: L.customers[b.customer_id]?.name ?? b.customer_id, phone: L.customers[b.customer_id]?.mobile,
    amount: b.amount, validUntil: b.data.validUntil, createdAt: b.created_at, left: pr.left, total: pr.total, now: now(),
    items: pr.items.map((i) => ({ ...i, name: L.serviceName(i.serviceId), duration: sessionMinutes(i.serviceId),
      experts: L.pros.filter((p) => p.role === 'consultant' && p.active !== false && p.services?.includes(i.serviceId)).map((p) => ({ id: p.id, name: p.name, photo: p.photo })) })),
    sessions: sess.filter((s) => s.status !== 'cancelled').map((s) => ({ id: s.id, title: s.title, pro: L.proName(s.pro_id), date: s.date, start: s.start, end: s.end })),
  };
});

// Free times of one expert on one day for a package session (this family's other sessions count too).
route('GET', '/api/admin/packages/:id/slots', async ({ params, query }) => {
  const L = await lookups();
  const b = await loadPackage(params.id);
  const pro = L.pros.find((p) => p.id === query.get('proId'));
  const serviceId = query.get('serviceId'); const date = query.get('date');
  if (!pro || !serviceId || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw fail(400, 'Choose a service, an expert and a date.');
  const data = await loadCustomer(b.customer_id);
  const duration = sessionMinutes(serviceId);
  // An expert on Cal.com: her real free times that day (not the family's other sessions).
  const cal = await calEventOf(pro.id);
  if (cal) {
    const open = { slots: await calOpenTimes(cal, date, 1) };
    return { slots: calTimes(open, date, duration, data.sessions).map((t) => ({ ...t, end: fromMin(toMin(t.time) + duration) })) };
  }
  const ctx = { now: now(), sessions: data.sessions, external: await othersBusy(pro.id, b.customer_id) };
  return { slots: daySlots(pro, date, duration, ctx) };
});

route('POST', '/api/admin/packages/:id/sessions', async ({ params, body }) => {
  await loadPros(); // the shared booking rules see the current team
  const b = await loadPackage(params.id);
  const input = { bookingId: b.id, serviceId: String(body.serviceId ?? ''), proId: String(body.proId ?? ''), date: String(body.date ?? ''), start: String(body.start ?? '') };
  // An expert on Cal.com: booked there too, after the app's rules passed; cancelled again if it is not saved.
  const calPro = await calEventOf(input.proId);
  let cal = null;
  try {
    const out = await changeCustomer(b.customer_id, async (data, conn) => {
      const busy = input.proId ? await expertBusy(conn, input.proId, b.customer_id, addDays(now().date, -1)) : [];
      if (!calPro) return schedulePackageSession(data, input, now(), busy);
      const trial = schedulePackageSession(data, input, now(), [], { cal: { uid: 'pending', date: input.date, start: input.start, end: input.start } });
      if (trial.error) return trial;
      cal ??= await calBook(calPro, b.customer_id, input.date, input.start, trial.session.title);
      return schedulePackageSession(data, { ...input, date: cal.date, start: cal.start }, now(), [], { cal });
    });
    return { ok: true, session: out.session };
  } catch (e) {
    if (cal) calCancel(cal.uid, 'Booking not completed in the Cradlewell dashboard', undefined, calPro);
    throw e;
  }
});

// ===== Admin: families and payments ==============================================================
// Family accounts, for the Families page: who they are, what they booked, and whether they asked to be deleted.
route('GET', '/api/admin/customers', async () => {
  const t = now();
  const [rows] = await db().query(`SELECT c.id, c.name, c.mobile, c.email, c.area, (c.password_hash IS NOT NULL OR JSON_UNQUOTE(JSON_EXTRACT(c.state, '$.persona')) = 'account') AS signedUp,
      (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = c.id) AS bookings,
      (SELECT COUNT(*) FROM nurse_shifts s WHERE s.customer_id = c.id AND s.date >= ?) AS visitsLeft,
      (SELECT COUNT(*) FROM sessions s WHERE s.customer_id = c.id AND s.status = 'confirmed' AND s.date >= ?) AS sessionsLeft,
      (SELECT COUNT(*) FROM enquiries e WHERE e.customer_id = c.id AND e.status = 'received' AND JSON_UNQUOTE(JSON_EXTRACT(e.data, '$.type')) = 'delete-account') > 0 AS deleteAsked,
      bs.step, bs.service AS stepService, bs.at_ms AS stepAt,
      (SELECT MAX(po.created_at) FROM payment_orders po WHERE po.customer_id = c.id) AS payOpenedAt
    FROM customers c LEFT JOIN booking_steps bs ON bs.customer_id = c.id ORDER BY c.id`, [t.date, t.date]);
  // Where a family stopped booking: 6 = opened the payment (Razorpay) but did not pay; 0 = only signed up.
  return rows.map(({ step, stepService, stepAt, payOpenedAt, ...r }) => ({ ...r, signedUp: !!r.signedUp, deleteAsked: !!r.deleteAsked, bookings: Number(r.bookings),
    visitsLeft: Number(r.visitsLeft), sessionsLeft: Number(r.sessionsLeft),
    stopped: payOpenedAt ? { step: 6, service: stepService ?? '', at: Number(payOpenedAt) }
      : step ? { step: Number(step), service: stepService, at: Number(stepAt) } : { step: 0, service: '', at: null } }));
});

// Families who have paid for at least one service: what they bought, how much they paid, and whether care is still going.
// Care stage comes from what they booked (newborn nursing → postpartum, pregnancy packages → pregnancy; for other
// services, the stage the service is only offered in), taking their latest booking that tells.
const stageOf = (b) => b.type === 'nursing' ? 'Postpartum' : b.type === 'package' ? 'Pregnancy'
  : rules.pregnancy[b.service_id] && !rules.postpartum[b.service_id] ? 'Pregnancy'
  : rules.postpartum[b.service_id] && !rules.pregnancy[b.service_id] ? 'Postpartum' : null;
route('GET', '/api/admin/paid-customers', async () => {
  const t = now();
  const L = await lookups();
  const [pays] = await db().query(`SELECT p.customer_id, p.amount, p.date, b.type, b.service_id, b.option_label, b.shift_type, b.extends_booking_id FROM payments p
    LEFT JOIN bookings b ON b.id = p.booking_id WHERE p.status = 'paid' ORDER BY p.date, p.id`);
  const [left] = await db().query(`SELECT customer_id, SUM(n) AS n FROM (
      SELECT customer_id, COUNT(*) AS n FROM nurse_shifts WHERE date >= ? GROUP BY customer_id
      UNION ALL SELECT customer_id, COUNT(*) FROM sessions WHERE status = 'confirmed' AND date >= ? GROUP BY customer_id) x GROUP BY customer_id`, [t.date, t.date]);
  const active = new Set(left.filter((r) => Number(r.n) > 0).map((r) => r.customer_id));
  const by = new Map();
  for (const p of pays) {
    const c = by.get(p.customer_id) ?? { id: p.customer_id, services: [], paid: 0, purchases: 0, stage: null, lastPaid: p.date };
    // One chip per service with how many times it was bought, e.g. "Nursing × 3".
    const name = p.type === 'package' ? 'Pregnancy package' : p.type === 'nursing' ? 'Nursing' : L.serviceShort(p.service_id);
    const s = c.services.find((x) => x.name === name);
    if (s) s.n += 1; else if (name) c.services.push({ name, n: 1, nursing: p.type === 'nursing' });
    c.paid += p.amount; c.purchases += 1; c.lastPaid = p.date;
    c.stage = stageOf(p) ?? c.stage;
    by.set(p.customer_id, c);
  }
  return [...by.values()].reverse().map((c) => ({ ...c, name: L.customers[c.id]?.name ?? c.id, area: L.customers[c.id]?.area ?? '', mobile: L.customers[c.id]?.mobile ?? '',
    status: active.has(c.id) ? 'active' : 'completed' }));
});

// One paid customer's profile: each service bought (sessions or nurse days done and left, with the expert or nurse),
// every purchase, every payment, and the contact details.
route('GET', '/api/admin/paid-customers/:id', async ({ params }) => {
  const t = now();
  const L = await lookups();
  const [[cu]] = await db().query('SELECT id, name, mobile, email, area FROM customers WHERE id = ?', [params.id]);
  if (!cu) throw fail(404, 'Customer not found.');
  const [pays] = await db().query(`SELECT p.id, p.booking_id, p.amount, p.method, p.status, p.date, p.invoice_no, b.type, b.service_id, b.option_label, b.pro_id,
      b.shift_type, b.extends_booking_id, b.status AS booking_status, JSON_EXTRACT(b.data, '$.sessionsTotal') AS sessions_total
    FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id WHERE p.customer_id = ? ORDER BY p.date, p.id`, [cu.id]);
  const paid = pays.filter((p) => p.status === 'paid');
  const ids = [...new Set(paid.map((p) => p.booking_id)), ''];
  const [shifts] = await db().query('SELECT booking_id, nurse_id, date FROM nurse_shifts WHERE booking_id IN (?) ORDER BY date', [ids]);
  const [sess] = await db().query("SELECT booking_id, pro_id, date, end FROM sessions WHERE booking_id IN (?) AND status = 'confirmed'", [ids]);
  const past = (date, end) => date < t.date || (date === t.date && end <= t.time);
  const staff = (pid) => L.pros.find((x) => x.id === pid && x.role !== 'coordinator') ? L.proName(pid) : null;
  const cards = new Map();
  for (const p of paid) {
    const nursing = p.type === 'nursing', pkg = p.type === 'package';
    // Nursing: one card per booking, with its extensions on it (plan: what was booked first; extensions: days added).
    const key = pkg ? `package:${p.option_label}` : nursing ? `nursing:${p.extends_booking_id || p.booking_id}` : p.service_id;
    const c = cards.get(key) ?? { key, name: pkg ? p.option_label : L.serviceName(p.service_id), unit: nursing ? 'days' : 'sessions', purchases: 0, total: 0, done: 0, upcoming: 0, people: [],
      ...(nursing && { plan: null, extensions: [] }) };
    const add = (name) => name && !c.people.includes(name) && c.people.push(name);
    c.purchases += 1;
    if (nursing) {
      const sh = shifts.filter((s) => s.booking_id === p.booking_id);
      c.total += sh.length; c.done += sh.filter((s) => s.date < t.date).length; c.upcoming += sh.filter((s) => s.date >= t.date).length;
      if (p.extends_booking_id) c.extensions.push({ label: p.option_label, days: sh.length });
      else c.plan = [p.option_label, p.shift_type && p.shift_type[0].toUpperCase() + p.shift_type.slice(1)].filter(Boolean).join(' · ');
      add(staff(sh.at(-1)?.nurse_id ?? p.pro_id));
    } else {
      const ss = sess.filter((s) => s.booking_id === p.booking_id);
      c.total += Number(p.sessions_total) || ss.length || 1;
      c.done += ss.filter((s) => past(s.date, s.end)).length; c.upcoming += ss.filter((s) => !past(s.date, s.end)).length;
      ss.forEach((s) => add(staff(s.pro_id))); if (!ss.length) add(staff(p.pro_id));
    }
    cards.set(key, c);
  }
  const list = [...cards.values()].map((c) => ({ ...c, left: Math.max(0, c.total - c.done), active: c.upcoming > 0 || (c.unit === 'sessions' && c.done < c.total) }));
  return {
    customer: { ...cu, stage: paid.reduce((s, p) => stageOf(p) ?? s, null), active: list.some((c) => c.active) },
    paid: paid.reduce((a, p) => a + p.amount, 0), purchases: paid.length, since: paid[0]?.date ?? null,
    services: list,
    history: paid.slice().reverse().map((p) => ({ date: p.date, bookingId: p.booking_id, key: p.type === 'package' ? `package:${p.option_label}` : p.service_id,
      service: p.type === 'package' ? p.option_label : L.serviceName(p.service_id),
      option: p.type === 'package' ? null : p.extends_booking_id ? `${p.option_label} · extension of ${p.extends_booking_id}` : p.option_label,
      pro: staff(p.pro_id), amount: p.amount, bookingStatus: p.booking_status })),
    payments: pays.slice().reverse().map((p) => ({ id: p.id, date: p.date, invoiceNo: p.invoice_no ?? p.id, bookingId: p.booking_id, method: p.method, amount: p.amount, status: p.status })),
  };
});

// Deletes a family's account permanently: profile, sign-in, sessions, nurse shifts and visit check-ins, requests, messages,
// chats and app installs. Their nurse days become free. Payments and bookings stay (tax invoices must be kept for years;
// the booking keeps the name and address printed on the invoice): bookings not completed are marked cancelled.
// Upcoming Cal.com sessions are cancelled there too, so the expert's calendar is cleared. Cannot be undone.
route('DELETE', '/api/admin/customers/:id', async ({ params }) => {
  const id = params.id;
  const [[c]] = await db().query('SELECT id, mobile FROM customers WHERE id = ?', [id]);
  if (!c) throw fail(404, 'Account not found.');
  const t = now();
  const [cal] = await db().query(`SELECT pro_id, JSON_UNQUOTE(JSON_EXTRACT(data, '$.calUid')) AS uid, JSON_UNQUOTE(JSON_EXTRACT(data, '$.calSeatUid')) AS seat FROM sessions
    WHERE customer_id = ? AND status = 'confirmed' AND date >= ? AND JSON_EXTRACT(data, '$.calUid') IS NOT NULL`, [id, t.date]);
  await tx(async (conn) => {
    const [bk] = await conn.query('SELECT id FROM bookings WHERE customer_id = ?', [id]);
    const ids = bk.map((b) => b.id);
    if (ids.length) {
      for (const table of ['shift_checks', 'cover_alerts']) await conn.query(`DELETE FROM ${table} WHERE booking_id IN (?)`, [ids]);
      await conn.query('DELETE FROM messages WHERE booking_id IN (?)', [ids]);
    }
    await conn.query("DELETE FROM messages WHERE recipient_kind = 'family' AND recipient_id = ?", [id]);
    for (const table of ['nurse_shifts', 'sessions', 'replacement_requests', 'enquiries', 'visit_ratings', 'visit_rating_skips', 'booking_steps', 'customer_devices']) {
      await conn.query(`DELETE FROM ${table} WHERE customer_id = ?`, [id]);
    }
    await conn.query("UPDATE bookings SET status = 'cancelled' WHERE customer_id = ? AND status <> 'completed'", [id]);
    if (ids.length) await conn.query('DELETE FROM nurse_arrivals WHERE booking_id IN (?)', [ids]);
    await conn.query('UPDATE app_installs SET customer_id = NULL WHERE customer_id = ?', [id]); // the install count stays, not who it was
    // Chats with nurses (and their files), and a pending SMS sign-in code for the number.
    await conn.query('DELETE f FROM chat_files f JOIN chat_messages m ON m.id = f.message_id WHERE m.customer_id = ?', [id]);
    await conn.query('DELETE FROM chat_messages WHERE customer_id = ?', [id]);
    const mobile = String(c.mobile ?? '').replace(/\D/g, '').slice(-10);
    if (mobile) await conn.query('DELETE FROM sms_codes WHERE mobile = ?', [mobile]);
    await conn.query('DELETE FROM customers WHERE id = ?', [id]);
    await bumpVersion(conn);
  });
  for (const s of cal) if (s.uid && s.uid !== 'null') calCancel(s.uid, 'The family account was deleted', s.seat && s.seat !== 'null' ? s.seat : undefined, s.pro_id);
  return { ok: true };
});

route('GET', '/api/admin/payments', async () => {
  const L = await lookups();
  const [rows] = await db().query('SELECT p.*, b.service_id, b.type, b.status AS booking_status, b.option_label, b.shift_type, b.pro_id, b.extends_booking_id FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id ORDER BY p.date DESC, p.id DESC');
  return rows.map((p) => ({ id: p.id, bookingId: p.booking_id, customer: L.customers[p.customer_id]?.name ?? p.customer_id,
    service: p.type === 'package' ? p.option_label : L.serviceName(p.service_id), option: p.type === 'package' ? null : p.option_label, shiftType: p.shift_type,
    extendsBookingId: p.extends_booking_id, pro: p.pro_id ? L.proName(p.pro_id) : null,
    amount: p.amount, method: p.method, status: p.status, date: p.date, invoiceNo: p.invoice_no, bookingCancelled: p.booking_status === 'cancelled' }));
});

// One payment's tax invoice as a printable page: the same invoice the family sees in the app (src/ui/screens/checkout.js
// Receipt), with the name and address saved on the booking when it was paid.
route('GET', '/api/admin/payments/:id/invoice', async ({ params }) => {
  const [[r]] = await db().query(`SELECT p.*, b.data AS bdata, b.pro_id, b.status AS bstatus, c.name, c.mobile, c.email, c.state FROM payments p
    LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN customers c ON c.id = p.customer_id WHERE p.id = ?`, [params.id]);
  if (!r) throw fail(404, 'Payment not found.');
  const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v ?? {});
  const b = { ...json(r.bdata), proId: r.pro_id, status: r.bstatus };
  const ba = b.billingAddress;
  const p = { id: r.id, amount: r.amount, method: r.method, status: r.status, date: r.date, time: r.time, invoiceNo: r.invoice_no ?? r.id,
    ...(r.gateway && { razorpayPaymentId: r.gateway_payment_id, razorpayOrderId: r.gateway_order_id, razorpayRef: r.gateway_ref }) };
  return { file: `${p.invoiceNo}.pdf`, html: invoiceDocument({ p, title: ba?.title || bookingTitle(b), customer: { name: ba?.name || r.name || '', mobile: r.mobile, email: r.email },
    address: ba?.line1 || ba?.area ? ba : b.address ?? json(r.state).addresses?.[0] }) };
});

// ===== Admin: reports ============================================================================
// Everything the Reports page shows for the days from..to (inclusive). Counts "as of" use the last day of the period.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const BOOKING_KIND = { nursing: 'Nursing care', package: 'Pregnancy packages', consult: 'Expert sessions' };
route('GET', '/api/admin/reports', async ({ query }) => {
  const t = now();
  const from = query.get('from') ?? t.date, to = query.get('to') ?? from;
  if (!DAY.test(from) || !DAY.test(to) || from > to || diffDays(from, to) > 3660) throw fail(400, 'Pick a valid period.');
  const L = await lookups();
  const inP = (d) => !!d && d >= from && d <= to;
  const days = datesBetween(from, to);
  const sum = (l, k = 'amount') => l.reduce((a, x) => a + Number(x[k] || 0), 0);

  const [bookings] = await db().query('SELECT * FROM bookings');
  const [payments] = await db().query('SELECT p.*, b.status AS bstatus FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id WHERE p.date <= ?', [to]);
  const [shifts] = await db().query(`SELECT s.nurse_id, s.customer_id, s.date, s.start, s.end, s.shift_type, s.cover_reason, s.booking_id, c.checked_in_at, c.checked_out_at FROM nurse_shifts s
    LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date WHERE s.date BETWEEN ? AND ?`, [from, to]);
  const [[{ sessionCount }]] = await db().query("SELECT COUNT(*) AS sessionCount FROM sessions WHERE date BETWEEN ? AND ? AND status <> 'cancelled'", [from, to]);

  // Money kept: payments of bookings that were not cancelled.
  const paid = payments.filter((p) => p.status === 'paid' && p.bstatus !== 'cancelled');
  const paidIn = paid.filter((p) => inP(p.date));
  const refundedIn = payments.filter((p) => p.status === 'refunded' && inP(p.date));

  const sold = bookings.filter((b) => inP(b.created_at) && b.status !== 'cancelled' && paid.some((p) => p.booking_id === b.id));
  const packageName = (b) => b.type === 'package' ? (b.option_label || 'Pregnancy package')
    : b.type === 'nursing' ? (b.extends_booking_id ? 'Care extension' : getNursingPackage(b.data?.packageId)?.name ?? 'Nursing care') : L.serviceName(b.service_id);

  const past = (d) => d < t.date;

  return {
    from, to, today: t.date,
    // Packages booked in the period (not cancelled), as on the Overview: pregnancy, nurse only, nurse + expert. An
    // extension counts with the plan it extends.
    packages: (() => {
      const live = bookings.filter((b) => inP(b.created_at) && b.status !== 'cancelled');
      const byId = new Map(bookings.map((b) => [b.id, b]));
      const withExpert = (b) => !!getNursingPackage((b.extends_booking_id ? byId.get(b.extends_booking_id) ?? b : b).data?.packageId)?.withExpert;
      const tot = (l) => ({ count: l.length, amount: sum(l) });
      const care = live.filter((b) => b.type === 'nursing');
      return { pregnancy: tot(live.filter((b) => b.type === 'package')), nurseOnly: tot(care.filter((b) => !withExpert(b))), nurseExpert: tot(care.filter(withExpert)) };
    })(),
    sales: {
      count: sold.length, amount: sum(sold), extensions: sold.filter((b) => b.extends_booking_id).length,
      byType: Object.entries(BOOKING_KIND).map(([k, name]) => { const l = sold.filter((b) => b.type === k); return { name, count: l.length, amount: sum(l) }; }),
      // Newest first; the page adds up rows of the same day and package.
      list: sold.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)).map((b) => ({ date: b.created_at, amount: b.amount, pkg: packageName(b) })),
    },
    care: {
      visits: shifts.length, day: shifts.filter((s) => s.shift_type === 'day').length, night: shifts.filter((s) => s.shift_type !== 'day').length,
      done: shifts.filter((s) => s.checked_out_at).length,
      missed: shifts.filter((s) => past(s.date) && !s.checked_out_at).length,
      covered: shifts.filter((s) => s.cover_reason).length,
      sessions: { total: Number(sessionCount) },
      // Per day, with that day's visits (shown when the admin clicks a day's bar).
      byDay: days.length <= 62 ? days.map((d) => { const l = shifts.filter((s) => s.date === d); return { date: d, visits: l.length,
        list: l.map((s) => ({ nurse: L.proName(s.nurse_id), customer: L.customers[s.customer_id]?.name ?? s.customer_id, area: L.customers[s.customer_id]?.area ?? '', shiftType: s.shift_type, start: s.start, end: s.end }))
          .sort((a, b) => a.start.localeCompare(b.start) || a.nurse.localeCompare(b.nurse)) }; }) : null,
    },
    // Packages sold in the period, package by package (the Financials tab).
    packageDetail: packagesSold(bookings, inP),
    financials: {
      collected: sum(paidIn), refunded: sum(refundedIn), payments: paidIn.length, refunds: refundedIn.length,
      byDay: days.length <= 62 ? days.map((d) => ({ date: d, amount: sum(paidIn.filter((p) => p.date === d)) })) : null,
    },
  };
});

// ===== Admin: nurses and experts =================================================================
// A fingerprint of everything the edit form saves. The form sends back the one it opened with, so a save made from an
// older copy (another tab, another person) is refused instead of undoing the newer change.
const proKey = (p) => createHash('sha256').update(JSON.stringify(proToRow(p))).digest('base64url').slice(0, 16);

// Prenatal yoga: the class days for each number of classes bought ({ 8: [2, 4], ... }); {} for other services.
const daysByCount = (id) => Object.fromEntries((packageData.consultation[id] ?? []).map((o) => [o.sessions, classDaysFor(id, o.sessions)]).filter(([, d]) => d));
route('GET', '/api/admin/pros', async () => {
  const pros = (await loadPros()).map((p) => ({ ...p, key: proKey(p) }));
  const [leaves] = await db().query('SELECT * FROM leaves ORDER BY from_date');
  return { pros, leaves: leaves.map((l) => ({ id: l.id, proId: l.pro_id, from: l.from_date, to: l.to_date, reason: l.reason, kind: l.kind })), services: services.map((s) => ({ ...s, daysByCount: daysByCount(s.id), forPregnancy: !!rules.pregnancy[s.id] })), consultation: packageData.consultation, now: now() };
});

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);
function cleanPro(b, existing) {
  const role = existing?.role ?? b.role;
  if (!['nurse', 'consultant', 'coordinator'].includes(role)) throw fail(400, 'Choose nurse or expert.');
  const name = String(b.name ?? '').trim();
  if (!name) throw fail(400, 'Name is required.');
  const p = {
    id: existing?.id, role, name, designation: String(b.designation ?? '').trim() || (role === 'nurse' ? 'Newborn Nurse' : ''),
    qualification: String(b.qualification ?? '').trim(), experience: Math.max(0, Math.min(60, Number(b.experience) || 0)),
    photo: String(b.photo ?? '').trim(), phone: String(b.phone ?? '').trim(), email: String(b.email ?? '').trim(),
    languages: list(b.languages), specialisations: list(b.specialisations), education: list(b.education), certifications: list(b.certifications),
    about: String(b.about ?? '').trim(), verified: !!b.verified, active: b.active !== false, calUrl: String(b.calUrl ?? '').trim(),
    videoUrl: String(b.videoUrl ?? '').trim(), sortOrder: existing?.sortOrder, sample: existing?.sample ?? false,
  };
  if (!p.designation) throw fail(400, 'Designation is required.');
  // Phone and email are required: the care team calls and messages nurses and experts (not shown to families).
  if (!/^(\+?91)?[6-9]\d{9}$/.test(p.phone.replace(/[\s-]/g, ''))) throw fail(400, 'Enter a valid 10-digit mobile number.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) throw fail(400, 'Enter a valid email address.');
  if (p.photo && !/^assets\/[\w./-]+\.(jpe?g|png|webp)$/i.test(p.photo)) throw fail(400, 'Upload the photo again.');
  if (p.calUrl && !/^https:\/\/(app\.)?cal\.com\/\S+$/i.test(p.calUrl) && calLink(p.calUrl)?.kind !== 'hb') throw fail(400, 'The booking link must look like https://cal.com/name/30min or https://cal.hashboard.in/name/30min');
  if (p.videoUrl && (p.videoUrl.length > 255 || !videoEmbed(p.videoUrl))) throw fail(400, 'Paste a YouTube, Vimeo or Google Drive video link, or a link to an .mp4 file.');
  // The ID the care team types (nurse ID or expert ID); the system ID (CW-N-…, CW-E-…) never changes.
  p.staffId = String(b.staffId ?? '').trim();
  if (!/^[\w./-]{0,30}$/.test(p.staffId)) throw fail(400, 'The ID can have letters, numbers and - _ . / (up to 30).');
  if (role === 'nurse') {
    p.skills = ['newborn-nursing'];
    p.shiftTypes = list(b.shiftTypes).filter((x) => ['day', 'night'].includes(x));
    p.weeklyOff = (b.weeklyOff ?? [0]).map(Number).filter((d) => d >= 0 && d <= 6);
    if (!p.shiftTypes.length) throw fail(400, 'Choose at least one shift type.');
  } else {
    p.mode = 'Online (Google Meet)';
    p.services = list(b.services).filter((id) => services.some((s) => s.id === id));
    p.schedule = { workDays: (b.workDays ?? []).map(Number).filter((d) => d >= 0 && d <= 6).sort(), slots: [...new Set(list(b.slots))].sort() };
    if (!p.services.length) throw fail(400, 'Choose at least one service.');
    if (!p.schedule.workDays.length) throw fail(400, 'Choose at least one working day.');
    if (!p.schedule.slots.length || !p.schedule.slots.every((s) => TIME.test(s))) throw fail(400, 'Add slot start times like 10:00, 14:30.');
    p.prices = cleanPrices(b.prices, p.services);
    // What families see for her in the app's Pregnancy tab (empty: all her pregnancy services). She still takes the
    // others, e.g. inside pregnancy packages.
    p.pregnancyShown = [...new Set(list(b.pregnancyShown))].filter((id) => p.services.includes(id));
    if (calLink(p.calUrl)?.kind === 'hb' && p.services.some(groupClass)) throw fail(400, 'Group classes need a Cal.com link: Hashboard cannot seat many families in one class.');
  }
  // Her own API key for the calendar in her link: Cal.com (her Cal.com → Settings → Developer → API keys) or Hashboard
  // (given by Hashboard for her account). Only ever sent here, never back: left empty, the saved one stays; calKeyClear
  // removes it. It belongs to the account in her link, so it goes when the link stops being that account's. A Cal.com key
  // is checked against Cal.com by checkCalKey before saving; a Hashboard key is kept as given (Hashboard has no public
  // check), for cancelling and moving her Hashboard bookings once Hashboard's API for that is connected.
  const link = calLink(p.calUrl);
  const given = String(b.calKey ?? '').trim();
  if (given && !link) throw fail(400, 'The API key is for a Cal.com or Hashboard booking link. Paste her link first, or leave the key empty.');
  if (given && link.kind === 'cal' && !/^cal_(live|test)_[A-Za-z0-9]{8,200}$/.test(given)) throw fail(400, 'A Cal.com API key starts with cal_live_. Copy it again from her Cal.com: Settings → Developer → API keys.');
  if (given && link.kind === 'hb' && (/^cal_(live|test)_/.test(given) || !/^[\x21-\x7e]{8,255}$/.test(given))) throw fail(400, 'Paste the Hashboard API key for her Hashboard account (a Cal.com key does not work for Hashboard).');
  const was = existing && calLink(existing.calUrl);
  const sameAccount = !!(was && link && was.kind === link.kind && was.username.toLowerCase() === link.username.toLowerCase());
  p.calKey = given || (b.calKeyClear || (existing?.calKeySet && !sameAccount) ? '' : undefined);
  return p;
}
// A newly typed Cal.com API key must work and be the key of the Cal.com account in her booking link: a wrong key would
// make Cal.com refuse even her free times.
async function checkCalKey(p) {
  if (!p.calKey || calLink(p.calUrl)?.kind !== 'cal') return;
  const me = await calFetch('/me', { key: p.calKey }).catch(() => null);
  if (!me) throw fail(400, 'Cal.com did not accept this API key. Copy it again from her Cal.com: Settings → Developer → API keys.');
  const link = calLink(p.calUrl);
  if (String(me.username ?? '').toLowerCase() !== link.username.toLowerCase()) throw fail(400, `This API key is for the Cal.com account "${me.username}", not "${link.username}" in her booking link.`);
}
// An expert's own prices for the options of the services she offers, in whole rupees: the care team enters every one
// when adding or editing her, and families pay those (never the standard catalogue price). Free options (the free
// first call) stay free.
function cleanPrices(given, offered) {
  const out = {};
  for (const id of offered) {
    for (const o of packageData.consultation[id] ?? []) {
      if (!(o.price > 0)) continue;
      const v = given?.[o.id];
      const n = Number(v);
      const what = `${services.find((s) => s.id === id)?.name} · ${o.label}`;
      if (v === undefined || v === null || v === '') throw fail(400, `Enter the price for ${what}.`);
      if (!Number.isInteger(n) || n < 1 || n > 200000) throw fail(400, `Enter the price for ${what} in whole rupees (at least ₹1).`);
      out[o.id] = n;
    }
  }
  return out;
}
// Group classes an expert teaches: the class days and times entered with her ({ serviceId: { days, start, start2,
// minutes } }). Each class type has one timetable, the same for every teacher of it (families join that class).
// Checked before anything is saved; saved with saveClassTimes once she is.
const isClassService = (id) => !!groupClass(id) || CLASS_SERVICES.includes(id);
function cleanClasses(given, offered) {
  const out = {};
  for (const id of offered.filter(isClassService)) {
    if (!given?.[id]) continue; // left as it is
    try { out[id] = cleanGroup(given[id]); } catch (e) { throw fail(400, `${getService(id)?.name}: ${e.message}`); }
  }
  return out;
}
async function saveClassTimes(classes) {
  const ids = Object.keys(classes);
  if (!ids.length) return { teachers: [], moved: 0, families: 0, onCal: 0 };
  const custom = await loadServices();
  const before = Object.fromEntries(ids.map((id) => [id, classNow(id)]));
  for (const id of ids) {
    const g = classes[id];
    if (isBuiltIn(id)) {
      const s = getService(id);
      await db().query(`INSERT INTO custom_services (id, name, short, about, postpartum, options, group_class) VALUES (?, ?, ?, ?, '[]', '[]', ?)
        ON DUPLICATE KEY UPDATE group_class = VALUES(group_class)`, [id, s.name, s.short, s.about ?? '', JSON.stringify(g)]);
    } else {
      const c = custom.find((x) => x.id === id);
      if (!c) continue;
      const minutes = toMin(g.end) - toMin(g.start); // every option of a group class is one class long
      await db().query('UPDATE custom_services SET group_class = ?, options = ? WHERE id = ?', [JSON.stringify(g), JSON.stringify(c.options.map((o) => ({ ...o, duration: minutes }))), id]);
    }
  }
  await bumpVersion();
  await loadServices();
  const out = { teachers: [], moved: 0, families: 0, onCal: 0 };
  for (const id of ids) {
    const f = await followClassChange(id, before[id], classNow(id));
    out.teachers.push(...f.teachers); out.moved += f.moved; out.families += f.families; out.onCal += f.onCal;
  }
  out.teachers = [...new Set(out.teachers)];
  return out;
}

// A class's times changed here: the teachers' hours follow (followClassHours) and the classes families booked at an
// old time that have not started move to its new time, on the same days (src/lib/bookings.js moveClassSessions;
// each family is told). A time taken away with none in its place, or new days, leave the bookings as they are.
// -> { teachers, moved (classes), families, onCal (classes booked through Cal.com, left to move there) }
async function followClassChange(serviceId, before, after) {
  const out = { teachers: await followClassHours(serviceId, before, after), moved: 0, families: 0, onCal: 0 };
  if (!before || !after) return out;
  await loadPros();
  for (const m of classMoves(before, after).filter((x) => x.from && x.to)) {
    const [rows] = await db().query(`SELECT DISTINCT customer_id FROM sessions WHERE service_id = ? AND start = ? AND status <> 'cancelled'
      AND JSON_EXTRACT(data, '$.group') = true AND date >= ?`, [serviceId, m.from.start, now().date]);
    for (const { customer_id: id } of rows) {
      const r = await changeCustomer(id, (data) => moveClassSessions(data, serviceId, m.from, m.to, now()));
      if (r.moved) { out.moved += r.moved; out.families += 1; }
      out.onCal += r.onCal;
    }
  }
  return out;
}

// A class as the app runs it now (its days and times), or null.
const classNow = (id) => { const g = getService(id)?.group; return g ? { days: [...g.days], times: classTimes(g).map((t) => ({ start: t.start, end: t.end })) } : null; };
const jsonOf = (v, d) => { if (v == null) return d; if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return d; } };

// A class's times changed here: each teacher of it on the Cradlewell calendar gets her weekly hours changed to match,
// as her My times in the experts dashboard does when she moves the class (src/lib/classhours.js). Teachers on Cal.com
// or HashCal keep their hours there. Her start times (professionals) and, when the experts dashboard is there, the
// hours she typed (its xd_hours) both change. -> the names of the teachers whose hours changed.
async function followClassHours(serviceId, before, after) {
  if (!before || !after) return [];
  const [pros] = await db().query("SELECT id, name, services, work_days, slots, day_slots, cal_url FROM professionals WHERE kind = 'expert'");
  let typed = null; // the experts dashboard's hours, by expert; null: no experts dashboard
  try { const [rows] = await db().query('SELECT pro_id, hours, step FROM xd_hours'); typed = new Map(rows.map((r) => [r.pro_id, { hours: jsonOf(r.hours, null), step: r.step }])); }
  catch (e) { if (!noXdTable(e)) throw e; }
  const out = [];
  for (const p of pros) {
    if (!jsonOf(p.services, []).includes(serviceId) || p.cal_url) continue;
    const { hours, step } = hoursOf(weekOf(jsonOf(p.work_days, []), jsonOf(p.slots, []), jsonOf(p.day_slots, null)), typed?.get(p.id));
    const next = hoursForClassChange(hours, before, after);
    if (!next) continue;
    const week = Object.fromEntries(Object.keys(next).map((d) => [d, slotsFromHours(next[d], step)]));
    const workDays = Object.keys(week).map(Number).filter((d) => week[d].length);
    if (!workDays.length) continue;
    await db().query('UPDATE professionals SET work_days = ?, slots = ?, day_slots = ? WHERE id = ?',
      [JSON.stringify(workDays), JSON.stringify([...new Set(workDays.flatMap((d) => week[d]))].sort()), JSON.stringify(week), p.id]);
    if (typed) await db().query(`INSERT INTO xd_hours (pro_id, hours, step, updated_at) VALUES (?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE hours = VALUES(hours), step = VALUES(step), updated_at = VALUES(updated_at)`, [p.id, JSON.stringify(next), step, Date.now()]);
    out.push(p.name);
  }
  if (out.length) { await bumpVersion(); await loadPros(); }
  return out;
}
// A nurse is recognised in the app by her email and mobile number, so no two nurses may share either:
// the second one could never sign in as herself.
function contactFree(p, pros) {
  const sameId = p.staffId && pros.find((x) => x.id !== p.id && String(x.staffId ?? '').toLowerCase() === p.staffId.toLowerCase());
  if (sameId) throw fail(409, `${sameId.name} already has the ID ${p.staffId}. Each person needs their own ID.`);
  if (p.role !== 'nurse') return;
  const other = pros.filter((x) => x.role === 'nurse' && x.id !== p.id);
  const sameEmail = other.find((x) => String(x.email ?? '').trim().toLowerCase() === p.email.toLowerCase());
  if (sameEmail) throw fail(409, `${sameEmail.name} already uses this email. Each nurse needs her own email to sign in to the app.`);
  const sameMobile = other.find((x) => mobile10(x.phone) && mobile10(x.phone) === mobile10(p.phone));
  if (sameMobile) throw fail(409, `${sameMobile.name} already uses this mobile number. Each nurse needs her own number to sign in to the app.`);
}

route('POST', '/api/admin/pros', async ({ body }) => {
  const p = cleanPro(body);
  const classes = p.role === 'nurse' ? {} : cleanClasses(body.classes, p.services);
  contactFree(p, await loadPros());
  await checkCalKey(p);
  return { id: await addPro(p, classes) };
});
// Adds a checked nurse or expert (cleanPro, contactFree): the next ID, at the end of the list. The app, the nurse app
// and the experts dashboard all read this same table, so they show her at their next reload.
async function addPro(p, classes = {}) {
  const prefix = p.role === 'nurse' ? 'CW-N-' : 'CW-E-';
  // In one transaction with the rows locked, so two people adding at the same moment get different IDs.
  await tx(async (conn) => {
    const [ids] = await conn.query('SELECT id, sort_order FROM professionals FOR UPDATE');
    const maxId = Math.max(0, ...ids.filter((r) => r.id.startsWith(prefix)).map((r) => Number(r.id.slice(5)) || 0));
    // A counter that only goes up: a removed person's ID (and her history) is never given to someone new.
    const seqKey = `pro-seq-${prefix}`;
    const [[seq]] = await conn.query('SELECT v FROM meta WHERE k = ? FOR UPDATE', [seqKey]);
    const n = Math.max(maxId, Number(seq?.v ?? 0)) + 1;
    await conn.query('INSERT INTO meta (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [seqKey, n]);
    p.id = `${prefix}${String(n).padStart(3, '0')}`;
    p.sortOrder = Math.max(0, ...ids.map((r) => r.sort_order ?? 0)) + 1;
    await insertPro(conn, p);
    await bumpVersion(conn);
  });
  await saveClassTimes(classes);
  await loadPros();
  return p.id;
}

route('PUT', '/api/admin/pros/:id', async ({ params, body }) => {
  const pros = await loadPros();
  const existing = pros.find((x) => x.id === params.id);
  if (!existing) throw fail(404, 'Not found.');
  if (body.key !== proKey(existing)) throw fail(409, `${existing.name}'s profile was changed by someone else since you opened it. Close it, open it again and redo your change.`);
  const p = cleanPro(body, existing);
  const classes = p.role === 'nurse' ? {} : cleanClasses(body.classes, p.services);
  contactFree(p, pros);
  await stillCovered(p);
  await checkCalKey(p);
  const row = proToRow(p);
  delete row.id;
  await db().query(`UPDATE professionals SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(row), params.id]);
  // The care team changed her days or times here: the same times every working day again (her own per-day times,
  // from the experts dashboard, would hide the change).
  const sched = (x) => JSON.stringify([x?.workDays ?? [], x?.slots ?? []]);
  if (p.role !== 'nurse' && sched(p.schedule) !== sched(existing.schedule)) await db().query('UPDATE professionals SET day_slots = NULL WHERE id = ?', [params.id]);
  // Taken off the team, or her email or mobile number changed: her phones get no more alerts (they sign in again).
  const contactChanged = existing.email !== p.email || existing.phone !== p.phone;
  if ((existing.active !== false && p.active === false) || contactChanged) await db().query('DELETE FROM nurse_devices WHERE nurse_id = ?', [params.id]);
  await bumpVersion();
  if (existing.photo !== p.photo) await removeUpload(existing.photo); // the old photo is no longer used
  const followed = await saveClassTimes(classes);
  await loadPros();
  return { id: params.id, ...followed };
});

// --- the experts dashboard (its own site, same database): who may sign in there ---
// Its tables (xd_access, xd_push_subs) are made by the experts dashboard. Not there yet: ready false.
const noXdTable = (e) => e?.code === 'ER_NO_SUCH_TABLE';
route('GET', '/api/admin/experts-dashboard', async () => {
  try {
    const [blocked] = await db().query('SELECT pro_id FROM xd_access WHERE enabled = 0');
    return { ready: true, blocked: blocked.map((r) => r.pro_id) };
  } catch (e) { if (noXdTable(e)) return { ready: false, blocked: [] }; throw e; }
});
// Block: the expert is signed out of the experts dashboard at once (token_ver goes up) and cannot sign in until
// unblocked; their browser reminders stop. Making them inactive here stops them too.
route('POST', '/api/admin/experts-dashboard/access', async ({ body }) => {
  const proId = String(body.proId ?? ''); const enabled = !!body.enabled;
  if (!(await loadPros()).some((p) => p.id === proId && p.role !== 'nurse')) throw fail(404, 'Expert not found.');
  try {
    await db().query(`INSERT INTO xd_access (pro_id, enabled, token_ver, updated_by, updated_at) VALUES (?,?,?,?,?)
      ON DUPLICATE KEY UPDATE token_ver = IF(VALUES(enabled) = 0, token_ver + 1, token_ver), enabled = VALUES(enabled),
        updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`, [proId, enabled ? 1 : 0, enabled ? 0 : 1, 'admin dashboard', Date.now()]);
  } catch (e) { if (noXdTable(e)) throw fail(409, 'The experts dashboard is not set up on this server yet.'); throw e; }
  if (!enabled) await db().query('DELETE FROM xd_push_subs WHERE pro_id = ?', [proId]).catch(() => {});
  return { ok: true };
});

// --- expert services: the built-in ones and the ones added in the dashboard ---
route('GET', '/api/admin/services', async () => {
  const pros = await loadPros();
  const custom = await loadServices();
  const list = services.filter((s) => s.kind === 'expert').map((s) => {
    const c = !isBuiltIn(s.id) && custom.find((x) => x.id === s.id);
    return { ...(c ? { ...c, custom: true } : { id: s.id, name: s.name, short: s.short, about: s.about ?? '', custom: false, active: true, removed: !!s.removed, classTimes: CLASS_SERVICES.includes(s.id) ? (CLASS_REQUIRED.includes(s.id) ? 'required' : 'optional') : null, pregnancy: rules.pregnancy[s.id] ?? null, postpartum: rules.postpartum[s.id] ?? [], options: packageData.consultation[s.id] ?? [] }), group: groupClass(s.id),
      // Prenatal yoga: the days follow the number of classes bought (shown in the form instead of day boxes).
      daysByCount: daysByCount(s.id) };
  });
  // packaged: services that come inside a package (they stay there even when removed from booking on their own)
  const packaged = [...new Set([...JSON.stringify(packageData).matchAll(/"serviceId":"([^"]+)"/g)].map((m) => m[1]))];
  return { services: list, packaged, babyAges: rules.babyAges, experts: pros.filter((p) => p.role !== 'nurse').map((p) => ({ id: p.id, name: p.name, services: p.services ?? [] })) };
});

// A service's name, short name and about. No two services may share a name or short name (capitals, spaces and
// punctuation ignored), so families never see two services that look the same.
function cleanNames(b, id) {
  const tidy = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
  const name = tidy(b.name);
  if (!/[a-z0-9]/i.test(name) || name.length > 60) throw fail(400, 'Enter a service name (up to 60 letters).');
  const short = tidy(b.short) || name;
  if (short.length > 30) throw fail(400, 'Keep the short name to 30 letters or fewer.');
  const clash = sameNamed(name, id);
  if (clash) throw fail(409, `There is already a service called ${clash.name}. Choose a different name.`);
  const clashShort = short !== name && sameNamed(short, id);
  if (clashShort) throw fail(409, `The short name ${short} is already used by ${clashShort.name}. Choose a different short name.`);
  return { name, short, about: tidy(b.about).slice(0, 300) };
}
function cleanService(b, existing) {
  const { name, short, about } = cleanNames(b, existing?.id);
  const id = existing?.id ?? newServiceId(name);
  let pregnancy = null;
  if (b.pregnancy) {
    const [from, to] = (Array.isArray(b.pregnancy) ? b.pregnancy : []).map(Number);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > 9 || from > to) throw fail(400, 'Choose pregnancy months between 1 and 9.');
    pregnancy = [from, to];
  }
  const given = new Set(list(b.postpartum));
  const postpartum = rules.babyAges.map((a) => a.id).filter((a) => given.has(a));
  if (!pregnancy && !postpartum.length) throw fail(400, 'Choose who can book it: pregnancy months, baby ages or both.');
  // A group class: one class at fixed weekly days and time, and every option is that long.
  const group = cleanGroup(b.group);
  const options = cleanOptions(b.options, id, existing?.options, group && toMin(group.end) - toMin(group.start));
  return { id, name, short, about, pregnancy, postpartum, options, group, active: b.active !== false };
}
// A service's booking options: 1 to 8 of { label, sessions, duration, price }. classMinutes: a group class, where every
// option is that long. An option keeps its ID when edited (experts' own prices and open bookings point at it), and its
// weekly spacing and days to finish while its number of sessions stays; a new one gets the next ID.
function cleanOptions(given, id, before = [], classMinutes = null) {
  const rows = (Array.isArray(given) ? given : []).map((o) => (classMinutes ? { ...o, duration: classMinutes } : o));
  if (!rows.length || rows.length > 8) throw fail(400, 'Add 1 to 8 booking options.');
  const old = new Map(before.map((o) => [o.id, o]));
  const own = new RegExp(`^${id.replace(/[^a-z0-9]/gi, '\\$&')}-o(\\d+)$`);
  let n = Math.max(0, ...[...old.keys()].map((x) => Number(own.exec(x)?.[1]) || 0));
  const int = (v, lo, hi) => { const x = Number(v); return Number.isInteger(x) && x >= lo && x <= hi ? x : null; };
  const seen = new Set();
  return rows.map((o, i) => {
    const label = String(o.label ?? '').trim();
    const sessions = int(o.sessions, 1, 30), duration = int(o.duration, 15, 180), price = int(o.price, 1, 200000);
    if (!label || label.length > 40) throw fail(400, `Option ${i + 1}: enter a name (up to 40 letters), e.g. 1-to-1 session.`);
    if (!sessions) throw fail(400, `${label}: sessions must be a whole number from 1 to 30.`);
    if (!duration) throw fail(400, `${label}: minutes must be from 15 to 180.`);
    if (!price) throw fail(400, `${label}: enter the price in whole rupees (at least ₹1).`);
    const was = old.has(o.id) && !seen.has(o.id) ? old.get(o.id) : null;
    if (was) seen.add(o.id);
    const x = { id: was ? was.id : `${id}-o${++n}`, label, sessions, duration, price };
    if (sessions === 1) return x;
    return was?.sessions === sessions && was.frequencyDays ? { ...x, frequencyDays: was.frequencyDays, validityDays: was.validityDays }
      : { ...x, frequencyDays: 7, validityDays: sessions * 7 + 14 }; // weekly, with two spare weeks
  });
}
// Experts keep their own price for each option. When the dashboard changes a service's options, an expert on the
// standard price moves with it, a new option starts at its standard price, and a removed one is dropped, so families
// see the new prices at once. An expert with a price of her own keeps it.
async function followPrices(conn, serviceId, before, after) {
  const was = new Map(before.map((o) => [o.id, o.price]));
  const ids = new Set(after.map((o) => o.id));
  const [rows] = await conn.query("SELECT id, services, prices FROM professionals WHERE kind <> 'nurse'");
  for (const r of rows) {
    if (!(r.services ?? []).includes(serviceId)) continue;
    const prices = { ...(r.prices ?? {}) };
    for (const o of after) if (!(prices[o.id] > 0) || prices[o.id] === was.get(o.id)) prices[o.id] = o.price;
    for (const id of was.keys()) if (!ids.has(id)) delete prices[id];
    if (JSON.stringify(prices) !== JSON.stringify(r.prices ?? {})) await conn.query('UPDATE professionals SET prices = ? WHERE id = ?', [JSON.stringify(prices), r.id]);
  }
}
// A group class at fixed weekly times: { days, start, minutes } in, { days, start, end } out; null for none.
function cleanGroup(g) {
  if (!g) return null;
  const days = [...new Set((g.days ?? []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  const start = String(g.start ?? '');
  const minutes = Number(g.minutes);
  if (!days.length) throw fail(400, 'Choose the day or days of the group class.');
  if (!TIME.test(start)) throw fail(400, 'Enter the class start time, e.g. 11:00.');
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 180 || toMin(start) + minutes > 24 * 60) throw fail(400, 'The class must be 15 to 180 minutes long and end the same day.');
  // A second time on the same days (optional): the family picks one of the two.
  const start2 = String(g.start2 ?? '');
  if (start2 && (!TIME.test(start2) || toMin(start2) + minutes > 24 * 60)) throw fail(400, 'Enter the second start time, e.g. 18:30, or leave it empty.');
  if (start2 && Math.abs(toMin(start2) - toMin(start)) < minutes) throw fail(400, 'The two class times overlap. Choose a second start time after the first class ends.');
  const times = [start, ...(start2 ? [start2] : [])].sort().map((s) => ({ start: s, end: fromMin(toMin(s) + minutes) }));
  return { days, start: times[0].start, end: times[0].end, ...(times.length > 1 && { times }) };
}
function newServiceId(name) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'service';
  let id = base;
  for (let i = 2; services.some((s) => s.id === id); i++) id = `${base}-${i}`;
  return id;
}
const serviceRow = (s) => ({ name: s.name, short: s.short, about: s.about, pregnancy: s.pregnancy ? JSON.stringify(s.pregnancy) : null, postpartum: JSON.stringify(s.postpartum), options: JSON.stringify(s.options), group_class: s.group ? JSON.stringify(s.group) : null, active: s.active ? 1 : 0 });

route('POST', '/api/admin/services', async ({ body }) => {
  await loadServices();
  const s = cleanService(body);
  const row = serviceRow(s);
  await tx(async (conn) => {
    const [[m]] = await conn.query('SELECT COALESCE(MAX(sort_order), 0) AS n FROM custom_services FOR UPDATE');
    await conn.query(`INSERT INTO custom_services (id, ${Object.keys(row).join(', ')}, sort_order) VALUES (?, ${Object.keys(row).map(() => '?').join(', ')}, ?)`, [s.id, ...Object.values(row), m.n + 1]);
    await bumpVersion(conn);
  });
  await loadPros();
  return { id: s.id };
});

route('PUT', '/api/admin/services/:id', async ({ params, body }) => {
  const custom = await loadServices();
  // A built-in service: its name, short name and about, its booking options (sessions, minutes, prices), and for
  // Garbha Samskar and the yoga classes, the fixed class days and time. Kept as a row of its own; who can book it stays.
  if (isBuiltIn(params.id) && getService(params.id).kind === 'expert') {
    const n = cleanNames(body, params.id);
    const classes = CLASS_SERVICES.includes(params.id);
    const group = classes ? cleanGroup(body.group) : null;
    if (classes && !group && CLASS_REQUIRED.includes(params.id)) throw fail(400, `${n.name} classes need a day and time: packages book them.`);
    const before = packageData.consultation[params.id] ?? [];
    const options = body.options === undefined ? null : cleanOptions(body.options, params.id, before);
    const classBefore = classNow(params.id);
    await tx(async (conn) => {
      await conn.query(`INSERT INTO custom_services (id, name, short, about, postpartum, options, group_class) VALUES (?, ?, ?, ?, '[]', ?, ?)
        ON DUPLICATE KEY UPDATE name = VALUES(name), short = VALUES(short), about = VALUES(about), group_class = VALUES(group_class)${options ? ', options = VALUES(options)' : ''}`,
        [params.id, n.name, n.short, n.about, JSON.stringify(options ?? []), group ? JSON.stringify(group) : null]);
      if (options) await followPrices(conn, params.id, before, options);
      await bumpVersion(conn);
    });
    await loadServices();
    const followed = await followClassChange(params.id, classBefore, classNow(params.id));
    await loadPros();
    return { id: params.id, ...followed };
  }
  const existing = custom.find((s) => s.id === params.id);
  if (!existing) throw fail(404, 'There is no such service.');
  const clean = cleanService(body, existing);
  const row = serviceRow(clean);
  const classBefore = classNow(params.id);
  await tx(async (conn) => {
    await conn.query(`UPDATE custom_services SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(row), params.id]);
    await followPrices(conn, params.id, existing.options ?? [], clean.options);
    await bumpVersion(conn);
  });
  await loadServices();
  const followed = await followClassChange(params.id, classBefore, classNow(params.id));
  await loadPros();
  return { id: params.id, ...followed };
});

// Removes a service: families can no longer book it on its own. It is kept (removed = 1), so past bookings keep its
// name and experts keep it ticked; a built-in one still comes inside the packages that include it. Restore undoes it.
async function setRemoved(id, removed) {
  await loadServices();
  const s = getService(id);
  if (!s || s.kind !== 'expert' || id === 'free-consult') throw fail(404, 'There is no such service.');
  if (isBuiltIn(id)) {
    await db().query(`INSERT INTO custom_services (id, name, short, about, postpartum, options, removed) VALUES (?, ?, ?, ?, '[]', '[]', ?)
      ON DUPLICATE KEY UPDATE removed = VALUES(removed)`, [id, s.name, s.short, s.about ?? '', removed ? 1 : 0]);
  } else {
    await db().query('UPDATE custom_services SET removed = ? WHERE id = ?', [removed ? 1 : 0, id]);
  }
  await bumpVersion();
  await loadPros();
  return { id, removed };
}
route('DELETE', '/api/admin/services/:id', ({ params }) => setRemoved(params.id, true));
// Restore: a removed service can be booked on its own again (unless another service now has its name).
route('POST', '/api/admin/services/:id/restore', async ({ params }) => {
  await loadServices();
  const s = getService(params.id);
  const clash = s && (sameNamed(s.name, s.id) || sameNamed(s.short, s.id));
  if (clash) throw fail(409, `${clash.name} now has that name. Rename it first, then restore ${s.name}.`);
  return setRemoved(params.id, false);
});

// --- packages: nursing care and pregnancy care, edited or added in the dashboard -----------------------------
// Saved in package_edits on top of the built-in packages (src/data/packages.js). Never deleted: past bookings keep
// them; one taken off sale is hidden from families. Bookings already made keep the price they paid.
// A nursing package's service days and included sessions are fixed once it exists (nurse + expert bookings read
// their sessions from it); its name, prices, badge and sale can change. Pregnancy bookings keep their own copy of the
// sessions, so everything in a pregnancy package can change.
const pkText = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
function rupeesIn(v, what, optional = false) {
  if (optional && (v === '' || v == null)) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 1000000) throw fail(400, `Enter ${what} in whole rupees, from ₹1 to ₹10,00,000.`);
  return n;
}
function packageName(b, id) {
  const name = pkText(b.name, 60);
  if (name.length < 3) throw fail(400, 'Enter the package name (3 to 60 letters).');
  const key = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if ([...packageData.nursing, ...packageData.pregnancy].some((p) => p.id !== id && !p.removed && key(p.name) === key(name))) throw fail(400, `There is already a package called ${name}.`);
  return name;
}
const pregnancyServices = () => services.filter((s) => s.kind === 'expert' && s.id !== 'free-consult' && !s.removed && s.active !== false);

// Shifts a nursing package is sold for. Night only: its price is the night price. Day and night: night empty = same as day.
const SHIFT_SETS = { both: ['day', 'night'], day: ['day'], night: ['night'] };
const HOURS_LABELS = { both: '8-hour day shift or 9-hour night shift', day: '8-hour day shift', night: '9-hour night shift' };
function cleanNursingPackage(b, old) {
  const shifts = SHIFT_SETS[b.shifts] ? b.shifts : !old ? 'both' : old.shiftTypes.length > 1 ? 'both' : old.shiftTypes[0];
  const night = shifts === 'night' ? rupeesIn(b.nightPrice, 'the night shift price') : null;
  const out = { name: packageName(b, old?.id), price: night ?? rupeesIn(b.price, 'the day shift price'),
    nightPrice: shifts === 'both' ? rupeesIn(b.nightPrice, 'the night shift price', true) : night,
    shiftTypes: SHIFT_SETS[shifts], hoursLabel: HOURS_LABELS[shifts], badge: pkText(b.badge, 24) || null, enabled: !!b.enabled };
  if (old) return out;
  const serviceDays = Number(b.serviceDays);
  if (!Number.isInteger(serviceDays) || serviceDays < 1 || serviceDays > 90) throw fail(400, 'Service days must be a whole number from 1 to 90.');
  const withExpert = !!b.withExpert;
  const includes = (Array.isArray(b.includes) ? b.includes : []).map((x) => pkText(x, 60).replace(/[\s,;.]+$/, '')).filter(Boolean).slice(0, 8);
  if (withExpert && !includes.length) throw fail(400, 'List what comes with the nurse, one per line, e.g. 1 online lactation session.');
  // The swap replaces all of one kind of online session the package comes with: its yoga classes unless swapFrom says.
  const yogaSwap = swapOptions(b.yogaSwap);
  const swapFrom = ['postnatal-yoga', 'lactation', 'mental-wellness', 'nutrition'].includes(b.swapFrom) ? b.swapFrom : 'postnatal-yoga';
  if (yogaSwap.length && !(withExpert && expertIncludes({ withExpert: true, includes }).some((i) => i.serviceId === swapFrom))) throw fail(400, 'The package must come with the sessions the swap replaces.');
  if (yogaSwap.some((o) => o.add?.some((a) => a.serviceId === swapFrom))) throw fail(400, 'A swap option cannot give the same sessions it replaces.');
  return { ...out, serviceDays, durationLabel: `${serviceDays} service day${serviceDays === 1 ? '' : 's'}`, weeklyOff: [0], ...(withExpert ? { withExpert: true, includes } : {}), ...(yogaSwap.length ? { yogaSwap, ...(swapFrom !== 'postnatal-yoga' && { swapFrom }) } : {}) };
}
// What a family can take instead of all the yoga classes of a new Nurse + Expert package (at most 3 choices).
// Body: [{ type, count }]. Fixed once the package exists: bookings that swapped point at these options.
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const SWAP_TYPES = {
  lactation: (n) => ({ label: plural(n, 'lactation session'), about: 'Online sessions with our lactation consultant, one after the other.', add: [{ serviceId: 'lactation', sessions: n, label: 'lactation' }] }),
  'mental-health': (n) => ({ label: plural(n, 'mental health session'), about: 'Online sessions with our mental health therapist, one after the other.', add: [{ serviceId: 'mental-wellness', sessions: n, label: 'mental health' }] }),
  nutrition: (n) => ({ label: plural(n, 'nutrition session'), about: 'Online sessions with our nutritionist, one after the other.', add: [{ serviceId: 'nutrition', sessions: n, label: 'nutrition' }] }),
  'rescue-nights': (n) => ({ label: plural(n, 'rescue night'), about: `A nurse at your home for ${plural(n, 'night')}, so you can sleep.`, rescueNights: n }),
  'extra-shifts': (n) => ({ label: plural(n, 'extra shift'), about: 'More shifts of your care whenever you like, during or after it: you choose the dates and a nurse who is free then.', extraShifts: n }),
};
function swapOptions(list) {
  const out = [];
  for (const o of (Array.isArray(list) ? list : []).slice(0, 3)) {
    const make = SWAP_TYPES[o?.type];
    const n = Number(o?.count);
    if (!make) throw fail(400, 'Choose what each swap option gives.');
    if (!Number.isInteger(n) || n < 1 || n > 10) throw fail(400, 'Each swap option needs a number from 1 to 10.');
    if (out.some((x) => x.id === o.type)) throw fail(400, 'Each swap option must be different.');
    out.push({ id: o.type, ...make(n) });
  }
  return out;
}

function cleanPregnancyPackage(b, old) {
  const from = Number(b.months?.[0]), to = Number(b.months?.[1]);
  if (![from, to].every((m) => Number.isInteger(m) && m >= 1 && m <= 9) || from > to) throw fail(400, 'Choose the months of pregnancy it is for (1 to 9).');
  const validityDays = Number(b.validityDays);
  if (!Number.isInteger(validityDays) || validityDays < 7 || validityDays > 365) throw fail(400, 'Valid for must be from 7 to 365 days.');
  const allowed = new Set(pregnancyServices().map((s) => s.id));
  const includes = (Array.isArray(b.includes) ? b.includes : []).map((i) => ({ serviceId: String(i?.serviceId ?? ''), sessions: Number(i?.sessions) }));
  if (!includes.length || includes.length > 8) throw fail(400, 'Add 1 to 8 services to the package.');
  for (const i of includes) {
    const name = getService(i.serviceId)?.name ?? 'that service';
    if (!allowed.has(i.serviceId)) throw fail(400, 'Choose each service from the list.');
    if (includes.filter((x) => x.serviceId === i.serviceId).length > 1) throw fail(400, `${name} is in the package twice.`);
    if (!Number.isInteger(i.sessions) || !pregnancyChoices(i).includes(i.sessions)) throw fail(400, `${name}: choose ${pregnancyChoices(i).filter(Boolean).join(', ')} sessions.`);
    if (pregnancyPrice(i.serviceId, i.sessions) === null) throw fail(400, `${name} has no price for ${i.sessions} session${i.sessions === 1 ? '' : 's'} yet. Set it under Session prices in pregnancy packages first.`);
  }
  return { name: packageName(b, old?.id), about: pkText(b.about, 200), label: pkText(b.label, 20) || null, months: [from, to], validityDays, includes, enabled: !!b.enabled, price: old?.price ?? 0 };
}

// Session counts a pregnancy package can include of a service, and how it is priced: group classes are sold as a
// number of classes (a price for each number), the rest per session (counts: null).
function sessionCounts(serviceId) {
  const c = packageData.pregnancyChoices?.[serviceId];
  if (c === 'month') return Object.keys(packageData.pregnancyPrices[serviceId] ?? {}).filter((k) => k !== 'each').map(Number);
  return Array.isArray(c) ? c.filter(Boolean) : null;
}
route('GET', '/api/admin/package-list', async () => {
  await loadServices();
  const pregnancy = packageData.pregnancy.filter((p) => !p.removed).map((p) => ({ ...p, builtIn: isBuiltInPackage(p.id), from: pregnancySelection(p, {}).amount ?? null }));
  const used = new Set([...pregnancy.flatMap((p) => p.includes.map((i) => i.serviceId)), ...Object.keys(packageData.pregnancyPrices)]);
  return {
    nursing: packageData.nursing.filter((p) => !p.extension && !p.removed).map((p) => ({ ...p, builtIn: isBuiltInPackage(p.id) }))
      .sort((a, b) => !!a.withExpert - !!b.withExpert || a.serviceDays - b.serviceDays),
    pregnancy, prices: packageData.pregnancyPrices, shiftTimings: SHIFT_OPTIONS,
    services: pregnancyServices().map((s) => { const counts = sessionCounts(s.id); return { id: s.id, name: s.name, counts, inUse: used.has(s.id) }; }),
  };
});

async function savePackage(id, kind, data) {
  await db().query('INSERT INTO package_edits (id, kind, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data)', [id, kind, JSON.stringify(data)]);
  await bumpVersion();
  await loadServices(); // reloads the packages: the server's booking rules see the change at once
}
const KINDS = { nursing: [cleanNursingPackage, 'nursing'], pregnancy: [cleanPregnancyPackage, 'pregnancy'] };
route('POST', '/api/admin/package-list', async ({ body }) => {
  await loadServices();
  const [clean, kind] = KINDS[body?.kind] ?? [];
  if (!clean) throw fail(400, 'Choose nursing care or pregnancy care.');
  const data = clean(body);
  const base = `${kind === 'nursing' ? 'care' : 'preg'}-${data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'package'}`;
  let id = base;
  for (let i = 2; packageData[kind].some((p) => p.id === id); i++) id = `${base}-${i}`;
  const timings = kind === 'nursing' && body.timings ? packageTimings(id, data.shiftTypes, body.timings) : null; // checked before anything is saved
  await savePackage(id, kind, data);
  if (timings) await savePackage('shift-timings', 'shift-timings', timings);
  return { id };
});
route('PUT', '/api/admin/package-list/:id', async ({ params, body }) => {
  await loadServices();
  const kind = packageData.nursing.some((p) => p.id === params.id && !p.extension) ? 'nursing' : packageData.pregnancy.some((p) => p.id === params.id) ? 'pregnancy' : null;
  if (!kind) throw fail(404, 'There is no such package.');
  const old = packageData[kind].find((p) => p.id === params.id);
  const data = KINDS[kind][0](body, old);
  // A built-in package keeps only what changed; one added here is saved whole.
  const timings = kind === 'nursing' && body.timings ? packageTimings(params.id, data.shiftTypes, body.timings) : null;
  const [[row]] = await db().query('SELECT data FROM package_edits WHERE id = ?', [params.id]);
  await savePackage(params.id, kind, isBuiltInPackage(params.id) ? data : { ...(row?.data ?? {}), ...data });
  if (timings) await savePackage('shift-timings', 'shift-timings', timings);
  return { id: params.id };
});
// Deleting a package takes it off the dashboard and off sale for good. It stays saved (removed: true) because bookings
// already made with it still read its details (days, what comes with it).
route('DELETE', '/api/admin/package-list/:id', async ({ params }) => {
  await loadServices();
  const kind = packageData.nursing.some((p) => p.id === params.id && !p.extension) ? 'nursing' : packageData.pregnancy.some((p) => p.id === params.id) ? 'pregnancy' : null;
  if (!kind) throw fail(404, 'There is no such package.');
  const [[row]] = await db().query('SELECT data FROM package_edits WHERE id = ?', [params.id]);
  await savePackage(params.id, kind, { ...(row?.data ?? {}), removed: true, enabled: false });
  return { ok: true };
});
// Prices of sessions inside pregnancy packages: { serviceId: { each } } for one-to-one services, or
// { serviceId: { '8': price, '12': price } } for group classes sold as a number of classes.
route('PUT', '/api/admin/pregnancy-prices', async ({ body }) => {
  await loadServices();
  const prices = {};
  for (const s of pregnancyServices()) {
    const p = body?.prices?.[s.id];
    if (!p || typeof p !== 'object') continue;
    const out = {};
    for (const [k, v] of Object.entries(p)) {
      if (v === '' || v == null || (k !== 'each' && !/^\d{1,2}$/.test(k))) continue;
      out[k] = rupeesIn(v, k === 'each' ? `the ${s.name} price per session` : `the ${s.name} price for ${k} classes`);
    }
    prices[s.id] = out; // all boxes empty: no price
  }
  const merged = { ...packageData.pregnancyPrices, ...prices };
  const priceOf = (id, n) => (merged[id]?.each ? n * merged[id].each : merged[id]?.[String(n)] ?? null);
  // Every service in a package on sale must still have a price for its sessions.
  const missing = packageData.pregnancy.filter((p) => p.enabled).flatMap((p) => p.includes).find((i) => priceOf(i.serviceId, i.sessions) === null);
  if (missing) throw fail(400, `${getService(missing.serviceId)?.name ?? missing.serviceId} needs a price for ${missing.sessions} sessions.`);
  await savePackage('pregnancy-prices', 'pregnancy-prices', merged);
  return { ok: true };
});

// --- shift timings: the times a family can choose for its nurse's day or night shifts --------------------------
// Saved as package_edits 'shift-timings' ({ day: [...], night: [...] }) in place of the built-in ones (src/config.js).
// Each: { id, start, end, packages? }: without packages, for every nursing package; with, only for those (none: unused).
// They are chosen in each nursing package's form (packageTimings). Bookings already made keep their own times.
const TIMING_RE = /^([01]\d|2[0-3]):(00|15|30|45)$/;
function checkTiming(type, start, end) {
  if (!TIMING_RE.test(start) || !TIMING_RE.test(end)) throw fail(400, `Enter the start and end time of the new ${type} timing (in steps of 15 minutes).`);
  const label = fmtTimeRange(start, end);
  const hours = ((toMin(end) - toMin(start) + 1440) % 1440) / 60;
  if (hours < 2 || hours > 14) throw fail(400, `${label}: a shift must be 2 to 14 hours long.`);
  if (type === 'night' && end > start) throw fail(400, `${label}: a night shift must end the next morning.`);
}
// The timings package id is offered with, from its form: sel = { day: [timing ids], night: [timing ids],
// add: [{ shiftType, start, end }] } (new timings, for this package only). Only the shifts the package is sold for
// change. A timing for every package that is unticked here stays for all the others. Answers the new lists (not saved).
function packageTimings(id, shiftTypes, sel) {
  const others = packageData.nursing.filter((p) => !p.extension && !p.removed && p.id !== id);
  const lists = Object.fromEntries(['day', 'night'].map((t) => [t, SHIFT_OPTIONS[t].map((x) => ({ ...x, ...(x.packages && { packages: [...x.packages] }) }))]));
  const adds = Array.isArray(sel?.add) ? sel.add.slice(0, 6) : [];
  // sel.remove: timings deleted for every package. Each shift keeps at least one (none would bring back the built-in ones).
  const drop = new Set((Array.isArray(sel?.remove) ? sel.remove : []).map(String));
  for (const type of ['day', 'night']) {
    lists[type] = lists[type].filter((t) => !drop.has(t.id));
    if (!lists[type].length) throw fail(400, `Keep at least one ${type} shift timing.`);
  }
  for (const type of ['day', 'night'].filter((t) => shiftTypes.includes(t))) {
    const list = lists[type];
    const want = new Set((Array.isArray(sel?.[type]) ? sel[type] : []).map(String));
    for (const a of adds.filter((x) => x?.shiftType === type)) {
      const start = String(a.start ?? ''); const end = String(a.end ?? '');
      checkTiming(type, start, end);
      const same = list.find((t) => t.start === start && t.end === end);
      if (same) { want.add(same.id); continue; }
      if (list.length >= 20) throw fail(400, `There are already 20 ${type} timings. Use one of them.`);
      const base = `${type[0]}-${start.replace(':', '')}`;
      const newId = [base, `${base}-${end.replace(':', '')}`].find((x) => !list.some((t) => t.id === x)) ?? `${base}-${randomBytes(3).toString('hex')}`;
      list.push({ id: newId, start, end, packages: [] });
      want.add(newId);
    }
    for (const t of list) {
      const on = want.has(t.id);
      if (!t.packages) { if (!on) t.packages = others.filter((p) => p.shiftTypes.includes(type)).map((p) => p.id); } else t.packages = on ? [...new Set([...t.packages, id])] : t.packages.filter((x) => x !== id);
    }
    if (!list.some((t) => !t.packages || t.packages.includes(id))) throw fail(400, `Choose at least one ${type} shift timing.`);
    list.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  }
  return lists;
}

// --- offers: money off expert services between two dates, shown as the first Home banner in the app ---------
const OFFER_PHOTOS = ['care', 'feeding', 'pregnancy', 'nursing', 'wellness']; // assets/home/banners/<name>.jpg
const UPLOADED = /^assets\/uploads\/pro-[a-f0-9]+\.(jpg|png|webp)$/; // saved by /api/admin/upload
route('GET', '/api/admin/offers', async () => {
  await loadPros();
  return { offers: await loadOffers(), today: now().date, photos: OFFER_PHOTOS,
    services: services.filter((s) => s.kind === 'expert' && s.active !== false && !s.removed).map((s) => ({ id: s.id, name: s.name })), packages: PACKAGE_TARGETS,
    nursing: nursingPackages().map((p) => ({ id: p.id, name: p.name, target: nursingTarget(p) })) };
});
function cleanOffer(b, existing) {
  const title = String(b.title ?? '').trim().replace(/\s+/g, ' ');
  if (title.length > 80) throw fail(400, 'Keep the title to 80 letters or fewer.');
  if (!title && !b.image) throw fail(400, 'Enter the banner headline, e.g. 20% off lactation consultations (or upload your own banner image).');
  const text = String(b.text ?? '').trim().replace(/\s+/g, ' ').slice(0, 160);
  const kind = ['amount', 'none'].includes(b.kind) ? b.kind : 'percent'; // none: a marketing banner, no discount
  const ids = [...new Set(list(b.services))];
  if (!ids.length && kind !== 'none') throw fail(400, 'Choose what the offer is for: packages, services or both.');
  const pkg = (id) => PACKAGE_TARGETS.some((t) => t.id === id);
  if (ids.some((id) => !pkg(id) && !getService(id))) throw fail(400, 'Choose the services again: one of them no longer exists.');
  if (ids.some((id) => !pkg(id) && getService(id).kind !== 'expert')) throw fail(400, 'For nurse care, choose Nurse + Expert or Nurse only packages.');
  const value = kind === 'none' ? 0 : Number(b.value);
  if (kind !== 'none' && (!Number.isInteger(value) || value < 1 || value > (kind === 'percent' ? 90 : 100000))) {
    throw fail(400, kind === 'percent' ? 'Enter the discount as a whole percent from 1 to 90.' : 'Enter the discount in whole rupees (at least ₹1).');
  }
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(Date.parse(v)) ? String(v) : null);
  const from = day(b.from), to = day(b.to);
  if (!from || !to) throw fail(400, 'Choose the first and last day of the offer.');
  if (to < from) throw fail(400, 'The last day must be on or after the first day.');
  if (to < now().date && to !== existing?.to) throw fail(400, 'The last day has already passed.');
  const photo = b.photo ?? 'care';
  if (!OFFER_PHOTOS.includes(photo) && !UPLOADED.test(photo)) throw fail(400, 'Choose the banner photo again.'); // built-in, or uploaded here
  const image = b.image || null; // the whole banner as one designed image
  if (image && !UPLOADED.test(image)) throw fail(400, 'Upload your banner image again.');
  const ratio = BANNER_RATIOS.includes(b.ratio) ? b.ratio : '3:2'; // the image banner's shape on Home
  const shift = ['day', 'night'].includes(b.shift) ? b.shift : 'any';
  if (shift !== 'any' && !ids.some((id) => id === 'nurse-expert' || id === 'nurse-only')) throw fail(400, 'Day only or Night only is for nurse packages: tick Nurse + Expert or Nurse only packages.');
  // Pregnancy months [from, to] (null: all months) and nurse packages (empty: all), only when those packages are ticked.
  let months = null;
  if (b.months && ids.includes('pregnancy-care') && kind !== 'none') {
    const [a, z] = b.months.map(Number);
    if (!(Number.isInteger(a) && Number.isInteger(z) && a >= 3 && z <= 9 && a <= z)) throw fail(400, 'Choose pregnancy months from 3 to 9, the first month before the last.');
    months = [a, z];
  }
  const nurseIds = new Set(nursingPackages().filter((p) => ids.includes(nursingTarget(p))).map((p) => p.id));
  const pkgs = kind === 'none' ? [] : [...new Set((Array.isArray(b.packages) ? b.packages : []).map(String))].filter((id) => nurseIds.has(id));
  return { title, text, services: JSON.stringify(ids), kind, value, from_date: from, to_date: to, first_only: b.firstOnly ? 1 : 0, photo, shift, image, ratio, active: b.active === false ? 0 : 1,
    month_from: months?.[0] ?? null, month_to: months?.[1] ?? null, packages: JSON.stringify(pkgs) };
}
route('POST', '/api/admin/offers', async ({ body }) => {
  await loadPros();
  const row = cleanOffer(body);
  const [r] = await db().query(`INSERT INTO offers (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
  await bumpVersion(); // the apps pick it up on their next sync
  await loadOffers();
  return { id: r.insertId };
});
route('PUT', '/api/admin/offers/:id', async ({ params, body }) => {
  await loadPros();
  const existing = (await loadOffers()).find((o) => String(o.id) === params.id);
  if (!existing) throw fail(404, 'There is no such offer.');
  const row = cleanOffer(body, existing);
  await db().query(`UPDATE offers SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(row), existing.id]);
  await bumpVersion();
  await dropOfferUploads(existing); // uploaded pictures no longer used
  return { id: existing.id };
});

// Reloads the offers, then removes the old offer's uploaded photo and image unless an offer still shows them.
async function dropOfferUploads(old) {
  const used = new Set((await loadOffers()).flatMap((o) => [o.photo, o.image]));
  for (const p of [old.photo, old.image]) if (p && !used.has(p)) await removeUpload(p);
}

// Deletes an offer or banner. Bookings already made with it keep their price and the offer's name (stored with them).
route('DELETE', '/api/admin/offers/:id', async ({ params }) => {
  const existing = (await loadOffers()).find((o) => String(o.id) === params.id);
  if (!existing) throw fail(404, 'This offer was already deleted.');
  await db().query('DELETE FROM offers WHERE id = ?', [existing.id]);
  await bumpVersion(); // the banner leaves the apps on their next sync
  await dropOfferUploads(existing); // pictures uploaded for it (the app's own photos are never removed)
  return { ok: true };
});

// A change to a nurse or expert must not leave booked families without them: refused while booked work
// would no longer fit (inactive, a shift type taken away, a new weekly off on a booked day). The care team
// marks them absent first, so backup nurses are found, or moves the sessions.
async function stillCovered(p) {
  const t = now();
  if (p.role === 'nurse') {
    const [shifts] = await db().query('SELECT date, shift_type FROM nurse_shifts WHERE nurse_id = ? AND date >= ? ORDER BY date', [p.id, t.date]);
    const clash = shifts.find((s) => !p.active || !p.shiftTypes.includes(s.shift_type) || p.weeklyOff.includes(dow(s.date)));
    if (clash) {
      const why = !p.active ? 'inactive' : !p.shiftTypes.includes(clash.shift_type) ? `without ${clash.shift_type} shifts` : `off on ${['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][dow(clash.date)]}`;
      throw fail(409, `${p.name} is booked for a ${clash.shift_type} shift on ${clash.date}, so ${p.name} cannot be made ${why} yet. Mark ${p.name} absent on those days first, so backup nurses are sent.`);
    }
  } else if (!p.active) {
    const [[{ n }]] = await db().query(`SELECT COUNT(*) AS n FROM sessions WHERE pro_id = ? AND mode = 'online' AND status = 'confirmed' AND (date > ? OR (date = ? AND start >= ?))`, [p.id, t.date, t.date, t.time]);
    if (n) throw fail(409, `${p.name} still has ${n} upcoming session${n === 1 ? '' : 's'}. Reschedule them with the families first, then make the account inactive.`);
  }
}

// Remove account: deletes the profile, photo, calendar and leave. Families' bookings stay as
// history with the person's name saved on them. Refused only while upcoming work is still assigned.
// Answers { ok, noExpert: [service names now without any expert] } so the dashboard can warn.
route('DELETE', '/api/admin/pros/:id', async ({ params }) => {
  const pros = await loadPros();
  const p = pros.find((x) => x.id === params.id);
  if (!p) throw fail(404, 'Not found.');
  const t = now();
  const [[{ sessionsLeft }]] = await db().query(`SELECT COUNT(*) AS sessionsLeft FROM sessions WHERE pro_id = ? AND mode = 'online' AND status = 'confirmed' AND (date > ? OR (date = ? AND start >= ?))`, [p.id, t.date, t.date, t.time]);
  const [[{ shiftsLeft }]] = await db().query('SELECT COUNT(*) AS shiftsLeft FROM nurse_shifts WHERE nurse_id = ? AND date >= ?', [p.id, t.date]);
  if (sessionsLeft || shiftsLeft) {
    throw fail(409, p.role === 'nurse'
      ? `${p.name} still has ${shiftsLeft} upcoming shift${shiftsLeft === 1 ? '' : 's'}. Mark ${p.name} absent on those days and send backup nurses first, then remove the account.`
      : `${p.name} still has ${sessionsLeft} upcoming session${sessionsLeft === 1 ? '' : 's'}. Reschedule or cancel them with the families first, then remove the account.`);
  }
  // Services this person was the only expert for: families will see "No experts for this service yet".
  const noExpert = (p.services ?? []).filter((sid) => !pros.some((x) => x.id !== p.id && x.active && x.role !== 'nurse' && x.services.includes(sid)))
    .map((sid) => services.find((s) => s.id === sid)?.name ?? sid);
  await tx(async (conn) => {
    for (const table of ['bookings', 'sessions']) {
      await conn.query(`UPDATE ${table} SET data = JSON_SET(data, '$.proName', ?, '$.proDesignation', ?) WHERE pro_id = ?`, [p.name, p.designation, p.id]);
    }
    // Take the person out of every family's care team (their bookings stay).
    const [cust] = await conn.query('SELECT id, state FROM customers WHERE JSON_CONTAINS(JSON_EXTRACT(state, \'$.careTeam\'), JSON_QUOTE(?))', [p.id]);
    for (const c of cust) {
      const state = { ...c.state, careTeam: c.state.careTeam.filter((x) => x !== p.id) };
      await conn.query('UPDATE customers SET state = ?, version = version + 1 WHERE id = ?', [JSON.stringify(state), c.id]);
    }
    await conn.query('UPDATE customers SET version = version + 1 WHERE id IN (SELECT DISTINCT customer_id FROM bookings WHERE pro_id = ?)', [p.id]);
    await conn.query('DELETE FROM nurse_devices WHERE nurse_id = ?', [p.id]); // her phones get no more alerts
    await conn.query('DELETE FROM professionals WHERE id = ?', [p.id]); // leave rows go with it (ON DELETE CASCADE)
    await bumpVersion(conn);
  });
  await removeUpload(p.photo);
  await loadPros();
  return { ok: true, noExpert };
});

route('POST', '/api/admin/pros/:id/leave', async ({ params, body }) => {
  const { from, to = from, reason, kind = 'leave' } = body;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? '') || to < from) throw fail(400, 'Choose valid dates.');
  if (from < now().date) throw fail(400, 'Leave cannot start in the past. Choose today or a later date.');
  const [[p]] = await db().query('SELECT id, name, kind FROM professionals WHERE id = ?', [params.id]);
  if (!p) throw fail(404, 'Not found.');
  // One leave at a time: an overlapping one (e.g. a double click) would double the messages to the nurse.
  const [[same]] = await db().query('SELECT from_date, to_date FROM leaves WHERE pro_id = ? AND from_date <= ? AND to_date >= ? LIMIT 1', [params.id, to, from]);
  if (same) throw fail(409, `${p.name} already has leave from ${same.from_date} to ${same.to_date}. Remove it first to change the dates.`);
  // An expert's booked sessions are not covered automatically: they must be moved first.
  if (p.kind !== 'nurse') {
    const [[{ n }]] = await db().query(`SELECT COUNT(*) AS n FROM sessions WHERE pro_id = ? AND mode = 'online' AND status = 'confirmed' AND date BETWEEN ? AND ?`, [params.id, from, to]);
    if (n) throw fail(409, `${p.name} has ${n} booked session${n === 1 ? '' : 's'} on these days. Reschedule ${n === 1 ? 'it' : 'them'} with the families first, then add the leave.`);
  }
  await db().query('INSERT INTO leaves (pro_id, from_date, to_date, reason, kind) VALUES (?,?,?,?,?)',
    [params.id, from, to, String(reason || (kind === 'absence' ? 'Absent' : 'Leave')).slice(0, 120), kind === 'absence' ? 'absence' : 'leave']);
  const nurse = (await loadPros()).find((x) => x.id === params.id);
  if (nurse?.role === 'nurse') await saveMessages([{ ...nurseAwayMessage(nurse, { from, to, kind: kind === 'absence' ? 'absence' : 'leave' }), kind: 'nurse' }]);
  await bumpVersion();
  // Shifts this nurse can no longer do: shown at once as "cover needed".
  const L = await lookups();
  return { cover: (await coverItems(L)).filter((c) => c.nurseId === params.id) };
});

// Requests waiting for the care team, for the red count on Nurse requests: new profiles, leave and profile edits, all
// kept by the nurse server in this same database (0 when its tables are not there yet).
route('GET', '/api/admin/nurse-requests/count', async () => {
  const pending = (table) => db().query(`SELECT COUNT(*) AS n FROM ${table} WHERE status = 'pending'`).then(([[r]]) => Number(r.n), () => 0);
  const [create, leave, edit] = await Promise.all([pending('nurse_accounts'), pending('nurse_leave_requests'), pending('nurse_profile_changes')]);
  return { create, leave, edit };
});
// Profile creation: new nurses who signed up in the nurse app (the nurse server's nurse_accounts, status pending), with
// her photo and documents (served by the nurse server, NURSE_ADMIN_URL). One whose mobile number is now a nurse's here
// (the care team approved her by adding her) is linked to that nurse and drops out; [] before the nurse server made
// its tables.
route('GET', '/api/admin/nurse-requests', async () => {
  const rows = await db().query("SELECT id, phone, nurse_id, profile_json, submitted_at, created_at FROM nurse_accounts WHERE status = 'pending' ORDER BY submitted_at DESC")
    .then(([r]) => r, () => []);
  if (!rows.length) return [];
  const [nurses] = await db().query("SELECT id, phone FROM professionals WHERE kind = 'nurse'");
  const out = [];
  for (const r of rows) {
    const n = nurses.find((x) => mobile10(x.phone) === r.phone);
    if (n) { // approved: she is a nurse here now; the nurse app lets her in (a nurse already linked to another number is left alone)
      await db().query("UPDATE nurse_accounts SET nurse_id = ?, status = 'approved', decided_at = NOW() WHERE id = ? AND status = 'pending'", [n.id, r.id]).catch(() => {});
      continue;
    }
    out.push(r);
  }
  const base = (process.env.NURSE_ADMIN_URL || 'http://localhost:5180').replace(/\/$/, '');
  const [files] = out.length ? await db().query('SELECT account_id, kind, name, path FROM nurse_account_files WHERE account_id IN (?) ORDER BY kind DESC, id', [out.map((r) => r.id)]) : [[]];
  return out.map((r) => {
    const p = (() => { try { return JSON.parse(r.profile_json || '{}'); } catch { return {}; } })();
    return { id: r.id, mobile: r.phone, email: p.email ?? '', name: p.fullName ?? '', firstSeen: r.created_at, lastSeen: r.submitted_at ?? r.created_at,
      documents: files.filter((f) => f.account_id === r.id).map((f) => ({ name: f.kind === 'photo' ? 'Photo' : f.name, url: base + f.path })) };
  });
});
// Approve: she is added as a nurse at once, from the profile she sent in the nurse app (name, mobile, email,
// qualification, experience, specialisation, photo), working day and night shifts with Sunday off; the care team can
// change any of it later in Nurses. Her nurse app lets her in at its next open. A nurse here already with her mobile
// number is linked instead of added twice. A detail the nurse form refuses (e.g. her email) is sent back to fix in the form.
route('POST', '/api/admin/nurse-requests/:id/approve', async ({ params }) => {
  const [[a]] = await db().query("SELECT id, phone, profile_json FROM nurse_accounts WHERE id = ? AND status = 'pending'", [params.id]).catch(() => [[null]]);
  if (!a) throw fail(404, 'This request was already answered. Reload the page.');
  const f = (() => { try { return JSON.parse(a.profile_json || '{}'); } catch { return {}; } })();
  const pros = await loadPros();
  let id = pros.find((x) => x.role === 'nurse' && mobile10(x.phone) === a.phone)?.id;
  if (!id) {
    const p = cleanPro({ role: 'nurse', name: f.fullName, phone: a.phone, email: f.email, qualification: f.qualification, experience: f.experience,
      specialisations: f.specialization ? [f.specialization] : [], shiftTypes: ['day', 'night'], weeklyOff: [0], active: true });
    contactFree(p, pros);
    p.photo = await nursePhoto(a.id);
    id = await addPro(p);
  }
  const [[other]] = await db().query('SELECT id FROM nurse_accounts WHERE nurse_id = ? AND id <> ?', [id, a.id]);
  if (other) throw fail(409, `${pros.find((x) => x.id === id)?.name ?? 'That nurse'} already uses the nurse app with another mobile number. Dismiss this request, or change her number in Nurses first.`);
  await db().query("UPDATE nurse_accounts SET nurse_id = ?, status = 'approved', decided_at = NOW() WHERE id = ? AND status = 'pending'", [id, a.id]);
  await bumpVersion();
  return { id };
});
// Her photo from the nurse app (kept by the nurse server), saved here as an uploaded photo. '' when there is none or
// it cannot be read: the app then shows her initials, and the care team can upload one in Nurses.
async function nursePhoto(accountId) {
  try {
    const [[f]] = await db().query("SELECT path FROM nurse_account_files WHERE account_id = ? AND kind = 'photo' ORDER BY id DESC LIMIT 1", [accountId]);
    if (!f) return '';
    const base = (process.env.NURSE_ADMIN_URL || 'http://localhost:5180').replace(/\/$/, '');
    const r = await fetch(base + f.path, { signal: AbortSignal.timeout(10e3) });
    if (!r.ok) return '';
    const buf = Buffer.from(await r.arrayBuffer());
    const ext = buf[0] === 0xff && buf[1] === 0xd8 ? 'jpg' : buf[0] === 0x89 && buf[1] === 0x50 ? 'png'
      : buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
    if (!ext || buf.length > 5 * 1024 * 1024) return '';
    await mkdir(fromRoot('assets/uploads'), { recursive: true });
    const path = `assets/uploads/pro-${randomBytes(6).toString('hex')}.${ext}`;
    await writeFile(fromRoot(path), buf);
    return path;
  } catch { return ''; }
}

// Dismiss: her profile is not approved (her nurse app says so).
route('DELETE', '/api/admin/nurse-requests/:id', async ({ params }) => {
  await db().query("UPDATE nurse_accounts SET status = 'rejected', decided_at = NOW() WHERE id = ? AND status = 'pending'", [params.id]);
  return { ok: true };
});

// Body: { reason } (required). The reason is kept in leave_removals; the nurse server passes it on to the nurse.
route('DELETE', '/api/admin/leaves/:id', async ({ params, body }) => {
  const reason = String(body?.reason ?? '').trim().slice(0, 120);
  if (reason.length < 3) throw fail(400, 'Please write the reason for removing this leave.');
  await tx(async (conn) => {
    const [[l]] = await conn.query('SELECT * FROM leaves WHERE id = ? FOR UPDATE', [params.id]);
    if (!l) throw fail(404, 'This leave was already removed. Please reload.');
    await conn.query('INSERT INTO leave_removals (pro_id, from_date, to_date, kind, reason) VALUES (?,?,?,?,?)', [l.pro_id, l.from_date, l.to_date, l.kind ?? 'leave', reason]);
    await conn.query('DELETE FROM leaves WHERE id = ?', [l.id]);
  });
  await bumpVersion();
  return { ok: true };
});

// Deletes a photo uploaded from the dashboard (never the app's own photos in assets/).
// Photos live in the project folder (served from there), wherever the server is started from.
const fromRoot = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const removeUpload = async (photo) => {
  if (UPLOADED.test(photo ?? '')) await unlink(fromRoot(photo)).catch(() => {});
};

// Profile photo: JPEG/PNG/WebP sent as a data URL, saved under assets/uploads.
route('POST', '/api/admin/upload', noDb(async ({ body }) => {
  const m = String(body.dataUrl ?? '').match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw fail(400, 'Choose a JPG, PNG or WebP photo.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 5 * 1024 * 1024) throw fail(400, 'Photo must be under 5 MB.');
  const magic = { jpeg: [0xff, 0xd8], png: [0x89, 0x50], webp: [0x52, 0x49] }[m[1]];
  if (buf[0] !== magic[0] || buf[1] !== magic[1]) throw fail(400, 'That file is not a valid image.');
  await mkdir(fromRoot('assets/uploads'), { recursive: true });
  const path = `assets/uploads/pro-${randomBytes(6).toString('hex')}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
  await writeFile(fromRoot(path), buf);
  return { path };
}));

// ===== Admin: availability ======================================================================
// Nurses × days. Booked days are blocked automatically by the shifts table.
route('GET', '/api/admin/board', async ({ query }) => {
  const t = now();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(query.get('from') ?? '') ? query.get('from') : t.date; // a bad date would loop forever
  const days = Math.min(42, Number(query.get('days')) || 14);
  const dates = datesBetween(from, addDays(from, days - 1));
  const L = await lookups();
  const shifts = await allShifts(addDays(from, -1));
  const leaves = await loadLeaves();
  // Visits the nurse checked out of: shown green on the board.
  const [outs] = await db().query('SELECT booking_id, date FROM shift_checks WHERE checked_out_at IS NOT NULL AND date BETWEEN ? AND ?', [from, dates.at(-1)]);
  const done = new Set(outs.map((o) => `${o.booking_id}|${o.date}`));
  const nurses = L.pros.filter((p) => p.role === 'nurse');
  const coverOf = coveringFor; // see src/lib/cover.js
  return {
    now: t, dates,
    rows: nurses.map((n) => ({
      nurse: { id: n.id, name: n.name, photo: n.photo, active: n.active, shiftTypes: n.shiftTypes, weeklyOff: n.weeklyOff },
      cells: dates.map((d) => {
        const s = shifts.find((x) => x.nurseId === n.id && x.date === d);
        const leave = leaves.find((l) => l.nurseId === n.id && d >= l.from && d <= l.to);
        if (s && leave) return { status: 'needs_cover', customer: L.customers[s.customerId]?.name, bookingId: s.bookingId, shiftType: s.shiftType, reason: leave.reason };
        if (s) return { status: coverOf(s) ? 'cover' : 'booked', customer: L.customers[s.customerId]?.name, area: L.customers[s.customerId]?.area,
          bookingId: s.bookingId, shiftType: s.shiftType, start: s.start, end: s.end, coverFor: coverOf(s) ? L.proName(coverOf(s)) : null, done: done.has(`${s.bookingId}|${d}`) };
        if (leave) return { status: leave.kind === 'absence' ? 'absent' : 'leave', reason: leave.reason, leaveId: leave.id };
        if (!n.active) return { status: 'inactive' };
        if ((n.weeklyOff ?? [0]).includes(dow(d))) return { status: 'off' };
        return { status: 'free' };
      }),
    })),
  };
});

// Experts × days × slots (the demo calendar; later read from Cal.com).
route('GET', '/api/admin/experts/calendar', async ({ query }) => {
  const t = now();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(query.get('from') ?? '') ? query.get('from') : t.date; // a bad date would loop forever
  // summary=1 (the number cards' period filter): up to a year, each day as counts only (b: booked, f: free).
  const summary = query.get('summary') === '1';
  const dates = datesBetween(from, addDays(from, Math.min(summary ? 366 : 31, Number(query.get('days')) || 7) - 1));
  const L = await lookups();
  const [sess] = await db().query(`SELECT * FROM sessions WHERE mode = 'online' AND status <> 'cancelled' AND date BETWEEN ? AND ?`, [dates[0], dates.at(-1)]);
  const [blocks] = await db().query('SELECT id, pro_id, date, start, end, reason FROM expert_blocks WHERE date BETWEEN ? AND ?', [dates[0], dates.at(-1)]);
  const gbusy = (await googleBusy(dates[0])).filter((x) => x.date <= dates.at(-1)); // busy in their own Google Calendar
  const experts = L.pros.filter((p) => p.role !== 'nurse');
  const booked = (s) => ({ time: s.start, status: 'booked', sessionId: s.id, customer: L.customers[s.customer_id]?.name, title: s.title });
  return {
    now: t, dates,
    // The services the experts offer, for the filter.
    services: [...new Set(experts.flatMap((e) => e.services ?? []))].map((id) => ({ id, name: L.serviceName(id) })).sort((a, b) => a.name.localeCompare(b.name)),
    rows: experts.map((e) => ({
      expert: { id: e.id, name: e.name, photo: e.photo, designation: e.designation, calUrl: e.calUrl, active: e.active, services: e.services ?? [] },
      days: dates.map((d) => {
        const leave = (e.leave ?? []).find((l) => d >= l.from && d <= l.to);
        if (leave) return { status: 'leave', reason: leave.reason, leaveId: leave.id };
        if (!worksOn(e, d)) return { status: 'off' };
        const mine = sess.filter((s) => s.pro_id === e.id && s.date === d);
        const open = slotsOn(e, d);
        const slots = open.map((time) => {
          const s = mine.find((x) => x.start === time);
          const b = blocks.find((x) => x.pro_id === e.id && x.date === d && x.start === time);
          const g = gbusy.some((x) => x.pro_id === e.id && x.date === d && x.start <= time && time < x.end);
          return s ? booked(s) : b ? { time, status: 'blocked', blockId: b.id, reason: b.reason } : g ? { time, status: 'busy' }
            : { time, status: d < t.date || (d === t.date && time <= t.time) ? 'past' : 'free' };
        });
        // Sessions at times outside the regular slots (e.g. booked before the hours changed).
        for (const s of mine.filter((x) => !open.includes(x.start))) slots.push(booked(s));
        if (summary) return { status: 'work', b: slots.filter((x) => x.status === 'booked').length, f: slots.filter((x) => x.status === 'free').length };
        return { status: 'work', slots: slots.sort((a, b) => a.time.localeCompare(b.time)) };
      }),
    })),
  };
});

// One online session, for the calendar's pop-up: who, what, which session of the pack, and both phone numbers.
route('GET', '/api/admin/sessions/:id', async ({ params }) => {
  const L = await lookups();
  const [[s]] = await db().query('SELECT * FROM sessions WHERE id = ?', [params.id]);
  if (!s) throw fail(404, 'Session not found.');
  const [[b]] = await db().query('SELECT id, option_label, amount, data FROM bookings WHERE id = ?', [s.booking_id]);
  const pro = L.pros.find((p) => p.id === s.pro_id);
  return { id: s.id, title: s.title, date: s.date, start: s.start, end: s.end, status: s.status, seq: s.data.seq, of: s.data.of,
    group: !!s.data.group, cal: !!s.data.calUid, meetUrl: s.data.meetUrl, bookingId: s.booking_id, option: b?.option_label, amount: b?.amount ?? 0,
    validUntil: b?.data?.validUntil ?? null, movedByTeam: s.data.movedByTeam ?? null, rescheduledFrom: s.data.rescheduledFrom ?? null,
    customer: { id: s.customer_id, name: L.customers[s.customer_id]?.name ?? s.customer_id, phone: L.customers[s.customer_id]?.mobile ?? '' },
    pro: { id: s.pro_id, name: L.proName(s.pro_id), phone: pro?.phone ?? '' }, now: now() };
});

// Free times of an expert on a day (for moving a session or booking one). ?date=&duration=&customerId=
// The family's own other sessions count too when a family is given.
route('GET', '/api/admin/experts/:id/slots', async ({ params, query }) => {
  const L = await lookups();
  const pro = L.pros.find((p) => p.id === params.id && p.role !== 'nurse');
  const date = query.get('date');
  if (!pro || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw fail(400, 'Choose a date.');
  const duration = Math.max(15, Math.min(240, Number(query.get('duration')) || 60));
  const customerId = query.get('customerId') ?? '';
  const skip = query.get('skip') ?? ''; // the session being moved does not block itself
  const mine = customerId ? (await loadCustomer(customerId))?.sessions.filter((x) => x.id !== skip) ?? [] : [];
  return { slots: daySlots(pro, date, duration, { now: now(), sessions: mine, external: await othersBusy(pro.id, customerId) }) };
});

route('POST', '/api/admin/sessions/:id/move', async ({ params, body }) => {
  await loadPros();
  const [[s]] = await db().query('SELECT customer_id, pro_id FROM sessions WHERE id = ?', [params.id]);
  if (!s) throw fail(404, 'Session not found.');
  const out = await changeCustomer(s.customer_id, async (data, conn) =>
    adminMoveSession(data, params.id, String(body.date ?? ''), String(body.time ?? ''), now(), await expertBusy(conn, s.pro_id, s.customer_id, addDays(now().date, -1))));
  return { session: out.session };
});

route('POST', '/api/admin/sessions/:id/cancel', async ({ params }) => {
  await loadPros();
  const [[s]] = await db().query('SELECT customer_id FROM sessions WHERE id = ?', [params.id]);
  if (!s) throw fail(404, 'Session not found.');
  await changeCustomer(s.customer_id, (data) => adminCancelSession(data, params.id, now()));
  return { ok: true };
});

// What the care team can book in an open slot for one family: the expert's one-session services (group classes and
// Cal.com experts are booked in the app), and the family's pregnancy packages that still have that service to schedule.
route('GET', '/api/admin/experts/:id/book-options', async ({ params, query }) => {
  const L = await lookups();
  const pro = L.pros.find((p) => p.id === params.id && p.role !== 'nurse');
  if (!pro) throw fail(404, 'Expert not found.');
  const customerId = query.get('customerId') ?? '';
  const date = query.get('date') ?? now().date;
  const data = customerId ? await loadCustomer(customerId) : null;
  if (customerId && !data) throw fail(404, 'Family not found.');
  const [pkgs] = customerId ? await db().query(`SELECT * FROM bookings WHERE customer_id = ? AND type = 'package' AND status <> 'cancelled'`, [customerId]) : [[]];
  return { cal: !!pro.calUrl, services: (pro.services ?? []).filter((id) => !groupClass(id)).map((id) => {
    const one = consultOptions(id, pro).find((o) => o.sessions === 1);
    const left = pkgs.map((b) => ({ b, pr: packageProgress({ sessions: data.sessions }, pkgBooking(b)) }))
      .map(({ b, pr }) => ({ bookingId: b.id, name: b.option_label, left: pr.items.find((i) => i.serviceId === id) ?? null, validUntil: b.data.validUntil }))
      .filter((x) => x.left && x.left.scheduled < x.left.sessions && (!x.validUntil || date <= x.validUntil))
      .map((x) => ({ bookingId: x.bookingId, name: x.name, left: x.left.sessions - x.left.scheduled }));
    return { id, name: L.serviceName(id), duration: sessionMinutes(id), option: one ? { id: one.id, label: one.label, price: data ? withOffer(data, date, id, one.price).price : one.price } : null, packages: left };
  }).filter((x) => x.option || x.packages.length) };
});

// The care team books one session for a family in an open slot, paid to the care team (cash, UPI or bank transfer).
// A session from a pregnancy package goes through POST /api/admin/packages/:id/sessions instead.
const DESK_METHODS = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer' };
route('POST', '/api/admin/experts/:id/book', async ({ params, body }) => {
  const pros = await loadPros();
  const pro = pros.find((p) => p.id === params.id && p.role !== 'nurse');
  if (!pro) throw fail(404, 'Expert not found.');
  if (pro.calUrl) throw fail(400, `${pro.name}'s calendar is on ${calLink(pro.calUrl)?.name ?? 'Cal.com'}. Book this session in the app.`);
  const customerId = String(body.customerId ?? '');
  const method = DESK_METHODS[body.method] ?? null; // not needed for a free session
  const one = consultOptions(String(body.serviceId ?? ''), pro).find((o) => o.sessions === 1);
  if (!one || groupClass(body.serviceId)) throw fail(400, 'Choose a service.');
  const out = await changeCustomer(customerId, async (data, conn) => {
    const busy = await expertBusy(conn, pro.id, customerId, addDays(now().date, -1));
    // The next number of the one booking sequence for all families (CW-BK-0001 ...), locked until this is saved.
    const seq = Number((await conn.query(`SELECT v FROM meta WHERE k = 'booking-seq' FOR UPDATE`))[0][0].v);
    const r = confirmConsultBooking({ ...data, externalExpertSlots: busy, bookingSeq: seq }, { serviceId: String(body.serviceId), optionId: one.id, proId: pro.id, date: String(body.date ?? ''), time: String(body.time ?? '') },
      { now: now(), method: method ?? 'Care team', demo: false });
    if (r.error) return r;
    if (r.booking.amount > 0 && !method) return { error: 'Choose how the family paid.' };
    await conn.query(`UPDATE meta SET v = ? WHERE k = 'booking-seq'`, [r.db.bookingSeq]);
    const { externalExpertSlots: _x, bookingSeq: _s, ...db2 } = r.db;
    if (!r.booking.paymentId) return { db: db2, booking: r.booking };
    const invoiceNo = await nextInvoiceNo(conn);
    return { db: { ...db2, payments: db2.payments.map((x) => (x.id === r.booking.paymentId ? { ...x, invoiceNo, byCareTeam: true } : x)),
      bookings: db2.bookings.map((x) => (x.id === r.booking.id ? { ...x, bookedByCareTeam: true, billingAddress: { name: data.customer?.name ?? '', title: bookingTitle(x) ?? '', ...(data.addresses?.[0] ?? {}) } } : x)) }, booking: r.booking };
  });
  return { booking: { id: out.booking.id, amount: out.booking.amount } };
});

// Keep an expert free at one time (a meeting): families cannot book it. Only an open time can be blocked.
route('POST', '/api/admin/experts/:id/blocks', async ({ params, body }) => {
  const L = await lookups();
  const pro = L.pros.find((p) => p.id === params.id && p.role !== 'nurse');
  const date = String(body.date ?? ''); const start = String(body.start ?? '');
  if (!pro || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !slotsOn(pro, date).includes(start)) throw fail(400, 'Choose an open time.');
  if (date < now().date) throw fail(400, 'That day has passed.');
  const [[taken]] = await db().query("SELECT id FROM sessions WHERE pro_id = ? AND date = ? AND start = ? AND mode = 'online' AND status <> 'cancelled' LIMIT 1", [pro.id, date, start]);
  if (taken) throw fail(409, 'A family has booked this time. Move or cancel that session first.');
  const [[dup]] = await db().query('SELECT id FROM expert_blocks WHERE pro_id = ? AND date = ? AND start = ?', [pro.id, date, start]);
  if (dup) throw fail(409, 'This time is already blocked.');
  const len = Math.min(...(pro.services ?? []).map((id) => sessionMinutes(id)).filter(Boolean), 60);
  await db().query('INSERT INTO expert_blocks (pro_id, date, start, end, reason) VALUES (?,?,?,?,?)', [pro.id, date, start, fromMin(toMin(start) + (len || 60)), String(body.reason ?? '').slice(0, 120) || null]);
  await bumpVersion();
  return { ok: true };
});

route('DELETE', '/api/admin/expert-blocks/:id', async ({ params }) => {
  await db().query('DELETE FROM expert_blocks WHERE id = ?', [Number(params.id)]);
  await bumpVersion();
  return { ok: true };
});

// ===== Admin: backup and replacement nurses ======================================================
route('GET', '/api/admin/cover', async () => coverItems(await lookups()));

async function coverOne({ bookingId, nurseId, dates, toNurseId, reason = 'absence' }) {
  const [[b]] = await db().query('SELECT customer_id FROM bookings WHERE id = ?', [bookingId]);
  if (!b) throw fail(404, 'Booking not found.');
  // Re-check availability against everything booked right now.
  const shifts = await recentShifts();
  const leaves = await loadLeaves();
  const mine = shifts.filter((s) => s.bookingId === bookingId && s.nurseId === nurseId && dates.includes(s.date));
  if (!mine.length) throw fail(409, 'These shifts were already reassigned. Refresh the page.');
  const ok = coverCandidates(mine, nurseCtx(shifts, leaves), { exclude: [nurseId] }).find((x) => x.nurse.id === toNurseId);
  if (!ok || ok.freeDates.length !== mine.length) throw fail(409, ok?.why ? `${ok.nurse.name} cannot cover these days: ${ok.why}.` : 'That nurse is not free for all of these days any more.');
  let family;
  const out = await changeCustomer(b.customer_id, async (data, conn) => {
    family = data;
    await recheckNurse(conn, toNurseId, (shifts, leaves) => {
      const left = shifts.filter((s) => s.bookingId === bookingId && s.nurseId === nurseId && dates.includes(s.date));
      const c = coverCandidates(left, nurseCtx(shifts, leaves), { exclude: [nurseId] }).find((x) => x.nurse.id === toNurseId);
      return left.length && c && c.freeDates.length === left.length ? null : 'That nurse is not free for all of these days any more. Refresh the page.';
    });
    return assignCover(data, { bookingIds: [bookingId], dates, fromNurseId: nurseId, toNurseId, reason }, now());
  });
  await sendCoverMessages({ family, bookingIds: [bookingId], fromId: nurseId, toId: toNurseId, out, reason });
  return out.dates;
}

// Inside a family's change (its transaction): the nurse taking over is locked, as a family booking locks her, and her
// shifts are read again as saved now (a locking read sees changes committed meanwhile). check(shifts, leaves) answers why
// she cannot, or null. So two cover, extra-day or replacement changes at the same moment cannot both give her the same
// day or break her rest time.
async function recheckNurse(conn, nurseId, check) {
  await conn.query('SELECT id FROM professionals WHERE id = ? FOR UPDATE', [nurseId]);
  const from = addDays(now().date, -90);
  const [hers] = await conn.query('SELECT * FROM nurse_shifts WHERE nurse_id = ? AND date >= ? FOR SHARE', [nurseId, from]);
  const [others] = await conn.query('SELECT * FROM nurse_shifts WHERE nurse_id <> ? AND date >= ?', [nurseId, from]);
  const why = check([...hers, ...others].map(shiftRow), await loadLeaves());
  if (why) throw fail(409, why);
}

// Records the family's in-app message and prepares WhatsApp messages for the backup nurse and the nurse who is away.
async function sendCoverMessages({ family, bookingIds, fromId, toId, out, reason }) {
  const pros = await loadPros();
  const from = pros.find((p) => p.id === fromId);
  const to = pros.find((p) => p.id === toId);
  const booking = family.bookings.find((x) => bookingIds.includes(x.id));
  const address = booking?.address ?? family.addresses?.[0];
  const fam = { id: family.customer.id, name: family.customer.name, mobile: family.customer.mobile };
  await saveMessages([
    { kind: 'family', to: fam, phone: fam.mobile, channel: 'app', status: 'delivered', subject: out.notification.title, body: out.notification.body, bookingId: booking?.id },
    ...nurseCoverMessages({ from, to, family: fam, address, shifts: out.shifts, reason }).map((m) => ({ ...m, kind: 'nurse', bookingId: booking?.id })),
  ]);
}

// Saves each message; a nurse's goes to her phone as a push alert (the nurse app), and is kept as 'sent' when Expo took it.
async function saveMessages(list) {
  for (const m of list) {
    const pushed = m.kind === 'nurse' && await pushNurse(m.to.id, { title: m.subject, body: m.body, data: { type: 'visits' } });
    await db().query(`INSERT INTO messages (recipient_kind, recipient_id, recipient_name, phone, channel, status, subject, body, booking_id)
      VALUES (?,?,?,?,?,?,?,?,?)`, [m.kind, m.to.id, m.to.name, String(m.phone ?? m.to.phone ?? '').slice(0, 20), m.kind === 'nurse' ? 'push' : m.channel ?? 'app',
      pushed ? 'sent' : m.status ?? 'to_send', m.subject.slice(0, 120), m.body, m.bookingId ?? null]);
  }
}

route('POST', '/api/admin/cover', async ({ body }) => {
  await loadPros();
  return { dates: await coverOne(body) };
});

// No nurse can cover: the missed days move to the end of the plan with the family's own nurse, on the first days after
// the plan ends that she is free (her weekly off, leave and other bookings are skipped).
route('POST', '/api/admin/cover/extra-days', async ({ body }) => {
  const pros = await loadPros();
  const { bookingId, nurseId } = body ?? {};
  const dates = Array.isArray(body?.dates) ? body.dates.map(String) : [];
  const [[b]] = await db().query('SELECT id, customer_id, extends_booking_id FROM bookings WHERE id = ?', [String(bookingId ?? '')]);
  if (!b) throw fail(404, 'Booking not found.');
  const t = now();
  const shifts = await recentShifts();
  const leaves = await loadLeaves();
  const mine = shifts.filter((s) => s.bookingId === b.id && s.nurseId === nurseId && dates.includes(s.date) && s.date >= t.date);
  if (!mine.length || mine.length !== dates.length) throw fail(409, 'These days were already changed. Refresh the page.');
  const root = b.extends_booking_id || b.id;
  const [[{ end }]] = await db().query("SELECT DATE_FORMAT(MAX(end_date), '%Y-%m-%d') AS end FROM bookings WHERE (id = ? OR extends_booking_id = ?) AND status <> 'cancelled'", [root, root]);
  const ctx = nurseCtx(shifts, leaves);
  const newDates = [];
  for (let d = addDays(end > t.date ? end : t.date, 1), i = 0; newDates.length < mine.length && i < 90; d = addDays(d, 1), i++) {
    const c = coverCandidates([{ ...mine[0], date: d }], ctx).find((x) => x.nurse.id === nurseId);
    if (c?.available) newDates.push(d);
  }
  if (newDates.length < mine.length) throw fail(409, 'The nurse is not free on enough days after the plan ends. Call the family to plan the days.');
  let family;
  const out = await changeCustomer(b.customer_id, async (data, conn) => {
    family = data;
    await recheckNurse(conn, nurseId, (all, lv) => (newDates.every((d) => coverCandidates([{ ...mine[0], date: d }], nurseCtx(all, lv)).find((x) => x.nurse.id === nurseId)?.available)
      ? null : 'The nurse is no longer free on those days. Refresh the page.'));
    return moveToExtraDays(data, { bookingId: b.id, nurseId, dates, newDates }, t);
  });
  const nurse = pros.find((p) => p.id === nurseId);
  const fam = { id: family.customer.id, name: family.customer.name, mobile: family.customer.mobile };
  await saveMessages([
    { kind: 'family', to: fam, phone: fam.mobile, channel: 'app', status: 'delivered', subject: out.notification.title, body: out.notification.body, bookingId: b.id },
    ...(nurse ? [{ kind: 'nurse', to: nurse, phone: nurse.phone, subject: 'Extra day added', bookingId: b.id,
      body: `${fam.name}: instead of ${fmtDateRuns(out.missed)}, please come on ${fmtDateRuns(out.dates)}, ${fmtTimeRange(mine[0].start, mine[0].end)}.` }] : []),
  ]);
  return { missed: out.missed, dates: out.dates };
});

// Assigns the best available nurse to every shift that needs cover.
route('POST', '/api/admin/cover/auto', async () => {
  await loadPros();
  const results = await autoCoverGroups(coverNeeds(await recentShifts(), await loadLeaves(), now().date));
  await alertNoCover(results.filter((x) => !x.to));
  return { results: results.map(({ shifts, customerId, nurseId, ...r }) => r) };
});

async function replacementContext(id) {
  const [[r]] = await db().query('SELECT * FROM replacement_requests WHERE id = ?', [id]);
  if (!r) throw fail(404, 'Request not found.');
  const t = now();
  const shifts = await recentShifts();
  const [group] = await db().query('SELECT id FROM bookings WHERE id = ? OR extends_booking_id = ?', [r.booking_id, r.booking_id]);
  const ids = group.map((g) => g.id);
  const from = r.when_type === 'date' && r.from_date > t.date ? r.from_date : addDays(t.date, 1);
  const mine = shifts.filter((s) => ids.includes(s.bookingId) && s.nurseId === r.nurse_id && s.date >= from);
  return { r, ids, from, mine, shifts };
}

route('GET', '/api/admin/replacements/:id/candidates', async ({ params }) => {
  const { r, from, mine, shifts } = await replacementContext(params.id);
  const list = mine.length ? coverCandidates(mine, nurseCtx(shifts, await loadLeaves()), { exclude: [r.nurse_id] }) : [];
  return { from, dates: mine.map((s) => s.date), candidates: list.map(candidateOut) };
});

route('POST', '/api/admin/replacements/:id/resolve', async ({ params, body }) => {
  await loadPros();
  const { r, ids, mine, shifts } = await replacementContext(params.id);
  if (r.status !== 'received') throw fail(409, 'This request is already closed.');
  if (!mine.length) throw fail(409, 'No upcoming shifts left to reassign.');
  const ok = coverCandidates(mine, nurseCtx(shifts, await loadLeaves()), { exclude: [r.nurse_id] }).find((x) => x.nurse.id === body.toNurseId);
  if (!ok || ok.freeDates.length !== mine.length) throw fail(409, ok?.why ? `${ok.nurse.name} cannot take over: ${ok.why}.` : 'That nurse is not free for all remaining days.');
  const t = now();
  let family;
  const out = await changeCustomer(r.customer_id, async (data, conn) => {
    family = data;
    // Read again under the family's lock: a request closed meanwhile is not resolved over it.
    if (data.replacementRequests.find((x) => x.id === r.id)?.status !== 'received') return { error: 'This request is already closed.' };
    await recheckNurse(conn, body.toNurseId, (all, lv) => {
      const left = all.filter((s) => ids.includes(s.bookingId) && s.nurseId === r.nurse_id && mine.some((m) => m.date === s.date));
      const c = coverCandidates(left, nurseCtx(all, lv), { exclude: [r.nurse_id] }).find((x) => x.nurse.id === body.toNurseId);
      return left.length && c && c.freeDates.length === left.length ? null : 'That nurse is not free for all remaining days any more. Refresh the page.';
    });
    const res = assignCover(data, { bookingIds: ids, dates: mine.map((s) => s.date), fromNurseId: r.nurse_id, toNurseId: body.toNurseId, reason: 'replacement' }, t);
    if (res.error) return res;
    res.db.replacementRequests = res.db.replacementRequests.map((x) => (x.id === r.id ? { ...x, status: 'resolved', resolvedAt: t.date, newNurseId: body.toNurseId } : x));
    return res;
  });
  await sendCoverMessages({ family, bookingIds: ids, fromId: r.nurse_id, toId: body.toNurseId, out, reason: 'replacement' });
  return { ok: true };
});

route('POST', '/api/admin/replacements/:id/close', async ({ params }) => {
  const [[r]] = await db().query('SELECT customer_id FROM replacement_requests WHERE id = ?', [params.id]);
  if (!r) throw fail(404, 'Request not found.');
  const t = now();
  await changeCustomer(r.customer_id, (data) => (data.replacementRequests.find((x) => x.id === params.id)?.status !== 'received'
    ? { error: 'This request is already closed.' } : { db: { ...data,
    replacementRequests: data.replacementRequests.map((x) => (x.id === params.id ? { ...x, status: 'closed', resolvedAt: t.date } : x)),
    notifications: [{ id: `N-${data.counter + 1}-closed`, type: 'nurse_changed', title: 'Replacement request closed', body: 'Your current nurse will continue.', date: t.date, time: t.time, link: '/bookings', read: false }, ...data.notifications],
    counter: data.counter + 1 } }));
  return { ok: true };
});

route('POST', '/api/admin/enquiries/:id', async ({ params, body }) => {
  const status = ['received', 'contacted', 'closed'].includes(body.status) ? body.status : 'contacted';
  const [[e]] = await db().query('SELECT customer_id FROM enquiries WHERE id = ?', [params.id]);
  if (!e) throw fail(404, 'Enquiry not found.');
  await tx(async (conn) => {
    await conn.query('UPDATE enquiries SET status = ? WHERE id = ?', [status, params.id]);
    await conn.query('UPDATE customers SET version = version + 1 WHERE id = ?', [e.customer_id]);
    await bumpVersion(conn);
  });
  return { ok: true };
});
