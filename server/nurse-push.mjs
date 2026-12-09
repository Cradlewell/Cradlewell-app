// Phone notifications for the Cradlewell nurse app, sent through Expo's push service.
// The nurse app saves its Expo push token after sign-in (POST /api/app/nurse/device, table nurse_devices).
// nurseAlertPass runs every minute (see startAutoCover in api.mjs): it works out what each nurse is due (dueAlerts)
// and records each alert in nurse_alerts before sending it (unique key), so a restart or a second server never sends one twice.
// Test servers (CRADLEWELL_MAIL_TEST=1) send nothing: the messages are kept in testPushes for the tests.
import { db } from './db.mjs';
import { addDays, fmtTime, fmtDateRuns } from '../src/lib/dates.js';
import { dueAlerts } from '../src/lib/nurse-alerts.js';

const EXPO_PUSH = 'https://exp.host/--/api/v2/push/send';
export const testPushes = [];
export const validPushToken = (t) => /^Expo(nent)?PushToken\[[\w-]{1,200}\]$/.test(String(t ?? ''));

// One notification for one or more visits of the same nurse, booking and kind.
function message(kind, visits) {
  const v = visits[0];
  if (kind === 'new') {
    return { title: visits.length > 1 ? `${visits.length} new visits assigned` : 'New visit assigned',
      body: `${v.family}, ${fmtDateRuns(visits.map((x) => x.date))}, ${fmtTime(v.start)} – ${fmtTime(v.end)}.` };
  }
  if (kind === 'check-in') return { title: `Visit at ${fmtTime(v.start)}`, body: `Ask ${v.family} for the check-in PIN and enter it in the app to start the shift.` };
  return { title: `Visit ends at ${fmtTime(v.end)}`, body: `Ask ${v.family} for the check-out PIN and enter it in the app to end the shift.` };
}

// Expo takes up to 100 messages per request. A phone that no longer takes notifications is forgotten.
async function send(messages) {
  if (process.env.CRADLEWELL_MAIL_TEST === '1') { testPushes.push(...messages); return; }
  for (let i = 0; i < messages.length; i += 100) {
    const batch = messages.slice(i, i + 100);
    const r = await fetch(EXPO_PUSH, {
      method: 'POST', body: JSON.stringify(batch), signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Cradlewell app' },
    });
    if (!r.ok) throw new Error(`Expo push answered ${r.status}`);
    const { data = [] } = await r.json();
    const gone = batch.filter((_, k) => data[k]?.details?.error === 'DeviceNotRegistered').map((m) => m.to);
    if (gone.length) await db().query('DELETE FROM nurse_devices WHERE token IN (?)', [gone]);
  }
}

// Sends what is due now. Answers the messages sent.
export async function nurseAlertPass(now) {
  const from = addDays(now.date, -1); // a night shift from yesterday may still be going
  const [rows] = await db().query(`SELECT s.booking_id, s.date, s.start, s.end, s.nurse_id, cu.name AS family, c.checked_in_at, c.checked_out_at
    FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date LEFT JOIN customers cu ON cu.id = s.customer_id
    WHERE s.date >= ? ORDER BY s.date, s.start`, [from]);
  const due = dueAlerts(rows.map((r) => ({ bookingId: r.booking_id, date: r.date, start: r.start, end: r.end, nurseId: r.nurse_id,
    family: r.family ?? 'the family', checkedIn: !!r.checked_in_at, checkedOut: !!r.checked_out_at })), now);
  if (!due.length) return [];
  const key = (a) => `${a.bookingId}|${a.date}|${a.nurseId}|${a.kind}`;
  const [done] = await db().query('SELECT booking_id, date, nurse_id, kind FROM nurse_alerts WHERE date >= ?', [from]);
  const sent = new Set(done.map((d) => key({ bookingId: d.booking_id, date: d.date, nurseId: d.nurse_id, kind: d.kind })));
  const mine = [];
  for (const a of due.filter((x) => !sent.has(key(x)))) {
    const [r] = await db().query('INSERT IGNORE INTO nurse_alerts (booking_id, date, nurse_id, kind, sent_at) VALUES (?,?,?,?,NOW())', [a.bookingId, a.date, a.nurseId, a.kind]);
    if (r.affectedRows === 1) mine.push(a); // another server process may have taken it
  }
  if (!mine.length) return [];
  // Only phones of nurses approved on the nurse app's server (her last sign-in).
  const [devices] = await db().query("SELECT d.token, d.nurse_id FROM nurse_devices d JOIN nurse_app_links l ON l.nurse_id = d.nurse_id AND l.state = 'approved' WHERE d.nurse_id IN (?)", [[...new Set(mine.map((a) => a.nurseId))]]);
  // New visits of one booking go in one message; reminders are one per visit.
  const groups = new Map();
  for (const a of mine) {
    const g = `${a.nurseId}|${a.kind}|${a.bookingId}|${a.kind === 'new' ? '' : a.date}`;
    groups.set(g, [...(groups.get(g) ?? []), a]);
  }
  const messages = [...groups.values()].flatMap((vs) => devices.filter((d) => d.nurse_id === vs[0].nurseId).map((d) => ({
    to: d.token, ...message(vs[0].kind, vs), sound: 'default', channelId: 'default', priority: 'high',
    data: { kind: vs[0].kind, bookingId: vs[0].bookingId, date: vs[0].date },
  })));
  try {
    if (messages.length) await send(messages);
  } catch (e) { // not sent: tried again next minute
    for (const a of mine) await db().query('DELETE FROM nurse_alerts WHERE booking_id = ? AND date = ? AND nurse_id = ? AND kind = ?', [a.bookingId, a.date, a.nurseId, a.kind]);
    throw e;
  }
  await db().query('DELETE FROM nurse_alerts WHERE date < ?', [addDays(now.date, -30)]);
  return messages;
}
