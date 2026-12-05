// REST API: /api/app/* for the phone app (sync), /api/admin/* for the dashboard (login required).
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { writeFile, mkdir, unlink } from 'node:fs/promises';
import { connect, db, insertPro, proToRow, bumpVersion } from './db.mjs';
import { loadPros, loadLeaves, allShifts, loadCustomer, saveCustomer, changeCustomer, sharedFor, currentVersion, tx } from './repo.mjs';
import { coverNeeds, coverCandidates, autoPlan, assignCover, nurseCoverMessages, nurseAwayMessage, noCoverMessages } from '../src/lib/cover.js';
import { DEMO_CLOCK } from '../src/config.js';
import { addDays, dow, toMin, datesBetween, realNowIST } from '../src/lib/dates.js';
import services from '../src/data/services.js';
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
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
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

route('GET', '/api/app/state', async ({ query }) => {
  const id = query.get('customer');
  if (!id) throw fail(400, 'customer is required.');
  return { version: await currentVersion(), customer: await loadCustomer(id), shared: await sharedFor(id) };
}, { admin: false });

// Saves the app's data. Refused (409) if the care team changed it since the app last loaded it,
// or if a nurse was booked by someone else in the meantime; the app then reloads.
route('PUT', '/api/app/state', async ({ body }) => {
  const data = body.db;
  const id = data?.customer?.id;
  if (!id) throw fail(400, 'db.customer.id is required.');
  try {
    const customerVersion = await tx(async (conn) => {
      const [[row]] = await conn.query('SELECT version FROM customers WHERE id = ? FOR UPDATE', [id]);
      if (row && !body.force && body.baseVersion !== row.version) throw fail(409, 'Your bookings were updated by the care team.');
      await saveCustomer(conn, id, data);
      return (row?.version ?? 0) + 1;
    });
    return { customerVersion, version: await currentVersion() };
  } catch (e) {
    if (e.status === 409) return { conflict: e.message, version: await currentVersion(), customer: await loadCustomer(id), shared: await sharedFor(id) };
    throw e;
  }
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

route('POST', '/api/app/cal/book', async ({ body }) => {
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
  const schedule = [
    ...sess.map((s) => ({ kind: 'online', id: s.id, start: s.start, end: s.end, title: s.title, pro: L.proName(s.pro_id), proId: s.pro_id,
      customer: L.customers[s.customer_id]?.name ?? s.customer_id, status: sessionEnded(s, t) ? 'completed' : s.status })),
    ...homeToday.map((s) => {
      const onLeave = leaves.some((l) => l.nurseId === s.nurseId && s.date >= l.from && s.date <= l.to);
      return { kind: 'home', id: `${s.bookingId}-${s.date}`, start: s.start, end: s.end, title: `Newborn nursing — ${s.shiftType} shift`,
        pro: L.proName(s.nurseId), proId: s.nurseId, customer: L.customers[s.customerId]?.name ?? s.customerId, area: L.customers[s.customerId]?.area,
        status: onLeave ? 'needs_cover' : s.coverReason ? 'backup' : 'confirmed', bookingId: s.bookingId };
    }),
  ].sort((a, b) => a.start.localeCompare(b.start));

  // Nursing plans (first booking + extensions) that end within 3 days.
  const roots = bookings.filter((b) => b.type === 'nursing' && !b.extends_booking_id && b.status !== 'cancelled');
  const endingSoon = roots.map((b) => {
    const group = bookings.filter((x) => (x.id === b.id || x.extends_booking_id === b.id) && x.status !== 'cancelled');
    const end = group.map((x) => x.end_date).sort().at(-1);
    return { bookingId: b.id, customer: L.customers[b.customer_id]?.name, customerId: b.customer_id, nurse: L.proName(b.pro_id), end };
  }).filter((p) => p.end >= t.date && p.end <= addDays(t.date, 3)).sort((a, b) => a.end.localeCompare(b.end));

  const paid = payments.filter((p) => p.status === 'paid');
  const month = t.date.slice(0, 7);
  const days = Array.from({ length: 14 }, (_, i) => addDays(t.date, i - 13));
  const revenueByService = {};
  for (const p of paid.filter((x) => x.date.startsWith(month))) {
    const b = bookings.find((x) => x.id === p.booking_id);
    const name = b ? L.serviceName(b.service_id) : 'Other';
    revenueByService[name] = (revenueByService[name] ?? 0) + p.amount;
  }
  const cover = await coverItems(L);
  const toSchedule = await packagesToSchedule(L, bookings);
  return {
    now: t,
    kpis: {
      sessionsToday: sess.length,
      nursesOnDuty: new Set(homeToday.map((s) => s.nurseId)).size,
      activePlans: roots.filter((b) => bookings.some((x) => (x.id === b.id || x.extends_booking_id === b.id) && x.end_date >= t.date)).length,
      revenueMonth: paid.filter((x) => x.date.startsWith(month)).reduce((a, x) => a + x.amount, 0),
      bookingsMonth: bookings.filter((b) => b.created_at.startsWith(month)).length,
      actions: cover.length + requests.length + enquiries.length + toSchedule.length,
    },
    schedule,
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
