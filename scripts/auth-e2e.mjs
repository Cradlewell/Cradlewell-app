// Sign up, sign in and Continue with Google, in headless Chrome against a TEST server (never the live one):
//   CRADLEWELL_GOOGLE_TEST=1 CRADLEWELL_MAIL_TEST=1 MYSQL_DATABASE=cradlewell_test PORT=5198 node server.mjs
//   BASE=http://localhost:5198/ node scripts/auth-e2e.mjs [screenshotDir]
// CRADLEWELL_GOOGLE_TEST=1 lets the test stand in for Google (/api/app/google/start?test_email=...).
// CRADLEWELL_MAIL_TEST=1: codes are not emailed; the test reads them from /api/app/test/code.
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
const lastCode = (purpose, to) => api(`/app/test/code?purpose=${purpose}&email=${encodeURIComponent(to)}`).then((r) => r.data.code);
const signOut = async () => { await p.hash('/profile'); await p.evaluate('window.confirm = () => true'); await p.click('Logout'); await sleep(500); };

const tag = Date.now().toString().slice(-7);
const mobile = `9${tag}11`.slice(0, 10);
const email = `asha.${tag}@example.net`;
const pw = 'babysteps24';

await p.goto(BASE);
await p.evaluate('localStorage.clear(); sessionStorage.clear()');
await p.goto(`${BASE}#/home`); await sleep(600);

// --- sign in screen first ---
let t = await body();
check('01 With the server and nobody signed in, the app opens on Sign in', t.includes('Welcome back') && t.includes('Continue with Google') && t.includes('Email or mobile number') && t.includes('Forgot password?') && !t.includes('My Bookings'), t.slice(0, 200));
await shot('auth-01-sign-in');
await submit('Sign in');
check('    Empty sign in: asks for the email or mobile, under that field', (await body()).includes('Enter your email or mobile number.') && (await p.evaluate('document.querySelectorAll(".auth-in.bad").length')) === 1);

// --- create account ---
await p.click('Create an account', 'a'); await sleep(300);
t = await body();
check('02 Create account: name, mobile, email, password, confirm password', ['Full name', 'Mobile number', 'Email', 'Password', 'Confirm password', 'I agree to the', 'Create account', 'Already have an account?'].every((x) => t.includes(x)));
check('    Every field is required: red * on all 5 fields and the agree box', (await p.evaluate('document.querySelectorAll("form .auth-f .req").length')) === 6
  && (await p.evaluate('[...document.querySelectorAll("form input")].every((i) => i.required)')) && t.includes('All fields marked * are required.'));
await submit('Create account');
check('    Empty form: "Full name is required." under the name, field marked red', (await body()).includes('Full name is required.') && (await p.evaluate('document.querySelector(".auth-in.bad input")?.autocomplete')) === 'name');
await type('input[autocomplete=name]', 'Asha Verma');
check('    Typing in the field clears its message', !(await body()).includes('Full name is required.'));
await submit('Create account');
check('    Then the next empty field: mobile number', (await body()).includes('Mobile number is required.'));
await type('input[autocomplete=tel-national]', mobile);
await submit('Create account');
check('    Then email', (await body()).includes('Email is required.'));
await type('input[type=email]', email);
await type('input[autocomplete=new-password]', 'short');
await type('input[autocomplete=new-password]', 'shorter', 1);
check('    Different passwords: shows they are not the same', (await body()).includes('The passwords are not the same'));
await submit('Create account');
check('    Weak password is refused', (await body()).includes('Password needs at least 8 characters, with a letter and a number.'));
await type('input[autocomplete=new-password]', pw);
await type('input[autocomplete=new-password]', pw, 1);
check('    Same passwords: "Passwords match"', (await body()).includes('Passwords match'));
await submit('Create account');
check('    Terms must be agreed', (await body()).includes('Please agree to the Terms'));
await p.evaluate('document.querySelector(".auth-check input").click()'); await sleep(100);
await shot('auth-02-sign-up');
await submit('Create account'); await sleep(500);
t = await body();
check('    Create account emails a code: "Confirm your email" with the address', t.includes('Confirm your email') && t.includes(`We emailed a 6-digit code to ${email}`) && !(await session()));
const noAccountYet = await api('/app/signin', { method: 'POST', body: JSON.stringify({ login: mobile, password: pw }) });
check('    No account until the code is confirmed', noAccountYet.status === 401, noAccountYet.status);
await shot('auth-04-code');
await submit('Verify and create account');
check('    Code is required', (await body()).includes('Enter the 6-digit code from the email.'));
const code1 = await lastCode('signup', email);
await type('input[autocomplete=one-time-code]', code1 === '000000' ? '111111' : '000000');
await submit('Verify and create account');
check('    Wrong code is refused', (await body()).includes('That code is not right.'));
check('    "Send a new code" waits 30 seconds', (await body()).includes('You can ask for a new code in'));
await type('input[autocomplete=one-time-code]', code1);
await submit('Verify and create account'); await sleep(800);
const s1 = await session();
t = await body();
check('    Account made: signed in and on Home', (await hash()) === '#/home' && /^CW-C-\d{5,}$/.test(s1?.customerId ?? '') && t.includes('Asha') && !t.includes('Priya'), JSON.stringify(s1));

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

// --- sign out, sign in ---
await signOut();
const localAfter = await p.evaluate('JSON.parse(localStorage.getItem("cradlewell:demo:v4")).db.customer.id');
check('04 Logout: back to Sign in; the account\'s data is gone from the phone', (await body()).includes('Welcome back') && !(await session()) && localAfter === 'CW-C-0001', localAfter);
await type('input[autocomplete=username]', mobile);
await type('input[autocomplete=current-password]', 'wrongpass1');
await submit('Sign in');
check('    Wrong password: clear message', (await body()).includes('Wrong email, mobile number or password.'));
await type('input[autocomplete=current-password]', pw);
await submit('Sign in'); await sleep(600);
check('    Sign in with mobile number and password', (await hash()) === '#/home' && (await session())?.customerId === s1.customerId);
await signOut();
await type('input[autocomplete=username]', email.toUpperCase());
await type('input[autocomplete=current-password]', pw);
await submit('Sign in'); await sleep(600);
check('    Sign in with email (any capitals)', (await session())?.customerId === s1.customerId);
await signOut();

// --- one account per mobile number ---
await p.hash('/signup');
await type('input[autocomplete=name]', 'Someone Else');
await type('input[autocomplete=tel-national]', mobile);
await type('input[type=email]', `other.${tag}@example.net`);
await type('input[autocomplete=new-password]', pw); await type('input[autocomplete=new-password]', pw, 1);
await p.evaluate('document.querySelector(".auth-check input").click()');
await submit('Create account');
check('05 Same mobile number again: told to sign in (no code sent)', (await body()).includes('This mobile number already has an account.') && !(await body()).includes('Confirm your email'));

// --- Continue with Google ---
const google = async (gEmail, gName, nonce = 'n' + Math.random().toString(16).slice(2).padEnd(20, '0')) => {
  await p.evaluate(`localStorage.setItem("cradlewell:google-nonce", ${JSON.stringify(nonce)})`);
  await p.goto(`${BASE}api/app/google/start?nonce=${nonce}&from=web&test_email=${encodeURIComponent(gEmail)}&test_name=${encodeURIComponent(gName)}`);
  await sleep(900);
};
const gEmail = `meera.${tag}@gmail.com`;
await google(gEmail, 'Meera Nair');
t = await body();
check('06 Google, new person: only the mobile number is asked', t.includes('One last step') && t.includes('Meera Nair') && t.includes(gEmail) && t.includes('Mobile number') && !t.includes('Password'), t.slice(0, 200));
await shot('auth-03-google-phone');
await type('input[autocomplete=tel-national]', '12345');
await submit('Continue');
check('    Wrong mobile number is refused', (await body()).includes('Enter a valid 10-digit mobile number.'));
await type('input[autocomplete=tel-national]', mobile);
await submit('Continue');
check('    A mobile number already used is refused', (await body()).includes('This mobile number already has an account.'));
const gMobile = `8${tag}22`.slice(0, 10);
await type('input[autocomplete=tel-national]', gMobile);
await submit('Continue'); await sleep(600);
const s2 = await session();
check('    Then signed in, on Home', (await hash()) === '#/home' && s2?.customerId && s2.customerId !== s1.customerId && (await body()).includes('Meera'), JSON.stringify(s2));
await signOut();
await google(gEmail, 'Meera Nair'); await sleep(500);
check('07 Google again: straight into the app', (await hash()) === '#/home' && (await session())?.customerId === s2.customerId);
await signOut();
await google(email, 'Asha V'); await sleep(500);
check('    Google with the email of a password account: signs into that account', (await session())?.customerId === s1.customerId);
await signOut();
await p.evaluate('localStorage.setItem("cradlewell:google-nonce", "someone-elses-nonce-000")');
await p.goto(`${BASE}api/app/google/start?nonce=n00000000000000000000&from=web&test_email=${encodeURIComponent(gEmail)}`); await sleep(900);
check('    A Google answer meant for another browser is refused', (await body()).includes('Google sign-in expired') && !(await session()));
await p.hash('/auth/google/failed'); await sleep(300);
check('    Google failed: message and Back to sign in', (await body()).includes('Google sign-in did not work'));

// --- forgot password ---
await p.hash('/signin'); await p.click('Forgot password?', 'a'); await sleep(300);
check('08 Forgot password: asks for the email', (await body()).includes('Forgot your password?') && (await body()).includes('Send code'));
await submit('Send code');
check('    Email is required', (await body()).includes('Email is required.'));
await type('input[type=email]', `nobody.${tag}@example.net`);
await submit('Send code');
check('    Unknown email: told so', (await body()).includes('No Cradlewell account uses this email.'));
await type('input[type=email]', email);
await submit('Send code');
check('    Known email: code sent', (await body()).includes(`We emailed a 6-digit code to ${email}`));
await type('input[autocomplete=one-time-code]', '12345');
await submit('Verify');
check('    Code must have 6 digits', (await body()).includes('The code has 6 digits.'));
await type('input[autocomplete=one-time-code]', await lastCode('reset', email));
await submit('Verify');
check('    Right code: set a new password', (await body()).includes('Set a new password') && (await body()).includes('Confirm new password'));
const newPw = 'newsteps25';
await type('input[autocomplete=new-password]', newPw); await type('input[autocomplete=new-password]', 'different1', 1);
await submit('Change password');
check('    New passwords must match', (await body()).includes('The two passwords are not the same.'));
await type('input[autocomplete=new-password]', newPw, 1);
await shot('auth-05-new-password');
await submit('Change password'); await sleep(800);
check('    Password changed: signed in, on Home', (await hash()) === '#/home' && (await session())?.customerId === s1.customerId);
const oldPw = await api('/app/signin', { method: 'POST', body: JSON.stringify({ login: email, password: pw }) });
const nowPw = await api('/app/signin', { method: 'POST', body: JSON.stringify({ login: email, password: newPw }) });
check('    Old password no longer works; the new one does', oldPw.status === 401 && nowPw.status === 200, `${oldPw.status} ${nowPw.status}`);
const reused = await api('/app/password/verify', { method: 'POST', body: JSON.stringify({ email, code: '000000' }) });
check('    A used code cannot be used again', reused.status === 400 && /expired/.test(reused.data.error), JSON.stringify(reused.data));
await signOut();

// --- too many wrong passwords ---
let last;
for (let i = 0; i < 6; i++) last = await api('/app/signin', { method: 'POST', headers: { 'X-Test-Ip': '10.9.9.9' }, body: JSON.stringify({ login: `9${tag}99`.slice(0, 10), password: 'nope12345' }) });
check('09 Too many wrong passwords: wait 15 minutes', last.status === 429, last.status);

// --- a nurse uses the same app: same sign-in, same tabs, her visits on Home, Check in with the family's PIN ---
// The server's test clock is 2026-12-03 15:52; the shift is 16:00-20:00 (the nurse also has a 21:00 night shift from the demo data), so check-in is open (from 15:00).
{
  const ENV = (await import('node:fs')).readFileSync('.env.local', 'utf8');
  const login = await fetch(`${BASE}api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ENV.match(/^ADMIN_EMAIL=(.*)$/m)?.[1], password: ENV.match(/^ADMIN_PASSWORD=(.*)$/m)?.[1] }) });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const admin = (path, init = {}) => api(path, { ...init, headers: { Cookie: cookie } });
  const account = async (name, mail, mob) => {
    await api('/app/signup/start', { method: 'POST', body: JSON.stringify({ name, mobile: mob, email: mail, password: pw }) });
    return (await api('/app/signup/verify', { method: 'POST', body: JSON.stringify({ email: mail, code: await lastCode('signup', mail) }) })).data;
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
  const signInAs = async (who) => {
    await p.evaluate('localStorage.setItem("cradlewell:clock", "fixed")'); await p.reload(); await sleep(400);
    await type('input[autocomplete=username]', who);
    await type('input[autocomplete=current-password]', pw);
    await submit('Sign in'); await sleep(1500);
  };

  // The family: Visit Details shows the check-in PIN.
  await signInAs(famEmail);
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
  await signInAs(famEmail);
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
