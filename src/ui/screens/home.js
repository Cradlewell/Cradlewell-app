import { html, useState, Icon, navigate } from '../core.js';
import { useStore } from '../../store.js';
import { AppointmentCard, NursingShiftCard, Empty, TopBar, Avatar, StatusChip, JoinButton, SampleTag } from '../components.js';
import { fmtDate, fmtTime, fmtTimeRange, scheduleBucket } from '../../lib/dates.js';
import { getPerson, getService, getNursingPackage } from '../../lib/catalog.js';
import { displayStatus } from '../../lib/bookings.js';
import { WelcomeHome, WelcomeHero } from './welcome.js';

// Today is selected whenever the app is opened; the choice is kept while navigating.
let homeTab = 'upcoming';
export const setHomeTab = (t) => { homeTab = t; };

export const Logo = () => html`<div class="logo">
  <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="#F0E8F7"/><path d="M10 17.5c0-3.6 2.7-6.5 6-6.5 2 0 3.7 1 4.8 2.6M22 14.5c0 3.6-2.7 6.5-6 6.5-2 0-3.7-1-4.8-2.6" fill="none" stroke="#79549E" stroke-width="2.2" stroke-linecap="round"/></svg>
  Cradlewell
</div>`;

// New customers (no bookings yet) get the welcome page; everyone else gets the schedule dashboard.
export function Home() {
  const { db } = useStore();
  return db.bookings.length === 0 ? html`<${WelcomeHome} />` : html`<${ScheduleHome} />`;
}

export function HomeHeader() {
  const { db } = useStore();
  const unread = db.notifications.filter((n) => !n.read).length;
  return html`<div class="row1">
    <${Logo} />
    <button class="icon-btn" aria-label=${`Notifications${unread ? `, ${unread} unread` : ''}`} onClick=${() => navigate('/notifications')}>
      <${Icon} name="bell" size=${22} />${unread > 0 && html`<span class="dot"></span>`}
    </button>
  </div>`;
}

function ScheduleHome() {
  const { db, now } = useStore();
  const [tab, setTab] = useState(homeTab);
  const choose = (t) => { homeTab = t; setTab(t); };
  const first = db.customer.name.split(' ')[0];

  const items = db.sessions
    .filter((s) => s.customerId === db.customer.id && (tab === 'upcoming'
      // Upcoming: every expert session still to come, from today onwards. Nurse shifts show on Today / Tomorrow and in My Care.
      ? s.mode !== 'home' && s.date >= now.date && s.status !== 'cancelled' && displayStatus(s, now) !== 'completed'
      : scheduleBucket(s.date, now.date) === tab))
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));

  let lastDate = null;

  return html`<div>
    <div class="home-head">
      <${HomeHeader} />
      <div>
        <div class="date-line">${fmtDate(now.date, 'long')}</div>
        <h1 class="greet">Hello, ${first}!</h1>
        <p class="sub">Here's your care schedule.</p>
      </div>
      <div class="seg" role="tablist" aria-label="Schedule">
        ${[['upcoming', 'Upcoming'], ['today', 'Today'], ['tomorrow', 'Tomorrow']].map(([id, label]) =>
          html`<button role="tab" aria-selected=${tab === id} class=${tab === id ? 'active' : ''} onClick=${() => choose(id)}>${label}</button>`)}
      </div>
    </div>
    <div class="page">
      ${items.length === 0
        ? html`<${Empty} title="No sessions scheduled." body="Find the right care for you and your baby.">
            <button class="btn primary" style="margin-top:8px" onClick=${() => navigate('/book')}>Book Care</button>
          <//>
          <${WelcomeHero} />`
        : items.map((s) => {
            const header = tab === 'upcoming' && s.date !== lastDate ? html`<div class="strong muted small" style="margin-top:4px">${fmtDate(s.date, 'long')}</div>` : null;
            lastDate = s.date;
            const booking = db.bookings.find((b) => b.id === s.bookingId);
            return html`${header}${s.mode === 'home'
              ? html`<${NursingShiftCard} session=${s} booking=${booking} />`
              : html`<${AppointmentCard} session=${s} />`}`;
          })}
    </div>
  </div>`;
}

const notifIcon = {
  booking: 'circle-check', payment: 'receipt', reminder: 'calendar-clock', session_30: 'bell', session_10: 'bell-ring',
  nurse_assigned: 'heart-handshake', nurse_changed: 'heart-handshake', rescheduled: 'calendar', cancelled: 'circle-x',
  feedback: 'message-circle-heart', welcome: 'sparkles', enquiry: 'clipboard-list',
};

export function Notifications() {
  const { db, markRead, markAllRead } = useStore();
  const open = (n) => { markRead(n.id); navigate(n.link); };
  return html`<div>
    <${TopBar} title="Notifications" right=${db.notifications.some((n) => !n.read) && html`<button class="link-btn" onClick=${markAllRead}>Mark all read</button>`} />
    <div class="page">
      ${db.notifications.length === 0
        ? html`<${Empty} icon="bell" title="No notifications yet." />`
        : html`<div class="list">
          ${db.notifications.map((n) => html`<button class=${`notif ${n.read ? '' : 'unread'}`} onClick=${() => open(n)}>
            <span class="ic"><${Icon} name=${notifIcon[n.type] || 'bell'} /></span>
            <span class="grow stack-sm" style="gap:2px">
              <span class="strong">${n.title}</span>
              <span class="small">${n.body}</span>
              <span class="tiny muted">${fmtDate(n.date, 'short')} · ${fmtTime(n.time)}</span>
            </span>
            ${!n.read && html`<span class="unread-dot" aria-label="Unread"></span>`}
          </button>`)}
        </div>`}
    </div>
  </div>`;
}

export function AppointmentDetail({ id }) {
  const { db, now } = useStore();
  const s = db.sessions.find((x) => x.id === id);
  if (!s) return html`<div><${TopBar} title="Appointment" /><div class="page"><${Empty} title="Appointment not found." /></div></div>`;
  const pro = getPerson(s.proId);
  const booking = db.bookings.find((b) => b.id === s.bookingId);
  const payment = db.payments.find((p) => p.bookingId === booking?.id);
  const status = displayStatus(s, now);
  const service = getService(s.serviceId);
  return html`<div>
    <${TopBar} title="Appointment details" />
    <div class="page">
      <div class="card stack">
        <div class="row between"><span class="strong">${s.title}</span><${StatusChip} status=${status} /></div>
        <div class="row">
          <${Avatar} person=${pro} size=${56} onClick=${() => navigate(`/pro/${pro.id}`)} />
          <div class="grow">
            <button class="name-link strong" onClick=${() => navigate(`/pro/${pro.id}`)}>${pro.name}</button>
            <div class="muted small">${pro.designation}</div>
            <${SampleTag} />
          </div>
        </div>
        <dl class="kv">
          <dt>Date</dt><dd>${fmtDate(s.date, 'long')}</dd>
          <dt>Time</dt><dd>${fmtTimeRange(s.start, s.end)}</dd>
          <dt>Type</dt><dd>${s.mode === 'home' ? 'Home nursing visit' : 'Online consultation · Google Meet'}</dd>
          ${s.of > 1 && html`<dt>Session</dt><dd>${s.seq} of ${s.of}</dd>`}
          ${booking && html`<dt>Booking ID</dt><dd>${booking.id}</dd>`}
          ${booking && html`<dt>Option</dt><dd>${booking.optionLabel}</dd>`}
        </dl>
        ${service?.note && html`<div class="alert info small">${service.note}</div>`}
        ${s.mode === 'online' && status === 'confirmed' && html`<${JoinButton} session=${s} />`}
        ${s.mode === 'online' && status === 'confirmed' && html`<p class="tiny muted">The meeting link is only shown to you and your assigned professional.</p>`}
        ${status === 'cancelled' && html`<div class="alert bad small">This appointment was cancelled${payment?.status === 'refunded' ? ' and refunded (demo)' : ''}.</div>`}
      </div>
      <div class="btn-row">
        ${booking && booking.sessionsTotal > 1 && html`<button class="btn secondary" onClick=${() => navigate(`/care/plan/${booking.id}`)}>View schedule</button>`}
        ${payment && html`<button class="btn soft" onClick=${() => navigate(`/receipt/${payment.id}`)}>View receipt</button>`}
      </div>
    </div>
  </div>`;
}

export { getNursingPackage };
