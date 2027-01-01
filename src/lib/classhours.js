// A group class's times changed in the admin dashboard: each teacher's weekly hours follow, the way the experts
// dashboard's My times does when she moves a class there. Pure rules, no database (server/api.mjs followClassHours
// reads and saves them). Hours: {0..6: [{start, end}]} (the experts dashboard's xd_hours); week: {0..6: ['HH:MM']}
// (the start times the app books, professionals.day_slots).
import { toMin, fromMin } from './dates.js';
import { classTimes } from './catalog.js';

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const STEPS = [15, 20, 30, 45, 60, 90, 120];
const same = (a, b) => a.start === b.start && a.end === b.end;
const holds = (list, t) => list.some((r) => toMin(r.start) <= toMin(t.start) && toMin(t.end) <= toMin(r.end));

// Ranges sorted, the ones that touch or overlap joined.
export function joinRanges(list) {
  const out = [];
  for (const r of [...list].sort((a, b) => a.start.localeCompare(b.start))) {
    const last = out.at(-1);
    if (last && toMin(r.start) <= toMin(last.end)) { if (toMin(r.end) > toMin(last.end)) last.end = r.end; } else out.push({ ...r });
  }
  return out;
}

// The start times in the ranges, every `step` minutes, each with a whole session inside.
export function slotsFromHours(ranges, step) {
  const out = new Set();
  for (const r of ranges ?? []) for (let m = toMin(r.start); m + step <= toMin(r.end); m += step) out.add(fromMin(m));
  return [...out].sort();
}

// The usual gap between start times (the session length she works in); 60 when unclear.
export function guessStep(week) {
  const seen = new Map();
  for (const times of Object.values(week ?? {})) {
    const m = [...(times ?? [])].sort().map(toMin);
    for (let i = 1; i < m.length; i++) { const g = m[i] - m[i - 1]; if (STEPS.includes(g)) seen.set(g, (seen.get(g) ?? 0) + 1); }
  }
  return [...seen].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 60;
}

// Start times back to ranges: times one step apart make one range.
export function hoursFromSlots(times, step) {
  const out = [];
  for (const m of [...(times ?? [])].sort().map(toMin)) {
    const last = out.at(-1);
    if (last && m === last.lastStart + step) { last.lastStart = m; last.end = m + step; } else out.push({ start: m, lastStart: m, end: m + step });
  }
  return out.map((r) => ({ start: fromMin(r.start), end: fromMin(r.end) }));
}

// Her week as the app books it: each working day its own times (dayslots), else the shared slots.
export const weekOf = (workDays, slots, daySlots) => Object.fromEntries(DAYS.map((d) => [d, (workDays ?? []).includes(d) ? [...(daySlots?.[d] ?? slots ?? [])].sort() : []]));

// Her hours: the ranges she typed in My times while they still give the week the app has, else worked out from it.
export function hoursOf(week, saved) {
  if (saved?.hours && DAYS.every((d) => JSON.stringify(slotsFromHours(saved.hours[d] ?? [], saved.step)) === JSON.stringify(week[d] ?? []))) {
    return { hours: Object.fromEntries(DAYS.map((d) => [d, (saved.hours[d] ?? []).map((r) => ({ start: r.start, end: r.end }))])), step: saved.step };
  }
  const step = guessStep(week);
  return { hours: Object.fromEntries(DAYS.map((d) => [d, hoursFromSlots(week[d], step)])), step };
}

// The class times before and after, paired up: [{from, to}] (from null: a time added; to null: a time taken away).
// Same number of times: the first with the first, and so on (times are kept sorted), the unchanged ones left out.
export function classMoves(before, after) {
  const a = classTimes(before), b = classTimes(after), out = [];
  const gone = a.filter((t) => !b.some((x) => same(x, t))), added = b.filter((t) => !a.some((x) => same(x, t)));
  for (let i = 0; i < Math.max(gone.length, added.length); i++) out.push({ from: gone[i] ?? null, to: added[i] ?? null });
  return out;
}

// Her hours with the class's new times: on each day the class ran, a range that was exactly an old class time becomes
// the new one (or goes, if the class no longer runs that day or at that time); on each day it runs, a new time not in
// her hours yet is added (joined with the hours around it). Hours she kept apart from the class stay as they are.
// -> the new hours, or null when nothing changes.
export function hoursForClassChange(hours, before, after) {
  const moves = classMoves(before, after), was = before?.days ?? [], now = after?.days ?? [];
  const daysMoved = [...new Set([...was, ...now])].filter((d) => !(was.includes(d) && now.includes(d)));
  if (!moves.length && !daysMoved.length) return null;
  const out = { ...hours };
  for (const d of DAYS) {
    let list = (hours?.[d] ?? []).map((r) => ({ ...r }));
    const runs = now.includes(d);
    if (was.includes(d)) {
      const changed = runs ? moves.filter((m) => m.from) : classTimes(before).map((t) => ({ from: t, to: null }));
      for (const m of changed) list = list.flatMap((r) => (same(r, m.from) ? (m.to ? [{ ...m.to }] : []) : [r]));
    }
    if (runs) for (const t of classTimes(after)) if (!holds(joinRanges(list), t) && (!was.includes(d) || moves.some((m) => m.to && same(m.to, t)))) list = joinRanges([...list, { ...t }]);
    out[d] = list.sort((a, b) => a.start.localeCompare(b.start));
  }
  return DAYS.every((d) => JSON.stringify(out[d] ?? []) === JSON.stringify(hours?.[d] ?? [])) ? null : out;
}
