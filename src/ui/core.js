// Shared UI primitives: Preact + htm, icons, router.
import { h, html, render, createContext, useState, useEffect, useRef, useContext, Component } from '../../vendor/preact-htm.js';
import ICONS from '../../vendor/icons.js';

export { h, html, render, createContext, useState, useEffect, useRef, useContext, Component };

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

// Blue verified tick: a filled scalloped badge with a white check.
export function Verified({ size = 18 }) {
  return h('svg', { class: 'verified-icon', width: size, height: size, viewBox: '0 0 24 24', role: 'img', 'aria-label': 'Verified' },
    h('title', null, 'Verified'),
    h('path', { fill: '#1D9BF0', d: 'M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z' }),
    h('path', { d: 'm8.5 12 2.5 2.5 4.5-5', fill: 'none', stroke: '#fff', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

// ---------- Hash router ----------
// The app keeps its own list of the pages visited, so Back always goes exactly one page back: up to BACK_STEPS pages,
// then the start page of the tab the family is in (tabRoot, set by main.js). Tapping a bottom tab starts a fresh list.
// (Browser history is not used for this: inside the phone app it can be empty, which sent Back to Home.)
const readPath = () => (location.hash.replace(/^#/, '') || '/home');
const BACK_STEPS = 5;
let tabRoot = '/home';
export const setTabRoot = (path) => { tabRoot = path; };
const trail = [readPath()];
let replacing = false;
addEventListener('hashchange', () => {
  const path = readPath();
  if (replacing) { replacing = false; trail[trail.length - 1] = path; return; }
  if (path === trail[trail.length - 1]) return;
  if (path === trail[trail.length - 2]) trail.pop(); // browser Back button
  else trail.push(path);
  if (trail.length > BACK_STEPS + 1) trail.shift();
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
// One page back; with no earlier page left, the tab's start page (from a tab's start page: Home).
// Returns false when already on Home with nowhere to go.
export function goBack() {
  if (trail.length > 1) { trail.pop(); navigate(trail[trail.length - 1]); return true; }
  const path = readPath();
  if (path === '/home') return false;
  const to = path === tabRoot ? '/home' : tabRoot;
  trail.length = 0; trail.push(to); navigate(to);
  return true;
}
// A bottom tab: its page with a fresh Back list.
export const startTab = (path) => { trail.length = 0; trail.push(path); navigate(path); };
// True when there is an earlier page to go back to (e.g. Profile opened from the payment screen).
export const canGoBack = () => trail.length > 1;
// Open popups and viewers: the phone's own Back closes the top one before going a page back.
const closers = [];
export function useBackClose(close) {
  const ref = useRef(close); ref.current = close;
  useEffect(() => { const c = () => ref.current(); closers.push(c); return () => closers.splice(closers.indexOf(c), 1); }, []);
}
// The phone's own Back button (mobile/App.js) calls this; it closes the app when there is nowhere to go.
window.cradlewellBack = () => { if (closers.length) { closers[closers.length - 1](); return true; } return goBack(); };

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
