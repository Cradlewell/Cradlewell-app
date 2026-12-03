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
let navCount = 0;
export function useRoute() {
  const read = () => (location.hash.replace(/^#/, '') || '/home');
  const [path, setPath] = useState(read);
  useEffect(() => {
    const onChange = () => { navCount++; setPath(read()); window.scrollTo(0, 0); };
    addEventListener('hashchange', onChange);
    return () => removeEventListener('hashchange', onChange);
  }, []);
  return path;
}
export const navigate = (path) => { if (location.hash !== `#${path}`) location.hash = path; };
export const replace = (path) => { history.replaceState(null, '', `#${path}`); dispatchEvent(new HashChangeEvent('hashchange')); };
export function goBack(fallback = '/home') {
  if (navCount > 0 && history.length > 1) history.back();
  else navigate(fallback);
}

export function match(pattern, path) {
  const a = pattern.split('/'); const b = path.split('?')[0].split('/');
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

export const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
