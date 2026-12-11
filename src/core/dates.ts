// Dates are local calendar days as 'YYYY-MM-DD' strings. Never parse them as UTC.

export type Day = string; // YYYY-MM-DD
export type Month = string; // YYYY-MM

export function today(d = new Date()): Day {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function monthOf(day: Day): Month {
  return day.slice(0, 7);
}

export function parts(day: Day): { y: number; m: number; d: number } {
  return { y: Number(day.slice(0, 4)), m: Number(day.slice(5, 7)), d: Number(day.slice(8, 10)) };
}

export function daysInMonth(month: Month): number {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return new Date(y, m, 0).getDate();
}

export function dayInMonth(month: Month, d: number): Day {
  const n = Math.min(Math.max(1, d), daysInMonth(month));
  return `${month}-${String(n).padStart(2, '0')}`;
}

export function addMonths(month: Month, k: number): Month {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + k;
  const ny = y + Math.floor(m / 12);
  const nm = ((m % 12) + 12) % 12;
  return `${ny}-${String(nm + 1).padStart(2, '0')}`;
}

export function daysBetween(a: Day, b: Day): number {
  const pa = parts(a);
  const pb = parts(b);
  const ta = Date.UTC(pa.y, pa.m - 1, pa.d);
  const tb = Date.UTC(pb.y, pb.m - 1, pb.d);
  return Math.round((tb - ta) / 86400000);
}

export function addDays(day: Day, k: number): Day {
  const p = parts(day);
  return today(new Date(p.y, p.m - 1, p.d + k));
}

/** The Monday that starts the week holding this day. */
export function weekStart(day: Day): Day {
  const p = parts(day);
  const wd = new Date(p.y, p.m - 1, p.d).getDay(); // 0 is Sunday
  return addDays(day, -((wd + 6) % 7));
}

const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const shortMonths = monthNames.map((m) => m.slice(0, 3));
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function monthName(month: Month): string {
  return monthNames[Number(month.slice(5, 7)) - 1];
}

export function shortDay(day: Day): string {
  const p = parts(day);
  return `${shortMonths[p.m - 1]} ${p.d}`;
}

export function longDay(day: Day): string {
  const p = parts(day);
  const wd = new Date(p.y, p.m - 1, p.d).getDay();
  return `${weekdays[wd]}, ${monthNames[p.m - 1]} ${p.d}`;
}

export function isValidDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const p = parts(s);
  return p.m >= 1 && p.m <= 12 && p.d >= 1 && p.d <= daysInMonth(s.slice(0, 7));
}
