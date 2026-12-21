// Razorpay payments, against a TEST server that talks to a stand-in for Razorpay this script runs on port 5195
// (never the real Razorpay, no money):
//   RAZORPAY_KEY_ID=rzp_test_stub RAZORPAY_KEY_SECRET=stub_secret CRADLEWELL_RAZORPAY_TEST_URL=http://localhost:5195/v1 \
//   CRADLEWELL_CAL_TEST_URL=http://localhost:5197/v2 CRADLEWELL_FIXED_CLOCK=1 CRADLEWELL_MAIL_TEST=1 MYSQL_DATABASE=cradlewell_test PORT=5198 node server.mjs
// It also runs a stand-in for Cal.com on port 5197 that counts bookings.
//   BASE=http://localhost:5198 node scripts/pay-e2e.mjs
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const BASE = (process.env.BASE || 'http://localhost:5198').replace(/\/$/, '');
if (/:5173\b/.test(BASE)) { console.error('Run this against a test server, not the live one.'); process.exit(1); }
const SECRET = 'stub_secret';
const results = [];
const check = (name, cond, extra = '') => results.push((cond ? 'PASS  ' : 'FAIL  ') + name + (cond ? '' : `   [${extra}]`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- the stand-in for Razorpay's API ---
const orders = new Map(); const payments = new Map(); const refunds = []; const captures = [];
let n = 0; let badAuth = 0;
const RUN = Date.now().toString(36); // order IDs differ on every run, so the test can run again on the same database
const stub = createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const j = body ? JSON.parse(body) : {};
  const out = (code, x) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(x)); };
  if (req.headers.authorization !== `Basic ${Buffer.from(`rzp_test_stub:${SECRET}`).toString('base64')}`) { badAuth += 1; return out(401, { error: { description: 'bad key' } }); }
  const u = new URL(req.url, 'http://x'); const p = u.pathname.replace(/^\/v1/, '');
  let m;
  if (req.method === 'POST' && p === '/orders') { const o = { id: `order_T${RUN}${++n}`, amount: j.amount, currency: j.currency, receipt: j.receipt, status: 'created' }; orders.set(o.id, o); return out(200, o); }
  if (req.method === 'GET' && (m = /^\/payments\/([^/]+)$/.exec(p))) return payments.has(m[1]) ? out(200, payments.get(m[1])) : out(400, { error: { description: 'no such payment' } });
  if (req.method === 'GET' && (m = /^\/orders\/([^/]+)\/payments$/.exec(p))) return out(200, { items: [...payments.values()].filter((x) => x.order_id === m[1]) });
  if (req.method === 'POST' && (m = /^\/payments\/([^/]+)\/capture$/.exec(p))) { const x = payments.get(m[1]); x.status = 'captured'; captures.push(x.id); return out(200, x); }
  if (req.method === 'POST' && (m = /^\/payments\/([^/]+)\/refund$/.exec(p))) {
    const x = payments.get(m[1]); if (!x || x.status === 'refunded') return out(400, { error: { description: 'already refunded' } });
    x.status = 'refunded'; refunds.push(x.id); return out(200, { id: `rfnd_${x.id}`, payment_id: x.id });
  }
  out(404, { error: { description: 'not found' } });
});
await new Promise((r) => stub.listen(5195, r));
// --- the stand-in for Cal.com: counts bookings made on it ---
let calBookings = 0;
const calStub = createServer(async (req, res) => {
  for await (const _ of req);
  if (req.method === 'POST' && /\/bookings$/.test(req.url)) calBookings += 1;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'success', data: { uid: `cal-${calBookings}`, start: '2026-12-21T04:30:00Z', end: '2026-12-21T05:15:00Z', status: 'accepted' } }));
});
await new Promise((r) => calStub.listen(5197, r));
const ENV = readFileSync('.env.local', 'utf8');
const ADMIN = { email: process.env.ADMIN_EMAIL || ENV.match(/^ADMIN_EMAIL=(.*)$/m)?.[1], password: process.env.ADMIN_PASSWORD || ENV.match(/^ADMIN_PASSWORD="?(.*?)"?\s*$/m)?.[1] };
// Razorpay takes a payment for an order (as Checkout would) and answers what Checkout gives the app.
const payFor = (orderId, { amount, status = 'captured', method = 'upi' } = {}) => {
  const id = `pay_T${++n}`;
  payments.set(id, { id, order_id: orderId, amount: amount ?? orders.get(orderId).amount, currency: 'INR', status, method, acquirer_data: { rrn: `RRN${n}` } });
  return { orderId, paymentId: id, signature: createHmac('sha256', SECRET).update(`${orderId}|${id}`).digest('hex') };
};

// --- the app's side ---
async function call(path, { method = 'GET', body, token } = {}) {
  const r = await fetch(`${BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const tag = Date.now().toString().slice(-6);
let mob = 0;
async function family(name) {
  const mobile = `6${tag}${String(++mob).padStart(3, '0')}`;
  await call('/api/app/otp/start', { method: 'POST', body: { mobile } });
  const { data: { code } } = await call(`/api/app/test/code?mobile=${mobile}`);
  const { data: { signupToken } } = await call('/api/app/otp/verify', { method: 'POST', body: { mobile, code } });
  const f = (await call('/api/app/otp/signup', { method: 'POST', body: { signupToken, name, email: `${name.split(' ')[0].toLowerCase()}.${tag}@example.net` } })).data;
  const st = (await call(`/api/app/state?customer=${f.customerId}`, { token: f.token })).data.customer;
  await call('/api/app/state', { method: 'PUT', token: f.token, body: { db: { ...st, addresses: [{ id: 'A-1', label: 'Home', line1: 'Flat 1', area: 'Whitefield', city: 'Bengaluru', pincode: '560066' }] }, baseVersion: st.version } });
  return { ...f, mobile };
}
const order = (f, draft) => call('/api/app/pay/order', { method: 'POST', token: f.token, body: { customer: f.customerId, draft } });
const pay = (f, draft, razorpay) => call('/api/app/act', { method: 'POST', token: f.token, body: { customer: f.customerId, action: 'pay', args: { draft, method: 'UPI', ...(razorpay && { razorpay }) } } });
const stateOf = (f) => call(`/api/app/state?customer=${f.customerId}`, { token: f.token }).then((r) => r.data.customer);
const consult = (x = {}) => ({ kind: 'consult', serviceId: 'lactation', proId: 'CW-E-002', optionId: 'lac-single', date: '2026-12-21', time: '10:00', ...x });
const nursing = (nurseId, payKey) => ({ kind: 'nursing', nurseId, payKey, nursing: { packageId: 'trial-3', shiftType: 'day', shiftId: 'd-0900', start: '2026-12-22', end: '2026-12-24', addressId: 'A-1' } });

try {
  const cfg = (await call('/api/app/auth/config')).data;
  check('01 The server says real payments are on', cfg.razorpay === true, JSON.stringify(cfg));
  const A = await family('Asha Pay'); const B = await family('Bina Pay');

  // Paid booking without paying: refused, nothing booked.
  const free = await pay(A, consult({ payKey: `K-free-${tag}` }));
  check('02 A paid booking without a payment is refused', free.status === 409 && /complete the payment/.test(free.data.error) && (await stateOf(A)).bookings.length === 0, JSON.stringify(free.data));

  // The order: priced by the server from the catalogue, whatever the app sends.
  const o1 = await order(A, consult({ payKey: `K-1-${tag}`, amount: 1 }));
  check('03 Order: made with Razorpay, amount from the catalogue in paise, key and prefill for Checkout', o1.status === 200 && /^order_T/.test(o1.data.orderId) && o1.data.amount > 100
    && o1.data.amount === orders.get(o1.data.orderId)?.amount && o1.data.keyId === 'rzp_test_stub' && o1.data.prefill.contact === `+91${A.mobile}` && badAuth === 0, JSON.stringify(o1.data));

  // Forged and mismatched answers.
  const good1 = payFor(o1.data.orderId);
  const forged = await pay(A, consult({ payKey: `K-1-${tag}` }), { ...good1, signature: 'f'.repeat(64) });
  const otherFamily = await pay(B, consult({ payKey: `K-1-${tag}` }), good1);
  check('04 A forged signature, or another family\'s payment, books nothing', forged.status === 409 && /could not be verified/.test(forged.data.error)
    && otherFamily.status === 409 && /does not belong/.test(otherFamily.data.error) && (await stateOf(A)).bookings.length === 0 && (await stateOf(B)).bookings.length === 0,
  `${forged.status} ${forged.data.error} | ${otherFamily.status} ${otherFamily.data.error}`);
  const o2 = await order(A, consult({ payKey: `K-2-${tag}`, time: '11:30' }));
  if (o2.status !== 200) throw new Error(`order 2: ${o2.status} ${JSON.stringify(o2.data)}`);
  const short = payFor(o2.data.orderId, { amount: 100 });
  const shortPay = await pay(A, consult({ payKey: `K-2-${tag}`, time: '11:30' }), short);
  check('    A payment for less than the order is refused', shortPay.status === 409 && /does not match/.test(shortPay.data.error), JSON.stringify(shortPay.data));

  // The real thing: the order's booking (not a draft changed afterwards), the payment recorded.
  const ok = await pay(A, consult({ payKey: `K-1-${tag}`, time: '15:00' }), good1);
  const s1 = await stateOf(A);
  const b1 = s1.bookings.find((b) => b.id === ok.data.result?.booking?.id);
  const p1 = s1.payments.find((p) => p.id === b1?.paymentId);
  const sess = s1.sessions.find((x) => x.bookingId === b1?.id);
  check('05 Paid: booked, the payment saved with Razorpay\'s IDs, method, UPI reference, a GST invoice number and the time, billed to the booking address, not marked demo', ok.status === 200 && !!b1 && p1?.razorpayPaymentId === good1.paymentId && p1.razorpayOrderId === o1.data.orderId
    && p1.method === 'UPI' && p1.razorpayRef === `RRN${good1.paymentId.slice(5)}` && /^INV-\d{6}$/.test(p1.invoiceNo) && /^\d\d:\d\d$/.test(p1.time) && !!b1.billingAddress?.line1 && p1.demo === false
    && s1.notifications.some((x) => x.link === `/receipt/${p1.id}` && !/demo/.test(x.body)) && p1.gateway === 'razorpay' && Math.round(p1.amount * 100) === o1.data.amount, JSON.stringify({ status: ok.status, err: ok.data.error, p1 }));
  check('    The booking is what was priced (10:00), not a time changed in the app after paying (15:00)', sess?.start === '10:00', sess?.start);
  const again = await pay(A, consult({ payKey: `K-1-${tag}` }), good1);
  check('    The same payment sent again (lost answer): the same booking, no second one', again.status === 200 && again.data.result.booking.id === b1.id && (await stateOf(A)).bookings.length === 1, JSON.stringify(again.data).slice(0, 160));

  // Only authorised (not yet captured): captured, then booked.
  const o3 = await order(B, consult({ payKey: `K-3-${tag}`, time: '14:00' }));
  const auth3 = payFor(o3.data.orderId, { status: 'authorized', method: 'card' });
  const paid3 = await pay(B, consult({ payKey: `K-3-${tag}`, time: '14:00' }), auth3);
  const p3 = (await stateOf(B)).payments.find((p) => p.razorpayPaymentId === auth3.paymentId);
  check('06 An authorised payment is captured, then booked (method Card)', paid3.status === 200 && captures.includes(auth3.paymentId) && p3?.method === 'Card', `${paid3.status} ${paid3.data.error} ${captures}`);

  // Paid, but the booking can no longer be made (the nurse was taken meanwhile): refunded.
  const nurseOrders = [];
  for (const nid of ['CW-N-008', 'CW-N-007', 'CW-N-005', 'CW-N-003']) {
    const oa = await order(A, nursing(nid, `K-na-${tag}`)); const ob = await order(B, nursing(nid, `K-nb-${tag}`));
    if (oa.status === 200 && ob.status === 200) { nurseOrders.push(nid, oa, ob); break; }
  }
  const [nid, oa, ob] = nurseOrders;
  const pa = await pay(A, nursing(nid, `K-na-${tag}`), payFor(oa.data.orderId));
  const pbAnswer = payFor(ob.data.orderId);
  const pb = await pay(B, nursing(nid, `K-nb-${tag}`), pbAnswer);
  await sleep(500);
  check('07 Two families pay for the same nurse: the first is booked, the second refunded at once', !!nid && pa.status === 200 && pb.status === 409 && /refunded/.test(pb.data.error)
    && refunds.includes(pbAnswer.paymentId) && payments.get(pbAnswer.paymentId).status === 'refunded', `${nid} ${pa.status} ${pa.data.error} | ${pb.status} ${pb.data.error} | ${refunds}`);
  const pbAgain = await pay(B, nursing(nid, `K-nb-${tag}`), pbAnswer);
  check('    That refunded payment cannot book later', pbAgain.status === 409, pbAgain.status);

  // Paid but never booked (the app closed during payment): the sweep refunds it; a booked order is left alone.
  const o4 = await order(B, consult({ payKey: `K-4-${tag}`, time: '16:00' }));
  const lost = payFor(o4.data.orderId);
  const o5 = await order(B, consult({ payKey: `K-5-${tag}`, time: '09:00' }));
  await call('/api/app/test/sweep-payments', { method: 'POST', body: { ageMs: 0 } });
  check('08 Sweep: a payment whose booking never came is refunded; a booked one is not touched', refunds.includes(lost.paymentId) && !refunds.includes(good1.paymentId) && !refunds.includes(auth3.paymentId),
    `${refunds}`);
  const late = await pay(B, consult({ payKey: `K-5-${tag}`, time: '09:00' }), payFor(o5.data.orderId));
  await sleep(500);
  check('    Paying an order the sweep already closed: not booked, and refunded', late.status === 409 && /too late/.test(late.data.error) && refunds.length >= 3, `${late.status} ${late.data.error} ${refunds}`);

  // Two families pay for the same nurse at the same moment: one is booked, one refunded. A refused payment never
  // keeps an invoice number (one taken inside a booking that is then not saved goes back), so the series has no gaps.
  let nid2, oc, od;
  for (const x of ['CW-N-008', 'CW-N-007', 'CW-N-005', 'CW-N-003', 'CW-N-002', 'CW-N-001'].filter((y) => y !== nid)) {
    [oc, od] = await Promise.all([order(A, nursing(x, `K-nc-${tag}`)), order(B, nursing(x, `K-nd-${tag}`))]);
    if (oc.status === 200 && od.status === 200) { nid2 = x; break; }
  }
  if (!nid2) throw new Error(`no nurse free for both families: ${oc.data.error} | ${od.data.error}`);
  const [pc, pd] = await Promise.all([pay(A, nursing(nid2, `K-nc-${tag}`), payFor(oc.data.orderId)), pay(B, nursing(nid2, `K-nd-${tag}`), payFor(od.data.orderId))]);
  const [sA, sB] = await Promise.all([stateOf(A), stateOf(B)]);
  const nums = [...sA.payments, ...sB.payments].map((p) => Number(p.invoiceNo.slice(4))).sort((a, b) => a - b);
  check('09 Two payments at the same moment: one booked, and the invoice numbers run on one by one (no gap, no repeat)', [pc.status, pd.status].sort().join() === '200,409'
    && nums.length === 4 && nums.every((x, i) => i === 0 || x === nums[i - 1] + 1), `${pc.status} ${pd.status} ${nums}`);

  // An issued invoice keeps the name and service as they were when paid, even after the family renames itself.
  await call('/api/app/state', { method: 'PUT', token: A.token, body: { db: { ...sA, customer: { ...sA.customer, name: 'Asha Renamed' } }, baseVersion: sA.version } });
  const ba = (await stateOf(A)).bookings.find((b) => b.id === b1.id)?.billingAddress;
  check('10 The invoice keeps the name and service from when it was paid', ba?.name === 'Asha Pay' && !!ba.title && ba.line1 === 'Flat 1', JSON.stringify(ba));

  // Two families pay for the same expert time at the same moment: one is booked, one refunded. Every booking number
  // of the two families is different.
  let slot, oe, of;
  for (let i = 0; i < 20 && !slot; i++) {
    const date = new Date(Date.parse('2027-01-04T00:00:00Z') + i * 864e5).toISOString().slice(0, 10);
    const x = { date, time: '11:30' };
    [oe, of] = await Promise.all([order(A, consult({ ...x, payKey: `K-ea-${tag}` })), order(B, consult({ ...x, payKey: `K-eb-${tag}` }))]);
    if (oe.status === 200 && of.status === 200) slot = x;
  }
  if (!slot) throw new Error(`no expert time free for both families: ${oe.data.error} | ${of.data.error}`);
  const [pe, pf] = await Promise.all([pay(A, consult({ ...slot, payKey: `K-ea-${tag}` }), payFor(oe.data.orderId)), pay(B, consult({ ...slot, payKey: `K-eb-${tag}` }), payFor(of.data.orderId))]);
  const ids = [...(await stateOf(A)).bookings, ...(await stateOf(B)).bookings].map((b) => b.id);
  check('09b Two families pay for the same expert time at the same moment: one booked, one refunded; no booking number repeats',
    [pe.status, pf.status].sort().join() === '200,409' && /refunded/.test((pe.status === 409 ? pe : pf).data.error) && new Set(ids).size === ids.length,
    `${pe.status} ${pe.data.error ?? ''} | ${pf.status} ${pf.data.error ?? ''} | ${ids}`);

  // An expert with a Cal.com calendar: a pay request without a payment is refused before Cal.com is asked.
  const login = await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const admin = (path, init = {}) => fetch(`${BASE}${path}`, { ...init, headers: { 'Content-Type': 'application/json', cookie } }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => ({})) }));
  const pro = (await admin('/api/admin/pros')).data.pros.find((x) => x.id === 'CW-E-002');
  const putCal = async (calUrl) => admin('/api/admin/pros/CW-E-002', { method: 'PUT', body: JSON.stringify({ ...pro, key: (await admin('/api/admin/pros')).data.pros.find((x) => x.id === 'CW-E-002').key,
    phone: pro.phone || '9845012346', email: pro.email || 'meera@example.net', workDays: pro.schedule.workDays, slots: pro.schedule.slots, calUrl }) });
  const set = await putCal('https://cal.com/meera-test/45min');
  const before = calBookings;
  const unpaid = await pay(A, consult({ payKey: `K-cal-${tag}`, time: '16:30' }));
  check('11 Cal.com expert: a booking without payment is refused and nothing is booked on Cal.com', set.status === 200 && unpaid.status === 409 && /complete the payment/.test(unpaid.data.error) && calBookings === before,
    `${set.status} ${unpaid.status} ${JSON.stringify(unpaid.data)} cal=${calBookings - before}`);
  await putCal(pro.calUrl);

  // Deleting a family keeps its tax invoices (payments) for the records.
  const invoicesOf = async (f) => (await admin('/api/admin/payments')).data.filter((x) => (x.customer === f.name || x.customer === f.customerId) && x.invoiceNo);
  const had = await invoicesOf(B);
  const gone = await admin(`/api/admin/customers/${B.customerId}`, { method: 'DELETE' });
  const kept = await invoicesOf(B);
  check('12 Deleting a family account keeps its invoices', gone.status === 200 && had.length > 0 && kept.length === had.length && kept.every((x) => had.some((y) => y.invoiceNo === x.invoiceNo)),
    `${gone.status} had=${had.length} kept=${kept.length}`);

} catch (e) {
  check('(stopped early)', false, e.stack.split('\n').slice(0, 2).join(' '));
} finally {
  stub.close(); calStub.close();
}

console.log(results.join('\n'));
const failed = results.filter((r) => !r.startsWith('PASS')).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
