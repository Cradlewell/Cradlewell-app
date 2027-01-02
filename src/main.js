import { html, render, useRoute, match, startTab, setTabRoot, Icon, useRef, useEffect } from './ui/core.js';
import { StoreProvider, useStore } from './store.js';
import { Home, AllExperts, Notifications, AppointmentDetail, MeetingView, Logo } from './ui/screens/home.js';
import { MyBookings, Reschedule, Rescheduled, ScheduleSession } from './ui/screens/bookings.js';
import { ExtendCare, ReplaceNurse } from './ui/screens/nursing-care.js';
import { PlanDetail, PlanSchedule, PlanExperts, YogaSwap, YogaChoice, YogaSchedule, RescueNights, ExtraShift } from './ui/screens/care.js';
import { ProProfile } from './ui/screens/pro.js';
import { VisitDetails } from './ui/screens/visit.js';
import { TrackNurse } from './ui/screens/track.js';
import { FamilyChat } from './ui/screens/chat.js';
import { BookStart, BookChoice, BookExpert, ServiceRouter, ExpertList, ConsultOptions, SlotPicker, Enquiry } from './ui/screens/book.js';
import { NurseType, NursingPackages, NursingDates, NotServed, NurseList } from './ui/screens/nursing.js';
import { Review, Confirmed, ScheduledConfirmed, Receipt } from './ui/screens/checkout.js';
import { Profile, ProfileSection, SignedOut } from './ui/screens/profile.js';
import { Auth } from './ui/screens/auth.js';
import { Splash } from './ui/splash.js';
import { ProblemScreens, ScreenGuard } from './ui/offline.js';
import { VisitRating } from './ui/rating.js';
import { fmtDate, fmtDateRuns } from './lib/dates.js';
import { sendStep } from './lib/sync.js';
import { getService, getNursingPackage, getPregnancyPackage } from './lib/catalog.js';

// Inside the phone app (it sets CRADLEWELL_RELEASE before the page loads): the app already keeps the page above the
// phone's own bottom buttons (mobile/App.js SafeAreaView), so the bottom bar does not add that space again (styles.css .in-app).
if (typeof window.CRADLEWELL_RELEASE === 'boolean') document.documentElement.classList.add('in-app');

const yearDate = (d) => `${fmtDate(d, 'short')} ${d.slice(0, 4)}`; // 21 Dec 2026

const ROUTES = [
  ['/home', Home, 'home'],
  ['/experts', AllExperts, 'home'],
  ['/notifications', Notifications, 'home'],
  ['/bookings', MyBookings, 'bookings'],
  ['/bookings/extend/:id', ExtendCare, 'bookings'],
  ['/bookings/replace/:id', ReplaceNurse, 'bookings'],
  ['/appointment/:id/reschedule', Reschedule, 'bookings'],
  ['/appointment/:id/rescheduled', Rescheduled, 'bookings'],
  ['/appointment/:id/join', MeetingView, 'bookings'],
  ['/appointment/:id', AppointmentDetail, 'bookings'],
  ['/schedule/:bookingId/:serviceId/:done', ScheduleSession, 'bookings'], // after a yoga swap: each new session in turn
  ['/schedule/:bookingId/:serviceId', ScheduleSession, 'bookings'], // customer books an included consultation
  ['/care', MyBookings, 'bookings'], // old My Care link: now My Bookings
  ['/care/plan/:id/schedule', PlanSchedule, 'bookings'],
  ['/care/plan/:id/experts', PlanExperts, 'bookings'],
  ['/care/plan/:id/yoga-swap', YogaSwap, 'bookings'],
  ['/care/plan/:id/rescue', RescueNights, 'bookings'],
  ['/care/plan/:id/extra', ExtraShift, 'bookings'],
  ['/yoga/:id/schedule', YogaSchedule, 'bookings'],
  ['/yoga/:id', YogaChoice, 'bookings'],
  ['/class/:id/:serviceId', YogaSchedule, 'bookings'], // a pregnancy package's Garbha Samskar or prenatal yoga: choose the first class
  ['/care/plan/:id', PlanDetail, 'bookings'],
  ['/visit/:id', VisitDetails, null], // one home nursing visit (shift)
  ['/track/:id', TrackNurse, null], // where the nurse is, from 1 hour before the visit until she checks out
  ['/chat/:nurseId', FamilyChat, null], // the family and a nurse who visits them
  ['/pro/:id/visit', ProProfile, null], // from a booking, visit or reschedule: the profile only, no booking buttons
  ['/pro/:id', ProProfile, null],
  ['/book-expert', BookExpert, 'book'], // from Book Care > Expert Consultation
  ['/book', BookStart, 'book'],
  ['/book/services', BookStart, 'book'], // old link, same single page
  ['/book/care/:choice', BookChoice, 'book'], // Pregnancy Care / Nurse + Experts / Nurse Only
  ['/book/service/:id', ServiceRouter, 'book'],
  ['/book/experts/:serviceId', ExpertList, 'book'],
  ['/book/options', ConsultOptions, 'book'],
  ['/book/slot', SlotPicker, 'book'],
  ['/book/enquiry', Enquiry, 'book'],
  ['/book/nurse-type', NurseType, 'book'],
  ['/book/nursing', NursingPackages, 'book'],
  ['/book/nursing/dates', NursingDates, 'book'],
  ['/book/nursing/not-served', NotServed, 'book'],
  ['/book/nursing/nurses', NurseList, 'book'],
  ['/book/review', Review, 'book'],
  ['/book/confirmed/:id', Confirmed, 'book'],
  ['/scheduled/:id', ScheduledConfirmed, 'bookings'],
  ['/receipt/:id', Receipt, 'profile'],
  ['/profile', Profile, 'profile'],
  ['/profile/:section', ProfileSection, 'profile'],
];

// Booking steps, so the dashboard can show where a family who never paid stopped (Families tab). The server keeps the
// furthest one; 6 (opened the payment but did not pay) comes from the server's payment orders.
const STEPS = [
  [/^\/(book|book\/services|book\/care\/[^/]+|book-expert)$/, 1], // looking at services
  [/^\/book\/(service\/|experts\/|nurse-type$|nursing$|enquiry$)/, 2], // chose a service
  [/^\/book\/(options|slot|nursing\/dates)$/, 3], // date and time
  [/^\/book\/nursing\/nurses$/, 4], // nurse
  [/^\/book\/review$/, 5], // review and pay
];
const booking = (d) => (d.kind === 'package' ? getPregnancyPackage(d.packageId)?.name
  : d.nursing?.packageId ? `Newborn nursing · ${getNursingPackage(d.nursing.packageId)?.name ?? ''}`
  : getService(d.serviceId)?.name) ?? '';
function BookingSteps({ path }) {
  const { db, draft, session, apiBase } = useStore();
  const sent = useRef('');
  const step = STEPS.find(([re]) => re.test(path))?.[1];
  const service = booking(draft);
  useEffect(() => {
    const key = `${step}|${service}`;
    if (!step || !session || apiBase == null || sent.current === key) return;
    sent.current = key;
    sendStep(apiBase, { customer: db.customer.id, step, service });
  }, [step, service]);
  return null;
}

const TABS = [
  ['home', '/home', 'house', 'Home'],
  ['bookings', '/bookings', 'calendar-check', 'My Bookings'],
  ['book', '/book', 'hand-heart', 'Book Care'],
  ['profile', '/profile', 'user', 'Profile'],
];

function App() {
  const path = useRoute();
  const { db, startBooking, needsAuth, markRead } = useStore();
  const lastTab = useRef('home');
  if (needsAuth) return html`<div class="app auth-app"><${Auth} path=${path} /></div>`;
  if (!db.loggedIn) return html`<div class="app"><${SignedOut} /></div>`;

  let Screen = Home; let params = {}; let tab = 'home';
  for (const [pattern, C, t] of ROUTES) {
    const p = match(pattern, path);
    if (p) { Screen = C; params = p; tab = t ?? lastTab.current; break; }
  }
  lastTab.current = tab;
  setTabRoot(TABS.find(([id]) => id === tab)?.[1] ?? '/home'); // where Back ends up in this tab
  const showNav = TABS.some(([, to]) => to === path); // Home, My Bookings, Book Care, Profile only
  // A change the family must see (e.g. extra care days when no backup nurse was free): nothing else works until OK.
  const ack = (db.notifications ?? []).find((n) => n.mustAck && !n.read);

  return html`<div class=${showNav ? 'app with-nav' : 'app no-nav'}>
    <main><${ScreenGuard} key=${path}><${Screen} ...${params} /><//></main>
    <${BookingSteps} path=${path} />
    ${showNav && html`<nav class="bottom-nav" aria-label="Main">
      <div class="nav-brand" aria-hidden="true"><${Logo} /></div>
      ${TABS.map(([id, to, icon, label]) => html`<button class=${tab === id ? 'active' : ''} aria-current=${tab === id ? 'page' : undefined} onClick=${() => { if (id === 'book') startBooking(); startTab(to); }}>
        <span class="nav-ic"><${Icon} name=${icon} size=${22} stroke=${tab === id ? 2.1 : 1.75} /></span>${label}
      </button>`)}
    </nav>`}
    ${ack && html`<div class="ack-back">
      <div class="ack-box" role="alertdialog" aria-modal="true" aria-labelledby="ack-t" aria-describedby="ack-b">
        <span class="ack-ic"><${Icon} name="calendar-check" size=${26} /></span>
        <h2 id="ack-t">${ack.title}</h2>
        ${ack.extra ? html`<div id="ack-b">
            <p class="ack-lead">${ack.extra.nurse} is unavailable on ${fmtDateRuns(ack.extra.missed)}.</p>
            <p>As no backup nurse is available, we've extended your care package by ${ack.extra.days === 1 ? 'one day' : `${ack.extra.days} days`} at no additional cost.</p>
          </div>
          <dl class="ack-dates">
            <div><dt>Original end date</dt><dd><s>${yearDate(ack.extra.oldEnd)}</s></dd></div>
            <div class="new"><dt>Revised end date</dt><dd>${yearDate(ack.extra.newEnd)}</dd></div>
          </dl>`
        : html`<p id="ack-b">${ack.body}</p>`}
        <button class="btn primary block ack-ok" ref=${(b) => b?.focus()} onClick=${() => markRead(ack.id)}>Got it</button>
      </div>
    </div>`}
    ${!ack && html`<${VisitRating} />`}
  </div>`;
}

render(html`<${StoreProvider}><${App} /><${Splash} /><${ProblemScreens} /><//>`, document.getElementById('root'));
