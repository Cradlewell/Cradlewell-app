import { html, render, useRoute, match, startTab, setTabRoot, Icon, useRef } from './ui/core.js';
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
import { NurseType, NursingPackages, NursingDates, NurseList } from './ui/screens/nursing.js';
import { Review, Confirmed, ScheduledConfirmed, Receipt } from './ui/screens/checkout.js';
import { Profile, ProfileSection, SignedOut } from './ui/screens/profile.js';
import { Auth } from './ui/screens/auth.js';
import { Splash } from './ui/splash.js';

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
  ['/book/nursing/nurses', NurseList, 'book'],
  ['/book/review', Review, 'book'],
  ['/book/confirmed/:id', Confirmed, 'book'],
  ['/scheduled/:id', ScheduledConfirmed, 'bookings'],
  ['/receipt/:id', Receipt, 'profile'],
  ['/profile', Profile, 'profile'],
  ['/profile/:section', ProfileSection, 'profile'],
];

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
    <main><${Screen} key=${path} ...${params} /></main>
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
        <p id="ack-b">${ack.body}</p>
        <button class="btn primary block" style="border-radius:999px" ref=${(b) => b?.focus()} onClick=${() => markRead(ack.id)}>OK</button>
      </div>
    </div>`}
  </div>`;
}

render(html`<${StoreProvider}><${App} /><${Splash} /><//>`, document.getElementById('root'));
