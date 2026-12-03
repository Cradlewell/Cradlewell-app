import { html, useState, useEffect, Icon, navigate, replace, rupees } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty, StatusChip, SampleTag } from '../components.js';
import { getPerson, getService, getConsultOption, getNursingPackage } from '../../lib/catalog.js';
import { nursingRequest, nurseCtx, priceSummary } from '../../lib/bookings.js';
import { validateNurseBooking } from '../../lib/nursing.js';
import { fmtDate, fmtTime, fmtTimeRange, fmtRange, scheduleBucket } from '../../lib/dates.js';
import { setHomeTab } from './home.js';

const METHODS = [
  { id: 'UPI', icon: 'smartphone', label: 'UPI' },
  { id: 'Card', icon: 'credit-card', label: 'Credit / debit card' },
  { id: 'Net banking', icon: 'landmark', label: 'Net banking' },
];

export function Review() {
  const { db, now, nowMs, draft, setDb, pay, releaseHold } = useStore();
  const [method, setMethod] = useState('UPI');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [contact, setContact] = useState({ name: db.customer.name, mobile: db.customer.mobile, email: db.customer.email });

  const isNursing = draft.kind === 'nursing';
  const ready = isNursing ? draft.nursing && draft.nurseId : draft.proId && draft.optionId && draft.time;
  useEffect(() => { if (!ready) replace('/book'); }, []);
  if (!ready) return null;

  const pro = getPerson(isNursing ? draft.nurseId : draft.proId);
  let amount; let summary; let checks = null; let expired = false; let secondsLeft = 0;

  if (isNursing) {
    const req = nursingRequest(db, draft.nursing);
    const pkg = getNursingPackage(draft.nursing.packageId);
    const hold = db.reservations.find((r) => r.id === draft.reservationId);
    expired = !hold || hold.status !== 'active' || hold.expiresAt <= nowMs;
    secondsLeft = hold ? Math.max(0, Math.round((hold.expiresAt - nowMs) / 1000)) : 0;
    checks = validateNurseBooking(pro, req, nurseCtx(db, nowMs, draft.reservationId));
    amount = pkg.price;
    summary = html`<dl class="kv">
      <dt>Package</dt><dd>${pkg.name}</dd>
      <dt>Care start</dt><dd>${fmtDate(req.start, 'full')}</dd>
      <dt>Care end</dt><dd>${fmtDate(req.end, 'full')}</dd>
      <dt>Service days</dt><dd>${req.dates.length} (Sundays off)</dd>
      <dt>Shift timings</dt><dd>${fmtTimeRange(req.shiftStart, req.shiftEnd)}</dd>
      <dt>Care address</dt><dd>${req.address.line1}, ${req.address.line2 ? `${req.address.line2}, ` : ''}${req.address.area}, ${req.address.city} ${req.address.pincode}</dd>
    </dl>`;
  } else {
    const option = getConsultOption(draft.serviceId, draft.optionId);
    const service = getService(draft.serviceId);
    amount = option.price;
    const sessions = draft.sessions?.length ? draft.sessions : [{ date: draft.date, start: draft.time }];
    summary = html`<dl class="kv">
      <dt>Service</dt><dd>${service.name}</dd>
      <dt>Booking</dt><dd>${option.sessions > 1 ? `${option.label}` : 'Individual session'}</dd>
      <dt>${option.sessions > 1 ? 'First session' : 'Date'}</dt><dd>${fmtDate(sessions[0].date, 'long')}</dd>
      <dt>Time</dt><dd>${fmtTime(sessions[0].start)}</dd>
      <dt>Duration</dt><dd>${option.duration} minutes${option.sessions > 1 ? ` × ${option.sessions}` : ''}</dd>
      <dt>Mode</dt><dd>Online · Google Meet</dd>
      ${option.sessions > 1 && html`<dt>Last session</dt><dd>${fmtDate(sessions[sessions.length - 1].date, 'long')}</dd>`}
    </dl>`;
  }

  const price = priceSummary(amount);
  const blocked = isNursing && (expired || checks.some((c) => !c.ok));
  const back = () => { if (isNursing) { releaseHold(); navigate('/book/nursing/nurses'); } else history.back(); };

  const submit = (outcome) => {
    setError(null);
    setBusy(true);
    setTimeout(() => {
      const out = pay(method, outcome);
      setBusy(false);
      if (out.error) setError(out.error);
      else replace(`/book/confirmed/${out.booking.id}`);
    }, 900);
  };
  const saveContact = () => { setDb((d) => ({ ...d, customer: { ...d.customer, ...contact } })); setEditing(false); };

  return html`<div>
    <${TopBar} title="Review & pay" onBack=${back} />
    <div class="page">
      <div class="card stack">
        <div class="row">
          <${Avatar} person=${pro} size=${56} onClick=${() => navigate(`/pro/${pro.id}`)} />
          <div class="grow"><div class="strong">${pro.name}</div><div class="small muted">${isNursing ? 'Newborn Nurse' : pro.designation}</div><${SampleTag} /></div>
        </div>
        ${summary}
      </div>

      ${isNursing && !expired && html`<div class="alert warn small"><${Icon} name="hourglass" size=${18} />
        <span>${pro.name} is held for you for <strong>${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}</strong>. Complete payment to confirm.</span></div>`}
      ${isNursing && expired && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} />
        <span>The hold on ${pro.name} has ended. <button class="link-btn" style="padding:0;min-height:0" onClick=${() => navigate('/book/nursing/nurses')}>Select the nurse again</button></span></div>`}
      ${isNursing && checks.some((c) => !c.ok) && html`<div class="card stack-sm"><div class="strong small">Availability checks</div>
        <div class="check-list">${checks.map((c) => html`<div style=${`color:${c.ok ? 'var(--ok)' : 'var(--bad)'}`}><${Icon} name=${c.ok ? 'check' : 'x'} size=${16} />${c.label}</div>`)}</div></div>`}
      ${isNursing && !checks.some((c) => !c.ok) && html`<div class="row small" style="color:var(--ok);gap:6px"><${Icon} name="shield-check" size=${18} />Availability verified for all ${nursingRequest(db, draft.nursing).dates.length} shifts.</div>`}

      <div class="card stack">
        <div class="row between"><span class="section-title">Your details</span>
          ${!editing && html`<button class="link-btn" onClick=${() => setEditing(true)}><${Icon} name="pencil" size=${15} /> Edit</button>`}</div>
        ${editing
          ? html`<div class="stack-sm">
              <div class="field"><label for="cn">Name</label><input id="cn" class="input" value=${contact.name} onInput=${(e) => setContact({ ...contact, name: e.target.value })} /></div>
              <div class="field"><label for="cm">Mobile</label><input id="cm" class="input" inputmode="tel" value=${contact.mobile} onInput=${(e) => setContact({ ...contact, mobile: e.target.value })} /></div>
              <div class="field"><label for="ce">Email</label><input id="ce" class="input" type="email" value=${contact.email} onInput=${(e) => setContact({ ...contact, email: e.target.value })} /></div>
              <button class="btn soft" onClick=${saveContact}>Save details</button>
            </div>`
          : html`<dl class="kv"><dt>Name</dt><dd>${db.customer.name}</dd><dt>Mobile</dt><dd>+91 ${db.customer.mobile}</dd><dt>Email</dt><dd>${db.customer.email}</dd></dl>`}
      </div>

      <div class="card stack">
        <div class="section-title">Payment summary</div>
        <dl class="kv">
          <dt>Service fee</dt><dd>${rupees(price.fee)}</dd>
          <dt>Discounts</dt><dd>${price.discount ? `– ${rupees(price.discount)}` : '—'}</dd>
          <dt>Taxes</dt><dd>${price.tax ? rupees(price.tax) : 'Not applicable'}</dd>
          <dt>Other charges</dt><dd>${price.other ? rupees(price.other) : '—'}</dd>
        </dl>
        <div class="divider"></div>
        <div class="row between"><span class="strong">Total payable</span><span class="price">${rupees(price.total)}</span></div>
      </div>

      ${price.total > 0 && html`<div class="stack-sm">
        <div class="section-title">Payment method</div>
        ${METHODS.map((m) => html`<button class=${`opt ${method === m.id ? 'selected' : ''}`} onClick=${() => setMethod(m.id)}>
          <span class="radio"></span><${Icon} name=${m.icon} />${m.label}</button>`)}
        <div class="alert info small"><${Icon} name="lock" size=${18} /><span>Demo mode: this is a simulated payment. No money is collected and no card or bank details are requested.</span></div>
      </div>`}

      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}

      <div class="sticky-cta stack-sm">
        <button class="btn primary block" disabled=${busy || blocked} onClick=${() => submit('success')}>
          ${busy ? html`<span class="spin"></span> Processing…` : price.total > 0 ? `Pay ${rupees(price.total)} (simulated)` : 'Confirm free consultation'}
        </button>
        ${price.total > 0 && html`<button class="link-btn tiny" style="align-self:center" disabled=${busy || blocked} onClick=${() => submit('fail')}>Test: simulate a failed payment</button>`}
      </div>
    </div>
  </div>`;
}

export function Confirmed({ id }) {
  const { db } = useStore();
  const booking = db.bookings.find((b) => b.id === id);
  if (!booking) return html`<div class="page"><${Empty} title="Booking not found." /></div>`;
  const pro = getPerson(booking.proId);
  const sessions = db.sessions.filter((s) => s.bookingId === id).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const payment = db.payments.find((p) => p.id === booking.paymentId);
  const title = booking.type === 'nursing' ? getNursingPackage(booking.packageId).name : getService(booking.serviceId).name;
  const first = sessions[0];
  const viewSchedule = () => {
    const bucket = scheduleBucket(first.date, db.demoClock.date);
    if (first.mode === 'home' && bucket === 'upcoming') { navigate(`/care/plan/${booking.id}`); return; } // nursing is not listed under Upcoming
    setHomeTab(bucket === 'past' ? 'today' : bucket); navigate('/home');
  };
  return html`<div class="page" style="padding-top:28px">
    <div class="center stack-sm">
      <div class="success-badge"><${Icon} name="circle-check" size=${40} /></div>
      <h1 class="page-title">Booking Confirmed!</h1>
      <p class="muted">We've added this to your schedule and care team.</p>
    </div>
    <div class="card stack">
      <div class="row">
        <${Avatar} person=${pro} size=${56} />
        <div class="grow"><div class="strong">${pro.name}</div><div class="small muted">${booking.type === 'nursing' ? 'Newborn Nurse' : pro.designation}</div></div>
      </div>
      <dl class="kv">
        <dt>Booking ID</dt><dd>${booking.id}</dd>
        <dt>Service</dt><dd>${title}</dd>
        <dt>${booking.type === 'nursing' ? 'Care dates' : 'Appointment'}</dt>
        <dd>${booking.type === 'nursing' ? `${fmtRange(booking.start, booking.end)} · ${fmtTimeRange(booking.shiftStart, booking.shiftEnd)}` : `${fmtDate(first.date)} · ${fmtTime(first.start)}`}</dd>
        ${sessions.length > 1 && booking.type !== 'nursing' && html`<dt>Sessions</dt><dd>${sessions.length} scheduled</dd>`}
        <dt>Amount</dt><dd>${rupees(booking.amount)}</dd>
        <dt>Payment status</dt><dd><${StatusChip} status=${booking.paymentStatus} /></dd>
      </dl>
    </div>
    <div class="stack-sm">
      <button class="btn primary block" onClick=${viewSchedule}>View My Schedule</button>
      <button class="btn secondary block" onClick=${() => navigate('/care')}>View My Care Team</button>
      ${payment && html`<button class="btn soft block" onClick=${() => navigate(`/receipt/${payment.id}`)}>View Receipt</button>`}
    </div>
  </div>`;
}

export function Receipt({ id }) {
  const { db } = useStore();
  const p = db.payments.find((x) => x.id === id);
  if (!p) return html`<div><${TopBar} title="Receipt" back="/profile/payments" /><div class="page"><${Empty} title="Receipt not found." /></div></div>`;
  const b = db.bookings.find((x) => x.id === p.bookingId);
  const pro = getPerson(b.proId);
  const title = b.type === 'nursing' ? getNursingPackage(b.packageId).name : getService(b.serviceId).name;
  return html`<div>
    <${TopBar} title="Receipt" back="/profile/payments" />
    <div class="page">
      <div class="card stack">
        <div class="row between"><span class="strong">Cradlewell</span><${StatusChip} status=${p.status} /></div>
        <div class="price" style="font-size:28px">${rupees(p.amount)}</div>
        <dl class="kv">
          <dt>Invoice no.</dt><dd>${p.invoiceNo}</dd>
          <dt>Payment ID</dt><dd>${p.id}</dd>
          <dt>Date</dt><dd>${fmtDate(p.date, 'full')}</dd>
          <dt>Booking ID</dt><dd>${b.id}</dd>
          <dt>Service</dt><dd>${title}</dd>
          <dt>Option</dt><dd>${b.optionLabel}</dd>
          <dt>Professional</dt><dd>${pro.name}</dd>
          <dt>Method</dt><dd>${p.method}</dd>
          <dt>Billed to</dt><dd>${db.customer.name}</dd>
        </dl>
        <div class="alert warn small"><${Icon} name="info" size=${18} /><span>Demo receipt. No money was collected.</span></div>
      </div>
      <button class="btn secondary block" onClick=${() => window.print()}><${Icon} name="file-text" /> Print / save as PDF</button>
    </div>
  </div>`;
}
