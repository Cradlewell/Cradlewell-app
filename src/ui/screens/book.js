import { html, useState, useEffect, Icon, navigate, replace, rupees } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, DateStrip, MonthCalendar, Empty, ProLine } from '../components.js';
import {
  stageLabel, eligibleServices, getService, rules, pregnancyPackages, laterPregnancyPackages, includeText, expertsForService, consultOptions, getConsultOption, getPerson, isEnquiryOnly,
  professionals,
} from '../../lib/catalog.js';
import { dayStatus, daySlots, nextAvailableSlot, proposeProgramme, slotState } from '../../lib/slots.js';
import { expertCtx } from '../../lib/bookings.js';
import { fmtDate, fmtTime, fmtTimeRange, addDays, diffDays } from '../../lib/dates.js';
import { EXPERT_AVAILABILITY_WINDOW_DAYS } from '../../config.js';
import { useStartConsult } from './pro.js';
import { useCalSlots, calDayStatus } from '../cal.js';
import { NursePackageList } from './nursing.js';

// ---------- Book Care: one page ----------
// Four cards. Each opens its own screen: Pregnancy Care asks the month and shows that month's packages, Nurse + Experts
// and Nurse Only show the Day / Night packages (/book/care/:choice), Expert Consultation opens the experts list.
const BOOK_CHOICES = [
  ['pregnancy', 'Pregnancy Care', 'Personalised pregnancy support', 'heart'],
  ['nurse-expert', 'Nurse + Experts', 'Nursing and specialist support', 'heart-handshake'],
  ['nurse', 'Nurse Only', 'In-home nursing care', 'heart-pulse'],
  ['experts', 'Expert Consultation', 'Book individual expert sessions', 'stethoscope'],
];
const lastAnswer = { pregnancy: null }; // remembers the month while switching
const PREGNANCY_MONTHS = [3, 4, 5, 6, 7, 8, 9];   // months offered for booking
const DEFAULT_MONTH = 3;
const clampMonth = (m) => (m && m >= 3 ? m : DEFAULT_MONTH);

export function BookStart() {
  const { draft } = useStore();
  // Opened from Home's Pregnancy Care (old link): go straight to the pregnancy screen.
  useEffect(() => { if (draft.focus === 'pregnancy') replace('/book/care/pregnancy'); }, []);
  return html`<div class="page" style="padding-top:20px">
    <div class="page-intro">
      <h1 class="page-title">Book Care</h1>
      <p class="sub">What would you like to book?</p>
    </div>
    <div class="care-choice" aria-label="What to book">
      ${BOOK_CHOICES.map(([id, label, sub, icon]) => html`
        <button onClick=${() => navigate(id === 'experts' ? '/book-expert' : `/book/care/${id}`)}>
          <span class="cc-ic"><${Icon} name=${icon} size=${22} /></span><span class="cc-title">${label}</span><span class="cc-sub">${sub}</span>
        </button>`)}
    </div>
    <p class="muted small">Choose the care that best suits your needs.</p>
  </div>`;
}

// One Book Care choice on its own screen.
export function BookChoice({ choice }) {
  const { draft, setDraft } = useStore();
  const known = BOOK_CHOICES.some(([id]) => id === choice && id !== 'experts');
  useEffect(() => { if (!known) replace('/book'); }, []);
  // Pregnancy always has a month: month 3 by default, never below month 3.
  const raw = draft.stage;
  const stage = choice === 'pregnancy' ? { type: 'pregnancy', month: clampMonth(raw?.type === 'pregnancy' ? raw.month : lastAnswer.pregnancy) } : null;
  if (stage) lastAnswer.pregnancy = stage.month;

  const free = stage && eligibleServices(stage).find((s) => s.id === 'free-consult');
  const pkgs = stage ? pregnancyPackages(stage.month) : [];
  const laterPkgs = stage ? laterPregnancyPackages(stage.month).slice(0, 1) : [];
  // Picking a pregnancy package goes to review and pay.
  const pickPackage = (pkg) => { setDraft({ stage, kind: 'package', packageId: pkg.id }); navigate('/book/review'); };
  const openFree = () => { setDraft({ stage }); navigate('/book/service/free-consult'); };
  const nurse = choice === 'nurse' || choice === 'nurse-expert';

  if (!known) return null;
  const title = BOOK_CHOICES.find(([id]) => id === choice)[1];
  const sub = choice === 'pregnancy' ? 'Care for you and your baby during pregnancy.'
    : choice === 'nurse-expert' ? 'A trained newborn nurse at your home, plus online expert sessions. After booking, choose a date and time for each expert session from Home or My Bookings.'
    : 'A trained newborn nurse at your home, day or night.';

  return html`<div>
    <${TopBar} title=${title} back="/book" />
    <div class="page">
    <p class="sub" style="margin:0">${sub}</p>

    ${stage && html`<section class="stack-sm">
      <div class="q">Which month of pregnancy are you in?</div>
      <div class="month-row">
        ${PREGNANCY_MONTHS.map((m) => html`<button class=${`mchip ${stage.month === m ? 'selected' : ''}`} aria-pressed=${stage.month === m}
          aria-label=${`Month ${m}`} onClick=${() => setDraft({ stage: { type: 'pregnancy', month: m } })}>${m}</button>`)}
      </div>
    </section>`}

    ${stage && html`<section class="stack">
      <div class="section-head">
        <span class="section-title">Care packages for month ${stage.month}</span>
        <span class="chip lav">${stageLabel(stage).split(' — ')[1]}</span>
      </div>
      <div class="card-grid">
        ${pkgs.map((pkg) => html`<${PregnancyPackageCard} pkg=${pkg} onPick=${() => pickPackage(pkg)} />`)}
        ${pkgs.length === 0 && html`<p class="muted small">No packages for this month yet. Book a free consultation below and we'll help you plan.</p>`}
      </div>
      ${laterPkgs.length > 0 && html`<div class="section-title" style="margin-top:4px">Later in your pregnancy</div>
      <div class="card-grid">${laterPkgs.map((pkg) => html`<${PregnancyPackageCard} pkg=${pkg} later />`)}</div>`}
      ${free && html`<button class="card lav selectable row" onClick=${openFree}>
        <span class="ic" style="color:var(--primary)"><${Icon} name="message-circle-heart" size=${26} /></span>
        <span class="grow"><span class="strong">Not sure where to start?</span><br/><span class="small">Free care consultation with your care coordinator.</span></span>
        <${Icon} name="chevron-right" />
      </button>`}
      <p class="tiny muted">Packages follow Cradlewell's catalogue for your month. Each professional also checks suitability before care begins.</p>
    </section>`}

    ${nurse && html`<${NursePackageList} key=${choice} withExpert=${choice === 'nurse-expert'} from=${`/book/care/${choice}`} />`}
    </div>
  </div>`;
}

// Pregnancy care: one combination package (several services, one price). Tap to review and pay.
const monthsLabel = ([a, b]) => (a <= 3 && b >= 9 ? 'Any month' : a === b ? `Month ${a}` : `Months ${a}–${b}`);
function PregnancyPackageCard({ pkg, onPick, later }) {
  const total = pkg.includes.reduce((x, i) => x + i.sessions, 0);
  const body = html`
    <div class="row between top">
      <span class="strong" style="font-size:17px">${pkg.name}</span>
      ${!later && html`<span class="price">${rupees(pkg.price)}</span>`}
    </div>
    ${pkg.about && html`<span class="small muted">${pkg.about}</span>`}
    <ul class="pkg-includes">
      ${pkg.includes.map((i) => { const sv = getService(i.serviceId); return html`<li><${Icon} name=${sv?.icon ?? 'check'} size=${16} />${includeText(i)}</li>`; })}
    </ul>
    <div class="row between tiny muted">
      <span>${later ? `From month ${pkg.months[0]}` : `${total} online sessions · use within ${pkg.validityDays} days`}</span>
      <span class="chip lav">${pkg.label ?? monthsLabel(pkg.months)}</span>
    </div>
    ${!later && pkg.demoOnly && html`<span class="demo-tag">Sample package · replace before launch</span>`}`;
  return later
    ? html`<div class="card stack-sm pkg-card later" aria-disabled="true">${body}</div>`
    : html`<button class="card selectable stack-sm pkg-card" onClick=${onPick}>${body}</button>`;
}

// Book Care > Expert Consultation (and Home's Book an Expert): every care expert as a photo circle. Tap one to see the profile and book.
export function BookExpert() {
  return html`<div>
    <${TopBar} title="Book an Expert" back="/book" />
    <div class="page">
      <p class="sub" style="margin:0">Tap an expert to see their profile and book a session.</p>
      <${OurExperts} />
    </div>
  </div>`;
}

// Services an expert offers for a care stage (from the catalogue rules), so new experts added in the dashboard sort themselves.
// Package-only services (childbirth education) are not listed: the expert shows them only inside a package.
const stageServices = (p, stage) => p.services.filter((id) => id !== 'free-consult' && rules[stage]?.[id] && !getService(id)?.packageOnly);
const EXPERT_FILTERS = [['all', 'All', 'users'], ['pregnancy', 'Pregnancy', 'heart'], ['postpartum', 'Postpartum', 'baby']];

// Every active expert, including ones the care team adds in the dashboard. Tap to see the profile and book.
function OurExperts() {
  const { draft, setDraft } = useStore();
  const filter = draft.expertFilter ?? 'all';
  const all = professionals.filter((p) => p.role === 'consultant' && p.active !== false);
  const experts = filter === 'all' ? all : all.filter((p) => stageServices(p, filter).length);
  if (!all.length) return null;
  return html`<section class="stack-sm">
    <div class="type-toggle expert-filter" role="radiogroup" aria-label="Show experts for">
      ${EXPERT_FILTERS.map(([id, label, icon]) => html`<button role="radio" aria-checked=${filter === id} class=${filter === id ? 'active' : ''} onClick=${() => setDraft({ expertFilter: id })}>
        <${Icon} name=${icon} size=${18} />${label}</button>`)}
    </div>
    <h2 class="section-title">${filter === 'pregnancy' ? 'Experts for pregnancy' : filter === 'postpartum' ? 'Experts after birth' : 'Our care experts'}</h2>
    <div class="grid3 experts-grid">
      ${experts.map((p) => {
        // With a stage chosen, show what the expert offers for that stage.
        const d = filter === 'all' ? p.designation : stageServices(p, filter).map((id) => getService(id)?.name.replace(/ (Consultation|Guidance)$/, '')).join(', ');
        return html`<button class="team-item" onClick=${() => navigate(`/pro/${p.id}`)} aria-label=${`${p.name}, ${p.designation}: view profile`}>
          <${Avatar} person=${p} size=${72} />
          <span class="n">${p.name}</span>
          <span class="d">${d}</span>
        </button>`;
      })}
    </div>
    ${experts.length === 0 && html`<p class="muted small">No experts here yet.</p>`}
  </section>`;
}

// Older step URLs all open the same single page.

// Routes a chosen service to the right flow.
export function ServiceRouter({ id }) {
  const { db, draft, setDraft } = useStore();
  useEffect(() => {
    const s = getService(id);
    const stage = draft.stage ?? db.customer.careStage;
    if (!s || s.packageOnly) return replace('/book');
    if (s.kind === 'nursing') {
      if (stage && isEnquiryOnly(id, stage)) { setDraft({ kind: 'enquiry', serviceId: id }); return replace('/book/enquiry'); }
      setDraft({ kind: 'nursing', serviceId: id });
      return replace('/book/nurse-type');
    }
    if (s.kind === 'free') {
      setDraft({ kind: 'consult', serviceId: id, proId: 'CW-E-001', optionId: 'free-20', date: null, time: null, sessions: [] });
      return replace('/book/slot');
    }
    setDraft({ kind: 'consult', serviceId: id });
    replace(`/book/experts/${id}`);
  }, [id]);
  return null;
}

// ---------- Step 4: expert selection ----------
export function ExpertList({ serviceId }) {
  const { db, now } = useStore();
  const startConsult = useStartConsult();
  const service = getService(serviceId);
  const options = consultOptions(serviceId);
  const duration = Math.min(...options.map((o) => o.duration));
  const fromPrice = Math.min(...options.map((o) => o.price));
  const ctx = expertCtx(db, now);
  const rows = expertsForService(serviceId).map((p) => ({ p, next: nextAvailableSlot(p, duration, ctx) }));
  const soon = (r) => r.next && diffDays(now.date, r.next.date) < EXPERT_AVAILABILITY_WINDOW_DAYS;
  const available = rows.filter(soon).sort((a, b) => (a.next.date + a.next.time).localeCompare(b.next.date + b.next.time));
  const later = rows.filter((r) => !soon(r));

  const card = ({ p, next }, isLater) => html`<article class="card stack">
    <div class="row top">
      <${Avatar} person=${p} size=${64} onClick=${() => navigate(`/pro/${p.id}`)} />
      <div class="grow stack-sm" style="gap:2px">
        <span class="strong">${p.name}</span>
        <span class="small">${p.designation}</span>
        <span class="small muted">${p.qualification} · ${p.experience} yrs experience</span>
        <span class="small muted">${p.languages.join(', ')}</span>
      </div>
    </div>
    <dl class="kv">
      <dt>Fee</dt><dd>${fromPrice === 0 ? 'Free' : `From ${rupees(fromPrice)}`}</dd>
      <dt>Duration</dt><dd>${[...new Set(options.map((o) => o.duration))].join(' / ')} min</dd>
      <dt>${isLater ? 'Next available date' : 'Next available'}</dt>
      <dd class=${isLater ? '' : ''} style=${isLater ? 'color:var(--warn)' : 'color:var(--ok)'}>${next ? `${fmtDate(next.date, 'short')}, ${fmtTime(next.time)}` : 'No availability'}</dd>
    </dl>
    <div class="btn-row">
      <button class="btn secondary sm" onClick=${() => navigate(`/pro/${p.id}`)}>View Profile</button>
      <button class="btn primary sm" disabled=${!next} onClick=${() => startConsult(p, { serviceId })}>Book Session</button>
    </div>
  </article>`;

  return html`<div>
    <${TopBar} title=${service.name} back="/book" />
    <div class="page">
      ${service.note && html`<div class="alert info small"><${Icon} name="info" size=${18} />${service.note}</div>`}
      ${available.length > 0 && html`<div class="section-title">Available this week</div>`}
      ${available.length > 0 && html`<div class="card-grid">${available.map((r) => card(r, false))}</div>`}
      ${later.length > 0 && html`<div class="section-title">No appointments this week</div>`}
      ${later.length > 0 && html`<div class="card-grid">${later.map((r) => card(r, true))}</div>`}
      ${rows.length === 0 && html`<${Empty} title="No experts for this service yet." />`}
    </div>
  </div>`;
}

// ---------- Step 5: booking option ----------
export function ConsultOptions() {
  const { draft, setDraft } = useStore();
  useEffect(() => { if (!draft.proId || !draft.serviceId) replace('/book'); }, []);
  if (!draft.proId) return null;
  const pro = getPerson(draft.proId);
  const service = getService(draft.serviceId);
  const all = consultOptions(draft.serviceId);
  const single = all.filter((o) => o.sessions === 1);
  const options = pro.calUrl && single.length ? single : all; // Cal.com: one booking per session
  const pick = (o) => setDraft({ optionId: o.id, sessions: [] });
  return html`<div>
    <${TopBar} title="Choose an option" />
    <div class="page">
      <div class="card"><${ProLine} person=${pro} sub=${service.name} /></div>
      ${service.note && html`<div class="alert info small"><${Icon} name="info" size=${18} />${service.note}</div>`}
      <div class="stack-sm" role="radiogroup">
        ${options.map((o) => html`<button class=${`opt ${draft.optionId === o.id ? 'selected' : ''}`} role="radio" aria-checked=${draft.optionId === o.id} onClick=${() => pick(o)}>
          <span class="radio"></span>
          <span class="grow">
            <span class="strong">${o.label}</span><br/>
            <span class="small muted">${o.sessions > 1 ? `${o.sessions} sessions × ${o.duration} min · ${rupees(Math.round(o.price / o.sessions))}/session` : `${o.duration} minutes · Online`}</span>
          </span>
          <span class="price">${o.price === 0 ? 'Free' : rupees(o.price)}</span>
        </button>`)}
      </div>
      <p class="tiny muted">Demonstration prices.</p>
      <div class="sticky-cta"><button class="btn primary block" disabled=${!draft.optionId} onClick=${() => navigate('/book/slot')}>Continue</button></div>
    </div>
  </div>`;
}

// ---------- Step 6: date & time (and programme plan for packages) ----------
export function SlotPicker() {
  const { db, now, draft, setDraft } = useStore();
  const [showCal, setShowCal] = useState(false);
  const cal = useCalSlots(draft.proId ? getPerson(draft.proId) : null, now.date); // real free times (Cal.com experts)
  useEffect(() => { if (!draft.proId || !draft.optionId) replace('/book'); }, []);
  if (!draft.proId || !draft.optionId) return null;
  const pro = getPerson(draft.proId);
  const option = getConsultOption(draft.serviceId, draft.optionId);
  const service = getService(draft.serviceId);
  const ctx = expertCtx(db, now);
  const statusOf = (d) => (cal ? calDayStatus(cal, d, now.date) : dayStatus(pro, d, option.duration, ctx));
  // Keep earlier selections when returning to this screen, if still valid.
  const date = draft.date && statusOf(draft.date) !== 'past' ? draft.date : null;
  const time = date && draft.time && (cal ? cal.slots[date]?.includes(draft.time) : !slotState(pro, date, draft.time, option.duration, ctx)) ? draft.time : null;
  const slots = !date ? [] : cal ? (cal.slots[date] ?? []).map((t) => ({ time: t, available: true })) : daySlots(pro, date, option.duration, ctx);
  const isPackage = option.sessions > 1 && !cal;
  const plan = isPackage && date && time ? proposeProgramme(pro, option, date, time, ctx) : null;

  const pickDate = (d) => { setDraft({ date: d, time: null, sessions: [] }); setShowCal(false); };
  const cont = () => {
    setDraft({ date, time, sessions: plan ? plan.sessions : [] });
    navigate('/book/review');
  };
  const calStatus = (d) => { const s = statusOf(d); return s === 'past' ? 'past' : s === 'available' ? 'available' : s === 'full' ? 'booked' : 'off'; };

  return html`<div>
    <${TopBar} title="Select date & time" />
    <div class="page">
      <div class="card"><${ProLine} person=${pro} sub=${`${service.name} · ${option.label} · ${option.duration} min`} /></div>
      ${cal?.status === 'loading' && html`<div class="row small muted" role="status"><span class="spin"></span> Loading ${pro.name.split(' ')[0]}'s live calendar…</div>`}
      ${cal?.status === 'error' && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>Could not load the live calendar. ${cal.error}</span></div>`}
      <div class="section-head">
        <span class="section-title">${isPackage ? 'First session date' : 'Date'}</span>
        <button class="link-btn" onClick=${() => setShowCal(!showCal)}><${Icon} name="calendar" size=${16} /> ${showCal ? 'Hide calendar' : 'Calendar'}</button>
      </div>
      ${showCal
        ? html`<div class="card"><${MonthCalendar} initialMonth=${(date ?? now.date).slice(0, 7)} selectedDates=${date ? [date] : []} statusOf=${calStatus} onPick=${pickDate}
            legend=${[['available', 'Available'], ['booked', 'Fully booked'], ['off', 'Leave / not working']]} /></div>`
        : html`<${DateStrip} start=${now.date} days=${21} selected=${date} onSelect=${pickDate} statusOf=${statusOf} />`}
      ${date && html`<div class="section-title">${fmtDate(date, 'long')}</div>
        <div class="slots">
          ${slots.map((s) => html`<button class=${`slot ${time === s.time ? 'selected' : ''}`} disabled=${!s.available}
            aria-label=${`${fmtTime(s.time)}${s.reason ? `, unavailable: ${s.reason}` : ''}`} title=${s.reason || ''}
            onClick=${() => setDraft({ time: s.time, sessions: [] })}>${fmtTime(s.time)}</button>`)}
        </div>
        ${slots.some((s) => !s.available) && html`<p class="tiny muted">Greyed-out times are booked, already passed, or clash with another of your sessions.</p>`}`}
      ${!date && (!cal || cal.status === 'ready') && html`<p class="muted small">Choose a date to see available times.</p>`}

      ${plan && html`<div class="card stack">
        <div class="section-title">Your programme plan</div>
        <dl class="kv">
          <dt>Programme start</dt><dd>${fmtDate(plan.sessions[0].date, 'full')}</dd>
          <dt>Frequency</dt><dd>${option.frequencyDays === 7 ? 'Weekly' : `Every ${option.frequencyDays} days`}</dd>
          <dt>Number of sessions</dt><dd>${option.sessions}</dd>
          <dt>Programme end</dt><dd>${fmtDate(plan.sessions[plan.sessions.length - 1].date, 'full')}</dd>
          <dt>Package validity</dt><dd>${option.validityDays} days (until ${fmtDate(addDays(plan.sessions[0].date, option.validityDays), 'short')})</dd>
          <dt>Total</dt><dd class="strong">${rupees(option.price)}</dd>
        </dl>
        <div class="strong small">Proposed session dates</div>
        <div class="list">
          ${plan.sessions.map((s, i) => html`<div class="list-row" style="min-height:48px">
            <span class="grow small"><span class="strong">Session ${i + 1}</span> · ${fmtDate(s.date)} · ${fmtTimeRange(s.start, s.end)}</span>
            ${s.moved && html`<span class="chip warn">Adjusted</span>`}
          </div>`)}
        </div>
        ${plan.sessions.some((s) => s.moved) && html`<p class="tiny muted">"Adjusted" sessions were moved to the nearest available slot.</p>`}
        ${plan.error && html`<div class="alert bad small">${plan.error}</div>`}
      </div>`}
      <div class="sticky-cta">
        <button class="btn primary block" disabled=${!time || (plan && plan.error)} onClick=${cont}>${option.price === 0 ? 'Continue' : 'Continue to Payment'}</button>
      </div>
    </div>
  </div>`;
}

// ---------- Baby in hospital: advance nursing enquiry ----------
export function Enquiry() {
  const { db, enquire, toast } = useStore();
  const [form, setForm] = useState({ hospital: '', discharge: '', notes: '' });
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    const out = await enquire({ type: 'nursing', ...form, customerId: db.customer.id });
    setBusy(false);
    if (out.error) toast(out.error); else setSent(true);
  };
  if (sent) {
    return html`<div><${TopBar} title="Nursing enquiry" back="/book" />
      <div class="page"><${Empty} icon="circle-check" title="Enquiry received" body="Your care coordinator will call you to plan nursing care for after discharge.">
        <button class="btn primary" onClick=${() => navigate('/home')}>Back to Home</button><//></div></div>`;
  }
  return html`<div>
    <${TopBar} title="Advance nursing enquiry" back="/book" />
    <form class="page" onSubmit=${submit}>
      <div class="alert info small"><${Icon} name="info" size=${18} /><span>Home nursing can start once your baby is discharged. Tell us about your plans and we will reserve the right care.</span></div>
      <div class="field"><label for="hosp">Hospital name</label><input id="hosp" class="input" required value=${form.hospital} onInput=${set('hospital')} /></div>
      <div class="field"><label for="dis">Expected discharge date</label><input id="dis" type="date" class="input" value=${form.discharge} onInput=${set('discharge')} /></div>
      <div class="field"><label for="notes">Anything we should know?</label><textarea id="notes" class="input" rows="3" value=${form.notes} onInput=${set('notes')}></textarea></div>
      <button class="btn primary block" type="submit" disabled=${busy}>Send enquiry</button>
    </form>
  </div>`;
}
