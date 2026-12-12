import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { trackOpen, startSaveOpen, distanceKm, snapToRoute, tripStatus } from '../src/lib/tracking.js';

const day = { date: '2026-12-12', start: '09:00', end: '21:00' };
const night = { date: '2026-12-12', start: '21:00', end: '09:00' };
const at = (date, time) => ({ date, time });

describe('live nurse tracking window', () => {
  it('opens 1 hour before the shift starts', () => {
    expect(trackOpen(day, null, at('2026-12-12', '07:59'))).toBe(false);
    expect(trackOpen(day, null, at('2026-12-12', '08:00'))).toBe(true);
    expect(trackOpen(day, null, at('2026-12-12', '15:00'))).toBe(true);
  });
  it('closes when the nurse checks in (she has arrived)', () => {
    expect(trackOpen(day, '2026-12-12 08:58:00', at('2026-12-12', '09:05'))).toBe(false);
  });
  it('stops 2 hours after the end if she never checks in', () => {
    expect(trackOpen(day, null, at('2026-12-12', '22:59'))).toBe(true);
    expect(trackOpen(day, null, at('2026-12-12', '23:00'))).toBe(false);
  });
  it('a night shift stays open past midnight', () => {
    expect(trackOpen(night, null, at('2026-12-12', '20:00'))).toBe(true);
    expect(trackOpen(night, null, at('2026-12-13', '03:00'))).toBe(true);
    expect(trackOpen(night, null, at('2026-12-13', '11:00'))).toBe(false);
  });
  it('the next day opens again 1 hour before that shift', () => {
    const next = { ...day, date: '2026-12-13' };
    expect(trackOpen(next, null, at('2026-12-13', '07:30'))).toBe(false);
    expect(trackOpen(next, null, at('2026-12-13', '08:00'))).toBe(true);
  });
  it('the starting point is taken from 2 hours before the start until she checks in', () => {
    expect(startSaveOpen(day, null, at('2026-12-12', '06:59'))).toBe(false);
    expect(startSaveOpen(day, null, at('2026-12-12', '07:00'))).toBe(true);
    expect(startSaveOpen(day, null, at('2026-12-12', '08:59'))).toBe(true);
    expect(startSaveOpen(day, '2026-12-12 08:50:00', at('2026-12-12', '08:55'))).toBe(false);
    expect(startSaveOpen(day, null, at('2026-12-12', '09:00'))).toBe(false);
  });
  it('distance between two spots in km', () => {
    const km = distanceKm({ lat: 12.9166, lng: 77.6101 }, { lat: 12.9352, lng: 77.6245 }); // BTM Layout to Koramangala
    expect(km > 2.4 && km < 2.8).toBe(true);
  });
});

describe('route and trip status', () => {
  it('puts a GPS point that drifted off the road back on the route, with the metres still to go', () => {
    const line = [{ lat: 12.9, lng: 77.6 }, { lat: 12.9, lng: 77.61 }, { lat: 12.91, lng: 77.61 }]; // east ~1085 m, then north ~1112 m
    const s = snapToRoute({ lat: 12.9002, lng: 77.605 }, line); // ~22 m north of the first road, halfway along it
    expect(Math.abs(s.point.lat - 12.9) < 1e-6 && Math.abs(s.point.lng - 77.605) < 1e-6).toBe(true);
    expect(s.offM > 20 && s.offM < 25).toBe(true);
    expect(s.leftM > 1600 && s.leftM < 1700).toBe(true);
    expect(s.k).toBe(0);
  });
  it('a point on another road is far off the route', () => {
    const line = [{ lat: 12.9, lng: 77.6 }, { lat: 12.9, lng: 77.61 }];
    expect(snapToRoute({ lat: 12.902, lng: 77.605 }, line).offM > 200).toBe(true);
  });
  it('status follows the trip', () => {
    expect(tripStatus({ live: null })).toBe('starting');
    expect(tripStatus({ live: {}, leftM: 3000, sec: 600 })).toBe('on_the_way');
    expect(tripStatus({ live: {}, leftM: 900, sec: 170 })).toBe('arriving');
    expect(tripStatus({ live: {}, leftM: 350, sec: 300 })).toBe('arriving');
    expect(tripStatus({ live: {}, leftM: 60, sec: 20 })).toBe('reached');
    expect(tripStatus({ checkedIn: true, live: {} })).toBe('checked_in');
  });
});
