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
const shot = async (name) => { if (OUT) await p.screenshot(`${OUT}/${name}.png`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = (expr) => p.evaluate(`(() => { const s = JSON.parse(localStorage.getItem("cradlewell:demo:v4")); return ${expr}; })()`);
const activeTab = () => p.evaluate('document.querySelector(".bk-tabs .active .label").textContent');
const split = (x) => { const [a, b = ''] = x.split('Unavailable for your dates'); return [a, b]; };

// Care dates: the care address is required; choose the saved home address, then find nurses.
const findNurses = async () => { await p.click('Flat 402', '.opt'); await p.click('Find Available Nurses'); };
await p.goto(BASE);
await p.evaluate('localStorage.clear(); localStorage.setItem("cradlewell:api", "off"); localStorage.setItem("cradlewell:clock", "fixed")'); // fixed offline demo data and clock
await p.evaluate('sessionStorage.clear(); history.replaceState(null, "", location.pathname)');
await p.reload();
await p.hash('/book'); await p.hash('/book/experts/lactation'); await p.hash('/pro/CW-E-002');
const backOnce = async () => { await p.evaluate('document.querySelector(".topbar .icon-btn").click()'); await sleep(250); return p.evaluate('location.hash'); };
check('    Back goes one page back each time', (await backOnce()) === '#/book/experts/lactation' && (await backOnce()) === '#/book');
check('    Phone Back button uses the same steps', (await p.evaluate('window.cradlewellBack()')) && (await sleep(250), await p.evaluate('location.hash')) === '#/home' && (await p.evaluate('window.cradlewellBack()')) === false);
// Sample data on this phone (offline demo), as Profile's old "Load demo" / "Delete demo" did.
const setSeed = async (persona) => { await p.evaluate(`import('/src/lib/seed.js').then((m) => localStorage.setItem('cradlewell:demo:v4', JSON.stringify({ db: m.buildSeed('${persona}') })))`); await sleep(200); await p.reload(); await p.evaluate('window.confirm = () => true'); };
await p.goto(`${BASE}#/home`);
check('00 Fresh start: new Home design', (await t()).includes('A little care makes a big difference.'));
await p.hash('/bookings');
check('    Fresh start has no sessions in My Bookings', (await t()).includes('Your care journey starts here.') && !(await t()).includes('Meera S.'));
await p.evaluate('window.confirm = () => true');
await setSeed('existing');
await p.hash('/home');

await step('home', async () => {
  await p.hash('/home'); const h = await t();
  check('01 Same Home for every customer (banners, care, help; no experts row)', ['A little care makes a big difference.', 'Talk to an expert', 'With you at every step, mama.', 'Explore your care options', 'Prepare for motherhood with confidence.', 'Find your nurse', 'Find feeding support', 'Explore wellness care', 'How can we care for you?', 'Pregnancy Care', 'Book an Expert', 'Book a Nurse'].every((x) => h.includes(x)) && !h.includes('Postpartum Care') && !h.includes('Contact care team') && !h.includes('Upcoming') && !h.includes('Professional care at home') && !h.includes('Your care experts'));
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
    && es.includes('Today · 4:00 PM – 4:30 PM') && es.includes('Today · 6:00 PM – 6:45 PM') && es.includes('Join now') && !/In \d+ (hr|min)/.test(es) && !es.includes('Meera S. ·') && !/Session \d+ of/.test(es) && es.includes(`View all (${upcoming})`), JSON.stringify({ esCards, es, upcoming }));
  await p.click('Lactation Consultation', '.expert-sessions .visit'); await sleep(200);
  check('    Tapping a session opens its details', (await p.evaluate('location.hash')) === '#/appointment/CW-S-1001');
  await p.hash('/home'); await sleep(200);
  // No expert session today or tomorrow: one "Next expert session" card with the expert's photo.
  const saved = await p.evaluate('localStorage.getItem("cradlewell:demo:v4")');
  await p.evaluate(`(() => { const k = "cradlewell:demo:v4"; const s = JSON.parse(localStorage.getItem(k)); s.db.sessions = s.db.sessions.filter((x) => !(x.mode === "online" && x.date <= "2026-12-04")); localStorage.setItem(k, JSON.stringify(s)); })()`);
  await p.reload(); await sleep(400); await p.hash('/home'); await sleep(300);
  const ns = await p.evaluate('document.querySelector(".expert-sessions")?.innerText ?? ""');
  const nsHeads = await p.evaluate('[...document.querySelectorAll(".expert-sessions .visit-when")].map((x) => x.innerText.trim())');
  check('    No session today or tomorrow: the next 2 sessions, each with day, date and time on top and the expert photo', nsHeads.length === 2 && nsHeads[0] === 'Sat, 5 Dec · 10:00 AM – 10:30 AM' && nsHeads[1].startsWith('Mon, 7 Dec')
    && ns.includes('Nutrition Consultation') && ns.includes('Anjali P.') && (await p.evaluate('document.querySelectorAll(".expert-sessions .visit .avatar img").length')) === 2, JSON.stringify(nsHeads));
  await p.click('Sat, 5 Dec', '.expert-sessions .visit'); await sleep(200);
  check('    Tapping it opens the session details', (await p.evaluate('location.hash')).startsWith('#/appointment/'));
  // Nothing today: tomorrow's sessions come first.
  await p.evaluate('localStorage.setItem("cradlewell:demo:v4", ' + JSON.stringify(saved) + ')');
  await p.evaluate(`(() => { const k = "cradlewell:demo:v4"; const s = JSON.parse(localStorage.getItem(k)); s.db.sessions = s.db.sessions.filter((x) => !(x.mode === "online" && x.date === "2026-12-03")); localStorage.setItem(k, JSON.stringify(s)); })()`);
  await p.reload(); await sleep(400); await p.hash('/home'); await sleep(300);
  const tmHeads = await p.evaluate('[...document.querySelectorAll(".expert-sessions .visit-when")].map((x) => x.innerText.trim())');
  check("    No session today: tomorrow's session first, then the next upcoming one (2 in all)", tmHeads.length === 2 && tmHeads[0] === 'Tomorrow · 11:00 AM – 11:45 AM' && tmHeads[1] === 'Sat, 5 Dec · 10:00 AM – 10:30 AM', JSON.stringify(tmHeads));
  await p.evaluate('localStorage.setItem("cradlewell:demo:v4", ' + JSON.stringify(saved) + ')'); await p.reload(); await sleep(400); await p.hash('/home'); await sleep(300);
  await p.click('View all', '.expert-sessions button'); await sleep(200);
  check('    View all opens My Bookings > Upcoming with Experts selected', (await p.evaluate('location.hash')) === '#/bookings' && (await activeTab()).startsWith('Upcoming') && (await p.evaluate('document.querySelector(".bk-filters .active")?.innerText.trim()')) === 'Experts');
  await p.click('All', '.bk-filters button'); await sleep(100);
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
  check('    Nurse visits: today under way, tomorrow a backup nurse', !nv.includes('With you now') && nv.includes('Backup nurse') && nv.includes('Covering for ' + names[0]), nv);
  await p.click(names[0], '.nurse-visits .visit'); await sleep(200);
  const vd = await t();
  const steps = await p.evaluate('[...document.querySelectorAll(".timeline li")].map((li) => li.className + ":" + li.querySelector(".strong").innerText)');
  check('    Tapping a visit opens Visit Details (today, in progress, shift times, nurse, status)', (await p.evaluate('location.hash')) === '#/visit/CW-S-T1'
    && ["Today's visit", 'In progress', '9:00 AM – 5:00 PM', '8-hour day shift', 'Your nurse today', 'Priya R.', 'Primary assigned nurse', 'Visit status', "What's included in this visit?"].every((x) => vd.includes(x)) && !vd.includes('View nurse profile') && !vd.includes('Newborn Care Nurse')
    && !(await p.evaluate('!!document.querySelector("button.avatar, [aria-label=\'Contact the care team\']")'))
    && steps.join('|') === 'done:Nurse assigned|done:Shift confirmed|done:Shift started|current:Shift completed', JSON.stringify({ steps, vd: vd.slice(0, 400) }));
  await p.hash('/home'); await sleep(200);
  await p.click(names[1], '.nurse-visits .visit'); await sleep(200);
  const vd2 = await t();
  check("    Tomorrow's visit: backup nurse, nurse arrives next", (await p.evaluate('location.hash')) === '#/visit/CW-S-T2' && vd2.includes("Tomorrow's visit") && vd2.includes('Confirmed')
    && vd2.includes('Backup nurse · covering for Priya R.') && vd2.includes('Expected at 9:00 AM') && vd2.includes('Scheduled for tomorrow, 5:00 PM'), vd2.slice(0, 400));
  check('    The nurse profile does not open from a visit (no View nurse profile, photo not a link)', !vd2.includes('View nurse profile') && !(await p.evaluate('!!document.querySelector("button.avatar")')));
  await edit(`(db) => { db.sessions = db.sessions.filter((x) => x.id !== 'CW-S-T1' && x.id !== 'CW-S-T2'); }`);
  await p.reload(); await sleep(400); await p.hash('/home'); await sleep(300);
  const nv2 = await p.evaluate('document.querySelector(".nurse-visits")?.innerText ?? ""');
  check('    No visit today or tomorrow: shows the next visit', !nv2.includes('Next nurse visit') && /^\w{3}, \d{1,2} \w{3} · 9:00 AM – 5:00 PM$/.test(await p.evaluate('document.querySelector(".empty-visit .nv-date")?.innerText.trim()')) && !nv2.includes('Upcoming'), nv2);
  await p.evaluate('document.querySelector(".empty-visit").click()'); await sleep(250);
  check('    Tapping the next visit opens its Visit Details', (await p.evaluate('location.hash')).startsWith('#/visit/'));
  await p.hash('/home'); await sleep(250);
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
  check('    Book Expert tab: all 5 experts with photos, name and speciality', (await p.evaluate('location.hash')) === '#/book-expert' && (await t()).includes('Book an Expert') && ex.length === 5 && exImgs === 5, JSON.stringify({ ex, exImgs }));
  await p.click('Meera S.', '.experts-grid .team-item'); await sleep(250);
  check('    Tapping an expert opens their profile with Book Session (Book Expert tab stays selected)', (await p.evaluate('location.hash')) === '#/pro/CW-E-002' && (await t()).includes('Book Session')
    && (await p.evaluate('document.querySelector(".bottom-nav button.active").innerText.trim()')) === 'Book Expert');
  await p.hash('/home');
  const imgs = await p.evaluate('[...document.querySelectorAll("img.photo")].map(i => i.naturalWidth > 0).join(",")');
  check('    All Home photos load (6 banners, 3 care circles incl. Book an Expert)', imgs === Array(9).fill('true').join(','), imgs);
});

await step('my bookings', async () => {
  await p.hash('/bookings');
  check('02 My Bookings opens on Upcoming (Upcoming / Completed tabs with counts, no Rescheduled tab)', (await activeTab()).startsWith('Upcoming') && (await p.evaluate('[...document.querySelectorAll(".bk-tabs .label")].map(b => b.textContent.trim()).join("|")')) === 'Upcoming|Completed');
  check('    All / Nursing / Experts filters', (await p.evaluate('[...document.querySelectorAll(".bk-filters button")].map(b => b.textContent.trim()).join("|")')) === 'All|Nursing|Experts');
  const z0 = await t();
  const first = await p.evaluate('[...document.querySelectorAll(".appt-card .visit-when")].map(e => e.textContent.trim())');
  check('    Appointments as cards: only the first 3, then View all', first.length === 3 && z0.includes('View all ('), JSON.stringify(first));
  check('    Cards: no View details, Reschedule, "Join from …", "1 of 4" or nurse role line', !z0.includes('View details') && !/Reschedule/.test(z0.split('Rescheduled').join('')) && !z0.includes('Join from') && !/\d of 4/.test(z0) && !z0.includes('Newborn Care Nurse'), z0.slice(0, 600));
  check("    Today's 4:00 PM card says Join now (the join window is open)", (await p.evaluate('document.querySelector(".appt-card").innerText')).includes('Join now'));
  await p.click('View all (', '.appt-section button'); await sleep(200);
  const z = await t();
  const heads = await p.evaluate('[...document.querySelectorAll(".appt-card .visit-when")].map(e => e.textContent.trim())');
  const upCount = await p.evaluate('document.querySelector(".bk-tabs .active .count").textContent');
  const ongoing = await p.evaluate('document.querySelectorAll(".care-card-n").length');
  check('    Header, subtitle, no support button or Need help line, and the Upcoming count', z.includes('All your care, in one place.') && !(await p.evaluate('document.querySelector("[aria-label=\'Contact the care team\']")')) && !z.includes('Need help') && upCount === String(heads.length + ongoing) && z.includes('Upcoming appointments'), JSON.stringify({ upCount, n: heads.length, ongoing }));
  check('    Upcoming shows expert sessions only (no nurse shifts)', !z.includes('View Nurse Details') && !z.includes('Newborn Nurse'), z.slice(0, 300));
  check('03 Upcoming lists all sessions still to come, each with its day and time (Today · 4:00 PM)', z.includes('Meera S.') && z.includes('Kavya M.') && z.includes('Anjali') && heads[0] === 'Today · 4:00 PM – 4:30 PM' && heads.some((h) => h.startsWith('Tomorrow · 11:00 AM')) && heads.some((h) => h.startsWith('Sat, 5 Dec · 10:00 AM')) && z.includes('Show less'), JSON.stringify(heads));
  check('    Ongoing care card: the nurse is not a link', !(await p.evaluate('!!document.querySelector(".care-card-n button.nurse-who, .care-card-n button.avatar")')));
  await shot('02-bookings-upcoming');
  await p.click('Completed'); const c = await t();
  check('    Completed tab lists finished sessions', c.includes('Lactation Consultation') && c.includes('Mental Wellness Consultation') && !c.includes('Anjali'));
  await p.click('Upcoming');
  await p.evaluate('document.querySelector(".appt-card .avatar").click()'); await sleep(200);
  check('04 Tapping the expert photo on a card opens the appointment details', (await p.evaluate('location.hash')) === '#/appointment/CW-S-1001');
  const ad = await t();
  check('    Appointment details keep Join session and Reschedule; no View receipt, expert profile not a link', ad.includes('Join session') && ad.includes('Reschedule') && !ad.includes('View receipt') && !(await p.evaluate('!!document.querySelector(".page button.avatar, .page .name-link")')), ad.slice(0, 300));
  await p.hash('/bookings'); await sleep(250);
  await p.click('Postnatal Yoga Consultation', '.appt-card'); await sleep(200);
  check('    Tapping anywhere on a card opens the appointment details', (await p.evaluate('location.hash')) === '#/appointment/CW-S-1002');
  await p.hash('/pro/CW-E-002/visit'); const pr = await t();
  check('    Expert profile from a booking: no View Packages / Book Session', pr.includes('IBCLC') && !pr.includes('View Packages') && !pr.includes('Book Session'));
  await shot('04-profile-expert');
  await p.hash('/appointment/CW-S-1002/reschedule'); await sleep(250);
  check('    Reschedule: the expert photo is not a link', !(await p.evaluate('!!document.querySelector(".page button.avatar")')));
  await p.hash('/bookings');
});

await step('my care removed', async () => {
  check('05 No My Care tab in the menu', !(await p.evaluate('document.querySelector(".bottom-nav").innerText')).includes('My Care'));
  await p.hash('/care'); const x = await t();
  check('    Old My Care link opens My Bookings', x.includes('My Bookings') && x.includes('Upcoming appointments') && !x.includes('My Care Team'));
  await p.hash('/profile'); await sleep(200);
  const hp = await t();
  check('    Help: one Need help card on Profile (no Help & Support row)', hp.includes('Need help?') && hp.includes('Contact us') && !hp.includes('Help & Support') && (await p.evaluate('document.querySelector(".help-card a").getAttribute("href")')).startsWith('mailto:'), hp.slice(0, 300));
});

await step('book care single page', async () => {
  await p.hash('/book'); const x = await t();
  check('06 Book Care shows 3 buttons: Pregnancy, Nurse with expert, Nurse without expert', await p.evaluate('[...document.querySelectorAll(".care-choice button")].map(b => b.innerText.trim()).join("|")') === 'Pregnancy|Nurse with expert|Nurse without expert');
  check('    Nothing preselected, no packages until selected', !(await p.evaluate('!!document.querySelector(".care-choice .active")')) && !x.includes('Care packages for month') && !(await p.evaluate('!!document.querySelector(".shift-seg")')));
  await shot('06-book-start');
  await p.click('Pregnancy', '.care-choice button');
  check('    Pregnancy asks the month question', (await t()).includes('Which month of pregnancy are you in?'));
  check('    Months 3–9 only, month 3 selected by default', (await p.evaluate('[...document.querySelectorAll(".mchip")].map(b => b.innerText).join(",")')) === '3,4,5,6,7,8,9' && (await p.evaluate('document.querySelector(".mchip.selected")?.innerText')) === '3');
  check('    Later pregnancy packages listed with start month', (await t()).includes('Later in your pregnancy') && (await t()).includes('From month 4'));
  check('    Month 3 package card says Month 3–4 and marks single sessions 1-to-1', (await pkgNames()).join() === 'Month 3 Pregnancy Care' && (await t()).includes('Month 3–4') && (await t()).includes('8 × Garbha Samskar') && (await t()).includes('1-to-1 Nutrition Consultation') && (await t()).includes('₹12,700'));
  check('    Pregnancy shows only combination packages (no single services)', !(await p.evaluate('document.querySelector(".page .grid3 .tile")')) && (await pkgNames()).length > 0);
  await p.click('Month 4', 'button.mchip');
  const m4 = await pkgNames(); const m4t = await t();
  check('07 Month 4: the month 4 package (4 Garbha Samskar, 8 yoga, 1-to-1 nutrition and mental wellness)', m4.join() === 'Month 4 Pregnancy Care' && m4t.includes('4 × Garbha Samskar') && m4t.includes('1-to-1 Mental Wellness Consultation') && m4t.includes('₹13,500') && (await p.evaluate('location.hash')) === '#/book', JSON.stringify(m4));
  await shot('07-catalogue-month4');
  await p.click('Month 5', 'button.mchip');
  const m5 = await pkgNames();
  check('08 Month 5: month-4 package gone, Month 5 package shown', !m5.includes('Month 4 Pregnancy Care') && m5.includes('Month 5 Pregnancy Care'), JSON.stringify(m5));
  await p.click('Nurse with expert', '.care-choice button'); await sleep(150);
  const nx = await p.evaluate('[...document.querySelectorAll(".card.selectable .strong")].map((e) => e.innerText)');
  check('    Nurse with expert: Day / Night and 3 expert packages (15, 30, 45 days) on the same page', (await p.evaluate('location.hash')) === '#/book' && !(await t()).includes('Which month') && nx.length === 3 && nx.every((n) => n.includes('+ Expert')), JSON.stringify(nx));
  await p.click('Nurse without expert', '.care-choice button'); await sleep(150);
  await p.click('Night', '.shift-seg button'); await sleep(150);
  const nn = await p.evaluate('[...document.querySelectorAll(".card.selectable .strong")].map((e) => e.innerText)');
  check('09 Nurse without expert, Night: 4 packages at night prices, no expert ones', nn.length === 4 && nn.includes('30-Day Care') && (await t()).includes('₹90,000') && !nn.some((n) => n.includes('Expert')), JSON.stringify(nn));
  await p.click('Pregnancy', '.care-choice button');
  check('    ...and the month is remembered', await p.evaluate('document.querySelector(".mchip.selected")?.innerText') === '5');
  await p.click('Nurse without expert', '.care-choice button'); await sleep(150);
  await p.click('Day', '.shift-seg button'); await sleep(100);
});

await step('nursing booking', async () => {
  await shot('10-nursing-packages');
  await p.click('3-Day Trial'); await sleep(200);
  await p.click('Back', '.topbar button'); await sleep(200);
  check('    Picked in Book Care: Back on the dates screen returns to Book Care', (await p.evaluate('location.hash')) === '#/book' && !!(await p.evaluate('document.querySelector(".care-choice .active")')));
  await p.click('3-Day Trial'); await sleep(200);
  const v = await p.evaluate('[document.getElementById("start").value, document.getElementById("end").value]');
  // Demo clock: Thu 3 Dec, 3:52 PM. The 9:00 AM day shift has started, so care starts tomorrow (Fri 4 Dec);
  // 3 service days skip Sunday: Fri 4, Sat 5, Mon 7.
  check('10 Day shift after 9 AM: starts tomorrow by default; end date skips Sunday', v[0] === '2026-12-04' && v[1] === '2026-12-07' && (await p.evaluate('document.getElementById("start").min')) === '2026-12-04', JSON.stringify(v));
  await p.setInput('#start', '2026-12-03'); await sleep(100);
  check('    Today is refused once the shift time has started', (await t()).includes("Today's shift time has already started"));
  await p.setInput('#start', '2026-12-06'); await sleep(100);
  check('    A Sunday start is refused (weekly off)', (await t()).includes('cannot start on a Sunday'));
  await p.setInput('#start', '2026-12-07'); await sleep(100);
  const v7 = await p.evaluate('[document.getElementById("start").value, document.getElementById("end").value]');
  check('    Customer picks 7 Dec: end date follows (9 Dec)', v7[0] === '2026-12-07' && v7[1] === '2026-12-09', JSON.stringify(v7));
  await shot('10-nursing-dates');
  await p.setInput('#end', '2026-12-10');
  check('    Edited end date validated', (await t()).includes('exactly 3 service days'));
  await p.click('Use suggested end date');
  const noAddr = await p.evaluate('[...document.querySelectorAll(".sticky-cta button")].map((b) => b.disabled + ":" + b.innerText).join()');
  check('    Care address is required: no address chosen, cannot continue', noAddr === 'true:Add the care address to continue' && (await t()).includes('Choose the address where the nurse will come'), noAddr);
  await findNurses();
  const [avail, unav] = split(await t());
  const ALL_NURSES = ['Priya R.', 'Lakshmi K.', 'Sneha M.', 'Reshma S.', 'Asha V.', 'Deepa N.', 'Suma P.'];
  check('11 7–9 Dec: every nurse is available (no sample bookings or leave)', ALL_NURSES.every((n) => avail.includes(n)), avail.slice(0, 300));
  check('12 Nobody listed as unavailable', unav === '' || !ALL_NURSES.some((n) => unav.includes(n)), unav.slice(0, 200));
  await shot('11-nurse-availability');
  await p.click('Select nurse');
  const r = await t();
  check('    Review shows hold + address, no "Your details" card', r.includes('Priya R.') && r.includes('held for you') && r.includes('Care address') && !r.includes('Your details') && r.includes('Payment summary'));
  await shot('19-review-nursing');
  await p.click('Pay'); await sleep(1500);
  const c = await t();
  check('19 Simulated payment creates booking', c.includes('Booking Confirmed!') && c.includes('CW-B-'));
  await shot('20-confirmed');
  await p.click('View My Bookings');
  const mc = await t();
  check('21 Booked nurse appears in My Bookings > Your ongoing care', mc.includes('Your ongoing care') && mc.includes('Priya') && !mc.includes('Starts 7 Dec') && (await activeTab()) === 'Upcoming');
  const planId = await store('s.db.bookings.filter((b) => b.type === "nursing").slice(-1)[0].id');
  await p.hash('/care/plan/' + planId); const cd = await t();
  check('    Care details: package card with status, nurse photo, dates, shift and home address', cd.includes('YOUR CARE PACKAGE') && cd.includes('Confirmed') && cd.includes('3-Day Trial') && cd.includes('Priya R.') && cd.includes('Assigned nurse')
    && cd.includes('7 December – 9 December') && cd.includes('9:00 AM – 5:00 PM') && cd.includes('Whitefield') && (await p.evaluate('!!document.querySelector(".plan-head .avatar img")')), cd.slice(0, 500));
  check('    Care details: no Booking ID or Assignment', !cd.includes('Booking ID') && !cd.includes('Assignment'), cd.slice(0, 400));
  check('    Care details: Your schedule (3 nurse visits, no expert row for nurse only), then Invoice, Extend care and Replace nurse',
    cd.includes('Your schedule') && cd.includes('View your 3 nurse visits') && !cd.includes('Expert sessions')
    && ['Invoice', 'Extend care', 'Replace nurse'].every((x) => cd.includes(x)), cd.slice(0, 800));
  await p.click('Nursing schedule', '.list-row'); await sleep(200);
  const ns = await t();
  check('    Nursing schedule: month calendar with the 3 visit days marked, the next visit chosen', (await p.evaluate('location.hash')).endsWith('/schedule') && ns.includes('December 2026') && ns.includes('Scheduled nurse visit')
    && (await p.evaluate('document.querySelectorAll(".vc-day.has").length')) === 3 && (await p.evaluate('document.querySelector(".vc-day.sel")?.innerText.trim()')) === '7', ns.slice(0, 300));
  check('    Day card: Confirmed, Visit 1 of 3, nurse photo and name, time; no View visit details, nurse not a link', ['Monday, 7 December', 'Confirmed', 'Visit 1 of 3', 'Priya R.', '9:00 AM – 5:00 PM'].every((x) => ns.includes(x)) && !ns.includes('View visit details') && (await p.evaluate('!!document.querySelector(".vd-card .avatar img") && !document.querySelector(".vd-card button")')), ns);
  await p.evaluate('[...document.querySelectorAll(".vc-day")].find((b) => b.innerText.trim() === "10").click()'); await sleep(150);
  check('    A day without a visit says No nurse visit', (await t()).includes('Thursday, 10 December') && (await t()).includes('No nurse visit'));
  await p.hash('/care/plan/' + planId); await sleep(200);
  // A nurse + expert package also lists its expert sessions, with the expert's photo.
  const savedX = await p.evaluate('localStorage.getItem("cradlewell:demo:v4")');
  await p.evaluate(`(() => { const k = "cradlewell:demo:v4"; const s = JSON.parse(localStorage.getItem(k)); s.db.bookings.find((x) => x.id === "${planId}").packageId = "care-15-expert"; localStorage.setItem(k, JSON.stringify(s)); })()`);
  await p.reload(); await sleep(400);
  check('    Nurse + expert package: Expert sessions row', (await t()).includes('15-Day Care + Expert') && (await t()).includes('View included consultations'));
  await p.click('Expert sessions', '.list-row'); await sleep(200);
  const xs = await t();
  check('    Expert sessions: nothing booked automatically; the lactation session is To schedule, with the expert photo', (await p.evaluate('location.hash')).endsWith('/experts') && xs.includes('To schedule') && xs.includes('Lactation Consultation') && xs.includes('Meera S.') && xs.includes('choose a date and time') && xs.includes('Schedule now') && !xs.includes('Upcoming') && (await p.evaluate('!!document.querySelector(".card.visit .avatar img")')), xs.slice(0, 400));
  // Once the care team books it, it moves to Upcoming.
  await p.evaluate(`(() => { const k = "cradlewell:demo:v4"; const s = JSON.parse(localStorage.getItem(k)); s.db.sessions.push({ id: 'CW-S-XL', bookingId: "${planId}", customerId: 'CW-C-0001', proId: 'CW-E-002', serviceId: 'lactation', title: 'Lactation Consultation', date: '2026-12-08', start: '11:00', end: '11:30', mode: 'online', status: 'confirmed', seq: 1, of: 1, meetUrl: 'https://meet.google.com/' }); localStorage.setItem(k, JSON.stringify(s)); })()`);
  await p.reload(); await sleep(400);
  const xs2 = await t();
  check('    ...scheduled by the care team: shown under Upcoming, no longer To schedule', xs2.includes('Upcoming') && xs2.includes('Tue, 8 Dec') && !xs2.includes('To schedule'), xs2.slice(0, 400));
  await p.click('Lactation Consultation', '.appt-card'); await sleep(200);
  check('    ...and opens its appointment details, where it can be rescheduled', (await p.evaluate('location.hash')).startsWith('#/appointment/') && (await t()).includes('Reschedule'));
  // Yoga: group classes arranged by the care team; the family can swap them once.
  await p.hash('/care/plan/' + planId + '/experts'); await sleep(250);
  const yx = await t();
  check('    Yoga classes: 4 group classes arranged by the care team, not self-scheduled, with a Swap button', yx.includes('Yoga classes') && yx.includes('4 postnatal yoga classes') && yx.includes('Swap yoga classes') && !(await p.evaluate('[...document.querySelectorAll(".card.visit")].some((c) => /Yoga/.test(c.innerText))')), yx.slice(0, 500));
  // Home: a Yoga classes card; keep the classes and choose a time, the next classes follow at the same time.
  await p.hash('/home'); await sleep(250);
  check('    Home: a Yoga classes card with the other Schedule cards', await p.evaluate(`!!document.querySelector('.sched-card[aria-label="Plan your yoga classes"]')`));
  await p.evaluate(`document.querySelector('.sched-card[aria-label="Plan your yoga classes"]').click()`); await sleep(250);
  const yc = await t();
  check('    Asks: keep the yoga classes or swap them', (await p.evaluate('location.hash')) === '#/yoga/' + planId && yc.includes('Keep my yoga classes') && yc.includes('Swap yoga classes'), yc.slice(0, 300));
  await p.click('Keep my yoga classes', '.yoga-pick'); await sleep(250);
  const ydays = await p.evaluate('[...document.querySelectorAll(".datechip:not([disabled])")].map((b) => b.getAttribute("aria-label").split(",")[0])');
  check('    Only Tuesdays and Fridays can be picked; fixed time 7:00 – 8:30 AM, no time to choose', ydays.length > 0 && ydays.every((d) => d === 'Tuesday' || d === 'Friday') && (await t()).includes('Tuesdays and Fridays, 7:00 – 8:30 AM') && !(await p.evaluate('!!document.querySelector(".slot")')), JSON.stringify(ydays));
  await p.evaluate('document.querySelector(".datechip:not([disabled])").click()'); await sleep(150);
  const yt = '7:00 AM – 8:30 AM';
  const yp = await p.evaluate('document.querySelector(".yoga-plan")?.innerText ?? ""');
  check('    Shows all 4 class dates (Tuesdays and Fridays) at 7:00 – 8:30 AM', yp.includes('Your 4 classes · ' + yt) && (yp.match(/Class \d/g) ?? []).length === 4 && (yp.match(/Tuesday|Friday/g) ?? []).length === 4, yp);
  await shot('38-yoga-time');
  await p.click('Confirm 4 classes', '.sticky-cta button'); await sleep(300);
  const yc2 = await t();
  check('    Booking Confirmed: service, the 4 dates and time, View My Bookings and Go to Home', (await p.evaluate('location.hash')).startsWith('#/scheduled/') && yc2.includes('Booking Confirmed!') && yc2.includes('Postnatal Yoga') && yc2.includes(yt) && (yc2.match(/(Mon|Tue|Wed|Thu|Fri|Sat), \d+ Dec/g) ?? []).length === 4 && yc2.includes('View My Bookings') && yc2.includes('Go to Home') && !yc2.includes('care team'), yc2.slice(0, 500));
  await shot('39-yoga-confirmed');
  await p.hash('/care/plan/' + planId + '/experts'); await sleep(250);
  const yd = await t();
  check('    The classes are upcoming and the card says all are scheduled', yd.includes('Postnatal Yoga Class') && yd.includes('All 4 classes are scheduled'), yd.slice(0, 600));
  await p.hash('/home'); await sleep(250);
  check('    Home: the Yoga classes card is gone', !(await p.evaluate(`!!document.querySelector('.sched-card[aria-label="Plan your yoga classes"]')`)));
  await p.hash('/care/plan/' + planId + '/experts'); await sleep(250);
  await p.click('Swap yoga classes', '.yoga-card button'); await sleep(250);
  const so = await p.evaluate('[...document.querySelectorAll(".swap-opt .strong")].map((e) => e.innerText)');
  check('    Swap screen: 2 rescue nights, 2 breastfeeding sessions or 1 private yoga session', (await p.evaluate('location.hash')).endsWith('/yoga-swap') && so.join('|') === '2 rescue nights|2 breastfeeding sessions|1 private yoga session' && (await p.evaluate('document.querySelector(".sticky-cta button").disabled')), JSON.stringify(so));
  await p.click('2 breastfeeding sessions', '.swap-opt'); await sleep(100);
  await shot('36-yoga-swap');
  await p.click('Swap yoga classes', '.sticky-cta button'); await sleep(300);
  // Included sessions are booked one at a time: the care team's lactation session (8 Dec) is still to come,
  // so nothing is asked now; the next one opens after it is completed.
  const ya = await t();
  check('    After the swap: no date asked while a lactation session is still to come; To schedule says when it opens', (await p.evaluate('location.hash')).endsWith('/experts') && ya.includes('Swapped for 2 breastfeeding sessions') && !ya.includes('Swap yoga classes') && ya.includes('2 sessions left') && ya.includes('Book after your session on 8 Dec') && (await p.evaluate('[...document.querySelectorAll(".card.visit")].some((c) => c.disabled && /Lactation/.test(c.innerText))')), ya.split(String.fromCharCode(10)).join(' | ').slice(0, 900));
  await shot('37-yoga-swapped');
  await p.hash('/home'); await sleep(250);
  check('    Home: no lactation Schedule card while one is still to come', !(await p.evaluate(`!!document.querySelector('.sched-card[aria-label="Schedule your Lactation Consultation"]')`)));
  await p.hash('/schedule/' + planId + '/lactation'); await sleep(200);
  check('    Opening the schedule screen directly: the next session opens after the current one', (await t()).includes('opens after your session on'));
  // The 8 Dec session is completed: the next lactation session can be booked (one), then it waits again.
  await p.evaluate(`(() => { const k = "cradlewell:demo:v4"; const s = JSON.parse(localStorage.getItem(k)); s.db.sessions.find((x) => x.id === 'CW-S-XL').date = '2026-12-01'; localStorage.setItem(k, JSON.stringify(s)); })()`);
  await p.reload(); await sleep(400); await p.hash('/care/plan/' + planId + '/experts'); await sleep(250);
  const yb = await t();
  check('    After it is completed: Schedule now', yb.includes('Schedule now') && yb.includes('2 sessions left'), yb.slice(0, 500));
  await p.evaluate('[...document.querySelectorAll("button.card.visit:not(.appt-card)")].find((c) => /Lactation/.test(c.innerText)).click()'); await sleep(200);
  const s1 = await t();
  check('    Asks the date and time of one session', (await p.evaluate('location.hash')) === `#/schedule/${planId}/lactation` && s1.includes('Session 2 of 3'), s1.slice(0, 300));
  await p.evaluate('document.querySelectorAll(".datechip:not([disabled])")[1].click()'); await sleep(150);
  await p.evaluate('document.querySelector(".slot:not([disabled])").click()'); await sleep(100);
  await p.click('Confirm', '.sticky-cta button'); await sleep(300);
  const s3 = await t();
  check('    ...then Booking Confirmed for that one session', (await p.evaluate('location.hash')).startsWith('#/scheduled/') && s3.includes('Booking Confirmed!') && s3.includes('Lactation Consultation') && s3.includes('Go to Home'), s3.slice(0, 500));
  await shot('37b-yoga-swap-confirmed');
  await p.hash('/care/plan/' + planId + '/experts'); await sleep(250);
  const yc3 = await t();
  check('    The last one waits for this session', yc3.includes('1 session left') && yc3.includes('Book after your session on'), yc3.slice(0, 600));
  // Appointment details > View schedule: this expert's sessions, on the same screen.
  await p.click('Lactation Consultation', '.appt-card'); await sleep(200);
  const apHash = await p.evaluate('location.hash');
  await p.click('View schedule'); await sleep(150);
  const vs = await t();
  check('    View schedule: the sessions with Meera S. on the same screen (not Care details)', (await p.evaluate('location.hash')) === apHash && vs.includes('Your sessions with Meera S.') && (await p.evaluate('document.querySelectorAll(".pro-schedule .list-row").length')) === 2 && vs.includes('this session'), vs.slice(0, 600));
  // More than 6 sessions: the first 6, then View all; opening the schedule scrolls up to it.
  await p.evaluate(`(() => { const k = "cradlewell:demo:v4"; const s = JSON.parse(localStorage.getItem(k)); for (let i = 1; i <= 6; i++) s.db.sessions.push({ id: 'CW-S-E' + i, bookingId: "${planId}", customerId: 'CW-C-0001', proId: 'CW-E-002', serviceId: 'lactation', title: 'Lactation Consultation', date: '2026-12-1' + i, start: '11:30', end: '12:15', mode: 'online', status: 'confirmed', meetUrl: 'https://meet.google.com/' }); localStorage.setItem(k, JSON.stringify(s)); })()`);
  await p.reload(); await sleep(400);
  await p.evaluate('window.scrollTo(0, 0)');
  await p.click('View schedule'); await sleep(700);
  const rows = () => p.evaluate('document.querySelectorAll(".pro-schedule .list-row").length');
  const top = await p.evaluate('Math.round(document.querySelector(".pro-schedule").getBoundingClientRect().top)');
  check('    8 sessions: 6 shown, View all (8); the page scrolls up to the schedule', (await rows()) === 6 && (await t()).includes('View all (8)') && top < 200, JSON.stringify({ rows: await rows(), top }));
  await shot('41-appointment-schedule');
  await p.click('View all (8)'); await sleep(150);
  check('    View all shows all 8', (await rows()) === 8 && (await t()).includes('Show less'));
  await p.evaluate('localStorage.setItem("cradlewell:demo:v4", ' + JSON.stringify(savedX) + ')');
  await p.reload(); await sleep(400); await p.hash('/care/plan/' + planId); await sleep(200);
  await p.click('Invoice', '.plan-actions button'); await sleep(200);
  check('    Invoice opens the receipt for this plan', (await p.evaluate('location.hash')).startsWith('#/receipt/') && (await t()).includes('₹10,000'));
  await p.hash('/care/plan/' + planId); await sleep(200);
  await shot('21-care-details-nurse');
});

await step('availability after booking', async () => {
  await p.hash('/book/nurse-type'); await sleep(250); await p.click('Without expert', '.nurse-type'); await sleep(250); await p.click('3-Day Trial'); await findNurses();
  const [a1, u1] = split(await t());
  check('14 Booking blocks Priya for 7–9 Dec immediately; unavailable nurses hidden while others are free', !a1.includes('Priya R.') && !u1 && !(await p.evaluate('!!document.querySelector("button.avatar")')) && !a1.includes('View Profile'), u1.slice(0, 200));
  // No one free (the others on leave): then the unavailable nurses show, with when they are free next.
  const K4 = 'cradlewell:demo:v4';
  await p.evaluate(`(() => { const s = JSON.parse(localStorage.getItem("${K4}")); s.db.nurseLeaves = [...(s.db.nurseLeaves ?? []), ...['CW-N-002','CW-N-003','CW-N-004','CW-N-005','CW-N-006','CW-N-007'].map((id) => ({ nurseId: id, from: '2026-12-07', to: '2026-12-09', e2e: true }))]; localStorage.setItem("${K4}", JSON.stringify(s)); })()`);
  await p.reload(); await sleep(400);
  const [a0, u0] = split(await t());
  check('13 No nurse free: unavailable nurses shown, with Priya next free 10–12 December', a0.includes('No nurse is free') && u0.includes('Priya R.') && u0.includes('Available from Thursday, 10 December') && !u0.includes('10–12') && !u0.includes('Not available'), u0.slice(0, 300));
  await p.evaluate(`(() => { const s = JSON.parse(localStorage.getItem("${K4}")); s.db.nurseLeaves = s.db.nurseLeaves.filter((l) => !l.e2e); localStorage.setItem("${K4}", JSON.stringify(s)); })()`);
  await p.reload(); await sleep(400);
  check('    Every other nurse still available 7–9 Dec', ['Lakshmi K.', 'Sneha M.', 'Reshma S.', 'Asha V.', 'Deepa N.', 'Suma P.'].every((n) => a1.includes(n)));
  await p.hash('/book/nursing/dates'); await p.setInput('#start', '2026-12-10'); await findNurses();
  const [a2] = split(await t());
  check('15 Priya still available 10–12 Dec', a2.includes('Priya R.') && a2.includes('Lakshmi K.'));
  await p.hash('/book/nursing/dates'); await p.setInput('#start', '2026-12-08'); await findNurses();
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
  await p.click('View all (', '.appt-section button'); await sleep(200);
  check('20 Booking appears in My Bookings > Upcoming', (await activeTab()).startsWith('Upcoming') && (await t()).includes('2:00 PM – 2:45 PM'));
});

await step('package booking', async () => {
  await p.hash('/book/experts/mental-wellness'); await p.click('Book Session');
  await p.click('Four-session package'); await p.click('Continue');
  await p.click('Monday, 7 December', 'button.datechip');
  check('    Kavya 3:00 PM on 7 Dec blocked (already booked by you)', await p.evaluate('[...document.querySelectorAll(".slot")].find(s => s.innerText === "3:00 PM").disabled'));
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
  check('    Receipt page (no demo note)', (await t()).includes('Print / save as PDF') && !(await t()).includes('Demo receipt'));
  // Browser: only the receipt is printed, from a hidden frame.
  await p.evaluate(`window.__printed = null; const ac = document.body.appendChild.bind(document.body);
    document.body.appendChild = (el) => { const r = ac(el); if (el.tagName === 'IFRAME') el.contentWindow.print = () => { window.__printed = el.contentDocument.body.innerText; }; return r; }`);
  await p.click('Print / save as PDF'); await sleep(400);
  const printed = (await p.evaluate('window.__printed')) ?? '';
  check('    Print / save as PDF prints the invoice only', /tax invoice/i.test(printed) && printed.includes('29AALCT8756G1ZL') && printed.includes('CGST @ 9%') && printed.includes('Ten Thousand Rupees Only') && printed.includes('₹10,000') && !printed.includes('My Bookings'), printed.slice(0, 200));
  // Phone (Expo Go): the receipt is handed to the app, which opens the phone's print screen.
  await p.evaluate('window.__msg = null; window.ReactNativeWebView = { postMessage: (m) => { window.__msg = JSON.parse(m); } }');
  await p.click('Print / save as PDF'); await sleep(200);
  check('    On the phone the receipt goes to the native print screen', await p.evaluate('!!window.__msg && window.__msg.type === "print" && window.__msg.html.includes("Tax Invoice")'));
  await p.evaluate('delete window.ReactNativeWebView');
});

await step('failed payment', async () => {
  await p.hash('/book/nurse-type'); await sleep(250); await p.click('Without expert', '.nurse-type'); await sleep(250); await p.click('3-Day Trial');
  await p.setInput('#start', '2026-12-21'); await findNurses();
  await p.click('Select nurse');
  check('    Hold created (amber on calendar)', (await store('s.db.reservations.filter(r => r.status === "active").length')) === 1);
  await p.click('Test: simulate a failed payment'); await sleep(1300);
  check('    Failed payment message', (await t()).includes('hold has been released'));
  check('    Reservation released', (await store('s.db.reservations.filter(r => r.status === "active").length')) === 0);
});

await step('nursing in my bookings', async () => {
  const cards = () => p.evaluate('document.querySelectorAll(".care-card-n").length');
  await p.hash('/bookings'); const b = await t();
  check('35 My Bookings > Upcoming: one ongoing nursing card (not one per day), then appointments', (await activeTab()) === 'Upcoming' && (await cards()) === 1
    && ['Your ongoing care', 'Priya R.', '7 Dec – 9 Dec 2026', '9:00 AM – 5:00 PM', 'View plan', 'Extend care', 'Upcoming appointments', 'Lactation Consultation'].every((x) => b.includes(x)), b.slice(0, 500));
  await shot('35-bookings-nursing');
  check('    Card: no package-name line, no next-visit row, no progress before care starts', !b.includes('3-DAY TRIAL') && !(await p.evaluate('!!document.querySelector(".care-card-n .next-visit, .care-card-n .shift-progress")')) && !b.includes('shifts completed'));
  await p.click('View plan', '.care-card-n button'); await sleep(200);
  await p.click('Nursing schedule', '.list-row'); await sleep(200);
  const vid = await p.evaluate(`JSON.parse(localStorage.getItem("cradlewell:demo:v4")).db.sessions.find((x) => x.mode === 'home' && x.date === '2026-12-07').id`);
  await p.hash('/visit/' + vid); await sleep(200);
  const vx = await t();
  check('    ...with shift 1 of 3 and the care address; no date under the time, no nurse role line, no plan card', (await p.evaluate('location.hash')).startsWith('#/visit/') && vx.includes('Shift 1 of 3') && vx.includes('Care location') && vx.includes('Whitefield') && !vx.includes('Monday, 7 Dec') && !vx.includes('Newborn Care Nurse') && !vx.includes('3-Day Trial') && !vx.includes('View complete care plan'), vx.slice(0, 500));
  await p.hash('/bookings'); await sleep(200);
  await p.click('Extend care');
  const extHash = (await p.evaluate('location.hash')).slice(1);
  const e = await t();
  check('    Asks: continue with the same nurse or a different one', e.includes('Who would you like to continue with?') && e.includes('Continue with Priya R.') && e.includes('A different nurse'));
  check('36 Extend care: current nurse and 4 options', e.toLowerCase().includes('your current nurse') && ['3 additional days', '1 week', '2 weeks', '1 month'].every((x) => e.includes(x)) && e.includes('₹50,000'));
  check('    Starts on the next service day after care ends', (await p.evaluate('document.getElementById("ext-start").value')) === '2026-12-10');
  await p.click('3 additional days', 'button.ext-opt');
  const e2 = await t();
  check('    3 days: new end 12 December, ₹10,000; no Newborn Care Nurse line, no service days / daily care card', e2.includes('12 December 2026') && e2.includes('₹10,000') && !e2.includes('Newborn Care Nurse') && !e2.includes('Additional service days') && !e2.includes('Daily care') && !e2.includes('Extension amount'));
  await shot('36-extend');
  await p.click('Check nurse availability');
  const nl = await t();
  check('37 Step 2: same nurse chosen and free, so only she is shown', nl.includes('Select nurse') && !nl.includes('Current nurse') && nl.includes('Your nurse is available') && (await p.evaluate('document.querySelectorAll(".page article.card").length')) === 1 && split(nl)[0].includes('Priya R.'), nl.slice(0, 300));
  check('    Extension summary card: 3 lines (plan, dates, times), no Change option', (await p.evaluate('document.querySelectorAll(".stage-card > span").length')) === 3 && !(await p.evaluate('!!document.querySelector(".stage-card button")')));
  await shot('37-extend-nurse');
  await p.hash(extHash); await sleep(200);
  await p.click('A different nurse', '.opt'); await p.click('Check nurse availability'); await sleep(200);
  const nl2 = await t();
  check('    A different nurse: the other free nurses, not Priya', !nl2.includes('Priya R.') && nl2.includes('Lakshmi K.') && !split(nl2)[1], nl2.slice(0, 300));
  check('    No "Available for all … days" line', !nl.includes('Available for all') && !nl2.includes('Available for all'));
  // Same nurse asked for but on leave: her card with when she is free next, then the other free nurses.
  const KX = 'cradlewell:demo:v4';
  await p.evaluate(`(() => { const s = JSON.parse(localStorage.getItem("${KX}")); s.db.nurseLeaves = [...(s.db.nurseLeaves ?? []), { nurseId: 'CW-N-001', from: '2026-12-10', to: '2026-12-12', e2e: true }]; localStorage.setItem("${KX}", JSON.stringify(s)); })()`);
  await p.reload(); await sleep(300);
  await p.hash(extHash); await sleep(200);
  await p.click('Continue with Priya R.', '.opt'); await p.click('Check nurse availability'); await sleep(200);
  const nl3 = await t();
  check('    Same nurse not free: her card and when she is available, then other available nurses', nl3.includes('Your current nurse') && nl3.indexOf('Priya R.') < nl3.indexOf('Other available nurses') && nl3.includes('Available from Monday, 14 December') && !nl3.includes('Not available') && !nl3.includes('14–16') && nl3.includes('Lakshmi K.') && (await p.evaluate('!!document.querySelector(".busy-nurse .avatar img")')), nl3.slice(0, 500));
  await shot('37c-extend-nurse-busy');
  await p.evaluate(`(() => { const s = JSON.parse(localStorage.getItem("${KX}")); s.db.nurseLeaves = s.db.nurseLeaves.filter((l) => !l.e2e); localStorage.setItem("${KX}", JSON.stringify(s)); })()`);
  await p.reload(); await sleep(300);
  await p.hash(extHash); await sleep(200);
  await p.click('Continue with Priya R.', '.opt'); await p.click('Check nurse availability'); await sleep(200);
  await p.click('Select nurse');
  const rv = await t();
  check('    Step 3: payment for the extension', rv.includes('Review & pay') && rv.includes('₹10,000') && (await p.evaluate('document.querySelectorAll(".steps .done").length')) === 3);
  await p.click('Pay'); await sleep(1500);
  check('    Extension paid', (await t()).includes('Booking Confirmed!'));
  await p.click('View My Bookings');
  const b2 = await t();
  check('38 Same card now shows extended care (7–12 Dec, 6 left)', (await cards()) === 1 && b2.includes('7 Dec – 12 Dec 2026'), b2.slice(0, 400));
  await p.click('View plan', '.care-card-n button'); await sleep(200);
  check('    View plan opens the care details with Replace nurse', (await p.evaluate('location.hash')).startsWith('#/care/plan/') && (await t()).includes('Your schedule') && (await t()).includes('Replace nurse'));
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
  check('    Completed shows the ended nursing plan', (await cards()) === 1 && done.includes('Past care') && done.includes('23 Nov – 25 Nov 2026') && done.includes('Completed') && done.includes('View plan') && !done.includes('Extend care'), done.slice(0, 300));
  await p.click('Upcoming', '[role=tab]');
  const started = { ...ended, id: 'CW-B-T8', proId: 'CW-N-003', start: '2026-12-02', end: '2026-12-04', dates: ['2026-12-02', '2026-12-03', '2026-12-04'] };
  await p.evaluate(`(() => { const k = "cradlewell:demo:v4"; const s = JSON.parse(localStorage.getItem(k)); s.db.bookings = s.db.bookings.filter((b) => b.id !== 'CW-B-T9'); s.db.bookings.push(${JSON.stringify(started)}); localStorage.setItem(k, JSON.stringify(s)); })()`);
  await p.reload(); await p.hash('/bookings'); await sleep(300);
  const sp = await p.evaluate('[...document.querySelectorAll(".care-card-n")].map((c) => c.innerText).join(" | ")');
  check('    Care started: the card shows the progress bar (1 of 3 shifts completed, 2 left)', sp.includes('Active') && sp.includes('1 of 3 shifts completed') && sp.includes('2 left') && (await p.evaluate('document.querySelectorAll(".care-card-n .shift-progress").length')) === 1, sp.slice(0, 400));
  await p.evaluate(`(() => { const k = "cradlewell:demo:v4"; const s = JSON.parse(localStorage.getItem(k)); s.db.bookings = s.db.bookings.filter((b) => b.id !== 'CW-B-T8'); localStorage.setItem(k, JSON.stringify(s)); })()`);
  await p.reload();
});

await step('persistence', async () => {
  await p.hash('/bookings'); await p.reload();
  check('23 Bookings persist after reload', (await t()).includes('7 Dec – 12 Dec 2026'));
  await p.hash('/bookings');
  check('    My Bookings opens on Upcoming after reload', (await activeTab()).startsWith('Upcoming'));
});

await step('back navigation', async () => {
  await p.hash('/book/experts/lactation'); await p.click('Book Session'); await p.click('Individual consultation'); await p.click('Continue');
  await p.click('Friday, 4 December', 'button.datechip'); await p.click('9:00 AM', 'button.slot');
  await p.click('Back', 'button.icon-btn'); await sleep(300);
  check('24 Back keeps option selection', await p.evaluate('document.querySelector(".opt.selected")?.innerText.includes("Individual consultation") === true'));
  await p.click('Continue');
  check('    ...and slot selection', (await p.evaluate('document.querySelector(".slot.selected")?.innerText')) === '9:00 AM');
});

await step('join window', async () => {
  await p.hash('/profile'); await p.click('3:45 PM'); await p.hash('/appointment/CW-S-1001');
  check('    Before window: just "Join session" (disabled, no time) + Reschedule', await p.evaluate('(() => { const b = [...document.querySelectorAll(".btn-pair > *")]; return b.length === 2 && b[0].innerText.trim() === "Join session" && b[0].disabled && b[1].innerText.includes("Reschedule"); })()') && !(await t()).includes('Join at'));
  await p.hash('/profile'); await p.click('3:52 PM'); await p.hash('/bookings');
  check('    Join active within 10 min (card says Join now)', (await p.evaluate('document.querySelector(".appt-card").innerText')).includes('Join now'));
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
  await p.hash('/bookings'); await sleep(200);
  check('    Still under Upcoming', (await t()).includes('Kavya M.'));
});

await step('notifications', async () => {
  await p.hash('/notifications'); await shot('22-notifications');
  await p.click('Session starting in 10 minutes');
  check('    Notification opens appointment', (await p.evaluate('location.hash')).startsWith('#/appointment/'));
});

await step('reset + new customer', async () => {
  await p.evaluate('window.confirm = () => true');
  await p.hash('/profile'); await shot('21-profile');
  await setSeed('new');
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
  check('    Book an Expert circle opens the Book Expert tab', (await p.evaluate('location.hash')) === '#/book-expert' && (await p.evaluate('document.querySelectorAll(".experts-grid .team-item").length')) === 5
    && (await p.evaluate('document.querySelector(".bottom-nav button.active").innerText.trim()')) === 'Book Expert');
  const exNames = () => p.evaluate('[...document.querySelectorAll(".experts-grid .team-item .n")].map((r) => r.innerText)');
  check('    Book Expert: All / Pregnancy / Postpartum buttons', (await p.evaluate('[...document.querySelectorAll(".expert-filter button")].map(b => b.innerText.trim()).join("|")')) === 'All|Pregnancy|Postpartum');
  await p.click('Pregnancy', '.expert-filter button'); await sleep(150);
  const exP = await exNames(); const exPt = await t();
  check('    Pregnancy: experts for pregnancy, with their pregnancy services', exP.length === 5 && exP.includes('Pooja V.') && exP.includes('Meera S.') && !exPt.includes('Childbirth') && exPt.includes('Lactation Preparation') && exPt.includes('Prenatal Yoga') && !exPt.includes('Postnatal Yoga'), JSON.stringify(exP));
  await p.click('Postpartum', '.expert-filter button'); await sleep(150);
  const exB = await exNames(); const exBt = await t();
  check('    Postpartum: only experts for after birth (no Garbha Samskar or childbirth education)', exB.length === 4 && !exB.includes('Pooja V.') && !exBt.includes('Childbirth Education') && exBt.includes('Postnatal Yoga') && exBt.includes('Lactation'), JSON.stringify(exB));
  await p.click('All', '.expert-filter button'); await sleep(150);
  check('    All: every expert again', (await exNames()).length === 5);
  await p.click('Book Care', '.bottom-nav button'); await sleep(200);
  check('    Book Care tab still offers all 3 choices', (await p.evaluate('[...document.querySelectorAll(".care-choice button")].map(b => b.innerText.trim()).join("|")')) === 'Pregnancy|Nurse with expert|Nurse without expert');
  await p.hash('/home'); await p.click('Book a Nurse', 'button.care-circle');
  const nt = await t();
  const ntImgs = await p.evaluate('[...document.querySelectorAll(".nurse-type img.type-photo")].filter((i) => i.complete && i.naturalWidth > 0).length');
  check('    Book a Nurse asks: without expert or with expert (each with a picture)', (await p.evaluate('location.hash')) === '#/book/nurse-type' && nt.includes('Without expert') && nt.includes('With expert') && ntImgs === 2, String(ntImgs));
  await p.click('Without expert', '.nurse-type'); await sleep(200);
  const pkN = await p.evaluate('[...document.querySelectorAll(".card.selectable .strong")].map((e) => e.innerText)');
  check('    Without expert: Day / Night buttons, 4 day packages', (await p.evaluate('location.hash')) === '#/book/nursing' && (await p.evaluate('[...document.querySelectorAll(".shift-seg button")].map(b => b.innerText.trim()).join("|")')) === 'Day|Night'
    && pkN.join('|') === '3-Day Trial|15-Day Care|30-Day Care|45-Day Care' && (await t()).includes('₹85,000'), JSON.stringify(pkN));
  await p.click('Night', '.shift-seg button'); await sleep(150);
  const pkNn = await p.evaluate('[...document.querySelectorAll(".card.selectable .strong")].map((e) => e.innerText)');
  check('    Night: the same 4 packages at night prices', pkNn.join('|') === '3-Day Trial|15-Day Care|30-Day Care|45-Day Care' && (await t()).includes('₹1,27,500') && !(await t()).includes('₹85,000') && (await t()).includes('9 hours per night'), JSON.stringify(pkNn));
  await p.click('3-Day Trial'); await sleep(250);
  const dn = await t();
  const opts = await p.evaluate('[...document.querySelectorAll(".page button.opt")].map((b) => b.innerText.trim())');
  const vn = await p.evaluate('[document.getElementById("start").value, document.getElementById("end").value]');
  check('    Night shift before 9 PM: care can start today (3 Dec), Sunday skipped (ends 5 Dec)', vn[0] === '2026-12-03' && vn[1] === '2026-12-05' && !(await p.evaluate('!!document.querySelector(".alert.bad")')), JSON.stringify(vn));
  check('    Dates screen: shift is not asked again, only the night timings', (await p.evaluate('location.hash')) === '#/book/nursing/dates' && dn.includes('3-Day Trial') && dn.includes('Night shift') && !(await p.evaluate('!!document.querySelector(".stage-card button")')) && dn.includes('Preferred night shift timings')
    && !dn.includes('Shift type') && !opts.includes('Day') && !opts.includes('Night') && dn.includes('ends next morning') && (await store('s.draft.nursing.shiftType')) === 'night', JSON.stringify(opts));
  await p.click('Back', '.topbar button'); await sleep(200);
  check('    Back returns to the packages with Night still selected', (await p.evaluate('location.hash')) === '#/book/nursing' && (await p.evaluate('document.querySelector(".shift-seg .active")?.innerText.trim()')) === 'Night');
  await p.click('Day', '.shift-seg button'); await sleep(100);
  await p.click('Back', '.topbar button'); await sleep(200);
  await p.click('With expert', '.nurse-type'); await sleep(200);
  check('    With expert opens on the shift picked last (Night)', (await p.evaluate('document.querySelector(".shift-seg .active")?.innerText.trim()')) === 'Night');
  await p.click('Day', '.shift-seg button'); await sleep(150);
  const pkE = await p.evaluate('[...document.querySelectorAll(".card.selectable .strong")].map((e) => e.innerText)'); const pkT = await t();
  check('    With expert: 15, 30 and 45 days with their sessions and yoga swap listed', (await p.evaluate('location.hash')) === '#/book/nursing' && pkE.join('|') === '15-Day Care + Expert|30-Day Care + Expert|45-Day Care + Expert' && ['1 online lactation session', '4 postnatal yoga classes', '8 postnatal yoga classes', '1 online mental health session', '1 online nutrition session', '12 postnatal yoga classes', 'Swap the yoga classes for 2 rescue nights'].every((x) => pkT.includes(x)), JSON.stringify(pkE));
  await p.click('Night', '.shift-seg button'); await sleep(150);
  const pkEn = await p.evaluate('[...document.querySelectorAll(".card.selectable .strong")].map((e) => e.innerText)');
  check('    With expert, Night: the same 3 packages', pkEn.length === 3 && pkEn.every((x) => x.includes('+ Expert')), JSON.stringify(pkEn));
  await p.click('Day', '.shift-seg button'); await sleep(100);
  await p.hash('/bookings');
  const nb = await t();
  check('    New customer: welcome instead of a list (counts 0, Explore care button, no filters)', nb.includes('Your care journey starts here.') && nb.includes('Explore care') && !(await p.evaluate('!!document.querySelector(".bk-filters")')) && (await p.evaluate('[...document.querySelectorAll(".bk-tabs .count")].map(e => e.textContent).join("|")')) === '0|0');
  await p.click('Explore care'); await sleep(200);
  check('    Explore care opens Book Care', (await p.evaluate('location.hash')) === '#/book');
  await p.hash('/home'); await p.click('Talk to an expert'); await sleep(200);
  await p.click('Friday, 4 December', 'button.datechip');
  await p.evaluate('document.querySelector("button.slot:not([disabled])").click()'); await sleep(100);
  await p.click('Continue'); await sleep(200);
  const rv = await t();
  check('34 Free consultation review: no "Your details" or "Payment summary"', rv.includes('Review & confirm') && !rv.includes('Your details') && !rv.includes('Payment summary') && rv.includes('Confirm free consultation'), rv.slice(0, 300));
  await shot('34-free-review');
  await p.click('Confirm free consultation'); await sleep(1500);
  check('    Free consultation confirmed', (await t()).includes('Booking Confirmed!'));
  await setSeed('existing');
  await p.hash('/bookings');
  check('30 Sample bookings restore demo data', (await t()).includes('Meera') && !(await t()).includes('3-Day Trial'));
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
  check('    Desktop: sidebar menu and bookings two per row', (await navSide()) && (await cols('.appt-cards')) === 2);
  await p.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
});

await step('pregnancy combination package', async () => {
  // Buy a package, see it in My Bookings, then the care team schedules a session (same rules the dashboard uses).
  await p.hash('/home'); await sleep(200);
  await p.click('Pregnancy Care', 'button.care-circle'); await sleep(200);
  await p.click('Month 5', 'button.mchip'); await sleep(150);
  await p.click('Month 5 Pregnancy Care', '.pkg-card'); await sleep(250);
  const rv = await t();
  check('    Package review: what is included, price and how scheduling works (no care coordinator, no online sessions count)', (await p.evaluate('location.hash')) === '#/book/review' && rv.includes('Month 5 Package')
    && /Prenatal Yoga\s*8 sessions/.test(rv) && /Mental Wellness Consultation\s*1 session/.test(rv) && /30 days\s*Package validity/.test(rv) && !rv.includes('online sessions') && !rv.includes('care coordinator') && rv.includes('choose a date and time for each consultation') && rv.includes('Pay ₹11,700'), rv.slice(0, 400));
  await p.click('Pay ₹11,700'); await sleep(1300);
  const cf = await t();
  check('    Paid: confirmation, no coordinator, no online sessions count', /#\/book\/confirmed\//.test(await p.evaluate('location.hash')) && cf.includes('Booking Confirmed!') && !cf.includes('online sessions') && !cf.includes('care coordinator'), cf.slice(0, 300));
  await p.click('View My Bookings'); await sleep(250);
  const mb = await p.evaluate('document.querySelector(".pkg-booking")?.innerText ?? ""');
  check('    My Bookings shows the package: 0 of 10 scheduled, each service listed', mb.includes('Month 5 Pregnancy Care') && mb.includes('0 of 10 sessions scheduled') && mb.includes('10 to schedule') && mb.includes('Mental Wellness'), mb);
  const bid = await store('s.db.bookings.filter((b) => b.type === "package").slice(-1)[0].id');
  check('    Nothing is booked automatically', (await store(`s.db.sessions.filter((x) => x.bookingId === "${bid}").length`)) === 0);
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
  await p.click('View all (', '.appt-section button'); await sleep(200);
  const yogaCard = await p.evaluate('[...document.querySelectorAll(".appt-card")].find((c) => c.innerText.includes("Prenatal Yoga"))?.innerText ?? ""');
  check('    After scheduling: 1 of 10 scheduled and the session is an upcoming individual appointment', mb2.includes('1 of 10 sessions scheduled') && yogaCard.includes('Prenatal Yoga') && !yogaCard.includes('Group'), mb2 + ' | ' + yogaCard);
  // The customer schedules the other consultations themselves (not yoga): cards on Home and in My Bookings.
  const sc = await p.evaluate('[...document.querySelectorAll(".schedule-cards .sched-card")].map((x) => x.getAttribute("aria-label"))');
  check('    My Bookings: Schedule cards for mental wellness and nutrition, none for yoga', sc.includes('Schedule your Mental Wellness Consultation') && sc.includes('Schedule your Nutrition Consultation') && !sc.some((x) => /Yoga/.test(x)), JSON.stringify(sc));
  await p.hash('/home'); await sleep(250);
  const hc = await p.evaluate('[...document.querySelectorAll(".schedule-cards .sched-card")].map((x) => x.getAttribute("aria-label"))');
  check('    Home: the same Schedule your consultation cards', hc.length === sc.length && hc.includes('Schedule your Mental Wellness Consultation'), JSON.stringify(hc));
  await p.evaluate(`document.querySelector('.sched-card[aria-label="Schedule your Mental Wellness Consultation"]').click()`); await sleep(250);
  check('    Schedule screen: service, session 1 of 1, expert, dates', (await p.evaluate('location.hash')).startsWith('#/schedule/') && (await t()).includes('Mental Wellness Consultation') && (await t()).includes('Session 1 of 1') && (await t()).includes('Choose a date'));
  await p.evaluate('document.querySelector(".datechip:not([disabled])").click()'); await sleep(150);
  const slotTime = await p.evaluate('(() => { const b = document.querySelector(".slot:not([disabled])"); b.click(); return b.innerText.trim(); })()'); await sleep(100);
  const chosenDate = await p.evaluate('document.querySelector(".datechip.selected").getAttribute("aria-label")');
  await p.click('Confirm', '.sticky-cta button'); await sleep(300);
  const bc = await t();
  check('    Confirm shows Booking Confirmed (not appointment details): service, date, time, View My Bookings, Go to Home', (await p.evaluate('location.hash')).startsWith('#/scheduled/') && bc.includes('Booking Confirmed!') && bc.includes('Mental Wellness Consultation') && bc.includes(slotTime) && bc.includes('View My Bookings') && bc.includes('Go to Home') && !bc.includes('Appointment details') && !bc.includes('care team'), bc.slice(0, 400));
  await shot('40-scheduled-confirmed');
  await p.click('Go to Home'); await sleep(200);
  check('    Go to Home opens Home', (await p.evaluate('location.hash')) === '#/home');
  await p.hash('/home'); await sleep(250);
  check('    One at a time: the Mental Wellness card is gone until that session is completed', !(await p.evaluate('[...document.querySelectorAll(".sched-card")].some((c) => c.innerText.includes("Mental Wellness"))')));
  // Same date and time with another expert is not allowed (it would clash).
  await p.evaluate(`document.querySelector('.sched-card[aria-label="Schedule your Nutrition Consultation"]').click()`); await sleep(250);
  await p.evaluate(`[...document.querySelectorAll(".datechip")].find((b) => b.getAttribute("aria-label").startsWith(${JSON.stringify(chosenDate.split(' (')[0])}))?.click()`); await sleep(150);
  check('    The mental wellness time cannot be picked for nutrition (greyed out or not offered)', await p.evaluate(`!([...document.querySelectorAll(".slot")].find((b) => b.innerText.trim() === ${JSON.stringify(slotTime)}) ?? { disabled: true }).disabled`) === false);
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
