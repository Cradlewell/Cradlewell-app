// Check-in and check-out PINs for home nursing visits.
// The family sees a 4-digit PIN for today's visit in their app: the check-in PIN until the nurse has checked in,
// then a different check-out PIN until she has checked out. The check-in PIN opens PIN_OPENS_BEFORE_MIN (30) minutes before the shift
// starts and the check-out PIN 30 minutes before it ends: the app shows it from then and the server accepts it from then. The nurse, signed in to
// the Cradlewell nurse app, types it on her visit, which checks it with POST /api/app/nurse/check. A PIN belongs to the visit (booking + date), not to a nurse: if a backup
// nurse replaces the usual one, the same PINs work for the backup nurse only.
// PINs are not stored: they are worked out from the booking, the date, the step and a secret in .env.local.
// Check-in and check-out times are kept in shift_checks.
import { createHmac, randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { db } from './db.mjs'; // also loads .env.local
import { addDays, absMin, pinOpensAbs, fmtTime, fromMin } from '../src/lib/dates.js';
import { PIN_OPENS_BEFORE_MIN } from '../src/config.js';

if (!process.env.VISIT_CODE_SECRET) {
  process.env.VISIT_CODE_SECRET = randomBytes(24).toString('base64url');
  appendFileSync('.env.local', `\n# Secret behind the nurse check-in / check-out PINs (local only, not committed)\nVISIT_CODE_SECRET=${process.env.VISIT_CODE_SECRET}\n`);
}

const STEPS = ['check-in', 'check-out'];
const SALT = { 'check-in': 'start', 'check-out': 'end' }; // 'start' keeps the check-in PINs families already saw

function visitPin(bookingId, date, step = 'check-in') {
  const h = createHmac('sha256', process.env.VISIT_CODE_SECRET).update(`${bookingId}|${date}|${SALT[step]}`).digest();
  return String(h.readUInt32BE(0) % 10000).padStart(4, '0');
}

// For the family's app: the visits that are completed, meaning the nurse confirmed both the check-in and the check-out PIN.
export async function familyDone(customerId) {
  const [rows] = await db().query(`SELECT c.booking_id, c.date FROM shift_checks c
    JOIN nurse_shifts s ON s.booking_id = c.booking_id AND s.date = c.date
    WHERE s.customer_id = ? AND c.checked_in_at IS NOT NULL AND c.checked_out_at IS NOT NULL`, [customerId]);
  return rows.map((r) => ({ bookingId: r.booking_id, date: r.date }));
}

// For the family's app: yesterday's (a night shift may still be going), today's and tomorrow's visits.
// step: which PIN to show now ('check-in', 'check-out', or null once the nurse has checked out).
export async function familyPins(customerId, today) {
  const [rows] = await db().query(`SELECT s.booking_id, s.date, s.start, s.end, s.nurse_id, c.checked_in_at, c.checked_out_at
    FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date
    WHERE s.customer_id = ? AND s.date BETWEEN ? AND ?`, [customerId, addDays(today, -1), addDays(today, 1)]);
  return rows.map((r) => {
    const step = r.checked_out_at ? null : r.checked_in_at ? 'check-out' : 'check-in';
    return { bookingId: r.booking_id, date: r.date, start: r.start, end: r.end, nurseId: r.nurse_id, step, pin: step ? visitPin(r.booking_id, r.date, step) : null,
      checkedInAt: r.checked_in_at ?? null, checkedOutAt: r.checked_out_at ?? null };
  });
}

// For the nurse's screens: her visits from yesterday (a night shift may still be going) to 2 weeks ahead,
// with the family's name, phone and address, and whether check-in or check-out is open now.
// step: 'check-in' | 'check-out' | 'done'. open: the PIN can be entered now (from 30 minutes before start / end).
export async function nurseVisits(nurseId, now) {
  const [rows] = await db().query(`SELECT s.booking_id, s.date, s.start, s.end, s.shift_type, s.customer_id, s.original_nurse_id, op.name AS cover_name,
      c.checked_in_at, c.checked_out_at, cu.name AS family, cu.mobile, b.option_label, b.data
    FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date
    LEFT JOIN customers cu ON cu.id = s.customer_id LEFT JOIN bookings b ON b.id = s.booking_id LEFT JOIN professionals op ON op.id = s.original_nurse_id
    WHERE s.nurse_id = ? AND s.date BETWEEN ? AND ? ORDER BY s.date, s.start`, [nurseId, addDays(now.date, -1), addDays(now.date, 14)]);
  const nowAbs = absMin(now.date, now.time);
  const visits = rows.map((r) => {
    const s = { date: r.date, start: r.start, end: r.end };
    const step = r.checked_out_at ? 'done' : r.checked_in_at ? 'check-out' : 'check-in';
    const opens = step === 'done' ? null : pinOpensAbs(s, step, PIN_OPENS_BEFORE_MIN);
    const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    const a = data?.address;
    return {
      bookingId: r.booking_id, date: r.date, start: r.start, end: r.end, shiftType: r.shift_type, coverFor: r.original_nurse_id ?? null, coverForName: r.cover_name ?? null,
      family: r.family ?? 'Family', familyPhone: r.mobile ?? '', care: r.option_label ?? 'Newborn nursing',
      address: a ? [a.line1, a.area, a.city].filter(Boolean).join(', ') : '',
      step, open: opens !== null && nowAbs >= opens, opensAt: opens === null ? null : fromMin(((opens % 1440) + 1440) % 1440),
      checkedInAt: r.checked_in_at?.slice(11, 16) ?? null, checkedOutAt: r.checked_out_at?.slice(11, 16) ?? null,
      endsAbs: pinOpensAbs(s, 'check-out', 0),
    };
  });
  // Yesterday's visits only while a night shift is still going (or not yet checked out).
  return visits.filter((v) => v.date !== addDays(now.date, -1) || v.step === 'check-out' || (v.step === 'check-in' && v.endsAbs > nowAbs))
    .map(({ endsAbs: _e, ...v }) => v);
}

// For the nurse's Schedule and Attendance: one month (YYYY-MM) of her visits with the check-in / check-out times,
// and her leaves that touch the month. Times are HH:MM; a visit is completed when both times are set.
export async function nurseMonth(nurseId, month) {
  const from = `${month}-01`;
  const to = addDays(addDays(from, 31).slice(0, 7) + '-01', -1); // last day of the month
  const [rows] = await db().query(`SELECT s.booking_id, s.date, s.start, s.end, s.original_nurse_id, op.name AS cover_name,
      c.checked_in_at, c.checked_out_at, cu.name AS family, b.option_label, b.data
    FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date
    LEFT JOIN customers cu ON cu.id = s.customer_id LEFT JOIN bookings b ON b.id = s.booking_id LEFT JOIN professionals op ON op.id = s.original_nurse_id
    WHERE s.nurse_id = ? AND s.date BETWEEN ? AND ? ORDER BY s.date, s.start`, [nurseId, from, to]);
  const [leaves] = await db().query('SELECT from_date, to_date, kind, reason FROM leaves WHERE pro_id = ? AND from_date <= ? AND to_date >= ? ORDER BY from_date',
    [nurseId, to, from]);
  return {
    month,
    visits: rows.map((r) => {
      const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
      return {
        bookingId: r.booking_id, date: r.date, start: r.start, end: r.end, coverFor: r.original_nurse_id ?? null, coverForName: r.cover_name ?? null,
        family: r.family ?? 'Family', care: r.option_label ?? 'Newborn nursing', area: data?.address?.area ?? '',
        checkedInAt: r.checked_in_at?.slice(11, 16) ?? null, checkedOutAt: r.checked_out_at?.slice(11, 16) ?? null,
        checkedOutOn: r.checked_out_at?.slice(0, 10) ?? null,
      };
    }),
    leaves: leaves.map((l) => ({ from: l.from_date, to: l.to_date, kind: l.kind, reason: l.reason })),
  };
}

// Wrong PINs: 5 tries per visit and step, then 10 minutes' wait (4 digits must not be guessable).
const tries = new Map();

// Checks a PIN typed by a nurse and records the check-in or check-out.
// Body: { bookingId, date, nurseId, pin, step: 'check-in' | 'check-out' } (step defaults to check-in).
// Only the nurse assigned to that visit now (usual or backup) is accepted. now: { date, time } in IST.
export async function verifyPin({ bookingId, date, nurseId, pin, step = 'check-in' }, now) {
  const fail = (status, error) => Object.assign(new Error(error), { status });
  if (!bookingId || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !nurseId) throw fail(400, 'bookingId, date and nurseId are required.');
  if (!STEPS.includes(step)) throw fail(400, "step must be 'check-in' or 'check-out'.");
  const key = `${bookingId}|${date}|${step}`;
  if (tries.get(key)?.until > Date.now()) throw fail(429, 'Too many wrong PINs. Please wait 10 minutes and try again.');
  const [[s]] = await db().query('SELECT * FROM nurse_shifts WHERE booking_id = ? AND date = ?', [bookingId, date]);
  if (!s) throw fail(404, 'No visit found for this booking and date.');
  if (s.nurse_id !== nurseId) throw fail(403, 'This visit is assigned to another nurse.');
  const [[c]] = await db().query('SELECT * FROM shift_checks WHERE booking_id = ? AND date = ?', [bookingId, date]);
  if (step === 'check-out' && !c?.checked_in_at) throw fail(409, 'Check in first: this visit has not started yet.');
  if (step === 'check-in' && c?.checked_out_at) throw fail(409, 'This visit is already finished.');
  const opens = pinOpensAbs(s, step, PIN_OPENS_BEFORE_MIN);
  if (absMin(now.date, now.time) < opens) {
    throw fail(409, `${step === 'check-in' ? 'Check-in' : 'Check-out'} opens at ${fmtTime(fromMin(((opens % 1440) + 1440) % 1440))}, ${PIN_OPENS_BEFORE_MIN} minutes before the shift ${step === 'check-in' ? 'starts' : 'ends'}.`);
  }
  // Read, counted and compared in one step (no waiting in between), so PINs sent at the same moment
  // cannot all get past the limit: the 6th one sees the wait.
  const t = tries.get(key) ?? { n: 0, until: 0 };
  if (t.until > Date.now()) throw fail(429, 'Too many wrong PINs. Please wait 10 minutes and try again.');
  if (String(pin ?? '').trim() !== visitPin(bookingId, date, step)) {
    t.n += 1;
    if (t.n >= 5) { t.n = 0; t.until = Date.now() + 10 * 60e3; }
    tries.set(key, t);
    if (tries.size > 5000) for (const [k, v] of tries) if (v.until <= Date.now() && !v.n) tries.delete(k);
    return { ok: false, error: `That PIN is not right. Ask the family for the ${step} PIN shown in their Cradlewell app.` };
  }
  tries.delete(key);
  const at = `${now.date} ${now.time}:00`;
  const already = step === 'check-in' ? !!c?.checked_in_at : !!c?.checked_out_at;
  if (!already) {
    if (step === 'check-in') {
      await db().query('INSERT IGNORE INTO shift_checks (booking_id, date, checked_in_at, checked_in_by) VALUES (?,?,?,?)', [bookingId, date, at, nurseId]);
    } else {
      await db().query('UPDATE shift_checks SET checked_out_at = ?, checked_out_by = ? WHERE booking_id = ? AND date = ? AND checked_out_at IS NULL', [at, nurseId, bookingId, date]);
    }
    // Only this family's app (it shows the next PIN) and the dashboard reload, not every family's phone.
    await db().query('UPDATE customers SET version = version + 1 WHERE id = ?', [s.customer_id]);
    await db().query(`INSERT INTO meta (k, v) VALUES ('profiles', 1) ON DUPLICATE KEY UPDATE v = v + 1`);
  }
  const [[done]] = await db().query('SELECT * FROM shift_checks WHERE booking_id = ? AND date = ?', [bookingId, date]);
  return { ok: true, step, already, checkedInAt: done.checked_in_at, checkedOutAt: done.checked_out_at,
    visit: { bookingId, date, nurseId: s.nurse_id, customerId: s.customer_id, start: s.start, end: s.end, shiftType: s.shift_type,
      coverFor: s.original_nurse_id ?? null } };
}
