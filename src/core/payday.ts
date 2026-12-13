// When you get paid, and how far away the next payday is. Set by hand in StashMe's settings, so it never has to be learned.

import { type Day, type Month, addDays, addMonths, dayInMonth, daysBetween, daysInMonth, monthOf, parts } from './dates';
import type { PaySchedule } from './types';

/** Weekday of a day, 0 Sunday to 6 Saturday. */
function dow(day: Day): number {
  const p = parts(day);
  return new Date(p.y, p.m - 1, p.d).getDay();
}

/** A payday that lands on a weekend moves to the Friday before (what most payroll does), the Monday after, or stays put. */
export function shiftWeekend(day: Day, how: PaySchedule['weekend'] = 'before'): Day {
  const w = dow(day);
  if (how === 'keep' || (w !== 0 && w !== 6)) return day;
  if (how === 'after') return addDays(day, w === 6 ? 2 : 1);
  return addDays(day, w === 6 ? -1 : -2);
}

/** The days of the month you get paid on. 31 (or any day past the month's end) means the last day of the month. */
export function payDaysOf(s: PaySchedule): number[] {
  if (s.kind === 'first') return [1];
  if (s.kind === 'last') return [31];
  if (s.kind === 'days') {
    const ds = [...new Set((s.days ?? []).filter((d) => Number.isInteger(d) && d >= 1 && d <= 31))].sort((a, b) => a - b);
    return ds.length ? ds : [1];
  }
  return [];
}

function monthPaydays(s: PaySchedule, month: Month): Day[] {
  return payDaysOf(s).map((d) => dayInMonth(month, Math.min(d, daysInMonth(month))));
}

/** Paydays near a day, weekend moves applied, oldest first. */
function paydaysAround(s: PaySchedule, day: Day): Day[] {
  let raw: Day[] = [];
  if (s.kind === 'weekly' || s.kind === 'biweekly') {
    const step = s.kind === 'weekly' ? 7 : 14;
    const anchor = s.anchor ?? day;
    const k = Math.floor(daysBetween(anchor, day) / step);
    for (let i = k - 2; i <= k + 3; i++) raw.push(addDays(anchor, i * step));
  } else {
    const m = monthOf(day);
    for (let i = -2; i <= 2; i++) raw = raw.concat(monthPaydays(s, addMonths(m, i)));
  }
  return [...new Set(raw.map((d) => shiftWeekend(d, s.weekend)))].sort();
}

export interface PayLook {
  /** The next payday, today included. */
  next: Day;
  /** The payday before this pay period started. */
  prev: Day;
  /** Days until the next payday; 0 means today is payday. */
  days: number;
  /** How far through the pay period today is, 0 to 1. */
  share: number;
}

export function payLook(s: PaySchedule | undefined, day: Day): PayLook | null {
  if (!s) return null;
  const all = paydaysAround(s, day);
  const i = all.findIndex((d) => d >= day);
  if (i < 1) return null;
  const next = all[i];
  const prev = all[i - 1];
  const span = Math.max(1, daysBetween(prev, next));
  const days = daysBetween(day, next);
  return { next, prev, days, share: Math.min(1, Math.max(0, (span - days) / span)) };
}

/** A few words on the schedule, for settings and tooltips. */
export function payText(s: PaySchedule): string {
  const ord = (d: number) => (d >= 31 ? 'last day' : `${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'}`);
  if (s.kind === 'first') return 'The 1st of each month';
  if (s.kind === 'last') return 'The last day of each month';
  if (s.kind === 'weekly') return 'Every week';
  if (s.kind === 'biweekly') return 'Every two weeks';
  const ds = payDaysOf(s).map(ord);
  return `The ${ds.length > 1 ? `${ds.slice(0, -1).join(', ')} and ${ds[ds.length - 1]}` : ds[0]} of each month`;
}
