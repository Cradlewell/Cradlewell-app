// Home for customers who have not booked anything yet. One clear first step (the free care
// consultation in WelcomeHero), then help choosing care for their stage. Home switches to the
// schedule dashboard automatically after the first booking.
import { html, Icon, navigate, rupees } from '../core.js';
import { useStore } from '../../store.js';
import { Avatar } from '../components.js';
import { eligibleServices, nursingPackages, professionals, expertsForService, stageLabel } from '../../lib/catalog.js';
import { fmtDate } from '../../lib/dates.js';
import { HomeHeader } from './home.js';

// Shown to new members and whenever nothing is scheduled.
export function WelcomeHero() {
  return html`<div class="hero-welcome">
    <div class="hero-top">
      <div class="grow">
        <h2>Motherhood, made simpler.</h2>
        <p>Professional care from pregnancy to your baby's first birthday.</p>
      </div>
      <img src="assets/care/welcome-mother.png" alt="Mother holding her newborn baby" width="107" height="146" />
    </div>
    <button class="btn dark block" onClick=${() => navigate('/book/service/free-consult')}>Book free care consultation</button>
    <div class="hero-note">20-minute introductory call</div>
  </div>`;
}

const STEPS = [
  ['Tell us your stage', "Your pregnancy month or your baby's age, so we only show care that fits."],
  ['Choose an expert or nurse', 'See real availability, pick a time or care dates, and pay securely.'],
  ['Get care', 'Join online sessions from Home, or welcome your nurse at home.'],
];

export function WelcomeHome() {
  const { db, now, draft, setDraft } = useStore();
  const first = db.customer.name.split(' ')[0];
  const stage = draft.stage ?? db.customer.careStage;
  const answered = stage && (stage.type === 'pregnancy' ? stage.month : stage.age);
  const recs = answered ? eligibleServices(stage).filter((x) => x.id !== 'free-consult').slice(0, 6) : [];
  const experts = answered
    ? [...new Set(recs.flatMap((x) => expertsForService(x.id)))]
    : professionals.filter((p) => p.role === 'consultant');
  const showNursing = !stage || stage.type === 'postpartum' || (stage.month ?? 0) >= 7;
  const trial = nursingPackages()[0];
  const chooseStage = (type) => { setDraft({ stage: type === 'pregnancy' ? { type, month: 4 } : { type, age: null } }); navigate('/book'); };
  const openService = (id) => { setDraft({ stage }); navigate(`/book/service/${id}`); };
  const openNursing = () => { setDraft({ kind: 'nursing', serviceId: stage?.type === 'pregnancy' ? 'advance-nursing' : 'newborn-nursing' }); navigate('/book/nursing'); };

  return html`<div>
    <div class="home-head">
      <${HomeHeader} />
      <div>
        <div class="date-line">${fmtDate(now.date, 'long')}</div>
        <h1 class="greet">Welcome, ${first}!</h1>
        <p class="sub">Let's find the right care for you and your little one.</p>
      </div>
    </div>
    <div class="page">
      <${WelcomeHero} />

      <div class="card flat row" style="gap:12px">
        <span style="color:var(--primary);display:grid"><${Icon} name="calendar" size=${22} /></span>
        <div class="grow"><div class="strong small">No sessions scheduled.</div><div class="small muted">Find the right care for you and your baby.</div></div>
        <button class="btn sm soft" onClick=${() => navigate('/book')}>Book Care</button>
      </div>

      ${!answered && html`<section class="stack-sm">
        <div class="section-title">Where are you in your journey?</div>
        <div class="type-toggle">
          <button onClick=${() => chooseStage('pregnancy')}><${Icon} name="heart" size=${18} />Pregnancy</button>
          <button onClick=${() => chooseStage('postpartum')}><${Icon} name="baby" size=${18} />Postpartum</button>
        </div>
      </section>`}

      ${answered && html`<section class="stack-sm">
        <div class="section-head"><span class="section-title">Recommended for you</span><span class="chip lav">${stageLabel(stage).split(' — ')[1]}</span></div>
        <div class="grid3">
          ${recs.map((x) => html`<button class="tile" onClick=${() => openService(x.id)}><span class="ic"><${Icon} name=${x.icon} size=${22} /></span>${x.short}</button>`)}
        </div>
        <button class="link-btn" style="align-self:flex-start" onClick=${() => navigate('/book')}>See all services</button>
      </section>`}

      ${showNursing && html`<div class="card lav stack">
        <div class="row top">
          <span style="color:var(--primary);display:grid"><${Icon} name="baby" size=${26} /></span>
          <div class="grow">
            <div class="strong">Newborn nursing at home</div>
            <div class="small">Trained newborn nurses for day or night care${stage?.type === 'pregnancy' ? ', booked before your due date' : ''}. Try the ${trial.name} for ${rupees(trial.price)}.</div>
          </div>
        </div>
        <button class="btn secondary block" onClick=${openNursing}>View nursing packages</button>
      </div>`}

      <section class="stack-sm">
        <div class="section-title">Meet our experts</div>
        <div class="hscroll" style="gap:4px">
          ${experts.map((p) => html`<button class="team-item" style="width:96px;flex:none" onClick=${() => navigate(`/pro/${p.id}`)}>
            <${Avatar} person=${p} size=${64} /><span class="n">${p.name.split(' ')[0]}</span><span class="d">${p.designation}</span>
          </button>`)}
        </div>
      </section>

      <section class="card stack">
        <div class="section-title">How Cradlewell works</div>
        ${STEPS.map(([t, d], i) => html`<div class="row top" style="gap:12px">
          <span class="step-num">${i + 1}</span>
          <div class="grow"><div class="strong small">${t}</div><div class="small muted">${d}</div></div>
        </div>`)}
      </section>
    </div>
  </div>`;
}
