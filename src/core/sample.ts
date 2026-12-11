// Sample month from the Win the Month brief, so the app can be tried before real data goes in.

import { type Day, addMonths, dayInMonth, monthOf, parts } from './dates';
import { buildCheckin, buildTransfer } from './ops';
import type { Account, Bill, BudgetData, Transaction } from './types';
import { DEFAULT_SETTINGS } from './types';

const T0 = '2000-01-01T00:00:00.000Z';

export function sampleData(todayDay: Day): BudgetData {
  const month = monthOf(todayDay);
  const prev = addMonths(month, -1);
  const lastOfPrev = dayInMonth(prev, 31);
  const accounts: Account[] = [
    { id: 'acc_main', name: 'Main checking', role: 'main', toleranceCents: 500, sort: 0 },
    { id: 'acc_living', name: 'Living', role: 'living', toleranceCents: 500, sort: 1 },
    { id: 'acc_fun', name: 'Fun', role: 'fun', toleranceCents: 500, sort: 2 },
    { id: 'acc_savings', name: 'Savings', role: 'savings', toleranceCents: 1000, sort: 3 },
  ];
  const bills: Bill[] = [
    ['Mortgage', 185000, false, 1], ['Home insurance', 9600, false, 1], ['Student loan', 31000, false, 5],
    ['Car payment', 22000, false, 8], ['Credit card autopay', 31400, false, 12], ['Electric', 14200, true, 15],
    ['Internet', 7000, false, 18], ['Car insurance', 16800, false, 20], ['Phone', 8500, false, 22],
    ['Water', 6400, true, 26], ['Gym and subscriptions', 8100, false, 28],
  ].map(([name, amt, est, day], i) => ({
    id: `bill_${i}`, name: name as string, amountCents: amt as number, isEstimate: est as boolean,
    dueDay: day as number, frequency: 'monthly' as const, accountId: 'acc_main', active: true,
  }));

  const data: BudgetData = {
    accounts,
    plans: [{ month: addMonths(month, -3), incomeCents: 580000, livingCents: 80000, funCents: 50000, savingsCents: 110000, bufferCents: 20000 }],
    bills,
    transactions: [],
    checkins: [],
    goals: [{ id: 'goal_ef', name: 'Emergency fund', targetCents: 1200000, accountId: 'acc_savings', startingCents: 0 }],
    closes: [],
    settings: { ...DEFAULT_SETTINGS },
  };

  const todayD = parts(todayDay).d;
  const on = (m: string, d: number) => dayInMonth(m, m === month ? Math.min(d, todayD) : d);
  let seq = 0;
  const tx = (accountId: string, date: Day, cents: number, description: string, category: string, extra: Partial<Transaction> = {}): Transaction => ({
    id: `tx_s${++seq}`, accountId, date, amountCents: cents, description, category,
    kind: cents > 0 && category === 'Income' ? 'income' : 'expense', source: 'manual', pending: false, estimated: false,
    createdAt: `2000-01-01T00:00:${String(seq % 60).padStart(2, '0')}.000Z`, ...extra,
  });

  // Three earlier months of everyday spending, for insights.
  for (let i = 3; i >= 1; i--) {
    const m = addMonths(month, -i);
    for (const [d, amt, desc, cat] of [
      [3, 8200, 'Taqueria', 'Eating out'], [9, 7600, 'Pizza night', 'Eating out'], [16, 8400, 'Thai place', 'Eating out'], [24, 7800, 'Burgers', 'Eating out'],
      [2, 9500, 'Grocery run', 'Groceries'], [10, 10200, 'Grocery run', 'Groceries'], [18, 9800, 'Grocery run', 'Groceries'], [26, 8900, 'Grocery run', 'Groceries'],
    ] as const) data.transactions.push(tx('acc_living', on(m, d), -amt, desc, cat));
    for (const [d, amt, desc, cat] of [[6, 6000, 'Game', 'Games'], [14, 2200, 'Paperback', 'Books'], [21, 4500, 'Paints', 'Hobbies']] as const) {
      data.transactions.push(tx('acc_fun', on(m, d), -amt, desc, cat));
    }
  }

  // Opening point: main checking kept its $200 buffer last month.
  const open = buildCheckin(data, 'acc_main', 20000, lastOfPrev, T0);
  open.checkin.diffCents = 0;
  data.checkins.push(open.checkin);
  data.checkins.push(buildCheckin(data, 'acc_savings', 840000, on(month, 1), T0).checkin);
  // Living and Fun were swept to zero at last month's close-out, as the guide suggests.
  data.checkins.push(buildCheckin(data, 'acc_living', 0, lastOfPrev, T0).checkin);
  data.checkins.push(buildCheckin(data, 'acc_fun', 0, lastOfPrev, T0).checkin);
  for (const c of data.checkins) { c.diffCents = 0; c.expectedCents = c.bankCents; c.status = 'within'; }

  // This month so far.
  const d1 = on(month, 1);
  data.transactions.push(tx('acc_main', d1, 580000, 'Paycheck', 'Income', { kind: 'income' }));
  data.transactions.push(...buildTransfer('acc_main', 'acc_living', 80000, d1, 'Living allowance', T0));
  data.transactions.push(...buildTransfer('acc_main', 'acc_fun', 50000, d1, 'Fun allowance', T0));
  for (const b of bills.filter((b) => b.dueDay <= 8)) {
    data.transactions.push(tx('acc_main', on(month, b.dueDay), -b.amountCents, b.name, 'Bills', { billId: b.id }));
  }
  const living: [number, number, string, string][] = [
    [2, 4200, 'Grocery run', 'Groceries'], [3, 1800, 'Coffee and bagel', 'Eating out'], [4, 900, 'Dish soap and sponges', 'Household'],
    [5, 6100, 'Grocery run', 'Groceries'], [6, 1200, 'Lunch out', 'Eating out'], [8, 5400, 'Grocery run', 'Groceries'],
    [9, 2300, 'Takeout', 'Eating out'], [10, 3100, 'Shampoo and toothpaste', 'Personal care'], [11, 3600, 'Dinner out', 'Eating out'],
  ];
  for (const [d, amt, desc, cat] of living) data.transactions.push(tx('acc_living', on(month, d), -amt, desc, cat));
  for (const [d, amt, desc, cat] of [[3, 6000, 'New game', 'Games'], [6, 1500, 'Used paperback', 'Books'], [7, 4200, 'Miniatures paint', 'Hobbies'], [10, 5800, 'Concert tickets', 'Entertainment']] as const) {
    data.transactions.push(tx('acc_fun', on(month, d), -amt, desc, cat));
  }

  // Dec 9 style check-in: the bank is $2.64 under what the app expected. Close enough.
  if (todayD >= 9) {
    const r = buildCheckin(data, 'acc_main', 222136, on(month, 9), '2000-01-02T00:00:00.000Z');
    data.checkins.push(r.checkin);
    if (r.adjustment) data.transactions.push(r.adjustment);
  }
  return data;
}
