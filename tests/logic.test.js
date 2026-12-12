import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { buildSeed } from './fixtures.js';
import { fmtDate, addDays } from '../src/lib/dates.js';
import { eligibleServices, isEnquiryOnly, nurses, getNursingPackage, getPerson, packagePrice, nursingPackages as nursingPackagesList } from '../src/lib/catalog.js';
import { serviceDates, searchNurses, validateRange, earliestStart, nextAvailableStart, dateConflict } from '../src/lib/nursing.js';
import {
  nursingRequest, nurseCtx, reserveNurse, confirmNursingBooking, confirmConsultBooking, expertCtx, displayStatus, releaseReservation, canReschedule, rescheduleSession,
  nurseLimitReached, nursingPlans, careSummary, extensionStart, requestReplacement, pendingReplacement, shiftOver, currentNotifications, readNotifications,
} from '../src/lib/bookings.js';
import { daySlots, proposeProgramme, nextAvailableSlot } from '../src/lib/slots.js';
import { getConsultOption } from '../src/lib/catalog.js';
import packageData from '../src/data/packages.js';
// Prices are read from the catalogue (src/data/packages.js), so changing a price never breaks these tests.
const pregnancyPrice = (id) => packageData.pregnancy.find((p) => p.id === id).price;
import { amountInWords, invoiceHtml, gstSplit } from '../src/lib/invoice.js';

const NOW = { date: '2026-12-03', time: '15:52' };
const T0 = 1_800_000_000_000;
const ids = (list) => list.map((x) => x.nurse.name.split(' ')[0]).sort();

function search(db, start, end, packageId = 'trial-3', shiftType = 'day', shiftId = 'd-0900', nowMs = T0) {
  const req = nursingRequest(db, { packageId, start, end, shiftType, shiftId, addressId: 'A-1' });
  return searchNurses(nurses, req, nurseCtx(db, nowMs), req.pkg);
}

describe('dates', () => {
  it('header date', () => expect(fmtDate(NOW.date, 'long')).toBe('Thursday, 3 December'));
});

describe('eligibility', () => {
  const has = (stage, id) => eligibleServices(stage).some((s) => s.id === id);
  it('month 4 shows Garbha Samskar, month 5 hides it', () => {
    expect(has({ type: 'pregnancy', month: 4 }, 'garbha-samskar')).toBe(true);
    expect(has({ type: 'pregnancy', month: 5 }, 'garbha-samskar')).toBe(false);
    expect(has({ type: 'pregnancy', month: 2 }, 'garbha-samskar')).toBe(false);
  });
  it('baby age changes services', () => {
    expect(has({ type: 'postpartum', age: '15-30d' }, 'postnatal-yoga')).toBe(false);
    expect(has({ type: 'postpartum', age: '1-3m' }, 'postnatal-yoga')).toBe(true);
    expect(has({ type: 'postpartum', age: '6-12m' }, 'starting-solids')).toBe(true);
    expect(has({ type: 'postpartum', age: '3-6m' }, 'starting-solids')).toBe(false);
  });
  it('baby in hospital: nursing is enquiry only, no postnatal yoga', () => {
    const st = { type: 'postpartum', age: 'hospital' };
    expect(isEnquiryOnly('newborn-nursing', st)).toBe(true);
    expect(has(st, 'postnatal-yoga')).toBe(false);
  });
});

describe('nursing packages', () => {
  it('trial end date skips Sundays', () => {
    expect(serviceDates('2026-12-07', 3)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09']);
    expect(serviceDates('2026-12-11', 3)).toEqual(['2026-12-11', '2026-12-12', '2026-12-14']);
    const monthly = serviceDates('2026-12-07', 26);
    expect(monthly.at(-1)).toBe('2027-01-05');
    // Extensions count working days too: 1 week = 7, 2 weeks = 14, 1 month = 30 (Sundays added at the end).
    expect(['ext-1w', 'ext-2w', 'ext-1m'].map((id) => getNursingPackage(id).serviceDays)).toEqual([7, 14, 30]);
    expect(serviceDates('2026-12-10', 7)).toEqual(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']);
  });
  it('validates edited range', () => {
    const pkg = getNursingPackage('trial-3');
    expect(validateRange(pkg, '2026-12-07', '2026-12-09', NOW.date)).toBeNull();
    expect(validateRange(pkg, '2026-12-07', '2026-12-10', NOW.date)).toMatch(/exactly 3/);
    expect(validateRange(pkg, '2026-12-13', '2026-12-15', NOW.date)).toMatch(/Sunday/);
    expect(validateRange(pkg, '2026-12-02', '2026-12-04', NOW.date)).toMatch(/tomorrow/);
    // Start today only while the chosen shift has not started; never on a Sunday.
    expect(earliestStart(NOW, '09:00')).toBe('2026-12-04');
    expect(earliestStart(NOW, '21:00')).toBe('2026-12-03');
    expect(earliestStart({ date: '2026-12-05', time: '22:30' }, '22:00')).toBe('2026-12-07'); // Sat after the shift -> Mon
    expect(validateRange(pkg, '2026-12-03', '2026-12-05', NOW.date, earliestStart(NOW, '21:00'))).toBeNull();
    expect(validateRange(pkg, '2026-12-03', '2026-12-05', NOW.date, earliestStart(NOW, '09:00'))).toMatch(/already started/);
    // A night shift counts as done only when it ends the next morning.
    const night = { shiftStart: '21:00', shiftEnd: '06:00' };
    expect(shiftOver(night, '2026-12-03', { date: '2026-12-04', time: '02:00' })).toBe(false);
    expect(shiftOver(night, '2026-12-03', { date: '2026-12-04', time: '06:00' })).toBe(true);
    expect(shiftOver({ shiftStart: '09:00', shiftEnd: '17:00' }, '2026-12-03', { date: '2026-12-03', time: '17:30' })).toBe(true);
    const nightPlan = { ...night, dates: ['2026-12-03', '2026-12-04', '2026-12-05'] };
    const left = (now) => nightPlan.dates.filter((d) => !shiftOver(nightPlan, d, now)).length;
    expect(left({ date: '2026-12-06', time: '02:00' })).toBe(1); // last night still in progress
    expect(left({ date: '2026-12-06', time: '07:00' })).toBe(0);
  });
});

describe('nurse availability (spec section 26)', () => {
  it('7–9 Dec trial', () => {
    const r = search(buildSeed(), '2026-12-07', '2026-12-09');
    expect(ids(r.available)).toEqual(['Asha', 'Priya', 'Reshma', 'Suma']);
    expect(ids(r.unavailable)).toEqual(['Deepa', 'Lakshmi', 'Sneha']);
  });
  it('unavailable nurses get next full-package start', () => {
    const r = search(buildSeed(), '2026-12-07', '2026-12-09');
    const lak = r.unavailable.find((x) => x.nurse.id === 'CW-N-002');
    expect([lak.next.start, lak.next.end]).toEqual(['2026-12-10', '2026-12-12']);
    const sneha = r.unavailable.find((x) => x.nurse.id === 'CW-N-003');
    expect(sneha.next.start).toBe('2026-12-16');
    const deepa = r.unavailable.find((x) => x.nurse.id === 'CW-N-006');
    expect(deepa.next.start).toBe('2027-01-01');
  });
  it('8–10 Dec overlaps Lakshmi; 10–12 does not', () => {
    const db = buildSeed();
    expect(ids(search(db, '2026-12-08', '2026-12-10').unavailable)).toContain('Lakshmi');
    expect(ids(search(db, '2026-12-10', '2026-12-12').available)).toContain('Lakshmi');
  });
  it('booking Priya blocks 7–9 only, and reservation blocks before payment', () => {
    let db = buildSeed();
    const nursing = { packageId: 'trial-3', start: '2026-12-07', end: '2026-12-09', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' };
    const req = nursingRequest(db, nursing);
    const res = reserveNurse(db, 'CW-N-001', req, T0);
    expect(res.error).toBeUndefined();
    db = res.db;
    // Reserved for everyone else during checkout
    expect(ids(search(db, '2026-12-07', '2026-12-09').unavailable)).toContain('Priya');
    expect(dateConflict(getPerson('CW-N-001'), '2026-12-08', req, nurseCtx(db, T0))).toBe('Temporarily reserved');
    const out = confirmNursingBooking(db, { nursing, nurseId: 'CW-N-001', reservationId: res.reservation.id }, { now: NOW, nowMs: T0 + 1000, method: 'UPI' });
    expect(out.error).toBeUndefined();
    db = out.db;
    expect(ids(search(db, '2026-12-07', '2026-12-09').unavailable)).toContain('Priya');
    expect(ids(search(db, '2026-12-10', '2026-12-12').available)).toContain('Priya');
    expect(dateConflict(getPerson('CW-N-001'), '2026-12-08', req, nurseCtx(db, T0))).toBe('Booked');
    expect(db.careTeam).toContain('CW-N-001');
    expect(db.sessions.filter((s) => s.proId === 'CW-N-001')).toHaveLength(3);
    expect(db.payments.at(-1).amount).toBe(packagePrice(getNursingPackage('trial-3'), 'day'));
    // Overlapping booking is prevented
    const again = reserveNurse(db, 'CW-N-001', nursingRequest(db, { ...nursing, start: '2026-12-08', end: '2026-12-10' }), T0);
    expect(again.error).toMatch(/no longer available/);
  });
  it('a family can book at most 2 nurses for the same days', () => {
    let db = buildSeed();
    const day = { packageId: 'trial-3', start: '2026-12-07', end: '2026-12-09', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' };
    const book = (nursing, nurseId) => {
      const res = reserveNurse(db, nurseId, nursingRequest(db, nursing), T0);
      if (res.error) return res;
      const out = confirmNursingBooking(res.db, { nursing, nurseId, reservationId: res.reservation.id }, { now: NOW, nowMs: T0 + 1000, method: 'UPI' });
      if (!out.error) db = out.db;
      return out;
    };
    const free = (nursing, not = []) => searchNurses(nurses, nursingRequest(db, nursing), nurseCtx(db, T0), getNursingPackage('trial-3')).available
      .map((x) => x.nurse.id).find((id) => !not.includes(id));
    const a = free(day);
    expect(book(day, a).error).toBeUndefined();
    const b = free(day, [a]);
    expect(book(day, b).error).toBeUndefined();
    // A 3rd nurse for any of those days is refused, both when selecting her and at payment.
    const c = free(day, [a, b]);
    expect(nurseLimitReached(db, c, nursingRequest(db, day).dates)).toHaveLength(2);
    expect(reserveNurse(db, c, nursingRequest(db, day), T0).error).toMatch(/already have 2 nurses/);
    const held = reserveNurse(buildSeed(), c, nursingRequest(db, day), T0);
    expect(confirmNursingBooking({ ...db, reservations: held.db.reservations }, { nursing: day, nurseId: c, reservationId: held.reservation.id },
      { now: NOW, nowMs: T0 + 1000, method: 'UPI' }).error).toMatch(/already have 2 nurses/);
    // One of the two again (same nurse) does not count against herself; after both packages end, a 3rd nurse is fine.
    expect(nurseLimitReached(db, a, nursingRequest(db, day).dates)).toBe(null);
    const later = { ...day, start: '2026-12-10', end: '2026-12-12' };
    expect(nurseLimitReached(db, c, nursingRequest(db, later).dates)).toBe(null);
    // A cancelled booking does not count.
    const cancelled = { ...db, bookings: db.bookings.map((x) => (x.proId === b && x.type === 'nursing' ? { ...x, status: 'cancelled' } : x)) };
    expect(nurseLimitReached(cancelled, c, nursingRequest(db, day).dates)).toBe(null);
  });
  it('expired or released reservations free the nurse', () => {
    let db = buildSeed();
    const req = nursingRequest(db, { packageId: 'trial-3', start: '2026-12-07', end: '2026-12-09', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' });
    const res = reserveNurse(db, 'CW-N-001', req, T0);
    expect(ids(search(res.db, '2026-12-07', '2026-12-09', 'trial-3', 'day', 'd-0900', T0 + 11 * 60000).available)).toContain('Priya');
    db = releaseReservation(res.db, res.reservation.id);
    expect(ids(search(db, '2026-12-07', '2026-12-09').available)).toContain('Priya');
  });
  it('choosing the nurse again after the hold ended gives a new active hold, even if a refresh reset the counter', () => {
    const db = buildSeed();
    const req = nursingRequest(db, { packageId: 'trial-3', start: '2026-12-07', end: '2026-12-09', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' });
    const first = reserveNurse(db, 'CW-N-001', req, T0);
    const later = T0 + 11 * 60000; // the first hold has ended
    const again = reserveNurse({ ...first.db, counter: db.counter }, 'CW-N-001', req, later);
    expect(again.reservation.id === first.reservation.id).toBe(false);
    const held = again.db.reservations.find((r) => r.id === again.reservation.id); // as the payment screen looks it up
    expect(held.status).toBe('active');
    expect(held.expiresAt > later).toBe(true);
    expect(again.db.reservations.filter((r) => r.customerId === db.customer.id).length).toBe(1);
  });
  it('night shifts crossing midnight respect rest periods', () => {
    let db = buildSeed();
    db.nurseShifts.push({ nurseId: 'CW-N-001', date: '2026-12-07', start: '21:00', end: '06:00', shiftType: 'night', customerId: 'other' });
    const req = { shiftStart: '09:00', shiftEnd: '17:00', shiftType: 'day' };
    expect(dateConflict(getPerson('CW-N-001'), '2026-12-08', req, nurseCtx(db, T0))).toBe('Rest period needed');
    expect(dateConflict(getPerson('CW-N-001'), '2026-12-09', req, nurseCtx(db, T0))).toBeNull();
  });
  it('night care excludes day-only nurses', () => {
    const r = search(buildSeed(), '2026-12-07', '2027-01-09', 'care-30', 'night', 'n-2100');
    expect(ids(r.available)).toEqual(['Priya']);
    const suma = r.unavailable.find((x) => x.nurse.id === 'CW-N-007');
    expect(suma.reasons[0]).toMatch(/night/);
    expect(suma.next).toBeNull();
  });
  it('Sunday is a weekly off on the calendar', () => {
    expect(dateConflict(getPerson('CW-N-001'), '2026-12-13', { shiftStart: '09:00', shiftEnd: '17:00' }, nurseCtx(buildSeed(), T0))).toBe('Weekly off');
    expect(nextAvailableStart(getPerson('CW-N-002'), nursingRequest(buildSeed(), { packageId: 'trial-3', start: '2026-12-07', end: '2026-12-09', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' }), nurseCtx(buildSeed(), T0), getNursingPackage('trial-3')).start).toBe('2026-12-10');
  });
});

describe('consultations', () => {
  const db = buildSeed();
  const meera = getPerson('CW-E-002');
  it('tomorrow Meera: 11:30 blocked by own Kavya session (overlap)', () => {
    const slots = daySlots(meera, '2026-12-04', 45, expertCtx(db, NOW));
    expect(slots.filter((s) => s.available).map((s) => s.time)).toEqual(['09:00', '10:00', '14:00', '16:00']);
    expect(slots.find((s) => s.time === '11:30').reason).toBe('You have another session');
  });
  it('past times, own overlaps and leave are blocked', () => {
    const today = daySlots(meera, '2026-12-03', 45, expertCtx(db, NOW));
    expect(today.every((s) => !s.available)).toBe(true);
    expect(daySlots(meera, '2026-12-08', 45, expertCtx(db, NOW)).every((s) => s.reason === 'On leave')).toBe(true);
    // Customer already has Kavya at 11:00 tomorrow -> Meera 11:30 (45 min) still fine; Ananya 11:00 is not
    const ananya = getPerson('CW-E-001');
    expect(daySlots(ananya, '2026-12-04', 45, expertCtx(db, NOW)).find((s) => s.time === '11:00').reason).toBe('You have another session');
  });
  it('package creates one appointment per session', () => {
    const option = getConsultOption('lactation', 'lac-3');
    const plan = proposeProgramme(meera, option, '2026-12-04', '09:00', expertCtx(db, NOW));
    expect(plan.sessions.map((s) => s.date)).toEqual(['2026-12-04', '2026-12-11', '2026-12-18']);
    const out = confirmConsultBooking(db, { serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-3', sessions: plan.sessions }, { now: NOW, method: 'UPI' });
    expect(out.db.sessions.filter((s) => s.bookingId === out.booking.id)).toHaveLength(3);
    expect(out.db.payments.at(-1).amount).toBe(getConsultOption('lactation', 'lac-3').price);
  });
  it('a pack of sessions must fit its validity, whatever order the dates come in', () => {
    const late = [{ date: '2027-06-07', start: '09:00' }, { date: '2027-03-01', start: '09:00' }, { date: '2026-12-07', start: '09:00' }];
    const out = confirmConsultBooking(db, { serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-3', sessions: late }, { now: NOW, method: 'UPI' });
    expect(out.error).toContain('must be on or before');
  });
  it('a date that does not exist is refused, not booked', () => {
    const out = confirmConsultBooking(db, { serviceId: 'garbha-samskar', proId: 'CW-E-007', optionId: 'gs-single', date: '2026-12-32', time: '09:00' }, { now: NOW, method: 'UPI' });
    expect(out.error).toContain('choose the date and time again');
  });
  it('booking is saved on the chosen date and the pro joins the team', () => {
    const out = confirmConsultBooking(db, { serviceId: 'garbha-samskar', proId: 'CW-E-007', optionId: 'gs-single', date: '2026-12-15', time: '09:00' }, { now: NOW, method: 'UPI' });
    expect(out.db.careTeam).toContain('CW-E-007');
    const s = out.db.sessions.at(-1);
    expect([s.date, s.start]).toEqual(['2026-12-15', '09:00']);
  });
  it('Cal.com booking: time, booking id and meeting link come from Cal.com', () => {
    const cal = { uid: 'cal-123', date: '2026-12-05', start: '09:30', end: '10:00', location: 'https://app.cal.com/video/cal-123' };
    const out = confirmConsultBooking(db, { serviceId: 'garbha-samskar', proId: 'CW-E-007', optionId: 'gs-single', date: '2026-12-05', time: '09:30', cal }, { now: NOW, method: 'UPI' });
    const s = out.db.sessions.at(-1);
    expect([s.date, s.start, s.end, s.calUid, s.meetUrl]).toEqual(['2026-12-05', '09:30', '10:00', 'cal-123', 'https://app.cal.com/video/cal-123']);
    const moved = rescheduleSession(out.db, s.id, '2026-12-07', '11:00', NOW, { uid: 'cal-456', date: '2026-12-07', start: '11:00', end: '11:30', location: 'Cal Video' });
    expect([moved.session.date, moved.session.end, moved.session.calUid, moved.session.meetUrl]).toEqual(['2026-12-07', '11:30', 'cal-456', 'https://app.cal.com/booking/cal-456']);
    expect(moved.session.rescheduledFrom).toEqual({ date: '2026-12-05', start: '09:30', end: '10:00' });
  });
  it('display status follows the clock', () => {
    const s = db.sessions.find((x) => x.id === 'CW-S-1001');
    expect(displayStatus(s, NOW)).toBe('confirmed');
    expect(displayStatus(s, { date: '2026-12-03', time: '16:31' })).toBe('completed');
  });
});

describe('rescheduling', () => {
  const db = buildSeed('existing');
  it('closes 1 hour before the session starts', () => {
    const s = db.sessions.find((x) => x.id === 'CW-S-1001'); // today 4:00 PM, clock 3:52 PM
    expect(canReschedule(s, NOW)).toBe(false);
    expect(canReschedule(s, { date: '2026-12-03', time: '14:59' })).toBe(true);
    expect(canReschedule(s, { date: '2026-12-03', time: '15:00' })).toBe(false);
  });
  it('moves the session to a free slot and remembers the original time', () => {
    const s = db.sessions.find((x) => x.id === 'CW-S-1008'); // Kavya, 7 Dec 3:00 PM
    const slot = nextAvailableSlot(getPerson(s.proId), 45, expertCtx(db, NOW), '2026-12-08');
    const out = rescheduleSession(db, s.id, slot.date, slot.time, NOW);
    expect(out.error).toBe(undefined);
    const moved = out.db.sessions.find((x) => x.id === s.id);
    expect([moved.date, moved.start]).toEqual([slot.date, slot.time]);
    expect(moved.rescheduledFrom).toEqual({ date: '2026-12-07', start: '15:00', end: '15:45' });
    expect(out.db.notifications[0].type).toBe('rescheduled');
  });
  it('a session can be rescheduled at most 2 times', () => {
    let d = db;
    const s = d.sessions.find((x) => x.id === 'CW-S-1008');
    for (const day of ['2026-12-08', '2026-12-10']) {
      const slot = nextAvailableSlot(getPerson(s.proId), 45, expertCtx(d, NOW), day);
      const out = rescheduleSession(d, s.id, slot.date, slot.time, NOW);
      expect(out.error).toBe(undefined);
      d = out.db;
    }
    const twice = d.sessions.find((x) => x.id === s.id);
    expect(twice.rescheduleCount).toBe(2);
    expect(twice.rescheduledFrom).toEqual({ date: '2026-12-07', start: '15:00', end: '15:45' });
    expect(canReschedule(twice, NOW)).toBe(false);
    const slot = nextAvailableSlot(getPerson(s.proId), 45, expertCtx(d, NOW), '2026-12-12');
    expect(rescheduleSession(d, s.id, slot.date, slot.time, NOW).error).toContain('already been rescheduled 2 times');
  });
  it('refuses a late change or an unavailable time', () => {
    expect(rescheduleSession(db, 'CW-S-1001', '2026-12-10', '10:00', NOW).error).toContain('1 hour');
    const s = db.sessions.find((x) => x.id === 'CW-S-1008');
    expect(rescheduleSession(db, s.id, '2026-12-02', '10:00', NOW).error).toContain('has passed');
  });
  it('refuses a badly written date, a past time even on Cal.com, and moving a group yoga class', () => {
    const s = db.sessions.find((x) => x.id === 'CW-S-1008');
    expect(rescheduleSession(db, s.id, '2026-12-9', '10:00', NOW).error).toContain('Choose a date');
    expect(rescheduleSession(db, s.id, '2026-12-40', '10:00', NOW).error).toContain('Choose a date');
    const cal = { uid: 'c1', date: '2026-11-01', start: '03:00', end: '03:45' };
    expect(rescheduleSession(db, s.id, '2026-11-01', '03:00', NOW, cal).error).toContain('has passed');
    expect(canReschedule({ ...s, group: true }, NOW)).toBe(false);
  });
});

describe('nursing care: extend and replace', () => {
  const base = buildSeed('new');
  const plan = { id: 'CW-B-9', type: 'nursing', proId: 'CW-N-001', status: 'confirmed', dates: ['2026-12-07', '2026-12-08', '2026-12-09'] };
  const ext = { id: 'CW-B-10', type: 'nursing', proId: 'CW-N-001', status: 'confirmed', extendsBookingId: 'CW-B-9', dates: ['2026-12-10', '2026-12-11', '2026-12-12'] };
  const db = { ...base, bookings: [plan, ext] };
  it('one plan covers the booking and its extensions', () => {
    expect(nursingPlans(db).map((b) => b.id)).toEqual(['CW-B-9']);
    const s = careSummary(db, plan, NOW);
    expect([s.start, s.end, s.remaining, s.extended]).toEqual(['2026-12-07', '2026-12-12', 6, true]);
    expect(careSummary(db, plan, { date: '2026-12-11', time: '10:00' }).remaining).toBe(2);
  });
  it('extension starts on the next service day (Sunday off)', () => {
    expect(extensionStart(db, plan, NOW)).toBe('2026-12-14'); // care ends Sat 12 Dec
    expect(extensionStart({ ...base, bookings: [plan] }, plan, NOW)).toBe('2026-12-10');
  });
  it('night extensions use night prices', () => {
    expect(packagePrice(getNursingPackage('ext-1m'), 'day')).toBe(getNursingPackage('ext-1m').price);
    expect(packagePrice(getNursingPackage('ext-1m'), 'night')).toBe(getNursingPackage('ext-1m').nightPrice);
    expect(nursingPackagesList().some((p) => p.extension)).toBe(false);
  });
  it('replacement request needs a reason and is recorded discreetly', () => {
    expect(requestReplacement(db, 'CW-B-9', { when: 'asap' }, NOW).error).toContain('reason');
    const out = requestReplacement(db, 'CW-B-9', { reason: 'Punctuality or attendance', when: 'asap' }, NOW);
    expect(pendingReplacement(out.db, 'CW-B-9').nurseId).toBe('CW-N-001');
    expect(out.db.notifications[0].title).toBe('Replacement request received');
  });
});

describe('cases the app must refuse', () => {
  const base = buildSeed('new');
  const plan = { id: 'CW-B-9', type: 'nursing', proId: 'CW-N-001', status: 'confirmed', dates: ['2026-12-07', '2026-12-08', '2026-12-09'] };
  const db = { ...base, bookings: [plan] };
  const ask = (data, d = db) => requestReplacement(d, 'CW-B-9', { reason: 'Other', ...data }, NOW);
  it('replacement: a typed date must be from tomorrow and before care ends', () => {
    expect(ask({ when: 'date', date: '2026-12-03' }).error).toContain('tomorrow');
    expect(ask({ when: 'date', date: '2026-12-10' }).error).toContain('when this care ends');
    expect(ask({ when: 'date', date: '2026-12-08' }).error).toBe(undefined);
  });
  it('replacement: only one open request per plan, and not for a cancelled plan', () => {
    const first = ask({ when: 'asap' });
    expect(ask({ when: 'asap' }, first.db).error).toContain('still being arranged');
    expect(ask({ when: 'asap' }, { ...base, bookings: [{ ...plan, status: 'cancelled' }] }).error).toContain('not found');
  });
  it('reschedule: not after the package ends (same rule as booking)', () => {
    const seed = buildSeed('existing');
    const s = seed.sessions.find((x) => x.id === 'CW-S-1008');
    const d = { ...seed, bookings: seed.bookings.map((b) => (b.id === s.bookingId ? { ...b, validUntil: '2026-12-08' } : b)) };
    const slot = nextAvailableSlot(getPerson(s.proId), 45, expertCtx(d, NOW), '2026-12-09');
    expect(rescheduleSession(d, s.id, slot.date, slot.time, NOW).error).toContain('package ends');
  });
  it('nursing dates must be real calendar days ("2026-12-1" would sort before today and pass)', () => {
    const nursing = { packageId: 'trial-3', start: '2026-12-1', end: '2026-12-05', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' };
    expect(confirmNursingBooking(base, { nurseId: 'CW-N-001', nursing }, { now: NOW, nowMs: T0, method: 'UPI' }).error).toContain('dates again');
    expect(confirmNursingBooking(base, { nurseId: 'CW-N-001', nursing: { ...nursing, start: '2026-12-07', end: '2026-12-32' } }, { now: NOW, nowMs: T0, method: 'UPI' }).error).toContain('dates again');
  });
  it('a package-only session cannot be bought on its own', () => {
    const out = confirmConsultBooking(base, { serviceId: 'birth-prep', proId: 'CW-E-002', optionId: 'bp-single', date: '2026-12-15', time: '09:00' }, { now: NOW, method: 'UPI' });
    expect(out.error).toContain('only with a pregnancy package');
  });
  it('a pregnancy package must match the chosen month', async () => {
    const { confirmPackageBooking } = await import('../src/lib/bookings.js');
    expect(confirmPackageBooking(base, { packageId: 'preg-m9', stage: { type: 'pregnancy', month: 3 } }, { now: NOW, method: 'UPI' }).error).toContain('no longer available');
    expect(confirmPackageBooking(base, { packageId: 'preg-m9' }, { now: NOW, method: 'UPI' }).error).toContain('no longer available');
    expect(confirmPackageBooking(base, { packageId: 'preg-m9', stage: { type: 'pregnancy', month: 9 } }, { now: NOW, method: 'UPI' }).error).toBe(undefined);
  });
  it('a family cannot book an included session after the nursing plan has ended', async () => {
    const { schedulePackageSession } = await import('../src/lib/bookings.js');
    const ended = { id: 'CW-B-7', type: 'nursing', packageId: 'care-15-expert', customerId: base.customer.id, proId: 'CW-N-001', status: 'completed', start: '2026-11-01', end: '2026-11-20' };
    const out = schedulePackageSession({ ...base, bookings: [ended] }, { bookingId: 'CW-B-7', serviceId: 'lactation', proId: 'CW-E-002', date: '2028-01-12', start: '09:00' }, NOW, [], { byCustomer: true });
    expect(out.error).toContain('has ended');
  });
  it('replacement: a date that does not exist is refused', () => {
    expect(ask({ when: 'date', date: '2026-12-32' }).error).toContain('Choose the date');
  });
  it('paying checks the care dates again: a shift that started today is refused', () => {
    const nursing = { packageId: 'trial-3', start: '2026-12-03', end: '2026-12-05', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' };
    expect(confirmNursingBooking(base, { nurseId: 'CW-N-001', nursing }, { now: NOW, nowMs: T0, method: 'UPI' }).error).toContain('already started');
  });
});

describe('notifications', () => {
  const list = [
    { id: 'a', date: '2026-12-03', time: '09:00', read: false },
    { id: 'b', date: '2026-11-30', time: '16:00', read: false }, // 3 days minus 8 minutes ago
    { id: 'c', date: '2026-11-30', time: '15:00', read: false }, // older than 3 days
  ];
  it('shows only the last 3 days', () => expect(currentNotifications(list, NOW).map((n) => n.id)).toEqual(['a', 'b']));
  it('a notification goes as soon as it is read; Mark all read clears the list', () => {
    const read = readNotifications(list, ['a'], NOW);
    expect(read.find((n) => n.id === 'a').read).toBe(true); // kept, hidden, so it is not sent again
    expect(currentNotifications(read, NOW).map((n) => n.id)).toEqual(['b']);
    expect(currentNotifications(readNotifications(list, null, NOW), NOW)).toEqual([]);
  });
});

describe('pregnancy combination packages', () => {
  it('lists packages by month: on sale now and later', async () => {
    const { pregnancyPackages, laterPregnancyPackages, includeText: includeTextOf } = await import('../src/lib/catalog.js');
    // One package per month, 3 to 9.
    expect([3, 4, 5, 6, 7, 8, 9].map((m) => pregnancyPackages(m).map((p) => p.id).join())).toEqual(['preg-m3', 'preg-m4', 'preg-m5', 'preg-m6', 'preg-m7', 'preg-m8', 'preg-m9']);
    expect(pregnancyPackages(7)[0].price).toBe(pregnancyPrice('preg-m7'));
    expect(pregnancyPackages(7)[0].includes.map(includeTextOf).join()).toBe('8 × Prenatal Yoga with labour preparation,1-to-1 Nutrition Consultation,1-to-1 Mental Wellness Consultation');
    expect(pregnancyPackages(6)[0].price).toBe(pregnancyPrice('preg-m6'));
    expect(pregnancyPackages(3)[0].label).toBe('Month 3–4');
    expect(laterPregnancyPackages(5)[0].id).toBe('preg-m6');
    const { includeText } = await import('../src/lib/catalog.js');
    expect(pregnancyPackages(8)[0].includes.map(includeText)).toEqual(['1-to-1 Childbirth Education', '1-to-1 Labour Preparation', '1-to-1 Nutrition Consultation', '1-to-1 Mental Wellness Consultation']);
    expect(includeText({ serviceId: 'prenatal-yoga', sessions: 8 })).toBe('8 × Prenatal Yoga');
  });
  it('is paid in the app, then the care team schedules each session within the package', async () => {
    const { confirmPackageBooking, packageProgress, schedulePackageSession } = await import('../src/lib/bookings.js');
    const db = buildSeed('new');
    const bought = confirmPackageBooking(db, { packageId: 'preg-m5', stage: { type: 'pregnancy', month: 5 } }, { now: NOW, method: 'UPI' });
    expect(bought.booking.type).toBe('package');
    expect(bought.db.payments.some((p) => p.bookingId === bought.booking.id && p.amount === pregnancyPrice('preg-m5'))).toBe(true);
    expect(packageProgress(bought.db, bought.booking).left).toBe(10);
    const id = bought.booking.id;
    const one = schedulePackageSession(bought.db, { bookingId: id, serviceId: 'mental-wellness', proId: 'CW-E-003', date: '2026-12-08', start: '10:00' }, NOW);
    expect(one.error).toBe(undefined);
    expect(packageProgress(one.db, bought.booking).left).toBe(9);
    expect(one.session.of).toBe(1);
    // Not in the package, wrong expert, and over the number of sessions are refused.
    expect(schedulePackageSession(one.db, { bookingId: id, serviceId: 'garbha-samskar', proId: 'CW-E-007', date: '2026-12-09', start: '11:00' }, NOW).error).toContain('not part of this package');
    expect(schedulePackageSession(one.db, { bookingId: id, serviceId: 'nutrition', proId: 'CW-E-002', date: '2026-12-09', start: '11:00' }, NOW).error).toContain('offers this service');
    expect(schedulePackageSession(one.db, { bookingId: id, serviceId: 'mental-wellness', proId: 'CW-E-003', date: '2026-12-11', start: '10:00' }, NOW).error).toContain('already scheduled');
  });

  it('customers schedule included consultations themselves (not yoga) and cannot double-book a time', async () => {
    const { confirmPackageBooking, schedulePackageSession, sessionsToSchedule } = await import('../src/lib/bookings.js');
    const base = buildSeed('new');
    const nurse = { id: 'CW-B-NX', type: 'nursing', customerId: base.customer.id, packageId: 'care-45-expert', start: '2026-12-07', end: '2027-01-30', dates: [], status: 'confirmed' };
    let db = confirmPackageBooking({ ...base, bookings: [...base.bookings, nurse] }, { packageId: 'preg-m5', stage: { type: 'pregnancy', month: 5 } }, { now: NOW, method: 'UPI' }).db;
    const pkgId = db.bookings.find((b) => b.type === 'package').id;
    const todo = sessionsToSchedule(db, NOW).map((i) => `${i.booking.id === 'CW-B-NX' ? 'nurse' : 'pkg'}:${i.serviceId}:${i.left}`);
    expect(todo.join(',')).toBe('nurse:lactation:1,nurse:mental-wellness:1,nurse:nutrition:1,pkg:nutrition:1,pkg:mental-wellness:1'); // yoga is left to the care team
    const by = { byCustomer: true };
    expect(schedulePackageSession(db, { bookingId: pkgId, serviceId: 'prenatal-yoga', proId: 'CW-E-004', date: '2026-12-08', start: '17:00' }, NOW, [], by).error).toContain('care team');
    // A date and time when both the lactation expert and a nutritionist are free.
    const { expertsForService } = await import('../src/lib/catalog.js');
    const [meera, nutri] = [getPerson('CW-E-002'), expertsForService('nutrition')[0]];
    const ctx = { now: NOW, sessions: db.sessions, external: [] };
    let when = null;
    for (let i = 1; i < 30 && !when; i++) {
      const date = addDays(NOW.date, i);
      const both = daySlots(meera, date, 30, ctx).find((x) => x.available && daySlots(nutri, date, 30, ctx).some((y) => y.available && y.time === x.time));
      if (both) when = { date, start: both.time };
    }
    const one = schedulePackageSession(db, { bookingId: 'CW-B-NX', serviceId: 'lactation', proId: 'CW-E-002', ...when }, NOW, [], by);
    expect(one.error).toBe(undefined);
    expect(one.session.of).toBe(1);
    expect(one.db.bookings.find((b) => b.id === 'CW-B-NX').assignmentStatus).toBe(undefined); // the nurse assignment is untouched
    // Another expert at the same date and time clashes with the customer's own session.
    const clash = schedulePackageSession(one.db, { bookingId: pkgId, serviceId: 'nutrition', proId: nutri.id, ...when }, NOW, [], by);
    expect(clash.error).toContain('another session');
    expect(sessionsToSchedule(one.db, NOW).find((i) => i.serviceId === 'lactation')).toBe(undefined);
  });

  it('nurse + expert packages list their included individual online sessions', async () => {
    const { expertIncludes, getNursingPackage } = await import('../src/lib/catalog.js');
    const inc = (id) => expertIncludes(getNursingPackage(id)).map((i) => `${i.serviceId}:${i.sessions}`).join(',');
    expect(inc('care-15-expert')).toBe('lactation:1,postnatal-yoga:4');
    expect(inc('care-30-expert')).toBe('lactation:1,postnatal-yoga:8,mental-wellness:1');
    expect(inc('care-45-expert')).toBe('lactation:1,mental-wellness:1,nutrition:1,postnatal-yoga:12');
    expect(inc('care-15')).toBe('');
    // Nurse packages: 3, 15, 30 and 45 days; night care costs more.
    expect(nursingPackagesList(false).map((p) => p.serviceDays).join(',')).toBe('3,15,30,45');
    expect(nursingPackagesList(true).map((p) => p.serviceDays).join(',')).toBe('15,30,45');
    expect(packagePrice(getNursingPackage('care-30'), 'night')).toBe(getNursingPackage('care-30').nightPrice);
  });

  it('yoga classes can be swapped once, before the first class, for one option', async () => {
    const { swapYoga, yogaSwapState, includedItems, sessionsToSchedule, nextSwapSession, schedulePackageSession } = await import('../src/lib/bookings.js');
    const base = buildSeed('new');
    const mk = (packageId) => ({ id: 'CW-B-NY', type: 'nursing', customerId: base.customer.id, packageId, start: '2026-12-07', end: '2027-01-09', dates: [], status: 'confirmed' });
    const items = (db) => includedItems(db.bookings.find((b) => b.id === 'CW-B-NY')).map((i) => `${i.serviceId}:${i.sessions}`).join(',');
    // 15 days: 4 classes -> 2 breastfeeding sessions (lactation 1 + 2 = 3)
    let db = { ...base, bookings: [...base.bookings, mk('care-15-expert')] };
    expect(yogaSwapState(db, db.bookings.at(-1), NOW).options.map((o) => o.label).join(' | ')).toBe('2 rescue nights | 2 breastfeeding sessions | 1 private yoga session');
    const bf = swapYoga(db, 'CW-B-NY', 'breastfeeding', NOW);
    expect(items(bf.db)).toBe('lactation:3');
    expect(sessionsToSchedule(bf.db, NOW).find((i) => i.serviceId === 'lactation').left).toBe(3);
    expect(swapYoga(bf.db, 'CW-B-NY', 'rescue-nights', NOW).error).toContain('already swapped');
    // 30 days: 8 classes -> 3 rescue nights (no online sessions added); a booked yoga class is cancelled.
    db = { ...base, bookings: [...base.bookings, mk('care-30-expert')],
      sessions: [...base.sessions, { id: 'Y1', bookingId: 'CW-B-NY', serviceId: 'postnatal-yoga', proId: 'CW-E-004', date: '2026-12-08', start: '08:00', end: '08:45', mode: 'online', status: 'confirmed' }] };
    const rn = swapYoga(db, 'CW-B-NY', 'rescue-nights', NOW);
    expect(items(rn.db)).toBe('lactation:1,mental-wellness:1');
    expect(rn.db.bookings.find((b) => b.id === 'CW-B-NY').yogaSwap.rescueNights).toBe(3);
    expect(rn.db.sessions.find((s) => s.id === 'Y1').status).toBe('cancelled');
    const pb = swapYoga(db, 'CW-B-NY', 'private-yoga-bf', NOW);
    expect(items(pb.db)).toBe('lactation:2,mental-wellness:1,postnatal-yoga:1');
    // The private yoga session and the breastfeeding session are each scheduled by the family, one after the other.
    const nb = (d, now = NOW) => nextSwapSession(d, d.bookings.find((b) => b.id === 'CW-B-NY'), now);
    expect(sessionsToSchedule(pb.db, NOW).find((i) => i.serviceId === 'postnatal-yoga').private).toBe(true);
    expect(nb(pb.db)).toBe('postnatal-yoga');
    const py = schedulePackageSession(pb.db, { bookingId: 'CW-B-NY', serviceId: 'postnatal-yoga', proId: 'CW-E-004', date: '2026-12-10', start: '17:00' }, NOW, [], { byCustomer: true });
    expect(py.error).toBeUndefined();
    expect(py.session.title).toBe('Private Yoga Session');
    expect(nb(py.db)).toBe('lactation');
    const lc = schedulePackageSession(py.db, { bookingId: 'CW-B-NY', serviceId: 'lactation', proId: 'CW-E-002', date: '2026-12-11', start: '11:30' }, NOW, [], { byCustomer: true });
    expect(lc.error).toBeUndefined();
    // One session of a service at a time: the second lactation session opens once the first is completed.
    expect(nb(lc.db)).toBe(null);
    expect(sessionsToSchedule(lc.db, NOW).some((i) => i.booking.id === 'CW-B-NY' && i.serviceId === 'lactation')).toBe(false);
    const again = { bookingId: 'CW-B-NY', serviceId: 'lactation', proId: 'CW-E-002', date: '2026-12-14', start: '11:30' };
    expect(schedulePackageSession(lc.db, again, NOW, [], { byCustomer: true }).error).toContain('after your session on');
    const after = { date: '2026-12-11', time: '13:00' };
    expect(sessionsToSchedule(lc.db, after).find((i) => i.booking.id === 'CW-B-NY' && i.serviceId === 'lactation').left).toBe(1);
    expect(schedulePackageSession(lc.db, again, after, [], { byCustomer: true }).error).toBeUndefined();
    expect(schedulePackageSession(lc.db, again, NOW, []).error).toBeUndefined(); // the care team is not limited
    // After a yoga class has taken place, no swap.
    const later = { date: '2026-12-08', time: '09:00' };
    expect(yogaSwapState(db, db.bookings.at(-1), later).canSwap).toBe(false);
    // 45 days: 12 classes -> 1 extra mental health session
    db = { ...base, bookings: [...base.bookings, mk('care-45-expert')] };
    expect(items(swapYoga(db, 'CW-B-NY', 'mental-health', NOW).db)).toBe('lactation:1,mental-wellness:2,nutrition:1');
  });

  it('rescue nights add that many days after care ends, with the same nurse and shift', async () => {
    const { swapYoga, careSummary } = await import('../src/lib/bookings.js');
    const { serviceDates } = await import('../src/lib/nursing.js');
    const base = buildSeed('new');
    const dates = serviceDates('2026-12-07', 15, [0]); // ends Wed 23 Dec
    for (const [shiftType, shiftStart, shiftEnd] of [['night', '21:00', '06:00'], ['day', '09:00', '17:00']]) {
      const plan = { id: 'CW-B-NR', type: 'nursing', customerId: base.customer.id, proId: 'CW-N-001', packageId: 'care-15-expert', status: 'confirmed',
        start: dates[0], end: dates.at(-1), dates, shiftType, shiftStart, shiftEnd, address: base.addresses[0] };
      const shifts = dates.map((date) => ({ nurseId: 'CW-N-001', date, start: shiftStart, end: shiftEnd, shiftType, customerId: base.customer.id, bookingId: 'CW-B-NR' }));
      const db = { ...base, bookings: [...base.bookings, plan], nurseShifts: [...base.nurseShifts, ...shifts] };
      const out = swapYoga(db, 'CW-B-NR', 'rescue-nights', NOW, Date.parse('2026-12-03T10:22:00Z'));
      expect(out.error).toBe(undefined);
      const added = out.db.bookings.find((b) => b.extendsBookingId === 'CW-B-NR');
      expect([added.dates.join(','), added.proId, added.shiftType, added.shiftStart, added.amount]).toEqual(['2026-12-24,2026-12-25', 'CW-N-001', shiftType, shiftStart, 0]);
      expect(out.db.sessions.filter((s) => s.bookingId === added.id && s.mode === 'home').length).toBe(2);
      expect(careSummary(out.db, plan, NOW).end).toBe('2026-12-25');
      expect(out.db.notifications[0].body).toContain(shiftType === 'night' ? '2 more nights' : '2 more days');
    }
  });

  it('yoga: fixed classes on Tuesdays and Fridays, 7:00-8:30 AM, from the first class, skipping days that clash', async () => {
    const { scheduleYogaClasses, yogaToPlan, yogaDates } = await import('../src/lib/bookings.js');
    const base = buildSeed('new');
    const plan = { id: 'CW-B-NG', type: 'nursing', customerId: base.customer.id, proId: 'CW-N-001', packageId: 'care-15-expert', status: 'confirmed', start: '2026-12-07', end: '2026-12-23', dates: [] };
    // The family already has another online session at 8 AM on Fri 11 Dec.
    const other = { id: 'X1', bookingId: 'CW-B-X', customerId: base.customer.id, proId: 'CW-E-003', serviceId: 'mental-wellness', date: '2026-12-11', start: '08:00', end: '08:45', mode: 'online', status: 'confirmed' };
    const db = { ...base, bookings: [...base.bookings, plan], sessions: [...base.sessions, other] };
    expect(yogaToPlan(db, NOW).map((i) => `${i.booking.id}:${i.left}`).join(',')).toBe('CW-B-NG:4');
    expect(!!yogaDates(db, '2026-12-07', 4, NOW).error).toBe(true); // Monday: no class
    expect(scheduleYogaClasses(db, { bookingId: 'CW-B-NG', date: '2026-12-09' }, NOW).error).toContain('Tuesdays and Fridays');
    const out = scheduleYogaClasses(db, { bookingId: 'CW-B-NG', date: '2026-12-08' }, NOW);
    expect(out.error).toBe(undefined);
    // Tue 8, (Fri 11 clashes), Tue 15, Fri 18, Tue 22, all 7:00-8:30 AM.
    expect(out.sessions.map((s) => `${s.date} ${s.start}-${s.end}`).join(',')).toBe('2026-12-08 07:00-08:30,2026-12-15 07:00-08:30,2026-12-18 07:00-08:30,2026-12-22 07:00-08:30');
    expect(out.sessions.map((s) => `${s.seq}/${s.of}`).join(',')).toBe('1/4,2/4,3/4,4/4');
    expect(yogaToPlan(out.db, NOW).length).toBe(0);
    expect(scheduleYogaClasses(out.db, { bookingId: 'CW-B-NG', date: '2026-12-15' }, NOW).error).toContain('no yoga classes');
  });
});

describe('nurse visit PINs', () => {
  it('check-in opens 1 hour before the shift starts, check-out 1 hour before it ends (night shifts end next morning)', async () => {
    const { pinOpensAbs, absMin } = await import('../src/lib/dates.js');
    const day = { date: '2026-12-03', start: '09:00', end: '17:00' };
    expect(pinOpensAbs(day, 'check-in', 60)).toBe(absMin('2026-12-03', '08:00'));
    expect(pinOpensAbs(day, 'check-out', 60)).toBe(absMin('2026-12-03', '16:00'));
    const night = { date: '2026-12-03', start: '20:00', end: '08:00' };
    expect(pinOpensAbs(night, 'check-in', 60)).toBe(absMin('2026-12-03', '19:00'));
    expect(pinOpensAbs(night, 'check-out', 60)).toBe(absMin('2026-12-04', '07:00'));
  });
});

describe('invoice', () => {
  it('writes the amount in words the Indian way (lakh, crore, paise)', () => {
    expect(amountInWords(10)).toBe('Ten Rupees Only');
    expect(amountInWords(1)).toBe('One Rupee Only');
    expect(amountInWords(12700)).toBe('Twelve Thousand Seven Hundred Rupees Only');
    expect(amountInWords(125000.5)).toBe('One Lakh Twenty Five Thousand Rupees and Fifty Paise Only');
    expect(amountInWords(1234567890)).toBe('One Hundred Twenty Three Crore Forty Five Lakh Sixty Seven Thousand Eight Hundred Ninety Rupees Only');
  });
  it('splits the GST out of the price: equal CGST and SGST, adding up to the amount paid', () => {
    expect(gstSplit(10)).toEqual({ taxable: 8.48, cgst: 0.76, sgst: 0.76 });
    expect(gstSplit(12700)).toEqual({ taxable: 10762.72, cgst: 968.64, sgst: 968.64 });
    for (const t of [1, 10, 99, 500, 12700, 134000]) { const g = gstSplit(t); expect(Math.round((g.taxable + g.cgst + g.sgst) * 100)).toBe(t * 100); }
    expect(gstSplit(10, 0)).toEqual({ taxable: 10, cgst: 0, sgst: 0 });
  });
  it('shows Razorpay IDs and the UPI reference, not our payment ID, and escapes what people typed', () => {
    const p = { id: 'CW-P-1', invoiceNo: 'INV-000073', amount: 10, status: 'paid', date: '2026-12-10', time: '13:42', method: 'UPI', razorpayPaymentId: 'pay_X', razorpayOrderId: 'order_Y', razorpayRef: '123456789012' };
    const out = invoiceHtml({ p, title: 'Lactation', customer: { name: '<b>x</b>', mobile: '9000000001' } });
    for (const t of ['Billed to', 'Billed from', 'Subtotal', 'Tax Invoice', 'INV-000073', 'Karnataka (29)', '29AALCT8756G1ZL', 'Koramangala', 'pay_X', 'order_Y', 'UPI · 123456789012', 'Ten Rupees Only', '₹10.00', '₹8.48', 'CGST @ 9%', 'SGST @ 9%', '₹0.76', '1:42 PM', '+91 9000000001', '&lt;b&gt;x&lt;/b&gt;']) expect(out.includes(t)).toBe(true);
    for (const t of ['CW-P-1', 'Booking ID', 'SAC', 'refund', 'Taxable value']) expect(out.includes(t)).toBe(false);
    expect(out.includes('<b>x</b>')).toBe(false);
  });
});

describe('address from a map position', async () => {
  const { placeParts, googleParts } = await import('../src/lib/place.js');
  it('Google: building, street with landmark, area, city and pincode; plus codes skipped', () => {
    const c = (long_name, ...types) => ({ long_name, types });
    const out = googleParts([
      { types: ['plus_code'], address_components: [c('WJ7F+2Q', 'plus_code')], formatted_address: 'WJ7F+2Q' },
      { types: ['premise'], formatted_address: 'Mythri Apartments, 17th A Main Rd, ...', address_components: [
        c('Mythri Apartments', 'premise'), c('17th A Main Road', 'route'), c('Maistripalaya', 'sublocality_level_2', 'sublocality'),
        c('Koramangala', 'sublocality_level_1', 'sublocality'), c('Bengaluru', 'locality'), c('560034', 'postal_code')] },
    ]);
    expect(out.building).toBe('Mythri Apartments');
    expect(out.street).toBe('17th A Main Road, Maistripalaya');
    expect(out.area).toBe('Koramangala');
    expect(out.city).toBe('Bengaluru');
    expect(out.pincode).toBe('560034');
  });
  it('OpenStreetMap: house number and place name as the building, road and landmark as the street', () => {
    const out = placeParts({ name: 'Mythri Apartments', display_name: 'x', address: { house_number: '12', road: '17th A Main Road', neighbourhood: 'Maistripalaya', suburb: 'Koramangala', city: 'Bengaluru', postcode: '560034' } });
    expect(out).toEqual({ building: '12, Mythri Apartments', street: '17th A Main Road, Maistripalaya', area: 'Koramangala', city: 'Bengaluru', pincode: '560034', text: 'x' });
  });
  it('a far-future end date from the app is refused quickly, never walked day by day for ever', () => {
    const db = buildSeed();
    const n = { packageId: 'trial-3', start: '2026-12-07', end: '9999-12-31', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' };
    const t = Date.now();
    expect(validateRange(getNursingPackage('trial-3'), n.start, n.end, NOW.date)).toContain('covers exactly');
    expect(nursingRequest(db, n).dates.length <= 400).toBe(true);
    expect(Date.now() - t < 1000).toBe(true);
  });
});
