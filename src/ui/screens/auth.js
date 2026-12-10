// Sign in with the mobile number and an SMS code, or Continue with Google (shown when the app talks to the
// Cradlewell server and nobody is signed in). Someone new adds their name and email once. See server/accounts.mjs.
import { html, useState, useEffect, Icon, navigate, match } from '../core.js';
import { useStore } from '../../store.js';
import { Logo } from './home.js';
import { authConfig, otpStart, otpVerify, otpSignup, googleSignIn } from '../../lib/sync.js';

const NONCE_KEY = 'cradlewell:google-nonce';
const inPhoneApp = () => typeof window !== 'undefined' && !!window.ReactNativeWebView;

// Google's multicolour "G", as Google's sign-in button guidelines ask.
const GoogleG = () => html`<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;

// Same checks as the server, so most mistakes show before anything is sent.
const digits = (v) => { const d = String(v).replace(/\D/g, ''); return d.length === 12 && d.startsWith('91') ? d.slice(2) : d; };
const mobileOk = (v) => /^[6-9]\d{9}$/.test(digits(v));
export const emailOk = (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());

// Every field must be filled in: the label has a red *, and a problem shows under the field itself.
const Label = ({ text }) => html`<span>${text}<b class="req" aria-hidden="true"> *</b></span>`;
const FieldErr = ({ msg }) => msg && html`<span class="auth-hint bad" role="alert"><${Icon} name="circle-x" size=${14} />${msg}</span>`;

export function Field({ label, icon, prefix, hint, error, children }) {
  return html`<label class="auth-f"><${Label} text=${label} />
    <div class=${`auth-in${error ? ' bad' : ''}`}>${prefix ? html`<span class="cc">${prefix}</span>` : html`<${Icon} name=${icon} size=${18} />`}${children}</div>
    ${error ? html`<${FieldErr} msg=${error} />` : hint}</label>`;
}

const Terms = () => html`<p class="auth-small">By continuing you agree to our <b>Terms</b> and <b>Privacy Policy</b>.</p>`;
export const Err = ({ msg }) => msg && html`<div class="auth-err" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${msg}</span></div>`;

// "Continue with Google": the browser goes to Google and comes back. In the phone app, the app opens Google in
// the phone's sign-in browser and brings the answer straight back here (see mobile/App.js, type 'google').
function GoogleButton() {
  const { apiBase, toast } = useStore();
  const [on, setOn] = useState(null); // is Google sign-in set up on the server?
  useEffect(() => { authConfig(apiBase).then((c) => setOn(!!c.google)).catch(() => setOn(false)); }, []);
  const start = () => {
    if (on === false) { toast('Google sign-in is not set up yet. Please use your mobile number.'); return; }
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(NONCE_KEY, nonce);
    const url = `${apiBase}/api/app/google/start?nonce=${nonce}&from=${inPhoneApp() ? 'app' : 'web'}`;
    if (inPhoneApp()) window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'google', url }));
    else location.href = url;
  };
  return html`<button type="button" class="auth-g" onClick=${start}><${GoogleG} />Continue with Google</button>`;
}

// Which field a server message is about (so it shows under that field).
const fieldOf = (msg) => (/mobile number already|10-digit mobile/.test(msg) ? 'mobile' : /^This email|valid email/.test(msg) ? 'email'
  : /full name/.test(msg) ? 'name' : null);

// fn returns nothing (done), [field, message] or a message for the whole form.
export function useSubmit(fn) {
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
  return html`<form class="auth" onSubmit=${run} novalidate>
    <${Logo} />
    <div><h1>Welcome to Cradlewell</h1><p class="sub">Sign in or create an account with your mobile number.</p></div>
    <${Err} msg=${general} />
    <${Field} label="Mobile number" prefix="+91" error=${errFor('mobile')}><input value=${mobile} onInput=${(e) => { setMobile(e.target.value); clear('mobile'); }} type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" required aria-invalid=${!!errFor('mobile')} /><//>
    <button class="btn primary block auth-btn" disabled=${busy}>${busy ? 'Sending the code…' : 'Send OTP'}</button>
    <div class="auth-or">or</div>
    <${GoogleButton} />
    <${Terms} />
  </form>`;
}

// A new number, already confirmed: name and email once, then the account is made.
function NewAccount({ mobile, signupToken, onDone, onBack }) {
  const { apiBase } = useStore();
  const [f, setF] = useState({ name: '', email: '', agree: false });
  const { busy, general, errFor, clear, run } = useSubmit(async () => {
    if (f.name.trim().length < 2) return ['name', f.name.trim() ? 'Enter your full name.' : 'Full name is required.'];
    if (!emailOk(f.email)) return ['email', f.email.trim() ? 'Enter a valid email address.' : 'Email is required.'];
    if (!f.agree) return ['agree', 'Please agree to the Terms, Privacy Policy and Refund Policy.'];
    onDone(await otpSignup(apiBase, { signupToken, name: f.name.trim(), email: f.email.trim() }));
  });
  const put = (k, v) => { setF({ ...f, [k]: v }); clear(k); };
  const inv = (k) => !!errFor(k);
  return html`<form class="auth" onSubmit=${run} novalidate>
    <button type="button" class="auth-back" aria-label="Back" onClick=${onBack}><${Icon} name="chevron-left" size=${20} /></button>
    <div><h1>Tell us about you</h1><p class="sub">+91 ${mobile} is confirmed. Add your name and email to create your account.</p></div>
    <${Field} label="Full name" icon="user" error=${errFor('name')}><input value=${f.name} onInput=${(e) => put('name', e.target.value)} autocomplete="name" required aria-invalid=${inv('name')} /><//>
    <${Field} label="Email" icon="mail" error=${errFor('email')} hint=${html`<span class="auth-hint">Booking confirmations and meeting links are sent here.</span>`}><input value=${f.email} onInput=${(e) => put('email', e.target.value)} type="email" autocomplete="email" required aria-invalid=${inv('email')} /><//>
    <div class="auth-f"><label class="auth-check"><input type="checkbox" checked=${f.agree} onChange=${(e) => put('agree', e.target.checked)} required aria-invalid=${inv('agree')} />
      <span>I agree to the <b>Terms</b>, <b>Privacy Policy</b> and <b>Refund Policy</b>.<b class="req" aria-hidden="true"> *</b></span></label>
      <${FieldErr} msg=${errFor('agree')} /></div>
    <${Err} msg=${general} />
    <button class="btn primary block auth-btn" disabled=${busy}>${busy ? 'Please wait…' : 'Continue'}</button>
  </form>`;
}

// Back from Google. Known people go straight in; someone new adds their mobile number once, confirmed by an SMS code.
function GoogleFinish({ ticket }) {
  const { apiBase, signedIn } = useStore();
  const [who, setWho] = useState(null); // { name, email } when the mobile number is needed
  const [mobile, setMobile] = useState('');
  const [sentTo, setSentTo] = useState(null); // the number the SMS code went to
  const [failed, setFailed] = useState(ticket === 'failed' ? 'Google sign-in did not work. Please try again.' : '');
  const nonce = localStorage.getItem(NONCE_KEY) ?? '';
  const done = (out) => { localStorage.removeItem(NONCE_KEY); signedIn(out); navigate('/home'); };
  useEffect(() => {
    if (failed) return;
    googleSignIn(apiBase, { ticket, nonce })
      .then((out) => (out.needsMobile ? setWho(out) : done(out)))
      .catch((x) => setFailed(x.status ? x.message : 'Could not reach Cradlewell. Check your internet connection and try again.'));
  }, []);
  const { busy, general, errFor, clear, run } = useSubmit(async () => {
    if (!mobileOk(mobile)) return ['mobile', mobile.trim() ? 'Enter a valid 10-digit mobile number.' : 'Mobile number is required.'];
    setSentTo((await otpStart(apiBase, { mobile: digits(mobile) })).mobile);
  });
  const back = html`<button type="button" class="auth-back" aria-label="Back to sign in" onClick=${() => navigate('/signin')}><${Icon} name="chevron-left" size=${20} /></button>`;
  if (failed) {
    return html`<div class="auth">${back}<h1>Google sign-in</h1><${Err} msg=${failed} />
      <button class="btn primary block auth-btn" onClick=${() => navigate('/signin')}>Back to sign in</button></div>`;
  }
  if (!who) return html`<div class="auth"><${Logo} /><p class="sub">Signing you in with Google…</p></div>`;
  if (sentTo) {
    return html`<${CodeStep} mobile=${sentTo} title="Confirm your mobile number" button="Verify and continue"
      onVerify=${async (code) => done(await googleSignIn(apiBase, { ticket, nonce, mobile: sentTo, code }))}
      onResend=${() => otpStart(apiBase, { mobile: sentTo })} onBack=${() => setSentTo(null)} backLabel="Change mobile number" />`;
  }
  return html`<form class="auth" onSubmit=${run} novalidate>
    ${back}
    <div><h1>One last step</h1><p class="sub">Add your mobile number so your nurse and care team can reach you.</p></div>
    <div class="auth-gcard"><span class="av">${who.name.trim()[0]?.toUpperCase()}</span>
      <span class="grow"><span class="strong">${who.name}</span><span class="small muted">${who.email}</span></span><${GoogleG} /></div>
    <${Field} label="Mobile number" prefix="+91" error=${errFor('mobile')}><input value=${mobile} onInput=${(e) => { setMobile(e.target.value); clear('mobile'); }} type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" required aria-invalid=${!!errFor('mobile')} /><//>
    <div class="auth-note"><${Icon} name="shield-check" size=${18} /><span>Your number is only shared with your nurse and care team.</span></div>
    <${Err} msg=${general} />
    <button class="btn primary block auth-btn" disabled=${busy}>${busy ? 'Sending the code…' : 'Send OTP'}</button>
    <${Terms} />
  </form>`;
}

// "We sent a 6-digit code by SMS": type it, or ask for a new one after 30 seconds.
export function CodeStep({ mobile, title, button, onVerify, onResend, onBack, backLabel }) {
  const { toast } = useStore();
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(30);
  useEffect(() => { const t = setInterval(() => setWait((w) => (w > 0 ? w - 1 : 0)), 1000); return () => clearInterval(t); }, []);
  const { busy, general, errFor, clear, run } = useSubmit(async () => {
    if (!/^\d{6}$/.test(code)) return ['code', code ? 'The code has 6 digits.' : 'Enter the 6-digit code from the SMS.'];
    await onVerify(code);
  });
  const resend = useSubmit(async () => { await onResend(); setWait(30); setCode(''); toast('A new code has been sent.'); });
  return html`<form class="auth" onSubmit=${run} novalidate>
    <button type="button" class="auth-back" aria-label="Back" onClick=${onBack}><${Icon} name="chevron-left" size=${20} /></button>
    <div><h1>${title}</h1><p class="sub">We sent a 6-digit code by SMS to <b>+91 ${mobile}</b>. It expires in 10 minutes.</p></div>
    <label class="auth-f"><${Label} text="Code" />
      <input class=${`auth-code${errFor('code') ? ' bad' : ''}`} value=${code} inputmode="numeric" autocomplete="one-time-code" maxlength="6" required
        aria-invalid=${!!errFor('code')} onInput=${(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); clear('code'); }} />
      <${FieldErr} msg=${errFor('code')} /></label>
    <${Err} msg=${general || resend.general} />
    <button class="btn primary block auth-btn" disabled=${busy}>${busy ? 'Checking…' : button}</button>
    <p class="auth-small">Didn't get it? Check the number, or wait a moment.
      ${wait > 0 ? html` You can ask for a new code in <b>0:${String(wait).padStart(2, '0')}</b>.`
        : html` <button type="button" class="auth-linkbtn" disabled=${resend.busy} onClick=${resend.run}>Send a new code</button>`}</p>
    <div class="auth-foot"><button type="button" class="auth-linkbtn" onClick=${onBack}>${backLabel}</button></div>
  </form>`;
}

const AUTH_ROUTES = [['/auth/google/:ticket', GoogleFinish]];
export function Auth({ path }) {
  for (const [pattern, C] of AUTH_ROUTES) {
    const p = match(pattern, path);
    if (p) return html`<${C} key=${path} ...${p} />`;
  }
  return html`<${SignIn} />`;
}
