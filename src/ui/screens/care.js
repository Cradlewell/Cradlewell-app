import { html, navigate, replace, Icon } from '../core.js';
import { useStore } from '../../store.js';
import { TopBar, Empty, StatusChip, ProLine, Avatar, DateStrip } from '../components.js';
import { getPerson, getNursingPackage, bookingTitle, expertIncludes, expertsForService } from '../../lib/catalog.js';
import { useState } from '../core.js';
import { fmtDate, fmtTimeRange, fmtRange, dow } from '../../lib/dates.js';
import { AppointmentList } from './bookings.js';
import { visitPhase } from './visit.js';
import { displayStatus, careSummary, pendingReplacement, includedItems, bookedBySelf, itemName, nextSwapSession, waitingOn, yogaSwapState, yogaToPlan, yogaDates, yogaTeacher, isYogaDay, YOGA_CLASS } from '../../lib/bookings.js';

// Care plan page (opened from My Bookings, Home and notifications). The old My Care tab is gone:
// nursing packages and appointments are in My Bookings.
export function PlanDetail({ id }) {
  const { db, now } = useStore();
  const booking = db.bookings.find((b) => b.id === id);
  if (!booking) return html`<div><${TopBar} title="Care plan" back="/bookings" /><div class="page"><${Empty} title="Plan not found." /></div></div>`;
  const pro = getPerson(booking.proId);
  const sessions = db.sessions.filter((s) => s.bookingId === id).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  if (booking.type === 'nursing') return html`<${NursingPlanDetail} db=${db} plan=${booking} now=${now} />`;
  return html`<div>
    <${TopBar} title="Schedule" back="/bookings" />
    <div class="page">
      <div class="card stack">
        <div class="strong">${bookingTitle(booking)}</div>
        <${ProLine} person=${pro} sub=${pro.designation} />
        <dl class="kv">
          <dt>Booking ID</dt><dd>${booking.id}</dd>
          <dt>Option</dt><dd>${booking.optionLabel}</dd>
          ${booking.validUntil && html`<dt>Valid until</dt><dd>${fmtDate(booking.validUntil, 'full')}</dd>`}
        </dl>
      </div>
      <div class="section-title">Sessions</div>
      <div class="list">
        ${sessions.map((s) => html`<button class="list-row" onClick=${() => navigate(`/appointment/${s.id}`)}>
          <span class="grow">
            <span class="strong">${fmtDate(s.date)}</span><br/>
            <span class="small muted">Session ${s.seq} · ${fmtTimeRange(s.start, s.end)}</span>
          </span>
          <${StatusChip} status=${displayStatus(s, now)} />
        </button>`)}
      </div>
    </div>
  </div>`;
}

// The plan and its extensions, and every home visit in them.
function planGroup(db, plan) {
  const rootId = plan.extendsBookingId ?? plan.id;
  const root = db.bookings.find((b) => b.id === rootId) ?? plan;
  const ids = db.bookings.filter((b) => (b.id === rootId || b.extendsBookingId === rootId) && b.status !== 'cancelled').map((b) => b.id);
  const visits = db.sessions.filter((s) => s.mode === 'home' && ids.includes(s.bookingId)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return { rootId, root, ids, visits };
}

// Care details for a nursing plan: the package, nurse, dates, shift and address; the schedule; then Manage care.
function NursingPlanDetail({ db, plan, now }) {
  const { rootId, root, visits } = planGroup(db, plan);
  const s = careSummary(db, root, now);
  const pkg = getNursingPackage(root.packageId);
  const nurse = getPerson(s.current.proId);
  const status = !s.remaining ? ['grey', 'Completed'] : s.started ? ['ok', 'In progress'] : ['ok', 'Confirmed'];
  const night = s.current.shiftEnd <= s.current.shiftStart;
  const experts = expertIncludes(pkg);
  return html`<div>
    <${TopBar} title="Care details" back="/bookings" />
    <div class="page">
      <section class="care-panel plan-head">
        <div class="row between"><span class="cp-eyebrow">Your care package</span><span class=${`cp-status ${status[0]}`}>${status[1]}</span></div>
        <h2 class="cp-title">${pkg?.name ?? bookingTitle(root)}${s.extended ? ' + extension' : ''}</h2>
        <div class="plan-rule"></div>
        <div class="plan-line plan-nurse">
          <${Avatar} person=${nurse} size=${40} />
          <span><span class="strong">${nurse.name}</span><span class="small muted">Assigned nurse</span></span>
        </div>
        <div class="plan-line"><${Icon} name="calendar" size=${20} /><span>${fmtRange(s.start, s.start)} – ${fmtRange(s.end, s.end)}</span></div>
        <div class="plan-line"><${Icon} name=${night ? 'moon' : 'clock'} size=${20} /><span>${fmtTimeRange(s.current.shiftStart, s.current.shiftEnd)}</span></div>
        <div class="plan-line"><${Icon} name="map-pin" size=${20} /><span><span>Home</span><span class="small muted">${root.address.line1}, ${root.address.area}</span></span></div>
        ${root.yogaSwap?.rescueNights > 0 && html`<${RescueLine} db=${db} root=${root} />`}
      </section>
      <section class="stack-sm">
        <div class="section-title">Your schedule</div>
        <div class="list">
          <button class="list-row" onClick=${() => navigate(`/care/plan/${rootId}/schedule`)}>
            <span class="ic"><${Icon} name="calendar" size=${18} /></span>
            <span class="grow"><span class="strong">Nursing schedule</span><br/><span class="small muted">View your ${visits.length} nurse visit${visits.length === 1 ? '' : 's'}</span></span>
            <${Icon} name="chevron-right" size=${18} />
          </button>
          ${experts.length > 0 && html`<button class="list-row" onClick=${() => navigate(`/care/plan/${rootId}/experts`)}>
            <span class="ic"><${Icon} name="video" size=${18} /></span>
            <span class="grow"><span class="strong">Expert sessions</span><br/><span class="small muted">View included consultations</span></span>
            <${Icon} name="chevron-right" size=${18} />
          </button>`}
        </div>
      </section>
      <${PlanActions} db=${db} plan=${root} now=${now} />
    </div>
  </div>`;
}

// Care details > Nursing schedule: a month calendar with the visit days, and the chosen day's visit below.
export function PlanSchedule({ id }) {
  const { db, now } = useStore();
  const plan = db.bookings.find((b) => b.id === id);
  if (!plan) return html`<div><${TopBar} title="Nursing schedule" back="/bookings" /><div class="page"><${Empty} title="Plan not found." /></div></div>`;
  const { root, visits } = planGroup(db, plan);
  const s = careSummary(db, root, now);
  const first = visits.find((v) => ['upcoming', 'live'].includes(visitPhase(v, now))) ?? visits[0];
  // Completed = the nurse confirmed both the check-in and the check-out PIN. Without the server there is no such
  // record (visitsDone is null), so a visit counts as completed once its time is over, as before.
  const confirmed = db.visitsDone && new Set(db.visitsDone.map((x) => `${x.bookingId}|${x.date}`));
  const completed = (v) => (confirmed ? confirmed.has(`${v.bookingId}|${v.date}`) : visitPhase(v, now) === 'done');
  return html`<div>
    <${TopBar} title="Nursing schedule" back=${`/care/plan/${id}`} />
    <div class="page"><${VisitCalendar} visits=${visits} completed=${completed} plan=${{ start: s.start, end: s.end }} now=${now} initial=${first?.date ?? s.start} /></div>
  </div>`;
}

const WD = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
function VisitCalendar({ visits, completed, plan, now, initial }) {
  const [sel, setSel] = useState(initial);
  const [ym, setYm] = useState(initial.slice(0, 7));
  const [y, m] = ym.split('-').map(Number);
  const shift = (k) => { const d = new Date(Date.UTC(y, m - 1 + k, 1)); setYm(d.toISOString().slice(0, 7)); };
  const firstDay = `${ym}-01`;
  const lead = (dow(firstDay) + 6) % 7; // Monday first
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)];
  const byDate = (d) => visits.find((v) => v.date === d && v.status !== 'cancelled');
  const visit = byDate(sel);
  return html`<div class="stack">
    <section class="card visit-cal">
      <div class="row between">
        <span class="strong vc-month">${fmtDate(firstDay, 'monthYear')}</span>
        <span class="row" style="gap:4px">
          <button class="icon-btn" aria-label="Previous month" onClick=${() => shift(-1)}><${Icon} name="chevron-left" size=${20} /></button>
          <button class="icon-btn" aria-label="Next month" onClick=${() => shift(1)}><${Icon} name="chevron-right" size=${20} /></button>
        </span>
      </div>
      <div class="vc-grid">
        ${WD.map((d) => html`<span class="vc-wd">${d}</span>`)}
        ${cells.map((d) => { const v = byDate(d); const ok = v && completed(v); return !d ? html`<span></span>` : html`<button class=${`vc-day ${v ? 'has' : ''} ${ok ? 'done' : ''} ${d === sel ? 'sel' : ''} ${d === now.date ? 'today' : ''}`}
          aria-label=${`${fmtDate(d, 'long')}${ok ? ': nurse visit completed' : v ? ': nurse visit' : ''}`} aria-pressed=${d === sel} onClick=${() => setSel(d)}>
          ${Number(d.slice(8))}${v && html`<i></i>`}</button>`; })}
      </div>
      <div class="vc-legend"><span><i></i>Scheduled nurse visit</span><span class="done"><i></i>Completed</span></div>
    </section>
    <h2 class="section-title">${fmtDate(sel, 'long')}</h2>
    ${visit ? html`<${VisitDayCard} visit=${visit} done=${completed(visit)} index=${visits.filter((v) => v.status !== 'cancelled').indexOf(visit) + 1} total=${visits.filter((v) => v.status !== 'cancelled').length} now=${now} />`
      : html`<div class="card vd-card">
          <div class="strong">No nurse visit</div>
          <div class="small muted">${sel >= plan.start && sel <= plan.end && dow(sel) === 0 ? 'Scheduled weekly off' : 'No visit is scheduled on this day.'}</div>
        </div>`}
  </div>`;
}

// One day's visit: status (confirmed, in progress, completed, or a nurse change), nurse and time.
// Completed only when the nurse confirmed both PINs (done); a past visit without both shows "Not confirmed".
function VisitDayCard({ visit, done, index, total, now }) {
  const nurse = getPerson(visit.proId);
  const phase = visitPhase(visit, now);
  const usual = visit.coverFor && getPerson(visit.coverFor);
  const status = done ? ['ok', 'Completed', 'circle-check'] : phase === 'done' ? ['grey', 'Not confirmed'] : phase === 'live' ? ['ok', 'In progress']
    : usual ? ['warn', 'Nurse change'] : ['ok', 'Confirmed'];
  return html`<div class="card vd-card">
    <div class="row between">
      <span class=${`vd-status ${status[0]} ${status[2] ? 'ic' : ''}`}>${status[2] && html`<${Icon} name=${status[2]} size=${14} />`}${status[1]}</span>
      <span class="small muted">Visit ${index} of ${total}</span>
    </div>
    <div class="vd-nurse">
      <${Avatar} person=${nurse} size=${44} />
      <span class="strong">${nurse.name}</span>
    </div>
    <div class="plan-line"><${Icon} name=${visit.end <= visit.start ? 'moon' : 'clock'} size=${18} /><span>${fmtTimeRange(visit.start, visit.end)}</span></div>
    ${usual && html`<div class="small muted">Covering for ${usual.name}</div>`}
  </div>`;
}

// Care details > Expert sessions: the online sessions of a nurse + expert package, upcoming and completed (5 each, then View all).
export function PlanExperts({ id }) {
  const { db, now } = useStore();
  const plan = db.bookings.find((b) => b.id === id);
  if (!plan) return html`<div><${TopBar} title="Expert sessions" back="/bookings" /><div class="page"><${Empty} title="Plan not found." /></div></div>`;
  const { ids, root } = planGroup(db, plan);
  const mine = db.sessions.filter((s) => s.mode === 'online' && ids.includes(s.bookingId) && s.status !== 'cancelled')
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const upcoming = mine.filter((s) => displayStatus(s, now) === 'confirmed');
  const completed = mine.filter((s) => displayStatus(s, now) === 'completed').reverse();
  // Included sessions the care team has not scheduled yet, with the expert who usually gives them.
  const toSchedule = includedItems(root).filter(bookedBySelf)
    .map((i) => ({ ...i, left: i.sessions - mine.filter((s) => s.serviceId === i.serviceId).length, expert: i.serviceId ? expertsForService(i.serviceId)[0] : null, waiting: waitingOn(db, root, i.serviceId, now) }))
    .filter((i) => i.left > 0);
  const yoga = yogaSwapState(db, root, now);
  return html`<div>
    <${TopBar} title="Expert sessions" back=${`/care/plan/${id}`} />
    <div class="page">
      <p class="sub">Individual online sessions included with your care package. Choose a date and time for each one; you can reschedule later.</p>
      ${upcoming.length > 0 && html`<${AppointmentList} title="Upcoming" items=${upcoming} tab="upcoming" first=${5} />`}
      ${completed.length > 0 && html`<${AppointmentList} title="Completed" items=${completed} tab="completed" first=${5} />`}
      ${toSchedule.length > 0 && html`<section class="stack-sm">
        <h2 class="section-title">To schedule</h2>
        <div class="card-grid">${toSchedule.map((i) => html`<button class="card visit" disabled=${!!i.waiting} onClick=${() => navigate(`/schedule/${root.id}/${i.serviceId}`)}>
          <${Avatar} person=${i.expert} name="Cradlewell expert" size=${56} />
          <span class="grow stack-sm" style="gap:2px">
            <span class="strong">${itemName(i)}</span>
            <span class="small muted">${i.expert ? `${i.expert.name} · ${i.expert.designation}` : 'Cradlewell expert'}</span>
            <span class="small muted">${i.left} session${i.left === 1 ? '' : 's'} left · ${i.waiting ? 'one at a time' : 'choose a date and time'}</span>
            ${i.waiting ? html`<span class="chip grey" style="align-self:flex-start;margin-top:4px">Book after your session on ${fmtDate(i.waiting.date, 'short')}</span>`
              : html`<span class="chip lav" style="align-self:flex-start;margin-top:4px">Schedule now</span>`}
          </span>
          ${!i.waiting && html`<${Icon} name="chevron-right" size=${18} />`}
        </button>`)}</div>
      </section>`}
      ${yoga.classes > 0 && html`<${YogaCard} root=${root} yoga=${yoga} />`}
      ${!mine.length && !toSchedule.length && !yoga.classes && html`<${Empty} title="No expert sessions yet." />`}
    </div>
  </div>`;
}

// Rescue nights swapped for yoga: the extra days added after care ends, or a note that the care team will plan them.
function RescueLine({ db, root }) {
  const added = db.bookings.find((b) => b.id === root.yogaSwap.rescueBookingId && b.status !== 'cancelled');
  const what = added?.shiftType === 'day' ? 'rescue days' : 'rescue nights';
  return html`<div class="plan-line rescue-line"><${Icon} name="moon-star" size=${20} /><span>
    <span>${added ? `${added.dates.length} ${what} added` : `${root.yogaSwap.rescueNights} rescue nights`}</span>
    <span class="small muted">${added ? `${fmtRange(added.start, added.end)} · swapped for your yoga classes` : 'Swapped for your yoga classes. Our care team will call you to plan them.'}</span>
  </span></div>`;
}

// The package's group yoga classes: the family picks a time (or swaps them once for another option).
function YogaCard({ root, yoga }) {
  const { db, now } = useStore();
  const teacher = yogaTeacher();
  const plan = yogaToPlan(db, now).find((i) => i.booking.id === root.id);
  return html`<section class="stack-sm">
    <h2 class="section-title">Yoga classes</h2>
    <div class="card stack-sm yoga-card">
      <div class="row" style="gap:12px">
        <${Avatar} person=${teacher} name="Yoga instructor" size=${48} />
        <span class="grow stack-sm" style="gap:2px">
          <span class="strong">${yoga.swapped ? `Swapped for ${yoga.swapped.label}` : `${yoga.classes} postnatal yoga classes`}</span>
          <span class="small muted">${yoga.swapped ? swapNext(yoga.swapped, db.bookings.find((b) => b.id === root.yogaSwap?.rescueBookingId), !!nextSwapSession(db, root, now)) : plan ? `Group classes with ${teacher?.name ?? 'our yoga instructor'}, ${YOGA_CLASS.label}. ${plan.left < plan.sessions ? `${plan.left} of ${plan.sessions} left to schedule.` : 'Choose your first class; the next classes follow.'}`
            : `All ${yoga.classes} classes are scheduled with ${teacher?.name ?? 'our yoga instructor'}. See them above.`}</span>
        </span>
      </div>
      ${plan && html`<button class="btn primary block" onClick=${() => navigate(`/yoga/${root.id}/schedule`)}><${Icon} name="calendar" size=${18} /> Choose first class</button>`}
      ${yoga.canSwap && html`<div class="plan-rule"></div>
        <p class="small" style="margin:0">Prefer something else? Swap all ${yoga.classes} classes for ${yoga.options.map((o) => o.label).join(', or ')}.</p>
        <button class="btn outline block" onClick=${() => navigate(`/care/plan/${root.id}/yoga-swap`)}><${Icon} name="repeat" size=${18} /> Swap yoga classes</button>`}
    </div>
  </section>`;
}

// What happens after a swap: rescue nights and private yoga are arranged by the care team; other sessions the family schedules.
function swapNext(opt, added, pending) {
  if (added) return `${added.dates.length} ${added.shiftType === 'night' ? 'nights' : 'days'} with your nurse added after your care: ${fmtRange(added.start, added.end)}.`;
  if (opt.rescueNights) return 'Our care team will call you to plan your rescue nights.';
  const add = opt.add ?? [];
  if (add.length) return pending ? 'Choose a date and time above, under To schedule.' : 'See your sessions above. Each next session opens after the one before it.';
  return 'Our care team will call you to arrange it.';
}

// Home / My Bookings > Yoga classes: keep the yoga classes (choose a time) or swap them.
export function YogaChoice({ id }) {
  const { db, now } = useStore();
  const plan = yogaToPlan(db, now).find((i) => i.booking.id === id);
  const booking = db.bookings.find((b) => b.id === id);
  const yoga = booking ? yogaSwapState(db, booking, now) : null;
  const teacher = yogaTeacher();
  const top = html`<${TopBar} title="Yoga classes" back="/home" />`;
  if (!plan) return html`<div>${top}<div class="page"><${Empty} title="Your yoga classes are all planned." /></div></div>`;
  const card = (icon, title, sub, to, label) => html`<button class="card selectable row yoga-pick" aria-label=${label} onClick=${() => navigate(to)}>
    <span class="ic"><${Icon} name=${icon} size=${22} /></span>
    <span class="grow"><span class="strong">${title}</span><br/><span class="small muted">${sub}</span></span>
    <${Icon} name="chevron-right" size=${18} />
  </button>`;
  return html`<div>
    ${top}
    <div class="page">
      <div class="card"><${ProLine} person=${teacher} sub=${`${plan.sessions} group yoga classes · ${bookingTitle(booking)}`} /></div>
      <p class="sub">Would you like to keep your yoga classes, or swap them for something else?</p>
      ${card('flower-2', 'Keep my yoga classes', `Classes are on ${YOGA_CLASS.label}. Choose your first class; the next ${plan.left - 1} follow on the next class days.`, `/yoga/${id}/schedule`, 'Keep my yoga classes')}
      ${yoga.canSwap && card('repeat', 'Swap yoga classes', `Instead of all ${yoga.classes} classes: ${yoga.options.map((o) => o.label).join(', or ')}.`, `/care/plan/${id}/yoga-swap`, 'Swap yoga classes')}
    </div>
  </div>`;
}

// Choose the first yoga class (a Tuesday or Friday); the rest follow on the next class days at the fixed time,
// skipping any day that clashes with the family's other sessions.
export function YogaSchedule({ id }) {
  const { db, now, scheduleYoga } = useStore();
  const plan = yogaToPlan(db, now).find((i) => i.booking.id === id);
  const teacher = yogaTeacher();
  const [date, setDate] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const top = html`<${TopBar} title="Choose first class" back=${`/yoga/${id}`} />`;
  if (!plan || !teacher) return html`<div>${top}<div class="page"><${Empty} title="Your yoga classes are all planned." /></div></div>`;
  const statusOf = (d) => (d < now.date ? 'past' : !isYogaDay(d) ? 'off' : yogaDates(db, d, plan.left, now).error ? 'full' : 'available');
  const picked = date ? yogaDates(db, date, plan.left, now) : null;
  const confirm = async () => {
    setBusy(true);
    const out = await scheduleYoga({ bookingId: id, date });
    setBusy(false);
    if (out.error) { setError(out.error); return; }
    replace(`/scheduled/${out.sessions[0].id}`);
  };
  return html`<div>
    ${top}
    <div class="page">
      <div class="card"><${ProLine} person=${teacher} sub=${`${plan.left} group yoga classes · online`} /></div>
      <div class="alert info small"><${Icon} name="calendar-clock" size=${18} /><span>Classes are held on ${YOGA_CLASS.label}.</span></div>
      <div class="section-title">Choose your first class</div>
      <${DateStrip} start=${now.date} days=${21} selected=${date} onSelect=${(d) => { setDate(d); setError(null); }} statusOf=${statusOf} />
      ${!date && html`<p class="muted small">Pick a Tuesday or Friday. The next classes follow on the next class days.</p>`}
      ${picked && !picked.error && html`<div class="card stack-sm yoga-plan">
        <div class="strong">Your ${picked.dates.length} classes · ${fmtTimeRange(YOGA_CLASS.start, YOGA_CLASS.end)}</div>
        <ul class="yoga-dates">${picked.dates.map((d, i) => html`<li><span class="muted small">Class ${i + 1}</span><span>${fmtDate(d, 'short')} · ${fmtDate(d, 'long').split(',')[0]}</span></li>`)}</ul>
        <p class="tiny muted" style="margin:0">Class days that clash with your other sessions are skipped.</p>
      </div>`}
      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}
      <div class="sticky-cta"><button class="btn primary block" disabled=${!picked || !!picked.error || busy} onClick=${confirm}>${picked && !picked.error ? `Confirm ${picked.dates.length} classes` : 'Confirm classes'}</button></div>
    </div>
  </div>`;
}

const SWAP_ICON = { 'rescue-nights': 'moon-star', breastfeeding: 'milk', 'private-yoga': 'flower-2', 'private-yoga-bf': 'flower-2', 'mental-health': 'brain' };

// Care details > Expert sessions > Swap yoga classes: choose one option instead of all the yoga classes.
export function YogaSwap({ id }) {
  const { db, now, swapYoga, toast } = useStore();
  const plan = db.bookings.find((b) => b.id === id);
  const root = plan && planGroup(db, plan).root;
  const yoga = root ? yogaSwapState(db, root, now) : null;
  const [pick, setPick] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const top = html`<${TopBar} title="Swap yoga classes" back=${`/care/plan/${id}/experts`} />`;
  if (!root || !yoga.canSwap) return html`<div>${top}<div class="page"><${Empty} title=${yoga?.reason ?? 'Plan not found.'} /></div></div>`;
  const confirm = async () => {
    setBusy(true);
    const out = await swapYoga(root.id, pick);
    setBusy(false);
    if (out.error) { setError(out.error); return; }
    toast(`Yoga classes swapped for ${out.option.label}.`);
    // Sessions the family now books itself (private yoga, breastfeeding ...): ask the date and time of each, one by one.
    const next = nextSwapSession(out.db, out.db.bookings.find((b) => b.id === root.id), now);
    replace(next ? `/schedule/${root.id}/${next}/-` : `/care/plan/${root.id}/experts`);
  };
  return html`<div>
    ${top}
    <div class="page">
      <p class="sub">Your package has ${yoga.classes} group yoga classes. You can swap all of them for one of these.</p>
      <div class="stack-sm" role="radiogroup" aria-label="Swap yoga classes for">
        ${yoga.options.map((o) => html`<button class=${`opt swap-opt ${pick === o.id ? 'selected' : ''}`} role="radio" aria-checked=${pick === o.id} onClick=${() => { setPick(o.id); setError(null); }}>
          <span class="radio"></span>
          <span class="ic"><${Icon} name=${SWAP_ICON[o.id] ?? 'repeat'} size=${20} /></span>
          <span class="grow"><span class="strong">${o.label}</span><br/><span class="small muted">${o.about ?? ''}</span></span>
        </button>`)}
      </div>
      <div class="alert info small"><${Icon} name="info" size=${18} /><span>You can swap once, before your first yoga class. It cannot be undone.</span></div>
      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}
      <div class="sticky-cta"><button class="btn primary block" disabled=${!pick || busy} onClick=${confirm}>Swap yoga classes</button></div>
    </div>
  </div>`;
}

// Invoice, Extend care and Replace nurse for a nursing plan.
function PlanActions({ db, plan, now }) {
  const rootId = plan.extendsBookingId ?? plan.id;
  const root = db.bookings.find((b) => b.id === rootId) ?? plan;
  const ids = db.bookings.filter((b) => b.id === rootId || b.extendsBookingId === rootId).map((b) => b.id);
  const payments = db.payments.filter((p) => ids.includes(p.bookingId) && p.status === 'paid');
  const active = careSummary(db, root, now).remaining > 0;
  const pending = pendingReplacement(db, rootId);
  const row = (icon, title, sub, onClick, disabled) => html`<button class="list-row" disabled=${disabled} onClick=${onClick}>
    <span class="ic"><${Icon} name=${icon} size=${18} /></span>
    <span class="grow"><span class="strong">${title}</span><br/><span class="small muted">${sub}</span></span>
    ${!disabled && html`<${Icon} name="chevron-right" size=${18} />`}
  </button>`;
  return html`<section class="stack-sm plan-actions">
    <div class="section-title">Manage care</div>
    <div class="list">
      ${payments.map((p) => row('file-text', payments.length > 1 ? `Invoice ${p.invoiceNo}` : 'Invoice', `${fmtDate(p.date, 'full')} · ₹${p.amount.toLocaleString('en-IN')}`, () => navigate(`/receipt/${p.id}`)))}
      ${active && row('calendar-plus', 'Extend care', 'Add more days with the same nurse', () => navigate(`/bookings/extend/${rootId}`))}
      ${active && row('heart-handshake', pending ? 'Replacement requested' : 'Replace nurse', pending ? 'Our care team will contact you shortly.' : 'Ask for a different nurse. Handled discreetly.', () => navigate(`/bookings/replace/${rootId}`), !!pending)}
    </div>
  </section>`;
}
