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
import { DEMO_MEET_URL } from '../src/config.js';
import { datesBetween, dow } from '../src/lib/dates.js';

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
  `CREATE TABLE IF NOT EXISTS customers (
    id VARCHAR(20) PRIMARY KEY,
    name VARCHAR(80) NOT NULL, mobile VARCHAR(20) NULL, email VARCHAR(120) NULL, area VARCHAR(60) NULL,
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
    customer_id VARCHAR(20) NOT NULL, status VARCHAR(20) NOT NULL, created_at DATE NOT NULL, data JSON NOT NULL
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
  for (const sql of SCHEMA) await p.query(sql);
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
  const [[{ n }]] = await p.query('SELECT COUNT(*) AS n FROM professionals');
  if (n === 0) {
    const c = await p.getConnection();
    try { await c.beginTransaction(); await seed(c); await c.commit(); } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
  }
  pool = p;
  return pool;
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
// Other families' nursing and expert bookings match the app's offline sample data exactly
// (so nurse availability for 7–9 Dec stays as specified), plus home visits this week.
async function seed(p) {
  console.log('Seeding MySQL with the Cradlewell demo data…');
  let i = 0;
  for (const pro of [...professionals, ...nurses]) await insertPro(p, { ...pro, sample: true }, i++);
  for (const pro of professionals) {
    for (const l of pro.leave ?? []) await p.query('INSERT INTO leaves (pro_id, from_date, to_date, reason) VALUES (?,?,?,?)', [pro.id, l.from, l.to, l.reason]);
  }
  const app = buildSeed('new');
  for (const l of app.nurseLeaves) await p.query('INSERT INTO leaves (pro_id, from_date, to_date, reason) VALUES (?,?,?,?)', [l.nurseId, l.from, l.to, l.reason]);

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
  const addressOf = (cid) => { const f = families.find((x) => x.id === cid); return { id: 'A-1', label: 'Home', line1: 'Sample address (demo)', area: f.area, city: 'Bengaluru' }; };

  // Nursing: [bookingId, customer, nurse, from, to, shiftType, start, end, package, amount, created]
  const nursing = [
    ['EXT-1', 'CW-C-0101', 'CW-N-002', '2026-12-07', '2026-12-09', 'day', '09:00', '17:00', 'trial-3', 10000, '2026-11-28'],
    ['EXT-2', 'CW-C-0105', 'CW-N-003', '2026-12-07', '2026-12-15', 'day', '09:00', '17:00', 'weekly-day', 15000, '2026-11-29'],
    ['EXT-3', 'CW-C-0103', 'CW-N-004', '2026-12-10', '2026-12-12', 'day', '09:00', '17:00', 'trial-3', 10000, '2026-12-01'],
    ['EXT-4', 'CW-C-0104', 'CW-N-005', '2026-12-14', '2026-12-19', 'day', '09:00', '17:00', 'weekly-day', 15000, '2026-12-02'],
    ['EXT-5', 'CW-C-0106', 'CW-N-007', '2026-11-30', '2026-12-05', 'day', '09:00', '17:00', 'weekly-day', 15000, '2026-11-26'],
    ['EXT-6', 'CW-C-0102', 'CW-N-002', '2026-12-01', '2026-12-03', 'night', '21:00', '06:00', 'trial-3', 10000, '2026-11-27'],
  ];
  for (const [id, cid, nurseId, from, to, shiftType, start, end, packageId, amount, created] of nursing) {
    const dates = datesBetween(from, to).filter((d) => dow(d) !== 0);
    const label = shiftType === 'night' ? 'Newborn Nursing — Night shift' : 'Newborn Nursing — Day shift';
    const booking = {
      id, type: 'nursing', customerId: cid, serviceId: 'newborn-nursing', proId: nurseId, packageId, optionLabel: { 'trial-3': '3-Day Trial', 'weekly-day': 'Weekly Day Care', 'monthly-night': 'Monthly Night Care' }[packageId],
      sessionsTotal: dates.length, amount, start: from, end: to, dates, shiftType, shiftStart: start, shiftEnd: end, address: addressOf(cid),
      status: 'confirmed', paymentStatus: 'paid', assignmentStatus: 'confirmed', createdAt: created, paymentId: `P-${id}`,
    };
    await insertBooking(p, booking);
    for (const [k, date] of dates.entries()) {
      await insertSession(p, { id: `${id}-S${k + 1}`, bookingId: id, customerId: cid, proId: nurseId, serviceId: 'newborn-nursing', title: label, date, start, end, mode: 'home', status: 'confirmed', seq: k + 1, of: dates.length });
      await p.query('INSERT INTO nurse_shifts (nurse_id, date, start, end, shift_type, customer_id, booking_id) VALUES (?,?,?,?,?,?,?)', [nurseId, date, start, end, shiftType, cid, id]);
    }
    await insertPayment(p, { id: `P-${id}`, bookingId: id, customerId: cid, amount, method: 'UPI', status: 'paid', date: created, invoiceNo: `INV-${id}` });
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
    'CW-E-004': ['postnatal-yoga', 'Postnatal Yoga Consultation', 300], 'CW-E-005': ['physiotherapy', 'Physiotherapy Consultation', 900],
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
