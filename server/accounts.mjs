// Customer accounts: sign in with the mobile number and a 6-digit code sent by SMS (MSG91); someone new then adds
// their name and email once.
// - No passwords. (Older accounts may still have a password hash: it only keeps their earlier sign-ins valid.)
// - After signing in the app gets a token (signed with AUTH_SECRET from .env.local, valid 180 days) and sends it
//   with every call. A customer with an account can only be read or saved with their own token.
import { randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { buildSeed } from '../src/lib/seed.js';
import { db, ENV_FILE } from './db.mjs';

if (!process.env.AUTH_SECRET) {
  process.env.AUTH_SECRET = randomBytes(32).toString('base64url');
  appendFileSync(ENV_FILE, `\n# Secret behind customer sign-in tokens (local only, not committed)\nAUTH_SECRET=${process.env.AUTH_SECRET}\n`);
}

const TOKEN_DAYS = 180;
const b64 = (x) => Buffer.from(x).toString('base64url');
const sign = (kind, s) => createHmac('sha256', process.env.AUTH_SECRET).update(`${kind}:${s}`).digest('base64url');
// Byte lengths, not string lengths: "é" is 1 character but 2 bytes, and timingSafeEqual throws on unequal lengths.
const same = (a, b) => { const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? '')); return x.length === y.length && timingSafeEqual(x, y); };

// --- tokens ---------------------------------------------------------------------------------
// The token is signed together with the end of the account's old password hash (null for accounts made without a
// password, which is every new one), so sign-ins from before the switch to SMS codes keep working.
// It is also signed with the account's token version (customers.token_ver): signing out raises it, which ends every
// earlier sign-in of that account on the server too (all its phones). Version 0 signs as before, so nobody is signed
// out by this change.
const pwTail = (passwordHash) => String(passwordHash ?? '').slice(-12);
const signed = (body, passwordHash, ver) => sign('session', `${body}|${pwTail(passwordHash)}${Number(ver) ? `|v${Number(ver)}` : ''}`);
export function sessionToken(customerId, passwordHash, ver = 0) {
  const body = `${customerId}.${Date.now() + TOKEN_DAYS * 864e5}`;
  return `${body}.${signed(body, passwordHash, ver)}`;
}
// The customer ID a token claims (not yet checked), or null. Check it with tokenValid.
export function tokenClaim(token) {
  const m = /^(CW-C-\d+)\.(\d+)\.([\w-]+)$/.exec(token ?? '');
  return m && Number(m[2]) >= Date.now() ? { id: m[1], body: `${m[1]}.${m[2]}`, sig: m[3] } : null;
}
export const tokenValid = (claim, passwordHash, ver = 0) => same(claim.sig, signed(claim.body, passwordHash, ver));
export const bearer = (req) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;


// Short-lived signed notes (a confirmed mobile number for a new account).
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

// Old entries are removed once a minute (not on every request, which got slow with many visitors), so these lists
// cannot grow without end. Past 100,000 live entries the oldest goes first.
const prune = (map) => { const t = Date.now(); for (const [k, v] of map) if (v.until <= t) map.delete(k); };
const count = (map, key, windowMs) => {
  if (map.size >= 100000 && !map.has(key)) map.delete(map.keys().next().value);
  const m = map.get(key);
  map.set(key, m && m.until > Date.now() ? { n: m.n + 1, until: m.until } : { n: 1, until: Date.now() + windowMs });
};
const over = (map, key, max) => { const m = map.get(key); return !!m && m.until > Date.now() && m.n >= max; };

// Requests per visitor (IP address), e.g. at most 10 SMS codes an hour from one place, so a script cannot
// run up the SMS bill or use up the account's credit and stop codes reaching real families.
const hits = new Map();
setInterval(() => prune(hits), 60e3).unref();
export function rateLimit(ip, what, max, windowMs, message = 'Too many tries from this device. Please wait a while and try again.') {
  const key = `${what}|${ip}`;
  if (over(hits, key, max)) throw Object.assign(new Error(message), { status: 429 });
  count(hits, key, windowMs);
}
// The visitor's address. Behind a proxy (TRUST_PROXY=1) the proxy's X-Forwarded-For says who it is: the last entry,
// the one the proxy added (earlier entries are sent by the visitor and could be anything).
// Test servers (CRADLEWELL_MAIL_TEST=1): a test names its visitor with X-Test-Ip; without it each request counts
// as a new visitor, so long test runs from one computer are not slowed by these limits.
// An IPv6 address counts by its first 64 bits: one home or phone gets a whole block of addresses, so counting each
// address alone would let one visitor dodge every limit.
export const clientIp = (req) => ipGroup((process.env.CRADLEWELL_MAIL_TEST === '1' ? String(req.headers['x-test-ip'] ?? '') || randomBytes(6).toString('hex') : '')
  || (process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() : '') || req.socket?.remoteAddress || '');
function ipGroup(ip) {
  if (!ip.includes(':') || /^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(ip)) return ip;
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return `${full.slice(0, 4).join(':')}::/64`;
}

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
    careTeam: [], // filled by their own bookings (never the sample coordinator)
    counter: seq * 10000,
    notifications: d.notifications.map((n) => ({ ...n, date: today })),
  };
}

// --- SMS codes (sign in) ------------------------------------------------------------------------
// A 6-digit code is sent by SMS through MSG91 (MSG91_AUTH_KEY and MSG91_TEMPLATE_ID in .env.local; the template is
// the DLT-approved OTP text with ##OTP## where the code goes). Only an HMAC of the code is stored. A code lasts
// 10 minutes and allows 5 tries; a new one can be sent after 30 seconds, at most 10 an hour per number (3 from one visitor).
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

// All SMS codes this server sends: at most SMS_HOURLY_MAX an hour and SMS_DAILY_MAX a day (defaults 300 and 2000), so a
// script using many addresses still cannot run up the MSG91 bill. shortcut: counted in this process (one server).
const smsSent = { hour: { n: 0, until: 0 }, day: { n: 0, until: 0 } };
function smsBudget() {
  const t = Date.now();
  for (const [k, ms] of [['hour', 3600e3], ['day', 864e5]]) if (smsSent[k].until <= t) smsSent[k] = { n: 0, until: t + ms };
  const hourMax = Number(process.env.SMS_HOURLY_MAX) || 300, dayMax = Number(process.env.SMS_DAILY_MAX) || 2000;
  if (smsSent.hour.n >= hourMax || smsSent.day.n >= dayMax) {
    console.error('SMS budget reached: no more sign-in codes until it resets (SMS_HOURLY_MAX / SMS_DAILY_MAX).');
    throw Object.assign(new Error('Sign-in is very busy right now. Please try again in a little while.'), { status: 503 });
  }
  smsSent.hour.n++; smsSent.day.n++;
}

// The reviewer test account (Google Play and Razorpay check the app by signing in, and cannot receive an SMS):
// REVIEW_MOBILE (10 digits) and REVIEW_CODE (6 digits) in .env.local. That one number gets no SMS: its code is
// always REVIEW_CODE, with the same limits as any other (5 tries, 10 minutes, codes an hour). Use a number no
// family uses. Without both set, there is no such account.
const reviewCode = (mobile) => {
  const n = process.env.REVIEW_MOBILE, c = process.env.REVIEW_CODE;
  return n && c && /^[6-9]\d{9}$/.test(n) && /^\d{6}$/.test(c) && mobile === n ? c : null;
};

// Sends a new code to a 10-digit mobile number. ip: who asked. One visitor can ask for one number at most 3 times an
// hour, and a number gets at most 10 codes an hour, so one stranger cannot use up a family's codes.
export async function sendCode(mobile, ip = '') {
  const now = Date.now();
  const [[row]] = await db().query('SELECT * FROM sms_codes WHERE mobile = ?', [mobile]);
  if (row && now - row.sent_at < 30e3) throw tooMany(`Please wait ${Math.ceil((30e3 - (now - row.sent_at)) / 1000)} seconds before asking for a new code.`);
  const count = row && now - row.sent_at < 3600e3 ? row.sent_count + 1 : 1;
  if (count > 10) throw tooMany('Too many codes sent to this number. Please try again in an hour.');
  rateLimit(`${ip}|${mobile}`, 'code-number', 3, 3600e3, 'Too many codes asked for this number from this device. Please try again in an hour.');
  const review = reviewCode(mobile);
  if (!review) smsBudget();
  const code = review ?? String(randomBytes(4).readUInt32BE() % 1e6).padStart(6, '0');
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
  try { if (review) console.log('Reviewer test number asked to sign in (no SMS sent).'); else await sms(mobile, code); } catch (e) {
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
