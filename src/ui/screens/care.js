import { html, navigate } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, Progress, TopBar, Empty, StatusChip, ProLine } from '../components.js';
import { getPerson, getService, getNursingPackage } from '../../lib/catalog.js';
import { fmtDate, fmtTimeRange, diffDays } from '../../lib/dates.js';
import { displayStatus, remainingServiceDays } from '../../lib/bookings.js';
import { SUPPORT } from '../../config.js';

const roleLabel = (p) => (p.role === 'nurse' ? 'Newborn Nurse' : p.designation);

// The customer's team: their care coordinator plus only the professionals they have
// actually booked (cancelled bookings don't count). Nobody else is shown.
export const COORDINATOR_ID = 'CW-E-001';
export function careTeam(db) {
  const booked = db.bookings.filter((b) => b.status !== 'cancelled').map((b) => b.proId);
  return [...new Set([COORDINATOR_ID, ...booked])];
}

// Programmes and packages that still have sessions left.
export function activePlans(db, now) {
  return db.bookings
    .filter((b) => b.status === 'confirmed')
    .map((b) => {
      const sessions = db.sessions.filter((s) => s.bookingId === b.id);
      const done = sessions.filter((s) => displayStatus(s, now) === 'completed').length;
      return { booking: b, sessions, done, total: b.sessionsTotal, remaining: b.sessionsTotal - done };
    })
    .filter((p) => p.remaining > 0 && (p.total > 1 || p.booking.type === 'nursing'));
}

export function MyCare() {
  const { db, now } = useStore();
  const team = careTeam(db).map(getPerson).filter(Boolean);
  const plans = activePlans(db, now);
  const isNew = db.bookings.length === 0;
  return html`<div class="page" style="padding-top:20px">
    <div class="page-intro">
      <h1 class="page-title">My Care Team</h1>
      <p class="sub">Here to support you at every step.</p>
    </div>
    <div class="grid3">
      ${team.map((p) => html`<button class="team-item" onClick=${() => navigate(`/pro/${p.id}`)}>
        <${Avatar} person=${p} size=${72} />
        <span class="n">${p.name.split(' ')[0]}</span>
        <span class="d">${roleLabel(p)}</span>
      </button>`)}
    </div>
    ${isNew && html`<button class="btn primary block" onClick=${() => navigate('/book')}>Book Care</button>`}
    <div class="card lav stack">
      <div>
        <div class="strong">Need help with your care?</div>
        <div class="small" style="color:var(--primary-dark)">Speak with your care coordinator.</div>
      </div>
      <a class="btn primary block" href=${SUPPORT.url}>Contact Care Team</a>
      <span class="tiny muted center">${SUPPORT.hours} · demo support channel</span>
    </div>

    <div class="section-title">My care plans</div>
    ${plans.length === 0
      ? html`<${Empty} icon="clipboard-list" title="No active care plans." body="Packages and programmes you buy will appear here." />`
      : plans.map((p) => (p.booking.type === 'nursing' ? html`<${NursingPlanCard} plan=${p} />` : html`<${ProgrammeCard} plan=${p} />`))}
  </div>`;
}

function ProgrammeCard({ plan }) {
  const { booking, done, total, remaining } = plan;
  const pro = getPerson(booking.proId);
  const service = getService(booking.serviceId);
  return html`<div class="card stack">
    <div>
      <div class="strong">${service.name} · ${booking.optionLabel}</div>
      <div class="small muted">${done} of ${total} sessions completed</div>
    </div>
    <${Progress} value=${done} total=${total} />
    <${ProLine} person=${pro} />
    <dl class="kv">
      <dt>Sessions purchased</dt><dd>${total}</dd>
      <dt>Completed</dt><dd>${done}</dd>
      <dt>Remaining</dt><dd>${remaining}</dd>
      ${booking.validUntil && html`<dt>Valid until</dt><dd>${fmtDate(booking.validUntil, 'full')}</dd>`}
    </dl>
    <button class="btn secondary block" onClick=${() => navigate(`/care/plan/${booking.id}`)}>View Schedule</button>
  </div>`;
}

function NursingPlanCard({ plan }) {
  const { now } = useStore();
  const { booking } = plan;
  const nurse = getPerson(booking.proId);
  const pkg = getNursingPackage(booking.packageId);
  const left = remainingServiceDays(booking, now);
  return html`<div class="card stack">
    <div>
      <div class="strong">${pkg.name}</div>
      <div class="small muted">${booking.dates.length - left} of ${booking.dates.length} service days completed</div>
    </div>
    <${Progress} value=${booking.dates.length - left} total=${booking.dates.length} />
    <${ProLine} person=${nurse} sub="Assigned newborn nurse" />
    <dl class="kv">
      <dt>Care starts</dt><dd>${fmtDate(booking.start, 'full')}</dd>
      <dt>Care ends</dt><dd>${fmtDate(booking.end, 'full')}</dd>
      <dt>Shift</dt><dd>${fmtTimeRange(booking.shiftStart, booking.shiftEnd)}</dd>
      <dt>Remaining service days</dt><dd>${left}</dd>
    </dl>
    <button class="btn secondary block" onClick=${() => navigate(`/care/plan/${booking.id}`)}>View Care Details</button>
  </div>`;
}

export function PlanDetail({ id }) {
  const { db, now } = useStore();
  const booking = db.bookings.find((b) => b.id === id);
  if (!booking) return html`<div><${TopBar} title="Care plan" back="/care" /><div class="page"><${Empty} title="Plan not found." /></div></div>`;
  const pro = getPerson(booking.proId);
  const sessions = db.sessions.filter((s) => s.bookingId === id).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const isNursing = booking.type === 'nursing';
  const title = isNursing ? getNursingPackage(booking.packageId).name : `${getService(booking.serviceId).name}`;
  return html`<div>
    <${TopBar} title=${isNursing ? 'Care details' : 'Schedule'} back="/care" />
    <div class="page">
      <div class="card stack">
        <div class="strong">${title}</div>
        <${ProLine} person=${pro} sub=${isNursing ? 'Assigned newborn nurse' : pro.designation} />
        <dl class="kv">
          <dt>Booking ID</dt><dd>${booking.id}</dd>
          <dt>Option</dt><dd>${booking.optionLabel}</dd>
          ${isNursing && html`<dt>Shift</dt><dd>${fmtTimeRange(booking.shiftStart, booking.shiftEnd)}</dd>`}
          ${isNursing && html`<dt>Address</dt><dd>${booking.address.line1}, ${booking.address.area}</dd>`}
          ${isNursing && html`<dt>Assignment</dt><dd>${booking.assignmentStatus === 'confirmed' ? 'Confirmed' : booking.assignmentStatus}</dd>`}
          ${booking.validUntil && html`<dt>Valid until</dt><dd>${fmtDate(booking.validUntil, 'full')}</dd>`}
        </dl>
      </div>
      ${isNursing && html`<${ServiceDatesCard} booking=${booking} sessions=${sessions} now=${now} />`}
      ${!isNursing && html`<div class="section-title">Sessions</div>
      <div class="list">
        ${sessions.map((s) => html`<button class="list-row" onClick=${() => (isNursing ? navigate(`/pro/${pro.id}`) : navigate(`/appointment/${s.id}`))}>
          <span class="grow">
            <span class="strong">${fmtDate(s.date)}</span><br/>
            <span class="small muted">${isNursing ? `Day ${s.seq}` : `Session ${s.seq}`} · ${fmtTimeRange(s.start, s.end)}</span>
          </span>
          <${StatusChip} status=${displayStatus(s, now)} />
        </button>`)}
      </div>`}
    </div>
  </div>`;
}

// Nursing plan dates in one card: first day to last day, with weekday and date.
function ServiceDatesCard({ booking, sessions, now }) {
  const dates = booking.dates?.length ? [...booking.dates].sort() : sessions.map((s) => s.date);
  const from = dates[0], to = dates[dates.length - 1];
  const days = dates.length;
  const left = remainingServiceDays({ dates }, now);
  const sundaysOff = days > 1 && diffDays(from, to) + 1 > days;
  const status = left === 0 ? 'completed' : (from <= now.date ? 'in_progress' : 'confirmed');
  return html`<div class="card stack">
    <div class="row between"><span class="section-title">Service dates</span><${StatusChip} status=${status} /></div>
    <div class="date-span">
      <div><div class="tiny muted strong">From</div><div class="strong">${fmtDate(from, 'medium').slice(5)}</div><div class="small muted">${fmtDate(from, 'long').split(',')[0]}</div></div>
      <span class="date-span-arrow" aria-hidden="true">→</span>
      <div><div class="tiny muted strong">To</div><div class="strong">${fmtDate(to, 'medium').slice(5)}</div><div class="small muted">${fmtDate(to, 'long').split(',')[0]}</div></div>
    </div>
    <div class="small muted">${days} service day${days === 1 ? '' : 's'}${sundaysOff ? ' · Sundays off' : ''} · ${fmtTimeRange(booking.shiftStart, booking.shiftEnd)}${left && left < days ? ` · ${left} day${left === 1 ? '' : 's'} left` : ''}</div>
  </div>`;
}
