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

// Account customers get IDs of 5+ digits (CW-C-10001 ...). Shorter ones are the built-in demo families.
export const isAccountId = (id) => /^CW-C-\d{5,}$/.test(id ?? '');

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
export function sessionToken(customerId) {
  const body = `${customerId}.${Date.now() + TOKEN_DAYS * 864e5}`;
  return `${body}.${sign('session', body)}`;
}
// The customer ID in a valid token, or null.
export function tokenCustomer(token) {
  const m = /^(CW-C-\d+)\.(\d+)\.([\w-]+)$/.exec(token ?? '');
  if (!m || Number(m[2]) < Date.now() || !same(m[3], sign('session', `${m[1]}.${m[2]}`))) return null;
  return m[1];
}
export const bearer = (req) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;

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

// Too many wrong passwords for one email or mobile: wait 15 minutes.
const misses = new Map();
export function tooManyTries(key) {
  const m = misses.get(key);
  return !!m && m.until > Date.now() && m.n >= 5;
}
export function missed(key) {
  const m = misses.get(key);
  misses.set(key, m && m.until > Date.now() ? { n: m.n + 1, until: m.until } : { n: 1, until: Date.now() + 15 * 60e3 });
}
export const clearMisses = (key) => misses.delete(key);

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
  const isSignup = purpose === 'signup';
  await mail(email, isSignup ? 'Confirm your email for Cradlewell' : 'Reset your Cradlewell password', code,
    isSignup ? 'Thank you for joining Cradlewell. Please enter this code in the app to confirm your email address:' : 'We received a request to reset your Cradlewell password. Please enter this code in the app:');
  if (process.env.CRADLEWELL_MAIL_TEST === '1') testCodes.set(`${purpose}:${email}`, code);
  await db().query(`INSERT INTO email_codes (email, purpose, code_hash, data, tries, sent_count, sent_at, expires_at) VALUES (?,?,?,?,0,?,?,?)
    ON DUPLICATE KEY UPDATE code_hash = VALUES(code_hash), data = VALUES(data), tries = 0, sent_count = VALUES(sent_count), sent_at = VALUES(sent_at), expires_at = VALUES(expires_at)`,
  [email, purpose, codeHash(email, purpose, code), data ? JSON.stringify(data) : null, count, now, now + CODE_MIN * 60e3]);
}

// Checks a code. Right: returns the saved data ({} if none) and the code can't be used again. Wrong: throws.
export async function useCode(email, purpose, code) {
  const bad = (message) => Object.assign(new Error(message), { status: 400 });
  const [[row]] = await db().query('SELECT * FROM email_codes WHERE email = ? AND purpose = ?', [email, purpose]);
  if (!row || row.expires_at < Date.now()) throw bad('This code has expired. Please ask for a new one.');
  if (row.tries >= 5) throw bad('Too many wrong codes. Please ask for a new one.');
  if (!/^\d{6}$/.test(String(code ?? '')) || !same(codeHash(email, purpose, String(code)), row.code_hash)) {
    await db().query('UPDATE email_codes SET tries = tries + 1 WHERE email = ? AND purpose = ?', [email, purpose]);
    throw bad(row.tries >= 4 ? 'Too many wrong codes. Please ask for a new one.' : 'That code is not right. Please check the email and try again.');
  }
  await db().query('DELETE FROM email_codes WHERE email = ? AND purpose = ?', [email, purpose]);
  const d = row.data;
  return (typeof d === 'string' ? JSON.parse(d) : d) ?? {};
}
