// Experts whose booking link is on Hashboard (cal.hashboard.in), against a TEST server that talks to a stand-in for
// Hashboard this script runs on port 5193 (never the real Hashboard):
//   CRADLEWELL_HASHBOARD_TEST_URL=http://localhost:5193/api/v1 CRADLEWELL_FIXED_CLOCK=1 CRADLEWELL_MAIL_TEST=1 MYSQL_DATABASE=cradlewell_test4 PORT=5198 node server.mjs
//   BASE=http://localhost:5198 node scripts/hashboard-e2e.mjs
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const BASE = (process.env.BASE || 'http://localhost:5198').replace(/\/$/, '');
if (/:5173\b/.test(BASE)) { console.error('Run this against a test server, not the live one.'); process.exit(1); }
const results = [];
const check = (name, cond, extra = '') => results.push((cond ? 'PASS  ' : 'FAIL  ') + name + (cond ? '' : `   [${extra}]`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- the stand-in for Hashboard: free times Monday to Saturday at 10:00, 11:30 and 16:00 India time; 16:00 is
// always "just taken" when booked. 'paid-expert' is an event that takes payment on Hashboard.
const utc = (date, time) => new Date(`${date}T${time}:00+05:30`).toISOString();
const calls = []; let n = 0;
const hb = createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  const u = new URL(req.url, 'http://x');
  calls.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body });
  const out = (code, x) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(x)); };
  let m;
  if (req.method === 'GET' && (m = /^\/api\/v1\/public\/([^/]+)\/([^/]+)$/.exec(u.pathname))) {
    if (m[1] === 'nobody') return out(404, { error: 'Booking page not found' });
    return out(200, { id: `page-${m[1]}`, title: 'Lactation', duration: 45, maxDays: 60, pricingType: m[1] === 'paid-expert' ? 'paid' : 'free', questions: [] });
  }
  if (req.method === 'GET' && u.pathname === '/api/v1/calendar/availability') {
    const date = u.searchParams.get('date');
    const day = new Date(`${date}T00:00:00Z`).getUTCDay();
    return out(200, { slots: day === 0 ? [] : ['10:00', '11:30', '16:00'].map((t) => ({ start: utc(date, t), end: new Date(Date.parse(utc(date, t)) + 45 * 60e3).toISOString() })) });
  }
  if (req.method === 'POST' && u.pathname === '/api/v1/bookings/public') {
    if (body.startTime.endsWith('T10:30:00.000Z')) return out(409, { error: 'This time is no longer available' });
    n += 1;
    return out(201, { booking: { id: `hbk-${n}`, startTime: body.startTime, endTime: new Date(Date.parse(body.startTime) + 45 * 60e3).toISOString(), status: 'confirmed', metadata: { meetingUrl: `https://zoom.us/j/stub${n}`, locationType: 'zoom' } } });
  }
  out(404, { error: 'not found' });
});
await new Promise((r) => hb.listen(5193, r));
const books = () => calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/bookings/public');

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
const act = (f, action, args) => call('/api/app/act', { method: 'POST', token: f.token, body: { customer: f.customerId, action, args } });
const stored = async (f) => (await call(`/api/app/test/sessions?customer=${f.customerId}`)).data;
const consult = (date, time, x = {}) => ({ draft: { kind: 'consult', serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-single', date, time, ...x }, method: 'UPI' });

const login = await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) });
const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
const admin = (path, init = {}) => fetch(`${BASE}${path}`, { ...init, headers: { 'Content-Type': 'application/json', cookie } }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => ({})) }));
const proOf = async (id) => (await admin('/api/admin/pros')).data.pros.find((x) => x.id === id);
const putLink = async (id, calUrl, more = {}) => {
  const p = await proOf(id);
  return admin(`/api/admin/pros/${id}`, { method: 'PUT', body: JSON.stringify({ ...p, key: p.key, phone: p.phone || '9845012349', email: p.email || 'expert@example.net',
    workDays: p.schedule.workDays, slots: p.schedule.slots, calUrl, ...more }) });
};
const was = { e2: (await proOf('CW-E-002')).calUrl ?? '', e4: (await proOf('CW-E-004')).calUrl ?? '' };

try {
  const set = await putLink('CW-E-002', 'https://cal.hashboard.in/hb-expert/lactation');
  const wrongHost = await putLink('CW-E-002', 'https://cal.hashboard.com/hb-expert/lactation');
  const yoga = await putLink('CW-E-004', 'https://cal.hashboard.in/hb-yoga/class');
  const calStill = await putLink('CW-E-004', 'https://cal.com/yoga-test/class');
  await putLink('CW-E-002', 'https://cal.hashboard.in/hb-expert/lactation');
  check('01 The dashboard saves a Hashboard link (and still a Cal.com one); another site is refused; a group class teacher cannot use Hashboard',
    set.status === 200 && wrongHost.status === 400 && yoga.status === 400 && /Group classes/.test(yoga.data.error) && calStill.status === 200,
    `${set.status} ${JSON.stringify(set.data).slice(0, 100)} | ${wrongHost.status} | ${yoga.status} ${yoga.data.error} | ${calStill.status}`);
  await sleep(300);

  const A = await family('Asha Hash');
  const slots = await call('/api/app/cal/slots?pro=CW-E-002&start=2026-12-04&end=2026-12-06', { token: A.token });
  const days = calls.filter((c) => c.path === '/api/v1/calendar/availability').map((c) => c.query.date);
  check('02 Free times come from Hashboard, one day at a time, in India time (no times on Sunday)', slots.status === 200
    && slots.data.slots['2026-12-04']?.join() === '10:00,11:30,16:00' && !slots.data.slots['2026-12-06'] && ['2026-12-04', '2026-12-05', '2026-12-06'].every((d) => days.includes(d))
    && calls.some((c) => c.query.bookingPageId === 'page-hb-expert'), `${slots.status} ${JSON.stringify(slots.data).slice(0, 200)} ${days}`);

  const taken = await act(A, 'pay', consult('2026-12-04', '16:00'));
  const t = await stored(A);
  check('03 Hashboard says the time is gone: nothing is booked in the app', taken.status === 400 && /no longer available/.test(taken.data.error) && t.length === 0,
    `${taken.status} ${JSON.stringify(taken.data).slice(0, 140)} sessions=${t.length}`);

  const paid = await act(A, 'pay', consult('2026-12-04', '10:00'));
  const s = (await stored(A)).find((x) => x.bookingId === paid.data.result?.booking?.id);
  const shown = paid.data.customer?.sessions.find((x) => x.bookingId === paid.data.result?.booking?.id);
  const sent = books().at(-1)?.body ?? {};
  check('04 Paid: booked on Hashboard with the family\'s name and email at 10:00 India time, with Hashboard\'s Zoom link',
    paid.status === 200 && s?.calUid === 'hb:hbk-1' && s.meetUrl === 'https://zoom.us/j/stub1' && s.start === '10:00' && s.end === '10:45'
    && sent.bookingPageId === 'page-hb-expert' && sent.bookerName === 'Asha Hash' && /^asha\.\d+@example\.net$/.test(sent.bookerEmail) && sent.startTime === '2026-12-04T04:30:00.000Z',
    `${paid.status} ${paid.data.error ?? ''} ${JSON.stringify(s ?? {}).slice(0, 200)} ${JSON.stringify(sent).slice(0, 200)}`);
  check('    The family\'s app is told the session is on a booking calendar, never its Hashboard ID', shown?.calUid === 'cal', shown?.calUid);

  const cancel = await admin(`/api/admin/sessions/${s?.id}/cancel`, { method: 'POST' });
  check('05 The dashboard does not cancel a Hashboard session in the app only (the expert would still be booked)', cancel.status >= 400 && /Hashboard/.test(cancel.data.error ?? ''),
    `${cancel.status} ${JSON.stringify(cancel.data)}`);

  const b0 = books().length;
  const moved = await act(A, 'reschedule', { sessionId: s.id, date: '2026-12-05', time: '11:30' });
  await sleep(300);
  const m = (await stored(A)).find((x) => x.id === s.id);
  const todo = (await admin('/api/admin/hashboard-todo')).data.list ?? [];
  const item = todo.find((x) => x.uid === 'hb:hbk-1');
  check('06 Rescheduled: the new time is booked on Hashboard now, and the app shows it with the new Zoom link', moved.status === 200 && books().length === b0 + 1
    && m?.date === '2026-12-05' && m.start === '11:30' && m.calUid === 'hb:hbk-2' && m.meetUrl === 'https://zoom.us/j/stub2', `${moved.status} ${moved.data.error ?? ''} ${JSON.stringify(m ?? {}).slice(0, 200)}`);
  check('    The old Hashboard booking is on the Hashboard to-do: expert, family, old date and time', todo.length === 1 && item?.expert && item.family === 'Asha Hash'
    && item.date === '2026-12-04' && item.start === '10:00' && item.bookingId === 'hbk-1' && /5 Dec, 11:30 AM/.test(item.reason), JSON.stringify(todo));

  const done = await admin('/api/admin/hashboard-todo/done', { method: 'POST', body: JSON.stringify({ uid: 'hb:hbk-1' }) });
  const again = await admin('/api/admin/hashboard-todo/done', { method: 'POST', body: JSON.stringify({ uid: 'hb:hbk-1' }) });
  const left = (await admin('/api/admin/hashboard-todo')).data.list ?? [];
  check('07 Marked done: it leaves the list, and cannot be marked twice', done.status === 200 && again.status === 404 && left.length === 0, `${done.status} ${again.status} ${left.length}`);

  const noAuth = await fetch(`${BASE}/api/admin/hashboard-todo`).then((r) => r.status);
  check('08 The Hashboard to-do needs the dashboard login', noAuth === 401, String(noAuth));

  await putLink('CW-E-002', 'https://cal.hashboard.in/paid-expert/lactation');
  await sleep(300);
  const B = await family('Bina Hash');
  const b1 = books().length;
  const pay2 = await act(B, 'pay', consult('2026-12-05', '10:00'));
  check('09 A Hashboard event that takes payment on Hashboard is refused before booking', pay2.status === 409 && /takes payment/.test(pay2.data.error) && books().length === b1 && (await stored(B)).length === 0,
    `${pay2.status} ${pay2.data.error}`);

  // Her Hashboard API key, typed in the expert form: kept on the server, never sent back; a Cal.com key is refused.
  const HBKEY = 'hbk_test_secret_4821';
  const kCal = await putLink('CW-E-002', 'https://cal.hashboard.in/hb-expert/lactation', { calKey: 'cal_live_nehatest12345' });
  const kShort = await putLink('CW-E-002', 'https://cal.hashboard.in/hb-expert/lactation', { calKey: 'abc' });
  const kOk = await putLink('CW-E-002', 'https://cal.hashboard.in/hb-expert/lactation', { calKey: HBKEY });
  const kept = await proOf('CW-E-002');
  const kSame = await putLink('CW-E-002', 'https://cal.hashboard.in/hb-expert/lactation');
  const stillKept = (await proOf('CW-E-002')).calKeySet;
  const kOther = await putLink('CW-E-002', 'https://cal.hashboard.in/someone-else/lactation');
  check('10 Expert form: a Hashboard API key is saved (not a Cal.com key, not too short), kept when left empty, removed with another account',
    kCal.status === 400 && /Hashboard/.test(kCal.data.error) && kShort.status === 400 && kOk.status === 200 && kept.calKeySet === true
      && kSame.status === 200 && stillKept === true && kOther.status === 200 && (await proOf('CW-E-002')).calKeySet === false,
    `${kCal.status} ${kShort.status} ${kOk.status} ${JSON.stringify(kOk.data).slice(0, 100)} ${kept.calKeySet} ${kSame.status} ${stillKept} ${kOther.status}`);
  check('    The key is never sent back to the dashboard', !JSON.stringify(await admin('/api/admin/pros')).includes(HBKEY));
} finally {
  await putLink('CW-E-002', was.e2);
  await putLink('CW-E-004', was.e4);
  hb.close();
}

for (const r of results) console.log(r);
const passed = results.filter((r) => r.startsWith('PASS')).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
