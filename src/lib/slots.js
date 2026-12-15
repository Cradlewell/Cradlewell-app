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

export function onLeave(pro, date) {
  return (pro.leave || []).some((l) => date >= l.from && date <= l.to);
}

export function slotState(pro, date, time, duration, ctx) {
  const start = toMin(time);
  const end = start + duration;
  if (diffDays(ctx.now.date, date) < 0) return 'Past date';
  if (date === ctx.now.date && start <= toMin(ctx.now.time)) return 'Time has passed';
  if (onLeave(pro, date)) return 'On leave';
  if (!pro.schedule.workDays.includes(dow(date))) return 'Not a working day';
  if (!pro.schedule.slots.includes(time)) return 'Outside working hours';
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
  return pro.schedule.slots.map((time) => {
    const reason = slotState(pro, date, time, duration, ctx);
    return { time, end: fromMin(toMin(time) + duration), available: !reason, reason };
  });
}

export function dayStatus(pro, date, duration, ctx) {
  if (diffDays(ctx.now.date, date) < 0) return 'past';
  if (onLeave(pro, date)) return 'leave';
  if (!pro.schedule.workDays.includes(dow(date))) return 'off';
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

// Proposes one appointment per package session. Keeps the chosen weekday/time where
// possible and moves a session forward only when that slot is not available.
export function proposeProgramme(pro, option, firstDate, time, ctx) {
  const freq = option.frequencyDays || 7;
  const out = [{ date: firstDate, start: time, end: fromMin(toMin(time) + option.duration), moved: false }];
  for (let i = 1; i < option.sessions; i++) {
    const target = addDays(out[i - 1].date, freq);
    let found = null;
    for (let k = 0; k < 7 && !found; k++) {
      const d = addDays(target, k);
      if (!slotState(pro, d, time, option.duration, ctx)) found = { date: d, start: time, moved: k > 0 };
    }
    if (!found) {
      const n = nextAvailableSlot(pro, option.duration, ctx, target, 30);
      if (n) found = { date: n.date, start: n.time, moved: true };
    }
    if (!found) return { sessions: out, error: 'Not enough availability to schedule every session.' };
    out.push({ ...found, end: fromMin(toMin(found.start) + option.duration) });
  }
  return { sessions: out, error: null };
}
