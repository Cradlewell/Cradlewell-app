// End-to-end acceptance walkthrough in headless Chrome.
// Usage: npm start (in another terminal), then: node scripts/e2e.mjs [screenshotDir]
import { open } from './cdp.mjs';

const OUT = process.argv[2];
const BASE = process.env.BASE || 'http://localhost:5173/';
const p = await open();
const results = [];
const check = (name, cond, extra = '') => results.push((cond ? 'PASS  ' : 'FAIL  ') + name + (cond ? '' : `   [${extra}]`));
const step = async (name, fn) => { try { await fn(); } catch (e) { results.push(`ERROR ${name}: ${e.message}`); } };
const t = () => p.text();
const shot = async (name) => { if (OUT) await p.screenshot(`${OUT}/${name}.png`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = (expr) => p.evaluate(`(() => { const s = JSON.parse(localStorage.getItem("cradlewell:demo:v4")); return ${expr}; })()`);
const activeTab = () => p.evaluate('document.querySelector(".seg .active").innerText');
const split = (x) => { const [a, b = ''] = x.split('Unavailable for your dates'); return [a, b]; };

await p.goto(BASE);
await p.evaluate('localStorage.clear(); localStorage.setItem("cradlewell:api", "off")'); // fixed offline demo data
await p.reload();
await p.goto(`${BASE}#/home`);
check('00 Fresh start: new Home design', (await t()).includes('A little care makes a big difference.'));
await p.hash('/bookings');
check('    Fresh start has no sessions in My Bookings', (await t()).includes('No upcoming sessions.') && !(await t()).includes('Meera S.'));
await p.evaluate('window.confirm = () => true');
await p.hash('/profile'); await p.click('Load sample bookings'); await sleep(300);
await p.hash('/home');

await step('home', async () => {
  await p.hash('/home'); const h = await t();
  check('01 Same Home for every customer (hero, care, experts, nursing, help)', ['Good afternoon, Priya!', 'A little care makes a big difference.', 'Talk to an expert', 'Explore your care options', 'Prepare for motherhood with confidence.', 'Find your nurse', 'Find feeding support', 'Explore wellness care', 'How can we care for you?', 'Pregnancy care', 'Postpartum care', 'Meet your care experts', 'Professional care at home', 'Newborn nursing care', 'View packages', '3-day trial · ₹10,000', "We're always here to help.", 'Contact care team'].every((x) => h.includes(x)) && !h.includes('Upcoming'));
  check('    Bottom bar has My Bookings tab', (await p.evaluate('[...document.querySelectorAll(".bottom-nav button")].map(b => b.innerText.trim()).join("|")')) === 'Home|My Care|My Bookings|Book Care|Profile');
  await shot('01-home');
  const ex = await p.evaluate('(() => { const r = document.querySelector(".expert-row"); return { n: r.children.length, scrolls: r.scrollWidth > r.clientWidth, first: r.children[0].innerText.split("\\n")[0] }; })()');
  check('    Experts row scrolls sideways (all 8 experts, Meera first)', ex.n === 8 && ex.scrolls && ex.first === 'Meera', JSON.stringify(ex));
  await p.click('Next experts'); await sleep(700);
  check('    Next arrow scrolls the experts row', (await p.evaluate('document.querySelector(".expert-row").scrollLeft')) > 0);
  await p.click('Previous experts'); await sleep(700);
  check('    Previous arrow scrolls back', (await p.evaluate('document.querySelector(".expert-row").scrollLeft')) === 0);
  const imgs = await p.evaluate('[...document.querySelectorAll("img.photo")].map(i => i.naturalWidth > 0).join(",")');
  check('    All Home photos load (6 banners, 2 care, 1 nursing)', imgs === Array(9).fill('true').join(','), imgs);
});

await step('my bookings', async () => {
  await p.hash('/bookings');
  check('02 My Bookings opens on Upcoming (Upcoming / Completed / Rescheduled)', (await activeTab()).startsWith('Upcoming') && (await p.evaluate('[...document.querySelectorAll(".seg button")].map(b => b.innerText.split(" ")[0].trim()).join("|")')) === 'Upcoming|Completed|Rescheduled');
  const z = await t();
  const heads = await p.evaluate('[...document.querySelectorAll(".page > .strong.muted.small")].map(e => e.innerText)');
  check('    Upcoming shows expert sessions only (no nurse shifts)', !z.includes('View Nurse Details') && !z.includes('Newborn Nurse'), z.slice(0, 300));
  check('03 Upcoming lists all sessions still to come (today, tomorrow, later)', z.includes('Meera S.') && z.includes('Kavya M.') && z.includes('Anjali') && heads[0] === 'Thursday, 3 December' && heads.includes('Friday, 4 December') && heads.includes('Saturday, 5 December'), JSON.stringify(heads));
  await shot('02-bookings-upcoming');
  await p.click('Completed'); const c = await t();
  check('    Completed tab lists finished sessions', c.includes('Lactation Consultation') && c.includes('Mental Wellness Consultation') && !c.includes('Anjali'));
  await p.click('Rescheduled'); const r = await t();
  check('    Rescheduled tab shows moved session with original time', r.includes('Anjali') && r.includes('Moved from Fri, 4 Dec 2026 · 4:00 PM'), r.slice(0, 300));
  await shot('02-bookings-rescheduled');
  await p.click('Upcoming');
  await p.click("View Meera S.'s profile", 'button.avatar');
  const pr = await t();
  check('04 Photo opens the correct profile', pr.includes('Lactation Consultant') && pr.includes('IBCLC'));
  await shot('04-profile-expert');
});

await step('my care', async () => {
  await p.hash('/care'); const x = await t();
  check('05 My Care shows associated team only', ['Ananya', 'Meera', 'Kavya', 'Neha', 'Divya', 'Anjali'].every((n) => x.includes(n)) && !x.includes('Rohan') && !x.includes('Pooja'));
  check('    Care plan progress shown', x.includes('1 of 4 sessions completed'));
  await shot('05-my-care');
});

await step('book care single page', async () => {
  await p.hash('/book'); const x = await t();
  check('06 Book Care shows Pregnancy & Postpartum buttons', await p.evaluate('[...document.querySelectorAll(".type-toggle button")].map(b => b.innerText.trim()).join("|")') === 'Pregnancy|Postpartum');
  check('    Nothing preselected, no services until selected', !(await p.evaluate('!!document.querySelector(".type-toggle .active")')) && !x.includes('Available services'));
  await p.click('Postpartum', '.type-toggle button');
  check('    Postpartum: no services until baby age chosen', !(await t()).includes('Available services'));
  await p.click('15–30 days', 'button.achip');
  check('    Services shown on same page after selecting', (await t()).includes('Available services') && (await t()).includes('Lactation'));
  await shot('06-book-start');
  await p.click('Pregnancy', '.type-toggle button');
  check('    Switch asks the month question', (await t()).includes('Which month of pregnancy are you in?'));
  check('    Months 3–9 only, month 4 selected by default', (await p.evaluate('[...document.querySelectorAll(".mchip")].map(b => b.innerText).join(",")')) === '3,4,5,6,7,8,9' && (await p.evaluate('document.querySelector(".mchip.selected")?.innerText')) === '4');
  check('    Later pregnancy services listed with start month', (await t()).includes('Later in your pregnancy') && (await t()).includes('From month 7'));
  await p.click('Month 4', 'button.mchip');
  const m4 = await t();
  check('07 Month 4 shows Garbha Samskar (same page)', m4.includes('Garbha Samskar') && (await p.evaluate('location.hash')) === '#/book');
  await shot('07-catalogue-month4');
  await p.click('Month 5', 'button.mchip');
  const m5 = await t();
  check('08 Month 5 hides Garbha Samskar', !m5.includes('Garbha Samskar') && m5.includes('Physiotherapy'));
  await p.click('Postpartum', '.type-toggle button');
  check('    Switching back restores baby age', await p.evaluate('document.querySelector(".achip.selected")?.innerText') === '15–30 days');
  await p.click('Pregnancy', '.type-toggle button');
  check('    ...and month is remembered', await p.evaluate('document.querySelector(".mchip.selected")?.innerText') === '5');
});

await step('postpartum ages', async () => {
  await p.click('Postpartum', '.type-toggle button');
  await p.click('15–30 days', 'button.achip'); const a = await t();
  await p.click('6–12 months', 'button.achip'); const b = await t();
  check('09 Baby age changes eligible services', !a.includes('Starting Solids') && b.includes('Starting Solids') && b.includes('Yoga') && !a.includes('Yoga'));
  await p.click('Baby is still in hospital', 'button.achip');
  await p.click('Newborn Nursing', 'button.tile');
  check('    Hospital: nursing is enquiry only', (await t()).includes('Advance nursing enquiry'));
  await p.hash('/book'); await p.click('15–30 days', 'button.achip');
});

await step('nursing booking', async () => {
  await p.click('Newborn Nursing', 'button.tile');
  await shot('10-nursing-packages');
  await p.click('3-Day Trial');
  const v = await p.evaluate('[document.getElementById("start").value, document.getElementById("end").value]');
  check('10 Package calculates proposed end date', v[0] === '2026-12-07' && v[1] === '2026-12-09', JSON.stringify(v));
  await shot('10-nursing-dates');
  await p.setInput('#end', '2026-12-10');
  check('    Edited end date validated', (await t()).includes('exactly 3 service days'));
  await p.click('Use suggested end date');
  await p.click('Find Available Nurses');
  const [avail, unav] = split(await t());
  check('11 7–9 Dec available: Priya, Reshma, Asha, Suma', ['Priya R.', 'Reshma S.', 'Asha V.', 'Suma P.'].every((n) => avail.includes(n)) && !avail.includes('Lakshmi'));
  check('12 Unavailable (below): Lakshmi, Sneha, Deepa', ['Lakshmi K.', 'Sneha M.', 'Deepa N.'].every((n) => unav.includes(n)));
  check('13 Next full-package availability shown', unav.includes('10–12 December'));
  await shot('11-nurse-availability');
  await p.click('Select Nurse');
  const r = await t();
  check('    Review shows hold + address, no "Your details" card', r.includes('Priya R.') && r.includes('held for you') && r.includes('Care address') && !r.includes('Your details') && r.includes('Payment summary'));
  await shot('19-review-nursing');
  await p.click('Pay'); await sleep(1500);
  const c = await t();
  check('19 Simulated payment creates booking', c.includes('Booking Confirmed!') && c.includes('CW-B-'));
  await shot('20-confirmed');
  await p.click('View My Care Team');
  const mc = await t();
  check('21 Booked nurse appears in My Care', mc.includes('Priya') && mc.includes('3-Day Trial'));
  const planId = await store('s.db.bookings.filter((b) => b.type === "nursing").slice(-1)[0].id');
  await p.hash('/care/plan/' + planId); const cd = await t();
  check('    Care details: one From → To card with day + date', cd.includes('Service dates') && cd.includes('7 Dec 2026') && cd.includes('Monday') && cd.includes('9 Dec 2026') && cd.includes('Wednesday') && cd.includes('3 service days') && !cd.includes('Day 1'), cd.slice(0, 400));
  await shot('21-care-details-nurse');
});

await step('availability after booking', async () => {
  await p.hash('/book/nursing'); await p.click('3-Day Trial'); await p.click('Find Available Nurses');
  const [a1, u1] = split(await t());
  check('14 Booking blocks Priya for 7–9 Dec immediately', !a1.includes('Priya R.') && u1.includes('Priya R.'));
  await p.hash('/book/nursing/dates'); await p.setInput('#start', '2026-12-10'); await p.click('Find Available Nurses');
  const [a2] = split(await t());
  check('15 Priya still available 10–12 Dec', a2.includes('Priya R.') && a2.includes('Lakshmi K.'));
  await p.hash('/book/nursing/dates'); await p.setInput('#start', '2026-12-08'); await p.click('Find Available Nurses');
  const [a3] = split(await t());
  check('16 Overlapping 8–10 Dec prevented (Priya, Lakshmi)', !a3.includes('Priya R.') && !a3.includes('Lakshmi K.'));
  await p.hash('/book/nursing/dates'); await p.setInput('#start', '2026-12-13');
  check('17 Sunday start rejected', (await t()).includes('Sunday'));
  await p.setInput('#start', '2026-12-07');
  await p.hash('/pro/CW-N-001');
  const booked = await p.evaluate('[...document.querySelectorAll(".cal-grid .cal-day.booked")].map(e => e.innerText).join(",")');
  check('    Nurse calendar shows 7,8,9 booked', booked === '7,8,9', booked);
  await shot('17-nurse-profile');
  await p.hash('/pro/CW-N-006');
  check('    Deepa calendar: leave greyed', await p.evaluate('document.querySelectorAll(".cal-grid .cal-day.available").length === 0'));
});

await step('consult booking', async () => {
  await p.hash('/book/experts/lactation');
  await shot('11b-experts');
  await p.click('Book Session');
  check('    Options page lists packages', (await t()).includes('Three-session package'));
  await p.click('Individual consultation'); await p.click('Continue');
  check('18 Expert opens date & time screen', (await t()).includes('Select date & time') || (await p.evaluate('location.hash')) === '#/book/slot');
  await p.click('Friday, 4 December', 'button.datechip');
  const dis = await p.evaluate('[...document.querySelectorAll(".slot")].map(s => s.innerText + (s.disabled ? "(x)" : "")).join(", ")');
  check('    Overlap with own Kavya session disabled', dis === '9:00 AM, 10:00 AM, 11:30 AM(x), 2:00 PM, 4:00 PM', dis);
  await p.click('2:00 PM', 'button.slot');
  await shot('13-slots');
  await p.click('Continue to Payment');
  await p.click('Pay'); await sleep(1500);
  check('    Consultation confirmed', (await t()).includes('Booking Confirmed!'));
  await p.click('View My Bookings');
  check('20 Booking appears in My Bookings > Upcoming', (await activeTab()).startsWith('Upcoming') && (await t()).includes('2:00 PM – 2:45 PM'));
});

await step('package booking', async () => {
  await p.hash('/book/experts/mental-wellness'); await p.click('Book Session');
  await p.click('Four-session package'); await p.click('Continue');
  await p.click('Monday, 7 December', 'button.datechip');
  check('    Kavya 3:00 PM on 7 Dec blocked (own Divya session)', await p.evaluate('[...document.querySelectorAll(".slot")].find(s => s.innerText === "3:00 PM").disabled'));
  await p.click('5:00 PM', 'button.slot');
  const x = await t();
  check('    Programme plan (start, frequency, dates, end, validity)', x.includes('Your programme plan') && x.includes('Session 4') && x.includes('Package validity') && x.includes('Weekly'));
  await shot('12-programme');
  await p.click('Continue to Payment'); await p.click('Pay'); await sleep(1500);
  const n = await store('s.db.sessions.filter(x => x.serviceId === "mental-wellness" && x.start === "17:00").length');
  check('    Package creates 4 appointment records', n === 4, n);
});

await step('payments', async () => {
  await p.hash('/profile/payments'); const x = await t();
  check('22 Receipts appear in Profile', x.includes('3-Day Trial') && x.includes('₹10,000'));
  await p.click('3-Day Trial');
  check('    Receipt page', (await t()).includes('Demo receipt'));
});

await step('failed payment', async () => {
  await p.hash('/book/nursing'); await p.click('3-Day Trial');
  await p.setInput('#start', '2026-12-21'); await p.click('Find Available Nurses');
  await p.click('Select Nurse');
  check('    Hold created (amber on calendar)', (await store('s.db.reservations.filter(r => r.status === "active").length')) === 1);
  await p.click('Test: simulate a failed payment'); await sleep(1300);
  check('    Failed payment message', (await t()).includes('hold has been released'));
  check('    Reservation released', (await store('s.db.reservations.filter(r => r.status === "active").length')) === 0);
});

await step('nursing in my bookings', async () => {
  const cards = () => p.evaluate('document.querySelectorAll(".care-card-n").length');
  await p.hash('/bookings'); const b = await t();
  check('35 My Bookings shows one Newborn Nursing card (not one per day)', (await cards()) === 1 && ['Newborn Nursing', 'Priya R.', 'Assigned nurse', '9 December 2026', '3 days', 'Replace nurse', 'Extend care'].every((x) => b.includes(x)), b.slice(0, 400));
  await shot('35-bookings-nursing');
  await p.click('Extend care');
  const e = await t();
  check('36 Extend care: step 1 with current nurse and 4 options', e.includes('Extend your care') && e.toLowerCase().includes('your current nurse') && ['3 additional days', '1 week', '2 weeks', '1 month'].every((x) => e.includes(x)) && e.includes('₹50,000'));
  check('    Starts on the next service day after care ends', (await p.evaluate('document.getElementById("ext-start").value')) === '2026-12-10');
  await p.click('3 additional days', 'button.ext-opt');
  const e2 = await t();
  check('    3 days: new end 12 December, ₹10,000', e2.includes('12 December 2026') && e2.includes('₹10,000'));
  await shot('36-extend');
  await p.click('Check nurse availability');
  const nl = await t();
  check('37 Step 2: current nurse available and marked', nl.includes('Select nurse') && nl.includes('Current nurse') && split(nl)[0].includes('Priya R.'));
  await shot('37-extend-nurse');
  await p.click('Select Nurse');
  const rv = await t();
  check('    Step 3: payment for the extension', rv.includes('Review & pay') && rv.includes('₹10,000') && (await p.evaluate('document.querySelectorAll(".steps .done").length')) === 3);
  await p.click('Pay'); await sleep(1500);
  check('    Extension paid', (await t()).includes('Booking Confirmed!'));
  await p.click('View My Bookings');
  const b2 = await t();
  check('38 Same card now shows extended care (ends 12 December, 6 days left)', (await cards()) === 1 && b2.includes('12 December 2026') && b2.includes('6 days') && b2.includes('+ extension'), b2.slice(0, 400));
  await p.click('Replace nurse');
  check('39 Replace: Submit disabled until a reason is chosen', await p.evaluate('[...document.querySelectorAll("button")].find(b => b.innerText.trim() === "Submit request").disabled'));
  await p.click('Punctuality or attendance');
  await shot('39-replace');
  await p.click('Submit request');
  check('    Request received', (await t()).includes('Request received'));
  await p.click('Back to My Bookings');
  check('    Card shows the replacement request', (await t()).includes('Replacement requested') && (await t()).includes('Requested'));
});

await step('persistence', async () => {
  await p.hash('/care'); await p.reload();
  check('23 Bookings persist after reload', (await t()).includes('3-Day Trial'));
  await p.hash('/bookings');
  check('    My Bookings opens on Upcoming after reload', (await activeTab()).startsWith('Upcoming'));
});

await step('back navigation', async () => {
  await p.hash('/book/experts/lactation'); await p.click('Book Session'); await p.click('Follow-up consultation'); await p.click('Continue');
  await p.click('Friday, 4 December', 'button.datechip'); await p.click('9:00 AM', 'button.slot');
  await p.click('Back', 'button.icon-btn'); await sleep(300);
  check('24 Back keeps option selection', await p.evaluate('document.querySelector(".opt.selected")?.innerText.includes("Follow-up") === true'));
  await p.click('Continue');
  check('    ...and slot selection', (await p.evaluate('document.querySelector(".slot.selected")?.innerText')) === '9:00 AM');
});

await step('join window', async () => {
  await p.hash('/profile'); await p.click('3:45 PM'); await p.hash('/appointment/CW-S-1001');
  check('    Join disabled before window ("Join at 3:50 PM")', (await t()).includes('Join at 3:50 PM'));
  await p.hash('/profile'); await p.click('3:52 PM'); await p.hash('/bookings');
  check('    Join active within 10 min (card: Join + View details)', (await t()).includes('Join session') && (await t()).includes('View details'));
  check('29 Meet test link labelled', (await t()).includes('Demo test link'));
  await p.hash('/appointment/CW-S-1001');
  check('    Details: Join and Reschedule side by side', await p.evaluate('(() => { const b = [...document.querySelectorAll(".btn-pair > *")].map(e => e.innerText.trim()); return b.length === 2 && b[0].includes("Join session") && b[1].includes("Reschedule"); })()'));
  await shot('29-details-join-reschedule');
  await p.hash('/profile'); await p.click('7:00 PM'); await p.hash('/appointment/CW-S-1001');
  check('    Completed after end time', (await t()).includes('Completed'));
  await p.hash('/profile'); await p.click('3:52 PM');
});

await step('reschedule', async () => {
  const btn = () => p.evaluate('[...document.querySelectorAll(".btn-pair button")].find(b => b.innerText.includes("Reschedule"))?.disabled');
  await p.hash('/appointment/CW-S-1001');
  check('31 Reschedule closed within 1 hour (4 PM session at 3:52 PM)', (await btn()) === true && (await t()).includes('Rescheduling closes 1 hour'));
  await p.hash('/appointment/CW-S-1002');
  check('    6 PM session: Reschedule active until 5:00 PM', (await btn()) === false && (await t()).includes('reschedule until 5:00 PM today'));
  await p.hash('/profile'); await p.click('5:55 PM'); await p.hash('/appointment/CW-S-1002');
  check('    6 PM session: Reschedule disabled at 5:55 PM', (await btn()) === true);
  await p.hash('/profile'); await p.click('3:52 PM');
  await p.hash('/appointment/CW-S-1008'); await p.click('Reschedule', '.btn-pair button');
  check('    Reschedule screen shows current time', (await t()).includes('Currently:') && (await t()).includes('Monday, 7 December'));
  await p.evaluate('[...document.querySelectorAll("button.datechip:not([disabled])")].find(b => !b.getAttribute("aria-label").includes("7 December")).click()'); await sleep(200);
  const picked = await p.evaluate('(() => { const b = document.querySelector("button.slot:not([disabled])"); b.click(); return b.innerText; })()'); await sleep(200);
  await shot('31-reschedule');
  await p.evaluate('document.querySelector(".sticky-cta .btn.primary").click()'); await sleep(300);
  const d = await t();
  check('32 Rescheduled: details show new time and original', d.includes('Originally') && d.includes('Mon, 7 Dec 2026 · 3:00 PM') && d.includes(picked), picked);
  await p.hash('/bookings'); await p.click('Rescheduled');
  check('    Appears under Rescheduled', (await t()).includes('Divya K.') && (await t()).includes('Moved from Mon, 7 Dec 2026 · 3:00 PM'));
  await p.click('Upcoming');
});

await step('notifications', async () => {
  await p.hash('/notifications'); await shot('22-notifications');
  await p.click('Session starting in 10 minutes');
  check('    Notification opens appointment', (await p.evaluate('location.hash')).startsWith('#/appointment/'));
});

await step('reset + new customer', async () => {
  await p.evaluate('window.confirm = () => true');
  await p.hash('/profile'); await shot('21-profile');
  await p.click('Reset Demo Data (no sessions)'); await sleep(300);
  await p.hash('/home'); const x = await t();
  check('25 New customer sees the same Home', x.includes('Good afternoon, Priya!') && x.includes('A little care makes a big difference.') && x.includes('Meet your care experts'));
  await p.click('Pregnancy care', 'button.care-card');
  check('    Pregnancy care opens Book Care with month 4', (await p.evaluate('location.hash')) === '#/book' && (await p.evaluate('document.querySelector(".mchip.selected")?.innerText.trim()')) === '4');
  await p.hash('/bookings');
  check('    New customer: no bookings yet', (await t()).includes('No upcoming sessions.'));
  await p.hash('/care'); const c = await t();
  check('    New customer: coordinator + Book Care', c.includes('Ananya') && !c.includes('Meera') && c.includes('Book Care'));
  await p.hash('/home'); await p.click('Talk to an expert'); await sleep(200);
  await p.click('Friday, 4 December', 'button.datechip');
  await p.evaluate('document.querySelector("button.slot:not([disabled])").click()'); await sleep(100);
  await p.click('Continue'); await sleep(200);
  const rv = await t();
  check('34 Free consultation review: no "Your details" or "Payment summary"', rv.includes('Review & confirm') && !rv.includes('Your details') && !rv.includes('Payment summary') && rv.includes('Confirm free consultation'), rv.slice(0, 300));
  await shot('34-free-review');
  await p.click('Confirm free consultation'); await sleep(1500);
  check('    Free consultation confirmed', (await t()).includes('Booking Confirmed!'));
  await p.hash('/profile'); await p.evaluate('window.confirm = () => true'); await p.click('Load sample bookings'); await sleep(300);
  await p.hash('/care');
  check('30 Sample bookings restore demo data', (await t()).includes('Meera') && !(await t()).includes('3-Day Trial'));
});

await step('images', async () => {
  await p.hash('/home'); await sleep(500);
  const brokenHome = await p.evaluate('[...document.images].filter(i => i.complete && i.naturalWidth === 0).length');
  check('    Home: no broken images (missing photos show a placeholder)', brokenHome === 0, brokenHome);
  await p.hash('/care'); await sleep(500);
  const broken = await p.evaluate('[...document.images].filter(i => i.complete && i.naturalWidth === 0).length');
  check('26 No broken images (initials fallback)', broken === 0, broken);
});

await step('no tracking', async () => {
  const src = await p.evaluate('document.body.innerText.toLowerCase()');
  check('27 No baby/pregnancy tracking UI', !/tracker|track your|kick count|weight log|feeding log/.test(src));
});

await step('320px', async () => {
  await p.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 2, mobile: true });
  for (const h of ['/home', '/bookings', '/care', '/book', '/book/services', '/book/nursing', '/pro/CW-N-001', '/pro/CW-E-002', '/profile', '/notifications']) {
    await p.hash(h);
    check(`    320px: no horizontal overflow ${h}`, !(await p.evaluate('document.documentElement.scrollWidth > window.innerWidth')));
  }
  await p.hash('/home'); await shot('320-home');
  const small = await p.evaluate('[...document.querySelectorAll("main button, main a, nav button")].filter(e => e.offsetParent && e.getBoundingClientRect().height < 44).map(e => (e.innerText || e.getAttribute("aria-label") || "").slice(0, 24))');
  check('    Touch targets >= 44px on Home', small.length === 0, JSON.stringify(small));
});

console.log(results.join('\n'));
const errs = p.errors.filter((e) => !e.includes('/assets/profiles/') && !e.includes('/assets/home/'));
console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => !r.startsWith('PASS')).length} failed`);
console.log('JS errors:', errs.length ? errs : 'none');
p.close();
process.exit(results.some((r) => !r.startsWith('PASS')) || errs.length ? 1 : 0);
