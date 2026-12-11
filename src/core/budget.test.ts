import { describe, expect, it } from 'vitest';
import { accountBalance, adjustmentStats, billsForMonth, canIAfford, freshRows, importHash, insights, isDuplicate, monthSummary, planFor, previewCheckin, unsettledMoves } from './budget';
import { buildCheckin, buildSettle } from './ops';
import { sampleData } from './sample';
import { fmt, fmtExact, toCents } from './money';
import { addMonths, daysInMonth } from './dates';
import type { BudgetData, Transaction } from './types';

const DAY = '2026-12-11';

describe('money', () => {
  it('parses dollar strings to exact cents', () => {
    expect(toCents('$1,234.56')).toBe(123456);
    expect(toCents('70')).toBe(7000);
    expect(toCents('-2.64')).toBe(-264);
    expect(toCents('(12.50)')).toBe(-1250);
    expect(toCents('0.1')).toBe(10);
    expect(toCents('19.999')).toBe(2000);
    expect(toCents('abc')).toBeNull();
    expect(toCents('')).toBeNull();
  });
  it('adds cents without float drift', () => {
    let t = 0;
    for (let i = 0; i < 1000; i++) t += toCents('0.10')!;
    expect(t).toBe(10000);
  });
  it('formats whole dollars and exact cents', () => {
    expect(fmt(51400)).toBe('$514');
    expect(fmt(-264)).toBe('-$3');
    expect(fmtExact(-264)).toBe('-$2.64');
  });
});

describe('the brief\'s December 11 example', () => {
  const data = sampleData(DAY);
  const s = monthSummary(data, DAY);
  it('shows Living and Fun like the brief', () => {
    expect(s.clock.daysLeft).toBe(20);
    expect(s.living.spentCents).toBe(28600);
    expect(s.living.availableCents).toBe(51400);
    expect(s.living.perDayCents).toBe(2570);
    expect(s.fun.availableCents).toBe(32500);
    expect(s.fun.perDayCents).toBe(1625);
  });
  it('treats the $2.64 check-in difference as close enough', () => {
    const c = data.checkins.find((c) => c.date === '2026-12-09')!;
    expect(c.diffCents).toBe(-264);
    expect(c.status).toBe('within');
    expect(accountBalance(data, 'acc_main', DAY).cents).toBe(222136);
  });
  it('projects the savings move and stays on track', () => {
    expect(s.billsDueCents).toBe(92400);
    expect(s.main.projectedEndCents).toBe(129736);
    expect(s.main.sweepCents).toBe(109736);
    expect(s.main.onTrack).toBe(true);
    expect(s.headline).toBe("You're on track to win December.");
    expect(s.goals[0].afterSweepCents).toBe(949736);
  });
  it('says yes to a $70 game from Fun', () => {
    const a = canIAfford(data, DAY, 7000, 'fun');
    expect(a.ok).toBe(true);
    expect(a.afterCents).toBe(25500);
    expect(a.perDayAfterCents).toBe(1275);
    expect(a.answer).toContain('$12.75 a day');
  });
  it('shows trade-offs instead of false reassurance', () => {
    const a = canIAfford(data, DAY, 40000, 'fun');
    expect(a.ok).toBe(false);
    expect(a.tradeoffs.join(' ')).toContain('January 1');
    expect(a.tradeoffs.some((t) => t.includes('from Living'))).toBe(true);
    expect(a.tradeoffs.some((t) => t.includes('savings move'))).toBe(true);
  });
  it('finds the eating out opportunity', () => {
    const ins = insights(data, DAY);
    const eo = ins.find((i) => i.id === 'cut-Eating out')!;
    expect(eo.title).toBe('Eating out averages $320 a month');
    expect(eo.monthlyCents).toBe(8000);
    expect(eo.yearlyCents).toBe(96000);
  });
});

describe('check-ins', () => {
  it('flags differences beyond tolerance without blocking', () => {
    const data = sampleData(DAY);
    const r = buildCheckin(data, 'acc_main', 200000, DAY);
    expect(r.checkin.status).toBe('review');
    expect(r.adjustment?.kind).toBe('adjustment');
    expect(r.adjustment?.amountCents).toBe(-22136);
  });
  it('makes the bank balance the new starting point, and undo restores the old one', () => {
    const data = sampleData(DAY);
    const r = buildCheckin(data, 'acc_main', 222000, DAY);
    data.checkins.push(r.checkin);
    data.transactions.push(r.adjustment!);
    expect(accountBalance(data, 'acc_main', DAY).cents).toBe(222000);
    data.checkins = data.checkins.filter((c) => c.id !== r.checkin.id);
    data.transactions = data.transactions.filter((t) => t.checkinId !== r.checkin.id);
    expect(accountBalance(data, 'acc_main', DAY).cents).toBe(222136);
  });
  it('counts entries added after a same-day check-in', () => {
    const data = sampleData(DAY);
    const r = buildCheckin(data, 'acc_main', 222136, DAY, '2026-12-11T10:00:00.000Z');
    data.checkins.push(r.checkin);
    data.transactions.push({ id: 'x', accountId: 'acc_main', date: DAY, amountCents: -1000, description: 'Fee', category: 'Bills', kind: 'expense', source: 'manual', pending: false, estimated: false, createdAt: '2026-12-11T11:00:00.000Z' });
    expect(accountBalance(data, 'acc_main', DAY).cents).toBe(221136);
  });
  it('notices repeated small differences in the same direction', () => {
    const data = sampleData(DAY);
    for (const [d, bank] of [['2026-12-09', 222136], ['2026-12-10', 221800], ['2026-12-11', 221500]] as const) {
      const r = buildCheckin(data, 'acc_main', bank, d, `2026-12-${d.slice(8)}T23:00:00.000Z`);
      data.checkins.push(r.checkin);
      if (r.adjustment) data.transactions.push(r.adjustment);
    }
    expect(adjustmentStats(data, 'acc_main', DAY).repeated).toBe(true);
  });
  it('a first check-in with no history has no difference', () => {
    const data: BudgetData = { ...sampleData(DAY), checkins: [], transactions: [] };
    expect(previewCheckin(data, 'acc_fun', 12345, DAY).diffCents).toBe(0);
  });
});

describe('month boundaries and missing data', () => {
  it('February has the right number of days and a plan carries forward', () => {
    expect(daysInMonth('2028-02')).toBe(29);
    expect(daysInMonth('2027-02')).toBe(28);
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    const data = sampleData(DAY);
    expect(planFor(data, '2027-03').funCents).toBe(50000);
  });
  it('a bill due on the 31st lands on the last day of short months', () => {
    const data = sampleData(DAY);
    data.bills.push({ id: 'b31', name: 'Late bill', amountCents: 100, isEstimate: false, dueDay: 31, frequency: 'monthly', accountId: 'acc_main', active: true });
    const feb = billsForMonth(data, '2027-02', '2027-02-01').find((b) => b.bill.id === 'b31')!;
    expect(feb.due).toBe('2027-02-28');
  });
  it('a new month with no entries yet still shows the plan and expected paycheck', () => {
    const data = sampleData(DAY);
    const s = monthSummary(data, '2027-01-02');
    expect(s.living.availableCents).toBe(80000);
    expect(s.main.lines.some((l) => l.label.startsWith('Paycheck'))).toBe(true);
    expect(s.main.lines.some((l) => l.label.includes('not moved yet'))).toBe(true);
  });
  it('after two weeks without tracking, the answer warns it is an estimate', () => {
    const data = sampleData(DAY);
    const a = canIAfford(data, '2026-12-24', 7000, 'fun');
    expect(a.caution).toContain('15 days ago');
  });
  it('counts pending payments as spoken for', () => {
    const data = sampleData(DAY);
    data.transactions.push({ id: 'p', accountId: 'acc_fun', date: DAY, amountCents: -2000, description: 'Preorder', category: 'Games', kind: 'expense', source: 'plaid', pending: true, estimated: false, createdAt: '2026-12-11T12:00:00.000Z' });
    expect(monthSummary(data, DAY).fun.availableCents).toBe(30500);
  });
  it('an empty app asks for setup instead of guessing', () => {
    const data: BudgetData = { accounts: [], plans: [], bills: [], transactions: [], checkins: [], goals: [], closes: [], settings: sampleData(DAY).settings };
    expect(monthSummary(data, DAY).headline).toBe('Set up your four accounts to start.');
  });
});

describe('imports', () => {
  it('detects duplicate imports by fingerprint and by Plaid id', () => {
    const data = sampleData(DAY);
    const t = data.transactions.find((t) => t.description === 'Dinner out')!;
    expect(isDuplicate(data, { ...t, description: 'DINNER  OUT' })).toBe(true);
    expect(isDuplicate(data, { ...t, amountCents: t.amountCents - 1 })).toBe(false);
    const p: Transaction = { ...t, id: 'n', plaidTxnId: 'abc' };
    data.transactions.push(p);
    expect(isDuplicate(data, { accountId: 'acc_fun', date: '2026-01-01', amountCents: 1, description: 'x', plaidTxnId: 'abc' })).toBe(true);
    expect(importHash('a', DAY, 1, 'Hello, World!')).toBe('a|2026-12-11|1|hello world');
  });

  it('keeps two real same-day purchases in one file, and adds nothing when the file comes in again', () => {
    const data = sampleData(DAY);
    const row = { accountId: 'acc_living', date: '2026-12-03', amountCents: -450, description: 'STARBUCKS #123', plaidTxnId: null };
    const first = freshRows(data, [row, { ...row }]);
    expect(first).toEqual({ fresh: [row, row], skipped: 0 });
    data.transactions.push(...first.fresh.map((r, i) => ({ ...r, id: 'sb' + i, category: 'Eating out', kind: 'expense' as const, source: 'csv' as const, pending: false, estimated: false, importHash: importHash(r.accountId, r.date, r.amountCents, r.description), createdAt: '' })));
    expect(freshRows(data, [row, { ...row }, { ...row }])).toMatchObject({ skipped: 2, fresh: [row] });
  });
});

describe('split receipts and pot moves', () => {
  const target = (data: BudgetData): Transaction => ({
    id: 'tx_target', accountId: 'acc_living', date: DAY, amountCents: -10000, description: 'Target', category: 'Groceries',
    kind: 'expense', source: 'manual', pending: false, estimated: false, createdAt: '2026-12-11T18:00:00.000Z',
    splits: [
      { category: 'Groceries', potAccountId: null, amountCents: -4000 },
      { category: 'Games', potAccountId: 'acc_fun', amountCents: -6000 },
    ],
    ...(data ? {} : {}),
  });

  it('counts each part against its own pot', () => {
    const base = sampleData(DAY);
    const before = monthSummary(base, DAY);
    const data = { ...base, transactions: [...base.transactions, target(base)] };
    const s = monthSummary(data, DAY);
    expect(before.living.availableCents - s.living.availableCents).toBe(4000);
    expect(before.fun.availableCents - s.fun.availableCents).toBe(6000);
  });

  it('keeps checked balances honest until Fun pays Living back', () => {
    const base = sampleData(DAY);
    // Living checked in this morning at its expected balance.
    const ck = buildCheckin(base, 'acc_living', accountBalance(base, 'acc_living', DAY).cents, DAY, '2026-12-11T08:00:00.000Z');
    const withCk = { ...base, checkins: [...base.checkins, ck.checkin] };
    const before = monthSummary(withCk, DAY);
    const data = { ...withCk, transactions: [...withCk.transactions, target(withCk)] };
    const s = monthSummary(data, DAY);
    expect(s.living.basis).toBe('checked');
    expect(before.living.availableCents - s.living.availableCents).toBe(4000);
    expect(unsettledMoves(data)).toHaveLength(1);
    expect(unsettledMoves(data)[0].cents).toBe(6000);
    const [a, b] = buildSettle(data.transactions.at(-1)!, 'acc_fun', 6000, DAY, 'Fun pays Living for the game');
    const after = { ...data, transactions: [...data.transactions, a, b] };
    expect(unsettledMoves(after)).toHaveLength(0);
    expect(monthSummary(after, DAY).living.availableCents).toBe(s.living.availableCents);
  });

  it('a whole charge can move to another pot', () => {
    const base = sampleData(DAY);
    const before = monthSummary(base, DAY);
    const t: Transaction = { ...target(base), splits: null, potAccountId: 'acc_fun', category: 'Games' };
    const s = monthSummary({ ...base, transactions: [...base.transactions, t] }, DAY);
    expect(s.living.availableCents).toBe(before.living.availableCents);
    expect(before.fun.availableCents - s.fun.availableCents).toBe(10000);
  });
});
