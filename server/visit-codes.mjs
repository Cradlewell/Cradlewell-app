// Check-in and check-out PINs for home nursing visits.
// The family's app shows a 4-digit PIN for a visit: the check-in PIN from 1 hour before the shift starts until it ends,
// then, only once the nurse has checked in, a different check-out PIN from 1 hour before the shift ends until it is entered.
// The server accepts each PIN from its opening time, with no closing time.
// A PIN not entered 3 hours after the shift ends (MISSED_PIN_AFTER_MIN) also goes to the care team (Missed PINs in the
// dashboard, with both PINs), and the visit stays on the family's Home until both are entered. While a nurse has a
// missed or unfinished visit to a family, the family's app shows no PINs for her later visits there ("held"); those
// PINs are in the dashboard too. A backup or new nurse's visits have their own PINs as usual and are not held up.
// Visits before PINS_REQUIRED_FROM (or the nurse was away and no backup came) are never missed and never hold others.
// A nurse app can check it with POST /api/app/nurse/check (the Cradlewell Nurse app does not ask for it yet).
// A PIN belongs to the visit (booking + date), not to a nurse: if a backup nurse replaces the usual one, the same PINs
// work for the backup nurse only.
// PINs are not stored: they are worked out from the booking, the date, the step and a secret in .env.local.
// Check-in and check-out times are kept in shift_checks.
import { createHmac, randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { db, ENV_FILE } from './db.mjs'; // also loads .env.local
import { addDays, absMin, pinOpensAbs, shiftEndAbs, fmtTime, fromMin } from '../src/lib/dates.js';
import { PIN_OPENS_BEFORE_MIN, MISSED_PIN_AFTER_MIN } from '../src/config.js';
import { loadLeaves } from './repo.mjs';
import { coveringFor } from '../src/lib/cover.js';

// The nurse a visit's nurse is a backup for, or null (one rule for the whole app: coveringFor).
const coverOfRow = (r) => coveringFor({ nurseId: r.nurse_id, originalNurseId: r.original_nurse_id, coverReason: r.cover_reason });

// The first day whose visits must have both PINs entered (older visits are never "missed"). A test server can set
// PINS_REQUIRED_FROM in its environment.
const pinsFrom = () => process.env.PINS_REQUIRED_FROM || '2026-12-11';

if (!process.env.VISIT_CODE_SECRET) {
  process.env.VISIT_CODE_SECRET = randomBytes(24).toString('base64url');
  appendFileSync(ENV_FILE, `\n# Secret behind the nurse check-in / check-out PINs (local only, not committed)\nVISIT_CODE_SECRET=${process.env.VISIT_CODE_SECRET}\n`);
}

const STEPS = ['check-in', 'check-out'];
const SALT = { 'check-in': 'start', 'check-out': 'end' }; // 'start' keeps the check-in PINs families already saw

function visitPin(bookingId, date, step = 'check-in') {
  const h = createHmac('sha256', process.env.VISIT_CODE_SECRET).update(`${bookingId}|${date}|${SALT[step]}`).digest();
  return String(h.readUInt32BE(0) % 10000).padStart(4, '0');
}

// Visits (nurse_shifts rows with their check-in / check-out times), cancelled bookings left out. by: 'customer' | 'nurse' | 'all'.
async function shiftRows(by, id, from, to) {
  const [rows] = await db().query(`SELECT s.*, c.checked_in_at, c.checked_out_at, a.arrived_at, cu.name AS family, cu.mobile, b.option_label, b.data
    FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date
    LEFT JOIN nurse_arrivals a ON a.booking_id = s.booking_id AND a.date = s.date
    LEFT JOIN customers cu ON cu.id = s.customer_id LEFT JOIN bookings b ON b.id = s.booking_id
    WHERE ${by === 'all' ? '? IS NULL' : `s.${by === 'nurse' ? 'nurse_id' : 'customer_id'} = ?`} AND s.date BETWEEN ? AND ? AND (b.status IS NULL OR b.status <> 'cancelled')
    ORDER BY s.date, s.start`, [id, from, to]);
  return rows;
}

// Adds to each visit: step ('check-in' | 'check-out' | null when checked out), missed (the shift is over and that PIN was
// not entered), blocked (the same nurse has an earlier visit to this family with a PIN not entered) and opens (absMin).
async function withStates(rows, now) {
  const leaves = await loadLeaves();
  const from = pinsFrom();
  const nowAbs = absMin(now.date, now.time);
  const away = (r) => !r.original_nurse_id && leaves.some((l) => l.nurseId === r.nurse_id && r.date >= l.from && r.date <= l.to);
  const waiting = new Map(); // customer|nurse -> date of the earliest visit with a PIN not entered
  return rows.map((r) => {
    const step = r.checked_out_at ? null : r.checked_in_at ? 'check-out' : 'check-in';
    const counts = r.date >= from && !away(r);
    const key = `${r.customer_id}|${r.nurse_id}`;
    const blockedBy = step ? waiting.get(key) ?? null : null;
    if (step && counts && !waiting.has(key)) waiting.set(key, r.date);
    const s = { date: r.date, start: r.start, end: r.end };
    const endsAbs = shiftEndAbs(r.date, r.start, r.end);
    // The family's app may show the due PIN until: the end of the shift (check-in), it is entered (check-out).
    const closes = step === 'check-in' ? endsAbs : Infinity;
    return { ...r, step, blockedBy, required: counts, missed: !!step && counts && nowAbs >= endsAbs,
      toCareTeam: !!step && counts && nowAbs >= endsAbs + MISSED_PIN_AFTER_MIN,
      opens: step ? pinOpensAbs(s, step, PIN_OPENS_BEFORE_MIN) : null, closes, endsAbs };
  });
}
// The first day read: PINS_REQUIRED_FROM, but never more than 60 days back (older visits no longer count as missed or hold
// later PINs), and always yesterday (a night shift may still be going).
const earliest = (today) => [pinsFrom(), addDays(today, -60), addDays(today, -1)].sort()[1];

// For the family's app: missed visits, finished visits (the calendar shows them green), yesterday's (a night shift may still be going), today's and tomorrow's.
// step: which PIN is due ('check-in', 'check-out', or null once the nurse has checked out). pin: null while held or
// after the app stops showing it (see the top); the app itself waits for the opening time.
// missed: the shift is over and that PIN is still to be entered. required: the visit can be missed (see the top). blockedBy: the date of the same nurse's earlier visit
// whose PINs must be entered first.
export async function familyPins(customerId, today, now = { date: today, time: '00:00' }) {
  const rows = await withStates(await shiftRows('customer', customerId, earliest(today), addDays(today, 1)), now);
  return rows.filter((r) => r.date >= addDays(today, -1) || r.missed || r.checked_out_at).map((r) => ({
    bookingId: r.booking_id, date: r.date, start: r.start, end: r.end, nurseId: r.nurse_id, step: r.step,
    pin: r.step && !r.blockedBy && nowAbsOf(now) < r.closes ? visitPin(r.booking_id, r.date, r.step) : null, missed: r.missed, required: r.required, blockedBy: r.blockedBy,
    checkedInAt: r.checked_in_at ?? null, checkedOutAt: r.checked_out_at ?? null, arrivedAt: r.arrived_at ?? null }));
}

const nowAbsOf = (now) => absMin(now.date, now.time);

// For the dashboard (Missed PINs): visits with a PIN still not entered 3 hours after the shift ended, and visits whose
// PINs the family's app holds back because the same nurse has an earlier visit there not finished (from 1 hour before
// they start). Oldest first, with both PINs. why: 'missed' | 'held'.
export async function missedPins(now) {
  const rows = await withStates(await shiftRows('all', null, earliest(now.date), addDays(now.date, 1)), now);
  const startsAbs = (r) => absMin(r.date, r.start);
  return rows.filter((r) => r.toCareTeam || (r.blockedBy && nowAbsOf(now) >= startsAbs(r) - PIN_OPENS_BEFORE_MIN)).map((r) => ({
    bookingId: r.booking_id, date: r.date, start: r.start, end: r.end, nurseId: r.nurse_id, customerId: r.customer_id,
    family: r.family ?? r.customer_id, familyPhone: r.mobile ?? '', step: r.step, why: r.toCareTeam ? 'missed' : 'held', blockedBy: r.blockedBy,
    checkInPin: visitPin(r.booking_id, r.date, 'check-in'), checkOutPin: visitPin(r.booking_id, r.date, 'check-out'),
    checkedInAt: r.checked_in_at?.slice(11, 16) ?? null }));
}

// For the dashboard's "Today's nurse check-ins": which of today's visits have their PINs held back (and since when).
export async function heldVisits(now) {
  const rows = await withStates(await shiftRows('all', null, earliest(now.date), now.date), now);
  return rows.filter((r) => r.blockedBy).map((r) => ({ bookingId: r.booking_id, date: r.date, blockedBy: r.blockedBy }));
}

// For the nurse's screens: her missed visits, and her visits from yesterday (a night shift may still be going) to 2 weeks
// ahead, with the family's name, phone and address, and whether check-in or check-out is open now.
// step: 'check-in' | 'check-out' | 'done'. open: the PIN can be entered now (from 1 hour before start / end).
export async function nurseVisits(nurseId, now) {
  const rows = await withStates(await shiftRows('nurse', nurseId, earliest(now.date), addDays(now.date, 14)), now);
  const nowAbs = absMin(now.date, now.time);
  const visits = rows.map((r) => {
    const step = r.step ?? 'done';
    const opens = r.opens;
    const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    const a = data?.address;
    return {
      bookingId: r.booking_id, date: r.date, start: r.start, end: r.end, shiftType: r.shift_type,
      coverFor: coverOfRow(r),
      customerId: r.customer_id, family: r.family ?? 'Family', familyPhone: r.mobile ?? '', care: r.option_label ?? 'Newborn nursing',
      address: a ? [a.line1, a.area, a.city].filter(Boolean).join(', ') : '',
      step, open: opens !== null && nowAbs >= opens, opensAt: opens === null ? null : fromMin(((opens % 1440) + 1440) % 1440),
      missed: r.missed, blockedBy: r.blockedBy,
      checkedInAt: r.checked_in_at?.slice(11, 16) ?? null, checkedOutAt: r.checked_out_at?.slice(11, 16) ?? null,
      endsAbs: r.endsAbs,
    };
  });
  // Older visits only while missed; yesterday's while a night shift is still going (or not yet checked out).
  return visits.filter((v) => v.date >= now.date || v.missed
    || (v.date === addDays(now.date, -1) && (v.step === 'check-out' || (v.step === 'check-in' && v.endsAbs > nowAbs))))
    .map(({ endsAbs: _e, ...v }) => v);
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
    throw fail(409, `${step === 'check-in' ? 'Check-in' : 'Check-out'} opens at ${fmtTime(fromMin(((opens % 1440) + 1440) % 1440))}, 1 hour before the shift ${step === 'check-in' ? 'starts' : 'ends'}.`);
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
      coverFor: coverOfRow(s) } };
}
