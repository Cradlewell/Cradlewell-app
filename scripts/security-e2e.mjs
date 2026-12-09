// Server checks for the security and booking fixes, straight against the API (no browser).
// Runs only against a TEST server and a fresh test database (it books nurses and makes accounts):
//   MYSQL_DATABASE=cradlewell_test npm run db:reset
//   CRADLEWELL_FIXED_CLOCK=1 CRADLEWELL_GOOGLE_TEST=1 CRADLEWELL_MAIL_TEST=1 CRADLEWELL_CAL_TEST_URL=http://localhost:5197/v2 NURSE_BACKEND_URL=http://localhost:5196 MYSQL_DATABASE=cradlewell_test PORT=5198 node server.mjs
//   BASE=http://localhost:5198 npm run test:security
// (Cal.com calls go to a stand-in this script runs on port 5197, never to the real Cal.com; the nurse app's own
// sign-in server is a stand-in on port 5196.)
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { getNursingPackage, packagePrice } from '../src/lib/catalog.js';

const BASE = (process.env.BASE || 'http://localhost:5198').replace(/\/$/, '');
if (/:5173(\/|$)/.test(BASE)) { console.error('Run this against a test server, not the live one.'); process.exit(1); }
const ENV = readFileSync('.env.local', 'utf8');
const ADMIN = { email: process.env.ADMIN_EMAIL || ENV.match(/^ADMIN_EMAIL=(.*)$/m)?.[1], password: process.env.ADMIN_PASSWORD || ENV.match(/^ADMIN_PASSWORD=(.*)$/m)?.[1] };

const results = [];
const check = (name, cond, extra = '') => results.push((cond ? 'PASS  ' : 'FAIL  ') + name + (cond ? '' : `   [${String(extra).slice(0, 300)}]`));
const step = async (name, fn) => { try { await fn(); } catch (e) { results.push(`ERROR ${name}: ${e.stack?.split('\n').slice(0, 2).join(' ')}`); } };

// One request. Answers { status, data, headers }.
async function call(path, { method = 'GET', body, token, ip, cookie, headers = {}, redirect = 'follow' } = {}) {
  const r = await fetch(`${BASE}${path}`, {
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
// A new family account (sign up with the test code). Answers { customerId, token }.
async function newFamily(name, email = `${name.toLowerCase().replace(/\W/g, '')}.${tag}@example.net`) {
  mobileN += 1;
  const mobile = `9${tag}${String(mobileN).padStart(3, '0')}`.slice(0, 10);
  const start = await call('/api/app/signup/start', { method: 'POST', body: { name, mobile, email, password: 'testpass1' } });
  if (start.status !== 200) throw new Error(`signup ${name}: ${JSON.stringify(start.data)}`);
  const { data: { code } } = await call(`/api/app/test/code?purpose=signup&email=${encodeURIComponent(email)}`);
  const s = await call('/api/app/signup/verify', { method: 'POST', body: { email, code } });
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

// Stand-in for the nurse app's own sign-in server (the test server runs with NURSE_BACKEND_URL=http://localhost:5196):
// the sign-in "stub-<mobile>~<email>" belongs to that mobile number and email, approved there ("~pending" at the end: not yet
// approved); anything else is refused, as an expired sign-in is.
const nurseServer = createServer((req, res) => {
  const m = /^Bearer stub-(\d{10})~([^~\s]+)(~pending)?$/.exec(req.headers.authorization ?? '');
  const okay = m && req.url === '/nurse/get-nurse';
  res.writeHead(okay ? 200 : 403, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(okay ? { profile: { fullName: 'Stub Nurse', phoneNumber: m[1], email: m[2] }, status: m[3] ? 'Inactive' : 'Active', isApproved: !m[3] } : { message: 'Invalid session token' }));
});
const stub = (mobile, email, pending = false) => `stub-${mobile}~${email}${pending ? '~pending' : ''}`;
await new Promise((ok) => nurseServer.listen(Number(process.env.NURSE_STUB_PORT || 5196), ok));
nurseServer.unref();
// The care team saves a mobile number (and email) for the nurse in Nurses & experts; she signs in to the nurse app with that
// mobile number, and the app hands that sign-in to /nurse/link. Answers { nurseId, name, token, email, mobile }.
let nurseN = 0;
async function nurseSignIn(id, email = `${id.toLowerCase()}.${tag}@example.net`) {
  nurseN += 1;
  const mobile = `8${tag}${String(nurseN).padStart(3, '0')}`.slice(0, 10);
  const p = (await call('/api/admin/pros', { cookie: ADMIN_COOKIE })).data.pros.find((x) => x.id === id);
  const saved = await call(`/api/admin/pros/${id}`, { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...p, phone: mobile, email } });
  if (saved.status !== 200) throw new Error(`nurse details ${id}: ${JSON.stringify(saved.data)}`);
  const v = await call('/api/app/nurse/link', { method: 'POST', body: { token: stub(mobile, email) } });
  if (!v.data?.nurse) throw new Error(`nurse sign-in ${id}: ${JSON.stringify(v.data)}`);
  return { ...v.data.nurse, email, mobile };
}
const pushToken = (name) => `ExponentPushToken[${name}-${tag}]`;
const pushesTo = async (to) => (await call(`/api/app/test/nurse-alerts?to=${encodeURIComponent(to)}`, { method: 'POST' })).data.sent ?? [];
// Adds a nursing booking with the given shifts to a family (as the care team can), for PIN tests.
async function addShifts(f, id, nurseId, shifts) {
  const { data: { customer: d } } = await call(`/api/app/state?customer=${f.customerId}`, { cookie: ADMIN_COOKIE });
  const dates = shifts.map((s) => s.date);
  d.bookings.push({ id, type: 'nursing', customerId: f.customerId, serviceId: 'newborn-nursing', proId: nurseId, packageId: 'trial-3', optionLabel: '3-Day Trial', sessionsTotal: dates.length, amount: 1,
    start: dates[0], end: dates.at(-1), dates, shiftType: 'day', shiftStart: shifts[0].start, shiftEnd: shifts[0].end, status: 'confirmed', paymentStatus: 'paid', assignmentStatus: 'confirmed', createdAt: '2026-12-01',
    address: { label: 'Home', line1: 'Flat 1', area: 'Whitefield', city: 'Bengaluru' } });
  d.nurseShifts = [...d.nurseShifts, ...shifts.map((s) => ({ nurseId, date: s.date, start: s.start, end: s.end, shiftType: 'day', customerId: f.customerId, bookingId: id }))];
  return call(`/api/admin/customers/${f.customerId}/state`, { method: 'PUT', cookie: ADMIN_COOKIE, body: { db: d } });
}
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
    const multi = await act(A, 'pay', consult('2026-12-04', '11:30', { optionId: 'lac-3' }));
    check('08 Cal.com expert: a payment the app refuses never books on Cal.com', past.status === 409 && /passed/.test(past.data.error) && multi.status === 409 && count('book') === 0,
      `${past.status} ${multi.status} ${JSON.stringify(multi.data).slice(0, 120)} books=${count('book')}`);
    const taken = await act(A, 'pay', consult('2026-12-04', '16:00'));
    const afterTaken = (await call(`/api/app/state?customer=${A.customerId}`, { token: A.token })).data.customer;
    check('    Cal.com says the time is gone: nothing is paid or booked', taken.status === 400 && !afterTaken.sessions.some((s) => s.proId === 'CW-E-002' && s.start === '16:00'), `${taken.status} ${JSON.stringify(taken.data).slice(0, 120)}`);
    const good = await act(A, 'pay', consult('2026-12-04', '10:00', { cal: { uid: 'made-up', date: '2026-12-04', start: '10:00', end: '10:45' } }));
    const s = good.data.customer?.sessions.find((x) => x.bookingId === good.data.result?.booking?.id);
    check('    Paid: booked on Cal.com once, by the server (an app-sent Cal.com booking is ignored)', good.status === 200 && count('book') === 2 && s?.calUid?.startsWith('stub-'),
      `${good.status} books=${count('book')} uid=${s?.calUid} ${JSON.stringify(good.data).slice(0, 120)}`);
    const again = await act(A, 'pay', consult('2026-12-04', '10:00'));
    check('    Paying again for the same time does not book Cal.com a second time', again.status === 409 && /already booked/.test(again.data.error) && count('book') === 2, `${again.status} books=${count('book')}`);
    const late = await act(A, 'reschedule', { sessionId: s.id, date: '2026-12-05', time: '11:30' }, { date: '2026-12-04', time: '09:30' });
    check('    Reschedule inside the 1-hour cutoff: refused before Cal.com is asked', late.status === 409 && /can no longer be rescheduled/.test(late.data.error) && count('reschedule') === 0,
      `${late.status} ${JSON.stringify(late.data).slice(0, 120)} moves=${count('reschedule')}`);
    const moved = await act(A, 'reschedule', { sessionId: s.id, date: '2026-12-05', time: '11:30' });
    const m = moved.data.customer?.sessions.find((x) => x.id === s.id);
    check('    Reschedule allowed: moved on Cal.com, and the app shows the new time', moved.status === 200 && count('reschedule') === 1 && m?.date === '2026-12-05' && m.start === '11:30' && m.calUid !== s.calUid,
      `${moved.status} moves=${count('reschedule')} ${JSON.stringify(m).slice(0, 160)}`);
  }).finally(() => stub.close());
});

await step('Google sign-in in the phone app (#4)', async () => {
  const nonce = `n${tag}0000000000000000`;
  const noRet = await call(`/api/app/google/start?nonce=${nonce}&from=app&test_email=g.${tag}@example.net`, { redirect: 'manual' });
  const web = await call(`/api/app/google/start?nonce=${nonce}&from=app&ret=${encodeURIComponent('https://evil.example/x')}&test_email=g.${tag}@example.net`, { redirect: 'manual' });
  const app = await call(`/api/app/google/start?nonce=${nonce}&from=app&ret=${encodeURIComponent('exp://192.168.1.5:8081/--/auth')}&test_email=g.${tag}@example.net`, { redirect: 'manual' });
  const loc = app.headers.get('location') ?? '';
  const polling = await call(`/api/app/google/result?nonce=${nonce}`);
  check('09 Google (phone app): the answer only goes back into the app\'s own link', noRet.status === 400 && web.status === 400 && app.status === 302 && loc.startsWith('exp://192.168.1.5:8081/--/auth?ticket='), `${noRet.status} ${web.status} ${app.status} ${loc.slice(0, 60)}`);
  check('    The old "ask for the result with the nonce" route is gone', polling.status === 404, polling.status);
  const ticket = decodeURIComponent(loc.split('ticket=')[1] ?? '');
  const wrongNonce = await call('/api/app/google', { method: 'POST', body: { ticket, nonce: 'someone-elses-nonce-000' } });
  const rightNonce = await call('/api/app/google', { method: 'POST', body: { ticket, nonce } });
  check('    The ticket works only with the nonce the app kept', wrongNonce.status === 401 && rightNonce.status === 200, `${wrongNonce.status} ${rightNonce.status}`);
});

await step('email codes (#8)', async () => {
  const email = `codes.${tag}@example.net`;
  await call('/api/app/signup/start', { method: 'POST', body: { name: 'Code Test', mobile: `8${tag}777`.slice(0, 10), email, password: 'testpass1' } });
  const { data: { code } } = await call(`/api/app/test/code?purpose=signup&email=${encodeURIComponent(email)}`);
  const wrong = String((Number(code) + 1) % 1e6).padStart(6, '0');
  const guesses = await Promise.all(Array.from({ length: 25 }, (_, i) => call('/api/app/signup/verify', { method: 'POST', ip: `10.1.0.${i}`, body: { email, code: wrong } })));
  const right = await call('/api/app/signup/verify', { method: 'POST', body: { email, code } });
  check('10 25 guesses at the same moment still use up only 5 tries (the right code is then refused)', guesses.every((g) => g.status === 400) && right.status === 400 && /Too many wrong codes/.test(right.data.error), JSON.stringify(right.data));
  const email2 = `codes2.${tag}@example.net`;
  await call('/api/app/signup/start', { method: 'POST', body: { name: 'Code Twice', mobile: `8${tag}778`.slice(0, 10), email: email2, password: 'testpass1' } });
  const { data: { code: code2 } } = await call(`/api/app/test/code?purpose=signup&email=${encodeURIComponent(email2)}`);
  const twice = await Promise.all([1, 2].map(() => call('/api/app/signup/verify', { method: 'POST', body: { email: email2, code: code2 } })));
  check('    A right code works once, even when sent twice at the same moment', twice.filter((r) => r.status === 200).length === 1, twice.map((r) => r.status).join(' '));
});

await step('limits per visitor (#15)', async () => {
  const ip = `10.2.${tag.slice(-2)}.1`;
  let last;
  for (let i = 0; i < 11; i++) last = await call('/api/app/signup/start', { method: 'POST', ip, body: { name: 'Spam Test', mobile: `7${tag}${String(i).padStart(3, '0')}`.slice(0, 10), email: `spam${i}.${tag}@example.net`, password: 'testpass1' } });
  check('11 At most 10 code emails an hour from one visitor', last.status === 429, last.status);
  const login = A.email;
  for (let i = 0; i < 6; i++) await call('/api/app/signin', { method: 'POST', ip: '10.3.0.66', body: { login, password: 'wrongpass1' } });
  const attacker = await call('/api/app/signin', { method: 'POST', ip: '10.3.0.66', body: { login, password: 'testpass1' } });
  const owner = await call('/api/app/signin', { method: 'POST', ip: '10.3.0.77', body: { login, password: 'testpass1' } });
  check('    Wrong passwords from one place lock that place only, not the family', attacker.status === 429 && owner.status === 200, `${attacker.status} ${owner.status}`);
  const huge = await call('/api/app/signin', { method: 'POST', body: { login: 'x'.repeat(500), password: 'a' } });
  const big = await call('/api/app/signin', { method: 'POST', body: { login: 'y'.repeat(20000), password: 'a' } });
  check('    Very long logins and big sign-in bodies are refused', huge.status === 400 && big.status === 413, `${huge.status} ${big.status}`);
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

await step('visit PIN guessed in parallel (audit 3)', async () => {
  // A day shift today (fixed test clock 2026-12-03 15:52): check-in is open.
  const id = `PIN-${tag}`; const date = '2026-12-03';
  const N6 = await nurseSignIn('CW-N-006');
  // Her phone is saved first, so the notifications for this visit reach it (checked in "nurse app notifications").
  await call('/api/app/nurse/device', { method: 'POST', token: N6.token, body: { pushToken: pushToken('n6') } });
  const saved = await addShifts(C, id, 'CW-N-006', [{ date, start: '09:00', end: '17:00' }]);
  const pin = await pinOf(C, id, date);
  const wrong = Array.from({ length: 40 }, (_, i) => String(i).padStart(4, '0')).filter((x) => x !== pin);
  const answers = await Promise.all(wrong.map((x) => call('/api/app/nurse/check', { method: 'POST', token: N6.token, body: { bookingId: id, date, pin: x } })));
  const tried = answers.filter((a) => a.status === 200).length;
  const right = await call('/api/app/nurse/check', { method: 'POST', token: N6.token, body: { bookingId: id, date, pin } });
  check('22 40 PINs sent at once: only 5 are tried, the rest wait', saved.status === 200 && !!pin && tried === 5 && answers.filter((a) => a.status === 429).length === wrong.length - 5, `${saved.status} ${pin} tried=${tried}`);
  check('    Even the right PIN waits until the lock ends', right.status === 429, right.status);
});

await step('nurse app: sign-in, visits and check-in / check-out', async () => {
  // Fixed test clock 2026-12-03 15:52. Today 16:00-23:00: check-in opened 15:30, check-out opens 22:30.
  // Tomorrow 09:00-17:00: check-in opens tomorrow 08:30.
  const id = `NV-${tag}`; const today = '2026-12-03'; const tomorrow = '2026-12-04';
  const saved = await addShifts(C, id, 'CW-N-005', [{ date: today, start: '16:00', end: '23:00' }, { date: tomorrow, start: '09:00', end: '17:00' }]);
  const N5 = await nurseSignIn('CW-N-005');
  const N4 = await nurseSignIn('CW-N-004');
  const oldRoute = await call('/api/app/nurse/start', { method: 'POST', body: { email: N5.email } });
  const familyRoute = await call(`/api/app/nurse/me?customer=${C.customerId}`, { token: C.token });
  check('29 Nurse signs in through the nurse app; the older nurse sign-ins (email code, family account) are gone', saved.status === 200 && !!N5.token && N5.nurseId === 'CW-N-005'
    && oldRoute.status === 404 && familyRoute.status === 404, `${saved.status} ${oldRoute.status} ${familyRoute.status}`);

  const noToken = await call('/api/app/nurse/visits');
  const familyToken = await call('/api/app/nurse/visits', { token: C.token });
  const nurseAsFamily = await call(`/api/app/state?customer=${C.customerId}`, { token: N5.token });
  check('    Nurse screens need a nurse sign-in; a nurse cannot open a family account', noToken.status === 401 && familyToken.status === 401 && nurseAsFamily.status === 401,
    `${noToken.status} ${familyToken.status} ${nurseAsFamily.status}`);

  const list = (await call('/api/app/nurse/visits', { token: N5.token })).data;
  const v1 = list.visits?.find((v) => v.bookingId === id && v.date === today);
  const v2 = list.visits?.find((v) => v.bookingId === id && v.date === tomorrow);
  const other = (await call('/api/app/nurse/visits', { token: N4.token })).data;
  check('30 Nurse sees her visits with family, address and phone; another nurse does not', v1?.family === 'Gamma Family' && /Whitefield/.test(v1?.address) && !!v1?.familyPhone
    && !other.visits?.some((v) => v.bookingId === id), JSON.stringify(v1));
  check('    Check-in is open from 30 minutes before the start; tomorrow\'s is not yet', v1?.step === 'check-in' && v1.open === true && v2?.step === 'check-in' && v2.open === false && v2.opensAt === '08:30',
    JSON.stringify([v1, v2]));

  const pinIn = await pinOf(C, id, today);
  const byOther = await call('/api/app/nurse/check', { method: 'POST', token: N4.token, body: { bookingId: id, date: today, pin: pinIn } });
  const early = await call('/api/app/nurse/check', { method: 'POST', token: N5.token, body: { bookingId: id, date: tomorrow, pin: await pinOf(C, id, tomorrow) } });
  const checkIn = await call('/api/app/nurse/check', { method: 'POST', token: N5.token, body: { bookingId: id, date: today, step: 'check-in', pin: pinIn } });
  check('31 Only her own visit, only once open; the family\'s PIN checks her in', byOther.status === 403 && early.status === 409 && /opens at 8:30 AM/.test(early.data.error) && checkIn.data.ok === true,
    `${byOther.status} ${early.status} ${JSON.stringify(early.data)} ${JSON.stringify(checkIn.data)}`);

  const after = (await call('/api/app/nurse/visits', { token: N5.token })).data.visits.find((v) => v.bookingId === id && v.date === today);
  const pinOut = await pinOf(C, id, today);
  const out = await call('/api/app/nurse/check', { method: 'POST', token: N5.token, body: { bookingId: id, date: today, step: 'check-out', pin: pinOut } });
  check('    Then check-out waits until 30 minutes before the end, with a new PIN', after?.step === 'check-out' && after.open === false && after.opensAt === '22:30' && pinOut !== pinIn
    && out.status === 409 && /opens at 10:30 PM/.test(out.data.error), `${JSON.stringify(after)} ${out.status} ${JSON.stringify(out.data)}`);
  const done = (await call(`/api/app/state?customer=${C.customerId}`, { token: C.token })).data.shared.visitsDone;
  check('    Checked in but not out: the family\'s schedule does not show the visit as completed', Array.isArray(done) && !done.some((v) => v.bookingId === id && v.date === today), JSON.stringify(done));
  const month = await call(`/api/app/nurse/month?month=${today.slice(0, 7)}`, { token: N5.token });
  const mv = month.data.visits?.find((v) => v.bookingId === id && v.date === today);
  const otherNurse = await call(`/api/app/nurse/month?month=${today.slice(0, 7)}`, { token: N4.token });
  const noSignIn = await call(`/api/app/nurse/month?month=${today.slice(0, 7)}`);
  const badMonth = await call('/api/app/nurse/month?month=2026-13', { token: N5.token });
  check('    Her month (Schedule, Attendance): the visit with its check-in time; not in another nurse\'s month; sign-in needed',
    month.status === 200 && /^\d\d:\d\d$/.test(mv?.checkedInAt ?? '') && mv.checkedOutAt === null && Array.isArray(month.data.leaves)
    && !otherNurse.data.visits?.some((v) => v.bookingId === id && v.date === today) && noSignIn.status === 401 && badMonth.status === 400,
    `${month.status} ${JSON.stringify(mv)} ${otherNurse.status} ${noSignIn.status} ${badMonth.status}`);

  // The family asked on WhatsApp to move their days: the CRM moves them; today's (checked in) stays.
  const noAdmin = await call(`/api/admin/bookings/${id}/move-days`, { method: 'POST', body: { from: today, start: '2026-12-22' } });
  const moved = await call(`/api/admin/bookings/${id}/move-days`, { method: 'POST', cookie: ADMIN_COOKIE, body: { from: today, start: '2026-12-22' } });
  const after2 = (await call(`/api/app/nurse/month?month=2026-12`, { token: N5.token })).data.visits.filter((v) => v.bookingId === id).map((v) => v.date);
  const fam = (await call(`/api/app/state?customer=${C.customerId}`, { token: C.token })).data.customer;
  const fb = fam.bookings.find((b) => b.id === id);
  check('    The CRM moves a family\'s days: the nurse\'s month and the family\'s booking follow; the checked-in day stays; CRM sign-in needed',
    noAdmin.status === 401 && moved.status === 200 && JSON.stringify(moved.data.moves) === JSON.stringify([{ from: tomorrow, to: '2026-12-22' }])
    && JSON.stringify(after2) === JSON.stringify([today, '2026-12-22']) && fb.end === '2026-12-22' && fam.notifications[0].title === 'Care dates changed',
    `${noAdmin.status} ${moved.status} ${JSON.stringify(moved.data)} ${JSON.stringify(after2)} ${fb?.end}`);

  await nurseSignIn('CW-N-005', `changed.${tag}@example.net`);
  const old = await call('/api/app/nurse/visits', { token: N5.token });
  check('32 Changing a nurse\'s email ends her older sign-ins', old.status === 401, old.status);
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

await step('nurse app sign-in through its own server', async () => {
  const p = await proNow('CW-N-003');
  const mobile = `7${tag}001`.slice(0, 10);
  const email = `n3.${tag}@example.net`;
  await call('/api/admin/pros/CW-N-003', { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...p, phone: mobile, email } });
  const link = (token) => call('/api/app/nurse/link', { method: 'POST', body: { token } });
  // Not yet approved on the nurse app's server: no Cradlewell sign-in, and an earlier one stops working.
  const pending = await link(stub(mobile, email, true));
  const good = await link(stub(mobile, email.toUpperCase()));
  const refused = await link('expired-or-made-up');
  const notNurse = await link(stub('7000000099', email));
  const otherEmail = await link(stub(mobile, `someone.${tag}@example.net`));
  const empty = await link('');
  const visits = good.data.nurse ? await call('/api/app/nurse/visits', { token: good.data.nurse.token }) : { status: 0 };
  check('33 The nurse app sign-in (checked by its own server) gives the nurse with that mobile number and email her visits', good.data.nurse?.nurseId === 'CW-N-003' && visits.status === 200,
    `${good.status} ${JSON.stringify(good.data).slice(0, 120)} ${visits.status}`);
  check('    Waiting for approval on the nurse app server: no sign-in (403)', pending.status === 403 && !pending.data.nurse && /waiting for approval/.test(pending.data.error),
    `${pending.status} ${JSON.stringify(pending.data)}`);
  check('    A sign-in its server refuses, another mobile number or email, or no sign-in at all get nothing', refused.status === 401 && notNurse.status === 404 && otherEmail.status === 404
    && empty.status === 400 && !refused.data.nurse && !notNurse.data.nurse && !otherEmail.data.nurse, `${refused.status} ${notNurse.status} ${otherEmail.status} ${empty.status}`);
  // Approval taken back on the nurse app's server: her next sign-in is refused and her Cradlewell sign-in ends.
  await link(stub(mobile, email, true));
  const afterRevoke = await call('/api/app/nurse/visits', { token: good.data.nurse?.token });
  const again = await link(stub(mobile, email));
  const board = await call('/api/admin/nurse-app', { cookie: ADMIN_COOKIE });
  const row = board.data.nurses?.find((n) => n.id === 'CW-N-003');
  check('    Approval taken back: her sign-in stops at once; the dashboard shows each nurse and sign-ins that matched no one',
    afterRevoke.status === 401 && again.status === 200 && row?.state === 'approved'
    && board.data.unmatched?.some((u) => u.email === `someone.${tag}@example.net` && u.phone === mobile),
    `${afterRevoke.status} ${again.status} ${JSON.stringify(row)} ${JSON.stringify(board.data.unmatched?.slice(0, 2))}`);
  const noAdmin = await call('/api/admin/nurse-app');
  check('    The nurse app dashboard needs the admin sign-in', noAdmin.status === 401, `${noAdmin.status}`);
  // A changed mobile number in the dashboard ends her sign-in.
  await call('/api/admin/pros/CW-N-003', { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...p, key: (await proNow('CW-N-003')).key, phone: '9845012997', email: `n3.${tag}@example.net` } });
  const oldToken = await call('/api/app/nurse/visits', { token: good.data.nurse?.token });
  const oldMobile = await link(stub(mobile, email));
  check('    A changed mobile number ends her old sign-in, and the old number no longer signs in', oldToken.status === 401 && oldMobile.status === 404, `${oldToken.status} ${oldMobile.status}`);
  const stale = await call('/api/admin/pros/CW-N-003', { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...p, about: 'From an old copy of the form' } });
  check('    Dashboard: a save from an older copy of a profile is refused, not written over the newer one', stale.status === 409 && /changed by someone else/.test(stale.data.error)
    && (await proNow('CW-N-003')).phone === '9845012997', `${stale.status} ${JSON.stringify(stale.data)}`);
  // Two nurses cannot share an email or a mobile number (one of them could never sign in).
  const n4 = await proNow('CW-N-004');
  const dupEmail = await call('/api/admin/pros/CW-N-004', { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...n4, phone: n4.phone || '9845012996', email: `N3.${tag}@EXAMPLE.NET` } });
  const dupPhone = await call('/api/admin/pros/CW-N-004', { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...n4, phone: '+91 98450 12997', email: n4.email || `n4.${tag}@example.net` } });
  check('40 Dashboard: a second nurse with the same email or mobile number is refused', dupEmail.status === 409 && /already uses this email/.test(dupEmail.data.error)
    && dupPhone.status === 409 && /already uses this mobile/.test(dupPhone.data.error), `${dupEmail.status} ${JSON.stringify(dupEmail.data)} ${dupPhone.status} ${JSON.stringify(dupPhone.data)}`);
  await call('/api/admin/pros/CW-N-003', { method: 'PUT', cookie: ADMIN_COOKIE, body: { ...p, key: (await proNow('CW-N-003')).key, phone: p.phone || '9845012998', email: p.email || `n3.${tag}@example.net` } });
});

await step('nurse app notifications: new visits and check-in reminders, each sent once', async () => {
  // CW-N-006's phone was saved before her visit today (09:00-17:00, not checked in: the PIN test locked it). Clock 15:52.
  const to = pushToken('n6');
  const first = await pushesTo(to);
  const today = first.filter((m) => m.data.bookingId === `PIN-${tag}`);
  check('34 Her phone is told about the new visit, and reminded to check in (from 30 minutes before the start)', today.some((m) => m.data.kind === 'new' && /Gamma Family/.test(m.body))
    && today.some((m) => m.data.kind === 'check-in' && /check-in PIN/.test(m.body)), JSON.stringify(first).slice(0, 300));
  const N6 = await nurseSignIn('CW-N-006');
  const later = await addShifts(C, `NEW-${tag}`, 'CW-N-006', [{ date: '2027-01-14', start: '09:00', end: '17:00' }, { date: '2027-01-15', start: '09:00', end: '17:00' }]);
  const second = await pushesTo(to);
  const third = await pushesTo(to);
  const added = second.filter((m) => m.data.bookingId === `NEW-${tag}`);
  check('    A booking of several visits is one message; nothing is sent twice', later.status === 200 && added.length === 1 && /2 new visits/.test(added[0].title)
    && second.length === first.length + 1 && third.length === second.length, `${later.status} ${JSON.stringify(added)} ${first.length} ${second.length} ${third.length}`);
  const bad = await call('/api/app/nurse/device', { method: 'POST', token: N6.token, body: { pushToken: 'not-a-token' } });
  const noSignIn = await call('/api/app/nurse/device', { method: 'POST', body: { pushToken: pushToken('x') } });
  check('    Saving a phone needs a nurse sign-in and an Expo push token', bad.status === 400 && noSignIn.status === 401, `${bad.status} ${noSignIn.status}`);
});

await step('expert booking: sessions checked on the server (audit 4)', () => withCalLink('', async () => {
  const draft = (x) => ({ draft: { kind: 'consult', serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-single', date: '2026-12-21', time: '10:00', ...x }, method: 'UPI' });
  const three = await act(B, 'pay', draft({ sessions: [{ date: '2026-12-21', start: '10:00' }, { date: '2026-12-22', start: '10:00' }, { date: '2026-12-23', start: '10:00' }] }));
  const notOffered = await act(B, 'pay', draft({ proId: 'CW-E-003' }));
  const twice = await act(B, 'pay', draft({ optionId: 'lac-3', sessions: [{ date: '2026-12-21', start: '10:00' }, { date: '2026-12-21', start: '10:00' }, { date: '2026-12-28', start: '10:00' }] }));
  check('23 Three sessions for a one-session price are refused', three.status === 409 && /Not every session/.test(three.data.error), JSON.stringify(three.data));
  check('    An expert who does not offer the service is refused', notOffered.status === 409 && /does not offer/.test(notOffered.data.error), JSON.stringify(notOffered.data));
  check('    Two sessions at the same time are refused', twice.status === 409, JSON.stringify(twice.data));
}));

await step('password reset ends older sign-ins (audit 6)', async () => {
  const D = await newFamily('Delta Family');
  await call('/api/app/password/start', { method: 'POST', body: { email: D.email } });
  const { data: { code } } = await call(`/api/app/test/code?purpose=reset&email=${encodeURIComponent(D.email)}`);
  const v = await call('/api/app/password/verify', { method: 'POST', body: { email: D.email, code } });
  const r = await call('/api/app/password/reset', { method: 'POST', body: { resetToken: v.data.resetToken, password: 'newpass22' } });
  const oldT = await call(`/api/app/state?customer=${D.customerId}`, { token: D.token });
  const newT = await call(`/api/app/state?customer=${D.customerId}`, { token: r.data.token });
  check('24 After a password reset the old token is refused, the new one works', oldT.status === 401 && newT.status === 200, `${oldT.status} ${newT.status}`);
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
  const mobile = `8${tag}777`.slice(0, 10);
  const emails = [`one.${tag}@example.net`, `two.${tag}@example.net`];
  for (const email of emails) await call('/api/app/signup/start', { method: 'POST', body: { name: 'Same Mobile', mobile, email, password: 'testpass1' } });
  const codes = await Promise.all(emails.map((e) => call(`/api/app/test/code?purpose=signup&email=${encodeURIComponent(e)}`).then((r) => r.data.code)));
  const made = await Promise.all(emails.map((email, i) => call('/api/app/signup/verify', { method: 'POST', body: { email, code: codes[i] } })));
  check('26 Two sign-ups with the same mobile at the same moment: only one account', made.map((m) => m.status).sort().join(' ') === '200 409', made.map((m) => `${m.status} ${m.data.error ?? ''}`).join(' | '));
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
  for (const m of made) if (m.data.id) await call(`/api/admin/pros/${m.data.id}`, { method: 'DELETE', cookie: ADMIN_COOKIE });
});

const ok = results.filter((r) => r.startsWith('PASS')).length;
console.log(results.join('\n'));
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
