import { html, useState, useEffect, Icon, navigate, replace, rupees } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, DateStrip, MonthCalendar, Empty, ProLine, OfferPrice } from '../components.js';
import {
  eligibleServices, getService, rules, pregnancyPackages, pregnancyChoices, pregnancyPrice, pregnancySelection, defaultPick, expertsForService, consultOptions, getConsultOption, getPerson, isEnquiryOnly, groupClass, classAt, classTimes, classForCount, classDaysLabel, classValidDays, calTimedClass,
  professionals,
} from '../../lib/catalog.js';
import { dayStatus, daySlots, nextAvailableSlot, slotState } from '../../lib/slots.js';
import { expertCtx, classDates, calClassStarts } from '../../lib/bookings.js';

import { fmtDate, fmtTime, fmtTimeRange, addDays, diffDays, toMin, fromMin } from '../../lib/dates.js';
import { EXPERT_AVAILABILITY_WINDOW_DAYS } from '../../config.js';
import { useStartConsult } from './pro.js';
import { useCalSlots, useCalSlotsFor, calNext, calDayStatus, calTimes } from '../cal.js';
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
  // Picking a pregnancy package goes to review and pay.
  const pickPackage = (pkg, picks) => { setDraft({ stage, kind: 'package', packageId: pkg.id, picks }); navigate('/book/review'); };
  const openFree = () => { setDraft({ stage }); navigate('/book/service/free-consult'); };
  const nurse = choice === 'nurse' || choice === 'nurse-expert';

  if (!known) return null;
  const title = BOOK_CHOICES.find(([id]) => id === choice)[1];

  return html`<div>
    <${TopBar} title=${title} />
    <div class="page">

    ${stage && html`<section class="stack-sm">
      <div class="q">Which month of pregnancy are you in?</div>
      <div class="month-row">
        ${PREGNANCY_MONTHS.map((m) => html`<button class=${`mchip ${stage.month === m ? 'selected' : ''}`} aria-pressed=${stage.month === m}
          aria-label=${`Month ${m}`} onClick=${() => setDraft({ stage: { type: 'pregnancy', month: m } })}>${m}</button>`)}
      </div>
    </section>`}

    ${stage && html`<section class="stack">
      <div class="card-grid">
        ${pkgs.map((pkg) => html`<${PregnancyPackageCard} key=${pkg.id} pkg=${pkg} onPick=${(picks) => pickPackage(pkg, picks)} />`)}
        ${pkgs.length === 0 && html`<p class="muted small">No packages for this month yet. Book a free consultation below and we'll help you plan.</p>`}
      </div>
      ${free && html`<button class="card lav selectable row" onClick=${openFree}>
        <span class="ic" style="color:var(--primary)"><${Icon} name="message-circle-heart" size=${26} /></span>
        <span class="grow"><span class="strong">Not sure where to start?</span><br/><span class="small">Free care consultation with your care coordinator.</span></span>
        <${Icon} name="chevron-right" />
      </button>`}
    </section>`}

    ${nurse && html`<${NursePackageList} key=${choice} withExpert=${choice === 'nurse-expert'} from=${`/book/care/${choice}`} />`}
    </div>
  </div>`;
}

// Pregnancy care: one combination package (several services, one price). Tap to review and pay.
// A month's pregnancy package: the services included that month. The family chooses how many sessions of each
// (0 leaves a service out); the price is the total of what they chose.
function PregnancyPackageCard({ pkg, onPick }) {
  const { draft, setDraft } = useStore();
  // The numbers the family chose before (kept per package in the draft), else the defaults.
  const [picks, setPicksState] = useState(() => ({ ...Object.fromEntries(pkg.includes.map((i) => [i.serviceId, defaultPick(i)])), ...(draft.pregPicks?.[pkg.id] ?? {}) }));
  const setPicks = (fn) => { const next = fn(picks); setPicksState(next); setDraft((d) => ({ pregPicks: { ...(d.pregPicks ?? {}), [pkg.id]: next } })); };
  const sel = pregnancySelection(pkg, picks);
  const name = (i) => getService(i.serviceId)?.name ?? i.serviceId;
  // The package name sits above its card.
  return html`<div class="stack-sm"><span class="section-title">${pkg.name}</span>
  <div class="card stack-sm pkg-card">
    <span class="small strong" style="text-align:center">Choose your sessions</span>
    <div class="preg-rows">${pkg.includes.map((i) => {
      const cur = picks[i.serviceId];
      return html`<div class="preg-row">
        <div class="row between"><span class="row" style="gap:8px"><${Icon} name=${getService(i.serviceId)?.icon ?? 'check'} size=${16} /><span class="small strong">${name(i)}</span></span>
          <span class="small muted">${cur ? rupees(pregnancyPrice(i.serviceId, cur)) : 'Not included'}</span></div>
        <div class="preg-opts" role="radiogroup" aria-label=${`Sessions of ${name(i)}`}>
          ${pregnancyChoices(i).map((n) => html`<button role="radio" aria-checked=${cur === n} aria-label=${`${n} session${n === 1 ? '' : 's'}`}
            class=${`preg-opt ${cur === n ? 'on' : ''}`} onClick=${() => setPicks((p) => ({ ...p, [i.serviceId]: n }))}>${n}</button>`)}
        </div>
      </div>`;
    })}</div>
    <div class="row between preg-total">
      <div><div class="price">${sel.error ? '—' : html`<${OfferPrice} target="pregnancy-care" price=${sel.amount} scope=${{ month: Number(draft.stage?.month) }} />`}</div>
        <div class="tiny muted">${sel.error ? sel.error : `${sel.sessions} online session${sel.sessions === 1 ? '' : 's'} · use within ${pkg.validityDays} days`}</div></div>
      <button class="btn primary" disabled=${!!sel.error} onClick=${() => onPick(picks)}>Continue</button>
    </div>
    ${pkg.demoOnly && html`<span class="demo-tag">Sample package · replace before launch</span>`}
  </div></div>`;
}

// Book Care > Expert Consultation (and Home's Book an Expert): every care expert as a photo circle. Tap one to see the profile and book.
export function BookExpert() {
  return html`<div>
    <${TopBar} title="Book an Expert" />
    <div class="page">
      <p class="sub" style="margin:0">Tap an expert to see their profile and book a session.</p>
      <${OurExperts} />
    </div>
  </div>`;
}

// Services an expert offers for a care stage (from the catalogue rules), so new experts added in the dashboard sort themselves.
// Package-only services (childbirth education) are not listed: the expert shows them only inside a package.
// Pregnancy: only the services ticked for her in the dashboard ("Shown in the app's Pregnancy tab"), if any are.
const stageServices = (p, stage) => {
  const ids = p.services.filter((id) => id !== 'free-consult' && rules[stage]?.[id]);
  const shown = stage === 'pregnancy' ? ids.filter((id) => p.pregnancyShown?.includes(id)) : [];
  return shown.length ? shown : ids;
};
const EXPERT_FILTERS = [['pregnancy', 'Pregnancy', 'heart'], ['postpartum', 'Postpartum', 'baby']];

// Every active expert, including ones the care team adds in the dashboard. Tap to see the profile and book.
function OurExperts() {
  const { draft, setDraft } = useStore();
  const filter = EXPERT_FILTERS.some(([id]) => id === draft.expertFilter) ? draft.expertFilter : 'pregnancy'; // Pregnancy first
  const all = professionals.filter((p) => p.role === 'consultant' && p.active !== false);
  const experts = all.filter((p) => stageServices(p, filter).length);
  if (!all.length) return null;
  return html`<section class="stack-sm">
    <div class="type-toggle expert-filter" role="radiogroup" aria-label="Show experts for">
      ${EXPERT_FILTERS.map(([id, label, icon]) => html`<button role="radio" aria-checked=${filter === id} class=${filter === id ? 'active' : ''} onClick=${() => setDraft({ expertFilter: id })}>
        <${Icon} name=${icon} size=${18} />${label}</button>`)}
    </div>
    <h2 class="section-title">${filter === 'pregnancy' ? 'Experts for pregnancy' : 'Experts after birth'}</h2>
    <div class="grid3 experts-grid">
      ${experts.map((p) => {
        // With a stage chosen, show what the expert offers for that stage.
        const d = stageServices(p, filter).map((id) => getService(id)?.name.replace(/ (Consultation|Guidance)$/, '')).join(', ');
        // The stage chosen above picks the service booked from her profile (postpartum: postnatal yoga, not prenatal).
        const open = () => { const ids = stageServices(p, filter); setDraft({ kind: 'consult', serviceId: ids[0] ?? null, serviceFixed: ids.length === 1 }); navigate(`/pro/${p.id}`); };
        return html`<button class="team-item" onClick=${open} aria-label=${`${p.name}, ${p.designation}: view profile`}>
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
    if (!s || s.removed) return replace('/book'); // removed in the dashboard: not booked on its own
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
  const { db, now, setDraft } = useStore();
  const startConsult = useStartConsult();
  const service = getService(serviceId);
  const options = consultOptions(serviceId);
  const duration = Math.min(...options.map((o) => o.duration));
  const fee = (p) => html`<${OfferPrice} target=${serviceId} price=${Math.min(...consultOptions(serviceId, p).map((o) => o.price))} from />`;
  const ctx = expertCtx(db, now);
  const cls = groupClass(serviceId); // a group class: the next class, not the next free time
  // Her profile, for this service: its Book Session books this service, not her first one.
  const viewProfile = (p) => { setDraft({ kind: 'consult', serviceId, serviceFixed: true }); navigate(`/pro/${p.id}`); };
  const nextClass = (p) => classTimes(cls).map((t) => ({ date: classDates(db, now, classAt(cls, t.start), p, 1, addDays(now.date, 60), service.name).dates[0], time: t.start }))
    .filter((x) => x.date).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0] ?? null;
  const experts = expertsForService(serviceId);
  // Private sessions with an expert on Cal.com or Hashboard: her next free time from her live calendar (the same
  // 3 weeks the date screen shows), not from the work hours in the dashboard.
  // Garbha Samskar with a teacher on Cal.com (timed): the next first class her Cal.com offers (200 days, for all the
  // weekly classes after it).
  const timed = (p) => calTimedClass(serviceId, p);
  const live = useCalSlotsFor(cls ? experts.filter(timed) : experts, now.date, cls ? 200 : 21);
  const fewest = Math.min(...options.map((o) => o.sessions));
  const nextTimed = (p, lv) => { const f = lv.status === 'ready' && calClassStarts(db, now, p, fewest, duration, lv.slots)[0]; return f ? { date: f.date, time: f.start } : null; };
  // Another class teacher on Cal.com: her free class times are only known once the family books, so no "Next class" date.
  const rows = experts.map((p) => {
    const lv = live[p.id];
    const next = cls ? (lv ? nextTimed(p, lv) : nextClass(p)) : lv ? calNext(lv, duration, db.sessions) : nextAvailableSlot(p, duration, ctx);
    const text = lv?.status === 'loading' ? 'Checking live calendar…' : lv?.status === 'error' ? 'Could not check the live calendar'
      : next ? `${fmtDate(next.date, 'short')}, ${fmtTime(next.time)}` : lv ? (cls ? 'No classes in the next 2 months' : 'No free time in the next 3 weeks') : 'No availability';
    // wait: her live calendar is still loading or could not be loaded; the date screen shows what it finds.
    return { p, cal: !!(cls && p.calUrl && !lv), wait: !!lv && lv.status !== 'ready', next, text };
  });
  const soon = (r) => r.cal || r.wait || (r.next && diffDays(now.date, r.next.date) < EXPERT_AVAILABILITY_WINDOW_DAYS);
  const order = (r) => (r.next ? r.next.date + r.next.time : r.cal ? '' : '~');
  const available = rows.filter(soon).sort((a, b) => order(a).localeCompare(order(b)));
  const later = rows.filter((r) => !soon(r));

  const card = ({ p, next, cal, wait, text }, isLater) => html`<article class="card stack">
    <div class="row top">
      <${Avatar} person=${p} size=${64} onClick=${() => viewProfile(p)} />
      <div class="grow stack-sm" style="gap:2px">
        <span class="strong">${p.name}</span>
        <span class="small">${p.designation}</span>
        <span class="small muted">${p.qualification} · ${p.experience} yrs experience</span>
        <span class="small muted">${p.languages.join(', ')}</span>
      </div>
    </div>
    <dl class="kv">
      <dt>Fee</dt><dd>${fee(p)}</dd>
      <dt>Duration</dt><dd>${cls && !timed(p) ? toMin(cls.end) - toMin(cls.start) : [...new Set(options.map((o) => o.duration))].join(' / ')} min</dd>
      ${cls && html`<dt>Group class</dt><dd>${timed(p) ? 'Once a week' : cls.label}</dd>`}
      ${!cal && html`<dt>${cls ? 'Next class' : isLater ? 'Next available date' : 'Next available'}</dt>
      <dd style=${wait ? 'color:var(--muted)' : isLater ? 'color:var(--warn)' : 'color:var(--ok)'}>${text}</dd>`}
    </dl>
    <div class="btn-row">
      <button class="btn secondary sm" onClick=${() => viewProfile(p)}>View Profile</button>
      <button class="btn primary sm" disabled=${!next && !cal && !wait} onClick=${() => startConsult(p, { serviceId })}>Book Session</button>
    </div>
  </article>`;

  return html`<div>
    <${TopBar} title=${service.name} />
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
  const options = consultOptions(draft.serviceId, pro);
  const oneByOne = !groupClass(draft.serviceId); // private sessions: the first now, the others one at a time
  const pick = (o) => setDraft({ optionId: o.id, sessions: [] });
  // An expert who teaches more than one service (prenatal and postnatal yoga), opened without a service chosen (Home):
  // the family picks which one here. A service chosen before (its expert list, Pregnancy / Postpartum) is kept as it is.
  const mine = pro.services.filter((id) => { const s = getService(id); return s && !s.removed && s.active !== false && id !== 'free-consult'; });
  const pickService = (id) => setDraft({ serviceId: id, optionId: null, date: null, time: null, sessions: [] });
  // A group class at fixed times: each option shows its class length and days (prenatal yoga: the days follow the
  // number of classes). A class whose times come from the teacher's Cal.com shows its length only.
  const cls = (o) => !calTimedClass(draft.serviceId, pro) && classForCount(groupClass(draft.serviceId), draft.serviceId, o.sessions);
  return html`<div>
    <${TopBar} title="Choose an option" />
    <div class="page">
      <div class="card"><${ProLine} person=${pro} sub=${service.name} /></div>
      ${!draft.serviceFixed && mine.length > 1 && mine.includes(draft.serviceId) && html`<div class="chips" role="radiogroup" aria-label="Service">${mine.map((id) => html`<button role="radio" aria-checked=${id === draft.serviceId} class=${`chip-btn ${id === draft.serviceId ? 'on' : ''}`} onClick=${() => pickService(id)}>${getService(id).name}</button>`)}</div>`}
      ${service.note && html`<div class="alert info small"><${Icon} name="info" size=${18} />${service.note}</div>`}
      ${(service.removed || service.active === false) && html`<div class="alert warn small" role="alert"><${Icon} name="info" size=${18} />${service.name} can no longer be booked on its own. Please choose another service.</div>`}
      <div class="stack-sm" role="radiogroup">
        ${(service.removed || service.active === false ? [] : options).map((o) => html`<button class=${`opt ${draft.optionId === o.id ? 'selected' : ''}`} role="radio" aria-checked=${draft.optionId === o.id} onClick=${() => pick(o)}>
          <span class="radio"></span>
          <span class="grow">
            <span class="strong">${o.label}</span><br/>
            <span class="small muted">${cls(o) ? toMin(cls(o).end) - toMin(cls(o).start) : o.duration} minutes${o.sessions > 1 ? ' per session' : ''}</span>
            ${cls(o) && html`<br/><span class="small muted">${classDaysLabel(cls(o).days)}</span>`}
            ${classValidDays(draft.serviceId, o.sessions) && html`<br/><span class="tiny muted">All classes within ${classValidDays(draft.serviceId, o.sessions)} days of the first. A missed class gets one extra class if a class day is left in that time.</span>`}
            ${o.sessions > 1 && oneByOne && html`<br/><span class="tiny muted">Book the first session now, then each next one after it${o.validityDays ? `, within ${o.validityDays} days` : ''}.</span>`}
          </span>
          <span class="price"><${OfferPrice} target=${draft.serviceId} price=${o.price} stack /></span>
        </button>`)}
      </div>
      <div class="sticky-cta"><button class="btn primary block" disabled=${!draft.optionId} onClick=${() => navigate('/book/slot')}>Continue</button></div>
    </div>
  </div>`;
}

// ---------- Step 6: date & time ----------
export function SlotPicker() {
  const { db, now, draft, setDraft } = useStore();
  const [showCal, setShowCal] = useState(false);
  // Real free times (Cal.com experts). A Garbha Samskar teacher: 200 days, for all the weekly classes after the first.
  const cal = useCalSlots(draft.proId ? getPerson(draft.proId) : null, now.date, draft.serviceId === 'garbha-samskar' ? 200 : 21);
  useEffect(() => { if (!draft.proId || !draft.optionId) replace('/book'); }, []);
  if (!draft.proId || !draft.optionId) return null;
  const pro = getPerson(draft.proId);
  const option = getConsultOption(draft.serviceId, draft.optionId, pro);
  const service = getService(draft.serviceId);
  const cls = groupClass(service.id);
  if (cls && calTimedClass(service.id, pro)) return html`<${CalClassDates} pro=${pro} service=${service} option=${option} cal=${cal} />`;
  if (cls) return html`<${ClassDates} pro=${pro} service=${service} option=${option} cls=${cls} />`;
  const ctx = expertCtx(db, now);
  const statusOf = (d) => (cal ? calDayStatus(cal, d, now.date, option.duration, db.sessions) : dayStatus(pro, d, option.duration, ctx));
  // Keep earlier selections when returning to this screen, if still valid.
  const date = draft.date && statusOf(draft.date) !== 'past' ? draft.date : null;
  const time = date && draft.time && (cal ? calTimes(cal, date, option.duration, db.sessions).some((t) => t.time === draft.time && t.available) : !slotState(pro, date, draft.time, option.duration, ctx)) ? draft.time : null;
  const slots = !date ? [] : cal ? calTimes(cal, date, option.duration, db.sessions) : daySlots(pro, date, option.duration, ctx);
  const isPackage = option.sessions > 1; // only the first session is chosen now; the others one at a time after it

  const pickDate = (d) => { setDraft({ date: d, time: null, sessions: [] }); setShowCal(false); };
  const cont = () => {
    setDraft({ date, time, sessions: [] });
    navigate('/book/review');
  };
  // Only her free days stand out; every other day is plain and cannot be picked (booked, off or on leave alike).
  // loading / unknown (live calendar not here yet): a plain day too.
  const calStatus = (d) => { const s = statusOf(d); return ['available', 'loading', 'unknown'].includes(s) ? s : 'past'; };

  return html`<div>
    <${TopBar} title="Select date & time" />
    <div class="page">
      <div class="card"><${ProLine} person=${pro} sub=${[service.name, option.label.toLowerCase() === service.name.toLowerCase() ? null : option.label, `${option.duration} min`].filter(Boolean).join(' · ')} /></div>
      ${cal?.status === 'loading' && html`<div class="row small muted" role="status"><span class="spin"></span> Loading ${pro.name.split(' ')[0]}'s live calendar…</div>`}
      ${cal?.status === 'error' && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>Could not load the live calendar. ${cal.error}</span></div>`}
      <div class="section-head">
        <span class="section-title">${isPackage ? 'First session date' : 'Date'}</span>
        <button class="link-btn" onClick=${() => setShowCal(!showCal)}><${Icon} name="calendar" size=${16} /> ${showCal ? 'Hide calendar' : 'Calendar'}</button>
      </div>
      ${showCal
        ? html`<div class="card"><${MonthCalendar} initialMonth=${(date ?? now.date).slice(0, 7)} selectedDates=${date ? [date] : []} statusOf=${calStatus} onPick=${pickDate}
            legend=${[['available', 'Available']]} /></div>`
        : html`<${DateStrip} start=${now.date} days=${21} selected=${date} onSelect=${pickDate} statusOf=${statusOf} />`}
      ${isPackage && html`<div class="alert info small"><${Icon} name="info" size=${18} /><span>Choose your first session. You book the other ${option.sessions - 1} one at a time in My Bookings, each after the one before.</span></div>`}
      ${date && html`<div class="section-title">${fmtDate(date, 'long')}</div>
        ${slots.some((s) => s.available) ? html`<div class="slots">
          ${slots.filter((s) => s.available).map((s) => html`<button class=${`slot ${time === s.time ? 'selected' : ''}`}
            onClick=${() => setDraft({ time: s.time, sessions: [] })}>${fmtTime(s.time)}</button>`)}
        </div>` : html`<p class="muted small">No free times on this day. Please choose another date.</p>`}`}
      ${!date && (!cal || cal.status === 'ready') && html`<p class="muted small">Choose a date to see available times.</p>`}

      <div class="sticky-cta">
        <button class="btn primary block" disabled=${!time} onClick=${cont}>${option.price === 0 ? 'Continue' : 'Continue to Payment'}</button>
      </div>
    </div>
  </div>`;
}

// A group class at fixed weekly times: no time to choose. The family picks the first class; the others follow on the
// next class days. Everyone booked joins the same classes.
function ClassDates({ pro, service, option, cls: all }) {
  const { db, now, draft, setDraft } = useStore();
  // A class with more than one time (prenatal yoga): the family picks one, and every class is at that time.
  const times = classTimes(all);
  // On the days for the number of classes bought (prenatal yoga: 8 on Tuesdays and Thursdays, ...).
  const cls = classForCount(classAt(all, times.some((t) => t.start === draft.time) ? draft.time : undefined), service.id, option.sessions);
  // A teacher with Cal.com: only class days her Cal.com still offers at the class time (the server checks the same).
  const cal = useCalSlots(pro, now.date, 200);
  const open = cal ? (cal.status === 'ready' ? cal.slots : {}) : null;
  const firsts = classDates(db, now, cls, pro, 6, addDays(now.date, 60), service.name, now.date, open).dates; // the next classes to start from
  const first = firsts.includes(draft.date) ? draft.date : firsts[0];
  const r = classDates(db, now, cls, pro, option.sessions, addDays(first ?? now.date, 365), service.name, first, open);
  const cont = () => { setDraft({ date: r.dates[0], time: cls.start, sessions: r.dates.map((d) => ({ date: d, start: cls.start })) }); navigate('/book/review'); };
  return html`<div>
    <${TopBar} title="Your class dates" />
    <div class="page">
      <div class="card"><${ProLine} person=${pro} sub=${`${service.name} · ${option.label}`} /></div>
      ${cal?.status === 'loading' && html`<div class="row small muted" role="status"><span class="spin"></span> Loading ${pro.name.split(' ')[0]}'s live calendar…</div>`}
        ${cal?.status === 'error' && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>Could not load the live calendar. ${cal.error}</span></div>`}
      <div class="card stack">
        ${times.length > 0 && html`<div class="f small strong" style="margin-top:4px">Class time</div>
          <div class="chips" role="radiogroup" aria-label="Class time">${times.map((t) => html`<button role="radio" aria-checked=${t.start === cls.start} class=${`chip-btn ${t.start === cls.start ? 'on' : ''}`} onClick=${() => setDraft({ time: t.start, date: null })}>${fmtTimeRange(t.start, t.end)}</button>`)}</div>`}
        ${firsts.length > 1 && html`<div class="f small strong" style="margin-top:4px">${option.sessions > 1 ? 'Start from' : 'Choose your class'}</div>
          <div class="chips" role="radiogroup" aria-label="First class">${firsts.map((x) => html`<button role="radio" aria-checked=${x === first} class=${`chip-btn ${x === first ? 'on' : ''}`} onClick=${() => setDraft({ date: x })}>${fmtDate(x, 'short')}</button>`)}</div>`}
        ${option.sessions > 1 && html`<p class="small muted" style="margin:0">Your ${option.sessions} classes:</p>`}
        <div class="list">${r.dates.map((d, i) => html`<div class="list-row" style="min-height:44px"><span class="grow small"><span class="strong">Class ${i + 1}</span> · ${fmtDate(d)}</span></div>`)}</div>
        ${r.error && cal?.status !== 'loading' && html`<div class="alert bad small" role="alert">${r.error}</div>`}
        <dl class="kv"><dt>Total</dt><dd class="strong"><${OfferPrice} target=${service.id} price=${option.price} /></dd></dl>
      </div>
      <div class="sticky-cta"><button class="btn primary block" disabled=${!!r.error || (cal && cal.status !== 'ready')} onClick=${cont}>Continue to Payment</button></div>
    </div>
  </div>`;
}

// Garbha Samskar with a teacher on Cal.com: the family picks the first class from her Cal.com free times; the others
// follow weekly on the same day at the same time (days Cal.com no longer offers then are skipped). The server checks
// the same and takes a seat on Cal.com for each class.
function CalClassDates({ pro, service, option, cal }) {
  const { db, now, draft, setDraft } = useStore();
  const starts = cal.status === 'ready' ? calClassStarts(db, now, pro, option.sessions, option.duration, cal.slots) : [];
  const days = [...new Set(starts.map((x) => x.date))];
  const date = days.includes(draft.date) ? draft.date : days[0];
  const times = starts.filter((x) => x.date === date);
  const pick = times.find((x) => x.start === draft.time) ?? times[0];
  const cont = () => { setDraft({ date: pick.date, time: pick.start, sessions: pick.dates.map((d) => ({ date: d, start: pick.start })) }); navigate('/book/review'); };
  return html`<div>
    <${TopBar} title="Your class dates" />
    <div class="page">
      <div class="card"><${ProLine} person=${pro} sub=${`${service.name} · ${option.label}`} /></div>
      ${cal.status === 'loading' && html`<div class="row small muted" role="status"><span class="spin"></span> Loading ${pro.name.split(' ')[0]}'s live calendar…</div>`}
      ${cal.status === 'error' && html`<div class="alert bad small" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>Could not load the live calendar. ${cal.error}</span></div>`}
      <div class="card stack">
        ${cal.status === 'ready' && !starts.length && html`<div class="alert bad small" role="alert">There are not enough ${service.name} classes coming up. Please call us.</div>`}
        ${days.length > 0 && html`<div class="f small strong" style="margin-top:4px">${option.sessions > 1 ? 'Start from' : 'Choose your class'}</div>
          <div class="chips" role="radiogroup" aria-label="First class">${days.map((x) => html`<button role="radio" aria-checked=${x === date} class=${`chip-btn ${x === date ? 'on' : ''}`} onClick=${() => setDraft({ date: x, time: null })}>${fmtDate(x, 'short')}</button>`)}</div>`}
        ${times.length > 0 && html`<div class="f small strong" style="margin-top:4px">Class time</div>
          <div class="chips" role="radiogroup" aria-label="Class time">${times.map((t) => html`<button role="radio" aria-checked=${t === pick} class=${`chip-btn ${t === pick ? 'on' : ''}`} onClick=${() => setDraft({ date, time: t.start })}>${fmtTimeRange(t.start, fromMin(toMin(t.start) + option.duration))}</button>`)}</div>`}
        ${pick && option.sessions > 1 && html`<p class="small muted" style="margin:0">Your ${option.sessions} classes:</p>`}
        ${pick && html`<div class="list">${pick.dates.map((d, i) => html`<div class="list-row" style="min-height:44px"><span class="grow small"><span class="strong">Class ${i + 1}</span> · ${fmtDate(d)}, ${fmtTime(pick.start)}</span></div>`)}</div>`}
        <dl class="kv"><dt>Total</dt><dd class="strong"><${OfferPrice} target=${service.id} price=${option.price} /></dd></dl>
      </div>
      <div class="sticky-cta"><button class="btn primary block" disabled=${!pick} onClick=${cont}>Continue to Payment</button></div>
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
    return html`<div><${TopBar} title="Nursing enquiry" />
      <div class="page"><${Empty} icon="circle-check" title="Enquiry received" body="Your care coordinator will call you to plan nursing care for after discharge.">
        <button class="btn primary" onClick=${() => navigate('/home')}>Back to Home</button><//></div></div>`;
  }
  return html`<div>
    <${TopBar} title="Advance nursing enquiry" />
    <form class="page" onSubmit=${submit}>
      <div class="alert info small"><${Icon} name="info" size=${18} /><span>Home nursing can start once your baby is discharged. Tell us about your plans and we will reserve the right care.</span></div>
      <div class="field"><label for="hosp">Hospital name</label><input id="hosp" class="input" required value=${form.hospital} onInput=${set('hospital')} /></div>
      <div class="field"><label for="dis">Expected discharge date</label><input id="dis" type="date" class="input" value=${form.discharge} onInput=${set('discharge')} /></div>
      <div class="field"><label for="notes">Anything we should know?</label><textarea id="notes" class="input" rows="3" value=${form.notes} onInput=${set('notes')}></textarea></div>
      <button class="btn primary block" type="submit" disabled=${busy}>Send enquiry</button>
    </form>
  </div>`;
}
