// Backup and replacement nurses (used by the admin dashboard).
import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { buildSeed } from './fixtures.js';
import { coverNeeds, coverCandidates, autoPlan, assignCover, backupFor, coveringFor, nurseCoverMessages, nurseAwayMessage, noCoverMessages } from '../src/lib/cover.js';
import { nurses, getPerson } from '../src/lib/catalog.js';

const NOW = { date: '2026-12-03', time: '15:52' };
const shift = (nurseId, date, customerId = 'CW-C-0001', bookingId = 'B-1') => ({ nurseId, date, start: '09:00', end: '17:00', shiftType: 'day', customerId, bookingId });

// Priya Sharma (Whitefield) has Priya R. on 7–9 Dec.
function family() {
  const db = buildSeed('new');
  const mine = ['2026-12-07', '2026-12-08', '2026-12-09'].map((d) => shift('CW-N-001', d));
  db.nurseShifts = [...db.nurseShifts, ...mine];
  db.sessions = mine.map((s, i) => ({ id: `S-${i}`, bookingId: 'B-1', proId: 'CW-N-001', date: s.date, start: s.start, end: s.end, mode: 'home', status: 'confirmed' }));
  db.bookings = [{ id: 'B-1', type: 'nursing', proId: 'CW-N-001', dates: mine.map((s) => s.date), status: 'confirmed' }];
  return db;
}
const ctxOf = (db, leaves) => ({ shifts: db.nurseShifts, leaves, reservations: [], nowMs: 0 });

describe('backup nurse', () => {
  it('an absence on booked days becomes a cover need; past days are ignored', () => {
    const db = family();
    const leaves = [...db.nurseLeaves, { nurseId: 'CW-N-001', from: '2026-12-01', to: '2026-12-08', reason: 'Unwell', kind: 'absence' }];
    const needs = coverNeeds(db.nurseShifts, leaves, NOW.date);
    expect(needs.length).toBe(1);
    expect(needs[0].dates).toEqual(['2026-12-07', '2026-12-08']);
    expect(needs[0].kind).toBe('absence');
  });

  it('candidates follow the booking rules: free, right shift, not on leave', () => {
    const db = family();
    const leaves = [...db.nurseLeaves, { nurseId: 'CW-N-001', from: '2026-12-07', to: '2026-12-08', reason: 'Unwell' }];
    const need = coverNeeds(db.nurseShifts, leaves, NOW.date)[0];
    const list = coverCandidates(db.nurseShifts.filter((s) => need.dates.includes(s.date) && s.nurseId === 'CW-N-001'), ctxOf(db, leaves), { exclude: ['CW-N-001'] });
    const free = list.filter((c) => c.available).map((c) => c.nurse.name);
    // Lakshmi and Sneha are booked by other families on 7–8 Dec; Deepa is on leave.
    expect(free.includes('Reshma S.') && free.includes('Asha V.') && free.includes('Suma P.')).toBe(true);
    expect(free.includes('Lakshmi K.') || free.includes('Sneha M.') || free.includes('Deepa N.')).toBe(false);
    expect(list[0].nurse.name).toBe('Reshma S.'); // most experienced of the free ones
  });

  it('lists every nurse: a newly added nurse is offered anywhere in Bengaluru, busy ones say why', () => {
    const db = family();
    const leaves = [...db.nurseLeaves, { nurseId: 'CW-N-001', from: '2026-12-07', to: '2026-12-09', reason: 'Unwell' }];
    const mine = db.nurseShifts.filter((s) => s.nurseId === 'CW-N-001');
    const newNurse = { id: 'CW-N-099', name: 'Arjuna', role: 'nurse', experience: 5, active: true, skills: ['newborn-nursing'], shiftTypes: ['day', 'night'], weeklyOff: [0] };
    nurses.push(newNurse);
    try {
      const list = coverCandidates(mine, ctxOf(db, leaves), { exclude: ['CW-N-001'] });
      expect(list.length).toBe(7); // everyone except the absent nurse
      const arjuna = list.find((c) => c.nurse.id === 'CW-N-099');
      expect([arjuna.available, arjuna.freeDates.length]).toEqual([true, 3]);
      expect(list.find((c) => c.nurse.name === 'Deepa N.').why).toBe('On leave on 7–9 December');
      expect(list.find((c) => c.nurse.name === 'Lakshmi K.').why).toBe('Booked on 7–9 December');
    } finally { nurses.pop(); }
  });

  it('auto plan uses one nurse when possible, otherwise splits by day', () => {
    const db = family();
    const leaves = [{ nurseId: 'CW-N-001', from: '2026-12-07', to: '2026-12-09', reason: 'Unwell' }];
    const mine = db.nurseShifts.filter((s) => s.nurseId === 'CW-N-001');
    expect(autoPlan(mine, ctxOf(db, leaves), { exclude: ['CW-N-001'] }).plan.length).toBe(1);
    // Only Suma left, and she is busy on 8 Dec: 7 and 9 Dec covered, 8 Dec reported.
    const only = { ...ctxOf(db, leaves), shifts: [...db.nurseShifts, shift('CW-N-007', '2026-12-08', 'X', 'B-X')] };
    const out = autoPlan(mine, only, { exclude: ['CW-N-001', 'CW-N-002', 'CW-N-003', 'CW-N-004', 'CW-N-005', 'CW-N-006'] });
    expect(out.plan).toEqual([{ nurseId: 'CW-N-007', dates: ['2026-12-07', '2026-12-09'] }]);
    expect(out.uncovered).toEqual(['2026-12-08']);
  });

  it('assigning a backup moves the shift, keeps the assigned nurse and tells the family', () => {
    const { db: next, dates } = assignCover(family(), { bookingIds: ['B-1'], dates: ['2026-12-08'], fromNurseId: 'CW-N-001', toNurseId: 'CW-N-004', reason: 'absence' }, NOW);
    expect(dates).toEqual(['2026-12-08']);
    const moved = next.nurseShifts.find((s) => s.bookingId === 'B-1' && s.date === '2026-12-08');
    expect([moved.nurseId, moved.originalNurseId, moved.coverReason]).toEqual(['CW-N-004', 'CW-N-001', 'absence']);
    expect(next.sessions.find((s) => s.date === '2026-12-08').proId).toBe('CW-N-004');
    expect(next.bookings[0].proId).toBe('CW-N-001');
    expect(next.careTeam.includes('CW-N-004')).toBe(true);
    expect(next.notifications[0].body).toBe("Priya R. is unavailable on Tuesday, 8 December. Reshma S. will come instead, at the usual shift time. About Reshma S.: B.Sc. Nursing, 7 years' experience, speaks English, Malayalam and Kannada.");
    expect(next.notifications[0].link).toBe('/care/plan/B-1');
  });

  it('only someone standing in for the family\'s own nurse is a backup', () => {
    const day = (db) => db.sessions.find((x) => x.date === '2026-12-08');
    // Priya R. away on 8 Dec: Reshma S. is a backup.
    const away = assignCover(family(), { bookingIds: ['B-1'], dates: ['2026-12-08'], fromNurseId: 'CW-N-001', toNurseId: 'CW-N-004', reason: 'absence' }, NOW).db;
    expect(backupFor(away, day(away))).toBe('CW-N-001');
    // Priya R. back on that day: she is their nurse again, no backup saved or shown.
    const back = assignCover(away, { bookingIds: ['B-1'], dates: ['2026-12-08'], fromNurseId: 'CW-N-004', toNurseId: 'CW-N-001', reason: 'absence' }, NOW).db;
    const shiftBack = back.nurseShifts.find((x) => x.bookingId === 'B-1' && x.date === '2026-12-08');
    expect([shiftBack.nurseId, shiftBack.originalNurseId ?? null, day(back).coverFor ?? null, backupFor(back, day(back))]).toEqual(['CW-N-001', null, null, null]);
    // Replaced by Asha V., who is away on 8 Dec, so Priya R. comes that day: still not a backup (her first nurse).
    const repl = assignCover(family(), { bookingIds: ['B-1'], dates: ['2026-12-08', '2026-12-09'], fromNurseId: 'CW-N-001', toNurseId: 'CW-N-005', reason: 'replacement' }, NOW).db;
    expect(backupFor(repl, repl.sessions.find((x) => x.date === '2026-12-09'))).toBe(null);
    // Asha V. replaces from 9 Dec but also comes as a backup on 8 Dec: a backup on 8 Dec, even though she is the booking's nurse now.
    const both = assignCover(repl, { bookingIds: ['B-1'], dates: ['2026-12-08'], fromNurseId: 'CW-N-005', toNurseId: 'CW-N-001', reason: 'absence' }, NOW).db;
    const asBackup = assignCover(family(), { bookingIds: ['B-1'], dates: ['2026-12-09'], fromNurseId: 'CW-N-001', toNurseId: 'CW-N-005', reason: 'replacement' }, NOW).db;
    const backup8 = assignCover(asBackup, { bookingIds: ['B-1'], dates: ['2026-12-08'], fromNurseId: 'CW-N-001', toNurseId: 'CW-N-005', reason: 'absence' }, NOW).db;
    expect([backup8.bookings.find((b) => b.id === 'B-1').proId, backupFor(backup8, day(backup8))]).toEqual(['CW-N-005', 'CW-N-001']);
    const cover = both;
    expect([day(cover).proId, backupFor(cover, day(cover))]).toEqual(['CW-N-001', null]);
    // Saved before this rule (her own nurse marked as covering): shown as their nurse.
    const old = { ...cover, sessions: cover.sessions.map((x) => (x.date === '2026-12-08' ? { ...x, coverFor: 'CW-N-005' } : x)),
      nurseShifts: cover.nurseShifts.map((x) => (x.bookingId === 'B-1' && x.date === '2026-12-08' ? { ...x, originalNurseId: 'CW-N-001', coverReason: 'absence' } : x)) };
    expect(backupFor(old, day(old))).toBe(null);
  });

  it('a replacement makes the new nurse the assigned nurse', () => {
    const { db: next } = assignCover(family(), { bookingIds: ['B-1'], dates: ['2026-12-08', '2026-12-09'], fromNurseId: 'CW-N-001', toNurseId: 'CW-N-005', reason: 'replacement' }, NOW);
    expect(next.bookings[0].proId).toBe('CW-N-005');
    expect(next.nurseShifts.filter((s) => s.bookingId === 'B-1').map((s) => s.nurseId)).toEqual(['CW-N-001', 'CW-N-005', 'CW-N-005']);
    expect(next.notifications[0].title).toBe('New nurse assigned');
  });

  it('refuses shifts that were already reassigned', () => {
    const db = family();
    const out = assignCover(db, { bookingIds: ['B-1'], dates: ['2026-12-08'], fromNurseId: 'CW-N-002', toNurseId: 'CW-N-004', reason: 'absence' }, NOW);
    expect(out.error).toBe('These shifts are no longer assigned to this nurse.');
  });

  it('messages for both nurses: the backup gets the family, address, phone and times', () => {
    const out = assignCover(family(), { bookingIds: ['B-1'], dates: ['2026-12-08', '2026-12-09'], fromNurseId: 'CW-N-001', toNurseId: 'CW-N-004', reason: 'absence' }, NOW);
    const [backup, away] = nurseCoverMessages({ from: getPerson('CW-N-001'), to: getPerson('CW-N-004'), family: { name: 'Priya Sharma', mobile: '9000000001' },
      address: { line1: 'Flat 402, Sample Residency', area: 'Whitefield', city: 'Bengaluru', pincode: '560066' }, shifts: out.shifts, reason: 'absence' });
    expect(backup.to.id).toBe('CW-N-004');
    for (const x of ['Hi Reshma', "Please cover Priya R.'s shifts for the Priya Sharma family.", 'day shift', 'Flat 402, Sample Residency, Whitefield, Bengaluru, 560066', 'Family phone: 9000000001'])
      expect(backup.body.includes(x)).toBe(true);
    expect(away.to.id).toBe('CW-N-001');
    expect(away.body.includes('Reshma S. will cover your shifts with the Priya Sharma family')).toBe(true);
  });

  it('a nurse marked absent gets a message', () => {
    const m = nurseAwayMessage(getPerson('CW-N-001'), { from: '2026-12-08', to: '2026-12-08', kind: 'absence' });
    expect(m.body.includes('You are marked absent on Tuesday, 8 December.')).toBe(true);
  });

  it('no free nurse: the nurse away and the care team are told', () => {
    const [nurse, team] = noCoverMessages({ nurse: getPerson('CW-N-007'), family: { name: 'Meghna Das' }, area: 'Indiranagar', shifts: [shift('CW-N-007', '2026-12-04')] });
    expect(nurse.to.id).toBe('CW-N-007');
    expect(nurse.body.includes('We could not find a backup nurse for the Meghna Das family on 4 December, day shift')).toBe(true);
    expect(team.to.id).toBe('care-team');
    expect(team.body.includes("No nurse is free to cover Suma P.'s shift for the Meghna Das family (Indiranagar)")).toBe(true);
  });
  it('one rule says who is a backup: cover for an absence only, not a replacement or the first nurse coming back', () => {
    expect(coveringFor({ nurseId: 'CW-N-006', originalNurseId: 'CW-N-001', coverReason: 'absence' })).toBe('CW-N-001');
    expect(coveringFor({ nurseId: 'CW-N-006', originalNurseId: 'CW-N-001', coverReason: 'replacement' })).toBe(null);
    expect(coveringFor({ nurseId: 'CW-N-001', originalNurseId: 'CW-N-001', coverReason: 'absence' })).toBe(null);
    expect(coveringFor({ nurseId: 'CW-N-001' })).toBe(null);
  });
});
