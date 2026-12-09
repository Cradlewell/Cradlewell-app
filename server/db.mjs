// MySQL connection, schema and first-run seed for the Cradlewell admin dashboard.
// Settings come from environment variables or .env.local (never committed):
//   MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE, ADMIN_PASSWORD
// Defaults match the private dev server started by `npm run db` (127.0.0.1:3307, root, no password).
import { readFileSync, existsSync, appendFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import mysql from 'mysql2/promise';
import professionals from '../src/data/professionals.js';
import nurses from '../src/data/nurses.js';
import { buildSeed } from '../src/lib/seed.js';
import { DEMO_MEET_URL, DEMO_MODE } from '../src/config.js';

// --- settings ---------------------------------------------------------------------------
const ENV_FILE = '.env.local';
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
    sort_order INT NOT NULL DEFAULT 0,
    sample TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'built-in fictional demo profile',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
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
  `CREATE TABLE IF NOT EXISTS email_codes (
    email VARCHAR(120) NOT NULL, purpose VARCHAR(10) NOT NULL COMMENT 'signup or reset',
    code_hash VARCHAR(64) NOT NULL COMMENT 'HMAC of the 6-digit code; the code itself is never stored',
    data JSON NULL COMMENT 'sign-up details waiting for the code (password already hashed)',
    tries INT NOT NULL DEFAULT 0, sent_count INT NOT NULL DEFAULT 1,
    sent_at BIGINT NOT NULL, expires_at BIGINT NOT NULL COMMENT 'milliseconds since 1970',
    PRIMARY KEY (email, purpose)
  )`,
  `CREATE TABLE IF NOT EXISTS customers (
    id VARCHAR(20) PRIMARY KEY,
    name VARCHAR(80) NOT NULL, mobile VARCHAR(20) NULL, email VARCHAR(120) NULL, area VARCHAR(60) NULL,
    password_hash VARCHAR(200) NULL COMMENT 'scrypt; set when the customer signs up with a password',
    google_sub VARCHAR(64) NULL UNIQUE COMMENT 'Google account ID, for Continue with Google',
    state JSON NOT NULL COMMENT 'profile, addresses, family, notifications, settings',
    version INT NOT NULL DEFAULT 1,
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
  // Nurse app: the Expo push token of each phone a nurse signed in on (POST /api/app/nurse/device).
  `CREATE TABLE IF NOT EXISTS nurse_devices (
    token VARCHAR(250) PRIMARY KEY, nurse_id VARCHAR(20) NOT NULL, updated_at DATETIME NOT NULL, INDEX (nurse_id)
  )`,
  // Nurse app: each nurse's last sign-in (POST /api/app/nurse/link). state: 'approved', or 'pending' (her account is not yet
  // approved on the nurse app's own server, so she sees only "waiting for approval").
  `CREATE TABLE IF NOT EXISTS nurse_app_links (
    nurse_id VARCHAR(20) PRIMARY KEY, state VARCHAR(10) NOT NULL, linked_at DATETIME NOT NULL
  )`,
  // Nurse app sign-ins whose mobile number and email match no nurse in Nurses & experts (last 30 days), for the dashboard.
  `CREATE TABLE IF NOT EXISTS nurse_app_unmatched (
    k VARCHAR(200) PRIMARY KEY, name VARCHAR(120) NULL, email VARCHAR(160) NULL, phone VARCHAR(20) NULL, tried_at DATETIME NOT NULL
  )`,
  // Nurse app: notifications already sent (nurse-push.mjs), so each is sent once. kind: new | check-in | check-out.
  `CREATE TABLE IF NOT EXISTS nurse_alerts (
    booking_id VARCHAR(30) NOT NULL, date DATE NOT NULL, nurse_id VARCHAR(20) NOT NULL, kind VARCHAR(10) NOT NULL, sent_at DATETIME NOT NULL,
    PRIMARY KEY (booking_id, date, nurse_id, kind), INDEX (date)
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
  `CREATE TABLE IF NOT EXISTS payments (
    id VARCHAR(30) PRIMARY KEY,
    booking_id VARCHAR(30) NOT NULL, customer_id VARCHAR(20) NOT NULL, amount INT NOT NULL,
    method VARCHAR(30) NULL, status VARCHAR(20) NOT NULL, date DATE NOT NULL, invoice_no VARCHAR(30) NULL,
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
  `CREATE TABLE IF NOT EXISTS cover_alerts (
    booking_id VARCHAR(30) NOT NULL, nurse_id VARCHAR(20) NOT NULL, date DATE NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (booking_id, nurse_id, date)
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
  const p = mysql.createPool({ ...config, dateStrings: true, connectionLimit: 8, multipleStatements: false });
  const [[hadAlerts]] = await p.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ? AND table_name = 'nurse_alerts'", [config.database]);
  for (const sql of SCHEMA) await p.query(sql);
  // First start with nurse notifications: visits already assigned count as announced (no flood of "new visit" messages).
  if (!hadAlerts.n) await p.query("INSERT IGNORE INTO nurse_alerts (booking_id, date, nurse_id, kind, sent_at) SELECT booking_id, date, nurse_id, 'new', NOW() FROM nurse_shifts");
  await p.query(`INSERT IGNORE INTO meta (k, v) VALUES ('version', 1)`);
  // Nurses no longer have service areas (they work anywhere in Bengaluru): drop the old column.
  const [[old]] = await p.query(`SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = ? AND table_name = 'professionals' AND column_name = 'service_areas'`, [config.database]);
  if (old.n) await p.query('ALTER TABLE professionals DROP COLUMN service_areas');
  // Older databases: add the sample flag and mark the built-in demo people.
  const [[hasSample]] = await p.query(`SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = ? AND table_name = 'professionals' AND column_name = 'sample'`, [config.database]);
  if (!hasSample.n) {
    await p.query("ALTER TABLE professionals ADD COLUMN sample TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'built-in fictional demo profile'");
    await p.query('UPDATE professionals SET sample = 1 WHERE id IN (?)', [[...professionals, ...nurses].map((x) => x.id)]);
  }
  // An early email_codes table kept times as DATETIME: rebuild it (it only holds codes that expire in 10 minutes).
  const [[oldCodes]] = await p.query(`SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = ? AND table_name = 'email_codes' AND column_name = 'sent_at' AND data_type = 'datetime'`, [config.database]);
  if (oldCodes.n) {
    await p.query('DROP TABLE email_codes');
    await p.query(SCHEMA.find((x) => x.includes('CREATE TABLE IF NOT EXISTS email_codes')));
  }
  // Older databases: sign-in columns for customer accounts.
  const [[hasAuth]] = await p.query(`SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = ? AND table_name = 'customers' AND column_name = 'password_hash'`, [config.database]);
  if (!hasAuth.n) {
    await p.query("ALTER TABLE customers ADD COLUMN password_hash VARCHAR(200) NULL COMMENT 'scrypt; set when the customer signs up with a password', ADD COLUMN google_sub VARCHAR(64) NULL UNIQUE COMMENT 'Google account ID, for Continue with Google'");
  }
  // Older databases: enquiries had no customer_id index, so each family save locked the whole table.
  const [[enqIdx]] = await p.query(`SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema = ? AND table_name = 'enquiries' AND column_name = 'customer_id'`, [config.database]);
  if (!enqIdx.n) await p.query('ALTER TABLE enquiries ADD INDEX (customer_id)');
  await oneAccountPerContact(p);
  await retireSampleExperts(p);
  const [[{ n }]] = await p.query('SELECT COUNT(*) AS n FROM professionals');
  if (n === 0) {
    const c = await p.getConnection();
    try { await c.beginTransaction(); await seed(c); await c.commit(); } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
  }
  pool = p;
  return pool;
}

// One account per mobile number and per email, kept by the database itself (two sign-ups at the same moment
// cannot both pass). Empty values become NULL, which never clash. Existing duplicates are left alone with a warning.
async function oneAccountPerContact(p) {
  for (const col of ['mobile', 'email']) {
    const key = `one_account_per_${col}`;
    const [[has]] = await p.query('SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema = ? AND table_name = ? AND index_name = ?', [config.database, 'customers', key]);
    if (has.n) continue;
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
  // Childbirth education is offered only inside packages, so the lactation consultant keeps her own title.
  const meera = professionals.find((x) => x.id === 'CW-E-002');
  await p.query(`UPDATE professionals SET designation = ?, about = ? WHERE id = 'CW-E-002' AND sample = 1 AND designation = 'Lactation Consultant & Childbirth Educator'`, [meera.designation, meera.about]);
  // Once per database: labour preparation moves from the lactation consultant (Meera) to the yoga instructor (Neha).
  // Sessions already booked keep their expert. Later changes in the dashboard are not undone.
  const [[moved]] = await p.query(`SELECT COUNT(*) AS n FROM meta WHERE k = 'labour-prep-yoga'`);
  if (!moved.n) {
    await p.query(`UPDATE professionals SET services = JSON_REMOVE(services, JSON_UNQUOTE(JSON_SEARCH(services, 'one', 'labour-prep'))), specialisations = JSON_REMOVE(specialisations, JSON_UNQUOTE(JSON_SEARCH(specialisations, 'one', 'Labour preparation')))
      WHERE id = 'CW-E-002' AND JSON_CONTAINS(services, '"labour-prep"') AND JSON_SEARCH(specialisations, 'one', 'Labour preparation') IS NOT NULL`);
    await p.query(`UPDATE professionals SET services = JSON_REMOVE(services, JSON_UNQUOTE(JSON_SEARCH(services, 'one', 'labour-prep'))) WHERE id = 'CW-E-002' AND JSON_CONTAINS(services, '"labour-prep"')`);
    await p.query(`UPDATE professionals SET services = JSON_ARRAY_APPEND(services, '$', 'labour-prep') WHERE id = 'CW-E-004' AND NOT JSON_CONTAINS(services, '"labour-prep"')`);
    await p.query(`UPDATE professionals SET specialisations = JSON_ARRAY_INSERT(specialisations, '$[2]', 'Labour preparation') WHERE id = 'CW-E-004' AND JSON_SEARCH(specialisations, 'one', 'Labour preparation') IS NULL`);
    await p.query(`INSERT INTO meta (k, v) VALUES ('labour-prep-yoga', 1)`);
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
    about: p.about ?? '', verified: p.verified ? 1 : 0, active: p.active === false ? 0 : 1, cal_url: p.calUrl || null,
    mode: nurse ? null : (p.mode || 'Online (Google Meet)'),
    services: nurse ? null : J(p.services), work_days: nurse ? null : J(p.schedule?.workDays), slots: nurse ? null : J(p.schedule?.slots),
    skills: nurse ? J(p.skills ?? ['newborn-nursing']) : null, shift_types: nurse ? J(p.shiftTypes) : null,
    weekly_off: nurse ? J(p.weeklyOff ?? [0]) : null,
    sort_order: p.sortOrder ?? i,
    sample: p.sample ? 1 : 0,
  };
}

export function rowToPro(r, leaves = []) {
  const base = {
    id: r.id, name: r.name, role: r.role, designation: r.designation, qualification: r.qualification, experience: r.experience,
    photo: r.photo || '', phone: r.phone || '', email: r.email || '', languages: r.languages, about: r.about || '',
    education: r.education, certifications: r.certifications, specialisations: r.specialisations,
    verified: !!r.verified, active: !!r.active, calUrl: r.cal_url || '', sortOrder: r.sort_order, sample: !!r.sample,
  };
  if (r.kind === 'nurse') {
    return { ...base, skills: r.skills, shiftTypes: r.shift_types, weeklyOff: r.weekly_off };
  }
  return {
    ...base, mode: r.mode, services: r.services, schedule: { workDays: r.work_days, slots: r.slots },
    leave: leaves.filter((l) => l.pro_id === r.id).map((l) => ({ from: l.from_date, to: l.to_date, reason: l.reason })),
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
  // Sample families, bookings and payments only in demo mode: a live database starts with no fake
  // customers (their mobile numbers would block real sign-ups) and no fake revenue.
  if (!DEMO_MODE) { console.log('Seed complete (nurses and experts only; DEMO_MODE is off).'); return; }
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
  await conn.query('INSERT INTO payments (id, booking_id, customer_id, amount, method, status, date, invoice_no) VALUES (?,?,?,?,?,?,?,?)',
    [x.id, x.bookingId, x.customerId, x.amount, x.method ?? null, x.status, x.date, x.invoiceNo ?? null]);
}
