import { html, useState, useRef, useEffect, Icon, navigate, rupees } from '../core.js';
import { useStore } from '../../store.js';
import { Empty, TopBar, Avatar, StatusChip, JoinButton, SampleTag } from '../components.js';
import { fmtDate, fmtTime, fmtTimeRange, toMin, fromMin } from '../../lib/dates.js';
import { getPerson, getService, nursingPackages, professionals } from '../../lib/catalog.js';
import { displayStatus, canReschedule } from '../../lib/bookings.js';
import { RESCHEDULE_CUTOFF_MIN } from '../../config.js';

export const Logo = () => html`<div class="logo">
  <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="#F0E8F7"/><path d="M10 17.5c0-3.6 2.7-6.5 6-6.5 2 0 3.7 1 4.8 2.6M22 14.5c0 3.6-2.7 6.5-6 6.5-2 0-3.7-1-4.8-2.6" fill="none" stroke="#79549E" stroke-width="2.2" stroke-linecap="round"/></svg>
  Cradlewell
</div>`;

// Photo with a soft placeholder if the file is missing (add licensed photos in assets/home/).
function Photo({ src, alt, icon, cls = '' }) {
  const [failed, setFailed] = useState(false);
  if (failed) return html`<div class=${`photo photo-fallback ${cls}`} role="img" aria-label=${alt}><${Icon} name=${icon} size=${48} stroke=${1.5} /></div>`;
  return html`<img class=${`photo ${cls}`} src=${src} alt=${alt} onError=${() => setFailed(true)} />`;
}

const greeting = (time) => {
  const m = toMin(time);
  return m < 12 * 60 ? 'Good morning' : m < 17 * 60 ? 'Good afternoon' : 'Good evening';
};

// Experts on Home, in this order, with short labels. Swipe or use the arrows to see the rest.
const FEATURED = [
  ['CW-E-002', 'Lactation'], ['CW-E-004', 'Yoga expert'], ['CW-E-003', 'Mental wellness'], ['CW-E-005', 'Physiotherapy'],
  ['CW-E-006', 'Nutrition'], ['CW-E-008', 'Childbirth education'], ['CW-E-007', 'Garbha Samskar'], ['CW-E-009', 'Paediatrics'],
];

// Featured experts first, then any expert added later in the admin dashboard.
const homeExperts = () => {
  const listed = FEATURED.map(([id, label]) => [getPerson(id), label]).filter(([p]) => p && p.active !== false);
  const extra = professionals.filter((p) => p.role === 'consultant' && p.active !== false && !FEATURED.some(([id]) => id === p.id));
  return [...listed, ...extra.map((p) => [p, p.designation])];
};

// Home banners: swipe, or they move on by themselves every few seconds; after the last one they go back to the first.
// Photos live in assets/home/banners/ (replace a file with a sharper copy under the same name).
const BANNERS = [
  { tone: 'lav', title: 'A little care makes a big difference.', sub: "From pregnancy to your baby's first birthday.", cta: 'Talk to an expert', id: 'expert', photo: 'assets/home/hero.jpg', alt: 'Mother holding her newborn baby', icon: 'baby' },
  { tone: 'lav', title: 'A little care makes a big difference.', sub: "From pregnancy to your baby's first birthday.", cta: 'Explore your care options', id: 'care', photo: 'assets/home/banners/care.jpg', alt: 'Mother smiling at her newborn baby', icon: 'baby' },
  { tone: 'cream', title: 'Prepare for motherhood with confidence.', sub: 'Expert guidance for every stage of pregnancy.', cta: 'Explore pregnancy care', id: 'pregnancy', photo: 'assets/home/banners/pregnancy.jpg', alt: 'Pregnant woman standing at home', icon: 'heart' },
  { tone: 'mint', title: "Rest a little. We'll care for your little one.", sub: 'Professional newborn nursing, right at home.', cta: 'Find your nurse', id: 'nursing', photo: 'assets/home/banners/nursing.jpg', alt: 'Nurse feeding a newborn at home', icon: 'heart-handshake' },
  { tone: 'rose', title: "Feeding your baby shouldn't feel overwhelming.", sub: 'Personalised breastfeeding and lactation support.', cta: 'Find feeding support', id: 'feeding', photo: 'assets/home/banners/feeding.jpg', alt: 'Lactation consultant helping a mother feed her baby', icon: 'milk' },
  { tone: 'blue', title: 'Taking care of yourself matters too.', sub: 'Support your physical and emotional wellbeing.', cta: 'Explore wellness care', id: 'wellness', photo: 'assets/home/banners/wellness.jpg', alt: 'Pregnant woman meditating', icon: 'flower-2' },
];
const AUTO_MS = 5000;

function Banners({ actions }) {
  const ref = useRef(null);
  const [at, setAt] = useState(0);
  const hold = useRef(0); // paused until this time (after a touch), or while hovered/focused (Infinity)
  const step = () => { const el = ref.current; return el && el.children.length > 1 ? el.children[1].offsetLeft - el.children[0].offsetLeft : el?.clientWidth || 1; };
  const show = (i) => {
    const el = ref.current; if (!el) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: i * step(), behavior: calm ? 'auto' : 'smooth' });
  };
  useEffect(() => {
    const t = setInterval(() => {
      const el = ref.current;
      if (!el || document.hidden || Date.now() < hold.current) return;
      const i = Math.round(el.scrollLeft / step());
      show(i >= BANNERS.length - 1 ? 0 : i + 1); // after the last banner, back to the first
    }, AUTO_MS);
    return () => clearInterval(t);
  }, []);
  const pause = () => { hold.current = Infinity; };
  const resume = (ms = 0) => { hold.current = Date.now() + ms; };
  return html`<section class="banners" aria-roledescription="carousel" aria-label="Cradlewell care">
    <div class="banner-track" ref=${ref} onScroll=${(e) => setAt(Math.round(e.currentTarget.scrollLeft / step()))}
      onMouseEnter=${pause} onMouseLeave=${() => resume()} onFocusIn=${pause} onFocusOut=${() => resume()}
      onTouchStart=${pause} onTouchEnd=${() => resume(AUTO_MS)}>
      ${BANNERS.map((b, i) => html`<div class=${`banner tone-${b.tone}`} role="group" aria-roledescription="slide" aria-label=${`${i + 1} of ${BANNERS.length}`}>
        <div class="hero-body">
          <h2>${b.title}</h2>
          <p>${b.sub}</p>
          <button class="btn dark block" tabindex=${i === at ? 0 : -1} onClick=${actions[b.id]}>${b.cta}</button>
        </div>
        <${Photo} src=${b.photo} alt=${b.alt} icon=${b.icon} cls="hero-photo" />
      </div>`)}
    </div>
    <div class="banner-dots">${BANNERS.map((b, i) => html`<button class=${i === at ? 'on' : ''} aria-label=${`Show banner ${i + 1}: ${b.title}`} aria-current=${i === at ? 'true' : null} onClick=${() => { show(i); resume(AUTO_MS * 2); }}></button>`)}</div>
  </section>`;
}

// One Home for every customer, new or returning. Bookings and sessions live in the My Bookings tab.
export function Home() {
  const { db, now, setDraft } = useStore();
  const expertsRef = useRef(null);
  const scrollExperts = (dir) => { const el = expertsRef.current; if (el) el.scrollBy({ left: dir * el.clientWidth, behavior: 'smooth' }); };
  const unread = db.notifications.filter((n) => !n.read).length;
  const first = db.customer.name.split(' ')[0];
  const trial = nursingPackages()[0];
  const careStage = db.customer.careStage;
  const coordinator = getPerson('CW-E-001');

  const exploreCare = (type) => {
    const stage = type === 'pregnancy'
      ? { type, month: careStage?.type === 'pregnancy' && careStage.month >= 3 ? careStage.month : 4 }
      : { type, age: careStage?.type === 'postpartum' ? careStage.age : null };
    setDraft({ stage });
    navigate('/book');
  };
  const viewPlans = () => { setDraft({ kind: 'nursing', serviceId: 'newborn-nursing' }); navigate('/book/nursing'); };

  return html`<div class="home">
    <div class="home-top">
      <div class="row between">
        <span class="wordmark">cradlewell</span>
        <button class="icon-btn round" aria-label=${`Notifications${unread ? `, ${unread} unread` : ''}`} onClick=${() => navigate('/notifications')}>
          <${Icon} name="bell" size=${20} />${unread > 0 && html`<span class="dot"></span>`}
        </button>
      </div>
      <div class="row between top">
        <div>
          <div class="date-line">${fmtDate(now.date, 'long')}</div>
          <h1 class="greet">${greeting(now.time)}, ${first}!</h1>
          <p class="sub">Here for you, every step of the way.</p>
        </div>
        <${Avatar} name=${db.customer.name} size=${48} onClick=${() => navigate('/profile')} />
      </div>
    </div>

    <div class="page">
      <${Banners} actions=${{
        expert: () => navigate('/book/service/free-consult'),
        care: () => navigate('/book'),
        pregnancy: () => exploreCare('pregnancy'),
        nursing: viewPlans,
        feeding: () => navigate('/book/service/lactation'),
        wellness: () => navigate('/book/service/mental-wellness'),
      }} />

      <section class="stack-sm">
        <div class="section-head"><h2 class="section-title">How can we care for you?</h2><button class="link-btn small" onClick=${() => navigate('/book')}>View all</button></div>
        <div class="care-grid">
          ${[['pregnancy', 'Pregnancy care', 'Prepare with confidence', 'Pregnant woman smiling in a garden', 'heart', 'assets/home/pregnancy.jpg'],
             ['postpartum', 'Postpartum care', 'Support after birth', 'Mother holding her sleeping newborn', 'baby', 'assets/home/postpartum.jpg']].map(([type, title, sub, alt, icon, photo]) =>
            html`<button class="care-card" onClick=${() => exploreCare(type)}>
              <${Photo} src=${photo} alt=${alt} icon=${icon} cls="care-photo" />
              <span class="care-text">
                <span class="strong">${title}</span>
                <span class="small muted">${sub}</span>
                <span class="explore">Explore care →</span>
              </span>
            </button>`)}
        </div>
      </section>

      <section class="stack-sm">
        <div class="section-head">
          <h2 class="section-title">Meet your care experts</h2>
          <div class="row" style="gap:2px">
            <button class="icon-btn scroll-btn" aria-label="Previous experts" onClick=${() => scrollExperts(-1)}><${Icon} name="chevron-left" size=${18} /></button>
            <button class="icon-btn scroll-btn" aria-label="Next experts" onClick=${() => scrollExperts(1)}><${Icon} name="chevron-right" size=${18} /></button>
            <button class="link-btn small" onClick=${() => navigate('/experts')}>View all</button>
          </div>
        </div>
        <div class="expert-row" ref=${expertsRef}>
          ${homeExperts().map(([p, label]) => html`<button class="expert-item" onClick=${() => navigate(`/pro/${p.id}`)}>
            <${Avatar} person=${p} size=${72} /><span class="strong">${p.name.split(' ')[0]}</span><span class="small muted">${label}</span>
          </button>`)}
        </div>
      </section>

      <section class="stack-sm">
        <h2 class="section-title">Professional care at home</h2>
        <div class="nurse-card">
          <${Photo} src="assets/home/nursing.jpg" alt="Newborn nurse helping a mother at home" icon="heart-handshake" cls="nurse-photo" />
          <div class="nurse-body">
            <div class="strong">Newborn nursing care</div>
            <div class="small muted">Dedicated day and night care for mother and baby.</div>
            <span class="trial">${trial.name.replace('Day Trial', 'day trial')} · ${rupees(trial.price)}</span>
            <button class="btn outline sm block" onClick=${viewPlans}>View packages</button>
          </div>
        </div>
      </section>

      <section class="help-card">
        <div class="row" style="gap:14px">
          <${Avatar} person=${coordinator} size=${56} />
          <div><div class="strong">We're always here to help.</div><div class="small muted">Speak with our care coordinator.</div></div>
        </div>
        <button class="btn outline block" onClick=${() => navigate('/profile/help')}><${Icon} name="message-circle" size=${18} /> Contact care team</button>
      </section>
    </div>
  </div>`;
}

// All consultants, from Home's "View all".
export function AllExperts() {
  const experts = professionals.filter((p) => p.role === 'consultant' && p.active !== false);
  return html`<div>
    <${TopBar} title="Our care experts" />
    <div class="page">
      <div class="list">
        ${experts.map((p) => html`<button class="list-row" onClick=${() => navigate(`/pro/${p.id}`)}>
          <${Avatar} person=${p} size=${48} />
          <span class="grow"><span class="strong">${p.name}</span><br /><span class="small muted">${p.designation}</span></span>
          <${Icon} name="chevron-right" size=${18} />
        </button>`)}
      </div>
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
  if (!s) return html`<div><${TopBar} title="Appointment" back="/bookings" /><div class="page"><${Empty} title="Appointment not found." /></div></div>`;
  const pro = getPerson(s.proId);
  const booking = db.bookings.find((b) => b.id === s.bookingId);
  const payment = db.payments.find((p) => p.bookingId === booking?.id);
  const status = displayStatus(s, now);
  const service = getService(s.serviceId);
  const online = s.mode === 'online' && status === 'confirmed';
  const canMove = canReschedule(s, now);
  const cutoff = fmtTime(fromMin(Math.max(0, toMin(s.start) - RESCHEDULE_CUTOFF_MIN)));
  return html`<div>
    <${TopBar} title="Appointment details" back="/bookings" />
    <div class="page">
      <div class="card stack">
        <div class="row between"><span class="strong">${s.title}</span><${StatusChip} status=${status} /></div>
        <div class="row">
          <${Avatar} person=${pro} size=${56} onClick=${() => navigate(`/pro/${pro.id}`)} />
          <div class="grow">
            <button class="name-link strong" onClick=${() => navigate(`/pro/${pro.id}`)}>${pro.name}</button>
            <div class="muted small">${pro.designation}</div>
            <${SampleTag} person=${pro} />
          </div>
        </div>
        <dl class="kv">
          <dt>Date</dt><dd>${fmtDate(s.date, 'long')}</dd>
          <dt>Time</dt><dd>${fmtTimeRange(s.start, s.end)}</dd>
          <dt>Type</dt><dd>${s.mode === 'home' ? 'Home nursing visit' : 'Online consultation · Google Meet'}</dd>
          ${s.rescheduledFrom && html`<dt>Originally</dt><dd>${fmtDate(s.rescheduledFrom.date)} · ${fmtTime(s.rescheduledFrom.start)}</dd>`}
          ${s.of > 1 && html`<dt>Session</dt><dd>${s.seq} of ${s.of}</dd>`}
          ${booking && html`<dt>Booking ID</dt><dd>${booking.id}</dd>`}
          ${booking && html`<dt>Option</dt><dd>${booking.optionLabel}</dd>`}
        </dl>
        ${service?.note && html`<div class="alert info small">${service.note}</div>`}
        ${online && html`<div class="btn-pair">
          <${JoinButton} session=${s} note=${false} />
          <button class="btn secondary" disabled=${!canMove} onClick=${() => navigate(`/appointment/${s.id}/reschedule`)}><${Icon} name="calendar" /> Reschedule</button>
        </div>
        <p class="tiny muted">${canMove
          ? `You can reschedule until ${cutoff}${s.date === now.date ? ' today' : ` on ${fmtDate(s.date, 'short')}`} (1 hour before the session).`
          : 'Rescheduling closes 1 hour before the session starts.'} ${'The meeting link is only shown to you and your assigned professional.'}</p>`}
        ${status === 'cancelled' && html`<div class="alert bad small">This appointment was cancelled${payment?.status === 'refunded' ? ' and refunded (demo)' : ''}.</div>`}
      </div>
      <div class="btn-row">
        ${booking && booking.sessionsTotal > 1 && html`<button class="btn secondary" onClick=${() => navigate(`/care/plan/${booking.id}`)}>View schedule</button>`}
        ${payment && html`<button class="btn soft" onClick=${() => navigate(`/receipt/${payment.id}`)}>View receipt</button>`}
      </div>
    </div>
  </div>`;
}
