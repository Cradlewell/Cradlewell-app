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
// Text of the service tiles only (Book Care also lists every expert with their services).
const pkgNames = () => p.evaluate('[...document.querySelectorAll(".pkg-card:not(.later) .strong")].map((x) => x.innerText)');
const tiles = () => p.evaluate('[...document.querySelectorAll(".tile, .pkg-head")].map((x) => x.innerText).join(" | ")');
const shot = async (name) => { if (OUT) await p.screenshot(`${OUT}/${name}.png`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = (expr) => p.evaluate(`(() => { const s = JSON.parse(localStorage.getItem("cradlewell:demo:v4")); return ${expr}; })()`);
const activeTab = () => p.evaluate('document.querySelector(".stat-tabs .active .label").textContent');
const split = (x) => { const [a, b = ''] = x.split('Unavailable for your dates'); return [a, b]; };

await p.goto(BASE);
await p.evaluate('localStorage.clear(); localStorage.setItem("cradlewell:api", "off"); localStorage.setItem("cradlewell:clock", "fixed")'); // fixed offline demo data and clock
await p.evaluate('sessionStorage.clear(); history.replaceState(null, "", location.pathname)');
await p.reload();
await p.hash('/book'); await p.hash('/book/experts/lactation'); await p.hash('/pro/CW-E-002');
const backOnce = async () => { await p.evaluate('document.querySelector(".topbar .icon-btn").click()'); await sleep(250); return p.evaluate('location.hash'); };
check('    Back goes one page back each time', (await backOnce()) === '#/book/experts/lactation' && (await backOnce()) === '#/book');
check('    Phone Back button uses the same steps', (await p.evaluate('window.cradlewellBack()')) && (await sleep(250), await p.evaluate('location.hash')) === '#/home' && (await p.evaluate('window.cradlewellBack()')) === false);
await p.goto(`${BASE}#/home`);
check('00 Fresh start: new Home design', (await t()).includes('A little care makes a big difference.'));
await p.hash('/bookings');
check('    Fresh start has no sessions in My Bookings', (await t()).includes('No upcoming sessions.') && !(await t()).includes('Meera S.'));
await p.evaluate('window.confirm = () => true');
await p.hash('/profile'); await p.click('Load sample bookings'); await sleep(300);
await p.hash('/home');

await step('home', async () => {
  await p.hash('/home'); const h = await t();
  check('01 Same Home for every customer (banners, care, help; no experts row)', ['A little care makes a big difference.', 'Talk to an expert', 'Explore your care options', 'Prepare for motherhood with confidence.', 'Find your nurse', 'Find feeding support', 'Explore wellness care', 'How can we care for you?', 'Pregnancy Care', 'Book an Expert', 'Book a Nurse'].every((x) => h.includes(x)) && !h.includes('Postpartum Care') && !h.includes('Contact care team') && !h.includes('Upcoming') && !h.includes('Professional care at home') && !h.includes('Your care experts'));
  check('    Bottom bar has My Bookings tab', (await p.evaluate('[...document.querySelectorAll(".bottom-nav button")].map(b => b.innerText.trim()).join("|")')) === 'Home|My Bookings|Book Care|Book Expert|Profile');
  await shot('01-home');
  const head = await p.evaluate('document.querySelector(".home-bar").innerText.replace(/\\s+/g, " ").trim()');
  check('    Header: only the customer (PS, Priya) and notifications', head === 'PS Priya' && !h.includes('Good afternoon') && !h.includes('Here for you') && !h.includes('cradlewell'), head);
  const booked = await store('[...new Set(s.db.bookings.filter((b) => b.type === "consult" && b.status !== "cancelled").map((b) => b.proId))].filter((id) => id !== "CW-E-001").length');
  check('    No nursing booked: no Nurse visits section', !h.includes('Nurse visits'));
  // Expert sessions: the next 2 upcoming online sessions, like Nurse visits, with View all.
  const es = await p.evaluate('document.querySelector(".expert-sessions")?.innerText ?? ""');
  const esCards = await p.evaluate('[...document.querySelectorAll(".expert-sessions .visit .strong")].map((x) => x.innerText)');
  const upcoming = await store('s.db.sessions.filter((x) => x.mode === "online" && x.status === "confirmed" && (x.date + x.end) > "2026-12-0315:52").length');
  check('    Expert sessions: only the next 2, soonest first, with View all', es.includes('Expert sessions') && esCards.length === 2 && esCards[0] === 'Lactation Consultation'
    && es.includes('Today · 4:00 PM') && es.includes('Join now') && es.includes('In 2 hrs') && es.includes(`View all (${upcoming})`), JSON.stringify({ esCards, es, upcoming }));
  await p.click('Lactation Consultation', '.expert-sessions .visit'); await sleep(200);
  check('    Tapping a session opens its details', (await p.evaluate('location.hash')) === '#/appointment/CW-S-1001');
  await p.hash('/home'); await sleep(200);
  await p.click('View all', '.expert-sessions button'); await sleep(200);
  check('    View all opens My Bookings > Upcoming', (await p.evaluate('location.hash')) === '#/bookings' && (await activeTab()).startsWith('Upcoming'));
  await p.hash('/home'); await sleep(200);
  // Nurse visits: today (Priya R., under way at the demo time 3:52 PM) and tomorrow (a backup nurse covering for her).
  const K = 'cradlewell:demo:v4';
  const visit = (id, date, proId, extra = {}) => ({ id, bookingId: 'CW-B-T1', customerId: 'CW-C-0001', proId, serviceId: 'newborn-nursing', title: 'Newborn Nursing — Day shift', date, start: '09:00', end: '17:00', mode: 'home', status: 'confirmed', seq: 1, of: 2, ...extra });
  const edit = (fn) => p.evaluate(`(() => { const s = JSON.parse(localStorage.getItem("${K}")); (${fn})(s.db); localStorage.setItem("${K}", JSON.stringify(s)); })()`);
  await edit(`(db) => { db.sessions.push(${JSON.stringify(visit('CW-S-T1', '2026-12-03', 'CW-N-001'))}, ${JSON.stringify(visit('CW-S-T2', '2026-12-04', 'CW-N-002', { coverFor: 'CW-N-001' }))}, ${JSON.stringify(visit('CW-S-T3', '2026-12-05', 'CW-N-001'))}); }`);
  await p.reload(); await sleep(400); await p.hash('/home'); await sleep(300);
  const nv = await p.evaluate('document.querySelector(".nurse-visits")?.innerText ?? ""');
  const names = await p.evaluate('[...document.querySelectorAll(".nurse-visits .visit .strong")].map((x) => x.innerText)');
  check('    Nurse visits: who is coming today and tomorrow (not later days)', nv.includes('Nurse visits') && names.length === 2 && nv.includes('Today') && nv.includes('Tomorrow') && nv.includes('9:00 AM – 5:00 PM'), JSON.stringify({ names, nv }));
  check('    Nurse visits: today under way, tomorrow a backup nurse', nv.includes('With you now') && nv.includes('Backup nurse') && nv.includes('Covering for ' + names[0]), nv);
  await p.click(names[0], '.nurse-visits .visit'); await sleep(200);
  const vd = await t();
  const steps = await p.evaluate('[...document.querySelectorAll(".timeline li")].map((li) => li.className + ":" + li.querySelector(".strong").innerText)');
  check('    Tapping a visit opens Visit Details (today, in progress, shift times, nurse, status)', (await p.evaluate('location.hash')) === '#/visit/CW-S-T1'
    && ["Today's visit", 'In progress', '9:00 AM – 5:00 PM', '8-hour day shift', 'Your nurse today', 'Priya R.', 'Primary assigned nurse', 'View nurse profile', 'Visit status', "What's included in this visit?"].every((x) => vd.includes(x))
    && steps.join('|') === 'done:Nurse assigned|done:Shift confirmed|done:Shift started|current:Shift completed', JSON.stringify({ steps, vd: vd.slice(0, 400) }));
  await p.hash('/home'); await sleep(200);
  await p.click(names[1], '.nurse-visits .visit'); await sleep(200);
  const vd2 = await t();
  check("    Tomorrow's visit: backup nurse, nurse arrives next", (await p.evaluate('location.hash')) === '#/visit/CW-S-T2' && vd2.includes("Tomorrow's visit") && vd2.includes('Confirmed')
    && vd2.includes('Backup nurse · covering for Priya R.') && vd2.includes('Expected at 9:00 AM') && vd2.includes('Scheduled for tomorrow, 5:00 PM'), vd2.slice(0, 400));
  await p.click('View nurse profile'); await sleep(200);
  const vp = await t();
  check('    View nurse profile: profile only, no View Packages / Book Session', (await p.evaluate('location.hash')) === '#/pro/CW-N-002/visit'
    && vp.includes('Lakshmi K.') && vp.includes('Experience') && !vp.includes('View Packages') && !vp.includes('Book Session') && !(await p.evaluate('!!document.querySelector(".sticky-cta")')), vp.slice(0, 300));
  await p.hash('/pro/CW-N-002'); await sleep(200);
  check('    The same nurse opened elsewhere still has View Packages + Book Session', (await t()).includes('View Packages') && (await t()).includes('Book Session'));
  await edit(`(db) => { db.sessions = db.sessions.filter((x) => x.id !== 'CW-S-T1' && x.id !== 'CW-S-T2'); }`);
  await p.reload(); await sleep(400); await p.hash('/home'); await sleep(300);
  const nv2 = await p.evaluate('document.querySelector(".nurse-visits")?.innerText ?? ""');
  check('    No visit today or tomorrow: shows the next visit', nv2.includes('No nurse visit today or tomorrow') && nv2.includes('Next visit'), nv2);
  await edit(`(db) => { db.sessions = db.sessions.filter((x) => x.id !== 'CW-S-T3'); }`);
  await p.reload(); await sleep(400); await p.hash('/home'); await sleep(300);
  await p.hash('/experts'); await sleep(200);
  const listed = await p.evaluate('document.querySelectorAll(".list .list-row").length');
  check('    View all lists only the booked experts', listed === booked && (await t()).includes('Your care experts'), JSON.stringify({ listed, booked }));
  await p.hash('/book'); await sleep(200);
  check('    Book Care no longer lists the experts (they are on the Book Expert tab)', !(await t()).includes('Our care experts') && !(await p.evaluate('!!document.querySelector(".experts-grid")')));
  // Book Expert tab: every expert as a photo circle; tap opens the profile to book.
  await p.hash('/home'); await p.click('Book Expert', '.bottom-nav button'); await sleep(250);
  const ex = await p.evaluate('[...document.querySelectorAll(".experts-grid .team-item .n")].map((r) => r.innerText)');
  const exImgs = await p.evaluate('[...document.querySelectorAll(".experts-grid .team-item img")].filter((i) => i.complete && i.naturalWidth > 0).length');
  check('    Book Expert tab: all 8 experts with photos, name and speciality', (await p.evaluate('location.hash')) === '#/book-expert' && (await t()).includes('Book an Expert') && ex.length === 8 && exImgs === 8, JSON.stringify({ ex, exImgs }));
  await p.click('Meera S.', '.experts-grid .team-item'); await sleep(250);
  check('    Tapping an expert opens their profile with Book Session (Book Expert tab stays selected)', (await p.evaluate('location.hash')) === '#/pro/CW-E-002' && (await t()).includes('Book Session')
    && (await p.evaluate('document.querySelector(".bottom-nav button.active").innerText.trim()')) === 'Book Expert');
  await p.hash('/home');
  const imgs = await p.evaluate('[...document.querySelectorAll("img.photo")].map(i => i.naturalWidth > 0).join(",")');
  check('    All Home photos load (6 banners, 3 care circles incl. Book an Expert)', imgs === Array(9).fill('true').join(','), imgs);
});

await step('my bookings', async () => {
  await p.hash('/bookings');
  check('02 My Bookings opens on Upcoming (Upcoming / Completed / Rescheduled count tiles)', (await activeTab()).startsWith('Upcoming') && (await p.evaluate('[...document.querySelectorAll(".stat-tabs .label")].map(b => b.textContent.trim()).join("|")')) === 'Upcoming|Completed|Rescheduled');
  const z = await t();
  const heads = await p.evaluate('[...document.querySelectorAll(".appt .eyebrow")].map(e => e.textContent)');
  const upCount = await p.evaluate('document.querySelector(".stat-tabs .active .count").textContent');
  check('    Header, subtitle, support button and the Upcoming count', z.includes('View and manage your care appointments.') && !!(await p.evaluate('document.querySelector("[aria-label=\'Contact the care team\']")')) && upCount === String(heads.length) && z.includes('Upcoming appointments'), JSON.stringify({ upCount, n: heads.length }));
  check('    Upcoming shows expert sessions only (no nurse shifts)', !z.includes('View Nurse Details') && !z.includes('Newborn Nurse'), z.slice(0, 300));
  check('03 Upcoming lists all sessions still to come, each card dated (3 Dec · Thursday)', z.includes('Meera S.') && z.includes('Kavya M.') && z.includes('Anjali') && heads[0] === '3 Dec · Thursday' && heads.includes('4 Dec · Friday') && heads.includes('5 Dec · Saturday') && z.includes('Online consultation'), JSON.stringify(heads));
  // Card buttons at 3:52 PM: today's 4:00 PM session can be joined, today's 6:00 PM one shows "Join at 5:50 PM", later ones have none.
  const btns = await p.evaluate('[...document.querySelectorAll(".appt")].map((c) => [...c.querySelectorAll("button.btn")].map((b) => b.innerText.trim() + (b.disabled ? "(off)" : "")).join("+"))');
  check('    Cards: Join today (or "Join at …" until it opens), then Reschedule (until 1 hr before) + View details', btns[0] === 'Join session+View details' && btns[1] === 'Join at 5:50 PM(off)+Reschedule+View details' && btns.slice(2).every((b) => b === 'Reschedule+View details'), JSON.stringify(btns));
  await p.click('Need help with your booking?'); await sleep(200);
  check('    "Need help with your booking?" opens Help', (await p.evaluate('location.hash')) === '#/profile/help');
  await p.hash('/bookings'); await sleep(200);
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

await step('my care removed', async () => {
  check('05 No My Care tab in the menu', !(await p.evaluate('document.querySelector(".bottom-nav").innerText')).includes('My Care'));
  await p.hash('/care'); const x = await t();
  check('    Old My Care link opens My Bookings', x.includes('My Bookings') && x.includes('Upcoming appointments') && !x.includes('My Care Team'));
  await p.click('Contact the care team'); await sleep(200);
  check('    Support button opens Help', (await p.evaluate('location.hash')) === '#/profile/help');
});

await step('book care single page', async () => {
  await p.hash('/book'); const x = await t();
  check('06 Book Care shows Pregnancy & Postpartum buttons', await p.evaluate('[...document.querySelectorAll(".type-toggle button")].map(b => b.innerText.trim()).join("|")') === 'Pregnancy|Postpartum');
  check('    Nothing preselected, no services until selected', !(await p.evaluate('!!document.querySelector(".type-toggle .active")')) && !x.includes('Available services'));
  await p.click('Postpartum', '.type-toggle button');
  check('    Postpartum: 0–7 days selected by default, services shown', (await p.evaluate('document.querySelector(".achip.selected")?.innerText.trim()')) === '0–7 days' && (await t()).includes('Available services'));
  await p.click('15–30 days', 'button.achip');
  check('    Services shown on same page after selecting', (await t()).includes('Available services') && (await t()).includes('Lactation'));
  await shot('06-book-start');
  await p.click('Pregnancy', '.type-toggle button');
  check('    Switch asks the month question', (await t()).includes('Which month of pregnancy are you in?'));
  check('    Months 3–9 only, month 3 selected by default', (await p.evaluate('[...document.querySelectorAll(".mchip")].map(b => b.innerText).join(",")')) === '3,4,5,6,7,8,9' && (await p.evaluate('document.querySelector(".mchip.selected")?.innerText')) === '3');
  check('    Later pregnancy packages listed with start month', (await t()).includes('Later in your pregnancy') && (await t()).includes('From month 7'));
  check('    Pregnancy shows only combination packages (no single services)', !(await p.evaluate('document.querySelector(".page .grid3 .tile")')) && (await pkgNames()).length > 0);
  await p.click('Month 4', 'button.mchip');
  const m4 = await pkgNames(); const m4t = await t();
  check('07 Month 4: packages for month 4 (Early Pregnancy Care with Garbha Samskar)', m4.includes('Early Pregnancy Care') && m4.includes('Pregnancy Wellness') && m4t.includes('4 × Garbha Samskar') && m4t.includes('₹4,999') && (await p.evaluate('location.hash')) === '#/book', JSON.stringify(m4));
  await shot('07-catalogue-month4');
  await p.click('Month 5', 'button.mchip');
  const m5 = await pkgNames();
  check('08 Month 5: month-4 package gone, Second Trimester Care shown', !m5.includes('Early Pregnancy Care') && m5.includes('Second Trimester Care'), JSON.stringify(m5));
  await p.click('Postpartum', '.type-toggle button');
  check('    Switching back restores baby age', await p.evaluate('document.querySelector(".achip.selected")?.innerText') === '15–30 days');
  await p.click('Pregnancy', '.type-toggle button');
  check('    ...and month is remembered', await p.evaluate('document.querySelector(".mchip.selected")?.innerText') === '5');
  await p.hash('/book'); await sleep(200);
});

await step('postpartum ages', async () => {
  await p.click('Postpartum', '.type-toggle button');
  await p.click('15–30 days', 'button.achip'); const a = await tiles();
  await p.click('6–12 months', 'button.achip'); const b = await tiles();
  check('09 Baby age changes eligible services', !a.includes('Starting Solids') && b.includes('Starting Solids') && b.includes('Yoga') && !a.includes('Yoga'));
  await p.click('Baby is still in hospital', 'button.achip');
  await p.click('Newborn Nursing', 'button.tile');
  check('    Hospital: nursing is enquiry only', (await t()).includes('Advance nursing enquiry'));
  await p.hash('/book'); await p.click('15–30 days', 'button.achip');
});

await step('nursing booking', async () => {
  await p.click('Newborn Nursing', 'button.tile'); await sleep(200);
  check('    Newborn Nursing in Book Care asks with or without expert first', (await p.evaluate('location.hash')) === '#/book/nurse-type');
  await p.click('Without expert', '.nurse-type'); await sleep(200);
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
  const ALL_NURSES = ['Priya R.', 'Lakshmi K.', 'Sneha M.', 'Reshma S.', 'Asha V.', 'Deepa N.', 'Suma P.'];
  check('11 7–9 Dec: every nurse is available (no sample bookings or leave)', ALL_NURSES.every((n) => avail.includes(n)), avail.slice(0, 300));
  check('12 Nobody listed as unavailable', unav === '' || !ALL_NURSES.some((n) => unav.includes(n)), unav.slice(0, 200));
  await shot('11-nurse-availability');
  await p.click('Select Nurse');
  const r = await t();
  check('    Review shows hold + address, no "Your details" card', r.includes('Priya R.') && r.includes('held for you') && r.includes('Care address') && !r.includes('Your details') && r.includes('Payment summary'));
  await shot('19-review-nursing');
  await p.click('Pay'); await sleep(1500);
  const c = await t();
  check('19 Simulated payment creates booking', c.includes('Booking Confirmed!') && c.includes('CW-B-'));
  await shot('20-confirmed');
  await p.click('View My Bookings');
  const mc = await t();
  check('21 Booked nurse appears in My Bookings > Active nursing package', mc.includes('Active nursing package') && mc.includes('Priya') && mc.includes('3-DAY TRIAL') && (await activeTab()) === 'Upcoming');
  const planId = await store('s.db.bookings.filter((b) => b.type === "nursing").slice(-1)[0].id');
  await p.hash('/care/plan/' + planId); const cd = await t();
  check('    Care details: one From → To card with day + date', cd.includes('Service dates') && cd.includes('7 Dec 2026') && cd.includes('Monday') && cd.includes('9 Dec 2026') && cd.includes('Wednesday') && cd.includes('3 service days') && !cd.includes('Day 1'), cd.slice(0, 400));
  await shot('21-care-details-nurse');
});

await step('availability after booking', async () => {
  await p.hash('/book/nurse-type'); await sleep(250); await p.click('Without expert', '.nurse-type'); await sleep(250); await p.click('3-Day Trial'); await p.click('Find Available Nurses');
  const [a1, u1] = split(await t());
  check('14 Booking blocks Priya for 7–9 Dec immediately', !a1.includes('Priya R.') && u1.includes('Priya R.'));
  check('13 Next full-package availability shown for Priya', u1.includes('10–12 December'), u1.slice(0, 300));
  check('    Every other nurse still available 7–9 Dec', ['Lakshmi K.', 'Sneha M.', 'Reshma S.', 'Asha V.', 'Deepa N.', 'Suma P.'].every((n) => a1.includes(n)));
  await p.hash('/book/nursing/dates'); await p.setInput('#start', '2026-12-10'); await p.click('Find Available Nurses');
  const [a2] = split(await t());
  check('15 Priya still available 10–12 Dec', a2.includes('Priya R.') && a2.includes('Lakshmi K.'));
  await p.hash('/book/nursing/dates'); await p.setInput('#start', '2026-12-08'); await p.click('Find Available Nurses');
  const [a3] = split(await t());
  check('16 Overlapping 8–10 Dec prevented for Priya (others free)', !a3.includes('Priya R.') && a3.includes('Lakshmi K.'));
  await p.hash('/book/nursing/dates'); await p.setInput('#start', '2026-12-13');
  check('17 Sunday start rejected', (await t()).includes('Sunday'));
  await p.setInput('#start', '2026-12-07');
  await p.hash('/pro/CW-N-001');
const np = await t();
  check('    Nurse profile: no title, Experience / Qualifications / Languages, no calendar', (await p.evaluate('document.querySelector(".topbar h1").innerText.trim()')) === '' && np.indexOf('Experience') < np.indexOf('Qualifications') && np.indexOf('Qualifications') < np.indexOf('Languages') && !/Certifications|Specialisations|Sample profile|Fictional|Availability/.test(np) && !(await p.evaluate('!!document.querySelector(".cal-grid")')));
  check('    Nurse profile: only View Packages + Book Session', (await p.evaluate('[...document.querySelectorAll(".sticky-cta button")].map(b => b.innerText.trim()).join("|")')) === 'View Packages|Book Session');
  await shot('17-nurse-profile');
  await p.hash('/pro/CW-E-002'); const ep = await t();
  check('    Expert profile: no consultation or dates cards, only View Packages + Book Session', !/Demonstration prices|Available dates|Working days|Certifications|Specialisations/.test(ep) && ep.includes('Experience') && (await p.evaluate('[...document.querySelectorAll(".sticky-cta button")].map(b => b.innerText.trim()).join("|")')) === 'View Packages|Book Session');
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
  // Browser: only the receipt is printed, from a hidden frame.
  await p.evaluate(`window.__printed = null; const ac = document.body.appendChild.bind(document.body);
    document.body.appendChild = (el) => { const r = ac(el); if (el.tagName === 'IFRAME') el.contentWindow.print = () => { window.__printed = el.contentDocument.body.innerText; }; return r; }`);
  await p.click('Print / save as PDF'); await sleep(400);
  const printed = (await p.evaluate('window.__printed')) ?? '';
  check('    Print / save as PDF prints the receipt only', printed.includes('Payment receipt') && printed.includes('Invoice no.') && printed.includes('₹10,000') && !printed.includes('My Bookings'), printed.slice(0, 200));
  // Phone (Expo Go): the receipt is handed to the app, which opens the phone's print screen.
  await p.evaluate('window.__msg = null; window.ReactNativeWebView = { postMessage: (m) => { window.__msg = JSON.parse(m); } }');
  await p.click('Print / save as PDF'); await sleep(200);
  check('    On the phone the receipt goes to the native print screen', await p.evaluate('!!window.__msg && window.__msg.type === "print" && window.__msg.html.includes("Invoice no.")'));
  await p.evaluate('delete window.ReactNativeWebView');
});

await step('failed payment', async () => {
  await p.hash('/book/nurse-type'); await sleep(250); await p.click('Without expert', '.nurse-type'); await sleep(250); await p.click('3-Day Trial');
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
  check('35 My Bookings > Upcoming: one Active nursing package card (not one per day), then appointments', (await activeTab()) === 'Upcoming' && (await cards()) === 1
    && ['Active nursing package', '3-DAY TRIAL', 'Starts 7 Dec', 'Priya R.', 'Newborn Care Nurse', '7 Dec – 9 Dec 2026', '9:00 AM – 5:00 PM', '0 of 3 shifts completed', '3 left', 'View plan', 'Extend care', 'Upcoming appointments', 'Lactation Consultation'].every((x) => b.includes(x)), b.slice(0, 500));
  await shot('35-bookings-nursing');
  const nv = await p.evaluate('document.querySelector(".care-card-n .next-visit")?.innerText ?? ""');
  check('    Package card shows the next visit (Mon, 7 Dec) and opens Visit Details', nv.includes('Visit on Mon, 7 Dec') && nv.includes('9:00 AM – 5:00 PM'), nv);
  await p.click('Visit on Mon, 7 Dec', '.next-visit'); await sleep(200);
  const vx = await t();
  check('    ...with shift 1 of 3, the care address and the plan', (await p.evaluate('location.hash')).startsWith('#/visit/') && vx.includes('Shift 1 of 3') && vx.includes('Care location') && vx.includes('Whitefield') && vx.includes('3-Day Trial') && vx.includes('View complete care plan'), vx.slice(0, 500));
  await p.hash('/bookings'); await sleep(200);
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
  check('38 Same card now shows extended care (7–12 Dec, 6 left)', (await cards()) === 1 && b2.includes('7 Dec – 12 Dec 2026') && b2.includes('0 of 6 shifts completed') && b2.includes('3-DAY TRIAL + EXTENSION'), b2.slice(0, 400));
  await p.click('View plan', '.care-card-n button'); await sleep(200);
  check('    View plan opens the care details with Replace nurse', (await p.evaluate('location.hash')).startsWith('#/care/plan/') && (await t()).includes('Service dates') && (await t()).includes('Replace nurse'));
  await p.click('Replace nurse');
  check('39 Replace: Submit disabled until a reason is chosen', await p.evaluate('[...document.querySelectorAll("button")].find(b => b.innerText.trim() === "Submit request").disabled'));
  await p.click('Punctuality or attendance');
  await shot('39-replace');
  await p.click('Submit request');
  check('    Request received', (await t()).includes('Request received'));
  await p.click('Back to My Bookings');
  check('    Card shows the replacement request', (await p.evaluate('location.hash')) === '#/bookings' && (await t()).includes('Replacement requested'));
  // A nursing plan that has ended: shown under Completed, not Upcoming.
  const ended = { id: 'CW-B-T9', type: 'nursing', customerId: 'CW-C-0001', serviceId: 'newborn-nursing', proId: 'CW-N-004', packageId: 'trial-3', optionLabel: '3-Day Trial', sessionsTotal: 3, amount: 10000, start: '2026-11-23', end: '2026-11-25', dates: ['2026-11-23', '2026-11-24', '2026-11-25'], shiftType: 'day', shiftStart: '09:00', shiftEnd: '17:00', status: 'confirmed', paymentStatus: 'paid', assignmentStatus: 'confirmed', createdAt: '2026-11-20' };
  await p.evaluate(`(() => { const k = "cradlewell:demo:v4"; const s = JSON.parse(localStorage.getItem(k)); s.db.bookings.push(${JSON.stringify(ended)}); localStorage.setItem(k, JSON.stringify(s)); })()`);
  await p.reload(); await p.hash('/bookings'); await sleep(300);
  check('    Upcoming: only the active nursing package', (await cards()) === 1);
  await p.click('Completed', '[role=tab]'); await sleep(200);
  const done = await t();
  check('    Completed shows the ended nursing plan', (await cards()) === 1 && done.includes('Nursing packages') && done.includes('3-DAY TRIAL') && done.includes('Completed') && done.includes('View plan') && !done.includes('Extend care'), done.slice(0, 300));
  await p.click('Upcoming', '[role=tab]');
  await p.evaluate(`(() => { const k = "cradlewell:demo:v4"; const s = JSON.parse(localStorage.getItem(k)); s.db.bookings = s.db.bookings.filter((b) => b.id !== 'CW-B-T9'); localStorage.setItem(k, JSON.stringify(s)); })()`);
  await p.reload();
});

await step('persistence', async () => {
  await p.hash('/bookings'); await p.reload();
  check('23 Bookings persist after reload', (await t()).includes('3-DAY TRIAL'));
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
  check('    Before window: just "Join session" (disabled, no time) + Reschedule', await p.evaluate('(() => { const b = [...document.querySelectorAll(".btn-pair > *")]; return b.length === 2 && b[0].innerText.trim() === "Join session" && b[0].disabled && b[1].innerText.includes("Reschedule"); })()') && !(await t()).includes('Join at'));
  await p.hash('/profile'); await p.click('3:52 PM'); await p.hash('/bookings');
  check('    Join active within 10 min (card: Join + View details)', (await t()).includes('Join session') && (await t()).includes('View details'));
  check('29 Meet test link labelled', (await t()).includes('Demo test link'));
  await p.hash('/appointment/CW-S-1001');
  check('    Details: Join and Reschedule side by side', await p.evaluate('(() => { const b = [...document.querySelectorAll(".btn-pair > *")].map(e => e.innerText.trim()); return b.length === 2 && b[0].includes("Join session") && b[1].includes("Reschedule"); })()'));
  await shot('29-details-join-reschedule');
  await p.click('Join session', '.btn-pair button'); await sleep(200);
  check('    Join opens the meeting inside the app (with Close)', (await p.evaluate('location.hash')) === '#/appointment/CW-S-1001/join' && (await p.evaluate('!!document.querySelector(".meeting iframe")')));
  await p.click('Close', '.meeting-bar button'); await sleep(150);
  check('    Close returns to the appointment', (await p.evaluate('location.hash')) === '#/appointment/CW-S-1001');
  await p.evaluate('window.__msgs = []; window.ReactNativeWebView = { postMessage: (m) => window.__msgs.push(JSON.parse(m)) }');
  await p.click('Join session', '.btn-pair button');
  check('    Phone app: Join asks the app to open the meeting in its own view', await p.evaluate('window.__msgs[0]?.type === "open" && /^https:/.test(window.__msgs[0]?.url) && window.__msgs[0]?.back === "/appointment/CW-S-1001"'));
  await p.evaluate('delete window.ReactNativeWebView');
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
  const rc = await t();
  check('32 Reschedule Confirmed! card: new time and original', rc.includes('Reschedule Confirmed!') && rc.includes('Originally') && rc.includes(picked) && rc.includes('View My Bookings'), rc.slice(0, 300));
  await p.click('View Appointment'); await sleep(200);
  const d = await t();
  check('    Details show new time and original', d.includes('Originally') && d.includes('Mon, 7 Dec 2026 · 3:00 PM') && d.includes(picked), picked);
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
  check('25 New customer: same Home, no experts or sessions until one is booked', x.includes('Priya') && !x.includes('Expert sessions') && x.includes('A little care makes a big difference.') && !x.includes('Your care experts') && !x.includes('Meet your care experts'));
  await p.hash('/experts'); await sleep(200);
  check('    New customer: experts page says none booked yet', (await t()).includes('No experts booked yet.'));
  await p.hash('/home');
  await p.click('Pregnancy Care', 'button.care-circle');
  check('    Pregnancy care opens Book Care with month 3', (await p.evaluate('location.hash')) === '#/book' && (await p.evaluate('document.querySelector(".mchip.selected")?.innerText.trim()')) === '3');
  const pg = await t();
  check('    Pregnancy care: pregnancy only (no switch, no postpartum services or experts)', pg.includes('Pregnancy Care') && !(await p.evaluate('!!document.querySelector(".type-toggle")')) && !/postpartum|postnatal|baby is|infant massage/i.test(pg) && pg.includes('Garbha Samskar'), pg.slice(0, 400));
  await p.hash('/home'); await p.click('Book an Expert', 'button.care-circle'); await sleep(200);
  check('    Book an Expert circle opens the Book Expert tab', (await p.evaluate('location.hash')) === '#/book-expert' && (await p.evaluate('document.querySelectorAll(".experts-grid .team-item").length')) === 8
    && (await p.evaluate('document.querySelector(".bottom-nav button.active").innerText.trim()')) === 'Book Expert');
  await p.click('Book Care', '.bottom-nav button'); await sleep(200);
  check('    Book Care tab still offers both stages', (await p.evaluate('[...document.querySelectorAll(".type-toggle button")].map(b => b.innerText.trim()).join("|")')) === 'Pregnancy|Postpartum');
  await p.hash('/home'); await p.click('Book a Nurse', 'button.care-circle');
  const nt = await t();
  const ntImgs = await p.evaluate('[...document.querySelectorAll(".nurse-type img.type-photo")].filter((i) => i.complete && i.naturalWidth > 0).length');
  check('    Book a Nurse asks: without expert or with expert (each with a picture)', (await p.evaluate('location.hash')) === '#/book/nurse-type' && nt.includes('Without expert') && nt.includes('With expert') && ntImgs === 2, String(ntImgs));
  await p.click('Without expert', '.nurse-type'); await sleep(200);
  const pkN = await p.evaluate('[...document.querySelectorAll(".card.selectable .strong")].map((e) => e.innerText)');
  check('    Without expert shows the nurse-only packages', (await p.evaluate('location.hash')) === '#/book/nursing' && pkN.includes('3-Day Trial') && pkN.includes('Monthly Night Care') && !pkN.some((x) => x.includes('Expert')), JSON.stringify(pkN));
  await p.click('Back', '.topbar button'); await sleep(200);
  await p.click('With expert', '.nurse-type'); await sleep(200);
  const pkE = await p.evaluate('[...document.querySelectorAll(".card.selectable .strong")].map((e) => e.innerText)');
  check('    With expert shows only the expert packages, with their sessions listed', (await p.evaluate('location.hash')) === '#/book/nursing' && pkE.length === 3 && pkE.every((x) => x.includes('+ Expert')) && (await t()).includes('online lactation session'), JSON.stringify(pkE));
  await p.hash('/bookings');
  const nb = await t();
  check('    New customer: no bookings yet (counts 0, Book Care button)', nb.includes('No upcoming sessions.') && nb.includes('Book Care') && (await p.evaluate('[...document.querySelectorAll(".stat-tabs .count")].map(e => e.textContent).join("|")')) === '0|0|0');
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
  await p.hash('/bookings');
  check('30 Sample bookings restore demo data', (await t()).includes('Meera') && !(await t()).includes('3-DAY TRIAL'));
});

await step('images', async () => {
  await p.hash('/home'); await sleep(500);
  const brokenHome = await p.evaluate('[...document.images].filter(i => i.complete && i.naturalWidth === 0).length');
  check('    Home: no broken images (missing photos show a placeholder)', brokenHome === 0, brokenHome);
  await p.hash('/bookings'); await sleep(500);
  const broken = await p.evaluate('[...document.images].filter(i => i.complete && i.naturalWidth === 0).length');
  check('26 No broken images (initials fallback)', broken === 0, broken);
});

await step('no tracking', async () => {
  const src = await p.evaluate('document.body.innerText.toLowerCase()');
  check('27 No baby/pregnancy tracking UI', !/tracker|track your|kick count|weight log|feeding log/.test(src));
});

await step('320px', async () => {
  await p.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 2, mobile: true });
  for (const h of ['/home', '/bookings', '/care', '/book', '/book-expert', '/book/services', '/book/nurse-type', '/book/nursing', '/pro/CW-N-001', '/pro/CW-E-002', '/profile', '/notifications']) {
    await p.hash(h);
    check(`    320px: no horizontal overflow ${h}`, !(await p.evaluate('document.documentElement.scrollWidth > window.innerWidth')));
  }
  await p.hash('/home'); await shot('320-home');
  const small = await p.evaluate('[...document.querySelectorAll("main button, main a, nav button")].filter(e => e.offsetParent && e.getBoundingClientRect().height < 44).map(e => (e.innerText || e.getAttribute("aria-label") || "").slice(0, 24))');
  check('    Touch targets >= 44px on Home', small.length === 0, JSON.stringify(small));
});

await step('landscape and desktop', async () => {
  const navSide = () => p.evaluate('(() => { const r = document.querySelector(".bottom-nav").getBoundingClientRect(); return r.left === 0 && r.top === 0 && r.height >= innerHeight - 1 && r.width < innerWidth / 3; })()');
  const cols = (sel) => p.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(sel)})).gridTemplateColumns.split(' ').length`);
  await p.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await p.hash('/home'); await sleep(200);
  check('    Phone sideways: menu moves to a slim side rail', await navSide());
  for (const h of ['/home', '/bookings', '/pro/CW-E-002', '/book/experts/lactation', '/book/nursing']) {
    await p.hash(h);
    check(`    Phone sideways: no horizontal overflow ${h}`, !(await p.evaluate('document.documentElement.scrollWidth > window.innerWidth')));
  }
  await p.hash('/pro/CW-E-002'); check('    Phone sideways: profile cards side by side', (await cols('.info-grid')) === 2);
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await p.hash('/bookings'); await sleep(200);
  check('    Desktop: sidebar menu and bookings two per row', (await navSide()) && (await cols('.card-grid')) === 2);
  await p.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
});

await step('pregnancy combination package', async () => {
  // Buy a package, see it in My Bookings, then the care team schedules a session (same rules the dashboard uses).
  await p.hash('/home'); await sleep(200);
  await p.click('Pregnancy Care', 'button.care-circle'); await sleep(200);
  await p.click('Month 5', 'button.mchip'); await sleep(150);
  await p.click('Second Trimester Care', '.pkg-card'); await sleep(250);
  const rv = await t();
  check('    Package review: what is included, price and how scheduling works', (await p.evaluate('location.hash')) === '#/book/review' && rv.includes('Second Trimester Care')
    && rv.includes('4 × Prenatal Yoga') && rv.includes('2 × Physiotherapy') && rv.includes('8 online sessions') && rv.includes('will call you within a day') && rv.includes('Pay ₹5,999'), rv.slice(0, 400));
  await p.click('Pay ₹5,999'); await sleep(1300);
  const cf = await t();
  check('    Paid: confirmation says the coordinator will schedule the sessions', /#\/book\/confirmed\//.test(await p.evaluate('location.hash')) && cf.includes('Booking Confirmed!') && cf.includes('8 online sessions'), cf.slice(0, 300));
  await p.click('View My Bookings'); await sleep(250);
  const mb = await p.evaluate('document.querySelector(".pkg-booking")?.innerText ?? ""');
  check('    My Bookings shows the package: 0 of 8 scheduled, each service listed', mb.includes('Second Trimester Care') && mb.includes('0 of 8 sessions scheduled') && mb.includes('8 to schedule') && mb.includes('Physiotherapy'), mb);
  const bid = await store('s.db.bookings.filter((b) => b.type === "package").slice(-1)[0].id');
  const out = await p.evaluate(`(async () => {
    const { schedulePackageSession } = await import('/src/lib/bookings.js');
    const K = "cradlewell:demo:v4"; const st = JSON.parse(localStorage.getItem(K));
    const r = schedulePackageSession(st.db, { bookingId: "${bid}", serviceId: "prenatal-yoga", proId: "CW-E-004", date: "2026-12-08", start: "17:00" }, st.db.demoClock);
    if (r.error) return r.error;
    const bad = schedulePackageSession(r.db, { bookingId: "${bid}", serviceId: "garbha-samskar", proId: "CW-E-007", date: "2026-12-09", start: "11:00" }, st.db.demoClock).error;
    st.db = r.db; localStorage.setItem(K, JSON.stringify(st)); return "ok|" + bad;
  })()`);
  check('    Scheduling: a yoga session is added; a service not in the package is refused', out.startsWith('ok|') && out.includes('not part of this package'), out);
  await p.reload(); await sleep(500); await p.hash('/bookings'); await sleep(300);
  const mb2 = await p.evaluate('document.querySelector(".pkg-booking")?.innerText ?? ""');
  check('    After scheduling: 1 of 8 scheduled and the session is an upcoming appointment', mb2.includes('1 of 8 sessions scheduled') && (await t()).includes('Prenatal Yoga') && (await t()).includes('Prenatal Yoga · 1 of 4'), mb2);
});

await step('real clock', async () => {
  // Without the test pin the app reads today's real IST date and time, and hides the clock controls.
  const today = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' }).formatToParts(new Date());
  const day = today.find((x) => x.type === 'day').value, month = today.find((x) => x.type === 'month').value;
  await p.evaluate('localStorage.removeItem("cradlewell:clock")');
  await p.hash('/profile'); await sleep(1200);
  const txt = await t();
  check('    Real clock: Profile shows today\'s date and no clock buttons', txt.includes('Current date and time') && txt.includes(`${day} ${month}`) && !txt.includes('+ 10 min'));
  await p.evaluate('localStorage.setItem("cradlewell:clock", "fixed")');
});

console.log(results.join('\n'));
const errs = p.errors.filter((e) => !e.includes('/assets/profiles/') && !e.includes('/assets/home/'));
console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => !r.startsWith('PASS')).length} failed`);
console.log('JS errors:', errs.length ? errs : 'none');
p.close();
process.exit(results.some((r) => !r.startsWith('PASS')) || errs.length ? 1 : 0);
