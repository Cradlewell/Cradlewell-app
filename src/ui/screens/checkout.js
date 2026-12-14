import { html, useState, useEffect, Icon, navigate, replace, rupees, goBack } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty, StatusChip, LocateButton } from '../components.js';
import { getPerson, getService, getConsultOption, getNursingPackage, getPregnancyPackage, pregnancySelection, bookingTitle } from '../../lib/catalog.js';
import { nursingRequest, nurseCtx, priceSummary, COORDINATOR_ID, nursingDatesError } from '../../lib/bookings.js';
import { withOffer, nursingTarget } from '../../lib/offers.js';
import { validateNurseBooking } from '../../lib/nursing.js';
import { fmtDate, fmtTime, fmtTimeRange, fmtRange } from '../../lib/dates.js';
import { setBookingsTab } from './bookings.js';
import { authConfig } from '../../lib/sync.js';
import { invoiceHtml, invoiceDocument, INVOICE_CSS } from '../../lib/invoice.js';
import { COMPANY } from '../../config.js';

export function Review() {
  const { db, now, nowMs, draft, pay, releaseHold, apiBase, setDb, setDraft } = useStore();
  const [addr, setAddr] = useState({ label: 'Home', line1: '', line2: '', area: '', pincode: '' });
  const [real, setReal] = useState(false); // Razorpay is set up on the server: a real payment, no demo choices
  useEffect(() => { if (apiBase) authConfig(apiBase).then((c) => setReal(!!c.razorpay)).catch(() => {}); }, []);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false); // the new billing address form, when the family already has addresses
  const [error, setError] = useState(null);

  const isNursing = draft.kind === 'nursing';
  const isPackage = draft.kind === 'package';
  const pkg = isPackage ? getPregnancyPackage(draft.packageId) : null;
  const sel = pkg ? pregnancySelection(pkg, draft.picks) : null; // the sessions the family chose
  const ready = isPackage ? !!pkg && !sel.error : isNursing ? draft.nursing && draft.nurseId : draft.proId && draft.optionId && draft.time;
  useEffect(() => { if (!ready) replace('/book'); }, []);
  if (!ready) return null;

  const pro = getPerson(isPackage ? COORDINATOR_ID : isNursing ? draft.nurseId : draft.proId);
  let amount; let summary; let checks = null; let expired = false; let secondsLeft = 0; let deal = null;

  if (isPackage) {
    amount = sel.amount;
    deal = withOffer(db, now.date, 'pregnancy-care', sel.amount);
    summary = html`<div class="pkg-card">
      <div class="pkg-head">
        <span class="pkg-icon"><${Icon} name="heart-handshake" size=${26} /></span>
        <div><div class="pkg-eyebrow">Pregnancy Care</div><div class="pkg-name">${pkg.name.replace(/ Pregnancy Care$/, ' Package')}</div></div>
      </div>
      <div class="pkg-body">
        <div class="strong">What's included</div>
        ${sel.includes.map((i) => { const sv = getService(i.serviceId); return html`<div class="pkg-item">
          <span class="pkg-item-icon"><${Icon} name=${sv?.icon ?? 'check'} size=${18} /></span>
          <span class="grow">${sv?.name ?? i.serviceId}</span>
          <span class="pkg-count">${i.sessions} session${i.sessions === 1 ? '' : 's'}</span>
        </div>`; })}
        <div class="pkg-tile"><${Icon} name="calendar" size=${20} /><div class="pkg-tile-num">${pkg.validityDays} days</div><div class="small muted">Package validity</div></div>
      </div>
    </div>`;
  } else if (isNursing) {
    const req = nursingRequest(db, draft.nursing);
    const pkg = getNursingPackage(draft.nursing.packageId);
    const hold = db.reservations.find((r) => r.id === draft.reservationId);
    expired = !hold || hold.status !== 'active' || hold.expiresAt <= nowMs;
    secondsLeft = hold ? Math.max(0, Math.round((hold.expiresAt - nowMs) / 1000)) : 0;
    checks = validateNurseBooking(pro, req, nurseCtx(db, nowMs, draft.reservationId));
    amount = req.price;
    deal = draft.extendsBookingId ? null : withOffer(db, now.date, nursingTarget(pkg), req.price, req.shiftType);
    summary = html`<dl class="kv">
      <dt>Package</dt><dd>${pkg.name}</dd>
      <dt>Care start</dt><dd>${fmtDate(req.start, 'full')}</dd>
      <dt>Care end</dt><dd>${fmtDate(req.end, 'full')}</dd>
      <dt>Service days</dt><dd>${req.dates.length} (Sundays off)</dd>
      <dt>Shift timings</dt><dd>${fmtTimeRange(req.shiftStart, req.shiftEnd)}</dd>
      <dt>Care address</dt><dd>${req.address.line1}, ${req.address.line2 ? `${req.address.line2}, ` : ''}${req.address.area}, ${req.address.city} ${req.address.pincode}</dd>
    </dl>`;
  } else {
    const option = getConsultOption(draft.serviceId, draft.optionId, getPerson(draft.proId));
    const service = getService(draft.serviceId);
    amount = option.price;
    deal = withOffer(db, now.date, draft.serviceId, option.price);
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

  const price = priceSummary(amount, deal?.discount ?? 0);
  // The care dates are checked again: the first shift may have started while the family was paying.
  const datesError = isNursing ? nursingDatesError(getNursingPackage(draft.nursing.packageId), draft.nursing, now) : null;
  // The invoice is billed to an address: nurse care uses its care address; anything else paid needs one. The family picks
  // one of their saved addresses (draft.billingAddressId, default the first) or adds a new one here.
  const billing = !isNursing && price.total > 0;
  const needAddress = billing && !db.addresses.length;
  const billTo = db.addresses.find((a) => a.id === draft.billingAddressId) ?? db.addresses[0];
  const addrOk = addr.line1.trim() && addr.line2.trim() && addr.area.trim() && /^\d{6}$/.test(addr.pincode.trim());
  const saveAddress = () => {
    if (!addrOk) return;
    const id = `A-${Date.now()}`;
    setDb((d) => ({ ...d, addresses: [...d.addresses, { id, city: 'Bengaluru', ...addr }] }));
    setDraft({ billingAddressId: id });
    setAdding(false); setAddr({ label: 'Home', line1: '', line2: '', area: '', pincode: '' });
  };
  const addrLine = (a) => [a.line1, a.line2, a.area, a.city, a.pincode].filter(Boolean).join(', ');
  const blocked = (isNursing && (!!datesError || checks.some((c) => !c.ok))) || needAddress;
  const back = () => { if (isNursing) { releaseHold(); navigate('/book/nursing/nurses'); } else goBack(); };

  const submit = (outcome) => {
    setError(null);
    setBusy(true);
    // Cal.com expert: the server books the expert's real calendar only when this payment goes through,
    // so a failed or refused payment never takes the time. Cal.com emails the customer and the expert.
    setTimeout(async () => {
      const out = await pay('UPI', outcome); // with Razorpay the method is the one the family used there
      setBusy(false);
      if (out.error) setError(out.error);
      else replace(`/book/confirmed/${out.booking.id}`);
    }, real ? 0 : 900);
  };

  return html`<div>
    <${TopBar} title=${amount > 0 ? 'Review & pay' : 'Review & confirm'} onBack=${back} />
    <div class="page">
      ${isPackage ? summary : html`<div class="card stack">
        <div class="row">
          <${Avatar} person=${pro} size=${56} />
          <div class="grow"><div class="strong">${pro.name}</div><div class="small muted">${isNursing ? 'Newborn Nurse' : pro.designation}</div></div>
        </div>
        ${summary}
      </div>`}

      ${datesError && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} />
        <span>${datesError} <button class="link-btn" style="padding:0;min-height:0" onClick=${() => { releaseHold(); navigate('/book/nursing/dates'); }}>Change the dates</button></span></div>`}
      ${isNursing && checks.some((c) => !c.ok) && html`<div class="card stack-sm"><div class="strong small">Availability checks</div>
        <div class="check-list">${checks.map((c) => html`<div style=${`color:${c.ok ? 'var(--ok)' : 'var(--bad)'}`}><${Icon} name=${c.ok ? 'check' : 'x'} size=${16} />${c.label}</div>`)}</div></div>`}
      ${isNursing && !checks.some((c) => !c.ok) && html`<div class="row small" style="color:var(--ok);gap:6px"><${Icon} name="shield-check" size=${18} />Availability verified for all ${nursingRequest(db, draft.nursing).dates.length} shifts.</div>`}

      ${billing && !needAddress && html`<div class="card stack-sm">
        <div class="section-title">Billing address</div>
        <div class="stack-sm" role="radiogroup" aria-label="Billing address">${db.addresses.map((a) => html`<button role="radio" aria-checked=${a.id === billTo.id}
          class=${`opt ${a.id === billTo.id ? 'selected' : ''}`} onClick=${() => setDraft({ billingAddressId: a.id })}>
          <${Icon} name="map-pin" size=${18} /><span class="grow"><span class="strong small">${a.label || 'Address'}</span><br/><span class="small muted">${addrLine(a)}</span></span>
          ${a.id === billTo.id && html`<${Icon} name="check" size=${18} />`}</button>`)}</div>
        ${!adding && html`<button class="link-btn small" style="align-self:flex-start" onClick=${() => setAdding(true)}><${Icon} name="plus" size=${16} />Add a new address</button>`}
      </div>`}
      ${(needAddress || adding) && html`<div class="card stack">
        <div><div class="section-title">${adding ? 'New billing address' : 'Billing address'} <span class="req" aria-label="required">*</span></div>
        <p class="small muted">Shown on your invoice and saved to your profile.</p></div>
        <${LocateButton} setForm=${setAddr} />
        <div class="field"><label for="bl1">Flat / house, building *</label><input id="bl1" class="input" value=${addr.line1} onInput=${(e) => setAddr({ ...addr, line1: e.target.value })} /></div>
        <div class="field"><label for="bl2">Street, landmark *</label><input id="bl2" class="input" value=${addr.line2} onInput=${(e) => setAddr({ ...addr, line2: e.target.value })} /></div>
        <div class="grid2">
          <div class="field"><label for="bar">Area *</label><input id="bar" class="input" placeholder="e.g. Whitefield" value=${addr.area} onInput=${(e) => setAddr({ ...addr, area: e.target.value })} /></div>
          <div class="field"><label for="bpc">Pincode *</label><input id="bpc" class="input" inputmode="numeric" maxlength="6" value=${addr.pincode} onInput=${(e) => setAddr({ ...addr, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></div>
        </div>
        <div class="row" style="gap:8px">${adding && html`<button class="btn" onClick=${() => setAdding(false)}>Cancel</button>`}<button class="btn primary grow" disabled=${!addrOk} onClick=${saveAddress}>Save address</button></div>
      </div>`}

      ${amount > 0 && html`<div class="card stack">
        <div class="section-title">Payment summary</div>
        <dl class="kv">
          <dt>Service fee</dt><dd>${rupees(price.fee)}</dd>
          <dt>Discounts</dt><dd>${price.discount ? html`<span class="offer-text">– ${rupees(price.discount)}</span><br/><span class="small muted">${deal.offer.title}</span>` : '—'}</dd>
          <dt>Taxes</dt><dd>${COMPANY.gstRate ? `Included (GST ${COMPANY.gstRate}%)` : 'Not applicable'}</dd>
          <dt>Other charges</dt><dd>${price.other ? rupees(price.other) : '—'}</dd>
        </dl>
        <div class="divider"></div>
        <div class="row between"><span class="strong">Total payable</span><span class="price">${rupees(price.total)}</span></div>
      </div>`}

      ${isNursing && !expired && html`<div class="alert warn small"><${Icon} name="hourglass" size=${18} />
        <span>${pro.name} is held for you for <strong>${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}</strong>. Complete payment to confirm.</span></div>`}
      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}

      ${isNursing && expired && !busy ? html`<div class="sticky-cta">
        <button class="btn primary block" onClick=${() => navigate('/book/nursing/nurses')}>Select nurse</button>
      </div>` : html`<div class="sticky-cta stack-sm">
        <button class="btn primary block" disabled=${busy || blocked} onClick=${() => submit('success')}>
          ${busy ? html`<span class="spin"></span> Processing…` : price.total > 0 ? `Pay ${rupees(price.total)}${real ? '' : ' (simulated)'}` : 'Confirm free consultation'}
        </button>
        ${price.total > 0 && !real && html`<button class="link-btn tiny" style="align-self:center" disabled=${busy || blocked} onClick=${() => submit('fail')}>Test: simulate a failed payment</button>`}
      </div>`}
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
      ${!isPackage && html`<div class="row">
        <${Avatar} person=${pro} size=${56} />
        <div class="grow"><div class="strong">${pro.name}</div><div class="small muted">${booking.type === 'nursing' ? 'Newborn Nurse' : pro.designation}</div></div>
      </div>`}
      <dl class="kv">
        <dt>Booking ID</dt><dd>${booking.id}</dd>
        <dt>Service</dt><dd>${title}</dd>
        <dt>${booking.type === 'nursing' ? 'Care dates' : isPackage ? 'Sessions' : 'Appointment'}</dt>
        <dd>${isPackage ? 'Choose your times in My Bookings' : booking.type === 'nursing' ? `${fmtRange(booking.start, booking.end)} · ${fmtTimeRange(booking.shiftStart, booking.shiftEnd)}` : `${fmtDate(first.date)} · ${fmtTime(first.start)}`}</dd>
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
    <${ConfirmedButtons} />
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
  const b = p && db.bookings.find((x) => x.id === p.bookingId);
  if (!b) return html`<div><${TopBar} title="Invoice" /><div class="page"><${Empty} title="Invoice not found." /></div></div>`;
  // As saved when paid (see the pay action on the server); older bookings fall back to today's details.
  const ba = b.billingAddress;
  const data = { p, title: ba?.title || bookingTitle(b), customer: { ...db.customer, ...(ba?.name && { name: ba.name }) },
    address: ba?.line1 || ba?.area ? ba : b.address ?? db.addresses?.[0] };
  return html`<div>
    <${TopBar} title="Invoice" />
    <div class="page">
      <div class="card" dangerouslySetInnerHTML=${{ __html: `<style>${INVOICE_CSS}</style>${invoiceHtml(data)}` }}></div>
      <button class="btn secondary block" onClick=${() => printReceipt(data)}><${Icon} name="file-text" /> Print / save as PDF</button>
    </div>
  </div>`;
}

// The invoice as its own small document, so only the invoice is printed (not the app around it).
// Phone (Expo Go): the WebView cannot print, so the app's native print screen is used (it can also save a PDF).
// Browser: printed from a hidden frame.
function printReceipt(data) {
  const doc = invoiceDocument(data);
  if (window.ReactNativeWebView) { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'print', html: doc })); return; }
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(frame);
  frame.contentDocument.open(); frame.contentDocument.write(doc); frame.contentDocument.close();
  setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 1000); }, 100);
}
