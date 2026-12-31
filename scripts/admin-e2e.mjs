// Admin dashboard walkthrough in headless Chrome, against a running server with MySQL.
// It changes data, so it only runs against a separate test server and test database, never the real one:
//   npm run db                                                  (terminal 1)
//   CRADLEWELL_FIXED_CLOCK=1 CRADLEWELL_MAIL_TEST=1 MYSQL_DATABASE=cradlewell_test PORT=5198 node server.mjs    (terminal 2)
//   (CRADLEWELL_MAIL_TEST=1: sign-up codes are not emailed; the test reads them from the test server)
//   BASE=http://localhost:5198 npm run test:admin               (terminal 3)
// Afterwards: MYSQL_DATABASE=cradlewell_test npm run db:reset
import { readFileSync } from 'node:fs';
import { open } from './cdp.mjs';

const OUT = process.argv[2];
if (!process.env.BASE || /:5173(\/|$)/.test(process.env.BASE)) {
  console.error('Refusing to run: this test changes data. Start a test server (see the top of scripts/admin-e2e.mjs) and set BASE to it.');
  process.exit(1);
}
const BASE = process.env.BASE.replace(/\/$/, '');
const ENV = readFileSync('.env.local', 'utf8');
const EMAIL = process.env.ADMIN_EMAIL || ENV.match(/^ADMIN_EMAIL=(.*)$/m)?.[1];
const PW = process.env.ADMIN_PASSWORD || ENV.match(/^ADMIN_PASSWORD="?(.*?)"?\s*$/m)?.[1];
const type = (sel, v) => p.evaluate(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const p = await open({ width: 1440, height: 960, port: 9334 });
const results = [];
const check = (name, cond, extra = '') => results.push((cond ? 'PASS  ' : 'FAIL  ') + name + (cond ? '' : `   [${String(extra).slice(0, 300)}]`));
const step = async (name, fn) => { try { await fn(); } catch (e) { results.push(`ERROR ${name}: ${e.message}`); } };
const t = () => p.text();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { if (OUT) await p.screenshot(`${OUT}/${name}.png`); };
// A board cell by its label, e.g. cell('Suma P.', 'Fri, 4 Dec'): the board's first day can move, so never by position.
const cell = (nurse, day) => `document.querySelector('button.cell[aria-label^="${nurse}, ${day} "]')`;
const api = (path, method = 'GET', body) => p.evaluate(`fetch('/api${path}', { method: '${method}', headers: {'Content-Type':'application/json'}, body: ${body ? `'${JSON.stringify(body)}'` : 'undefined'} }).then(r => r.json())`);

// The demo database starts with every nurse free. This test needs nurses at work, so it books them first through
// the test servers' set-up route (PUT /api/admin/customers/:id/state): families themselves can only book through the
// server's booking actions, never by writing bookings.
const datesFrom = (from, to) => { const out = []; for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() !== 0) out.push(d.toISOString().slice(0, 10)); return out; };
const login = await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PW }) });
const COOKIE = (login.headers.get('set-cookie') ?? '').split(';')[0];
const http = async (path, method = 'GET', body) => (await fetch(`${BASE}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: COOKIE }, body: body && JSON.stringify(body) })).json();
// [bookingId, family, nurse, from, to, shift, start, end, package, amount, booked on]
const NURSING = [
  ['EXT-1', 'CW-C-0101', 'CW-N-002', '2026-12-07', '2026-12-09', 'day', '09:00', '17:00', 'trial-3', 10000, '2026-11-28'],
  ['EXT-2', 'CW-C-0105', 'CW-N-003', '2026-12-07', '2026-12-15', 'day', '09:00', '17:00', 'weekly-day', 15000, '2026-11-29'],
  ['EXT-3', 'CW-C-0103', 'CW-N-004', '2026-12-10', '2026-12-12', 'day', '09:00', '17:00', 'trial-3', 10000, '2026-12-01'],
  ['EXT-4', 'CW-C-0104', 'CW-N-005', '2026-12-14', '2026-12-19', 'day', '09:00', '17:00', 'weekly-day', 15000, '2026-12-02'],
  ['EXT-5', 'CW-C-0106', 'CW-N-007', '2026-11-30', '2026-12-05', 'day', '09:00', '17:00', 'weekly-day', 15000, '2026-11-26'],
  ['EXT-6', 'CW-C-0102', 'CW-N-002', '2026-12-01', '2026-12-03', 'night', '21:00', '06:00', 'trial-3', 10000, '2026-11-27'],
];
for (const [id, cid, nurseId, from, to, shiftType, start, end, packageId, amount, created] of NURSING) {
  const { customer: d } = await http(`/app/state?customer=${cid}`);
  const dates = datesFrom(from, to);
  const title = `Newborn Nursing — ${shiftType === 'night' ? 'Night' : 'Day'} shift`;
  d.bookings = [...(d.bookings ?? []), {
    id, type: 'nursing', customerId: cid, serviceId: 'newborn-nursing', proId: nurseId, packageId, optionLabel: packageId === 'trial-3' ? '3-Day Trial' : 'Weekly Day Care',
    sessionsTotal: dates.length, amount, start: from, end: to, dates, shiftType, shiftStart: start, shiftEnd: end, address: d.addresses[0],
    status: 'confirmed', paymentStatus: 'paid', assignmentStatus: 'confirmed', createdAt: created, paymentId: `P-${id}`,
  }];
  d.sessions = [...(d.sessions ?? []), ...dates.map((date, k) => ({ id: `${id}-S${k + 1}`, bookingId: id, customerId: cid, proId: nurseId, serviceId: 'newborn-nursing', title, date, start, end, mode: 'home', status: 'confirmed', seq: k + 1, of: dates.length }))];
  d.payments = [...(d.payments ?? []), { id: `P-${id}`, bookingId: id, customerId: cid, amount, method: 'UPI', status: 'paid', date: created, invoiceNo: `INV-${id}` }];
  d.nurseShifts = [...(d.nurseShifts ?? []).filter((s) => s.customerId === cid), ...dates.map((date) => ({ nurseId, date, start, end, shiftType, customerId: cid, bookingId: id }))];
  const saved = await http(`/admin/customers/${cid}/state`, 'PUT', { db: d });
  if (!saved.ok) throw new Error(`Could not book ${id}: ${JSON.stringify(saved).slice(0, 200)}`);
}

await p.goto(`${BASE}/admin`);
await sleep(600);
await step('login', async () => {
  check('01 Login screen', (await t()).includes('Forgot password?'));
  await type('input[type=email]', EMAIL); await type('input[type=password]', 'wrong');
  await p.click('Sign in'); await sleep(900);
  check('    Wrong password refused', (await t()).includes('Wrong email or password.'));
  await type('input[type=password]', PW);
  await p.click('Sign in'); await sleep(1200);
  check('    Signed in to Overview', (await t()).includes("Today's care schedule"));
  // Deepa is on leave for the rest of the month.
  await api('/admin/pros/CW-N-006/leave', 'POST', { from: '2026-12-03', to: '2026-12-31', reason: 'Leave' });
  await p.goto(`${BASE}/admin#/`); await sleep(1200);
});

await step('overview', async () => {
  const x = await t();
  check('02 KPIs', ['Registered families', 'Paid', 'Unpaid', 'Nurse visits today', 'Expert sessions today', 'Collected today'].every((k) => x.includes(k)), x.slice(0, 400));
  // Fixed clock: Thu 3 Dec, 3:52 PM. Suma's day shift started at 9:00 with no check-in; Lakshmi's night shift starts at 9:00 PM.
  const today = x.slice(x.indexOf("Today's care schedule"));
  check('    Care schedule: late nurse and later today', today.includes('Suma P.') && today.includes('Family: Meghna Das') && today.includes('6 h 52 min late') && today.includes('Not checked in')
    && today.includes('Lakshmi K.') && today.includes('Family: Fatima Khan') && today.includes('9:00 PM – 6:00 AM'), today.slice(0, 400));
  check('    Package sales table', ['Package sales', 'Pregnancy care', 'Nurse only', 'Nurse + Expert'].every((k) => x.includes(k)));
  check('    Action needed: enquiry and care ending soon', x.includes('Nursing enquiries') && x.includes('Nursing care ending soon'));
  await shot('a01-overview');
});

await step('absence → backup', async () => {
  await p.hash('/nurses'); await sleep(600);
  const x = await t();
  check('03 Availability board: booked days blocked', x.includes('Kavitha') && (await p.evaluate('document.querySelectorAll(".cell.needs_cover").length')) === 0 && (await p.evaluate('document.querySelectorAll(".cell.booked").length')) > 10);
  // The board shows 1–15 December; Deepa is on leave from the 3rd.
  const deepa = await p.evaluate('[...document.querySelectorAll("tbody tr")].find(r => r.innerText.includes("Deepa N.")).querySelectorAll(".cell.leave").length');
  check('    Deepa on leave all month', deepa === 13, deepa);
  await shot('a02-board');
  // Suma (Meghna's nurse) cannot come tomorrow.
  await p.evaluate(`${cell('Suma P.', 'Fri, 4 Dec')}.click()`);
  await sleep(300);
  check('04 Day panel for Suma, Fri 4 Dec', (await t()).includes('Suma P. · Friday, 4 December') && (await t()).includes('Mark absent'));
  await p.click('Mark absent and find backup'); await sleep(900);
  const c = await t();
  const at = c.indexOf('is away but still booked');
  check('    Backup suggested: the best free nurse, with a link to the others', at > 0 && c.includes('Reshma S.') && c.includes('Free on every day') && c.includes('See all 4 free nurses'), c.slice(at - 20, at + 500));
  await shot('a03-backup');
  await p.click('See all 4 free nurses'); await sleep(300);
  const all = await p.evaluate('[...document.querySelectorAll(".scrim")].pop().innerText');
  // Only the best group is listed: the 4 nurses free that day (Lakshmi is booked, Deepa on leave).
  check('    Full list: every free nurse', all.includes('Free on every day (4)') && ['Reshma S.', 'Priya R.', 'Asha V.', 'Sneha M.'].every((x) => all.includes(x)) && !all.includes('Deepa N.') && !all.includes('Lakshmi K.'), all.slice(0, 500));
  await shot('a03b-all-nurses');
  // Send any free nurse from the full list (here Reshma), then confirm.
  await p.evaluate('[...document.querySelectorAll(".scrim")].pop().querySelectorAll(".cand").forEach(r => { if (r.innerText.includes("Reshma S.")) r.querySelector("button").click(); })');
  await sleep(300);
  await p.click('Send', '.ask-box button'); await sleep(1200);
  check('    Any free nurse can be sent from the full list', (await api('/app/state?customer=CW-C-0106')).customer.nurseShifts.some((x) => x.date === '2026-12-04' && x.nurseId === 'CW-N-004'));
  await p.evaluate('document.querySelector(".scrim .icon-btn")?.click()'); await sleep(600);
  const backup = await p.evaluate(`${cell('Reshma S.', 'Fri, 4 Dec')}.className`);
  check('    Reshma S. now blocked as backup on 4 Dec', backup.includes('cover'), backup);
  const absent = await p.evaluate(`${cell('Suma P.', 'Fri, 4 Dec')}.className`);
  check('    Suma shows absent', absent.includes('absent'), absent);
  const fam = await api('/app/state?customer=CW-C-0106');
  check('    Family notified in the app', fam.customer.notifications[0].title === 'Backup nurse arranged' && fam.customer.notifications[0].body.includes('Reshma S. will cover for Suma P.'), JSON.stringify(fam.customer.notifications[0]));
});

await step('auto-assign', async () => {
  // Reshma (Ritu, 10–12 Dec) away for two days: auto-assign from the Overview.
  await api('/admin/pros/CW-N-004/leave', 'POST', { from: '2026-12-10', to: '2026-12-11', kind: 'absence', reason: 'Family emergency' });
  await p.hash('/'); await sleep(900);
  const ov = await t();
  const need = ov.slice(ov.indexOf('Backup nurse required'), ov.indexOf('Action needed'));
  check('05 Overview: cover needed for Ritu', need.includes('Reshma S.') && need.includes('Ritu Verma') && need.includes('10–11 December'), need.slice(0, 400));
  await shot('a04-cover-needed');
  await p.click('Auto-assign all'); await sleep(300);
  await p.click('Send', '.ask-box button'); await sleep(1500);
  const cover = await api('/admin/cover');
  check('    Auto-assign covered every shift', Array.isArray(cover) && cover.length === 0, JSON.stringify(cover).slice(0, 200));
  const ritu = await api('/app/state?customer=CW-C-0103');
  const moved = ritu.customer.nurseShifts.filter((s) => s.originalNurseId === 'CW-N-004');
  check('    Two shifts moved to a backup nurse', moved.length === 2 && moved.every((s) => s.nurseId !== 'CW-N-004'), JSON.stringify(moved));
});

// Nurses and experts are edited in a pop-up (.modal) opened from their lists.
let rekhaId = null;
await step('team', async () => {
  await p.hash('/nurse-list'); await sleep(800);
  const team = await t();
  check('06 Nurses list', ['7 nurses', 'Priya R.', 'Lakshmi K.', 'Suma P.'].every((n) => team.includes(n)), team.slice(0, 300));
  await p.click('Add nurse'); await sleep(400);
  // Fill the form.
  await p.evaluate(`(() => {
    const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    const field = (label) => [...document.querySelectorAll('.modal label.f')].find(l => l.innerText.startsWith(label)).querySelector('input, textarea');
    set(field('Full name'), 'Rekha T.');
    set(field('Qualification'), 'B.Sc. Nursing');
    set(field('Experience'), '5');
    set(field('Phone'), '98450 12345');
    set(field('Email'), 'rekha.t@example.net');
    set(field('About'), 'Calm and experienced with newborn routines.');
  })()`);
  // Photo: a generated 200x200 JPEG through the real upload path.
  await p.evaluate(`(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 200, height: 200 }); const g = c.getContext('2d');
    g.fillStyle = '#C9A8E3'; g.fillRect(0, 0, 200, 200); g.fillStyle = '#79549E'; g.beginPath(); g.arc(100, 80, 40, 0, 7); g.fill();
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg'));
    const input = document.querySelector('.modal input[type=file]'); const dt = new DataTransfer(); dt.items.add(new File([blob], 'rekha.jpg', { type: 'image/jpeg' }));
    input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(1200);
  check('    Photo uploaded and previewed', await p.evaluate('!!document.querySelector(".modal img.avatar[src*=uploads]")'));
  check('    Nurse form: ID box instead of designation', await p.evaluate("[...document.querySelectorAll('.modal label.f')].some(l => l.innerText.startsWith('Nurse ID')) && ![...document.querySelectorAll('.modal label.f')].some(l => l.innerText.startsWith('Designation'))"));
  await shot('a05-add-nurse');
  await p.click('Add', '.modal button.primary'); await sleep(1200);
  const rekha0 = (await api('/admin/pros')).pros.find((x) => x.name === 'Rekha T.');
  rekhaId = rekha0?.id;
  check('07 New nurse saved and listed', (await t()).includes('Rekha T.') && (await t()).includes('8 nurses') && /^CW-N-\d+$/.test(rekhaId ?? ''), rekhaId);
  const app = await api('/app/state?customer=CW-C-0001');
  const rekha = app.shared.pros.find((x) => x.name === 'Rekha T.');
  check('    Available to the app with photo and fields', rekha && rekha.photo.startsWith('assets/uploads/') && !('serviceAreas' in rekha) && rekha.shiftTypes[0] === 'day', JSON.stringify(rekha));

  await p.hash('/expert-list'); await sleep(800);
  await p.evaluate('[...document.querySelectorAll("tbody tr")].find(r => r.innerText.includes("Meera S.")).click()'); await sleep(500);
  // No Cal.com link yet: she is on the Cradlewell calendar. Choose Cal.com to give her one.
  check('    Expert without a Cal.com link: on the Cradlewell calendar, no Cal.com box', await p.evaluate(`[...document.querySelectorAll('.modal [role=radio]')].find((b) => b.innerText === 'Cradlewell calendar')?.getAttribute('aria-checked') === 'true' && !document.querySelector('.modal input[type=url]')`));
  await p.evaluate(`[...document.querySelectorAll('.modal [role=radio]')].find((b) => b.innerText === 'Cal.com / Hashboard').click()`); await sleep(200);
  await p.evaluate(`(() => { const el = document.querySelector('.modal input[type=url]'); el.value = 'https://cal.com/meera/lactation'; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  // Phone and email are required: the sample expert has none yet.
  await p.click('Save changes'); await sleep(600);
  check('    Phone and email are required', (await t()).includes('Phone and email are required.'));
  await p.evaluate(`(() => {
    const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    set(document.querySelector('.modal input[type=tel]'), '9845012346'); set(document.querySelector('.modal input[type=email]'), 'meera@example.net');
  })()`);
  // One-to-one sessions need the expert's Cal.com link (they set their own times there); no fixed slot times in the form.
  const setUrl = (v) => p.evaluate(`(() => { const el = document.querySelector('.modal input[type=url]'); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await setUrl('');
  const noCalForm = await p.evaluate('document.querySelector(".modal").innerText');
  await p.click('Save changes'); await sleep(600);
  check('    Without a Cal.com link: not saved, asked for the link; no fixed slot times shown',
    (await t()).includes("Add the expert's Cal.com or Hashboard booking link") && !noCalForm.includes('Slot start times') && noCalForm.includes('Calendar'));
  await setUrl('https://cal.com/meera/lactation');
  const form = await p.evaluate('document.querySelector(".modal").innerText');
  check('    Expert with a Cal.com link: no fixed timing or leave', !form.includes('Availability (demo calendar)') && !form.includes('Leave and absence') && form.includes('Families book from this Cal.com calendar'));
  await shot('a06-edit-expert');
  await p.click('Save changes'); await sleep(1000);
  check('08 Expert Cal.com link saved', (await api('/admin/pros')).pros.find((x) => x.id === 'CW-E-002').calUrl === 'https://cal.com/meera/lactation');
});

await step('experts calendar', async () => {
  await p.hash('/experts'); await sleep(900);
  const x = await t();
  check('09 Expert calendar: open, booked and leave days', ['1 – 15', 'Open', 'Booked', 'Off / leave', 'Meera S.', 'Leave'].every((k) => x.includes(k)), x.slice(0, 300));
  check('    Booked slots shown', (await p.evaluate('document.querySelectorAll(".xb").length')) >= 3);
  await shot('a07-experts');
});

await step('new nurse in the customer app', async () => {
  // The app with the server needs a signed-in family: make (or sign into) a test account first.
  await p.evaluate(`(async () => {
    const post = (path, body) => fetch('/api/app/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    await fetch('/api/app/test/code?mobile=9123400001', { method: 'DELETE' });
    await post('otp/start', { mobile: '9123400001' });
    const { code } = await fetch('/api/app/test/code?mobile=9123400001').then((r) => r.json());
    let s = await post('otp/verify', { mobile: '9123400001', code });
    if (s.needsProfile) s = await post('otp/signup', { signupToken: s.signupToken, name: 'Test Family', email: 'family.e2e@example.net' });
    localStorage.setItem('cradlewell:session', JSON.stringify(s));
  })()`);
  await p.goto(`${BASE}/#/home`); await sleep(2500);
  await p.hash(`/pro/${rekhaId}`); await sleep(500);
  const x = await p.text();
  check('12 App shows the nurse added in the dashboard (real profile, no sample label)', x.includes('Rekha T.') && x.includes('Calm and experienced with newborn routines.') && !x.includes('Fictional demonstration profile') && !x.includes('Sample profile'), x.slice(0, 300));
  // The profile page no longer shows the sample label; lists and checkout still do, from this flag.
  const priya = (await api('/app/state?customer=CW-C-0001')).shared.pros.find((x) => x.id === 'CW-N-001');
  check('    Built-in sample nurses keep the sample flag', priya?.sample === true, JSON.stringify(priya?.sample));
  await p.goto(`${BASE}/admin#/`); await sleep(800);
});

await step('remove account', async () => {
  // Refused while upcoming work is assigned.
  const meera = await api('/admin/pros/CW-E-002', 'DELETE');
  check('13 Remove refused while sessions are upcoming', /upcoming session/.test(meera.error ?? ''), JSON.stringify(meera));
  // Remove Rekha (no bookings) with the button in her pop-up.
  await p.hash('/nurse-list'); await sleep(800);
  await p.evaluate('[...document.querySelectorAll("tbody tr")].find(r => r.innerText.includes("Rekha T.")).click()'); await sleep(500);
  await p.click('Remove account', '.modal button'); await sleep(200);
  await shot('a10-remove');
  await p.click('Yes, remove account'); await sleep(1200);
  check('    Removed from the database and the list', !(await t()).includes('Rekha T.') && !(await api('/admin/pros')).pros.some((x) => x.name === 'Rekha T.'));
  // Ananya has only past sessions and is the only coordinator: she can still be removed, with a warning
  // that no one offers free consultations now. History keeps her name. Then a new coordinator is added.
  const out = await api('/admin/pros/CW-E-001', 'DELETE');
  check('    The only expert of a service can be removed; the dashboard is told the service has no expert now', out.ok && out.noExpert?.join() === 'Free Care Consultation', JSON.stringify(out));
  await api('/admin/pros', 'POST', { role: 'coordinator', name: 'Test Coordinator', designation: 'Care Coordinator', phone: '9845012347', email: 'coord@example.net', services: ['free-consult'], workDays: [1, 2, 3, 4, 5, 6], slots: ['10:00'] });
  const fam = await api('/app/state?customer=CW-C-0101');
  check('    Family data keeps the name on the booking', fam.customer.bookings.some((b) => b.proId === 'CW-E-001' && b.proName === 'Ananya S.'));
});

await step('payments', async () => {
  await p.hash('/payments'); await sleep(900);
  const x = await t();
  // The nursing bookings made at the top: EXT-4 (Divya Menon, Weekly Day Care, ₹15,000) is in the list with its invoice.
  check('11 Payments', ['Collected, all time', 'Refunded, all time', 'EXT-4', 'Divya Menon', '₹15,000', 'Invoice'].every((k) => x.includes(k)), x.slice(0, 400));
  await shot('a09-payments');
});

await step('restore a removed service', async () => {
  await api('/admin/services/prenatal-yoga', 'DELETE');
  await p.hash('/services'); await sleep(900);
  const x = await t();
  check('13 A removed service is listed under Removed services', x.includes('Removed services') && x.slice(x.indexOf('Removed services')).includes('Prenatal Yoga'), x.slice(-400));
  await p.click('Restore Prenatal Yoga', 'button'); await sleep(900);
  const back = (await api('/admin/services')).services.find((s) => s.id === 'prenatal-yoga');
  const y = await t();
  check('    Restore brings it back for families', back && !back.removed && !y.includes('Removed services'), JSON.stringify(back).slice(0, 120));
});

await step('sessions and prices of a built-in service', async () => {
  await p.hash('/services'); await sleep(900);
  await p.click('Lactation Consultation', 'tr'); await sleep(500);
  const form = await p.evaluate(`document.querySelector('.modal')?.innerText ?? ''`);
  check('15 A built-in service opens with its booking options to edit', form.includes('Booking options') && form.includes('+ Add option'), form.slice(0, 300));
  await p.click('Cancel', '.modal button'); await sleep(300);
  const before = (await api('/admin/services')).services.find((s) => s.id === 'lactation');
  const meeraPrice = async () => (await api('/admin/pros')).pros.find((x) => x.id === 'CW-E-002').prices;
  const own = await meeraPrice();
  const put = await api('/admin/services/lactation', 'PUT', { name: before.name, short: before.short, about: before.about,
    options: [{ ...before.options[0], price: 1200 }, before.options[1], { label: '5 sessions (1-to-1)', sessions: 5, duration: 45, price: 4500 }] });
  const after = (await api('/admin/services')).services.find((s) => s.id === 'lactation');
  check('    Saved: the price changes, an option keeps its ID and a new one is added', put.id === 'lactation' && after.options.map((o) => `${o.id}:${o.sessions}:${o.price}`).join()
    === `${before.options[0].id}:1:1200,${before.options[1].id}:${before.options[1].sessions}:${before.options[1].price},lactation-o1:5:4500`, JSON.stringify(after.options));
  const fam = (await api('/app/state?customer=CW-C-0101')).shared;
  const shared = fam.services.find((s) => s.id === 'lactation');
  const meera = await meeraPrice();
  check('    The app gets the new options, and an expert on the standard price moves with it', shared?.options?.length === 3
    && meera[before.options[0].id] === (own[before.options[0].id] === before.options[0].price ? 1200 : own[before.options[0].id]) && meera['lactation-o1'] === 4500, JSON.stringify({ shared: shared?.options, meera }));
  const bad = await api('/admin/services/lactation', 'PUT', { name: before.name, short: before.short, options: [{ label: 'Free', sessions: 1, duration: 45, price: 0 }] });
  check('    A price below ₹1 is refused', /price/.test(bad.error ?? ''), JSON.stringify(bad));
  await api('/admin/services/lactation', 'PUT', { name: before.name, short: before.short, about: before.about, options: before.options });
  const back = await meeraPrice();
  check('    Putting the old options back drops the added one', !('lactation-o1' in back) && back[before.options[0].id] === own[before.options[0].id], JSON.stringify(back));
});

await step('shift timings in a package', async () => {
  await p.hash('/packages'); await sleep(900);
  await p.click('15-Day Care', 'tr'); await sleep(500);
  const modal = () => p.evaluate(`document.querySelector('.modal')?.innerText ?? ''`);
  check('12 A nursing package shows its day and night shift timings, ticked', await p.evaluate(`(() => { const m = document.querySelector('.modal'); return !!m
    && m.innerText.includes('Day shift timings') && m.innerText.includes('Night shift timings') && [...m.querySelectorAll('label.check')].some((l) => l.innerText.includes('9:00 AM') && l.querySelector('input').checked); })()`), await modal());
  await type('input[aria-label="New day timing starts"]', '14:00'); await type('input[aria-label="New day timing ends"]', '18:00');
  await p.click('+ Add', '.modal button'); await sleep(200);
  await shot('a10-package-timings');
  await p.click('Save changes'); await sleep(900);
  const saved = (await api('/admin/package-list')).shiftTimings.day.find((t) => t.start === '14:00' && t.end === '18:00');
  check('    A timing added in the package is saved for that package only', saved?.packages?.join() === 'care-15', JSON.stringify(saved));
  await p.click('15-Day Care', 'tr'); await sleep(500);
  await p.click('Delete 2:00 PM – 6:00 PM', '.modal button'); await sleep(300);
  await p.click('Delete', 'button.danger-solid'); await sleep(300);
  await p.click('Save changes'); await sleep(900);
  const gone = !(await api('/admin/package-list')).shiftTimings.day.some((t) => t.start === '14:00' && t.end === '18:00');
  check('    A timing can be deleted from the package form', gone);
});

// A nurse who signed up in the nurse app (the nurse server's nurse_accounts in this database): Approve adds her to the
// nurses at once with the details she sent, and marks her account approved; a second Approve is refused. A request from
// a mobile number that is already a nurse's links to her instead of adding her twice.
await step('nurse sign-up approval', async () => {
  const mysql = (await import('mysql2/promise')).default;
  const { config } = await import('../server/db.mjs');
  const c = await mysql.createConnection(config);
  try {
    await c.query(`CREATE TABLE IF NOT EXISTS nurse_accounts (id INT AUTO_INCREMENT PRIMARY KEY, phone CHAR(10) NOT NULL UNIQUE, nurse_id VARCHAR(20) NULL UNIQUE,
      status VARCHAR(10) NOT NULL DEFAULT 'new', profile_json TEXT NULL, aadhaar VARCHAR(200) NULL, note VARCHAR(200) NULL, applied_change INT NULL,
      created_at DATETIME NOT NULL, submitted_at DATETIME NULL, decided_at DATETIME NULL)`);
    await c.query(`CREATE TABLE IF NOT EXISTS nurse_account_files (id INT AUTO_INCREMENT PRIMARY KEY, path VARCHAR(220) NOT NULL UNIQUE, account_id INT NOT NULL,
      kind VARCHAR(10) NOT NULL, disk VARCHAR(80) NOT NULL, name VARCHAR(160) NOT NULL, type VARCHAR(120) NOT NULL, size INT NOT NULL, created_at DATETIME NOT NULL)`);
    const profile = { fullName: 'Lakshmi Approve', email: 'lakshmi.approve@example.com', qualification: 'GNM', experience: '4', specialization: 'Newborn care' };
    const [ins] = await c.query("INSERT INTO nurse_accounts (phone, status, profile_json, created_at, submitted_at) VALUES ('9000011122', 'pending', ?, NOW(), NOW())", [JSON.stringify(profile)]);
    const listed = await http('/admin/nurse-requests');
    const ok = await http(`/admin/nurse-requests/${ins.insertId}/approve`, 'POST', {});
    const pros = (await http('/admin/pros')).pros ?? [];
    const n = pros.find((x) => x.id === ok.id);
    const [[acc]] = await c.query('SELECT status, nurse_id FROM nurse_accounts WHERE id = ?', [ins.insertId]);
    check('14 Approving a nurse who signed up in the nurse app adds her to Nurses at once, with what she sent, and approves her account',
      listed.some?.((r) => r.id === ins.insertId) && /^CW-N-\d+$/.test(ok.id ?? '') && n?.name === 'Lakshmi Approve' && n.role === 'nurse' && n.phone === '9000011122'
        && n.email === 'lakshmi.approve@example.com' && n.qualification === 'GNM' && n.experience === 4 && n.active !== false
        && acc.status === 'approved' && acc.nurse_id === ok.id, `${JSON.stringify(ok)} ${JSON.stringify(n)} ${JSON.stringify(acc)}`);
    const again = await http(`/admin/nurse-requests/${ins.insertId}/approve`, 'POST', {});
    const app = (await http('/app/state?customer=CW-C-0101')).shared?.pros ?? [];
    check('    Families see her in the app; approving twice is refused', /already answered/.test(again.error ?? '') && app.some((x) => x.id === ok.id), `${JSON.stringify(again)} ${app.length}`);
    // A nurse the care team added by hand (no nurse app yet) signs up with her own number: linked, not added twice.
    const knownPhone = '9000011144';
    const hand = await http('/admin/pros', 'POST', { role: 'nurse', name: 'Kamala Byhand', phone: knownPhone, email: 'kamala.byhand@example.com', designation: 'Newborn Nurse', shiftTypes: ['day'] });
    const known = { id: hand.id, name: 'Kamala Byhand' };
    const [dup] = await c.query("INSERT INTO nurse_accounts (phone, status, profile_json, created_at, submitted_at) VALUES (?, 'pending', ?, NOW(), NOW())",
      [knownPhone, JSON.stringify({ ...profile, fullName: known.name, email: 'other.mail@example.com' })]);
    const linked = await http(`/admin/nurse-requests/${dup.insertId}/approve`, 'POST', {});
    const count = ((await http('/admin/pros')).pros ?? []).filter((x) => x.role === 'nurse').length;
    check('    A request from a nurse already here is linked to her, not added twice', linked.id === known.id && count === pros.filter((x) => x.role === 'nurse').length + 1, `${JSON.stringify(linked)} ${count}`);
  } finally { await c.end(); }
});

const errors = p.errors.filter((e) => !/favicon|Unauthorized|Conflict/.test(e)); // 401/409 come from the deliberate wrong-password and refused-removal checks
console.log(results.join('\n'));
console.log(`\n${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed${errors.length ? `, JS errors: ${errors.join(' | ')}` : ''}`);
await p.close();
