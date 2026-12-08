// Date helpers. All dates are IST calendar dates as 'YYYY-MM-DD' strings and all
// times are IST wall-clock 'HH:MM' strings, so the device timezone never matters.
import { TIMEZONE } from '../config.js';

const pad = (n) => String(n).padStart(2, '0');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function toUTC(d) {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}
function fromUTC(dt) {
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
export function addDays(d, n) {
  const t = toUTC(d);
  t.setUTCDate(t.getUTCDate() + n);
  return fromUTC(t);
}
export const dow = (d) => toUTC(d).getUTCDay();
export const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 86400000);
export function datesBetween(a, b) {
  const out = [];
  for (let d = a; d <= b; d = addDays(d, 1)) out.push(d);
  return out;
}

export function toMin(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
export function fromMin(m) {
  const x = ((m % 1440) + 1440) % 1440;
  return `${pad(Math.floor(x / 60))}:${pad(x % 60)}`;
}
export function fmtTime(t) {
  let [h, m] = t.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${pad(m)} ${ap}`;
}
export const fmtTimeRange = (a, b) => `${fmtTime(a)} – ${fmtTime(b)}`;

export function fmtDate(d, style = 'medium') {
  const t = toUTC(d);
  const day = t.getUTCDate();
  const mon = MONTHS[t.getUTCMonth()];
  const wd = DAYS[t.getUTCDay()];
  switch (style) {
    case 'long': return `${wd}, ${day} ${mon}`; // Thursday, 3 December
    case 'full': return `${day} ${mon} ${t.getUTCFullYear()}`; // 3 December 2026
    case 'short': return `${day} ${mon.slice(0, 3)}`; // 3 Dec
    case 'weekdayShort': return wd.slice(0, 3); // Thu
    case 'monthYear': return `${mon} ${t.getUTCFullYear()}`;
    default: return `${wd.slice(0, 3)}, ${day} ${mon.slice(0, 3)} ${t.getUTCFullYear()}`; // Thu, 3 Dec 2026
  }
}

// "7–9 December", "28 December – 2 January"
export function fmtRange(a, b) {
  if (a === b) return `${toUTC(a).getUTCDate()} ${MONTHS[toUTC(a).getUTCMonth()]}`;
  const A = toUTC(a), B = toUTC(b);
  if (A.getUTCMonth() === B.getUTCMonth() && A.getUTCFullYear() === B.getUTCFullYear()) {
    return `${A.getUTCDate()}–${B.getUTCDate()} ${MONTHS[B.getUTCMonth()]}`;
  }
  return `${A.getUTCDate()} ${MONTHS[A.getUTCMonth()]} – ${B.getUTCDate()} ${MONTHS[B.getUTCMonth()]}`;
}

// Collapses a sorted list of dates into readable runs: "7–9 December, 12 December".
export function fmtDateRuns(dates) {
  const sorted = [...dates].sort();
  const runs = [];
  for (const d of sorted) {
    const last = runs[runs.length - 1];
    if (last && diffDays(last[1], d) === 1) last[1] = d;
    else runs.push([d, d]);
  }
  return runs.map(([a, b]) => fmtRange(a, b)).join(', ');
}

// Real current IST date/time (used outside demo mode).
export function realNowIST() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t).value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

// Schedule tab bucket relative to "today".
// Absolute minute index, used to compare times across days (night shifts cross midnight).
export const absMin = (date, time) => diffDays('2000-01-01', date) * 1440 + toMin(time);
// When a nurse shift ends, as absMin (a night shift ends the next morning).
export const shiftEndAbs = (date, start, end) => absMin(date, end) + (toMin(end) <= toMin(start) ? 1440 : 0);
// When a visit's check-in or check-out PIN opens, as absMin.
export const pinOpensAbs = (s, step, before) => (step === 'check-in' ? absMin(s.date, s.start) : shiftEndAbs(s.date, s.start, s.end)) - before;

// Weeks for a month calendar: array of 7-length arrays of 'YYYY-MM-DD' or null.
export function monthGrid(year, month /* 1-12 */) {
  const first = `${year}-${pad(month)}-01`;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lead = (dow(first) + 6) % 7; // Monday-first
  const cells = Array(lead).fill(null);
  for (let i = 0; i < days; i++) cells.push(addDays(first, i));
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
