import { html, render, useRoute, match, navigate, Icon, useRef } from './ui/core.js';
import { StoreProvider, useStore } from './store.js';
import { Home, AllExperts, Notifications, AppointmentDetail } from './ui/screens/home.js';
import { MyBookings, Reschedule } from './ui/screens/bookings.js';
import { ExtendCare, ReplaceNurse } from './ui/screens/nursing-care.js';
import { MyCare, PlanDetail } from './ui/screens/care.js';
import { ProProfile } from './ui/screens/pro.js';
import { BookStart, ServiceRouter, ExpertList, ConsultOptions, SlotPicker, Enquiry } from './ui/screens/book.js';
import { NursingPackages, NursingDates, NurseList } from './ui/screens/nursing.js';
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
  ['/appointment/:id', AppointmentDetail, 'bookings'],
  ['/care', MyCare, 'care'],
  ['/care/plan/:id', PlanDetail, 'care'],
  ['/pro/:id', ProProfile, null],
  ['/book', BookStart, 'book'],
  ['/book/services', BookStart, 'book'], // old link, same single page
  ['/book/service/:id', ServiceRouter, 'book'],
  ['/book/experts/:serviceId', ExpertList, 'book'],
  ['/book/options', ConsultOptions, 'book'],
  ['/book/slot', SlotPicker, 'book'],
  ['/book/enquiry', Enquiry, 'book'],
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
  ['care', '/care', 'users', 'My Care'],
  ['bookings', '/bookings', 'calendar-clock', 'My Bookings'],
  ['book', '/book', 'calendar-plus', 'Book Care'],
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

  return html`<div class="app">
    <main><${Screen} key=${path} ...${params} /></main>
    <nav class="bottom-nav" aria-label="Main">
      ${TABS.map(([id, to, icon, label]) => html`<button class=${tab === id ? 'active' : ''} aria-current=${tab === id ? 'page' : undefined} onClick=${() => { if (id === 'book') startBooking(); navigate(to); }}>
        <${Icon} name=${icon} size=${24} stroke=${tab === id ? 2.1 : 1.75} />${label}
      </button>`)}
    </nav>
  </div>`;
}

render(html`<${StoreProvider}><${App} /><//>`, document.getElementById('root'));
