// Visit feedback: 30 minutes after a nurse checks out, the family rates the nurse (1 to 5 stars) and may pick one thing
// she could do better.
// It covers every screen until Submit (server/api.mjs, /api/app/rating) or Cancel: Cancel hides it for the rest of the day
// (IST, kept on this phone); the next day it comes back with the same rules (still only visits of the last 7 days).
// Only with the Cradlewell server; asked when the app opens, comes back on screen, and once a minute while open.
import { html, useState, useEffect } from './core.js';
import { useStore } from '../store.js';
import { Avatar } from './components.js';
import { getPerson } from '../lib/catalog.js';
import { ratingDue, ratingSend } from '../lib/sync.js';
import { fmtDate, fmtTimeRange, realNowIST } from '../lib/dates.js';
import { WORDS, NURSE_TOPICS } from '../lib/feedback.js';

const SKIP_KEY = 'cradlewell:rating-skip'; // the date Cancel was tapped
const skippedToday = () => { try { return localStorage.getItem(SKIP_KEY) === realNowIST().date; } catch { return false; } };
const skipToday = () => { try { localStorage.setItem(SKIP_KEY, realNowIST().date); } catch { /* storage blocked: hidden until the app reopens */ } };

const STAR = 'M12 2.8l2.8 5.7 6.3.9-4.55 4.43 1.07 6.27L12 17.1l-5.62 2.96 1.07-6.27L2.9 9.4l6.3-.9z';

export function VisitRating() {
  const { db, apiBase } = useStore();
  const customer = db.customer?.id;
  const [visit, setVisit] = useState(null);
  const [tick, setTick] = useState(0); // asks again straight after a rating, for the next visit due
  const [skipped, setSkipped] = useState(skippedToday);
  useEffect(() => {
    if (apiBase == null || !customer) return undefined;
    let live = true;
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      const off = skippedToday(); setSkipped(off); if (off) return; // cancelled today: ask again tomorrow
      ratingDue(apiBase, { customer }).then((r) => {
        // The same visit keeps the card (and the stars being picked); another one replaces it.
        if (live) setVisit((v) => (v && r.visit && v.bookingId === r.visit.bookingId && v.date === r.visit.date ? v : r.visit));
      }, () => {});
    };
    check();
    const t = setInterval(check, 60e3);
    document.addEventListener('visibilitychange', check);
    return () => { live = false; clearInterval(t); document.removeEventListener('visibilitychange', check); };
  }, [apiBase, customer, tick]);
  if (!visit || skipped) return null;
  return html`<${RatingCard} key=${`${visit.bookingId}|${visit.date}`} visit=${visit}
    send=${(answer) => ratingSend(apiBase, { customer, booking: visit.bookingId, date: visit.date, ...answer })}
    done=${() => { setVisit(null); setTick((n) => n + 1); }}
    cancel=${() => { skipToday(); setSkipped(true); setVisit(null); }} />`;
}

// "What could {nurse} do better?": one choice; Other opens a box for the reason (needed).
function Choices({ legend, choice, setChoice, text, setText }) {
  const ask = 'Please tell us what went wrong';
  return html`<fieldset class="rate-topics">
    <legend>${legend}</legend>
    ${NURSE_TOPICS.map(([k, label]) => html`<label class=${choice === k ? 'on' : ''}>
      <input type="radio" name="rate-choice" checked=${choice === k} onChange=${() => setChoice(k)} /><span>${label}</span>
    </label>`)}
    ${choice === 'other' && html`<textarea class="input" maxlength="500" rows="2" aria-label=${ask} placeholder=${ask} aria-required="true"
      value=${text} onInput=${(e) => setText(e.target.value)}></textarea>`}
  </fieldset>`;
}

function Stars({ title, value, set }) {
  return html`<div class="rate-overall">
    <h3>${title}</h3>
    <div class="rate-stars" role="radiogroup" aria-label=${title}>
      ${[1, 2, 3, 4, 5].map((n) => html`<button type="button" role="radio" aria-checked=${value === n} aria-label=${`${n} star${n > 1 ? 's' : ''}: ${WORDS[n]}`}
        class=${n <= value ? 'on' : ''} onClick=${() => set(n)}>
        <svg viewBox="0 0 24 24" width="36" height="36" aria-hidden="true"><path d=${STAR} stroke-linejoin="round" /></svg>
      </button>`)}
    </div>
    <div class=${value ? 'rate-word picked' : 'rate-word'} aria-live="polite">${WORDS[value] || 'Select your rating'}</div>
  </div>`;
}

function RatingCard({ visit, send, done, cancel }) {
  const [stars, setStars] = useState(0);
  const [choice, setChoice] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const person = getPerson(visit.nurseId);
  const name = person?.name ?? visit.nurseName;
  const needWhy = choice === 'other' && !reason.trim(); // "Other" needs a few words
  const submit = async () => {
    setBusy(true); setError('');
    try {
      await send({ stars, choice, reason: choice === 'other' ? reason.trim() : '' });
      done();
    } catch (e) { setError(e.message || 'Could not send. Please try again.'); setBusy(false); }
  };
  return html`<div class="ack-back rate-back">
    <div class="rate-box" role="alertdialog" aria-modal="true" aria-labelledby="rate-t">
      <h2 id="rate-t">About your nurse</h2>
      <div class="rate-visit">
        <${Avatar} person=${person} name=${name} size=${44} />
        <span><b>${name}</b>${fmtDate(visit.date, 'short')}${visit.start && visit.end ? `, ${fmtTimeRange(visit.start, visit.end)}` : ''}</span>
      </div>
      <${Choices} legend=${`What could ${name} do better?`} choice=${choice} setChoice=${setChoice} text=${reason} setText=${setReason} />
      <${Stars} title=${`How would you rate ${name}?`} value=${stars} set=${setStars} />
      ${error && html`<p class="rate-error" role="alert">${error}</p>`}
      <button class="btn primary block rate-submit" disabled=${!stars || needWhy || busy} onClick=${submit}>${busy ? 'Sending…' : 'Submit feedback'}</button>
      <button class="btn block rate-cancel" disabled=${busy} onClick=${cancel}>Cancel</button>
    </div>
  </div>`;
}
