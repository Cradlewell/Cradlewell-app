// Newborn nursing availability: service dates, conflicts and next full-package availability.
//
// Demo rule: a booked shift blocks the nurse's whole service day. Shift times are still
// stored so rest periods and night shifts crossing midnight are checked properly; in
// production the same checks run server-side on real shift timestamps.
import { addDays, dow, absMin, shiftEndAbs } from './dates.js';
import { NURSE_REST_HOURS } from '../config.js';

// The next `count` service dates from `start`, skipping weekly-off days (Sundays in the demo).
export function serviceDates(start, count, weeklyOff = [0]) {
  const out = [];
  for (let d = start; out.length < count; d = addDays(d, 1)) {
    if (!weeklyOff.includes(dow(d))) out.push(d);
  }
  return out;
}

// The longest date range ever walked day by day. Dates come from the app: an end date such as 9999-12-31 must not
// loop for ever (after 9999 the next date, "10000-01-01", sorts before it).
export const MAX_RANGE_DAYS = 400;

export function countServiceDays(start, end, weeklyOff = [0]) {
  let n = 0;
  for (let d = start, i = 0; d <= end && i < MAX_RANGE_DAYS; d = addDays(d, 1), i++) if (!weeklyOff.includes(dow(d))) n++;
  return n;
}

// First day care can start: today if the chosen shift has not started yet, otherwise tomorrow.
// Never a weekly off (Sunday): then the next service day.
export function earliestStart(now, shiftStart, weeklyOff = [0]) {
  let d = shiftStart && now.time < shiftStart ? now.date : addDays(now.date, 1);
  while (weeklyOff.includes(dow(d))) d = addDays(d, 1);
  return d;
}

// Checks that a date range matches the package rules. Returns an error message or null.
// earliest: first allowed start day (earliestStart); without it, care starts from tomorrow.
export function validateRange(pkg, start, end, today, earliest = addDays(today, 1)) {
  if (!start) return 'Choose a care start date.';
  if (pkg.weeklyOff.includes(dow(start))) return 'Care cannot start on a Sunday (weekly off). Choose another day.';
  if (start < earliest) {
    if (start === today) return "Today's shift time has already started. Care can start from tomorrow onwards.";
    return earliest === today ? 'Care can start from today onwards.' : 'Care can start from tomorrow onwards.';
  }
  if (!end || end < start) return 'The end date must be after the start date.';
  if (pkg.weeklyOff.includes(dow(end))) return 'The end date falls on a Sunday (weekly off). Choose the last service day.';
  const n = countServiceDays(start, end, pkg.weeklyOff);
  if (n !== pkg.serviceDays) {
    return `${pkg.name} covers exactly ${pkg.serviceDays} service days. Your dates cover ${n}. Suggested end date: use the auto-calculated date.`;
  }
  return null;
}

// [start, end) in absolute minutes. Night shifts end the next morning.
const interval = (date, start, end) => [absMin(date, start), shiftEndAbs(date, start, end)];

const activeReservation = (r, ctx) =>
  r.status === 'active' && r.expiresAt > ctx.nowMs && r.id !== ctx.excludeReservationId;

const onLeave = (nurseId, date, ctx) => ctx.leaves.some((l) => l.nurseId === nurseId && date >= l.from && date <= l.to);

// Why a nurse cannot work a requested shift on a date, or null if she can.
export function dateConflict(nurse, date, req, ctx) {
  if (nurse.weeklyOff.includes(dow(date))) return 'Weekly off';
  if (onLeave(nurse.id, date, ctx)) return 'On leave';
  const mine = ctx.shifts.filter((s) => s.nurseId === nurse.id);
  if (mine.some((s) => s.date === date)) return 'Booked';
  if (ctx.reservations.some((r) => r.nurseId === nurse.id && activeReservation(r, ctx) && r.dates.includes(date))) return 'Temporarily reserved';
  // Rest period between shifts, including night shifts that cross midnight.
  const [rs, re] = interval(date, req.shiftStart, req.shiftEnd);
  const restMin = NURSE_REST_HOURS * 60;
  for (const s of mine) {
    if (s.date !== addDays(date, -1) && s.date !== addDays(date, 1)) continue;
    const [es, ee] = interval(s.date, s.start, s.end);
    const overlap = rs < ee && es < re;
    const gap = rs >= ee ? rs - ee : es - re;
    if (overlap || gap < restMin) return 'Rest period needed';
  }
  return null;
}

// Requirements that do not depend on dates.
function eligibilityReasons(nurse, req) {
  const reasons = [];
  if (!nurse.active) reasons.push('Not currently active');
  if (!nurse.skills.includes('newborn-nursing')) reasons.push('Not qualified for newborn nursing');
  if (!nurse.shiftTypes.includes(req.shiftType)) reasons.push(`Does not work ${req.shiftType} shifts`);
  return reasons;
}

export function checkNurse(nurse, req, ctx) {
  const reasons = eligibilityReasons(nurse, req);
  const conflicts = [];
  for (const date of req.dates) {
    const reason = dateConflict(nurse, date, req, ctx);
    if (reason) conflicts.push({ date, reason });
  }
  // Free on the first day and on every other day except days she is on leave: she can still be booked, and the care team
  // sends a backup nurse on her leave days (they show as cover needs in the dashboard). Not free on the first day: no.
  const backupDates = reasons.length === 0 && conflicts.length > 0 && conflicts[0].date !== req.dates[0] && conflicts.every((c) => c.reason === 'On leave')
    ? conflicts.map((c) => c.date) : null;
  return { reasons, conflicts, available: reasons.length === 0 && conflicts.length === 0, backupDates };
}

// Earliest start after the requested one where the nurse can cover the WHOLE package,
// not just the next single free day.
export function nextAvailableStart(nurse, req, ctx, pkg, horizon = 180) {
  if (eligibilityReasons(nurse, req).length) return null;
  for (let i = 1; i <= horizon; i++) {
    const start = addDays(req.start, i);
    if (pkg.weeklyOff.includes(dow(start))) continue;
    const dates = serviceDates(start, pkg.serviceDays, pkg.weeklyOff);
    if (dates.every((d) => !dateConflict(nurse, d, req, ctx))) {
      return { start, end: dates[dates.length - 1], dates };
    }
  }
  return null;
}

// available: free on every day. partial: free except leave days (fewest backup days first). unavailable: the rest.
export function searchNurses(nurses, req, ctx, pkg) {
  const available = [];
  const partial = [];
  const unavailable = [];
  for (const nurse of nurses) {
    const result = checkNurse(nurse, req, ctx);
    if (result.available) available.push({ nurse, ...result });
    else {
      const x = { nurse, ...result, next: nextAvailableStart(nurse, req, ctx, pkg) };
      unavailable.push(x);
      if (result.backupDates) partial.push(x);
    }
  }
  unavailable.sort((a, b) => (a.next?.start ?? '9999').localeCompare(b.next?.start ?? '9999'));
  partial.sort((a, b) => a.backupDates.length - b.backupDates.length);
  return { available, partial, unavailable };
}

// Full pre-payment validation. Every check must pass before checkout continues.
export function validateNurseBooking(nurse, req, ctx) {
  const check = checkNurse(nurse, req, ctx);
  const { conflicts } = check;
  const has = (r) => conflicts.some((c) => c.reason === r);
  return [
    { label: 'Nurse is active', ok: nurse.active },
    { label: 'Qualified for newborn nursing', ok: nurse.skills.includes('newborn-nursing') },
    { label: `Works ${req.shiftType} shifts`, ok: nurse.shiftTypes.includes(req.shiftType) },
    { label: check.backupDates ? `Backup nurse on ${check.backupDates.length === 1 ? 'her leave day' : `her ${check.backupDates.length} leave days`}` : 'Not on leave', ok: !has('On leave') || !!check.backupDates },
    { label: 'No conflicting bookings', ok: !has('Booked') && !has('Temporarily reserved') },
    { label: 'Rest periods respected (incl. night shifts)', ok: !has('Rest period needed') },
    { label: 'Weekly offs excluded', ok: !has('Weekly off') },
    // Demo packages exclude Sundays, so no rotation cover is needed. Production checks rota cover here.
    { label: 'Rotation cover not required', ok: true },
  ];
}
