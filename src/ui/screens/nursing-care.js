// Home nursing care in My Bookings: one card per nursing plan (booking + its extensions),
// with View plan and Extend care (choose length → select nurse → payment). Replace nurse is on the plan page.
import { html, useState, Icon, navigate, rupees } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty, Steps, Progress } from '../components.js';
import { getPerson, getNursingPackage, extensionPackages, packagePrice } from '../../lib/catalog.js';
import { careSummary, extensionStart, pendingReplacement } from '../../lib/bookings.js';
import { serviceDates, validateRange } from '../../lib/nursing.js';
import { fmtDate, fmtTimeRange, fmtDateRuns, toMin, addDays } from '../../lib/dates.js';
import { SHIFT_OPTIONS } from '../../config.js';
import { nextVisit, visitTitle } from './visit.js';

export const EXTEND_STEPS = ['Extend care', 'Select nurse', 'Payment'];
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;
const shiftHours = (b) => ((toMin(b.shiftEnd) - toMin(b.shiftStart) + 1440) % 1440) / 60;

function NurseSummary({ nurse, label }) {
  return html`<div class="row top">
    <${Avatar} person=${nurse} size=${64} onClick=${() => navigate(`/pro/${nurse.id}`)} />
    <div class="grow stack-sm" style="gap:2px">
      <span class="tiny muted strong caps">${label}</span>
      <span class="strong">${nurse.name}</span>
      <span class="small">Newborn Care Nurse</span>
      <span class="small muted">${nurse.qualification} · ${nurse.experience} years</span>
    </div>
  </div>`;
}

// Active nursing package card in My Bookings (Upcoming while care continues, Completed afterwards).
export function NursingCareCard({ plan }) {
  const { db, now } = useStore();
  const s = careSummary(db, plan, now);
  const nurse = getPerson(s.current.proId);
  const pending = pendingReplacement(db, plan.id);
  const active = s.remaining > 0;
  const total = s.dates.length;
  const done = total - s.remaining;
  const night = toMin(plan.shiftEnd) <= toMin(plan.shiftStart);
  const next = active ? nextVisit(db, plan.id, now) : null;
  // Days a backup nurse comes instead (arranged by the care team when the nurse is away).
  const ids = s.group.map((b) => b.id);
  const backups = db.nurseShifts.filter((x) => ids.includes(x.bookingId) && x.coverReason === 'absence' && x.date >= now.date);
  const backupNote = [...new Set(backups.map((x) => x.nurseId))].map((id) => {
    const mine = backups.filter((x) => x.nurseId === id);
    return `${getPerson(id)?.name ?? 'A backup nurse'} on ${fmtDateRuns(mine.map((x) => x.date))}`;
  }).join('; ');
  const chip = !active ? html`<span class="chip grey">Completed</span>`
    : s.started ? html`<span class="chip ok">Active</span>` : html`<span class="chip lav">Starts ${fmtDate(s.start, 'short')}</span>`;
  return html`<article class="card stack care-card-n">
    <div class="row between"><span class="eyebrow">${getNursingPackage(plan.packageId).name}${s.extended ? ' + extension' : ''}</span>${chip}</div>
    <button class="nurse-row" onClick=${() => navigate(`/pro/${nurse.id}/visit`)} aria-label=${`View ${nurse.name}'s profile`}>
      <${Avatar} person=${nurse} size=${56} />
      <span class="grow">
        <span class="strong">${nurse.name}</span><br />
        <span class="small muted">Newborn Care Nurse</span><br />
        <span class="tiny">${nurse.qualification} · ${nurse.experience} years</span>
      </span>
      <${Icon} name="chevron-right" size=${18} />
    </button>
    <div class="divider"></div>
    <div class="meta-line"><${Icon} name="calendar" size=${16} />${fmtDate(s.start, 'short')} – ${fmtDate(s.end, 'short')} ${s.end.slice(0, 4)}</div>
    <div class="meta-line"><${Icon} name=${night ? 'moon' : 'sun'} size=${16} />${fmtTimeRange(plan.shiftStart, plan.shiftEnd)}</div>
    ${active && html`<div class="shift-progress">
      <div class="row between"><span class="small">${done} of ${total} shifts completed</span><span class="small strong" style="color:var(--primary)">${s.remaining} left</span></div>
      <${Progress} value=${done} total=${total} />
    </div>`}
    ${backups.length > 0 && html`<div class="alert info small"><${Icon} name="calendar-clock" size=${18} /><span>Backup nurse: ${backupNote}, while ${getPerson(backups[0].originalNurseId)?.name ?? 'your nurse'} is away.</span></div>`}
    ${pending && html`<div class="alert info small"><${Icon} name="shield-check" size=${18} /><span>Replacement requested. Our care team will contact you shortly.</span></div>`}
    ${next && html`<button class="next-visit" onClick=${() => navigate(`/visit/${next.id}`)}>
      <${Icon} name=${toMin(next.end) <= toMin(next.start) ? 'moon' : 'sun'} size=${18} />
      <span class="grow"><span class="strong">${visitTitle(next, now)}</span><br /><span class="small muted">${fmtTimeRange(next.start, next.end)} · Visit details</span></span>
      <${Icon} name="chevron-right" size=${18} />
    </button>`}
    ${active
      ? html`<div class="btn-pair">
          <button class="btn outline" onClick=${() => navigate(`/care/plan/${plan.id}`)}>View plan</button>
          <button class="btn dark" onClick=${() => navigate(`/bookings/extend/${plan.id}`)}>Extend care</button>
        </div>`
      : html`<button class="btn secondary block" onClick=${() => navigate(`/care/plan/${plan.id}`)}>View plan</button>`}
  </article>`;
}

// Step 1 of 3: choose how long to extend and from when. Then nurse availability, then payment.
export function ExtendCare({ id }) {
  const { db, now, draft, setDraft } = useStore();
  const plan = db.bookings.find((b) => b.id === id);
  if (!plan) return html`<div><${TopBar} title="Extend care" back="/bookings" /><div class="page"><${Empty} title="Booking not found." /></div></div>`;
  const s = careSummary(db, plan, now);
  const nurse = getPerson(s.current.proId);
  const options = extensionPackages();
  const earliest = extensionStart(db, plan, now);
  const resume = draft.extendsBookingId === id && draft.nursing;
  const [pkgId, setPkgId] = useState(resume ? draft.nursing.packageId : 'ext-1m');
  const [start, setStart] = useState(resume ? draft.nursing.start : earliest);
  const pkg = getNursingPackage(pkgId);
  const end = start ? serviceDates(start, pkg.serviceDays, pkg.weeklyOff).at(-1) : '';
  const error = start && start < earliest ? `Extensions start after your current care ends. Choose ${fmtDate(earliest, 'short')} or later.` : validateRange(pkg, start, end, now.date);
  const price = packagePrice(pkg, plan.shiftType);

  const next = () => {
    setDraft({
      kind: 'nursing', serviceId: 'newborn-nursing', extendsBookingId: id, preferredNurseId: nurse.id, nurseId: null, reservationId: null,
      nursing: {
        packageId: pkgId, start, end, shiftType: plan.shiftType,
        shiftId: (SHIFT_OPTIONS[plan.shiftType].find((o) => o.start === plan.shiftStart) ?? SHIFT_OPTIONS[plan.shiftType][0]).id,
        addressId: plan.address?.id,
      },
    });
    navigate('/book/nursing/nurses');
  };

  return html`<div>
    <${TopBar} title="Extend care" back="/bookings" />
    <div class="page">
      <${Steps} steps=${EXTEND_STEPS} current=${0} />
      <div><h2 class="page-title">Extend your care</h2><p class="muted">Continue receiving the care you trust.</p></div>
      <div class="card stack">
        <${NurseSummary} nurse=${nurse} label="Your current nurse" />
        <div class="divider"></div>
        <dl class="kv">
          <dt>Current package</dt><dd>${getNursingPackage(plan.packageId).name}</dd>
          <dt>Shift timings</dt><dd>${fmtTimeRange(plan.shiftStart, plan.shiftEnd)}</dd>
          <dt>Current care ends</dt><dd class="strong">${fmtDate(s.end, 'full')}</dd>
        </dl>
      </div>

      <h3 class="section-title">How long would you like to extend?</h3>
      <div class="ext-grid" role="radiogroup" aria-label="Extension length">
        ${options.map((o) => html`<button class=${`ext-opt ${o.id === pkgId ? 'selected' : ''}`} role="radio" aria-checked=${o.id === pkgId} onClick=${() => setPkgId(o.id)}>
          <span class="row between"><span class="strong small">${o.short}</span>${o.id === pkgId ? html`<${Icon} name="circle-check" size=${18} />` : html`<span class="ext-dot"></span>`}</span>
          <span class="ext-price">${rupees(packagePrice(o, plan.shiftType))}</span>
          <span class="small muted">${o.serviceDays} service days</span>
        </button>`)}
      </div>

      <div class="field"><label for="ext-start">Extension start date</label>
        <input id="ext-start" type="date" class="input" min=${earliest} value=${start} onInput=${(e) => setStart(e.target.value)} /></div>
      <div class="field"><label>New care end date</label>
        <div class="input readonly"><${Icon} name="calendar" size=${18} />${end && !error ? fmtDate(end, 'full') : '—'}</div></div>
      <p class="tiny muted">Automatically calculated. Sundays are excluded.</p>
      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}

      <div class="card stack">
        <dl class="kv">
          <dt>Additional service days</dt><dd class="strong">${days(pkg.serviceDays)}</dd>
          <dt>Daily care</dt><dd>${shiftHours(plan)} hours</dd>
        </dl>
        <div class="divider"></div>
        <div class="row between"><span class="strong">Extension amount</span><span class="price">${rupees(price)}</span></div>
      </div>
      <div class="sticky-cta">
        <button class="btn dark block" disabled=${!!error} onClick=${next}>Check nurse availability</button>
      </div>
    </div>
  </div>`;
}

const REASONS = ['Quality of care', 'Communication or language issues', 'Punctuality or attendance', 'Hygiene or safety concerns', 'Personal comfort', 'Other reason'];

export function ReplaceNurse({ id }) {
  const { db, now, requestReplacement } = useStore();
  const [reason, setReason] = useState(null);
  const [details, setDetails] = useState('');
  const [when, setWhen] = useState('asap');
  const [date, setDate] = useState('');
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);
  const plan = db.bookings.find((b) => b.id === id);
  if (!plan) return html`<div><${TopBar} title="Replace nurse" back="/bookings" /><div class="page"><${Empty} title="Booking not found." /></div></div>`;
  const s = careSummary(db, plan, now);
  const nurse = getPerson(s.current.proId);

  if (done) {
    return html`<div>
      <${TopBar} title="Replace nurse" back="/bookings" />
      <div class="page">
        <div class="card stack center">
          <div class="success-badge"><${Icon} name="circle-check" size=${40} /></div>
          <div class="strong">Request received</div>
          <p class="small muted">Ananya S., your care coordinator, will review it and arrange a suitable nurse${done.date ? ` from ${fmtDate(done.date, 'long')}` : ' as soon as possible'}. ${nurse.name} is not told the reason you gave.</p>
          <p class="tiny muted">Reference ${done.id}</p>
        </div>
        <button class="btn dark block" onClick=${() => navigate('/bookings')}>Back to My Bookings</button>
      </div>
    </div>`;
  }

  const submit = () => {
    const out = requestReplacement(id, { reason, details, when, date });
    if (out.error) setError(out.error); else setDone(out.request);
  };

  return html`<div>
    <${TopBar} title="Replace nurse" back="/bookings" />
    <div class="page">
      <div><h2 class="page-title">Request replacement</h2><p class="muted">Your comfort and quality of care matter to us.</p></div>
      <div class="card stack">
        <${NurseSummary} nurse=${nurse} label="Current nurse" />
        <div class="divider"></div>
        <dl class="kv">
          <dt>Package</dt><dd>${getNursingPackage(plan.packageId).name}</dd>
          <dt>Shift</dt><dd>${fmtTimeRange(plan.shiftStart, plan.shiftEnd)}</dd>
          <dt>Remaining service days</dt><dd class="strong">${days(s.remaining)}</dd>
        </dl>
      </div>

      <h3 class="section-title">Reason for replacement</h3>
      <div class="stack-sm" role="radiogroup" aria-label="Reason for replacement">
        ${REASONS.map((r) => html`<button class=${`opt ${reason === r ? 'selected' : ''}`} role="radio" aria-checked=${reason === r} onClick=${() => { setReason(r); setError(null); }}>
          <span class="radio"></span>${r}</button>`)}
      </div>

      <div class="field"><label for="rep-details">Additional details (optional)</label>
        <textarea id="rep-details" class="input" rows="3" placeholder="Tell us how we can improve your care." value=${details} onInput=${(e) => setDetails(e.target.value)}></textarea></div>

      <h3 class="section-title">When do you need a replacement?</h3>
      <div class="stack-sm" role="radiogroup" aria-label="When">
        ${[['asap', 'As soon as possible'], ['date', 'On a specific date']].map(([v, label]) => html`<button class=${`opt ${when === v ? 'selected' : ''}`} role="radio" aria-checked=${when === v} onClick=${() => { setWhen(v); setError(null); }}>
          <span class="radio"></span>${label}</button>`)}
      </div>
      ${when === 'date' && html`<div class="field"><label for="rep-date">Replacement from</label>
        <input id="rep-date" type="date" class="input" min=${addDays(now.date, 1)} max=${s.end} value=${date} onInput=${(e) => setDate(e.target.value)} /></div>`}

      <div class="card lav row top" style="gap:10px">
        <span style="color:var(--primary);display:grid"><${Icon} name="shield-check" size=${20} /></span>
        <div><div class="strong small">Your request is handled discreetly.</div><div class="small muted">Our care team will review your concerns and arrange a suitable replacement.</div></div>
      </div>
      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}
      <button class="btn dark block" disabled=${!reason || (when === 'date' && !date)} onClick=${submit}>Submit request</button>
    </div>
  </div>`;
}
