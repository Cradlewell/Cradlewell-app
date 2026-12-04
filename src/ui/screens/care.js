import { html, navigate } from '../core.js';
import { useStore } from '../../store.js';
import { TopBar, Empty, StatusChip, ProLine } from '../components.js';
import { getPerson, getService, getNursingPackage } from '../../lib/catalog.js';
import { fmtDate, fmtTimeRange, diffDays } from '../../lib/dates.js';
import { displayStatus, remainingServiceDays, careSummary, pendingReplacement } from '../../lib/bookings.js';

// Care plan page (opened from My Bookings, Home and notifications). The old My Care tab is gone:
// nursing packages and appointments are in My Bookings.
export function PlanDetail({ id }) {
  const { db, now } = useStore();
  const booking = db.bookings.find((b) => b.id === id);
  if (!booking) return html`<div><${TopBar} title="Care plan" back="/bookings" /><div class="page"><${Empty} title="Plan not found." /></div></div>`;
  const pro = getPerson(booking.proId);
  const sessions = db.sessions.filter((s) => s.bookingId === id).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const isNursing = booking.type === 'nursing';
  const title = isNursing ? getNursingPackage(booking.packageId).name : `${getService(booking.serviceId).name}`;
  return html`<div>
    <${TopBar} title=${isNursing ? 'Care details' : 'Schedule'} back="/bookings" />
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
      ${isNursing && !booking.extendsBookingId && careSummary(db, booking, now).remaining > 0 && html`<${ReplaceNurseCard} db=${db} plan=${booking} />`}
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

// Replace nurse, from the plan page (a discreet request: the care team calls back).
function ReplaceNurseCard({ db, plan }) {
  const pending = pendingReplacement(db, plan.id);
  return html`<div class="card stack">
    <div>
      <div class="strong">Not the right fit?</div>
      <div class="small muted">Ask for a different nurse. Our care team handles it discreetly.</div>
    </div>
    <button class="btn outline block" disabled=${!!pending} onClick=${() => navigate(`/bookings/replace/${plan.id}`)}>${pending ? 'Replacement requested' : 'Replace nurse'}</button>
  </div>`;
}
