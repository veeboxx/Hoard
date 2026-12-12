// Take-home pay from the paychecks that actually land in Main.
// Hoard never rewrites the plan by itself once it has a number: it shows what came in beside the plan
// and offers an update only when two full months in a row agree with each other and not with the plan,
// so a bonus, a one-off deposit or one short check leaves the budget alone.

import type { Cents } from './money';
import { type Day, type Month, addMonths, monthOf } from './dates';
import { accountByRole, planFor } from './budget';
import type { BudgetData, Transaction } from './types';

const PAY_WORDS = /payroll|salary|direct ?dep|dir dep|paycheck|wages/i;

/** A deposit into Main that looks like pay: marked as income, or worded like a paycheck. */
export function isPaycheck(t: Transaction, mainId: string): boolean {
  // Under $50 is interest or a refund, not pay.
  if (t.accountId !== mainId || t.amountCents < 5000 || t.pending) return false;
  if (t.kind === 'transfer' || t.kind === 'adjustment') return false;
  return t.kind === 'income' || t.category === 'Income' || PAY_WORDS.test(t.description);
}

export function paychecksIn(data: BudgetData, month: Month): Transaction[] {
  const main = accountByRole(data, 'main');
  if (!main) return [];
  return data.transactions.filter((t) => monthOf(t.date) === month && isPaycheck(t, main.id)).sort((a, b) => a.date.localeCompare(b.date));
}

const total = (ts: Transaction[]) => ts.reduce((s, t) => s + t.amountCents, 0);

/** Close enough: within 5% or $50, whichever is larger. */
export function closeEnough(a: Cents, b: Cents): boolean {
  return Math.abs(a - b) <= Math.max(5000, Math.round(Math.max(a, b) * 0.05));
}

export interface PayStatus {
  month: Month;
  plannedCents: Cents;
  /** What came in this month so far. */
  thisMonthCents: Cents;
  thisMonthCount: number;
  lastMonth: Month;
  lastMonthCents: Cents;
  /** A take-home figure to offer, or null when the plan already fits. */
  suggestCents: Cents | null;
  why: string;
}

/** Rounds to whole dollars, since a plan doesn't need cents. */
const dollars = (c: Cents) => Math.round(c / 100) * 100;

export function payStatus(data: BudgetData, month: Month): PayStatus {
  const plannedCents = planFor(data, month).incomeCents;
  const now = paychecksIn(data, month);
  const m1 = addMonths(month, -1), m2 = addMonths(month, -2);
  const t1 = total(paychecksIn(data, m1)), t2 = total(paychecksIn(data, m2));
  const base = { month, plannedCents, thisMonthCents: total(now), thisMonthCount: now.length, lastMonth: m1, lastMonthCents: t1 };

  if (plannedCents === 0) {
    // Nothing planned yet: the latest full month is the best guess, or this month's pay so far.
    const guess = t1 > 0 ? t1 : total(now);
    return { ...base, suggestCents: guess > 0 ? dollars(guess) : null, why: t1 > 0 ? 'what came in last month' : 'what has come in so far this month' };
  }
  if (t1 > 0 && t2 > 0 && closeEnough(t1, t2) && !closeEnough(t1, plannedCents)) {
    const avg = dollars((t1 + t2) / 2);
    return { ...base, suggestCents: avg, why: 'the last two months both came in about there' };
  }
  return { ...base, suggestCents: null, why: '' };
}

/** For the sync: a take-home figure to fill in when the plan has none yet. */
export function prefillPay(data: BudgetData, day: Day): Cents | null {
  const s = payStatus(data, monthOf(day));
  return s.plannedCents === 0 ? s.suggestCents : null;
}
