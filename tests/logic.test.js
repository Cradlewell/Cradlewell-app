import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { buildSeed } from './fixtures.js';
import { fmtDate, addDays } from '../src/lib/dates.js';
import { eligibleServices, isEnquiryOnly, nurses, getNursingPackage, getPerson, packagePrice, consultOptions, nursingPackages as nursingPackagesList } from '../src/lib/catalog.js';
import { serviceDates, searchNurses, validateRange, earliestStart, nextAvailableStart, dateConflict } from '../src/lib/nursing.js';
import {
  nursingRequest, nurseCtx, reserveNurse, confirmNursingBooking, confirmConsultBooking, expertCtx, displayStatus, releaseReservation, canReschedule, rescheduleSession,
  nurseLimitReached, nursingPlans, careSummary, extensionStart, requestReplacement, pendingReplacement, shiftOver, currentNotifications, readNotifications,
  sessionsToSchedule, schedulePackageSession,
} from '../src/lib/bookings.js';
import { daySlots, dayStatus, nextAvailableSlot } from '../src/lib/slots.js';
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
  it('times set per day (experts dashboard): that day\'s own times; a day without its own: the usual times', () => {
    // 2026-12-04 is a Friday (5), 2026-12-05 a Saturday (6).
    const own = { ...meera, schedule: { ...meera.schedule, daySlots: { 5: ['13:00', '18:00'], 6: [] } } };
    expect(daySlots(own, '2026-12-04', 45, expertCtx(db, NOW)).map((s) => s.time)).toEqual(['13:00', '18:00']);
    expect(daySlots(own, '2026-12-05', 45, expertCtx(db, NOW)).map((s) => s.time)).toEqual(meera.schedule.slots);
    expect(daySlots(own, '2026-12-04', 45, expertCtx(db, NOW)).find((s) => s.time === '13:00').available).toBe(true);
    expect(daySlots(own, '2026-12-04', 45, expertCtx(db, NOW)).some((s) => s.time === '09:00')).toBe(false);
  });
  it('specific dates (experts dashboard): a date\'s own times first; none: not available that day; a day off can be added', () => {
    // 2026-12-04 is a Friday, 2026-12-06 a Sunday (Meera does not work Sundays).
    const own = { ...meera, schedule: { ...meera.schedule, daySlots: { 5: ['13:00', '18:00'] }, dateSlots: { '2026-12-04': ['10:00'], '2026-12-05': [], '2026-12-06': ['11:00'] } } };
    expect(daySlots(own, '2026-12-04', 45, expertCtx(db, NOW)).map((s) => s.time)).toEqual(['10:00']);
    expect(daySlots(own, '2026-12-05', 45, expertCtx(db, NOW))).toEqual([]);
    expect(dayStatus(own, '2026-12-05', 45, expertCtx(db, NOW))).toBe('off');
    expect(daySlots(own, '2026-12-06', 45, expertCtx(db, NOW)).filter((s) => s.available).map((s) => s.time)).toEqual(['11:00']);
    expect(dayStatus(own, '2026-12-06', 45, expertCtx(db, NOW))).toBe('available');
    expect(daySlots(own, '2026-12-11', 45, expertCtx(db, NOW)).map((s) => s.time)).toEqual(['13:00', '18:00']); // the next Friday: weekly
  });
  it('a pack of sessions is one booking: the first session now, each next one after the one before', () => {
    const out = confirmConsultBooking(db, { serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-3', date: '2026-12-04', time: '09:00' }, { now: NOW, method: 'UPI' });
    const b = out.booking;
    expect(out.db.bookings.filter((x) => x.id === b.id)).toHaveLength(1);
    expect(out.db.sessions.filter((s) => s.bookingId === b.id).map((s) => s.date)).toEqual(['2026-12-04']);
    expect([b.oneByOne, b.sessionsTotal]).toEqual([true, 3]);
    expect(out.db.payments.at(-1).amount).toBe(getConsultOption('lactation', 'lac-3').price);
    // Not before the first session is over.
    const ask = { bookingId: b.id, serviceId: 'lactation', proId: 'CW-E-002', date: '2026-12-11', start: '09:00' };
    expect(sessionsToSchedule(out.db, NOW).some((x) => x.booking.id === b.id)).toBe(false);
    expect(schedulePackageSession(out.db, ask, NOW, [], { byCustomer: true }).error).toContain('after your session');
    // After it: session 2 of 3, within the validity.
    const later = { date: '2026-12-05', time: '10:00' };
    expect(sessionsToSchedule(out.db, later).find((x) => x.booking.id === b.id).left).toBe(2);
    expect(schedulePackageSession(out.db, { ...ask, date: addDays(b.validUntil, 1) }, later, [], { byCustomer: true }).error).toContain('valid until');
    const two = schedulePackageSession(out.db, ask, later, [], { byCustomer: true });
    expect([two.session.seq, two.session.of]).toEqual([2, 3]);
  });
  it('an old app sending every date of a pack books only the first; the rest are booked one at a time', () => {
    const all = [{ date: '2026-12-04', start: '09:00' }, { date: '2026-12-11', start: '09:00' }, { date: '2026-12-18', start: '09:00' }];
    const out = confirmConsultBooking(db, { serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-3', date: '2026-12-04', time: '09:00', sessions: all }, { now: NOW, method: 'UPI' });
    expect(out.db.sessions.filter((s) => s.bookingId === out.booking.id)).toHaveLength(1);
  });
  it('a date that does not exist is refused, not booked', () => {
    const out = confirmConsultBooking(db, { serviceId: 'nutrition', proId: 'CW-E-006', optionId: 'nut-single', date: '2026-12-32', time: '10:00' }, { now: NOW, method: 'UPI' });
    expect(out.error).toContain('choose the date and time again');
  });
  it('booking is saved on the chosen date and the pro joins the team', () => {
    const out = confirmConsultBooking(db, { serviceId: 'nutrition', proId: 'CW-E-006', optionId: 'nut-single', date: '2026-12-15', time: '10:00' }, { now: NOW, method: 'UPI' });
    expect(out.db.careTeam).toContain('CW-E-006');
    const s = out.db.sessions.at(-1);
    expect([s.date, s.start]).toEqual(['2026-12-15', '10:00']);
  });
  it('Cal.com booking: time, booking id and meeting link come from Cal.com', () => {
    const cal = { uid: 'cal-123', date: '2026-12-05', start: '09:30', end: '10:00', location: 'https://app.cal.com/video/cal-123' };
    const out = confirmConsultBooking(db, { serviceId: 'nutrition', proId: 'CW-E-006', optionId: 'nut-single', date: '2026-12-05', time: '09:30', cal }, { now: NOW, method: 'UPI' });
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
  it('refuses a badly written date, a past time even on Cal.com, and a group class only to its own class days', () => {
    const s = db.sessions.find((x) => x.id === 'CW-S-1008');
    expect(rescheduleSession(db, s.id, '2026-12-9', '10:00', NOW).error).toContain('Choose a date');
    expect(rescheduleSession(db, s.id, '2026-12-40', '10:00', NOW).error).toContain('Choose a date');
    const cal = { uid: 'c1', date: '2026-11-01', start: '03:00', end: '03:45' };
    expect(rescheduleSession(db, s.id, '2026-11-01', '03:00', NOW, cal).error).toContain('has passed');
    // A group class can move now, but only to a day of its own class (see the yoga class move test).
    const g = { ...s, group: true, serviceId: 'prenatal-yoga', of: 8 };
    expect(rescheduleSession({ ...db, sessions: db.sessions.map((x) => (x.id === s.id ? g : x)) }, s.id, '2026-12-23', '10:00', NOW).error).toMatch(/class day|day you can move to/);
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
  it('childbirth education and labour prep are booked on their own with the lactation consultant', () => {
    const meera = getPerson('CW-E-002'), neha = getPerson('CW-E-004');
    expect(['lactation', 'birth-prep', 'labour-prep'].every((id) => meera.services.includes(id))).toBe(true);
    expect(neha.services).not.toContain('labour-prep');
    const out = confirmConsultBooking(base, { serviceId: 'birth-prep', proId: 'CW-E-002', optionId: 'bp-single', date: '2026-12-15', time: '09:00' }, { now: NOW, method: 'UPI' });
    expect(out.error).toBeUndefined();
  });
  it('a group class is booked on the next class days at the chosen class time; a time it does not run at is refused', () => {
    expect(confirmConsultBooking(base, { serviceId: 'garbha-samskar', proId: 'CW-E-007', optionId: 'gs-4', date: '2026-12-10', time: '09:00', sessions: [] }, { now: NOW, method: 'UPI' }).error).toContain('class time');
    const eve = confirmConsultBooking(base, { serviceId: 'garbha-samskar', proId: 'CW-E-007', optionId: 'gs-4', date: '2026-12-10', time: '19:00', sessions: [] }, { now: NOW, method: 'UPI' });
    expect(eve.db.sessions.filter((x) => x.bookingId === eve.booking.id).every((x) => x.start === '19:00' && x.end === '20:00')).toBe(true);
    const out = confirmConsultBooking(base, { serviceId: 'garbha-samskar', proId: 'CW-E-007', optionId: 'gs-4', date: '2026-12-05', time: '11:00', sessions: [] }, { now: NOW, method: 'UPI' });
    expect(out.error).toBeUndefined();
    const mine = out.db.sessions.filter((x) => x.bookingId === out.booking.id);
    expect(mine.map((x) => x.date)).toEqual(['2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31']); // Thursdays
    expect(mine.every((x) => x.start === '11:00' && x.end === '12:00' && x.group)).toBe(true);
    expect(out.booking.validUntil).toBe('2026-12-31');
  });
  it('Garbha Samskar with a teacher on Cal.com: classes at her Cal.com times, weekly from the first class, not the fixed time', async () => {
    const { calClassStarts, confirmPackageBooking, scheduleClasses } = await import('../src/lib/bookings.js');
    const pooja = getPerson('CW-E-007');
    pooja.calUrl = 'https://cal.com/pooja/garbha';
    try {
      // Her Cal.com: Thursdays at 3 PM (full on 17 Dec), 3:45 PM some weeks, and a one-off Wednesday at 8 PM.
      const calOpen = { '2026-12-09': ['20:00'], '2026-12-10': ['15:00', '15:45'], '2026-12-24': ['15:00'], '2026-12-31': ['15:00', '15:45'], '2027-01-07': ['15:00'] };
      const book = (date, time) => confirmConsultBooking(base, { serviceId: 'garbha-samskar', proId: 'CW-E-007', optionId: 'gs-4', date, time, calOpen }, { now: NOW, method: 'UPI' });
      const out = book('2026-12-10', '15:00');
      expect(out.error).toBe(undefined);
      const mine = out.db.sessions.filter((x) => x.bookingId === out.booking.id);
      expect(mine.map((x) => x.date)).toEqual(['2026-12-10', '2026-12-24', '2026-12-31', '2027-01-07']); // 17 Dec full: skipped
      expect(mine.every((x) => x.start === '15:00' && x.end === '15:45' && x.group)).toBe(true);
      expect(book('2026-12-10', '11:00').error).toContain('not enough'); // the fixed time is not on her Cal.com
      expect(book('2026-12-09', '20:00').error).toContain('not enough'); // a one-off time: no weekly classes after it
      // The first classes the family can choose: only those with 4 weekly classes free at that time.
      expect(calClassStarts(base, NOW, pooja, 4, 45, calOpen).map((x) => `${x.date} ${x.start}`)).toEqual(['2026-12-10 15:00']);
      // In a pregnancy package: the same rule when the family picks the first class.
      const r = confirmPackageBooking(buildSeed('new'), { packageId: 'preg-m4', stage: { type: 'pregnancy', month: 4 }, picks: { 'prenatal-yoga': 8 } }, { now: NOW, method: 'UPI' });
      const planned = scheduleClasses(r.db, { bookingId: r.booking.id, serviceId: 'garbha-samskar', date: '2026-12-10', start: '15:00', calOpen }, NOW);
      expect(planned.error).toBe(undefined);
      expect(planned.sessions.map((x) => `${x.date} ${x.start}-${x.end}`)).toEqual(['2026-12-10 15:00-15:45', '2026-12-24 15:00-15:45', '2026-12-31 15:00-15:45', '2027-01-07 15:00-15:45']);
    } finally { pooja.calUrl = ''; }
  });
  it('a service added in the dashboard can be booked like a built-in one, and not once it is switched off', async () => {
    const { setCustomServices, getService, isEligible } = await import('../src/lib/catalog.js');
    const sleep = { id: 'sleep-coaching', name: 'Baby Sleep Coaching', short: 'Sleep Coaching', pregnancy: null, postpartum: ['1-3m', '3-6m'], active: true,
      options: [{ id: 'sleep-coaching-o1', label: 'Single session', sessions: 1, duration: 45, price: 1500 }] };
    const meera = getPerson('CW-E-002');
    const saved = meera.services;
    meera.services = [...saved, 'sleep-coaching'];
    try {
      setCustomServices([sleep]);
      expect(getService('sleep-coaching').name).toBe('Baby Sleep Coaching');
      expect(isEligible('sleep-coaching', { type: 'postpartum', age: '1-3m' })).toBe(true);
      expect(isEligible('sleep-coaching', { type: 'pregnancy', month: 5 })).toBe(false);
      const out = confirmConsultBooking(base, { serviceId: 'sleep-coaching', proId: 'CW-E-002', optionId: 'sleep-coaching-o1', date: '2026-12-15', time: '09:00' }, { now: NOW, method: 'UPI' });
      expect(out.error).toBeUndefined();
      expect(out.db.payments.at(-1).amount).toBe(1500);
      setCustomServices([{ ...sleep, active: false }]);
      expect(getService('sleep-coaching').name).toBe('Baby Sleep Coaching'); // past bookings keep the name
      expect(isEligible('sleep-coaching', { type: 'postpartum', age: '1-3m' })).toBe(false);
    } finally { setCustomServices([]); meera.services = saved; }
    expect(getService('sleep-coaching')).toBeUndefined();
  });
  it('a built-in service can be renamed, and names differing only in capitals or punctuation count as taken', async () => {
    const { setCustomServices, getService, sameNamed, isEligible } = await import('../src/lib/catalog.js');
    const original = getService('lactation').name;
    try {
      setCustomServices([{ id: 'lactation', name: 'Breastfeeding Support', short: 'Breastfeeding', options: [], postpartum: [] }]);
      expect(getService('lactation').name).toBe('Breastfeeding Support');
      expect(isEligible('lactation', { type: 'postpartum', age: '1-3m' })).toBe(true); // rules unchanged
      expect(sameNamed('breastfeeding-support', 'new')?.id).toBe('lactation');
      expect(sameNamed('  BREASTFEEDING ', 'new')?.id).toBe('lactation'); // its short name
      expect(sameNamed('Breastfeeding Support', 'lactation')).toBeUndefined(); // its own name
      expect(sameNamed(original, 'new')).toBeUndefined(); // the old name is free again
    } finally { setCustomServices([]); }
    expect(getService('lactation').name).toBe(original);
  });
  it('a built-in service takes the sessions and prices set in the dashboard, and gets its own back without them', async () => {
    const { setCustomServices, consultOptions, getService } = await import('../src/lib/catalog.js');
    const standard = consultOptions('prenatal-yoga').map((o) => `${o.id}:${o.price}`).join();
    const s = getService('prenatal-yoga');
    try {
      setCustomServices([{ id: 'prenatal-yoga', name: s.name, short: s.short, postpartum: [], options: [
        { id: 'pyoga-8', label: '8 sessions', sessions: 8, duration: 45, price: 4500, frequencyDays: 7, validityDays: 35 },
        { id: 'prenatal-yoga-o1', label: '16 sessions', sessions: 16, duration: 45, price: 8000, frequencyDays: 7, validityDays: 126 }] }]);
      expect(consultOptions('prenatal-yoga').map((o) => `${o.id}:${o.price}`).join()).toBe('pyoga-8:4500,prenatal-yoga-o1:8000');
      expect(consultOptions('prenatal-yoga', { prices: { 'pyoga-8': 4300 } })[0].price).toBe(4300); // an expert's own price still wins
      setCustomServices([{ id: 'prenatal-yoga', name: s.name, short: s.short, postpartum: [], options: [] }]);
      expect(consultOptions('prenatal-yoga').map((o) => `${o.id}:${o.price}`).join()).toBe(standard); // a rename only
    } finally { setCustomServices([]); }
    expect(consultOptions('prenatal-yoga').map((o) => `${o.id}:${o.price}`).join()).toBe(standard);
  });
  it('a removed service can no longer be booked on its own, and restoring it brings back who can book it', async () => {
    const { setCustomServices, getService, isEligible } = await import('../src/lib/catalog.js');
    const { confirmConsultBooking } = await import('../src/lib/bookings.js');
    const stage = { type: 'postpartum', age: '1-3m' };
    try {
      setCustomServices([{ id: 'lactation', name: getService('lactation').name, short: getService('lactation').short, options: [], postpartum: [], removed: true }]);
      expect(getService('lactation').removed).toBe(true);
      expect(isEligible('lactation', stage)).toBe(false);
      const out = confirmConsultBooking(base, { serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-3', sessions: [] }, { now: NOW, method: 'UPI' });
      expect(out.error.includes('can no longer be booked')).toBe(true);
    } finally { setCustomServices([]); }
    expect(getService('lactation').removed).toBe(false);
    expect(isEligible('lactation', stage)).toBe(true);
  });
  it('an offer takes money off while it is on, is charged by the booking, and first-booking offers skip returning families', async () => {
    const { setOffers, withOffer } = await import('../src/lib/offers.js');
    const pct = { id: 1, title: '20% off lactation', services: ['lactation'], kind: 'percent', value: 20, from: '2026-12-01', to: '2026-12-31', firstOnly: false, active: true };
    try {
      setOffers([pct]);
      expect(withOffer(base, NOW.date, 'lactation', 1000).price).toBe(800);
      expect(withOffer(base, NOW.date, 'nutrition', 1000).discount).toBe(0); // another service
      expect(withOffer(base, '2027-01-01', 'lactation', 1000).discount).toBe(0); // after the last day
      setOffers([{ ...pct, active: false }]);
      expect(withOffer(base, NOW.date, 'lactation', 1000).discount).toBe(0); // switched off
      // The bigger of two offers wins, and at least ₹1 is paid.
      setOffers([pct, { ...pct, id: 2, kind: 'amount', value: 5000 }]);
      expect(withOffer(base, NOW.date, 'lactation', 1000).price).toBe(1);
      setOffers([pct]);
      const out = confirmConsultBooking(base, { serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-single', date: '2026-12-15', time: '09:00' }, { now: NOW, method: 'UPI' });
      expect(out.error).toBeUndefined();
      expect(out.booking.amount).toBe(800);
      expect(JSON.stringify(out.booking.offer)).toBe(JSON.stringify({ id: 1, title: '20% off lactation', discount: 200, fullPrice: 1000 }));
      expect(out.db.payments.at(-1).amount).toBe(800);
      // First booking only: this family already has a booking now.
      setOffers([{ ...pct, firstOnly: true }]);
      expect(withOffer({ bookings: [] }, NOW.date, 'lactation', 1000).discount).toBe(200);
      expect(withOffer(out.db, NOW.date, 'lactation', 1000).discount).toBe(0);
    } finally { setOffers([]); }
  });
  it('offers on pregnancy care and nurse packages are charged by those bookings; extending care keeps its price', async () => {
    const { setOffers, nursingTarget } = await import('../src/lib/offers.js');
    const { confirmPackageBooking } = await import('../src/lib/bookings.js');
    const { getNursingPackage } = await import('../src/lib/catalog.js');
    const off = (services) => ({ id: 7, title: 'Package offer', services, kind: 'amount', value: 500, from: '2026-12-01', to: '2026-12-31', firstOnly: false, active: true });
    try {
      const preg = { packageId: 'preg-m9', stage: { type: 'pregnancy', month: 9 } };
      const full = confirmPackageBooking(base, preg, { now: NOW, method: 'UPI' }).booking.amount;
      setOffers([off(['pregnancy-care'])]);
      const p = confirmPackageBooking(base, preg, { now: NOW, method: 'UPI' });
      expect(p.booking.amount).toBe(full - 500);
      expect(p.db.payments.at(-1).amount).toBe(full - 500);
      // Nurse package: only an offer on its kind (nurse only, or nurse + expert) counts.
      const target = nursingTarget(getNursingPackage('trial-3'));
      const nursing = { packageId: 'trial-3', start: '2026-12-07', end: '2026-12-09', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' };
      const book = (extra = {}, db = buildSeed(), n = nursing) => {
        const res = reserveNurse(db, 'CW-N-001', nursingRequest(db, n), T0);
        return confirmNursingBooking(res.db, { nursing: n, nurseId: 'CW-N-001', reservationId: res.reservation.id, ...extra }, { now: NOW, nowMs: T0 + 1000, method: 'UPI' });
      };
      const price = nursingRequest(buildSeed(), nursing).price;
      setOffers([off([target === 'nurse-only' ? 'nurse-expert' : 'nurse-only'])]);
      expect(book().booking.amount).toBe(price);
      setOffers([off([target])]);
      expect(book().booking.amount).toBe(price - 500);
      // Extending the family's own plan: full price. A plan that is not theirs (another family's ID) is refused.
      const plan = book();
      const later = { ...nursing, start: '2026-12-10', end: '2026-12-12' };
      expect(book({ extendsBookingId: plan.booking.id }, plan.db, later).booking.amount).toBe(price);
      expect(book({ extendsBookingId: 'CW-BK-9999' }, plan.db, later).error).toMatch(/not found/);
      // Day or night only: this booking is a day shift.
      setOffers([{ ...off([target]), shift: 'night' }]);
      expect(book().booking.amount).toBe(price);
      setOffers([{ ...off([target]), shift: 'day' }]);
      expect(book().booking.amount).toBe(price - 500);
      // A banner-only offer (a marketing message) takes nothing off.
      setOffers([{ ...off([target]), kind: 'none', value: 0 }]);
      expect(book().booking.amount).toBe(price);
    } finally { setOffers([]); }
  });
  it('an expert with her own price (set in the dashboard) is shown and charged that price', () => {
    const meera = getPerson('CW-E-002');
    const saved = meera.prices;
    meera.prices = { 'bp-single': 750 };
    try {
      expect(consultOptions('birth-prep', meera).find((o) => o.id === 'bp-single').price).toBe(750);
      expect(consultOptions('birth-prep', meera).find((o) => o.id === 'bp-2').price).toBe(packageData.consultation['birth-prep'].find((o) => o.id === 'bp-2').price);
      expect(consultOptions('birth-prep').find((o) => o.id === 'bp-single').price).toBe(1000); // the standard price is untouched
      const out = confirmConsultBooking(base, { serviceId: 'birth-prep', proId: 'CW-E-002', optionId: 'bp-single', date: '2026-12-15', time: '09:00' }, { now: NOW, method: 'UPI' });
      expect(out.db.payments.at(-1).amount).toBe(750);
    } finally { meera.prices = saved; }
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
  it('one the family must tap OK on stays until they do, however old', () => {
    const old = [...list, { id: 'd', date: '2026-11-20', time: '10:00', read: false, mustAck: true }];
    expect(currentNotifications(old, NOW).map((n) => n.id)).toEqual(['a', 'b', 'd']);
    const tapped = readNotifications(old, ['d'], NOW);
    expect(tapped.find((n) => n.id === 'd').read).toBe(true);
    expect(currentNotifications(tapped, NOW).map((n) => n.id)).toEqual(['a', 'b']);
  });
});

describe('pregnancy combination packages', () => {
  it('lists packages by month', async () => {
    const { pregnancyPackages } = await import('../src/lib/catalog.js');
    // One package per month, 3 to 9.
    expect([3, 4, 5, 6, 7, 8, 9].map((m) => pregnancyPackages(m).map((p) => p.id).join())).toEqual(['preg-m3', 'preg-m4', 'preg-m5', 'preg-m6', 'preg-m7', 'preg-m8', 'preg-m9']);
    expect(pregnancyPackages(7)[0].price).toBe(pregnancyPrice('preg-m7'));
    expect(pregnancyPackages(7)[0].includes.map((i) => `${i.serviceId}:${i.sessions}`)).toEqual(['prenatal-yoga:8', 'nutrition:1', 'mental-wellness:1']);
    expect(pregnancyPackages(6)[0].price).toBe(pregnancyPrice('preg-m6'));
    expect(pregnancyPackages(3)[0].label).toBe('Month 3–4');
    expect(pregnancyPackages(8)[0].includes.map((i) => `${i.serviceId}:${i.sessions}`)).toEqual(['birth-prep:1', 'labour-prep:1', 'nutrition:1', 'mental-wellness:1']);
  });
  it('is paid in the app, then the care team schedules each session within the package', async () => {
    const { confirmPackageBooking, packageProgress, schedulePackageSession } = await import('../src/lib/bookings.js');
    const db = buildSeed('new');
    const picks = { 'prenatal-yoga': 12, nutrition: 1, 'mental-wellness': 1 };
    const bought = confirmPackageBooking(db, { packageId: 'preg-m5', stage: { type: 'pregnancy', month: 5 }, picks }, { now: NOW, method: 'UPI' });
    expect(bought.booking.type).toBe('package');
    const P = packageData.pregnancyPrices;
    const total = P['prenatal-yoga']['12'] + P.nutrition.each + P['mental-wellness'].each;
    expect(bought.booking.amount).toBe(total);
    expect(bought.db.payments.some((p) => p.bookingId === bought.booking.id && p.amount === total)).toBe(true);
    expect(packageProgress(bought.db, bought.booking).left).toBe(14);
    const id = bought.booking.id;
    const one = schedulePackageSession(bought.db, { bookingId: id, serviceId: 'mental-wellness', proId: 'CW-E-003', date: '2026-12-08', start: '10:00' }, NOW);
    expect(one.error).toBe(undefined);
    expect(packageProgress(one.db, bought.booking).left).toBe(13);
    expect(one.session.of).toBe(1);
    // Not in the package, wrong expert, and over the number of sessions are refused.
    expect(schedulePackageSession(one.db, { bookingId: id, serviceId: 'garbha-samskar', proId: 'CW-E-007', date: '2026-12-09', start: '11:00' }, NOW).error).toContain('not part of this package');
    expect(schedulePackageSession(one.db, { bookingId: id, serviceId: 'nutrition', proId: 'CW-E-002', date: '2026-12-09', start: '11:00' }, NOW).error).toContain('offers this service');
    expect(schedulePackageSession(one.db, { bookingId: id, serviceId: 'mental-wellness', proId: 'CW-E-003', date: '2026-12-11', start: '10:00' }, NOW).error).toContain('already scheduled');
  });

  it('Garbha Samskar and prenatal yoga in a pregnancy package: the family picks the first class, the rest follow at the same time', async () => {
    const { confirmPackageBooking, classesToPlan, scheduleClasses, sessionsToSchedule } = await import('../src/lib/bookings.js');
    const { GARBHA_CLASS, getPerson, groupClass } = await import('../src/lib/catalog.js');
    const { slotState } = await import('../src/lib/slots.js');
    const db = buildSeed('new');
    const r = confirmPackageBooking(db, { packageId: 'preg-m4', stage: { type: 'pregnancy', month: 4 }, picks: { 'prenatal-yoga': 8 } }, { now: NOW, method: 'UPI' });
    expect(r.error).toBe(undefined);
    // Nothing is booked for the family, and no one calls: both classes wait for the first class to be chosen.
    expect(r.db.sessions.filter((x) => x.bookingId === r.booking.id).length).toBe(0);
    const note = r.db.notifications.find((x) => x.title === 'Package booked').body;
    expect(note).toBe('Month 4 Pregnancy Care is booked.');
    expect(note.includes('call')).toBe(false);
    expect(classesToPlan(r.db, NOW).map((i) => `${i.serviceId}:${i.left}`).join(',')).toBe('garbha-samskar:4,prenatal-yoga:8');
    expect(sessionsToSchedule(r.db, NOW).some((i) => ['garbha-samskar', 'prenatal-yoga'].includes(i.serviceId))).toBe(false); // not one by one
    expect(scheduleClasses(r.db, { bookingId: r.booking.id, serviceId: 'garbha-samskar', date: '2026-12-15' }, NOW).error).toContain('Thursdays');
    const out = scheduleClasses(r.db, { bookingId: r.booking.id, serviceId: 'garbha-samskar', date: '2026-12-17' }, NOW);
    expect(out.error).toBe(undefined);
    const classes = out.sessions;
    // 4 classes from the chosen Thursday on the next class days, at the class time, as a group.
    expect(classes.map((x) => x.date)).toEqual(['2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07']);
    expect(classes.every((x) => x.start === GARBHA_CLASS.start && x.end === GARBHA_CLASS.end && x.group)).toBe(true);
    expect(classesToPlan(out.db, NOW).map((i) => i.serviceId).join()).toBe('prenatal-yoga');
    // Prenatal yoga runs Monday to Friday; 8 classes are on Tuesdays and Thursdays (8–9 AM when no time is chosen).
    expect(groupClass('prenatal-yoga').days).toEqual([1, 2, 3, 4, 5]);
    expect(scheduleClasses(out.db, { bookingId: r.booking.id, serviceId: 'prenatal-yoga', date: '2026-12-09' }, NOW).error).toContain('Tuesdays and Thursdays');
    const yoga = scheduleClasses(out.db, { bookingId: r.booking.id, serviceId: 'prenatal-yoga', date: '2026-12-10' }, NOW);
    expect(yoga.error).toBe(undefined);
    expect(yoga.sessions.slice(0, 3).map((x) => `${x.date} ${x.start}-${x.end}`).join(',')).toBe('2026-12-10 08:00-09:00,2026-12-15 08:00-09:00,2026-12-17 08:00-09:00');
    expect(yoga.sessions.length).toBe(8);
    expect(classesToPlan(yoga.db, NOW).length).toBe(0);
    // The family cannot book another session over a class, and the teacher is closed to everyone at class time.
    const ctx = { now: NOW, sessions: out.db.sessions, external: [] };
    const anyExpert = { id: 'X', services: ['nutrition'], schedule: { workDays: [4], slots: ['11:00'] }, leaves: [] };
    expect(slotState(anyExpert, '2026-12-17', '11:00', 30, ctx)).toBe('You have another session');
    const teacher = getPerson(classes[0].proId);
    expect(slotState({ ...teacher, schedule: { workDays: [4], slots: ['11:00'] } }, '2026-12-17', '11:00', 30, { now: NOW, sessions: [], external: [] })).toBe('Booked');
  });

  it('the family chooses how many sessions of each included service, priced from the catalogue', async () => {
    const { confirmPackageBooking } = await import('../src/lib/bookings.js');
    const { pregnancySelection, getPregnancyPackage, pregnancyChoices, defaultPick } = await import('../src/lib/catalog.js');
    const P = packageData.pregnancyPrices;
    const m4 = getPregnancyPackage('preg-m4');
    // Yoga in 0/8/12/20 classes, Garbha Samskar 0 or that month's number (8 in month 3, 4 in month 4), one-to-one 1 to 6.
    const m3 = getPregnancyPackage('preg-m3');
    const inc = (p, sv) => p.includes.find((i) => i.serviceId === sv);
    expect(pregnancyChoices(inc(m4, 'prenatal-yoga'))).toEqual([0, 8, 12, 20]);
    expect(pregnancyChoices(inc(m3, 'garbha-samskar'))).toEqual([0, 8]);
    expect(pregnancyChoices(inc(m4, 'garbha-samskar'))).toEqual([0, 4]);
    expect(pregnancyChoices(inc(m4, 'nutrition'))).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(defaultPick({ serviceId: 'prenatal-yoga', sessions: 8 })).toBe(8); // starts at the month's suggestion
    const sel = pregnancySelection(m4, { 'garbha-samskar': 4, 'prenatal-yoga': 0, nutrition: 3, 'mental-wellness': 2 });
    expect(sel.includes.map((i) => `${i.serviceId}:${i.sessions}`)).toEqual(['garbha-samskar:4', 'nutrition:3', 'mental-wellness:2']);
    expect(sel.sessions).toBe(9);
    expect(pregnancySelection(m4, { 'garbha-samskar': 8 }).error).toBe('Choose the sessions again.'); // 8 is month 3's number
    // Yoga and Garbha Samskar have a price for each number of classes; the one-to-one services are per session.
    expect(sel.amount).toBe(P['garbha-samskar']['4'] + 3 * P.nutrition.each + 2 * P['mental-wellness'].each);
    expect(pregnancySelection(m4, { 'mental-wellness': 1, 'prenatal-yoga': 20 }).amount)
      .toBe(P['garbha-samskar']['4'] + P['prenatal-yoga']['20'] + P.nutrition.each + P['mental-wellness'].each);
    // Counts outside the choices are refused; so is a package with nothing in it. 0 leaves a service out.
    expect(pregnancySelection(m4, { nutrition: 7 }).error).toBe('Choose the sessions again.');
    expect(pregnancySelection(m4, { nutrition: 0, 'mental-wellness': 0 }).includes.map((i) => i.serviceId)).toEqual(['garbha-samskar', 'prenatal-yoga']);
    expect(pregnancySelection(m4, { 'prenatal-yoga': 5 }).error).toBe('Choose the sessions again.');
    const yogaOnly = getPregnancyPackage('preg-m5');
    expect(pregnancySelection({ ...yogaOnly, includes: [{ serviceId: 'prenatal-yoga', sessions: 8 }] }, { 'prenatal-yoga': 0 }).error).toBe('Choose at least one service.');
    const db = buildSeed('new');
    const r = confirmPackageBooking(db, { packageId: 'preg-m4', stage: { type: 'pregnancy', month: 4 }, picks: { nutrition: 9 } }, { now: NOW, method: 'UPI' });
    expect(r.error).toBe('Choose the sessions again.');
    expect(r.db).toBe(db); // nothing booked or paid
  });

  it('booking numbers run in one company-wide sequence from CW-BK-0001', async () => {
    const { confirmPackageBooking } = await import('../src/lib/bookings.js');
    const draft = { packageId: 'preg-m5', stage: { type: 'pregnancy', month: 5 } }, pay = { now: NOW, method: 'UPI' };
    const one = confirmPackageBooking(buildSeed('new'), draft, pay);
    const two = confirmPackageBooking(one.db, draft, pay);
    expect([one.booking.id, two.booking.id].join(',')).toBe('CW-BK-0001,CW-BK-0002');
    expect(two.db.bookingSeq).toBe(2);
    // The server passes the last number used by any family.
    expect(confirmPackageBooking({ ...buildSeed('new'), bookingSeq: 41 }, draft, pay).booking.id).toBe('CW-BK-0042');
    expect(confirmPackageBooking({ ...buildSeed('new'), bookingSeq: 9999 }, draft, pay).booking.id).toBe('CW-BK-10000'); // past 9999 it simply grows
    // An action that is not a booking gets no number (the server sets null).
    let refused = false;
    try { confirmPackageBooking({ ...buildSeed('new'), bookingSeq: null }, draft, pay); } catch { refused = true; }
    expect(refused).toBe(true);
  });

  it('extending care offers the same packages, and a nurse + expert extension gives its sessions, classes and rescue night', async () => {
    const { extensionPackages } = await import('../src/lib/catalog.js');
    const { sessionsToSchedule, classesToPlan, selfBookState } = await import('../src/lib/bookings.js');
    expect(extensionPackages(false).map((p) => p.id).join(',')).toBe('trial-3,care-15,care-30,care-45');
    expect(extensionPackages(true).map((p) => p.id).join(',')).toBe('care-15-expert,care-30-expert,care-45-expert'); // no 3-day trial
    const base = buildSeed('new');
    const nursing = (id, packageId, start, end, more = {}) => ({ id, type: 'nursing', customerId: base.customer.id, proId: 'CW-N-001', packageId, start, end,
      dates: [], shiftType: 'day', shiftStart: '09:00', shiftEnd: '17:00', status: 'confirmed', ...more });
    const root = nursing('CW-B-R', 'care-15-expert', '2026-12-07', '2026-12-23');
    const ext = nursing('CW-B-E', 'care-30-expert', '2026-12-24', '2027-01-30', { extendsBookingId: 'CW-B-R' });
    const db = { ...base, bookings: [...base.bookings, root, ext] };
    expect(sessionsToSchedule(db, NOW).map((i) => `${i.booking.id}:${i.serviceId}:${i.left}`).join(',')).toBe('CW-B-R:lactation:1,CW-B-E:lactation:1,CW-B-E:mental-wellness:1');
    expect(classesToPlan(db, NOW).map((i) => `${i.booking.id}:${i.left}`).join(',')).toBe('CW-B-R:4,CW-B-E:8');
    expect(selfBookState(db, root, NOW, 'rescue').total).toBe(1); // the extension's rescue night (the 15-day package has none)
    // A nurse-only extension adds no sessions.
    const plain = { ...base, bookings: [...base.bookings, root, { ...ext, packageId: 'care-30' }] };
    expect(sessionsToSchedule(plain, NOW).map((i) => i.booking.id).join(',')).toBe('CW-B-R');
    expect(selfBookState(plain, root, NOW, 'rescue').total).toBe(0);
  });

  it('customers schedule included consultations themselves (not yoga) and cannot double-book a time', async () => {
    const { confirmPackageBooking, schedulePackageSession, sessionsToSchedule } = await import('../src/lib/bookings.js');
    const base = buildSeed('new');
    const nurse = { id: 'CW-B-NX', type: 'nursing', customerId: base.customer.id, packageId: 'care-45-expert', start: '2026-12-07', end: '2027-01-30', dates: [], status: 'confirmed' };
    let db = confirmPackageBooking({ ...base, bookings: [...base.bookings, nurse] }, { packageId: 'preg-m5', stage: { type: 'pregnancy', month: 5 } }, { now: NOW, method: 'UPI' }).db;
    const pkgId = db.bookings.find((b) => b.type === 'package').id;
    const todo = sessionsToSchedule(db, NOW).map((i) => `${i.booking.id === 'CW-B-NX' ? 'nurse' : 'pkg'}:${i.serviceId}:${i.left}`);
    expect(todo.join(',')).toBe('nurse:lactation:1,nurse:mental-wellness:1,nurse:nutrition:1,pkg:nutrition:1,pkg:mental-wellness:1'); // group classes: first class chosen separately
    const by = { byCustomer: true };
    expect(schedulePackageSession(db, { bookingId: pkgId, serviceId: 'prenatal-yoga', proId: 'CW-E-004', date: '2026-12-08', start: '17:00' }, NOW, [], by).error).toContain('group classes');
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
    expect(inc('care-30-expert')).toBe('lactation:1,mental-wellness:1,postnatal-yoga:8');
    expect(inc('care-45-expert')).toBe('lactation:1,mental-wellness:1,nutrition:1,postnatal-yoga:12');
    expect(inc('care-15')).toBe('');
    // Nurse packages: 3, 15, 30 and 45 days; night care costs more.
    // Service days (Sundays off, added at the end) and the per-day / per-night prices.
    const only = nursingPackagesList(false);
    expect(only.map((p) => p.serviceDays).join(',')).toBe('3,15,30,45');
    expect(only.map((p) => `${packagePrice(p, 'day') / p.serviceDays}/${packagePrice(p, 'night') / p.serviceDays}`).join(',')).toBe('2500/3000,1900/2200,1700/2000,1700/2000');
    expect(serviceDates('2026-12-14', 15, [0]).at(-1)).toBe('2026-12-30'); // 15 working days from a Monday: 2 Sundays added
    expect(nursingPackagesList(true).map((p) => p.serviceDays).join(',')).toBe('15,30,45');
    expect(packagePrice(getNursingPackage('care-30'), 'night')).toBe(getNursingPackage('care-30').nightPrice);
  });

  it('yoga classes can be swapped once, before the first class, for one option', async () => {
    const { swapYoga, yogaSwapState, includedItems, sessionsToSchedule, nextSwapSession, schedulePackageSession } = await import('../src/lib/bookings.js');
    const base = buildSeed('new');
    const mk = (packageId) => ({ id: 'CW-B-NY', type: 'nursing', customerId: base.customer.id, packageId, start: '2026-12-07', end: '2027-01-09', dates: [], status: 'confirmed' });
    const items = (db) => includedItems(db.bookings.find((b) => b.id === 'CW-B-NY')).map((i) => `${i.serviceId}:${i.sessions}`).join(',');
    // 15 days: 4 classes -> 2 lactation sessions (lactation 1 + 2 = 3) or 1 extra night
    let db = { ...base, bookings: [...base.bookings, mk('care-15-expert')] };
    expect(yogaSwapState(db, db.bookings.at(-1), NOW).options.map((o) => o.label).join(' | ')).toBe('2 lactation sessions | 1 extra night');
    const bf = swapYoga(db, 'CW-B-NY', 'breastfeeding', NOW);
    expect(items(bf.db)).toBe('lactation:3');
    expect(sessionsToSchedule(bf.db, NOW).find((i) => i.serviceId === 'lactation').left).toBe(3);
    expect(swapYoga(bf.db, 'CW-B-NY', 'extra-night', NOW).error).toContain('already swapped');
    // 30 days: 8 classes -> 3 lactation sessions or 2 rescue nights (no online sessions added); a booked yoga class is cancelled.
    expect(yogaSwapState({ ...base, bookings: [...base.bookings, mk('care-30-expert')] }, mk('care-30-expert'), NOW).options.map((o) => o.label).join(' | ')).toBe('3 lactation sessions | 2 rescue nights');
    db = { ...base, bookings: [...base.bookings, mk('care-30-expert')],
      sessions: [...base.sessions, { id: 'Y1', bookingId: 'CW-B-NY', serviceId: 'postnatal-yoga', proId: 'CW-E-004', date: '2026-12-08', start: '08:00', end: '08:45', mode: 'online', status: 'confirmed' }] };
    const rn = swapYoga(db, 'CW-B-NY', 'rescue-nights', NOW);
    expect(items(rn.db)).toBe('lactation:1,mental-wellness:1');
    expect(rn.db.bookings.find((b) => b.id === 'CW-B-NY').yogaSwap.rescueNights).toBe(2);
    expect(rn.db.sessions.find((s) => s.id === 'Y1').status).toBe('cancelled');
    const py = swapYoga(db, 'CW-B-NY', 'breastfeeding', NOW);
    expect(items(py.db)).toBe('lactation:4,mental-wellness:1');
    // The lactation sessions are scheduled by the family, one after the other.
    const nb = (d, now = NOW) => nextSwapSession(d, d.bookings.find((b) => b.id === 'CW-B-NY'), now);
    expect(nb(py.db)).toBe('lactation');
    const lc = schedulePackageSession(py.db, { bookingId: 'CW-B-NY', serviceId: 'lactation', proId: 'CW-E-002', date: '2026-12-11', start: '11:30' }, NOW, [], { byCustomer: true });
    expect(lc.error).toBeUndefined();
    // One session of a service at a time: the second lactation session opens once the first is completed.
    expect(nb(lc.db)).toBe(null);
    expect(sessionsToSchedule(lc.db, NOW).some((i) => i.booking.id === 'CW-B-NY' && i.serviceId === 'lactation')).toBe(false);
    const again = { bookingId: 'CW-B-NY', serviceId: 'lactation', proId: 'CW-E-002', date: '2026-12-14', start: '11:30' };
    expect(schedulePackageSession(lc.db, again, NOW, [], { byCustomer: true }).error).toContain('after your session on');
    const after = { date: '2026-12-11', time: '13:00' };
    expect(sessionsToSchedule(lc.db, after).find((i) => i.booking.id === 'CW-B-NY' && i.serviceId === 'lactation').left).toBe(3);
    expect(schedulePackageSession(lc.db, again, after, [], { byCustomer: true }).error).toBeUndefined();
    expect(schedulePackageSession(lc.db, again, NOW, []).error).toBeUndefined(); // the care team is not limited
    // After a yoga class has taken place, no swap.
    const later = { date: '2026-12-08', time: '09:00' };
    expect(yogaSwapState(db, db.bookings.at(-1), later).canSwap).toBe(false);
    // 45 days: 12 classes -> 1 extra mental health session, 4 lactation sessions or 3 rescue nights
    db = { ...base, bookings: [...base.bookings, mk('care-45-expert')] };
    expect(yogaSwapState(db, db.bookings.at(-1), NOW).options.map((o) => o.label).join(' | ')).toBe('1 extra mental health session | 4 lactation sessions | 3 rescue nights');
    expect(items(swapYoga(db, 'CW-B-NY', 'mental-health', NOW).db)).toBe('lactation:1,mental-wellness:2,nutrition:1');
  });

  it('rescue nights: day families choose the nights and a free nurse, booked at once; night families call the care team', async () => {
    const { rescueState, freeNurses, bookRescueNights, swapYoga, careSummary, nurseLimitReached } = await import('../src/lib/bookings.js');
    const { serviceDates } = await import('../src/lib/nursing.js');
    const base = buildSeed('new');
    const dates = serviceDates('2026-12-07', 30, [0]);
    const mk = (packageId, shiftType = 'day') => ({ id: 'CW-B-RN', type: 'nursing', customerId: base.customer.id, proId: 'CW-N-001', packageId, status: 'confirmed',
      start: dates[0], end: dates.at(-1), dates, shiftType, shiftStart: shiftType === 'day' ? '09:00' : '21:00', shiftEnd: shiftType === 'day' ? '17:00' : '06:00', address: base.addresses[0] });
    const withPlan = (plan) => ({ ...base, bookings: [...base.bookings, plan],
      nurseShifts: [...base.nurseShifts, ...plan.dates.map((date) => ({ nurseId: plan.proId, date, start: plan.shiftStart, end: plan.shiftEnd, shiftType: plan.shiftType, customerId: plan.customerId, bookingId: plan.id }))] });
    // Included: 30 days 1, 45 days 2, 15 days none; a swap adds more.
    expect(rescueState(withPlan(mk('care-30-expert')), mk('care-30-expert'), NOW).total).toBe(1);
    expect(rescueState(withPlan(mk('care-45-expert')), mk('care-45-expert'), NOW).total).toBe(2);
    expect(rescueState(withPlan(mk('care-15-expert')), mk('care-15-expert'), NOW).total).toBe(0);
    const swapped = swapYoga(withPlan(mk('care-30-expert')), 'CW-B-RN', 'rescue-nights', NOW).db;
    const root = swapped.bookings.find((b) => b.id === 'CW-B-RN');
    expect(rescueState(swapped, root, NOW).left).toBe(3);
    expect(swapped.bookings.some((b) => b.extendsBookingId === 'CW-B-RN')).toBe(false); // nothing booked until the family chooses
    // Only nurses free on every chosen night are offered: not the day nurse (she needs her rest), not day-only nurses.
    const nights = ['2026-12-11', '2026-12-10'];
    const free = freeNurses(swapped, root, rescueState(swapped, root, NOW), nights, T0).map((n) => n.id);
    expect(free.includes('CW-N-001')).toBe(false);
    expect(free.includes('CW-N-003')).toBe(false);
    expect(free.includes('CW-N-002')).toBe(true);
    // The family chooses nights during its care, from tomorrow; no more than it has; a free nurse.
    expect(bookRescueNights(swapped, 'CW-B-RN', ['2026-12-03'], 'CW-N-002', NOW, T0).error).toContain('from tomorrow');
    expect(bookRescueNights(swapped, 'CW-B-RN', ['2027-05-01'], 'CW-N-002', NOW, T0).error).toContain('next 120 days');
    expect(rescueState(swapped, root, NOW).choices.includes('2027-03-01')).toBe(true); // any time, also after care ends
    expect(bookRescueNights(swapped, 'CW-B-RN', ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-14'], 'CW-N-002', NOW, T0).error).toContain('3 rescue nights left');
    expect(bookRescueNights(swapped, 'CW-B-RN', nights, 'CW-N-001', NOW, T0).error).toContain('no longer free');
    expect(bookRescueNights(swapped, 'CW-B-RN', nights, 'CW-N-003', NOW, T0).error).toContain('no longer free');
    const done = bookRescueNights(swapped, 'CW-B-RN', nights, 'CW-N-002', NOW, T0);
    expect(done.error).toBe(undefined);
    expect([done.booking.proId, done.booking.shiftType, done.booking.shiftStart, done.booking.dates.join(','), done.booking.amount]).toEqual(['CW-N-002', 'night', '21:00', '2026-12-10,2026-12-11', 0]);
    expect(done.db.nurseShifts.filter((s) => s.bookingId === done.booking.id).length).toBe(2);
    expect(done.db.sessions.filter((s) => s.bookingId === done.booking.id && s.mode === 'home').length).toBe(2);
    expect(done.db.notifications[0].title).toBe('Rescue nights booked');
    expect(rescueState(done.db, root, NOW).left).toBe(1);
    expect(careSummary(done.db, root, NOW).current.id).toBe('CW-B-RN'); // the day plan stays the current care
    expect(careSummary(done.db, root, NOW).remaining).toBe(careSummary(swapped, root, NOW).remaining); // rescue nights are not care days
    expect(bookRescueNights(done.db, 'CW-B-RN', ['2026-12-10'], 'CW-N-004', NOW, T0).error).toContain('already booked');
    // The booked nurse is no longer free those nights for anyone.
    expect(freeNurses(done.db, root, rescueState(done.db, root, NOW), ['2026-12-10'], T0).some((n) => n.id === 'CW-N-002')).toBe(false);
    // Night care: the family arranges its rescue nights with the care team.
    const night = withPlan(mk('care-30-expert', 'night'));
    expect(rescueState(night, mk('care-30-expert', 'night'), NOW).canBook).toBe(false);
    expect(bookRescueNights(night, 'CW-B-RN', ['2026-12-10'], 'CW-N-002', NOW, T0).error).toContain('contact our care team');
    // Any day from tomorrow (during or after care, Sundays too), but never a day the family already has a night nurse.
    const st0 = rescueState(swapped, root, NOW);
    expect(st0.choices[0]).toBe('2026-12-04');
    expect(st0.choices.includes('2026-12-13')).toBe(false); // Sunday: every nurse's weekly off
    const nightPlan = { id: 'CW-B-NP', type: 'nursing', customerId: base.customer.id, proId: 'CW-N-006', packageId: 'care-15', status: 'confirmed',
      start: '2026-12-14', end: '2026-12-16', dates: ['2026-12-14', '2026-12-15', '2026-12-16'], shiftType: 'night', shiftStart: '21:00', shiftEnd: '06:00', address: base.addresses[0] };
    const both = { ...swapped, bookings: [...swapped.bookings, nightPlan] };
    const st1 = rescueState(both, root, NOW);
    expect(['2026-12-14', '2026-12-15', '2026-12-16'].some((d) => st1.choices.includes(d))).toBe(false);
    expect(st1.choices.includes('2026-12-17')).toBe(true);
    expect(bookRescueNights(both, 'CW-B-RN', ['2026-12-15'], 'CW-N-004', NOW, T0).error).toContain('night nurse');
    // The two-nurse limit does not apply to rescue nights: two nurses already on 17 Dec, a third can still come that night.
    const twoNurses = { ...swapped, bookings: [...swapped.bookings, { ...nightPlan, id: 'CW-B-N2', shiftType: 'day', shiftStart: '09:00', shiftEnd: '17:00', dates: ['2026-12-17'], start: '2026-12-17', end: '2026-12-17' }] };
    expect(nurseLimitReached(twoNurses, 'CW-N-004', ['2026-12-17']) !== null).toBe(true);
    expect(freeNurses(twoNurses, root, rescueState(twoNurses, root, NOW), ['2026-12-17'], T0).some((n) => n.id === 'CW-N-004')).toBe(true);
    const third = bookRescueNights(twoNurses, 'CW-B-RN', ['2026-12-17'], 'CW-N-004', NOW, T0);
    expect(third.error).toBe(undefined);
    // ... and a rescue nurse does not count against the family's next booking either.
    expect(nurseLimitReached(third.db, 'CW-N-005', ['2026-12-18'])).toBe(null);
  });

  it('the extra night swap: the family chooses any date and a free nurse, for its own shift', async () => {
    const { swapYoga, careSummary, selfBookState, freeNurses, bookSelfShifts } = await import('../src/lib/bookings.js');
    const { serviceDates } = await import('../src/lib/nursing.js');
    const base = buildSeed('new');
    const dates = serviceDates('2026-12-07', 15, [0]); // ends Wed 23 Dec
    for (const [shiftType, shiftStart, shiftEnd] of [['night', '21:00', '06:00'], ['day', '09:00', '17:00']]) {
      const plan = { id: 'CW-B-NR', type: 'nursing', customerId: base.customer.id, proId: 'CW-N-001', packageId: 'care-15-expert', status: 'confirmed',
        start: dates[0], end: dates.at(-1), dates, shiftType, shiftStart, shiftEnd, address: base.addresses[0] };
      const shifts = dates.map((date) => ({ nurseId: 'CW-N-001', date, start: shiftStart, end: shiftEnd, shiftType, customerId: base.customer.id, bookingId: 'CW-B-NR' }));
      const db = { ...base, bookings: [...base.bookings, plan], nurseShifts: [...base.nurseShifts, ...shifts] };
      const out = swapYoga(db, 'CW-B-NR', 'extra-night', NOW, T0);
      expect(out.error).toBe(undefined);
      expect(out.db.bookings.some((b) => b.extendsBookingId === 'CW-B-NR')).toBe(false); // nothing booked until the family chooses
      expect(out.db.notifications[0].body).toContain('Choose the date and your nurse');
      const root = out.db.bookings.find((b) => b.id === 'CW-B-NR');
      const st = selfBookState(out.db, root, NOW, 'extra');
      expect([st.total, st.left, st.shiftType, st.shiftStart, st.canBook]).toEqual([1, 1, shiftType, shiftStart, true]);
      expect(st.choices.includes('2026-12-14')).toBe(false); // already has this shift that day
      expect(st.choices.includes('2026-12-13')).toBe(false); // Sunday: every nurse's weekly off
      expect(st.choices.includes('2027-03-15')).toBe(true); // or long after care
      expect(st.word).toBe(shiftType === 'night' ? 'extra night' : 'extra day');
      // Dates: not a day it already has this shift, within the next 120 days; one shift.
      expect(bookSelfShifts(out.db, 'CW-B-NR', 'extra', ['2026-12-23'], 'CW-N-004', NOW, T0).error).toContain(`already have a ${shiftType} nurse`);
      expect(bookSelfShifts(out.db, 'CW-B-NR', 'extra', ['2027-06-01'], 'CW-N-004', NOW, T0).error).toContain('next 120 days');
      expect(bookSelfShifts(out.db, 'CW-B-NR', 'extra', ['2026-12-28', '2026-12-29'], 'CW-N-004', NOW, T0).error).toContain('1 extra');
      // Only free nurses who work this shift; the family's own nurse is free after care, so she is offered too.
      const free = freeNurses(out.db, root, st, ['2026-12-28'], T0).map((n) => n.id);
      expect(free.includes('CW-N-001')).toBe(true);
      expect(free.includes('CW-N-003')).toBe(shiftType === 'day');
      const done = bookSelfShifts(out.db, 'CW-B-NR', 'extra', ['2026-12-28'], 'CW-N-004', NOW, T0);
      expect(done.error).toBe(undefined);
      expect([done.booking.dates.join(','), done.booking.proId, done.booking.shiftType, done.booking.shiftStart, done.booking.amount]).toEqual(['2026-12-28', 'CW-N-004', shiftType, shiftStart, 0]);
      expect(done.db.sessions.filter((s) => s.bookingId === done.booking.id && s.mode === 'home').length).toBe(1);
      expect(done.db.nurseShifts.filter((s) => s.bookingId === done.booking.id).length).toBe(1);
      expect(careSummary(done.db, root, NOW).end).toBe('2026-12-23'); // a one-off visit, not a care day
      expect(selfBookState(done.db, root, NOW, 'extra').left).toBe(0);
      expect(bookSelfShifts(done.db, 'CW-B-NR', 'extra', ['2026-12-30'], 'CW-N-002', NOW, T0).error).toContain('already booked');
    }
  });

  it('yoga: 4 classes on Tuesdays and Thursdays, 7:00-8:00 AM, from the first class, skipping days that clash', async () => {
    const { scheduleClasses: scheduleYogaClasses, classesToPlan: yogaToPlan, yogaDates } = await import('../src/lib/bookings.js');
    const base = buildSeed('new');
    const plan = { id: 'CW-B-NG', type: 'nursing', customerId: base.customer.id, proId: 'CW-N-001', packageId: 'care-15-expert', status: 'confirmed', start: '2026-12-07', end: '2026-12-23', dates: [] };
    // The family already has another online session at 7:30 AM on Thu 10 Dec.
    const other = { id: 'X1', bookingId: 'CW-B-X', customerId: base.customer.id, proId: 'CW-E-003', serviceId: 'mental-wellness', date: '2026-12-10', start: '07:30', end: '08:15', mode: 'online', status: 'confirmed' };
    const db = { ...base, bookings: [...base.bookings, plan], sessions: [...base.sessions, other] };
    expect(yogaToPlan(db, NOW).map((i) => `${i.booking.id}:${i.left}`).join(',')).toBe('CW-B-NG:4');
    expect(!!yogaDates(db, '2026-12-05', 4, NOW).error).toBe(true); // Saturday: no class
    expect(scheduleYogaClasses(db, { bookingId: 'CW-B-NG', date: '2026-12-12' }, NOW).error).toContain('Tuesdays and Thursdays, 7:00 AM');
    const out = scheduleYogaClasses(db, { bookingId: 'CW-B-NG', date: '2026-12-08' }, NOW);
    expect(out.error).toBe(undefined);
    // Tue 8, (Thu 10 clashes), Tue 15, Thu 17, Tue 22, all 7:00-8:00 AM. Postnatal yoga has one time only.
    expect(out.sessions.map((s) => `${s.date} ${s.start}-${s.end}`).join(',')).toBe('2026-12-08 07:00-08:00,2026-12-15 07:00-08:00,2026-12-17 07:00-08:00,2026-12-22 07:00-08:00');
    expect(scheduleYogaClasses(db, { bookingId: 'CW-B-NG', date: '2026-12-08', start: '08:00' }, NOW).error).toContain('choose the time again');
    expect(out.sessions.map((s) => `${s.seq}/${s.of}`).join(',')).toBe('1/4,2/4,3/4,4/4');
    expect(yogaToPlan(out.db, NOW).length).toBe(0);
    expect(scheduleYogaClasses(out.db, { bookingId: 'CW-B-NG', date: '2026-12-15' }, NOW).error).toContain('no classes');
  });
  it('class times set in the dashboard: prenatal yoga in a pregnancy package follows them from the first class, and single bookings start from the chosen class', async () => {
    const { setCustomServices, getService, groupClass } = await import('../src/lib/catalog.js');
    const { scheduleClasses: scheduleYogaClasses, classesToPlan: yogaToPlan, confirmConsultBooking } = await import('../src/lib/bookings.js');
    const base = buildSeed('new');
    const pkg = { id: 'CW-B-PY', type: 'package', customerId: base.customer.id, packageId: 'preg-m5', status: 'confirmed', validUntil: '2027-01-30', includes: [{ serviceId: 'prenatal-yoga', sessions: 3 }] };
    const db = { ...base, bookings: [...base.bookings, pkg] };
    expect(groupClass('prenatal-yoga').label).toBe('Monday to Friday, 8:00 AM – 9:00 AM or 6:30 PM – 7:30 PM');
    expect(groupClass('postnatal-yoga').label).toBe('Monday to Friday, 7:00 AM – 8:00 AM'); // the days follow the number of classes
    expect(groupClass('garbha-samskar').label).toBe('Thursdays, 11:00 AM – 12:00 PM or 7:00 PM – 8:00 PM'); // the default until the dashboard sets one
    expect(yogaToPlan(db, NOW).map((i) => `${i.serviceId}:${i.left}`).join(',')).toBe('prenatal-yoga:3');
    const name = (id) => ({ id, name: getService(id).name, short: getService(id).short, options: [], postpartum: [] });
    try {
      setCustomServices([{ ...name('prenatal-yoga'), group: { days: [1, 3], start: '18:00', end: '19:00' } }, { ...name('garbha-samskar'), group: { days: [4], start: '10:00', end: '10:45' } }]);
      expect(yogaToPlan(db, NOW).map((i) => `${i.serviceId}:${i.left}`).join(',')).toBe('prenatal-yoga:3');
      const out = scheduleYogaClasses(db, { bookingId: 'CW-B-PY', date: '2026-12-09' }, NOW); // Wednesday
      expect(out.error).toBe(undefined);
      // 3 classes (no days of their own for that number): Monday to Friday, whatever days the dashboard set.
      expect(out.sessions.map((s) => `${s.date} ${s.start}-${s.end} ${s.serviceId}`).join(',')).toBe('2026-12-09 18:00-19:00 prenatal-yoga,2026-12-10 18:00-19:00 prenatal-yoga,2026-12-11 18:00-19:00 prenatal-yoga');
      // Garbha Samskar single booking: 4 classes from the chosen Thursday, at the new time.
      const g = confirmConsultBooking(base, { serviceId: 'garbha-samskar', proId: 'CW-E-007', optionId: 'gs-4', date: '2026-12-17', time: '10:00', sessions: [] }, { now: NOW, method: 'UPI' });
      expect(g.error).toBe(undefined);
      expect(g.db.sessions.filter((s) => s.bookingId === g.booking.id).map((s) => `${s.date} ${s.start}`).join(',')).toBe('2026-12-17 10:00,2026-12-24 10:00,2026-12-31 10:00,2027-01-07 10:00');
    } finally { setCustomServices([]); }
    expect(groupClass('prenatal-yoga').days).toEqual([1, 2, 3, 4, 5]);
    expect(groupClass('garbha-samskar').start).toBe('11:00');
  });
  it('prenatal yoga runs at 8-9 AM and 6:30-7:30 PM, Garbha Samskar at 11 AM-12 PM and 7-8 PM: every class is at the time of the first; postnatal yoga has one time', async () => {
    const { groupClass, classTimes } = await import('../src/lib/catalog.js');
    const { scheduleClasses: scheduleYogaClasses, confirmConsultBooking } = await import('../src/lib/bookings.js');
    expect(classTimes(groupClass('prenatal-yoga')).map((t) => `${t.start}-${t.end}`)).toEqual(['08:00-09:00', '18:30-19:30']);
    expect(classTimes(groupClass('postnatal-yoga')).map((t) => `${t.start}-${t.end}`)).toEqual(['07:00-08:00']);
    expect(classTimes(groupClass('garbha-samskar')).map((t) => `${t.start}-${t.end}`)).toEqual(['11:00-12:00', '19:00-20:00']);
    const base = buildSeed('new');
    const pkg = { id: 'CW-B-PY', type: 'package', customerId: base.customer.id, packageId: 'preg-m4', status: 'confirmed', validUntil: '2027-01-30',
      includes: [{ serviceId: 'garbha-samskar', sessions: 2 }, { serviceId: 'prenatal-yoga', sessions: 3 }] };
    const db = { ...base, bookings: [...base.bookings, pkg] };
    const at = (r) => r.sessions.map((s) => `${s.date} ${s.start}-${s.end}`).join(',');
    const eve = scheduleYogaClasses(db, { bookingId: 'CW-B-PY', serviceId: 'prenatal-yoga', date: '2026-12-09', start: '18:30' }, NOW);
    expect(at(eve)).toBe('2026-12-09 18:30-19:30,2026-12-10 18:30-19:30,2026-12-11 18:30-19:30');
    const morning = scheduleYogaClasses(db, { bookingId: 'CW-B-PY', serviceId: 'prenatal-yoga', date: '2026-12-09', start: '08:00' }, NOW);
    expect(at(morning)).toBe('2026-12-09 08:00-09:00,2026-12-10 08:00-09:00,2026-12-11 08:00-09:00');
    expect(scheduleYogaClasses(db, { bookingId: 'CW-B-PY', serviceId: 'prenatal-yoga', date: '2026-12-09', start: '07:00' }, NOW).error).toContain('choose the time again');
    // Garbha Samskar in the same package: its own two times, never the yoga times.
    const g = scheduleYogaClasses(db, { bookingId: 'CW-B-PY', serviceId: 'garbha-samskar', date: '2026-12-17', start: '19:00' }, NOW);
    expect(g.sessions.map((s) => `${s.date} ${s.start}-${s.end}`).join(',')).toBe('2026-12-17 19:00-20:00,2026-12-24 19:00-20:00');
    expect(scheduleYogaClasses(db, { bookingId: 'CW-B-PY', serviceId: 'garbha-samskar', date: '2026-12-17', start: '18:30' }, NOW).error).toContain('choose the time again');
    // A single booking (8 prenatal yoga classes) at the evening time, on Tuesdays and Thursdays; an unknown time is refused.
    const one = confirmConsultBooking(base, { serviceId: 'prenatal-yoga', proId: 'CW-E-004', optionId: 'pyoga-8', date: '2026-12-10', time: '18:30', sessions: [] }, { now: NOW, method: 'UPI' });
    expect(one.error).toBe(undefined);
    const oneSessions = one.db.sessions.filter((s) => s.bookingId === one.booking.id);
    expect(oneSessions.every((s) => s.start === '18:30' && s.end === '19:30')).toBe(true);
    expect(oneSessions.map((s) => s.date).join(',')).toBe('2026-12-10,2026-12-15,2026-12-17,2026-12-22,2026-12-24,2026-12-29,2026-12-31,2027-01-05');
    // 12 classes: Mondays, Wednesdays and Fridays; 20 classes: Monday to Friday.
    const days = (optionId, date) => {
      const r = confirmConsultBooking(base, { serviceId: 'prenatal-yoga', proId: 'CW-E-004', optionId, date, time: '08:00', sessions: [] }, { now: NOW, method: 'UPI' });
      return r.db.sessions.filter((s) => s.bookingId === r.booking.id).map((s) => new Date(`${s.date}T00:00:00Z`).getUTCDay());
    };
    expect([...new Set(days('pyoga-12', '2026-12-14'))].sort().join()).toBe('1,3,5');
    expect([...new Set(days('pyoga-20', '2026-12-14'))].sort().join()).toBe('1,2,3,4,5');
    expect(confirmConsultBooking(base, { serviceId: 'prenatal-yoga', proId: 'CW-E-004', optionId: 'pyoga-8', date: '2026-12-09', time: '12:00', sessions: [] }, { now: NOW, method: 'UPI' }).error).toContain('class time');
  });
  it('prenatal yoga: all classes within 35, 40 or 45 days; a missed class gets one extra class only inside that time', async () => {
    const { makeupClass, undoMakeupClass } = await import('../src/lib/bookings.js');
    const base = buildSeed('new');
    const book = (optionId, date) => confirmConsultBooking(base, { serviceId: 'prenatal-yoga', proId: 'CW-E-004', optionId, date, time: '18:30', sessions: [] }, { now: NOW, method: 'UPI' });
    // The first class is day 1: 8 classes from Thu 10 Dec are valid until 13 Jan (35 days); 12 and 20 from 14 Dec: 40 and 45 days.
    const one = book('pyoga-8', '2026-12-10');
    expect(one.booking.validUntil).toBe('2027-01-13');
    expect(book('pyoga-12', '2026-12-14').booking.validUntil).toBe('2027-01-22');
    expect(book('pyoga-20', '2026-12-14').booking.validUntil).toBe('2027-01-27');
    // Classes: 10, 15, 17, 22, 24, 29, 31 Dec and 5 Jan. Missed on 15 Dec: an extra class on the next class day after
    // the last one, Thu 7 Jan, at the same time.
    const ses = one.db.sessions.filter((s) => s.bookingId === one.booking.id);
    const later = { date: '2026-12-23', time: '09:00' };
    const m = makeupClass(one.db, ses[1].id, later);
    expect(`${m.session.date} ${m.session.start}-${m.session.end}`).toBe('2027-01-07 18:30-19:30');
    expect(m.session.makeupFor).toBe(ses[1].id);
    expect(m.db.sessions.find((s) => s.id === ses[1].id).makeup).toBe(m.session.id);
    expect(m.db.notifications[0].title).toBe('Extra class booked');
    // Her link: the one the others in that class have (from the server); else a link the expert gave the class for good;
    // a link made for the missed day's meeting (xdLink) is the placeholder, so the experts dashboard adds that day's.
    const linked = (patch, link) => makeupClass({ ...one.db, sessions: one.db.sessions.map((s) => (s.id === ses[1].id ? { ...s, ...patch } : s)) }, ses[1].id, later, null, null, link).session;
    expect(linked({ meetUrl: 'https://zoom.us/j/111', xdLink: true }).meetUrl).toBe('https://meet.google.com/');
    expect(linked({ meetUrl: 'https://zoom.us/j/111', xdLink: true }).xdLink).toBe(undefined);
    expect(linked({ meetUrl: 'https://zoom.us/j/222' }).meetUrl).toBe('https://zoom.us/j/222');
    const shared = linked({ meetUrl: 'https://zoom.us/j/111', xdLink: true }, { meetUrl: 'https://zoom.us/j/333', xdLink: true });
    expect(`${shared.meetUrl} ${shared.xdLink}`).toBe('https://zoom.us/j/333 true');
    expect(makeupClass(m.db, ses[1].id, later).skip).toBe(true); // once per missed class
    // Missed on 17 Dec too: Tue 12 Jan, still inside. Missed on 22 Dec: no class day left by 13 Jan, so no extra class.
    const m2 = makeupClass(m.db, ses[2].id, later);
    expect(m2.session.date).toBe('2027-01-12');
    const m3 = makeupClass(m2.db, ses[3].id, later);
    expect(m3.none).toBe(true);
    expect(m3.db.sessions.filter((s) => s.bookingId === one.booking.id && s.status !== 'cancelled').length).toBe(10);
    expect(m3.db.sessions.find((s) => s.id === ses[3].id).makeup).toBe('none');
    expect(m3.db.notifications[0].body).toContain('cannot add an extra class');
    // The expert changed 15 Dec to present: that extra class is cancelled, as it has not started.
    const u = undoMakeupClass(m3.db, ses[1].id, later);
    expect(u.db.sessions.find((s) => s.id === m.session.id).status).toBe('cancelled');
    expect(u.db.sessions.find((s) => s.id === ses[1].id).makeup).toBe(undefined);
    expect(undoMakeupClass(u.db, ses[1].id, later).skip).toBe(true);
    // Other services keep no such limit.
    const gs = { ...ses[4], id: 'GS-1', serviceId: 'garbha-samskar', makeup: undefined };
    expect(makeupClass({ ...one.db, sessions: [...one.db.sessions, gs] }, 'GS-1', later).skip).toBe(true);
  });
  it('a family moves one yoga class to another class day: same time, inside her valid days, with that day\'s class link', async () => {
    const { rescheduleSession, classMoveDays } = await import('../src/lib/bookings.js');
    const base = buildSeed('new');
    // 8 classes on Tuesdays and Thursdays at 6:30 PM from Thu 10 Dec: 10, 15, 17, 22, 24, 29, 31 Dec and 5 Jan; done by 13 Jan.
    const one = confirmConsultBooking(base, { serviceId: 'prenatal-yoga', proId: 'CW-E-004', optionId: 'pyoga-8', date: '2026-12-10', time: '18:30', sessions: [] }, { now: NOW, method: 'UPI' });
    const ses = one.db.sessions.filter((s) => s.bookingId === one.booking.id);
    const later = { date: '2026-12-23', time: '09:00' };
    // From 24 Dec: only the class days she has no class on, up to 13 Jan.
    const m = classMoveDays(one.db, ses[4], later);
    expect(m.dates).toEqual(['2027-01-07', '2027-01-12']);
    expect(`${m.start} ${m.limit}`).toBe('18:30 2027-01-13');
    expect(rescheduleSession(one.db, ses[4].id, '2026-12-29', '18:30', later).error).toContain('Choose one of the class days');
    expect(rescheduleSession(one.db, ses[4].id, '2027-01-07', '08:00', later).error).toContain('Choose one of the class days');
    const out = rescheduleSession(one.db, ses[4].id, '2027-01-07', '18:30', later);
    expect(`${out.session.date} ${out.session.start}-${out.session.end} ${out.session.rescheduledFrom.date} ${out.session.rescheduleCount}`).toBe('2027-01-07 18:30-19:30 2026-12-24 1');
    expect(out.db.notifications[0].title).toBe('Class moved');
    // Her link: the one the others in that day's class have; a link made for the old day's meeting becomes the placeholder.
    const withLink = (patch, link) => rescheduleSession({ ...one.db, sessions: one.db.sessions.map((s) => (s.id === ses[4].id ? { ...s, ...patch } : s)) }, ses[4].id, '2027-01-07', '18:30', later, null, { link }).session;
    expect(`${withLink({ meetUrl: 'https://zoom.us/j/1', xdLink: true }).meetUrl} ${withLink({ meetUrl: 'https://zoom.us/j/1', xdLink: true }).xdLink}`).toBe('https://meet.google.com/ undefined');
    expect(withLink({ meetUrl: 'https://zoom.us/j/1', xdLink: true }, { meetUrl: 'https://zoom.us/j/9', xdLink: true }).meetUrl).toBe('https://zoom.us/j/9');
    // Moving the first class later never stretches her 35 days: they still count from 10 Dec.
    const early = { date: '2026-12-09', time: '09:00' };
    const first = rescheduleSession(one.db, ses[0].id, '2027-01-12', '18:30', early);
    expect(first.error).toBe(undefined);
    expect(classMoveDays(first.db, ses[1], early).limit).toBe('2027-01-13');
    // Not within an hour of the class.
    expect(rescheduleSession(one.db, ses[4].id, '2027-01-07', '18:30', { date: '2026-12-24', time: '18:00' }).error).toContain('no longer be rescheduled');
  });
  it('experts on Cal.com: a family with a 10 AM session cannot book or move another expert to 10 AM', async () => {
    const { confirmConsultBooking, rescheduleSession } = await import('../src/lib/bookings.js');
    const { calTimes } = await import('../src/lib/slots.js');
    const base = buildSeed('new');
    const mine = { id: 'X10', bookingId: 'CW-B-X', customerId: base.customer.id, proId: 'CW-E-002', serviceId: 'lactation', title: 'Lactation', date: '2026-12-21', start: '10:00', end: '10:45', mode: 'online', status: 'confirmed' };
    const db = { ...base, sessions: [...base.sessions, mine] };
    // The slot buttons: 10:00 and 10:30 overlap her session, 11:00 is free.
    const cal = { status: 'ready', slots: { '2026-12-21': ['10:00', '10:30', '11:00'] } };
    expect(calTimes(cal, '2026-12-21', 45, db.sessions).map((t) => `${t.time}:${t.available}`).join()).toBe('10:00:false,10:30:false,11:00:true');
    // The server's rule: booking nutrition with another expert at 10:00 is refused, 11:00 is fine.
    const at = (time) => confirmConsultBooking(db, { serviceId: 'nutrition', proId: 'CW-E-006', optionId: consultOptions('nutrition').find((o) => o.sessions === 1).id, date: '2026-12-21', time, sessions: [],
      cal: { uid: 'pending', date: '2026-12-21', start: time, end: time } }, { now: NOW, method: 'UPI' });
    expect(at('10:00').error).toContain('another session');
    expect(at('11:00').error).toBe(undefined);
    // Moving a Cal.com session onto her 10 AM session is refused too.
    const other = { ...mine, id: 'X11', proId: 'CW-E-006', serviceId: 'nutrition', date: '2026-12-22', start: '11:00', end: '11:45', calUid: 'c1' };
    const moved = rescheduleSession({ ...db, sessions: [...db.sessions, other] }, 'X11', '2026-12-21', '10:00', NOW, { uid: 'c1', end: '10:45' });
    expect(moved.error).toContain('another session');
  });
  it('a pregnancy package stays valid until its last class, so 2 classes a week never run past it', async () => {
    const { scheduleClasses: scheduleYogaClasses } = await import('../src/lib/bookings.js');
    const base = buildSeed('new');
    const pkg = { id: 'CW-B-PV', type: 'package', customerId: base.customer.id, packageId: 'preg-m4', status: 'confirmed', validUntil: '2026-12-31', includes: [{ serviceId: 'prenatal-yoga', sessions: 8 }] };
    const out = scheduleYogaClasses({ ...base, bookings: [...base.bookings, pkg] }, { bookingId: 'CW-B-PV', serviceId: 'prenatal-yoga', date: '2026-12-22' }, NOW);
    expect(out.error).toBe(undefined);
    expect(out.sessions.at(-1).date).toBe('2027-01-14'); // 8 classes: Tuesdays and Thursdays from Tue 22 Dec
    expect(out.db.bookings.find((b) => b.id === 'CW-B-PV').validUntil).toBe('2027-01-14');
  });
  it('a yoga teacher on Cal.com: only class days Cal.com offers at the class time, and each class keeps its own Cal.com seat', async () => {
    const { scheduleClasses: scheduleYogaClasses, confirmConsultBooking } = await import('../src/lib/bookings.js');
    const base = buildSeed('new');
    const pkg = { id: 'CW-B-PY', type: 'package', customerId: base.customer.id, packageId: 'preg-m5', status: 'confirmed', validUntil: '2027-01-30', includes: [{ serviceId: 'prenatal-yoga', sessions: 3 }] };
    const db = { ...base, bookings: [...base.bookings, pkg] };
    // Cal.com: Wed 9 open at 6:30 PM, Mon 14 full (not offered), Wed 16 and Mon 21 open; 8 AM only on Wed 9.
    const calOpen = { '2026-12-09': ['08:00', '18:30'], '2026-12-16': ['18:30'], '2026-12-21': ['18:30'] };
    const plan = scheduleYogaClasses(db, { bookingId: 'CW-B-PY', serviceId: 'prenatal-yoga', date: '2026-12-09', start: '18:30', calOpen }, NOW);
    expect(plan.sessions.map((s) => s.date).join(',')).toBe('2026-12-09,2026-12-16,2026-12-21');
    expect(scheduleYogaClasses(db, { bookingId: 'CW-B-PY', serviceId: 'prenatal-yoga', date: '2026-12-14', start: '18:30', calOpen }, NOW).error).toContain('class');
    expect(scheduleYogaClasses(db, { bookingId: 'CW-B-PY', serviceId: 'prenatal-yoga', date: '2026-12-09', start: '08:00', calOpen }, NOW).error).toContain('class'); // not enough 8 AM classes
    const classCals = plan.sessions.map((s, i) => ({ date: s.date, uid: 'class-' + s.date, seatUid: 'seat-' + i, location: 'https://meet.google.com/abc-defg-hij' }));
    const out = scheduleYogaClasses(db, { bookingId: 'CW-B-PY', serviceId: 'prenatal-yoga', date: '2026-12-09', start: '18:30', calOpen, classCals }, NOW);
    expect(out.sessions.map((s) => `${s.calUid}/${s.calSeatUid}`).join(',')).toBe('class-2026-12-09/seat-0,class-2026-12-16/seat-1,class-2026-12-21/seat-2');
    expect(out.sessions.every((s) => s.meetUrl === 'https://meet.google.com/abc-defg-hij')).toBe(true);
    // A single booking of 8 postnatal yoga classes: Tuesdays and Thursdays, skipping a day Cal.com does not offer (Thu 10).
    const eight = ['2026-12-08', '2026-12-15', '2026-12-17', '2026-12-22', '2026-12-24', '2026-12-29', '2026-12-31', '2027-01-05'];
    const open2 = Object.fromEntries(eight.map((d) => [d, ['07:00']]));
    const one = confirmConsultBooking(base, { serviceId: 'postnatal-yoga', proId: 'CW-E-004', optionId: 'nyoga-8', date: '2026-12-08', time: '07:00', sessions: [], calOpen: open2 }, { now: NOW, method: 'UPI' });
    expect(one.error).toBe(undefined);
    expect(one.db.sessions.filter((s) => s.bookingId === one.booking.id).map((s) => s.date).join(',')).toBe(eight.join(','));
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

describe('Packages changed in the admin dashboard', () => {
  it('edits a price, adds packages, changes session prices, and resets to the built-in ones', async () => {
    const { setPackageEdits, pregnancyPackages, pregnancySelection, getPregnancyPackage } = await import('../src/lib/catalog.js');
    const day = packagePrice(getNursingPackage('care-15'), 'day');
    const nut = packageData.pregnancyPrices.nutrition.each;
    setPackageEdits([
      { id: 'care-15', kind: 'nursing', data: { price: 30000, nightPrice: null, badge: 'New' } },
      { id: 'care-60', kind: 'nursing', data: { name: '60-Day Care', price: 96000, serviceDays: 60, shiftTypes: ['day', 'night'], weeklyOff: [0], enabled: true } },
      { id: 'preg-m2', kind: 'pregnancy', data: { name: 'Month 2 Care', months: [2, 2], validityDays: 30, enabled: true, includes: [{ serviceId: 'nutrition', sessions: 2 }] } },
      { id: 'pregnancy-prices', kind: 'pregnancy-prices', data: { nutrition: { each: 4000 } } },
    ]);
    expect(packagePrice(getNursingPackage('care-15'), 'day')).toBe(30000);
    expect(packagePrice(getNursingPackage('care-15'), 'night')).toBe(30000); // no night price: same as day
    expect(getNursingPackage('care-15').serviceDays).toBe(15); // only the changed fields change
    expect(nursingPackagesList(false).some((p) => p.id === 'care-60')).toBe(true);
    expect(pregnancyPackages(2).map((p) => p.id)).toContain('preg-m2');
    expect(pregnancySelection(getPregnancyPackage('preg-m2'), {}).amount).toBe(8000);
    setPackageEdits([]);
    expect(packagePrice(getNursingPackage('care-15'), 'day')).toBe(day);
    expect(getNursingPackage('care-60')).toBe(undefined);
    expect(packageData.pregnancyPrices.nutrition.each).toBe(nut);
  });
  it('a night-only package is never sold for day shifts, and every list is shortest first', async () => {
    const { setPackageEdits } = await import('../src/lib/catalog.js');
    const { nursingDatesError } = await import('../src/lib/bookings.js');
    setPackageEdits([{ id: 'care-7-days', kind: 'nursing', data: { name: '7 Days', price: 14000, nightPrice: 14000, serviceDays: 7, shiftTypes: ['night'], weeklyOff: [0], enabled: true } }]);
    const pkg = getNursingPackage('care-7-days');
    const now = { date: '2026-12-15', time: '10:00' };
    expect(nursingDatesError(pkg, { shiftType: 'day', shiftId: 'd-0900', start: '2026-12-20', end: '2026-12-27' }, now)).toContain('not offered for day shifts');
    const days = nursingPackagesList(false).map((p) => p.serviceDays);
    expect(days).toEqual([...days].sort((a, b) => a - b));
    expect(nursingPackagesList(false).findIndex((p) => p.id === 'care-7-days')).toBe(days.indexOf(7));
    setPackageEdits([]);
  });
  it('a package can let families swap other sessions than yoga (here its lactation sessions)', async () => {
    const { setPackageEdits } = await import('../src/lib/catalog.js');
    const { swapYoga, yogaSwapState, includedItems, classesToPlan } = await import('../src/lib/bookings.js');
    setPackageEdits([{ id: 'care-20-x', kind: 'nursing', data: { name: '20-Day Care + Expert', price: 40000, serviceDays: 20, shiftTypes: ['day', 'night'], weeklyOff: [0], enabled: true,
      withExpert: true, includes: ['2 online lactation sessions', '4 postnatal yoga classes'], swapFrom: 'lactation',
      yogaSwap: [{ id: 'nutrition', label: '2 nutrition sessions', add: [{ serviceId: 'nutrition', sessions: 2, label: 'nutrition' }] }, { id: 'rescue-nights', label: '1 rescue night', rescueNights: 1 }] } }]);
    const base = buildSeed('new');
    const b = { id: 'CW-B-SW', type: 'nursing', customerId: base.customer.id, packageId: 'care-20-x', start: '2026-12-07', end: '2027-01-09', dates: [], status: 'confirmed' };
    const db = { ...base, bookings: [...base.bookings, b],
      sessions: [...base.sessions, { id: 'L1', bookingId: 'CW-B-SW', serviceId: 'lactation', proId: 'CW-E-001', date: '2026-12-20', start: '10:00', end: '10:45', mode: 'online', status: 'confirmed' }] };
    const st = yogaSwapState(db, b, NOW);
    expect([st.what, st.classes, st.isClass, st.canSwap].join('|')).toBe('lactation sessions|2|false|true');
    const out = swapYoga(db, 'CW-B-SW', 'nutrition', NOW);
    expect(includedItems(out.db.bookings.find((x) => x.id === 'CW-B-SW')).map((i) => `${i.serviceId}:${i.sessions}`).join(',')).toBe('postnatal-yoga:4,nutrition:2');
    expect(out.db.sessions.find((s) => s.id === 'L1').status).toBe('cancelled'); // the booked lactation session
    expect(classesToPlan(out.db, NOW).some((i) => i.booking.id === 'CW-B-SW' && i.serviceId === 'postnatal-yoga')).toBe(true); // yoga stays
    expect(swapYoga(out.db, 'CW-B-SW', 'rescue-nights', NOW).error).toContain('already swapped');
    setPackageEdits([]);
  });
});

describe('A pack of sessions with an expert on Cal.com', () => {
  it('books the first session now and the rest one at a time, always with the same expert', async () => {
    const { confirmConsultBooking, sessionsToSchedule, schedulePackageSession } = await import('../src/lib/bookings.js');
    const db = buildSeed('new');
    const pack = consultOptions('nutrition').find((o) => o.sessions === 2);
    const cal = { uid: 'c-first', date: '2026-12-21', start: '11:00', end: '11:30', location: 'https://meet.google.com/abc-defg-hij' };
    const out = confirmConsultBooking(db, { serviceId: 'nutrition', proId: 'CW-E-006', optionId: pack.id, date: '2026-12-21', time: '11:00', sessions: [], cal }, { now: NOW, method: 'UPI' });
    expect(out.error).toBe(undefined);
    expect(out.booking.oneByOne).toBe(true);
    expect(out.booking.amount).toBe(pack.price); // the whole pack is paid
    const mine = out.db.sessions.filter((s) => s.bookingId === out.booking.id);
    expect(mine.length).toBe(1); // only the first session now
    expect(mine[0].of).toBe(2);
    // The next one opens after the first session is over.
    expect(sessionsToSchedule(out.db, NOW).length).toBe(0);
    const later = { date: '2026-12-22', time: '09:00' };
    const next = sessionsToSchedule(out.db, later);
    expect(next.length).toBe(1);
    expect(next[0].left).toBe(1);
    // With another expert: refused (the pack was bought with this expert's price).
    const other = schedulePackageSession(out.db, { bookingId: out.booking.id, serviceId: 'nutrition', proId: 'CW-E-999', date: '2026-12-28', start: '11:00' }, later, [], { byCustomer: true, cal: { uid: 'pending', end: '11:00' } });
    expect(other.error).toContain('These sessions are with');
    const second = schedulePackageSession(out.db, { bookingId: out.booking.id, serviceId: 'nutrition', proId: 'CW-E-006', date: '2026-12-28', start: '11:00' }, later, [], { byCustomer: true, cal: { uid: 'c2', end: '11:30' } });
    expect(second.error).toBe(undefined);
    expect(second.session.seq).toBe(2);
    expect(sessionsToSchedule(second.db, { date: '2026-12-29', time: '09:00' }).length).toBe(0); // all booked
  });
});

describe('free on the first day, away on some later days: book with a backup nurse on those days', () => {
  const nursing = { packageId: 'trial-3', start: '2026-12-21', end: '2026-12-23', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' };
  // Every nurse on leave on the 22nd: no one is free on all three days.
  const allAway = () => { const db = buildSeed(); return { ...db, nurseLeaves: [...db.nurseLeaves, ...nurses.map((n) => ({ nurseId: n.id, from: '2026-12-22', to: '2026-12-22', reason: 'Leave' }))] }; };
  it('lists nurses free except their leave days, and books one', () => {
    const db = allAway();
    const found = search(db, '2026-12-21', '2026-12-23');
    expect(found.available.length).toBe(0);
    expect(found.partial.length > 0).toBe(true);
    const x = found.partial.find((p) => p.nurse.id === 'CW-N-001');
    expect(x.backupDates.join()).toBe('2026-12-22');
    const req = nursingRequest(db, nursing);
    const res = reserveNurse(db, 'CW-N-001', req, T0);
    expect(res.error).toBeUndefined();
    const out = confirmNursingBooking(res.db, { nursing, nurseId: 'CW-N-001', reservationId: res.reservation.id }, { now: NOW, nowMs: T0 + 1000, method: 'UPI' });
    expect(out.error).toBeUndefined();
    // Her leave day is booked to her, so the dashboard shows it as needing a backup nurse.
    const mine = out.db.nurseShifts.filter((s) => s.nurseId === 'CW-N-001' && s.date >= '2026-12-21' && s.date <= '2026-12-23');
    expect(mine.map((s) => s.date).join()).toBe('2026-12-21,2026-12-22,2026-12-23');
  });
  it('is offered even while another nurse is free on every day', () => {
    const base = allAway();
    const db = { ...base, nurseLeaves: base.nurseLeaves.filter((l) => !(l.nurseId === 'CW-N-002' && l.from === '2026-12-22')) };
    expect(search(db, '2026-12-21', '2026-12-23').available.some((a) => a.nurse.id === 'CW-N-002')).toBe(true);
    expect(reserveNurse(db, 'CW-N-001', nursingRequest(db, nursing), T0).error).toBeUndefined();
  });
  it('not free on the first day: only when she is free next, no booking', () => {
    const base = buildSeed();
    const db = { ...base, nurseLeaves: [...base.nurseLeaves, { nurseId: 'CW-N-001', from: '2026-12-21', to: '2026-12-21', reason: 'Leave' }] };
    const found = search(db, '2026-12-21', '2026-12-23');
    expect(found.partial.some((p) => p.nurse.id === 'CW-N-001')).toBe(false);
    expect(found.unavailable.find((p) => p.nurse.id === 'CW-N-001').next.start > '2026-12-21').toBe(true);
    expect(reserveNurse(db, 'CW-N-001', nursingRequest(db, nursing), T0).error).toContain('no longer available');
  });
});
