import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { buildSeed } from './fixtures.js';
import { fmtDate } from '../src/lib/dates.js';
import { eligibleServices, isEnquiryOnly, nurses, getNursingPackage, getPerson, packagePrice, nursingPackages as nursingPackagesList } from '../src/lib/catalog.js';
import { serviceDates, searchNurses, validateRange, nextAvailableStart, calendarStatus, dateConflict } from '../src/lib/nursing.js';
import {
  nursingRequest, nurseCtx, reserveNurse, confirmNursingBooking, confirmConsultBooking, expertCtx, displayStatus, releaseReservation, canReschedule, rescheduleSession,
  nursingPlans, careSummary, extensionStart, requestReplacement, pendingReplacement,
} from '../src/lib/bookings.js';
import { daySlots, proposeProgramme, nextAvailableSlot } from '../src/lib/slots.js';
import { getConsultOption } from '../src/lib/catalog.js';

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
  it('baby in hospital: nursing is enquiry only, no infant massage', () => {
    const st = { type: 'postpartum', age: 'hospital' };
    expect(isEnquiryOnly('newborn-nursing', st)).toBe(true);
    expect(has(st, 'infant-massage')).toBe(false);
  });
});

describe('nursing packages', () => {
  it('trial end date skips Sundays', () => {
    expect(serviceDates('2026-12-07', 3)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09']);
    expect(serviceDates('2026-12-11', 3)).toEqual(['2026-12-11', '2026-12-12', '2026-12-14']);
    const monthly = serviceDates('2026-12-07', 26);
    expect(monthly.at(-1)).toBe('2027-01-05');
  });
  it('validates edited range', () => {
    const pkg = getNursingPackage('trial-3');
    expect(validateRange(pkg, '2026-12-07', '2026-12-09', NOW.date)).toBeNull();
    expect(validateRange(pkg, '2026-12-07', '2026-12-10', NOW.date)).toMatch(/exactly 3/);
    expect(validateRange(pkg, '2026-12-13', '2026-12-15', NOW.date)).toMatch(/Sunday/);
    expect(validateRange(pkg, '2026-12-02', '2026-12-04', NOW.date)).toMatch(/tomorrow/);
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
    expect(calendarStatus(getPerson('CW-N-001'), '2026-12-08', nurseCtx(db, T0), NOW.date)).toBe('reserved');
    const out = confirmNursingBooking(db, { nursing, nurseId: 'CW-N-001', reservationId: res.reservation.id }, { now: NOW, nowMs: T0 + 1000, method: 'UPI' });
    expect(out.error).toBeUndefined();
    db = out.db;
    expect(ids(search(db, '2026-12-07', '2026-12-09').unavailable)).toContain('Priya');
    expect(ids(search(db, '2026-12-10', '2026-12-12').available)).toContain('Priya');
    expect(calendarStatus(getPerson('CW-N-001'), '2026-12-08', nurseCtx(db, T0), NOW.date)).toBe('booked');
    expect(db.careTeam).toContain('CW-N-001');
    expect(db.sessions.filter((s) => s.proId === 'CW-N-001')).toHaveLength(3);
    expect(db.payments.at(-1).amount).toBe(10000);
    // Overlapping booking is prevented
    const again = reserveNurse(db, 'CW-N-001', nursingRequest(db, { ...nursing, start: '2026-12-08', end: '2026-12-10' }), T0);
    expect(again.error).toMatch(/no longer available/);
  });
  it('expired or released reservations free the nurse', () => {
    let db = buildSeed();
    const req = nursingRequest(db, { packageId: 'trial-3', start: '2026-12-07', end: '2026-12-09', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' });
    const res = reserveNurse(db, 'CW-N-001', req, T0);
    expect(ids(search(res.db, '2026-12-07', '2026-12-09', 'trial-3', 'day', 'd-0900', T0 + 11 * 60000).available)).toContain('Priya');
    db = releaseReservation(res.db, res.reservation.id);
    expect(ids(search(db, '2026-12-07', '2026-12-09').available)).toContain('Priya');
  });
  it('night shifts crossing midnight respect rest periods', () => {
    let db = buildSeed();
    db.nurseShifts.push({ nurseId: 'CW-N-001', date: '2026-12-07', start: '21:00', end: '06:00', shiftType: 'night', customerId: 'other' });
    const req = { shiftStart: '09:00', shiftEnd: '17:00', shiftType: 'day' };
    expect(dateConflict(getPerson('CW-N-001'), '2026-12-08', req, nurseCtx(db, T0))).toBe('Rest period needed');
    expect(dateConflict(getPerson('CW-N-001'), '2026-12-09', req, nurseCtx(db, T0))).toBeNull();
  });
  it('night care excludes day-only nurses', () => {
    const r = search(buildSeed(), '2026-12-07', '2027-01-05', 'monthly-night', 'night', 'n-2100');
    expect(ids(r.available)).toEqual(['Priya']);
    const suma = r.unavailable.find((x) => x.nurse.id === 'CW-N-007');
    expect(suma.reasons[0]).toMatch(/night/);
    expect(suma.next).toBeNull();
  });
  it('Sunday is a weekly off on the calendar', () => {
    expect(calendarStatus(getPerson('CW-N-001'), '2026-12-13', nurseCtx(buildSeed(), T0), NOW.date)).toBe('off');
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
    // Customer already has Kavya at 11:00 tomorrow -> Meera 11:30 (45 min) still fine; Divya 11:00 is not
    const divya = getPerson('CW-E-005');
    expect(daySlots(divya, '2026-12-04', 45, expertCtx(db, NOW)).find((s) => s.time === '11:00').reason).toBe('You have another session');
  });
  it('package creates one appointment per session', () => {
    const option = getConsultOption('lactation', 'lac-3');
    const plan = proposeProgramme(meera, option, '2026-12-04', '09:00', expertCtx(db, NOW));
    expect(plan.sessions.map((s) => s.date)).toEqual(['2026-12-04', '2026-12-11', '2026-12-18']);
    const out = confirmConsultBooking(db, { serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-3', sessions: plan.sessions }, { now: NOW, method: 'UPI' });
    expect(out.db.sessions.filter((s) => s.bookingId === out.booking.id)).toHaveLength(3);
    expect(out.db.payments.at(-1).amount).toBe(2100);
  });
  it('booking is saved on the chosen date and the pro joins the team', () => {
    const out = confirmConsultBooking(db, { serviceId: 'pediatric', proId: 'CW-E-009', optionId: 'ped-single', date: '2026-12-14', time: '10:00' }, { now: NOW, method: 'UPI' });
    expect(out.db.careTeam).toContain('CW-E-009');
    const s = out.db.sessions.at(-1);
    expect([s.date, s.start]).toEqual(['2026-12-14', '10:00']);
  });
  it('Cal.com booking: time, booking id and meeting link come from Cal.com', () => {
    const cal = { uid: 'cal-123', date: '2026-12-05', start: '09:30', end: '10:00', location: 'https://app.cal.com/video/cal-123' };
    const out = confirmConsultBooking(db, { serviceId: 'pediatric', proId: 'CW-E-009', optionId: 'ped-single', date: '2026-12-05', time: '09:30', cal }, { now: NOW, method: 'UPI' });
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
    const s = db.sessions.find((x) => x.id === 'CW-S-1008'); // Divya, 7 Dec 3:00 PM
    const slot = nextAvailableSlot(getPerson(s.proId), 45, expertCtx(db, NOW), '2026-12-08');
    const out = rescheduleSession(db, s.id, slot.date, slot.time, NOW);
    expect(out.error).toBe(undefined);
    const moved = out.db.sessions.find((x) => x.id === s.id);
    expect([moved.date, moved.start]).toEqual([slot.date, slot.time]);
    expect(moved.rescheduledFrom).toEqual({ date: '2026-12-07', start: '15:00', end: '15:45' });
    expect(out.db.notifications[0].type).toBe('rescheduled');
  });
  it('refuses a late change or an unavailable time', () => {
    expect(rescheduleSession(db, 'CW-S-1001', '2026-12-10', '10:00', NOW).error).toContain('1 hour');
    const s = db.sessions.find((x) => x.id === 'CW-S-1008');
    expect(rescheduleSession(db, s.id, '2026-12-02', '10:00', NOW).error).toContain('not available');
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
    expect(packagePrice(getNursingPackage('ext-1m'), 'day')).toBe(50000);
    expect(packagePrice(getNursingPackage('ext-1m'), 'night')).toBe(75000);
    expect(nursingPackagesList().some((p) => p.extension)).toBe(false);
  });
  it('replacement request needs a reason and is recorded discreetly', () => {
    expect(requestReplacement(db, 'CW-B-9', { when: 'asap' }, NOW).error).toContain('reason');
    const out = requestReplacement(db, 'CW-B-9', { reason: 'Punctuality or attendance', when: 'asap' }, NOW);
    expect(pendingReplacement(out.db, 'CW-B-9').nurseId).toBe('CW-N-001');
    expect(out.db.notifications[0].title).toBe('Replacement request received');
  });
});

describe('pregnancy combination packages', () => {
  it('lists packages by month: on sale now and later', async () => {
    const { pregnancyPackages, laterPregnancyPackages } = await import('../src/lib/catalog.js');
    expect(pregnancyPackages(4).map((p) => p.id).includes('preg-early')).toBe(true);
    expect(pregnancyPackages(5).map((p) => p.id).includes('preg-early')).toBe(false);
    expect(laterPregnancyPackages(5).map((p) => p.id).includes('preg-birth')).toBe(true);
  });
  it('is paid in the app, then the care team schedules each session within the package', async () => {
    const { confirmPackageBooking, packageProgress, schedulePackageSession } = await import('../src/lib/bookings.js');
    const db = buildSeed('new');
    const bought = confirmPackageBooking(db, { packageId: 'preg-second' }, { now: NOW, method: 'UPI' });
    expect(bought.booking.type).toBe('package');
    expect(bought.db.payments.some((p) => p.bookingId === bought.booking.id && p.amount === 5999)).toBe(true);
    expect(packageProgress(bought.db, bought.booking).left).toBe(8);
    const id = bought.booking.id;
    const one = schedulePackageSession(bought.db, { bookingId: id, serviceId: 'physiotherapy', proId: 'CW-E-005', date: '2026-12-08', start: '09:00' }, NOW);
    expect(one.error).toBe(undefined);
    expect(packageProgress(one.db, bought.booking).left).toBe(7);
    expect(one.session.of).toBe(2);
    // Not in the package, wrong expert, and over the number of sessions are refused.
    expect(schedulePackageSession(one.db, { bookingId: id, serviceId: 'garbha-samskar', proId: 'CW-E-007', date: '2026-12-09', start: '11:00' }, NOW).error).toContain('not part of this package');
    expect(schedulePackageSession(one.db, { bookingId: id, serviceId: 'physiotherapy', proId: 'CW-E-002', date: '2026-12-09', start: '11:00' }, NOW).error).toContain('offers this service');
    const two = schedulePackageSession(one.db, { bookingId: id, serviceId: 'physiotherapy', proId: 'CW-E-005', date: '2026-12-10', start: '09:00' }, NOW);
    expect(schedulePackageSession(two.db, { bookingId: id, serviceId: 'physiotherapy', proId: 'CW-E-005', date: '2026-12-11', start: '09:00' }, NOW).error).toContain('already scheduled');
  });
});
