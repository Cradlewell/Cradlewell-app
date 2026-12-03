import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { buildSeed } from '../src/lib/seed.js';
import { scheduleBucket, fmtDate } from '../src/lib/dates.js';
import { eligibleServices, isEnquiryOnly, nurses, getNursingPackage, getPerson } from '../src/lib/catalog.js';
import { serviceDates, searchNurses, validateRange, nextAvailableStart, calendarStatus, dateConflict } from '../src/lib/nursing.js';
import {
  nursingRequest, nurseCtx, reserveNurse, confirmNursingBooking, confirmConsultBooking, expertCtx, displayStatus, releaseReservation,
} from '../src/lib/bookings.js';
import { daySlots, proposeProgramme } from '../src/lib/slots.js';
import { getConsultOption } from '../src/lib/catalog.js';

const NOW = { date: '2026-12-03', time: '15:52' };
const T0 = 1_800_000_000_000;
const ids = (list) => list.map((x) => x.nurse.name.split(' ')[0]).sort();

function search(db, start, end, packageId = 'trial-3', shiftType = 'day', shiftId = 'd-0900', nowMs = T0) {
  const req = nursingRequest(db, { packageId, start, end, shiftType, shiftId, addressId: 'A-1' });
  return searchNurses(nurses, req, nurseCtx(db, nowMs), req.pkg);
}

describe('home schedule buckets', () => {
  const db = buildSeed();
  const byBucket = (b) => db.sessions.filter((s) => scheduleBucket(s.date, NOW.date) === b);
  it('today has Meera and Neha', () => {
    expect(byBucket('today').map((s) => s.proId).sort()).toEqual(['CW-E-002', 'CW-E-004']);
  });
  it('tomorrow only has tomorrow', () => {
    expect(byBucket('tomorrow').every((s) => s.date === '2026-12-04')).toBe(true);
    expect(byBucket('tomorrow').map((s) => s.proId)).toEqual(['CW-E-003']);
  });
  it('upcoming excludes today and tomorrow', () => {
    expect(byBucket('upcoming').every((s) => s.date >= '2026-12-05')).toBe(true);
  });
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
  it('booking appears in correct bucket and the pro joins the team', () => {
    const out = confirmConsultBooking(db, { serviceId: 'pediatric', proId: 'CW-E-009', optionId: 'ped-single', date: '2026-12-14', time: '10:00' }, { now: NOW, method: 'UPI' });
    expect(out.db.careTeam).toContain('CW-E-009');
    const s = out.db.sessions.at(-1);
    expect(scheduleBucket(s.date, NOW.date)).toBe('upcoming');
  });
  it('display status follows the clock', () => {
    const s = db.sessions.find((x) => x.id === 'CW-S-1001');
    expect(displayStatus(s, NOW)).toBe('confirmed');
    expect(displayStatus(s, { date: '2026-12-03', time: '16:31' })).toBe('completed');
  });
});
