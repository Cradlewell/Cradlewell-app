import { html, useState, Icon, navigate, rupees } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty, StatusChip } from '../components.js';
import { getPerson, babyAges, stageLabel, bookingTitle } from '../../lib/catalog.js';
import { displayStatus } from '../../lib/bookings.js';
import { fmtDate, fmtTime, fmtTimeRange } from '../../lib/dates.js';
import { SUPPORT, DEMO_MODE } from '../../config.js';
import { AREAS } from './nursing.js';
import { Logo } from './home.js';

const SECTIONS = [
  ['personal', 'user', 'Personal Details'],
  ['family', 'users', 'Family Details'],
  ['journey', 'heart', 'Care Journey'],
  ['history', 'history', 'Appointment History'],
  ['payments', 'receipt', 'Payments & Invoices'],
  ['addresses', 'map-pin', 'Saved Addresses'],
  ['notifications', 'bell', 'Notification Settings'],
  ['help', 'circle-help', 'Help & Support'],
  ['privacy', 'shield-check', 'Privacy Policy'],
];

export function Profile() {
  const { db, now, fixedClock, logout, resetDemo, setClock, shiftClock, toast } = useStore();
  const c = db.customer;
  const reset = (persona) => {
    if (!confirm(persona === 'new' ? 'Remove all sessions and bookings?' : 'Replace your data with sample bookings?')) return;
    resetDemo(persona);
    toast('Demo data reset.');
    navigate('/home');
  };
  return html`<div class="page" style="padding-top:20px">
    <div class="row">
      <${Avatar} name=${c.name} size=${64} />
      <div class="grow">
        <div class="strong" style="font-size:19px">${c.name}</div>
        <div class="muted">+91 ${c.mobile}</div>
        ${c.careStage && html`<span class="chip lav" style="margin-top:4px">${stageLabel(c.careStage)}</span>`}
      </div>
    </div>
    <div class="card row help-card">
      <span class="ic"><${Icon} name="headset" size=${22} /></span>
      <span class="grow"><span class="strong">Need help?</span><br /><span class="small muted">Our care team is here ${SUPPORT.hours}.</span></span>
      <a class="btn primary sm" href=${SUPPORT.url}>Contact us</a>
    </div>
    <div class="list">
      ${SECTIONS.filter(([id]) => id !== 'help').map(([id, icon, label]) => html`<button class="list-row" onClick=${() => navigate(`/profile/${id}`)}>
        <span class="ic"><${Icon} name=${icon} size=${18} /></span><span class="grow">${label}</span><${Icon} name="chevron-right" size=${18} /></button>`)}
      <button class="list-row danger" onClick=${() => { if (confirm('Log out of Cradlewell?')) logout(); }}>
        <span class="ic"><${Icon} name="log-out" size=${18} /></span><span class="grow">Logout</span></button>
    </div>

    ${DEMO_MODE && html`<div class="card stack" style="border-style:dashed">
      <div class="row"><${Icon} name="flask-conical" /><span class="section-title">Demo tools</span></div>
      <p class="small muted">${fixedClock ? 'Fixed test clock' : 'Current date and time'} (IST): <strong>${fmtDate(now.date, 'long')}, ${fmtTime(now.time)}</strong>. The Join button opens 10 minutes before a session.</p>
      ${fixedClock && html`<div class="pill-list" style="gap:8px">
        ${['09:00', '15:45', '15:52', '16:20', '17:55', '19:00'].map((t) => html`<button class=${`btn sm ${now.time === t ? 'primary' : 'soft'}`} onClick=${() => setClock(t)}>${fmtTime(t)}</button>`)}
      </div>
      <div class="btn-row"><button class="btn sm soft" onClick=${() => shiftClock(-10)}>− 10 min</button><button class="btn sm soft" onClick=${() => shiftClock(10)}>+ 10 min</button></div>`}
      <div class="divider"></div>
      <button class="btn secondary block" onClick=${() => reset('new')}><${Icon} name="rotate-ccw" /> Reset Demo Data (no sessions)</button>
      <button class="btn soft block" onClick=${() => reset('existing')}>Load sample bookings</button>
      <p class="tiny muted">Demo data is stored on this device only, separately from live customer data.</p>
    </div>`}
  </div>`;
}

export function ProfileSection({ section }) {
  const pages = { personal: Personal, family: Family, journey: Journey, history: History, payments: Payments, addresses: Addresses, notifications: NotifSettings, help: Help, privacy: Privacy };
  const Page = pages[section];
  const title = SECTIONS.find((s) => s[0] === section)?.[2] ?? 'Profile';
  return html`<div><${TopBar} title=${title} back="/profile" /><div class="page">${Page ? html`<${Page} />` : html`<${Empty} title="Not found." />`}</div></div>`;
}

function Personal() {
  const { db, setDb, toast } = useStore();
  const [f, setF] = useState({ name: db.customer.name, mobile: db.customer.mobile, email: db.customer.email, location: db.customer.location });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = (e) => { e.preventDefault(); setDb((d) => ({ ...d, customer: { ...d.customer, ...f } })); toast('Details saved.'); };
  return html`<form class="stack" onSubmit=${save}>
    <div class="field"><label>Customer ID</label><input class="input" value=${db.customer.id} disabled /></div>
    <div class="field"><label for="n">Full name</label><input id="n" class="input" required value=${f.name} onInput=${set('name')} /></div>
    <div class="field"><label for="m">Mobile number</label><input id="m" class="input" inputmode="tel" required value=${f.mobile} onInput=${set('mobile')} /></div>
    <div class="field"><label for="e">Email</label><input id="e" class="input" type="email" value=${f.email} onInput=${set('email')} /></div>
    <div class="field"><label for="l">Location</label><input id="l" class="input" value=${f.location} onInput=${set('location')} /></div>
    <button class="btn primary block" type="submit">Save</button>
  </form>`;
}

function Family() {
  const { db, setDb } = useStore();
  const [f, setF] = useState(null);
  const add = (e) => { e.preventDefault(); setDb((d) => ({ ...d, family: [...d.family, { id: `F-${Date.now()}`, ...f }] })); setF(null); };
  return html`<div class="stack">
    ${db.family.length === 0 && html`<${Empty} icon="users" title="No family members added." />`}
    ${db.family.length > 0 && html`<div class="list">${db.family.map((m) => html`<div class="list-row">
      <${Avatar} name=${m.name} size=${40} />
      <span class="grow"><span class="strong">${m.name}</span><br/><span class="small muted">${m.relation}${m.phone ? ` · ${m.phone}` : ''}${m.dob ? ` · Born ${fmtDate(m.dob, 'full')}` : ''}</span></span>
    </div>`)}</div>`}
    ${f
      ? html`<form class="card stack" onSubmit=${add}>
          <div class="field"><label for="fn">Name</label><input id="fn" class="input" required value=${f.name} onInput=${(e) => setF({ ...f, name: e.target.value })} /></div>
          <div class="field"><label for="fr">Relation</label><select id="fr" class="input" value=${f.relation} onChange=${(e) => setF({ ...f, relation: e.target.value })}>
            ${['Spouse', 'Baby', 'Parent', 'Other'].map((r) => html`<option>${r}</option>`)}</select></div>
          <div class="field"><label for="fp">Phone (optional)</label><input id="fp" class="input" inputmode="tel" value=${f.phone} onInput=${(e) => setF({ ...f, phone: e.target.value })} /></div>
          <div class="btn-row"><button type="button" class="btn soft" onClick=${() => setF(null)}>Cancel</button><button class="btn primary" type="submit">Add</button></div>
        </form>`
      : html`<button class="btn secondary block" onClick=${() => setF({ name: '', relation: 'Spouse', phone: '' })}><${Icon} name="plus" /> Add family member</button>`}
  </div>`;
}

// Updating the stage only changes new recommendations; purchases and appointments stay.
function Journey() {
  const { db, setDb, setDraft, toast } = useStore();
  const cur = db.customer.careStage;
  const [stage, setStage] = useState(cur ?? { type: 'postpartum', age: '15-30d' });
  const save = () => { setDb((d) => ({ ...d, customer: { ...d.customer, careStage: stage } })); setDraft({ stage }); toast('Care stage updated.'); };
  return html`<div class="stack">
    <div class="card lav small">Current stage: <strong>${cur ? stageLabel(cur) : 'Not set'}</strong></div>
    <div class="btn-row">
      ${[['pregnancy', 'Pregnancy'], ['postpartum', 'Postpartum']].map(([t, l]) => html`<button class=${`opt ${stage.type === t ? 'selected' : ''}`} style="justify-content:center"
        onClick=${() => setStage(t === 'pregnancy' ? { type: t, month: stage.month ?? 4 } : { type: t, age: stage.age ?? '15-30d' })}>${l}</button>`)}
    </div>
    ${stage.type === 'pregnancy'
      ? html`<div class="field"><label>Month of pregnancy</label><div class="grid3">${[3, 4, 5, 6, 7, 8, 9].map((m) => html`<button class=${`month ${stage.month === m ? 'selected' : ''}`} onClick=${() => setStage({ ...stage, month: m })}><small>Month</small>${m}</button>`)}</div></div>`
      : html`<div class="field"><label>Baby's age</label><div class="stack-sm">${babyAges.map((a) => html`<button class=${`opt ${stage.age === a.id ? 'selected' : ''}`} onClick=${() => setStage({ ...stage, age: a.id })}><span class="radio"></span>${a.label}</button>`)}</div></div>`}
    <div class="alert info small"><${Icon} name="info" size=${18} /><span>Changing your stage only changes which services we recommend for new bookings. Your purchased services and confirmed appointments stay as they are.</span></div>
    <button class="btn primary block" onClick=${save}>Save care stage</button>
  </div>`;
}

function History() {
  const { db, now } = useStore();
  const list = [...db.sessions].sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start));
  if (!list.length) return html`<${Empty} title="No appointments yet." />`;
  return html`<div class="list">${list.map((s) => {
    const pro = getPerson(s.proId);
    return html`<button class="list-row" onClick=${() => navigate(s.mode === 'home' ? `/care/plan/${s.bookingId}` : `/appointment/${s.id}`)}>
      <${Avatar} person=${pro} size=${40} />
      <span class="grow"><span class="strong small">${s.title}</span><br/><span class="tiny muted">${pro.name} · ${fmtDate(s.date)} · ${fmtTimeRange(s.start, s.end)}</span></span>
      <${StatusChip} status=${displayStatus(s, now)} />
    </button>`;
  })}</div>`;
}

function Payments() {
  const { db } = useStore();
  const list = [...db.payments].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  if (!list.length) return html`<${Empty} icon="receipt" title="No payments yet." />`;
  return html`<div class="stack">
    <div class="list">${list.map((p) => {
      const b = db.bookings.find((x) => x.id === p.bookingId);
      const title = bookingTitle(b);
      return html`<button class="list-row" onClick=${() => navigate(`/receipt/${p.id}`)}>
        <span class="ic"><${Icon} name="receipt" size=${18} /></span>
        <span class="grow"><span class="strong small">${title}</span><br/><span class="tiny muted">${p.invoiceNo} · ${fmtDate(p.date)} · ${p.method}</span></span>
        <span class="stack-sm" style="align-items:flex-end;gap:2px"><span class="strong">${rupees(p.amount)}</span><${StatusChip} status=${p.status} /></span>
      </button>`;
    })}</div>
    <p class="tiny muted">All payments are simulated demo records.</p>
  </div>`;
}

function Addresses() {
  const { db, setDb } = useStore();
  const [f, setF] = useState(null);
  const add = (e) => { e.preventDefault(); setDb((d) => ({ ...d, addresses: [...d.addresses, { id: `A-${Date.now()}`, city: 'Bengaluru', ...f }] })); setF(null); };
  return html`<div class="stack">
    <div class="list">${db.addresses.map((a) => html`<div class="list-row">
      <span class="ic"><${Icon} name="map-pin" size=${18} /></span>
      <span class="grow"><span class="strong">${a.label}</span><br/><span class="small muted">${a.line1}, ${a.line2 ? `${a.line2}, ` : ''}${a.area}, ${a.city} ${a.pincode}</span></span>
    </div>`)}</div>
    ${f
      ? html`<form class="card stack" onSubmit=${add}>
          <div class="field"><label for="a1">Label</label><input id="a1" class="input" required value=${f.label} onInput=${(e) => setF({ ...f, label: e.target.value })} /></div>
          <div class="field"><label for="a2">Flat / house, building</label><input id="a2" class="input" required value=${f.line1} onInput=${(e) => setF({ ...f, line1: e.target.value })} /></div>
          <div class="field"><label for="a3">Street, landmark</label><input id="a3" class="input" value=${f.line2} onInput=${(e) => setF({ ...f, line2: e.target.value })} /></div>
          <div class="grid2">
            <div class="field"><label for="a4">Area</label><select id="a4" class="input" value=${f.area} onChange=${(e) => setF({ ...f, area: e.target.value })}>${AREAS.map((a) => html`<option>${a}</option>`)}</select></div>
            <div class="field"><label for="a5">Pincode</label><input id="a5" class="input" required inputmode="numeric" maxlength="6" value=${f.pincode} onInput=${(e) => setF({ ...f, pincode: e.target.value })} /></div>
          </div>
          <div class="btn-row"><button type="button" class="btn soft" onClick=${() => setF(null)}>Cancel</button><button class="btn primary" type="submit">Save</button></div>
        </form>`
      : html`<button class="btn secondary block" onClick=${() => setF({ label: 'Home', line1: '', line2: '', area: 'Whitefield', pincode: '' })}><${Icon} name="plus" /> Add address</button>`}
  </div>`;
}

function NotifSettings() {
  const { db, setDb } = useStore();
  const rows = [['reminders', 'Appointment reminders'], ['sessionAlerts', 'Session starting alerts (30 and 10 min)'], ['payments', 'Payment and booking updates'], ['offers', 'News and offers']];
  const toggle = (k) => setDb((d) => ({ ...d, settings: { ...d.settings, [k]: !d.settings[k] } }));
  return html`<div class="list">${rows.map(([k, label]) => html`<div class="list-row">
    <span class="grow">${label}</span>
    <button class=${`switch ${db.settings[k] ? 'on' : ''}`} role="switch" aria-checked=${!!db.settings[k]} aria-label=${label} onClick=${() => toggle(k)}></button>
  </div>`)}</div>`;
}

function Help() {
  const coordinator = getPerson('CW-E-001');
  return html`<div class="stack">
    <div class="card stack">
      <div class="row"><${Avatar} person=${coordinator} size=${48} /><div class="grow"><div class="strong">${coordinator.name}</div><div class="small muted">Your care coordinator</div></div></div>
      <a class="btn primary block" href=${SUPPORT.url}><${Icon} name="mail" /> Contact Care Team</a>
      <p class="tiny muted center">${SUPPORT.hours} · demo support channel</p>
    </div>
    <div class="card stack-sm small">
      <div class="strong">Common questions</div>
      <p><strong>How do I join an online session?</strong> Open Home and tap Join session. It becomes active 10 minutes before the start time.</p>
      <p><strong>Can I change my nurse's dates?</strong> Contact your care coordinator; changes depend on the nurse's availability.</p>
      <p><strong>Is this an emergency service?</strong> No. In an emergency, call 112 or go to the nearest hospital.</p>
    </div>
  </div>`;
}

function Privacy() {
  return html`<div class="card stack small">
    <${Logo} />
    <div class="alert warn small">Placeholder for the demo. Replace with Cradlewell's approved privacy policy before publishing.</div>
    <p>We collect only the information needed to provide your care: contact details, care stage, addresses and booking history.</p>
    <p>Health-related information is visible only to you and the professionals assigned to your care. Meeting links are shared only with you and your assigned professional.</p>
    <p>In this demo, all data stays on this device and nothing is sent to a server.</p>
  </div>`;
}

export function SignedOut() {
  const { login } = useStore();
  return html`<div class="page" style="padding-top:80px;align-items:center;text-align:center">
    <${Logo} />
    <h1 class="page-title">You're signed out</h1>
    <p class="muted">Sign in to see your care schedule.</p>
    <button class="btn primary block" onClick=${() => { login(); navigate('/home'); }}>Sign in as demo customer</button>
  </div>`;
}
