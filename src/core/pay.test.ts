import { describe, expect, it } from 'vitest';
import { closeEnough, isPaycheck, payStatus, prefillPay } from './pay';
import { accountByRole } from './budget';
import { sampleData } from './sample';
import type { BudgetData, Transaction } from './types';

const DAY = '2026-12-11';

function base(): BudgetData {
  const d = sampleData(DAY);
  const main = accountByRole(d, 'main')!;
  // Keep everything but pay, so each test controls the paychecks.
  return { ...d, transactions: d.transactions.filter((t) => !isPaycheck(t, main.id)) };
}
function pay(d: BudgetData, date: string, cents: number, extra: Partial<Transaction> = {}): BudgetData {
  const main = accountByRole(d, 'main')!;
  const t = { id: `p${date}${cents}`, accountId: main.id, date, amountCents: cents, description: 'RICHLAND SD PAYROLL', category: 'Income', kind: 'income', source: 'plaid', pending: false, estimated: false, createdAt: `${date}T09:00:00Z` } as Transaction;
  return { ...d, transactions: [...d.transactions, { ...t, ...extra }] };
}
function planned(d: BudgetData, cents: number): BudgetData {
  return { ...d, plans: [{ month: '2026-01', incomeCents: cents, livingCents: 80000, funCents: 50000, savingsCents: 30000, bufferCents: 20000 }] };
}

describe('take-home pay from deposits', () => {
  it('spots pay and skips transfers, small credits and other accounts', () => {
    const d = base();
    const main = accountByRole(d, 'main')!;
    const living = accountByRole(d, 'living')!;
    const t = (x: Partial<Transaction>) => ({ accountId: main.id, amountCents: 400000, kind: 'income', pending: false, description: 'x', category: 'Income', ...x }) as Transaction;
    expect(isPaycheck(t({}), main.id)).toBe(true);
    expect(isPaycheck(t({ kind: 'expense', category: 'Uncategorized', description: 'ACME DIRECT DEP' }), main.id)).toBe(true);
    expect(isPaycheck(t({ kind: 'transfer' }), main.id)).toBe(false);
    expect(isPaycheck(t({ amountCents: 312 }), main.id)).toBe(false);
    expect(isPaycheck(t({ pending: true }), main.id)).toBe(false);
    expect(isPaycheck(t({ accountId: living.id }), main.id)).toBe(false);
  });

  it('fills in an empty plan from last month', () => {
    let d: BudgetData = { ...base(), plans: [] };
    d = pay(d, '2026-11-25', 412345);
    const s = payStatus(d, '2026-12');
    expect(s.suggestCents).toBe(412300);
    expect(prefillPay(d, DAY)).toBe(412300);
  });

  it('leaves the plan alone after one odd month', () => {
    let d = planned(base(), 500000);
    d = pay(d, '2026-10-25', 500000);
    d = pay(d, '2026-11-25', 430000);
    expect(payStatus(d, '2026-12').suggestCents).toBeNull();
  });

  it('offers an update when two months agree and the plan does not', () => {
    let d = planned(base(), 500000);
    d = pay(d, '2026-10-25', 430000);
    d = pay(d, '2026-11-10', 215000);
    d = pay(d, '2026-11-25', 216000);
    const s = payStatus(d, '2026-12');
    expect(s.suggestCents).toBe(430500);
    expect(prefillPay(d, DAY)).toBeNull();
  });

  it('calls a few dollars off close enough', () => {
    expect(closeEnough(500000, 497000)).toBe(true);
    expect(closeEnough(500000, 430000)).toBe(false);
  });
});
