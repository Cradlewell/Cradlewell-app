// Pure booking operations on the demo database. Each returns a new db object.
// In production these run server-side (Supabase) with verified payment webhooks.
import { getConsultOption, getNursingPackage, getPerson, getService, packagePrice, pregnancyPackages, pregnancySelection, PACKAGE_SERVICE_ID, groupClass, classAt, calTimedClass, calClass, classForCount, classValidDays, classTimes, sessionMinutes, expertIncludes, yogaSwapOptions, swapFrom, swapWhat, expertsForService, nurses, CLASS_SERVICES, shiftOptionsFor } from './catalog.js';
import { slotState, onLeave, clashesWithMine } from './slots.js';
import { withOffer, nursingTarget } from './offers.js';
import { isHashboardUid } from './callink.js';
import { checkNurse, validateRange, earliestStart, MAX_RANGE_DAYS } from './nursing.js';
import { addDays, dow, fmtDate, fmtTime, fmtRange, fmtDateRuns, toMin, fromMin, absMin, shiftEndAbs } from './dates.js';
import { DEMO_MEET_URL, RESERVATION_MINUTES, SHIFT_OPTIONS, RESCHEDULE_CUTOFF_MIN, MAX_NURSES_AT_ONCE, MAX_RESCHEDULES } from '../config.js';

// Notifications: only unread ones from the last 3 days are shown; one disappears as soon as it is read (opened, or
// Mark all read). Read ones are kept, hidden, until they are 3 days old, so the server does not send the same one again.
const NOTIF_KEEP_MIN = 3 * 1440;
// One the family must tap OK on (mustAck) stays until they do, however old.
const recent = (list, now) => (list ?? []).filter((n) => (n.mustAck && !n.read) || absMin(now.date, now.time) - absMin(n.date, n.time) < NOTIF_KEEP_MIN);
export const currentNotifications = (list, now) => recent(list, now).filter((n) => !n.read);

// Notifications saved before the messages were shortened (14 Dec 2026) still hold the long wording: show them short.
// shortcut: notifications only show for 3 days, so this can be deleted after 17 Dec 2026.
const SHORTER = [
  [/^(.+?) is unavailable (on .+?)\. (.+?) will come instead, at the usual shift time\..*$/, '$3 will cover for $1 $2.'],
  [/^(.+?) is your new nurse from (?:\w+, )?(\d+ \w{3})\w*\. Same shift timings\..*$/, '$1 is your new nurse from $2.'],
  [/^You swapped your \d+ yoga classes for /, 'Swapped for '],
  [/^(.+?) will care for your baby from (?:\w+, )?(\d+ \w{3})\w*(?: \d{4})? \((.+)\)\.$/, '$1 starts $2, $3.'],
  [/ received for (.+?)( \(demo payment\))?\.$/, (_, w, d) => ' paid for ' + w + (d ? ' (demo)' : '') + '.'],
  [/^(.+?) with (.+?) on (\d+ \w{3})\w* at (.+?) \(\+(\d+) more sessions\)\.$/, (_, t, p, d, h, k) => (+k + 1) + ' sessions with ' + p + ' from ' + d + ', ' + h + '.'],
  [/^(.+?) with (.+?) on (\d+ \w{3})\w* at ([^()]+?)(?: \(.+\))?\.$/, '$1 with $2, $3, $4.'],
  [/^Your (.+?) with .+? moved to (\d+ \w{3})\w* at (.+)\.$/, '$1 moved to $2, $3.'],
  [/^(\d+) [\w ]+ classes with [^,]+, .*$/, '$1 classes booked.'],
  [/^Newborn nursing with (.+?) now continues .*?(\d+ \w{3})\w*\.$/, 'Nursing with $1 now runs till $2.'],
  [/^(.+?) will be with your baby on /, '$1, '],
  [/^Ananya S\. will review your request and arrange a suitable nurse( from [^.]+)?(?: as soon as possible)?\.$/, (_, f) => "We'll arrange a new nurse" + (f ?? ' soon') + '.'],
  [/^The care team reviewed your request and your current nurse will continue\.$/, 'Your current nurse will continue.'],
  [/^Ananya S\. is your care coordinator\. /, ''],
  [/will call you to plan nursing care for after discharge/, 'will call you soon'],
  [/(Garbha Samskar) classes are on (.+?), \d+ \w+ – [^.]+\./, '$1: $2.'],
  [/^([^:.]+): choose a date and time for each consultation in My Bookings/, '$1 is booked. Choose your session times in My Bookings'],
  [/choose a date and time for each consultation in My Bookings/i, 'Choose your session times in My Bookings'],
  [/Prenatal yoga classes are on [^:]+: choose your first class in My Bookings\./, 'Choose your session times in My Bookings.'],
  [/will call you to arrange your yoga classes/, 'will call about yoga'],
];
export function shortNotification(n) {
  if (n.type === 'schedule' && / includes /.test(n.body ?? '')) return /Choose a date and time/.test(n.body) ? 'Choose your session times in My Bookings.' : 'Choose your first yoga class in My Bookings.';
  return SHORTER.reduce((s, [re, to]) => s.replace(re, to), n.body ?? '');
}
// Marks notifications read (all when ids is null), noting when, and drops the ones that are past their time.
export const readNotifications = (list, ids, now) => recent(list, now)
  .map((n) => (!n.read && (ids === null || ids.includes(n.id)) ? { ...n, read: true, readAt: absMin(now.date, now.time) } : n));

export const expertCtx = (db, now) => ({ now, sessions: db.sessions, external: db.externalExpertSlots });

export const nurseCtx = (db, nowMs, excludeReservationId) => ({
  shifts: db.nurseShifts, leaves: db.nurseLeaves, reservations: db.reservations, nowMs, excludeReservationId,
});

export const shiftOption = (shiftType, shiftId) =>
  SHIFT_OPTIONS[shiftType]?.find((s) => s.id === shiftId) ?? SHIFT_OPTIONS[shiftType]?.[0];

// First day care can start for the chosen shift timing: today if it has not started yet, else tomorrow (never a Sunday).
export const firstCareDay = (now, n, pkg) => earliestStart(now, shiftOption(n.shiftType, n.shiftId)?.start, pkg.weeklyOff);
// The package rules for the chosen dates, with that first day. Checked again when paying (the time may have passed).
// Dates must be real calendar days ('2026-12-1' would sort before '2026-12-08' and pass the text comparisons).
// The timing must be one of the shift timings (an extension keeps the family's own timing, whatever package it takes).
export const nursingDatesError = (pkg, n, now, extension = false) => (pkg.shiftTypes && !pkg.shiftTypes.includes(n.shiftType)
  ? `${pkg.name} is not offered for ${n.shiftType === 'night' ? 'night' : 'day'} shifts. Please choose another package.`
  : !(extension ? SHIFT_OPTIONS[n.shiftType] ?? [] : shiftOptionsFor(pkg, n.shiftType)).some((t) => t.id === n.shiftId)
  ? 'That shift timing is no longer offered with this package. Please choose a timing again.'
  : !validDateTime(n.start, '00:00') || !validDateTime(n.end, '00:00')
  ? 'Choose the start and end dates again.'
  : validateRange(pkg, n.start, n.end, now.date, firstCareDay(now, n, pkg)));

// Turns the nursing part of a booking draft into an availability request.
export function nursingRequest(db, nursing) {
  const pkg = getNursingPackage(nursing.packageId);
  const shift = shiftOption(nursing.shiftType, nursing.shiftId);
  const address = db.addresses.find((a) => a.id === nursing.addressId) ?? db.addresses[0];
  const dates = [];
  for (let d = nursing.start, i = 0; d && d <= nursing.end && i < MAX_RANGE_DAYS; d = addDays(d, 1), i++) if (!pkg.weeklyOff.includes(dow(d))) dates.push(d);
  return {
    pkg, price: packagePrice(pkg, nursing.shiftType), start: nursing.start, end: nursing.end, dates,
    shiftType: nursing.shiftType, shiftStart: shift.start, shiftEnd: shift.end,
    area: address?.area, address,
  };
}

// A real calendar date ('2026-12-09', not '2026-12-9' or '2026-12-40') and a time ('09:30').
const validDateTime = (date, time) => /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && addDays(date, 0) === date && /^([01]\d|2[0-3]):[0-5]\d$/.test(time ?? '');

function bump(db) {
  const n = db.counter + 1;
  return [{ ...db, counter: n }, n];
}

// Booking numbers run in one sequence for the whole company: CW-BK-0001, CW-BK-0002, ... db.bookingSeq is the last
// number given; the server sets it from the database (locked) before a booking action and saves it after.
// null: this action may not create a booking.
function bookingNumber(db) {
  if (db.bookingSeq === null) throw new Error('This action cannot create a booking.');
  const n = (Number(db.bookingSeq) || 0) + 1;
  return [{ ...db, bookingSeq: n }, `CW-BK-${String(n).padStart(4, '0')}`];
}

const note = (db, n, type, title, body, link, now) => ({
  ...db,
  notifications: [{ id: `N-${n}-${type}`, type, title, body, date: now.date, time: now.time, link, read: false }, ...db.notifications],
});

// A new booking's payment and its "Payment successful" note. demo: simulated (the offline demo, or a server without
// Razorpay); the server passes demo: false for a real payment. The server replaces invoiceNo with the next number
// of its one running series (INV-000072, ...).
function addPayment(db, n, bookingId, amount, what, { now, method, demo = true }) {
  const id = `CW-P-${n}`;
  const next = { ...db, payments: [...db.payments, { id, bookingId, amount, method, status: 'paid', date: now.date, time: now.time, invoiceNo: `CW-INV-${n}`, demo }] };
  return note(next, n, 'payment', 'Payment successful', `₹${amount.toLocaleString('en-IN')} paid for ${what}${demo ? ' (demo)' : ''}.`, `/receipt/${id}`, now);
}

const addToTeam = (db, id) => (db.careTeam.includes(id) ? db : { ...db, careTeam: [...db.careTeam, id] });

// --- At most MAX_NURSES_AT_ONCE nurses for the same days -------------------------------
// The other nurses this family has booked on any of `dates` (cancelled bookings do not count; a package that has
// ended has no days left among them). Answers their names when one more nurse is not allowed, else null.
// nurseId: the nurse being chosen; she does not count against herself (the same nurse again, e.g. extending care).
// Rescue nights are one-off visits: they do not count, and a rescue nurse can be chosen whatever the limit.
export function nurseLimitReached(db, nurseId, dates) {
  const want = new Set(dates);
  const others = new Set(db.bookings
    .filter((b) => b.type === 'nursing' && b.status !== 'cancelled' && !b.rescueNight && b.proId !== nurseId && (b.dates ?? []).some((d) => want.has(d)))
    .map((b) => b.proId));
  return others.size >= MAX_NURSES_AT_ONCE ? [...others].map((id) => getPerson(id)?.name ?? 'a nurse') : null;
}
export const NURSE_LIMIT_MESSAGE = `You already have ${MAX_NURSES_AT_ONCE} nurses booked for these dates. Please select different dates.`;

// --- Temporary nurse reservation during checkout -------------------------------------

export function reserveNurse(db, nurseId, req, nowMs) {
  const full = nurseLimitReached(db, nurseId, req.dates);
  if (full) return { db, error: NURSE_LIMIT_MESSAGE };
  // One reservation per customer checkout: this customer's earlier holds (active, ended or released) are dropped.
  let next = { ...db, reservations: db.reservations.filter((r) => r.customerId !== db.customer.id) };
  const nurse = getPerson(nurseId);
  const ctx = nurseCtx(next, nowMs);
  const result = checkNurse(nurse, req, ctx);
  if (!result.available && !result.backupDates) return { db, error: `${nurse.name} is no longer available for these dates.` };
  const [db2, n] = bump(next);
  const reservation = {
    // The time makes the id unique even if the counter is reset by a refresh from the server (an old hold
    // with the same id would otherwise be found first, and the new hold would look ended).
    id: `CW-R-${n}-${nowMs.toString(36)}`, nurseId, customerId: db.customer.id, dates: req.dates, start: req.shiftStart, end: req.shiftEnd,
    status: 'active', expiresAt: nowMs + RESERVATION_MINUTES * 60000,
  };
  return { db: { ...db2, reservations: [...db2.reservations, reservation] }, reservation };
}

export function releaseReservation(db, id, status = 'released') {
  return { ...db, reservations: db.reservations.map((r) => (r.id === id && r.status === 'active' ? { ...r, status } : r)) };
}

export function expireReservations(db, nowMs) {
  if (!db.reservations.some((r) => r.status === 'active' && r.expiresAt <= nowMs)) return db;
  return { ...db, reservations: db.reservations.map((r) => (r.status === 'active' && r.expiresAt <= nowMs ? { ...r, status: 'expired' } : r)) };
}

// --- Price summary ---------------------------------------------------------------------

export function priceSummary(amount, discount = 0) {
  // discount: an offer from the admin dashboard. No taxes or other charges on top (prices include GST).
  return { fee: amount, discount, tax: 0, other: 0, total: amount - discount };
}

// --- Confirm after (simulated) payment --------------------------------------------------

export function confirmConsultBooking(db, draft, pay) {
  const { now } = pay;
  const pro = getPerson(draft.proId);
  const option = getConsultOption(draft.serviceId, draft.optionId, pro); // the expert's own price
  const service = getService(draft.serviceId);
  // draft.cal: the booking on Cal.com (the expert's real calendar), which decides the time. The server books it
  // only after this function has accepted the same draft once without it, so a refused payment never books.
  const cal = draft.cal;
  if (!option || !pro || !service) return { db, error: 'Please choose the session again.' };
  if (service.removed || service.active === false) return { db, error: `${service.name} can no longer be booked. Please choose another service.` };
  if (pro.active === false || !pro.services?.includes(service.id)) return { db, error: `${pro.name} does not offer this session now. Please choose another expert.` };
  // A group class: the sessions are the next class days at the class time, worked out here, not chosen.
  // draft.time: the class time the family chose. A class with one time is at that time, whatever the app sends.
  const g = cal ? null : groupClass(service.id);
  // Garbha Samskar with a teacher on Cal.com: weekly from the first class the family chose from her Cal.com times.
  const timed = !!g && calTimedClass(service.id, pro);
  // On the days for the number of classes bought (prenatal yoga: 8 on Tuesdays and Thursdays, ...).
  const cls = timed ? calClass(validDateTime(draft.date, draft.time) ? draft.date : null, draft.time, option.duration)
    : g && classForCount(classAt(g, draft.time || undefined) ?? (classTimes(g).length === 1 ? classAt(g) : null), service.id, option.sessions);
  if (g && !cls) return { db, error: 'Please choose the class time again.' };
  // The family picks the first class (draft.date, a class day); the others follow on the next class days.
  const firstClass = cls && validDateTime(draft.date, cls.start) && draft.date >= now.date && cls.days.includes(dow(draft.date)) ? draft.date : now.date;
  // draft.calOpen: the teacher's Cal.com free times (set by the server); draft.classCals: each class's seat on Cal.com.
  const classes = cls && classDates(db, now, cls, pro, option.sessions, addDays(firstClass, 365), service.name, firstClass, draft.calOpen ?? null);
  if (classes?.error) return { db, error: classes.error };
  if (timed && classes.dates[0] !== draft.date) return { db, error: 'That class time is no longer free. Please choose another.' };
  // Times come from the app; the number of sessions and their length come from the option that is paid for.
  // A pack of private sessions: only the first is booked now (see oneByOne below).
  const asked = cls ? classes.dates.map((d) => ({ date: d, start: cls.start })) : cal ? [{ date: cal.date, start: cal.start }]
    : [{ date: draft.date, start: draft.time }];
  if (cls && asked.length !== option.sessions) return { db, error: 'Not every session could be scheduled. Please choose the date and time again.' };
  // Prenatal yoga: every class (and any extra class for a missed one) within its valid days from the first class.
  const validDays = cls && classValidDays(service.id, option.sessions);
  const classUntil = validDays && addDays(classes.dates[0], validDays - 1);
  if (classUntil && classes.dates.at(-1) > classUntil) return { db, error: `The ${option.sessions} classes do not fit in ${validDays} days from ${fmtDate(classes.dates[0], 'short')}. Please choose another first class or call us.` };
  if (!asked.every((s) => validDateTime(s?.date, s?.start))) return { db, error: 'Please choose the date and time again.' };
  if (cal) {
    // Cal.com decides if the expert is free; these are the app's own rules, checked before Cal.com is asked.
    if (absMin(cal.date, cal.start) <= absMin(now.date, now.time)) return { db, error: 'That time has passed. Please choose another time.' };
    if (db.sessions.some((s) => s.proId === pro.id && s.date === cal.date && s.start === cal.start && s.status !== 'cancelled')) {
      return { db, error: 'You have already booked this session. See My Bookings.' };
    }
    // Cal.com only knows the expert is free; the family must be free too (no other session of hers at that time).
    if (clashesWithMine(db.sessions, cal.date, cal.start, option.duration)) return { db, error: 'You have another session at that time. Please choose another time.' };
  }
  const planned = cls ? classes.dates.map((d) => ({ date: d, start: cls.start, end: cls.end }))
    : cal ? [{ date: cal.date, start: cal.start, end: cal.end }]
    : asked.map((s) => ({ date: s.date, start: s.start, end: fromMin(toMin(s.start) + option.duration) }))
      .sort((a, b) => absMin(a.date, a.start) - absMin(b.date, b.start));
  // A pack of private sessions (e.g. Mental Wellness, 2 sessions): only the first session is booked now; the family
  // books each next one after the one before, like the sessions in a package (oneByOne). It stays one booking.
  const oneByOne = !cls && option.sessions > 1;
  // A pack of sessions is used within its validity, counted from the first session.
  const lastDay = option.validityDays && !cls ? addDays(planned[0].date, option.validityDays) : null;
  if (lastDay && planned.some((s) => s.date > lastDay)) return { db, error: `All sessions must be on or before ${fmtDate(lastDay)}, ${option.validityDays} days after the first one.` };
  const ctx = expertCtx(db, now);
  if (!cal && !cls) for (const [i, s] of planned.entries()) {
    const reason = slotState(pro, s.date, s.start, option.duration, ctx)
      || (planned.slice(0, i).some((o) => o.date === s.date && toMin(o.start) < toMin(s.end) && toMin(s.start) < toMin(o.end)) && 'Two sessions at the same time');
    if (reason) return { db, error: `The slot on ${fmtDate(s.date)} at ${fmtTime(s.start)} is no longer available (${reason.toLowerCase()}). Choose another time.` };
  }
  // An offer from the admin dashboard, if one is on today: the same rule the app used to show the price.
  const deal = withOffer(db, now.date, service.id, option.price);
  let [next, n] = bump(db), bookingId;
  [next, bookingId] = bookingNumber(next);
  const paymentId = deal.price > 0 ? `CW-P-${n}` : null;
  const title = service.name;
  const sessions = planned.map((s, i) => ({
    id: `CW-S-${n}-${i + 1}`, bookingId, customerId: db.customer.id, proId: pro.id, serviceId: service.id, title,
    date: s.date, start: s.start, end: s.end, mode: 'online', status: 'confirmed', meetUrl: cal ? calMeetUrl(cal) : DEMO_MEET_URL, seq: i + 1, of: option.sessions,
    ...(cal && { calUid: cal.uid }), ...(cls && { group: true }), ...(cls && calSeat(draft.classCals, s.date)),
  }));
  const booking = {
    id: bookingId, type: 'consult', customerId: db.customer.id, serviceId: service.id, proId: pro.id,
    optionId: option.id, optionLabel: option.label, sessionsTotal: option.sessions, amount: deal.price, ...(oneByOne && { oneByOne: true }),
    ...(deal.offer && { offer: { id: deal.offer.id, title: deal.offer.title, discount: deal.discount, fullPrice: option.price } }),
    status: 'confirmed', paymentStatus: deal.price > 0 ? 'paid' : 'not_required', assignmentStatus: 'assigned',
    createdAt: now.date, paymentId,
    validUntil: classUntil || (cls ? planned.at(-1).date : option.validityDays ? addDays(planned[0].date, option.validityDays) : undefined),
  };
  next = { ...next, bookings: [...next.bookings, booking], sessions: [...next.sessions, ...sessions] };
  next = addToTeam(next, pro.id);
  const first = sessions[0];
  next = note(next, n, 'booking', 'Booking confirmed',
    sessions.length > 1 ? `${sessions.length} sessions with ${pro.name} from ${fmtDate(first.date, 'short')}, ${fmtTime(first.start)}.`
      : oneByOne ? `${title} with ${pro.name}: session 1 of ${option.sessions} on ${fmtDate(first.date, 'short')}, ${fmtTime(first.start)}. Book the next one in My Bookings after it.`
      : `${title} with ${pro.name}, ${fmtDate(first.date, 'short')}, ${fmtTime(first.start)}.`,
    sessions.length > 1 ? `/care/plan/${bookingId}` : `/appointment/${first.id}`, now);
  if (paymentId) next = addPayment(next, n, bookingId, deal.price, title, pay);
  return { db: next, booking };
}

export function confirmNursingBooking(db, draft, pay) {
  const { now, nowMs } = pay;
  const datesError = getNursingPackage(draft.nursing?.packageId) ? nursingDatesError(getNursingPackage(draft.nursing.packageId), draft.nursing, now, !!draft.extendsBookingId) : 'Choose a care package.';
  if (datesError) return { db: draft.reservationId ? releaseReservation(db, draft.reservationId) : db, error: datesError };
  // An extension only ever extends one of this family's own care plans.
  if (draft.extendsBookingId && !nursingPlans(db).some((b) => b.id === draft.extendsBookingId)) {
    return { db: draft.reservationId ? releaseReservation(db, draft.reservationId) : db, error: 'This care plan was not found. Please open it again from My Bookings.' };
  }
  const req = nursingRequest(db, draft.nursing);
  const nurse = getPerson(draft.nurseId);
  const full = nurseLimitReached(db, draft.nurseId, req.dates);
  if (full) return { db: draft.reservationId ? releaseReservation(db, draft.reservationId) : db, error: NURSE_LIMIT_MESSAGE };
  const reservation = db.reservations.find((r) => r.id === draft.reservationId);
  if (!reservation || reservation.status !== 'active' || reservation.expiresAt <= nowMs) {
    return { db: draft.reservationId ? releaseReservation(db, draft.reservationId, 'expired') : db, error: 'Your reservation expired. Please select the nurse again.' };
  }
  const check = checkNurse(nurse, req, nurseCtx(db, nowMs, reservation.id));
  if (!check.available && !check.backupDates) return { db: releaseReservation(db, reservation.id), error: `${nurse.name} is no longer available for these dates.` };
  // An offer on this kind of nurse package (not when extending care).
  const deal = draft.extendsBookingId ? { offer: null, price: req.price } : withOffer(db, now.date, nursingTarget(req.pkg), req.price, req.shiftType, { packageId: req.pkg.id });
  let [next, n] = bump(db), bookingId;
  [next, bookingId] = bookingNumber(next);
  const paymentId = `CW-P-${n}`;
  const shiftLabel = req.shiftType === 'night' ? 'Night shift' : 'Day shift';
  const sessions = req.dates.map((date, i) => ({
    id: `CW-S-${n}-${i + 1}`, bookingId, customerId: db.customer.id, proId: nurse.id, serviceId: 'newborn-nursing',
    title: `Newborn Nursing — ${shiftLabel}`, date, start: req.shiftStart, end: req.shiftEnd, mode: 'home', status: 'confirmed', seq: i + 1, of: req.dates.length,
  }));
  const shifts = req.dates.map((date) => ({
    nurseId: nurse.id, date, start: req.shiftStart, end: req.shiftEnd, shiftType: req.shiftType, customerId: db.customer.id, bookingId,
  }));
  const booking = {
    id: bookingId, type: 'nursing', customerId: db.customer.id, serviceId: 'newborn-nursing', proId: nurse.id,
    packageId: req.pkg.id, optionLabel: req.pkg.name, sessionsTotal: req.dates.length, amount: deal.price,
    ...(deal.offer && { offer: { id: deal.offer.id, title: deal.offer.title, discount: deal.discount, fullPrice: req.price } }),
    ...(draft.extendsBookingId ? { extendsBookingId: draft.extendsBookingId } : {}),
    start: req.start, end: req.end, dates: req.dates, shiftType: req.shiftType, shiftStart: req.shiftStart, shiftEnd: req.shiftEnd,
    address: req.address,
    // Demo auto-approves assignment. Production waits for verified payment + assignment approval.
    status: 'confirmed', paymentStatus: 'paid', assignmentStatus: 'confirmed',
    createdAt: now.date, paymentId,
  };
  next = {
    ...next,
    bookings: [...next.bookings, booking],
    sessions: [...next.sessions, ...sessions],
    nurseShifts: [...next.nurseShifts, ...shifts],
  };
  next = releaseReservation(next, reservation.id, 'converted');
  next = addToTeam(next, nurse.id);
  next = draft.extendsBookingId
    ? note(next, n, 'booking', 'Care extended', `Nursing with ${nurse.name} now runs till ${fmtDate(req.end, 'short')}.`, `/care/plan/${bookingId}`, now)
    : note(next, n, 'booking', 'Booking confirmed', `${req.pkg.name} with ${nurse.name}, ${fmtRange(req.start, req.end)}.`, `/care/plan/${bookingId}`, now);
  next = addPayment(next, n, bookingId, deal.price, req.pkg.name, pay);
  const inc = expertIncludes(req.pkg); // a nurse + expert extension includes its sessions too
  if (inc.length) {
    const own = inc.filter((i) => !isYoga(i.serviceId));
    next = note(next, n, 'schedule', 'Schedule your expert sessions', own.length ? 'Choose your session times in My Bookings.' : 'Choose your first yoga class in My Bookings.', '/bookings', now);
  }
  next = note(next, n, 'nurse_assigned', 'Nurse assigned', `${nurse.name} starts ${fmtDate(req.start, 'short')}, ${fmtTime(req.shiftStart)} – ${fmtTime(req.shiftEnd)}.`, `/care/plan/${bookingId}`, now);
  return { db: next, booking };
}

// --- Pregnancy combination packages: paid in the app; the family chooses its sessions and first classes ------

export const COORDINATOR_ID = 'CW-E-001';

export function confirmPackageBooking(db, draft, pay) {
  const { now } = pay;
  // Only a package on sale for the chosen month of pregnancy (not one switched off or meant for another month).
  const pkg = pregnancyPackages(Number(draft.stage?.month)).find((p) => p.id === draft.packageId);
  if (!pkg) return { db, error: 'This package is no longer available.' };
  // The family's own choice of sessions, priced here from the catalogue (never a price from the app).
  const sel = pregnancySelection(pkg, draft.picks && typeof draft.picks === 'object' ? draft.picks : {});
  if (sel.error) return { db, error: sel.error };
  const deal = withOffer(db, now.date, 'pregnancy-care', sel.amount, undefined, { month: Number(draft.stage?.month) });
  let [next, n] = bump(db), bookingId;
  [next, bookingId] = bookingNumber(next);
  const paymentId = `CW-P-${n}`;
  const booking = {
    id: bookingId, type: 'package', customerId: db.customer.id, serviceId: PACKAGE_SERVICE_ID, proId: COORDINATOR_ID,
    packageId: pkg.id, optionLabel: pkg.name, includes: sel.includes,
    sessionsTotal: sel.sessions, amount: deal.price, month: Number(draft.stage.month),
    ...(deal.offer && { offer: { id: deal.offer.id, title: deal.offer.title, discount: deal.discount, fullPrice: sel.amount } }),
    status: 'confirmed', paymentStatus: 'paid', assignmentStatus: 'pending', createdAt: now.date, paymentId,
    validUntil: addDays(now.date, pkg.validityDays ?? 90),
  };
  next = { ...next, bookings: [...next.bookings, booking] };
  next = note(next, n, 'booking', 'Package booked', `${pkg.name} is booked.`, '/bookings', now);
  next = addPayment(next, n, bookingId, deal.price, pkg.name, pay);
  return { db: next, booking };
}

// --- Group classes (Garbha Samskar, prenatal and postnatal yoga) ------------------------------
// The next days of a weekly group class (cls) from `from` (default today), skipping days the teacher is on leave or
// the family already has a session then, up to `until`.
// open: a teacher with Cal.com, her free times { 'YYYY-MM-DD': ['08:00', ...] }: a class day Cal.com does not offer
// at the class time (full, or she is away) is skipped. null: the app's own calendar.
const calOpenAt = (open, date, time) => !open || (open[date] ?? []).includes(time);
export function classDates(db, now, cls, pro, count, until, name, from = now.date, open = null) {
  if (!pro || !cls) return { dates: [], error: `${name} classes are not available right now.` };
  const start = toMin(cls.start), end = toMin(cls.end);
  const dates = [];
  for (let d = from < now.date ? now.date : from; d <= until && dates.length < count; d = addDays(d, 1)) {
    if (!cls.days.includes(dow(d)) || (d === now.date && cls.start <= now.time) || onLeave(pro, d) || !calOpenAt(open, d, cls.start)) continue;
    if (db.sessions.some((s) => s.date === d && s.status !== 'cancelled' && s.mode === 'online' && start < toMin(s.end) && toMin(s.start) < end)) continue;
    dates.push(d);
  }
  return dates.length < count ? { dates, error: `There are not enough ${name} classes coming up. Please call us.` } : { dates };
}

// --- Group classes in packages: postnatal yoga (nurse + expert packages), Garbha Samskar and prenatal yoga (pregnancy
// packages). Fixed times set in the admin dashboard (groupClass). The family picks the first class's date; the other
// classes follow on the next class days at the same time. Everyone booked joins the same classes.
// total: how many classes the package has, which decides the days for prenatal yoga (classForCount).
export const yogaClass = (serviceId = 'postnatal-yoga', total = undefined) => classForCount(groupClass(serviceId), serviceId, total);
export const yogaTeacher = (serviceId = 'postnatal-yoga') => expertsForService(serviceId)[0];
export const isYogaDay = (date, serviceId = 'postnatal-yoga', total = undefined) => !!yogaClass(serviceId, total)?.days.includes(dow(date));
// The class a package's classes follow: the fixed class, or for Garbha Samskar with a teacher on Cal.com, the weekly
// class on the first class's day and time (calClass).
const planClass = (serviceId, total, first, start) => (calTimedClass(serviceId, yogaTeacher(serviceId))
  ? calClass(first, start, sessionMinutes(serviceId)) : yogaClass(serviceId, total));

// Garbha Samskar with a teacher on Cal.com: the first classes the family can choose, [{ date, start, dates }], from her
// free times (open) in the next `days` days: those with `count` weekly classes still free at that time.
export function calClassStarts(db, now, pro, count, minutes, open, days = 60) {
  const out = [];
  for (const date of Object.keys(open ?? {}).sort()) {
    if (date < now.date || date > addDays(now.date, days)) continue;
    for (const start of [...open[date]].sort()) {
      const r = classDates(db, now, calClass(date, start, minutes), pro, count, addDays(date, 365), '', date, open);
      if (!r.error && r.dates[0] === date) out.push({ date, start, dates: r.dates });
    }
  }
  return out;
}

// The class dates of a package's class from a first date the family can join (the same rule as classDates), all at
// the same time (start) as the first class. open: the teacher's Cal.com free times (see classDates).
export function yogaDates(db, first, count, now, serviceId = 'postnatal-yoga', start = undefined, open = null, total = count) {
  const r = first ? classDates(db, now, classAt(planClass(serviceId, total, first, start), start), yogaTeacher(serviceId), count, addDays(first, 180), '', first, open) : { dates: [] };
  if (r.dates[0] !== first) return { dates: [], error: 'There is no class you can join on that date.' };
  return { dates: r.dates, error: r.error ? 'There are not enough classes for every session.' : null };
}

// Group classes the family still has to plan, one entry per booking and class service: postnatal yoga of nurse + expert
// packages (not swapped, care not ended), Garbha Samskar and prenatal yoga of pregnancy packages (still valid).
export function classesToPlan(db, now) {
  const left = (b, serviceId, sessions) => {
    const booked = db.sessions.filter((s) => s.bookingId === b.id && s.serviceId === serviceId && s.status !== 'cancelled').length;
    return { booking: b, serviceId, sessions, left: sessions - booked, cls: true };
  };
  const mine = db.bookings.filter((b) => b.customerId === db.customer.id && b.status !== 'cancelled');
  const nurse = mine.filter((b) => b.type === 'nursing' && hasIncludes(b) && (b.end ?? '') >= now.date && !(b.yogaSwap && swapFrom(getNursingPackage(b.packageId)) === 'postnatal-yoga'))
    .map((b) => left(b, 'postnatal-yoga', expertIncludes(getNursingPackage(b.packageId)).find((i) => isYoga(i.serviceId))?.sessions ?? 0));
  const pregnancy = mine.filter((b) => b.type === 'package' && (b.validUntil ?? '') >= now.date)
    .flatMap((b) => (b.includes ?? []).filter(isClassItem).map((i) => left(b, i.serviceId, i.sessions)));
  return [...nurse, ...pregnancy].filter((i) => i.sessions > 0 && i.left > 0 && yogaClass(i.serviceId));
}

// Books all the remaining classes of one group class in a package from a first class date (fixed class time).
// serviceId: which class (a pregnancy package can have Garbha Samskar and prenatal yoga); default: the booking's first.
// start: the class time (prenatal yoga runs at two); every class is at that time. None: the class's first time.
// calOpen, classCals: the teacher's Cal.com free times and each class's seat there (set by the server, see confirmConsultBooking).
export function scheduleClasses(db, { bookingId, serviceId, date, start, calOpen = null, classCals = null }, now) {
  const item = classesToPlan(db, now).find((i) => i.booking.id === bookingId && (!serviceId || i.serviceId === serviceId));
  if (!item) return { db, error: 'There are no classes left to schedule.' };
  if (!date) return { db, error: 'Choose the date of your first class.' };
  const sid = item.serviceId, all = planClass(sid, item.sessions, date, start), cls = classAt(all, start), name = getService(sid)?.name ?? 'Yoga';
  if (!all) return { db, error: `${name} classes are not available right now.` };
  if (!cls) return { db, error: `${name} classes are held at ${all.label}. Please choose the time again.` };
  if (!cls.days.includes(dow(date))) return { db, error: `${name} classes are held on ${cls.label}.` };
  const pro = yogaTeacher(sid);
  const r = yogaDates(db, date, item.left, now, sid, cls.start, calOpen, item.sessions);
  if (r.error) return { db, error: r.error };
  const done = item.sessions - item.left;
  // Prenatal yoga: within its valid days from the first class (classWindow), the same rule as a class booked on its own.
  const until = classWindow(db.sessions.filter((s) => s.bookingId === bookingId && s.serviceId === sid && s.status !== 'cancelled'), sid, item.sessions, r.dates[0]);
  if (until && r.dates.at(-1) > until) return { db, error: `The ${item.sessions} classes must all be done by ${fmtDate(until, 'short')}. Please choose an earlier first class or call us.` };
  let [next, n] = bump(db);
  const sessions = r.dates.map((d, i) => ({
    id: `CW-S-${n}-${i + 1}`, bookingId, customerId: item.booking.customerId, proId: pro.id, serviceId: sid, title: `${name} Class`, group: true,
    packageId: item.booking.packageId, date: d, start: cls.start, end: cls.end, mode: 'online', status: 'confirmed', meetUrl: DEMO_MEET_URL, seq: done + i + 1, of: item.sessions,
    ...calSeat(classCals, d),
  }));
  next = addToTeam({ ...next, sessions: [...next.sessions, ...sessions] }, pro.id);
  // A pregnancy package stays valid until its last class (2 classes a week can run past the package's month).
  const last = r.dates.at(-1);
  if (item.booking.type === 'package' && last > (item.booking.validUntil ?? '')) next = { ...next, bookings: next.bookings.map((b) => (b.id === bookingId ? { ...b, validUntil: last } : b)) };
  next = note(next, n, 'booking', `${name} classes scheduled`, `${sessions.length} classes from ${fmtDate(r.dates[0], 'short')}, ${fmtTime(cls.start)}.`, item.booking.type === 'nursing' ? `/care/plan/${bookingId}/experts` : '/bookings', now);
  return { db: next, sessions };
}

// Last day for a class booking's classes (classValidDays, counted from its first class: day 1), or null when the
// class has no such limit. sessions: the booking's classes of that service; first: a first class not booked yet.
// A class the family moved counts from where it was booked, so moving the first class never stretches the time.
function classWindow(sessions, serviceId, total, first = null) {
  const days = classValidDays(serviceId, total);
  const start = [...sessions.filter((s) => !s.makeupFor).map((s) => s.rescheduledFrom?.date ?? s.date), ...(first ? [first] : [])].sort()[0];
  return days && start ? addDays(start, days - 1) : null;
}

// --- An extra class for a missed one (prenatal yoga) ------------------------------------------
// The expert marked the mother absent (experts dashboard): one extra class on the next class day after her last class,
// at the same time, if that day is inside her valid days (classWindow). If not, no extra class: she is told why.
// The missed class keeps the answer in makeup (the extra class's id, or 'none'), so it is given once.
// open: the teacher's Cal.com free times; classCal: her seat on Cal.com for the extra class; classLink: the meeting
// link ({ meetUrl, xdLink }) the others in that class already have, so everyone in a class shares one (set by the server).
export function makeupClass(db, sessionId, now, open = null, classCal = null, classLink = null) {
  const s = db.sessions.find((x) => x.id === sessionId);
  const booking = s && db.bookings.find((b) => b.id === s.bookingId);
  if (!s?.group || s.status === 'cancelled' || s.makeup || !booking || !classValidDays(s.serviceId, s.of)) return { db, skip: true };
  const mine = db.sessions.filter((x) => x.bookingId === s.bookingId && x.serviceId === s.serviceId && x.status !== 'cancelled');
  const until = classWindow(mine, s.serviceId, s.of);
  const all = yogaClass(s.serviceId, s.of), cls = classAt(all, s.start) ?? classAt(all);
  const last = mine.map((x) => x.date).sort().at(-1);
  const date = classCal ? classCal.date
    : cls && classDates(db, now, cls, getPerson(s.proId), 1, until, s.title, addDays(last, 1), open).dates[0];
  const at = classCal ? { start: classCal.start, end: classCal.end } : cls && { start: cls.start, end: cls.end };
  let [next, n] = bump(db);
  const mark = (makeup) => ({ ...next, sessions: next.sessions.map((x) => (x.id === s.id ? { ...x, makeup } : x)) });
  if (!date || date > until) {
    next = note(mark('none'), n, 'booking', 'No extra class',
      `You missed ${s.title} on ${fmtDate(s.date, 'short')}. All your classes must be done by ${fmtDate(until, 'short')}, and there is no class left before then, so we cannot add an extra class.`, '/bookings', now);
    return { db: next, none: true };
  }
  const extra = { id: `CW-S-${n}-1`, bookingId: s.bookingId, customerId: s.customerId, proId: s.proId, serviceId: s.serviceId, title: s.title, group: true,
    ...(s.packageId && { packageId: s.packageId }), date, ...at, mode: 'online', status: 'confirmed', seq: s.seq, of: s.of, makeupFor: s.id,
    // Else a link the expert gave this class for good (kept); a link made for the missed day's meeting (xdLink, or Cal.com's)
    // is not hers: the placeholder, so the experts dashboard gives her that day's class meeting.
    ...(classCal ? { meetUrl: calMeetUrl(classCal) } : classLink?.meetUrl ? { meetUrl: classLink.meetUrl, ...(classLink.xdLink && { xdLink: true }) }
      : { meetUrl: s.calUid || s.xdLink ? DEMO_MEET_URL : s.meetUrl ?? DEMO_MEET_URL }),
    ...(classCal && { calUid: classCal.uid, calSeatUid: classCal.seatUid }) };
  const marked = mark(extra.id);
  next = { ...marked, sessions: [...marked.sessions, extra],
    bookings: marked.bookings.map((b) => (b.id === booking.id && date > (b.validUntil ?? '') ? { ...b, validUntil: date } : b)) };
  next = note(next, n, 'booking', 'Extra class booked',
    `You missed ${s.title} on ${fmtDate(s.date, 'short')}. Your extra class is on ${fmtDate(date, 'short')}, ${fmtTime(at.start)}. All classes must be done by ${fmtDate(until, 'short')}.`, `/appointment/${extra.id}`, now);
  return { db: next, session: extra };
}

// The expert changed the mark to present: the extra class is not needed, so it is cancelled if it has not started.
export function undoMakeupClass(db, sessionId, now) {
  const s = db.sessions.find((x) => x.id === sessionId);
  const extra = s?.makeup && db.sessions.find((x) => x.id === s.makeup);
  if (!extra || extra.status === 'cancelled' || absMin(extra.date, extra.start) <= absMin(now.date, now.time)) return { db, skip: true };
  let [next, n] = bump(db);
  next = { ...next, sessions: next.sessions.map((x) => (x.id === extra.id ? { ...x, status: 'cancelled', cancelReason: 'Not needed: you attended the class', cancelledAt: now.date }
    : x.id === s.id ? { ...x, makeup: undefined } : x)) };
  next = note(next, n, 'cancelled', 'Extra class removed',
    `You attended ${s.title} on ${fmtDate(s.date, 'short')}, so the extra class on ${fmtDate(extra.date, 'short')} is not needed.`, '/bookings', now);
  return { db: next, session: extra };
}

const isYoga = (serviceId) => /yoga/.test(serviceId ?? '');
// A group class in a package (Garbha Samskar, prenatal or postnatal yoga): planned by choosing the first class (scheduleClasses).
// A private yoga session is one-to-one.
const isClassItem = (item) => !item.private && CLASS_SERVICES.includes(item.serviceId);

// A nursing booking with its own included sessions: the first booking, or an extension bought as a nurse + expert package
// (not rescue nights or extra shifts, which are one-off visits).
const hasIncludes = (b) => !b.extendsBookingId || (!b.rescueNight && !b.selfBooked && !!getNursingPackage(b.packageId)?.withExpert);

// Online sessions a booking includes: a pregnancy package's services, or a nurse + expert package's consultations.
export function includedItems(booking) {
  if (booking.type === 'package') return booking.includes ?? [];
  // A pack of private sessions: the sessions after the first are booked one at a time, with the same expert.
  if (booking.type === 'consult' && booking.oneByOne) return [{ serviceId: booking.serviceId, sessions: booking.sessionsTotal, proId: booking.proId }];
  if (booking.type === 'nursing' && hasIncludes(booking)) {
    const pkg = getNursingPackage(booking.packageId);
    const items = expertIncludes(pkg).filter((i) => i.serviceId);
    const swap = booking.yogaSwap && yogaSwapOptions(pkg).find((o) => o.id === booking.yogaSwap.optionId);
    if (!swap) return items;
    // Swapped (the yoga classes, or the package's swapFrom sessions): replaced by the option's sessions (rescue nights
    // are nurse visits, not online sessions).
    const out = items.filter((i) => !inSwap(pkg, i.serviceId)).map((i) => ({ ...i }));
    for (const a of swap.add ?? []) {
      const same = out.find((i) => i.serviceId === a.serviceId);
      if (same) same.sessions += a.sessions;
      // A private yoga session is one-to-one, so the family chooses its time like any other session.
      else out.push({ serviceId: a.serviceId, sessions: a.sessions, label: `${a.sessions} ${a.label ?? getService(a.serviceId)?.name ?? ''} session${a.sessions === 1 ? '' : 's'}`, ...(isYoga(a.serviceId) && { private: true }) });
    }
    return out;
  }
  return [];
}

// Sessions the family books one at a time with an expert: everything except group classes (a private yoga session counts).
export const bookedBySelf = (item) => !isClassItem(item);
export const itemName = (item) => (item.private ? 'Private Yoga Session' : getService(item.serviceId)?.name ?? item.serviceId);

// Sessions included in a package are booked one at a time: while one of a service is still to come,
// the next one of that service waits until it is completed. Returns that upcoming session, or undefined.
export const waitingOn = (db, booking, serviceId, now) => db.sessions
  .filter((s) => s.bookingId === booking.id && s.serviceId === serviceId && s.mode === 'online' && displayStatus(s, now) === 'confirmed')
  .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))[0];

// After a yoga swap, the next swapped-in session to schedule now (private yoga, then breastfeeding ...), or null.
// One of each service: none is asked for while a session of that service is still to come.
export function nextSwapSession(db, booking, now) {
  const opt = booking?.yogaSwap && yogaSwapOptions(getNursingPackage(booking.packageId)).find((o) => o.id === booking.yogaSwap.optionId);
  const items = packageProgress(db, booking).items;
  return (opt?.add ?? []).find((a) => {
    const item = items.find((i) => i.serviceId === a.serviceId);
    return item && item.scheduled < item.sessions && !waitingOn(db, booking, a.serviceId, now);
  })?.serviceId ?? null;
}

// Yoga swap for a nurse + expert package: the classes, the options, and whether the family can still swap.
// Allowed once, while care has not ended and before any yoga class has taken place.
// isClass: the swap is of the group yoga classes; otherwise of one-to-one sessions (what: e.g. "lactation sessions").
// classes: how many sessions the swap replaces.
export function yogaSwapState(db, booking, now) {
  const pkg = booking && getNursingPackage(booking.packageId);
  const classes = expertIncludes(pkg).find((i) => inSwap(pkg, i.serviceId))?.sessions ?? 0;
  const options = yogaSwapOptions(pkg);
  const what = swapWhat(pkg);
  const isClass = swapFrom(pkg) === 'postnatal-yoga';
  const swapped = booking?.yogaSwap ? options.find((o) => o.id === booking.yogaSwap.optionId) ?? { label: booking.yogaSwap.label } : null;
  const held = db.sessions.some((s) => s.bookingId === booking?.id && inSwap(pkg, s.serviceId) && s.status !== 'cancelled' && (s.date + s.end) <= (now.date + now.time));
  const reason = !classes || !options.length ? 'This package has nothing to swap.'
    : swapped ? `Your ${what} are already swapped.`
    : booking.status === 'cancelled' || (booking.end ?? '') < now.date ? 'This care package has ended.'
    : held ? `Your ${what} have already started, so they cannot be swapped.` : null;
  return { classes, options, swapped, what, isClass, canSwap: !reason, reason };
}
// This service is part of what the package's swap replaces.
const inSwap = (pkg, serviceId) => (swapFrom(pkg) === 'postnatal-yoga' ? isYoga(serviceId) : serviceId === swapFrom(pkg));

// Swaps all the yoga classes of a nurse + expert package for one option. Upcoming yoga classes are cancelled.
export function swapYoga(db, bookingId, optionId, now, nowMs = Date.now()) {
  const b = db.bookings.find((x) => x.id === bookingId);
  if (!b) return { db, error: 'Booking not found.' };
  const st = yogaSwapState(db, b, now);
  if (!st.canSwap) return { db, error: st.reason };
  const opt = st.options.find((o) => o.id === optionId);
  if (!opt) return { db, error: 'Choose what you would like instead.' };
  let [next, n] = bump(db);
  const pkg = getNursingPackage(b.packageId);
  next = { ...next, sessions: next.sessions.map((s) => (s.bookingId === bookingId && inSwap(pkg, s.serviceId) && s.status === 'confirmed' ? { ...s, status: 'cancelled', cancelReason: st.isClass ? 'Yoga swapped' : 'Swapped' } : s)) };
  // Rescue nights and the extra shift: the family chooses the dates and a nurse later (see selfBookState).
  const swap = { optionId, label: opt.label, rescueNights: opt.rescueNights ?? 0, extraShifts: opt.extraShifts ?? 0, at: now.date };
  next = { ...next, bookings: next.bookings.map((x) => (x.id === bookingId ? { ...x, yogaSwap: swap } : x)) };
  const night = careSummary(next, b, now).current?.shiftType === 'night';
  const then = opt.extraShifts ? 'Choose the date and your nurse in Care details.'
    : opt.rescueNights ? (night ? 'Contact our care team to plan your rescue nights.' : 'Choose the nights and your nurse in Care details.')
    : opt.add?.length ? 'Choose a date and time for each session.'
    : 'Our care team will call you to arrange it.';
  next = note(next, n, 'booking', `${st.what[0].toUpperCase()}${st.what.slice(1)} swapped`, `Swapped for ${opt.label}. ${then}`, `/care/plan/${bookingId}/experts`, now);
  return { db: next, option: opt };
}

// Each included service with how many of its sessions are scheduled (cancelled ones do not count).
export function packageProgress(db, booking) {
  const mine = db.sessions.filter((s) => s.bookingId === booking.id && s.status !== 'cancelled' && s.mode === 'online');
  const items = includedItems(booking).map((i) => ({ ...i, scheduled: mine.filter((s) => s.serviceId === i.serviceId).length }));
  const scheduled = items.reduce((a, i) => a + Math.min(i.scheduled, i.sessions), 0);
  const total = items.reduce((a, i) => a + i.sessions, 0);
  return { items, scheduled, total, left: total - scheduled };
}

// Included sessions the customer can book now (yoga excluded), one entry per service; none while one of it is still to come.
export function sessionsToSchedule(db, now) {
  return db.bookings
    .filter((b) => b.customerId === db.customer.id && b.status !== 'cancelled' && (!b.validUntil || b.validUntil >= now.date)
      && (b.type === 'package' || (b.type === 'consult' && b.oneByOne) || (b.type === 'nursing' && hasIncludes(b) && (b.end ?? '') >= now.date)))
    .flatMap((b) => packageProgress(db, b).items.filter((i) => bookedBySelf(i) && i.scheduled < i.sessions && !waitingOn(db, b, i.serviceId, now))
      .map((i) => ({ booking: b, serviceId: i.serviceId, sessions: i.sessions, left: i.sessions - i.scheduled, private: !!i.private })));
}

// Schedules one included session (pregnancy package or nurse + expert package) with an expert.
// The care team can schedule any session; a customer (byCustomer) every session except group classes (see scheduleClasses).
// The slot must be free for the expert (external: other families' busy times) and must not overlap
// any of the customer's own sessions.
// cal: an expert on Cal.com: the booking made there (Cal.com checked she is free; the server books it only after this
// function accepted the same session without it, see ACTIONS.scheduleSession).
export function schedulePackageSession(db, { bookingId, serviceId, proId, date, start }, now, external = [], { byCustomer = false, cal = null } = {}) {
  const b = db.bookings.find((x) => x.id === bookingId);
  if (!b || !includedItems(b).length) return { db, error: 'Package booking not found.' };
  if (b.status === 'cancelled') return { db, error: 'This package was cancelled.' };
  if (byCustomer && b.type === 'nursing' && (b.end ?? '') < now.date) return { db, error: 'This nursing care has ended, so its sessions can no longer be booked.' };
  const item = packageProgress(db, b).items.find((i) => i.serviceId === serviceId);
  const service = getService(serviceId);
  if (!item || !service) return { db, error: 'That service is not part of this package.' };
  if (byCustomer && !bookedBySelf(item)) return { db, error: 'These are group classes: choose your first class in My Bookings.' };
  const waiting = byCustomer && waitingOn(db, b, serviceId, now);
  if (waiting) return { db, error: `You can book your next ${itemName(item)} after your session on ${fmtDate(waiting.date)}.` };
  if (item.scheduled >= item.sessions) return { db, error: item.sessions === 1 ? `Your ${service.name} session is already scheduled.` : `All ${item.sessions} ${service.name} sessions are already scheduled.` };
  const pro = getPerson(proId);
  if (item.proId && proId !== item.proId) return { db, error: `These sessions are with ${getPerson(item.proId)?.name ?? 'the expert you booked'}.` };
  if (!pro || pro.active === false || !pro.services?.includes(serviceId)) return { db, error: 'Choose an expert who offers this service.' };
  if (!validDateTime(date, start)) return { db, error: 'Choose a date and time.' };
  if (b.validUntil && date > b.validUntil) return { db, error: `The package is valid until ${fmtDate(b.validUntil)}. Choose an earlier date.` };
  const duration = sessionMinutes(serviceId);
  const reason = cal ? (absMin(date, start) <= absMin(now.date, now.time) ? 'Time has passed' : clashesWithMine(db.sessions, date, start, duration) ? 'You have another session' : null)
    : slotState(pro, date, start, duration, { now, sessions: db.sessions, external });
  if (reason === 'You have another session') return { db, error: 'You already have another session at that time. Choose a different time.' };
  if (reason) return { db, error: `${pro.name} is not free then (${reason.toLowerCase()}).` };
  let [next, n] = bump(db);
  const session = {
    id: `CW-S-${n}-1`, bookingId, customerId: b.customerId, proId, serviceId, title: itemName(item), ...(item.private && { private: true }), packageId: b.packageId,
    date, start, end: cal ? cal.end : fromMin(toMin(start) + duration), mode: 'online', status: 'confirmed', meetUrl: cal ? calMeetUrl(cal) : DEMO_MEET_URL, seq: item.scheduled + 1, of: item.sessions,
    ...(cal && { calUid: cal.uid }),
  };
  next = { ...next, sessions: [...next.sessions, session] };
  const left = packageProgress(next, b).left;
  if (b.type === 'package') next = { ...next, bookings: next.bookings.map((x) => (x.id === bookingId ? { ...x, assignmentStatus: left === 0 ? 'assigned' : 'partial' } : x)) };
  next = addToTeam(next, proId);
  next = note(next, n, 'booking', 'Session scheduled', `${itemName(item)} with ${pro.name}, ${fmtDate(date, 'short')}, ${fmtTime(start)}.`, `/appointment/${session.id}`, now);
  return { db: next, session };
}

export function submitEnquiry(db, enquiry, now) {
  const [next, n] = bump(db);
  // The ID is always this one (never one the app sent): enquiry IDs are shared by all families.
  const e = { ...enquiry, id: `CW-Q-${n}`, createdAt: now.date, status: 'received' };
  return note({ ...next, enquiries: [...next.enquiries, e] }, n, 'enquiry', 'Nursing enquiry received',
    'Ananya S. will call you soon.', '/profile/help', now);
}

// Sessions as they should display at a given moment.
export function displayStatus(session, now) {
  if (session.status === 'cancelled') return 'cancelled';
  if (session.status === 'completed') return 'completed';
  if (shiftEndAbs(session.date, session.start, session.end) <= absMin(now.date, now.time)) return 'completed';
  return 'confirmed';
}

// --- Home nursing care: one plan = the first booking plus its extensions ------------------

export const nursingPlans = (db) => db.bookings.filter((b) => b.type === 'nursing' && !b.extendsBookingId && b.status !== 'cancelled');

// A service day is done once its shift has ended. A night shift ends the next morning,
// so at 2 AM last night's shift is still in progress (not completed).
export function shiftOver(booking, date, now) {
  if (!booking.shiftStart || !booking.shiftEnd) return date < now.date;
  return shiftEndAbs(date, booking.shiftStart, booking.shiftEnd) <= absMin(now.date, now.time);
}

export function careSummary(db, plan, now) {
  // Rescue nights and the extra shift the family booked itself are one-off visits, not care days: see selfBookState.
  const group = db.bookings.filter((b) => (b.id === plan.id || b.extendsBookingId === plan.id) && !b.rescueNight && !b.selfBooked && b.status !== 'cancelled');
  const dates = group.flatMap((b) => b.dates).sort();
  const left = (b) => b.dates.filter((d) => !shiftOver(b, d, now));
  const current = group.find((b) => left(b).length) ?? group[group.length - 1];
  return {
    group, dates, start: dates[0], end: dates[dates.length - 1], current,
    remaining: group.reduce((n, b) => n + left(b).length, 0), started: dates[0] <= now.date, extended: group.length > 1,
  };
}

// First possible extension day: the next service day after care ends (never today or earlier).
export function extensionStart(db, plan, now, weeklyOff = [0]) {
  const { end } = careSummary(db, plan, now);
  let d = addDays(end > now.date ? end : now.date, 1);
  while (weeklyOff.includes(dow(d))) d = addDays(d, 1);
  return d;
}

// --- Shifts the family books itself: rescue nights and the extra shift ---------------------------
// A rescue night is one night shift by a nurse at the family's home, so the parents can sleep. Nurse + Expert packages
// include some (30 days: 1, 45 days: 2) and a yoga swap can add more. A night-service family already has a nurse every
// night, so it arranges these with the care team. The extra shift swapped for yoga ("1 extra night") is one more shift
// of the family's own kind (day or night). The family uses them whenever it likes, during or after its care: it chooses
// the dates (from tomorrow, over the next SELF_BOOK_DAYS; never a day it already has a nurse for that shift), then a
// nurse among those free on every chosen date. The shifts are booked at once and show as visits; they are one-off
// visits, not care days (see careSummary).
const RESCUE_NIGHT = SHIFT_OPTIONS.night[0];
const SELF_BOOK_DAYS = 120;
const includedRescueNights = (pkg) => (pkg?.withExpert ? pkg.includes ?? [] : [])
  .reduce((n, x) => n + (typeof x === 'string' && /rescue night/i.test(x) ? Number(x.match(/^\d+/)?.[0] ?? 1) : 0), 0);

// kind 'rescue' or 'extra': how many the family has and has left, the ones booked, the dates it may choose, and the shift.
export function selfBookState(db, root, now, kind) {
  const sw = root.yogaSwap;
  const care = careSummary(db, root, now);
  const last = care.group.filter((b) => !b.extra).at(-1) ?? root;
  const night = (care.current ?? last).shiftType === 'night';
  const booked = db.bookings.filter((b) => b.extendsBookingId === root.id && b.status !== 'cancelled' && (kind === 'rescue' ? b.rescueNight : b.selfBooked));
  let total, shift;
  if (kind === 'rescue') {
    // Swaps made before 14 Dec 2026 booked their rescue nights at once (yogaSwap.rescueBookingId): not planned again.
    // Included in the package, and in each nurse + expert extension of it.
    const exts = care.group.filter((b) => b.extendsBookingId === root.id).reduce((a, b) => a + includedRescueNights(getNursingPackage(b.packageId)), 0);
    total = includedRescueNights(getNursingPackage(root.packageId)) + exts + (sw && !('rescueBookingId' in sw) ? sw.rescueNights ?? 0 : 0);
    shift = { shiftType: 'night', shiftStart: RESCUE_NIGHT.start, shiftEnd: RESCUE_NIGHT.end };
  } else {
    // Swaps made before 15 Dec 2026 added the extra shift at once (yogaSwap.extraBookingId).
    total = sw && !('extraBookingId' in sw) ? sw.extraShifts ?? 0 : 0;
    shift = { shiftType: last.shiftType, shiftStart: last.shiftStart, shiftEnd: last.shiftEnd };
  }
  // Days the family already has a nurse for this shift (any booking but these): not offered. Its own booked ones are,
  // shown as booked.
  const mine = new Set(booked.map((b) => b.id));
  const covered = new Set(db.bookings.filter((b) => b.type === 'nursing' && b.status !== 'cancelled' && b.shiftType === shift.shiftType && !mine.has(b.id)).flatMap((b) => b.dates ?? []));
  const choices = [];
  // Days every nurse has her weekly off (Sundays) are not offered either: nobody could come.
  const everyoneOff = (d) => nurses.every((n) => !n.active || (n.weeklyOff ?? []).includes(dow(d)));
  for (let i = 1, d = addDays(now.date, 1); i <= SELF_BOOK_DAYS; i++, d = addDays(d, 1)) if (!covered.has(d) && !everyoneOff(d)) choices.push(d);
  const left = Math.max(0, total - booked.reduce((n, b) => n + b.dates.length, 0));
  const ended = root.status === 'cancelled';
  const word = kind === 'rescue' ? 'rescue night' : `extra ${shift.shiftType === 'night' ? 'night' : 'day'}`;
  const taken = new Set(booked.flatMap((b) => b.dates));
  return { kind, word, total, left, booked, night, ended, choices, ...shift,
    canBook: left > 0 && !ended && !(kind === 'rescue' && night) && choices.some((d) => !taken.has(d)) };
}
export const rescueState = (db, root, now) => selfBookState(db, root, now, 'rescue');

const shiftRequest = (root, st, dates) => {
  const sorted = [...dates].sort();
  return { start: sorted[0], end: sorted.at(-1), dates: sorted, shiftType: st.shiftType, shiftStart: st.shiftStart, shiftEnd: st.shiftEnd, area: root.address?.area, address: root.address };
};

// The nurses free on every one of these dates for this shift (and allowed by the two-nurse rule), most experienced first.
export function freeNurses(db, root, st, dates, nowMs) {
  if (!dates.length) return [];
  const req = shiftRequest(root, st, dates);
  return nurses
    .filter((n) => checkNurse(n, req, nurseCtx(db, nowMs)).available && (st.kind === 'rescue' || !nurseLimitReached(db, n.id, req.dates)))
    .sort((a, b) => (b.experience ?? 0) - (a.experience ?? 0));
}

// The family books its rescue nights or its extra shift on these dates with this nurse.
export function bookSelfShifts(db, bookingId, kind, dates, nurseId, now, nowMs) {
  const root = db.bookings.find((b) => b.id === bookingId && b.type === 'nursing' && !b.extendsBookingId && b.status !== 'cancelled');
  if (!root) return { db, error: 'Booking not found.' };
  const st = selfBookState(db, root, now, kind);
  const plural = `${st.word}s`;
  if (!st.total) return { db, error: `This care package has no ${plural}.` };
  if (kind === 'rescue' && st.night) return { db, error: 'With night care, contact our care team to plan your rescue nights.' };
  if (st.ended) return { db, error: 'This care package was cancelled.' };
  if (!st.left) return { db, error: `All your ${plural} are already booked.` };
  const asked = [...new Set(Array.isArray(dates) ? dates : [])].sort();
  if (!asked.length) return { db, error: 'Choose the date you would like.' };
  if (asked.length > st.left) return { db, error: `You have ${st.left} ${st.left === 1 ? st.word : plural} left to book.` };
  if (!asked.every((d) => validDateTime(d, '00:00'))) return { db, error: 'Please choose the dates again.' };
  if (asked[0] <= now.date) return { db, error: 'Choose dates from tomorrow onwards.' };
  if (!asked.every((d) => st.choices.includes(d))) return { db, error: `Choose dates within the next ${SELF_BOOK_DAYS} days when you do not already have a ${st.shiftType} nurse.` };
  if (st.booked.some((b) => b.dates.some((d) => asked.includes(d)))) return { db, error: `A ${st.word} is already booked on one of these dates.` };
  const nurse = getPerson(nurseId);
  if (!nurse || nurse.role !== 'nurse') return { db, error: 'Choose a nurse.' };
  const full = kind !== 'rescue' && nurseLimitReached(db, nurse.id, asked);
  if (full) return { db, error: NURSE_LIMIT_MESSAGE };
  if (!checkNurse(nurse, shiftRequest(root, st, asked), nurseCtx(db, nowMs)).available) return { db, error: `${nurse.name} is no longer free on ${asked.length === 1 ? 'this date' : 'these dates'}. Please choose another nurse.` };
  let [next, n] = bump(db), id;
  [next, id] = bookingNumber(next);
  const { shiftType, shiftStart: start, shiftEnd: end } = st;
  const label = kind === 'rescue' ? 'Rescue nights' : st.word[0].toUpperCase() + st.word.slice(1);
  const booking = {
    id, type: 'nursing', customerId: db.customer.id, serviceId: 'newborn-nursing', proId: nurse.id,
    packageId: root.packageId, optionLabel: label, ...(kind === 'rescue' ? { rescueNight: true } : { extra: true, selfBooked: true }), extendsBookingId: root.id,
    sessionsTotal: asked.length, amount: 0, start: asked[0], end: asked.at(-1), dates: asked, shiftType, shiftStart: start, shiftEnd: end,
    address: root.address, status: 'confirmed', paymentStatus: 'not_required', assignmentStatus: 'confirmed', createdAt: now.date,
  };
  const title = `Newborn Nursing — ${kind === 'rescue' ? 'Rescue night' : label}`;
  const sessions = asked.map((date, i) => ({
    id: `CW-S-${n}-${i + 1}`, bookingId: id, customerId: db.customer.id, proId: nurse.id, serviceId: 'newborn-nursing',
    title, date, start, end, mode: 'home', status: 'confirmed', seq: i + 1, of: asked.length,
  }));
  const shifts = asked.map((date) => ({ nurseId: nurse.id, date, start, end, shiftType, customerId: db.customer.id, bookingId: id }));
  next = addToTeam({ ...next, bookings: [...next.bookings, booking], sessions: [...next.sessions, ...sessions], nurseShifts: [...next.nurseShifts, ...shifts] }, nurse.id);
  next = note(next, n, 'booking', `${kind === 'rescue' ? 'Rescue nights' : label} booked`, `${nurse.name}, ${fmtDateRuns(asked)}, ${fmtTime(start)} – ${fmtTime(end)}.`, `/care/plan/${root.id}`, now);
  return { db: next, booking };
}
export const bookRescueNights = (db, bookingId, dates, nurseId, now, nowMs) => bookSelfShifts(db, bookingId, 'rescue', dates, nurseId, now, nowMs);

export const pendingReplacement = (db, planId) => (db.replacementRequests ?? []).find((r) => r.bookingId === planId && r.status === 'received');

export function requestReplacement(db, planId, { reason, details, when, date }, now) {
  const plan = db.bookings.find((b) => b.id === planId && b.type === 'nursing' && !b.extendsBookingId && b.status !== 'cancelled');
  if (!plan) return { db, error: 'Booking not found.' };
  if (pendingReplacement(db, planId)) return { db, error: 'Your earlier replacement request is still being arranged. Our care team will call you.' };
  if (!reason || typeof reason !== 'string') return { db, error: 'Choose a reason for the replacement.' };
  if (reason === 'Other reason' && !String(details ?? '').trim()) return { db, error: 'Tell us the reason for the replacement.' };
  if (!['asap', 'date'].includes(when)) return { db, error: 'Choose when you need the new nurse.' };
  const care = careSummary(db, plan, now);
  if (!care.current) return { db, error: 'Booking not found.' };
  if (when === 'date') {
    // A typed date is checked too: from tomorrow, and not after care ends.
    if (!validDateTime(date, '00:00')) return { db, error: 'Choose the date you need the replacement from.' };
    if (date <= now.date) return { db, error: 'Choose a date from tomorrow onwards.' };
    if (date > care.end) return { db, error: `Choose a date on or before ${fmtDate(care.end)}, when this care ends.` };
  }
  const nurseId = care.current.proId;
  let [next, n] = bump(db);
  const request = { id: `CW-R-${n}`, bookingId: planId, nurseId, reason: reason.slice(0, 80), details: String(details ?? '').trim().slice(0, 1000), when, date: when === 'date' ? date : null, status: 'received', createdAt: now.date };
  next = { ...next, replacementRequests: [...(next.replacementRequests ?? []), request] };
  next = note(next, n, 'nurse_changed', 'Replacement request received',
    `We'll arrange a new nurse${when === 'date' ? ` from ${fmtDate(date, 'short')}` : ' soon'}.`, '/bookings', now);
  return { db: next, request };
}

// --- Rescheduling an online consultation ---------------------------------------------

// Last moment (absolute minutes) the session can be rescheduled: 1 hour before it starts.
const rescheduleDeadline = (session) => absMin(session.date, session.start) - RESCHEDULE_CUTOFF_MIN;

// Times this session was rescheduled (sessions moved before the count was kept show 1). At most MAX_RESCHEDULES.
const reschedulesUsed = (session) => session.rescheduleCount ?? (session.rescheduledFrom ? 1 : 0);
export const reschedulesLeft = (session) => Math.max(0, MAX_RESCHEDULES - reschedulesUsed(session));

export function canReschedule(session, now) {
  return session.mode === 'online' && displayStatus(session, now) === 'confirmed'
    && reschedulesLeft(session) > 0 && absMin(now.date, now.time) < rescheduleDeadline(session);
}
// Why a session cannot be rescheduled, for the screens.
export const rescheduleClosedText = (session) => (reschedulesLeft(session) === 0
  ? `This session has already been rescheduled ${MAX_RESCHEDULES} times, so it cannot be moved again.`
  : 'This session can no longer be rescheduled. Changes close 1 hour before the start time.');

// Meeting link of a Cal.com booking: its video link, else its Cal.com booking page (which shows the details).
// A group class booked on Cal.com: the family's own seat in that class (cancelling it frees only her seat).
const calSeat = (cals, date) => { const c = cals?.find((x) => x.date === date); return c ? { calUid: c.uid, calSeatUid: c.seatUid, meetUrl: calMeetUrl(c) } : {}; };
// Hashboard without a link: none here (Hashboard emails it to the family).
const calMeetUrl = (cal) => (/^https?:\/\//.test(cal.location ?? '') ? cal.location : isHashboardUid(cal.uid) ? null : `https://app.cal.com/booking/${cal.uid}`);
const calName = (uid) => (isHashboardUid(uid) ? 'Hashboard' : 'Cal.com');

function moveClass(db, s, date, time, now, { open = null, seat = null, link = null } = {}) {
  const m = classMoveDays(db, s, now, open);
  if (!m.dates.length) return { db, error: `There is no other ${s.title} day you can move to${m.limit ? ` before ${fmtDate(m.limit, 'short')}` : ''}. Please call us.` };
  if (!m.dates.includes(date) || time !== m.start) return { db, error: 'That class is not open to you. Choose one of the class days shown.' };
  const moved = { ...s, date, start: m.start, end: m.end,
    // The new day's meeting: her Cal.com seat, else the link the others have, else the placeholder (the experts
    // dashboard gives her that day's class meeting) when the old link was made for the old day only.
    ...(seat ? { meetUrl: calMeetUrl(seat), calUid: seat.uid, calSeatUid: seat.seatUid }
      : { calUid: undefined, calSeatUid: undefined, ...(link?.meetUrl ? { meetUrl: link.meetUrl, xdLink: link.xdLink || undefined }
        : { meetUrl: s.calUid || s.xdLink ? DEMO_MEET_URL : s.meetUrl ?? DEMO_MEET_URL, xdLink: undefined }) }),
    rescheduledFrom: s.rescheduledFrom ?? { date: s.date, start: s.start, end: s.end }, rescheduledAt: now.date, rescheduleCount: reschedulesUsed(s) + 1 };
  let [next, n] = bump(db);
  next = { ...next, sessions: next.sessions.map((x) => (x.id === s.id ? moved : x)),
    bookings: next.bookings.map((b) => (b.id === s.bookingId && b.validUntil && date > b.validUntil ? { ...b, validUntil: date } : b)) };
  next = note(next, n, 'rescheduled', 'Class moved', `${s.title} moved to ${fmtDate(date, 'short')}, ${fmtTime(m.start)}, with the others in that day's class.`, `/appointment/${s.id}`, now);
  return { db: next, session: moved };
}

// The care team moves an online session (the families' limits do not apply: any time before it ends, as often as needed).
// external: other families' sessions with this expert and the times the care team blocked.
export function adminMoveSession(db, sessionId, date, time, now, external = []) {
  const s = db.sessions.find((x) => x.id === sessionId);
  if (!s || s.mode !== 'online' || s.status === 'cancelled') return { db, error: 'Session not found.' };
  if (s.calUid) return { db, error: `This session is booked on ${calName(s.calUid)}. Move it in ${calName(s.calUid)}.` };
  if (s.group) return { db, error: 'A group class cannot be moved for one family.' };
  if (absMin(s.date, s.end) <= absMin(now.date, now.time)) return { db, error: 'This session is already over.' };
  if (!validDateTime(date, time)) return { db, error: 'Choose a date and time.' };
  if (date === s.date && time === s.start) return { db, error: 'Choose a different date or time.' };
  const pro = getPerson(s.proId);
  const duration = toMin(s.end) - toMin(s.start);
  const reason = slotState(pro, date, time, duration, { now, sessions: db.sessions.filter((x) => x.id !== s.id), external });
  if (reason) return { db, error: `That time is not free (${reason.toLowerCase()}). Choose another time.` };
  const booking = db.bookings.find((b) => b.id === s.bookingId);
  if (booking?.validUntil && date > booking.validUntil) return { db, error: `Choose a date on or before ${fmtDate(booking.validUntil)}, when the package ends.` };
  const moved = { ...s, date, start: time, end: fromMin(toMin(time) + duration), movedByTeam: s.movedByTeam ?? { date: s.date, start: s.start } };
  let [next, n] = bump(db);
  next = { ...next, sessions: next.sessions.map((x) => (x.id === s.id ? moved : x)) };
  next = note(next, n, 'rescheduled', 'Session moved', `Our care team moved ${s.title} with ${pro?.name ?? 'your expert'} to ${fmtDate(date, 'short')}, ${fmtTime(time)}.`, `/appointment/${s.id}`, now);
  return { db: next, session: moved };
}

// The care team changed a group class's time in the admin dashboard (from {start, end} to {start, end}): this family's
// classes at the old time that have not started move to the new time, on the same days, and the family is told.
// Classes booked through the teacher's Cal.com stay (moved there). -> { db, moved, onCal } (how many of each).
export function moveClassSessions(db, serviceId, from, to, now) {
  const due = (s) => s.group && s.serviceId === serviceId && s.start === from.start && s.status !== 'cancelled'
    && absMin(s.date, s.start) > absMin(now.date, now.time);
  const list = db.sessions.filter((s) => due(s) && !s.calUid), onCal = db.sessions.filter((s) => due(s) && s.calUid).length;
  if (!list.length) return { db, moved: 0, onCal };
  const ids = new Set(list.map((s) => s.id));
  let [next, n] = bump(db);
  next = { ...next, sessions: next.sessions.map((s) => (ids.has(s.id) ? { ...s, start: to.start, end: to.end } : s)) };
  next = note(next, n, 'rescheduled', 'Class time changed', `Your ${list[0].title.replace(/ class$/i, '')} ${list.length > 1 ? 'classes now start' : 'class now starts'} at ${fmtTime(to.start)} instead of ${fmtTime(from.start)}, on the same ${list.length > 1 ? 'days' : 'day'}.`, '/bookings', now);
  return { db: next, moved: list.length, onCal };
}

// The care team cancels an online session. In a package, the session can be booked again.
export function adminCancelSession(db, sessionId, now) {
  const s = db.sessions.find((x) => x.id === sessionId);
  if (!s || s.mode !== 'online' || s.status === 'cancelled') return { db, error: 'Session not found.' };
  if (s.calUid) return { db, error: `This session is booked on ${calName(s.calUid)}. Cancel it in ${calName(s.calUid)}.` };
  if (absMin(s.date, s.end) <= absMin(now.date, now.time)) return { db, error: 'This session is already over.' };
  const pro = getPerson(s.proId);
  let [next, n] = bump(db);
  next = { ...next, sessions: next.sessions.map((x) => (x.id === s.id ? { ...x, status: 'cancelled', cancelReason: 'Cancelled by the care team', cancelledAt: now.date } : x)) };
  next = note(next, n, 'cancelled', 'Session cancelled', `${s.title} with ${pro?.name ?? 'your expert'} on ${fmtDate(s.date, 'short')}, ${fmtTime(s.start)} was cancelled by our care team. We will call you.`, '/bookings', now);
  return { db: next, session: s };
}

// A group class (yoga, Garbha Samskar) moves to another day of the same class: same teacher, same time, with the
// others in that day's class. These are the days: from today up to her last day (prenatal yoga: inside her valid days,
// classWindow; other classes: the next 60 days), not when the teacher is on leave or the family already has a session
// then. open: the teacher's Cal.com free times (a day Cal.com does not offer, or a full class, is left out).
export function classMoveDays(db, session, now, open = null) {
  const s = session;
  const cls = s?.group && classAt(planClass(s.serviceId, s.of, s.date, s.start), s.start);
  if (!cls) return { dates: [] };
  const mine = db.sessions.filter((x) => x.bookingId === s.bookingId && x.serviceId === s.serviceId && x.status !== 'cancelled');
  const limit = classWindow(mine, s.serviceId, s.of), until = limit ?? addDays(now.date, 60);
  const dates = classDates(db, now, cls, getPerson(s.proId), 60, until, s.title, now.date, open).dates.filter((d) => d !== s.date);
  return { dates, start: cls.start, end: cls.end, until, limit };
}

// Moves one session to a new date/time with the same expert. Keeps where it was originally booked.
// cal: the move on Cal.com (Cal.com checks the expert is free). The server moves it there only after this
// function accepted the same change, so the 1-hour cutoff and the package end are always checked first.
// A group class (cls, set by the server): { open, seat, link }: the teacher's Cal.com free times, the family's seat in
// the new day's class on Cal.com, and the meeting link the others in that class already have (see makeupClass).
export function rescheduleSession(db, sessionId, date, time, now, cal = null, cls = {}) {
  const s = db.sessions.find((x) => x.id === sessionId);
  if (!s) return { db, error: 'Appointment not found.' };
  if (!canReschedule(s, now)) return { db, error: rescheduleClosedText(s) };
  if (s.group) return moveClass(db, s, date, time, now, cls);
  if (!validDateTime(date, time)) return { db, error: 'Choose a date and time.' };
  if (absMin(date, time) <= absMin(now.date, now.time)) return { db, error: 'That time has passed. Please choose another time.' };
  const pro = getPerson(s.proId);
  const duration = toMin(s.end) - toMin(s.start);
  const others = { now, sessions: db.sessions.filter((x) => x.id !== s.id), external: db.externalExpertSlots };
  // Cal.com checks the expert is free; the family must be free too.
  const reason = cal ? (clashesWithMine(others.sessions, date, time, duration) ? 'You have another session' : null) : slotState(pro, date, time, duration, others);
  if (reason) return { db, error: `That time is not available (${reason.toLowerCase()}). Choose another time.` };
  if (date === s.date && time === s.start) return { db, error: 'Choose a different date or time.' };
  // Same rule as booking a session in a package: not after the package's last day.
  const booking = db.bookings.find((b) => b.id === s.bookingId);
  if (booking?.validUntil && date > booking.validUntil) return { db, error: `Choose a date on or before ${fmtDate(booking.validUntil)}, when your package ends.` };
  const moved = { ...s, date, start: time, end: cal ? cal.end : fromMin(toMin(time) + duration), ...(cal && { calUid: cal.uid, meetUrl: calMeetUrl(cal) }),
    rescheduledFrom: s.rescheduledFrom ?? { date: s.date, start: s.start, end: s.end }, rescheduledAt: now.date, rescheduleCount: reschedulesUsed(s) + 1 };
  let [next, n] = bump(db);
  next = { ...next, sessions: next.sessions.map((x) => (x.id === s.id ? moved : x)) };
  next = note(next, n, 'rescheduled', 'Appointment rescheduled',
    `${s.title} moved to ${fmtDate(date, 'short')}, ${fmtTime(time)}.`, `/appointment/${s.id}`, now);
  return { db: next, session: moved };
}

