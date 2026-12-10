import { html, useState, Icon, navigate, rupees } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty, StatusChip, LocateButton } from '../components.js';
import { getPerson, babyAges, stageLabel, bookingTitle } from '../../lib/catalog.js';
import { displayStatus } from '../../lib/bookings.js';
import { fmtDate, fmtTime, fmtTimeRange } from '../../lib/dates.js';
import { SUPPORT, DEMO_MODE, RESCHEDULE_CUTOFF_MIN, MAX_RESCHEDULES } from '../../config.js';
import { Logo } from './home.js';

// Profile pages. Care Journey, Appointment History and Help keep their pages (linked from elsewhere) but have no row.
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
  ['terms', 'file-text', 'Terms & Conditions'],
  ['refunds', 'file-check', 'Cancellation & Refund Policy'],
  ['delete', 'user-x', 'Delete Account'],
];
const GROUPS = [
  ['My account', ['personal', 'addresses', 'payments']],
  ['Preferences', ['notifications']],
  ['Legal & privacy', ['privacy', 'terms', 'refunds']],
];
const APP_VERSION = '1.0.0'; // as in mobile/app.json

const Row = ({ id }) => {
  const [, icon, label] = SECTIONS.find((x) => x[0] === id);
  return html`<button class="list-row" onClick=${() => navigate(`/profile/${id}`)}>
    <span class="ic"><${Icon} name=${icon} size=${18} /></span><span class="grow">${label}</span><${Icon} name="chevron-right" size=${18} /></button>`;
};

export function Profile() {
  const { db, now, fixedClock, logout, resetDemo, loadDemo, deleteDemo, setClock, shiftClock, toast, session, demo } = useStore();
  const c = db.customer;
  // Offline demo: replaces the data on this phone. Signed in: sample bookings on this phone only (see store.js).
  const load = async () => {
    if (!confirm(session ? 'Show sample bookings on this phone? Your account and its bookings are not changed.' : 'Replace your data with sample bookings?')) return;
    const out = session ? await loadDemo() : resetDemo('existing');
    if (out?.error) { toast(out.error); return; }
    toast('Demo loaded.');
    navigate('/home');
  };
  const remove = () => {
    if (!confirm(session ? 'Delete the demo and go back to your own bookings?' : 'Remove all sessions and bookings?')) return;
    if (session) deleteDemo(); else resetDemo('new');
    toast('Demo deleted.');
    navigate('/home');
  };
  return html`<div class="page profile" style="padding-top:20px">
    <div class="row profile-head">
      <${Avatar} name=${c.name} size=${64} />
      <div class="grow">
        <div class="strong" style="font-size:19px">${c.name}</div>
        <div class="muted">+91 ${c.mobile}</div>
      </div>
      <button class="icon-btn" aria-label="Edit personal details" onClick=${() => navigate('/profile/personal')}><${Icon} name="pencil" size=${18} /></button>
    </div>
    ${GROUPS.map(([title, ids]) => html`<section class="stack-sm">
      <h2 class="profile-group">${title}</h2>
      <div class="list">${ids.map((id) => html`<${Row} id=${id} key=${id} />`)}</div>
    </section>`)}
    <div class="list">
      <button class="list-row quiet" onClick=${() => navigate('/profile/delete')}>
        <span class="ic"><${Icon} name="user-x" size=${18} /></span><span class="grow">Delete Account</span><${Icon} name="chevron-right" size=${18} /></button>
      <button class="list-row danger" onClick=${() => { if (confirm('Log out of Cradlewell?')) logout(); }}>
        <span class="ic"><${Icon} name="log-out" size=${18} /></span><span class="grow">Logout</span></button>
    </div>
    <div class="card row help-card">
      <span class="ic"><${Icon} name="headset" size=${22} /></span>
      <span class="grow"><span class="strong">Need help?</span><br /><span class="small muted">${SUPPORT.hours}</span></span>
      <a class="btn dark sm" href=${SUPPORT.url}>Contact us</a>
    </div>

    ${DEMO_MODE && html`<div class="card stack" style="border-style:dashed">
      <div class="row"><${Icon} name="flask-conical" /><span class="section-title">Demo tools</span></div>
      ${session && html`<p class="small muted">${demo ? 'Demo is on: you are seeing sample bookings on this phone only. Bookings made now are not saved to your account.' : 'Load demo shows sample bookings on this phone only. Your account and its bookings are not changed.'}</p>`}
      ${!session && html`<p class="small muted">${fixedClock ? 'Fixed test clock' : 'Current date and time'} (IST): <strong>${fmtDate(now.date, 'long')}, ${fmtTime(now.time)}</strong>. The Join button opens 10 minutes before a session.</p>`}
      ${!session && fixedClock && html`<div class="pill-list" style="gap:8px">
        ${['09:00', '15:45', '15:52', '16:20', '17:55', '19:00'].map((t) => html`<button class=${`btn sm ${now.time === t ? 'primary' : 'soft'}`} onClick=${() => setClock(t)}>${fmtTime(t)}</button>`)}
      </div>
      <div class="btn-row"><button class="btn sm soft" onClick=${() => shiftClock(-10)}>− 10 min</button><button class="btn sm soft" onClick=${() => shiftClock(10)}>+ 10 min</button></div>`}
      <div class="divider"></div>
      <button class="btn soft block" onClick=${load}><${Icon} name="calendar-plus" /> Load demo</button>
      <button class="btn secondary block" disabled=${!!session && !demo} onClick=${remove}><${Icon} name="trash-2" /> Delete demo</button>
      <p class="tiny muted">Demo data is stored on this device only, separately from live customer data.</p>
    </div>`}

    <footer class="profile-foot">
      <span class="brand">cradlewell</span>
      <span>Version ${APP_VERSION}</span>
      <span>Made with care ♡</span>
    </footer>
  </div>`;
}

export function ProfileSection({ section }) {
  const pages = { personal: Personal, family: Family, journey: Journey, history: History, payments: Payments, addresses: Addresses, notifications: NotifSettings, help: Help, privacy: Privacy, terms: Terms, refunds: Refunds, delete: DeleteAccount };
  const Page = pages[section];
  const title = SECTIONS.find((s) => s[0] === section)?.[2] ?? 'Profile';
  return html`<div><${TopBar} title=${title} back="/profile" /><div class="page">${Page ? html`<${Page} />` : html`<${Empty} title="Not found." />`}</div></div>`;
}

// Only the name can be changed here. Phone number and email are the account's sign-in and contact details:
// the care team changes them on request.
function Personal() {
  const { db, setDb, toast } = useStore();
  const [name, setName] = useState(db.customer.name);
  const save = (e) => { e.preventDefault(); setDb((d) => ({ ...d, customer: { ...d.customer, name: name.trim() || d.customer.name } })); toast('Details saved.'); };
  return html`<form class="stack" onSubmit=${save}>
    <div class="field"><label for="n">Full name</label><input id="n" class="input" required value=${name} onInput=${(e) => setName(e.target.value)} /></div>
    <div class="field"><label for="m">Phone number</label><input id="m" class="input" value=${`+91 ${db.customer.mobile}`} readonly disabled /></div>
    <div class="field"><label for="e">Email</label><input id="e" class="input" value=${db.customer.email || 'Not added'} readonly disabled /></div>
    <p class="tiny muted">To change your phone number or email, contact the care team (${SUPPORT.hours}).</p>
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
            ${['Spouse', 'Baby', 'Parent', 'Other'].map((r) => html`<option value=${r}>${r}</option>`)}</select></div>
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
      const title = b ? bookingTitle(b) : 'Payment';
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
          <${LocateButton} setForm=${setF} />
          <div class="field"><label for="a1">Label</label><input id="a1" class="input" required value=${f.label} onInput=${(e) => setF({ ...f, label: e.target.value })} /></div>
          <div class="field"><label for="a2">Flat / house, building</label><input id="a2" class="input" required value=${f.line1} onInput=${(e) => setF({ ...f, line1: e.target.value })} /></div>
          <div class="field"><label for="a3">Street, landmark</label><input id="a3" class="input" value=${f.line2} onInput=${(e) => setF({ ...f, line2: e.target.value })} /></div>
          <div class="grid2">
            <div class="field"><label for="a4">Area</label><input id="a4" class="input" required placeholder="e.g. Whitefield" value=${f.area} onInput=${(e) => setF({ ...f, area: e.target.value })} /></div>
            <div class="field"><label for="a5">Pincode</label><input id="a5" class="input" required inputmode="numeric" maxlength="6" value=${f.pincode} onInput=${(e) => setF({ ...f, pincode: e.target.value })} /></div>
          </div>
          <div class="btn-row"><button type="button" class="btn soft" onClick=${() => setF(null)}>Cancel</button><button class="btn primary" type="submit">Save</button></div>
        </form>`
      : html`<button class="btn secondary block" onClick=${() => setF({ label: 'Home', line1: '', line2: '', area: '', pincode: '' })}><${Icon} name="plus" /> Add address</button>`}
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

// Legal pages, written for this app. Have them reviewed by a lawyer before publishing.
// Edit LEGAL_UPDATED when the text changes.
const LEGAL_UPDATED = '7 December 2026';
const LegalDoc = ({ intro, sections }) => html`<article class="card legal">
  <${Logo} />
  <p class="tiny muted">Last updated: ${LEGAL_UPDATED}</p>
  ${intro && html`<p>${intro}</p>`}
  ${sections.map(([title, ...paras]) => html`<section>
    <h3>${title}</h3>
    ${paras.map((x) => (Array.isArray(x) ? html`<ul>${x.map((li) => html`<li>${li}</li>`)}</ul>` : html`<p>${x}</p>`))}
  </section>`)}
  <section><h3>Contact us</h3><p>Cradlewell care team, ${SUPPORT.hours}. <a href=${SUPPORT.url}>Email the care team</a>. You can also use the Need help? card at the bottom of Profile.</p></section>
</article>`;

function Privacy() {
  return html`<${LegalDoc}
    intro="Cradlewell helps families in Bengaluru with newborn nursing at home and online sessions with experts during pregnancy and after birth. This policy explains what information we collect in the Cradlewell app, why we collect it, who sees it and the choices you have."
    sections=${[
      ['1. Information we collect',
        ['Account details: your name, mobile number and email address.',
         'Care details: your care stage (for example, month of pregnancy or your baby\'s age) and the care address where our nurse visits.',
         'Bookings: the services, packages, dates, shift timings, nurses and experts you book, and any request you make (such as asking for a replacement nurse).',
         'Payments: the amount, date, payment method and invoice number. Card and UPI details are handled by the payment provider; we do not store them.',
         'Messages and notifications we send you about your care.']],
      ['2. How we use it',
        ['To book, schedule and deliver your care, including sending a backup nurse when your nurse is away.',
         'To show you the right services for your stage.',
         'To send reminders, session alerts and booking updates (you can turn these off in Notification Settings).',
         'To issue receipts and invoices and to meet legal and tax duties.',
         'To keep the service safe and to answer your questions.'],
        'We do not sell your information and we do not use it for advertising by others.'],
      ['3. Who can see it',
        ['Your nurse (and a backup nurse, if one covers a shift): your name, phone number, care address and shift details, only for the visits they are assigned to.',
         'Your expert: your name and session details for the sessions you book with them.',
         'The Cradlewell care team: what they need to arrange and support your care.',
         'Service providers who help us run the app: online sessions take place on Google Meet; some expert bookings are made on Cal.com, which receives your name, email and phone number to confirm the booking; payments go through the payment provider.',
         'Authorities, only when the law requires it.'],
        'Other families never see your name, address or bookings. When a nurse or expert is booked by someone else, the app only shows that time as unavailable.'],
      ['4. Your baby\'s information', 'Details about your baby (such as age) are given by you, as the parent or guardian, and are used only to plan care.'],
      ['5. How long we keep it', 'We keep your information while your account is open. When you ask us to delete your account, we delete it, except invoices and payment records that the law requires us to keep for a set time.'],
      ['6. Your choices and rights',
        ['See and correct your details in Profile. To change your phone number or email, contact the care team.',
         'Turn notifications on or off in Notification Settings.',
         'Ask us for a copy of your information, or to correct or delete it.',
         'Delete your account from Profile > Delete Account.',
         'Withdraw your consent at any time; we may then be unable to provide some services.'],
        'These rights follow India\'s Digital Personal Data Protection Act, 2023. If you are not happy with our answer, you can raise a complaint with the Data Protection Board of India.'],
      ['7. Security', 'We protect your information and only people who need it for your care can see it. No system is perfectly secure; if a breach affects you, we will tell you and the authorities as the law requires.'],
      ['8. Changes', 'If we change this policy, we will update the date above and tell you in the app when the change matters to you.'],
    ]} />`;
}

function Terms() {
  return html`<${LegalDoc}
    intro="These terms apply when you use the Cradlewell app to book newborn nursing at home or online sessions with our experts. By booking, you agree to them."
    sections=${[
      ['1. Our services',
        ['Newborn nursing at home: a trained nurse visits your care address for day shifts (8 hours) or night shifts (9 hours), in packages of 3, 15, 30 or 45 service days. Sundays are weekly offs and are not counted as service days.',
         'Packages with expert care also include online sessions (for example lactation, yoga, mental health or nutrition), scheduled as described in the app.',
         'Online expert sessions: video consultations on Google Meet. Group yoga classes run at the fixed times shown in the app.'],
        'Cradlewell gives care and guidance. It is not a medical emergency service and does not replace your doctor. In an emergency, call 112 or go to the nearest hospital.'],
      ['2. Your account', 'You must be 18 or older. Keep your details correct and up to date, especially your phone number and care address, so we can reach you and your nurse can find you. You are responsible for bookings made from your account.'],
      ['3. Booking and payment', 'Prices are shown in Indian rupees before you pay. A booking is confirmed once payment is complete. A nurse you choose is held for you for a short time while you pay; if payment is not completed, the hold is released.'],
      ['4. Your nurse',
        ['We assign a nurse who is free for every day of your package. You can ask to continue with the same nurse when you extend care.',
         'If your nurse is unwell or away, we send a backup nurse and let you know in the app.',
         'You can ask for a replacement nurse from Care details; the care team will contact you.',
         'Nurses look after the baby and the mother\'s recovery. They do not do household work, cooking for the family or care for other people in the home.',
         'Please provide a safe home, an adult family member at home during the shift, and access to clean water and a place to rest during night shifts.']],
      ['5. Expert sessions', 'Join from the app; the Join button opens 10 minutes before the session. You can reschedule up to 1 hour before it starts. If you miss a session without telling us, it counts as used.'],
      ['6. Extending care', 'You can extend your care from My Bookings before your current care ends. Extensions start after your current care ends and depend on nurse availability.'],
      ['7. Conduct', 'We expect respectful behaviour towards our nurses and experts, and they will treat your family with respect. We may stop a service if anyone is unsafe, abusive or asked to do something outside these terms.'],
      ['8. Our responsibility', 'We take care in choosing and training our nurses and experts. To the extent the law allows, our responsibility for any claim about a booking is limited to the amount you paid for that booking.'],
      ['9. Cancellations and refunds', 'See the Cancellation & Refund Policy in Profile.'],
      ['10. Changes and law', 'We may update these terms; the date above shows the latest version. These terms are governed by the laws of India, and the courts in Bengaluru have jurisdiction.'],
    ]} />`;
}

function Refunds() {
  return html`<${LegalDoc}
    intro="How changes, cancellations and refunds work for bookings made in the Cradlewell app."
    sections=${[
      ['1. Online expert sessions',
        [`Reschedule for free up to ${RESCHEDULE_CUTOFF_MIN / 60} hour before the session starts, from the appointment in My Bookings. Each session can be rescheduled at most ${MAX_RESCHEDULES} times.`,
         'If the expert cannot attend, we offer you a new time or a full refund for that session.',
         'Missed sessions (no-shows) are not refunded.']],
      ['2. Home nursing',
        ['To change dates or stop care, contact the care team. Days already served are not refunded.',
         'If you stop care before it ends, we refund the unused service days after deducting any days already served.',
         'If we cannot send a nurse or a backup nurse on a booked day, that day is refunded or added to the end of your care, as you prefer.']],
      ['3. Packages', 'Sessions and service days in a package are used in order. Unused online sessions are valid for the period shown when you booked; after that they expire.'],
      ['4. How refunds are paid', 'Approved refunds go back to the original payment method within 7 working days. Your bank may take a few more days to show it.'],
    ]} />`;
}

// Account deletion is a request: the care team confirms by phone, closes open bookings and deletes the data.
function DeleteAccount() {
  const { db, setDb, toast, now: today } = useStore();
  const sent = (db.enquiries ?? []).find((e) => e.type === 'delete-account' && e.status === 'received');
  const request = () => {
    if (!confirm('Send a request to delete your Cradlewell account?')) return;
    const now = today.date; // India date (toISOString would give the UTC date before 05:30)
    setDb((d) => ({ ...d, enquiries: [...(d.enquiries ?? []), { id: `Q-${Date.now()}`, type: 'delete-account', status: 'received', createdAt: now,
      note: 'Customer asked to delete the account from Profile.', phone: d.customer.mobile }] }));
    toast('Request sent. Our care team will call you to confirm.');
  };
  return html`<div class="stack">
    <div class="card stack small">
      <p class="strong">Deleting your account removes your profile, family details, addresses and booking history.</p>
      <p class="muted">Our care team will call you to confirm, finish or cancel any upcoming care, and then delete your data. Invoices we must keep by law are kept for the required time.</p>
    </div>
    ${sent ? html`<div class="alert info small"><${Icon} name="circle-check" size=${18} /><span>Request sent on ${fmtDate(sent.createdAt, 'full')}. Our care team will call you.</span></div>`
      : html`<button class="btn danger block" onClick=${request}><${Icon} name="user-x" /> Request account deletion</button>`}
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
