// Which notifications the nurse app gets, and when (server/nurse-push.mjs sends each one once).
import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { dueAlerts } from '../src/lib/nurse-alerts.js';

const visit = (extra = {}) => ({ bookingId: 'B-1', date: '2026-12-03', start: '16:00', end: '20:00', nurseId: 'CW-N-001', checkedIn: false, checkedOut: false, ...extra });
const kinds = (v, date, time) => dueAlerts([v], { date, time }).map((a) => a.kind);

describe('nurse notifications', () => {
  it('a newly assigned visit is announced; the check-in reminder comes 30 minutes before the start', () => {
    expect(kinds(visit(), '2026-12-02', '10:00')).toEqual(['new']);
    expect(kinds(visit(), '2026-12-03', '15:29')).toEqual(['new']);
    expect(kinds(visit(), '2026-12-03', '15:30')).toEqual(['new', 'check-in']);
    expect(kinds(visit(), '2026-12-03', '16:45')).toEqual(['new', 'check-in']); // late: still reminded until the shift ends
  });
  it('after check-in, the check-out reminder comes 30 minutes before the end; nothing once over or checked out', () => {
    expect(kinds(visit({ checkedIn: true }), '2026-12-03', '19:29')).toEqual([]);
    expect(kinds(visit({ checkedIn: true }), '2026-12-03', '19:30')).toEqual(['check-out']);
    expect(kinds(visit({ checkedIn: true, checkedOut: true }), '2026-12-03', '19:45')).toEqual([]);
    expect(kinds(visit(), '2026-12-03', '20:00')).toEqual([]);
  });
  it('a night shift ends the next morning', () => {
    const night = visit({ start: '20:00', end: '08:00', checkedIn: true });
    expect(kinds(night, '2026-12-04', '07:30')).toEqual(['check-out']);
    expect(kinds(night, '2026-12-04', '08:00')).toEqual([]);
  });
});
