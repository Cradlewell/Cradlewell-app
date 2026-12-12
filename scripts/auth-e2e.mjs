// Sign in with mobile number + SMS code, new accounts, and Continue with Google, in headless Chrome against a TEST
// server (never the live one):
//   CRADLEWELL_GOOGLE_TEST=1 CRADLEWELL_MAIL_TEST=1 MYSQL_DATABASE=cradlewell_test PORT=5198 node server.mjs
//   BASE=http://localhost:5198/ node scripts/auth-e2e.mjs [screenshotDir]
// CRADLEWELL_GOOGLE_TEST=1 lets the test stand in for Google (/api/app/google/start?test_email=...).
// CRADLEWELL_MAIL_TEST=1: codes are not sent by SMS; the test reads them from /api/app/test/code.
import { open } from './cdp.mjs';

const OUT = process.argv[2];
const BASE = process.env.BASE || 'http://localhost:5198/';
if (/:5173\b/.test(BASE)) { console.error('Run this against a test server, not the live one.'); process.exit(1); }
const p = await open({ port: 9351 });
const results = [];
const check = (name, cond, extra = '') => results.push((cond ? 'PASS  ' : 'FAIL  ') + name + (cond ? '' : `   [${extra}]`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const body = () => p.evaluate('document.body.innerText');
const hash = () => p.evaluate('location.hash');
const shot = async (name) => { if (OUT) await p.screenshot(`${OUT}/${name}.png`); };
const session = () => p.evaluate('JSON.parse(localStorage.getItem("cradlewell:session"))');
// Types into the n-th input matching the selector (the app listens to input events).
const type = (sel, value, n = 0) => p.evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(sel)})[${n}]; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); })()`).then(() => sleep(120));
const submit = async (label) => { await p.click(label, 'button'); await sleep(900); };
const api = (path, init = {}) => fetch(`${BASE}api${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => ({})) }));
const post = (path, b, headers = {}) => api(path, { method: 'POST', headers, body: JSON.stringify(b) });
const lastCode = (mobile) => api(`/app/test/code?mobile=${mobile}`).then((r) => r.data.code);
const forgetCode = (mobile) => api(`/app/test/code?mobile=${mobile}`, { method: 'DELETE' });
const signOut = async () => { await p.hash('/profile'); await p.evaluate('window.confirm = () => true'); await p.click('Logout'); await sleep(500); };
// The whole sign-in on screen: mobile number, Send OTP, the code from the "SMS".
const signInUI = async (mobile) => {
  await forgetCode(mobile);
  await type('input[autocomplete=tel-national]', mobile);
  await submit('Send OTP');
  await type('input[autocomplete=one-time-code]', await lastCode(mobile));
  await submit('Verify and continue'); await sleep(600);
};

const tag = Date.now().toString().slice(-7);
const mobile = `9${tag}11`.slice(0, 10);
const email = `asha.${tag}@example.net`;

await p.goto(BASE);
await p.evaluate('localStorage.clear(); sessionStorage.clear()');
await p.goto(`${BASE}#/home`); await sleep(600);

// --- sign in screen first ---
let t = await body();
check('01 With the server and nobody signed in, the app opens on Sign in: mobile number, Send OTP, Google', t.includes('Welcome to Cradlewell') && t.includes('Mobile number') && t.includes('Send OTP')
  && t.includes('Continue with Google') && !/password/i.test(t) && !t.includes('My Bookings'), t.slice(0, 200));
await shot('auth-01-sign-in');
await submit('Send OTP');
check('    Empty: "Mobile number is required." under that field', (await body()).includes('Mobile number is required.') && (await p.evaluate('document.querySelectorAll(".auth-in.bad").length')) === 1);
await type('input[autocomplete=tel-national]', '12345');
await submit('Send OTP');
check('    Wrong number is refused before anything is sent', (await body()).includes('Enter a valid 10-digit mobile number.'));

// --- a new number: code, then name and email ---
await type('input[autocomplete=tel-national]', `+91 ${mobile}`);
await submit('Send OTP');
t = await body();
check('02 Send OTP: the code step names the number', t.includes('Enter the code') && t.includes(`We sent a 6-digit code by SMS to +91 ${mobile}`) && !(await session()), t.slice(0, 200));
await shot('auth-02-code');
await submit('Verify and continue');
check('    Code is required', (await body()).includes('Enter the 6-digit code from the SMS.'));
const code1 = await lastCode(mobile);
await type('input[autocomplete=one-time-code]', code1 === '000000' ? '111111' : '000000');
await submit('Verify and continue');
check('    Wrong code is refused', (await body()).includes('That code is not right.'));
check('    "Send a new code" waits 30 seconds', (await body()).includes('You can ask for a new code in'));
const tooSoon = await post('/app/otp/start', { mobile });
check('    Asking again within 30 seconds is refused', tooSoon.status === 429 && /Please wait/.test(tooSoon.data.error), JSON.stringify(tooSoon.data));
await type('input[autocomplete=one-time-code]', code1);
await submit('Verify and continue');
t = await body();
check('    New number: "Tell us about you" (name, email, terms); no account yet', t.includes('Tell us about you') && t.includes(`+91 ${mobile} is confirmed`) && t.includes('Full name') && t.includes('Email') && !(await session()), t.slice(0, 200));
check('    Every field is required: red * on name, email and the agree box', (await p.evaluate('document.querySelectorAll("form .auth-f .req").length')) === 3);
await shot('auth-03-new-account');
await submit('Continue');
check('    Empty form: "Full name is required."', (await body()).includes('Full name is required.'));
await type('input[autocomplete=name]', 'Asha Verma');
check('    Typing in the field clears its message', !(await body()).includes('Full name is required.'));
await submit('Continue');
check('    Then email', (await body()).includes('Email is required.'));
await type('input[type=email]', 'not-an-email');
await submit('Continue');
check('    Wrong email is refused', (await body()).includes('Enter a valid email address.'));
await type('input[type=email]', email);
await submit('Continue');
check('    Terms must be agreed', (await body()).includes('Please agree to the Terms'));
await p.evaluate('document.querySelector(".auth-check input").click()'); await sleep(100);
await submit('Continue'); await sleep(800);
const s1 = await session();
t = await body();
check('    Account made: signed in and on Home', (await hash()) === '#/home' && /^CW-C-\d{5,}$/.test(s1?.customerId ?? '') && t.includes('Asha') && !t.includes('Priya'), JSON.stringify(s1));
const reused = await post('/app/otp/verify', { mobile, code: code1 });
check('    A used code cannot be used again', reused.status === 400 && /expired/.test(reused.data.error), JSON.stringify(reused.data));
const forgedSignup = await post('/app/otp/signup', { signupToken: 'eyJtb2JpbGUiOiI5ODc2NTQzMjEwIn0.forged', name: 'Someone', email: `x.${tag}@example.net` });
check('    A made-up sign-up token is refused', forgedSignup.status === 401, forgedSignup.status);
const oldRoutes = await Promise.all(['/app/signin', '/app/signup/start', '/app/password/start'].map((r) => post(r, { login: mobile, password: 'babysteps24', email })));
check('    Password sign-in, sign-up and reset are gone', oldRoutes.every((r) => r.status === 404), oldRoutes.map((r) => r.status).join(' '));

// --- the server keeps accounts private ---
const noToken = await api(`/app/state?customer=${s1.customerId}`);
const withToken = await api(`/app/state?customer=${s1.customerId}`, { headers: { Authorization: `Bearer ${s1.token}` } });
check('03 Account data needs its own sign-in token', noToken.status === 401 && withToken.status === 200 && withToken.data.customer.customer.email === email && withToken.data.customer.customer.mobile === mobile && withToken.data.customer.bookings.length === 0, `${noToken.status} ${withToken.status}`);
const forged = await api('/app/state', { method: 'PUT', body: JSON.stringify({ db: { ...withToken.data.customer, customer: { ...withToken.data.customer.customer, name: 'Hacker' } }, force: true }) });
check('    Saving someone\'s account without their token is refused', forged.status === 401, forged.status);
const demo = await api('/app/state?customer=CW-C-0001');
check('    Demo families on the server also need a sign-in (no open reads or writes)', demo.status === 401, demo.status);
await p.hash('/profile'); await sleep(300);
t = await body();
check('    Profile shows the new account and no Demo tools', t.includes('Asha Verma') && t.includes(mobile) && !t.includes('Demo tools') && !t.includes('Load demo'));
await p.hash('/profile'); await sleep(200);

// --- sign out, sign in again ---
await signOut();
const localAfter = await p.evaluate('JSON.parse(localStorage.getItem("cradlewell:demo:v4")).db.customer.id');
check('04 Logout: back to Sign in; the account\'s data is gone from the phone', (await body()).includes('Welcome to Cradlewell') && !(await session()) && localAfter === 'CW-C-0001', localAfter);
await signInUI(mobile);
check('    Known number: the code signs straight in (no name or email asked again)', (await hash()) === '#/home' && (await session())?.customerId === s1.customerId);
await signOut();

// --- one account per email ---
const other = `8${tag}33`.slice(0, 10);
await signInUI(other);
await type('input[autocomplete=name]', 'Someone Else');
await type('input[type=email]', email.toUpperCase());
await p.evaluate('document.querySelector(".auth-check input").click()');
await submit('Continue');
check('05 New number with an email already used: told so under the email (no account made)', (await body()).includes('This email already has an account.') && !(await session()));
await p.hash('/signin'); await p.reload(); await sleep(500);

// --- too many wrong codes ---
const victim = `7${tag}44`.slice(0, 10);
await post('/app/otp/start', { mobile: victim });
const right = await lastCode(victim);
const guesses = await Promise.all(Array.from({ length: 8 }, (_, i) => post('/app/otp/verify', { mobile: victim, code: String((Number(right) + 1 + i) % 1e6).padStart(6, '0') })));
const late = await post('/app/otp/verify', { mobile: victim, code: right });
check('06 After 5 wrong codes even the right one is refused (ask for a new code)', guesses.every((g) => g.status === 400) && late.status === 400 && /Too many wrong codes/.test(late.data.error), JSON.stringify(late.data));

// --- Continue with Google ---
const google = async (gEmail, gName, nonce = 'n' + Math.random().toString(16).slice(2).padEnd(20, '0')) => {
  await p.evaluate(`localStorage.setItem("cradlewell:google-nonce", ${JSON.stringify(nonce)})`);
  await p.goto(`${BASE}api/app/google/start?nonce=${nonce}&from=web&test_email=${encodeURIComponent(gEmail)}&test_name=${encodeURIComponent(gName)}`);
  await sleep(900);
};
const gEmail = `meera.${tag}@gmail.com`;
await google(gEmail, 'Meera Nair');
t = await body();
check('07 Google, new person: only the mobile number is asked', t.includes('One last step') && t.includes('Meera Nair') && t.includes(gEmail) && t.includes('Mobile number') && !/password/i.test(t), t.slice(0, 200));
await shot('auth-04-google-phone');
await type('input[autocomplete=tel-national]', '12345');
await submit('Send OTP');
check('    Wrong mobile number is refused', (await body()).includes('Enter a valid 10-digit mobile number.'));
const gMobile = `8${tag}22`.slice(0, 10);
await type('input[autocomplete=tel-national]', gMobile);
await submit('Send OTP');
check('    The number is confirmed with an SMS code first', (await body()).includes('Confirm your mobile number') && (await body()).includes(`+91 ${gMobile}`));
const noCode = await post('/app/google', { ticket: 'x', nonce: 'y', mobile: gMobile });
check('    (The server refuses a Google sign-up without the code)', noCode.status === 401 || noCode.status === 400, noCode.status);
await type('input[autocomplete=one-time-code]', await lastCode(gMobile));
await submit('Verify and continue'); await sleep(600);
const s2 = await session();
check('    Then signed in, on Home', (await hash()) === '#/home' && s2?.customerId && s2.customerId !== s1.customerId && (await body()).includes('Meera'), JSON.stringify(s2));
await signOut();
await google(gEmail, 'Meera Nair'); await sleep(500);
check('08 Google again: straight into the app', (await hash()) === '#/home' && (await session())?.customerId === s2.customerId);
await signOut();
await google(`asha.g.${tag}@gmail.com`, 'Asha V');
await type('input[autocomplete=tel-national]', mobile);
await forgetCode(mobile);
await submit('Send OTP');
await type('input[autocomplete=one-time-code]', await lastCode(mobile));
await submit('Verify and continue'); await sleep(600);
check('    Google with a number that already has an account: Google is added to that account', (await session())?.customerId === s1.customerId);
await signOut();
await google(`asha.g.${tag}@gmail.com`, 'Asha V'); await sleep(500);
check('    ...and next time Google signs straight into it', (await session())?.customerId === s1.customerId);
await signOut();
await p.evaluate('localStorage.setItem("cradlewell:google-nonce", "someone-elses-nonce-000")');
await p.goto(`${BASE}api/app/google/start?nonce=n00000000000000000000&from=web&test_email=${encodeURIComponent(gEmail)}`); await sleep(900);
check('    A Google answer meant for another browser is refused', (await body()).includes('Google sign-in expired') && !(await session()));
await p.hash('/auth/google/failed'); await sleep(300);
check('    Google failed: message and Back to sign in', (await body()).includes('Google sign-in did not work'));
await p.hash('/signin'); await p.reload(); await sleep(500);

// --- offline demo is unchanged ---
await p.evaluate('localStorage.clear(); localStorage.setItem("cradlewell:api", "off")');
await p.goto(`${BASE}#/home`); await p.reload(); await sleep(500);
check('10 Without the server (offline demo) the app opens as before', (await body()).includes('A little care makes a big difference.'));

// Refused sign-ins and wrong codes (400, 401, 404, 409) show as failed requests in the console: expected here.
const errors = p.errors.filter((e) => !/Failed to load resource: the server responded with a status of (400|401|404|409|429)/.test(e));
check('    No page errors', errors.length === 0, errors.join(' | '));
console.log(results.join('\n'));
const failed = results.filter((r) => !r.startsWith('PASS')).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
p.close();
process.exit(failed ? 1 : 0);
