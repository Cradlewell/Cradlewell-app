// Sign in, Create account and Continue with Google (shown when the app talks to the Cradlewell server
// and nobody is signed in). Accounts are checked by the server: see server/accounts.mjs.
import { html, useState, useEffect, Icon, navigate, match } from '../core.js';
import { useStore } from '../../store.js';
import { Logo } from './home.js';
import { authConfig, signUpStart, signUpVerify, signIn, googleSignIn, googleResult, passwordStart, passwordVerify, passwordReset } from '../../lib/sync.js';

const NONCE_KEY = 'cradlewell:google-nonce';
const inPhoneApp = () => typeof window !== 'undefined' && !!window.ReactNativeWebView;

// Google's multicolour "G", as Google's sign-in button guidelines ask.
const GoogleG = () => html`<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;

// Same checks as the server, so most mistakes show before anything is sent.
const digits = (v) => { const d = String(v).replace(/\D/g, ''); return d.length === 12 && d.startsWith('91') ? d.slice(2) : d; };
const mobileOk = (v) => /^[6-9]\d{9}$/.test(digits(v));
const emailOk = (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());
const passwordOk = (v) => v.length >= 8 && /[A-Za-z]/.test(v) && /\d/.test(v);

// Every field must be filled in: the label has a red *, and a problem shows under the field itself.
const Label = ({ text }) => html`<span>${text}<b class="req" aria-hidden="true"> *</b></span>`;
const FieldErr = ({ msg }) => msg && html`<span class="auth-hint bad" role="alert"><${Icon} name="circle-x" size=${14} />${msg}</span>`;

function Field({ label, icon, prefix, hint, error, children }) {
  return html`<label class="auth-f"><${Label} text=${label} />
    <div class=${`auth-in${error ? ' bad' : ''}`}>${prefix ? html`<span class="cc">${prefix}</span>` : html`<${Icon} name=${icon} size=${18} />`}${children}</div>
    ${error ? html`<${FieldErr} msg=${error} />` : hint}</label>`;
}

function Password({ label, value, onInput, autocomplete, hint, error }) {
  const [show, setShow] = useState(false);
  return html`<label class="auth-f"><${Label} text=${label} />
    <div class=${`auth-in${error ? ' bad' : ''}`}><${Icon} name="lock" size=${18} />
      <input type=${show ? 'text' : 'password'} value=${value} onInput=${(e) => onInput(e.target.value)} autocomplete=${autocomplete} required aria-invalid=${!!error} />
      <button type="button" class="eye" aria-label=${show ? 'Hide password' : 'Show password'} onClick=${() => setShow(!show)}><${Icon} name=${show ? 'eye' : 'eye-off'} size=${18} /></button>
    </div>${error ? html`<${FieldErr} msg=${error} />` : hint}</label>`;
}

const Terms = () => html`<p class="auth-small">By continuing you agree to our <b>Terms</b> and <b>Privacy Policy</b>.</p>`;
const Err = ({ msg }) => msg && html`<div class="auth-err" role="alert"><${Icon} name="triangle-alert" size=${18} /><span>${msg}</span></div>`;

// "Continue with Google": the browser (or, in the phone app, the phone's browser) goes to Google and comes back.
function GoogleButton() {
  const { apiBase, toast } = useStore();
  const [on, setOn] = useState(null); // is Google sign-in set up on the server?
  const [waiting, setWaiting] = useState(null); // phone app: the nonce while the phone's browser is open
  useEffect(() => { authConfig(apiBase).then((c) => setOn(!!c.google)).catch(() => setOn(false)); }, []);
  // Phone app: ask the server until Google has answered (up to 10 minutes).
  useEffect(() => {
    if (!waiting) return undefined;
    const until = Date.now() + 10 * 60e3;
    const t = setInterval(async () => {
      if (Date.now() > until) { clearInterval(t); setWaiting(null); return; }
      const ticket = await googleResult(apiBase, waiting).catch(() => null);
      if (ticket) { clearInterval(t); setWaiting(null); navigate(`/auth/google/${ticket}`); }
    }, 2000);
    return () => clearInterval(t);
  }, [waiting]);
  const start = () => {
    if (on === false) { toast('Google sign-in is not set up yet. Please use your email or mobile number.'); return; }
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(NONCE_KEY, nonce);
    const url = `${apiBase}/api/app/google/start?nonce=${nonce}&from=${inPhoneApp() ? 'app' : 'web'}`;
    if (inPhoneApp()) setWaiting(nonce);
    location.href = url; // the phone app opens this in the phone's browser
  };
  return html`<button type="button" class="auth-g" onClick=${start}><${GoogleG} />Continue with Google</button>
    ${waiting && html`<p class="auth-small">Finish signing in with Google in your browser, then come back here.</p>`}`;
}

// Which field a server message is about (so it shows under that field).
const fieldOf = (msg) => (/mobile number already|10-digit mobile/.test(msg) ? 'mobile' : /^This email|valid email/.test(msg) ? 'email'
  : /^Password needs/.test(msg) ? 'password' : /full name/.test(msg) ? 'name' : null);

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

function SignIn() {
  const { apiBase, signedIn } = useStore();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const { busy, general, errFor, clear, run } = useSubmit(async () => {
    if (!login.trim()) return ['login', 'Enter your email or mobile number.'];
    if (!login.includes('@') && !mobileOk(login)) return ['login', 'Enter a valid email or 10-digit mobile number.'];
    if (!password) return ['password', 'Enter your password.'];
    signedIn(await signIn(apiBase, { login: login.trim(), password }));
    navigate('/home');
  });
  return html`<form class="auth" onSubmit=${run} novalidate>
    <${Logo} />
    <div><h1>Welcome back</h1><p class="sub">Sign in to see your care schedule.</p></div>
    <${GoogleButton} />
    <div class="auth-or">or sign in with your email or mobile</div>
    <${Err} msg=${general} />
    <${Field} label="Email or mobile number" icon="user" error=${errFor('login')}><input value=${login} onInput=${(e) => { setLogin(e.target.value); clear('login'); }} autocomplete="username" inputmode="email" required aria-invalid=${!!errFor('login')} /><//>
    <${Password} label="Password" value=${password} onInput=${(v) => { setPassword(v); clear('password'); }} autocomplete="current-password" error=${errFor('password')} />
    <a class="auth-link right" href="#/forgot">Forgot password?</a>
    <button class="btn primary block auth-btn" disabled=${busy}>${busy ? 'Signing in…' : 'Sign in'}</button>
    <div class="auth-foot">New to Cradlewell? <a href="#/signup">Create an account</a></div>
    <${Terms} />
  </form>`;
}

function SignUp() {
  const { apiBase, signedIn } = useStore();
  const [f, setF] = useState({ name: '', mobile: '', email: '', password: '', confirm: '', agree: false });
  const [sentTo, setSentTo] = useState(null); // the email the code went to
  const details = () => ({ name: f.name.trim(), mobile: digits(f.mobile), email: f.email.trim(), password: f.password });
  const { busy, general, errFor, clear, run } = useSubmit(async () => {
    if (f.name.trim().length < 2) return ['name', f.name.trim() ? 'Enter your full name.' : 'Full name is required.'];
    if (!mobileOk(f.mobile)) return ['mobile', f.mobile.trim() ? 'Enter a valid 10-digit mobile number.' : 'Mobile number is required.'];
    if (!emailOk(f.email)) return ['email', f.email.trim() ? 'Enter a valid email address.' : 'Email is required.'];
    if (!passwordOk(f.password)) return ['password', f.password ? 'Password needs at least 8 characters, with a letter and a number.' : 'Password is required.'];
    if (f.password !== f.confirm) return ['confirm', f.confirm ? 'The two passwords are not the same.' : 'Please type your password again.'];
    if (!f.agree) return ['agree', 'Please agree to the Terms, Privacy Policy and Refund Policy.'];
    setSentTo((await signUpStart(apiBase, details())).email);
  });
  if (sentTo) {
    return html`<${CodeStep} email=${sentTo} title="Confirm your email" button="Verify and create account"
      onVerify=${async (code) => { signedIn(await signUpVerify(apiBase, { email: sentTo, code })); navigate('/home'); }}
      onResend=${() => signUpStart(apiBase, details())} onBack=${() => setSentTo(null)} backLabel="Change details" />`;
  }
  const matchHint = html`<${MatchHint} password=${f.password} confirm=${f.confirm} />`;
  const put = (k, v) => { setF({ ...f, [k]: v }); clear(k); };
  const set = (k) => (e) => put(k, e.target.value);
  const inv = (k) => !!errFor(k);
  return html`<form class="auth" onSubmit=${run} novalidate>
    <${Logo} />
    <div><h1>Create your account</h1><p class="sub">Care for you and your baby, from pregnancy to the first year.</p></div>
    <${GoogleButton} />
    <div class="auth-or">or sign up with your details</div>
    <p class="auth-small left">All fields marked <b class="req">*</b> are required.</p>
    <${Field} label="Full name" icon="user" error=${errFor('name')}><input value=${f.name} onInput=${set('name')} autocomplete="name" required aria-invalid=${inv('name')} /><//>
    <${Field} label="Mobile number" prefix="+91" error=${errFor('mobile')}><input value=${f.mobile} onInput=${set('mobile')} type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" required aria-invalid=${inv('mobile')} /><//>
    <${Field} label="Email" icon="mail" error=${errFor('email')}><input value=${f.email} onInput=${set('email')} type="email" autocomplete="email" required aria-invalid=${inv('email')} /><//>
    <${Password} label="Password" value=${f.password} onInput=${(v) => put('password', v)} autocomplete="new-password" error=${errFor('password')}
      hint=${html`<span class="auth-hint">At least 8 characters, with a letter and a number.</span>`} />
    <${Password} label="Confirm password" value=${f.confirm} onInput=${(v) => put('confirm', v)} autocomplete="new-password" error=${errFor('confirm')} hint=${matchHint} />
    <div class="auth-f"><label class="auth-check"><input type="checkbox" checked=${f.agree} onChange=${(e) => put('agree', e.target.checked)} required aria-invalid=${inv('agree')} />
      <span>I agree to the <b>Terms</b>, <b>Privacy Policy</b> and <b>Refund Policy</b>.<b class="req" aria-hidden="true"> *</b></span></label>
      <${FieldErr} msg=${errFor('agree')} /></div>
    <${Err} msg=${general} />
    <button class="btn primary block auth-btn" disabled=${busy}>${busy ? 'Sending a code to your email…' : 'Create account'}</button>
    <div class="auth-foot">Already have an account? <a href="#/signin">Sign in</a></div>
  </form>`;
}

// Back from Google. Known people go straight in; someone new adds their mobile number once.
function GoogleFinish({ ticket }) {
  const { apiBase, signedIn } = useStore();
  const [who, setWho] = useState(null); // { name, email } when the mobile number is needed
  const [mobile, setMobile] = useState('');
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
    done(await googleSignIn(apiBase, { ticket, nonce, mobile: digits(mobile) }));
  });
  const back = html`<button type="button" class="auth-back" aria-label="Back to sign in" onClick=${() => navigate('/signin')}><${Icon} name="chevron-left" size=${20} /></button>`;
  if (failed) {
    return html`<div class="auth">${back}<h1>Google sign-in</h1><${Err} msg=${failed} />
      <button class="btn primary block auth-btn" onClick=${() => navigate('/signin')}>Back to sign in</button></div>`;
  }
  if (!who) return html`<div class="auth"><${Logo} /><p class="sub">Signing you in with Google…</p></div>`;
  return html`<form class="auth" onSubmit=${run} novalidate>
    ${back}
    <div><h1>One last step</h1><p class="sub">Add your mobile number so your nurse and care team can reach you.</p></div>
    <div class="auth-gcard"><span class="av">${who.name.trim()[0]?.toUpperCase()}</span>
      <span class="grow"><span class="strong">${who.name}</span><span class="small muted">${who.email}</span></span><${GoogleG} /></div>
    <${Field} label="Mobile number" prefix="+91" error=${errFor('mobile')}><input value=${mobile} onInput=${(e) => { setMobile(e.target.value); clear('mobile'); }} type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" required aria-invalid=${!!errFor('mobile')} /><//>
    <div class="auth-note"><${Icon} name="shield-check" size=${18} /><span>Your number is only shared with your nurse and care team.</span></div>
    <${Err} msg=${general} />
    <button class="btn primary block auth-btn" disabled=${busy}>${busy ? 'Signing in…' : 'Continue'}</button>
    <${Terms} />
  </form>`;
}

// Forgot password: email -> 6-digit code from the email -> new password (twice) -> signed in.
function ForgotPassword() {
  const { apiBase, signedIn, toast } = useStore();
  const [step, setStep] = useState('email'); // email | code | password
  const [email, setEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [pw, setPw] = useState({ password: '', confirm: '' });
  const back = (to) => html`<button type="button" class="auth-back" aria-label="Back" onClick=${to}><${Icon} name="chevron-left" size=${20} /></button>`;
  const sendForm = useSubmit(async () => {
    if (!emailOk(email)) return ['email', email.trim() ? 'Enter a valid email address.' : 'Email is required.'];
    setEmail((await passwordStart(apiBase, { email: email.trim() })).email);
    setStep('code');
  });
  const pwForm = useSubmit(async () => {
    if (!passwordOk(pw.password)) return ['password', pw.password ? 'Password needs at least 8 characters, with a letter and a number.' : 'Password is required.'];
    if (pw.password !== pw.confirm) return ['confirm', pw.confirm ? 'The two passwords are not the same.' : 'Please type your password again.'];
    signedIn(await passwordReset(apiBase, { resetToken, password: pw.password }));
    toast('Your password has been changed.');
    navigate('/home');
  });

  if (step === 'code') {
    return html`<${CodeStep} email=${email} title="Enter the code" button="Verify"
      onVerify=${async (code) => { setResetToken((await passwordVerify(apiBase, { email, code })).resetToken); setStep('password'); }}
      onResend=${() => passwordStart(apiBase, { email })} onBack=${() => setStep('email')} backLabel="Change email" />`;
  }
  if (step === 'password') {
    const put = (k) => (v) => { setPw({ ...pw, [k]: v }); pwForm.clear(k); };
    return html`<form class="auth" onSubmit=${pwForm.run} novalidate>
      ${back(() => setStep('email'))}
      <div><h1>Set a new password</h1><p class="sub">For <b>${email}</b>.</p></div>
      <${Password} label="New password" value=${pw.password} onInput=${put('password')} autocomplete="new-password" error=${pwForm.errFor('password')}
        hint=${html`<span class="auth-hint">At least 8 characters, with a letter and a number.</span>`} />
      <${Password} label="Confirm new password" value=${pw.confirm} onInput=${put('confirm')} autocomplete="new-password" error=${pwForm.errFor('confirm')}
        hint=${html`<${MatchHint} password=${pw.password} confirm=${pw.confirm} />`} />
      <${Err} msg=${pwForm.general} />
      <button class="btn primary block auth-btn" disabled=${pwForm.busy}>${pwForm.busy ? 'Saving…' : 'Change password'}</button>
    </form>`;
  }
  return html`<form class="auth" onSubmit=${sendForm.run} novalidate>
    ${back(() => navigate('/signin'))}
    <div><h1>Forgot your password?</h1><p class="sub">Enter the email of your Cradlewell account. We will email you a 6-digit code to reset your password.</p></div>
    <${Field} label="Email" icon="mail" error=${sendForm.errFor('email')}><input value=${email} onInput=${(e) => { setEmail(e.target.value); sendForm.clear('email'); }} type="email" autocomplete="email" required aria-invalid=${!!sendForm.errFor('email')} /><//>
    <${Err} msg=${sendForm.general} />
    <button class="btn primary block auth-btn" disabled=${sendForm.busy}>${sendForm.busy ? 'Sending the code…' : 'Send code'}</button>
    <div class="auth-foot"><a href="#/signin">Back to sign in</a></div>
  </form>`;
}

const MatchHint = ({ password, confirm }) => confirm && (confirm === password
  ? html`<span class="auth-hint ok"><${Icon} name="check" size=${14} />Passwords match</span>`
  : html`<span class="auth-hint bad">The passwords are not the same</span>`);

// "We emailed a 6-digit code": type it, or ask for a new one after 30 seconds.
function CodeStep({ email, title, button, onVerify, onResend, onBack, backLabel }) {
  const { toast } = useStore();
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(30);
  useEffect(() => { const t = setInterval(() => setWait((w) => (w > 0 ? w - 1 : 0)), 1000); return () => clearInterval(t); }, []);
  const { busy, general, errFor, clear, run } = useSubmit(async () => {
    if (!/^\d{6}$/.test(code)) return ['code', code ? 'The code has 6 digits.' : 'Enter the 6-digit code from the email.'];
    await onVerify(code);
  });
  const resend = useSubmit(async () => { await onResend(); setWait(30); setCode(''); toast('A new code has been sent.'); });
  return html`<form class="auth" onSubmit=${run} novalidate>
    <button type="button" class="auth-back" aria-label="Back" onClick=${onBack}><${Icon} name="chevron-left" size=${20} /></button>
    <div><h1>${title}</h1><p class="sub">We emailed a 6-digit code to <b>${email}</b>. It expires in 10 minutes.</p></div>
    <label class="auth-f"><${Label} text="Code" />
      <input class=${`auth-code${errFor('code') ? ' bad' : ''}`} value=${code} inputmode="numeric" autocomplete="one-time-code" maxlength="6" required
        aria-invalid=${!!errFor('code')} onInput=${(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); clear('code'); }} />
      <${FieldErr} msg=${errFor('code')} /></label>
    <${Err} msg=${general || resend.general} />
    <button class="btn primary block auth-btn" disabled=${busy}>${busy ? 'Checking…' : button}</button>
    <p class="auth-small">Didn't get it? Check your spam folder.
      ${wait > 0 ? html` You can ask for a new code in <b>0:${String(wait).padStart(2, '0')}</b>.`
        : html` <button type="button" class="auth-linkbtn" disabled=${resend.busy} onClick=${resend.run}>Send a new code</button>`}</p>
    <div class="auth-foot"><button type="button" class="auth-linkbtn" onClick=${onBack}>${backLabel}</button></div>
  </form>`;
}

const AUTH_ROUTES = [['/signup', SignUp], ['/forgot', ForgotPassword], ['/auth/google/:ticket', GoogleFinish]];
export function Auth({ path }) {
  for (const [pattern, C] of AUTH_ROUTES) {
    const p = match(pattern, path);
    if (p) return html`<${C} key=${path} ...${p} />`;
  }
  return html`<${SignIn} />`;
}
