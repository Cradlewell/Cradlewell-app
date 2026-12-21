import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { asksFeedback } from '../src/lib/feedback.js';

const plan = (n) => Array.from({ length: n }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);

describe('which visits ask for nurse feedback', () => {
  it('the first visit, then every 3rd, and the last', () => {
    const days = plan(10);
    expect(days.filter((d) => asksFeedback(days, d))).toEqual(['2026-12-01', '2026-12-04', '2026-12-07', '2026-12-10']);
  });
  it('the last visit is asked even when it is not a 3rd one', () => {
    const days = plan(5);
    expect(days.filter((d) => asksFeedback(days, d))).toEqual(['2026-12-01', '2026-12-04', '2026-12-05']);
  });
  it('a one-day plan is asked once', () => {
    expect(asksFeedback(['2026-12-01'], '2026-12-01')).toBe(true);
  });
  it('a day not in the plan is not asked', () => {
    expect(asksFeedback(plan(3), '2026-12-09')).toBe(false);
  });
});
