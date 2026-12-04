// Admin dashboard walkthrough in headless Chrome, against a running server with MySQL.
// It changes data, so it only runs against a separate test server and test database, never the real one:
//   npm run db                                                  (terminal 1)
//   CRADLEWELL_FIXED_CLOCK=1 MYSQL_DATABASE=cradlewell_test PORT=5198 node server.mjs    (terminal 2)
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
const PW = process.env.ADMIN_PASSWORD || ENV.match(/^ADMIN_PASSWORD=(.*)$/m)?.[1];
const type = (sel, v) => p.evaluate(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const p = await open({ width: 1440, height: 960, port: 9334 });
const results = [];
const check = (name, cond, extra = '') => results.push((cond ? 'PASS  ' : 'FAIL  ') + name + (cond ? '' : `   [${String(extra).slice(0, 300)}]`));
const step = async (name, fn) => { try { await fn(); } catch (e) { results.push(`ERROR ${name}: ${e.message}`); } };
const t = () => p.text();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { if (OUT) await p.screenshot(`${OUT}/${name}.png`); };
const api = (path, method = 'GET', body) => p.evaluate(`fetch('/api${path}', { method: '${method}', headers: {'Content-Type':'application/json'}, body: ${body ? `'${JSON.stringify(body)}'` : 'undefined'} }).then(r => r.json())`);

await p.goto(`${BASE}/admin`);
await sleep(600);
await step('login', async () => {
  check('01 Login screen', (await t()).includes('Sign in to manage nurses, experts and bookings.'));
  await type('input[type=email]', EMAIL); await type('input[type=password]', 'wrong');
  await p.click('Sign in'); await sleep(900);
  check('    Wrong password refused', (await t()).includes('Wrong email or password.'));
  await type('input[type=password]', PW);
  await p.click('Sign in'); await sleep(1200);
  check('    Signed in to Overview', (await t()).includes("Today's schedule"));
});

await step('overview', async () => {
  const x = await t();
  check('02 KPIs', ['Sessions today', 'Nurses on duty today', 'Active nursing plans', 'Revenue this month', 'Needs action'].every((k) => x.includes(k)));
  check('    Today: home visits and online sessions', x.includes('Suma P. · Meghna Das (Indiranagar)') && x.includes('Lakshmi K. · Fatima Khan') && x.includes('Ananya S. · Kavitha Rao'));
  check('    Action needed: enquiry and care ending soon', x.includes('Nursing enquiries') && x.includes('Nursing care ending soon'));
  check('    Charts', x.includes('New bookings, last 14 days') && x.includes('Revenue by service') && (await p.evaluate('document.querySelectorAll(".chart rect").length')) === 28);
  await shot('a01-overview');
});

await step('absence → backup', async () => {
  await p.hash('/nurses'); await sleep(600);
  const x = await t();
  check('03 Availability board: booked days blocked', x.includes('Kavitha') && (await p.evaluate('document.querySelectorAll(".cell.needs_cover").length')) === 0 && (await p.evaluate('document.querySelectorAll(".cell.booked").length')) > 10);
  check('    Deepa on leave all month', (await p.evaluate('[...document.querySelectorAll("tbody tr")].find(r => r.innerText.includes("Deepa N.")).querySelectorAll(".cell.leave").length')) === 14);
  await shot('a02-board');
  // Suma (Meghna's nurse) cannot come tomorrow.
  await p.evaluate('[...document.querySelectorAll("tbody tr")].find(r => r.innerText.includes("Suma P.")).querySelectorAll(".cell")[1].click()');
  await sleep(300);
  check('04 Day panel for Suma, Fri 4 Dec', (await t()).includes('Suma P. · Friday, 4 December') && (await t()).includes('Mark absent'));
  await p.click('Mark absent and find backup'); await sleep(900);
  const c = await t();
  check('    Backup suggestions shown (free nurses in Indiranagar)', c.includes('Suma P. absent') && c.includes('Priya R.') && c.includes('Free on every day') && c.includes('See all 6 nurses'), c.slice(c.indexOf('Suma P. absent'), c.indexOf('Suma P. absent') + 500));
  await shot('a03-backup');
  await p.click('See all 6 nurses'); await sleep(300);
  const all = await t();
  check('    Full list: every nurse, grouped, with reasons', ['Free on every day', 'Not available', 'Reshma S.', 'Asha V.', 'On leave on 4 December'].every((x) => all.includes(x)), all.slice(-700));
  await shot('a03b-all-nurses');
  // Send any free nurse from the full list (here Reshma).
  await p.evaluate('[...document.querySelectorAll(".scrim")].pop().querySelectorAll(".cand").forEach(r => { if (r.innerText.includes("Reshma S.")) r.querySelector("button").click(); })');
  await sleep(1200);
  check('    Any free nurse can be sent from the full list', (await api('/app/state?customer=CW-C-0106')).customer.nurseShifts.some((x) => x.date === '2026-12-04' && x.nurseId === 'CW-N-004'));
  await p.evaluate('document.querySelector(".scrim .icon-btn")?.click()'); await sleep(600);
  const cell = await p.evaluate('[...document.querySelectorAll("tbody tr")].find(r => r.innerText.includes("Reshma S.")).querySelectorAll(".cell")[1].className');
  check('    Reshma S. now blocked as backup on 4 Dec', cell.includes('cover'), cell);
  const absent = await p.evaluate('[...document.querySelectorAll("tbody tr")].find(r => r.innerText.includes("Suma P.")).querySelectorAll(".cell")[1].className');
  check('    Suma shows absent', absent.includes('absent'), absent);
  const fam = await api('/app/state?customer=CW-C-0106');
  check('    Family notified in the app', fam.customer.notifications[0].title === 'Backup nurse arranged' && fam.customer.notifications[0].body.includes('Reshma S. will come instead'), JSON.stringify(fam.customer.notifications[0]));
});

await step('auto-assign', async () => {
  // Reshma (Ritu, 10–12 Dec) away for two days: auto-assign from the Overview.
  await api('/admin/pros/CW-N-004/leave', 'POST', { from: '2026-12-10', to: '2026-12-11', kind: 'absence', reason: 'Family emergency' });
  await p.hash('/'); await sleep(900);
  check('05 Overview: cover needed for Ritu', (await t()).includes('Reshma S. absent') && (await t()).includes('Ritu Verma'));
  await shot('a04-cover-needed');
  await p.click('Auto-assign all'); await sleep(1500);
  const cover = await api('/admin/cover');
  check('    Auto-assign covered every shift', Array.isArray(cover) && cover.length === 0, JSON.stringify(cover).slice(0, 200));
  const ritu = await api('/app/state?customer=CW-C-0103');
  const moved = ritu.customer.nurseShifts.filter((s) => s.originalNurseId === 'CW-N-004');
  check('    Two shifts moved to a backup nurse', moved.length === 2 && moved.every((s) => s.nurseId !== 'CW-N-004'), JSON.stringify(moved));
});

await step('messages', async () => {
  const m = await api('/admin/messages');
  const fam = m.items.find((x) => x.kind === 'family' && x.toName === 'Meghna Das');
  check('05b Family message logged as delivered in the app, with the backup nurse details', fam?.status === 'delivered' && fam.body.includes('About Reshma S.'), JSON.stringify(fam));
  const reshma = m.items.find((x) => x.toId === 'CW-N-004' && x.subject === 'Backup shift for you' && x.body.includes('Meghna Das'));
  check('    Backup nurse message: family, address, phone, times', !!reshma && ['Address:', 'Family phone:', 'day shift'].every((k) => reshma.body.includes(k)) && reshma.status === 'to_send', JSON.stringify(reshma));
  const suma = m.items.filter((x) => x.toId === 'CW-N-007').map((x) => x.subject);
  check('    Absent nurse told twice: marked absent, then who covers', suma.includes('Marked absent') && suma.includes('Your shifts are covered'), JSON.stringify(suma));
  await p.hash('/messages'); await sleep(800);
  const x = await t();
  check('    Messages page: to-send list and sidebar count', x.includes(`Needs attention (${m.toSend + m.alerts})`) && x.includes('Add a phone number for') && (await p.evaluate('document.querySelector(".nav .count")?.innerText')) === String(m.toSend + m.alerts), x.slice(0, 400));
  await shot('a04b-messages');
  await p.click('Mark as sent'); await sleep(900);
  check('    Mark as sent', (await api('/admin/messages')).toSend === m.toSend - 1);
});

await step('team', async () => {
  await p.hash('/team'); await sleep(600);
  const team = await t();
  check('06 Nurses list', ['Priya R.', 'Lakshmi K.', 'Suma P.', 'CW-N-007'].every((n) => team.includes(n)));
  await p.click('Add nurse'); await sleep(300);
  // Fill the form.
  await p.evaluate(`(() => {
    const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    const field = (label) => [...document.querySelectorAll('.drawer label.f')].find(l => l.innerText.startsWith(label)).querySelector('input, textarea');
    set(field('Full name'), 'Rekha T.');
    set(field('Qualification'), 'B.Sc. Nursing');
    set(field('Experience'), '5');
    set(field('About'), 'Calm and experienced with newborn routines.');
  })()`);
  // Photo: a generated 200x200 JPEG through the real upload path.
  await p.evaluate(`(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 200, height: 200 }); const g = c.getContext('2d');
    g.fillStyle = '#C9A8E3'; g.fillRect(0, 0, 200, 200); g.fillStyle = '#79549E'; g.beginPath(); g.arc(100, 80, 40, 0, 7); g.fill();
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg'));
    const input = document.querySelector('.drawer input[type=file]'); const dt = new DataTransfer(); dt.items.add(new File([blob], 'rekha.jpg', { type: 'image/jpeg' }));
    input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(1200);
  check('    Photo uploaded and previewed', await p.evaluate('!!document.querySelector(".drawer img.avatar[src*=uploads]")'));
  await shot('a05-add-nurse');
  await p.click('Add', '.drawer-f button'); await sleep(1200);
  check('07 New nurse saved and listed', (await t()).includes('Rekha T.') && (await t()).includes('CW-N-008'));
  const app = await api('/app/state?customer=CW-C-0001');
  const rekha = app.shared.pros.find((x) => x.name === 'Rekha T.');
  check('    Available to the app with photo and fields', rekha && rekha.photo.startsWith('assets/uploads/') && !('serviceAreas' in rekha) && rekha.shiftTypes[0] === 'day', JSON.stringify(rekha));

  await p.click('Experts', '[role=tab]'); await sleep(200);
  await p.evaluate('[...document.querySelectorAll("tbody tr")].find(r => r.innerText.includes("Meera S.")).click()'); await sleep(400);
  await p.evaluate(`(() => { const el = document.querySelector('.drawer input[type=url]'); el.value = 'https://cal.com/meera/lactation'; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await shot('a06-edit-expert');
  await p.click('Save changes'); await sleep(1000);
  check('08 Expert Cal.com link saved', (await api('/admin/pros')).pros.find((x) => x.id === 'CW-E-002').calUrl === 'https://cal.com/meera/lactation');
});

await step('experts calendar', async () => {
  await p.hash('/experts'); await sleep(700);
  const x = await t();
  check('09 Expert calendar: slots, leave and Cal.com status', x.includes('Cal.com linked') && x.includes('Demo calendar') && x.includes('Leave'));
  check('    Booked slots shown', (await p.evaluate('document.querySelectorAll(".slot.booked").length')) >= 3);
  await shot('a07-experts');
});

await step('new nurse in the customer app', async () => {
  await p.goto(`${BASE}/#/home`); await sleep(2500);
  await p.hash('/pro/CW-N-008'); await sleep(500);
  const x = await p.text();
  check('12 App shows the nurse added in the dashboard (real profile, no sample label)', x.includes('Rekha T.') && x.includes('Calm and experienced with newborn routines.') && !x.includes('Fictional demonstration profile') && !x.includes('Sample profile'), x.slice(0, 300));
  await p.hash('/pro/CW-N-001'); await sleep(400);
  check('    Built-in sample nurses keep the sample label', (await p.text()).includes('Fictional demonstration profile'));
  await p.goto(`${BASE}/admin#/bookings`); await sleep(800);
});

await step('remove account', async () => {
  // Refused while upcoming work is assigned.
  const meera = await api('/admin/pros/CW-E-002', 'DELETE');
  check('13 Remove refused while sessions are upcoming', /upcoming session/.test(meera.error ?? ''), JSON.stringify(meera));
  const ananya = await api('/admin/pros/CW-E-001', 'DELETE');
  check('    Refused for the only expert of a service (care coordinator)', /only expert for Free Care Consultation/.test(ananya.error ?? ''), JSON.stringify(ananya));
  // Remove Rekha (no bookings) with the button.
  await p.hash('/team'); await sleep(600);
  await p.evaluate('[...document.querySelectorAll("tbody tr")].find(r => r.innerText.includes("Rekha T.")).click()'); await sleep(400);
  await p.click('Remove account', '.drawer button'); await sleep(200);
  await shot('a10-remove');
  await p.click('Yes, remove account'); await sleep(1200);
  check('    Removed from the database and the list', !(await t()).includes('Rekha T.') && !(await api('/admin/pros')).pros.some((x) => x.name === 'Rekha T.'));
  // Ananya has only past sessions. Once a second coordinator exists she can be removed; history keeps her name.
  await api('/admin/pros', 'POST', { role: 'coordinator', name: 'Test Coordinator', designation: 'Care Coordinator', services: ['free-consult'], workDays: [1, 2, 3, 4, 5, 6], slots: ['10:00'] });
  const out = await api('/admin/pros/CW-E-001', 'DELETE');
  const after = (await api('/admin/bookings')).filter((b) => b.proId === 'CW-E-001');
  check("    Ananya removed; families' history kept with her name", out.ok && after.length === 2 && after.every((b) => b.pro === 'Ananya S. (removed)'), JSON.stringify({ out, after: after.map((b) => b.pro) }));
  const fam = await api('/app/state?customer=CW-C-0101');
  check('    Family data keeps the name on the booking', fam.customer.bookings.some((b) => b.proId === 'CW-E-001' && b.proName === 'Ananya S.'));
});

await step('whatsapp link', async () => {
  const { id } = await api('/admin/pros', 'POST', { role: 'nurse', name: 'Phone Test', designation: 'Newborn Nurse', phone: '98765 43210', shiftTypes: ['day'], weeklyOff: [0] });
  await api(`/admin/pros/${id}/leave`, 'POST', { from: '2026-12-20', to: '2026-12-21', kind: 'leave' });
  const msg = (await api('/admin/messages')).items.find((x) => x.toId === id);
  check('    Nurse with a phone gets a WhatsApp link with the message', msg?.whatsapp?.startsWith('https://wa.me/919876543210?text=Hi%20Phone') && msg.subject === 'Leave recorded', JSON.stringify(msg));
});

await step('bookings & payments', async () => {
  await p.hash('/bookings'); await sleep(600);
  check('10 Bookings list', (await t()).includes('Kavitha Rao') && (await t()).includes('Newborn Nursing'));
  await p.click('Nursing', '[role=tab]'); await sleep(200);
  check('    Nursing filter', !(await t()).includes('Lactation Consultation'));
  await shot('a08-bookings');
  await p.hash('/payments'); await sleep(600);
  check('11 Payments', (await t()).includes('Collected in December') && (await t()).includes('Demo payments only'));
  await shot('a09-payments');
});

const errors = p.errors.filter((e) => !/favicon|Unauthorized|Conflict/.test(e)); // 401/409 come from the deliberate wrong-password and refused-removal checks
console.log(results.join('\n'));
console.log(`\n${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed${errors.length ? `, JS errors: ${errors.join(' | ')}` : ''}`);
await p.close();
