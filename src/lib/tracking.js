// Live nurse tracking: the family sees where their nurse is on a map before the visit. Rules (decided 2026-12-12):
//  - Starting point: where the nurse sets out from, saved once from her phone's GPS the first time her app is open
//    within 2 hours before a shift (and before she checks in). It is kept and used for every day and every family.
//    Families never see it on the map, only how far away it is.
//  - Live position: from 1 hour before the shift starts until she checks in at the family's home (she has arrived);
//    the app sends her phone's GPS position. If she never checks in, tracking stops 2 hours after the shift's end.
// Used by the server (which decides) and by the app (to show the Track button and the nurse's "Sharing" note).
import { absMin, shiftEndAbs } from './dates.js';

export const START_SAVE_BEFORE_MIN = 120;
export const TRACK_BEFORE_MIN = 60;
export const TRACK_AFTER_END_MIN = 120;

// Live tracking is on for this shift ({ date, start, end }) now.
export function trackOpen(s, checkedInAt, now) {
  if (checkedInAt) return false;
  const n = absMin(now.date, now.time);
  return n >= absMin(s.date, s.start) - TRACK_BEFORE_MIN && n < shiftEndAbs(s.date, s.start, s.end) + TRACK_AFTER_END_MIN;
}

// The nurse's starting point may be saved now (she has not set out for this shift yet).
export function startSaveOpen(s, checkedInAt, now) {
  if (checkedInAt) return false;
  const n = absMin(now.date, now.time);
  const start = absMin(s.date, s.start);
  return n >= start - START_SAVE_BEFORE_MIN && n < start;
}

// The nearest point on a route line ([{ lat, lng }]) to p: { point, offM (metres from the line), leftM (metres of route
// still to go from there), k (the segment it is on: the route still to go is point, then line[k + 1] onwards) }.
// GPS jumps between buildings; the family's map shows her on the road instead. offM also tells when she left the route.
export function snapToRoute(p, line) {
  if (!line?.length) return null;
  const mPerLat = 111320; const mPerLng = 111320 * Math.cos(p.lat * Math.PI / 180);
  const xy = (q) => [(q.lng - p.lng) * mPerLng, (q.lat - p.lat) * mPerLat]; // metres, p at (0, 0)
  let best = null; let along = 0;
  for (let k = 0; k < line.length - 1; k++) {
    const [ax, ay] = xy(line[k]); const [bx, by] = xy(line[k + 1]);
    const dx = bx - ax; const dy = by - ay; const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const cx = ax + t * dx; const cy = ay + t * dy; const d = Math.hypot(cx, cy);
    if (!best || d < best.offM) best = { offM: d, k, at: along + t * Math.sqrt(len2), point: { lat: p.lat + cy / mPerLat, lng: p.lng + cx / mPerLng } };
    along += Math.sqrt(len2);
  }
  if (!best) return { point: line[0], offM: distanceKm(p, line[0]) * 1000, leftM: 0, k: 0 };
  return { point: best.point, offM: best.offM, leftM: Math.max(0, along - best.at), k: best.k };
}

// Where the visit stands for the family's map: 'checked_in' | 'starting' (no live position yet) | 'reached' | 'arriving' | 'on_the_way'.
export function tripStatus({ checkedIn, live, leftM, sec }) {
  if (checkedIn) return 'checked_in';
  if (!live) return 'starting';
  if (leftM != null && leftM <= 100) return 'reached';
  if ((sec != null && sec <= 180) || (leftM != null && leftM <= 400)) return 'arriving';
  return 'on_the_way';
}

// Straight-line distance in km between two { lat, lng }.
export function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
