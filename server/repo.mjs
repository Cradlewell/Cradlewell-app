// Reads and writes the app's data shape (the same "db" object the phone app uses) from MySQL.
import { db, rowToPro, insertBooking, insertSession, insertPayment, bumpVersion } from './db.mjs';
import { setCatalog } from '../src/lib/catalog.js';

const STATE_KEYS = ['schema', 'persona', 'loggedIn', 'demoClock', 'customer', 'addresses', 'family', 'notifications', 'careTeam', 'settings', 'counter'];

const shiftRow = (r) => ({
  nurseId: r.nurse_id, date: r.date, start: r.start, end: r.end, shiftType: r.shift_type, customerId: r.customer_id, bookingId: r.booking_id,
  ...(r.original_nurse_id ? { originalNurseId: r.original_nurse_id, coverReason: r.cover_reason } : {}),
});

// --- professionals ------------------------------------------------------------------------
export async function loadPros() {
  const [rows] = await db().query('SELECT * FROM professionals ORDER BY sort_order, id');
  const [leaves] = await db().query('SELECT * FROM leaves');
  const list = rows.map((r) => rowToPro(r, leaves));
  setCatalog(list); // the shared booking rules on the server see the same team
  return list;
}

export async function loadLeaves() {
  const [rows] = await db().query(`SELECT l.* FROM leaves l JOIN professionals p ON p.id = l.pro_id WHERE p.kind = 'nurse' ORDER BY from_date`);
  return rows.map((l) => ({ id: l.id, nurseId: l.pro_id, from: l.from_date, to: l.to_date, reason: l.reason, kind: l.kind }));
}

export async function allShifts(conn = db()) {
  const [rows] = await conn.query('SELECT * FROM nurse_shifts ORDER BY date');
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
    payments: payments.map((r) => ({ id: r.id, bookingId: r.booking_id, amount: r.amount, method: r.method, status: r.status, date: r.date, invoiceNo: r.invoice_no, demo: true })),
    replacementRequests: requests.map((r) => ({ id: r.id, bookingId: r.booking_id, nurseId: r.nurse_id, reason: r.reason, details: r.details ?? '',
      when: r.when_type, date: r.from_date, status: r.status, createdAt: r.created_at, resolvedAt: r.resolved_at, newNurseId: r.new_nurse_id })),
    enquiries: enquiries.map((r) => ({ ...r.data, id: r.id, status: r.status, createdAt: r.created_at })),
    nurseShifts: shifts.map(shiftRow),
  };
}

// Replaces everything stored for one customer with `data` (inside the caller's transaction).
// The UNIQUE (nurse_id, date) key makes MySQL refuse a nurse booked twice on one day.
export async function saveCustomer(conn, id, data) {
  const state = Object.fromEntries(STATE_KEYS.filter((k) => k in data).map((k) => [k, data[k]]));
  const c = data.customer ?? {};
  const area = data.addresses?.[0]?.area ?? null;
  await conn.query(`INSERT INTO customers (id, name, mobile, email, area, state, version) VALUES (?,?,?,?,?,?,1)
    ON DUPLICATE KEY UPDATE name = VALUES(name), mobile = VALUES(mobile), email = VALUES(email), area = VALUES(area), state = VALUES(state), version = version + 1`,
  [id, c.name ?? 'Customer', c.mobile ?? null, c.email ?? null, area, JSON.stringify(state)]);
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

// Runs fn(conn) in a transaction. Duplicate-shift errors become a readable message.
export async function tx(fn) {
  const conn = await db().getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY' && /one_shift_per_day/.test(e.message)) {
      const err = new Error('That nurse is already booked on one of these days. Please choose another nurse.');
      err.status = 409;
      throw err;
    }
    throw e;
  } finally {
    conn.release();
  }
}

// Load → change with a pure function → save, for one customer, in one transaction.
export async function changeCustomer(id, fn) {
  return tx(async (conn) => {
    await conn.query('SELECT id FROM customers WHERE id = ? FOR UPDATE', [id]);
    const data = await loadCustomer(id, conn);
    if (!data) throw Object.assign(new Error('Customer not found.'), { status: 404 });
    const out = await fn(data);
    if (out.error) throw Object.assign(new Error(out.error), { status: 400 });
    await saveCustomer(conn, id, out.db);
    return out;
  });
}

// --- what the phone app needs besides its own data -----------------------------------------
// Other families' bookings are shared only as busy dates and times: no names or addresses.
export async function sharedFor(customerId) {
  const pros = await loadPros();
  const shifts = (await allShifts()).filter((s) => s.customerId !== customerId)
    .map(({ nurseId, date, start, end, shiftType }) => ({ nurseId, date, start, end, shiftType, customerId: 'other', bookingId: 'other' }));
  const [busy] = await db().query(`SELECT pro_id, date, start, end FROM sessions WHERE mode = 'online' AND status <> 'cancelled' AND customer_id <> ?`, [customerId]);
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return {
    pros,
    nurseShifts: shifts,
    nurseLeaves: (await loadLeaves()).map(({ nurseId, from, to, reason }) => ({ nurseId, from, to, reason })),
    externalExpertSlots: busy.map((r) => ({ proId: r.pro_id, date: r.date, time: r.start, duration: toMin(r.end) - toMin(r.start) })),
  };
}

export async function currentVersion() {
  const [[row]] = await db().query(`SELECT v FROM meta WHERE k = 'version'`);
  return Number(row.v);
}
