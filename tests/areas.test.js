import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { servedArea } from '../src/lib/areas.js';

describe('service areas (care address)', () => {
  it('a listed area name is served, however it is typed', () => {
    expect(servedArea({ area: 'J.P. Nagar 6th Phase' })).toBe('JP Nagar');
    expect(servedArea({ area: 'koramangala 5th block' })).toBe('Koramangala');
    expect(servedArea({ area: 'Kaikondrahalli', line2: 'Off Sarjapura Road' })).toBe('Sarjapur Road');
  });
  it('an unlisted area within 2.5 km of a listed one is served', () => {
    expect(servedArea({ area: 'Munnekolala', lat: 12.9750, lng: 77.6950 })).toBe('Marathahalli'); // about 1.8 km away
  });
  it('an unlisted area further away is not served', () => {
    expect(servedArea({ area: 'Hoskote', lat: 13.0707, lng: 77.7982 })).toBe(null);
  });
  it('an unlisted area with no spot on the map: cannot tell', () => {
    expect(servedArea({ area: 'Somewhere' })).toBe(undefined);
    expect(servedArea({ area: 'Somewhere' }, null)).toBe(undefined);
  });
});
