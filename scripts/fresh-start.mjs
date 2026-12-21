// One-time fresh start before going live: deletes every customer and everything about them (bookings, visits, expert
// sessions, payments and invoices, chats, ratings, requests) and restarts the numbers:
//   invoices INV-000072 (COMPANY.firstInvoiceNo), bookings CW-BK-0001, customers CW-C-0001.
// Nurses, experts, services, packages, offers, nurse leave and app install counts are kept.
//
//   node scripts/fresh-start.mjs          shows what would be deleted (changes nothing)
//   node scripts/fresh-start.mjs --yes    saves every row it deletes to ~/cradlewell-backups/, then deletes
//
// Stop the server first (pm2 stop cradlewell) and start it again afterwards. Nothing is sent to Cal.com or Razorpay:
// upcoming Cal.com sessions it lists must be cancelled there by hand.
import mysql from 'mysql2/promise';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { config } from '../server/db.mjs';
import { COMPANY } from '../src/config.js';

const yes = process.argv.includes('--yes');
const conn = await mysql.createConnection({ ...config, dateStrings: true });

// Every customer row goes; messages only those for families or about a booking (nurse-only messages stay).
// A table the server has not made yet (an older version) is skipped.
const have = new Set((await conn.query('SHOW TABLES'))[0].map((r) => Object.values(r)[0]));
const ALL = ['customers', 'bookings', 'payments', 'payment_orders', 'sessions', 'nurse_shifts', 'shift_checks', 'nurse_arrivals',
  'cover_alerts', 'visit_ratings', 'visit_rating_skips', 'replacement_requests', 'enquiries', 'booking_steps', 'customer_devices',
  'chat_files', 'chat_messages', 'sms_codes'].filter((t) => have.has(t));
if (!have.has('customers') || !have.has('meta')) { console.error(`"${config.database}" is not a Cradlewell database.`); process.exit(1); }
const MESSAGES = "recipient_kind = 'family' OR booking_id IS NOT NULL";

const count = async (sql) => (await conn.query(sql))[0][0].n;
console.log(`Database "${config.database}" on ${config.host}:${config.port}\n`);
const counts = {};
for (const t of ALL) counts[t] = await count(`SELECT COUNT(*) AS n FROM ${t}`);
counts.messages = await count(`SELECT COUNT(*) AS n FROM messages WHERE ${MESSAGES}`);
for (const [t, n] of Object.entries(counts)) console.log(`  ${t.padEnd(22)} ${n} row${n === 1 ? '' : 's'}`);
const [cal] = await conn.query(`SELECT id, date, start FROM sessions WHERE status = 'confirmed' AND date >= CURDATE() AND JSON_EXTRACT(data, '$.calUid') IS NOT NULL ORDER BY date, start`);
if (cal.length) console.log(`\n  ${cal.length} upcoming expert session(s) are booked in Cal.com: cancel them there by hand.`);
console.log(`\nAfter the fresh start: next invoice INV-${String(COMPANY.firstInvoiceNo).padStart(6, '0')}, next booking CW-BK-0001, next customer CW-C-0001.`);

if (!yes) {
  console.log('\nNothing was changed. To delete all of the above, stop the server (pm2 stop cradlewell) and run:\n  node scripts/fresh-start.mjs --yes');
  await conn.end();
  process.exit(0);
}

// Backup first: every row that is about to be deleted, as JSON (chat files as base64).
const backup = { database: config.database, at: new Date().toISOString(), tables: {} };
for (const t of ALL) backup.tables[t] = (await conn.query(`SELECT * FROM ${t}`))[0];
backup.tables.messages = (await conn.query(`SELECT * FROM messages WHERE ${MESSAGES}`))[0];
backup.tables.meta = (await conn.query("SELECT * FROM meta WHERE k IN ('booking-seq', 'account-seq')"))[0];
backup.tables.invoice_series = (await conn.query('SELECT * FROM invoice_series'))[0];
const dir = join(homedir(), 'cradlewell-backups');
mkdirSync(dir, { recursive: true });
const file = join(dir, `fresh-start-${config.database}-${backup.at.replace(/[:.]/g, '-')}.json`);
writeFileSync(file, JSON.stringify(backup, (k, v) => (v?.type === 'Buffer' ? { base64: Buffer.from(v.data).toString('base64') } : v)));
console.log(`\nBackup saved: ${file}`);

await conn.beginTransaction();
try {
  for (const t of ALL) await conn.query(`DELETE FROM ${t}`);
  await conn.query(`DELETE FROM messages WHERE ${MESSAGES}`);
  await conn.query('UPDATE app_installs SET customer_id = NULL'); // install counts stay, not who it was
  await conn.query("UPDATE meta SET v = 0 WHERE k = 'booking-seq'");
  await conn.query("INSERT INTO meta (k, v) VALUES ('account-seq', 10000) ON DUPLICATE KEY UPDATE v = 10000");
  await conn.query("DELETE FROM invoice_series WHERE fy = 'INV'"); // the next invoice is COMPANY.firstInvoiceNo
  await conn.query("UPDATE meta SET v = v + 1 WHERE k = 'version'"); // open apps and dashboards reload
  await conn.commit();
} catch (e) {
  await conn.rollback();
  console.error('Nothing was deleted:', e.message);
  process.exit(1);
}
await conn.end();
console.log('Done. Start the server again: pm2 start cradlewell');
process.exit(0);
