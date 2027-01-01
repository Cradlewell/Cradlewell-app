// MySQL connection, schema and first-run seed for the Cradlewell admin dashboard.
// Settings come from environment variables or .env.local (never committed):
//   MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE, ADMIN_PASSWORD
// Defaults match the private dev server started by `npm run db` (127.0.0.1:3307, root, no password).
import { readFileSync, existsSync, appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import professionals from '../src/data/professionals.js';
import nurses from '../src/data/nurses.js';
import { buildSeed } from '../src/lib/seed.js';
import packageData from '../src/data/packages.js';
import { removeAllBookings, removeBookings } from './remove-bookings.mjs';
import { DEMO_MEET_URL } from '../src/config.js';

// --- settings ---------------------------------------------------------------------------
// The project folder's .env.local, wherever the server is started from (another folder must not make new secrets).
export const ENV_FILE = fileURLToPath(new URL('../.env.local', import.meta.url));
if (existsSync(ENV_FILE)) {
  for (const line of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
if (!process.env.ADMIN_EMAIL) console.log(`Set ADMIN_EMAIL in ${ENV_FILE} to sign in to the admin dashboard.`);
if (!process.env.ADMIN_PASSWORD) {
  process.env.ADMIN_PASSWORD = randomBytes(6).toString('base64url');
  appendFileSync(ENV_FILE, `\n# Admin dashboard password (local only, not committed)\nADMIN_PASSWORD=${process.env.ADMIN_PASSWORD}\n`);
  console.log(`Created an admin dashboard password and saved it in ${ENV_FILE}.`);
}

export const config = {
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_PORT || 3307),
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
  database: process.env.MYSQL_DATABASE || 'cradlewell',
};

// --- schema -----------------------------------------------------------------------------
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (k VARCHAR(40) PRIMARY KEY, v BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS professionals (
    id VARCHAR(20) PRIMARY KEY,
    kind ENUM('expert','nurse') NOT NULL,
    name VARCHAR(80) NOT NULL,
    role VARCHAR(30) NOT NULL,
    designation VARCHAR(80) NOT NULL,
    qualification VARCHAR(120) NOT NULL DEFAULT '',
    experience INT NOT NULL DEFAULT 0,
    photo VARCHAR(255) NULL,
    phone VARCHAR(20) NULL,
    email VARCHAR(120) NULL,
    languages JSON NOT NULL, specialisations JSON NOT NULL, education JSON NOT NULL, certifications JSON NOT NULL,
    about TEXT NULL,
    verified TINYINT(1) NOT NULL DEFAULT 0,
    active TINYINT(1) NOT NULL DEFAULT 1,
    cal_url VARCHAR(255) NULL COMMENT 'Cal.com booking link (later: real availability sync)',
    mode VARCHAR(60) NULL, services JSON NULL, work_days JSON NULL, slots JSON NULL,
    skills JSON NULL, shift_types JSON NULL, weekly_off JSON NULL,
    prices JSON NULL COMMENT 'expert only: {optionId: rupees}, her own price for every paid option',
    sort_order INT NOT NULL DEFAULT 0,
    sample TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'built-in fictional demo profile',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`,
  // Packages edited or added in the admin dashboard, on top of the built-in ones in src/data/packages.js. kind:
  // 'nursing' or 'pregnancy' (data: the changed fields of a built-in package, or all of a new one), or
  // 'pregnancy-prices' (the session prices inside pregnancy packages). Never deleted: past bookings keep them.
  `CREATE TABLE IF NOT EXISTS package_edits (
    id VARCHAR(40) PRIMARY KEY,
    kind VARCHAR(20) NOT NULL,
    data JSON NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`,
  // Expert services added in the admin dashboard (the built-in ones are in src/data). Never deleted: past
  // bookings keep their name; an inactive one cannot be booked.
  `CREATE TABLE IF NOT EXISTS custom_services (
    id VARCHAR(40) PRIMARY KEY,
    name VARCHAR(60) NOT NULL,
    short VARCHAR(30) NOT NULL,
    about VARCHAR(300) NOT NULL DEFAULT '',
    pregnancy JSON NULL COMMENT '[from month, to month] or null',
    postpartum JSON NULL COMMENT 'baby age ids',
    options JSON NOT NULL COMMENT '[{id, label, sessions, duration, price, frequencyDays?, validityDays?}]',
    group_class JSON NULL COMMENT 'a group class at fixed weekly times: {days, start, end}; null for one-to-one',
    active TINYINT(1) NOT NULL DEFAULT 1,
    removed TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'removed in the dashboard: no longer booked on its own (kept for past bookings and packages)',
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`,
  // Offers: money off expert services between two dates, shown as a Home banner in the app (see src/lib/offers.js).
  `CREATE TABLE IF NOT EXISTS offers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(80) NOT NULL DEFAULT '' COMMENT 'optional for an uploaded banner image', text VARCHAR(160) NOT NULL DEFAULT '',
    services JSON NOT NULL COMMENT 'expert service ids',
    kind VARCHAR(10) NOT NULL COMMENT 'percent or amount', value INT NOT NULL,
    from_date DATE NOT NULL, to_date DATE NOT NULL,
    first_only TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'only for families with no booking yet',
    photo VARCHAR(80) NOT NULL DEFAULT 'care' COMMENT 'a banner photo name (assets/home/banners/<name>.jpg) or an uploaded assets/uploads/ path',
    shift VARCHAR(5) NOT NULL DEFAULT 'any' COMMENT 'nurse packages: any, day or night',
    image VARCHAR(80) NULL COMMENT 'a whole banner designed and uploaded in the dashboard (replaces headline and photo)',
    ratio VARCHAR(5) NOT NULL DEFAULT '3:2' COMMENT 'shape of an uploaded banner image: 16:9, 3:2, 4:3 or 1:1',
    active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS leaves (
    id INT AUTO_INCREMENT PRIMARY KEY,
    pro_id VARCHAR(20) NOT NULL,
    from_date DATE NOT NULL, to_date DATE NOT NULL,
    reason VARCHAR(120) NOT NULL DEFAULT 'Leave',
    kind ENUM('leave','absence') NOT NULL DEFAULT 'leave',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX (pro_id), FOREIGN KEY (pro_id) REFERENCES professionals(id) ON DELETE CASCADE
  )`,
  // Invoice numbers: the last one given out (one row, 'INV'), e.g. 72 for INV-000072.
  `CREATE TABLE IF NOT EXISTS invoice_series (fy CHAR(5) PRIMARY KEY, last_no INT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS payment_orders (
    order_id VARCHAR(40) NOT NULL PRIMARY KEY COMMENT 'Razorpay order ID',
    customer_id VARCHAR(20) NOT NULL, pay_key VARCHAR(60) NULL COMMENT 'the app''s key for this purchase',
    amount INT NOT NULL COMMENT 'paise', draft JSON NOT NULL COMMENT 'exactly what was priced: only this is booked',
    status VARCHAR(12) NOT NULL DEFAULT 'created' COMMENT 'created, paid or refunded',
    payment_id VARCHAR(40) NULL, booking_id VARCHAR(30) NULL, created_at BIGINT NOT NULL COMMENT 'milliseconds since 1970',
    INDEX (customer_id), INDEX (status, created_at)
  )`,
  `CREATE TABLE IF NOT EXISTS sms_codes (
    mobile VARCHAR(10) NOT NULL PRIMARY KEY,
    code_hash VARCHAR(64) NOT NULL COMMENT 'HMAC of the 6-digit sign-in code; the code itself is never stored',
    tries INT NOT NULL DEFAULT 0, sent_count INT NOT NULL DEFAULT 1,
    sent_at BIGINT NOT NULL, expires_at BIGINT NOT NULL COMMENT 'milliseconds since 1970'
  )`,
  `CREATE TABLE IF NOT EXISTS customers (
    id VARCHAR(20) PRIMARY KEY,
    name VARCHAR(80) NOT NULL, mobile VARCHAR(20) NULL, email VARCHAR(120) NULL, area VARCHAR(60) NULL,
    password_hash VARCHAR(200) NULL COMMENT 'scrypt; set when the customer signs up with a password',
    state JSON NOT NULL COMMENT 'profile, addresses, family, notifications, settings',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP COMMENT 'when the account was made (Reports page)',
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS bookings (
    id VARCHAR(30) PRIMARY KEY,
    customer_id VARCHAR(20) NOT NULL, type VARCHAR(10) NOT NULL, service_id VARCHAR(40) NOT NULL, pro_id VARCHAR(20) NOT NULL,
    option_label VARCHAR(120) NULL, amount INT NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL, payment_status VARCHAR(20) NULL,
    start_date DATE NULL, end_date DATE NULL, shift_type VARCHAR(10) NULL, extends_booking_id VARCHAR(30) NULL,
    created_at DATE NOT NULL, data JSON NOT NULL,
    INDEX (customer_id), INDEX (pro_id)
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id VARCHAR(40) PRIMARY KEY,
    booking_id VARCHAR(30) NOT NULL, customer_id VARCHAR(20) NOT NULL, pro_id VARCHAR(20) NOT NULL, service_id VARCHAR(40) NOT NULL,
    title VARCHAR(120) NOT NULL, date DATE NOT NULL, start CHAR(5) NOT NULL, end CHAR(5) NOT NULL,
    mode VARCHAR(10) NOT NULL, status VARCHAR(20) NOT NULL, data JSON NOT NULL,
    INDEX (date), INDEX (pro_id, date), INDEX (customer_id)
  )`,
  // One shift per nurse per day: the database itself refuses a double booking.
  `CREATE TABLE IF NOT EXISTS nurse_shifts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nurse_id VARCHAR(20) NOT NULL, date DATE NOT NULL, start CHAR(5) NOT NULL, end CHAR(5) NOT NULL, shift_type VARCHAR(10) NOT NULL,
    customer_id VARCHAR(20) NOT NULL, booking_id VARCHAR(30) NOT NULL,
    original_nurse_id VARCHAR(20) NULL, cover_reason VARCHAR(20) NULL,
    UNIQUE KEY one_shift_per_day (nurse_id, date), INDEX (booking_id), INDEX (customer_id)
  )`,
  // Nurse visits: when the nurse checked in and out with the family's PINs (nurse_shifts rows are rewritten on save).
  `CREATE TABLE IF NOT EXISTS shift_checks (
    booking_id VARCHAR(30) NOT NULL, date DATE NOT NULL,
    checked_in_at DATETIME NULL, checked_in_by VARCHAR(20) NULL,
    checked_out_at DATETIME NULL, checked_out_by VARCHAR(20) NULL,
    PRIMARY KEY (booking_id, date)
  )`,
  // The family's feedback on a nurse visit, asked as soon as she checks out (server/api.mjs). One per visit.
  // stars / improve / reason: Cradlewell overall (RATING_TOPICS keys; reason: their own words when they tick Other).
  // nurse_stars / nurse_improve / nurse_reason: the nurse herself (NURSE_TOPICS keys).
  `CREATE TABLE IF NOT EXISTS visit_ratings (
    booking_id VARCHAR(30) NOT NULL, date DATE NOT NULL,
    customer_id VARCHAR(20) NOT NULL, nurse_id VARCHAR(20) NOT NULL,
    stars TINYINT NOT NULL, choice VARCHAR(20) NULL, reason VARCHAR(500) NULL, created_ms BIGINT NOT NULL,
    PRIMARY KEY (booking_id, date), INDEX (nurse_id), INDEX (customer_id)
  )`,
  // Visits whose feedback the family cancelled: not asked again.
  `CREATE TABLE IF NOT EXISTS visit_rating_skips (
    booking_id VARCHAR(30) NOT NULL, date DATE NOT NULL, customer_id VARCHAR(20) NOT NULL, created_ms BIGINT NOT NULL,
    PRIMARY KEY (booking_id, date), INDEX (customer_id)
  )`,
  // Live nurse tracking (src/lib/tracking.js): her starting point (saved once) and her latest position while a visit's
  // tracking is on. One row per nurse; the latest position only, no trail. Times: milliseconds since 1970.
  `CREATE TABLE IF NOT EXISTS nurse_locations (
    nurse_id VARCHAR(20) PRIMARY KEY,
    start_lat DECIMAL(9,6) NULL, start_lng DECIMAL(9,6) NULL, start_ms BIGINT NULL,
    lat DECIMAL(9,6) NULL, lng DECIMAL(9,6) NULL, accuracy INT NULL, at_ms BIGINT NULL
  )`,
  // Chat between a family and a nurse who visits them (server/api.mjs). sender: 'family' | 'nurse'; read_ms: when the other side read it.
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id INT AUTO_INCREMENT PRIMARY KEY, customer_id VARCHAR(20) NOT NULL, nurse_id VARCHAR(20) NOT NULL, sender VARCHAR(6) NOT NULL,
    body VARCHAR(1000) NOT NULL, at_ms BIGINT NOT NULL, read_ms BIGINT NULL, INDEX chat_pair (customer_id, nurse_id, id),
    INDEX chat_nurse (nurse_id) COMMENT 'her app marks her waiting messages delivered on every call'
  )`,
  // A file sent in a chat (photo, PDF or Word file, up to 10 MB); its message's body is the file name. This server
  // deletes chat messages and their files 48 hours after they were sent (see sweepChats in api.mjs).
  `CREATE TABLE IF NOT EXISTS chat_files (
    message_id INT PRIMARY KEY, name VARCHAR(160) NOT NULL, type VARCHAR(120) NOT NULL, size INT NOT NULL, data MEDIUMBLOB NOT NULL
  )`,
  // The nurse reached the family's home (within 100 m, from her live position): tracking for that visit ends here.
  // Nurses check in on the nurse app's own server, so this is how the Cradlewell server knows she has arrived.
  `CREATE TABLE IF NOT EXISTS nurse_arrivals (
    booking_id VARCHAR(30) NOT NULL, date DATE NOT NULL, arrived_at DATETIME NOT NULL,
    PRIMARY KEY (booking_id, date)
  )`,
  // The nurse app's Expo push tokens (one row per phone), for chat alerts (server/api.mjs).
  `CREATE TABLE IF NOT EXISTS nurse_devices (
    token VARCHAR(250) PRIMARY KEY, nurse_id VARCHAR(20) NOT NULL, updated_at DATETIME NOT NULL, INDEX (nurse_id)
  )`,
  // Families' phones for push alerts (Expo push tokens from the store app); at most 3 per family, removed on sign-out.
  `CREATE TABLE IF NOT EXISTS customer_devices (
    token VARCHAR(250) PRIMARY KEY, customer_id VARCHAR(20) NOT NULL, updated_at DATETIME NOT NULL, INDEX (customer_id)
  )`,
  // Phones and browsers that opened the app (one row each), for "App downloads" on the dashboard.
  // The app makes up a random ID the first time it opens; no personal data. Store download counts can replace this later.
  `CREATE TABLE IF NOT EXISTS app_installs (
    install_id VARCHAR(40) PRIMARY KEY,
    platform VARCHAR(10) NOT NULL COMMENT 'android | ios | web',
    customer_id VARCHAR(20) NULL,
    first_seen DATE NOT NULL, last_seen DATE NOT NULL,
    INDEX (first_seen)
  )`,
  // How far a family got in booking (sent by the app), so the dashboard shows where a family who never paid stopped.
  `CREATE TABLE IF NOT EXISTS booking_steps (
    customer_id VARCHAR(20) NOT NULL PRIMARY KEY,
    step TINYINT NOT NULL COMMENT 'furthest booking step reached: 1 services, 2 service chosen, 3 date and time, 4 nurse, 5 review and pay',
    service VARCHAR(80) NOT NULL DEFAULT '' COMMENT 'what they were booking at that step',
    at_ms BIGINT NOT NULL COMMENT 'when they reached it, milliseconds since 1970'
  )`,
  `CREATE TABLE IF NOT EXISTS payments (
    id VARCHAR(30) PRIMARY KEY,
    booking_id VARCHAR(30) NOT NULL, customer_id VARCHAR(20) NOT NULL, amount INT NOT NULL,
    method VARCHAR(30) NULL, status VARCHAR(20) NOT NULL, date DATE NOT NULL, invoice_no VARCHAR(30) NULL,
    gateway VARCHAR(12) NULL COMMENT 'razorpay for a real payment; empty for a simulated (demo) one',
    gateway_payment_id VARCHAR(40) NULL, gateway_order_id VARCHAR(40) NULL,
    gateway_ref VARCHAR(40) NULL COMMENT 'bank reference: UPI RRN, bank transaction ID or card authorisation code',
    time VARCHAR(5) NULL COMMENT 'HH:MM paid',
    INDEX (customer_id), INDEX (date)
  )`,
  `CREATE TABLE IF NOT EXISTS replacement_requests (
    id VARCHAR(30) PRIMARY KEY,
    booking_id VARCHAR(30) NOT NULL, customer_id VARCHAR(20) NOT NULL, nurse_id VARCHAR(20) NOT NULL,
    reason VARCHAR(120) NOT NULL, details TEXT NULL, when_type VARCHAR(10) NOT NULL, from_date DATE NULL,
    status VARCHAR(20) NOT NULL, created_at DATE NOT NULL, resolved_at DATE NULL, new_nurse_id VARCHAR(20) NULL,
    INDEX (customer_id)
  )`,
  `CREATE TABLE IF NOT EXISTS enquiries (
    id VARCHAR(30) PRIMARY KEY,
    customer_id VARCHAR(20) NOT NULL, status VARCHAR(20) NOT NULL, created_at DATE NOT NULL, data JSON NOT NULL,
    INDEX (customer_id)
  )`,
  // Messages about nurse changes. Families get them in the app at once (status 'delivered').
  // Nurses have no app: their messages wait as 'to_send' until sent on WhatsApp from the dashboard.
  `CREATE TABLE IF NOT EXISTS messages (
    id INT AUTO_INCREMENT PRIMARY KEY,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    recipient_kind VARCHAR(10) NOT NULL COMMENT 'family | nurse',
    recipient_id VARCHAR(20) NOT NULL,
    recipient_name VARCHAR(120) NOT NULL,
    phone VARCHAR(20) NOT NULL DEFAULT '',
    channel VARCHAR(12) NOT NULL COMMENT 'app | whatsapp',
    status VARCHAR(12) NOT NULL COMMENT 'delivered | to_send | sent',
    subject VARCHAR(120) NOT NULL,
    body TEXT NOT NULL,
    booking_id VARCHAR(30) NULL,
    sent_at DATETIME NULL,
    INDEX (status)
  )`,
  // Profile creation requests: a nurse signed in on the nurse app but has no profile here yet (Nurse requests page).
  `CREATE TABLE IF NOT EXISTS nurse_requests (
    id INT AUTO_INCREMENT PRIMARY KEY, mobile CHAR(10) NOT NULL, email VARCHAR(160) NOT NULL, name VARCHAR(120) NOT NULL DEFAULT '',
    first_seen DATETIME NOT NULL, last_seen DATETIME NOT NULL, UNIQUE KEY (mobile, email)
  )`,
  // Times the care team keeps an expert free (a meeting, a break): the app shows them as booked.
  `CREATE TABLE IF NOT EXISTS expert_blocks (
    id INT AUTO_INCREMENT PRIMARY KEY, pro_id VARCHAR(20) NOT NULL, date DATE NOT NULL, start CHAR(5) NOT NULL, end CHAR(5) NOT NULL,
    reason VARCHAR(120) NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX (pro_id, date)
  )`,
  // Leave or absence the care team removed, with why. The nurse server reads it to tell the nurse the reason.
  `CREATE TABLE IF NOT EXISTS leave_removals (
    id INT AUTO_INCREMENT PRIMARY KEY, pro_id VARCHAR(20) NOT NULL, from_date DATE NOT NULL, to_date DATE NOT NULL, kind VARCHAR(10) NOT NULL,
    reason VARCHAR(120) NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX (pro_id, from_date)
  )`,
  `CREATE TABLE IF NOT EXISTS cover_alerts (
    booking_id VARCHAR(30) NOT NULL, nurse_id VARCHAR(20) NOT NULL, date DATE NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (booking_id, nurse_id, date)
  )`,
  // Hashboard bookings the care team must cancel in Hashboard by hand (Hashboard has no way for the app to cancel one):
  // the dashboard's "Hashboard to-do" list (server/api.mjs, hbCancel).
  `CREATE TABLE IF NOT EXISTS hashboard_cancels (
    uid VARCHAR(80) PRIMARY KEY COMMENT 'hb:<Hashboard booking ID>', pro_id VARCHAR(20) NULL, customer_id VARCHAR(20) NULL,
    date DATE NULL, start CHAR(5) NULL, reason VARCHAR(200) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, done_at DATETIME NULL, INDEX (done_at)
  )`,
  // The admin password set with "Forgot password?" (server/api.mjs, loadSavedPassword). One row.
  `CREATE TABLE IF NOT EXISTS admin_password (
    id TINYINT PRIMARY KEY COMMENT 'always 1',
    hash VARCHAR(200) NOT NULL COMMENT 'scrypt:<salt hex>:<hash hex>',
    env_mark CHAR(64) NOT NULL COMMENT 'which ADMIN_PASSWORD it replaced: a hand-changed ADMIN_PASSWORD wins again',
    changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`,
];

let pool = null;
let connecting = null;

// One shared connection attempt; a failed attempt can be retried later (e.g. MySQL started after the server).
export function connect() {
  if (pool) return Promise.resolve(pool);
  connecting ??= open().catch((e) => { connecting = null; throw e; });
  return connecting;
}

async function open() {
  const admin = await mysql.createConnection({ host: config.host, port: config.port, user: config.user, password: config.password });
  await admin.query(`CREATE DATABASE IF NOT EXISTS \`${config.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await admin.end();
  // queueLimit: when all 30 connections are busy, at most 200 requests wait for one; more are refused at once (a quick
  // error) instead of piling up without end.
  const p = mysql.createPool({ ...config, dateStrings: true, connectionLimit: 30, queueLimit: 200, multipleStatements: false });
  for (const sql of SCHEMA) await p.query(sql);
  await p.query(`INSERT IGNORE INTO meta (k, v) VALUES ('version', 1)`);
  // The booking-number counter (see /api/app/act). Made here, not inside a booking: an INSERT IGNORE of a row that is
  // already there keeps a lock on it until the booking ends, which would make every other booking wait.
  await p.query(`INSERT IGNORE INTO meta (k, v) VALUES ('booking-seq', 0)`);
  // Nurses no longer have service areas (they work anywhere in Bengaluru): drop the old column.
  if (await hasColumn(p, 'professionals', 'service_areas')) await p.query('ALTER TABLE professionals DROP COLUMN service_areas');
  // Older databases: add the sample flag and mark the built-in demo people.
  if (!await hasColumn(p, 'professionals', 'sample')) {
    await p.query("ALTER TABLE professionals ADD COLUMN sample TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'built-in fictional demo profile'");
    await p.query('UPDATE professionals SET sample = 1 WHERE id IN (?)', [[...professionals, ...nurses].map((x) => x.id)]);
  }
  // Older databases: payments made through Razorpay keep its payment and order IDs.
  if (!await hasColumn(p, 'payments', 'gateway')) {
    await p.query("ALTER TABLE payments ADD COLUMN gateway VARCHAR(12) NULL COMMENT 'razorpay for a real payment; empty for a simulated (demo) one', ADD COLUMN gateway_payment_id VARCHAR(40) NULL, ADD COLUMN gateway_order_id VARCHAR(40) NULL");
  }
  // ...and the bank's reference for it (UPI reference number and the like), shown on the invoice.
  if (!await hasColumn(p, 'payments', 'gateway_ref')) await p.query("ALTER TABLE payments ADD COLUMN gateway_ref VARCHAR(40) NULL COMMENT 'bank reference: UPI RRN, bank transaction ID or card authorisation code'");
  if (!await hasColumn(p, 'payments', 'time')) await p.query("ALTER TABLE payments ADD COLUMN time VARCHAR(5) NULL COMMENT 'HH:MM paid'");
  // Each day its own start times, set by the expert in the experts dashboard (My times): {"0": [], "1": ["09:00"], ...}.
  if (!await hasColumn(p, 'professionals', 'day_slots')) await p.query("ALTER TABLE professionals ADD COLUMN day_slots JSON NULL COMMENT 'expert only: start times per weekday (0 Sunday); null: slots on every working day'");
  // Specific dates, set by the expert in the experts dashboard (My times): {"2027-01-10": ["10:00"], "2027-01-11": []}.
  // A date listed uses its own times instead of its weekday's ([]: not available that day).
  if (!await hasColumn(p, 'professionals', 'date_slots')) await p.query("ALTER TABLE professionals ADD COLUMN date_slots JSON NULL COMMENT 'expert only: start times on specific dates ([] not available); other dates use day_slots'");
  // A nurse's own ID typed by the care team (e.g. a staff number), shown in the dashboard. The system ID (CW-N-…) stays
  // the link for bookings, shifts and chat.
  if (!await hasColumn(p, 'professionals', 'staff_id')) await p.query("ALTER TABLE professionals ADD COLUMN staff_id VARCHAR(30) NULL COMMENT 'nurse or expert ID typed by the care team'");
  // A nurse asking for a profile: the documents on her account on the old nurse server (paths there), for the care team.
  if (!await hasColumn(p, 'nurse_requests', 'documents')) await p.query("ALTER TABLE nurse_requests ADD COLUMN documents JSON NULL COMMENT 'paths of her documents on the old nurse server'");
  // A service added in the dashboard may be a group class at fixed weekly times.
  if (!await hasColumn(p, 'custom_services', 'group_class')) await p.query("ALTER TABLE custom_services ADD COLUMN group_class JSON NULL COMMENT 'a group class at fixed weekly times: {days, start, end}; null for one-to-one' AFTER options");
  // A service removed in the dashboard (kept, so past bookings and packages still name it).
  if (!await hasColumn(p, 'custom_services', 'removed')) await p.query("ALTER TABLE custom_services ADD COLUMN removed TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'removed in the dashboard: no longer booked on its own (kept for past bookings and packages)' AFTER active");
  // Offer banners can use a photo uploaded in the dashboard (a longer path than the built-in names).
  const [[offerPhoto]] = await p.query(`SELECT CHARACTER_MAXIMUM_LENGTH AS n FROM information_schema.columns WHERE table_schema = ? AND table_name = 'offers' AND column_name = 'photo'`, [config.database]);
  if (offerPhoto && offerPhoto.n < 80) await p.query("ALTER TABLE offers MODIFY photo VARCHAR(80) NOT NULL DEFAULT 'care' COMMENT 'a banner photo name (assets/home/banners/<name>.jpg) or an uploaded assets/uploads/ path'");
  // Offers for day or night nurse packages only, and banners designed as one image (marketing messages).
  // ...and offers for some months of pregnancy (month_from–month_to) or some nurse packages (packages: ids); empty: all.
  for (const [c, def] of [['shift', "VARCHAR(5) NOT NULL DEFAULT 'any'"], ['image', 'VARCHAR(80) NULL'], ['ratio', "VARCHAR(5) NOT NULL DEFAULT '3:2'"],
    ['month_from', 'TINYINT NULL'], ['month_to', 'TINYINT NULL'], ['packages', 'JSON NULL']]) {
    if (!await hasColumn(p, 'offers', c)) await p.query(`ALTER TABLE offers ADD COLUMN ${c} ${def}`);
  }
  // A nurse's intro video link (YouTube, Vimeo, Google Drive or a video file), played on her profile in the app (src/lib/video.js).
  if (!await hasColumn(p, 'professionals', 'cal_key')) await p.query("ALTER TABLE professionals ADD COLUMN cal_key VARCHAR(255) NULL COMMENT 'expert only: her own Cal.com API key, used for her Cal.com bookings (secret: never sent to any browser)'");
  if (!await hasColumn(p, 'professionals', 'preg_shown')) await p.query("ALTER TABLE professionals ADD COLUMN preg_shown JSON NULL COMMENT 'expert only: the services families see for her in the app''s Pregnancy tab (empty: all her pregnancy services)'");
  if (!await hasColumn(p, 'professionals', 'video_url')) await p.query("ALTER TABLE professionals ADD COLUMN video_url VARCHAR(255) NULL COMMENT 'intro video link, played in the app'");
  // An expert's own session prices, set in the dashboard (empty: the standard prices).
  if (!await hasColumn(p, 'professionals', 'prices')) await p.query("ALTER TABLE professionals ADD COLUMN prices JSON NULL COMMENT 'expert only: {optionId: rupees} where this expert charges other than the standard price'");
  // Chat messages that were edited (edited_ms) or deleted by the family (deleted_ms; the text becomes "This message was
  // deleted."), and the one pinned message of a chat (pinned_ms). The nurse app's server adds edited_ms and pinned_ms too.
  // delivered_ms: when a family's message reached the nurse app (she was online), for the family's ticks.
  for (const c of ['edited_ms', 'pinned_ms', 'deleted_ms', 'delivered_ms']) {
    if (!await hasColumn(p, 'chat_messages', c)) await p.query(`ALTER TABLE chat_messages ADD COLUMN ${c} BIGINT NULL`);
  }
  // Email codes were for password sign-up and reset, which are gone (sign-in is by SMS code now).
  await p.query('DROP TABLE IF EXISTS email_codes');
  // Older databases: sign-in columns for customer accounts.
  if (!await hasColumn(p, 'customers', 'password_hash')) {
    await p.query("ALTER TABLE customers ADD COLUMN password_hash VARCHAR(200) NULL COMMENT 'scrypt; set when the customer signs up with a password'");
  }
  // Continue with Google is gone: drop its account-ID column from older databases.
  if (await hasColumn(p, 'customers', 'google_sub')) await p.query('ALTER TABLE customers DROP COLUMN google_sub');
  // Older databases: no sign-up date on accounts. Existing ones get the earliest date known for them (first app open,
  // first booking, else the last change).
  if (!await hasColumn(p, 'customers', 'created_at')) {
    await p.query("ALTER TABLE customers ADD COLUMN created_at TIMESTAMP NULL COMMENT 'when the account was made (Reports page)' AFTER version");
    await p.query(`UPDATE customers c SET created_at = LEAST(COALESCE((SELECT MIN(first_seen) FROM app_installs a WHERE a.customer_id = c.id), c.updated_at),
      COALESCE((SELECT MIN(created_at) FROM bookings b WHERE b.customer_id = c.id), c.updated_at), c.updated_at)`);
    await p.query('ALTER TABLE customers MODIFY created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP COMMENT \'when the account was made (Reports page)\'');
  }
  // Older databases: enquiries had no customer_id index, so each family save locked the whole table.
  if (!await hasIndex(p, 'enquiries', { column: 'customer_id' })) await p.query('ALTER TABLE enquiries ADD INDEX (customer_id)');
  // Older databases: chat messages had no nurse index, so every call from the nurse app scanned the whole table.
  if (!await hasIndex(p, 'chat_messages', { name: 'chat_nurse' })) await p.query('ALTER TABLE chat_messages ADD INDEX chat_nurse (nurse_id)');
  // Signing out of the app raises token_ver, which ends that account's earlier sign-ins (see sessionToken).
  if (!await hasColumn(p, 'customers', 'token_ver')) await p.query("ALTER TABLE customers ADD COLUMN token_ver INT NOT NULL DEFAULT 0 COMMENT 'raised on sign-out: ends earlier sign-in tokens'");
  await oneAccountPerContact(p);
  await retireSampleExperts(p);
  // A new, empty database gets the sample team and families only for tests and local demos (CRADLEWELL_DEMO=1).
  // A live database starts empty: the care team adds the real nurses and experts in the dashboard.
  const [[{ n }]] = await p.query('SELECT COUNT(*) AS n FROM professionals');
  // A new database has nothing to clear: the one-time removal of every booking is marked done (tests keep their samples).
  if (n === 0) await p.query(`INSERT IGNORE INTO meta (k, v) VALUES (?, 1)`, [ALL_BOOKINGS_FLAG]);
  if (n === 0 && process.env.CRADLEWELL_DEMO === '1') {
    const c = await p.getConnection();
    try { await c.beginTransaction(); await seed(c); await c.commit(); } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
  }
  await writeOwnPrices(p);
  await removeAskedBookings(p);
  await removeEveryBookingOnce(p);
  await removeLeaveRequestOnce(p);
  pool = p;
  return pool;
}

// Once per database: experts now have their own price for every paid option (the dashboard asks for each, and families
// pay only those). Experts saved before kept only the prices that differed from the standard ones; the standard price
// they were charging is written down as their own, so nothing changes for families and nobody has to retype them.
// Built-in options read from src/data/packages.js before the dashboard's services are merged into it.
const BUILT_IN_OPTIONS = structuredClone(packageData.consultation);
async function writeOwnPrices(p) {
  const [[done]] = await p.query(`SELECT COUNT(*) AS n FROM meta WHERE k = 'own-prices'`);
  if (done.n) return;
  const [custom] = await p.query('SELECT id, options FROM custom_services');
  const options = { ...BUILT_IN_OPTIONS, ...Object.fromEntries(custom.filter((c) => c.options?.length).map((c) => [c.id, c.options])) };
  const [rows] = await p.query("SELECT id, services, prices FROM professionals WHERE kind <> 'nurse'");
  for (const r of rows) {
    const prices = { ...(r.prices ?? {}) };
    for (const s of r.services ?? []) for (const o of options[s] ?? []) if (o.price > 0 && !(prices[o.id] > 0)) prices[o.id] = o.price;
    await p.query('UPDATE professionals SET prices = ? WHERE id = ?', [JSON.stringify(prices), r.id]);
  }
  await p.query(`INSERT INTO meta (k, v) VALUES ('own-prices', 1)`);
}

// Once per database (22 Dec 2026, asked by the care team): every booking of these people is removed, with all its rows,
// after a backup in ~/cradlewell-backups/. A booking paid with real money (Razorpay) is kept and logged.
//   Malli: the nurse (asked again on 23 Dec 2026: the bookings made since).  Raghav (also spelt Raagav, Raghava): as
//   the nurse, and as a family that booked.
// Asked again on 30 Dec 2026 for both: the bookings made since (the -3 and -2 rounds).
async function removeAskedBookings(p) {
  const malli = "kind = 'nurse' AND (LOWER(TRIM(name)) = 'malli' OR LOWER(TRIM(name)) LIKE 'malli %')";
  await removeBookingsOnce(p, 'removed-malli-bookings', 'Malli', 'malli', malli, null);
  await removeBookingsOnce(p, 'removed-malli-bookings-2', 'Malli', 'malli', malli, null);
  await removeBookingsOnce(p, 'removed-malli-bookings-3', 'Malli', 'malli', malli, null);
  const raghav = "LOWER(TRIM(name)) REGEXP '^r+a+gh?a+va?( |$)'";
  await removeBookingsOnce(p, 'removed-raghav-bookings', 'Raghav', 'raghav',
    raghav, raghav);
  await removeBookingsOnce(p, 'removed-raghav-bookings-2', 'Raghav', 'raghav', raghav, raghav);
}
async function removeBookingsOnce(p, flag, who, label, proWhere, customerWhere) {
  const [[done]] = await p.query('SELECT COUNT(*) AS n FROM meta WHERE k = ?', [flag]);
  if (done.n) return;
  const [pros] = await p.query(`SELECT id FROM professionals WHERE ${proWhere}`);
  const [families] = customerWhere ? await p.query(`SELECT id FROM customers WHERE ${customerWhere}`) : [[]];
  const proIds = pros.map((r) => r.id), familyIds = families.map((r) => r.id);
  if (proIds.length || familyIds.length) {
    const none = ['-'];
    const [rows] = await p.query(`SELECT b.id, MAX(pay.gateway = 'razorpay') AS realMoney FROM bookings b LEFT JOIN payments pay ON pay.booking_id = b.id
      WHERE b.pro_id IN (?) OR b.id IN (SELECT booking_id FROM nurse_shifts WHERE nurse_id IN (?)) OR b.customer_id IN (?) GROUP BY b.id`,
      [proIds.length ? proIds : none, proIds.length ? proIds : none, familyIds.length ? familyIds : none]);
    const kept = rows.filter((r) => Number(r.realMoney)).map((r) => r.id);
    const ids = rows.filter((r) => !Number(r.realMoney)).map((r) => r.id);
    if (kept.length) console.log(`${who}'s bookings paid through Razorpay were kept: ${kept.join(', ')}.`);
    if (ids.length) {
      const c = await p.getConnection();
      try { console.log(`Removed ${who}'s bookings ${ids.join(', ')} (backup: ${await removeBookings(c, ids, label)}).`); } finally { c.release(); }
    }
  }
  await p.query('INSERT INTO meta (k, v) VALUES (?, 1)', [flag]);
}

// Once per database (31 Dec 2026, asked by the owner): every booking and every payment is removed, real Razorpay
// payments included, with all their rows, after a backup in ~/cradlewell-backups/. Families, nurses and experts stay.
// Invoice numbers carry on from the last one, so no number is given out twice.
const ALL_BOOKINGS_FLAG = 'removed-all-bookings';
async function removeEveryBookingOnce(p) {
  const [[done]] = await p.query('SELECT COUNT(*) AS n FROM meta WHERE k = ?', [ALL_BOOKINGS_FLAG]);
  if (done.n) return;
  const c = await p.getConnection();
  try {
    const [[{ n }]] = await c.query('SELECT COUNT(*) AS n FROM bookings');
    const backup = await removeAllBookings(c, 'all');
    console.log(backup ? `Removed all ${n} bookings and every payment (backup: ${backup}).` : 'No bookings or payments to remove.');
  } finally { c.release(); }
  await p.query('INSERT INTO meta (k, v) VALUES (?, 1)', [ALL_BOOKINGS_FLAG]);
}

// Once per database (31 Dec 2026, asked by the owner): the pending leave request of nurse CW-N-003 for 22 Dec 2026
// (personal, "family") is removed from the nurse server's table (it shares this database), after a backup in
// ~/cradlewell-backups/. Only that one request; nothing else of hers.
async function removeLeaveRequestOnce(p) {
  const flag = 'removed-leave-cw-n-003';
  const [[done]] = await p.query('SELECT COUNT(*) AS n FROM meta WHERE k = ?', [flag]);
  if (done.n) return;
  const where = "nurse_id = 'CW-N-003' AND from_date = '2026-12-22' AND to_date = '2026-12-22' AND status = 'pending' AND LOWER(TRIM(reason)) = 'family'";
  const rows = await p.query(`SELECT * FROM nurse_leave_requests WHERE ${where}`).then(([r]) => r, () => []); // no table: the nurse server never ran here
  if (rows.length) {
    const dir = join(homedir(), 'cradlewell-backups');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `remove-leave-request-cw-n-003-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    writeFileSync(file, JSON.stringify({ database: config.database, table: 'nurse_leave_requests', rows }));
    await p.query(`DELETE FROM nurse_leave_requests WHERE ${where}`);
    await p.query('DELETE FROM nurse_leave_links WHERE request_id IN (?)', [rows.map((r) => r.id)]).catch(() => {});
    console.log(`Removed nurse CW-N-003's leave request for 22 Dec (backup: ${file}).`);
  }
  await p.query('INSERT INTO meta (k, v) VALUES (?, 1)', [flag]);
}

// Schema checks for older databases (this database only).
async function hasColumn(p, table, column) {
  const [[r]] = await p.query('SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?', [config.database, table, column]);
  return r.n > 0;
}
// An index by its name, or any index on a column.
async function hasIndex(p, table, { name, column }) {
  const [[r]] = await p.query(`SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema = ? AND table_name = ? AND ${name ? 'index_name' : 'column_name'} = ?`, [config.database, table, name ?? column]);
  return r.n > 0;
}

// One account per mobile number, kept by the database itself (two sign-ups at the same moment cannot both pass). Empty
// values become NULL, which never clash. Existing duplicates are left alone with a warning.
// Email is not unique any more: sign-in is by mobile number only and the email is never checked, so a unique email let
// anyone take someone else's email first (and learn whether it had an account).
async function oneAccountPerContact(p) {
  if (await hasIndex(p, 'customers', { name: 'one_account_per_email' })) await p.query('ALTER TABLE customers DROP INDEX one_account_per_email');
  for (const col of ['mobile']) {
    const key = `one_account_per_${col}`;
    if (await hasIndex(p, 'customers', { name: key })) continue;
    await p.query(`UPDATE customers SET ${col} = NULL WHERE ${col} = ''`);
    const [dups] = await p.query(`SELECT LOWER(${col}) AS v FROM customers WHERE ${col} IS NOT NULL GROUP BY LOWER(${col}) HAVING COUNT(*) > 1`);
    if (dups.length) { console.log(`Warning: ${dups.length} ${col} value(s) are used by more than one customer; fix them, then restart to add ${key}.`); continue; }
    await p.query(`ALTER TABLE customers ADD UNIQUE KEY ${key} (${col})`);
  }
}

// Once per database: the team now has 5 experts. The built-in sample physiotherapist, childbirth educator
// and paediatrician are removed (their names stay on old bookings) and the sample lactation consultant
// takes over childbirth education. People added in the dashboard are not touched.
async function retireSampleExperts(p) {
  // The lactation consultant keeps her own title.
  const meera = professionals.find((x) => x.id === 'CW-E-002');
  await p.query(`UPDATE professionals SET designation = ?, about = ? WHERE id = 'CW-E-002' AND sample = 1 AND designation = 'Lactation Consultant & Childbirth Educator'`, [meera.designation, meera.about]);
  // Once per database: labour preparation goes back from the yoga instructor (Neha) to the lactation consultant
  // (Meera), who also teaches childbirth education. Neha keeps only yoga. Sessions already booked keep their
  // expert. Later changes in the dashboard are not undone.
  const [[moved]] = await p.query(`SELECT COUNT(*) AS n FROM meta WHERE k = 'labour-prep-lactation'`);
  if (!moved.n) {
    await p.query(`UPDATE professionals SET services = JSON_REMOVE(services, JSON_UNQUOTE(JSON_SEARCH(services, 'one', 'labour-prep'))) WHERE id = 'CW-E-004' AND JSON_CONTAINS(services, '"labour-prep"')`);
    await p.query(`UPDATE professionals SET specialisations = JSON_REMOVE(specialisations, JSON_UNQUOTE(JSON_SEARCH(specialisations, 'one', 'Labour preparation'))) WHERE id = 'CW-E-004' AND JSON_SEARCH(specialisations, 'one', 'Labour preparation') IS NOT NULL`);
    await p.query(`UPDATE professionals SET services = JSON_ARRAY_APPEND(services, '$', 'labour-prep') WHERE id = 'CW-E-002' AND NOT JSON_CONTAINS(services, '"labour-prep"')`);
    await p.query(`UPDATE professionals SET specialisations = JSON_ARRAY_APPEND(specialisations, '$', 'Labour preparation') WHERE id = 'CW-E-002' AND JSON_SEARCH(specialisations, 'one', 'Labour preparation') IS NULL`);
    await p.query(`INSERT INTO meta (k, v) VALUES ('labour-prep-lactation', 1)`);
    await bumpVersion(p);
  }
  const [[done]] = await p.query(`SELECT COUNT(*) AS n FROM meta WHERE k = 'team-5-experts'`);
  if (done.n) return;
  const [old] = await p.query(`SELECT id, name, designation FROM professionals WHERE sample = 1 AND id IN ('CW-E-005', 'CW-E-008', 'CW-E-009')`);
  const c = await p.getConnection();
  try {
    await c.beginTransaction();
    for (const x of old) {
      for (const table of ['bookings', 'sessions']) {
        await c.query(`UPDATE ${table} SET data = JSON_SET(data, '$.proName', ?, '$.proDesignation', ?) WHERE pro_id = ?`, [x.name, x.designation, x.id]);
      }
      const [cust] = await c.query(`SELECT id, state FROM customers WHERE JSON_CONTAINS(JSON_EXTRACT(state, '$.careTeam'), JSON_QUOTE(?))`, [x.id]);
      for (const cu of cust) {
        await c.query('UPDATE customers SET state = ?, version = version + 1 WHERE id = ?', [JSON.stringify({ ...cu.state, careTeam: cu.state.careTeam.filter((id) => id !== x.id) }), cu.id]);
      }
      await c.query('DELETE FROM professionals WHERE id = ?', [x.id]);
    }
    const [[row]] = await c.query(`SELECT services FROM professionals WHERE id = 'CW-E-002' AND sample = 1`);
    if (row && !row.services.includes('birth-prep')) {
      await c.query(`UPDATE professionals SET services = ?, designation = ?, about = ?, specialisations = ?, certifications = ? WHERE id = 'CW-E-002'`,
        [J([...row.services, 'birth-prep']), meera.designation, meera.about, J(meera.specialisations), J(meera.certifications)]);
    }
    await c.query(`INSERT INTO meta (k, v) VALUES ('team-5-experts', 1)`);
    await bumpVersion(c);
    await c.commit();
  } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}

export const db = () => pool;

export async function bumpVersion(conn = pool) {
  await conn.query(`UPDATE meta SET v = v + 1 WHERE k = 'version'`);
}

// --- professionals: rows <-> app objects ---------------------------------------------------
const J = (v) => JSON.stringify(v ?? []);

export function proToRow(p, i = 0) {
  const nurse = p.role === 'nurse';
  return {
    id: p.id, kind: nurse ? 'nurse' : 'expert', name: p.name, role: p.role, designation: p.designation,
    qualification: p.qualification ?? '', experience: Number(p.experience) || 0, photo: p.photo || null,
    phone: p.phone || null, email: p.email || null,
    languages: J(p.languages), specialisations: J(p.specialisations), education: J(p.education), certifications: J(p.certifications),
    about: p.about ?? '', verified: p.verified ? 1 : 0, active: p.active === false ? 0 : 1, cal_url: p.calUrl || null, video_url: p.videoUrl || null,
    mode: nurse ? null : (p.mode || 'Online (Google Meet)'),
    services: nurse ? null : J(p.services), work_days: nurse ? null : J(p.schedule?.workDays), slots: nurse ? null : J(p.schedule?.slots),
    skills: nurse ? J(p.skills ?? ['newborn-nursing']) : null, shift_types: nurse ? J(p.shiftTypes) : null,
    weekly_off: nurse ? J(p.weeklyOff ?? [0]) : null, staff_id: p.staffId || null,
    prices: nurse ? null : JSON.stringify(p.prices ?? {}),
    preg_shown: nurse ? null : J(p.pregnancyShown),
    // Her Cal.com API key: written only when given ('' removes it); left out, the saved one stays.
    ...(typeof p.calKey === 'string' && { cal_key: p.calKey || null }),
    sort_order: p.sortOrder ?? i,
    sample: p.sample ? 1 : 0,
  };
}

// The built-in sample nurses and experts (src/data), by ID and name, read before anything replaces those shared lists
// (setCatalog changes them in place). Demo data is only for tests and local demos (CRADLEWELL_DEMO=1): any other server,
// the live one included, never shows them. A sample person renamed in the dashboard is someone real and stays.
const SAMPLE_NAMES = new Map([...professionals, ...nurses].map((p) => [p.id, p.name]));
export const sampleOnly = (r) => process.env.CRADLEWELL_DEMO !== '1' && !!r.sample && SAMPLE_NAMES.get(r.id) === r.name;

// Only a photo that was uploaded (in the admin dashboard, or sent from the nurse app): files in assets/uploads. The
// built-in sample photos (assets/profiles) are never shown as someone's face; without an upload the app shows initials.
const uploadedPhoto = (p) => (/^assets\/uploads\/[\w.-]+\.(jpe?g|png|webp)$/i.test(p ?? '') ? p : '');
// Local demos only (CRADLEWELL_DEMO=1): a sample person still under their sample name gets their own built-in photo
// (assets/profiles/nurse-001.jpg for CW-N-001). Never on the live server.
function demoPhoto(r) {
  if (process.env.CRADLEWELL_DEMO !== '1' || !r.sample || SAMPLE_NAMES.get(r.id) !== r.name) return '';
  const m = /^CW-([EN])-(\d{3})$/.exec(r.id);
  const file = m && `assets/profiles/${m[1] === 'N' ? 'nurse' : 'expert'}-${m[2]}.jpg`;
  return file && existsSync(fileURLToPath(new URL(`../${file}`, import.meta.url))) ? file : '';
}

export function rowToPro(r, leaves = []) {
  const base = {
    id: r.id, name: r.name, role: r.role, designation: r.designation, qualification: r.qualification, experience: r.experience,
    photo: uploadedPhoto(r.photo) || demoPhoto(r), phone: r.phone || '', email: r.email || '', languages: r.languages, about: r.about || '',
    education: r.education, certifications: r.certifications, specialisations: r.specialisations,
    verified: !!r.verified, active: !!r.active, calUrl: r.cal_url || '', videoUrl: r.video_url || '', sortOrder: r.sort_order, sample: !!r.sample,
  };
  if (r.kind === 'nurse') {
    return { ...base, skills: r.skills, shiftTypes: r.shift_types, weeklyOff: r.weekly_off, staffId: r.staff_id || '' };
  }
  return {
    ...base, staffId: r.staff_id || '', calKeySet: !!r.cal_key, mode: r.mode, services: r.services, schedule: { workDays: r.work_days, slots: r.slots, daySlots: r.day_slots ?? null, dateSlots: r.date_slots ?? null }, prices: r.prices ?? {},
    pregnancyShown: r.preg_shown ?? [],
    leave: leaves.filter((l) => l.pro_id === r.id).map((l) => ({ id: l.id, from: l.from_date, to: l.to_date, reason: l.reason })),
  };
}

export async function insertPro(conn, p, i) {
  const row = proToRow(p, i);
  const cols = Object.keys(row);
  await conn.query(`INSERT INTO professionals (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, Object.values(row));
}

// --- seed: the same professionals as the app, plus a few demo families --------------------
// Other families' expert bookings match the app's offline sample data exactly.
// No sample nursing bookings and no nurse leave: every nurse starts out free.
async function seed(p) {
  console.log('Seeding MySQL with the Cradlewell demo data…');
  let i = 0;
  for (const pro of [...professionals, ...nurses]) await insertPro(p, { ...pro, sample: true }, i++);
  for (const pro of professionals) {
    for (const l of pro.leave ?? []) await p.query('INSERT INTO leaves (pro_id, from_date, to_date, reason) VALUES (?,?,?,?)', [pro.id, l.from, l.to, l.reason]);
  }
  const app = buildSeed('new');

  const families = [
    { id: 'CW-C-0101', name: 'Kavitha Rao', area: 'Whitefield', mobile: '9000000101' },
    { id: 'CW-C-0102', name: 'Fatima Khan', area: 'Marathahalli', mobile: '9000000102' },
    { id: 'CW-C-0103', name: 'Ritu Verma', area: 'Bellandur', mobile: '9000000103' },
    { id: 'CW-C-0104', name: 'Divya Menon', area: 'Whitefield', mobile: '9000000104' },
    { id: 'CW-C-0105', name: 'Sana Iyer', area: 'KR Puram', mobile: '9000000105' },
    { id: 'CW-C-0106', name: 'Meghna Das', area: 'Indiranagar', mobile: '9000000106' },
  ];
  for (const f of families) {
    const state = {
      customer: { id: f.id, name: f.name, mobile: f.mobile, email: '', location: `${f.area}, Bengaluru`, careStage: { type: 'postpartum', age: '0-15d' } },
      addresses: [{ id: 'A-1', label: 'Home', line1: 'Sample address (demo)', line2: '', area: f.area, city: 'Bengaluru', pincode: '560001' }],
      family: [], notifications: [], careTeam: ['CW-E-001'], settings: {}, counter: 5000, persona: 'demo', schema: 1,
    };
    await p.query('INSERT INTO customers (id, name, mobile, area, state) VALUES (?,?,?,?,?)', [f.id, f.name, f.mobile, f.area, JSON.stringify(state)]);
  }
  // Online sessions of other families (the app shows these only as "booked" slots).
  const S = (id, cid, proId, serviceId, title, date, start, end, amount, created, status = 'confirmed') => ({ id, cid, proId, serviceId, title, date, start, end, amount, created, status });
  const online = [
    ...app.externalExpertSlots.map((x, k) => S(`EXT-C${k + 1}`, families[k % families.length].id, x.proId, '', '', x.date, x.time, minutesAfter(x.time, x.duration), 0, '2026-12-01')),
    S('EXT-C7', 'CW-C-0101', 'CW-E-001', 'free-consult', 'Free Care Consultation', '2026-12-03', '10:00', '10:30', 0, '2026-12-02', 'completed'),
    S('EXT-C8', 'CW-C-0103', 'CW-E-002', 'lactation', 'Lactation Consultation', '2026-12-03', '11:30', '12:15', 800, '2026-12-01', 'completed'),
    S('EXT-C9', 'CW-C-0106', 'CW-E-003', 'mental-wellness', 'Mental Wellness Consultation', '2026-12-03', '15:00', '15:45', 900, '2026-11-30', 'completed'),
    S('EXT-C10', 'CW-C-0102', 'CW-E-001', 'free-consult', 'Free Care Consultation', '2026-11-25', '11:00', '11:30', 0, '2026-11-24', 'completed'),
    S('EXT-C11', 'CW-C-0104', 'CW-E-002', 'lactation', 'Lactation Consultation', '2026-11-27', '09:00', '09:45', 800, '2026-11-25', 'completed'),
    S('EXT-C12', 'CW-C-0105', 'CW-E-006', 'nutrition', 'Nutrition Consultation', '2026-11-29', '12:00', '12:30', 700, '2026-11-26', 'completed'),
  ];
  const byPro = { 'CW-E-002': ['lactation', 'Lactation Consultation', 800], 'CW-E-003': ['mental-wellness', 'Mental Wellness Consultation', 900],
    'CW-E-004': ['postnatal-yoga', 'Postnatal Yoga Consultation', 300], 'CW-E-007': ['garbha-samskar', 'Garbha Samskar', 600],
    'CW-E-006': ['nutrition', 'Nutrition Consultation', 700] };
  for (const s of online) {
    const [serviceId, title, amount] = s.serviceId ? [s.serviceId, s.title, s.amount] : byPro[s.proId] ?? ['lactation', 'Consultation', 800];
    const booking = {
      id: s.id, type: 'consult', customerId: s.cid, serviceId, proId: s.proId, optionLabel: 'Single consultation', sessionsTotal: 1, amount,
      status: s.status === 'completed' ? 'completed' : 'confirmed', paymentStatus: amount ? 'paid' : 'not_required', assignmentStatus: 'assigned', createdAt: s.created,
      paymentId: amount ? `P-${s.id}` : null,
    };
    await insertBooking(p, booking);
    await insertSession(p, { id: `${s.id}-S1`, bookingId: s.id, customerId: s.cid, proId: s.proId, serviceId, title, date: s.date, start: s.start, end: s.end, mode: 'online', status: s.status, meetUrl: DEMO_MEET_URL, seq: 1, of: 1 });
    if (amount) await insertPayment(p, { id: `P-${s.id}`, bookingId: s.id, customerId: s.cid, amount, method: 'UPI', status: 'paid', date: s.created, invoiceNo: `INV-${s.id}` });
  }
  await p.query(`INSERT INTO enquiries (id, customer_id, status, created_at, data) VALUES ('EXT-Q1','CW-C-0102','received','2026-12-03',?)`,
    [JSON.stringify({ note: 'Baby in NICU, discharge expected next week. Needs night nursing after discharge.', area: 'Marathahalli', phone: '9000000102' })]);
  console.log('Seed complete.');
}

function minutesAfter(t, mins) {
  const [h, m] = t.split(':').map(Number);
  const x = h * 60 + m + mins;
  return `${String(Math.floor(x / 60) % 24).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
}

// --- row writers shared with the customer sync -------------------------------------------
export async function insertBooking(conn, b) {
  await conn.query(`INSERT INTO bookings (id, customer_id, type, service_id, pro_id, option_label, amount, status, payment_status, start_date, end_date, shift_type, extends_booking_id, created_at, data)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  [b.id, b.customerId, b.type, b.serviceId, b.proId, b.optionLabel ?? null, b.amount ?? 0, b.status, b.paymentStatus ?? null,
    b.start ?? null, b.end ?? null, b.shiftType ?? null, b.extendsBookingId ?? null, b.createdAt, JSON.stringify(b)]);
}

export async function insertSession(conn, s) {
  await conn.query('INSERT INTO sessions (id, booking_id, customer_id, pro_id, service_id, title, date, start, end, mode, status, data) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    [s.id, s.bookingId, s.customerId, s.proId, s.serviceId, s.title, s.date, s.start, s.end, s.mode, s.status, JSON.stringify(s)]);
}

export async function insertPayment(conn, x) {
  await conn.query('INSERT INTO payments (id, booking_id, customer_id, amount, method, status, date, invoice_no, gateway, gateway_payment_id, gateway_order_id, gateway_ref, time) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [x.id, x.bookingId, x.customerId, x.amount, x.method ?? null, x.status, x.date, x.invoiceNo ?? null, x.gateway ?? null, x.razorpayPaymentId ?? null, x.razorpayOrderId ?? null, x.razorpayRef ?? null, x.time ?? null]);
}
