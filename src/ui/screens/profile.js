import { html, useState, Icon, navigate, rupees, canGoBack } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar, TopBar, Empty, StatusChip, LocateButton, ask } from '../components.js';
import { getPerson, professionals, babyAges, stageLabel, bookingTitle } from '../../lib/catalog.js';
import { displayStatus } from '../../lib/bookings.js';
import { fmtDate, fmtTimeRange } from '../../lib/dates.js';
import { SUPPORT, RESCHEDULE_CUTOFF_MIN, MAX_RESCHEDULES } from '../../config.js';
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
  ['contact', 'headset', 'Contact us'],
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
  const { db, logout } = useStore();
  const c = db.customer;
  // Opened from another page (e.g. the payment screen): Back returns there.
  return html`<div>${canGoBack() && html`<${TopBar} title="Profile" />`}<div class="page profile" style="padding-top:20px">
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
      <button class="list-row danger" onClick=${async () => { if (await ask('Log out of Cradlewell?', { yes: 'Log out' })) logout(); }}>
        <span class="ic"><${Icon} name="log-out" size=${18} /></span><span class="grow">Logout</span></button>
    </div>
    <div class="card row help-card">
      <span class="ic"><${Icon} name="headset" size=${22} /></span>
      <span class="grow"><span class="strong">Need help?</span><br /><span class="small muted">${SUPPORT.hours}</span></span>
      <button class="btn primary sm" style="border-radius:999px" onClick=${() => navigate('/profile/contact')}>Contact us</button>
    </div>

    <footer class="profile-foot">
      <span class="brand">cradlewell</span>
      <span>Version ${APP_VERSION}</span>
      <span>Made with care ♡</span>
    </footer>
  </div></div>`;
}

export function ProfileSection({ section }) {
  const pages = { personal: Personal, family: Family, journey: Journey, history: History, payments: Payments, addresses: Addresses, notifications: NotifSettings, help: Help, contact: Contact, privacy: Privacy, terms: Terms, refunds: Refunds, delete: DeleteAccount };
  const Page = pages[section];
  const title = SECTIONS.find((s) => s[0] === section)?.[2] ?? 'Profile';
  return html`<div><${TopBar} title=${title} /><div class="page">${Page ? html`<${Page} />` : html`<${Empty} title="Not found." />`}</div></div>`;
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
  </div>`;
}

function Addresses() {
  const { db, setDb, now, toast } = useStore();
  const [f, setF] = useState(null);
  // An address the nurse still comes to (a nursing booking with visits from today on) stays: Extend care uses it.
  const inUse = (a) => db.bookings.some((b) => b.address?.id === a.id && b.status !== 'cancelled'
    && db.sessions.some((s) => s.bookingId === b.id && s.status !== 'cancelled' && s.date >= now.date));
  const remove = async (a) => {
    if (!await ask(`Delete the address "${a.label}"?`, { yes: 'Delete', danger: true })) return;
    setDb((d) => ({ ...d, addresses: d.addresses.filter((x) => x.id !== a.id) }));
    toast('Address deleted.');
  };
  const add = (e) => { e.preventDefault(); setDb((d) => ({ ...d, addresses: [...d.addresses, { id: `A-${Date.now()}`, city: 'Bengaluru', ...f }] })); setF(null); };
  return html`<div class="stack">
    <div class="list">${db.addresses.map((a) => html`<div class="list-row">
      <span class="ic"><${Icon} name="map-pin" size=${18} /></span>
      <span class="grow"><span class="strong">${a.label}</span><br/><span class="small muted">${a.line1}, ${a.line2 ? `${a.line2}, ` : ''}${a.area}, ${a.city} ${a.pincode}</span>
        ${inUse(a) && html`<br/><span class="tiny muted">In use for your nursing care</span>`}</span>
      ${!inUse(a) && html`<button class="icon-btn danger" aria-label=${`Delete ${a.label}`} onClick=${() => remove(a)}><${Icon} name="trash-2" size=${18} /></button>`}
    </div>`)}</div>
    ${!db.addresses.length && html`<p class="small muted">No saved addresses.</p>`}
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

// The care team's number and email: tap the number to call, or the email to write (the phone opens its dialler or mail
// app). Used by Contact us and Help.
function ContactRows() {
  const tel = SUPPORT.phone.replace(/[^\d+]/g, '');
  return html`<div class="list">
      ${tel && html`<a class="list-row" href=${`tel:${tel}`}>
        <span class="ic"><${Icon} name="phone" size=${18} /></span>
        <span class="grow"><span class="strong">Call us</span><br /><span class="small muted">${SUPPORT.phone}</span></span>
        <${Icon} name="chevron-right" size=${18} /></a>`}
      <a class="list-row" href=${SUPPORT.url}>
        <span class="ic"><${Icon} name="mail" size=${18} /></span>
        <span class="grow"><span class="strong">Email us</span><br /><span class="small muted">${SUPPORT.email}</span></span>
        <${Icon} name="chevron-right" size=${18} /></a>
    </div>`;
}

function Contact() {
  return html`<div class="stack">
    <${ContactRows} />
    <p class="tiny muted center">${SUPPORT.hours}</p>
  </div>`;
}

// The family's care coordinator: one in their care team, else the team's coordinator. Only someone in the current team
// (from the server when live): no card while there is none.
function Help() {
  const { db } = useStore();
  const coordinators = professionals.filter((p) => p.role === 'coordinator' && p.active !== false);
  const coordinator = coordinators.find((p) => db.careTeam?.includes(p.id)) ?? coordinators[0];
  return html`<div class="stack">
    ${coordinator && html`<div class="card">
      <div class="row"><${Avatar} person=${coordinator} size=${48} /><div class="grow"><div class="strong">${coordinator.name}</div><div class="small muted">Your care coordinator</div></div></div>
    </div>`}
    <${ContactRows} />
    <p class="tiny muted center">${SUPPORT.hours}</p>
    <div class="card stack-sm small">
      <div class="strong">Common questions</div>
      <p><strong>How do I join an online session?</strong> Open Home and tap Join session. It becomes active 5 minutes before the start time.</p>
      <p><strong>Can I change my nurse's dates?</strong> Contact your care coordinator; changes depend on the nurse's availability.</p>
      <p><strong>Is this an emergency service?</strong> No. In an emergency, call 112 or go to the nearest hospital.</p>
    </div>
  </div>`;
}

// Legal pages, written for this app. Have them reviewed by a lawyer before publishing.
// Edit LEGAL_UPDATED when the text changes.
const LEGAL_UPDATED = '18 December 2026';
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
        ['Account details: your name, mobile number and email address. You sign in with your mobile number and a one-time code we send by SMS; we do not use passwords.',
         'Care details: your care stage (for example, month of pregnancy or your baby\'s age) and the care address where our nurse visits. If you pick your address on the map, or ask the app to use your current location, we use that position once to fill in the address. We do not track your location.',
         'Bookings: the services, packages, dates, shift timings, nurses and experts you book, and any request you make (such as asking for a replacement nurse).',
         'Visits: when your nurse checks in and checks out, confirmed with the Check-in and Check-out PINs shown in your app, and the ratings and comments you give after a visit.',
         'Chat: the messages, photos and files you send to your nurse in the app, and hers to you.',
         'Payments: the amount, date, payment method, invoice number and the payment provider\'s reference. Card and UPI details are handled by Razorpay, our payment provider; we do not store them.',
         'Your device: a random ID for the app on your phone and whether it is Android or iPhone, so we know the app is installed and can keep it working.',
         'Messages and notifications we send you about your care.']],
      ['2. How we use it',
        ['To book, schedule and deliver your care, including sending a backup nurse when your nurse is away.',
         'To show you the right services for your stage.',
         'To confirm that each visit took place, and to show you where your nurse is while she is on her way to you.',
         'To learn from your ratings and improve our care.',
         'To send reminders, session alerts and booking updates (you can turn these off in Notification Settings).',
         'To issue receipts and invoices and to meet legal and tax duties.',
         'To keep the service safe and to answer your questions.'],
        'We do not sell your information and we do not use it for advertising by others.'],
      ['3. Who can see it',
        ['Your nurse (and a backup nurse, if one covers a shift): your name, phone number, care address, shift details and your chat with her, only for the visits she is assigned to.',
         'Your expert: your name and session details for the sessions you book with them.',
         'The Cradlewell care team: what they need to arrange and support your care. Your visit ratings and comments are seen only by the care team, not by the nurse.',
         'Service providers who help us run the app: sign-in codes are sent by SMS through MSG91; payments go through Razorpay; a map position you choose (or your current location, when you ask for it) is sent to Google Maps to find the address; online sessions take place on Google Meet; some expert bookings are made on Cal.com or Hashboard, which receive your name, email and phone number to confirm the booking.',
         'Authorities, only when the law requires it.'],
        'Other families never see your name, address or bookings. When a nurse or expert is booked by someone else, the app only shows that time as unavailable.'],
      ['4. Your baby\'s information', 'Details about your baby (such as age) are given by you, as the parent or guardian, and are used only to plan care.'],
      ['5. How long we keep it',
        ['Chat messages, photos and files are deleted automatically 48 hours after they are sent.',
         'The rest we keep while your account is open. When you ask us to delete your account, we delete it, except invoices and payment records that the law requires us to keep for a set time.']],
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
      ['2. Your account', 'You must be 18 or older. You sign in with your mobile number and a one-time code sent by SMS; never share this code with anyone, including our staff. Keep your details correct and up to date, especially your phone number and care address, so we can reach you and your nurse can find you. You are responsible for bookings made from your account.'],
      ['3. Booking and payment', 'Prices are shown in Indian rupees before you pay. Payments are made through Razorpay. A booking is confirmed once payment is complete. A nurse you choose is held for you for a short time while you pay; if payment is not completed, the hold is released. If a payment goes through but the booking cannot be made, the money is refunded automatically.'],
      ['4. Your nurse',
        ['We assign a nurse who is free for every day of your package. You can ask to continue with the same nurse when you extend care.',
         'If your nurse is unwell or away, we send a backup nurse and let you know in the app.',
         'You can ask for a replacement nurse from Care details; the care team will contact you.',
         'Nurses look after the baby and the mother\'s recovery. They do not do household work, cooking for the family or care for other people in the home.',
         'Please provide a safe home, an adult family member at home during the shift, and access to clean water and a place to rest during night shifts.']],
      ['5. Visit PINs and tracking',
        ['Your app shows PINs for each visit: give the Check-in PIN to your nurse when she arrives and the Check-out PIN when she leaves. Giving a PIN confirms that the visit started or ended, so share it only with the nurse who is at your home.',
         'While your nurse is on her way, the app can show where she is and when she should arrive. This is an estimate and depends on her phone and network.']],
      ['6. Chat with your nurse', 'You can message your nurse and send photos or files about your care. Messages are deleted 48 hours after they are sent. Your nurse may not reply straight away, especially outside her shift. Chat is not for emergencies: in an emergency, call 112.'],
      ['7. Expert sessions', 'Join from the app; the Join button opens 5 minutes before the session. You can reschedule up to 1 hour before it starts. If you miss a session without telling us, it counts as used.'],
      ['8. Extending care', 'You can extend your care from My Bookings before your current care ends. Extensions start after your current care ends and depend on nurse availability.'],
      ['9. Conduct', 'We expect respectful behaviour towards our nurses and experts, in person and in chat, and they will treat your family with respect. We may stop a service if anyone is unsafe, abusive or asked to do something outside these terms.'],
      ['10. Our responsibility', 'We take care in choosing and training our nurses and experts. To the extent the law allows, our responsibility for any claim about a booking is limited to the amount you paid for that booking.'],
      ['11. Cancellations and refunds', 'See the Cancellation & Refund Policy in Profile.'],
      ['12. Changes and law', 'We may update these terms; the date above shows the latest version. These terms are governed by the laws of India, and the courts in Bengaluru have jurisdiction.'],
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
  const request = async () => {
    if (!await ask('Send a request to delete your Cradlewell account?', { yes: 'Send request', danger: true })) return;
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
