// Shared UI primitives: Preact + htm, icons, router.
import { h, html, render, createContext, useState, useEffect, useRef, useContext } from '../../vendor/preact-htm.js';
import ICONS from '../../vendor/icons.js';

export { h, html, render, createContext, useState, useEffect, useRef, useContext };

const kebab = (name) => name.replace(/([a-z])([A-Z0-9])/g, '$1-$2').toLowerCase();

// Lucide outline icon by name ('house' or 'House').
export function Icon({ name, size = 20, stroke = 1.75, label }) {
  const nodes = ICONS[name] || ICONS[kebab(name)] || ICONS.info;
  return h('svg', {
    xmlns: 'http://www.w3.org/2000/svg', width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', 'stroke-width': stroke, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': label ? undefined : 'true', 'aria-label': label, role: label ? 'img' : undefined,
  }, nodes.map(([tag, attrs], i) => h(tag, { ...attrs, key: i })));
}

// ---------- Hash router ----------
// The app keeps its own list of the pages visited, so Back always goes exactly one page back.
// (Browser history is not used for this: inside the phone app it can be empty, which sent Back to Home.)
const readPath = () => (location.hash.replace(/^#/, '') || '/home');
const trail = [readPath()];
let replacing = false;
addEventListener('hashchange', () => {
  const path = readPath();
  if (replacing) { replacing = false; trail[trail.length - 1] = path; return; }
  if (path === trail[trail.length - 1]) return;
  if (path === trail[trail.length - 2]) trail.pop(); // browser Back button
  else trail.push(path);
  if (trail.length > 50) trail.shift();
});

export function useRoute() {
  const [path, setPath] = useState(readPath);
  useEffect(() => {
    const onChange = () => { setPath(readPath()); window.scrollTo(0, 0); };
    addEventListener('hashchange', onChange);
    return () => removeEventListener('hashchange', onChange);
  }, []);
  return path;
}
export const navigate = (path) => { if (location.hash !== `#${path}`) location.hash = path; };
export const replace = (path) => { replacing = true; history.replaceState(null, '', `#${path}`); dispatchEvent(new HashChangeEvent('hashchange')); };
// One page back; with no earlier page, go to the fallback. Returns false when already on Home with nowhere to go.
export function goBack(fallback = '/home') {
  if (trail.length > 1) { trail.pop(); navigate(trail[trail.length - 1]); return true; }
  if (readPath() === '/home') return false;
  trail.length = 0; navigate(fallback); trail.length = 0; trail.push(fallback);
  return true;
}
// The phone's own Back button (mobile/App.js) calls this; it closes the app when there is nowhere to go.
window.cradlewellBack = () => goBack();

export function match(pattern, path) {
  const a = pattern.split('/'); const b = path.split('?')[0].split('/');
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) { try { params[a[i].slice(1)] = decodeURIComponent(b[i]); } catch { return null; } } // e.g. '%E0'
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

export const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
