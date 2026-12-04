// Test data: the demo seed plus busy nurses.
// The demo data starts with every nurse free. The availability and backup-nurse tests check the rules
// for busy nurses, so they use other families' bookings (7–19 Dec) and Deepa N. on leave all December.
import { buildSeed as buildDemoSeed } from '../src/lib/seed.js';
import { datesBetween, dow } from '../src/lib/dates.js';

const dayShift = (nurseId, from, to, ref) =>
  datesBetween(from, to).filter((d) => dow(d) !== 0).map((date) => ({
    nurseId, date, start: '09:00', end: '17:00', shiftType: 'day', customerId: 'other', bookingId: ref,
  }));

const BUSY_SHIFTS = [
  ...dayShift('CW-N-002', '2026-12-07', '2026-12-09', 'EXT-1'),
  ...dayShift('CW-N-003', '2026-12-07', '2026-12-15', 'EXT-2'),
  ...dayShift('CW-N-004', '2026-12-10', '2026-12-12', 'EXT-3'),
  ...dayShift('CW-N-005', '2026-12-14', '2026-12-19', 'EXT-4'),
];
const LEAVES = [{ nurseId: 'CW-N-006', from: '2026-12-03', to: '2026-12-31', reason: 'Leave' }];

export const buildSeed = (persona) => ({ ...buildDemoSeed(persona), nurseShifts: structuredClone(BUSY_SHIFTS), nurseLeaves: structuredClone(LEAVES) });
