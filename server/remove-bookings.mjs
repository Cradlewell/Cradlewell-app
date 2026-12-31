// Removing bookings completely (test or mistaken ones): the booking and every row about it, after saving all of them
// to ~/cradlewell-backups/. Used by scripts/remove-booking.mjs and by one-time clean-ups when the server starts (db.mjs).
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Every table that refers to a booking; tables an older server has not made yet are left out.
const TABLES = ['nurse_shifts', 'sessions', 'payments', 'payment_orders', 'shift_checks', 'nurse_arrivals', 'nurse_pin_tries', 'nurse_alerts',
  'cover_alerts', 'visit_ratings', 'visit_rating_skips', 'replacement_requests', 'travel_claims', 'messages'];
export async function bookingTables(conn) {
  const have = new Set((await conn.query('SHOW TABLES'))[0].map((r) => Object.values(r)[0]));
  return TABLES.filter((t) => have.has(t));
}

// Saves every row of these bookings to a backup file, then removes them all in one transaction (all or nothing).
// Answers the backup file's path.
export async function removeBookings(conn, ids, label = ids.join('-')) {
  if (!ids.length) return null;
  const tables = await bookingTables(conn);
  const at = new Date().toISOString();
  const backup = { database: (await conn.query('SELECT DATABASE() AS d'))[0][0].d, at, tables: {} };
  backup.tables.bookings = (await conn.query('SELECT * FROM bookings WHERE id IN (?)', [ids]))[0];
  for (const t of tables) backup.tables[t] = (await conn.query(`SELECT * FROM ${t} WHERE booking_id IN (?)`, [ids]))[0];
  const dir = join(homedir(), 'cradlewell-backups');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `remove-booking-${label}-${at.replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify(backup, (k, v) => (v?.type === 'Buffer' ? { base64: Buffer.from(v.data).toString('base64') } : v)));
  await conn.beginTransaction();
  try {
    for (const t of tables) await conn.query(`DELETE FROM ${t} WHERE booking_id IN (?)`, [ids]);
    await conn.query('DELETE FROM bookings WHERE id IN (?)', [ids]);
    await conn.query("UPDATE meta SET v = v + 1 WHERE k = 'version'"); // open apps and dashboards reload
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  }
  return file;
}

// Every booking, then every class, nurse shift, payment and payment order left without one, and the experts
// dashboard's attendance marks (their classes are gone). Same backup first. Answers the backup files, or null.
export async function removeAllBookings(conn, label = 'all') {
  const ids = (await conn.query('SELECT id FROM bookings'))[0].map((r) => r.id);
  const file = await removeBookings(conn, ids, label);
  const have = new Set((await conn.query('SHOW TABLES'))[0].map((r) => Object.values(r)[0]));
  const backup = {};
  for (const t of ['sessions', 'nurse_shifts', 'payments', 'payment_orders', 'xd_attendance']) if (have.has(t)) backup[t] = (await conn.query(`SELECT * FROM ${t}`))[0];
  if (!Object.values(backup).some((rows) => rows.length)) return file;
  const at = new Date().toISOString();
  const dir = join(homedir(), 'cradlewell-backups');
  mkdirSync(dir, { recursive: true });
  const more = join(dir, `remove-${label}-leftovers-${at.replace(/[:.]/g, '-')}.json`);
  writeFileSync(more, JSON.stringify({ database: (await conn.query('SELECT DATABASE() AS d'))[0][0].d, at, tables: backup }));
  await conn.beginTransaction();
  try {
    for (const t of Object.keys(backup)) await conn.query(`DELETE FROM ${t}`);
    await conn.query("UPDATE meta SET v = v + 1 WHERE k = 'version'");
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  }
  return file ? `${file} and ${more}` : more;
}
