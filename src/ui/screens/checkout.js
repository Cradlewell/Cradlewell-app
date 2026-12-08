import { html, useState, useEffect, Icon, navigate, replace, rupees } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty, StatusChip, SampleTag, Steps } from '../components.js';
import { EXTEND_STEPS } from './nursing-care.js';
import { getPerson, getService, getConsultOption, getNursingPackage, getPregnancyPackage, bookingTitle, includeText } from '../../lib/catalog.js';
import { nursingRequest, nurseCtx, priceSummary, COORDINATOR_ID, nursingDatesError } from '../../lib/bookings.js';
import { validateNurseBooking } from '../../lib/nursing.js';
import { fmtDate, fmtTime, fmtTimeRange, fmtRange } from '../../lib/dates.js';
import { setBookingsTab } from './bookings.js';

const METHODS = [
  { id: 'UPI', icon: 'smartphone', label: 'UPI' },
  { id: 'Card', icon: 'credit-card', label: 'Credit / debit card' },
  { id: 'Net banking', icon: 'landmark', label: 'Net banking' },
];

export function Review() {
  const { db, now, nowMs, draft, pay, releaseHold } = useStore();
  const [method, setMethod] = useState('UPI');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const isNursing = draft.kind === 'nursing';
  const isPackage = draft.kind === 'package';
  const pkg = isPackage ? getPregnancyPackage(draft.packageId) : null;
  const ready = isPackage ? !!pkg : isNursing ? draft.nursing && draft.nurseId : draft.proId && draft.optionId && draft.time;
  useEffect(() => { if (!ready) replace('/book'); }, []);
  if (!ready) return null;

  const pro = getPerson(isPackage ? COORDINATOR_ID : isNursing ? draft.nurseId : draft.proId);
  let amount; let summary; let checks = null; let expired = false; let secondsLeft = 0;

  if (isPackage) {
    amount = pkg.price;
    summary = html`<dl class="kv">
      <dt>Package</dt><dd>${pkg.name}</dd>
      <dt>Includes</dt><dd>${pkg.includes.map((i) => html`<div>${includeText(i)}</div>`)}</dd>
      <dt>Sessions</dt><dd>${pkg.includes.reduce((a, i) => a + i.sessions, 0)} online sessions</dd>
      <dt>Valid for</dt><dd>${pkg.validityDays} days from today</dd>
    </dl>`;
  } else if (isNursing) {
    const req = nursingRequest(db, draft.nursing);
    const pkg = getNursingPackage(draft.nursing.packageId);
    const hold = db.reservations.find((r) => r.id === draft.reservationId);
    expired = !hold || hold.status !== 'active' || hold.expiresAt <= nowMs;
    secondsLeft = hold ? Math.max(0, Math.round((hold.expiresAt - nowMs) / 1000)) : 0;
    checks = validateNurseBooking(pro, req, nurseCtx(db, nowMs, draft.reservationId));
    amount = req.price;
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
      <dt>Mode</dt><dd>${pro.calUrl ? 'Online · link sent by email' : 'Online · Google Meet'}</dd>
      ${option.sessions > 1 && html`<dt>Last session</dt><dd>${fmtDate(sessions[sessions.length - 1].date, 'long')}</dd>`}
      ${pro.calUrl && html`<dt>Booked as</dt><dd>${[db.customer.name, db.customer.mobile, db.customer.email].filter(Boolean).join(' · ')}</dd>`}
    </dl>`;
  }

  const price = priceSummary(amount);
  // The care dates are checked again: the first shift may have started while the family was paying.
  const datesError = isNursing ? nursingDatesError(getNursingPackage(draft.nursing.packageId), draft.nursing, now) : null;
  const blocked = isNursing && (expired || !!datesError || checks.some((c) => !c.ok));
  const back = () => { if (isNursing) { releaseHold(); navigate('/book/nursing/nurses'); } else history.back(); };

  const submit = (outcome) => {
    setError(null);
    setBusy(true);
    // Cal.com expert: the server books the expert's real calendar only when this payment goes through,
    // so a failed or refused payment never takes the time. Cal.com emails the customer and the expert.
    setTimeout(async () => {
      const out = await pay(method, outcome);
      setBusy(false);
      if (out.error) setError(out.error);
      else replace(`/book/confirmed/${out.booking.id}`);
    }, 900);
  };

  return html`<div>
    <${TopBar} title=${amount > 0 ? 'Review & pay' : 'Review & confirm'} onBack=${back} />
    <div class="page">
      ${draft.extendsBookingId && html`<${Steps} steps=${EXTEND_STEPS} current=${2} />`}
      <div class="card stack">
        <div class="row">
          <${Avatar} person=${pro} size=${56} />
          <div class="grow"><div class="strong">${pro.name}</div><div class="small muted">${isPackage ? 'Your care coordinator' : isNursing ? 'Newborn Nurse' : pro.designation}</div><${SampleTag} person=${pro} /></div>
        </div>
        ${summary}
      </div>
      ${isPackage && html`<div class="alert info small"><${Icon} name="calendar-clock" size=${18} /><span>After payment, choose a date and time for each consultation from Home or My Bookings. ${pro.name} will call you to arrange any yoga classes.</span></div>`}

      ${isNursing && !expired && html`<div class="alert warn small"><${Icon} name="hourglass" size=${18} />
        <span>${pro.name} is held for you for <strong>${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}</strong>. Complete payment to confirm.</span></div>`}
      ${isNursing && expired && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} />
        <span>The hold on ${pro.name} has ended. <button class="link-btn" style="padding:0;min-height:0" onClick=${() => navigate('/book/nursing/nurses')}>Select the nurse again</button></span></div>`}
      ${datesError && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} />
        <span>${datesError} <button class="link-btn" style="padding:0;min-height:0" onClick=${() => { releaseHold(); navigate('/book/nursing/dates'); }}>Change the dates</button></span></div>`}
      ${isNursing && checks.some((c) => !c.ok) && html`<div class="card stack-sm"><div class="strong small">Availability checks</div>
        <div class="check-list">${checks.map((c) => html`<div style=${`color:${c.ok ? 'var(--ok)' : 'var(--bad)'}`}><${Icon} name=${c.ok ? 'check' : 'x'} size=${16} />${c.label}</div>`)}</div></div>`}
      ${isNursing && !checks.some((c) => !c.ok) && html`<div class="row small" style="color:var(--ok);gap:6px"><${Icon} name="shield-check" size=${18} />Availability verified for all ${nursingRequest(db, draft.nursing).dates.length} shifts.</div>`}

      ${amount > 0 && html`<div class="card stack">
        <div class="section-title">Payment summary</div>
        <dl class="kv">
          <dt>Service fee</dt><dd>${rupees(price.fee)}</dd>
          <dt>Discounts</dt><dd>${price.discount ? `– ${rupees(price.discount)}` : '—'}</dd>
          <dt>Taxes</dt><dd>${price.tax ? rupees(price.tax) : 'Not applicable'}</dd>
          <dt>Other charges</dt><dd>${price.other ? rupees(price.other) : '—'}</dd>
        </dl>
        <div class="divider"></div>
        <div class="row between"><span class="strong">Total payable</span><span class="price">${rupees(price.total)}</span></div>
      </div>`}

      ${price.total > 0 && html`<div class="stack-sm">
        <div class="section-title">Payment method</div>
        ${METHODS.map((m) => html`<button class=${`opt ${method === m.id ? 'selected' : ''}`} onClick=${() => setMethod(m.id)}>
          <span class="radio"></span><${Icon} name=${m.icon} />${m.label}</button>`)}
        <div class="alert info small"><${Icon} name="lock" size=${18} /><span>Demo mode: this is a simulated payment. No money is collected and no card or bank details are requested.</span></div>
      </div>`}

      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}

      <p class="tiny muted agree">By continuing, you agree to our <button class="link-inline" onClick=${() => navigate('/profile/terms')}>Terms & Conditions</button>, <button class="link-inline" onClick=${() => navigate('/profile/privacy')}>Privacy Policy</button> and <button class="link-inline" onClick=${() => navigate('/profile/refunds')}>Cancellation & Refund Policy</button>.</p>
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
  const title = bookingTitle(booking);
  const first = sessions[0];
  const isPackage = booking.type === 'package';
  const viewSchedule = () => { setBookingsTab('upcoming'); navigate('/bookings'); }; // sessions and nursing packages are both in My Bookings > Upcoming
  return html`<div class="page" style="padding-top:28px">
    <div class="center stack-sm">
      <div class="success-badge"><${Icon} name="circle-check" size=${40} /></div>
      <h1 class="page-title">Booking Confirmed!</h1>
      <p class="muted">We've added this to your schedule.</p>
      ${first?.calUid && db.customer.email && html`<p class="small muted">Confirmation and meeting link sent to <strong>${db.customer.email}</strong>.</p>`}
    </div>
    <div class="card stack">
      <div class="row">
        <${Avatar} person=${pro} size=${56} />
        <div class="grow"><div class="strong">${pro.name}</div><div class="small muted">${isPackage ? 'Your care coordinator' : booking.type === 'nursing' ? 'Newborn Nurse' : pro.designation}</div></div>
      </div>
      <dl class="kv">
        <dt>Booking ID</dt><dd>${booking.id}</dd>
        <dt>Service</dt><dd>${title}</dd>
        <dt>${booking.type === 'nursing' ? 'Care dates' : isPackage ? 'Sessions' : 'Appointment'}</dt>
        <dd>${isPackage ? `${booking.sessionsTotal} online sessions · choose your times in My Bookings` : booking.type === 'nursing' ? `${fmtRange(booking.start, booking.end)} · ${fmtTimeRange(booking.shiftStart, booking.shiftEnd)}` : `${fmtDate(first.date)} · ${fmtTime(first.start)}`}</dd>
        ${sessions.length > 1 && booking.type === 'consult' && html`<dt>Sessions</dt><dd>${sessions.length} scheduled</dd>`}
        <dt>Amount</dt><dd>${rupees(booking.amount)}</dd>
        <dt>Payment status</dt><dd><${StatusChip} status=${booking.paymentStatus} /></dd>
      </dl>
    </div>
    <div class="stack-sm">
      <button class="btn primary block" onClick=${viewSchedule}>View My Bookings</button>
      ${payment && html`<button class="btn soft block" onClick=${() => navigate(`/receipt/${payment.id}`)}>View Receipt</button>`}
    </div>
  </div>`;
}

// After the family schedules a session included in a package (or a set of yoga classes): the same
// "Booking Confirmed!" card with the service, date and time, then View My Bookings and Go to Home.
export function ScheduledConfirmed({ id }) {
  const { db } = useStore();
  // Several sessions booked one after another (after a yoga swap): one card each.
  if (id.includes(',')) return html`<${ScheduledMany} ids=${id.split(',')} />`;
  const first = db.sessions.find((s) => s.id === id);
  if (!first) return html`<div class="page"><${Empty} title="Booking not found." /></div>`;
  // Sessions booked together share an id prefix (CW-S-<n>-1, -2 ...): a set of yoga classes.
  const prefix = id.replace(/-\d+$/, '-');
  const set = db.sessions.filter((s) => s.id.startsWith(prefix) && s.status !== 'cancelled').sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const pro = getPerson(first.proId);
  const many = set.length > 1;
  return html`<div class="page" style="padding-top:28px">
    <div class="center stack-sm">
      <div class="success-badge"><${Icon} name="circle-check" size=${40} /></div>
      <h1 class="page-title">Booking Confirmed!</h1>
      <p class="muted">We've added this to your schedule.</p>
    </div>
    <div class="card stack">
      <div class="row">
        <${Avatar} person=${pro} size=${56} />
        <div class="grow"><div class="strong">${pro.name}</div><div class="small muted">${pro.designation}</div></div>
      </div>
      <dl class="kv">
        <dt>Service</dt><dd>${first.private ? first.title : getService(first.serviceId)?.name ?? first.title}</dd>
        <dt>${many ? 'Dates' : 'Date'}</dt><dd>${many ? html`${set.map((s) => html`<div>${fmtDate(s.date)}</div>`)}` : fmtDate(first.date, 'full')}</dd>
        <dt>Time</dt><dd>${fmtTimeRange(first.start, first.end)}${many ? ' (every class)' : ''}</dd>
      </dl>
    </div>
    <div class="stack-sm">
      <button class="btn primary block" onClick=${() => { setBookingsTab('upcoming'); navigate('/bookings'); }}>View My Bookings</button>
      <button class="btn soft block" onClick=${() => navigate('/home')}>Go to Home</button>
    </div>
  </div>`;
}

const ConfirmedButtons = () => html`<div class="stack-sm">
  <button class="btn primary block" onClick=${() => { setBookingsTab('upcoming'); navigate('/bookings'); }}>View My Bookings</button>
  <button class="btn soft block" onClick=${() => navigate('/home')}>Go to Home</button>
</div>`;

function ScheduledMany({ ids }) {
  const { db } = useStore();
  const list = ids.map((x) => db.sessions.find((s) => s.id === x)).filter(Boolean);
  return html`<div class="page" style="padding-top:28px">
    <div class="center stack-sm">
      <div class="success-badge"><${Icon} name="circle-check" size=${40} /></div>
      <h1 class="page-title">Booking Confirmed!</h1>
      <p class="muted">We've added ${list.length === 1 ? 'this' : `these ${list.length} sessions`} to your schedule.</p>
    </div>
    ${list.map((s) => { const pro = getPerson(s.proId); return html`<div class="card stack">
      <div class="row">
        <${Avatar} person=${pro} size=${56} />
        <div class="grow"><div class="strong">${pro.name}</div><div class="small muted">${pro.designation}</div></div>
      </div>
      <dl class="kv">
        <dt>Service</dt><dd>${s.private ? s.title : getService(s.serviceId)?.name ?? s.title}</dd>
        <dt>Date</dt><dd>${fmtDate(s.date, 'full')}</dd>
        <dt>Time</dt><dd>${fmtTimeRange(s.start, s.end)}</dd>
      </dl>
    </div>`; })}
    <${ConfirmedButtons} />
  </div>`;
}

export function Receipt({ id }) {
  const { db } = useStore();
  const p = db.payments.find((x) => x.id === id);
  if (!p) return html`<div><${TopBar} title="Receipt" back="/profile/payments" /><div class="page"><${Empty} title="Receipt not found." /></div></div>`;
  const b = db.bookings.find((x) => x.id === p.bookingId);
  const pro = getPerson(b.proId);
  const title = bookingTitle(b);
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
      </div>
      <button class="btn secondary block" onClick=${() => printReceipt({ p, b, pro, title, customer: db.customer })}><${Icon} name="file-text" /> Print / save as PDF</button>
    </div>
  </div>`;
}

// Receipt as its own small document, so only the receipt is printed (not the app around it).
// Phone (Expo Go): the WebView cannot print, so the app's native print screen is used (it can also save a PDF).
// Browser: printed from a hidden frame.
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function receiptHtml({ p, b, pro, title, customer }) {
  const rows = [['Invoice no.', p.invoiceNo], ['Payment ID', p.id], ['Date', fmtDate(p.date, 'full')], ['Booking ID', b.id], ['Service', title],
    ['Option', b.optionLabel], ['Professional', pro.name], ['Method', p.method], ['Status', p.status], ['Billed to', customer.name]]
    .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Receipt ${esc(p.invoiceNo)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1A1E2B;margin:32px;max-width:560px}
h1{font-size:22px;margin:0 0 4px;color:#5878DF}.sub{color:#646978;margin:0 0 24px}.amt{font-size:32px;font-weight:700;margin:0 0 20px}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:9px 0;border-bottom:1px solid #E1E4EE;font-size:14px}th{color:#646978;font-weight:500;width:40%}
</style></head><body>
<h1>Cradlewell</h1><p class="sub">Payment receipt</p><div class="amt">${esc(rupees(p.amount))}</div><table>${rows}</table>
</body></html>`;
}

function printReceipt(data) {
  const doc = receiptHtml(data);
  if (window.ReactNativeWebView) { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'print', html: doc })); return; }
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(frame);
  frame.contentDocument.open(); frame.contentDocument.write(doc); frame.contentDocument.close();
  setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 1000); }, 100);
}
