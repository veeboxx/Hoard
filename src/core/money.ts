// All money is integer cents. Never floats for stored values.

export type Cents = number;

export function toCents(input: string | number): Cents | null {
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input * 100) : null;
  const s = input.replace(/[$,\s]/g, '').trim();
  if (!s) return null;
  let neg = false;
  let t = s;
  if (t.startsWith('(') && t.endsWith(')')) { neg = true; t = t.slice(1, -1); }
  if (t.startsWith('-')) { neg = !neg; t = t.slice(1); }
  if (t.startsWith('+')) t = t.slice(1);
  if (!/^\d*(\.\d{0,})?$/.test(t) || t === '' || t === '.') return null;
  const [whole, frac = ''] = t.split('.');
  const f = (frac + '00').slice(0, 2);
  const extra = frac.length > 2 ? Number(frac[2]) : 0;
  let c = Number(whole || '0') * 100 + Number(f);
  if (extra >= 5) c += 1;
  return neg ? -c : c;
}

const whole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0, minimumFractionDigits: 0 });
const exact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Whole dollars, the default display. Rounds half away from zero. */
export function fmt(c: Cents): string {
  const d = Math.sign(c) * Math.round(Math.abs(c) / 100);
  return whole.format(d === 0 ? 0 : d);
}

/** Exact cents, for check-ins and detail views. */
export function fmtExact(c: Cents): string {
  return exact.format(c / 100);
}

/** Dollars and cents only when it isn't a whole dollar amount. */
export function fmtSmart(c: Cents): string {
  return c % 100 === 0 ? fmt(c) : fmtExact(c);
}

/** Integer division that rounds to the nearest cent. */
export function divCents(c: Cents, n: number): Cents {
  if (n <= 0) return c;
  return Math.round(c / n);
}

export function sum(xs: Cents[]): Cents {
  let t = 0;
  for (const x of xs) t += x;
  return t;
}
