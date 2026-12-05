// Pure booking operations on the demo database. Each returns a new db object.
// In production these run server-side (Supabase) with verified payment webhooks.
import { getConsultOption, getNursingPackage, getPerson, getService, nurses, packagePrice, getPregnancyPackage, PACKAGE_SERVICE_ID, sessionMinutes } from './catalog.js';
import { slotState } from './slots.js';
import { checkNurse, countServiceDays } from './nursing.js';
import { addDays, dow, fmtDate, fmtTime, fmtRange, toMin, fromMin, absMin } from './dates.js';
import { DEMO_MEET_URL, RESERVATION_MINUTES, SHIFT_OPTIONS, RESCHEDULE_CUTOFF_MIN } from '../config.js';

export const expertCtx = (db, now) => ({ now, sessions: db.sessions, external: db.externalExpertSlots });

export const nurseCtx = (db, nowMs, excludeReservationId) => ({
  shifts: db.nurseShifts, leaves: db.nurseLeaves, reservations: db.reservations, nowMs, excludeReservationId,
});

export const shiftOption = (shiftType, shiftId) =>
  SHIFT_OPTIONS[shiftType]?.find((s) => s.id === shiftId) ?? SHIFT_OPTIONS[shiftType]?.[0];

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
  // draft.cal: already booked on Cal.com (the expert's real calendar), which decided the time.
  const cal = draft.cal;
  const planned = cal ? [{ date: cal.date, start: cal.start, end: cal.end }]
    : draft.sessions?.length ? draft.sessions : [{ date: draft.date, start: draft.time, end: fromMin(toMin(draft.time) + option.duration) }];
  const ctx = expertCtx(db, now);
  if (!cal) for (const s of planned) {
    const reason = slotState(pro, s.date, s.start, option.duration, ctx);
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
  next = note(next, n, 'nurse_assigned', 'Nurse assigned', `${nurse.name} will care for your baby from ${fmtDate(req.start)} (${fmtTime(req.shiftStart)} – ${fmtTime(req.shiftEnd)}).`, `/pro/${nurse.id}`, now);
  return { db: next, booking };
}

// --- Pregnancy combination packages: paid in the app, sessions scheduled by the care team -------

export const COORDINATOR_ID = 'CW-E-001';

export function confirmPackageBooking(db, draft, { now, method }) {
  const pkg = getPregnancyPackage(draft.packageId);
  if (!pkg) return { db, error: 'This package is no longer available.' };
  let [next, n] = bump(db);
  const bookingId = `CW-B-${n}`;
  const paymentId = `CW-P-${n}`;
  const booking = {
    id: bookingId, type: 'package', customerId: db.customer.id, serviceId: PACKAGE_SERVICE_ID, proId: COORDINATOR_ID,
    packageId: pkg.id, optionLabel: pkg.name, includes: pkg.includes.map((i) => ({ ...i })),
    sessionsTotal: pkg.includes.reduce((a, i) => a + i.sessions, 0), amount: pkg.price, month: draft.stage?.month ?? null,
    status: 'confirmed', paymentStatus: 'paid', assignmentStatus: 'pending', createdAt: now.date, paymentId,
    validUntil: addDays(now.date, pkg.validityDays ?? 90),
  };
  next = {
    ...next,
    bookings: [...next.bookings, booking],
    payments: [...next.payments, { id: paymentId, bookingId, amount: pkg.price, method, status: 'paid', date: now.date, invoiceNo: `CW-INV-${n}`, demo: true }],
  };
  const coordinator = getPerson(COORDINATOR_ID);
  next = note(next, n, 'booking', 'Package booked', `${pkg.name}: ${coordinator?.name ?? 'Your care coordinator'} will call you within a day to schedule your sessions.`, '/bookings', now);
  next = note(next, n, 'payment', 'Payment successful', `₹${pkg.price.toLocaleString('en-IN')} received for ${pkg.name} (demo payment).`, `/receipt/${paymentId}`, now);
  return { db: next, booking };
}

// Each included service with how many of its sessions are scheduled (cancelled ones do not count).
export function packageProgress(db, booking) {
  const mine = db.sessions.filter((s) => s.bookingId === booking.id && s.status !== 'cancelled');
  const items = (booking.includes ?? []).map((i) => ({ ...i, scheduled: mine.filter((s) => s.serviceId === i.serviceId).length }));
  const scheduled = items.reduce((a, i) => a + Math.min(i.scheduled, i.sessions), 0);
  const total = items.reduce((a, i) => a + i.sessions, 0);
  return { items, scheduled, total, left: total - scheduled };
}

// The care team schedules one session of a package with an expert. external: other families' sessions
// (busy times only), so an expert is never booked twice.
export function schedulePackageSession(db, { bookingId, serviceId, proId, date, start }, now, external = []) {
  const b = db.bookings.find((x) => x.id === bookingId);
  if (!b || b.type !== 'package') return { db, error: 'Package booking not found.' };
  if (b.status === 'cancelled') return { db, error: 'This package was cancelled.' };
  const item = packageProgress(db, b).items.find((i) => i.serviceId === serviceId);
  const service = getService(serviceId);
  if (!item || !service) return { db, error: 'That service is not part of this package.' };
  if (item.scheduled >= item.sessions) return { db, error: `All ${item.sessions} ${service.name} sessions are already scheduled.` };
  const pro = getPerson(proId);
  if (!pro || pro.active === false || !pro.services?.includes(serviceId)) return { db, error: 'Choose an expert who offers this service.' };
  if (!date || !start) return { db, error: 'Choose a date and time.' };
  if (b.validUntil && date > b.validUntil) return { db, error: `The package is valid until ${fmtDate(b.validUntil)}. Choose an earlier date.` };
  const duration = sessionMinutes(serviceId);
  const reason = slotState(pro, date, start, duration, { now, sessions: db.sessions, external });
  if (reason) return { db, error: `${pro.name} is not free then (${reason.toLowerCase()}).` };
  let [next, n] = bump(db);
  const session = {
    id: `CW-S-${n}-1`, bookingId, customerId: b.customerId, proId, serviceId, title: service.name, packageId: b.packageId,
    date, start, end: fromMin(toMin(start) + duration), mode: 'online', status: 'confirmed', meetUrl: DEMO_MEET_URL, seq: item.scheduled + 1, of: item.sessions,
  };
  next = { ...next, sessions: [...next.sessions, session] };
  const left = packageProgress(next, b).left;
  next = { ...next, bookings: next.bookings.map((x) => (x.id === bookingId ? { ...x, assignmentStatus: left === 0 ? 'assigned' : 'partial' } : x)) };
  next = addToTeam(next, proId);
  next = note(next, n, 'booking', 'Session scheduled', `${service.name} with ${pro.name} on ${fmtDate(date)} at ${fmtTime(start)} (${b.optionLabel}).`, `/appointment/${session.id}`, now);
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
  const endDate = toMin(session.end) <= toMin(session.start) ? addDays(session.date, 1) : session.date;
  if (endDate < now.date || (endDate === now.date && toMin(session.end) <= toMin(now.time))) return 'completed';
  return 'confirmed';
}

// --- Home nursing care: one plan = the first booking plus its extensions ------------------

export const nursingPlans = (db) => db.bookings.filter((b) => b.type === 'nursing' && !b.extendsBookingId && b.status !== 'cancelled');

export function careSummary(db, plan, now) {
  const group = db.bookings.filter((b) => (b.id === plan.id || b.extendsBookingId === plan.id) && b.status !== 'cancelled');
  const dates = group.flatMap((b) => b.dates).sort();
  const current = group.find((b) => b.dates.some((d) => d >= now.date)) ?? group[group.length - 1];
  return {
    group, dates, start: dates[0], end: dates[dates.length - 1], current,
    remaining: dates.filter((d) => d >= now.date).length, started: dates[0] <= now.date, extended: group.length > 1,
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

export function requestReplacement(db, planId, { reason, details, when, date }, now) {
  const plan = db.bookings.find((b) => b.id === planId);
  if (!plan) return { db, error: 'Booking not found.' };
  if (!reason) return { db, error: 'Choose a reason for the replacement.' };
  if (when === 'date' && !date) return { db, error: 'Choose the date you need the replacement from.' };
  const nurseId = careSummary(db, plan, now).current.proId;
  let [next, n] = bump(db);
  const request = { id: `CW-R-${n}`, bookingId: planId, nurseId, reason, details: details?.trim() || '', when, date: when === 'date' ? date : null, status: 'received', createdAt: now.date };
  next = { ...next, replacementRequests: [...(next.replacementRequests ?? []), request] };
  next = note(next, n, 'nurse_changed', 'Replacement request received',
    `Ananya S. will review your request and arrange a suitable nurse${when === 'date' ? ` from ${fmtDate(date)}` : ' as soon as possible'}.`, '/bookings', now);
  return { db: next, request };
}

// --- Rescheduling an online consultation ---------------------------------------------

// Last moment (absolute minutes) the session can be rescheduled: 1 hour before it starts.
const rescheduleDeadline = (session) => absMin(session.date, session.start) - RESCHEDULE_CUTOFF_MIN;

export function canReschedule(session, now) {
  return session.mode === 'online' && displayStatus(session, now) === 'confirmed'
    && absMin(now.date, now.time) < rescheduleDeadline(session);
}

// Meeting link of a Cal.com booking: its video link, else its Cal.com booking page (which shows the details).
const calMeetUrl = (cal) => (/^https?:\/\//.test(cal.location ?? '') ? cal.location : `https://app.cal.com/booking/${cal.uid}`);

// Moves one session to a new date/time with the same expert. Keeps where it was originally booked.
// cal: the session was moved on Cal.com already (Cal.com checked the time), so only the app's copy changes.
export function rescheduleSession(db, sessionId, date, time, now, cal = null) {
  const s = db.sessions.find((x) => x.id === sessionId);
  if (!s) return { db, error: 'Appointment not found.' };
  if (!canReschedule(s, now)) return { db, error: 'This session can no longer be rescheduled. Changes close 1 hour before the start time.' };
  const pro = getPerson(s.proId);
  const duration = toMin(s.end) - toMin(s.start);
  const others = { now, sessions: db.sessions.filter((x) => x.id !== s.id), external: db.externalExpertSlots };
  const reason = cal ? null : slotState(pro, date, time, duration, others);
  if (reason) return { db, error: `That time is not available (${reason.toLowerCase()}). Choose another time.` };
  if (date === s.date && time === s.start) return { db, error: 'Choose a different date or time.' };
  const moved = { ...s, date, start: time, end: cal ? cal.end : fromMin(toMin(time) + duration), ...(cal && { calUid: cal.uid, meetUrl: calMeetUrl(cal) }),
    rescheduledFrom: s.rescheduledFrom ?? { date: s.date, start: s.start, end: s.end }, rescheduledAt: now.date };
  let [next, n] = bump(db);
  next = { ...next, sessions: next.sessions.map((x) => (x.id === s.id ? moved : x)) };
  next = note(next, n, 'rescheduled', 'Appointment rescheduled',
    `Your ${s.title} with ${pro.name} moved to ${fmtDate(date)} at ${fmtTime(time)}.`, `/appointment/${s.id}`, now);
  return { db: next, session: moved };
}

export function remainingServiceDays(booking, now) {
  return booking.dates.filter((d) => d >= now.date).length;
}

export { countServiceDays, nurses };
