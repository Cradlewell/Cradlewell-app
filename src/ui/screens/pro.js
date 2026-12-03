import { html, useState, Icon, navigate, rupees } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Pills, DateStrip, MonthCalendar, nurseLegend, SampleTag, Empty } from '../components.js';
import { getPerson, getService, consultOptions, isEligible, getNursingPackage } from '../../lib/catalog.js';
import { daySlots, dayStatus } from '../../lib/slots.js';
import { calendarStatus, validateRange } from '../../lib/nursing.js';
import { expertCtx, nurseCtx, nursingRequest } from '../../lib/bookings.js';
import { fmtTime, fmtTimeRange, addDays } from '../../lib/dates.js';
import { SUPPORT, SHIFT_OPTIONS } from '../../config.js';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Starts (or continues) a consultation booking with this professional.
export function useStartConsult() {
  const { db, draft, setDraft } = useStore();
  return (pro, preset = {}) => {
    const stage = draft.stage ?? db.customer.careStage;
    const serviceId = preset.serviceId
      ?? (draft.serviceId && pro.services.includes(draft.serviceId) ? draft.serviceId : null)
      ?? pro.services.find((id) => stage && isEligible(id, stage))
      ?? pro.services[0];
    setDraft({ kind: 'consult', serviceId, proId: pro.id, optionId: null, date: preset.date ?? null, time: preset.time ?? null, sessions: [] });
    navigate('/book/options');
  };
}

export function ProProfile({ id }) {
  const person = getPerson(id);
  if (!person) return html`<div><${TopBar} title="Profile" /><div class="page"><${Empty} title="Profile not found." /></div></div>`;
  return html`<div>
    <${TopBar} title=${person.name} />
    <div class="page">
      <div class="stack" style="align-items:center;text-align:center;gap:8px">
        <${Avatar} person=${person} size=${112} />
        <h1 class="page-title" style="font-size:22px">${person.name}</h1>
        <div class="muted">${person.designation} · ${person.experience} years of experience</div>
        <div class="row" style="gap:6px;justify-content:center">
          <${SampleTag} />
          ${person.verified && html`<span class="chip ok"><${Icon} name="shield-check" size=${14} /> Verified</span>`}
        </div>
      </div>
      <div class="alert warn small"><${Icon} name="info" size=${18} /><span>Fictional demonstration profile. Name, photo and qualifications are sample data, not a real Cradlewell employee.</span></div>
      ${person.role === 'nurse' ? html`<${NurseSections} nurse=${person} />` : html`<${ExpertSections} pro=${person} />`}
    </div>
  </div>`;
}

function InfoSections({ p }) {
  return html`
    <section class="card stack">
      <div class="section-title">About</div>
      <p>${p.about}</p>
    </section>
    <section class="card stack">
      <div class="row"><${Icon} name="graduation-cap" /><span class="section-title">Qualifications</span></div>
      <${Pills} items=${[p.qualification, ...p.education.filter((e) => e !== p.qualification)]} />
      ${p.certifications.length > 0 && html`<div class="row" style="margin-top:4px"><${Icon} name="award" /><span class="section-title">Certifications</span></div>
      <${Pills} items=${p.certifications} />`}
      <div class="row" style="margin-top:4px"><${Icon} name="heart" /><span class="section-title">Specialisations</span></div>
      <${Pills} items=${p.specialisations} />
      <div class="row" style="margin-top:4px"><${Icon} name="languages" /><span class="section-title">Languages</span></div>
      <${Pills} items=${p.languages} />
    </section>`;
}

function ExpertSections({ pro }) {
  const { db, now, draft } = useStore();
  const startConsult = useStartConsult();
  const isCoordinator = pro.role === 'coordinator';
  const ctx = expertCtx(db, now);
  const mainService = (draft.serviceId && pro.services.includes(draft.serviceId)) ? draft.serviceId : pro.services[0];
  const duration = Math.min(...consultOptions(mainService).map((o) => o.duration));
  const firstOpen = Array.from({ length: 14 }, (_, i) => addDays(now.date, i)).find((d) => dayStatus(pro, d, duration, ctx) === 'available');
  const [date, setDate] = useState(firstOpen);
  const slots = date ? daySlots(pro, date, duration, ctx) : [];
  const hasPackages = pro.services.some((s) => consultOptions(s).some((o) => o.sessions > 1));

  return html`
    <${InfoSections} p=${pro} />
    <section class="card stack">
      <div class="section-title">Consultation</div>
      <dl class="kv">
        <dt>Mode</dt><dd>${pro.mode}</dd>
        <dt>Working days</dt><dd>${pro.schedule.workDays.map((d) => WEEKDAYS[d].slice(0, 3)).join(', ')}</dd>
      </dl>
      ${pro.services.map((sid) => html`<div class="stack-sm">
        <div class="strong small">${getService(sid).name}</div>
        ${consultOptions(sid).map((o) => html`<div class="row between small">
          <span>${o.label} · ${o.duration} min${o.sessions > 1 ? ` × ${o.sessions}` : ''}</span><span class="strong">${o.price === 0 ? 'Free' : rupees(o.price)}</span>
        </div>`)}
      </div>`)}
      <p class="tiny muted">Demonstration prices.</p>
    </section>
    <section class="card stack" id="availability">
      <div class="section-title">Available dates</div>
      <${DateStrip} start=${now.date} selected=${date} onSelect=${setDate} statusOf=${(d) => dayStatus(pro, d, duration, ctx)} />
      ${date
        ? html`<div class="small muted">Times for ${getService(mainService).short} (${duration} min). Tap a time to book.</div>
          <div class="slots">${slots.map((s) => html`<button class="slot" disabled=${!s.available} title=${s.reason || ''}
            onClick=${() => startConsult(pro, { serviceId: mainService, date, time: s.time })}>${fmtTime(s.time)}</button>`)}</div>`
        : html`<div class="muted small">No availability in the next two weeks.</div>`}
    </section>
    <div class="sticky-cta stack-sm">
      ${isCoordinator
        ? html`<a class="btn primary block" href=${SUPPORT.url}>Contact Care Team</a>
               <button class="btn secondary block" onClick=${() => startConsult(pro, { serviceId: 'free-consult' })}>Book free care consultation</button>`
        : html`<div class="btn-row">
            ${hasPackages && html`<button class="btn secondary" onClick=${() => startConsult(pro)}>View Packages</button>`}
            <button class="btn primary" onClick=${() => startConsult(pro)}>Book Session</button>
          </div>`}
    </div>`;
}

function NurseSections({ nurse }) {
  const { db, now, nowMs, draft, setDraft, reserve, toast } = useStore();
  const ctx = nurseCtx(db, nowMs, draft.reservationId);
  const n = draft.nursing;
  const pkg = n?.packageId && getNursingPackage(n.packageId);
  const hasDates = draft.kind === 'nursing' && pkg && !validateRange(pkg, n.start, n.end, now.date);
  const selected = hasDates ? nursingRequest(db, n).dates : [];
  const initialMonth = (selected[0] ?? addDays(now.date, 1)).slice(0, 7);

  const select = () => {
    if (!hasDates) {
      setDraft({ kind: 'nursing', serviceId: 'newborn-nursing', preferredNurseId: nurse.id });
      toast(`Choose a package and dates to book ${nurse.name}.`);
      navigate('/book/nursing');
      return;
    }
    const out = reserve(nurse.id);
    if (out.error) toast(out.error);
    else navigate('/book/review');
  };
  const viewPackages = () => { setDraft({ kind: 'nursing', serviceId: 'newborn-nursing', preferredNurseId: nurse.id }); navigate('/book/nursing'); };
  const shifts = nurse.shiftTypes.map((t) => `${t === 'day' ? 'Day' : 'Night'} (${SHIFT_OPTIONS[t].map((s) => fmtTimeRange(s.start, s.end)).join(' / ')})`);

  return html`
    <${InfoSections} p=${nurse} />
    <section class="card stack">
      <div class="section-title">Working schedule</div>
      <dl class="kv">
        <dt>Shift preferences</dt><dd>${nurse.shiftTypes.map((t) => (t === 'day' ? 'Day' : 'Night')).join(', ')}</dd>
        <dt>Weekly off</dt><dd>${nurse.weeklyOff.map((d) => WEEKDAYS[d]).join(', ')}</dd>
        <dt>Service mode</dt><dd>Home visits</dd>
      </dl>
      <div class="small muted">${shifts.join(' · ')}</div>
      <div class="strong small">Service areas</div>
      <${Pills} items=${nurse.serviceAreas} />
    </section>
    <section class="card stack" id="availability">
      <div class="section-title">Availability calendar</div>
      ${hasDates && html`<div class="small muted">Your requested dates are outlined in purple.</div>`}
      <${MonthCalendar} initialMonth=${initialMonth} selectedDates=${selected}
        statusOf=${(d) => calendarStatus(nurse, d, ctx, now.date)} legend=${nurseLegend} />
      <p class="tiny muted">Bookings by other families are shown only as booked dates.</p>
    </section>
    <div class="sticky-cta stack-sm">
      <div class="btn-row">
        <button class="btn secondary" onClick=${() => document.getElementById('availability').scrollIntoView({ behavior: 'smooth' })}>View Availability</button>
        <button class="btn primary" onClick=${select}>Select Nurse</button>
      </div>
      <button class="btn ghost block" onClick=${viewPackages}>View Nursing Packages</button>
    </div>`;
}
