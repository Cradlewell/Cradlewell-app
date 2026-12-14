// Customer accounts: sign in with the mobile number and a 6-digit code sent by SMS (MSG91); someone new then adds
// their name and email once. Or Continue with Google (then the mobile number is confirmed with an SMS code once).
// - No passwords. (Older accounts may still have a password hash: it only keeps their earlier sign-ins valid.)
// - After signing in the app gets a token (signed with AUTH_SECRET from .env.local, valid 90 days) and sends it
//   with every call. A customer with an account can only be read or saved with their own token.
// - Google: set GOOGLE_CLIENT_ID in .env.local (Google Cloud Console > APIs & Services > Credentials > OAuth client
//   ID, type "Web application", authorised redirect URI: <server address>/api/app/google/callback).
import { randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { buildSeed } from '../src/lib/seed.js';
import { db, ENV_FILE } from './db.mjs';

if (!process.env.AUTH_SECRET) {
  process.env.AUTH_SECRET = randomBytes(32).toString('base64url');
  appendFileSync(ENV_FILE, `\n# Secret behind customer sign-in tokens (local only, not committed)\nAUTH_SECRET=${process.env.AUTH_SECRET}\n`);
}

const TOKEN_DAYS = 90;
const b64 = (x) => Buffer.from(x).toString('base64url');
const sign = (kind, s) => createHmac('sha256', process.env.AUTH_SECRET).update(`${kind}:${s}`).digest('base64url');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// --- tokens ---------------------------------------------------------------------------------
// The token is signed together with the end of the account's old password hash (null for accounts made without a
// password, which is every new one), so sign-ins from before the switch to SMS codes keep working.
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

// Nurse sign-in (given to the nurse app by /api/app/nurse/link when her email and mobile are a nurse's): signed together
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

// Short-lived signed notes (Google sign-in, a confirmed mobile number for a new account).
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
// A mobile number just confirmed with an SMS code that has no account yet: lets that person add their name and email.
export const signupTicket = (mobile) => note('signup', { mobile }, 30);
export const readSignupTicket = (t) => readNote('signup', t);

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

// Old entries are removed, so these lists cannot grow without end.
const prune = (map) => { if (map.size > 5000) { const t = Date.now(); for (const [k, v] of map) if (v.until <= t) map.delete(k); } };
const count = (map, key, windowMs) => {
  prune(map);
  const m = map.get(key);
  map.set(key, m && m.until > Date.now() ? { n: m.n + 1, until: m.until } : { n: 1, until: Date.now() + windowMs });
};
const over = (map, key, max) => { const m = map.get(key); return !!m && m.until > Date.now() && m.n >= max; };

// Requests per visitor (IP address), e.g. at most 10 SMS codes an hour from one place, so a script cannot
// run up the SMS bill or use up the account's credit and stop codes reaching real families.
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

// --- SMS codes (sign in) ------------------------------------------------------------------------
// A 6-digit code is sent by SMS through MSG91 (MSG91_AUTH_KEY and MSG91_TEMPLATE_ID in .env.local; the template is
// the DLT-approved OTP text with ##OTP## where the code goes). Only an HMAC of the code is stored. A code lasts
// 10 minutes and allows 5 tries; a new one can be sent after 30 seconds, at most 5 an hour per number.
// Test servers (CRADLEWELL_MAIL_TEST=1) send nothing: see lastTestCode. Before MSG91 is set up, CRADLEWELL_SMS_CONSOLE=1
// prints the code in the server's own window instead (for trying the app on this computer only).
const CODE_MIN = 10;
const codeHash = (mobile, code) => sign('sms-code', `${mobile}:${code}`);
const testCodes = new Map();
export const lastTestCode = (mobile) => testCodes.get(mobile) ?? null;
const tooMany = (message) => Object.assign(new Error(message), { status: 429 });

async function sms(mobile, code) {
  if (process.env.CRADLEWELL_MAIL_TEST === '1') { testCodes.set(mobile, code); return; }
  if (!process.env.MSG91_AUTH_KEY || !process.env.MSG91_TEMPLATE_ID) {
    if (process.env.CRADLEWELL_SMS_CONSOLE === '1') { console.log(`SMS code for ${mobile.slice(0, 2)}******${mobile.slice(-2)}: ${code}`); return; }
    throw Object.assign(new Error('SMS is not set up on the server yet. Please contact the care team.'), { status: 503 });
  }
  const url = `https://control.msg91.com/api/v5/otp?${new URLSearchParams({ template_id: process.env.MSG91_TEMPLATE_ID, mobile: `91${mobile}`, otp: code, otp_expiry: String(CODE_MIN) })}`;
  let out;
  try {
    const r = await fetch(url, { method: 'POST', headers: { authkey: process.env.MSG91_AUTH_KEY, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15000) });
    out = await r.json().catch(() => ({}));
    if (!r.ok || out.type !== 'success') throw new Error(out.message || `HTTP ${r.status}`);
    console.log(`SMS code handed to MSG91 (request ${String(out.request_id ?? out.message ?? '?').slice(0, 40)})`); // find it in MSG91's logs
  } catch (e) {
    console.error('SMS failed:', String(e.message).slice(0, 120)); // MSG91's reason; no number or code is logged
    throw Object.assign(new Error('Could not send the SMS. Please check the number and try again.'), { status: 502 });
  }
}

// Sends a new code to a 10-digit mobile number.
export async function sendCode(mobile) {
  const now = Date.now();
  const [[row]] = await db().query('SELECT * FROM sms_codes WHERE mobile = ?', [mobile]);
  if (row && now - row.sent_at < 30e3) throw tooMany(`Please wait ${Math.ceil((30e3 - (now - row.sent_at)) / 1000)} seconds before asking for a new code.`);
  const count = row && now - row.sent_at < 3600e3 ? row.sent_count + 1 : 1;
  if (count > 5) throw tooMany('Too many codes sent to this number. Please try again in an hour.');
  const code = String(randomBytes(4).readUInt32BE() % 1e6).padStart(6, '0');
  // The send is claimed in one database step first, so two taps at the same moment send one SMS, not two.
  const fresh = [codeHash(mobile, code), count, now, now + CODE_MIN * 60e3];
  if (row) {
    const [claim] = await db().query('UPDATE sms_codes SET code_hash = ?, tries = 0, sent_count = ?, sent_at = ?, expires_at = ? WHERE mobile = ? AND sent_at = ?', [...fresh, mobile, row.sent_at]);
    if (!claim.affectedRows) throw tooMany('A code was just sent. Please wait 30 seconds before asking for a new one.');
  } else {
    try { await db().query('INSERT INTO sms_codes (mobile, code_hash, tries, sent_count, sent_at, expires_at) VALUES (?,?,0,?,?,?)', [mobile, ...fresh]); } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') throw tooMany('A code was just sent. Please wait 30 seconds before asking for a new one.');
      throw e;
    }
  }
  try { await sms(mobile, code); } catch (e) {
    // Not sent: the number is as before (the earlier code still works, and the person can try again at once).
    if (row) await db().query('UPDATE sms_codes SET code_hash = ?, tries = ?, sent_count = ?, sent_at = ?, expires_at = ? WHERE mobile = ? AND sent_at = ?', [row.code_hash, row.tries, row.sent_count, row.sent_at, row.expires_at, mobile, now]);
    else await db().query('DELETE FROM sms_codes WHERE mobile = ? AND sent_at = ?', [mobile, now]);
    throw e;
  }
}

// Checks a code. Right: the code can't be used again. Wrong: throws.
// Each try is counted in one database step before the code is compared, so many guesses sent at the same
// moment still get only 5 tries, and a right code can be used only once.
export async function useCode(mobile, code) {
  const bad = (message) => Object.assign(new Error(message), { status: 400 });
  const [counted] = await db().query('UPDATE sms_codes SET tries = tries + 1 WHERE mobile = ? AND tries < 5 AND expires_at >= ?', [mobile, Date.now()]);
  const [[row]] = await db().query('SELECT * FROM sms_codes WHERE mobile = ?', [mobile]);
  if (!row || row.expires_at < Date.now()) throw bad('This code has expired. Please ask for a new one.');
  if (!counted.affectedRows) throw bad('Too many wrong codes. Please ask for a new one.');
  if (!/^\d{6}$/.test(String(code ?? '')) || !same(codeHash(mobile, String(code)), row.code_hash)) {
    throw bad(row.tries >= 5 ? 'Too many wrong codes. Please ask for a new one.' : 'That code is not right. Please check the SMS and try again.');
  }
  const [gone] = await db().query('DELETE FROM sms_codes WHERE mobile = ? AND code_hash = ?', [mobile, row.code_hash]);
  if (!gone.affectedRows) throw bad('This code was already used. Please ask for a new one.');
}
