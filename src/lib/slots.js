// Online consultation slot availability for experts.
import { addDays, dow, toMin, fromMin, diffDays } from './dates.js';
import { groupClass, classTimes } from './catalog.js';

// Group classes at fixed weekly times (e.g. Garbha Samskar): the teacher's calendar is closed then on class days.
const inGroupClass = (pro, date, start, end) => (pro.services ?? []).some((id) => {
  const c = groupClass(id);
  return !!c && c.days.includes(dow(date)) && classTimes(c).some((t) => overlaps(start, end, toMin(t.start), toMin(t.end)));
});

// ctx = { now: {date,time}, sessions: customer's sessions, external: other customers' booked slots [{proId,date,time,duration}] }
function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

// The family already has an online session overlapping this time (with any expert): she cannot be in two at once.
export const clashesWithMine = (sessions, date, time, duration) => {
  const start = toMin(time), end = start + duration;
  return sessions.some((s) => s.date === date && s.status !== 'cancelled' && s.mode === 'online' && overlaps(start, end, toMin(s.start), toMin(s.end)));
};

// A day's Cal.com free times (cal.slots) for the slot buttons. A time that overlaps another of the family's own
// sessions is shown but cannot be chosen.
export const calTimes = (cal, date, duration, sessions) => (cal.slots[date] ?? []).map((time) => {
  const clash = clashesWithMine(sessions, date, time, duration);
  return { time, available: !clash, reason: clash ? 'You have another session' : null };
});

// A date the expert set on its own in the experts dashboard (My times, Specific dates): its start times, [] when they
// are not available that day; undefined for every other date.
const onDate = (pro, date) => (Array.isArray(pro.schedule.dateSlots?.[date]) ? pro.schedule.dateSlots[date] : undefined);

// The start times on this date: the date's own times, else the weekday's own times (set in the experts dashboard),
// else the same times every day.
export const slotsOn = (pro, date) => {
  const set = onDate(pro, date);
  if (set) return set;
  const own = pro.schedule.daySlots?.[dow(date)];
  return Array.isArray(own) && own.length ? own : pro.schedule.slots;
};

// Whether they work on this date: a date set on its own decides by itself (a Sunday added, a weekday taken off).
export const worksOn = (pro, date) => (onDate(pro, date) ? onDate(pro, date).length > 0 : pro.schedule.workDays.includes(dow(date)));

export function onLeave(pro, date) {
  return (pro.leave || []).some((l) => date >= l.from && date <= l.to);
}

export function slotState(pro, date, time, duration, ctx) {
  const start = toMin(time);
  const end = start + duration;
  if (diffDays(ctx.now.date, date) < 0) return 'Past date';
  if (date === ctx.now.date && start <= toMin(ctx.now.time)) return 'Time has passed';
  if (onLeave(pro, date)) return 'On leave';
  if (!worksOn(pro, date)) return 'Not a working day';
  if (!slotsOn(pro, date).includes(time)) return 'Outside working hours';
  if (inGroupClass(pro, date, start, end)) return 'Booked';
  const proBusy = [
    ...ctx.external.filter((x) => x.proId === pro.id && x.date === date),
    ...ctx.sessions.filter((s) => s.proId === pro.id && s.date === date && s.status !== 'cancelled')
      .map((s) => ({ time: s.start, duration: toMin(s.end) - toMin(s.start) })),
  ];
  if (proBusy.some((b) => overlaps(start, end, toMin(b.time), toMin(b.time) + b.duration))) return 'Booked';
  if (clashesWithMine(ctx.sessions, date, time, duration)) return 'You have another session';
  return null;
}

export function daySlots(pro, date, duration, ctx) {
  return slotsOn(pro, date).map((time) => {
    const reason = slotState(pro, date, time, duration, ctx);
    return { time, end: fromMin(toMin(time) + duration), available: !reason, reason };
  });
}

export function dayStatus(pro, date, duration, ctx) {
  if (diffDays(ctx.now.date, date) < 0) return 'past';
  if (onLeave(pro, date)) return 'leave';
  if (!worksOn(pro, date)) return 'off';
  return daySlots(pro, date, duration, ctx).some((s) => s.available) ? 'available' : 'full';
}

export function nextAvailableSlot(pro, duration, ctx, from = ctx.now.date, horizon = 90) {
  for (let i = 0; i <= horizon; i++) {
    const date = addDays(from, i);
    const slot = daySlots(pro, date, duration, ctx).find((s) => s.available);
    if (slot) return { date, time: slot.time, end: slot.end };
  }
  return null;
}
