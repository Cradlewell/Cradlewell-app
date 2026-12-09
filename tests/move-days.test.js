// Care team moves a family's nursing days (asked on WhatsApp): moveNursingDays in src/lib/bookings.js.
import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { buildSeed } from './fixtures.js';
import { nursingRequest, reserveNurse, confirmNursingBooking, moveNursingDays } from '../src/lib/bookings.js';

const NOW = { date: '2026-12-03', time: '15:52' };
const T0 = 1_800_000_000_000;

// Priya (CW-N-001) booked 7–9 Dec, day shift 09:00.
function booked() {
  const db = buildSeed();
  const nursing = { packageId: 'trial-3', start: '2026-12-07', end: '2026-12-09', shiftType: 'day', shiftId: 'd-0900', addressId: 'A-1' };
  const res = reserveNurse(db, 'CW-N-001', nursingRequest(db, nursing), T0);
  const out = confirmNursingBooking(res.db, { nursing, nurseId: 'CW-N-001', reservationId: res.reservation.id }, { now: NOW, nowMs: T0 + 1000, method: 'UPI' });
  return { db: out.db, id: out.db.bookings.at(-1).id };
}
const ctxOf = (db, extra = {}) => ({ shifts: db.nurseShifts, leaves: db.nurseLeaves, ...extra });
const mineOf = (db, id) => db.nurseShifts.filter((s) => s.bookingId === id).map((s) => s.date).sort();

describe('move nursing days', () => {
  it('moves every day from the chosen one, skipping Sundays, and tells the family', () => {
    const { db, id } = booked();
    const out = moveNursingDays(db, { bookingId: id, from: '2026-12-07', start: '2026-12-11' }, NOW, ctxOf(db));
    expect(out.error).toBeUndefined();
    expect(mineOf(out.db, id)).toEqual(['2026-12-11', '2026-12-12', '2026-12-14']); // 13 Dec is a Sunday
    const b = out.db.bookings.find((x) => x.id === id);
    expect([b.start, b.end]).toEqual(['2026-12-11', '2026-12-14']);
    expect(out.db.sessions.filter((s) => s.bookingId === id).map((s) => s.date).sort()).toEqual(['2026-12-11', '2026-12-12', '2026-12-14']);
    expect(out.db.notifications[0].title).toBe('Care dates changed');
  });
  it('a pause: days before `from` stay, later days continue from the new date', () => {
    const { db, id } = booked();
    const out = moveNursingDays(db, { bookingId: id, from: '2026-12-08', start: '2026-12-15' }, NOW, ctxOf(db));
    expect(mineOf(out.db, id)).toEqual(['2026-12-07', '2026-12-15', '2026-12-16']);
  });
  it('checked-in and started days never move', () => {
    const { db, id } = booked();
    const later = { date: '2026-12-07', time: '10:00' }; // 7 Dec shift has started
    const out = moveNursingDays(db, { bookingId: id, from: '2026-12-07', start: '2026-12-10' }, later, ctxOf(db, { checked: ['2026-12-08'] }));
    expect(out.moves).toEqual([{ from: '2026-12-09', to: '2026-12-10' }]);
    expect(mineOf(out.db, id)).toEqual(['2026-12-07', '2026-12-08', '2026-12-10']);
  });
  it('refuses a day the nurse works for another family; allows leave days and reports them for a backup', () => {
    const { db, id } = booked();
    const busy = [...db.nurseShifts, { nurseId: 'CW-N-001', date: '2026-12-12', start: '09:00', end: '17:00', shiftType: 'day', customerId: 'other', bookingId: 'X' }];
    const out = moveNursingDays(db, { bookingId: id, from: '2026-12-07', start: '2026-12-11' }, NOW, ctxOf(db, { shifts: busy }));
    expect(out.error).toMatch(/not free on .*12 Dec/);
    const leave = [{ nurseId: 'CW-N-001', from: '2026-12-14', to: '2026-12-14', reason: 'Leave' }];
    const ok = moveNursingDays(db, { bookingId: id, from: '2026-12-07', start: '2026-12-11' }, NOW, ctxOf(db, { leaves: leave }));
    expect(ok.onLeave).toEqual(['2026-12-14']);
  });
  it('a backup day moved goes back to the booking nurse', () => {
    const { db, id } = booked();
    const covered = { ...db, nurseShifts: db.nurseShifts.map((s) => (s.bookingId === id && s.date === '2026-12-09' ? { ...s, nurseId: 'CW-N-004', originalNurseId: 'CW-N-001', coverReason: 'absence' } : s)) };
    const out = moveNursingDays(covered, { bookingId: id, from: '2026-12-09', start: '2026-12-16' }, NOW, ctxOf(covered));
    const s = out.db.nurseShifts.find((x) => x.bookingId === id && x.date === '2026-12-16');
    expect(s.nurseId).toBe('CW-N-001');
    expect(s.originalNurseId).toBeUndefined();
  });
  it('rejects a Sunday start, a past start, and nothing to move', () => {
    const { db, id } = booked();
    expect(moveNursingDays(db, { bookingId: id, from: '2026-12-07', start: '2026-12-13' }, NOW, ctxOf(db)).error).toMatch(/Sunday/);
    expect(moveNursingDays(db, { bookingId: id, from: '2026-12-07', start: '2026-12-02' }, NOW, ctxOf(db)).error).toMatch(/not started/);
    expect(moveNursingDays(db, { bookingId: id, from: '2026-12-20', start: '2026-12-21' }, NOW, ctxOf(db)).error).toMatch(/No days left/);
  });
});
