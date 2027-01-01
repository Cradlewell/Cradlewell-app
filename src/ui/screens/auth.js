// Sign in with the mobile number and an SMS code (shown when the app talks to the Cradlewell server and nobody
// is signed in). Someone new adds their name and email once. See server/accounts.mjs.
import { html, useState, useEffect, Icon, navigate } from '../core.js';
import { useStore } from '../../store.js';
import { LegalDoc } from './profile.js';
import { TERMS, PRIVACY, REFUNDS } from '../../data/legal.js';
import { otpStart, otpVerify, otpSignup } from '../../lib/sync.js';

// Same checks as the server, so most mistakes show before anything is sent.
const digits = (v) => { const d = String(v).replace(/\D/g, ''); return d.length === 12 && d.startsWith('91') ? d.slice(2) : d; };
const mobileOk = (v) => /^[6-9]\d{9}$/.test(digits(v));
export const emailOk = (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());

// Every field must be filled in: the label has a red *, and a problem shows under the field itself.
const Label = ({ text }) => html`<span>${text}<b class="req" aria-hidden="true"> *</b></span>`;
const FieldErr = ({ msg }) => msg && html`<span class="auth-hint bad" role="alert"><${Icon} name="circle-x" size=${14} />${msg}</span>`;

function Field({ label, icon, prefix, hint, error, children }) {
  return html`<label class="auth-f"><${Label} text=${label} />
    <div class=${`auth-in${error ? ' bad' : ''}`}>${prefix ? html`<span class="cc">${prefix}</span>` : html`<${Icon} name=${icon} size=${18} />`}${children}</div>
    ${error ? html`<${FieldErr} msg=${error} />` : hint}</label>`;
}

// The Terms, Privacy Policy and Refund Policy, readable before signing in: a tap on a name opens it full screen.
const DOCS = { terms: ['Terms and Conditions', TERMS], privacy: ['Privacy Policy', PRIVACY], refunds: ['Cancellation & Refund Policy', REFUNDS] };
function useLegal() {
  const [open, setOpen] = useState(null);
  useEffect(() => {
    if (!open) return undefined;
    const esc = (e) => { if (e.key === 'Escape') setOpen(null); };
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [open]);
  const link = (id, text) => html`<button type="button" class="auth-link" onClick=${(e) => { e.preventDefault(); setOpen(id); }}>${text}</button>`;
  const sheet = open && html`<div class="legal-sheet" role="dialog" aria-modal="true" aria-label=${DOCS[open][0]}>
    <div class="legal-sheet-top"><button type="button" class="auth-back" aria-label="Back" onClick=${() => setOpen(null)}><${Icon} name="chevron-left" size=${20} /></button><h2>${DOCS[open][0]}</h2></div>
    <${LegalDoc} ...${DOCS[open][1]} />
  </div>`;
  return { link, sheet };
}
const Terms = ({ link }) => html`<p class="auth-small">By continuing you agree to our ${link('terms', 'Terms')} and ${link('privacy', 'Privacy Policy')}.</p>`;
// The splash's soft corner waves behind every sign-in screen, and the logo tile at the top of the centred ones.
const Waves = () => html`<div class="auth-wave w1" aria-hidden="true"></div><div class="auth-wave w2" aria-hidden="true"></div>
  <div class="auth-wave w3" aria-hidden="true"></div><div class="auth-wave w4" aria-hidden="true"></div>`;
const Mark = () => html`<div class="auth-mark"><img src="assets/brand/logo-icon.webp" alt="Cradlewell" /></div>`;
const Arrow = () => html`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;
const Flag = () => html`<span class="auth-flag"><i aria-hidden="true"></i>+91</span>`;
const Err = ({ msg }) => msg && html`<div class="auth-err" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${msg}</span></div>`;

// Which field a server message is about (so it shows under that field).
const fieldOf = (msg) => (/mobile number already|10-digit mobile/.test(msg) ? 'mobile' : /^This email|valid email/.test(msg) ? 'email'
  : /full name/.test(msg) ? 'name' : null);

// fn returns nothing (done), [field, message] or a message for the whole form.
function useSubmit(fn) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState({});
  const run = async (e) => {
    e?.preventDefault();
    if (busy) return;
    setErr({}); setBusy(true);
    try {
      const r = await fn();
      if (r) setErr(Array.isArray(r) ? { field: r[0], msg: r[1] } : { msg: r });
    } catch (x) {
      const msg = x.status ? x.message : 'Could not reach Cradlewell. Check your internet connection and try again.';
      setErr({ field: x.status ? fieldOf(msg) : null, msg });
    }
    setBusy(false);
  };
  return {
    busy, run,
    general: err.field ? '' : err.msg, // shown in the box above the button
    errFor: (k) => (err.field === k ? err.msg : ''),
    clear: (k) => { if (err.field === k || !err.field) setErr({}); }, // typing in a field clears its message
  };
}

// Mobile number -> SMS code -> signed in. A new number then adds name and email (and agrees to the terms) once.
function SignIn() {
  const { apiBase, signedIn } = useStore();
  const [mobile, setMobile] = useState('');
  const [sentTo, setSentTo] = useState(null); // the number the code went to
  const [signupToken, setSignupToken] = useState(null); // set when the number has no account yet
  const done = (out) => { signedIn(out); navigate('/home'); };
  const legal = useLegal();
  const { busy, general, errFor, clear, run } = useSubmit(async () => {
    if (!mobileOk(mobile)) return ['mobile', mobile.trim() ? 'Enter a valid 10-digit mobile number.' : 'Mobile number is required.'];
    setSentTo((await otpStart(apiBase, { mobile: digits(mobile) })).mobile);
  });
  if (signupToken) return html`<${NewAccount} mobile=${sentTo} signupToken=${signupToken} onDone=${done} onBack=${() => { setSignupToken(null); setSentTo(null); }} />`;
  if (sentTo) {
    return html`<${CodeStep} mobile=${sentTo} title="Enter the code" button="Verify and continue"
      onVerify=${async (code) => { const out = await otpVerify(apiBase, { mobile: sentTo, code }); if (out.needsProfile) setSignupToken(out.signupToken); else done(out); }}
      onResend=${() => otpStart(apiBase, { mobile: sentTo })} onBack=${() => setSentTo(null)} backLabel="Change mobile number" />`;
  }
  return html`<form class="auth auth-mid" onSubmit=${run} novalidate>
    <${Waves} />
    <div class="auth-center">
      <${Mark} />
      <div><h1>Welcome to <span>Cradlewell</span></h1><p class="sub">Sign in or create an account with your mobile number.</p></div>
      <${Err} msg=${general} />
      <${Field} label="Mobile number" prefix=${html`<${Flag} />`} error=${errFor('mobile')}><input value=${mobile} onInput=${(e) => { setMobile(e.target.value); clear('mobile'); }} type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" placeholder="10-digit mobile number" required aria-invalid=${!!errFor('mobile')} /><//>
      <button class="btn primary block auth-btn" disabled=${busy}>${busy ? 'Sending the code…' : html`Send OTP <${Arrow} />`}</button>
      <${Terms} link=${legal.link} />
    </div>
    ${legal.sheet}
  </form>`;
}

// A new number, already confirmed: name and email once, then the account is made.
function NewAccount({ mobile, signupToken, onDone, onBack }) {
  const { apiBase } = useStore();
  const [f, setF] = useState({ name: '', email: '', agree: false });
  const legal = useLegal();
  const { busy, general, errFor, clear, run } = useSubmit(async () => {
    if (f.name.trim().length < 2) return ['name', f.name.trim() ? 'Enter your full name.' : 'Full name is required.'];
    if (!emailOk(f.email)) return ['email', f.email.trim() ? 'Enter a valid email address.' : 'Email is required.'];
    if (!f.agree) return ['agree', 'Please agree to the Terms, Privacy Policy and Refund Policy.'];
    onDone(await otpSignup(apiBase, { signupToken, name: f.name.trim(), email: f.email.trim() }));
  });
  const put = (k, v) => { setF({ ...f, [k]: v }); clear(k); };
  const inv = (k) => !!errFor(k);
  return html`<form class="auth" onSubmit=${run} novalidate>
    <${Waves} />
    <button type="button" class="auth-back" aria-label="Back" onClick=${onBack}><${Icon} name="chevron-left" size=${20} /></button>
    <div><h1>Tell us about you</h1><p class="sub">+91 ${mobile} is confirmed. Add your name and email to create your account.</p></div>
    <${Field} label="Full name" icon="user" error=${errFor('name')}><input value=${f.name} onInput=${(e) => put('name', e.target.value)} autocomplete="name" required aria-invalid=${inv('name')} /><//>
    <${Field} label="Email" icon="mail" error=${errFor('email')} hint=${html`<span class="auth-hint">Booking confirmations and meeting links are sent here.</span>`}><input value=${f.email} onInput=${(e) => put('email', e.target.value)} type="email" autocomplete="email" required aria-invalid=${inv('email')} /><//>
    <div class="auth-f"><label class="auth-check"><input type="checkbox" checked=${f.agree} onChange=${(e) => put('agree', e.target.checked)} required aria-invalid=${inv('agree')} />
      <span>I agree to the ${legal.link('terms', 'Terms')}, ${legal.link('privacy', 'Privacy Policy')} and ${legal.link('refunds', 'Refund Policy')}.<b class="req" aria-hidden="true"> *</b></span></label>
      <${FieldErr} msg=${errFor('agree')} /></div>
    ${legal.sheet}
    <${Err} msg=${general} />
    <button class="btn primary block auth-btn" disabled=${busy}>${busy ? 'Please wait…' : 'Continue'}</button>
  </form>`;
}

// "We sent a 6-digit code by SMS": type it, or ask for a new one after 30 seconds.
function CodeStep({ mobile, title, button, onVerify, onResend, onBack, backLabel }) {
  const { toast } = useStore();
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(30);
  useEffect(() => { const t = setInterval(() => setWait((w) => (w > 0 ? w - 1 : 0)), 1000); return () => clearInterval(t); }, []);
  const { busy, general, errFor, clear, run } = useSubmit(async () => {
    if (!/^\d{6}$/.test(code)) return ['code', code ? 'The code has 6 digits.' : 'Enter the 6-digit code from the SMS.'];
    await onVerify(code);
  });
  const resend = useSubmit(async () => { await onResend(); setWait(30); setCode(''); toast('A new code has been sent.'); });
  const now = Math.min(code.length, 5); // the box the next digit goes in
  return html`<form class="auth auth-mid" onSubmit=${run} novalidate>
    <${Waves} />
    <button type="button" class="auth-back" aria-label="Back" onClick=${onBack}><${Icon} name="chevron-left" size=${20} /></button>
    <div class="auth-center">
      <${Mark} />
      <div><h1>${title}</h1><p class="sub">We sent a 6-digit code by SMS to <b>+91 ${mobile}</b>. It expires in 10 minutes.</p></div>
      <div class="auth-f">
        <div class=${`otp-boxes${errFor('code') ? ' bad' : ''}`}>
          ${[0, 1, 2, 3, 4, 5].map((i) => html`<span class=${`otp-box${i === now ? ' now' : ''}`} aria-hidden="true">${code[i] || ''}</span>`)}
          <input class="otp-input" value=${code} inputmode="numeric" autocomplete="one-time-code" maxlength="6" required aria-label="6-digit code"
            aria-invalid=${!!errFor('code')} onInput=${(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); clear('code'); }} />
        </div>
        <${FieldErr} msg=${errFor('code')} /></div>
      <${Err} msg=${general || resend.general} />
      <button class="btn primary block auth-btn" disabled=${busy}>${busy ? 'Checking…' : button}</button>
      <p class="auth-small">${wait > 0 ? html`You can ask for a new code in <b>0:${String(wait).padStart(2, '0')}</b>.`
        : html`Didn't get it? <button type="button" class="auth-linkbtn" disabled=${resend.busy} onClick=${resend.run}>Send a new code</button>`}</p>
      <div class="auth-foot"><button type="button" class="auth-linkbtn" onClick=${onBack}>${backLabel}</button></div>
    </div>
  </form>`;
}

export const Auth = () => html`<${SignIn} />`;
