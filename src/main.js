import { html, render, useRoute, match, navigate, Icon, useRef } from './ui/core.js';
import { StoreProvider, useStore } from './store.js';
import { Home, AllExperts, Notifications, AppointmentDetail, MeetingView, Logo } from './ui/screens/home.js';
import { MyBookings, Reschedule, Rescheduled } from './ui/screens/bookings.js';
import { ExtendCare, ReplaceNurse } from './ui/screens/nursing-care.js';
import { PlanDetail } from './ui/screens/care.js';
import { ProProfile } from './ui/screens/pro.js';
import { VisitDetails } from './ui/screens/visit.js';
import { BookStart, BookExpert, ServiceRouter, ExpertList, ConsultOptions, SlotPicker, Enquiry } from './ui/screens/book.js';
import { NurseType, NursingPackages, NursingDates, NurseList } from './ui/screens/nursing.js';
import { Review, Confirmed, Receipt } from './ui/screens/checkout.js';
import { Profile, ProfileSection, SignedOut } from './ui/screens/profile.js';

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
  ['/care', MyBookings, 'bookings'], // old My Care link: now My Bookings
  ['/care/plan/:id', PlanDetail, 'bookings'],
  ['/visit/:id', VisitDetails, null], // one home nursing visit (shift)
  ['/pro/:id/visit', ProProfile, null], // from Home > Nurse visits: the profile only, no booking buttons
  ['/pro/:id', ProProfile, null],
  ['/book-expert', BookExpert, 'experts'],
  ['/book', BookStart, 'book'],
  ['/book/services', BookStart, 'book'], // old link, same single page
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
  ['/receipt/:id', Receipt, 'profile'],
  ['/profile', Profile, 'profile'],
  ['/profile/:section', ProfileSection, 'profile'],
];

const TABS = [
  ['home', '/home', 'house', 'Home'],
  ['bookings', '/bookings', 'calendar-clock', 'My Bookings'],
  ['book', '/book', 'calendar-plus', 'Book Care'],
  ['experts', '/book-expert', 'stethoscope', 'Book Expert'],
  ['profile', '/profile', 'user', 'Profile'],
];

function App() {
  const path = useRoute();
  const { db, startBooking } = useStore();
  const lastTab = useRef('home');
  if (!db.loggedIn) return html`<div class="app"><${SignedOut} /></div>`;

  let Screen = Home; let params = {}; let tab = 'home';
  for (const [pattern, C, t] of ROUTES) {
    const p = match(pattern, path);
    if (p) { Screen = C; params = p; tab = t ?? lastTab.current; break; }
  }
  lastTab.current = tab;

  return html`<div class="app with-nav">
    <main><${Screen} key=${path} ...${params} /></main>
    <nav class="bottom-nav" aria-label="Main">
      <div class="nav-brand" aria-hidden="true"><${Logo} /></div>
      ${TABS.map(([id, to, icon, label]) => html`<button class=${tab === id ? 'active' : ''} aria-current=${tab === id ? 'page' : undefined} onClick=${() => { if (id === 'book') startBooking(); navigate(to); }}>
        <span class="nav-ic"><${Icon} name=${icon} size=${22} stroke=${tab === id ? 2.1 : 1.75} /></span>${label}
      </button>`)}
    </nav>
  </div>`;
}

render(html`<${StoreProvider}><${App} /><//>`, document.getElementById('root'));
