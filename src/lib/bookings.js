// Pure booking operations on the demo database. Each returns a new db object.
// In production these run server-side (Supabase) with verified payment webhooks.
import { getConsultOption, getNursingPackage, getPerson, getService, nurses } from './catalog.js';
import { slotState } from './slots.js';
import { checkNurse, countServiceDays } from './nursing.js';
import { addDays, dow, fmtDate, fmtTime, fmtRange, toMin, fromMin } from './dates.js';
import { DEMO_MEET_URL, RESERVATION_MINUTES, SHIFT_OPTIONS } from '../config.js';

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
    pkg, start: nursing.start, end: nursing.end, dates,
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
  const planned = draft.sessions?.length ? draft.sessions : [{ date: draft.date, start: draft.time, end: fromMin(toMin(draft.time) + option.duration) }];
  const ctx = expertCtx(db, now);
  for (const s of planned) {
    const reason = slotState(pro, s.date, s.start, option.duration, ctx);
    if (reason) return { db, error: `The slot on ${fmtDate(s.date)} at ${fmtTime(s.start)} is no longer available (${reason.toLowerCase()}). Choose another time.` };
  }
  let [next, n] = bump(db);
  const bookingId = `CW-B-${n}`;
  const paymentId = option.price > 0 ? `CW-P-${n}` : null;
  const title = service.name;
  const sessions = planned.map((s, i) => ({
    id: `CW-S-${n}-${i + 1}`, bookingId, customerId: db.customer.id, proId: pro.id, serviceId: service.id, title,
    date: s.date, start: s.start, end: s.end, mode: 'online', status: 'confirmed', meetUrl: DEMO_MEET_URL, seq: i + 1, of: planned.length,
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
    packageId: req.pkg.id, optionLabel: req.pkg.name, sessionsTotal: req.dates.length, amount: req.pkg.price,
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
    payments: [...next.payments, { id: paymentId, bookingId, amount: req.pkg.price, method, status: 'paid', date: now.date, invoiceNo: `CW-INV-${n}`, demo: true }],
  };
  next = releaseReservation(next, reservation.id, 'converted');
  next = addToTeam(next, nurse.id);
  next = note(next, n, 'booking', 'Booking confirmed', `${req.pkg.name} with ${nurse.name}, ${fmtRange(req.start, req.end)}.`, `/care/plan/${bookingId}`, now);
  next = note(next, n, 'payment', 'Payment successful', `₹${req.pkg.price.toLocaleString('en-IN')} received for ${req.pkg.name} (demo payment).`, `/receipt/${paymentId}`, now);
  next = note(next, n, 'nurse_assigned', 'Nurse assigned', `${nurse.name} will care for your baby from ${fmtDate(req.start)} (${fmtTime(req.shiftStart)} – ${fmtTime(req.shiftEnd)}).`, `/pro/${nurse.id}`, now);
  return { db: next, booking };
}

export function submitEnquiry(db, enquiry, now) {
  const [next, n] = bump(db);
  const e = { id: `CW-Q-${n}`, ...enquiry, createdAt: now.date, status: 'received' };
  return note({ ...next, enquiries: [...next.enquiries, e] }, n, 'enquiry', 'Nursing enquiry received',
    'Ananya S. will call you to plan nursing care for after discharge.', '/care', now);
}

// Sessions as they should display at a given moment.
export function displayStatus(session, now) {
  if (session.status === 'cancelled') return 'cancelled';
  if (session.status === 'completed') return 'completed';
  const endDate = toMin(session.end) <= toMin(session.start) ? addDays(session.date, 1) : session.date;
  if (endDate < now.date || (endDate === now.date && toMin(session.end) <= toMin(now.time))) return 'completed';
  return 'confirmed';
}

export function remainingServiceDays(booking, now) {
  return booking.dates.filter((d) => d >= now.date).length;
}

export { countServiceDays, nurses };
