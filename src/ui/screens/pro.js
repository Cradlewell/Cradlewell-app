import { html, useEffect, Icon, Verified, navigate, useRoute } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Pills, Empty } from '../components.js';
import { getPerson, getService, isEligible, getNursingPackage } from '../../lib/catalog.js';
import { SUPPORT } from '../../config.js';
import { nursingDatesError } from './nursing.js';

// Starts (or continues) a consultation booking with this professional.
// Experts with a Cal.com link are booked in the same screens, on their real Cal.com calendar.
export function useStartConsult() {
  const { db, draft, setDraft } = useStore();
  return (pro, preset = {}) => {
    const stage = draft.stage ?? db.customer.careStage;
    const open = pro.services.filter((id) => { const s = getService(id); return s && !s.removed && s.active !== false; }); // removed services are not booked on their own
    const serviceId = preset.serviceId
      ?? (draft.serviceId && open.includes(draft.serviceId) ? draft.serviceId : null)
      ?? open.find((id) => stage && isEligible(id, stage))
      ?? open[0] ?? pro.services[0];
    setDraft({ kind: 'consult', serviceId, proId: pro.id, optionId: null, date: preset.date ?? null, time: preset.time ?? null, sessions: [] });
    navigate('/book/options');
  };
}

export function ProProfile({ id }) {
  const profileOnly = useRoute().endsWith('/visit'); // opened from an existing booking or visit: no View Packages / Book Session
  const person = getPerson(id);
  if (!person) return html`<div><${TopBar} title="" /><div class="page"><${Empty} title="Profile not found." /></div></div>`;
  if (person.removed) return html`<div><${TopBar} title="" /><div class="page"><${Empty} title=${`${person.name} is no longer with Cradlewell.`} body="Your past sessions stay in My Bookings. For help, contact the care team." /></div></div>`;
  return html`<div>
    <${TopBar} title="" />
    <div class="page">
      <div class="stack pro-head" style="align-items:center;text-align:center;gap:8px">
        <${Avatar} person=${person} size=${112} />
        <h1 class="page-title" style="font-size:22px">${person.name}${person.verified && html`<${Verified} size=${22} />`}</h1>
        <div class="muted">${person.designation}</div>
      </div>
      ${person.role === 'nurse' ? (profileOnly ? html`<${InfoSections} p=${person} />` : html`<${NurseSections} nurse=${person} />`) : (profileOnly ? html`<${InfoSections} p=${person} />` : html`<${ExpertSections} pro=${person} />`)}
    </div>
  </div>`;
}

// A nurse's or expert's profile in the middle of the current screen (Choose your nurse): photo, name, then the same
// sections as the profile page, and nothing to book. Closes with X, a tap outside it, or Escape.
export function ProfileSheet({ person, onClose }) {
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, []);
  return html`<div class="chat-sheet-back profile-back" onClick=${onClose}>
    <div class="chat-sheet profile-sheet" role="dialog" aria-modal="true" aria-label=${`${person.name}'s profile`} onClick=${(e) => e.stopPropagation()}>
      <button class="icon-btn profile-sheet-x" aria-label="Close" onClick=${onClose} autofocus><${Icon} name="x" /></button>
      <div class="stack" style="align-items:center;text-align:center;gap:6px">
        <${Avatar} person=${person} size=${96} />
        <h2 class="page-title" style="font-size:20px;margin:0">${person.name}${person.verified && html`<${Verified} size=${20} />`}</h2>
      </div>
      <${InfoSections} p=${person} />
    </div>
  </div>`;
}

// About (when written), then one card: experience, qualifications, languages. Same for experts and nurses.
function InfoSections({ p }) {
  return html`<div class="info-grid">
    ${p.about && html`<section class="card stack">
      <div class="section-title">About</div>
      <p>${p.about}</p>
    </section>`}
    <section class="card stack">
      <div class="row"><${Icon} name="award" /><span class="section-title">Experience</span></div>
      <${Pills} items=${[`${p.experience} years`]} />
      <div class="row" style="margin-top:4px"><${Icon} name="graduation-cap" /><span class="section-title">Qualifications</span></div>
      <${Pills} items=${[p.qualification, ...p.education.filter((e) => e !== p.qualification)]} />
      <div class="row" style="margin-top:4px"><${Icon} name="languages" /><span class="section-title">Languages</span></div>
      <${Pills} items=${p.languages} />
    </section></div>`;
}

function ExpertSections({ pro }) {
  const startConsult = useStartConsult();
  return html`
    <${InfoSections} p=${pro} />
    <div class="sticky-cta stack-sm">
      ${pro.role === 'coordinator'
        ? html`<a class="btn primary block" href=${SUPPORT.url}>Contact Care Team</a>
               <button class="btn secondary block" onClick=${() => startConsult(pro, { serviceId: 'free-consult' })}>Book free care consultation</button>`
        : html`<div class="btn-row">
            <button class="btn secondary" onClick=${() => startConsult(pro)}>View Packages</button>
            <button class="btn primary" onClick=${() => startConsult(pro)}>Book Session</button>
          </div>`}
    </div>`;
}

function NurseSections({ nurse }) {
  const { now, draft, setDraft, reserve, toast } = useStore();
  const n = draft.nursing;
  const pkg = n?.packageId && getNursingPackage(n.packageId);
  const hasDates = draft.kind === 'nursing' && pkg && !nursingDatesError(pkg, n, now);

  const viewPackages = () => { setDraft({ kind: 'nursing', serviceId: 'newborn-nursing', preferredNurseId: nurse.id }); navigate('/book/nurse-type'); };
  // Book Session: with a package and dates already chosen, reserve this nurse; otherwise choose them first.
  const book = () => {
    if (!hasDates) { viewPackages(); toast(`Choose a package and dates to book ${nurse.name}.`); return; }
    const out = reserve(nurse.id);
    if (out.error) toast(out.error);
    else navigate('/book/review');
  };

  return html`
    <${InfoSections} p=${nurse} />
    <div class="sticky-cta stack-sm">
      <div class="btn-row">
        <button class="btn secondary" onClick=${viewPackages}>View Packages</button>
        <button class="btn primary" onClick=${book}>Book Session</button>
      </div>
    </div>`;
}
