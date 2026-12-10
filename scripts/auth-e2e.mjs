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
const delOff = () => p.evaluate('[...document.querySelectorAll("button")].find((b) => b.innerText.includes("Delete demo"))?.disabled');
check('    Profile shows the new account and Demo tools (Delete demo only once a demo is loaded)', t.includes('Asha Verma') && t.includes(mobile) && t.includes('Demo tools') && t.includes('Load demo') && (await delOff()) === true);
// Load demo on a signed-in account: sample bookings on this phone only; the account on the server is not changed.
await p.evaluate('window.confirm = () => true');
await p.click('Load demo'); await sleep(500);
await p.hash('/bookings'); await sleep(300);
const inDemo = await body();
await sleep(4500); // one sync round of the app (every 4 seconds)
const srvDemo = await api(`/app/state?customer=${s1.customerId}`, { headers: { Authorization: `Bearer ${s1.token}` } });
check('    Load demo: sample bookings on this phone; the account on the server is unchanged', !inDemo.includes('Your care journey starts here.') && inDemo.includes('Mental Wellness Consultation') && srvDemo.data.customer.bookings.length === 0
  && srvDemo.data.customer.customer.name === 'Asha Verma' && (await session())?.customerId === s1.customerId, `${srvDemo.status} ${srvDemo.data.customer?.bookings?.length}`);
await p.hash('/profile'); await sleep(200);
check('    Demo is on: Profile says so and Delete demo can be used', (await body()).includes('Demo is on') && (await delOff()) === false);
await p.click('Delete demo'); await sleep(1500);
await p.hash('/profile'); await sleep(300);
t = await body();
await p.hash('/bookings'); await sleep(300);
const afterDemo = await body();
check('    Delete demo: the real account data is back (no sample bookings)', t.includes('Asha Verma') && t.includes(mobile) && !afterDemo.includes('Mental Wellness Consultation') && afterDemo.includes('Your care journey starts here.'), afterDemo.slice(0, 200));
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

// --- a nurse uses the same app: same sign-in, same tabs, her visits on Home, Check in with the family's PIN ---
// The server's test clock is 2026-12-03 15:52; the shift is 16:00-20:00 (the nurse also has a 21:00 night shift from the demo data), so check-in is open (from 15:00).
{
  const ENV = (await import('node:fs')).readFileSync('.env.local', 'utf8');
  const login = await fetch(`${BASE}api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ENV.match(/^ADMIN_EMAIL=(.*)$/m)?.[1], password: ENV.match(/^ADMIN_PASSWORD=(.*)$/m)?.[1] }) });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const admin = (path, init = {}) => api(path, { ...init, headers: { Cookie: cookie } });
  const account = async (name, mail, mob) => {
    await post('/app/otp/start', { mobile: mob });
    const { signupToken } = (await post('/app/otp/verify', { mobile: mob, code: await lastCode(mob) })).data;
    return (await post('/app/otp/signup', { signupToken, name, email: mail })).data;
  };
  const famEmail = `family.${tag}@example.net`; const famMobile = `8${tag}21`.slice(0, 10);
  const nurseEmail = `lakshmi.${tag}@example.net`; const nurseMobile = `7${tag}31`.slice(0, 10);
  const fam = await account('Rao Family', famEmail, famMobile);
  await account('Lakshmi', nurseEmail, nurseMobile);
  // The care team: a nursing booking for the family with the first nurse free that day, and her email saved as Lakshmi's.
  const bid = `NV-UI-${tag}`; const date = '2026-12-03';
  let saved; let nid;
  for (const id of ['CW-N-008', 'CW-N-007', 'CW-N-001', 'CW-N-002', 'CW-N-003', 'CW-N-004']) {
    const { data: { customer: d } } = await admin(`/app/state?customer=${fam.customerId}`);
    d.bookings.push({ id: bid, type: 'nursing', customerId: fam.customerId, serviceId: 'newborn-nursing', proId: id, packageId: 'trial-3', optionLabel: '3-Day Trial', sessionsTotal: 1, amount: 1,
      start: date, end: date, dates: [date], shiftType: 'day', shiftStart: '16:00', shiftEnd: '20:00', status: 'confirmed', paymentStatus: 'paid', assignmentStatus: 'confirmed', createdAt: '2026-12-01',
      address: { label: 'Home', line1: 'Flat 1', area: 'Whitefield', city: 'Bengaluru' } });
    d.sessions.push({ id: `${bid}-1`, bookingId: bid, customerId: fam.customerId, proId: id, serviceId: 'newborn-nursing', title: 'Newborn Nursing — Day shift', date, start: '16:00', end: '20:00', mode: 'home', status: 'confirmed', seq: 1, of: 1 });
    d.nurseShifts = [...d.nurseShifts, { nurseId: id, date, start: '16:00', end: '20:00', shiftType: 'day', customerId: fam.customerId, bookingId: bid }];
    saved = await admin(`/admin/customers/${fam.customerId}/state`, { method: 'PUT', body: JSON.stringify({ db: d }) });
    if (saved.status === 200) { nid = id; break; }
  }
  const pro = (await admin('/admin/pros')).data.pros.find((x) => x.id === nid);
  const proSaved = await admin(`/admin/pros/${nid}`, { method: 'PUT', body: JSON.stringify({ ...pro, phone: nurseMobile, email: nurseEmail }) });
  const signInAs = async (mob) => {
    await p.evaluate('localStorage.setItem("cradlewell:clock", "fixed")'); await p.reload(); await sleep(400);
    await signInUI(mob); await sleep(900);
  };

  // The family: Visit Details shows the check-in PIN.
  await signInAs(famMobile);
  await p.hash(`/visit/${bid}-1`); await sleep(800);
  const pinIn = await p.evaluate('document.querySelector(".pin-digits")?.getAttribute("aria-label")?.replace(/ /g, "") ?? ""');
  const famText = await body();
  check('11 Family: Visit Details shows the check-in PIN to give the nurse', saved.status === 200 && proSaved.status === 200 && /^\d{4}$/.test(pinIn) && famText.includes('Check-in PIN') && !famText.includes('Your visits'),
    `${saved.status} ${proSaved.status} ${pinIn} ${famText.slice(0, 300)}`);
  await shot('11-family-pin');
  await signOut();

  // The nurse: same sign-in screen, same tabs; Home shows her visit with the family's name.
  await signInAs(nurseMobile);
  await p.hash('/home'); await sleep(2500);
  const home = await p.evaluate('document.querySelector(".nurse-own")?.innerText ?? ""');
  const tabs = await p.evaluate('[...document.querySelectorAll(".bottom-nav button")].map((b) => b.innerText.trim()).join("|")');
  check('12 Nurse: same sign-in and tabs; Home shows her visit (family, time, check-in open)', home.includes('Your visits') && home.includes('Rao Family') && home.includes('4:00 PM') && home.includes('Check-in is open')
    && tabs.includes('Home') && tabs.includes('My Bookings') && tabs.includes('Book Care') && tabs.includes('Profile'), `${home} | ${tabs}`);
  await shot('12-nurse-home');
  await p.click('Rao Family', '.nurse-own .visit'); await sleep(600);
  const vd = await body();
  check('    Her Visit Details: same screen, with Check in and the family', (await hash()) === `#/nurse-visit/${bid}/${date}` && vd.includes('Visit Details') && vd.includes('Check in') && vd.includes('Family')
    && vd.includes('Rao Family') && vd.includes('Visit status') && vd.includes('Whitefield'), vd.slice(0, 400));
  const wrong = pinIn === '0000' ? '1111' : '0000';
  await type('input.auth-code', wrong); await submit('Check in');
  const err = await body();
  await type('input.auth-code', pinIn); await submit('Check in'); await sleep(800);
  const after = await body();
  check('13 A wrong PIN is refused; the family\'s PIN checks her in; then Check out waits for its time', err.includes('That PIN is not right') && after.includes('Checked in at 3:52 PM')
    && after.includes('Check out opens at 7:00 PM'), `${err.slice(0, 200)} || ${after.slice(0, 400)}`);
  await shot('13-nurse-checked-in');
  await signOut();
  await signInAs(famMobile);
  await p.hash(`/visit/${bid}-1`); await sleep(800);
  const famAfter = await body();
  check('    Family then sees the check-out PIN time instead', famAfter.includes('Check-out PIN') && famAfter.includes('7:00 PM'), famAfter.slice(0, 300));
  await signOut();
  await p.evaluate('localStorage.removeItem("cradlewell:clock")');
}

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
