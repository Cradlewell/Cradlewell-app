// REST API: /api/app/* for the phone app (sync), /api/admin/* for the dashboard (login required).
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { writeFile, mkdir, unlink } from 'node:fs/promises';
import { connect, db, insertPro, proToRow, bumpVersion } from './db.mjs';
import { familyPins, verifyPin } from './visit-codes.mjs';
import {
  isAccountId, hashPassword, checkPassword, sessionToken, tokenCustomer, bearer, googleTicket, readTicket,
  cleanMobile, cleanEmail, cleanName, checkNewPassword, tooManyTries, missed, clearMisses, newAccountData, verifyGoogleIdToken,
  sendCode, useCode, lastTestCode, resetTicket, readResetTicket,
} from './accounts.mjs';
import { loadPros, loadLeaves, allShifts, loadCustomer, saveCustomer, changeCustomer, sharedFor, currentVersion, tx } from './repo.mjs';
import { coverNeeds, coverCandidates, autoPlan, assignCover, nurseCoverMessages, nurseAwayMessage, noCoverMessages } from '../src/lib/cover.js';
import { DEMO_CLOCK, PIN_OPENS_BEFORE_MIN } from '../src/config.js';
import { addDays, dow, toMin, fromMin, absMin, datesBetween, realNowIST } from '../src/lib/dates.js';
import services from '../src/data/services.js';
import packageData from '../src/data/packages.js';
import { schedulePackageSession, packageProgress } from '../src/lib/bookings.js';
import { daySlots } from '../src/lib/slots.js';
import { sessionMinutes } from '../src/lib/catalog.js';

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
  const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(url.pathname.match(r.re)[i + 1])]));
  try {
    if (r.admin && !isAdmin(req)) return send(res, 401, { error: 'Please sign in.' });
    if (r.handler.needsDb !== false) {
      try { await connect(); } catch (e) { return send(res, 503, { error: `Database not connected (${e.code ?? e.message}). Start MySQL with: npm run db` }); }
    }
    const body = ['POST', 'PUT'].includes(req.method) ? await readJson(req) : {};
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

route('GET', '/api/version', async () => ({ version: await currentVersion() }), { admin: false });

route('GET', '/api/app/state', async ({ req, query }) => {
  const id = query.get('customer');
  if (!id) throw fail(400, 'customer is required.');
  await ownOnly(req, id);
  return { version: await currentVersion(), customer: await loadCustomer(id), shared: await sharedOut(id) };
}, { admin: false });

// Other families' busy times, plus this family's check-in / check-out PINs for nurse visits.
const sharedOut = async (id) => ({ ...await sharedFor(id), visitPins: await familyPins(id, now().date) });

// For the nurse app: is the PIN the nurse typed right for this visit? If so the check-in or check-out is recorded.
// Body: { bookingId, date, nurseId, pin, step: 'check-in' | 'check-out' }.
// Answers { ok: true, visit } or { ok: false, error }. Only the nurse assigned now (usual or backup) is accepted.
route('POST', '/api/app/visits/verify', async ({ body }) => verifyPin(body ?? {}, now()), { admin: false });

// The app says "I'm here" once per launch: counts phones (Android, iPhone) and browsers for App downloads.
// Body: { installId (random, made by the app), platform: 'android' | 'ios' | 'web', customerId? }.
route('POST', '/api/app/install', async ({ body }) => {
  const { installId, platform, customerId } = body ?? {};
  if (!/^[A-Za-z0-9-]{8,40}$/.test(installId ?? '') || !['android', 'ios', 'web'].includes(platform)) throw fail(400, 'installId and platform are required.');
  const d = now().date;
  await db().query(`INSERT INTO app_installs (install_id, platform, customer_id, first_seen, last_seen) VALUES (?,?,?,?,?)
    ON DUPLICATE KEY UPDATE last_seen = VALUES(last_seen), customer_id = COALESCE(VALUES(customer_id), customer_id)`,
  [installId, platform, /^[A-Za-z0-9-]{1,20}$/.test(customerId ?? '') ? customerId : null, d, d]);
  return { ok: true };
}, { admin: false });

// Saves the app's data. Refused (409) if the care team changed it since the app last loaded it,
// or if a nurse was booked by someone else in the meantime; the app then reloads.
route('PUT', '/api/app/state', async ({ req, body }) => {
  const data = body.db;
  const id = data?.customer?.id;
  if (!id) throw fail(400, 'db.customer.id is required.');
  await ownOnly(req, id);
  try {
    const customerVersion = await tx(async (conn) => {
      const [[row]] = await conn.query('SELECT version FROM customers WHERE id = ? FOR UPDATE', [id]);
      if (row && !body.force && body.baseVersion !== row.version) throw fail(409, 'Your bookings were updated by the care team.');
      await saveCustomer(conn, id, data);
      return (row?.version ?? 0) + 1;
    });
    return { customerVersion, version: await currentVersion() };
  } catch (e) {
    if (e.status === 409) return { conflict: e.message, version: await currentVersion(), customer: await loadCustomer(id), shared: await sharedOut(id) };
    throw e;
  }
}, { admin: false });

// ===== Customer accounts (sign up, sign in, Continue with Google) =============================
// A customer with an account can only be read or saved with their own sign-in token.
// (The built-in demo families have no account and work as before.)
async function ownOnly(req, id) {
  if (tokenCustomer(bearer(req)) === id) return;
  const [[row]] = await db().query('SELECT password_hash, google_sub FROM customers WHERE id = ?', [id]);
  if (isAccountId(id) || row?.password_hash || row?.google_sub) throw fail(401, 'Please sign in again.');
}

const signedIn = (id, name) => ({ customerId: id, name, token: sessionToken(id) });
const slow = () => new Promise((r) => setTimeout(r, 400)); // a wrong password costs a moment

// Is this mobile number or email already used by someone?
async function taken(conn, { mobile, email }) {
  if (mobile) { const [[m]] = await conn.query('SELECT id FROM customers WHERE mobile = ? LIMIT 1', [mobile]); if (m) throw fail(409, 'This mobile number already has an account. Please sign in.'); }
  if (email) { const [[e]] = await conn.query('SELECT id FROM customers WHERE LOWER(email) = ? LIMIT 1', [email]); if (e) throw fail(409, 'This email already has an account. Please sign in.'); }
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
route('POST', '/api/app/signup/start', async ({ body }) => {
  const who = { name: cleanName(body.name), mobile: cleanMobile(body.mobile), email: cleanEmail(body.email) };
  const passwordHash = await hashPassword(checkNewPassword(body.password));
  await taken(db(), who);
  await sendCode(who.email, 'signup', { ...who, passwordHash });
  return { sent: true, email: who.email };
}, { admin: false });

// Sign up, step 2. Body: { email, code }. Right code: the account is made. Answers { customerId, name, token }.
route('POST', '/api/app/signup/verify', async ({ body }) => {
  const email = cleanEmail(body.email);
  const d = await useCode(email, 'signup', body.code);
  if (!d.passwordHash) throw fail(400, 'This code has expired. Please ask for a new one.');
  const who = { name: d.name, mobile: d.mobile, email: d.email };
  const id = await tx((conn) => createAccount(conn, who, { passwordHash: d.passwordHash }));
  return signedIn(id, who.name);
}, { admin: false });

// Forgot password, step 1. Body: { email }. Emails a code to an account's email.
route('POST', '/api/app/password/start', async ({ body }) => {
  const email = cleanEmail(body.email);
  const [[row]] = await db().query('SELECT id FROM customers WHERE LOWER(email) = ? AND (password_hash IS NOT NULL OR google_sub IS NOT NULL) LIMIT 1', [email]);
  if (!row) throw fail(404, 'No Cradlewell account uses this email. Check it, or create an account.');
  await sendCode(email, 'reset');
  return { sent: true, email };
}, { admin: false });

// Forgot password, step 2. Body: { email, code }. Answers { resetToken } for step 3 (valid 15 minutes).
route('POST', '/api/app/password/verify', async ({ body }) => {
  const email = cleanEmail(body.email);
  await useCode(email, 'reset', body.code);
  const [[row]] = await db().query('SELECT id, password_hash FROM customers WHERE LOWER(email) = ? AND (password_hash IS NOT NULL OR google_sub IS NOT NULL) LIMIT 1', [email]);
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
  return signedIn(row.id, row.name);
}, { admin: false });

// Test servers only (CRADLEWELL_MAIL_TEST=1): the last code "emailed", so tests can type it.
if (process.env.CRADLEWELL_MAIL_TEST === '1') {
  route('GET', '/api/app/test/code', noDb(async ({ query }) => ({ code: lastTestCode(query.get('email'), query.get('purpose')) })), { admin: false });
}

// Body: { login: email or mobile number, password }. Answers { customerId, name, token }.
route('POST', '/api/app/signin', async ({ body }) => {
  const login = String(body.login ?? '').trim().toLowerCase();
  if (!login || !body.password) throw fail(400, 'Enter your email or mobile number and your password.');
  const key = login.includes('@') ? login : login.replace(/\D/g, '').slice(-10);
  if (tooManyTries(key)) throw fail(429, 'Too many wrong tries. Please wait 15 minutes, or reset your password.');
  const [[row]] = await db().query(`SELECT id, name, password_hash FROM customers WHERE password_hash IS NOT NULL AND ${login.includes('@') ? 'LOWER(email) = ?' : 'mobile = ?'} LIMIT 1`, [key]);
  if (!row || !(await checkPassword(body.password, row.password_hash))) { missed(key); await slow(); throw fail(401, 'Wrong email, mobile number or password.'); }
  clearMisses(key);
  return signedIn(row.id, row.name);
}, { admin: false });

// --- Continue with Google ---
// The app opens /api/app/google/start?nonce=<random>&from=web|app. Google sends the person back to /callback.
// Web: the browser comes back to the app with a ticket. Phone app (Google opens in the phone's browser): the app
// asks /api/app/google/result?nonce=... until the ticket is there. The app then calls POST /api/app/google.
const googleWaiting = new Map(); // nonce -> { ticket, until } for the phone app
const publicUrl = (req) => (process.env.PUBLIC_URL || `http://${req.headers.host}`).replace(/\/$/, '');
const redirect = (res, url) => { res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' }).end(); };
const page = (res, text) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cradlewell</title><body style="font-family:system-ui,sans-serif;text-align:center;padding:64px 24px;color:#252332"><h2>Cradlewell</h2><p style="font-size:17px">${text}</p></body>`);
};
// Google said who it is: hand the app a ticket.
function googleDone(res, req, g, from, nonce) {
  const ticket = g ? googleTicket({ ...g, nonce }) : 'failed';
  if (from === 'app') {
    if (g) googleWaiting.set(nonce, { ticket, until: Date.now() + 10 * 60e3 });
    return page(res, g ? 'You are signed in with Google. Go back to the Cradlewell app.' : 'Google sign-in did not work. Go back to the Cradlewell app and try again.');
  }
  return redirect(res, `${publicUrl(req)}/#/auth/google/${ticket}`);
}

route('GET', '/api/app/google/start', noDb(async ({ req, res, query }) => {
  const nonce = query.get('nonce') ?? ''; const from = query.get('from') === 'app' ? 'app' : 'web';
  if (!/^[\w-]{16,64}$/.test(nonce)) throw fail(400, 'nonce is required.');
  // Test servers only (CRADLEWELL_GOOGLE_TEST=1): pretend Google answered for test_email / test_name.
  if (process.env.CRADLEWELL_GOOGLE_TEST === '1' && query.get('test_email')) {
    const email = query.get('test_email').toLowerCase();
    return googleDone(res, req, { sub: `test-${email}`, email, name: query.get('test_name') || 'Test User' }, from, nonce);
  }
  if (!process.env.GOOGLE_CLIENT_ID) return page(res, 'Google sign-in is not set up yet. Please sign in with your email or mobile number.');
  redirect(res, `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: `${publicUrl(req)}/api/app/google/callback`,
    response_type: 'id_token', response_mode: 'form_post', scope: 'openid email profile', nonce, state: `${from}.${nonce}`, prompt: 'select_account',
  })}`);
}), { admin: false });

route('POST', '/api/app/google/callback', noDb(async ({ req, res, body }) => {
  const [from, nonce] = String(body.state ?? '').split('.');
  const g = body.id_token && nonce ? await verifyGoogleIdToken(body.id_token, nonce) : null;
  googleDone(res, req, g, from, nonce);
}), { admin: false });

route('GET', '/api/app/google/result', noDb(async ({ query }) => {
  const w = googleWaiting.get(query.get('nonce') ?? '');
  if (!w || w.until < Date.now()) return { ticket: null };
  googleWaiting.delete(query.get('nonce'));
  return { ticket: w.ticket };
}), { admin: false });

// Body: { ticket, nonce, mobile? }. A known Google account (or the same email) signs in straight away.
// Someone new: answers { needsMobile, name, email } first; sent again with their mobile, the account is made.
route('POST', '/api/app/google', async ({ body }) => {
  const g = readTicket(body.ticket);
  if (!g || g.nonce !== body.nonce) throw fail(401, 'Google sign-in expired. Please try again.');
  const [[known]] = await db().query('SELECT id, name, google_sub FROM customers WHERE google_sub = ? OR (LOWER(email) = ? AND password_hash IS NOT NULL) ORDER BY google_sub IS NULL LIMIT 1', [g.sub, g.email]);
  if (known) {
    if (!known.google_sub) await db().query('UPDATE customers SET google_sub = ? WHERE id = ?', [g.sub, known.id]);
    return signedIn(known.id, known.name);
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

async function calExpert(proId) {
  const [[r]] = await db().query('SELECT id, name, cal_url FROM professionals WHERE id = ?', [proId]);
  const m = r?.cal_url && /^https:\/\/(?:app\.)?cal\.com\/([^/?#]+)\/([^/?#]+)/i.exec(r.cal_url);
  if (!m) throw fail(400, 'This expert has no Cal.com booking link.');
  return { id: r.id, name: r.name, username: m[1], slug: m[2] };
}

async function calFetch(path, { method = 'GET', body, version } = {}) {
  let r;
  try {
    r = await fetch(`${CAL_API}${path}`, { method, headers: { 'cal-api-version': version, 'Content-Type': 'application/json' },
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

const calBookingOut = (b) => {
  const s = istParts(b.start); const e = istParts(b.end);
  return { uid: b.uid, date: s.date, start: s.time, end: e.time, status: b.status, location: typeof b.location === 'string' ? b.location : null };
};

route('GET', '/api/app/cal/slots', noDb(async ({ query }) => {
  await connect();
  const pro = await calExpert(query.get('pro'));
  const start = query.get('start'); const end = query.get('end');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(end ?? '')) throw fail(400, 'start and end dates are required.');
  const qs = new URLSearchParams({ eventTypeSlug: pro.slug, username: pro.username, start, end, timeZone: IST });
  const data = await calFetch(`/slots?${qs}`, { version: '2024-09-04' });
  const slots = {};
  for (const list of Object.values(data ?? {})) for (const x of list) { const p = istParts(x.start); (slots[p.date] ??= []).push(p.time); }
  return { slots };
}), { admin: false });

route('POST', '/api/app/cal/book', async ({ req, body }) => {
  await ownOnly(req, String(body.customer ?? ''));
  const pro = await calExpert(body.pro);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date ?? '') || !/^\d{2}:\d{2}$/.test(body.time ?? '')) throw fail(400, 'date and time are required.');
  const b = await calFetch('/bookings', { method: 'POST', version: '2026-02-25', body: {
    eventTypeSlug: pro.slug, username: pro.username, start: istToUtc(body.date, body.time),
    attendee: await calAttendee(body.customer),
    metadata: { cradlewellCustomer: String(body.customer), ...(body.title && { service: String(body.title).slice(0, 200) }) },
  } });
  return calBookingOut(Array.isArray(b) ? b[0] : b);
}, { admin: false });

route('POST', '/api/app/cal/reschedule', async ({ body }) => {
  if (!body.uid) throw fail(400, 'uid is required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date ?? '') || !/^\d{2}:\d{2}$/.test(body.time ?? '')) throw fail(400, 'date and time are required.');
  const b = await calFetch(`/bookings/${encodeURIComponent(body.uid)}/reschedule`, { method: 'POST', version: '2026-02-25',
    body: { start: istToUtc(body.date, body.time), reschedulingReason: 'Rescheduled in the Cradlewell app' } });
  return calBookingOut(b);
}, { admin: false });

// ===== Admin: login ============================================================================
route('POST', '/api/admin/login', noDb(async ({ body, res }) => {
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

const sessionEnded = (s, t) => s.date < t.date || (s.date === t.date && toMin(s.end) <= toMin(t.time) && toMin(s.end) > toMin(s.start));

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
    const shifts = await allShifts();
    const leaves = await loadLeaves();
    const age = await leaveAges();
    const due = coverNeeds(shifts, leaves, now().date).filter((g) => groupAge(g, leaves, age) >= AUTO_COVER_SEC);
    if (!due.length) return;
    await loadPros();
    const results = await autoCoverGroups(due);
    for (const r of results.filter((x) => x.to)) console.log(`Auto-assigned ${r.to} for ${r.customer} (${r.dates.join(', ')}), covering ${r.from}.`);
    await alertNoCover(results.filter((x) => !x.to));
  } catch (e) { console.log('Auto-assign check failed:', e.message); }
  finally { ticking = false; }
}
export function startAutoCover() {
  setInterval(autoCoverTick, Number(process.env.AUTO_COVER_TICK_MS ?? 30000)).unref();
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

route('GET', '/api/admin/payments', async () => {
  const L = await lookups();
  const [rows] = await db().query('SELECT p.*, b.service_id, b.type FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id ORDER BY p.date DESC, p.id DESC');
  return rows.map((p) => ({ id: p.id, bookingId: p.booking_id, customer: L.customers[p.customer_id]?.name ?? p.customer_id, service: L.serviceName(p.service_id),
    amount: p.amount, method: p.method, status: p.status, date: p.date, invoiceNo: p.invoice_no }));
});

// ===== Admin: nurses and experts =================================================================
route('GET', '/api/admin/pros', async () => {
  const pros = await loadPros();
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

route('POST', '/api/admin/pros', async ({ body }) => {
  const p = cleanPro(body);
  const prefix = p.role === 'nurse' ? 'CW-N-' : 'CW-E-';
  const [[{ maxId }]] = await db().query('SELECT MAX(CAST(SUBSTRING(id, 6) AS UNSIGNED)) AS maxId FROM professionals WHERE id LIKE ?', [`${prefix}%`]);
  p.id = `${prefix}${String((maxId ?? 0) + 1).padStart(3, '0')}`;
  const [[{ maxSort }]] = await db().query('SELECT MAX(sort_order) AS maxSort FROM professionals');
  p.sortOrder = (maxSort ?? 0) + 1;
  await insertPro(db(), p);
  await bumpVersion();
  await loadPros();
  return { id: p.id };
});

route('PUT', '/api/admin/pros/:id', async ({ params, body }) => {
  const pros = await loadPros();
  const existing = pros.find((x) => x.id === params.id);
  if (!existing) throw fail(404, 'Not found.');
  const p = cleanPro(body, existing);
  const row = proToRow(p);
  delete row.id;
  await db().query(`UPDATE professionals SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(row), params.id]);
  await bumpVersion();
  await loadPros();
  return { id: params.id };
});

// Remove account: deletes the profile, photo, calendar and leave. Families' bookings stay as
// history with the person's name saved on them. Refused while upcoming work is still assigned.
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
  // Every service needs at least one active expert (e.g. the care coordinator for free consultations).
  const only = (p.services ?? []).filter((sid) => !pros.some((x) => x.id !== p.id && x.active && x.role !== 'nurse' && x.services.includes(sid)));
  if (only.length) {
    const names = only.map((sid) => services.find((s) => s.id === sid)?.name ?? sid).join(', ');
    throw fail(409, `${p.name} is the only expert for ${names}. Add another expert for ${only.length > 1 ? 'these services' : 'this service'} first, then remove the account.`);
  }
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
  if (/^assets\/uploads\/pro-[a-f0-9]+\.(jpg|png|webp)$/.test(p.photo)) await unlink(p.photo).catch(() => {});
  await loadPros();
  return { ok: true };
});

route('POST', '/api/admin/pros/:id/leave', async ({ params, body }) => {
  const { from, to = from, reason, kind = 'leave' } = body;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? '') || to < from) throw fail(400, 'Choose valid dates.');
  const [[p]] = await db().query('SELECT id FROM professionals WHERE id = ?', [params.id]);
  if (!p) throw fail(404, 'Not found.');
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
  const from = query.get('from') || t.date;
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
  const from = query.get('from') || t.date;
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
  const [rows] = await db().query("SELECT *, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS at FROM messages ORDER BY id DESC LIMIT 300");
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
  await changeCustomer(r.customer_id, (data) => ({ db: { ...data,
    replacementRequests: data.replacementRequests.map((x) => (x.id === params.id ? { ...x, status: 'closed', resolvedAt: t.date } : x)),
    notifications: [{ id: `N-${data.counter + 1}-closed`, type: 'nurse_changed', title: 'Replacement request closed', body: 'Ananya S. spoke with you and your current nurse will continue.', date: t.date, time: t.time, link: '/bookings', read: false }, ...data.notifications],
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
