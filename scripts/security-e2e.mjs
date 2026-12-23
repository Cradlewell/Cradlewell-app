// Server checks for the security and booking fixes, straight against the API (no browser).
// Runs only against a TEST server and a fresh test database (it books nurses and makes accounts):
//   MYSQL_DATABASE=cradlewell_test npm run db:reset
//   PINS_REQUIRED_FROM=2026-12-01 CRADLEWELL_FIXED_CLOCK=1 CRADLEWELL_MAIL_TEST=1 CRADLEWELL_CAL_TEST_URL=http://localhost:5197/v2 NURSE_BACKEND_URL=http://localhost:5196 MYSQL_DATABASE=cradlewell_test PORT=5198 node server.mjs
//   BASE=http://localhost:5198 npm run test:security
// (Cal.com calls go to a stand-in this script runs on port 5197, never to the real Cal.com. NURSE_BACKEND_URL points at
// a port where nothing runs, so no link in the tests names the nurse app's real sign-in server.)
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { getNursingPackage, packagePrice } from '../src/lib/catalog.js';

const BASE = (process.env.BASE || 'http://localhost:5198').replace(/\/$/, '');
if (/:5173(\/|$)/.test(BASE)) { console.error('Run this against a test server, not the live one.'); process.exit(1); }
const ENV = readFileSync('.env.local', 'utf8');
const ADMIN = { email: process.env.ADMIN_EMAIL || ENV.match(/^ADMIN_EMAIL=(.*)$/m)?.[1], password: process.env.ADMIN_PASSWORD || ENV.match(/^ADMIN_PASSWORD="?(.*?)"?\s*$/m)?.[1] };

const results = [];
const check = (name, cond, extra = '') => results.push((cond ? 'PASS  ' : 'FAIL  ') + name + (cond ? '' : `   [${String(extra).slice(0, 300)}]`));
const step = async (name, fn) => { try { await fn(); } catch (e) { results.push(`ERROR ${name}: ${e.stack?.split('\n').slice(0, 2).join(' ')}`); } };

// One request. Answers { status, data, headers }.
async function call(path, { method = 'GET', body, token, ip, cookie, headers = {}, redirect = 'follow', base = BASE } = {}) {
  const r = await fetch(`${base}${path}`, {
    method, redirect,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...(ip && { 'X-Test-Ip': ip }), ...(cookie && { Cookie: cookie }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, headers: r.headers };
}
const tag = Date.now().toString().slice(-6);
let mobileN = 0;
// A mobile number confirmed with the test SMS code: { signupToken } for a new number, a sign-in for a known one.
async function confirmMobile(mobile) {
  const start = await call('/api/app/otp/start', { method: 'POST', body: { mobile } });
  if (start.status !== 200) throw new Error(`otp ${mobile}: ${JSON.stringify(start.data)}`);
  const { data: { code } } = await call(`/api/app/test/code?mobile=${mobile}`);
  return (await call('/api/app/otp/verify', { method: 'POST', body: { mobile, code } })).data;
}
// A new family account (mobile number + test code, then name and email). Answers { customerId, token, email, mobile }.
async function newFamily(name, email = `${name.toLowerCase().replace(/\W/g, '')}.${tag}@example.net`) {
  mobileN += 1;
  const mobile = `9${tag}${String(mobileN).padStart(3, '0')}`.slice(0, 10);
  const { signupToken } = await confirmMobile(mobile);
  const s = await call('/api/app/otp/signup', { method: 'POST', body: { signupToken, name, email } });
  if (s.status !== 200) throw new Error(`signup ${name}: ${JSON.stringify(s.data)}`);
  return { ...s.data, email, mobile };
}
const stateOf = (f) => call(`/api/app/state?customer=${f.customerId}`, { token: f.token }).then((r) => r.data.customer);
// Saves the family's profile with one address (as the app does).
async function addAddress(f) {
  const c = await stateOf(f);
  const db = { ...c, addresses: [{ id: 'A-1', label: 'Home', line1: 'Flat 1', line2: 'Main Road', area: 'Whitefield', city: 'Bengaluru', pincode: '560066' }] };
  return call('/api/app/state', { method: 'PUT', token: f.token, body: { db, baseVersion: c.version } });
}
const act = (f, action, args, clock) => call('/api/app/act', { method: 'POST', token: f.token, body: { customer: f.customerId, action, args, ...(clock && { clock }) } });
const nursing = (nurseId, start, end, extra = {}) => ({ draft: { kind: 'nursing', nurseId, amount: 1, nursing: { packageId: 'trial-3', shiftType: 'day', shiftId: 'd-0900', start, end, addressId: 'A-1', ...extra } }, method: 'UPI' });

const adminLogin = await call('/api/admin/login', { method: 'POST', body: ADMIN });
const ADMIN_COOKIE = (adminLogin.headers.get('set-cookie') ?? '').split(';')[0];

// Runs fn with expert CW-E-002's Cal.com link set to url ('' = the app's own calendar), then puts it back
// (the admin tests give this expert a real Cal.com link).
// A profile as the dashboard has it now, with its fingerprint (a save needs the latest one).
const proNow = async (id) => (await call('/api/admin/pros', { cookie: ADMIN_COOKIE })).data.pros.find((x) => x.id === id);
async function withCalLink(url, fn) {
  const p = await proNow('CW-E-002');
  const put = async (calUrl) => call('/api/admin/pros/CW-E-002', { method: 'PUT', cookie: ADMIN_COOKIE,
    body: { ...p, key: (await proNow('CW-E-002')).key, phone: p.phone || '9845012346', email: p.email || 'meera@example.net', workDays: p.schedule.workDays, slots: p.schedule.slots, calUrl } });
  await put(url);
  try { await fn(); } finally { await put(p.calUrl); }
}

// What the nurse server records when a nurse enters a PIN, or when her app calls in (test servers only).
const nurseDid = (body) => call('/api/app/test/nurse', { method: 'POST', body });
// Adds a nursing booking with the given shifts to a family (as the care team can), for PIN tests.
async function addShifts(f, id, nurseId, shifts) {
  const { data: { customer: d } } = await call(`/api/app/state?customer=${f.customerId}`, { cookie: ADMIN_COOKIE });
  const dates = shifts.map((s) => s.date);
  d.bookings.push({ id, type: 'nursing', customerId: f.customerId, serviceId: 'newborn-nursing', proId: nurseId, packageId: 'trial-3', optionLabel: '3-Day Trial', sessionsTotal: dates.length, amount: 1,
    start: dates[0], end: dates.at(-1), dates, shiftType: 'day', shiftStart: shifts[0].start, shiftEnd: shifts[0].end, status: 'confirmed', paymentStatus: 'paid', assignmentStatus: 'confirmed', createdAt: '2026-12-01',
    address: { label: 'Home', line1: 'Flat 1', area: 'Whitefield', city: 'Bengaluru' } });
  d.nurseShifts = [...d.nurseShifts, ...shifts.map((s) => ({ nurseId: s.nurseId ?? nurseId, date: s.date, start: s.start, end: s.end, shiftType: 'day', customerId: f.customerId, bookingId: id, originalNurseId: s.originalNurseId ?? null }))];
  return call(`/api/admin/customers/${f.customerId}/state`, { method: 'PUT', cookie: ADMIN_COOKIE, body: { db: d } });
}
const pinsOf = async (f) => (await call(`/api/app/state?customer=${f.customerId}`, { token: f.token })).data.shared.visitPins;
const pinOf = async (f, bookingId, date) => (await call(`/api/app/state?customer=${f.customerId}`, { token: f.token })).data.shared.visitPins.find((v) => v.bookingId === bookingId && v.date === date)?.pin;

// ---------------------------------------------------------------------------------------------
await step('server stays up on broken addresses (#3)', async () => {
  const a = await call('/%E0');
  const b = await call('/api/admin/pros/%E0', { cookie: ADMIN_COOKIE });
  const health = await call('/api/health');
  check('01 A broken address gets 400 and the server keeps running', a.status === 400 && b.status === 400 && health.status === 200, `${a.status} ${b.status} ${health.status}`);
});

const A = await newFamily('Alpha Family');
const B = await newFamily('Beta Family');
const C = await newFamily('Gamma Family');

await step('sign-in needed for every family (#2)', async () => {
  const demoRead = await call('/api/app/state?customer=CW-C-0101');
  const demoWrite = await call('/api/app/state', { method: 'PUT', body: { db: { customer: { id: 'X1' }, nurseShifts: [{ nurseId: 'CW-N-001', date: '2026-12-20', start: '09:00', end: '17:00', shiftType: 'day', customerId: 'X1', bookingId: 'X' }] } } });
  const otherFamily = await call(`/api/app/state?customer=${A.customerId}`, { token: B.token });
  const actOther = await call('/api/app/act', { method: 'POST', token: B.token, body: { customer: A.customerId, action: 'enquire', args: {} } });
  check('02 No token: demo families cannot be read or written', demoRead.status === 401 && demoWrite.status === 401, `${demoRead.status} ${demoWrite.status}`);
  check('    One family cannot read or act for another', otherFamily.status === 401 && actOther.status === 401, `${otherFamily.status} ${actOther.status}`);
  const adminRead = await call('/api/app/state?customer=CW-C-0101', { cookie: ADMIN_COOKIE });
  check('    The care team (dashboard sign-in) can still read a family', adminRead.status === 200, adminRead.status);
});

await step('the app cannot write bookings, payments, shifts or contact details (#1, #5)', async () => {
  const c = await stateOf(A);
  const forged = {
    ...c, counter: 0,
    customer: { ...c.customer, name: 'Alpha Renamed', email: 'victim@example.net', mobile: '9000000000' },
    addresses: [{ id: 'A-1', label: 'Home', line1: 'Flat 1', line2: 'Main Road', area: 'Whitefield', city: 'Bengaluru', pincode: '560066' }],
    bookings: [{ id: 'FAKE-1', type: 'nursing', customerId: A.customerId, proId: 'CW-N-001', amount: 1, status: 'confirmed', paymentStatus: 'paid', dates: ['2026-12-20'] }],
    payments: [{ id: 'FAKE-P', bookingId: 'FAKE-1', amount: 1, method: 'UPI', status: 'paid', date: '2026-12-03', invoiceNo: 'X' }],
    nurseShifts: [{ nurseId: 'CW-N-001', date: '2026-12-20', start: '09:00', end: '17:00', shiftType: 'day', customerId: A.customerId, bookingId: 'FAKE-1' }],
  };
  const r = await call('/api/app/state', { method: 'PUT', token: A.token, body: { db: forged, baseVersion: c.version, force: true } });
  const after = await stateOf(A);
  check('03 Profile save works (name, address)', r.status === 200 && after.customer.name === 'Alpha Renamed' && after.addresses.length === 1, JSON.stringify(r.data).slice(0, 200));
  check('    Forged booking, payment and nurse shift are not saved', after.bookings.length === 0 && after.payments.length === 0 && after.nurseShifts.length === 0, JSON.stringify([after.bookings.length, after.payments.length, after.nurseShifts.length]));
  check('    Email and mobile cannot be changed by the app', after.customer.email === A.email && after.customer.mobile === A.mobile, `${after.customer.email} ${after.customer.mobile}`);
  check('    The booking counter never goes down (no reused booking numbers)', after.counter >= c.counter, `${c.counter} -> ${after.counter}`);
  const stale = await call('/api/app/state', { method: 'PUT', token: A.token, body: { db: after, baseVersion: c.version, force: true } });
  check('    An old copy is refused even with force (#16)', !!stale.data.conflict, JSON.stringify(stale.data).slice(0, 120));
});

let planA;
await step('booking on the server: price from the catalogue (#1)', async () => {
  const r = await act(A, 'pay', nursing('CW-N-001', '2026-12-21', '2026-12-23'));
  const b = r.data.result?.booking;
  const price = packagePrice(getNursingPackage('trial-3'), 'day');
  const st = r.data.customer;
  planA = b?.id;
  check('04 Nursing booking made by the server', r.status === 200 && b?.type === 'nursing' && st.nurseShifts.length === 3, JSON.stringify(r.data).slice(0, 200));
  check('    Price is the package price, not what the app sent', b?.amount === price && st.payments[0]?.amount === price, `${b?.amount} vs ${price}`);
});

await step('two families paying for the same nurse at once (#7)', async () => {
  await addAddress(B); await addAddress(C);
  const [rb, rc] = await Promise.all([act(B, 'pay', nursing('CW-N-002', '2026-12-21', '2026-12-23')), act(C, 'pay', nursing('CW-N-002', '2026-12-21', '2026-12-23'))]);
  const ok = [rb, rc].filter((r) => r.status === 200).length;
  const refused = [rb, rc].find((r) => r.status === 409);
  check('05 Only one family gets the nurse; the other is told before anything is confirmed', ok === 1 && !!refused && /already booked|no longer available/.test(refused.data.error), `${rb.status} ${rc.status} ${JSON.stringify(refused?.data)}`);
  const loser = rb.status === 409 ? B : C;
  const ls = await stateOf(loser);
  check('    The refused family has no booking and no payment', ls.bookings.length === 0 && ls.payments.length === 0, JSON.stringify([ls.bookings.length, ls.payments.length]));
});

await step('care dates checked again when paying (#17)', async () => {
  const today = await act(A, 'pay', nursing('CW-N-003', '2026-12-03', '2026-12-05'), { date: '2026-12-03', time: '15:52' });
  check('06 Paying for a shift that already started today is refused', today.status === 409 && /already started/.test(today.data.error), JSON.stringify(today.data));
});

await step('replacement requests (#18)', async () => {
  const past = await act(A, 'replace', { planId: planA, data: { reason: 'Other', when: 'date', date: '2026-12-01' } });
  const late = await act(A, 'replace', { planId: planA, data: { reason: 'Other', when: 'date', date: '2026-12-30' } });
  const ok = await act(A, 'replace', { planId: planA, data: { reason: 'Other', when: 'asap' } });
  const again = await act(A, 'replace', { planId: planA, data: { reason: 'Other', when: 'asap' } });
  check('07 Replacement: past date refused', past.status === 409 && /tomorrow/.test(past.data.error), JSON.stringify(past.data));
  check('    Replacement: date after care ends refused', late.status === 409 && /when this care ends/.test(late.data.error), JSON.stringify(late.data));
  check('    Replacement: one open request at a time', ok.status === 200 && again.status === 409 && /still being arranged/.test(again.data.error), `${ok.status} ${JSON.stringify(again.data)}`);
});

await step('Cal.com: booked only after payment, moved only after the app rules (#9)', async () => {
  // Stand-in Cal.com: the test server must be started with CRADLEWELL_CAL_TEST_URL=http://localhost:5197/v2.
  const calls = [];
  let n = 0;
  const reply = (res, status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  const booked = (start) => { n += 1; return { uid: `stub-${tag}-${n}`, start, end: new Date(new Date(start).getTime() + 45 * 60e3).toISOString(), status: 'accepted', location: `https://cal.com/video/stub-${n}` }; };
  const stub = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ method: req.method, path: req.url.split('?')[0], body });
    if (req.url.startsWith('/v2/slots')) return reply(res, 200, { status: 'success', data: {} });
    if (req.method === 'POST' && req.url === '/v2/bookings') {
      // 16:00 India time (10:30 UTC) is "already taken" on this stand-in.
      if (body.start.endsWith('T10:30:00.000Z')) return reply(res, 400, { status: 'error', error: { message: 'This time is no longer available' } });
      return reply(res, 200, { status: 'success', data: booked(body.start) });
    }
    if (req.method === 'POST' && /\/reschedule$/.test(req.url)) return reply(res, 200, { status: 'success', data: booked(body.start) });
    return reply(res, 200, { status: 'success', data: {} });
  });
  await new Promise((ok) => stub.listen(Number(process.env.CAL_STUB_PORT || 5197), ok));
  const count = (kind) => calls.filter((c) => c.method === 'POST' && (kind === 'book' ? c.path === '/v2/bookings' : c.path.endsWith(`/${kind}`))).length;
  await withCalLink('https://cal.com/stub-expert/lactation', async () => {
    await call('/api/app/cal/slots?pro=CW-E-002&start=2026-12-04&end=2026-12-05', { token: A.token });
    if (!calls.length) { check('08 Cal.com stand-in reached (start the test server with CRADLEWELL_CAL_TEST_URL=http://localhost:5197/v2)', false); return; }
    const consult = (date, time, extra = {}) => ({ draft: { kind: 'consult', serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-single', date, time, ...extra }, method: 'UPI' });
    const past = await act(A, 'pay', consult('2026-12-03', '10:00'));
    check('08 Cal.com expert: a payment the app refuses never books on Cal.com', past.status === 409 && /passed/.test(past.data.error) && count('book') === 0,
      `${past.status} ${JSON.stringify(past.data).slice(0, 120)} books=${count('book')}`);
    // A pack of 3 private sessions: only the first is booked now (the family books each next one after it).
    const multi = await act(A, 'pay', consult('2026-12-04', '11:30', { optionId: 'lac-3' }));
    const pack = multi.data.customer?.sessions.filter((x) => x.bookingId === multi.data.result?.booking?.id) ?? [];
    check('    A 3-session pack books only its first session on Cal.com', multi.status === 200 && multi.data.result.booking.sessionsTotal === 3 && pack.length === 1 && count('book') === 1,
      `${multi.status} sessions=${pack.length} books=${count('book')} ${JSON.stringify(multi.data).slice(0, 120)}`);
    const taken = await act(A, 'pay', consult('2026-12-04', '16:00'));
    const afterTaken = (await call(`/api/app/state?customer=${A.customerId}`, { token: A.token })).data.customer;
    check('    Cal.com says the time is gone: nothing is paid or booked', taken.status === 400 && !afterTaken.sessions.some((s) => s.proId === 'CW-E-002' && s.start === '16:00'), `${taken.status} ${JSON.stringify(taken.data).slice(0, 120)}`);
    const good = await act(A, 'pay', consult('2026-12-04', '10:00', { cal: { uid: 'made-up', date: '2026-12-04', start: '10:00', end: '10:45' } }));
    const stored = async () => (await call(`/api/app/test/sessions?customer=${A.customerId}`)).data;
    const s = (await stored()).find((x) => x.bookingId === good.data.result?.booking?.id);
    const shown = good.data.customer?.sessions.find((x) => x.bookingId === good.data.result?.booking?.id);
    check('    The app is told the session is on Cal.com, never its Cal.com ID', shown?.calUid === 'cal', shown?.calUid);
    check('    Paid: booked on Cal.com once, by the server (an app-sent Cal.com booking is ignored)', good.status === 200 && count('book') === 3 && s?.calUid?.startsWith('stub-'),
      `${good.status} books=${count('book')} uid=${s?.calUid} ${JSON.stringify(good.data).slice(0, 120)}`);
    const again = await act(A, 'pay', consult('2026-12-04', '10:00'));
    check('    Paying again for the same time does not book Cal.com a second time', again.status === 409 && /already booked/.test(again.data.error) && count('book') === 3, `${again.status} books=${count('book')}`);
    const late = await act(A, 'reschedule', { sessionId: s.id, date: '2026-12-05', time: '11:30' }, { date: '2026-12-04', time: '09:30' });
    check('    Reschedule inside the 1-hour cutoff: refused before Cal.com is asked', late.status === 409 && /can no longer be rescheduled/.test(late.data.error) && count('reschedule') === 0,
      `${late.status} ${JSON.stringify(late.data).slice(0, 120)} moves=${count('reschedule')}`);
    const moved = await act(A, 'reschedule', { sessionId: s.id, date: '2026-12-05', time: '11:30' });
    const m = (await stored()).find((x) => x.id === s.id);
    check('    Reschedule allowed: moved on Cal.com, and the app shows the new time', moved.status === 200 && count('reschedule') === 1 && m?.date === '2026-12-05' && m.start === '11:30' && m.calUid !== s.calUid,
      `${moved.status} moves=${count('reschedule')} ${JSON.stringify(m).slice(0, 160)}`);
  }).finally(() => stub.close());
});

await step('Sign-in is by mobile number only (#4)', async () => {
  const start = await call(`/api/app/google/start?nonce=n${tag}0000000000000000&from=web`, { redirect: 'manual' });
  const post = await call('/api/app/google', { method: 'POST', body: { ticket: 'x', nonce: 'y' } });
  check('09 Continue with Google is gone from the server', start.status === 404 && post.status === 404, `${start.status} ${post.status}`);
});

await step('SMS codes (#8)', async () => {
  const mobile = `8${tag}777`.slice(0, 10);
  await call('/api/app/otp/start', { method: 'POST', body: { mobile } });
  const { data: { code } } = await call(`/api/app/test/code?mobile=${mobile}`);
  const wrong = String((Number(code) + 1) % 1e6).padStart(6, '0');
  const guesses = await Promise.all(Array.from({ length: 25 }, (_, i) => call('/api/app/otp/verify', { method: 'POST', ip: `10.1.0.${i}`, body: { mobile, code: wrong } })));
  const right = await call('/api/app/otp/verify', { method: 'POST', body: { mobile, code } });
  check('10 25 guesses at the same moment still use up only 5 tries (the right code is then refused)', guesses.every((g) => g.status === 400) && right.status === 400 && /Too many wrong codes/.test(right.data.error), JSON.stringify(right.data));
  const mobile2 = `8${tag}778`.slice(0, 10);
  await call('/api/app/otp/start', { method: 'POST', body: { mobile: mobile2 } });
  const { data: { code: code2 } } = await call(`/api/app/test/code?mobile=${mobile2}`);
  const twice = await Promise.all([1, 2].map(() => call('/api/app/otp/verify', { method: 'POST', body: { mobile: mobile2, code: code2 } })));
  check('    A right code works once, even when sent twice at the same moment', twice.filter((r) => r.status === 200).length === 1, twice.map((r) => r.status).join(' '));
  const mobile3 = `8${tag}779`.slice(0, 10);
  const sends = [];
  for (let i = 0; i < 11; i++) {
    sends.push((await call('/api/app/otp/start', { method: 'POST', body: { mobile: mobile3 } })).status);
    await call('/api/app/test/age-code', { method: 'POST', body: { mobile: mobile3 } }); // skips the 30-second gap
  }
  check('    At most 10 codes an hour to one number', sends.slice(0, 10).every((x) => x === 200) && sends[10] === 429, sends.join(' '));
  const mobile4 = `8${tag}776`.slice(0, 10);
  const one = [];
  for (let i = 0; i < 4; i++) {
    one.push((await call('/api/app/otp/start', { method: 'POST', ip: `10.3.${tag.slice(-2)}.9`, body: { mobile: mobile4 } })).status);
    await call('/api/app/test/age-code', { method: 'POST', body: { mobile: mobile4 } });
  }
  check('    At most 3 codes an hour to one number from one visitor', one.slice(0, 3).every((x) => x === 200) && one[3] === 429, one.join(' '));
});

await step('limits per visitor (#15)', async () => {
  const ip = `10.2.${tag.slice(-2)}.1`;
  let last;
  for (let i = 0; i < 11; i++) last = await call('/api/app/otp/start', { method: 'POST', ip, body: { mobile: `7${tag}${String(i).padStart(3, '0')}`.slice(0, 10) } });
  check('11 At most 10 SMS codes an hour from one visitor', last.status === 429, last.status);
  const huge = await call('/api/app/otp/start', { method: 'POST', body: { mobile: '9'.repeat(500) } });
  const big = await call('/api/app/otp/start', { method: 'POST', body: { mobile: '9'.repeat(20000) } });
  const intl = await call('/api/app/otp/start', { method: 'POST', body: { mobile: '+44 7700 900123' } });
  check('    Long numbers, big bodies and non-Indian numbers are refused (no SMS is sent)', huge.status === 400 && big.status === 413 && intl.status === 400, `${huge.status} ${big.status} ${intl.status}`);
  const gone = await Promise.all(['/api/app/signin', '/api/app/signup/start', '/api/app/password/start'].map((r) => call(r, { method: 'POST', body: { login: A.mobile, password: 'testpass1', email: A.email } })));
  check('    Password sign-in, sign-up and reset no longer exist', gone.every((r) => r.status === 404), gone.map((r) => r.status).join(' '));
});

await step('admin: changes that would strand booked families (#12, #14)', async () => {
  const pros = (await call('/api/admin/pros', { cookie: ADMIN_COOKIE })).data.pros;
  const priya = pros.find((p) => p.id === 'CW-N-001');
  const inactive = await call('/api/admin/pros/CW-N-001', { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...priya, phone: '9845012345', email: 'priya@example.net', active: false, languages: priya.languages.join(','), specialisations: priya.specialisations.join(',') } });
  const noDay = await call('/api/admin/pros/CW-N-001', { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...priya, phone: '9845012345', email: 'priya@example.net', shiftTypes: ['night'], languages: priya.languages.join(','), specialisations: priya.specialisations.join(',') } });
  const monOff = await call('/api/admin/pros/CW-N-001', { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...priya, phone: '9845012345', email: 'priya@example.net', weeklyOff: [0, 1], languages: priya.languages.join(','), specialisations: priya.specialisations.join(',') } });
  check('12 A booked nurse cannot be made inactive, lose the booked shift type, or get a weekly off on a booked day', [inactive, noDay, monOff].every((r) => r.status === 409), [inactive, noDay, monOff].map((r) => `${r.status} ${r.data.error ?? ''}`).join(' | '));
  const past = await call('/api/admin/pros/CW-N-005/leave', { method: 'POST', cookie: ADMIN_COOKIE, body: { from: '2026-11-20', to: '2026-11-21', kind: 'leave' } });
  const first = await call('/api/admin/pros/CW-N-005/leave', { method: 'POST', cookie: ADMIN_COOKIE, body: { from: '2026-12-28', to: '2026-12-29', kind: 'leave' } });
  const dup = await call('/api/admin/pros/CW-N-005/leave', { method: 'POST', cookie: ADMIN_COOKIE, body: { from: '2026-12-29', to: '2026-12-30', kind: 'leave' } });
  check('13 Leave: not in the past, and not twice for the same days (double click)', past.status === 400 && first.status === 200 && dup.status === 409, `${past.status} ${first.status} ${dup.status}`);
  const t0 = Date.now();
  const board = await call('/api/admin/board?from=0&days=0', { cookie: ADMIN_COOKIE });
  check('    A bad board date answers at once (no endless loop)', board.status === 200 && Date.now() - t0 < 5000, board.status);
});

// ===== Second audit =============================================================================
await step('families do not see the team\'s private details (audit 1)', async () => {
  const st = await call(`/api/app/state?customer=${A.customerId}`, { token: A.token });
  const pros = st.data.shared.pros;
  check('20 No phone or email of nurses and experts reaches a family', pros.length > 0 && pros.every((x) => !('phone' in x) && !('email' in x)), JSON.stringify(pros[0]).slice(0, 200));
  check('    Leave reasons are hidden from families', st.data.shared.nurseLeaves.every((l) => l.reason === 'Away') && pros.every((x) => (x.leave ?? []).every((l) => l.reason === 'Away')), JSON.stringify(st.data.shared.nurseLeaves));
});

await step('admin login guesses (audit 2)', async () => {
  const tries = [];
  for (let i = 0; i < 11; i++) tries.push((await call('/api/admin/login', { method: 'POST', ip: '10.7.7.7', body: { email: ADMIN.email, password: 'wrong-guess' } })).status);
  const right = await call('/api/admin/login', { method: 'POST', ip: '10.7.7.8', body: ADMIN });
  check('21 Admin login: 10 tries per visitor, then wait', tries.slice(0, 10).every((x) => x === 401) && tries[10] === 429 && right.status === 200, tries.join(' ') + ' ' + right.status);
});

await step('missed PINs: shown to the care team, entered late, and they hold back the same nurse\'s next PINs', async () => {
  // Fixed test clock 2026-12-03 15:52, PINs required from 2026-12-01. Kilo's usual nurse missed both PINs on 1 Dec;
  // she is back today 09:00-17:00 (check-in opened 08:00); a backup nurse comes tomorrow (her own PINs).
  const D = await newFamily('Kilo Family');
  const id = `MP-${tag}`;
  const saved = await addShifts(D, id, 'CW-N-007', [{ date: '2026-12-01', start: '09:00', end: '17:00' },
    { date: '2026-12-03', start: '09:00', end: '17:00' },
    { date: '2026-12-04', start: '09:00', end: '17:00', nurseId: 'CW-N-001', originalNurseId: 'CW-N-007' }]);
  const at = (list, date) => list.find((v) => v.bookingId === id && v.date === date);
  const admin = async () => (await call('/api/admin/missed-pins', { cookie: ADMIN_COOKIE })).data.list ?? [];
  let pins = await pinsOf(D);
  check('41 The family\'s app: a missed visit stays without its PIN; the same nurse\'s next PINs are held; the backup\'s are not',
    saved.status === 200 && at(pins, '2026-12-01')?.missed === true && at(pins, '2026-12-01')?.step === 'check-in' && at(pins, '2026-12-01')?.pin === null
    && at(pins, '2026-12-03')?.blockedBy === '2026-12-01' && at(pins, '2026-12-03')?.pin === null
    && !!at(pins, '2026-12-04')?.pin && at(pins, '2026-12-04')?.blockedBy === null, `${saved.status} ${JSON.stringify(pins)}`);
  let list = await admin();
  const m1 = at(list, '2026-12-01'); const m3 = at(list, '2026-12-03');
  const noAdmin = await call('/api/admin/missed-pins', { token: D.token });
  check('    The care team sees both visits with nurse, family, shift and both PINs (not the backup\'s); families cannot',
    m1?.why === 'missed' && m1.nurse && m1.family === 'Kilo Family' && m1.start === '09:00' && /^\d{4}$/.test(m1.checkInPin) && /^\d{4}$/.test(m1.checkOutPin)
    && m3?.why === 'held' && m3.blockedBy === '2026-12-01' && !at(list, '2026-12-04') && noAdmin.status === 401, `${JSON.stringify(list)} ${noAdmin.status}`);
  const lateIn = await nurseDid({ bookingId: id, date: '2026-12-01', step: 'check-in', nurseId: 'CW-N-007' });
  pins = await pinsOf(D); list = await admin();
  check('42 A missed check-in entered days later: the family\'s app then shows the check-out PIN',
    lateIn.data.ok === true && at(pins, '2026-12-01')?.step === 'check-out' && at(pins, '2026-12-01')?.pin === m1.checkOutPin
    && at(list, '2026-12-01')?.checkedInAt && at(list, '2026-12-01')?.step === 'check-out', `${JSON.stringify(lateIn.data)} ${JSON.stringify(list)}`);
  const lateOut = await nurseDid({ bookingId: id, date: '2026-12-01', step: 'check-out', nurseId: 'CW-N-007' });
  pins = await pinsOf(D); list = await admin();
  check('    After the late check-out, the visit leaves the dashboard and the family\'s app shows today\'s PIN',
    lateOut.data.ok === true && at(pins, '2026-12-01')?.step === null && at(pins, '2026-12-01')?.pin === null && !!at(pins, '2026-12-01')?.checkedOutAt && !at(list, '2026-12-01') && !at(list, '2026-12-03') && !!at(pins, '2026-12-03')?.pin,
    `${JSON.stringify(lateOut.data)} ${JSON.stringify(pins)} ${JSON.stringify(list)}`);
});

await step('nurse intro video: a link set in the dashboard reaches the app; a link that cannot play is refused', async () => {
  const save = async (videoUrl) => { const p = await proNow('CW-N-002');
    return call('/api/admin/pros/CW-N-002', { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...p, phone: p.phone || '9845012347', email: p.email || 'nurse2@example.net', videoUrl } }); };
  const F = await newFamily('Video Family');
  const bad = await save('https://example.com/page');
  const ok = await save('https://youtu.be/dQw4w9WgXcQ');
  const inApp = (await call(`/api/app/state?customer=${F.customerId}`, { token: F.token })).data.shared.pros.find((p) => p.id === 'CW-N-002');
  const cleared = await save('');
  check('69 Intro video: a YouTube link is saved and sent to the app; a page link is refused; it can be removed',
    bad.status === 400 && /YouTube/.test(bad.data.error) && ok.status === 200 && inApp?.videoUrl === 'https://youtu.be/dQw4w9WgXcQ' && cleared.status === 200 && (await proNow('CW-N-002')).videoUrl === '',
    `${bad.status} ${ok.status} ${JSON.stringify(ok.data).slice(0, 120)} ${inApp?.videoUrl} ${cleared.status}`);
});

await step('missed PINs: in the dashboard as soon as the shift ends', async () => {
  // Fixed test clock 2026-12-03 15:52: one visit ended at 15:30 (22 minutes ago), another ends at 16:00.
  const E = await newFamily('Echo Family');
  const ended = `ME-${tag}`, going = `MG-${tag}`;
  await addShifts(E, ended, 'CW-N-008', [{ date: '2026-12-03', start: '08:00', end: '15:30' }]);
  await addShifts(E, going, 'CW-N-009', [{ date: '2026-12-03', start: '08:00', end: '16:00' }]);
  const list = (await call('/api/admin/missed-pins', { cookie: ADMIN_COOKIE })).data.list ?? [];
  const m = list.find((v) => v.bookingId === ended);
  check('68 Missed PINs: a check-in not entered shows for the care team right after the shift ends, not before',
    m?.why === 'missed' && m.step === 'check-in' && !list.some((v) => v.bookingId === going), JSON.stringify(list.filter((v) => [ended, going].includes(v.bookingId))));
});

await step('one family cannot take booking or enquiry numbers from another (audit 2)', async () => {
  const X = await newFamily('Xray Family');
  const Y = await newFamily('Yankee Family');
  const y = await stateOf(Y);
  const x = await stateOf(X);
  // X saves its profile with Y's counter and Y's next enquiry number, plus a normal delete-account request.
  const forged = { ...x, counter: y.counter, enquiries: [{ id: `CW-Q-${y.counter + 1}`, type: 'nicu', status: 'received', createdAt: '2026-12-03' },
    { id: 'Q-1765000000000', type: 'delete-account', status: 'received', createdAt: '2026-12-03' }] };
  const saved = await call('/api/app/state', { method: 'PUT', token: X.token, body: { db: forged, baseVersion: x.version } });
  const x2 = await stateOf(X);
  const enquire = await act(Y, 'enquire', { type: 'nicu', note: 'After discharge' });
  check('35 The app cannot set its booking counter or choose enquiry numbers; the other family still books', saved.status === 200 && x2.counter === x.counter
    && x2.enquiries.some((e) => e.id === 'Q-1765000000000') && !x2.enquiries.some((e) => e.id.startsWith('CW-Q-')) && enquire.status === 200,
  `${saved.status} ${x2.counter}/${x.counter} ${JSON.stringify(x2.enquiries.map((e) => e.id))} ${enquire.status} ${JSON.stringify(enquire.data).slice(0, 200)}`);

  await addAddress(X);
  const badPkg = await act(X, 'pay', nursing('CW-N-007', '2026-12-21', '2026-12-23', { packageId: 'nope' }));
  const badShift = await act(X, 'pay', nursing('CW-N-007', '2026-12-21', '2026-12-23', { shiftType: 'evening' }));
  check('36 A made-up package or shift gets a clear message, not a server error', badPkg.status === 409 && /care package/.test(badPkg.data.error) && badShift.status === 409,
    `${badPkg.status} ${JSON.stringify(badPkg.data)} ${badShift.status}`);

  const geo = await call('/api/app/geocode?lat=12.97&lng=77.59');
  check('37 The address lookup needs a family sign-in', geo.status === 401, geo.status);
  const slots = await call('/api/app/cal/slots?pro=CW-E-002&start=2026-12-04&end=2026-12-05');
  check('38 Expert free times from Cal.com need a family sign-in', slots.status === 401, slots.status);
  const ip = `install-${tag}`;
  const installs = await Promise.all(Array.from({ length: 25 }, (_, i) => call('/api/app/install', { method: 'POST', ip, body: { installId: `flood-${tag}-${i}`, platform: 'android' } })));
  check('39 One device cannot add endless app downloads', installs.filter((r) => r.status === 200).length === 20 && installs.filter((r) => r.status === 429).length === 5,
    installs.map((r) => r.status).join(' '));
});

await step('expert booking: sessions checked on the server (audit 4)', () => withCalLink('', async () => {
  const draft = (x) => ({ draft: { kind: 'consult', serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-single', date: '2026-12-21', time: '10:00', ...x }, method: 'UPI' });
  const three = await act(B, 'pay', draft({ sessions: [{ date: '2026-12-21', start: '10:00' }, { date: '2026-12-22', start: '10:00' }, { date: '2026-12-23', start: '10:00' }] }));
  const notOffered = await act(B, 'pay', draft({ proId: 'CW-E-003' }));
  const twice = await act(B, 'pay', draft({ optionId: 'lac-3', sessions: [{ date: '2026-12-21', start: '10:00' }, { date: '2026-12-21', start: '10:00' }, { date: '2026-12-28', start: '10:00' }] }));
  const got = three.data.customer?.sessions.filter((x) => x.bookingId === three.data.result?.booking?.id) ?? [];
  check('23 Three sessions sent for a one-session price: only one session is booked, at that price', three.status === 200 && got.length === 1
    && got[0].date === '2026-12-21' && three.data.result.booking.sessionsTotal === 1 && three.data.result.booking.amount === 1000, JSON.stringify(three.data).slice(0, 300));
  check('    An expert who does not offer the service is refused', notOffered.status === 409 && /does not offer/.test(notOffered.data.error), JSON.stringify(notOffered.data));
  check('    Two sessions at the same time are refused', twice.status === 409, JSON.stringify(twice.data));
}));

await step('sign-up token (audit 6)', async () => {
  const D = await newFamily('Delta Family');
  const again = await confirmMobile(D.mobile);
  check('24 A number with an account signs in with the code (same account, no sign-up step)', again.customerId === D.customerId && !!again.token && !again.signupToken, JSON.stringify(again).slice(0, 120));
  const forged = await call('/api/app/otp/signup', { method: 'POST', body: { signupToken: `${Buffer.from(JSON.stringify({ mobile: '9000000001', exp: Date.now() + 1e6 })).toString('base64url')}.bad`, name: 'Forged', email: `forged.${tag}@example.net` } });
  check('    A made-up sign-up token is refused', forged.status === 401, forged.status);
});

await step('phones reload only for their own changes (audit 8)', async () => {
  const ver = (f) => call(`/api/version?customer=${f.customerId}`, { token: f.token }).then((r) => r.data.version);
  const noToken = await call(`/api/version?customer=${A.customerId}`);
  const a1 = await ver(A);
  await addAddress(B); // another family edits its profile
  const a2 = await ver(A);
  await addAddress(A);
  const a3 = await ver(A);
  check('25 Another family\'s profile change does not make this phone reload', noToken.status === 401 && a1 === a2 && a3 !== a2, `${noToken.status} ${a1} ${a2} ${a3}`);
});

await step('one account per mobile number (audit 9)', async () => {
  const mobile = `8${tag}776`.slice(0, 10);
  const { signupToken } = await confirmMobile(mobile);
  const made = await Promise.all([`one.${tag}@example.net`, `two.${tag}@example.net`].map((email) => call('/api/app/otp/signup', { method: 'POST', body: { signupToken, name: 'Same Mobile', email } })));
  check('26 One sign-up token used twice at the same moment: only one account', made.map((m) => m.status).sort().join(' ') === '200 409', made.map((m) => `${m.status} ${m.data.error ?? ''}`).join(' | '));
});

await step('replacement request closed twice (audit 10)', async () => {
  const req = (await stateOf(A)).replacementRequests.find((x) => x.status === 'received');
  const first = await call(`/api/admin/replacements/${req.id}/close`, { method: 'POST', cookie: ADMIN_COOKIE, body: {} });
  const again = await call(`/api/admin/replacements/${req.id}/close`, { method: 'POST', cookie: ADMIN_COOKIE, body: {} });
  const notes = (await stateOf(A)).notifications.filter((n) => n.title === 'Replacement request closed').length;
  check('27 Closing a request twice: refused, and the family gets one message', first.status === 200 && again.status >= 400 && notes === 1, `${first.status} ${again.status} ${notes}`);
});

await step('two nurses added at the same moment (audit 11)', async () => {
  const body = (n) => ({ role: 'nurse', name: `Parallel ${n}`, phone: '98450 1234' + n, email: `p${n}.${tag}@example.net`, shiftTypes: ['day'], weeklyOff: [0], experience: 3 });
  const made = await Promise.all([1, 2].map((n) => call('/api/admin/pros', { method: 'POST', cookie: ADMIN_COOKIE, body: body(n) })));
  check('28 Both are saved with different IDs', made.every((m) => m.status === 200) && made[0].data.id !== made[1].data.id, made.map((m) => `${m.status} ${JSON.stringify(m.data)}`).join(' | '));
  // The care team's own nurse ID: editable, one per nurse, never sent to families.
  const all = (await call('/api/admin/pros', { cookie: ADMIN_COOKIE })).data.pros;
  const [n1, n2] = made.map((m) => all.find((p) => p.id === m.data.id));
  const setId = await call(`/api/admin/pros/${n1.id}`, { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...n1, staffId: `EMP-${tag}` } });
  const dup = await call(`/api/admin/pros/${n2.id}`, { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...n2, staffId: `emp-${tag}` } });
  const bad = await call(`/api/admin/pros/${n2.id}`, { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...n2, staffId: '<b>x</b>' } });
  const saved = (await call('/api/admin/pros', { cookie: ADMIN_COOKIE })).data.pros.find((p) => p.id === n1.id);
  const fam = (await call(`/api/app/state?customer=${A.customerId}`, { token: A.token })).data.shared.pros.find((p) => p.id === n1.id);
  check('    The care team can give a nurse its own ID (one per nurse); families never get it',
    setId.status === 200 && saved?.staffId === `EMP-${tag}` && saved.id === n1.id && dup.status === 409 && bad.status === 400 && fam && !('staffId' in fam),
    `${setId.status} ${JSON.stringify(setId.data)} ${saved?.staffId} ${dup.status} ${bad.status} ${JSON.stringify(fam)}`);
  for (const m of made) if (m.data.id) await call(`/api/admin/pros/${m.data.id}`, { method: 'DELETE', cookie: ADMIN_COOKIE });
});

await step('chat ticks: sent, delivered, seen', async () => {
  const F = await newFamily('Tick Family');
  await addShifts(F, `TK-${tag}`, 'CW-N-002', [{ date: '2026-12-05', start: '09:00', end: '17:00' }]);
  const q = { customer: F.customerId, nurse: 'CW-N-002' };
  const send = (text) => call('/api/app/chat', { method: 'POST', token: F.token, body: { ...q, text } });
  const status = async (id) => (await call(`/api/app/chat?${new URLSearchParams({ ...q, after: 0 })}`, { token: F.token })).data.messages.find((m) => m.id === id)?.status;
  // Sent: one tick, until her nurse app calls in (the nurse server marks it delivered), then read when she opens the chat.
  const one = (await send('hello while offline')).data.message;
  const s1 = await status(one.id);
  await nurseDid({ chat: 'delivered', nurseId: 'CW-N-002' }); // her app calls in
  const s2 = await status(one.id);
  const two = (await send('hello again')).data.message;
  await nurseDid({ chat: 'read', nurseId: 'CW-N-002', customer: F.customerId }); // she opens the chat
  const s3 = [await status(one.id), await status(two.id)];
  check('50 Chat ticks: one tick when sent, two once her nurse app has it, green when she opened the chat',
    one.status === 'sent' && s1 === 'sent' && s2 === 'delivered' && two.status === 'sent' && s3.every((x) => x === 'read'),
    `${one.status} ${s1} ${s2} ${two.status} ${s3}`);
});

await step('chat: files, edit, delete and pin (family side)', async () => {
  const F = await newFamily('Lima Family');
  const G = await newFamily('Mike Family');
  const saved = await addShifts(F, `CH-${tag}`, 'CW-N-003', [{ date: '2026-12-05', start: '09:00', end: '17:00' }]);
  const q = { customer: F.customerId, nurse: 'CW-N-003' };
  const post = (path, body, who = F) => call(`/api/app/chat${path}`, { method: 'POST', token: who.token, body: { ...q, ...body } });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]).toString('base64');
  const photo = await post('/file', { name: 'rash.png', data: png });
  const page = await post('/file', { name: 'note.html', data: Buffer.from('<script>alert(1)</script>').toString('base64') });
  if (!photo.data.message?.file) throw new Error(`photo not sent: ${saved.status} ${photo.status} ${JSON.stringify(photo.data)}`);
  const served = await fetch(`${BASE}${photo.data.message.file.url}`);
  const badSig = await call(`/api/app/chat/file?id=${photo.data.message?.id}&exp=${Date.now() + 1e6}&sig=x`);
  check('43 A family sends a photo; a web page is refused; the photo opens only through its signed link, as an image',
    saved.status === 200 && photo.status === 200 && photo.data.message.file.type === 'image/png' && page.status === 400
    && served.status === 200 && served.headers.get('content-type') === 'image/png' && badSig.status === 404,
    `${saved.status} ${photo.status} ${JSON.stringify(page.data)} ${served.status} ${served.headers.get('content-type')} ${badSig.status}`);
  const text = await post('', { text: 'Baby slept well' });
  const id = text.data.message?.id;
  const edited = await post('/edit', { id, text: 'Baby slept very well' });
  const otherEdit = await post('/edit', { id, text: 'hacked', customer: G.customerId }, G);
  const asOther = await post('/edit', { id, text: 'hacked' }, G);
  const pinned = await post('/pin', { id, pin: true });
  let read = (await call(`/api/app/chat?${new URLSearchParams({ ...q, after: 0 })}`, { token: F.token })).data;
  check('44 The family edits its own message and pins it; another family cannot touch it',
    edited.status === 200 && edited.data.message.text === 'Baby slept very well' && edited.data.message.edited === true
    && otherEdit.status === 404 && asOther.status === 401 && pinned.status === 200 && read.pinned?.id === id && read.messages.find((m) => m.id === id)?.pinned === true,
    `${edited.status} ${otherEdit.status} ${asOther.status} ${pinned.status} ${JSON.stringify(read.pinned)}`);
  const del = await post('/delete', { id });
  const delFile = await post('/delete', { id: photo.data.message.id });
  const fileGone = await fetch(`${BASE}${photo.data.message.file.url}`);
  const editDeleted = await post('/edit', { id, text: 'again' });
  read = (await call(`/api/app/chat?${new URLSearchParams({ ...q, after: 0 })}`, { token: F.token })).data;
  const m = read.messages.find((x) => x.id === id);
  check('45 Deleted messages stay as "This message was deleted", unpinned, the file is gone and they cannot be edited',
    del.status === 200 && delFile.status === 200 && m?.deleted === true && m.text === 'This message was deleted.' && !read.pinned
    && read.messages.find((x) => x.id === photo.data.message.id)?.deleted === true && fileGone.status === 404 && editDeleted.status === 404,
    `${del.status} ${delFile.status} ${JSON.stringify(m)} ${JSON.stringify(read.pinned)} ${fileGone.status} ${editDeleted.status}`);
  await post('/file', { name: 'again.png', data: png });
  const gone = await call(`/api/admin/customers/${F.customerId}`, { method: 'DELETE', cookie: ADMIN_COOKIE });
  const after = await call(`/api/app/chat?${new URLSearchParams({ ...q, after: 0 })}`, { token: F.token });
  const list = (await call('/api/admin/customers', { cookie: ADMIN_COOKIE })).data;
  check('46 Deleting a family account in the dashboard works and takes its chat with it',
    gone.status === 200 && after.status >= 400 && !JSON.stringify(list).includes(F.customerId), `${gone.status} ${JSON.stringify(gone.data)} ${after.status}`);
});

await step('requests that could stop or overload the server (audit 2026-12-12)', async () => {
  // A nursing booking ending in the year 9999 once looped for ever and froze the whole server.
  const t0 = Date.now();
  const far = await act(A, 'pay', nursing('CW-N-002', '2026-12-07', '9999-12-31'));
  const order = await call('/api/app/pay/order', { method: 'POST', token: A.token, body: { customer: A.customerId, draft: nursing('CW-N-002', '2026-12-07', '9999-12-31').draft } });
  const health = await call('/api/health');
  check('47 A care end date in the year 9999 is refused at once and the server keeps answering', far.status === 409 && order.status >= 400 && health.status === 200 && Date.now() - t0 < 5000,
    `${far.status} ${order.status} ${health.status} ${Date.now() - t0}ms`);
  // A chat file upload without a sign-in is refused before its body is read.
  const big = 'A'.repeat(2e6);
  const anon = await call('/api/app/chat/file', { method: 'POST', body: { customer: A.customerId, nurse: 'CW-N-003', name: 'x.png', data: big } });
  check('48 Chat file upload without a sign-in: refused (401)', anon.status === 401, anon.status);
});

await step('where an unpaid family stopped booking (Unpaid customers > Status)', async () => {
  const F = await newFamily('Funnel Test');
  const stepOf = async () => (await call('/api/admin/customers', { cookie: ADMIN_COOKIE })).data.find((c) => c.customerId === F.customerId || c.id === F.customerId)?.stopped;
  const fresh = await stepOf();
  const send = (step, service) => call('/api/app/step', { method: 'POST', token: F.token, body: { customer: F.customerId, step, service } });
  await send(3, 'Lactation Consultation');
  await send(2, 'Mental Wellness');
  const kept = await stepOf();
  await send(4, 'Newborn nursing');
  const higher = await stepOf();
  const other = await call('/api/app/step', { method: 'POST', token: A.token, body: { customer: F.customerId, step: 5 } });
  const bad = await send(9, 'x');
  check('49 New family: status "only signed up"', fresh?.step === 0, JSON.stringify(fresh));
  check('    A later, earlier step does not lower the furthest step or change its service', kept?.step === 3 && kept.service === 'Lactation Consultation', JSON.stringify(kept));
  check('    A further step moves it on, with its service', higher?.step === 4 && higher.service === 'Newborn nursing', JSON.stringify(higher));
  check('    Another family cannot set it (401); a step outside 1-5 is refused (400)', other.status === 401 && bad.status === 400, `${other.status} ${bad.status}`);
});

// Push alerts go to a stand-in for Expo's push service on port 5194 (the test server runs with
// EXPO_PUSH_URL=http://localhost:5194/push), never to real phones.
const pushed = [];
const pushStandIn = createServer((req, res) => {
  let raw = ''; req.on('data', (d) => (raw += d));
  req.on('end', () => { const msgs = JSON.parse(raw || '[]'); pushed.push(...msgs); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: msgs.map(() => ({ status: 'ok' })) })); });
}).listen(5194);
const pushesTo = async (to, ms = 3000) => { // alerts are sent just after the change is saved: wait for them
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (pushed.some((m) => m.to === to)) break;
  await new Promise((r) => setTimeout(r, 300));
  return pushed.filter((m) => m.to === to);
};
await step('push alerts to a family phone', async () => {
  const P = await newFamily('Push Family');
  await addAddress(P);
  const phone = `ExponentPushToken[push-${tag}-abcdef]`;
  const device = (customer, token, extra = {}, by = P) => call('/api/app/device', { method: 'POST', token: by.token, body: { customer, token, ...extra } });
  const reg = await device(P.customerId, phone);
  const other = await device(P.customerId, phone, {}, A);
  const bad = await device(P.customerId, 'not-a-token');
  pushed.length = 0;
  const booked = await act(P, 'pay', nursing('CW-N-005', '2027-01-04', '2027-01-06'));
  const alerts = await pushesTo(phone);
  check('51 Push: a family registers its phone (another family cannot, nor a bad token); a booking sends its new notifications (at most 3), each opening its screen',
    reg.status === 200 && other.status === 401 && bad.status === 400 && booked.status === 200 && alerts.length >= 1 && alerts.length <= 3
      && alerts.every((m) => m.title && m.data?.link?.startsWith('/')),
    `${reg.status} ${other.status} ${bad.status} ${booked.status} ${JSON.stringify(booked.data).slice(0, 120)} ${JSON.stringify(alerts)}`);
  const off = await device(P.customerId, phone, { remove: true });
  pushed.length = 0;
  const again = await act(P, 'pay', nursing('CW-N-005', '2027-01-11', '2027-01-13'));
  const after = await pushesTo(phone, 800);
  check('    After sign-out the phone gets no more alerts', off.status === 200 && again.status === 200 && after.length === 0, `${off.status} ${again.status} ${JSON.stringify(after)}`);
});
pushStandIn.close();

await step('Run-5 audit fixes', async () => {
  // Sign out ends the session on every phone: the old sign-in no longer opens the account.
  const L = await newFamily('Lata Logout');
  const before = await call(`/api/app/state?customer=${L.customerId}`, { token: L.token });
  const out = await call('/api/app/logout', { method: 'POST', token: L.token, body: { customer: L.customerId } });
  const after = await call(`/api/app/state?customer=${L.customerId}`, { token: L.token });
  const back = await confirmMobile(L.mobile);
  const again = await call(`/api/app/state?customer=${L.customerId}`, { token: back.token });
  check('60 Sign out ends that sign-in everywhere; signing in again works', before.status === 200 && out.status === 200 && after.status === 401 && again.status === 200,
    `${before.status} ${out.status} ${after.status} ${again.status}`);

  // The care team's sign-in changes data only from the dashboard page: not from a form on another site.
  const enq = '/api/admin/enquiries/CW-Q-none';
  const plain = await call(enq, { method: 'POST', cookie: ADMIN_COOKIE, headers: { 'Content-Type': 'text/plain' }, body: { status: 'closed' } });
  const other = await call(enq, { method: 'POST', cookie: ADMIN_COOKIE, headers: { Origin: 'https://other.example' }, body: { status: 'closed' } });
  const cross = await call(enq, { method: 'POST', cookie: ADMIN_COOKIE, headers: { 'Sec-Fetch-Site': 'cross-site' }, body: { status: 'closed' } });
  const own = await call('/api/admin/pros', { cookie: ADMIN_COOKIE, headers: { 'Sec-Fetch-Site': 'cross-site' } });
  check('61 Dashboard writes from another site are refused (text/plain, another Origin, cross-site); reading still works',
    plain.status === 403 && other.status === 403 && cross.status === 403 && own.status === 200, `${plain.status} ${other.status} ${cross.status} ${own.status}`);

  // An enquiry gets the server's own number and status, whatever the app sends.
  const e = await act({ ...L, token: back.token }, 'enquire', { id: 'CW-Q-1', status: 'closed', type: 'nursing', note: 'x'.repeat(5000), bad: { nested: 1 } });
  const q = e.data.customer?.enquiries?.at(-1);
  check('62 An enquiry\'s number and status are the server\'s; long text is cut, nested data dropped',
    e.status === 200 && q && q.id !== 'CW-Q-1' && q.status === 'received' && q.note.length === 1000 && !('bad' in q), `${e.status} ${JSON.stringify(q ?? e.data).slice(0, 160)}`);
});

await step('nurse feedback: asked at check-out, first visit, every 3rd and the last; Cancel skips that visit', async () => {
  // A 5-day plan (27 Nov to 1 Dec): asked for the 1st, 4th and 5th (last) visits.
  const R = await newFamily('Romeo Rating');
  const O = await newFamily('Oscar Other');
  const id = `RT-${tag}`;
  const days = ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01'];
  const saved = await addShifts(R, id, 'CW-N-004', days.map((date) => ({ date, start: '09:00', end: '17:00' })));
  const due = async () => (await call(`/api/app/rating?customer=${R.customerId}`, { token: R.token })).data.visit?.date ?? null;
  const visit = async (date) => { await nurseDid({ bookingId: id, date, step: 'check-in', nurseId: 'CW-N-004' }); await nurseDid({ bookingId: id, date, step: 'check-out', nurseId: 'CW-N-004' }); return due(); };
  const before = await due();
  const first = await visit(days[0]);
  const otherSkip = await call('/api/app/rating', { method: 'POST', token: O.token, body: { customer: O.customerId, booking: id, date: days[0], skip: true } });
  const skip = await call('/api/app/rating', { method: 'POST', token: R.token, body: { customer: R.customerId, booking: id, date: days[0], skip: true } });
  const afterSkip = await due();
  const second = await visit(days[1]); const third = await visit(days[2]); const fourth = await visit(days[3]);
  const rated = await call('/api/app/rating', { method: 'POST', token: R.token, body: { customer: R.customerId, booking: id, date: days[3], stars: 4, choice: 'satisfied' } });
  const afterRate = await due();
  const last = await visit(days[4]);
  const list = (await call('/api/admin/ratings', { cookie: ADMIN_COOKIE })).data;
  const mine = (Array.isArray(list) ? list : list?.list ?? []).filter((r) => r.bookingId === id);
  check('63 Feedback is asked straight after check-out: the 1st visit, then the 4th (every 3rd), then the last; not the 2nd or 3rd',
    saved.status === 200 && before === null && first === days[0] && second === null && third === null && fourth === days[3] && last === days[4],
    `${saved.status} ${[before, first, second, third, fourth, last].join(' ')}`);
  check('    Cancel skips only that visit (another family cannot); the rating reaches the care team, the skip does not',
    otherSkip.status === 404 && skip.status === 200 && afterSkip === null && rated.status === 200 && afterRate === null && mine.length === 1 && mine[0].stars === 4,
    `${otherSkip.status} ${skip.status} ${afterSkip} ${rated.status} ${afterRate} ${JSON.stringify(mine)}`);
});

await step('shift timings chosen in a nursing package\'s form: checked, only for that package, booked at their times', async () => {
  const list = async () => (await call('/api/admin/package-list', { cookie: ADMIN_COOKIE })).data;
  const d = await list();
  const p = d.nursing.find((x) => x.id === 'trial-3');
  // The package's own fields as its form sends them, plus the timings ticked for it.
  const save = (timings) => call('/api/admin/package-list/trial-3', { method: 'PUT', cookie: ADMIN_COOKIE, body: { kind: 'nursing', name: p.name, badge: p.badge ?? '',
    price: p.price, nightPrice: p.nightPrice ?? '', shifts: p.shiftTypes.length > 1 ? 'both' : p.shiftTypes[0], enabled: p.enabled, timings } });
  const night = d.shiftTimings.night.map((t) => t.id);
  const lateNight = await save({ day: ['d-0900'], night, add: [{ shiftType: 'night', start: '19:00', end: '23:00' }] });
  const noDay = await save({ day: [], night });
  const ok = await save({ day: ['d-0900'], night, add: [{ shiftType: 'day', start: '12:00', end: '16:00' }] });
  const after = (await list()).shiftTimings.day;
  const added = after.find((t) => t.start === '12:00' && t.end === '16:00');
  const d0800 = after.find((t) => t.id === 'd-0800');
  check('65 Package timings: a night timing must end next morning, at least one per shift; a new one is only for that package, an unticked one stays for the others',
    lateNight.status === 400 && noDay.status === 400 && ok.status === 200 && added?.packages?.join() === 'trial-3'
    && !after.find((t) => t.id === 'd-0900').packages && !d0800.packages.includes('trial-3') && d0800.packages.includes('care-15'),
    `${lateNight.status} ${noDay.status} ${ok.status} ${JSON.stringify(added)} ${JSON.stringify(d0800)}`);
  const allDay = await save({ day: ['d-0900'], night, remove: (await list()).shiftTimings.day.map((t) => t.id) });
  const del = await save({ day: ['d-0900', added?.id], night, remove: ['d-1000'] });
  const left = (await list()).shiftTimings.day.map((t) => t.id);
  check('    Deleting a timing takes it away for every package; the last one of a shift cannot be deleted',
    allDay.status === 400 && del.status === 200 && !left.includes('d-1000') && left.includes('d-0900') && left.includes(added?.id), `${allDay.status} ${del.status} ${left}`);
  const F = await newFamily('Timing Family');
  await addAddress(F);
  const other = await act(F, 'pay', nursing('CW-N-004', '2026-12-28', '2026-12-30', { packageId: 'care-15', shiftId: added?.id }));
  const unticked = await act(F, 'pay', nursing('CW-N-004', '2026-12-28', '2026-12-30', { shiftId: 'd-0800' }));
  const paid = await act(F, 'pay', nursing('CW-N-004', '2026-12-28', '2026-12-30', { shiftId: added?.id }));
  const shifts = (await stateOf(F)).nurseShifts ?? [];
  check('    A package-only timing is refused with another package, an unticked one with this package; it books at its own times',
    other.status === 409 && /no longer offered/.test(other.data.error) && unticked.status === 409 && paid.status === 200 && shifts.length === 3 && shifts.every((s) => s.start === '12:00' && s.end === '16:00'),
    `${other.status} ${unticked.status} ${paid.status} ${JSON.stringify(paid.data).slice(0, 120)} ${JSON.stringify(shifts.map((s) => s.start))}`);
});

await step('care address: nursing is refused for an address on the map outside every service area', async () => {
  const F = await newFamily('Far Family');
  const home = (id, area, lat, lng) => ({ id, label: 'Home', line1: 'Flat 1', line2: 'Main Road', area, city: 'Bengaluru', pincode: '560067', lat, lng });
  const c = await stateOf(F);
  await call('/api/app/state', { method: 'PUT', token: F.token, body: { db: { ...c, addresses: [home('A-1', 'Hoskote', 13.0707, 77.7982), home('A-2', 'Munnekolala', 12.975, 77.695)] }, baseVersion: c.version } });
  const far = await act(F, 'pay', nursing('CW-N-004', '2026-12-28', '2026-12-30'));
  const near = await act(F, 'pay', nursing('CW-N-004', '2026-12-28', '2026-12-30', { addressId: 'A-2' }));
  check('67 Care address: refused 30 km out (Hoskote), not refused for an unlisted area 1.8 km from Marathahalli',
    far.status === 409 && /don't provide nursing care at this address/.test(far.data.error) && !/don't provide nursing care/.test(near.data?.error ?? ''),
    `${far.status} ${JSON.stringify(far.data).slice(0, 120)} ${near.status} ${JSON.stringify(near.data).slice(0, 120)}`);
});

await step('live tracking: the map stays on when the nurse reaches the home, until she checks in with the PIN', async () => {
  if (!/test/.test(process.env.MYSQL_DATABASE ?? '')) throw new Error('needs MYSQL_DATABASE (a test database) to add a visit');
  const { config } = await import('../server/db.mjs');
  const mysql = (await import('mysql2/promise')).default;
  const c = await mysql.createConnection({ ...config, database: process.env.MYSQL_DATABASE });
  const F = await newFamily('Tracking Family');
  const booking = `TRK-${tag}`; const date = '2026-12-03'; // the test server's fixed clock: Thu 3 Dec, 3:52 PM
  const track = async () => (await call(`/api/app/track?customer=${F.customerId}&booking=${booking}&date=${date}`, { token: F.token })).data;
  try {
    await c.query(`INSERT INTO nurse_shifts (nurse_id, date, start, end, shift_type, customer_id, booking_id) VALUES ('CW-N-TRK', ?, '15:00', '23:00', 'day', ?, ?)`, [date, F.customerId, booking]);
    // She set out from close by: her live position is still within 300 m of her starting point.
    await c.query('REPLACE INTO nurse_locations (nurse_id, start_lat, start_lng, start_ms, lat, lng, accuracy, at_ms) VALUES (?, 12.9, 77.6, ?, 12.9005, 77.6, 10, ?)', ['CW-N-TRK', Date.now(), Date.now()]);
    const before = await track();
    await c.query('INSERT INTO nurse_arrivals (booking_id, date, arrived_at) VALUES (?, ?, ?)', [booking, date, `${date} 15:40:00`]);
    const arrived = await track();
    await c.query('INSERT INTO shift_checks (booking_id, date, checked_in_at) VALUES (?, ?, ?)', [booking, date, `${date} 15:50:00`]);
    const checkedIn = await track();
    check('66 Tracking: on before she arrives (hidden near where she set out); at the door she shows on the map, still "arriving", until she checks in with the PIN',
      before.open === true && before.arrivedAt === null && before.live === null && arrived.open === true && arrived.live?.lat != null && arrived.arrivedAt === '15:40' && arrived.trip?.status === 'arriving'
      && checkedIn.open === false && checkedIn.checkedInAt === '15:50',
      `${JSON.stringify(before).slice(0, 80)} | ${JSON.stringify(arrived).slice(0, 160)} | ${JSON.stringify(checkedIn)}`);
  } finally { await c.query("DELETE FROM nurse_locations WHERE nurse_id = 'CW-N-TRK'"); await c.end(); }
});

// Last: it changes the admin password in this test database (never .env.local).
await step('admin forgot password: an emailed link, once, sets a new password and ends every sign-in', async () => {
  const ip = '10.9.9.9';
  // A second server copy on the same test database, started before the reset (like a pm2 cluster): it must take the
  // new password too, not keep the old one from its own memory.
  const SECOND = 'http://localhost:5199';
  const second = /test/.test(process.env.MYSQL_DATABASE ?? '') ? spawn(process.execPath, ['server.mjs'], { stdio: 'ignore', env: { ...process.env,
    PORT: '5199', CRADLEWELL_DEMO: '1', CRADLEWELL_FIXED_CLOCK: '1', CRADLEWELL_MAIL_TEST: '1', PINS_REQUIRED_FROM: '2026-12-01',
    EXPO_PUSH_URL: 'http://localhost:5194/push', CRADLEWELL_CAL_TEST_URL: 'http://localhost:5197/v2', NURSE_BACKEND_URL: 'http://localhost:5196' } }) : null;
  try {
  for (let i = 0; second && i < 60 && !await fetch(`${SECOND}/api/health`).then((r) => r.ok, () => false); i++) await new Promise((r) => setTimeout(r, 500));
  const mails = async () => (await call('/api/app/test/outbox')).data.mails;
  const before = (await mails()).length;
  const wrong = await call('/api/admin/forgot', { method: 'POST', ip, body: { email: 'someone@example.net' } });
  const afterWrong = (await mails()).length;
  const right = await call('/api/admin/forgot', { method: 'POST', ip, body: { email: ` ${ADMIN.email.toUpperCase()} ` } });
  const mail = (await mails()).at(-1);
  const token = mail?.text.match(/\/admin\/#\/reset\/([\w-]+)/)?.[1];
  check('64 Forgot password: the same answer for any email; only the admin email gets a reset link',
    wrong.status === 200 && right.status === 200 && afterWrong === before && mail?.to === ADMIN.email && !!token,
    `${wrong.status} ${right.status} ${before} ${afterWrong} ${mail?.to === ADMIN.email}`);
  // Signing out ends that sign-in (the cookie is signed, so the server must also refuse it if it is sent again).
  const login = await call('/api/admin/login', { method: 'POST', ip: '10.9.9.12', body: ADMIN });
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  const inBefore = (await call('/api/admin/me', { cookie })).data.signedIn;
  await call('/api/admin/logout', { method: 'POST', cookie, body: {} });
  const inAfter = (await call('/api/admin/me', { cookie })).data.signedIn;
  check('    Signing out ends that sign-in, even if the old cookie is sent again', inBefore === true && inAfter === false, `${inBefore} ${inAfter}`);
  const pw = `New-pass-${tag}-x`;
  const bad = await call('/api/admin/reset-password', { method: 'POST', ip, body: { token: 'x'.repeat(43), password: pw } });
  const short = await call('/api/admin/reset-password', { method: 'POST', ip, body: { token, password: 'short' } });
  const same = await call('/api/admin/reset-password', { method: 'POST', ip, body: { token, password: ADMIN.password } });
  const done = await call('/api/admin/reset-password', { method: 'POST', ip, body: { token, password: pw } });
  const again = await call('/api/admin/reset-password', { method: 'POST', ip, body: { token, password: `${pw}2` } });
  const oldCookie = (await call('/api/admin/me', { cookie: ADMIN_COOKIE })).data.signedIn;
  const oldPw = await call('/api/admin/login', { method: 'POST', ip: '10.9.9.10', body: ADMIN });
  const newPw = await call('/api/admin/login', { method: 'POST', ip: '10.9.9.11', body: { email: ADMIN.email, password: pw } });
  check('    A wrong link or short password is refused; the link sets the password once; old sign-ins and the old password stop working',
    bad.status === 400 && short.status === 400 && same.status === 400 && done.status === 200 && again.status === 400 && oldCookie === false && oldPw.status === 401 && newPw.status === 200,
    `${bad.status} ${short.status} ${done.status} ${again.status} ${oldCookie} ${oldPw.status} ${newPw.status}`);
  const newCookie = newPw.headers.get('set-cookie')?.split(';')[0];
  const oldOn2 = await call('/api/admin/login', { base: SECOND, method: 'POST', ip: '10.9.9.13', body: ADMIN });
  const newOn2 = await call('/api/admin/login', { base: SECOND, method: 'POST', ip: '10.9.9.14', body: { email: ADMIN.email, password: pw } });
  const cookieOn2 = (await call('/api/admin/me', { base: SECOND, cookie: newCookie })).data.signedIn;
  check('    Another server copy, started before the reset, takes the new password and sign-in at once, not the old password',
    !!second && oldOn2.status === 401 && newOn2.status === 200 && cookieOn2 === true, `${!!second} ${oldOn2.status} ${newOn2.status} ${cookieOn2}`);
  check('    The reset never writes .env.local', readFileSync('.env.local', 'utf8') === ENV);
  } finally { second?.kill(); }
});

const ok = results.filter((r) => r.startsWith('PASS')).length;
console.log(results.join('\n'));
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
