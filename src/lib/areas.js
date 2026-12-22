// Where nurses visit homes (SERVICE_AREAS in config.js). Used by the care address step in the app and by the server's
// payment check, so both decide the same way.
import { SERVICE_AREAS, SERVICE_RADIUS_KM } from '../config.js';
import { distanceKm } from './tracking.js';

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, ''); // "J.P. Nagar" -> "jpnagar"
const NAMES = SERVICE_AREAS.map((a) => ({ name: a.name, keys: [a.name, ...(a.also ?? [])].map(norm) }));

// The served area an address is in or near (its name), null when it is not served, or undefined when we cannot tell
// (no listed name and no spot on the map). spot: { lat, lng } of the address; default the one saved with it.
export function servedArea(address, spot = address) {
  const texts = [address?.area, address?.line2].map(norm).filter(Boolean);
  const named = NAMES.find((a) => a.keys.some((k) => texts.some((t) => t.includes(k))));
  if (named) return named.name;
  const p = { lat: Number(spot?.lat), lng: Number(spot?.lng) };
  if (spot?.lat == null || spot?.lng == null || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return undefined;
  const near = SERVICE_AREAS.find((a) => a.at.some(([lat, lng]) => distanceKm(p, { lat, lng }) <= SERVICE_RADIUS_KM));
  return near ? near.name : null;
}
