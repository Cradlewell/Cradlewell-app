// What the family sees when the app cannot work normally, like the nurse app's screens. None of them in the offline
// demo on a PC (no server), which works without internet.
//   No Internet Connection: a pop-up while the phone has no connection (navigator.onLine); it goes by itself.
//   Cradlewell isn't responding: the phone is online but the server does not answer (src/lib/sync.js). The server is
//     asked again every 10 seconds and with Try again; the screen goes as soon as it answers.
//   Please sign in again: the server ended the sign-in (signed out from another phone, or it ran out). Sign in opens
//     the sign-in screen under it. Not after Logout, which the family chose.
// A screen that breaks shows "This screen didn't load" in its place (ScreenGuard, around each screen in main.js).
import { html, useState, useEffect, Icon, Component, navigate } from './core.js';
import { useStore } from '../store.js';
import { serverDown, checkServer } from '../lib/sync.js';

const SERVER_CHECK_MS = 10e3;

// The nurse picture with a small round icon on it, a title, one line and the buttons (the "not in your area" design).
function Trouble({ icon, title, text, children, layer = true }) {
  return html`<div class=${layer ? 'trouble' : 'page ns'} role=${layer ? 'alertdialog' : undefined} aria-modal=${layer ? 'true' : undefined}
    aria-labelledby="trouble-t" aria-describedby="trouble-d">
    <section class="ns-hero">
      <div class="ns-art"><img src="assets/home/illustrations/nurse.jpg" alt="" /><span class="ns-badge"><${Icon} name=${icon} size=${20} /></span></div>
      <h2 id="trouble-t">${title}</h2>
      <p id="trouble-d">${text}</p>
    </section>
    <div class="ns-cta">${children}</div>
  </div>`;
}

export function ProblemScreens() {
  const { apiBase, session } = useStore();
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  const [down, setDown] = useState(serverDown);
  const [ended, setEnded] = useState(false);
  const [checking, setChecking] = useState(false);
  const [still, setStill] = useState(false); // Try again found it still down
  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    const server = () => { setDown(serverDown); if (!serverDown) setStill(false); };
    const signin = () => setEnded(true);
    addEventListener('online', on); addEventListener('offline', off);
    addEventListener('cradlewell:server', server); addEventListener('cradlewell:signin-ended', signin);
    return () => {
      removeEventListener('online', on); removeEventListener('offline', off);
      removeEventListener('cradlewell:server', server); removeEventListener('cradlewell:signin-ended', signin);
    };
  }, []);
  useEffect(() => { if (session) setEnded(false); }, [session]); // signed in again
  useEffect(() => {
    if (!down || offline || apiBase == null) return undefined;
    const t = setInterval(() => checkServer(apiBase), SERVER_CHECK_MS);
    return () => clearInterval(t);
  }, [down, offline, apiBase]);
  if (apiBase == null) return null;

  if (offline) {
    return html`<div class="ack-back net-back" role="alertdialog" aria-modal="true" aria-labelledby="net-t" aria-describedby="net-d">
      <div class="net-box">
        <span class="net-ic"><${Icon} name="wifi-off" size=${28} /></span>
        <h2 id="net-t">No Internet Connection</h2>
        <p id="net-d">Please check your internet connection and try again.</p>
      </div>
    </div>`;
  }
  if (down) {
    const again = async () => { setChecking(true); const up = await checkServer(apiBase); setChecking(false); setStill(!up); };
    return html`<${Trouble} icon="cloud-off" title="Cradlewell isn't responding"
      text=${still ? "Still not responding. We'll keep trying and open the app as soon as it's back." : "Our server isn't answering right now. Your bookings are safe. Please try again in a few minutes."}>
      <button class="btn primary block" disabled=${checking} onClick=${again}>${checking ? html`<span class="spin"></span> Checking…` : 'Try again'}</button>
    <//>`;
  }
  if (ended && !session) {
    return html`<${Trouble} icon="log-in" title="Please sign in again" text="You've been signed out of Cradlewell on this phone. Sign in with your mobile number to continue.">
      <button class="btn primary block" onClick=${() => setEnded(false)}>Sign in</button>
    <//>`;
  }
  return null;
}

// Around each screen: if it breaks while showing, "This screen didn't load" takes its place (the rest of the app,
// such as the bottom menu, keeps working). Try again shows the screen again; Go to Home leaves it.
export class ScreenGuard extends Component {
  constructor() { super(); this.state = { broken: false }; }
  componentDidCatch(e) { console.error(e); this.setState({ broken: true }); }
  render({ children }, { broken }) {
    if (!broken) return children;
    return html`<${Trouble} layer=${false} icon="triangle-alert" title="This screen didn't load" text="Something went wrong on this screen. Please try again.">
      <button class="btn primary block" onClick=${() => this.setState({ broken: false })}>Try again</button>
      <button class="btn soft block" onClick=${() => { this.setState({ broken: false }); navigate('/home'); }}>Go to Home</button>
    <//>`;
  }
}
