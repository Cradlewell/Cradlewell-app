// Customer accounts: sign up with name, mobile, email and password; sign in with email or mobile and password;
// or Continue with Google (then only the mobile number is asked once).
// - Passwords are stored as scrypt hashes, never as text.
// - After signing in the app gets a token (signed with AUTH_SECRET from .env.local, valid 90 days) and sends it
//   with every call. A customer with an account can only be read or saved with their own token.
// - Google: set GOOGLE_CLIENT_ID in .env.local (Google Cloud Console > APIs & Services > Credentials > OAuth client
//   ID, type "Web application", authorised redirect URI: <server address>/api/app/google/callback).
import { scrypt, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { promisify } from 'node:util';
import nodemailer from 'nodemailer';
import { buildSeed } from '../src/lib/seed.js';
import { db } from './db.mjs';

if (!process.env.AUTH_SECRET) {
  process.env.AUTH_SECRET = randomBytes(32).toString('base64url');
  appendFileSync('.env.local', `\n# Secret behind customer sign-in tokens (local only, not committed)\nAUTH_SECRET=${process.env.AUTH_SECRET}\n`);
}

const scryptAsync = promisify(scrypt);
const TOKEN_DAYS = 90;
const b64 = (x) => Buffer.from(x).toString('base64url');
const sign = (kind, s) => createHmac('sha256', process.env.AUTH_SECRET).update(`${kind}:${s}`).digest('base64url');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// --- passwords ------------------------------------------------------------------------------
export async function hashPassword(pw) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64url')}$${(await scryptAsync(pw, salt, 64)).toString('base64url')}`;
}
export async function checkPassword(pw, stored) {
  const [kind, salt, hash] = String(stored ?? '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  return same((await scryptAsync(String(pw), Buffer.from(salt, 'base64url'), 64)).toString('base64url'), hash);
}

// --- tokens ---------------------------------------------------------------------------------
// The token is signed together with the end of the password hash: after a password change (or reset)
// every older token stops working. passwordHash: the account's stored hash (null for Google-only accounts).
const pwTail = (passwordHash) => String(passwordHash ?? '').slice(-12);
export function sessionToken(customerId, passwordHash) {
  const body = `${customerId}.${Date.now() + TOKEN_DAYS * 864e5}`;
  return `${body}.${sign('session', `${body}|${pwTail(passwordHash)}`)}`;
}
// The customer ID a token claims (not yet checked), or null. Check it with tokenValid.
export function tokenClaim(token) {
  const m = /^(CW-C-\d+)\.(\d+)\.([\w-]+)$/.exec(token ?? '');
  return m && Number(m[2]) >= Date.now() ? { id: m[1], body: `${m[1]}.${m[2]}`, sig: m[3] } : null;
}
export const tokenValid = (claim, passwordHash) => same(claim.sig, sign('session', `${claim.body}|${pwTail(passwordHash)}`));
export const bearer = (req) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;

// Nurse sign-in (same app; given by /api/app/nurse/me to an account whose email and mobile are a nurse's): signed together
// with the nurse's email and phone (see nurseKey in api.mjs), so changing either in the dashboard ends older sign-ins.
// A nurse token never passes as a family's token (other ID pattern).
export const nurseToken = (nurseId, key) => {
  const body = `${nurseId}.${Date.now() + TOKEN_DAYS * 864e5}`;
  return `${body}.${sign('nurse', `${body}|${String(key).toLowerCase()}`)}`;
};
export function nurseClaim(token) {
  const m = /^(CW-N-\d+)\.(\d+)\.([\w-]+)$/.exec(token ?? '');
  return m && Number(m[2]) >= Date.now() ? { id: m[1], body: `${m[1]}.${m[2]}`, sig: m[3] } : null;
}
export const nurseTokenValid = (claim, key) => same(claim.sig, sign('nurse', `${claim.body}|${String(key ?? '').toLowerCase()}`));

// Short-lived signed notes (Google sign-in, password reset).
function note(kind, obj, minutes) {
  const body = b64(JSON.stringify({ ...obj, exp: Date.now() + minutes * 60e3 }));
  return `${body}.${sign(kind, body)}`;
}
function readNote(kind, t) {
  const [body, sig] = String(t ?? '').split('.');
  if (!body || !sig || !same(sig, sign(kind, body))) return null;
  const v = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  return v.exp > Date.now() ? v : null;
}
// Allows setting a new password for one account. Stops working once the password has changed.
export const resetTicket = (customerId, passwordHash) => note('reset', { id: customerId, pw: String(passwordHash ?? '').slice(-12) }, 15);
export const readResetTicket = (t) => readNote('reset', t);

// After Google confirms who someone is: a short-lived signed note of it, handed to the app.
export const googleTicket = (g) => note('google', g, 15);
export const readTicket = (t) => readNote('google', t);

// --- checking what people type ---------------------------------------------------------------
const fail = (message) => Object.assign(new Error(message), { status: 400 });
export function cleanMobile(v) {
  let d = String(v ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (!/^[6-9]\d{9}$/.test(d)) throw fail('Enter a valid 10-digit mobile number.');
  return d;
}
export function cleanEmail(v) {
  const e = String(v ?? '').trim().toLowerCase();
  if (e.length > 120 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw fail('Enter a valid email address.');
  return e;
}
export function cleanName(v) {
  const n = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (n.length < 2 || n.length > 80) throw fail('Enter your full name.');
  return n;
}
export function checkNewPassword(pw) {
  const p = String(pw ?? '');
  if (p.length < 8 || p.length > 200 || !/[A-Za-z]/.test(p) || !/\d/.test(p)) throw fail('Password needs at least 8 characters, with a letter and a number.');
  return p;
}

// Too many wrong passwords: wait 15 minutes. Counted per login *and* visitor (5 tries), so someone else
// cannot lock a family out from their own phone, plus per login overall (30 tries), so guessing from
// many places is still slow. Old entries are removed, so the list cannot grow without end.
const misses = new Map();
const prune = (map) => { if (map.size > 5000) { const t = Date.now(); for (const [k, v] of map) if (v.until <= t) map.delete(k); } };
const count = (map, key, windowMs) => {
  prune(map);
  const m = map.get(key);
  map.set(key, m && m.until > Date.now() ? { n: m.n + 1, until: m.until } : { n: 1, until: Date.now() + windowMs });
};
const over = (map, key, max) => { const m = map.get(key); return !!m && m.until > Date.now() && m.n >= max; };
export const tooManyTries = (key, ip = '') => over(misses, `${key}|${ip}`, 5) || over(misses, key, 30);
export function missed(key, ip = '') { count(misses, `${key}|${ip}`, 15 * 60e3); count(misses, key, 15 * 60e3); }
export const clearMisses = (key, ip = '') => { misses.delete(`${key}|${ip}`); misses.delete(key); };

// Requests per visitor (IP address), e.g. at most 10 code emails an hour from one place, so a script
// cannot use up the email account's daily limit and stop codes reaching real families.
const hits = new Map();
export function rateLimit(ip, what, max, windowMs, message = 'Too many tries from this device. Please wait a while and try again.') {
  const key = `${what}|${ip}`;
  if (over(hits, key, max)) throw Object.assign(new Error(message), { status: 429 });
  count(hits, key, windowMs);
}
// The visitor's address. Behind a proxy (TRUST_PROXY=1) the proxy's X-Forwarded-For says who it is: the last entry,
// the one the proxy added (earlier entries are sent by the visitor and could be anything).
// Test servers (CRADLEWELL_MAIL_TEST=1): a test names its visitor with X-Test-Ip; without it each request counts
// as a new visitor, so long test runs from one computer are not slowed by these limits.
export const clientIp = (req) => (process.env.CRADLEWELL_MAIL_TEST === '1' ? String(req.headers['x-test-ip'] ?? '') || randomBytes(6).toString('hex') : '')
  || (process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() : '') || req.socket?.remoteAddress || '';

// --- a new account ----------------------------------------------------------------------------
// The app's data for a brand-new customer: no bookings, no address yet, a welcome note.
// Booking IDs come from a per-customer counter; each account starts its own range so IDs never clash.
export function newAccountData({ id, seq, name, mobile, email }, today) {
  const d = buildSeed('new');
  return {
    ...d,
    persona: 'account',
    customer: { id, name, mobile, email, location: '', careStage: null },
    addresses: [],
    family: [],
    counter: seq * 10000,
    notifications: d.notifications.map((n) => ({ ...n, date: today })),
  };
}

// Google's answer about an ID token (checks the signature and expiry for us).
export async function verifyGoogleIdToken(idToken, nonce) {
  let r;
  try { r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`, { signal: AbortSignal.timeout(15000) }); } catch { return null; }
  if (!r.ok) return null;
  const t = await r.json().catch(() => null);
  if (!t || t.aud !== process.env.GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(t.iss)) return null;
  if (String(t.email_verified) !== 'true' || !t.email || !t.sub || t.nonce !== nonce) return null;
  return { sub: t.sub, email: t.email.toLowerCase(), name: t.name || t.email.split('@')[0] };
}

// --- email codes (sign up and forgot password) ------------------------------------------------
// A 6-digit code is emailed from the Gmail account in .env.local (SMTP_USER, SMTP_PASS = Gmail app password).
// Only an HMAC of the code is stored. A code lasts 10 minutes and allows 5 tries; a new one can be sent
// after 30 seconds, at most 5 an hour. Test servers (CRADLEWELL_MAIL_TEST=1) do not email: see lastTestCode.
const CODE_MIN = 10;
const codeHash = (email, purpose, code) => sign(`code:${purpose}`, `${email}:${code}`);
const testCodes = new Map();
export const lastTestCode = (email, purpose) => testCodes.get(`${purpose}:${email}`) ?? null;
let mailer = null;
const tooMany = (message) => Object.assign(new Error(message), { status: 429 });

async function mail(to, subject, code, intro) {
  if (process.env.CRADLEWELL_MAIL_TEST === '1') return;
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) throw Object.assign(new Error('Email is not set up on the server yet. Please contact the care team.'), { status: 503 });
  // pool: the Gmail connection stays open between emails, so each code goes out quicker.
  mailer ??= nodemailer.createTransport({ service: 'gmail', pool: true, maxConnections: 2, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS.replace(/\s/g, '') } });
  // Kept plain on purpose: spam filters distrust styled banners and codes in the subject from a new sender.
  const lines = [`Hello,`, intro, code, `This code expires in ${CODE_MIN} minutes.`,
    `If you did not ask for this code, you can ignore this email. Your account stays safe.`, `Thank you,`, `The Cradlewell care team`];
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${subject}</title></head>
<body style="margin:0;padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#252332">
<p>${lines[0]}</p><p>${lines[1]}</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:6px;color:#3D57B0;margin:16px 0">${code}</p>
<p>${lines[3]}</p><p>${lines[4]}</p><p>${lines[5]}<br>${lines[6]}</p>
</body></html>`;
  try {
    const info = await mailer.sendMail({
      from: `"Cradlewell" <${process.env.SMTP_USER}>`, replyTo: process.env.SMTP_USER, to, subject, html, text: lines.join('\n\n'),
      // An automatic account email (RFC 3834), not a newsletter: no auto-replies to it.
      headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' },
    });
    // Gmail's answer (no address or code is logged): "accepted 1" means Gmail took the email for delivery.
    console.log(`Code email: accepted ${info.accepted.length}, rejected ${info.rejected.length}, ${String(info.response).slice(0, 60)}`);
    if (!info.accepted.length) throw new Error('rejected');
  } catch (e) {
    console.error('Email failed:', e.code ?? e.message);
    throw Object.assign(new Error('Could not send the email. Please check the address and try again.'), { status: 502 });
  }
}

// Emails a new code. `data` (sign-up details) is kept until the code is used.
export async function sendCode(email, purpose, data = null) {
  const now = Date.now();
  const [[row]] = await db().query('SELECT sent_at, sent_count FROM email_codes WHERE email = ? AND purpose = ?', [email, purpose]);
  if (row && now - row.sent_at < 30e3) throw tooMany(`Please wait ${Math.ceil((30e3 - (now - row.sent_at)) / 1000)} seconds before asking for a new code.`);
  const count = row && now - row.sent_at < 3600e3 ? row.sent_count + 1 : 1;
  if (count > 5) throw tooMany('Too many codes sent to this email. Please try again in an hour.');
  const code = String(randomBytes(4).readUInt32BE() % 1e6).padStart(6, '0');
  const [subject, intro] = {
    signup: ['Confirm your email for Cradlewell', 'Thank you for joining Cradlewell. Please enter this code in the app to confirm your email address:'],
    reset: ['Reset your Cradlewell password', 'We received a request to reset your Cradlewell password. Please enter this code in the app:'],
  }[purpose];
  await mail(email, subject, code, intro);
  if (process.env.CRADLEWELL_MAIL_TEST === '1') testCodes.set(`${purpose}:${email}`, code);
  await db().query(`INSERT INTO email_codes (email, purpose, code_hash, data, tries, sent_count, sent_at, expires_at) VALUES (?,?,?,?,0,?,?,?)
    ON DUPLICATE KEY UPDATE code_hash = VALUES(code_hash), data = VALUES(data), tries = 0, sent_count = VALUES(sent_count), sent_at = VALUES(sent_at), expires_at = VALUES(expires_at)`,
  [email, purpose, codeHash(email, purpose, code), data ? JSON.stringify(data) : null, count, now, now + CODE_MIN * 60e3]);
}

// Checks a code. Right: returns the saved data ({} if none) and the code can't be used again. Wrong: throws.
// Each try is counted in one database step before the code is compared, so many guesses sent at the same
// moment still get only 5 tries, and a right code can be used only once.
export async function useCode(email, purpose, code) {
  const bad = (message) => Object.assign(new Error(message), { status: 400 });
  const [counted] = await db().query('UPDATE email_codes SET tries = tries + 1 WHERE email = ? AND purpose = ? AND tries < 5 AND expires_at >= ?', [email, purpose, Date.now()]);
  const [[row]] = await db().query('SELECT * FROM email_codes WHERE email = ? AND purpose = ?', [email, purpose]);
  if (!row || row.expires_at < Date.now()) throw bad('This code has expired. Please ask for a new one.');
  if (!counted.affectedRows) throw bad('Too many wrong codes. Please ask for a new one.');
  if (!/^\d{6}$/.test(String(code ?? '')) || !same(codeHash(email, purpose, String(code)), row.code_hash)) {
    throw bad(row.tries >= 5 ? 'Too many wrong codes. Please ask for a new one.' : 'That code is not right. Please check the email and try again.');
  }
  const [gone] = await db().query('DELETE FROM email_codes WHERE email = ? AND purpose = ? AND code_hash = ?', [email, purpose, row.code_hash]);
  if (!gone.affectedRows) throw bad('This code was already used. Please ask for a new one.');
  const d = row.data;
  return (typeof d === 'string' ? JSON.parse(d) : d) ?? {};
}
