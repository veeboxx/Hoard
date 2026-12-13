import { describe, expect, it } from 'vitest';
import { payLook, payText, shiftWeekend } from './payday';

describe('paydays', () => {
  it('moves a weekend payday to the Friday before, the Monday after, or leaves it', () => {
    expect(shiftWeekend('2027-05-01')).toBe('2027-04-30'); // Saturday
    expect(shiftWeekend('2027-05-02', 'before')).toBe('2027-04-30'); // Sunday
    expect(shiftWeekend('2027-05-01', 'after')).toBe('2027-05-03');
    expect(shiftWeekend('2027-05-01', 'keep')).toBe('2027-05-01');
    expect(shiftWeekend('2026-12-14')).toBe('2026-12-14'); // a Monday stays
  });

  it('counts down to the first of the month', () => {
    const p = payLook({ kind: 'first' }, '2026-12-13')!;
    expect(p.next).toBe('2027-01-01');
    expect(p.prev).toBe('2026-12-01');
    expect(p.days).toBe(19);
  });

  it('uses the last day of each month, weekend moved', () => {
    // Jan 31 2027 is a Sunday, so the Friday before.
    expect(payLook({ kind: 'last' }, '2027-01-10')!.next).toBe('2027-01-29');
    expect(payLook({ kind: 'last', weekend: 'keep' }, '2027-01-10')!.next).toBe('2027-01-31');
  });

  it('handles several paydays a month', () => {
    const s = { kind: 'days' as const, days: [15, 31] };
    expect(payLook(s, '2026-12-13')!.next).toBe('2026-12-15');
    expect(payLook(s, '2026-12-16')!.next).toBe('2026-12-31');
    expect(payLook(s, '2026-12-15')!.days).toBe(0);
    expect(payText(s)).toBe('The 15th and last day of each month');
  });

  it('counts every two weeks from a past payday', () => {
    const p = payLook({ kind: 'biweekly', anchor: '2026-11-27' }, '2026-12-13')!;
    expect(p.prev).toBe('2026-12-11');
    expect(p.next).toBe('2026-12-25');
    expect(p.days).toBe(12);
  });
});
