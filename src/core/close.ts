// Month close-out: the step that wins the month. At month end, whatever sits in Main checking above
// the buffer moves to Savings, and each pot's leftover either rolls into next month or moves to Savings
// too. An overspent pot is never "swept"; the shortfall carries into next month so the numbers stay honest.
import type { BudgetData, MonthClose, Transaction } from './types';
import { type Cents, fmt, sum } from './money';
import { type Day, type Month, addMonths, dayInMonth, daysInMonth, monthName, monthOf } from './dates';
import { accountByRole, mainProjection, potStatus } from './budget';
export { carryInCents } from './budget';
import { buildTransfer, nowIso } from './ops';

export type PotAction = 'rollover' | 'sweep';

export interface ClosePot {
  role: 'living' | 'fun';
  name: string;
  accountId?: string;
  leftoverCents: Cents;
  basis: 'checked' | 'estimated';
}

export interface ClosePreview {
  month: Month;
  date: Day;
  main: { accountId?: string; basis: 'checked' | 'estimated'; projectedEndCents: Cents; bufferCents: Cents; sweepCents: Cents; planSavingsCents: Cents };
  living: ClosePot;
  fun: ClosePot;
  savingsAccountId?: string;
  /** Things the person should know before closing, in plain words. */
  notes: string[];
}

export const lastDay = (m: Month): Day => dayInMonth(m, daysInMonth(m));

/** The month that is ready to close today: last month if it isn't closed yet, or this month in its last three days. */
export function monthToClose(data: BudgetData, today: Day): Month | null {
  if (!data.accounts.length) return null;
  const cur = monthOf(today);
  const prev = addMonths(cur, -1);
  const closed = (m: Month) => data.closes.some((c) => c.month === m);
  const used = (m: Month) => data.transactions.some((t) => monthOf(t.date) === m);
  if (!closed(prev) && used(prev) && Number(today.slice(8, 10)) <= 15) return prev;
  const daysLeft = daysInMonth(cur) - Number(today.slice(8, 10));
  if (daysLeft <= 2 && !closed(cur)) return cur;
  return null;
}

export function closePreview(data: BudgetData, month: Month): ClosePreview {
  const date = lastDay(month);
  const main = mainProjection(data, date);
  const pot = (role: 'living' | 'fun'): ClosePot => {
    const p = potStatus(data, role, date);
    return { role, name: p.name, accountId: p.account?.id, leftoverCents: p.availableCents, basis: p.basis };
  };
  const living = pot('living');
  const fun = pot('fun');
  const savings = accountByRole(data, 'savings');
  const notes: string[] = [];
  const sweep = Math.max(0, main.sweepCents);
  if (main.sweepCents < 0) notes.push(`Main checking would end about ${fmt(-main.sweepCents)} under its ${fmt(main.bufferCents)} buffer, so nothing moves from Main this time.`);
  else if (sweep < main.planSavingsCents - (main.account?.toleranceCents ?? 500)) notes.push(`That's ${fmt(main.planSavingsCents - sweep)} short of the ${fmt(main.planSavingsCents)} you planned. Close enough still counts.`);
  for (const p of [living, fun]) {
    if (p.leftoverCents < 0) notes.push(`${p.name} went ${fmt(-p.leftoverCents)} over. That comes out of next month's ${p.name} so nothing gets lost.`);
    if (p.basis === 'estimated') notes.push(`${p.name}'s leftover is an estimate. A balance check-in first makes it exact.`);
  }
  if (main.balance.basis === 'estimated') notes.push('Main checking is an estimate. A balance check-in first makes the savings move exact.');
  if (!savings) notes.push('There is no Savings account yet, so nothing can move.');
  return {
    month,
    date,
    main: { accountId: main.account?.id, basis: main.balance.basis, projectedEndCents: main.projectedEndCents, bufferCents: main.bufferCents, sweepCents: sweep, planSavingsCents: main.planSavingsCents },
    living,
    fun,
    savingsAccountId: savings?.id,
    notes,
  };
}

/** Total that moves to savings for the chosen actions. */
export function closeTotal(p: ClosePreview, living: PotAction, fun: PotAction): Cents {
  const pot = (x: ClosePot, a: PotAction) => (a === 'sweep' ? Math.max(0, x.leftoverCents) : 0);
  return sum([p.main.sweepCents, pot(p.living, living), pot(p.fun, fun)]);
}

/** The transfers and the record a close creates. Nothing here touches the bank: the person moves the money there. */
export function buildClose(p: ClosePreview, living: PotAction, fun: PotAction, createdAt = nowIso()): { close: MonthClose; transfers: Transaction[] } {
  const transfers: Transaction[] = [];
  const name = monthName(p.month);
  const move = (from: string | undefined, cents: Cents, label: string) => {
    if (!from || !p.savingsAccountId || cents <= 0 || from === p.savingsAccountId) return;
    transfers.push(...buildTransfer(from, p.savingsAccountId, cents, p.date, label, createdAt));
  };
  move(p.main.accountId, p.main.sweepCents, `${name} close: savings move`);
  if (living === 'sweep') move(p.living.accountId, p.living.leftoverCents, `${name} close: ${p.living.name} leftover`);
  if (fun === 'sweep') move(p.fun.accountId, p.fun.leftoverCents, `${name} close: ${p.fun.name} leftover`);
  return {
    close: {
      month: p.month,
      date: p.date,
      mainSweepCents: p.main.sweepCents,
      livingLeftoverCents: p.living.leftoverCents,
      funLeftoverCents: p.fun.leftoverCents,
      livingAction: living,
      funAction: fun,
      transferIds: transfers.map((t) => t.id),
      closedAt: createdAt,
    },
    transfers,
  };
}
