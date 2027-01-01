import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hoursForClassChange, hoursOf, weekOf, slotsFromHours } from '../src/lib/classhours.js';

const r = (start, end) => ({ start, end });
const MF = [1, 2, 3, 4, 5];
const week = (byDay) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, byDay[d] ?? []]));
const each = (days, list) => week(Object.fromEntries(days.map((d) => [d, list.map((x) => ({ ...x }))])));
// Neha: 7 to 9 in the morning and the evening class, Monday to Friday.
const neha = each(MF, [r('07:00', '09:00'), r('18:30', '19:30')]);
const prenatal = (evening) => ({ days: MF, times: [r('08:00', '09:00'), evening] });

describe('class times changed in the admin: the teacher\'s hours follow', () => {
  it('the evening class moved from 6:30 to 7 pm: that range moves on every class day', () => {
    const out = hoursForClassChange(neha, prenatal(r('18:30', '19:30')), prenatal(r('19:00', '20:00')));
    for (const d of MF) assert.deepEqual(out[d], [r('07:00', '09:00'), r('19:00', '20:00')]);
    assert.deepEqual(out[0], []);
    assert.deepEqual(out[6], []);
  });

  it('nothing changed, or only other details: nothing to save', () => {
    assert.equal(hoursForClassChange(neha, prenatal(r('18:30', '19:30')), prenatal(r('18:30', '19:30'))), null);
  });

  it('hours wider than the class: kept, with the new time added next to them', () => {
    const wide = each(MF, [r('07:00', '09:00'), r('17:00', '19:30')]);
    const out = hoursForClassChange(wide, prenatal(r('18:30', '19:30')), prenatal(r('19:00', '20:00')));
    assert.deepEqual(out[1], [r('07:00', '09:00'), r('17:00', '20:00')]);
  });

  it('the new time already inside her hours: her hours stay', () => {
    const wide = each(MF, [r('07:00', '09:00'), r('17:00', '21:00')]);
    assert.equal(hoursForClassChange(wide, prenatal(r('18:30', '19:30')), prenatal(r('19:00', '20:00'))), null);
  });

  it('class days changed: the old days lose the class range, the new days get it', () => {
    const garbha = each([2, 4], [r('10:00', '12:00'), r('16:00', '17:00')]);
    const out = hoursForClassChange(garbha, { days: [2, 4], times: [r('16:00', '17:00')] }, { days: [3, 4], times: [r('16:00', '17:00')] });
    assert.deepEqual(out[2], [r('10:00', '12:00')]);
    assert.deepEqual(out[3], [r('16:00', '17:00')]);
    assert.deepEqual(out[4], [r('10:00', '12:00'), r('16:00', '17:00')]);
  });
});

describe('her hours as the experts dashboard keeps them', () => {
  it('the ranges she typed, while they still give the app\'s start times', () => {
    const w = each(MF, []); for (const d of MF) w[d] = ['07:00', '08:00', '18:30'];
    assert.deepEqual(hoursOf(w, { hours: neha, step: 60 }).hours[1], [r('07:00', '09:00'), r('18:30', '19:30')]);
    // Start times changed since (the admin): ranges worked out from them.
    const moved = { ...w, 1: ['07:00', '08:00', '19:00'] };
    assert.deepEqual(hoursOf(moved, { hours: neha, step: 60 }).hours[1], [r('07:00', '09:00'), r('19:00', '20:00')]);
  });

  it('the app\'s week: each working day its own times, else the shared ones', () => {
    assert.deepEqual(weekOf([1, 2], ['10:00'], { 1: ['09:00'] }), week({ 1: ['09:00'], 2: ['10:00'] }));
    assert.deepEqual(slotsFromHours([r('07:00', '09:00'), r('19:00', '20:00')], 60), ['07:00', '08:00', '19:00']);
  });
});

describe('class time changed in the admin: the family\'s booked classes move', async () => {
  const { moveClassSessions } = await import('../src/lib/bookings.js');
  const s = (id, date, start, more = {}) => ({ id, serviceId: 'prenatal-yoga', title: 'Prenatal Yoga Class', group: true, status: 'confirmed', date, start, end: `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}${start.slice(2)}`, ...more });
  const db = { counter: 5, notifications: [], sessions: [
    s('a', '2027-01-05', '19:00'), s('b', '2027-01-07', '19:00'), s('c', '2027-01-05', '08:00'),
    s('past', '2027-01-01', '19:00'), s('gone', '2027-01-12', '19:00', { status: 'cancelled' }), s('cal', '2027-01-14', '19:00', { calUid: 'x' }),
  ] };
  const now = { date: '2027-01-02', time: '12:00' };

  it('classes not started at the old time move, on the same days; the family is told', () => {
    const r = moveClassSessions(db, 'prenatal-yoga', r0('19:00', '20:00'), r0('18:30', '19:30'), now);
    assert.equal(r.moved, 2);
    assert.equal(r.onCal, 1);
    const by = Object.fromEntries(r.db.sessions.map((x) => [x.id, `${x.date} ${x.start}-${x.end}`]));
    assert.equal(by.a, '2027-01-05 18:30-19:30');
    assert.equal(by.b, '2027-01-07 18:30-19:30');
    assert.equal(by.c, '2027-01-05 08:00-09:00'); // the morning class stays
    assert.equal(by.past, '2027-01-01 19:00-20:00');
    assert.equal(by.gone, '2027-01-12 19:00-20:00');
    assert.equal(by.cal, '2027-01-14 19:00-20:00'); // booked through Cal.com: moved there
    assert.match(r.db.notifications[0].body, /Prenatal Yoga classes now start at 6:30 PM instead of 7:00 PM/i);
  });

  it('nothing booked at that time: nothing changes', () => {
    const r = moveClassSessions(db, 'prenatal-yoga', r0('17:00', '18:00'), r0('18:30', '19:30'), now);
    assert.equal(r.moved, 0);
    assert.equal(r.db, db);
  });
});
const r0 = (start, end) => ({ start, end });
