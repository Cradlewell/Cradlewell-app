// Backup and replacement nurses. Pure functions, used by the admin server and the tests.
//
// A nurse who is absent (or on leave) on a day she is booked leaves a "cover need".
// Candidates are found with the same rules as customer booking (active, newborn-qualified,
// works the shift type, not booked, not on leave, rest periods respected). Every nurse
// works anywhere in Bengaluru, so there is no area check.
import { getPerson, nurses } from './catalog.js';
import { checkNurse } from './nursing.js';
import { fmtDate, fmtDateRuns, fmtTimeRange, datesBetween } from './dates.js';

// The nurse a home visit's nurse is standing in for, or null when she is the family's own nurse: a replacement nurse,
// or the nurse first booked for that visit coming back. A day assigned as a backup (absence) shows her as the backup.
// s: a home session.
export function backupFor(db, s) {
  if (!s?.coverFor) return null;
  const shift = (db.nurseShifts ?? []).find((x) => x.bookingId === s.bookingId && x.date === s.date);
  if (!shift) return s.coverFor;
  return coveringFor(shift) ? s.coverFor : null;
}

// The one rule for "this shift's nurse is a backup": the nurse she stands in for, or null. A backup only on a day assigned
// as cover for someone else (absence): not the family's first nurse coming back, and not a replacement (she is their
// nurse now). shift: { nurseId, originalNurseId, coverReason } (a nurse_shifts row in the app's shape).
export const coveringFor = (shift) => (shift?.originalNurseId && shift.originalNurseId !== shift.nurseId && shift.coverReason !== 'replacement' ? shift.originalNurseId : null);

const onLeave = (leaves, nurseId, date) => leaves.find((l) => l.nurseId === nurseId && date >= l.from && date <= l.to);

// Shifts from `today` on whose nurse is absent or on leave, grouped per booking and nurse.
// shifts: [{nurseId,date,start,end,shiftType,customerId,bookingId}]  leaves: [{nurseId,from,to,reason,kind}]
export function coverNeeds(shifts, leaves, today) {
  const groups = new Map();
  for (const s of shifts) {
    if (s.date < today) continue;
    const leave = onLeave(leaves, s.nurseId, s.date);
    if (!leave) continue;
    const key = `${s.bookingId}|${s.nurseId}`;
    if (!groups.has(key)) groups.set(key, { bookingId: s.bookingId, customerId: s.customerId, nurseId: s.nurseId, reason: leave.reason, kind: leave.kind ?? 'leave', leaveIds: [], shifts: [] });
    const g = groups.get(key);
    g.shifts.push(s);
    if (leave.id != null && !g.leaveIds.includes(leave.id)) g.leaveIds.push(leave.id); // the absences / leave behind it (the dashboard can cancel them)
  }
  return [...groups.values()]
    .map((g) => ({ ...g, dates: g.shifts.map((s) => s.date).sort() }))
    .sort((a, b) => a.dates[0].localeCompare(b.dates[0]));
}

// Availability request for covering some shifts of one booking.
const coverRequest = (shifts) => {
  const first = shifts[0];
  const dates = shifts.map((s) => s.date).sort();
  return { dates, start: dates[0], end: dates[dates.length - 1], shiftType: first.shiftType, shiftStart: first.start, shiftEnd: first.end };
};

// Every nurse, best first, with why she can or cannot cover. `familiar` = nurses the family knows.
//   available  free on every date
//   freeDates  the dates she is free
//   why        short reason when she cannot cover every date
export function coverCandidates(shifts, ctx, { exclude = [], familiar = [] } = {}) {
  const req = coverRequest(shifts);
  const rank = (c) => (c.available ? 0 : c.freeDates.length ? 1 : 2);
  return nurses
    .filter((n) => !exclude.includes(n.id))
    .map((nurse) => {
      const r = checkNurse(nurse, req, ctx);
      const freeDates = r.reasons.length ? [] : req.dates.filter((d) => !r.conflicts.some((c) => c.date === d));
      const byReason = {};
      for (const c of r.conflicts) (byReason[c.reason] ??= []).push(c.date);
      const why = r.reasons[0] ?? (Object.entries(byReason).map(([reason, ds]) => `${reason} on ${fmtDateRuns(ds)}`).join('; ') || null);
      return { nurse, freeDates, why, available: freeDates.length === req.dates.length, reasons: r.reasons, conflicts: r.conflicts };
    })
    .sort((a, b) => (rank(a) - rank(b)) || (b.freeDates.length - a.freeDates.length)
      || (familiar.includes(b.nurse.id) - familiar.includes(a.nurse.id)) || (b.nurse.experience - a.nurse.experience));
}

// Picks who covers which date: one nurse for all dates if possible, otherwise the best nurse per date.
export function autoPlan(shifts, ctx, opts) {
  const list = coverCandidates(shifts, ctx, opts);
  if (list[0]?.available) return { plan: [{ nurseId: list[0].nurse.id, dates: list[0].freeDates }], uncovered: [] };
  const plan = [];
  const uncovered = [];
  let taken = { ...ctx, shifts: [...ctx.shifts] };
  for (const s of [...shifts].sort((a, b) => a.date.localeCompare(b.date))) {
    const best = coverCandidates([s], taken, opts).find((c) => c.available);
    if (!best) { uncovered.push(s.date); continue; }
    const row = plan.find((p) => p.nurseId === best.nurse.id);
    if (row) row.dates.push(s.date); else plan.push({ nurseId: best.nurse.id, dates: [s.date] });
    taken = { ...taken, shifts: [...taken.shifts, { ...s, nurseId: best.nurse.id }] };
  }
  return { plan, uncovered };
}

// Moves a family's shifts on `dates` from one nurse to another and tells the family.
// reason: 'absence' (backup for some days) or 'replacement' (new nurse from now on).
export function assignCover(db, { bookingIds, dates, fromNurseId, toNurseId, reason }, now) {
  const to = getPerson(toNurseId);
  const from = getPerson(fromNurseId);
  if (!to || to.role !== 'nurse') return { db, error: 'Choose a nurse.' };
  const inScope = (x) => bookingIds.includes(x.bookingId) && dates.includes(x.date);
  const moved = db.nurseShifts.filter((s) => inScope(s) && s.nurseId === fromNurseId);
  if (moved.length === 0) return { db, error: 'These shifts are no longer assigned to this nurse.' };
  const movedDates = moved.map((s) => s.date).sort();
  let next = {
    ...db,
    nurseShifts: db.nurseShifts.map((s) => (inScope(s) && s.nurseId === fromNurseId
      ? ((s.originalNurseId ?? fromNurseId) === toNurseId ? { ...s, nurseId: toNurseId, originalNurseId: undefined, coverReason: undefined }
        : { ...s, nurseId: toNurseId, originalNurseId: s.originalNurseId ?? fromNurseId, coverReason: reason }) : s)),
    // The family sees a backup only while someone stands in for their own nurse: not when their first nurse for that
    // visit comes back, and not for a replacement (she becomes their nurse).
    sessions: db.sessions.map((s) => {
      if (!(s.mode === 'home' && inScope(s) && s.proId === fromNurseId)) return s;
      const first = db.nurseShifts.find((x) => x.bookingId === s.bookingId && x.date === s.date)?.originalNurseId ?? fromNurseId;
      const { coverFor: _c, ...rest } = s;
      return first === toNurseId || reason === 'replacement' ? { ...rest, proId: toNurseId } : { ...s, proId: toNurseId, coverFor: fromNurseId };
    }),
    careTeam: db.careTeam.includes(toNurseId) ? db.careTeam : [...db.careTeam, toNurseId],
    counter: db.counter + 1,
  };
  if (reason === 'replacement') {
    // The new nurse becomes the assigned nurse for the bookings she now looks after.
    next.bookings = next.bookings.map((b) => (bookingIds.includes(b.id) && b.dates?.some((d) => movedDates.includes(d)) ? { ...b, proId: toNurseId, replacedNurseId: fromNurseId } : b));
  }
  const when = movedDates.length === 1 ? `on ${fmtDate(movedDates[0], 'long')}` : `on ${fmtDateRuns(movedDates)}`;
  const n = next.counter;
  const body = reason === 'replacement'
    ? `${to.name} is your new nurse from ${fmtDate(movedDates[0], 'short')}.`
    : `${to.name} will cover for ${from?.name ?? 'your nurse'} ${when}.`;
  const notification = { id: `N-${n}-cover`, type: 'nurse_changed', title: reason === 'replacement' ? 'New nurse assigned' : 'Backup nurse arranged',
    body, date: now.date, time: now.time, link: bookingIds?.length ? `/care/plan/${bookingIds[0]}` : "/bookings", read: false };
  next.notifications = [notification, ...(db.notifications ?? [])];
  return { db: next, dates: movedDates, shifts: moved, notification };
}

// No nurse can cover: the missed days come off the booking and the same number of days are added after the plan ends,
// with the family's own nurse (newDates: chosen by the caller, after checking she is free). The plan keeps its length.
export function moveToExtraDays(db, { bookingId, nurseId, dates, newDates }, now) {
  const b = db.bookings.find((x) => x.id === bookingId);
  const moved = db.nurseShifts.filter((s) => s.bookingId === bookingId && s.nurseId === nurseId && dates.includes(s.date));
  if (!b || !moved.length) return { db, error: 'These days are no longer booked with this nurse.' };
  if (newDates.length !== moved.length) return { db, error: 'Choose one new day for each missed day.' };
  const gone = new Set(moved.map((s) => s.date));
  const tpl = moved[0];
  const visit = db.sessions.find((s) => s.bookingId === bookingId && s.mode === 'home' && gone.has(s.date));
  const allDates = [...(b.dates ?? []).filter((d) => !gone.has(d)), ...newDates].sort();
  const n = db.counter + 1;
  const sessions = [
    ...db.sessions.filter((s) => !(s.bookingId === bookingId && s.mode === 'home' && gone.has(s.date))),
    ...newDates.map((date, i) => ({ ...(visit ?? { bookingId, customerId: tpl.customerId, serviceId: 'newborn-nursing', title: 'Newborn Nursing', mode: 'home' }),
      id: `CW-S-${n}-x${i + 1}`, date, start: tpl.start, end: tpl.end, proId: nurseId, status: 'confirmed', coverFor: undefined, extraFor: [...gone][i] })),
  ];
  const nurseShifts = [
    ...db.nurseShifts.filter((s) => !(s.bookingId === bookingId && s.nurseId === nurseId && gone.has(s.date))),
    ...newDates.map((date) => ({ nurseId, date, start: tpl.start, end: tpl.end, shiftType: tpl.shiftType, customerId: tpl.customerId, bookingId })),
  ];
  const nurse = getPerson(nurseId);
  const missed = [...gone].sort();
  const notification = { id: `N-${n}-extra`, type: 'nurse_changed', title: 'Extra care day added',
    body: `${nurse?.name ?? 'Your nurse'} cannot come on ${fmtDateRuns(missed)}. You get ${newDates.length === 1 ? 'an extra day' : `${newDates.length} extra days`} instead: ${fmtDateRuns(newDates)}.`,
    date: now.date, time: now.time, link: `/care/plan/${b.extendsBookingId ?? b.id}`, read: false,
    mustAck: true, // the app shows it in a pop-up the family must tap OK on before using the app
    extra: { nurse: first(nurse?.name) || 'Your nurse', missed, days: newDates.length, oldEnd: (b.dates ?? []).at(-1) ?? b.end, newEnd: allDates.at(-1) } };
  return { db: { ...db, counter: n, sessions, nurseShifts,
    bookings: db.bookings.map((x) => (x.id === bookingId ? { ...x, dates: allDates, start: allDates[0], end: allDates.at(-1) } : x)),
    notifications: [notification, ...(db.notifications ?? [])] }, missed, dates: newDates, notification };
}

const first = (name) => String(name ?? '').split(' ')[0];
const addressLine = (a) => (a ? [a.line1, a.line2, a.area, a.city, a.pincode].filter(Boolean).join(', ') : '');
// "Tue 8 – Thu 10 Dec, day shift 9:00 AM – 5:00 PM" style lines, one per shift time.
function shiftLines(shifts) {
  const byTime = new Map();
  for (const s of shifts) {
    const k = `${s.shiftType ?? ''}|${s.start}|${s.end}`;
    if (!byTime.has(k)) byTime.set(k, { ...s, dates: [] });
    byTime.get(k).dates.push(s.date);
  }
  return [...byTime.values()].map((g) => `${fmtDateRuns(g.dates.sort())}, ${g.shiftType ? `${g.shiftType} shift ` : ''}${fmtTimeRange(g.start, g.end)}`);
}

// Messages for the nurses when shifts move from one nurse to another (sent on WhatsApp from the dashboard).
// family: { name, mobile }  address: the booking's home address  shifts: the moved shifts
export function nurseCoverMessages({ from, to, family, address, shifts, reason }) {
  const lines = shiftLines(shifts);
  const where = addressLine(address);
  const out = [];
  out.push({ to, subject: reason === 'replacement' ? 'You are the new nurse' : 'Backup shift for you', body: [
    `Hi ${first(to.name)}, this is the Cradlewell care team.`,
    reason === 'replacement'
      ? `You are now the nurse for the ${family.name} family, taking over from ${from?.name ?? 'their previous nurse'}.`
      : `Please cover ${from?.name ?? 'a colleague'}'s shift${shifts.length > 1 ? 's' : ''} for the ${family.name} family.`,
    `When: ${lines.join('; ')}.`,
    where && `Address: ${where}.`,
    family.mobile && `Family phone: ${family.mobile}.`,
    'Please reply to confirm.',
  ].filter(Boolean).join('\n') });
  if (from) out.push({ to: from, subject: reason === 'replacement' ? 'Your booking has a new nurse' : 'Your shifts are covered', body: [
    `Hi ${first(from.name)}, this is the Cradlewell care team.`,
    reason === 'replacement'
      ? `From ${fmtDate(shifts.map((s) => s.date).sort()[0], 'long')}, ${to.name} takes over your visits to the ${family.name} family. We will call you about your next booking.`
      : `You are marked away on ${fmtDateRuns(shifts.map((s) => s.date).sort())}. ${to.name} will cover your shift${shifts.length > 1 ? 's' : ''} with the ${family.name} family.`,
  ].join('\n') });
  return out;
}

// Message to a nurse who is marked absent or on leave in the dashboard.
export function nurseAwayMessage(nurse, { from, to, kind }) {
  const days = from === to ? fmtDate(from, 'long') : fmtDateRuns(datesBetween(from, to));
  return { to: nurse, subject: kind === 'absence' ? 'Marked absent' : 'Leave recorded', body: [
    `Hi ${first(nurse.name)}, this is the Cradlewell care team.`,
    `You are marked ${kind === 'absence' ? 'absent' : 'on leave'} on ${days}. We will arrange a backup nurse for any family you were booked with.`,
  ].join('\n') };
}

// Auto-assign found no free nurse: the nurse who is away and the care team are told.
// shifts: the shifts nobody can cover (one booking).
export function noCoverMessages({ nurse, family, area, shifts }) {
  const lines = shiftLines(shifts).join('; ');
  return [
    { to: nurse, subject: 'No backup nurse found', body: [
      `Hi ${first(nurse.name)}, this is the Cradlewell care team.`,
      `We could not find a backup nurse for the ${family.name} family on ${lines}.`,
      'If you are able to go after all, please call the care team as soon as possible.',
    ].join('\n') },
    { to: { id: 'care-team', name: 'Care team' }, subject: 'No backup nurse available', body: [
      `No nurse is free to cover ${nurse.name}'s shift${shifts.length > 1 ? 's' : ''} for the ${family.name} family${area ? ` (${area})` : ''}: ${lines}.`,
      `Auto-assign tried every nurse. Call the family and ${nurse.name}, or ask a nurse to take an extra shift.`,
    ].join('\n') },
  ];
}
