import { html, navigate, replace, Icon, Verified } from '../core.js';
import { useStore } from '../../store.js';
import { TopBar, Empty, StatusChip, ProLine, Avatar, DateStrip } from '../components.js';
import { getPerson, getService, getNursingPackage, bookingTitle, expertIncludes, expertsForService, classAt, classTimes, calTimedClass, sessionMinutes } from '../../lib/catalog.js';
import { useState } from '../core.js';
import { fmtDate, fmtTime, fmtTimeRange, fmtRange, fmtDateRuns, dow } from '../../lib/dates.js';
import { SUPPORT } from '../../config.js';
import { useCalSlots } from '../cal.js';
import { AppointmentList } from './bookings.js';
import { visitPhase } from './visit.js';
import { backupFor } from '../../lib/cover.js';
import { displayStatus, careSummary, pendingReplacement, includedItems, bookedBySelf, itemName, nextSwapSession, waitingOn, yogaSwapState, classesToPlan, yogaDates, yogaTeacher, isYogaDay, yogaClass, calClassStarts, selfBookState, freeNurses } from '../../lib/bookings.js';

// Care plan page (opened from My Bookings, Home and notifications). The old My Care tab is gone:
// nursing packages and appointments are in My Bookings.
export function PlanDetail({ id }) {
  const { db, now } = useStore();
  const booking = db.bookings.find((b) => b.id === id);
  if (!booking) return html`<div><${TopBar} title="Care plan" /><div class="page"><${Empty} title="Plan not found." /></div></div>`;
  const pro = getPerson(booking.proId);
  const sessions = db.sessions.filter((s) => s.bookingId === id).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  if (booking.type === 'nursing') return html`<${NursingPlanDetail} db=${db} plan=${booking} now=${now} />`;
  return html`<div>
    <${TopBar} title="Schedule" />
    <div class="page">
      <div class="card stack">
        <div class="strong">${bookingTitle(booking)}</div>
        <${ProLine} person=${pro} sub=${pro.designation} />
        <dl class="kv">
          <dt>Booking ID</dt><dd>${booking.id}</dd>
          <dt>${booking.type === 'consult' ? 'Option' : 'Package'}</dt><dd>${booking.optionLabel}</dd>
          ${booking.validUntil && html`<dt>Valid until</dt><dd>${fmtDate(booking.validUntil, 'full')}</dd>`}
        </dl>
      </div>
      <div class="section-title">Sessions</div>
      <div class="list">
        ${sessions.map((s) => html`<button class="list-row" onClick=${() => navigate(`/appointment/${s.id}`)}>
          <span class="grow">
            <span class="strong">${fmtDate(s.date)}</span><br/>
            <span class="small muted">${s.makeupFor ? 'Extra class' : `Session ${s.seq}`} · ${fmtTimeRange(s.start, s.end)}</span>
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
    <${TopBar} title="Care details" />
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
        ${root.yogaSwap?.rescueBookingId !== undefined && root.yogaSwap.rescueNights > 0 && html`<${OldRescueLine} db=${db} root=${root} />`}
        ${root.yogaSwap?.extraBookingId && html`<${ExtraLine} db=${db} root=${root} />`}
        <${SelfShiftLine} db=${db} root=${root} now=${now} kind="rescue" />
        <${SelfShiftLine} db=${db} root=${root} now=${now} kind="extra" />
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
  if (!plan) return html`<div><${TopBar} title="Nursing schedule" /><div class="page"><${Empty} title="Plan not found." /></div></div>`;
  const { root, visits } = planGroup(db, plan);
  const s = careSummary(db, root, now);
  const first = visits.find((v) => ['upcoming', 'live'].includes(visitPhase(v, now))) ?? visits[0];
  return html`<div>
    <${TopBar} title="Nursing schedule" />
    <div class="page"><${VisitCalendar} db=${db} visits=${visits} plan=${{ start: s.start, end: s.end }} now=${now} initial=${first?.date ?? s.start} /></div>
  </div>`;
}

const WD = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
function VisitCalendar({ db, visits, plan, now, initial }) {
  const [sel, setSel] = useState(initial);
  const [ym, setYm] = useState(initial.slice(0, 7));
  const [y, m] = ym.split('-').map(Number);
  const shift = (k) => { const d = new Date(Date.UTC(y, m - 1 + k, 1)); setYm(d.toISOString().slice(0, 7)); };
  const firstDay = `${ym}-01`;
  const lead = (dow(firstDay) + 6) % 7; // Monday first
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)];
  const byDate = (d) => visits.find((v) => v.date === d && v.status !== 'cancelled');
  // Done: both PINs entered (the nurse checked in and checked out).
  const done = (d) => { const v = byDate(d); return !!v && !!(db.visitPins ?? []).find((x) => x.bookingId === v.bookingId && x.date === d)?.checkedOutAt; };
  const anyDone = visits.some((v) => done(v.date));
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
        ${cells.map((d) => !d ? html`<span></span>` : html`<button class=${`vc-day ${byDate(d) ? 'has' : ''} ${done(d) ? 'done' : ''} ${d === sel ? 'sel' : ''} ${d === now.date ? 'today' : ''}`}
          aria-label=${`${fmtDate(d, 'long')}${done(d) ? ': visit completed' : byDate(d) ? ': nurse visit' : ''}`} aria-pressed=${d === sel} onClick=${() => setSel(d)}>
          ${Number(d.slice(8))}${byDate(d) && html`<i></i>`}</button>`)}
      </div>
      <div class="vc-legend"><span><i></i>Scheduled nurse visit</span>${anyDone && html`<span><i class="done"></i>Completed visit</span>`}</div>
    </section>
    <h2 class="section-title">${fmtDate(sel, 'long')}</h2>
    ${visit ? html`<${VisitDayCard} db=${db} visit=${visit} index=${visits.filter((v) => v.status !== 'cancelled').indexOf(visit) + 1} total=${visits.filter((v) => v.status !== 'cancelled').length} now=${now} />`
      : html`<div class="card vd-card">
          <div class="strong">No nurse visit</div>
          <div class="small muted">${sel >= plan.start && sel <= plan.end && dow(sel) === 0 ? 'Scheduled weekly off' : 'No visit is scheduled on this day.'}</div>
        </div>`}
  </div>`;
}

// One day's visit: status (confirmed, in progress, completed, or a nurse change), nurse and time.
function VisitDayCard({ db, visit, index, total, now }) {
  const nurse = getPerson(visit.proId);
  const phase = visitPhase(visit, now);
  const usual = backupFor(db, visit) && getPerson(visit.coverFor);
  const status = phase === 'done' ? ['ok', 'Completed', 'circle-check'] : phase === 'live' ? ['ok', 'In progress'] : usual ? ['warn', 'Nurse change'] : ['ok', 'Confirmed'];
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
  if (!plan) return html`<div><${TopBar} title="Expert sessions" /><div class="page"><${Empty} title="Plan not found." /></div></div>`;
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
  // The yoga card: with its swap when the swap is of the yoga classes; otherwise the classes alone.
  const yogaShown = yoga.isClass ? yoga
    : { classes: expertIncludes(getNursingPackage(root.packageId)).find((i) => i.serviceId === 'postnatal-yoga')?.sessions ?? 0, options: [], swapped: null, canSwap: false };
  return html`<div>
    <${TopBar} title="Expert sessions" />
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
      ${yogaShown.classes > 0 && html`<${YogaCard} root=${root} yoga=${yogaShown} />`}
      ${!yoga.isClass && (yoga.canSwap || yoga.swapped) && html`<${SwapCard} root=${root} swap=${yoga} />`}
      ${!mine.length && !toSchedule.length && !yogaShown.classes && !yoga.swapped && html`<${Empty} title="No expert sessions yet." />`}
    </div>
  </div>`;
}

// Rescue nights (included, or swapped for yoga) and the extra shift swapped for yoga: how many are left to book and the
// ones booked. The family chooses the dates and the nurse; a night-service family arranges rescue nights with the care team.
function SelfShiftLine({ db, root, now, kind }) {
  const st = selfBookState(db, root, now, kind);
  if (!st.total) return null;
  const who = (b) => getPerson(b.proId)?.name ?? 'Your nurse';
  const callTeam = kind === 'rescue' && st.left > 0 && st.night && !st.ended;
  return html`<div class="plan-line rescue-line"><${Icon} name=${kind === 'rescue' || st.shiftType === 'night' ? 'moon-star' : 'calendar-plus'} size=${20} /><span>
      <span>${st.total} ${st.word}${st.total === 1 ? '' : 's'}${st.left && !st.ended ? ` · ${st.left} left to book` : ''}</span>
      ${st.booked.map((b) => html`<span class="small muted" key=${b.id}>${fmtDateRuns(b.dates)} · ${who(b)}, ${fmtTimeRange(b.shiftStart, b.shiftEnd)}</span>`)}
      ${st.canBook && html`<span class="small muted">Use ${st.left === 1 ? 'it' : 'them'} any time, during or after your care.</span>`}
      ${callTeam && html`<span class="small muted">With night care, our care team plans these with you.</span>`}
    </span></div>
    ${st.canBook && html`<button class="btn primary block" onClick=${() => navigate(`/care/plan/${root.id}/${kind}`)}><${Icon} name=${kind === 'rescue' ? 'moon-star' : 'calendar-plus'} size=${18} /> ${kind === 'rescue' ? 'Choose rescue nights' : `Choose your ${st.word}`}</button>`}
    ${callTeam && html`<a class="btn outline block" href=${SUPPORT.url}><${Icon} name="headset" size=${18} /> Contact care team</a>`}`;
}

// The extra shift of swaps made before 15 Dec 2026: added right after care ends with the same nurse.
function ExtraLine({ db, root }) {
  const added = db.bookings.find((b) => b.id === root.yogaSwap.extraBookingId && b.status !== 'cancelled');
  if (!added) return null;
  return html`<div class="plan-line rescue-line"><${Icon} name="moon-star" size=${20} /><span>
    <span>${added.dates.length} extra ${added.shiftType === 'night' ? 'night' : 'day'}${added.dates.length === 1 ? '' : 's'} added</span>
    <span class="small muted">${fmtRange(added.start, added.end)} · swapped for your yoga classes</span>
  </span></div>`;
}

// Swaps made before 14 Dec 2026: the rescue nights were booked straight after care ended.
function OldRescueLine({ db, root }) {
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
  const plan = classesToPlan(db, now).find((i) => i.booking.id === root.id && i.serviceId === 'postnatal-yoga');
  return html`<section class="stack-sm">
    <h2 class="section-title">Yoga classes</h2>
    <div class="card stack-sm yoga-card">
      <div class="row" style="gap:12px">
        <${Avatar} person=${teacher} name="Yoga instructor" size=${48} />
        <span class="grow stack-sm" style="gap:2px">
          <span class="strong">${yoga.swapped ? `Swapped for ${yoga.swapped.label}` : `${yoga.classes} postnatal yoga classes`}</span>
          <span class="small muted">${yoga.swapped ? swapNext(yoga.swapped, db.bookings.find((b) => b.id === (root.yogaSwap?.extraBookingId ?? root.yogaSwap?.rescueBookingId)), !!nextSwapSession(db, root, now)) : plan ? `Group classes with ${teacher?.name ?? 'our yoga instructor'}, ${yogaClass('postnatal-yoga', plan.sessions)?.label}. ${plan.left < plan.sessions ? `${plan.left} of ${plan.sessions} left to schedule.` : 'Choose your first class; the next classes follow.'}`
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

// A package whose swap is of one-to-one sessions (e.g. its lactation sessions): offer it, or say what it became.
function SwapCard({ root, swap }) {
  const { db, now } = useStore();
  return html`<section class="stack-sm">
    <h2 class="section-title">Swap</h2>
    <div class="card stack-sm">
      ${swap.swapped ? html`<span class="strong">${swap.what[0].toUpperCase()}${swap.what.slice(1)} swapped for ${swap.swapped.label}</span>
        <span class="small muted">${swapNext(swap.swapped, null, !!nextSwapSession(db, root, now))}</span>`
      : html`<p class="small" style="margin:0">Prefer something else? Swap your ${swap.classes} ${swap.what} for ${swap.options.map((o) => o.label).join(', or ')}.</p>
        <button class="btn outline block" onClick=${() => navigate(`/care/plan/${root.id}/yoga-swap`)}><${Icon} name="repeat" size=${18} /> Swap ${swap.what}</button>`}
    </div>
  </section>`;
}

// What happens after a swap: rescue nights and private yoga are arranged by the care team; other sessions the family schedules.
function swapNext(opt, added, pending) {
  if (added) return `${added.dates.length} ${added.shiftType === 'night' ? 'nights' : 'days'} with your nurse added after your care: ${fmtRange(added.start, added.end)}.`;
  if (opt.extraShifts) return 'Choose the date and your nurse in Care details.';
  if (opt.rescueNights) return 'Book your rescue nights in Care details.';
  const add = opt.add ?? [];
  if (add.length) return pending ? 'Choose a date and time above, under To schedule.' : 'See your sessions above. Each next session opens after the one before it.';
  return 'Our care team will call you to arrange it.';
}

// Home / My Bookings > Yoga classes: keep the yoga classes (choose a time) or swap them.
export function YogaChoice({ id }) {
  const { db, now } = useStore();
  const plan = classesToPlan(db, now).find((i) => i.booking.id === id);
  const booking = db.bookings.find((b) => b.id === id);
  const yoga = booking ? yogaSwapState(db, booking, now) : null;
  const teacher = yogaTeacher(plan?.serviceId);
  const top = html`<${TopBar} title="Yoga classes" />`;
  if (!plan) return html`<div>${top}<div class="page"><${Empty} title="Your yoga classes are all planned." /></div></div>`;
  if (plan.serviceId !== 'postnatal-yoga') return html`<${YogaSchedule} id=${id} serviceId=${plan.serviceId} />`; // no swap: choose the first class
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
      ${card('flower-2', 'Keep my yoga classes', `Classes are on ${yogaClass('postnatal-yoga', plan.sessions)?.label}. Choose your first class; the next ${plan.left - 1} follow on the next class days.`, `/yoga/${id}/schedule`, 'Keep my yoga classes')}
      ${yoga.canSwap && yoga.isClass && card('repeat', 'Swap yoga classes', `Instead of all ${yoga.classes} classes: ${yoga.options.map((o) => o.label).join(', or ')}.`, `/care/plan/${id}/yoga-swap`, 'Swap yoga classes')}
    </div>
  </div>`;
}

// Choose the first class of a package's group class (postnatal yoga, prenatal yoga, Garbha Samskar); the rest follow on
// the next class days at the fixed time, skipping any day that clashes with the family's other sessions.
// serviceId: which class (from /class/:id/:serviceId); /yoga/:id/schedule is postnatal yoga.
export function YogaSchedule({ id, serviceId }) {
  const sid = serviceId ?? 'postnatal-yoga';
  return calTimedClass(sid, yogaTeacher(sid)) ? html`<${CalClassSchedule} id=${id} serviceId=${sid} />` : html`<${FixedClassSchedule} id=${id} serviceId=${serviceId} />`;
}

// Garbha Samskar with a teacher on Cal.com: the first class is one of her Cal.com free times; the others follow weekly
// on the same day at the same time (the server checks the same and takes a seat on Cal.com for each).
function CalClassSchedule({ id, serviceId }) {
  const { db, now, scheduleYoga } = useStore();
  const plan = classesToPlan(db, now).find((i) => i.booking.id === id && i.serviceId === serviceId);
  const teacher = yogaTeacher(serviceId);
  const cal = useCalSlots(teacher, now.date, 200);
  const [date, setDate] = useState(null);
  const [start, setStart] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const top = html`<${TopBar} title="Choose first class" />`;
  if (!plan || !teacher) return html`<div>${top}<div class="page"><${Empty} title="These classes are all planned." /></div></div>`;
  const starts = cal?.status === 'ready' ? calClassStarts(db, now, teacher, plan.left, sessionMinutes(serviceId), cal.slots) : [];
  const days = new Set(starts.map((x) => x.date));
  const statusOf = (d) => (d < now.date ? 'past' : cal?.status === 'loading' ? 'loading' : cal?.status !== 'ready' ? 'unknown' : days.has(d) ? 'available' : 'full');
  const times = starts.filter((x) => x.date === date);
  const picked = times.find((x) => x.start === start) ?? times[0];
  const confirm = async () => {
    setBusy(true);
    const out = await scheduleYoga({ bookingId: id, serviceId, date: picked.date, start: picked.start });
    setBusy(false);
    if (out.error) { setError(out.error); return; }
    replace(`/scheduled/${out.sessions[0].id}`);
  };
  return html`<div>
    ${top}
    <div class="page">
      <div class="card"><${ProLine} person=${teacher} sub=${`${plan.left} ${getService(serviceId)?.name ?? ''} group class${plan.left === 1 ? '' : 'es'} · online`} /></div>
      ${cal?.status === 'loading' && html`<div class="row small muted" role="status"><span class="spin"></span> Loading ${teacher.name.split(' ')[0]}'s live calendar…</div>`}
      ${cal?.status === 'error' && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>Could not load the live calendar. ${cal.error}</span></div>`}
      <div class="alert info small"><${Icon} name="calendar-clock" size=${18} /><span>One class a week. Choose your first class; the next ones are on the same day and time each week. Everyone booked joins the same class.</span></div>
      <div class="section-title">Choose your first class</div>
      <${DateStrip} start=${now.date} days=${60} selected=${date} onSelect=${(d) => { setDate(d); setStart(null); setError(null); }} statusOf=${statusOf} onlyOpen />
      ${times.length > 0 && html`<div class="section-title">Class time</div>
        <div class="chips" role="radiogroup" aria-label="Class time">${times.map((t) => html`<button role="radio" aria-checked=${t === picked} class=${`chip-btn ${t === picked ? 'on' : ''}`} onClick=${() => { setStart(t.start); setError(null); }}>${fmtTime(t.start)}</button>`)}</div>`}
      ${!date && html`<p class="muted small">Pick a day for your first class.</p>`}
      ${picked && html`<div class="card stack-sm yoga-plan">
        <div class="strong">Your ${picked.dates.length} classes · ${fmtTime(picked.start)}</div>
        <ul class="yoga-dates">${picked.dates.map((d, i) => html`<li><span class="muted small">Class ${i + 1}</span><span>${fmtDate(d, 'short')} · ${fmtDate(d, 'long').split(',')[0]}</span></li>`)}</ul>
        <p class="tiny muted" style="margin:0">Weeks the class is full, or that clash with your other sessions, are skipped.</p>
      </div>`}
      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}
      <div class="sticky-cta"><button class="btn primary block" disabled=${!picked || busy} onClick=${confirm}>${picked ? `Confirm ${picked.dates.length} classes` : 'Confirm classes'}</button></div>
    </div>
  </div>`;
}

function FixedClassSchedule({ id, serviceId }) {
  const { db, now, scheduleYoga } = useStore();
  const plan = classesToPlan(db, now).find((i) => i.booking.id === id && (serviceId ? i.serviceId === serviceId : i.serviceId === 'postnatal-yoga'));
  const sid = plan?.serviceId ?? 'postnatal-yoga', all = yogaClass(sid, plan?.sessions); // prenatal yoga: days by number of classes
  const teacher = yogaTeacher(sid);
  // A class with more than one time (prenatal yoga): the family picks one, and every class is at that time.
  const times = classTimes(all);
  const [start, setStart] = useState(times[0]?.start);
  const cls = classAt(all, start);
  const [date, setDate] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // A teacher with Cal.com: only class days her Cal.com still offers at the class time (the server checks the same).
  const cal = useCalSlots(teacher, now.date, 200);
  const open = cal ? (cal.status === 'ready' ? cal.slots : {}) : null;
  const top = html`<${TopBar} title="Choose first class" />`;
  if (!plan || !teacher || !cls) return html`<div>${top}<div class="page"><${Empty} title="These classes are all planned." /></div></div>`;
  const statusOf = (d) => (d < now.date ? 'past' : !isYogaDay(d, sid, plan.sessions) ? 'off'
    : cal && cal.status !== 'ready' ? (cal.status === 'loading' ? 'loading' : 'unknown') : yogaDates(db, d, plan.left, now, sid, start, open, plan.sessions).error ? 'full' : 'available');
  const picked = date ? yogaDates(db, date, plan.left, now, sid, start, open, plan.sessions) : null;
  const confirm = async () => {
    setBusy(true);
    const out = await scheduleYoga({ bookingId: id, serviceId: sid, date, start });
    setBusy(false);
    if (out.error) { setError(out.error); return; }
    replace(`/scheduled/${out.sessions[0].id}`);
  };
  return html`<div>
    ${top}
    <div class="page">
      <div class="card"><${ProLine} person=${teacher} sub=${`${plan.left} ${getService(sid)?.name ?? 'Yoga'} group class${plan.left === 1 ? '' : 'es'} · online`} /></div>
      ${cal?.status === 'loading' && html`<div class="row small muted" role="status"><span class="spin"></span> Loading ${teacher.name.split(' ')[0]}'s live calendar…</div>`}
        ${cal?.status === 'error' && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>Could not load the live calendar. ${cal.error}</span></div>`}
      <div class="alert info small"><${Icon} name="calendar-clock" size=${18} /><span>Classes are held on ${all.label}. Everyone booked joins the same class.</span></div>
      ${times.length > 1 && html`<div class="section-title">Class time</div>
        <div class="chips" role="radiogroup" aria-label="Class time">${times.map((t) => html`<button role="radio" aria-checked=${t.start === start} class=${`chip-btn ${t.start === start ? 'on' : ''}`} onClick=${() => { setStart(t.start); setError(null); }}>${fmtTimeRange(t.start, t.end)}</button>`)}</div>
        <p class="tiny muted" style="margin:0">All your classes are at the time you choose.</p>`}
      <div class="section-title">Choose your first class</div>
      <${DateStrip} start=${now.date} days=${21} selected=${date} onSelect=${(d) => { setDate(d); setError(null); }} statusOf=${statusOf} onlyOpen=${!!cal} />
      ${!date && html`<p class="muted small">Pick a class day. The next classes follow on the next class days.</p>`}
      ${picked && !picked.error && html`<div class="card stack-sm yoga-plan">
        <div class="strong">Your ${picked.dates.length} classes · ${fmtTimeRange(cls.start, cls.end)}</div>
        <ul class="yoga-dates">${picked.dates.map((d, i) => html`<li><span class="muted small">Class ${i + 1}</span><span>${fmtDate(d, 'short')} · ${fmtDate(d, 'long').split(',')[0]}</span></li>`)}</ul>
        <p class="tiny muted" style="margin:0">Class days that clash with your other sessions are skipped.</p>
      </div>`}
      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}
      <div class="sticky-cta"><button class="btn primary block" disabled=${!picked || !!picked.error || busy} onClick=${confirm}>${picked && !picked.error ? `Confirm ${picked.dates.length} classes` : 'Confirm classes'}</button></div>
    </div>
  </div>`;
}

const SWAP_ICON = { 'rescue-nights': 'moon-star', 'extra-night': 'moon-star', breastfeeding: 'milk', 'private-yoga': 'flower-2', 'private-yoga-bf': 'flower-2', 'mental-health': 'brain' };

// Care details > Expert sessions > Swap yoga classes: choose one option instead of all the yoga classes.
export function YogaSwap({ id }) {
  const { db, now, swapYoga, toast } = useStore();
  const plan = db.bookings.find((b) => b.id === id);
  const root = plan && planGroup(db, plan).root;
  const yoga = root ? yogaSwapState(db, root, now) : null;
  const [pick, setPick] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const what = yoga?.what ?? 'yoga classes';
  const What = what[0].toUpperCase() + what.slice(1);
  const top = html`<${TopBar} title=${`Swap ${what}`} />`;
  if (!root || !yoga.canSwap) return html`<div>${top}<div class="page"><${Empty} title=${yoga?.reason ?? 'Plan not found.'} /></div></div>`;
  const confirm = async () => {
    setBusy(true);
    const out = await swapYoga(root.id, pick);
    setBusy(false);
    if (out.error) { setError(out.error); return; }
    toast(`${What} swapped for ${out.option.label}.`);
    // Sessions the family now books itself (private yoga, breastfeeding ...): ask the date and time of each, one by one.
    const after = out.db.bookings.find((b) => b.id === root.id);
    const next = nextSwapSession(out.db, after, now);
    // Rescue nights or the extra shift: the family chooses the dates and nurse straight away; otherwise back to Care details.
    const own = out.option.rescueNights ? 'rescue' : out.option.extraShifts ? 'extra' : null;
    if (own) replace(selfBookState(out.db, after, now, own).canBook ? `/care/plan/${root.id}/${own}` : `/care/plan/${root.id}`);
    else replace(next ? `/schedule/${root.id}/${next}/-` : `/care/plan/${root.id}/experts`);
  };
  return html`<div>
    ${top}
    <div class="page">
      <p class="sub">Your package has ${yoga.classes} ${yoga.isClass ? 'group yoga classes' : what}. You can swap all of them for one of these.</p>
      <div class="stack-sm" role="radiogroup" aria-label=${`Swap ${what} for`}>
        ${yoga.options.map((o) => html`<button class=${`opt swap-opt ${pick === o.id ? 'selected' : ''}`} role="radio" aria-checked=${pick === o.id} onClick=${() => { setPick(o.id); setError(null); }}>
          <span class="radio"></span>
          <span class="ic"><${Icon} name=${SWAP_ICON[o.id] ?? 'repeat'} size=${20} /></span>
          <span class="grow"><span class="strong">${o.label}</span><br/><span class="small muted">${o.about ?? ''}</span></span>
        </button>`)}
      </div>
      <div class="alert info small"><${Icon} name="info" size=${18} /><span>You can swap once, before your first ${yoga.isClass ? 'yoga class' : 'session'}. ${yoga.isClass ? '' : 'Sessions already booked are cancelled. '}It cannot be undone.</span></div>
      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}
      <div class="sticky-cta"><button class="btn primary block" disabled=${!pick || busy} onClick=${confirm}>Swap ${what}</button></div>
    </div>
  </div>`;
}

// Invoice, Extend care and Replace nurse for a nursing plan.
function PlanActions({ db, plan, now }) {
  const rootId = plan.extendsBookingId ?? plan.id;
  const root = db.bookings.find((b) => b.id === rootId) ?? plan;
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
      ${active && row('calendar-plus', 'Extend care', 'Add more days with the same nurse', () => navigate(`/bookings/extend/${rootId}`))}
      ${active && row('heart-handshake', pending ? 'Replacement requested' : 'Replace nurse', pending ? 'Our care team will contact you shortly.' : 'Ask for a different nurse. Handled discreetly.', () => navigate(`/bookings/replace/${rootId}`), !!pending)}
    </div>
  </section>`;
}

// Month calendar for choosing dates: days that can be chosen, the chosen ones (filled), ones already booked (dot) and
// the rest greyed out. Opens on the month of the first day that can be chosen.
function PickCalendar({ choices, taken, picked, onToggle }) {
  const can = new Set(choices);
  const first = choices[0] ?? taken[0];
  const last = [...choices, ...taken].sort().at(-1) ?? first;
  const [ym, setYm] = useState(first.slice(0, 7));
  const [y, m] = ym.split('-').map(Number);
  const shift = (k) => { const d = new Date(Date.UTC(y, m - 1 + k, 1)); setYm(d.toISOString().slice(0, 7)); };
  const firstDay = `${ym}-01`;
  const lead = (dow(firstDay) + 6) % 7; // Monday first
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)];
  const count = (mo) => picked.filter((d) => d.startsWith(mo)).length;
  return html`<section class="card visit-cal pick-cal">
    <div class="row between">
      <span class="strong vc-month">${fmtDate(firstDay, 'monthYear')}</span>
      <span class="row" style="gap:4px">
        <button class="icon-btn" aria-label="Previous month" disabled=${ym <= first.slice(0, 7)} onClick=${() => shift(-1)}><${Icon} name="chevron-left" size=${20} /></button>
        <button class="icon-btn" aria-label="Next month" disabled=${ym >= last.slice(0, 7)} onClick=${() => shift(1)}><${Icon} name="chevron-right" size=${20} /></button>
      </span>
    </div>
    <div class="vc-grid" role="group" aria-label=${`Dates in ${fmtDate(firstDay, 'monthYear')}`}>
      ${WD.map((d) => html`<span class="vc-wd">${d}</span>`)}
      ${cells.map((d) => {
        if (!d) return html`<span></span>`;
        const isTaken = taken.includes(d);
        const isPicked = picked.includes(d);
        const ok = can.has(d) && !isTaken;
        const cls = `vc-day ${isPicked ? 'sel' : isTaken ? 'has' : ok ? 'pick' : 'na'}`;
        return html`<button class=${cls} key=${d} disabled=${!ok} aria-pressed=${ok ? isPicked : undefined} onClick=${() => onToggle(d)}
          aria-label=${`${fmtDate(d, 'long')}${isTaken ? ': already booked' : ok ? '' : ': not available'}`}>${Number(d.slice(8))}${isTaken && html`<i></i>`}</button>`;
      })}
    </div>
    <div class="vc-legend pick-legend"><span><b class="lg sel"></b>Chosen</span><span><b class="lg has"></b>Booked</span><span><b class="lg na"></b>Not available</span></div>
    ${picked.length > 0 && count(ym) < picked.length && html`<div class="small muted" style="text-align:center">${picked.length - count(ym)} chosen in other months</div>`}
  </section>`;
}

// Care details > Choose rescue nights / Choose your extra night: pick the dates (rescue nights: from tomorrow until care
// ends; the extra shift: within 30 days after care ends), then a nurse among those free on every one of them. The shifts
// are booked at once and show as visits.
export const RescueNights = ({ id }) => html`<${SelfShifts} id=${id} kind="rescue" />`;
export const ExtraShift = ({ id }) => html`<${SelfShifts} id=${id} kind="extra" />`;
function SelfShifts({ id, kind }) {
  const { db, now, nowMs, bookRescue, bookExtra, toast } = useStore();
  const plan = db.bookings.find((b) => b.id === id);
  const root = plan && planGroup(db, plan).root;
  const st = root ? selfBookState(db, root, now, kind) : null;
  const [picked, setPicked] = useState([]);
  const [nurseId, setNurseId] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const rescue = kind === 'rescue';
  const top = html`<${TopBar} title=${rescue ? 'Rescue nights' : `Your ${st?.word ?? 'extra shift'}`} />`;
  if (!st?.canBook) {
    const why = !root ? 'Plan not found.' : rescue && st.night ? 'With night care, our care team plans your rescue nights with you.' : st.ended ? 'This care package was cancelled.' : !st.total ? 'Nothing to book here.' : `All your ${st.word}s are booked.`;
    return html`<div>${top}<div class="page"><${Empty} title=${why} /></div></div>`;
  }
  const taken = st.booked.flatMap((b) => b.dates);
  const days = [];
  days.push(...st.choices);
  const free = freeNurses(db, root, st, picked, nowMs);
  const chosen = free.find((n) => n.id === nurseId);
  const unit = rescue ? 'night' : st.word.split(' ')[1];
  const toggle = (d) => {
    setError(null);
    if (picked.includes(d)) setPicked(picked.filter((x) => x !== d));
    else if (st.left === 1) setPicked([d]);
    else if (picked.length < st.left) setPicked([...picked, d].sort());
    else toast(`You can choose ${st.left} ${unit}s.`);
  };
  const send = async () => {
    setBusy(true);
    const out = await (rescue ? bookRescue : bookExtra)(root.id, picked, chosen.id);
    setBusy(false);
    if (out.error) { setError(out.error); return; }
    toast(`${picked.length === 1 ? st.word[0].toUpperCase() + st.word.slice(1) : `${picked.length} ${st.word}s`} booked with ${chosen.name}.`);
    replace(`/care/plan/${root.id}`);
  };
  const time = `${fmtTime(st.shiftStart)} to ${fmtTime(st.shiftEnd)}`;
  return html`<div>
    ${top}
    <div class="page">
      <div class="alert info small"><${Icon} name=${rescue || st.shiftType === 'night' ? 'moon-star' : 'calendar-plus'} size=${18} /><span>${rescue
        ? `A nurse stays at your home from ${time}, so you can sleep. Choose ${st.left === 1 ? '1 night' : `up to ${st.left} nights`}, any time during or after your care, then a nurse who is free on ${st.left === 1 ? 'it' : 'them'}.`
        : `One more ${unit} with a nurse at your home, ${time}. Choose any date, during or after your care, then a nurse who is free that ${unit}.`}</span></div>
      <div class="section-title">1. Choose your ${unit}${st.left === 1 ? '' : 's'}</div>
      <${PickCalendar} choices=${days} taken=${taken} picked=${picked} onToggle=${toggle} />
      ${picked.length > 0 && html`<p class="small" style="margin:0">${fmtDateRuns(picked)} · ${fmtTimeRange(st.shiftStart, st.shiftEnd)}</p>`}
      ${picked.length > 0 && html`<div class="section-title">2. Choose your nurse</div>
        ${free.length ? html`<div class="stack-sm" role="radiogroup" aria-label="Nurses free then">
          ${free.map((n) => html`<button class=${`opt rescue-nurse ${nurseId === n.id ? 'selected' : ''}`} key=${n.id} role="radio" aria-checked=${nurseId === n.id} onClick=${() => { setNurseId(n.id); setError(null); }}>
            <span class="radio"></span>
            <${Avatar} person=${n} size=${44} />
            <span class="grow"><span class="strong">${n.name}</span>${n.verified && html` <${Verified} size=${16} />`}<br/>
              <span class="small muted">${[n.experience ? `${n.experience} yrs experience` : '', (n.languages ?? []).join(', ')].filter(Boolean).join(' · ')}</span></span>
          </button>`)}
        </div>` : html`<div class="alert warn small"><${Icon} name="calendar-x" size=${18} /><span>No nurse is free on ${picked.length === 1 ? 'this date' : 'all of these dates'}. Try other dates, or <a href=${SUPPORT.url}>contact our care team</a>.</span></div>`}`}
      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}
      <div class="sticky-cta"><button class="btn primary block" disabled=${!picked.length || !chosen || busy} onClick=${send}>${!picked.length ? `Choose a ${unit}` : !chosen ? 'Choose a nurse' : `Book ${picked.length === 1 ? `${rescue ? '1 rescue night' : `your ${st.word}`}` : `${picked.length} ${st.word}s`} with ${chosen.name.split(' ')[0]}`}</button></div>
    </div>
  </div>`;
}
