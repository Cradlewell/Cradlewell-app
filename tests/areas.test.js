import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { servedArea } from '../src/lib/areas.js';
import { SERVICE_AREAS } from '../src/config.js';

describe('service areas (care address)', () => {
  it('the 33 areas we serve', () => {
    expect(SERVICE_AREAS.map((a) => a.name)).toEqual(['Bellandur', 'Brookefield', 'CV Raman Nagar', 'Hoodi', 'KR Puram', 'Mahadevapura',
      'Marathahalli', 'Tin Factory', 'Varthur', 'Whitefield', 'Frazer Town', 'Indiranagar', 'Koramangala', 'Ulsoor', 'Banaswadi', 'Hebbal',
      'Hennur Road', 'Jakkur', 'Kalyan Nagar', 'Nagawara', 'Thanisandra', 'Vidyaranyapura', 'Yelahanka', 'Arekere', 'Banashankari', 'Begur',
      'Bommanahalli', 'BTM Layout', 'Central Silk Board', 'Electronic City', 'HSR Layout', 'Jayanagar', 'JP Nagar']);
  });
  it('a listed area name is served, however it is typed', () => {
    expect(servedArea({ area: 'J.P. Nagar 6th Phase' })).toBe('JP Nagar');
    expect(servedArea({ area: 'K.R. Puram' })).toBe('KR Puram');
    expect(servedArea({ area: 'Nagavara' })).toBe('Nagawara');
    expect(servedArea({ area: 'Kothanur', line2: 'Hennur Main Road' })).toBe('Hennur Road');
    expect(servedArea({ area: 'Electronics City Phase 2' })).toBe('Electronic City');
    expect(servedArea({ area: 'Near Tin factory', line2: 'Old Madras Road' })).toBe('Tin Factory');
    expect(servedArea({ area: 'B.T.M. 2nd Stage' })).toBe('BTM Layout');
    expect(servedArea({ area: 'Near Silk Board' })).toBe('Central Silk Board');
  });
  it('an unlisted area within 5 km of a listed one is served', () => {
    expect(servedArea({ area: 'Munnekolala', lat: 12.9750, lng: 77.6950 })).toBe('Mahadevapura'); // the nearest: 1.6 km (Marathahalli is 2.1 km)
    expect(servedArea({ area: 'Somewhere', lat: 13.0838, lng: 77.6207 })).toBe('Jakkur'); // 2.3 km north of Jakkur
    expect(servedArea({ area: 'Basavanagudi', lat: 12.9416, lng: 77.5755 })).toBe('Jayanagar');
  });
  it('an unlisted area further away is not served', () => {
    expect(servedArea({ area: 'Rajajinagar', lat: 12.9915, lng: 77.5545 })).toBe(null);
    expect(servedArea({ area: 'Kengeri', lat: 12.9177, lng: 77.4838 })).toBe(null);
    expect(servedArea({ area: 'Hoskote', lat: 13.0707, lng: 77.7982 })).toBe(null);
  });
  it('an unlisted area with no spot on the map: cannot tell', () => {
    expect(servedArea({ area: 'Somewhere' })).toBe(undefined);
    expect(servedArea({ area: 'Somewhere' }, null)).toBe(undefined);
  });
});
