// Pure booking operations on the demo database. Each returns a new db object.
// In production these run server-side (Supabase) with verified payment webhooks.
import { getConsultOption, getNursingPackage, getPerson, getService, packagePrice, pregnancyPackages, PACKAGE_SERVICE_ID, sessionMinutes, expertIncludes, yogaSwapOptions, expertsForService } from './catalog.js';
import { slotState, onLeave } from './slots.js';
import { checkNurse, dateConflict, serviceDates, validateRange, earliestStart } from './nursing.js';
import { addDays, dow, fmtDate, fmtTime, fmtRange, toMin, fromMin, absMin, shiftEndAbs } from './dates.js';
import { DEMO_MEET_URL, RESERVATION_MINUTES, SHIFT_OPTIONS, RESCHEDULE_CUTOFF_MIN } from '../config.js';

// Notifications: only the last 3 days are kept, and a read one goes 1 day after it was read.
const NOTIF_KEEP_MIN = 3 * 1440;
const NOTIF_READ_KEEP_MIN = 1440;
export const currentNotifications = (list, now) => {
  const at = absMin(now.date, now.time);
  return (list ?? []).filter((n) => at - absMin(n.date, n.time) < NOTIF_KEEP_MIN && !(n.read && n.readAt != null && at - n.readAt >= NOTIF_READ_KEEP_MIN));
};
// Marks notifications read (all when ids is null), noting when, and drops the ones that are past their time.
export const readNotifications = (list, ids, now) => currentNotifications(list, now)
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
export const nursingDatesError = (pkg, n, now) => (!validDateTime(n.start, '00:00') || !validDateTime(n.end, '00:00')
  ? 'Choose the start and end dates again.'
  : validateRange(pkg, n.start, n.end, now.date, firstCareDay(now, n, pkg)));

// Turns the nursing part of a booking draft into an availability request.
export function nursingRequest(db, nursing) {
  const pkg = getNursingPackage(nursing.packageId);
  const shift = shiftOption(nursing.shiftType, nursing.shiftId);
  const address = db.addresses.find((a) => a.id === nursing.addressId) ?? db.addresses[0];
  const dates = [];
  for (let d = nursing.start; d && d <= nursing.end; d = addDays(d, 1)) if (!pkg.weeklyOff.includes(dow(d))) dates.push(d);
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

const note = (db, n, type, title, body, link, now) => ({
  ...db,
  notifications: [{ id: `N-${n}-${type}`, type, title, body, date: now.date, time: now.time, link, read: false }, ...db.notifications],
});

const addToTeam = (db, id) => (db.careTeam.includes(id) ? db : { ...db, careTeam: [...db.careTeam, id] });

// --- Temporary nurse reservation during checkout -------------------------------------

export function reserveNurse(db, nurseId, req, nowMs) {
  // One reservation per customer checkout: release any earlier one first.
  let next = {
    ...db,
    reservations: db.reservations.map((r) => (r.status === 'active' && r.customerId === db.customer.id ? { ...r, status: 'released' } : r)),
  };
  const nurse = getPerson(nurseId);
  const result = checkNurse(nurse, req, nurseCtx(next, nowMs));
  if (!result.available) return { db, error: `${nurse.name} is no longer available for these dates.` };
  const [db2, n] = bump(next);
  const reservation = {
    id: `CW-R-${n}`, nurseId, customerId: db.customer.id, dates: req.dates, start: req.shiftStart, end: req.shiftEnd,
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

export function priceSummary(amount) {
  // Demo: no discounts, taxes or other charges. Kept as explicit lines so they can be configured.
  return { fee: amount, discount: 0, tax: 0, other: 0, total: amount };
}

// --- Confirm after (simulated) payment --------------------------------------------------

export function confirmConsultBooking(db, draft, { now, method }) {
  const option = getConsultOption(draft.serviceId, draft.optionId);
  const pro = getPerson(draft.proId);
  const service = getService(draft.serviceId);
  // draft.cal: the booking on Cal.com (the expert's real calendar), which decides the time. The server books it
  // only after this function has accepted the same draft once without it, so a refused payment never books.
  const cal = draft.cal;
  if (!option || !pro || !service) return { db, error: 'Please choose the session again.' };
  if (service.packageOnly) return { db, error: 'This session comes only with a pregnancy package.' };
  if (pro.active === false || !pro.services?.includes(service.id)) return { db, error: `${pro.name} does not offer this session now. Please choose another expert.` };
  // Times come from the app; the number of sessions and their length come from the option that is paid for.
  const asked = cal ? [{ date: cal.date, start: cal.start }]
    : draft.sessions?.length ? draft.sessions : [{ date: draft.date, start: draft.time }];
  if (!cal && asked.length !== option.sessions) return { db, error: 'Not every session could be scheduled. Please choose the date and time again.' };
  if (!asked.every((s) => validDateTime(s?.date, s?.start))) return { db, error: 'Please choose the date and time again.' };
  if (cal) {
    // Cal.com decides if the expert is free; these are the app's own rules, checked before Cal.com is asked.
    if (option.sessions !== 1) return { db, error: `${pro.name} is booked one session at a time. Please choose a single session.` };
    if (absMin(cal.date, cal.start) <= absMin(now.date, now.time)) return { db, error: 'That time has passed. Please choose another time.' };
    if (db.sessions.some((s) => s.proId === pro.id && s.date === cal.date && s.start === cal.start && s.status !== 'cancelled')) {
      return { db, error: 'You have already booked this session. See My Bookings.' };
    }
  }
  const planned = cal ? [{ date: cal.date, start: cal.start, end: cal.end }]
    : asked.map((s) => ({ date: s.date, start: s.start, end: fromMin(toMin(s.start) + option.duration) }))
      .sort((a, b) => absMin(a.date, a.start) - absMin(b.date, b.start));
  // A pack of sessions is used within its validity, counted from the first session.
  const lastDay = option.validityDays ? addDays(planned[0].date, option.validityDays) : null;
  if (lastDay && planned.some((s) => s.date > lastDay)) return { db, error: `All sessions must be on or before ${fmtDate(lastDay)}, ${option.validityDays} days after the first one.` };
  const ctx = expertCtx(db, now);
  if (!cal) for (const [i, s] of planned.entries()) {
    const reason = slotState(pro, s.date, s.start, option.duration, ctx)
      || (planned.slice(0, i).some((o) => o.date === s.date && toMin(o.start) < toMin(s.end) && toMin(s.start) < toMin(o.end)) && 'Two sessions at the same time');
    if (reason) return { db, error: `The slot on ${fmtDate(s.date)} at ${fmtTime(s.start)} is no longer available (${reason.toLowerCase()}). Choose another time.` };
  }
  let [next, n] = bump(db);
  const bookingId = `CW-B-${n}`;
  const paymentId = option.price > 0 ? `CW-P-${n}` : null;
  const title = service.name;
  const sessions = planned.map((s, i) => ({
    id: `CW-S-${n}-${i + 1}`, bookingId, customerId: db.customer.id, proId: pro.id, serviceId: service.id, title,
    date: s.date, start: s.start, end: s.end, mode: 'online', status: 'confirmed', meetUrl: cal ? calMeetUrl(cal) : DEMO_MEET_URL, seq: i + 1, of: planned.length,
    ...(cal && { calUid: cal.uid }),
  }));
  const booking = {
    id: bookingId, type: 'consult', customerId: db.customer.id, serviceId: service.id, proId: pro.id,
    optionId: option.id, optionLabel: option.label, sessionsTotal: option.sessions, amount: option.price,
    status: 'confirmed', paymentStatus: option.price > 0 ? 'paid' : 'not_required', assignmentStatus: 'assigned',
    createdAt: now.date, paymentId,
    validUntil: option.validityDays ? addDays(planned[0].date, option.validityDays) : undefined,
  };
  next = { ...next, bookings: [...next.bookings, booking], sessions: [...next.sessions, ...sessions] };
  if (paymentId) {
    next = { ...next, payments: [...next.payments, { id: paymentId, bookingId, amount: option.price, method, status: 'paid', date: now.date, invoiceNo: `CW-INV-${n}`, demo: true }] };
  }
  next = addToTeam(next, pro.id);
  const first = sessions[0];
  next = note(next, n, 'booking', 'Booking confirmed',
    `${title} with ${pro.name} on ${fmtDate(first.date)} at ${fmtTime(first.start)}${sessions.length > 1 ? ` (+${sessions.length - 1} more sessions)` : ''}.`,
    sessions.length > 1 ? `/care/plan/${bookingId}` : `/appointment/${first.id}`, now);
  if (paymentId) next = note(next, n, 'payment', 'Payment successful', `₹${option.price.toLocaleString('en-IN')} received for ${title} (demo payment).`, `/receipt/${paymentId}`, now);
  return { db: next, booking };
}

export function confirmNursingBooking(db, draft, { now, nowMs, method }) {
  const datesError = getNursingPackage(draft.nursing?.packageId) ? nursingDatesError(getNursingPackage(draft.nursing.packageId), draft.nursing, now) : 'Choose a care package.';
  if (datesError) return { db: draft.reservationId ? releaseReservation(db, draft.reservationId) : db, error: datesError };
  const req = nursingRequest(db, draft.nursing);
  const nurse = getPerson(draft.nurseId);
  const reservation = db.reservations.find((r) => r.id === draft.reservationId);
  if (!reservation || reservation.status !== 'active' || reservation.expiresAt <= nowMs) {
    return { db: draft.reservationId ? releaseReservation(db, draft.reservationId, 'expired') : db, error: 'Your reservation expired. Please select the nurse again.' };
  }
  const check = checkNurse(nurse, req, nurseCtx(db, nowMs, reservation.id));
  if (!check.available) return { db: releaseReservation(db, reservation.id), error: `${nurse.name} is no longer available for these dates.` };
  let [next, n] = bump(db);
  const bookingId = `CW-B-${n}`;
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
    packageId: req.pkg.id, optionLabel: req.pkg.name, sessionsTotal: req.dates.length, amount: req.price,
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
    payments: [...next.payments, { id: paymentId, bookingId, amount: req.price, method, status: 'paid', date: now.date, invoiceNo: `CW-INV-${n}`, demo: true }],
  };
  next = releaseReservation(next, reservation.id, 'converted');
  next = addToTeam(next, nurse.id);
  next = draft.extendsBookingId
    ? note(next, n, 'booking', 'Care extended', `Newborn nursing with ${nurse.name} now continues ${fmtRange(req.start, req.end)}.`, `/care/plan/${bookingId}`, now)
    : note(next, n, 'booking', 'Booking confirmed', `${req.pkg.name} with ${nurse.name}, ${fmtRange(req.start, req.end)}.`, `/care/plan/${bookingId}`, now);
  next = note(next, n, 'payment', 'Payment successful', `₹${req.price.toLocaleString('en-IN')} received for ${req.pkg.name} (demo payment).`, `/receipt/${paymentId}`, now);
  const inc = draft.extendsBookingId ? [] : expertIncludes(req.pkg);
  if (inc.length) {
    const list = (xs) => xs.map((i) => i.label.toLowerCase()).join(' and ');
    const own = inc.filter((i) => !isYoga(i.serviceId)), yoga = inc.filter((i) => isYoga(i.serviceId));
    next = note(next, n, 'schedule', 'Schedule your expert sessions', `${req.pkg.name} includes ${list(inc)}.${own.length ? ` Choose a date and time for the ${list(own)} in My Bookings.` : ''}${yoga.length ? ` Yoga classes are on ${YOGA_CLASS.label}: choose your first class in My Bookings, or swap them.` : ''}`, '/bookings', now);
  }
  next = note(next, n, 'nurse_assigned', 'Nurse assigned', `${nurse.name} will care for your baby from ${fmtDate(req.start)} (${fmtTime(req.shiftStart)} – ${fmtTime(req.shiftEnd)}).`, `/care/plan/${bookingId}`, now);
  return { db: next, booking };
}

// --- Pregnancy combination packages: paid in the app, sessions scheduled by the care team -------

export const COORDINATOR_ID = 'CW-E-001';

export function confirmPackageBooking(db, draft, { now, method }) {
  // Only a package on sale for the chosen month of pregnancy (not one switched off or meant for another month).
  const pkg = pregnancyPackages(Number(draft.stage?.month)).find((p) => p.id === draft.packageId);
  if (!pkg) return { db, error: 'This package is no longer available.' };
  let [next, n] = bump(db);
  const bookingId = `CW-B-${n}`;
  const paymentId = `CW-P-${n}`;
  const booking = {
    id: bookingId, type: 'package', customerId: db.customer.id, serviceId: PACKAGE_SERVICE_ID, proId: COORDINATOR_ID,
    packageId: pkg.id, optionLabel: pkg.name, includes: pkg.includes.map((i) => ({ ...i })),
    sessionsTotal: pkg.includes.reduce((a, i) => a + i.sessions, 0), amount: pkg.price, month: Number(draft.stage.month),
    status: 'confirmed', paymentStatus: 'paid', assignmentStatus: 'pending', createdAt: now.date, paymentId,
    validUntil: addDays(now.date, pkg.validityDays ?? 90),
  };
  next = {
    ...next,
    bookings: [...next.bookings, booking],
    payments: [...next.payments, { id: paymentId, bookingId, amount: pkg.price, method, status: 'paid', date: now.date, invoiceNo: `CW-INV-${n}`, demo: true }],
  };
  const coordinator = getPerson(COORDINATOR_ID);
  const yoga = pkg.includes.some((i) => isYoga(i.serviceId));
  next = note(next, n, 'booking', 'Package booked', `${pkg.name}: choose a date and time for each consultation in My Bookings.${yoga ? ` ${coordinator?.name ?? 'Your care coordinator'} will call you to arrange your yoga classes.` : ''}`, '/bookings', now);
  next = note(next, n, 'payment', 'Payment successful', `₹${pkg.price.toLocaleString('en-IN')} received for ${pkg.name} (demo payment).`, `/receipt/${paymentId}`, now);
  return { db: next, booking };
}

// Adds rescue days to a nursing plan: the same nurse and shift, on the next service days after care ends.
// If the nurse is not free then, nothing is booked and the care team arranges it (booking: null).
function addRescueDays(db, root, count, now, nowMs) {
  const cur = careSummary(db, root, now).current;
  const off = getNursingPackage(root.packageId)?.weeklyOff ?? [0];
  const start = extensionStart(db, root, now, off);
  const dates = serviceDates(start, count, off);
  const nurse = getPerson(cur.proId);
  const req = { start, end: dates.at(-1), dates, shiftType: cur.shiftType, shiftStart: cur.shiftStart, shiftEnd: cur.shiftEnd, area: root.address?.area, address: root.address };
  if (!nurse?.skills || !checkNurse(nurse, req, nurseCtx(db, nowMs)).available) return { db, booking: null };
  let [next, n] = bump(db);
  const bookingId = `CW-B-${n}`;
  const night = cur.shiftType === 'night';
  const booking = {
    id: bookingId, type: 'nursing', customerId: root.customerId, serviceId: 'newborn-nursing', proId: nurse.id,
    packageId: root.packageId, optionLabel: night ? 'Rescue nights' : 'Rescue days', rescue: true, extendsBookingId: root.id,
    sessionsTotal: dates.length, amount: 0, start, end: req.end, dates, shiftType: cur.shiftType, shiftStart: cur.shiftStart, shiftEnd: cur.shiftEnd,
    address: root.address, status: 'confirmed', paymentStatus: 'not_required', assignmentStatus: 'confirmed', createdAt: now.date,
  };
  const sessions = dates.map((date, i) => ({
    id: `CW-S-${n}-${i + 1}`, bookingId, customerId: root.customerId, proId: nurse.id, serviceId: 'newborn-nursing',
    title: `Newborn Nursing — Rescue ${night ? 'night' : 'day'}`, date, start: cur.shiftStart, end: cur.shiftEnd, mode: 'home', status: 'confirmed', seq: i + 1, of: dates.length,
  }));
  const shifts = dates.map((date) => ({ nurseId: nurse.id, date, start: cur.shiftStart, end: cur.shiftEnd, shiftType: cur.shiftType, customerId: root.customerId, bookingId }));
  next = { ...next, bookings: [...next.bookings, booking], sessions: [...next.sessions, ...sessions], nurseShifts: [...next.nurseShifts, ...shifts] };
  return { db: next, booking };
}

// --- Yoga classes in nurse + expert packages ---------------------------------------------
// Group classes at fixed times: every Tuesday and Friday, 7:00 – 8:30 AM. The family picks the first class's date;
// the other classes follow on the next class days.
export const YOGA_CLASS = { days: [2, 5], start: '07:00', end: '08:30', label: 'Tuesdays and Fridays, 7:00 – 8:30 AM' };
export const yogaTeacher = () => expertsForService('postnatal-yoga')[0];
export const isYogaDay = (date) => YOGA_CLASS.days.includes(dow(date));

// Why the family cannot join the class on a date (null if they can): not a class day, past, the instructor on leave,
// or another of the family's own sessions at that time. Other families in the class do not matter.
function yogaClassState(pro, date, db, now) {
  if (!isYogaDay(date)) return 'No class';
  if (date < now.date || (date === now.date && YOGA_CLASS.start <= now.time)) return 'Past';
  if (onLeave(pro, date)) return 'On leave';
  const start = toMin(YOGA_CLASS.start), end = toMin(YOGA_CLASS.end);
  const clash = db.sessions.some((s) => s.date === date && s.status !== 'cancelled' && s.mode === 'online' && start < toMin(s.end) && toMin(s.start) < end);
  return clash ? 'You have another session' : null;
}

// The class dates from a first date: the next class days, skipping any that clash, so no class ever clashes.
export function yogaDates(db, first, count, now, horizon = 120) {
  const pro = yogaTeacher();
  if (!pro || !first || yogaClassState(pro, first, db, now)) return { dates: [], error: 'There is no class you can join on that date.' };
  const dates = [];
  for (let i = 0; i <= horizon && dates.length < count; i++) {
    const d = addDays(first, i);
    if (!yogaClassState(pro, d, db, now)) dates.push(d);
  }
  return { dates, error: dates.length < count ? 'There are not enough classes for every session.' : null };
}

// Yoga classes the family still has to plan: nurse + expert packages, not swapped, care not ended.
export function yogaToPlan(db, now) {
  return db.bookings
    .filter((b) => b.customerId === db.customer.id && b.type === 'nursing' && !b.extendsBookingId && b.status !== 'cancelled' && (b.end ?? '') >= now.date && !b.yogaSwap)
    .map((b) => {
      const sessions = expertIncludes(getNursingPackage(b.packageId)).find((i) => isYoga(i.serviceId))?.sessions ?? 0;
      const booked = db.sessions.filter((s) => s.bookingId === b.id && isYoga(s.serviceId) && s.status !== 'cancelled').length;
      return { booking: b, serviceId: 'postnatal-yoga', sessions, left: sessions - booked, yoga: true };
    })
    .filter((i) => i.sessions > 0 && i.left > 0);
}

// Books all the remaining yoga classes of a nurse + expert package from a first class date (fixed class time).
export function scheduleYogaClasses(db, { bookingId, date }, now) {
  const item = yogaToPlan(db, now).find((i) => i.booking.id === bookingId);
  if (!item) return { db, error: 'There are no yoga classes left to schedule.' };
  if (!date) return { db, error: 'Choose the date of your first class.' };
  if (!isYogaDay(date)) return { db, error: `Yoga classes are held on ${YOGA_CLASS.label}.` };
  const pro = yogaTeacher();
  const r = yogaDates(db, date, item.left, now);
  if (r.error) return { db, error: r.error };
  const done = item.sessions - item.left;
  let [next, n] = bump(db);
  const sessions = r.dates.map((d, i) => ({
    id: `CW-S-${n}-${i + 1}`, bookingId, customerId: item.booking.customerId, proId: pro.id, serviceId: 'postnatal-yoga', title: 'Postnatal Yoga Class', group: true,
    packageId: item.booking.packageId, date: d, start: YOGA_CLASS.start, end: YOGA_CLASS.end, mode: 'online', status: 'confirmed', meetUrl: DEMO_MEET_URL, seq: done + i + 1, of: item.sessions,
  }));
  next = addToTeam({ ...next, sessions: [...next.sessions, ...sessions] }, pro.id);
  next = note(next, n, 'booking', 'Yoga classes scheduled', `${sessions.length} postnatal yoga classes with ${pro.name}, ${YOGA_CLASS.label}, ${fmtRange(r.dates[0], r.dates.at(-1))}.`, `/care/plan/${bookingId}/experts`, now);
  return { db: next, sessions };
}

// Pregnancy package yoga is arranged by the care team; customers choose the time of every other included session.
export const isYoga = (serviceId) => /yoga/.test(serviceId ?? '');

// Online sessions a booking includes: a pregnancy package's services, or a nurse + expert package's consultations.
export function includedItems(booking) {
  if (booking.type === 'package') return booking.includes ?? [];
  if (booking.type === 'nursing' && !booking.extendsBookingId) {
    const pkg = getNursingPackage(booking.packageId);
    const items = expertIncludes(pkg).filter((i) => i.serviceId);
    const swap = booking.yogaSwap && yogaSwapOptions(pkg).find((o) => o.id === booking.yogaSwap.optionId);
    if (!swap) return items;
    // Yoga classes swapped: they are replaced by the option's sessions (rescue nights are nurse visits, not online sessions).
    const out = items.filter((i) => !isYoga(i.serviceId)).map((i) => ({ ...i }));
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

// Sessions the family books itself: everything except group yoga classes (a private yoga session counts).
export const bookedBySelf = (item) => !isYoga(item.serviceId) || !!item.private;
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
export function yogaSwapState(db, booking, now) {
  const pkg = booking && getNursingPackage(booking.packageId);
  const classes = expertIncludes(pkg).find((i) => isYoga(i.serviceId))?.sessions ?? 0;
  const options = yogaSwapOptions(pkg);
  const swapped = booking?.yogaSwap ? options.find((o) => o.id === booking.yogaSwap.optionId) ?? { label: booking.yogaSwap.label } : null;
  const held = db.sessions.some((s) => s.bookingId === booking?.id && isYoga(s.serviceId) && s.status !== 'cancelled' && (s.date + s.end) <= (now.date + now.time));
  const reason = !classes || !options.length ? 'This package has no yoga classes to swap.'
    : swapped ? 'Your yoga classes are already swapped.'
    : booking.status === 'cancelled' || (booking.end ?? '') < now.date ? 'This care package has ended.'
    : held ? 'Yoga classes have already started, so they cannot be swapped.' : null;
  return { classes, options, swapped, canSwap: !reason, reason };
}

// Swaps all the yoga classes of a nurse + expert package for one option. Upcoming yoga classes are cancelled.
export function swapYoga(db, bookingId, optionId, now, nowMs = Date.now()) {
  const b = db.bookings.find((x) => x.id === bookingId);
  if (!b) return { db, error: 'Booking not found.' };
  const st = yogaSwapState(db, b, now);
  if (!st.canSwap) return { db, error: st.reason };
  const opt = st.options.find((o) => o.id === optionId);
  if (!opt) return { db, error: 'Choose what you would like instead.' };
  let [next, n] = bump(db);
  next = { ...next, sessions: next.sessions.map((s) => (s.bookingId === bookingId && isYoga(s.serviceId) && s.status === 'confirmed' ? { ...s, status: 'cancelled', cancelReason: 'Yoga swapped' } : s)) };
  // Rescue nights: that many extra days (or nights, as per the family's shift) with the same nurse, right after care ends.
  const rescue = opt.rescueNights ? addRescueDays(next, b, opt.rescueNights, now, nowMs) : null;
  if (rescue) next = rescue.db;
  const swap = { optionId, label: opt.label, rescueNights: opt.rescueNights ?? 0, at: now.date, ...(rescue && { rescueBookingId: rescue.booking?.id ?? null }) };
  next = { ...next, bookings: next.bookings.map((x) => (x.id === bookingId ? { ...x, yogaSwap: swap } : x)) };
  const added = rescue?.booking;
  const then = opt.rescueNights ? (added ? `${getPerson(added.proId)?.name ?? 'Your nurse'} will care for your baby for ${added.dates.length} more ${added.shiftType === 'night' ? 'nights' : 'days'}: ${fmtRange(added.start, added.end)}.` : 'Our care team will call you to plan your rescue nights.')
    : opt.add?.length ? 'Choose a date and time for each session.'
    : 'Our care team will call you to arrange it.';
  next = note(next, n, 'booking', 'Yoga classes swapped', `You swapped your ${st.classes} yoga classes for ${opt.label}. ${then}`, `/care/plan/${bookingId}/experts`, now);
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
      && (b.type === 'package' || (b.type === 'nursing' && !b.extendsBookingId && (b.end ?? '') >= now.date)))
    .flatMap((b) => packageProgress(db, b).items.filter((i) => bookedBySelf(i) && i.scheduled < i.sessions && !waitingOn(db, b, i.serviceId, now))
      .map((i) => ({ booking: b, serviceId: i.serviceId, sessions: i.sessions, left: i.sessions - i.scheduled, private: !!i.private })));
}

// Schedules one included session (pregnancy package or nurse + expert package) with an expert.
// The care team can schedule any session; a customer (byCustomer) every session except yoga.
// The slot must be free for the expert (external: other families' busy times) and must not overlap
// any of the customer's own sessions.
export function schedulePackageSession(db, { bookingId, serviceId, proId, date, start }, now, external = [], { byCustomer = false } = {}) {
  const b = db.bookings.find((x) => x.id === bookingId);
  if (!b || !includedItems(b).length) return { db, error: 'Package booking not found.' };
  if (b.status === 'cancelled') return { db, error: 'This package was cancelled.' };
  if (byCustomer && b.type === 'nursing' && (b.end ?? '') < now.date) return { db, error: 'This nursing care has ended, so its sessions can no longer be booked.' };
  const item = packageProgress(db, b).items.find((i) => i.serviceId === serviceId);
  const service = getService(serviceId);
  if (!item || !service) return { db, error: 'That service is not part of this package.' };
  if (byCustomer && !bookedBySelf(item)) return { db, error: 'Yoga classes are arranged by our care team.' };
  const waiting = byCustomer && waitingOn(db, b, serviceId, now);
  if (waiting) return { db, error: `You can book your next ${itemName(item)} after your session on ${fmtDate(waiting.date)}.` };
  if (item.scheduled >= item.sessions) return { db, error: item.sessions === 1 ? `Your ${service.name} session is already scheduled.` : `All ${item.sessions} ${service.name} sessions are already scheduled.` };
  const pro = getPerson(proId);
  if (!pro || pro.active === false || !pro.services?.includes(serviceId)) return { db, error: 'Choose an expert who offers this service.' };
  if (!validDateTime(date, start)) return { db, error: 'Choose a date and time.' };
  if (b.validUntil && date > b.validUntil) return { db, error: `The package is valid until ${fmtDate(b.validUntil)}. Choose an earlier date.` };
  const duration = sessionMinutes(serviceId);
  const reason = slotState(pro, date, start, duration, { now, sessions: db.sessions, external });
  if (reason === 'You have another session') return { db, error: 'You already have another session at that time. Choose a different time.' };
  if (reason) return { db, error: `${pro.name} is not free then (${reason.toLowerCase()}).` };
  let [next, n] = bump(db);
  const session = {
    id: `CW-S-${n}-1`, bookingId, customerId: b.customerId, proId, serviceId, title: itemName(item), ...(item.private && { private: true }), packageId: b.packageId,
    date, start, end: fromMin(toMin(start) + duration), mode: 'online', status: 'confirmed', meetUrl: DEMO_MEET_URL, seq: item.scheduled + 1, of: item.sessions,
  };
  next = { ...next, sessions: [...next.sessions, session] };
  const left = packageProgress(next, b).left;
  if (b.type === 'package') next = { ...next, bookings: next.bookings.map((x) => (x.id === bookingId ? { ...x, assignmentStatus: left === 0 ? 'assigned' : 'partial' } : x)) };
  next = addToTeam(next, proId);
  next = note(next, n, 'booking', 'Session scheduled', `${itemName(item)} with ${pro.name} on ${fmtDate(date)} at ${fmtTime(start)} (${b.optionLabel}).`, `/appointment/${session.id}`, now);
  return { db: next, session };
}

export function submitEnquiry(db, enquiry, now) {
  const [next, n] = bump(db);
  const e = { id: `CW-Q-${n}`, ...enquiry, createdAt: now.date, status: 'received' };
  return note({ ...next, enquiries: [...next.enquiries, e] }, n, 'enquiry', 'Nursing enquiry received',
    'Ananya S. will call you to plan nursing care for after discharge.', '/profile/help', now);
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
  const group = db.bookings.filter((b) => (b.id === plan.id || b.extendsBookingId === plan.id) && b.status !== 'cancelled');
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

export const pendingReplacement = (db, planId) => (db.replacementRequests ?? []).find((r) => r.bookingId === planId && r.status === 'received');

// Care team (CRM): the family asked (e.g. on WhatsApp) to move their nursing days. Every day of the booking from `from`
// on that has not started is moved, in order, to the service days from `start` (weekly offs skipped, the same number of
// days). Moved days go back to the booking's nurse (a backup was only for the old dates). Days already checked in
// (`checked`: dates) never move. ctx: { shifts: every nurse's shifts, leaves }. Answers { db, moves: [{ from, to }],
// onLeave: [dates the nurse is on leave: they need a backup] } or { db, error }.
export function moveNursingDays(db, { bookingId, from, start }, now, { shifts, leaves, checked = [] }) {
  const b = db.bookings.find((x) => x.id === bookingId);
  if (!b || b.type !== 'nursing' || b.status === 'cancelled') return { db, error: 'Nursing booking not found.' };
  if (!validDateTime(from, '00:00') || !validDateTime(start, '00:00')) return { db, error: 'Choose the dates again.' };
  const weeklyOff = getNursingPackage(b.packageId)?.weeklyOff ?? [0];
  const mine = db.nurseShifts.filter((s) => s.bookingId === bookingId);
  const started = (s) => checked.includes(s.date) || s.date < now.date || (s.date === now.date && now.time >= s.start);
  const moving = mine.filter((s) => s.date >= from && !started(s)).sort((a, c) => a.date.localeCompare(c.date));
  if (!moving.length) return { db, error: 'No days left to move from this date: they have started or passed.' };
  if (weeklyOff.includes(dow(start))) return { db, error: 'The new start date is a Sunday (weekly off). Choose another day.' };
  const first = moving[0];
  if (start < now.date || (start === now.date && now.time >= first.start)) return { db, error: "The new dates must start from a shift that has not started yet." };
  const kept = mine.filter((s) => !moving.includes(s)).map((s) => s.date);
  const to = [];
  for (let d = start; to.length < moving.length; d = addDays(d, 1)) if (!weeklyOff.includes(dow(d)) && !kept.includes(d)) to.push(d);
  if (to.every((d, i) => d === moving[i].date)) return { db, error: 'These are already the dates.' };
  const nurse = getPerson(b.proId);
  if (!nurse) return { db, error: 'The booking has no nurse.' };
  const others = shifts.filter((s) => s.bookingId !== bookingId);
  const req = { shiftType: b.shiftType, shiftStart: first.start, shiftEnd: first.end };
  const ctx = { shifts: others, leaves, reservations: [], nowMs: 0 };
  const clash = [];
  const leaveDays = [];
  for (const d of to) {
    const why = dateConflict(nurse, d, req, ctx);
    if (why === 'On leave') leaveDays.push(d); else if (why) clash.push(`${fmtDate(d)} (${why.toLowerCase()})`);
  }
  if (clash.length) return { db, error: `${nurse.name} is not free on ${clash.join(', ')}. Choose other dates, or move fewer days.` };
  const moves = moving.map((s, i) => ({ from: s.date, to: to[i] }));
  const newDate = new Map(moves.map((m) => [m.from, m.to]));
  const dates = [...kept, ...to].sort();
  let [next, n] = bump(db);
  next = {
    ...next,
    bookings: next.bookings.map((x) => (x.id === bookingId ? { ...x, dates, start: dates[0], end: dates.at(-1) } : x)),
    sessions: next.sessions.map((s) => (s.bookingId === bookingId && s.mode === 'home' && newDate.has(s.date)
      ? (({ coverFor: _c, ...rest }) => ({ ...rest, date: newDate.get(s.date), proId: nurse.id }))(s) : s)),
    nurseShifts: [
      ...next.nurseShifts.filter((s) => !(s.bookingId === bookingId && newDate.has(s.date))),
      ...moving.map(({ originalNurseId: _o, coverReason: _r, ...s }) => ({ ...s, date: newDate.get(s.date), nurseId: nurse.id })),
    ],
  };
  next = note(next, n, 'booking', 'Care dates changed',
    `As you asked, newborn nursing with ${nurse.name} now runs ${fmtRange(dates[0], dates.at(-1))} (${moves.length} day${moves.length === 1 ? '' : 's'} moved). Same shift timings.`,
    `/care/plan/${bookingId}`, now);
  return { db: next, moves, onLeave: leaveDays, nurse };
}

export function requestReplacement(db, planId, { reason, details, when, date }, now) {
  const plan = db.bookings.find((b) => b.id === planId && b.type === 'nursing' && !b.extendsBookingId && b.status !== 'cancelled');
  if (!plan) return { db, error: 'Booking not found.' };
  if (pendingReplacement(db, planId)) return { db, error: 'Your earlier replacement request is still being arranged. Our care team will call you.' };
  if (!reason || typeof reason !== 'string') return { db, error: 'Choose a reason for the replacement.' };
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
    `Ananya S. will review your request and arrange a suitable nurse${when === 'date' ? ` from ${fmtDate(date)}` : ' as soon as possible'}.`, '/bookings', now);
  return { db: next, request };
}

// --- Rescheduling an online consultation ---------------------------------------------

// Last moment (absolute minutes) the session can be rescheduled: 1 hour before it starts.
const rescheduleDeadline = (session) => absMin(session.date, session.start) - RESCHEDULE_CUTOFF_MIN;

export function canReschedule(session, now) {
  return session.mode === 'online' && !session.group && displayStatus(session, now) === 'confirmed'
    && absMin(now.date, now.time) < rescheduleDeadline(session);
}

// Meeting link of a Cal.com booking: its video link, else its Cal.com booking page (which shows the details).
const calMeetUrl = (cal) => (/^https?:\/\//.test(cal.location ?? '') ? cal.location : `https://app.cal.com/booking/${cal.uid}`);

// Moves one session to a new date/time with the same expert. Keeps where it was originally booked.
// cal: the move on Cal.com (Cal.com checks the expert is free). The server moves it there only after this
// function accepted the same change, so the 1-hour cutoff and the package end are always checked first.
export function rescheduleSession(db, sessionId, date, time, now, cal = null) {
  const s = db.sessions.find((x) => x.id === sessionId);
  if (!s) return { db, error: 'Appointment not found.' };
  if (!canReschedule(s, now)) return { db, error: 'This session can no longer be rescheduled. Changes close 1 hour before the start time.' };
  if (!validDateTime(date, time)) return { db, error: 'Choose a date and time.' };
  if (absMin(date, time) <= absMin(now.date, now.time)) return { db, error: 'That time has passed. Please choose another time.' };
  const pro = getPerson(s.proId);
  const duration = toMin(s.end) - toMin(s.start);
  const others = { now, sessions: db.sessions.filter((x) => x.id !== s.id), external: db.externalExpertSlots };
  const reason = cal ? null : slotState(pro, date, time, duration, others);
  if (reason) return { db, error: `That time is not available (${reason.toLowerCase()}). Choose another time.` };
  if (date === s.date && time === s.start) return { db, error: 'Choose a different date or time.' };
  // Same rule as booking a session in a package: not after the package's last day.
  const booking = db.bookings.find((b) => b.id === s.bookingId);
  if (booking?.validUntil && date > booking.validUntil) return { db, error: `Choose a date on or before ${fmtDate(booking.validUntil)}, when your package ends.` };
  const moved = { ...s, date, start: time, end: cal ? cal.end : fromMin(toMin(time) + duration), ...(cal && { calUid: cal.uid, meetUrl: calMeetUrl(cal) }),
    rescheduledFrom: s.rescheduledFrom ?? { date: s.date, start: s.start, end: s.end }, rescheduledAt: now.date };
  let [next, n] = bump(db);
  next = { ...next, sessions: next.sessions.map((x) => (x.id === s.id ? moved : x)) };
  next = note(next, n, 'rescheduled', 'Appointment rescheduled',
    `Your ${s.title} with ${pro.name} moved to ${fmtDate(date)} at ${fmtTime(time)}.`, `/appointment/${s.id}`, now);
  return { db: next, session: moved };
}

