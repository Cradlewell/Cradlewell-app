// Splash screen shown for 2 seconds each time the app opens (web and phone app), over the first screen:
// the logo and name for 1 second, then "Loading with care" joins them for 1 second.
// The logo files are in assets/brand/ (swap them for the original logo files for a sharper logo).
import { html, useState, useEffect } from './core.js';

const SPLASH_MS = 2000;

// The phone app draws this same splash itself (mobile/App.js), without waiting for the page, so the page shows none.
const IN_APP = typeof window.CRADLEWELL_RELEASE === 'boolean'; // set by the phone app only

export function Splash() {
  const [on, setOn] = useState(!IN_APP);
  useEffect(() => { const t = setTimeout(() => setOn(false), SPLASH_MS); return () => clearTimeout(t); }, []);
  if (!on) return null;
  return html`<div class="splash" role="img" aria-label="Cradlewell — Your comfort is our care">
    <div class="wave w1"></div><div class="wave w2"></div><div class="wave w3"></div><div class="wave w4"></div>
    <img class="splash-icon" src="assets/brand/logo-icon-white.webp" alt="" />
    <div class="splash-word" aria-hidden="true"><div class="name"><b>Cradle</b>well</div><div class="tag">Your comfort is our care</div></div>
    <div class="splash-loading"><span class="spin"></span>Loading with care</div>
  </div>`;
}
