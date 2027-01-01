// Reads and writes the app's data shape (the same "db" object the phone app uses) from MySQL.
import { db, rowToPro, sampleOnly, insertBooking, insertSession, insertPayment, bumpVersion } from './db.mjs';
import { setCatalog, setCustomServices, setPackageEdits } from '../src/lib/catalog.js';
import { setOffers } from '../src/lib/offers.js';

const STATE_KEYS = ['schema', 'persona', 'loggedIn', 'demoClock', 'customer', 'addresses', 'family', 'notifications', 'careTeam', 'settings', 'counter'];

export const shiftRow = (r) => ({
  nurseId: r.nurse_id, date: r.date, start: r.start, end: r.end, shiftType: r.shift_type, customerId: r.customer_id, bookingId: r.booking_id,
  ...(r.original_nurse_id ? { originalNurseId: r.original_nurse_id, coverReason: r.cover_reason } : {}),
});

// --- services added in the dashboard ---------------------------------------------------------
let customServices = [];
export async function loadServices() {
  const [rows] = await db().query('SELECT * FROM custom_services ORDER BY sort_order, created_at');
  customServices = rows.map((r) => ({ id: r.id, name: r.name, short: r.short, about: r.about, icon: 'sparkles', pregnancy: r.pregnancy, postpartum: r.postpartum ?? [], options: r.options, group: r.group_class ?? null, active: !!r.active, removed: !!r.removed }));
  setCustomServices(customServices); // the shared booking rules on the server see them too
  await loadPackages();
  return customServices;
}

// --- packages edited or added in the dashboard -------------------------------------------------
let packageEdits = [];
async function loadPackages() {
  const [rows] = await db().query('SELECT id, kind, data FROM package_edits ORDER BY created_at, id');
  packageEdits = rows.map((r) => ({ id: r.id, kind: r.kind, data: r.data }));
  setPackageEdits(packageEdits); // the server prices bookings with the same packages the app shows
  return packageEdits;
}

// --- offers made in the dashboard --------------------------------------------------------------
let allOffers = [];
export async function loadOffers() {
  const [rows] = await db().query('SELECT * FROM offers ORDER BY from_date DESC, id DESC');
  allOffers = rows.map((r) => ({ id: r.id, title: r.title, text: r.text, services: r.services ?? [], kind: r.kind, value: r.value,
    from: r.from_date, to: r.to_date, firstOnly: !!r.first_only, photo: r.photo, shift: r.shift ?? 'any', image: r.image ?? null, ratio: r.ratio ?? '3:2', active: !!r.active,
    months: r.month_from ? [r.month_from, r.month_to] : null, packages: r.packages ?? [] }));
  setOffers(allOffers); // bookings on the server get the same discount the app shows
  return allOffers;
}

// --- professionals ------------------------------------------------------------------------
// Also reloads the services added in the dashboard, so the rules never see an expert's service without it.
export async function loadPros() {
  await loadServices();
  await loadOffers();
  const [rows] = await db().query('SELECT * FROM professionals ORDER BY sort_order, id');
  const [leaves] = await db().query('SELECT * FROM leaves');
  const list = rows.filter((r) => !sampleOnly(r)).map((r) => rowToPro(r, leaves)); // never the built-in sample team (db.mjs)
  setCatalog(list); // the shared booking rules on the server see the same team
  return list;
}

export async function loadLeaves() {
  const [rows] = await db().query(`SELECT l.* FROM leaves l JOIN professionals p ON p.id = l.pro_id WHERE p.kind = 'nurse' ORDER BY from_date`);
  return rows.map((l) => ({ id: l.id, nurseId: l.pro_id, from: l.from_date, to: l.to_date, reason: l.reason, kind: l.kind }));
}

// from: only shifts on or after this date (the 30-second backup check needs no history).
export async function allShifts(from = '1000-01-01') {
  const [rows] = await db().query('SELECT * FROM nurse_shifts WHERE date >= ? ORDER BY date', [from]);
  return rows.map(shiftRow);
}

// --- one customer's data ------------------------------------------------------------------
export async function loadCustomer(id, conn = db()) {
  const [[c]] = await conn.query('SELECT * FROM customers WHERE id = ?', [id]);
  if (!c) return null;
  const q = (sql) => conn.query(sql, [id]).then(([r]) => r);
  const [bookings, sessions, payments, requests, enquiries, shifts] = await Promise.all([
    q('SELECT * FROM bookings WHERE customer_id = ? ORDER BY created_at, id'),
    q('SELECT * FROM sessions WHERE customer_id = ? ORDER BY date, start'),
    q('SELECT * FROM payments WHERE customer_id = ? ORDER BY date'),
    q('SELECT * FROM replacement_requests WHERE customer_id = ? ORDER BY created_at'),
    q('SELECT * FROM enquiries WHERE customer_id = ? ORDER BY created_at'),
    q('SELECT * FROM nurse_shifts WHERE customer_id = ? ORDER BY date'),
  ]);
  return {
    ...c.state,
    version: c.version,
    bookings: bookings.map((r) => ({ ...r.data, proId: r.pro_id, status: r.status })),
    sessions: sessions.map((r) => ({ ...r.data, proId: r.pro_id, status: r.status, date: r.date, start: r.start, end: r.end })),
    payments: payments.map((r) => ({ id: r.id, bookingId: r.booking_id, amount: r.amount, method: r.method, status: r.status, date: r.date, ...(r.time && { time: r.time }), invoiceNo: r.invoice_no,
      demo: !r.gateway, ...(r.gateway && { gateway: r.gateway, razorpayPaymentId: r.gateway_payment_id, razorpayOrderId: r.gateway_order_id, razorpayRef: r.gateway_ref }) })),
    replacementRequests: requests.map((r) => ({ id: r.id, bookingId: r.booking_id, nurseId: r.nurse_id, reason: r.reason, details: r.details ?? '',
      when: r.when_type, date: r.from_date, status: r.status, createdAt: r.created_at, resolvedAt: r.resolved_at, newNurseId: r.new_nurse_id })),
    enquiries: enquiries.map((r) => ({ ...r.data, id: r.id, status: r.status, createdAt: r.created_at })),
    nurseShifts: shifts.map(shiftRow),
  };
}

// Replaces everything stored for one customer with `data` (inside the caller's transaction).
// The UNIQUE (nurse_id, date) key makes MySQL refuse a nurse booked twice on one day.
// Push alerts for a family's new notifications: set once by server/api.mjs (onNewNotifications).
let newNotesHook = null;
export const onNewNotifications = (fn) => { newNotesHook = fn; };

export async function saveCustomer(conn, id, data) {
  const state = Object.fromEntries(STATE_KEYS.filter((k) => k in data).map((k) => [k, data[k]]));
  // Notifications added by this change (not in the saved copy, still unread) go out as push alerts once the change
  // is committed (txOnce); a change that is rolled back sends nothing. A new account sends none.
  const [[old]] = await conn.query("SELECT JSON_EXTRACT(state, '$.notifications[*].id') AS ids FROM customers WHERE id = ?", [id]);
  if (old && newNotesHook) {
    const had = new Set(Array.isArray(old.ids) ? old.ids : []);
    const fresh = (data.notifications ?? []).filter((n) => n?.id && !n.read && !had.has(n.id));
    if (fresh.length) (conn.afterCommit ??= []).push(() => newNotesHook(id, fresh));
  }
  const c = data.customer ?? {};
  const area = data.addresses?.[0]?.area ?? null;
  // Updated by ID, or added when new. (Not "ON DUPLICATE KEY": a mobile or email already used by another
  // family must fail with the one-account-per-contact key, never change that other family's row.)
  const row = [c.name ?? 'Customer', c.mobile || null, c.email || null, area, JSON.stringify(state)];
  const [u] = await conn.query('UPDATE customers SET name = ?, mobile = ?, email = ?, area = ?, state = ?, version = version + 1 WHERE id = ?', [...row, id]);
  if (!u.affectedRows) await conn.query('INSERT INTO customers (name, mobile, email, area, state, version, id) VALUES (?,?,?,?,?,1,?)', [...row, id]);
  for (const t of ['bookings', 'sessions', 'payments', 'replacement_requests', 'enquiries', 'nurse_shifts']) {
    await conn.query(`DELETE FROM ${t} WHERE customer_id = ?`, [id]);
  }
  for (const b of data.bookings ?? []) await insertBooking(conn, { ...b, customerId: id });
  for (const s of data.sessions ?? []) await insertSession(conn, { ...s, customerId: id });
  for (const p of data.payments ?? []) await insertPayment(conn, { ...p, customerId: id });
  for (const r of data.replacementRequests ?? []) {
    await conn.query(`INSERT INTO replacement_requests (id, booking_id, customer_id, nurse_id, reason, details, when_type, from_date, status, created_at, resolved_at, new_nurse_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [r.id, r.bookingId, id, r.nurseId, r.reason, r.details ?? '', r.when, r.date ?? null, r.status, r.createdAt, r.resolvedAt ?? null, r.newNurseId ?? null]);
  }
  for (const e of data.enquiries ?? []) {
    const { id: eid, status, createdAt, ...rest } = e;
    await conn.query('INSERT INTO enquiries (id, customer_id, status, created_at, data) VALUES (?,?,?,?,?)', [eid, id, status ?? 'received', createdAt, JSON.stringify(rest)]);
  }
  for (const s of (data.nurseShifts ?? []).filter((x) => x.customerId === id)) {
    await conn.query('INSERT INTO nurse_shifts (nurse_id, date, start, end, shift_type, customer_id, booking_id, original_nurse_id, cover_reason) VALUES (?,?,?,?,?,?,?,?,?)',
      [s.nurseId, s.date, s.start, s.end, s.shiftType, id, s.bookingId, s.originalNurseId ?? null, s.coverReason ?? null]);
  }
  await bumpVersion(conn);
}

// What the app itself may save: profile, addresses, family, settings and read notifications.
// Bookings, sessions, payments, nurse shifts and replacement requests change only through the server's
// booking actions (POST /api/app/act), so a family cannot write a price, a payment or a nurse's shift.
// Email and mobile stay as the account has them (they are how people sign in). New requests from Profile
// (e.g. delete my account, IDs "Q-<time>") are added. Booking, session, payment and enquiry numbers are shared by
// all families, so the app can never choose one: the counter stays as the server has it, and other IDs are refused.
export async function saveProfile(conn, id, data, stored) {
  const state = Object.fromEntries(STATE_KEYS.filter((k) => k in data).map((k) => [k, data[k]]));
  state.customer = { ...(data.customer ?? {}), id, email: stored.customer?.email ?? '', mobile: stored.customer?.mobile ?? '' };
  state.counter = Number(stored.counter) || 0; // only the server's booking actions move it on
  state.careTeam = stored.careTeam ?? []; // changed by bookings, not by the app
  const area = data.addresses?.[0]?.area ?? null;
  await conn.query('UPDATE customers SET name = ?, area = ?, state = ?, version = version + 1 WHERE id = ?',
    [String(state.customer.name ?? 'Customer').slice(0, 120), area, JSON.stringify(state), id]);
  // New requests from the profile screens (e.g. delete my account): at most 5 a save, 10 open in all, each under 4 KB.
  const known = new Set((stored.enquiries ?? []).map((e) => e.id));
  const room = Math.max(0, 10 - (stored.enquiries ?? []).filter((e) => e.status === 'received').length);
  for (const e of (data.enquiries ?? []).filter((x) => /^Q-\d{1,15}$/.test(x?.id ?? '') && !known.has(x.id)).slice(0, Math.min(5, room))) {
    const { id: eid, status, createdAt, ...rest } = e;
    const json = JSON.stringify(rest);
    if (json.length > 4000) continue;
    await conn.query('INSERT IGNORE INTO enquiries (id, customer_id, status, created_at, data) VALUES (?,?,?,?,?)', [String(eid).slice(0, 40), id, 'received', String(createdAt ?? '').slice(0, 10), json]);
  }
  // Only this family's data changed: other families' phones do not reload (see appVersion); the dashboard does.
  await conn.query(`INSERT INTO meta (k, v) VALUES ('profiles', 1) ON DUPLICATE KEY UPDATE v = v + 1`);
}

// Runs fn(conn) in a transaction. Duplicate-shift errors become a readable message.
// Two families booking the same nurse at the same moment can make MySQL stop one of them ("deadlock"):
// that one is simply run again, and then sees the other booking and gets the readable message.
// CW_RETRY: the caller asks for a fresh run itself (another booking took the booking number meanwhile).
export async function tx(fn, tries = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await txOnce(fn);
    } catch (e) {
      if ((e.code === 'ER_LOCK_DEADLOCK' || e.code === 'ER_LOCK_WAIT_TIMEOUT' || e.code === 'CW_RETRY') && attempt < tries) {
        await new Promise((r) => setTimeout(r, 20 + Math.random() * 80));
        continue;
      }
      if (e.code === 'ER_DUP_ENTRY' && /one_shift_per_day/.test(e.message)) {
        throw Object.assign(new Error('That nurse is already booked on one of these days. Please choose another nurse.'), { status: 409 });
      }
      if (e.code === 'ER_DUP_ENTRY' && /one_account_per_(mobile|email)/.test(e.message)) {
        const what = /mobile/.test(e.message) ? 'mobile number' : 'email';
        throw Object.assign(new Error(`This ${what} already has an account. Please sign in.`), { status: 409 });
      }
      throw e;
    }
  }
}
async function txOnce(fn) {
  const conn = await db().getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    for (const run of conn.afterCommit ?? []) Promise.resolve().then(run).catch((e) => console.log('After commit:', e.message));
    return out;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.afterCommit = null; // pooled connection: nothing carries over to the next transaction
    conn.release();
  }
}

// Load → change with a pure function → save, for one customer, in one transaction. fn(data, conn): conn for extra locks.
export async function changeCustomer(id, fn) {
  return tx(async (conn) => {
    await conn.query('SELECT id FROM customers WHERE id = ? FOR UPDATE', [id]);
    const data = await loadCustomer(id, conn);
    if (!data) throw Object.assign(new Error('Customer not found.'), { status: 404 });
    const out = await fn(data, conn);
    if (out.error) throw Object.assign(new Error(out.error), { status: 400 });
    await saveCustomer(conn, id, out.db);
    return out;
  });
}

// --- what the phone app needs besides its own data -----------------------------------------
// Other families' bookings are shared only as busy dates and times: no names or addresses.
// Only from `from` (yesterday: a night shift then still needs its rest time) onwards; older days never matter.
// Times experts on the Cradlewell calendar are busy in their own Google Calendar, copied every 10 minutes by the
// experts dashboard (its xd_busy table: times only). [] when that table is not there (no experts dashboard).
export async function googleBusy(from, proId = null) {
  try {
    const [rows] = await db().query(`SELECT pro_id, date, start, end FROM xd_busy WHERE date >= ?${proId ? ' AND pro_id = ?' : ''}`, proId ? [from, proId] : [from]);
    return rows;
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return [];
    throw e;
  }
}

export async function sharedFor(customerId, from) {
  const pros = await loadPros();
  const [rows] = await db().query('SELECT * FROM nurse_shifts WHERE customer_id <> ? AND date >= ? ORDER BY date', [customerId, from]);
  const shifts = rows.map(shiftRow)
    .map(({ nurseId, date, start, end, shiftType }) => ({ nurseId, date, start, end, shiftType, customerId: 'other', bookingId: 'other' }));
  const [taken] = await db().query(`SELECT pro_id, date, start, end FROM sessions WHERE mode = 'online' AND status <> 'cancelled' AND customer_id <> ? AND date >= ?`, [customerId, from]);
  const [blocked] = await db().query('SELECT pro_id, date, start, end FROM expert_blocks WHERE date >= ?', [from]); // kept free by the care team
  const busy = [...taken, ...blocked, ...await googleBusy(from)];
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return {
    // The team without their private phone, email and nurse ID, and leave without its reason (e.g. "Medical").
    pros: pros.map(({ phone, email, staffId: _s, calKeySet: _k, ...p }) => (p.leave ? { ...p, leave: p.leave.map(({ from, to }) => ({ from, to, reason: 'Away' })) } : p)),
    services: customServices,
    packages: packageEdits,
    offers: allOffers.filter((o) => o.active && o.to >= from), // switched-off and ended offers stay in the dashboard
    nurseShifts: shifts,
    nurseLeaves: (await loadLeaves()).map(({ nurseId, from, to }) => ({ nurseId, from, to, reason: 'Away' })),
    externalExpertSlots: busy.map((r) => ({ proId: r.pro_id, date: r.date, time: r.start, duration: toMin(r.end) - toMin(r.start) })),
  };
}

export async function currentVersion() {
  const [[row]] = await db().query(`SELECT v FROM meta WHERE k = 'version'`);
  return Number(row.v);
}

// What a family's phone watches: changes everyone shares (bookings, team, leave, check-ins) plus its own data.
// A profile change of another family does not change it, so phones do not all reload at once.
export async function appVersion(customerId) {
  const [[r]] = await db().query(`SELECT (SELECT v FROM meta WHERE k = 'version') AS g, (SELECT version FROM customers WHERE id = ?) AS c`, [customerId]);
  return `${r.g}.${r.c ?? 0}`;
}
// What the dashboard watches: everything, profile changes included.
export async function adminVersion() {
  const [[r]] = await db().query(`SELECT (SELECT v FROM meta WHERE k = 'version') AS g, (SELECT v FROM meta WHERE k = 'profiles') AS p`);
  return `${r.g}.${r.p ?? 0}`;
}
