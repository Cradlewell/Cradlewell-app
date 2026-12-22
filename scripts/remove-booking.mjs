// Removes bookings completely: the booking, its nurse shifts and visits, payment and invoice, check-ins, ratings,
// replacement requests, alerts and messages about it. For test or mistaken bookings; families' real bookings are
// cancelled in the app instead.
//
//   node scripts/remove-booking.mjs --nurse malli          lists that nurse's bookings (changes nothing)
//   node scripts/remove-booking.mjs CW-BK-0030             shows what would be removed (changes nothing)
//   node scripts/remove-booking.mjs CW-BK-0030 --yes       saves every row to ~/cradlewell-backups/, then removes them
//
// A booking paid through Razorpay (real money) is refused unless --real-payment is added: refund it in Razorpay first.
// The server can keep running: open apps and dashboards reload by themselves.
import mysql from 'mysql2/promise';
import { config } from '../server/db.mjs';
import { bookingTables, removeBookings } from '../server/remove-bookings.mjs';

const args = process.argv.slice(2);
const yes = args.includes('--yes');
const realOk = args.includes('--real-payment');
const nurseAt = args.indexOf('--nurse');
const nurseName = nurseAt >= 0 ? args[nurseAt + 1] : null;
const ids = args.filter((a, i) => /^CW-BK-\d+$/i.test(a) && (nurseAt < 0 || i !== nurseAt + 1)).map((a) => a.toUpperCase());
const conn = await mysql.createConnection({ ...config, dateStrings: true });
const have = new Set((await conn.query('SHOW TABLES'))[0].map((r) => Object.values(r)[0]));
if (!have.has('bookings') || !have.has('meta')) { console.error(`"${config.database}" is not a Cradlewell database.`); process.exit(1); }
console.log(`Database "${config.database}" on ${config.host}:${config.port}\n`);
const q = async (sql, v) => (await conn.query(sql, v))[0];
const done = async (code = 0) => { await conn.end(); process.exit(code); };

// --nurse: list her bookings (by name or ID), nothing else.
if (nurseName) {
  const nurses = await q("SELECT id, name FROM professionals WHERE kind = 'nurse' AND (id = ? OR name LIKE ?)", [nurseName, `%${nurseName}%`]);
  if (!nurses.length) { console.log(`No nurse called "${nurseName}".`); await done(); }
  for (const n of nurses) {
    const rows = await q(`SELECT b.id, b.customer_id, c.name AS family, b.status, b.payment_status, b.start_date, b.end_date, b.amount
      FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id
      WHERE b.pro_id = ? OR b.id IN (SELECT booking_id FROM nurse_shifts WHERE nurse_id = ?) ORDER BY b.start_date`, [n.id, n.id]);
    console.log(`${n.name} (${n.id}): ${rows.length} booking${rows.length === 1 ? '' : 's'}`);
    for (const b of rows) console.log(`  ${b.id}  ${b.family ?? b.customer_id}  ${b.start_date} to ${b.end_date}  ₹${b.amount}  ${b.status}, ${b.payment_status}`);
  }
  console.log('\nTo see what removing one would delete: node scripts/remove-booking.mjs <booking ID>');
  await done();
}
if (!ids.length) { console.log('Give a booking ID (e.g. CW-BK-0030), or --nurse <name> to list a nurse\'s bookings.'); await done(1); }

const TABLES = await bookingTables(conn);
for (const id of ids) {
  const [b] = await q('SELECT b.*, c.name AS family FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id WHERE b.id = ?', [id]);
  if (!b) { console.log(`${id}: no such booking.`); await done(1); }
  const pays = await q('SELECT id, amount, invoice_no, gateway FROM payments WHERE booking_id = ?', [id]);
  console.log(`${id}  ${b.family ?? b.customer_id}  ${b.start_date} to ${b.end_date}  ₹${b.amount}  ${b.status}, ${b.payment_status}`);
  for (const p of pays) console.log(`  payment ${p.id}  ₹${p.amount}  ${p.invoice_no ? `invoice ${p.invoice_no}` : 'no invoice'}  ${p.gateway === 'razorpay' ? 'REAL (Razorpay)' : 'simulated'}`);
  if (pays.some((p) => p.gateway === 'razorpay') && !realOk) {
    console.log('\n  Paid with real money through Razorpay. Refund it in Razorpay first, then add --real-payment to remove it.');
    await done(1);
  }
  for (const t of TABLES) {
    const rows = await q(`SELECT * FROM ${t} WHERE booking_id = ?`, [id]);
    if (rows.length) console.log(`  ${t.padEnd(22)} ${rows.length} row${rows.length === 1 ? '' : 's'}`);
  }
}
if (!yes) {
  console.log(`\nNothing was changed. To remove ${ids.length === 1 ? 'it' : 'them'}: node scripts/remove-booking.mjs ${ids.join(' ')} --yes`);
  await done();
}

try {
  console.log(`\nBackup saved: ${await removeBookings(conn, ids)}`);
} catch (e) {
  console.error('Nothing was removed:', e.message);
  await done(1);
}
console.log(`Removed ${ids.join(', ')}.`);
await done();
