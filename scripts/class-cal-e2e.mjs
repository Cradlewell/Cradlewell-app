// Group yoga classes with a teacher on Cal.com, against a TEST server that talks to a stand-in for Cal.com this
// script runs on port 5197 (never the real Cal.com):
//   CRADLEWELL_CAL_TEST_URL=http://localhost:5197/v2 CRADLEWELL_FIXED_CLOCK=1 CRADLEWELL_MAIL_TEST=1 MYSQL_DATABASE=cradlewell_test3 PORT=5198 node server.mjs
//   BASE=http://localhost:5198 node scripts/class-cal-e2e.mjs
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const BASE = (process.env.BASE || 'http://localhost:5198').replace(/\/$/, '');
if (/:5173\b/.test(BASE)) { console.error('Run this against a test server, not the live one.'); process.exit(1); }
const results = [];
const check = (name, cond, extra = '') => results.push((cond ? 'PASS  ' : 'FAIL  ') + name + (cond ? '' : `   [${extra}]`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- the stand-in for Cal.com: a seated yoga event ---
// Free times (India time): Monday to Friday 08:00 and 18:30 (prenatal yoga), Tue/Fri 07:00 (postnatal yoga), except
// Tue 22 Dec at 18:30 (full).
const FULL = '2026-12-22T18:30';
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const utc = (date, time) => new Date(`${date}T${time}:00+05:30`).toISOString();
const ist = (iso) => new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 16);
let mode = 'seats'; let failOn = 0; let made = 0; let delay = 0; const cancels = []; const seatsOf = new Map();
// The teacher's own Cal.com API keys (test values): whose account each one is. auths: the key each slots lookup carried.
const KEYS = { cal_live_nehatest12345: 'neha-test', cal_live_othertest1234: 'someone-else' };
const auths = [];
const calStub = createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const j = body ? JSON.parse(body) : {};
  const out = (code, x) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(x)); };
  const u = new URL(req.url, 'http://x');
  const auth = req.headers.authorization ?? null;
  if (req.method === 'GET' && u.pathname === '/v2/me') {
    const who = KEYS[String(auth).replace(/^Bearer /, '')];
    return who ? out(200, { status: 'success', data: { id: 1, username: who } }) : out(401, { status: 'error', error: { message: 'Invalid API key' } });
  }
  if (req.method === 'GET' && u.pathname === '/v2/slots') {
    auths.push(auth);
    const data = {};
    for (let d = u.searchParams.get('start'); d <= u.searchParams.get('end'); d = addDays(d, 1)) {
      const day = new Date(`${d}T00:00:00Z`).getUTCDay();
      const times = [...(day === 2 || day === 5 ? ['07:00'] : []), ...(day >= 1 && day <= 5 ? ['08:00', '18:30'] : [])];
      const list = times.filter((t) => `${d}T${t}` !== FULL).map((t) => ({ start: utc(d, t) }));
      if (list.length) data[d] = list;
    }
    return out(200, { status: 'success', data });
  }
  if (req.method === 'POST' && u.pathname === '/v2/bookings') {
    made += 1;
    if (delay) await sleep(delay); // a slow Cal.com
    if (failOn && made === failOn) return out(500, { status: 'error', error: { message: 'stand-in failure' } });
    const at = ist(j.start); const uid = `class-${at}`;
    const seatUid = `seat-${made}`;
    seatsOf.set(seatUid, uid);
    const end = new Date(Date.parse(j.start) + 3600e3).toISOString();
    return out(200, { status: 'success', data: { uid, start: j.start, end, status: 'accepted', location: 'https://meet.google.com/yog-acla-ss1', ...(mode === 'seats' && { seatUid }) } });
  }
  let m;
  if (req.method === 'POST' && (m = /^\/v2\/bookings\/([^/]+)\/cancel$/.exec(u.pathname))) { cancels.push({ uid: decodeURIComponent(m[1]), seatUid: j.seatUid ?? null, auth }); return out(200, { status: 'success', data: {} }); }
  out(404, { status: 'error', error: { message: 'not found' } });
});
await new Promise((r) => calStub.listen(5197, r));

// --- the app's side ---
const ENV = readFileSync('.env.local', 'utf8');
const ADMIN = { email: process.env.ADMIN_EMAIL || ENV.match(/^ADMIN_EMAIL=(.*)$/m)?.[1], password: process.env.ADMIN_PASSWORD || ENV.match(/^ADMIN_PASSWORD="?(.*?)"?\s*$/m)?.[1] };
async function call(path, { method = 'GET', body, token } = {}) {
  const r = await fetch(`${BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const tag = Date.now().toString().slice(-6);
let mob = 0;
async function family(name) {
  const mobile = `7${tag}${String(++mob).padStart(3, '0')}`;
  await call('/api/app/otp/start', { method: 'POST', body: { mobile } });
  const { data: { code } } = await call(`/api/app/test/code?mobile=${mobile}`);
  const { data: { signupToken } } = await call('/api/app/otp/verify', { method: 'POST', body: { mobile, code } });
  return (await call('/api/app/otp/signup', { method: 'POST', body: { signupToken, name, email: `${name.split(' ')[0].toLowerCase()}.${tag}@example.net` } })).data;
}
const CLOCK = { date: '2026-12-15', time: '10:00' };
const act = (f, action, args) => call('/api/app/act', { method: 'POST', token: f.token, body: { customer: f.customerId, action, args, clock: CLOCK } });
const yoga = (x = {}) => ({ kind: 'consult', serviceId: 'prenatal-yoga', proId: 'CW-E-004', optionId: 'pyoga-8', date: '2026-12-17', time: '18:30', sessions: [], ...x });
const stateOf = (f) => call(`/api/app/state?customer=${f.customerId}`, { token: f.token }).then((r) => r.data.customer);
// The sessions as stored on the server: the app itself gets no Cal.com IDs (calUid is just 'cal' there, no calSeatUid).
const classesOf = async (f, bookingId) => (await call(`/api/app/test/sessions?customer=${f.customerId}`)).data.filter((s) => s.bookingId === bookingId);

const login = await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) });
const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
const admin = (path, init = {}) => fetch(`${BASE}${path}`, { ...init, headers: { 'Content-Type': 'application/json', cookie } }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => ({})) }));
const proNow = async () => (await admin('/api/admin/pros')).data.pros.find((x) => x.id === 'CW-E-004');
const pro = await proNow();
const putCal = async (calUrl, extra = {}) => admin('/api/admin/pros/CW-E-004', { method: 'PUT', body: JSON.stringify({ ...pro, key: (await proNow()).key,
  phone: pro.phone || '9845012349', email: pro.email || 'neha@example.net', workDays: pro.schedule.workDays, slots: pro.schedule.slots, calUrl, ...extra }) });

try {
  const set = await putCal('https://cal.com/neha-test/yoga');
  // The class times, as the dashboard sets them (prenatal yoga with a second, evening time).
  const svc = (await admin('/api/admin/services')).data;
  const named = (id) => { const s = (svc.services ?? svc).find((x) => x.id === id); return { name: s.name, short: s.short, about: s.about }; };
  const pre = await admin('/api/admin/services/prenatal-yoga', { method: 'PUT', body: JSON.stringify({ ...named('prenatal-yoga'), group: { days: [1, 3], start: '08:00', start2: '18:30', minutes: 60 } }) });
  const post = await admin('/api/admin/services/postnatal-yoga', { method: 'PUT', body: JSON.stringify({ ...named('postnatal-yoga'), group: { days: [2, 5], start: '07:00', start2: '', minutes: 60 } }) });
  const bad = await admin('/api/admin/services/prenatal-yoga', { method: 'PUT', body: JSON.stringify({ ...named('prenatal-yoga'), group: { days: [1, 3], start: '08:00', start2: '08:30', minutes: 60 } }) });
  check('01 The yoga teacher gets a Cal.com link; the dashboard saves both prenatal times and refuses overlapping ones', set.status === 200 && pre.status === 200 && post.status === 200 && bad.status === 400,
    `${set.status} ${pre.status} ${JSON.stringify(pre.data).slice(0, 120)} ${post.status} ${bad.status}`);
  await sleep(1500); // the server picks up the new class times
  const A = await family('Asha Yoga'); const B = await family('Bina Yoga');

  // 8 evening prenatal classes from Thu 17 Dec: Tuesdays and Thursdays at 6:30 PM, skipping Tue 22 (full on Cal.com).
  const a = await act(A, 'pay', { draft: yoga({ payKey: `K-a-${tag}` }), method: 'UPI' });
  const ca = a.status === 200 ? await classesOf(A, a.data.result.booking.id) : [];
  const want = ['2026-12-17', '2026-12-24', '2026-12-29', '2026-12-31', '2027-01-05', '2027-01-07', '2027-01-12', '2027-01-14'];
  const seen = (await stateOf(A)).sessions.filter((s) => s.bookingId === a.data.result?.booking?.id);
  check('    The family\'s app sees the classes are on Cal.com, but not their Cal.com IDs', seen.length === 8 && seen.every((s) => s.calUid === 'cal' && !('calSeatUid' in s)), JSON.stringify(seen[0] ?? {}).slice(0, 160));
  check('02 Booked: 8 classes at 6:30 PM on Tuesdays and Thursdays, a full day skipped', a.status === 200 && ca.map((s) => s.date).join() === want.join() && ca.every((s) => s.start === '18:30' && s.end === '19:30'),
    `${a.status} ${a.data.error ?? ''} ${ca.map((s) => `${s.date} ${s.start}`)}`);
  check('    Each class has the family\'s own Cal.com seat and the class\'s Meet link', ca.length === 8 && ca.every((s) => s.calUid === `class-${s.date}T18:30` && /^seat-\d+$/.test(s.calSeatUid) && s.meetUrl === 'https://meet.google.com/yog-acla-ss1'),
    JSON.stringify(ca[0]));

  // Another family joins the same classes (seats).
  const b = await act(B, 'pay', { draft: yoga({ payKey: `K-b-${tag}` }), method: 'UPI' });
  const cb = b.status === 200 ? await classesOf(B, b.data.result.booking.id) : [];
  check('03 A second family joins the same classes, each with her own seat', b.status === 200 && cb.length === 8 && cb.every((s, i) => s.calUid === ca[i].calUid && s.calSeatUid !== ca[i].calSeatUid),
    `${b.status} ${b.data.error ?? ''}`);

  // Cal.com fails half way: nothing is saved, and only the seats already taken are cancelled (by their seat).
  const C = await family('Chitra Yoga');
  failOn = made + 4; const c0 = cancels.length;
  const c = await act(C, 'pay', { draft: yoga({ payKey: `K-c-${tag}`, time: '08:00', date: '2026-12-22' }), method: 'UPI' });
  failOn = 0; await sleep(300);
  const undone = cancels.slice(c0);
  check('04 Cal.com fails on the 4th class: not booked, and the 3 seats taken are cancelled one by one (never the whole class)', c.status >= 400 && (await stateOf(C)).bookings.length === 0
    && undone.length === 3 && undone.every((x) => /^seat-\d+$/.test(x.seatUid ?? '')), `${c.status} ${c.data.error} ${JSON.stringify(undone)}`);

  // A Cal.com event without seats: the first family would take the whole class, so it is refused and undone.
  mode = 'noseats'; const d0 = cancels.length;
  const d = await act(C, 'pay', { draft: yoga({ payKey: `K-d-${tag}`, time: '08:00', date: '2026-12-22' }), method: 'UPI' });
  mode = 'seats'; await sleep(300);
  check('05 A Cal.com event without seats is refused, and that booking is cancelled', d.status === 409 && /no seats/.test(d.data.error) && (await stateOf(C)).bookings.length === 0 && cancels.length - d0 === 1,
    `${d.status} ${d.data.error} cancels=${cancels.length - d0}`);

  // A pregnancy package: the family picks the first prenatal yoga class and its time; seats on Cal.com too.
  const pk = await act(C, 'pay', { draft: { kind: 'package', packageId: 'preg-m5', stage: { type: 'pregnancy', month: 5 }, picks: { 'prenatal-yoga': 8 }, payKey: `K-p-${tag}` }, method: 'UPI' });
  const bid = pk.data.result?.booking?.id;
  const sch = bid && await act(C, 'scheduleYoga', { bookingId: bid, serviceId: 'prenatal-yoga', date: '2026-12-22', start: '08:00' });
  const cp = bid ? (await classesOf(C, bid)).filter((s) => s.serviceId === 'prenatal-yoga') : [];
  check('06 Package classes from Tue 22 at 8 AM: 8 classes, all 8 AM on Tuesdays and Thursdays, each with a seat', pk.status === 200 && sch?.status === 200 && cp.length === 8
    && cp.every((s) => s.start === '08:00' && [2, 4].includes(new Date(`${s.date}T00:00:00Z`).getUTCDay()) && /^seat-/.test(s.calSeatUid)), `${pk.status} ${pk.data.error ?? ''} ${sch?.status} ${sch?.data?.error ?? ''} ${cp.length}`);

  // The package's one-to-one nutrition session, with an expert on Cal.com: booked there, with its Meet link. A time that
  // clashes with her own 8 AM yoga class is refused before Cal.com is asked.
  const nut = (await admin('/api/admin/pros')).data.pros.find((x) => x.id === 'CW-E-006');
  const putNut = async (calUrl) => admin('/api/admin/pros/CW-E-006', { method: 'PUT', body: JSON.stringify({ ...nut, key: (await admin('/api/admin/pros')).data.pros.find((x) => x.id === 'CW-E-006').key,
    phone: nut.phone || '9845012350', email: nut.email || 'anjali@example.net', workDays: nut.schedule.workDays, slots: nut.schedule.slots, calUrl }) });
  try {
    await putNut('https://cal.com/anjali-test/nutrition');
    const m0 = made;
    const clash = await act(C, 'scheduleSession', { bookingId: bid, serviceId: 'nutrition', proId: 'CW-E-006', date: '2026-12-24', start: '08:00' });
    const ok = await act(C, 'scheduleSession', { bookingId: bid, serviceId: 'nutrition', proId: 'CW-E-006', date: '2026-12-24', start: '18:30' });
    const ns = (await classesOf(C, bid)).find((s) => s.serviceId === 'nutrition');
    check('10 Package session with a Cal.com expert: a clash with her yoga class is refused (Cal.com not asked); a free time is booked on Cal.com with its Meet link',
      clash.status === 409 && /another session/.test(clash.data.error) && ok.status === 200 && made === m0 + 1 && ns?.calUid === 'class-2026-12-24T18:30' && ns.meetUrl === 'https://meet.google.com/yog-acla-ss1',
      `${clash.status} ${clash.data.error} | ${ok.status} ${ok.data.error ?? ''} | cal=${made - m0} ${JSON.stringify(ns ?? {}).slice(0, 160)}`);
    const sl = await admin(`/api/admin/packages/${bid}/slots?proId=CW-E-006&serviceId=nutrition&date=2026-12-31`);
    check('    The dashboard shows that expert\'s Cal.com times; one clashing with the family\'s class is greyed out',
      sl.status === 200 && sl.data.slots.map((x) => `${x.time}:${x.available}`).join() === '08:00:false,18:30:true', JSON.stringify(sl.data).slice(0, 200));
  } finally { await putNut(nut.calUrl ?? ''); }

  // The care team schedules the package's mental health session in the dashboard, with an expert on Cal.com.
  const mh = (await admin('/api/admin/pros')).data.pros.find((x) => x.id === 'CW-E-003');
  const putMh = async (calUrl) => admin('/api/admin/pros/CW-E-003', { method: 'PUT', body: JSON.stringify({ ...mh, key: (await admin('/api/admin/pros')).data.pros.find((x) => x.id === 'CW-E-003').key,
    phone: mh.phone || '9845012351', email: mh.email || 'mh@example.net', workDays: mh.schedule.workDays, slots: mh.schedule.slots, calUrl }) });
  try {
    await putMh('https://cal.com/mh-test/session');
    const m1 = made; const k1 = cancels.length;
    const bad = await admin(`/api/admin/packages/${bid}/sessions`, { method: 'POST', body: JSON.stringify({ serviceId: 'mental-wellness', proId: 'CW-E-003', date: '2026-12-29', start: '08:00' }) });
    const good = await admin(`/api/admin/packages/${bid}/sessions`, { method: 'POST', body: JSON.stringify({ serviceId: 'mental-wellness', proId: 'CW-E-003', date: '2026-12-29', start: '18:30' }) });
    const ms = (await classesOf(C, bid)).find((s) => s.serviceId === 'mental-wellness');
    check('11 Dashboard: a package session with a Cal.com expert is booked there (a clashing time refused first, nothing left on Cal.com)',
      bad.status >= 400 && good.status === 200 && made === m1 + 1 && cancels.length === k1 && ms?.calUid === 'class-2026-12-29T18:30',
      `${bad.status} ${bad.data.error} | ${good.status} ${good.data.error ?? ''} | cal=${made - m1} cancels=${cancels.length - k1} ${ms?.calUid}`);
  } finally { await putMh(mh.calUrl ?? ''); }

  // A slow Cal.com (0.4 s a class): an 8-class booking takes over 3 s, but a nurse booking at the same moment does not
  // wait for it. The booking numbers still never repeat.
  const D = await family('Divya Yoga'); const E = await family('Esha Nurse');
  const nurseStart = addDays('2027-02-02', 7 * (Number(tag) % 50)); // a Tuesday that changes each run, so earlier runs never took the nurses
  await call('/api/app/state', { method: 'PUT', token: E.token, body: { db: { ...(await stateOf(E)), addresses: [{ id: 'A-1', label: 'Home', line1: 'Flat 1', area: 'Whitefield', city: 'Bengaluru', pincode: '560066' }] }, baseVersion: (await stateOf(E)).version } });
  delay = 400;
  const tY = Date.now();
  const slow = act(D, 'pay', { draft: yoga({ payKey: `K-slow-${tag}`, time: '08:00', date: '2026-12-22' }), method: 'UPI' }).then((r) => ({ r, ms: Date.now() - tY }));
  await sleep(600); // the class booking is now waiting on Cal.com
  let quick = null;
  for (const nurseId of ['CW-N-008', 'CW-N-007', 'CW-N-005', 'CW-N-003', 'CW-N-002']) {
    const t0 = Date.now();
    const r = await act(E, 'pay', { draft: { kind: 'nursing', nurseId, payKey: `K-n-${nurseId}-${tag}`, nursing: { packageId: 'trial-3', shiftType: 'day', shiftId: 'd-0900', start: nurseStart, end: addDays(nurseStart, 2), addressId: 'A-1' } }, method: 'UPI' });
    if (r.status === 200) { quick = { r, ms: Date.now() - t0 }; break; }
  }
  const y = await slow; delay = 0;
  const num = (r) => Number(r.data.result.booking.id.split('-').at(-1));
  check('08 Slow Cal.com: an 8-class booking does not hold up a nurse booking made meanwhile, and their numbers differ by one',
    y.r.status === 200 && y.ms > 3000 && quick?.ms < 1500 && Math.abs(num(y.r) - num(quick.r)) === 1,
    `yoga ${y.r.status} ${y.ms}ms ${y.r.data.error ?? y.r.data.result?.booking?.id} | nurse ${quick?.r.status} ${quick?.ms}ms ${quick?.r.data.result?.booking?.id}`);

  // Swapping yoga classes in a nurse + expert package: her seats on Cal.com are cancelled, nothing else.
  const F = await family('Farah Swap');
  const st = await stateOf(F);
  const seatSessions = ['2026-12-18', '2026-12-22', '2026-12-25', '2026-12-29'].map((date, i) => ({ id: `CW-S-SW-${tag}-${i + 1}`, bookingId: `CW-B-SWAP-${tag}`, customerId: F.customerId, proId: 'CW-E-004',
    serviceId: 'postnatal-yoga', title: 'Postnatal Yoga Class', group: true, date, start: '07:00', end: '08:00', mode: 'online', status: 'confirmed', calUid: `class-${date}T07:00`, calSeatUid: `seat-sw-${i + 1}`, meetUrl: 'https://meet.google.com/x', seq: i + 1, of: 4 }));
  const plan = { id: `CW-B-SWAP-${tag}`, type: 'nursing', customerId: F.customerId, serviceId: 'newborn-nursing', proId: 'CW-N-001', packageId: 'care-15-expert', status: 'confirmed', createdAt: '2026-12-15', start: '2026-12-16', end: '2027-01-02', dates: [], shiftType: 'day' };
  const put = await admin(`/api/admin/customers/${F.customerId}/state`, { method: 'PUT', body: JSON.stringify({ db: { ...st, bookings: [plan], sessions: seatSessions } }) });
  const s0 = cancels.length;
  const sw = await act(F, 'swapYoga', { bookingId: `CW-B-SWAP-${tag}`, optionId: 'breastfeeding' });
  await sleep(300);
  const sc = cancels.slice(s0);
  check('09 Yoga swapped: each of her 4 Cal.com seats is cancelled by its seat, the classes stay for the others', put.status === 200 && sw.status === 200
    && sc.length === 4 && seatSessions.every((s) => sc.some((x) => x.seatUid === s.calSeatUid && x.uid === s.calUid)), `${put.status} ${JSON.stringify(put.data).slice(0, 100)} ${sw.status} ${sw.data.error ?? ''} ${JSON.stringify(sc)}`);

  // Missed classes (marked absent in the experts dashboard): 8 classes from Thu 17 Dec must all be done by 20 Jan (35
  // days). Her classes: 17, 24, 29, 31 Dec, 5, 7, 12, 14 Jan (22 Dec is full). Missed 24 Dec: an extra class on Tue 19 Jan,
  // with its own Cal.com seat. Missed 29 Dec too: no class day is left by 20 Jan, so none. 24 Dec changed to present:
  // the extra class and its seat are cancelled.
  const M = await family('Meera Missed');
  const mb = await act(M, 'pay', { draft: { ...yoga(), payKey: `K-m-${tag}` }, method: 'UPI' });
  const mid = mb.data.result?.booking?.id;
  const mc = await classesOf(M, mid);
  const absent = (s, status = 'absent') => call('/api/app/test/attendance', { method: 'POST', body: { sessionId: s.id, status } });
  const b0 = made;
  await absent(mc[1]);
  const m1 = await classesOf(M, mid);
  const extra = m1.find((s) => s.makeupFor === mc[1].id);
  check('12 Missed class: one extra class on the next class day inside her 35 days, with a Cal.com seat', mb.status === 200 && mc.length === 8 && mc[1].date === '2026-12-24'
    && extra?.date === '2027-01-19' && extra.start === '18:30' && extra.status === 'confirmed' && !!extra.calSeatUid && made === b0 + 1
    && m1.find((s) => s.id === mc[1].id).makeup === extra.id, `${mb.status} ${mb.data.error ?? ''} ${mc.map((s) => s.date)} ${JSON.stringify(extra)}`);
  await absent(mc[2]);
  const m2 = await classesOf(M, mid);
  check('13 Missed again with no class day left in her 35 days: no extra class', m2.filter((s) => s.status !== 'cancelled').length === 9
    && m2.find((s) => s.id === mc[2].id).makeup === 'none' && made === b0 + 1, JSON.stringify(m2.map((s) => [s.date, s.status, s.makeup])));
  const x0 = cancels.length;
  await absent(mc[1], 'present');
  await sleep(300);
  const m3 = await classesOf(M, mid);
  check('14 Marked present after all: the extra class and its Cal.com seat are cancelled', m3.find((s) => s.id === extra?.id)?.status === 'cancelled'
    && cancels.slice(x0).some((x) => x.seatUid === extra?.calSeatUid), `${JSON.stringify(m3.find((s) => s.id === extra?.id))} ${JSON.stringify(cancels.slice(x0))}`);

  // She moves her 14 Jan class herself (Reschedule): only a day of her own class Cal.com still offers. Tue 22 Dec is full
  // and 13 Jan is not a class day: refused, nothing booked. Tue 19 Jan: a seat there, and her 14 Jan seat is freed.
  const last = mc[7], r0 = made, y0 = cancels.length;
  const full = await act(M, 'reschedule', { sessionId: last.id, date: '2026-12-22', time: '18:30' });
  const off = await act(M, 'reschedule', { sessionId: last.id, date: '2027-01-13', time: '18:30' });
  const mv = await act(M, 'reschedule', { sessionId: last.id, date: '2027-01-19', time: '18:30' });
  await sleep(300);
  const moved = (await classesOf(M, mid)).find((s) => s.id === last.id);
  check('15 She moves a class to another class day: refused on a full day or a day with no class; else a new Cal.com seat, and the old seat freed',
    full.status === 409 && off.status === 409 && mv.status === 200 && moved?.date === '2027-01-19' && moved.start === '18:30' && !!moved.calSeatUid
      && moved.calSeatUid !== last.calSeatUid && made === r0 + 1 && cancels.slice(y0).some((x) => x.seatUid === last.calSeatUid),
    `${full.status} ${off.status} ${mv.status} ${mv.data.error ?? ''} ${JSON.stringify(moved)} made=${made - r0} ${JSON.stringify(cancels.slice(y0))}`);

  // The expert form's "Get times from Cal.com": every start time her Cal.com event offers, with the weekdays it runs on.
  // A Hashboard link is refused (it cannot seat a group class), and so is no link.
  const ct = await admin(`/api/admin/cal-times?url=${encodeURIComponent('https://cal.com/yoga-teacher/class')}`);
  const hbT = await admin(`/api/admin/cal-times?url=${encodeURIComponent('https://cal.hashboard.in/yoga-teacher/class')}`);
  const noT = await admin('/api/admin/cal-times?url=');
  const at = (t) => ct.data.times?.find((x) => x.start === t)?.days.join();
  check('16 Expert form: class times read from the teacher\'s Cal.com (7 AM Tue and Fri; 8 AM and 6:30 PM Monday to Friday); Hashboard and no link refused',
    ct.status === 200 && ct.data.times.map((x) => x.start).join() === '07:00,08:00,18:30' && at('07:00') === '2,5' && at('18:30') === '1,2,3,4,5'
      && hbT.status === 409 && /Hashboard/.test(hbT.data.error) && noT.status === 400, `${ct.status} ${JSON.stringify(ct.data)} ${hbT.status} ${hbT.data.error} ${noT.status}`);

  // The teacher's own Cal.com API key, typed in the expert form: checked with Cal.com, kept on the server, never sent back.
  const NEHA = 'cal_live_nehatest12345';
  const kBad = await putCal('https://cal.com/neha-test/yoga', { calKey: 'not-a-key' });
  const kOther = await putCal('https://cal.com/neha-test/yoga', { calKey: 'cal_live_othertest1234' });
  const kWrong = await putCal('https://cal.com/neha-test/yoga', { calKey: 'cal_live_unknown99999' });
  const kHb = await putCal('https://cal.hashboard.in/neha-test/yoga', { calKey: NEHA });
  const kOk = await putCal('https://cal.com/neha-test/yoga', { calKey: NEHA });
  const adminPros = await admin('/api/admin/pros');
  const familyState = await call(`/api/app/state?customer=${B.customerId}`, { token: B.token });
  check('17 Expert form: a Cal.com API key is checked (format, accepted by Cal.com, same account as the link, not for Hashboard) and saved',
    kBad.status === 400 && kOther.status === 400 && /someone-else/.test(kOther.data.error) && kWrong.status === 400 && kHb.status === 400 && kOk.status === 200
      && (await proNow()).calKeySet === true, `${kBad.status} ${kOther.status} ${kOther.data.error} ${kWrong.status} ${kHb.status} ${kOk.status} ${JSON.stringify(kOk.data).slice(0, 120)}`);
  check('    The key is never sent back: not to the dashboard, not to families', !JSON.stringify(adminPros.data).includes('nehatest')
    && familyState.status === 200 && !JSON.stringify(familyState.data).includes('nehatest') && !JSON.stringify(familyState.data).includes('calKeySet'));
  const a0 = auths.length;
  const sl = await call('/api/app/cal/slots?pro=CW-E-004&start=2026-12-21&end=2026-12-22', { token: B.token });
  check('    Her Cal.com free times are read with her own key', sl.status === 200 && auths.length > a0 && auths.slice(a0).every((x) => x === `Bearer ${NEHA}`), `${sl.status} ${auths.slice(a0)}`);

  // Deleting a family frees only her seats.
  const e0 = cancels.length;
  const gone = await admin(`/api/admin/customers/${A.customerId}`, { method: 'DELETE' });
  await sleep(300);
  const freed = cancels.slice(e0);
  check('07 Deleting a family cancels only her seats, never the class for the others', gone.status === 200 && freed.length === 8 && freed.every((x) => ca.some((s) => s.calSeatUid === x.seatUid)),
    `${gone.status} ${JSON.stringify(freed.slice(0, 2))} n=${freed.length}`);
  check('    Those seats are cancelled with the teacher\'s own Cal.com key', freed.length === 8 && freed.every((x) => x.auth === `Bearer ${NEHA}`), JSON.stringify(freed[0]));
  const relinked = await putCal('https://cal.com/someone-else/yoga');
  check('18 Her link changed to another Cal.com account: the saved key is removed', relinked.status === 200 && (await proNow()).calKeySet === false, `${relinked.status} ${relinked.data.error ?? ''}`);
} catch (e) {
  check('(stopped early)', false, e.stack.split('\n').slice(0, 2).join(' '));
} finally {
  await putCal(pro.calUrl ?? '');
  calStub.close();
}

console.log(results.join('\n'));
const failed = results.filter((r) => !r.startsWith('PASS')).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
