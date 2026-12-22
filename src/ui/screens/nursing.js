import { html, useState, useEffect, Icon, Verified, navigate, replace, rupees, goBack } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, LocateButton, OfferPrice } from '../components.js';
import { ProfileSheet } from './pro.js';
import { nursingTarget } from '../../lib/offers.js';
import { nursingPackages, getNursingPackage, getPerson, nurses, packagePrice, swapWhat, shiftOptionsFor } from '../../lib/catalog.js';
import { serviceDates, validateRange, countServiceDays, searchNurses } from '../../lib/nursing.js';
import { nursingRequest, nurseCtx, shiftOption, firstCareDay, nursingDatesError, nurseLimitReached, NURSE_LIMIT_MESSAGE } from '../../lib/bookings.js';
import { fmtDate, fmtTimeRange, fmtRange, fmtDateRuns } from '../../lib/dates.js';
import { SHIFT_OPTIONS, SERVICE_AREAS, SUPPORT } from '../../config.js';
import { servedArea } from '../../lib/areas.js';
import { spotOf } from '../../lib/location.js';

// The first care day (also the default start date) and the package date rules live in lib/bookings.js,
// so paying checks them again.
export { nursingDatesError };

// Book a Nurse, step 1: with or without expert sessions. Then the matching packages.
const NURSE_TYPES = [
  ['nurse', 'Without expert', 'assets/home/illustrations/nurse.jpg', 'heart-handshake'],
  ['expert', 'With expert', 'assets/home/illustrations/expert.jpg', 'stethoscope'],
];
export function NurseType() {
  const { draft, setDraft } = useStore();
  const choose = (type) => { setDraft({ kind: 'nursing', serviceId: draft.serviceId ?? 'newborn-nursing', nurseType: type }); navigate('/book/nursing'); };
  return html`<div>
    <${TopBar} title="Book a Nurse" />
    <div class="page">
      <div class="page-intro">
        <h1 class="page-title" style="font-size:21px">How would you like your care?</h1>
      </div>
      ${NURSE_TYPES.map(([id, title, photo, icon]) => html`<button class=${`card selectable nurse-type ${draft.nurseType === id ? 'selected' : ''}`} onClick=${() => choose(id)}>
        <${TypePhoto} src=${photo} icon=${icon} />
        <span class="grow strong" style="font-size:17px">${title}</span>
        <${Icon} name="chevron-right" size=${20} />
      </button>`)}
    </div>
  </div>`;
}
function TypePhoto({ src, icon }) {
  const [failed, setFailed] = useState(false);
  return failed ? html`<span class="type-photo fallback"><${Icon} name=${icon} size=${34} /></span>` : html`<img class="type-photo" src=${src} alt="" onError=${() => setFailed(true)} />`;
}

export function NursingPackages() {
  const { draft } = useStore();
  const withExpert = draft.nurseType === 'expert';
  const preferred = draft.preferredNurseId && getPerson(draft.preferredNurseId);
  return html`<div>
    <${TopBar} title=${withExpert ? 'Nurse with expert' : 'Newborn nursing'} />
    <div class="page">
      <div class="page-intro">
        <h1 class="page-title" style="font-size:21px">Choose a care package</h1>
      </div>
      ${draft.serviceId === 'advance-nursing' && html`<div class="alert info small"><${Icon} name="info" size=${18} /><span>Booking in advance? Choose a start date close to your expected delivery date. You can change it later with your care coordinator.</span></div>`}
      ${preferred && html`<div class="alert info small"><${Icon} name="heart-handshake" size=${18} /><span>You picked ${preferred.name}. Choose a package and dates to check her availability.</span></div>`}
      <${NursePackageList} withExpert=${withExpert} />
    </div>
  </div>`;
}

// Shown once under the Nurse Only packages: what the nurse does and does not do.
const NURSE_INCLUDED = ['Newborn bathing and hygiene', 'Feeding and burping support', 'Diaper and clothing changes', "Mother's postpartum recovery support",
  "Baby's wellness monitoring", 'Guidance for parents', 'Device-assisted massage for mothers, where appropriate'];
const NURSE_NOT_INCLUDED = ['Household cleaning and chores', 'Cooking for the family', 'Care of other children or family members', 'Manual massage for mothers',
  'Medical diagnosis and prescriptions'];

// Day / Night buttons and that shift's nurse packages. Used on the Book a Nurse screen and in Book Care.
// from: where Back on the dates screen returns to.
export function NursePackageList({ withExpert, from = '/book/nursing' }) {
  const { now, draft, setDraft } = useStore();
  const current = draft.nursing?.packageId;
  // Day or night: each shift has its own packages.
  const [shift, setShift] = useState(draft.nursing?.shiftType === 'night' ? 'night' : 'day');
  const list = nursingPackages(withExpert).filter((p) => p.shiftTypes.includes(shift));
  const pick = (pkg) => {
    const prev = (!draft.extendsBookingId && draft.nursing) || {};
    const shiftType = pkg.shiftTypes.includes(shift) ? shift : pkg.shiftTypes[0];
    // The timing chosen before if this package offers it, else 9 AM / 9 PM, else the package's first timing.
    const offered = shiftOptionsFor(pkg, shiftType);
    const shiftId = (offered.find((s) => s.id === prev.shiftId) ?? offered.find((s) => s.id === (shiftType === 'day' ? 'd-0900' : 'n-2100')) ?? offered[0])?.id;
    // Keep a start date the customer chose before if it still works; otherwise the first possible day.
    const first = firstCareDay(now, { shiftType, shiftId }, pkg);
    const start = prev.start && !validateRange(pkg, prev.start, serviceDates(prev.start, pkg.serviceDays, pkg.weeklyOff).at(-1), now.date, first) ? prev.start : first;
    setDraft({
      kind: 'nursing',
      serviceId: draft.serviceId ?? 'newborn-nursing',
      nurseType: withExpert ? 'expert' : 'nurse',
      nurseBack: from,
      nurseId: null,
      extendsBookingId: null, // a new package, not an extension
      nursing: {
        packageId: pkg.id, start, end: serviceDates(start, pkg.serviceDays, pkg.weeklyOff).at(-1),
        shiftType, shiftId,
        addressId: prev.addressId ?? null, // the care address is required: the customer chooses or adds it on Care dates
      },
    });
    navigate('/book/nursing/dates');
  };
  return html`
    <div class="seg shift-seg" role="tablist" aria-label="Shift">
      ${[['day', 'Day · 8 hrs', 'sun'], ['night', 'Night · 9 hrs', 'moon']].map(([id, label, icon]) => html`<button role="tab" aria-selected=${shift === id} class=${shift === id ? 'active' : ''} onClick=${() => setShift(id)}>
        <${Icon} name=${icon} size=${17} /> ${label}</button>`)}
    </div>
    ${list.length === 0 && html`<div class="alert info small"><${Icon} name="info" size=${18} /><span>No packages here yet. Please check the other option.</span></div>`}
    ${list.map((p) => !p.withExpert ? html`<button class=${`card selectable stack pkg-solo ${p.badge ? 'has-badge' : ''} ${current === p.id ? 'selected' : ''}`} onClick=${() => pick(p)}>
      ${p.badge && html`<span class="chip pkg-badge pkg-corner"><${Icon} name="thumbs-up" size=${13} /> ${p.badge}</span>`}
      <span class="row between pkg-head">
        <span class="strong" style="font-size:17px">${p.name}</span>
        <span class="pkg-total"><span class="pkg-per-day"><${OfferPrice} target=${nursingTarget(p)} scope=${{ packageId: p.id }} price=${packagePrice(p, shift)} per=${p.serviceDays} shift=${shift} stack /></span>
          <span class="small muted"> / ${shift === 'night' ? 'night' : 'day'}</span></span></span>
      ${p.yogaSwap?.length > 0 && html`<span class="tiny muted swap-hint"><${Icon} name="repeat" size=${13} /> Swap the ${swapWhat(p)} for ${p.yogaSwap.map((o) => o.label).join(', or ')}</span>`}
      ${p.demoOnly && html`<span class="demo-tag">Demo only · disabled in production until approved</span>`}
    </button>` : html`<button class=${`card selectable stack ${current === p.id ? 'selected' : ''}`} onClick=${() => pick(p)}>
      <span class="row between pkg-head"><span class="strong" style="font-size:17px">${p.name.replace(/\s*\+\s*Expert$/, '')}</span>
        ${p.badge && html`<span class="chip pkg-badge"><${Icon} name="thumbs-up" size=${13} /> ${p.badge}</span>`}</span>
      <div class="pkg-price">
        <span></span>
        <span class="pkg-total"><span class="pkg-per-day"><${OfferPrice} target=${nursingTarget(p)} scope=${{ packageId: p.id }} price=${packagePrice(p, shift)} per=${p.serviceDays} shift=${shift} stack /></span><span class="small muted"> / ${shift === 'night' ? 'night' : 'day'}</span></span>
      </div>
      <div class="divider"></div>
      <div class="stack-sm small">
        <span class="row" style="gap:8px"><${Icon} name=${shift === 'night' ? 'moon' : 'sun'} size=${16} />${shift === 'night' ? '9 hrs/night' : '8 hrs/day'}</span>
        ${(p.includes ?? []).map((x) => html`<span class="row" style="gap:8px;color:var(--primary)"><${Icon} name=${/yoga/i.test(x) ? 'flower-2' : /night/i.test(x) ? 'moon-star' : 'video'} size=${16} />${x}</span>`)}
      </div>
      ${p.yogaSwap?.length > 0 && html`<span class="tiny muted swap-hint"><${Icon} name="repeat" size=${13} /> Swap the ${swapWhat(p)} for ${p.yogaSwap.map((o) => o.label).join(', or ')}</span>`}
      ${p.demoOnly && html`<span class="demo-tag">Demo only · disabled in production until approved</span>`}
    </button>`)}
    ${!withExpert && list.length > 0 && html`<section class="card nurse-scope" aria-label="What the nurse does">
      <h3>What's included</h3>
      <ul>${NURSE_INCLUDED.map((x) => html`<li><span class="ns-yes"><${Icon} name="circle-check" size=${18} /></span>${x}</li>`)}</ul>
      <div class="divider"></div>
      <h3>What's not included</h3>
      <ul>${NURSE_NOT_INCLUDED.map((x) => html`<li><span class="ns-no"><${Icon} name="circle-minus" size=${18} /></span>${x}</li>`)}</ul>
    </section>`}
  `;
}

export function NursingDates() {
  const { db, now, draft, setNursing, setDb, setDraft } = useStore();
  const n = draft.nursing;
  const [checking, setChecking] = useState(false); // looking up whether we serve the address
  const back = draft.nurseBack ?? '/book/nursing';
  useEffect(() => { if (!n?.packageId) replace(back); }, []);
  const [adding, setAdding] = useState(!db.addresses.length);
  const [addr, setAddr] = useState({ label: 'Home', line1: '', line2: '', area: '', pincode: '' });
  const addrOk = addr.line1.trim() && addr.line2.trim() && addr.area.trim() && /^\d{6}$/.test(addr.pincode.trim());
  if (!n?.packageId) return null;
  const pkg = getNursingPackage(n.packageId);
  const suggestedEnd = n.start ? serviceDates(n.start, pkg.serviceDays, pkg.weeklyOff).at(-1) : null;
  const first = firstCareDay(now, n, pkg);
  const error = nursingDatesError(pkg, n, now, !!draft.extendsBookingId);
  const shift = shiftOption(n.shiftType, n.shiftId);
  const address = db.addresses.find((a) => a.id === n.addressId);
  const days = n.start && n.end && n.end >= n.start ? countServiceDays(n.start, n.end, pkg.weeklyOff) : 0;
  const addrError = !address ? (db.addresses.length ? 'Choose the address where the nurse will come, or add a new one.' : 'Add the address where the nurse will come.') : null;

  const setStart = (v) => setNursing({ start: v, end: v ? serviceDates(v, pkg.serviceDays, pkg.weeklyOff).at(-1) : '' });
  // A timing that has already started today moves a start date of today to the next possible day; a later timing that
  // can still start today (6 PM while it is noon) moves the start back to today when it was the first possible day.
  const pickTiming = (shiftId) => {
    const f = firstCareDay(now, { ...n, shiftId }, pkg);
    const move = n.start && (n.start < f || (n.start === first && f < first));
    setNursing(move ? { shiftId, start: f, end: serviceDates(f, pkg.serviceDays, pkg.weeklyOff).at(-1) } : { shiftId });
  };
  // Not in or near one of our areas: the "not in your area yet" screen instead. A typed address with no listed area
  // name is placed on the map first; when the map cannot place it, the family can go on (the care team checks it).
  const served = async (a) => {
    if (draft.extendsBookingId) return true; // care already given at this home
    let area = servedArea(a);
    if (area === undefined) { setChecking(true); area = servedArea(a, await spotOf(a)); setChecking(false); }
    if (area !== null) return true;
    setDraft({ notServedArea: a.area?.trim() || '' });
    navigate('/book/nursing/not-served');
    return false;
  };
  const saveAddress = async () => {
    if (!addrOk || checking || !(await served(addr))) return;
    const id = `A-${Date.now()}`;
    setDb((d) => ({ ...d, addresses: [...d.addresses, { id, city: 'Bengaluru', ...addr }] }));
    setNursing({ addressId: id });
    setAdding(false);
  };

  return html`<div>
    <${TopBar} title="Care dates" />
    <div class="page">
      <div class="stage-card">
        <span class="strong">${pkg.name}</span>
        <span><${Icon} name=${n.shiftType === 'night' ? 'moon' : 'sun'} size=${16} />${n.shiftType === 'night' ? 'Night shift' : 'Day shift'}</span>
        <span><${Icon} name="credit-card" size=${16} />${draft.extendsBookingId ? rupees(packagePrice(pkg, n.shiftType)) : html`<${OfferPrice} target=${nursingTarget(pkg)} scope=${{ packageId: pkg.id }} price=${packagePrice(pkg, n.shiftType)} shift=${n.shiftType} />`}</span>
      </div>
      <div class="grid2">
        <div class="field"><label for="start">Care start date</label>
          <input id="start" type="date" class="input" min=${first} value=${n.start || ''} onInput=${(e) => setStart(e.target.value)} /></div>
        <div class="field"><label for="end">Care end date</label>
          <input id="end" type="date" class="input" min=${n.start || ''} value=${n.end || ''} onInput=${(e) => setNursing({ end: e.target.value })} /></div>
      </div>
      ${n.end !== suggestedEnd && suggestedEnd && html`<button class="link-btn" style="align-self:flex-start" onClick=${() => setNursing({ end: suggestedEnd })}>Use suggested end date (${fmtDate(suggestedEnd, 'short')})</button>`}
      ${error && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${error}</span></div>`}

      <div class="field"><label>Preferred ${n.shiftType === 'night' ? 'night' : 'day'} shift timings</label>
        <div class="stack-sm">${(draft.extendsBookingId ? SHIFT_OPTIONS[n.shiftType] : shiftOptionsFor(pkg, n.shiftType)).map((s) => html`<button class=${`opt ${n.shiftId === s.id ? 'selected' : ''}`} onClick=${() => pickTiming(s.id)}>
          <span class="radio"></span>${fmtTimeRange(s.start, s.end)}${n.shiftType === 'night' ? html`<span class="muted small">(ends next morning)</span>` : s.end < s.start ? html`<span class="muted small">(ends after midnight)</span>` : ''}</button>`)}</div>
      </div>

      <div class="field"><label>Care address <span class="req" aria-label="required">*</span></label>
        <div class="stack-sm">${db.addresses.map((a) => html`<button class=${`opt ${n.addressId === a.id ? 'selected' : ''}`} onClick=${() => setNursing({ addressId: a.id })}>
          <span class="radio"></span><span class="grow"><span class="strong">${a.label}</span><br/><span class="small muted">${a.line1}, ${a.line2 ? `${a.line2}, ` : ''}${a.area}, ${a.city} ${a.pincode}</span></span></button>`)}</div>
        ${adding
          ? html`<div class="card stack">
              <${LocateButton} setForm=${setAddr} />
              <div class="field"><label for="al">Label</label><input id="al" class="input" value=${addr.label} onInput=${(e) => setAddr({ ...addr, label: e.target.value })} /></div>
              <div class="field"><label for="l1">Flat / house, building *</label><input id="l1" class="input" value=${addr.line1} onInput=${(e) => setAddr({ ...addr, line1: e.target.value })} /></div>
              <div class="field"><label for="l2">Street, landmark *</label><input id="l2" class="input" value=${addr.line2} onInput=${(e) => setAddr({ ...addr, line2: e.target.value })} /></div>
              <div class="grid2">
                <div class="field"><label for="ar">Area *</label><input id="ar" class="input" placeholder="e.g. Whitefield" value=${addr.area} onInput=${(e) => setAddr({ ...addr, area: e.target.value })} /></div>
                <div class="field"><label for="pc">Pincode *</label><input id="pc" class="input" inputmode="numeric" maxlength="6" value=${addr.pincode} onInput=${(e) => setAddr({ ...addr, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></div>
              </div>
              <div class="btn-row">${db.addresses.length > 0 && html`<button class="btn soft" onClick=${() => setAdding(false)}>Cancel</button>`}<button class="btn primary" disabled=${!addrOk || checking} onClick=${saveAddress}>${checking ? html`<span class="spin"></span> Checking…` : 'Save address'}</button></div>
            </div>`
          : html`<button class="link-btn" style="align-self:flex-start" onClick=${() => setAdding(true)}><${Icon} name="plus" size=${16} /> Add a new address</button>`}
        ${addrError && html`<div class="alert info small" role="status"><${Icon} name="map-pin" size=${18} /><span>${addrError}</span></div>`}
      </div>

      <div class="card stack">
        <div class="section-title">Summary</div>
        <dl class="kv">
          <dt>Package</dt><dd>${pkg.name}</dd>
          <dt>Care start</dt><dd>${n.start ? fmtDate(n.start, 'full') : '—'}</dd>
          <dt>Care end</dt><dd>${n.end ? fmtDate(n.end, 'full') : '—'}</dd>
          <dt>Service days</dt><dd>${days}</dd>
          <dt>Shift</dt><dd>${fmtTimeRange(shift.start, shift.end)}</dd>
          <dt>Location</dt><dd>${address ? address.area : '—'}</dd>
          <dt>Total</dt><dd class="strong">${draft.extendsBookingId ? rupees(packagePrice(pkg, n.shiftType)) : html`<${OfferPrice} target=${nursingTarget(pkg)} scope=${{ packageId: pkg.id }} price=${packagePrice(pkg, n.shiftType)} shift=${n.shiftType} />`}</dd>
        </dl>
      </div>
      <div class="sticky-cta">
        <button class="btn primary block" disabled=${!!error || !!addrError || checking} onClick=${async () => { if (await served(address)) navigate('/book/nursing/nurses'); }}>${checking ? html`<span class="spin"></span> Checking the address…` : addrError && !error ? 'Add the care address to continue' : 'Find Available Nurses'}</button>
      </div>
    </div>
  </div>`;
}

// The care address is not in or near an area we serve (src/lib/areas.js).
export function NotServed() {
  const { draft } = useStore();
  const area = draft.notServedArea;
  const tel = SUPPORT.phone.replace(/[^\d+]/g, '');
  return html`<div>
    <${TopBar} title="Care address" />
    <div class="page">
      <div class="card empty">
        <div class="ic"><${Icon} name="map-pin" size=${26} /></div>
        <h2 class="not-served-title">We're not in ${area || 'your area'} yet</h2>
        <div class="muted">Our nurses visit homes in and around the areas below. We're coming to more of Bengaluru very soon.</div>
      </div>
      <section class="card stack-sm" aria-label="Areas we serve">
        <div class="section-title">Areas we serve</div>
        <ul class="area-chips">${SERVICE_AREAS.map((a) => html`<li>${a.name}</li>`)}</ul>
      </section>
      <div class="alert info small" role="note"><${Icon} name="bell" size=${18} />
        <span>Want care at this address? Tell us and we'll let you know when we reach your area:
          ${tel && html` call <a href=${`tel:${tel}`}>${SUPPORT.phone}</a> or`} email <a href=${`mailto:${SUPPORT.email}`}>${SUPPORT.email}</a>.</span></div>
      <div class="stack-sm">
        <button class="btn primary block" onClick=${() => goBack()}>Use a different address</button>
        <button class="btn soft block" onClick=${() => navigate('/')}>Back to home</button>
      </div>
    </div>
  </div>`;
}

export function NurseList() {
  const { db, now, nowMs, draft, setNursing, reserve, toast } = useStore();
  const [profile, setProfile] = useState(null); // the nurse whose profile is open over the list
  const n = draft.nursing;
  const pkg = n?.packageId && getNursingPackage(n.packageId);
  const invalid = !pkg || nursingDatesError(pkg, n, now, !!draft.extendsBookingId);
  // Also when the dates stop being valid while the list is open (e.g. today's shift has just started).
  useEffect(() => {
    if (!invalid) return;
    if (pkg) toast(typeof invalid === 'string' ? invalid : 'Please choose the care dates again.');
    replace(pkg ? '/book/nursing/dates' : '/book/nursing');
  }, [!!invalid]);
  if (invalid) return null;
  const req = nursingRequest(db, n);
  // The customer's own active hold should not hide the nurse from her own search.
  const { available, partial, unavailable } = searchNurses(nurses, req, nurseCtx(db, nowMs, draft.reservationId), pkg);
  const pref = draft.preferredNurseId;
  const first = (a, b) => (b.nurse.id === pref) - (a.nurse.id === pref);
  available.sort(first);
  unavailable.sort(first);
  const ext = draft.extendsBookingId;
  // Extending care: the current nurse only (if free), else the other free nurses; or a different nurse.
  // Unavailable nurses are shown only when no one is free, with when they are free next.
  const choice = ext ? draft.nurseChoice ?? 'same' : null;
  // At most 2 nurses for the same days: when the family is at the limit, only its own nurses are shown (no one else can be picked).
  const full = nurseLimitReached(db, null, req.dates);
  const pickable = full ? available.filter((x) => !nurseLimitReached(db, x.nurse.id, req.dates)) : available;
  const current = pickable.find((x) => x.nurse.id === pref);
  const shown = choice === 'same' ? (current ? [current] : pickable) : choice === 'different' ? pickable.filter((x) => x.nurse.id !== pref) : pickable;
  // Same nurse asked for but not free: their card (with when they are free next) comes first, then the other free nurses.
  const prefBusy = !full && choice === 'same' && !current ? unavailable.find((x) => x.nurse.id === pref && !x.backupDates) : null;
  // Free on the first day but away on some later days: can be picked; we arrange a backup nurse on those days.
  const withBackup = full ? [] : partial.filter((x) => (choice !== 'different' || x.nurse.id !== pref) && !nurseLimitReached(db, x.nurse.id, req.dates));
  const busy = full || shown.length || withBackup.length ? [] : (choice ? unavailable.filter((x) => x.nurse.id !== pref) : unavailable);

  const select = (nurse) => {
    const out = reserve(nurse.id);
    if (out.error) toast(out.error); else navigate('/book/review');
  };
  // Extending care: step 2 of 3, back goes to the extension screen.
  const datesPage = ext ? `/bookings/extend/${ext}` : '/book/nursing/dates';
  const changeTo = (next) => { setNursing({ start: next.start, end: next.end }); navigate(datesPage); };
  const meta = (x) => html`<span class="small muted">${x.qualification} · ${x.experience} years of experience</span>`;
  // A nurse who is not free for these dates: only when they are free next (start date) for this package.
  const busyCard = ({ nurse, next }, mine) => html`<article class="card stack busy-nurse tap-card" style="background:#FCFDFE" onClick=${() => setProfile(nurse)}>
    <div class="row top">
      <${Avatar} person=${nurse} size=${64} />
      <div class="grow stack-sm" style="gap:2px">
        <span class="strong">${nurse.name}</span>
        ${meta(nurse)}
        ${mine && html`<span class="small muted">${nurse.languages.join(', ')}</span>`}
      </div>
    </div>
    ${next && html`<div class="chip lav" style="align-self:flex-start"><${Icon} name="calendar" size=${14} /> Available from ${fmtDate(next.start, 'long')}</div>`}
    <button class="btn soft block" disabled=${!next} onClick=${(e) => { e.stopPropagation(); changeTo(next); }}>${next ? `Change start date to ${fmtDate(next.start, 'short')}` : 'Change Dates'}</button>
  </article>`;

  const card = ({ nurse, backupDates }) => html`<article class="card nurse-card tap-card" onClick=${() => setProfile(nurse)}>
    <div class="nc-head">
      <${Avatar} person=${nurse} size=${60} />
      <div class="grow">
        <div class="nc-name">${nurse.name}${nurse.verified && html`<${Verified} size=${20} />`}</div>
        <div class="nc-tags">
          ${nurse.id === pref && !ext && html`<span class="chip lav">Your pick</span>`}
        </div>
      </div>
    </div>
    <ul class="nc-facts">
      <li><${Icon} name="graduation-cap" size=${16} />${nurse.qualification}</li>
      <li><${Icon} name="award" size=${16} />${nurse.experience} years of experience</li>
      ${nurse.languages?.length > 0 && html`<li><${Icon} name="languages" size=${16} />${nurse.languages.join(', ')}</li>`}
    </ul>
    ${backupDates && html`<div class="backup-days"><${Icon} name="info" size=${15} /><span>${nurse.name} is away on <b>${fmtDateRuns(backupDates)}</b>. We will arrange a backup nurse on ${backupDates.length === 1 ? 'that day' : 'those days'}.</span></div>`}
    <div class="nc-actions">
      <button class="btn primary block" onClick=${(e) => { e.stopPropagation(); select(nurse); }}>Select nurse</button>
    </div>
  </article>`;

  return html`<div>
    <${TopBar} title=${ext ? 'Select nurse' : 'Choose your nurse'} />
    <div class="page">
      <div class="stage-card">
        <span class="strong">${pkg.name}</span>
        <span><${Icon} name="calendar" size=${16} />${fmtRange(n.start, n.end)}</span>
        <span><${Icon} name="clock" size=${16} />${fmtTimeRange(req.shiftStart, req.shiftEnd)}</span>
      </div>

      ${full && html`<div class="limit-note" role="alert"><${Icon} name="info" size=${20} /><div><div class="strong">Nurse limit reached</div><div>${NURSE_LIMIT_MESSAGE}</div></div></div>`}
      ${prefBusy && html`<div class="section-title">Your current nurse</div>${busyCard(prefBusy, true)}`}
      ${shown.length > 0 && html`<div class="section-title" style=${prefBusy ? 'margin-top:8px' : ''}>${choice === 'same' && current ? 'Your nurse is available' : prefBusy ? `Other available nurses (${shown.length})` : `Available nurses (${shown.length})`}</div>`}
      ${shown.length === 0 && !full && !withBackup.length && html`<div class="card muted small">No nurse is free for every day of these dates. See when each nurse is free next, or change your dates.</div>`}
      ${shown.map(card)}
      ${withBackup.length > 0 && html`<div class="section-title" style=${shown.length ? 'margin-top:8px' : ''}>Available with a backup nurse (${withBackup.length})</div>`}
      ${withBackup.map(card)}

      ${busy.length > 0 && html`<div class="section-title" style="margin-top:8px">Unavailable for your dates (${busy.length})</div>`}
      ${busy.map((x) => busyCard(x))}
    </div>
    ${profile && html`<${ProfileSheet} person=${profile} onClose=${() => setProfile(null)} />`}
  </div>`;
}
