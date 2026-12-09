// REST API: /api/app/* for the phone app (sync), /api/admin/* for the dashboard (login required).
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { writeFile, mkdir, unlink } from 'node:fs/promises';
import { connect, db, insertPro, proToRow, bumpVersion } from './db.mjs';
import { familyPins, familyDone, verifyPin, nurseVisits, nurseMonth } from './visit-codes.mjs';
import { nurseAlertPass, validPushToken, testPushes } from './nurse-push.mjs';
import {
  hashPassword, checkPassword, sessionToken, tokenClaim, tokenValid, bearer, googleTicket, readTicket,
  cleanMobile, cleanEmail, cleanName, checkNewPassword, tooManyTries, missed, clearMisses, rateLimit, clientIp, newAccountData, verifyGoogleIdToken,
  sendCode, useCode, lastTestCode, resetTicket, readResetTicket, nurseToken, nurseClaim, nurseTokenValid,
} from './accounts.mjs';
import { loadPros, loadLeaves, allShifts, loadCustomer, saveCustomer, saveProfile, changeCustomer, sharedFor, currentVersion, appVersion, adminVersion, tx } from './repo.mjs';
import { coverNeeds, coverCandidates, autoPlan, assignCover, nurseCoverMessages, nurseAwayMessage, noCoverMessages } from '../src/lib/cover.js';
import { DEMO_CLOCK, PIN_OPENS_BEFORE_MIN } from '../src/config.js';
import { addDays, dow, toMin, fromMin, absMin, datesBetween, realNowIST, shiftEndAbs } from '../src/lib/dates.js';
import services from '../src/data/services.js';
import packageData from '../src/data/packages.js';
import {
  schedulePackageSession, packageProgress, confirmConsultBooking, confirmNursingBooking, confirmPackageBooking, reserveNurse, nursingRequest,
  requestReplacement, swapYoga, scheduleYogaClasses, rescheduleSession, submitEnquiry, shiftOption, moveNursingDays,
} from '../src/lib/bookings.js';
import { daySlots } from '../src/lib/slots.js';
import { sessionMinutes, getNursingPackage } from '../src/lib/catalog.js';

// Real current IST date and time, read on every call. A test server can pin it with CRADLEWELL_FIXED_CLOCK=1.
const now = () => (process.env.CRADLEWELL_FIXED_CLOCK === '1' ? { ...DEMO_CLOCK } : realNowIST());
const nurseCtx = (shifts, leaves) => ({ shifts, leaves, reservations: [], nowMs: 0 });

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
  // Google posts its sign-in answer as a form.
  if (/^application\/x-www-form-urlencoded/.test(req.headers['content-type'] ?? '')) return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail(400, 'Invalid JSON.'); }
}

// --- admin login (one shared password from .env.local; sessions kept in memory) ---------------
const sessions = new Map();
const SESSION_HOURS = 12;
const digest = (s) => createHash('sha256').update(String(s)).digest();
const cookieToken = (req) => (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith('cw_admin='))?.slice(9);
function isAdmin(req) {
  const t = cookieToken(req);
  const exp = t && sessions.get(t);
  if (!exp || exp < Date.now()) { if (t) sessions.delete(t); return false; }
  return true;
}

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
    if (r.admin && !isAdmin(req)) return send(res, 401, { error: 'Please sign in.' });
    if (r.handler.needsDb !== false) {
      try { await connect(); } catch (e) { return send(res, 503, { error: `Database not connected (${e.code ?? e.message}). Start MySQL with: npm run db` }); }
    }
    // Sign-in forms are small; the app's data is under 1 MB; only admin photo uploads are bigger.
    const p = url.pathname;
    const maxBody = /^\/api\/app\/(signin|signup|password|google)/.test(p) ? 16e3 : p.startsWith('/api/app/') ? 1e6 : 8e6;
    const body = ['POST', 'PUT'].includes(req.method) ? await readJson(req, maxBody) : {};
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
  return { version: await appVersion(id), customer: await loadCustomer(id), shared: await sharedOut(id) };
}, { admin: false });

// Other families' busy times, plus this family's check-in / check-out PINs for nurse visits.
const sharedOut = async (id) => ({ ...await sharedFor(id, addDays(now().date, -1)), visitPins: await familyPins(id, now().date), visitsDone: await familyDone(id) });

// ===== Nurses (Cradlewell nurse app) ===============================================================
// A nurse signs in to the nurse app with her mobile number and a text code, on the nurse app's own server (NURSE_BACKEND_URL).
// The app hands that sign-in to /nurse/link, which gives her this server's nurse sign-in when her mobile number and email
// match a nurse in Nurses & experts and her account is approved on the nurse app's server. With it she sees the visits
// assigned to her now (usual or backup), checks in and out with the family's PINs, and gets notifications (nurse-push.mjs).
const mobile10 = (v) => String(v ?? '').replace(/\D/g, '').slice(-10);
const nurseKey = (n) => `${String(n.email ?? '').trim().toLowerCase()}|${mobile10(n.phone)}`;
async function nurseOnly(req) {
  const claim = nurseClaim(bearer(req));
  if (claim) {
    const [[n]] = await db().query(`SELECT p.id, p.name, p.phone, p.email, l.state FROM professionals p
      LEFT JOIN nurse_app_links l ON l.nurse_id = p.id WHERE p.id = ? AND p.kind = 'nurse' AND p.active = 1`, [claim.id]);
    if (n?.state === 'approved' && mobile10(n.phone).length === 10 && nurseTokenValid(claim, nurseKey(n))) return n;
  }
  throw fail(401, 'Please sign in again.');
}

// Body: { token, phone } = the nurse app's sign-in on its own server, and the mobile number she signed in with. We ask that
// server who it is (GET /nurse/get-nurse); its mobile number was checked there with a text code. Her mobile number (from that
// profile, else the one the app sends) and her email (from that profile) must both be those of one active nurse in
// Nurses & experts, and her account must be approved there. Answers { nurse: { nurseId, name, token } }; 403 while she waits for
// approval; 404 when nothing matches (kept for the dashboard). Changing her mobile number or email in the dashboard ends that sign-in.
// Approval is decided on the nurse app's own server: its profile field NURSE_APPROVAL_FIELD, else the first of these it has.
// No such field counts as not approved (and its field names are logged, to set NURSE_APPROVAL_FIELD).
const APPROVAL_FIELDS = process.env.NURSE_APPROVAL_FIELD ? [process.env.NURSE_APPROVAL_FIELD]
  : ['isApproved', 'approved', 'isVerified', 'verified', 'approvalStatus', 'profileStatus', 'status'];
function approvedThere(pr) {
  const f = APPROVAL_FIELDS.find((k) => pr[k] !== undefined && pr[k] !== null);
  if (!f) { console.log('Nurse link: no approval field in the nurse server profile. Fields:', Object.keys(pr).join(', ')); return false; }
  return pr[f] === true || /^(true|1|approved|active|verified|accepted)$/i.test(String(pr[f]));
}
const lowEmail = (v) => String(v ?? '').trim().toLowerCase();
const NURSE_BACKEND = (process.env.NURSE_BACKEND_URL || 'https://prod.cradlewell.com').replace(/\/$/, '');
route('POST', '/api/app/nurse/link', async ({ req, body }) => {
  rateLimit(clientIp(req), 'nurse-link', 30, 3600e3);
  const token = String(body?.token ?? '');
  if (!token || token.length > 4000) throw fail(400, 'token is required.');
  let r;
  try {
    r = await fetch(`${NURSE_BACKEND}/nurse/get-nurse`, { signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'Cradlewell app' } });
  } catch { throw fail(503, 'Could not reach the sign-in server. Please try again.'); }
  if (r.status !== 200) throw fail(401, 'Please sign in again.');
  const data = await r.json().catch(() => ({}));
  // The nurse server sends { profile: {...}, status, isApproved }: read fields from both levels.
  const pr = { ...data, ...(data?.profile ?? data?.nurse) };
  const mobile = mobile10(pr.phoneNumber ?? pr.phone ?? pr.mobile ?? pr.mobileNumber ?? body?.phone);
  const email = lowEmail(pr.email ?? pr.emailId);
  // Testing only (NURSE_LINK_TRUST_APP=1 in .env.local): no approval on the nurse server needed, and with no email
  // there the match is by mobile alone. That mobile may come from the app itself, so never turn this on in production.
  const trustApp = process.env.NURSE_LINK_TRUST_APP === '1';
  if (mobile.length !== 10 || (!email && !trustApp)) {
    console.log('Nurse link: no mobile number or email in the nurse server profile. Fields:', Object.keys(pr).join(', '));
    throw fail(404, 'Your mobile number or email could not be read. Please add them to your profile or contact the care team.');
  }
  const [rows] = await db().query("SELECT id, name, email, phone FROM professionals WHERE kind = 'nurse' AND active = 1");
  const n = rows.find((x) => mobile10(x.phone) === mobile && ((trustApp && !email) || lowEmail(x.email) === email));
  if (!n) {
    const name = String(pr.fullName ?? pr.name ?? '').slice(0, 120) || null;
    await db().query(`INSERT INTO nurse_app_unmatched (k, name, email, phone, tried_at) VALUES (?,?,?,?,NOW())
      ON DUPLICATE KEY UPDATE name = VALUES(name), tried_at = NOW()`, [`${email}|${mobile}`.slice(0, 200), name, email.slice(0, 160), mobile]);
    await db().query('DELETE FROM nurse_app_unmatched WHERE tried_at < NOW() - INTERVAL 30 DAY');
    throw fail(404, 'Your mobile number and email do not match a Cradlewell nurse. Please ask the care team to check them.');
  }
  const state = trustApp || approvedThere(pr) ? 'approved' : 'pending';
  await db().query('INSERT INTO nurse_app_links (nurse_id, state, linked_at) VALUES (?,?,NOW()) ON DUPLICATE KEY UPDATE state = VALUES(state), linked_at = NOW()', [n.id, state]);
  if (state !== 'approved') throw fail(403, 'Your account is waiting for approval. You can use the app once the care team approves it.');
  return { nurse: { nurseId: n.id, name: n.name, token: nurseToken(n.id, nurseKey(n)) } };
}, { admin: false });

// The nurse app saves its Expo push token here after sign-in, for notifications. Body: { pushToken }.
route('POST', '/api/app/nurse/device', async ({ req, body }) => {
  const n = await nurseOnly(req);
  const t = String(body?.pushToken ?? '');
  if (!validPushToken(t)) throw fail(400, 'pushToken must be an Expo push token.');
  await db().query('INSERT INTO nurse_devices (token, nurse_id, updated_at) VALUES (?,?,NOW()) ON DUPLICATE KEY UPDATE nurse_id = VALUES(nurse_id), updated_at = NOW()', [t, n.id]);
  return { ok: true };
}, { admin: false });

// Test servers only (CRADLEWELL_MAIL_TEST=1): runs the notification check now; answers what was "sent" to one phone.
if (process.env.CRADLEWELL_MAIL_TEST === '1') {
  route('POST', '/api/app/test/nurse-alerts', async ({ query }) => {
    await nurseAlertPass(now());
    return { sent: testPushes.filter((m) => m.to === query.get('to')) };
  }, { admin: false });
}

// The signed-in nurse: her details, her visits, and how many visits she has finished.
route('GET', '/api/app/nurse/visits', async ({ req }) => {
  const n = await nurseOnly(req);
  const t = now();
  const [[{ done }]] = await db().query('SELECT COUNT(*) AS done FROM shift_checks WHERE checked_out_by = ?', [n.id]);
  return { nurse: { id: n.id, name: n.name, phone: n.phone ?? '', email: n.email }, now: t, done, visits: await nurseVisits(n.id, t) };
}, { admin: false });

// One month of the nurse's visits (with check-in / check-out times) and leaves, for her Schedule and Attendance.
// ?month=YYYY-MM (default: this month).
route('GET', '/api/app/nurse/month', async ({ req, query }) => {
  const n = await nurseOnly(req);
  const t = now();
  const month = query.get('month') || t.date.slice(0, 7);
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw fail(400, 'month must be YYYY-MM.');
  return { now: t, ...await nurseMonth(n.id, month) };
}, { admin: false });

// Is the PIN the nurse typed right for her visit? If so the check-in or check-out is recorded.
// Body: { bookingId, date, pin, step: 'check-in' | 'check-out' }. Answers { ok: true, ... } or { ok: false, error }.
route('POST', '/api/app/nurse/check', async ({ req, body }) => {
  const n = await nurseOnly(req);
  return verifyPin({ ...(body ?? {}), nurseId: n.id }, now());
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
    if (e.status === 409) return { conflict: e.message, version: await appVersion(id), customer: await loadCustomer(id), shared: await sharedOut(id) };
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
      if (!draft.nursing || !d.addresses.some((a) => a.id === draft.nursing.addressId)) return { error: 'Choose the address where the nurse will come.' };
      if (!getNursingPackage(draft.nursing.packageId) || !shiftOption(draft.nursing.shiftType, draft.nursing.shiftId)) return { error: 'Choose a care package and a shift again.' };
      const req = nursingRequest(d, draft.nursing);
      if (!req.pkg || !req.dates.length) return { error: 'Choose the care dates again.' };
      const held = reserveNurse(d, draft.nurseId, req, ctx.nowMs);
      if (held.error) return held;
      return confirmNursingBooking(held.db, { ...draft, reservationId: held.reservation.id }, { ...ctx, method: m });
    }
    if (draft.kind === 'package') return confirmPackageBooking(d, draft, { ...ctx, method: m });
    const { cal: _clientCal, ...plain } = draft; // a Cal.com booking is only ever made here, never taken from the app
    const pro = await calEventOf(plain.proId);
    if (!pro) return confirmConsultBooking(d, plain, { ...ctx, method: m });
    // Expert with a Cal.com calendar: every rule is checked first. Only a booking that would be paid and
    // saved is made on Cal.com, so a refused or failed payment never takes the expert's time.
    const trial = confirmConsultBooking(d, { ...plain, cal: { uid: 'pending', date: plain.date, start: plain.time, end: plain.time } }, { ...ctx, method: m });
    if (trial.error) return trial;
    const cal = ctx.once.booked ??= await calBook(pro, d.customer.id, plain.date, plain.time, trial.db.sessions.at(-1).title);
    ctx.undo.push(() => calCancel(cal.uid, 'Booking not completed in the Cradlewell app'));
    return confirmConsultBooking(d, { ...plain, cal }, { ...ctx, method: m });
}

const ACTIONS = {
  // payKey: made by the app once per purchase. If the answer to the first try was lost and the family taps
  // Pay again, the booking that try made is returned instead of booking (and charging) a second time.
  async pay(d, args, ctx) {
    const key = typeof args.draft?.payKey === 'string' ? args.draft.payKey.slice(0, 60) : null;
    const done = key && d.bookings.find((b) => b.payKey === key);
    if (done) return { db: d, booking: done };
    const r = await payOnce(d, args, ctx);
    if (r.error || !key || !r.booking) return r;
    return { ...r, booking: { ...r.booking, payKey: key }, db: { ...r.db, bookings: r.db.bookings.map((b) => (b.id === r.booking.id ? { ...b, payKey: key } : b)) } };
  },
  replace: (d, { planId, data = {} }, ctx) => requestReplacement(d, planId, data, ctx.now),
  scheduleSession: (d, input = {}, ctx) => schedulePackageSession(d, input, ctx.now, d.externalExpertSlots, { byCustomer: true }),
  swapYoga: (d, { bookingId, optionId }, ctx) => swapYoga(d, bookingId, optionId, ctx.now, ctx.nowMs),
  scheduleYoga: (d, input = {}, ctx) => scheduleYogaClasses(d, input, ctx.now),
  async reschedule(d, { sessionId, date, time }, ctx) {
    const s = d.sessions.find((x) => x.id === sessionId);
    if (!s?.calUid) return rescheduleSession(d, sessionId, date, time, ctx.now, null);
    // Booked on Cal.com: the app's rules first (1 hour before, not finished, package end), then the move there.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !/^\d{2}:\d{2}$/.test(time ?? '')) return { error: 'Choose a date and time.' };
    const trial = rescheduleSession(d, sessionId, date, time, ctx.now, { uid: s.calUid, end: s.end, location: s.meetUrl });
    if (trial.error) return trial;
    const moved = ctx.once.moved ??= await calMove(s.calUid, date, time);
    ctx.undo.push(() => calMove(moved.uid, s.date, s.start).catch((e) => console.log('Cal.com move back failed:', e.message)));
    return rescheduleSession(d, sessionId, moved.date, moved.start, ctx.now, moved);
  },
  enquire: (d, data = {}, ctx) => ({ db: submitEnquiry(d, { ...data, customerId: d.customer.id }, ctx.now) }),
};
route('POST', '/api/app/act', async ({ req, body }) => {
  const id = String(body.customer ?? '');
  await ownOnly(req, id);
  const act = Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
  if (!act) throw fail(400, 'Unknown action.');
  const clock = testClock(body.clock);
  const shared = await sharedFor(id, addDays(clock.date, -1)); // also loads the team for the booking rules
  // Cal.com changes made by the action: kept across a database retry (once), undone if nothing is saved (undo).
  const calWork = { once: {}, undo: [] };
  const out = await tx(async (conn) => {
    const [[row]] = await conn.query('SELECT id FROM customers WHERE id = ? FOR UPDATE', [id]);
    if (!row) throw fail(404, 'Account not found. Please sign in again.');
    // Booking a nurse: lock her first, then read other families' shifts with her again. A locking read sees
    // what was saved meanwhile, so a booking that just took her (or her rest after a night) is not missed.
    const nurseId = body.action === 'pay' && body.args?.draft?.kind === 'nursing' ? String(body.args.draft.nurseId ?? '') : '';
    let others = shared.nurseShifts;
    if (nurseId) {
      await conn.query('SELECT id FROM professionals WHERE id = ? FOR UPDATE', [nurseId]);
      const [fresh] = await conn.query('SELECT nurse_id, date, start, end, shift_type FROM nurse_shifts WHERE nurse_id = ? AND customer_id <> ? AND date >= ? FOR SHARE', [nurseId, id, addDays(clock.date, -1)]);
      others = [...others.filter((x) => x.nurseId !== nurseId),
        ...fresh.map((r) => ({ nurseId: r.nurse_id, date: r.date, start: r.start, end: r.end, shiftType: r.shift_type, customerId: 'other', bookingId: 'other' }))];
    }
    const mine = await loadCustomer(id, conn);
    const d = { ...mine, nurseShifts: [...mine.nurseShifts, ...others], nurseLeaves: shared.nurseLeaves,
      externalExpertSlots: shared.externalExpertSlots, reservations: [], demoClock: clock };
    calWork.undo.length = 0;
    const r = await act(d, body.args ?? {}, { now: clock, nowMs: Date.now(), ...calWork });
    if (r.error) throw fail(409, r.error);
    await saveCustomer(conn, id, r.db);
    return r;
  }).catch((e) => {
    for (const undo of calWork.undo) undo(); // not saved: the expert's Cal.com calendar goes back as it was
    throw e;
  });
  const { db: _ignored, ...result } = out;
  return { result, version: await appVersion(id), customer: await loadCustomer(id), shared: await sharedOut(id) };
}, { admin: false });

// Test servers only (CRADLEWELL_MAIL_TEST=1): test set-up replaces a family's whole data (signed in as the care team).
// The dashboard never needs it, so a live server does not offer it.
if (process.env.CRADLEWELL_MAIL_TEST === '1') {
  route('PUT', '/api/admin/customers/:id/state', async ({ params, body }) => {
    if (body.db?.customer?.id !== params.id) throw fail(400, 'db.customer.id must match.');
    await tx(async (conn) => { await saveCustomer(conn, params.id, body.db); });
    return { ok: true, version: await currentVersion() };
  });
}

// ===== Customer accounts (sign up, sign in, Continue with Google) =============================
// A customer's data can only be read or changed with their own sign-in token (or by the care team
// signed in to the dashboard). Without a server the demo families still work in the app on their own.
async function ownOnly(req, id) {
  const claim = tokenClaim(bearer(req));
  if (id && claim?.id === id) {
    const [[row]] = await db().query('SELECT password_hash FROM customers WHERE id = ?', [id]);
    if (row && tokenValid(claim, row.password_hash)) return;
  }
  if (isAdmin(req)) return;
  throw fail(401, 'Please sign in again.');
}

const signedIn = (id, name, passwordHash = null) => ({ customerId: id, name, token: sessionToken(id, passwordHash) });
const slow = () => new Promise((r) => setTimeout(r, 400)); // a wrong password costs a moment

// Is this mobile number or email already used by someone?
async function taken(conn, { mobile, email }) {
  if (mobile) { const [[m]] = await conn.query('SELECT id FROM customers WHERE mobile = ? LIMIT 1', [mobile]); if (m) throw fail(409, 'This mobile number already has an account. Please sign in.'); }
  if (email) { const [[e]] = await conn.query('SELECT id FROM customers WHERE email = ? LIMIT 1', [email]); if (e) throw fail(409, 'This email already has an account. Please sign in.'); }
}

// Makes the customer row (with their empty app data) for a new account, inside a transaction.
async function createAccount(conn, who, extra) {
  await taken(conn, who);
  await conn.query(`INSERT IGNORE INTO meta (k, v) VALUES ('account-seq', 10000)`);
  await conn.query(`UPDATE meta SET v = LAST_INSERT_ID(v + 1) WHERE k = 'account-seq'`);
  const [[{ seq }]] = await conn.query('SELECT LAST_INSERT_ID() AS seq');
  const id = `CW-C-${seq}`;
  await saveCustomer(conn, id, newAccountData({ id, seq: Number(seq), ...who }, now().date));
  await conn.query('UPDATE customers SET password_hash = ?, google_sub = ? WHERE id = ?', [extra.passwordHash ?? null, extra.googleSub ?? null, id]);
  return id;
}

route('GET', '/api/app/auth/config', noDb(async () => ({ google: !!process.env.GOOGLE_CLIENT_ID || process.env.CRADLEWELL_GOOGLE_TEST === '1' })), { admin: false });

// Sign up, step 1. Body: { name, mobile, email, password }. Checks the details and emails a 6-digit code.
// Answers { sent: true, email }. Nothing is created until the code is confirmed.
route('POST', '/api/app/signup/start', async ({ req, body }) => {
  rateLimit(clientIp(req), 'code', 10, 3600e3, 'Too many codes asked from this device. Please try again in an hour.');
  const who = { name: cleanName(body.name), mobile: cleanMobile(body.mobile), email: cleanEmail(body.email) };
  const passwordHash = await hashPassword(checkNewPassword(body.password));
  await taken(db(), who);
  await sendCode(who.email, 'signup', { ...who, passwordHash });
  return { sent: true, email: who.email };
}, { admin: false });

// Sign up, step 2. Body: { email, code }. Right code: the account is made. Answers { customerId, name, token }.
route('POST', '/api/app/signup/verify', async ({ req, body }) => {
  rateLimit(clientIp(req), 'verify', 30, 15 * 60e3);
  const email = cleanEmail(body.email);
  const d = await useCode(email, 'signup', body.code);
  if (!d.passwordHash) throw fail(400, 'This code has expired. Please ask for a new one.');
  const who = { name: d.name, mobile: d.mobile, email: d.email };
  const id = await tx((conn) => createAccount(conn, who, { passwordHash: d.passwordHash }));
  return signedIn(id, who.name, d.passwordHash);
}, { admin: false });

// Forgot password, step 1. Body: { email }. Emails a code to an account's email.
route('POST', '/api/app/password/start', async ({ req, body }) => {
  rateLimit(clientIp(req), 'code', 10, 3600e3, 'Too many codes asked from this device. Please try again in an hour.');
  const email = cleanEmail(body.email);
  const [[row]] = await db().query('SELECT id FROM customers WHERE email = ? AND (password_hash IS NOT NULL OR google_sub IS NOT NULL) LIMIT 1', [email]);
  if (!row) throw fail(404, 'No Cradlewell account uses this email. Check it, or create an account.');
  await sendCode(email, 'reset');
  return { sent: true, email };
}, { admin: false });

// Forgot password, step 2. Body: { email, code }. Answers { resetToken } for step 3 (valid 15 minutes).
route('POST', '/api/app/password/verify', async ({ req, body }) => {
  rateLimit(clientIp(req), 'verify', 30, 15 * 60e3);
  const email = cleanEmail(body.email);
  await useCode(email, 'reset', body.code);
  const [[row]] = await db().query('SELECT id, password_hash FROM customers WHERE email = ? AND (password_hash IS NOT NULL OR google_sub IS NOT NULL) LIMIT 1', [email]);
  if (!row) throw fail(404, 'No Cradlewell account uses this email.');
  return { resetToken: resetTicket(row.id, row.password_hash) };
}, { admin: false });

// Forgot password, step 3. Body: { resetToken, password }. Sets the new password and signs in.
route('POST', '/api/app/password/reset', async ({ body }) => {
  const t = readResetTicket(body.resetToken);
  const [[row]] = t ? await db().query('SELECT id, name, mobile, email, password_hash FROM customers WHERE id = ?', [t.id]) : [[null]];
  if (!row || String(row.password_hash ?? '').slice(-12) !== t.pw) throw fail(401, 'This reset has expired. Please start again.');
  const passwordHash = await hashPassword(checkNewPassword(body.password));
  await db().query('UPDATE customers SET password_hash = ? WHERE id = ?', [passwordHash, row.id]);
  clearMisses(String(row.email ?? '').toLowerCase()); clearMisses(row.mobile ?? '');
  return signedIn(row.id, row.name, passwordHash); // older sign-ins (e.g. a lost phone) stop working
}, { admin: false });

// Test servers only (CRADLEWELL_MAIL_TEST=1): the last code "emailed", so tests can type it.
if (process.env.CRADLEWELL_MAIL_TEST === '1') {
  route('GET', '/api/app/test/code', noDb(async ({ query }) => ({ code: lastTestCode(query.get('email'), query.get('purpose')) })), { admin: false });
}

// Body: { login: email or mobile number, password }. Answers { customerId, name, token }.
route('POST', '/api/app/signin', async ({ req, body }) => {
  const login = String(body.login ?? '').trim().toLowerCase();
  if (!login || !body.password) throw fail(400, 'Enter your email or mobile number and your password.');
  if (login.length > 120 || String(body.password).length > 200) throw fail(400, 'Wrong email, mobile number or password.');
  const ip = clientIp(req);
  rateLimit(ip, 'signin', 30, 15 * 60e3);
  const key = login.includes('@') ? login : login.replace(/\D/g, '').slice(-10);
  if (tooManyTries(key, ip)) throw fail(429, 'Too many wrong tries. Please wait 15 minutes, or reset your password.');
  const [[row]] = await db().query(`SELECT id, name, password_hash FROM customers WHERE password_hash IS NOT NULL AND ${login.includes('@') ? 'email = ?' : 'mobile = ?'} LIMIT 1`, [key]);
  if (!row || !(await checkPassword(body.password, row.password_hash))) { missed(key, ip); await slow(); throw fail(401, 'Wrong email, mobile number or password.'); }
  clearMisses(key, ip);
  return signedIn(row.id, row.name, row.password_hash);
}, { admin: false });

// --- Continue with Google ---
// The app opens /api/app/google/start?nonce=<random>&from=web|app. Google sends the person back to /callback.
// Web: the browser comes back to the app with a ticket. Phone app: Google opens in the phone's sign-in browser
// (started by the app itself) and the ticket goes straight back into the app through its own link (exp:// or
// cradlewell://), never to a web page. The app then calls POST /api/app/google with the nonce only it knows.
const APP_LINK = /^(exp|exps|cradlewell):\/\/[\w.:@%/?=&+-]{1,300}$/;
const publicUrl = (req) => (process.env.PUBLIC_URL || `http://${req.headers.host}`).replace(/\/$/, '');
const redirect = (res, url) => { res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' }).end(); };
const page = (res, text) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cradlewell</title><body style="font-family:system-ui,sans-serif;text-align:center;padding:64px 24px;color:#252332"><h2>Cradlewell</h2><p style="font-size:17px">${text}</p></body>`);
};
// Google said who it is: hand the app a ticket.
function googleDone(res, req, g, from, nonce, ret) {
  const ticket = g ? googleTicket({ ...g, nonce }) : 'failed';
  if (from === 'app') {
    if (!APP_LINK.test(ret ?? '')) return page(res, 'Google sign-in did not work. Go back to the Cradlewell app and try again.');
    return redirect(res, `${ret}${ret.includes('?') ? '&' : '?'}ticket=${encodeURIComponent(ticket)}`);
  }
  return redirect(res, `${publicUrl(req)}/#/auth/google/${ticket}`);
}
const b64 = (x) => Buffer.from(x).toString('base64url');
const unb64 = (x) => { try { return Buffer.from(x ?? '', 'base64url').toString('utf8'); } catch { return ''; } };

route('GET', '/api/app/google/start', noDb(async ({ req, res, query }) => {
  const nonce = query.get('nonce') ?? ''; const from = query.get('from') === 'app' ? 'app' : 'web';
  const ret = from === 'app' ? query.get('ret') ?? '' : '';
  if (!/^[\w-]{16,64}$/.test(nonce)) throw fail(400, 'nonce is required.');
  if (from === 'app' && !APP_LINK.test(ret)) throw fail(400, 'Please update the Cradlewell app and try again.');
  // Test servers only (CRADLEWELL_GOOGLE_TEST=1): pretend Google answered for test_email / test_name.
  if (process.env.CRADLEWELL_GOOGLE_TEST === '1' && query.get('test_email')) {
    const email = query.get('test_email').toLowerCase();
    return googleDone(res, req, { sub: `test-${email}`, email, name: query.get('test_name') || 'Test User' }, from, nonce, ret);
  }
  if (!process.env.GOOGLE_CLIENT_ID) return page(res, 'Google sign-in is not set up yet. Please sign in with your email or mobile number.');
  redirect(res, `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: `${publicUrl(req)}/api/app/google/callback`,
    response_type: 'id_token', response_mode: 'form_post', scope: 'openid email profile', nonce, state: `${from}.${nonce}.${b64(ret)}`, prompt: 'select_account',
  })}`);
}), { admin: false });

route('POST', '/api/app/google/callback', noDb(async ({ req, res, body }) => {
  const [from, nonce, ret] = String(body.state ?? '').split('.');
  const g = body.id_token && nonce ? await verifyGoogleIdToken(body.id_token, nonce) : null;
  googleDone(res, req, g, from, nonce, unb64(ret));
}), { admin: false });

// "Use my current location" on the address forms: turns the phone's position into an address.
// Uses OpenStreetMap's free lookup (at most about 1 request a second; for a big launch use a paid
// one such as Google Geocoding). Answers { street, area, pincode, text }. Signed-in families only, and at most
// 30 lookups a minute from one place, so nobody can use the server to get it blocked by OpenStreetMap.
const placeCache = new Map();
// The exact locality (e.g. "Electronics City Phase 1"), the street and the pincode from the map's answer.
const placeParts = (a) => {
  const area = a.suburb || a.neighbourhood || a.quarter || a.city_district || a.village || a.town || '';
  return {
    street: [a.house_number, a.road, a.neighbourhood !== area && a.neighbourhood].filter(Boolean).join(', '),
    area,
    pincode: /^\d{6}$/.test(a.postcode ?? '') ? a.postcode : '',
  };
};
route('GET', '/api/app/geocode', async ({ req, query }) => {
  rateLimit(clientIp(req), 'geocode', 30, 60e3);
  await ownOnly(req, tokenClaim(bearer(req))?.id);
  const lat = Number(query.get('lat')), lng = Number(query.get('lng'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw fail(400, 'That location is not valid.');
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (placeCache.has(key)) return placeCache.get(key);
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Cradlewell app', 'Accept-Language': 'en' }, signal: AbortSignal.timeout(8000) }).catch(() => null);
  const data = r?.ok ? await r.json().catch(() => null) : null;
  if (!data?.address) throw fail(502, 'Could not find the address for your location. Please type it in.');
  const a = data.address;
  const out = { ...placeParts(a), text: data.display_name ?? '' };
  if (placeCache.size > 500) placeCache.clear();
  placeCache.set(key, out);
  return out;
}, { admin: false });


// Body: { ticket, nonce, mobile? }. A known Google account (or the same email) signs in straight away.
// Someone new: answers { needsMobile, name, email } first; sent again with their mobile, the account is made.
route('POST', '/api/app/google', async ({ req, body }) => {
  rateLimit(clientIp(req), 'google', 30, 15 * 60e3);
  const g = readTicket(body.ticket);
  if (!g || g.nonce !== body.nonce) throw fail(401, 'Google sign-in expired. Please try again.');
  const [[known]] = await db().query('SELECT id, name, google_sub, password_hash FROM customers WHERE google_sub = ? OR (email = ? AND password_hash IS NOT NULL) ORDER BY google_sub IS NULL LIMIT 1', [g.sub, g.email]);
  if (known) {
    if (!known.google_sub) await db().query('UPDATE customers SET google_sub = ? WHERE id = ?', [g.sub, known.id]);
    return signedIn(known.id, known.name, known.password_hash);
  }
  if (!body.mobile) return { needsMobile: true, name: g.name, email: g.email };
  const who = { name: cleanName(g.name), mobile: cleanMobile(body.mobile), email: g.email };
  const id = await tx((conn) => createAccount(conn, who, { googleSub: g.sub }));
  return signedIn(id, who.name);
}, { admin: false });

// ===== Cal.com (experts with a Cal.com link) ===================================================
// The app shows the expert's real Cal.com free times and books inside the app: the server books on
// Cal.com with the signed-in customer's own name, email and phone (from the database, never typed
// again). Cal.com then emails the confirmation to the customer and the expert. No API key is needed:
// these Cal.com endpoints are public for public event types.
const CAL_API = 'https://api.cal.com/v2';
const IST = 'Asia/Kolkata';

// The expert's Cal.com event, or null when they use the app's own calendar.
async function calEventOf(proId) {
  const [[r]] = await db().query('SELECT id, name, cal_url FROM professionals WHERE id = ?', [String(proId ?? '')]);
  const m = r?.cal_url && /^https:\/\/(?:app\.)?cal\.com\/([^/?#]+)\/([^/?#]+)/i.exec(r.cal_url);
  return m ? { id: r.id, name: r.name, username: m[1], slug: m[2] } : null;
}
async function calExpert(proId) {
  const pro = await calEventOf(proId);
  if (!pro) throw fail(400, 'This expert has no Cal.com booking link.');
  return pro;
}

// Test servers only (CRADLEWELL_MAIL_TEST=1): CRADLEWELL_CAL_TEST_URL points Cal.com calls at a local stand-in.
const calApi = () => (process.env.CRADLEWELL_MAIL_TEST === '1' && process.env.CRADLEWELL_CAL_TEST_URL) || CAL_API;
async function calFetch(path, { method = 'GET', body, version } = {}) {
  let r;
  try {
    r = await fetch(`${calApi()}${path}`, { method, headers: { 'cal-api-version': version, 'Content-Type': 'application/json' },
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
async function calAttendee(customerId) {
  const [[row]] = await db().query('SELECT state FROM customers WHERE id = ?', [customerId]);
  const state = typeof row?.state === 'string' ? JSON.parse(row.state) : row?.state;
  const me = state?.customer;
  if (!me?.name) throw fail(400, 'Customer not found.');
  const email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(me.email ?? '') && !/@example\.(com|org)$/i.test(me.email) ? me.email : null;
  const digits = String(me.mobile ?? '').replace(/\D/g, '');
  const phone = digits.length === 10 ? `+91${digits}` : digits.length === 12 && digits.startsWith('91') ? `+${digits}` : null;
  if (!email && !phone) throw fail(400, 'Add your email or mobile number in Profile before booking.');
  return { name: me.name, timeZone: IST, language: 'en', ...(email && { email }), ...(phone && { phoneNumber: phone }) };
}

function calCancel(uid, reason) {
  calFetch(`/bookings/${encodeURIComponent(uid)}/cancel`, { method: 'POST', version: '2026-02-25', body: { cancellationReason: reason } })
    .catch((e) => console.log('Cal.com cancel failed:', e.message));
}

const calBookingOut = (b) => {
  const s = istParts(b.start); const e = istParts(b.end);
  return { uid: b.uid, date: s.date, start: s.time, end: e.time, status: b.status, location: typeof b.location === 'string' ? b.location : null };
};

// Books the expert's Cal.com time for a family. Called only from the pay action, after every rule passed,
// so nothing unpaid is ever on the expert's calendar. Cal.com emails the customer and the expert.
async function calBook(pro, customerId, date, time, title) {
  const b = await calFetch('/bookings', { method: 'POST', version: '2026-02-25', body: {
    eventTypeSlug: pro.slug, username: pro.username, start: istToUtc(date, time),
    attendee: await calAttendee(customerId),
    metadata: { cradlewellCustomer: customerId, service: String(title).slice(0, 200) },
  } });
  return calBookingOut(Array.isArray(b) ? b[0] : b);
}

// Moves a Cal.com booking. Called only from the reschedule action, after the app's rules passed.
async function calMove(uid, date, time) {
  return calBookingOut(await calFetch(`/bookings/${encodeURIComponent(uid)}/reschedule`, { method: 'POST', version: '2026-02-25',
    body: { start: istToUtc(date, time), reschedulingReason: 'Rescheduled in the Cradlewell app' } }));
}

// Signed-in families only, and at most 60 a minute from one place, so nobody can get the server blocked by Cal.com.
route('GET', '/api/app/cal/slots', async ({ req, query }) => {
  rateLimit(clientIp(req), 'cal', 60, 60e3);
  await ownOnly(req, tokenClaim(bearer(req))?.id);
  const pro = await calExpert(query.get('pro'));
  const start = query.get('start'); const end = query.get('end');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(end ?? '')) throw fail(400, 'start and end dates are required.');
  const qs = new URLSearchParams({ eventTypeSlug: pro.slug, username: pro.username, start, end, timeZone: IST });
  const data = await calFetch(`/slots?${qs}`, { version: '2024-09-04' });
  const slots = {};
  for (const list of Object.values(data ?? {})) for (const x of list) { const p = istParts(x.start); (slots[p.date] ??= []).push(p.time); }
  return { slots };
}, { admin: false });

// ===== Admin: login ============================================================================
route('POST', '/api/admin/login', noDb(async ({ req, body, res }) => {
  rateLimit(clientIp(req), 'admin', 10, 15 * 60e3, 'Too many sign-in tries. Please wait 15 minutes.');
  const emailOk = timingSafeEqual(digest(String(body.email ?? '').trim().toLowerCase()), digest((process.env.ADMIN_EMAIL ?? '').toLowerCase()));
  const passOk = timingSafeEqual(digest(body.password ?? ''), digest(process.env.ADMIN_PASSWORD));
  if (!process.env.ADMIN_EMAIL || !emailOk || !passOk) { await new Promise((r) => setTimeout(r, 400)); throw fail(401, 'Wrong email or password.'); }
  const token = randomBytes(24).toString('base64url');
  sessions.set(token, Date.now() + SESSION_HOURS * 3600e3);
  res.setHeader('Set-Cookie', `cw_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}`);
  return { ok: true };
}), { admin: false });

route('POST', '/api/admin/logout', noDb(async ({ req, res }) => {
  sessions.delete(cookieToken(req));
  res.setHeader('Set-Cookie', 'cw_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  return { ok: true };
}), { admin: false });

route('GET', '/api/admin/me', noDb(async ({ req }) => ({ signedIn: isAdmin(req), now: now() })), { admin: false });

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
  return { pros, customers, proName, serviceName };
}

const sessionEnded = (s, t) => shiftEndAbs(s.date, s.start, s.end) <= absMin(t.date, t.time);

const candidateOut = (x) => ({ id: x.nurse.id, name: x.nurse.name, photo: x.nurse.photo, experience: x.nurse.experience,
  available: x.available, freeDates: x.freeDates, why: x.why });

async function coverItems(L) {
  const t = now();
  const shifts = await allShifts();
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
// If nobody picks a backup within AUTO_COVER_MINUTES (default 5) of a nurse being marked away, the
// server assigns the best free nurse itself. If no nurse is free, the nurse who is away and the
// care team get a message (once per uncovered day); it keeps trying in case a nurse becomes free.
const AUTO_COVER_SEC = Number(process.env.AUTO_COVER_MINUTES ?? 5) * 60;
const leaveAges = async () => Object.fromEntries((await db().query('SELECT id, TIMESTAMPDIFF(SECOND, created_at, NOW()) AS age FROM leaves'))[0].map((r) => [r.id, r.age]));
// Seconds since the newest absence/leave behind this need was recorded.
const groupAge = (g, leaves, age) => Math.min(...leaves.filter((l) => l.nurseId === g.nurseId && g.dates.some((d) => d >= l.from && d <= l.to)).map((l) => age[l.id] ?? 0));

// Covers the given needs with the best free nurses; returns what was done and what nobody could take.
async function autoCoverGroups(groups) {
  const L = await lookups();
  const results = [];
  for (const g of groups) {
    const shifts = await allShifts();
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
  setInterval(nurseAlertTick, Number(process.env.NURSE_ALERT_TICK_MS ?? 60000)).unref();
}

// Nurse app notifications (new visits, check-in and check-out reminders), once a minute: see nurse-push.mjs.
let alerting = false;
async function nurseAlertTick() {
  if (alerting) return;
  alerting = true;
  try { await connect(); await nurseAlertPass(now()); } catch (e) { if (db()) console.log('Nurse notifications failed:', e.message); } finally { alerting = false; }
}

// ===== Admin: overview ===========================================================================
route('GET', '/api/admin/overview', async () => {
  const t = now();
  const L = await lookups();
  const [sess] = await db().query(`SELECT * FROM sessions WHERE date = ? AND status <> 'cancelled' AND mode = 'online' ORDER BY start`, [t.date]);
  const shifts = await allShifts();
  const leaves = await loadLeaves();
  const [bookings] = await db().query('SELECT * FROM bookings');
  const [payments] = await db().query('SELECT * FROM payments');
  const [requests] = await db().query(`SELECT * FROM replacement_requests WHERE status = 'received' ORDER BY created_at`);
  const [enquiries] = await db().query(`SELECT * FROM enquiries WHERE status = 'received' ORDER BY created_at`);
  const [moved] = await db().query(`SELECT * FROM sessions WHERE JSON_EXTRACT(data, '$.rescheduledFrom') IS NOT NULL AND date >= ? ORDER BY date, start`, [t.date]);

  // Night shifts that started yesterday are still running this morning.
  const homeToday = shifts.filter((s) => s.date === t.date || (s.date === addDays(t.date, -1) && toMin(s.end) <= toMin(s.start) && toMin(t.time) < toMin(s.end)));

  // Nursing plans (first booking + extensions) that end within 3 days.
  const roots = bookings.filter((b) => b.type === 'nursing' && !b.extends_booking_id && b.status !== 'cancelled');
  const endingSoon = roots.map((b) => {
    const group = bookings.filter((x) => (x.id === b.id || x.extends_booking_id === b.id) && x.status !== 'cancelled');
    const end = group.map((x) => x.end_date).sort().at(-1);
    return { bookingId: b.id, customer: L.customers[b.customer_id]?.name, customerId: b.customer_id, nurse: L.proName(b.pro_id), end };
  }).filter((p) => p.end >= t.date && p.end <= addDays(t.date, 3)).sort((a, b) => a.end.localeCompare(b.end));

  const paid = payments.filter((p) => p.status === 'paid');
  const month = t.date.slice(0, 7);
  const lastMonth = addDays(`${month}-01`, -1).slice(0, 7);
  const days = Array.from({ length: 14 }, (_, i) => addDays(t.date, i - 13));
  const revenueByService = {};
  for (const p of paid.filter((x) => x.date.startsWith(month))) {
    const b = bookings.find((x) => x.id === p.booking_id);
    const name = b ? L.serviceName(b.service_id) : 'Other';
    revenueByService[name] = (revenueByService[name] ?? 0) + p.amount;
  }
  const cover = await coverItems(L);
  const toSchedule = await packagesToSchedule(L, bookings);
  const sum = (l) => l.reduce((a, x) => a + x.amount, 0);
  const refunds = payments.filter((p) => p.status === 'refunded' && p.date.startsWith(month));
  const activePlans = roots.filter((b) => bookings.some((x) => (x.id === b.id || x.extends_booking_id === b.id) && x.end_date >= t.date)).length;

  // App downloads: phones (and browsers) that opened the app.
  const [installs] = await db().query('SELECT platform, first_seen FROM app_installs');
  const phones = installs.filter((x) => x.platform !== 'web');

  return {
    now: t,
    kpis: {
      sessionsToday: sess.length,
      nursesOnDuty: new Set(homeToday.map((s) => s.nurseId)).size,
      activePlans,
      collectedToday: sum(paid.filter((x) => x.date === t.date)),
      paymentsToday: paid.filter((x) => x.date === t.date).length,
      actions: cover.length + requests.length + enquiries.length + toSchedule.length,
    },
    money: {
      month, lastMonth,
      collectedMonth: sum(paid.filter((x) => x.date.startsWith(month))),
      collectedLastMonth: sum(paid.filter((x) => x.date.startsWith(lastMonth))),
      refundsMonth: sum(refunds), refunds: refunds.length,
      refundedTo: [...new Set(refunds.map((r) => L.customers[r.customer_id]?.name ?? r.customer_id))],
    },
    downloads: {
      total: phones.length, thisMonth: phones.filter((x) => x.first_seen.startsWith(month)).length,
      android: phones.filter((x) => x.platform === 'android').length, ios: phones.filter((x) => x.platform === 'ios').length,
      web: installs.length - phones.length,
    },
    checkins: await todaysCheckins(L, homeToday, leaves, t),
    packages: await packagesSold(bookings, month, toSchedule, activePlans),
    actions: {
      cover,
      replacements: requests.map((r) => ({ id: r.id, bookingId: r.booking_id, customer: L.customers[r.customer_id]?.name, nurse: L.proName(r.nurse_id), reason: r.reason, details: r.details, when: r.when_type, from: r.from_date, createdAt: r.created_at })),
      enquiries: enquiries.map((e) => ({ id: e.id, customer: L.customers[e.customer_id]?.name ?? e.customer_id, phone: L.customers[e.customer_id]?.mobile, createdAt: e.created_at, ...e.data })),
      reschedules: moved.map((s) => ({ id: s.id, title: s.title, pro: L.proName(s.pro_id), customer: L.customers[s.customer_id]?.name, date: s.date, start: s.start, from: s.data.rescheduledFrom })),
      endingSoon,
      packages: toSchedule,
    },
    charts: {
      bookingsByDay: days.map((d) => ({ date: d, consult: bookings.filter((b) => b.created_at === d && b.type === 'consult').length, nursing: bookings.filter((b) => b.created_at === d && b.type === 'nursing' && !b.extends_booking_id).length })),
      revenueByService: Object.entries(revenueByService).map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
    },
  };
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
      bookingId: s.bookingId, date: s.date, start: s.start, end: s.end, status,
      nurse: L.proName(s.nurseId), nursePhone: nurse?.phone ?? '', customer: L.customers[s.customerId]?.name ?? s.customerId, area: L.customers[s.customerId]?.area ?? '',
      inAt: c?.checked_in_at?.slice(11, 16) ?? null, outAt: c?.checked_out_at?.slice(11, 16) ?? null,
      lateMin: status === 'late' ? nowAbs - startAbs : 0,
      pinOpens: fromMin(((toMin(status === 'in' ? s.end : s.start) - PIN_OPENS_BEFORE_MIN) % 1440 + 1440) % 1440),
    };
  }).sort((a, b) => ['late', 'cover', 'in', 'later', 'out'].indexOf(a.status) - ['late', 'cover', 'in', 'later', 'out'].indexOf(b.status) || a.start.localeCompare(b.start));
}

// Packages sold this month: pregnancy (by month), nursing care (by package, plus extensions), expert session packages.
async function packagesSold(bookings, month, toSchedule, activePlans) {
  const sold = bookings.filter((b) => b.created_at.startsWith(month) && b.status !== 'cancelled');
  const total = (l) => ({ count: l.length, amount: l.reduce((a, b) => a + b.amount, 0) });
  const pkgOf = (b) => b.data?.packageId;

  const preg = sold.filter((b) => b.type === 'package');
  const pregnancy = {
    ...total(preg), toSchedule: toSchedule.reduce((a, x) => a + x.left, 0),
    rows: packageData.pregnancy.filter((p) => p.enabled).map((p) => ({ label: p.label ?? `Month ${p.months[0]}`, count: preg.filter((b) => pkgOf(b) === p.id).length })),
  };

  const care = sold.filter((b) => b.type === 'nursing');
  const nursing = {
    ...total(care), activePlans,
    rows: [...packageData.nursing.filter((p) => p.enabled && !p.extension).map((p) => ({ label: p.name, count: care.filter((b) => !b.extends_booking_id && pkgOf(b) === p.id).length })),
      { label: 'Care extensions', count: care.filter((b) => b.extends_booking_id).length }],
  };

  // Consultation options with more than one session, e.g. "Postnatal Yoga · 4 sessions".
  const multi = sold.filter((b) => b.type === 'consult' && (b.data?.sessionsTotal ?? 1) > 1);
  const allMulti = bookings.filter((b) => b.type === 'consult' && b.status !== 'cancelled' && (b.data?.sessionsTotal ?? 1) > 1);
  let left = 0;
  if (allMulti.length) {
    const [sess] = await db().query(`SELECT booking_id, COUNT(*) AS n FROM sessions WHERE status <> 'cancelled' AND booking_id IN (?) GROUP BY booking_id`, [allMulti.map((b) => b.id)]);
    left = allMulti.reduce((a, b) => a + Math.max(0, b.data.sessionsTotal - (sess.find((x) => x.booking_id === b.id)?.n ?? 0)), 0);
  }
  const expertRows = Object.entries(packageData.consultation).flatMap(([serviceId, opts]) => opts.filter((o) => o.sessions > 1).map((o) => ({
    label: `${(services.find((x) => x.id === serviceId)?.name ?? serviceId).replace(/ Consultation$/, '')} · ${o.sessions} sessions`,
    count: multi.filter((b) => b.service_id === serviceId && b.data?.optionId === o.id).length,
  })));
  // Packages no longer on sale (or renamed) still count: shown as "Other".
  const withOther = (x) => { const rest = x.count - x.rows.reduce((n, r) => n + r.count, 0); return rest > 0 ? { ...x, rows: [...x.rows, { label: 'Other', count: rest }] } : x; };
  return { pregnancy: withOther(pregnancy), nursing: withOther(nursing), expert: withOther({ ...total(multi), toSchedule: left, rows: expertRows }) };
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
  return rows.map((r) => ({ proId, date: r.date, time: r.start, duration: toMin(r.end) - toMin(r.start) }));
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
  const ctx = { now: now(), sessions: data.sessions, external: await othersBusy(pro.id, b.customer_id) };
  return { slots: daySlots(pro, date, sessionMinutes(serviceId), ctx) };
});

route('POST', '/api/admin/packages/:id/sessions', async ({ params, body }) => {
  await loadPros(); // the shared booking rules see the current team
  const b = await loadPackage(params.id);
  const external = body.proId ? await othersBusy(String(body.proId), b.customer_id) : [];
  const out = await changeCustomer(b.customer_id, (data) => schedulePackageSession(data, {
    bookingId: b.id, serviceId: String(body.serviceId ?? ''), proId: String(body.proId ?? ''), date: String(body.date ?? ''), start: String(body.start ?? ''),
  }, now(), external));
  return { ok: true, session: out.session };
});

// ===== Admin: bookings and payments ===============================================================
route('GET', '/api/admin/bookings', async () => {
  const L = await lookups();
  const [rows] = await db().query('SELECT * FROM bookings ORDER BY created_at DESC, id DESC');
  const [sess] = await db().query('SELECT booking_id, date, start, status FROM sessions ORDER BY date, start');
  const t = now();
  return rows.map((b) => {
    const s = sess.filter((x) => x.booking_id === b.id && x.status !== 'cancelled');
    const next = s.find((x) => x.date > t.date || (x.date === t.date && x.start >= t.time));
    return { id: b.id, type: b.type, service: b.type === 'package' ? b.option_label : L.serviceName(b.service_id), option: b.option_label, customer: L.customers[b.customer_id]?.name ?? b.customer_id,
      customerId: b.customer_id, pro: L.proName(b.pro_id), proId: b.pro_id, amount: b.amount, status: b.status, paymentStatus: b.payment_status,
      start: b.start_date ?? s[0]?.date, end: b.end_date ?? s.at(-1)?.date, next: next ? `${next.date} ${next.start}` : null,
      sessions: s.length, extendsBookingId: b.extends_booking_id, createdAt: b.created_at, shiftType: b.shift_type };
  });
});

// Family accounts, for the Families page: who they are, what they booked, and whether they asked to be deleted.
route('GET', '/api/admin/customers', async () => {
  const t = now();
  const [rows] = await db().query(`SELECT c.id, c.name, c.mobile, c.email, c.area, c.password_hash IS NOT NULL OR c.google_sub IS NOT NULL AS signedUp,
      (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = c.id) AS bookings,
      (SELECT COUNT(*) FROM nurse_shifts s WHERE s.customer_id = c.id AND s.date >= ?) AS visitsLeft,
      (SELECT COUNT(*) FROM sessions s WHERE s.customer_id = c.id AND s.status = 'confirmed' AND s.date >= ?) AS sessionsLeft,
      (SELECT COUNT(*) FROM enquiries e WHERE e.customer_id = c.id AND e.status = 'received' AND JSON_UNQUOTE(JSON_EXTRACT(e.data, '$.type')) = 'delete-account') > 0 AS deleteAsked
    FROM customers c ORDER BY c.id`, [t.date, t.date]);
  return rows.map((r) => ({ ...r, signedUp: !!r.signedUp, deleteAsked: !!r.deleteAsked, bookings: Number(r.bookings), visitsLeft: Number(r.visitsLeft), sessionsLeft: Number(r.sessionsLeft) }));
});

// Deletes a family's account and everything linked to it, permanently: profile, sign-in, bookings, sessions,
// payments, nurse shifts and visit check-ins, requests, messages and app installs. Their nurse days become free.
// Upcoming Cal.com sessions are cancelled there too, so the expert's calendar is cleared. Cannot be undone.
route('DELETE', '/api/admin/customers/:id', async ({ params }) => {
  const id = params.id;
  const [[c]] = await db().query('SELECT id, email FROM customers WHERE id = ?', [id]);
  if (!c) throw fail(404, 'Account not found.');
  const t = now();
  const [cal] = await db().query(`SELECT JSON_UNQUOTE(JSON_EXTRACT(data, '$.calUid')) AS uid FROM sessions
    WHERE customer_id = ? AND status = 'confirmed' AND date >= ? AND JSON_EXTRACT(data, '$.calUid') IS NOT NULL`, [id, t.date]);
  await tx(async (conn) => {
    const [bk] = await conn.query('SELECT id FROM bookings WHERE customer_id = ?', [id]);
    const ids = bk.map((b) => b.id);
    if (ids.length) {
      for (const table of ['shift_checks', 'cover_alerts']) await conn.query(`DELETE FROM ${table} WHERE booking_id IN (?)`, [ids]);
      await conn.query('DELETE FROM messages WHERE booking_id IN (?)', [ids]);
    }
    await conn.query("DELETE FROM messages WHERE recipient_kind = 'family' AND recipient_id = ?", [id]);
    for (const table of ['nurse_shifts', 'sessions', 'payments', 'replacement_requests', 'enquiries', 'bookings']) {
      await conn.query(`DELETE FROM ${table} WHERE customer_id = ?`, [id]);
    }
    await conn.query('UPDATE app_installs SET customer_id = NULL WHERE customer_id = ?', [id]); // the install count stays, not who it was
    if (c.email) await conn.query('DELETE FROM email_codes WHERE email = ?', [c.email]);
    await conn.query('DELETE FROM customers WHERE id = ?', [id]);
    await bumpVersion(conn);
  });
  for (const s of cal) if (s.uid && s.uid !== 'null') calCancel(s.uid, 'The family account was deleted');
  return { ok: true };
});

// Nurse app page: each active nurse's nurse-app sign-in (approved / waiting for approval / not signed in yet), phones saved for
// notifications, today's visits with check-in and check-out times, and recent sign-ins that matched no nurse.
route('GET', '/api/admin/nurse-app', async () => {
  const t = now();
  const [nurses] = await db().query(`SELECT p.id, p.name, p.phone, p.email, l.state, l.linked_at,
      (SELECT COUNT(*) FROM nurse_devices d WHERE d.nurse_id = p.id) AS phones
    FROM professionals p LEFT JOIN nurse_app_links l ON l.nurse_id = p.id
    WHERE p.kind = 'nurse' AND p.active = 1 ORDER BY p.name`);
  // Today's visits, and yesterday's night shifts not yet checked out.
  const [visits] = await db().query(`SELECT s.nurse_id, s.booking_id, s.date, s.start, s.end, s.original_nurse_id, cu.name AS family,
      c.checked_in_at, c.checked_out_at
    FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date
    LEFT JOIN customers cu ON cu.id = s.customer_id
    WHERE s.date = ? OR (s.date = ? AND c.checked_in_at IS NOT NULL AND c.checked_out_at IS NULL)
    ORDER BY s.date, s.start`, [t.date, addDays(t.date, -1)]);
  const [unmatched] = await db().query('SELECT name, email, phone, tried_at FROM nurse_app_unmatched ORDER BY tried_at DESC LIMIT 50');
  return {
    now: t,
    nurses: nurses.map((n) => ({ id: n.id, name: n.name, phone: n.phone ?? '', email: n.email ?? '', state: n.state ?? 'none',
      linkedAt: n.linked_at ?? null, phones: Number(n.phones) })),
    visits: visits.map((v) => ({ nurseId: v.nurse_id, bookingId: v.booking_id, date: v.date, start: v.start, end: v.end,
      backup: !!v.original_nurse_id, family: v.family ?? 'Family',
      checkedInAt: v.checked_in_at ?? null, checkedOutAt: v.checked_out_at ?? null })),
    unmatched: unmatched.map((u) => ({ name: u.name ?? '', email: u.email ?? '', phone: u.phone ?? '', triedAt: u.tried_at })),
  };
});

route('GET', '/api/admin/payments', async () => {
  const L = await lookups();
  const [rows] = await db().query('SELECT p.*, b.service_id, b.type FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id ORDER BY p.date DESC, p.id DESC');
  return rows.map((p) => ({ id: p.id, bookingId: p.booking_id, customer: L.customers[p.customer_id]?.name ?? p.customer_id, service: L.serviceName(p.service_id),
    amount: p.amount, method: p.method, status: p.status, date: p.date, invoiceNo: p.invoice_no }));
});

// ===== Admin: nurses and experts =================================================================
// A fingerprint of everything the edit form saves. The form sends back the one it opened with, so a save made from an
// older copy (another tab, another person) is refused instead of undoing the newer change.
const proKey = (p) => createHash('sha256').update(JSON.stringify(proToRow(p))).digest('base64url').slice(0, 16);

route('GET', '/api/admin/pros', async () => {
  const pros = (await loadPros()).map((p) => ({ ...p, key: proKey(p) }));
  const [leaves] = await db().query('SELECT * FROM leaves ORDER BY from_date');
  return { pros, leaves: leaves.map((l) => ({ id: l.id, proId: l.pro_id, from: l.from_date, to: l.to_date, reason: l.reason, kind: l.kind })), services, now: now() };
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
    sortOrder: existing?.sortOrder, sample: existing?.sample ?? false,
  };
  if (!p.designation) throw fail(400, 'Designation is required.');
  // Phone and email are required: the care team calls and messages nurses and experts (not shown to families).
  if (!/^(\+?91)?[6-9]\d{9}$/.test(p.phone.replace(/[\s-]/g, ''))) throw fail(400, 'Enter a valid 10-digit mobile number.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) throw fail(400, 'Enter a valid email address.');
  if (p.photo && !/^assets\/[\w./-]+\.(jpe?g|png|webp)$/i.test(p.photo)) throw fail(400, 'Upload the photo again.');
  if (p.calUrl && !/^https:\/\/(app\.)?cal\.com\/\S+$/i.test(p.calUrl)) throw fail(400, 'Cal.com link must look like https://cal.com/name/30min');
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
  }
  return p;
}
// A nurse is recognised in the app by her email and mobile number, so no two nurses may share either:
// the second one could never sign in as herself.
function contactFree(p, pros) {
  if (p.role !== 'nurse') return;
  const other = pros.filter((x) => x.role === 'nurse' && x.id !== p.id);
  const sameEmail = other.find((x) => String(x.email ?? '').trim().toLowerCase() === p.email.toLowerCase());
  if (sameEmail) throw fail(409, `${sameEmail.name} already uses this email. Each nurse needs her own email to sign in to the app.`);
  const sameMobile = other.find((x) => mobile10(x.phone) && mobile10(x.phone) === mobile10(p.phone));
  if (sameMobile) throw fail(409, `${sameMobile.name} already uses this mobile number. Each nurse needs her own number to sign in to the app.`);
}

route('POST', '/api/admin/pros', async ({ body }) => {
  const p = cleanPro(body);
  contactFree(p, await loadPros());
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
  await loadPros();
  return { id: p.id };
});

route('PUT', '/api/admin/pros/:id', async ({ params, body }) => {
  const pros = await loadPros();
  const existing = pros.find((x) => x.id === params.id);
  if (!existing) throw fail(404, 'Not found.');
  if (body.key !== proKey(existing)) throw fail(409, `${existing.name}'s profile was changed by someone else since you opened it. Close it, open it again and redo your change.`);
  const p = cleanPro(body, existing);
  contactFree(p, pros);
  await stillCovered(p);
  const row = proToRow(p);
  delete row.id;
  await db().query(`UPDATE professionals SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(row), params.id]);
  await bumpVersion();
  if (existing.photo !== p.photo) await removeUpload(existing.photo); // the old photo is no longer used
  await loadPros();
  return { id: params.id };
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

route('DELETE', '/api/admin/leaves/:id', async ({ params }) => {
  await db().query('DELETE FROM leaves WHERE id = ?', [params.id]);
  await bumpVersion();
  return { ok: true };
});

// Deletes a photo uploaded from the dashboard (never the app's own photos in assets/).
const removeUpload = async (photo) => {
  if (/^assets\/uploads\/pro-[a-f0-9]+\.(jpg|png|webp)$/.test(photo ?? '')) await unlink(photo).catch(() => {});
};

// Profile photo: JPEG/PNG/WebP sent as a data URL, saved under assets/uploads.
route('POST', '/api/admin/upload', noDb(async ({ body }) => {
  const m = String(body.dataUrl ?? '').match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw fail(400, 'Choose a JPG, PNG or WebP photo.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 5 * 1024 * 1024) throw fail(400, 'Photo must be under 5 MB.');
  const magic = { jpeg: [0xff, 0xd8], png: [0x89, 0x50], webp: [0x52, 0x49] }[m[1]];
  if (buf[0] !== magic[0] || buf[1] !== magic[1]) throw fail(400, 'That file is not a valid image.');
  await mkdir('assets/uploads', { recursive: true });
  const path = `assets/uploads/pro-${randomBytes(6).toString('hex')}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
  await writeFile(path, buf);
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
  const shifts = await allShifts();
  const leaves = await loadLeaves();
  const nurses = L.pros.filter((p) => p.role === 'nurse');
  return {
    now: t, dates,
    rows: nurses.map((n) => ({
      nurse: { id: n.id, name: n.name, photo: n.photo, active: n.active, shiftTypes: n.shiftTypes, weeklyOff: n.weeklyOff },
      cells: dates.map((d) => {
        const s = shifts.find((x) => x.nurseId === n.id && x.date === d);
        const leave = leaves.find((l) => l.nurseId === n.id && d >= l.from && d <= l.to);
        if (s && leave) return { status: 'needs_cover', customer: L.customers[s.customerId]?.name, bookingId: s.bookingId, shiftType: s.shiftType, reason: leave.reason };
        if (s) return { status: s.coverReason ? 'cover' : 'booked', customer: L.customers[s.customerId]?.name, area: L.customers[s.customerId]?.area,
          bookingId: s.bookingId, shiftType: s.shiftType, start: s.start, end: s.end, coverFor: s.originalNurseId ? L.proName(s.originalNurseId) : null };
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
  const dates = datesBetween(from, addDays(from, Math.min(14, Number(query.get('days')) || 7) - 1));
  const L = await lookups();
  const [sess] = await db().query(`SELECT * FROM sessions WHERE mode = 'online' AND status <> 'cancelled' AND date BETWEEN ? AND ?`, [dates[0], dates.at(-1)]);
  const experts = L.pros.filter((p) => p.role !== 'nurse');
  return {
    now: t, dates,
    rows: experts.map((e) => ({
      expert: { id: e.id, name: e.name, photo: e.photo, designation: e.designation, calUrl: e.calUrl, active: e.active },
      days: dates.map((d) => {
        const leave = (e.leave ?? []).find((l) => d >= l.from && d <= l.to);
        if (leave) return { status: 'leave', reason: leave.reason };
        if (!e.schedule.workDays.includes(dow(d))) return { status: 'off' };
        const mine = sess.filter((s) => s.pro_id === e.id && s.date === d);
        const slots = e.schedule.slots.map((time) => {
          const s = mine.find((x) => x.start === time);
          return s ? { time, status: 'booked', customer: L.customers[s.customer_id]?.name, title: s.title }
            : { time, status: d < t.date || (d === t.date && time <= t.time) ? 'past' : 'free' };
        });
        // Sessions at times outside the regular slots (e.g. booked before the hours changed).
        for (const s of mine.filter((x) => !e.schedule.slots.includes(x.start))) slots.push({ time: s.start, status: 'booked', customer: L.customers[s.customer_id]?.name, title: s.title });
        return { status: 'work', slots: slots.sort((a, b) => a.time.localeCompare(b.time)) };
      }),
    })),
  };
});

// Expert booking records for one day (?date=YYYY-MM-DD) or one month (?month=YYYY-MM).
// A "session" is one expert at one date and time; a group class with several families is one session
// with several people. Cancelled sessions are counted separately and not in the totals.
route('GET', '/api/admin/experts/stats', async ({ query }) => {
  const t = now();
  const month = query.get('month');
  const day = query.get('date');
  if (month && !/^\d{4}-\d{2}$/.test(month)) throw fail(400, 'month must be YYYY-MM.');
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw fail(400, 'date must be YYYY-MM-DD.');
  const from = month ? `${month}-01` : day || t.date;
  const to = month ? addDays(addDays(`${month}-28`, 4).slice(0, 8) + '01', -1) : from;
  const L = await lookups();
  const nurseIds = new Set(L.pros.filter((p) => p.role === 'nurse').map((p) => p.id));
  const isExpert = (proId, serviceId) => !nurseIds.has(proId) && serviceId !== 'newborn-nursing';
  const [sess] = await db().query('SELECT pro_id, customer_id, service_id, title, date, start, end, status FROM sessions WHERE date BETWEEN ? AND ? ORDER BY date, start', [from, to]);
  const [made] = await db().query(`SELECT pro_id, service_id, customer_id, created_at FROM bookings WHERE type <> 'nursing' AND created_at BETWEEN ? AND ?`, [from, to]);
  const live = sess.filter((s) => isExpert(s.pro_id, s.service_id) && s.status !== 'cancelled');
  const cancelled = sess.filter((s) => isExpert(s.pro_id, s.service_id) && s.status === 'cancelled').length;

  // One entry per expert, date and start time; people = the families booked into it.
  const groups = new Map();
  for (const s of live) {
    const k = `${s.pro_id}|${s.date}|${s.start}`;
    const g = groups.get(k) ?? { proId: s.pro_id, date: s.date, start: s.start, end: s.end, title: s.title, service: L.serviceName(s.service_id), customers: new Set(), done: true };
    g.customers.add(s.customer_id);
    if (s.status !== 'completed' && !sessionEnded(s, t)) g.done = false;
    groups.set(k, g);
  }
  const sessions = [...groups.values()].map((g) => ({ ...g, people: [...g.customers].map((id) => L.customers[id]?.name ?? id), count: g.customers.size, customers: undefined }));

  const proIds = new Set([...L.pros.filter((p) => p.role !== 'nurse').map((p) => p.id), ...sessions.map((s) => s.proId)]);
  const experts = [...proIds].map((id) => {
    const p = L.pros.find((x) => x.id === id);
    const mine = sessions.filter((s) => s.proId === id);
    return {
      id, name: L.proName(id), photo: p?.photo ?? '', designation: p?.designation ?? '',
      sessions: mine.length, people: new Set(live.filter((s) => s.pro_id === id).map((s) => s.customer_id)).size,
      bookings: mine.reduce((n, s) => n + s.count, 0), newBookings: made.filter((b) => b.pro_id === id).length,
      list: mine,
    };
  }).sort((a, b) => b.bookings - a.bookings || a.name.localeCompare(b.name));

  const days = datesBetween(from, to).map((date) => {
    const mine = sessions.filter((s) => s.date === date);
    return {
      date, sessions: mine.length, bookings: mine.reduce((n, s) => n + s.count, 0),
      people: new Set(live.filter((s) => s.date === date).map((s) => s.customer_id)).size,
      newBookings: made.filter((b) => b.created_at === date).length,
      byExpert: Object.fromEntries(experts.map((e) => { const x = mine.filter((s) => s.proId === e.id); return [e.id, { sessions: x.length, bookings: x.reduce((n, s) => n + s.count, 0) }]; })),
    };
  });

  return {
    now: t, period: month ? 'month' : 'day', from, to,
    totals: {
      sessions: sessions.length, bookings: live.length, people: new Set(live.map((s) => s.customer_id)).size,
      experts: experts.filter((e) => e.sessions).length, newBookings: made.length, cancelled,
    },
    experts, days,
  };
});

// ===== Admin: backup and replacement nurses ======================================================
route('GET', '/api/admin/cover', async () => coverItems(await lookups()));

async function coverOne({ bookingId, nurseId, dates, toNurseId, reason = 'absence' }) {
  const [[b]] = await db().query('SELECT customer_id FROM bookings WHERE id = ?', [bookingId]);
  if (!b) throw fail(404, 'Booking not found.');
  // Re-check availability against everything booked right now.
  const shifts = await allShifts();
  const leaves = await loadLeaves();
  const mine = shifts.filter((s) => s.bookingId === bookingId && s.nurseId === nurseId && dates.includes(s.date));
  if (!mine.length) throw fail(409, 'These shifts were already reassigned. Refresh the page.');
  const ok = coverCandidates(mine, nurseCtx(shifts, leaves), { exclude: [nurseId] }).find((x) => x.nurse.id === toNurseId);
  if (!ok || ok.freeDates.length !== mine.length) throw fail(409, ok?.why ? `${ok.nurse.name} cannot cover these days: ${ok.why}.` : 'That nurse is not free for all of these days any more.');
  let family;
  const out = await changeCustomer(b.customer_id, (data) => { family = data; return assignCover(data, { bookingIds: [bookingId], dates, fromNurseId: nurseId, toNurseId, reason }, now()); });
  await sendCoverMessages({ family, bookingIds: [bookingId], fromId: nurseId, toId: toNurseId, out, reason });
  return out.dates;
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

async function saveMessages(list) {
  for (const m of list) {
    await db().query(`INSERT INTO messages (recipient_kind, recipient_id, recipient_name, phone, channel, status, subject, body, booking_id)
      VALUES (?,?,?,?,?,?,?,?,?)`, [m.kind, m.to.id, m.to.name, String(m.phone ?? m.to.phone ?? '').slice(0, 20), m.channel ?? 'whatsapp',
      m.status ?? 'to_send', m.subject.slice(0, 120), m.body, m.bookingId ?? null]);
  }
}

// WhatsApp link with the message filled in. Indian 10-digit numbers get +91.
const waLink = (phone, text) => {
  let digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 11 ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : null;
};

route('GET', '/api/admin/messages', async () => {
  // The newest 300, plus every message still to send or unread however old, so none drops off the list.
  const [rows] = await db().query(`SELECT *, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS at FROM messages
    WHERE status IN ('to_send', 'new') OR id > (SELECT m.top FROM (SELECT COALESCE(MAX(id), 0) - 300 AS top FROM messages) m) ORDER BY id DESC`);
  const pros = await loadPros();
  return {
    toSend: rows.filter((r) => r.status === 'to_send').length,
    alerts: rows.filter((r) => r.status === 'new').length,
    items: rows.map((r) => {
      const phone = r.recipient_kind === 'nurse' ? (pros.find((p) => p.id === r.recipient_id)?.phone || r.phone) : r.phone;
      return { id: r.id, at: r.at, kind: r.recipient_kind, toId: r.recipient_id, toName: r.recipient_name, phone, channel: r.channel,
        status: r.status, subject: r.subject, body: r.body, bookingId: r.booking_id, whatsapp: r.channel === 'whatsapp' ? waLink(phone, r.body) : null };
    }),
  };
});

route('POST', '/api/admin/messages/:id', async ({ params, body }) => {
  const [[m]] = await db().query('SELECT channel FROM messages WHERE id = ?', [params.id]);
  if (!m) throw fail(404, 'Message not found.');
  if (m.channel === 'dashboard') {
    await db().query('UPDATE messages SET status = ? WHERE id = ?', [body.status === 'new' ? 'new' : 'read', params.id]);
  } else {
    const status = body.status === 'to_send' ? 'to_send' : 'sent';
    await db().query("UPDATE messages SET status = ?, sent_at = IF(? = 'sent', NOW(), NULL) WHERE id = ? AND channel = 'whatsapp'", [status, status, params.id]);
  }
  await bumpVersion();
  return { ok: true };
});

route('POST', '/api/admin/cover', async ({ body }) => {
  await loadPros();
  return { dates: await coverOne(body) };
});

// The family asked (e.g. on WhatsApp) to move their nursing days. Body: { from, start }: every day of the booking from
// `from` that has not started moves to the service days from `start` (moveNursingDays). The family app, the nurse app
// and the nurse's alerts read the saved shifts, so they all follow. Answers { moves: [{ from, to }], onLeave: [dates] }.
route('POST', '/api/admin/bookings/:id/move-days', async ({ params, body }) => {
  await loadPros();
  const [[b]] = await db().query("SELECT customer_id FROM bookings WHERE id = ? AND type = 'nursing'", [params.id]);
  if (!b) throw fail(404, 'Nursing booking not found.');
  const [checks] = await db().query('SELECT date FROM shift_checks WHERE booking_id = ? AND checked_in_at IS NOT NULL', [params.id]);
  const ctx = { shifts: await allShifts(), leaves: await loadLeaves(), checked: checks.map((c) => c.date) };
  let family;
  const out = await changeCustomer(b.customer_id, (data) => {
    family = data;
    return moveNursingDays(data, { bookingId: params.id, from: String(body.from ?? ''), start: String(body.start ?? '') }, now(), ctx);
  });
  const fam = { id: family.customer.id, name: family.customer.name, mobile: family.customer.mobile };
  const list = out.moves.map((m) => `${m.from} → ${m.to}`).join(', ');
  await saveMessages([
    { kind: 'family', to: fam, phone: fam.mobile, channel: 'app', status: 'delivered', subject: out.db.notifications[0].title, body: out.db.notifications[0].body, bookingId: params.id },
    { kind: 'nurse', to: { id: out.nurse.id, name: out.nurse.name }, phone: out.nurse.phone, subject: `Visit dates changed: ${fam.name}`, bookingId: params.id,
      body: `Hello ${out.nurse.name.split(' ')[0]}, ${fam.name}'s visits have moved: ${list}. Same shift timings. Your Cradlewell nurse app shows the new dates.` },
  ]);
  await bumpVersion();
  return { moves: out.moves, onLeave: out.onLeave };
});

// Assigns the best available nurse to every shift that needs cover.
route('POST', '/api/admin/cover/auto', async () => {
  await loadPros();
  const results = await autoCoverGroups(coverNeeds(await allShifts(), await loadLeaves(), now().date));
  await alertNoCover(results.filter((x) => !x.to));
  return { results: results.map(({ shifts, customerId, nurseId, ...r }) => r) };
});

async function replacementContext(id) {
  const [[r]] = await db().query('SELECT * FROM replacement_requests WHERE id = ?', [id]);
  if (!r) throw fail(404, 'Request not found.');
  const t = now();
  const shifts = await allShifts();
  const [group] = await db().query('SELECT id FROM bookings WHERE id = ? OR extends_booking_id = ?', [r.booking_id, r.booking_id]);
  const ids = group.map((g) => g.id);
  const from = r.when_type === 'date' && r.from_date > t.date ? r.from_date : addDays(t.date, 1);
  const mine = shifts.filter((s) => ids.includes(s.bookingId) && s.nurseId === r.nurse_id && s.date >= from);
  return { r, ids, from, mine, shifts };
}

route('GET', '/api/admin/replacements/:id/candidates', async ({ params }) => {
  const L = await lookups();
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
  const out = await changeCustomer(r.customer_id, (data) => {
    family = data;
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
    notifications: [{ id: `N-${data.counter + 1}-closed`, type: 'nurse_changed', title: 'Replacement request closed', body: 'The care team reviewed your request and your current nurse will continue.', date: t.date, time: t.time, link: '/bookings', read: false }, ...data.notifications],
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
