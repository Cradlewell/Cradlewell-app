// Which phone notifications a nurse is due (server/nurse-push.mjs sends each one once, kept in nurse_alerts).
//   'new'       a visit assigned to her that has not ended (new booking, backup or replacement)
//   'check-in'  from 30 minutes before the start until the end, while she has not checked in
//   'check-out' from 30 minutes before the end until the end, once she has checked in and not yet out
// visits: { bookingId, date, start, end, nurseId, checkedIn, checkedOut, ... }. now: { date, time } (India time).
import { absMin, pinOpensAbs } from './dates.js';
import { NURSE_REMIND_BEFORE_MIN } from '../config.js';

export function dueAlerts(visits, now) {
  const at = absMin(now.date, now.time);
  const due = [];
  for (const v of visits) {
    const end = pinOpensAbs(v, 'check-out', 0);
    if (end <= at || v.checkedOut) continue;
    if (!v.checkedIn) due.push({ ...v, kind: 'new' });
    if (!v.checkedIn && at >= pinOpensAbs(v, 'check-in', NURSE_REMIND_BEFORE_MIN)) due.push({ ...v, kind: 'check-in' });
    if (v.checkedIn && at >= end - NURSE_REMIND_BEFORE_MIN) due.push({ ...v, kind: 'check-out' });
  }
  return due;
}
