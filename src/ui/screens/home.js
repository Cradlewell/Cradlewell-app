import { html, useState, useRef, useEffect, Icon, navigate } from '../core.js';
import { useStore } from '../../store.js';
import { Empty, TopBar, Avatar, StatusChip, JoinButton, joinLink } from '../components.js';
import { fmtDate, fmtTime, fmtTimeRange, toMin, fromMin, addDays, absMin, pinOpensAbs, shiftEndAbs } from '../../lib/dates.js';
import { getPerson, getService } from '../../lib/catalog.js';
import { displayStatus, canReschedule, currentNotifications, shortNotification, reschedulesLeft, rescheduleClosedText } from '../../lib/bookings.js';
import { RESCHEDULE_CUTOFF_MIN, JOIN_WINDOW_MIN, PIN_OPENS_BEFORE_MIN } from '../../config.js';
import { setBookingsTab, ScheduleCards, toPlan } from './bookings.js';
import { backupFor } from '../../lib/cover.js';
import { liveOffers, offerLabel, PACKAGE_TARGETS } from '../../lib/offers.js';
import { chatContact } from '../../lib/sync.js';

// Cradlewell logo: the heart icon and the name ("Cradle" bold, "well" light), as in assets/brand/.
export const Logo = () => html`<div class="logo" role="img" aria-label="Cradlewell">
  <img src="assets/brand/logo-icon.webp" alt="" /><span aria-hidden="true"><b>Cradle</b>well</span>
</div>`;

// Photo with a soft placeholder if the file is missing (add licensed photos in assets/home/).
function Photo({ src, alt, icon, cls = '' }) {
  const [failed, setFailed] = useState(false);
  if (failed) return html`<div class=${`photo photo-fallback ${cls}`} role="img" aria-label=${alt}><${Icon} name=${icon} size=${48} stroke=${1.5} /></div>`;
  return html`<img class=${`photo ${cls}`} src=${src} alt=${alt} onError=${() => setFailed(true)} />`;
}

// Experts on Home, in this order, with short labels. Swipe or use the arrows to see the rest.
const FEATURED = [
  ['CW-E-002', 'Lactation'], ['CW-E-004', 'Yoga expert'], ['CW-E-003', 'Mental wellness'],
  ['CW-E-007', 'Garbha Samskar'], ['CW-E-006', 'Nutrition'],
];

// Experts this customer has booked (not cancelled), newest booking first; labels as on the experts list.
// The care coordinator is left out (she is reached from Profile > Help and the My Bookings headset button).
const bookedExperts = (db) => {
  const ids = [...new Set(db.bookings.filter((b) => b.type === 'consult' && b.status !== 'cancelled').reverse().map((b) => b.proId))];
  return ids.map(getPerson).filter((p) => p && p.role === 'consultant' && !p.removed)
    .map((p) => [p, FEATURED.find(([id]) => id === p.id)?.[1] ?? p.designation]);
};

// Home nursing visits for Home: today's and tomorrow's, plus a night shift from yesterday that is still going on.
// Each visit shows the nurse who is actually coming (a backup nurse when one was arranged).
// Today's visits (with last night's shift while it is still going) and every earlier visit with a PIN not entered yet
// (it stays until the nurse has checked in and out); when there is none, only the next visit.
const pinOf = (db, s) => (db.visitPins ?? []).find((x) => x.bookingId === s.bookingId && x.date === s.date);
const isMissed = (v, s, now) => !!v?.step && (v.missed || (v.required && absMin(now.date, now.time) >= shiftEndAbs(s.date, s.start, s.end)));
function nurseVisits(db, now) {
  const yesterday = addDays(now.date, -1);
  const overnight = (s) => toMin(s.end) <= toMin(s.start);
  const visits = db.sessions.filter((s) => s.mode === 'home' && s.status !== 'cancelled' && (
    s.date === now.date || (s.date === yesterday && overnight(s) && now.time < s.end) || (s.date < now.date && isMissed(pinOf(db, s), s, now))));
  const next = visits.length ? null : db.sessions.filter((s) => s.mode === 'home' && s.status !== 'cancelled' && s.date > now.date)
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))[0] ?? null;
  return { visits: visits.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)), next };
}

// "Today", "Tonight", "Tomorrow", "Tomorrow night", and how the visit stands right now.
function visitInfo(db, s, now) {
  const night = toMin(s.end) <= toMin(s.start);
  const today = s.date === now.date;
  const over = today && !night && now.time >= s.end;
  const yesterday = s.date === addDays(now.date, -1);
  const when = s.date < now.date ? (yesterday && night && now.time < s.end ? 'Tonight' : yesterday ? 'Yesterday' : fmtDate(s.date, 'short'))
    : today ? (night ? 'Tonight' : 'Today') : (night ? 'Tomorrow night' : 'Tomorrow');
  const onLeave = !s.coverFor && (db.nurseLeaves ?? []).some((l) => l.nurseId === s.proId && s.date >= l.from && s.date <= l.to);
  // Check-in and check-out PINs (with the server connected). The family gives the check-in PIN to the nurse when she
  // arrives and the check-out PIN when she leaves; she enters them in the nurse app. The check-in PIN shows from 1 hour
  // before the shift starts until it ends; the check-out PIN only after check-in, from 1 hour before the end until it is
  // entered (before that, the time it will appear). A check-in PIN not entered by the end is with the care team (Missed
  // PINs) and the visit stays here without it. held (blockedBy): the same nurse's earlier visit here is not finished, so no PINs.
  const v = pinOf(db, s);
  const checkedIn = v?.step === 'check-out';
  const missed = isMissed(v, s, now);
  const status = onLeave ? ['warn', 'Arranging a backup nurse'] : v?.checkedOutAt ? ['grey', 'Visit done']
    : missed ? ['warn', checkedIn ? 'Check-out PIN not entered' : 'Check-in PIN not entered']
    : checkedIn ? ['ok', `Checked in at ${fmtTime(v.checkedInAt.slice(11, 16))}`] : over ? ['grey', 'Visit done']
    : backupFor(db, s) ? ['lav', 'Backup nurse'] : null;
  const nowAbs = absMin(now.date, now.time);
  const opens = v?.step ? pinOpensAbs(s, v.step, PIN_OPENS_BEFORE_MIN) : 0;
  const closes = checkedIn ? Infinity : shiftEndAbs(s.date, s.start, s.end);
  const pin = onLeave || !v?.step ? null
    : v.blockedBy ? { step: v.step, pin: null, blockedBy: fmtDate(v.blockedBy, 'short') }
    : nowAbs >= closes ? null
    : v.pin && (checkedIn || s.date >= addDays(now.date, -1)) ? { step: v.step, pin: nowAbs >= opens ? v.pin : null, at: fmtTime(fromMin(((opens % 1440) + 1440) % 1440)) } : null;
  return { when, night, status, pin, missed };
}

// Unread chat messages from each nurse on the cards ({ [nurseId]: count }), from the server: asked when Home opens and
// every 30 seconds while it stays open. A nurse missing here cannot be chatted with (no server, or no visits together).
const CHAT_CHECK_MS = 30e3;
function useNurseUnread(nurseIds) {
  const { db, apiBase } = useStore();
  const [unread, setUnread] = useState({});
  const key = [...new Set(nurseIds)].sort().join(',');
  useEffect(() => {
    if (apiBase == null || !key) return undefined;
    let alive = true;
    const ask = () => Promise.all(key.split(',').map((nurse) => chatContact(apiBase, { customer: db.customer.id, nurse })
      .then((c) => [nurse, c.unread ?? 0], () => null)))
      .then((rows) => alive && setUnread(Object.fromEntries(rows.filter(Boolean))));
    ask();
    const t = setInterval(ask, CHAT_CHECK_MS);
    return () => { alive = false; clearInterval(t); };
  }, [apiBase, key, db.customer.id]);
  return unread;
}

function NurseVisits({ db, now }) {
  const { visits, next } = nurseVisits(db, now);
  const unread = useNurseUnread(visits.map((s) => s.proId).filter(Boolean));
  if (!visits.length && !next) return null; // no home nursing booked: nothing to show
  const planOf = (s) => { const b = db.bookings.find((x) => x.id === s.bookingId); return b?.extendsBookingId ?? b?.id; };
  const first = visits[0] ?? next;
  return html`<section class="stack-sm nurse-visits">
    <div class="section-head">
      <h2 class="section-title">Nurse visits</h2>
      ${planOf(first) && html`<button class="link-btn small" onClick=${() => navigate(`/care/plan/${planOf(first)}`)}>View plan</button>`}
    </div>
    ${visits.length > 0 ? html`<div class="card-grid">
      ${visits.map((s) => {
        const nurse = getPerson(s.proId);
        const { when, night, status, pin, missed } = visitInfo(db, s, now);
        const name = nurse?.name ?? 'Nurse';
        const chat = unread[s.proId]; // undefined: no chat with this nurse
        // Top row: the day on the left, the hours in the middle, the message button on the right. The message button sits
        // over the card (a button cannot hold another button), in the space kept for it at the end of that row.
        return html`<div class="visit-wrap">
        <button class=${`card visit nurse-visit${chat != null ? ' has-chat' : ''}`} onClick=${() => navigate(`/visit/${s.id}`)} aria-label=${`${when}: ${name}, ${fmtTimeRange(s.start, s.end)}`}>
          <span class="visit-top"><span class="visit-when"><${Icon} name=${night ? 'moon' : 'sun'} size=${14} stroke=${2} />${when}</span><span class="visit-hours">${fmtTimeRange(s.start, s.end)}</span><span class="visit-top-end"></span></span>
          <span class="visit-body">
            <${Avatar} person=${nurse} size=${56} />
            <span class="grow stack-sm" style="gap:2px">
              <span class="strong visit-name">${name}</span>
              ${status && html`<span class=${`chip ${status[0]}`} style="align-self:flex-start;margin-top:4px">${status[1]}</span>`}
              ${pin?.pin && html`<span class="visit-pin"><span class="small">${pin.step === 'check-in' ? 'Check-in PIN' : 'Check-out PIN'}</span><b aria-label=${pin.pin.split('').join(' ')}>${pin.pin}</b></span>`}
              ${pin?.blockedBy && html`<span class="tiny muted" style="margin-top:6px">PINs appear once the visit on ${pin.blockedBy} is finished.</span>`}
              ${pin && !pin.pin && !pin.blockedBy && html`<span class="tiny muted" style="margin-top:6px">${pin.step === 'check-in' ? 'Check-in' : 'Check-out'} PIN appears at ${pin.at}.</span>`}
            </span>
            <${Icon} name="chevron-right" size=${18} />
          </span>
        </button>
        ${chat != null && html`<button class="visit-chat" onClick=${() => navigate(`/chat/${encodeURIComponent(s.proId)}`)}
          aria-label=${`Chat with ${name}${chat ? `, ${chat} unread` : ''}`}>
          <${Icon} name="message-circle" size=${16} />${chat > 0 && html`<span class="vd-badge">${chat > 99 ? '99+' : chat}</span>`}</button>`}
        </div>`;
      })}
    </div>
    ` : html`<button class="card visit empty-visit" onClick=${() => navigate(`/visit/${next.id}`)}>
      <span class="ic"><${Icon} name="calendar-clock" size=${30} stroke=${1.75} /></span>
      <span class="grow stack-sm" style="gap:4px">
        <span class="nv-title nv-date">${fmtDate(next.date, 'weekdayShort')}, ${fmtDate(next.date, 'short')} · <span class="nowrap">${fmtTimeRange(next.start, next.end)}</span></span>
        <span class="nv-who">${getPerson(next.proId)?.name ?? 'Your nurse'}</span>
      </span>
    </button>`}
  </section>`;
}

// New customers (nothing booked yet): our experts, and how Cradlewell works.
// Tapping an expert opens Book an Expert (profiles open from there).
function MeetExperts() {
  const people = FEATURED.map(([id, label]) => [getPerson(id), label]).filter(([p]) => p && !p.removed && p.active !== false);
  if (!people.length) return null;
  return html`<section class="stack-sm">
    <div class="section-head">
      <h2 class="section-title">Meet our experts</h2>
      <button class="link-btn small" onClick=${() => navigate('/book-expert')}>View all</button>
    </div>
    <div class="meet-experts">
      ${people.map(([p, label]) => html`<button class="meet-expert" onClick=${() => navigate('/book-expert')} aria-label=${`${p.name}, ${label}`}>
        <${Avatar} person=${p} size=${72} />
        <span class="strong">${p.name}</span>
        <span class="tiny muted">${label}</span>
      </button>`)}
    </div>
  </section>`;
}

const HOW_STEPS = [
  ['Choose a service', 'Nurse at home, or an online expert.'],
  ['Pick a date or a nurse', 'See who is free and book in minutes.'],
  ['Care comes to you', 'At your home, or by video call.'],
];
const HowItWorks = () => html`<section class="card how-works">
  <h2 class="section-title">How Cradlewell works</h2>
  <ol>${HOW_STEPS.map(([t, d], i) => html`<li><span class="num" aria-hidden="true">${i + 1}</span><span><span class="strong">${t}</span><span class="small muted">${d}</span></span></li>`)}</ol>
</section>`;

// Home > Expert sessions: the next 2 upcoming online sessions (same list as My Bookings > Upcoming).
function expertSessions(db, now) {
  return db.sessions.filter((s) => s.customerId === db.customer.id && s.mode === 'online' && displayStatus(s, now) === 'confirmed')
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

// "Live now" / "Join now" when the session can be joined; nothing before that.
function sessionChip(s, now) {
  const left = absMin(s.date, s.start) - absMin(now.date, now.time);
  if (left <= 0) return ['ok', 'Live now'];
  if (left <= JOIN_WINDOW_MIN) return ['ok', 'Join now'];
  return null;
}

// The 2 soonest sessions: today's first, then tomorrow's, then the next ones after that. One message button per expert:
// on their soonest session only (two lactation sessions: the button on the first).
function ExpertSessions({ db, now }) {
  const all = expertSessions(db, now);
  const chatOn = new Set(all.slice(0, 2).filter((s, i, l) => s.proId && l.findIndex((x) => x.proId === s.proId) === i).map((s) => s.id));
  const unread = useNurseUnread(all.slice(0, 2).map((s) => s.proId).filter(Boolean)); // the same chat, with an expert
  if (!all.length) return null; // nothing booked: nothing to show
  const tomorrow = addDays(now.date, 1);
  const day = (d) => (d === now.date ? 'Today' : d === tomorrow ? 'Tomorrow' : `${fmtDate(d, 'weekdayShort')}, ${fmtDate(d, 'short')}`);
  return html`<section class="stack-sm expert-sessions">
    <div class="section-head">
      <h2 class="section-title">Expert sessions</h2>
      <button class="link-btn small" onClick=${() => { setBookingsTab('upcoming', 'experts'); navigate('/bookings'); }}>View all${all.length > 2 ? ` (${all.length})` : ''}</button>
    </div>
    <div class="card-grid">
      ${all.slice(0, 2).map((s) => {
        const pro = getPerson(s.proId);
        const chip = sessionChip(s, now);
        const chat = chatOn.has(s.id) ? unread[s.proId] : undefined; // undefined: no message button on this card
        const name = pro?.name ?? 'your expert';
        // The message button sits over the card's top corner (a button cannot hold another button), as on nurse visits.
        return html`<div class="visit-wrap"><button class=${`card visit appt-card${chat != null ? ' has-chat' : ''}`} onClick=${() => navigate(`/appointment/${s.id}`)} aria-label=${`${day(s.date)} ${fmtTimeRange(s.start, s.end)}: ${s.title} with ${name}`}>
          <${Avatar} person=${pro} size=${56} />
          <span class="grow stack-sm" style="gap:2px">
            <span class="visit-when"><${Icon} name="video" size=${14} stroke=${2} /><span>${day(s.date)} · <span class="nowrap">${fmtTimeRange(s.start, s.end)}</span></span></span>
            <span class="strong">${s.title}</span>
            <span class="small muted">${pro?.name ?? 'Expert'}</span>
            ${chip && html`<span class=${`chip ${chip[0]}`} style="align-self:flex-start;margin-top:4px">${chip[1]}</span>`}
          </span>
          <${Icon} name="chevron-right" size=${18} />
        </button>
        ${chat != null && html`<button class="visit-chat appt-chat" onClick=${() => navigate(`/chat/${encodeURIComponent(s.proId)}`)}
          aria-label=${`Message ${name}${chat ? `, ${chat} unread` : ''}`}>
          <${Icon} name="message-circle" size=${16} />${chat > 0 && html`<span class="vd-badge">${chat > 99 ? '99+' : chat}</span>`}</button>`}
        </div>`;
      })}
    </div>
  </section>`;
}

// Home banners: swipe, or they move on by themselves every few seconds; after the last one they go back to the first.
// Photos live in assets/home/banners/ (replace a file with a sharper copy under the same name).
const BANNERS = [
  { tone: 'lav', title: 'A little care makes a big difference.', sub: "From pregnancy to your baby's first birthday.", cta: 'Talk to an expert', id: 'expert', photo: 'assets/home/hero.jpg', alt: 'Mother holding her newborn baby', icon: 'baby' },
  { tone: 'lav', title: "With you at every step, mama.", sub: 'Nurses, lactation, yoga and more, at home or online.', cta: 'Explore your care options', id: 'care', photo: 'assets/home/banners/care.jpg', alt: 'Mother smiling at her newborn baby', icon: 'baby' },
  { tone: 'cream', title: 'Prepare for motherhood with confidence.', sub: 'Expert guidance for every stage of pregnancy.', cta: 'Explore pregnancy care', id: 'pregnancy', photo: 'assets/home/banners/pregnancy.jpg', alt: 'Pregnant woman standing at home', icon: 'heart' },
  { tone: 'mint', title: "Rest a little. We'll care for your little one.", sub: 'Professional newborn nursing, right at home.', cta: 'Find your nurse', id: 'nursing', photo: 'assets/home/banners/nursing.jpg', alt: 'Nurse feeding a newborn at home', icon: 'heart-handshake' },
  { tone: 'rose', title: "Feeding your baby shouldn't feel overwhelming.", sub: 'Personalised breastfeeding and lactation support.', cta: 'Find feeding support', id: 'feeding', photo: 'assets/home/banners/feeding.jpg', alt: 'Lactation consultant helping a mother feed her baby', icon: 'milk' },
  { tone: 'blue', title: 'Taking care of yourself matters too.', sub: 'Support your physical and emotional wellbeing.', cta: 'Explore wellness care', id: 'wellness', photo: 'assets/home/banners/wellness.jpg', alt: 'Pregnant woman meditating', icon: 'flower-2' },
];
const AUTO_MS = 5000;

// slides: the offers on today (from the admin dashboard) first, then BANNERS.
function Banners({ slides, actions }) {
  const ref = useRef(null);
  const [at, setAt] = useState(0);
  const hold = useRef(0); // paused until this time (after a touch), or while hovered/focused (Infinity)
  const step = () => { const el = ref.current; return el && el.children.length > 1 ? el.children[1].offsetLeft - el.children[0].offsetLeft : el?.clientWidth || 1; };
  const show = (i) => {
    const el = ref.current; if (!el) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: i * step(), behavior: calm ? 'auto' : 'smooth' });
  };
  // The carousel is as tall as the banner on screen (a wide image banner is shorter than the others, with no gap
  // below it). Headline banners all share the tallest one's height. Measured unstretched, so the current height never skews it.
  useEffect(() => {
    const fit = () => {
      const el = ref.current; if (!el || !el.children.length) return;
      const kids = [...el.children];
      kids.forEach((k) => { k.style.alignSelf = 'flex-start'; });
      const hs = kids.map((k) => k.offsetHeight);
      kids.forEach((k) => { k.style.alignSelf = ''; });
      const img = (i) => kids[i].classList.contains('banner-image');
      const textH = Math.max(0, ...hs.filter((_, i) => !img(i)));
      const i = Math.min(at, kids.length - 1);
      el.style.height = `${img(i) || !textH ? hs[i] : textH}px`;
    };
    fit();
    addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, [at, slides.length]);
  useEffect(() => {
    const t = setInterval(() => {
      const el = ref.current;
      if (!el || document.hidden || Date.now() < hold.current) return;
      const i = Math.round(el.scrollLeft / step());
      show(i >= slides.length - 1 ? 0 : i + 1); // after the last banner, back to the first
    }, AUTO_MS);
    return () => clearInterval(t);
  }, [slides.length]);
  const pause = () => { hold.current = Infinity; };
  const resume = (ms = 0) => { hold.current = Date.now() + ms; };
  return html`<section class="banners" aria-roledescription="carousel" aria-label="Cradlewell care">
    <div class="banner-track" ref=${ref} onScroll=${(e) => setAt(Math.round(e.currentTarget.scrollLeft / step()))}
      onMouseEnter=${pause} onMouseLeave=${() => resume()} onFocusIn=${pause} onFocusOut=${() => resume()}
      onTouchStart=${pause} onTouchEnd=${() => resume(AUTO_MS)}>
      ${slides.map((b, i) => b.image ? html`<button class="banner banner-image" style=${`aspect-ratio:${(b.ratio || '3:2').replace(':', ' / ')}`} tabindex=${i === at ? 0 : -1} aria-roledescription="slide" aria-label=${`${i + 1} of ${slides.length}${b.title ? `: ${b.title}` : ''}`} onClick=${actions[b.id]}>
        <img src=${b.image} alt=${b.title || 'Cradlewell'} /></button>` : html`<div class=${`banner tone-${b.tone}`} role="group" aria-roledescription="slide" aria-label=${`${i + 1} of ${slides.length}`}>
        <div class="hero-body">
          ${b.tag && html`<span class="offer-tag">${b.tag}</span>`}
          <h2>${b.title}</h2>
          <p>${b.sub}</p>
          <button class="btn dark block" tabindex=${i === at ? 0 : -1} onClick=${actions[b.id]}>${b.cta}</button>
        </div>
        <${Photo} src=${b.photo} alt=${b.alt} icon=${b.icon} cls="hero-photo" />
      </div>`)}
    </div>
    <div class="banner-dots">${slides.map((b, i) => html`<button class=${i === at ? 'on' : ''} aria-label=${`Show banner ${i + 1}: ${b.title}`} aria-current=${i === at ? 'true' : null} onClick=${() => { show(i); resume(AUTO_MS * 2); }}></button>`)}</div>
  </section>`;
}

// One Home for every customer, new or returning. Bookings and sessions live in the My Bookings tab.
export function Home() {
  const { db, draft, setDraft, now } = useStore();
  const unread = currentNotifications(db.notifications, now).filter((n) => !n.read).length;
  const first = db.customer.name.split(' ')[0];
  const newFamily = !db.bookings.some((b) => b.status !== 'cancelled'); // no bookings yet: also meet the experts, how it works
  const careStage = db.customer.careStage;

  const exploreCare = (type) => {
    const stage = type === 'pregnancy'
      ? { type, month: careStage?.type === 'pregnancy' && careStage.month >= 3 ? careStage.month : 3 }
      : { type, age: careStage?.type === 'postpartum' && careStage.age ? careStage.age : '0-7d' };
    setDraft({ stage });
    navigate('/book/care/pregnancy');
  };
  // Offers on today: a banner each, before the others. Book now opens the service (or Book Care for several).
  const offerSlides = liveOffers(db, now.date).map((o) => ({
    tone: 'offer', id: `offer-${o.id}`, image: o.image, ratio: o.ratio, tag: o.kind === 'none' ? '' : `${offerLabel(o)} · till ${fmtDate(o.to, 'short')}`, title: o.title,
    sub: o.text || `On ${o.services.map((id) => PACKAGE_TARGETS.find((t) => t.id === id)?.name ?? getService(id)?.name).filter(Boolean).join(', ')}.`, cta: 'Book now',
    photo: o.photo?.includes('/') ? o.photo : `assets/home/banners/${o.photo || 'care'}.jpg`, alt: '', icon: 'gift', // uploaded, or a built-in banner photo
    go: () => {
      const [only, more] = o.services;
      const nurseKinds = o.services.length > 0 && o.services.every((t) => t === 'nurse-expert' || t === 'nurse-only');
      // A day-only or night-only offer opens on that shift's packages.
      const shift = o.shift === 'day' || o.shift === 'night' ? { nursing: { ...(draft.nursing ?? {}), shiftType: o.shift } } : {};
      if (nurseKinds && !more) { // straight to the packages on offer: with an expert, or nurse only
        setDraft({ kind: 'nursing', serviceId: 'newborn-nursing', nurseType: only === 'nurse-expert' ? 'expert' : 'nurse', extendsBookingId: null, ...shift });
        return navigate('/book/nursing');
      }
      if (nurseKinds) { setDraft({ kind: 'nursing', serviceId: 'newborn-nursing', extendsBookingId: null, ...shift }); return navigate('/book/nurse-type'); }
      if (more || !only) return navigate('/book');
      if (only === 'pregnancy-care') return exploreCare('pregnancy');
      navigate(`/book/service/${only}`);
    },
  }));
  const viewPlans = () => { setDraft({ kind: 'nursing', serviceId: 'newborn-nursing' }); navigate('/book/nurse-type'); };

  return html`<div class="home">
    <header class="home-bar">
      <button class="me" aria-label=${`${db.customer.name}, view profile`} onClick=${() => navigate('/profile')}>
        <${Avatar} name=${db.customer.name} size=${44} /><span class="me-name">${first}</span>
      </button>
      <button class="icon-btn round" aria-label=${`Notifications${unread ? `, ${unread} unread` : ''}`} onClick=${() => navigate('/notifications')}>
        <${Icon} name="bell" size=${20} />${unread > 0 && html`<span class="dot"></span>`}
      </button>
    </header>

    <div class="page">
      <${Banners} slides=${[...offerSlides, ...BANNERS]} actions=${{
        ...Object.fromEntries(offerSlides.map((b) => [b.id, b.go])),
        expert: () => navigate('/book/service/free-consult'),
        care: () => navigate('/book'),
        pregnancy: () => exploreCare('pregnancy'),
        nursing: viewPlans,
        feeding: () => navigate('/book/service/lactation'),
        wellness: () => navigate('/book/service/mental-wellness'),
      }} />

      <${ScheduleCards} items=${toPlan(db, now)} />
      <section class="stack-sm">
        <h2 class="section-title">How can we care for you?</h2>
        <div class="care-circles">
          ${[['Pregnancy Care', 'assets/home/illustrations/pregnancy.jpg', 'heart', () => exploreCare('pregnancy')],
             ['Book an Expert', 'assets/home/illustrations/expert.jpg', 'stethoscope', () => navigate('/book-expert')],
             ['Book a Nurse', 'assets/home/illustrations/nurse.jpg', 'heart-handshake', viewPlans]].map(([label, photo, icon, go]) =>
            html`<button class="care-circle" onClick=${go}>
              <${Photo} src=${photo} alt="" icon=${icon} cls="circle-photo" />
              <span>${label}</span>
            </button>`)}
        </div>
      </section>

      <${NurseVisits} db=${db} now=${now} />
      <${ExpertSessions} db=${db} now=${now} />
      ${newFamily && html`<${MeetExperts} /><${HowItWorks} />`}
    </div>
  </div>`;
}

// Home's "View all": only the experts this customer has booked.
export function AllExperts() {
  const { db } = useStore();
  const experts = bookedExperts(db).map(([p]) => p);
  return html`<div>
    <${TopBar} title="Your care experts" />
    <div class="page">
      ${experts.length === 0 && html`<${Empty} icon="users" title="No experts booked yet." body="Experts you book appear here." />`}
      <div class="list">
        ${experts.map((p) => html`<div class="list-row">
          <${Avatar} person=${p} size=${48} />
          <span class="grow"><span class="strong">${p.name}</span><br /><span class="small muted">${p.designation}</span></span>
        </div>`)}
      </div>
    </div>
  </div>`;
}

// How each notification looks: an icon and its colour (blue, green, amber, red, violet), from its type and title.
function notifLook(n) {
  const t = n.title ?? '';
  if (n.type === 'payment') return ['wallet', 'green'];
  if (n.type === 'cancelled') return ['circle-x', 'red'];
  if (n.type === 'nurse_changed' || /backup|replace/i.test(t)) return ['refresh-cw', 'amber'];
  if (n.type === 'nurse_arriving') return ['navigation', 'green'];
  if (n.type === 'nurse_assigned') return ['heart-handshake', 'green'];
  if (n.type === 'rescheduled') return ['calendar', 'amber'];
  if (n.type === 'schedule') return ['calendar-clock', 'blue'];
  if (n.type === 'feedback') return ['message-circle-heart', 'violet'];
  if (n.type === 'welcome') return ['sparkles', 'violet'];
  if (n.type === 'enquiry') return ['clipboard-list', 'blue'];
  if (/^session|reminder/.test(n.type)) return ['bell', 'blue'];
  if (/swapped|updated|extended/i.test(t)) return ['arrow-left-right', 'blue'];
  if (/scheduled/i.test(t)) return ['calendar-check', 'blue'];
  return ['calendar-plus', 'blue'];
}

export function Notifications() {
  const { db, now, markRead, markAllRead } = useStore();
  const list = currentNotifications(db.notifications, now); // unread, last 3 days; opening one removes it
  const open = (n) => { markRead(n.id); navigate(n.link); };
  return html`<div>
    <${TopBar} title="Notifications" right=${list.length > 0 && html`<button class="link-btn" onClick=${markAllRead}>Mark all read</button>`} />
    <div class="page">
      ${list.length === 0
        ? html`<${Empty} icon="bell" title="No new notifications." />`
        : html`<div class="notif-list">
          ${list.map((n) => {
            const [icon, tone] = notifLook(n);
            return html`<button class=${`notif ${n.read ? '' : 'unread'}`} onClick=${() => open(n)}>
              <span class=${`ic tone-${tone}`}><${Icon} name=${icon} size=${20} /></span>
              <span class="notif-body">
                <span class="notif-top"><span class="notif-title">${n.title}</span>
                  <span class="notif-time">${n.date === now.date ? fmtTime(n.time) : `${fmtDate(n.date, 'short')}, ${fmtTime(n.time)}`}</span>
                  ${!n.read && html`<span class="unread-dot" aria-label="Unread"></span>`}</span>
                <span class="notif-text">${shortNotification(n)}</span>
              </span>
            </button>`;
          })}
        </div>`}
    </div>
  </div>`;
}

// The meeting on the web, when the browser blocked the new tab. Google Meet refuses to show inside another page,
// so it is opened in its own tab from here.
export function MeetingView({ id }) {
  const { db } = useStore();
  const s = db.sessions.find((x) => x.id === id);
  const back = `/appointment/${id}`;
  if (!s || !joinLink(s)) return html`<div><${TopBar} title="Session" /><div class="page"><${Empty} title="Meeting link not found." body=${s?.calUid ? 'The meeting link is in the booking confirmation email.' : undefined} /></div></div>`;
  return html`<div>
    <${TopBar} title=${s.title} />
    <div class="page">
      <${Empty} icon="video" title="Your session opens in Google Meet" body="Google Meet opens in a new browser tab. Come back to this tab when the session ends.">
        <a class="btn primary" href=${joinLink(s)} target="_blank" rel="noopener noreferrer">Open Google Meet</a>
        <button class="btn secondary" onClick=${() => navigate(back)}>Back to the session</button>
      <//>
    </div>
  </div>`;
}

export function AppointmentDetail({ id }) {
  const { db, now, apiBase } = useStore();
  const [showAll, setShowAll] = useState(false);
  // Message the expert: their chat (/chat/:id), answered on the experts dashboard. Shown once the server says this
  // family may chat with them (a session with them that is not cancelled), with the unread count.
  const [chat, setChat] = useState(null);
  const chatWith = db.sessions.find((x) => x.id === id)?.proId;
  useEffect(() => {
    setChat(null);
    if (apiBase != null && chatWith) chatContact(apiBase, { customer: db.customer.id, nurse: chatWith }).then(setChat, () => {});
  }, [chatWith]);
  const [allRows, setAllRows] = useState(false);
  const schedRef = useRef(null);
  // Opening the schedule scrolls the page up to it.
  useEffect(() => { if (showAll) schedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [showAll]);
  const s = db.sessions.find((x) => x.id === id);
  if (!s) return html`<div><${TopBar} title="Appointment" /><div class="page"><${Empty} title="Appointment not found." /></div></div>`;
  const pro = getPerson(s.proId);
  const booking = db.bookings.find((b) => b.id === s.bookingId);
  const missed = s.makeupFor && db.sessions.find((x) => x.id === s.makeupFor);
  const payment = db.payments.find((p) => p.bookingId === booking?.id);
  const status = displayStatus(s, now);
  const service = getService(s.serviceId);
  const online = s.mode === 'online' && status === 'confirmed';
  const canMove = canReschedule(s, now);
  const left = reschedulesLeft(s); // at most 2 reschedules per session; then the button is gone
  const cutoff = fmtTime(fromMin(Math.max(0, toMin(s.start) - RESCHEDULE_CUTOFF_MIN)));
  // View schedule: this booking's sessions with the same expert, shown here (not the whole care plan).
  const withPro = booking ? db.sessions.filter((x) => x.bookingId === booking.id && x.proId === s.proId && x.mode === 'online' && x.status !== 'cancelled')
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)) : [];
  return html`<div>
    <${TopBar} title="Appointment details" />
    <div class="page">
      <div class="card stack">
        <div class="row between"><span class="strong">${s.title}</span><${StatusChip} status=${status} /></div>
        <div class="row">
          <${Avatar} person=${pro} size=${56} />
          <div class="grow">
            <div class="strong">${pro.name}</div>
            <div class="muted small">${pro.designation}</div>
          </div>
        </div>
        <dl class="kv">
          <dt>Date</dt><dd>${fmtDate(s.date, 'long')}</dd>
          <dt>Time</dt><dd>${fmtTimeRange(s.start, s.end)}</dd>
          <dt>Type</dt><dd>${s.mode === 'home' ? 'Home nursing visit' : 'Google Meet'}</dd>
          ${s.rescheduledFrom && html`<dt>Originally</dt><dd>${fmtDate(s.rescheduledFrom.date)} · ${fmtTime(s.rescheduledFrom.start)}</dd>`}
          ${s.of > 1 && html`<dt>Session</dt><dd>${s.makeupFor ? `Extra class for the one you missed${missed ? ` on ${fmtDate(missed.date, 'short')}` : ''}` : `${s.seq} of ${s.of}`}</dd>`}
          ${booking && html`<dt>Booking ID</dt><dd>${booking.id}</dd>`}
          ${booking && booking.type !== 'consult' && html`<dt>Package</dt><dd>${booking.optionLabel}</dd>`}
        </dl>
        ${service?.note && html`<div class="alert info small">${service.note}</div>`}
        ${online && html`<div class=${left > 0 ? 'btn-pair' : ''}>
          <${JoinButton} session=${s} note=${false} />
          ${left > 0 && html`<button class="btn secondary" disabled=${!canMove} onClick=${() => navigate(`/appointment/${s.id}/reschedule`)}><${Icon} name="calendar" /> Reschedule</button>`}
        </div>
        <p class="tiny muted">${left === 0 ? rescheduleClosedText(s) : canMove
          ? `You can reschedule until ${cutoff}${s.date === now.date ? ' today' : ` on ${fmtDate(s.date, 'short')}`} (1 hour before the session)${left === 1 ? ', one more time only' : ''}.`
          : 'Rescheduling closes 1 hour before the session starts.'} ${'The meeting link is only shown to you and your assigned professional.'}</p>`}
        ${status === 'cancelled' && html`<div class="alert bad small">This appointment was cancelled${payment?.status === 'refunded' ? ' and refunded (demo)' : ''}.</div>`}
        ${chat && s.mode === 'online' && html`<button class="btn secondary block" onClick=${() => navigate(`/chat/${encodeURIComponent(s.proId)}`)}
          aria-label=${`Message ${pro.name}${chat.unread ? `, ${chat.unread} unread` : ''}`}>
          <${Icon} name="message-circle" /> Message ${pro.name}${chat.unread > 0 && html` <span class="vd-badge static">${chat.unread > 99 ? '99+' : chat.unread}</span>`}</button>`}
      </div>
      ${booking && booking.sessionsTotal > 1 && html`<button class="btn secondary block" aria-expanded=${showAll} onClick=${() => setShowAll(!showAll)}>${showAll ? 'Hide schedule' : 'View schedule'}</button>`}
      ${showAll && html`<section class="stack-sm pro-schedule" ref=${schedRef}>
        <h2 class="section-title">Your sessions with ${pro.name}</h2>
        <div class="list">${(allRows ? withPro : withPro.slice(0, 6)).map((x) => html`<button class=${`list-row ${x.id === s.id ? 'current' : ''}`} disabled=${x.id === s.id} onClick=${() => navigate(`/appointment/${x.id}`)}>
          <span class="grow">
            <span class="strong">${fmtDate(x.date, 'long')}</span><br/>
            <span class="small muted">${x.title} · ${fmtTimeRange(x.start, x.end)}${x.id === s.id ? ' · this session' : ''}</span>
          </span>
          <${StatusChip} status=${displayStatus(x, now)} />
        </button>`)}</div>
        ${withPro.length > 6 && html`<button class="link-btn view-all" onClick=${() => setAllRows(!allRows)}>${allRows ? 'Show less' : `View all (${withPro.length})`}</button>`}
      </section>`}
    </div>
  </div>`;
}
