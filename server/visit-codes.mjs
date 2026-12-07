// Check-in and check-out PINs for home nursing visits.
// The family sees a 4-digit PIN for today's visit in their app: the check-in PIN until the nurse has checked in,
// then a different check-out PIN until she has checked out. The check-in PIN opens 1 hour before the shift starts
// and the check-out PIN 1 hour before it ends: the app shows it from then and the server accepts it from then. The nurse types it into the nurse app, which checks
// it with POST /api/app/visits/verify. A PIN belongs to the visit (booking + date), not to a nurse: if a backup
// nurse replaces the usual one, the same PINs work for the backup nurse only.
// PINs are not stored: they are worked out from the booking, the date, the step and a secret in .env.local.
// Check-in and check-out times are kept in shift_checks.
import { createHmac, randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { db, bumpVersion } from './db.mjs'; // also loads .env.local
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
  const t = tries.get(key);
  if (t?.until > Date.now()) throw fail(429, 'Too many wrong PINs. Please wait 10 minutes and try again.');
  const [[s]] = await db().query('SELECT * FROM nurse_shifts WHERE booking_id = ? AND date = ?', [bookingId, date]);
  if (!s) throw fail(404, 'No visit found for this booking and date.');
  if (s.nurse_id !== nurseId) throw fail(403, 'This visit is assigned to another nurse.');
  const [[c]] = await db().query('SELECT * FROM shift_checks WHERE booking_id = ? AND date = ?', [bookingId, date]);
  if (step === 'check-out' && !c?.checked_in_at) throw fail(409, 'Check in first: this visit has not started yet.');
  if (step === 'check-in' && c?.checked_out_at) throw fail(409, 'This visit is already finished.');
  const opens = pinOpensAbs(s, step, PIN_OPENS_BEFORE_MIN);
  if (absMin(now.date, now.time) < opens) {
    throw fail(409, `${step === 'check-in' ? 'Check-in' : 'Check-out'} opens at ${fmtTime(fromMin(((opens % 1440) + 1440) % 1440))}, 1 hour before the shift ${step === 'check-in' ? 'starts' : 'ends'}.`);
  }
  if (String(pin ?? '').trim() !== visitPin(bookingId, date, step)) {
    const x = t ?? { n: 0, until: 0 };
    x.n += 1;
    if (x.n >= 5) { x.n = 0; x.until = Date.now() + 10 * 60e3; }
    tries.set(key, x);
    return { ok: false, error: `That PIN is not right. Ask the family for the ${step} PIN shown in their Cradlewell app.` };
  }
  tries.delete(key);
  const at = `${now.date} ${now.time}:00`;
  const already = step === 'check-in' ? !!c?.checked_in_at : !!c?.checked_out_at;
  if (!already) {
    if (step === 'check-in') {
      await db().query('INSERT INTO shift_checks (booking_id, date, checked_in_at, checked_in_by) VALUES (?,?,?,?)', [bookingId, date, at, nurseId]);
    } else {
      await db().query('UPDATE shift_checks SET checked_out_at = ?, checked_out_by = ? WHERE booking_id = ? AND date = ?', [at, nurseId, bookingId, date]);
    }
    await bumpVersion(); // the family's app picks up the next PIN
  }
  const [[done]] = await db().query('SELECT * FROM shift_checks WHERE booking_id = ? AND date = ?', [bookingId, date]);
  return { ok: true, step, already, checkedInAt: done.checked_in_at, checkedOutAt: done.checked_out_at,
    visit: { bookingId, date, nurseId: s.nurse_id, customerId: s.customer_id, start: s.start, end: s.end, shiftType: s.shift_type,
      coverFor: s.original_nurse_id ?? null } };
}
