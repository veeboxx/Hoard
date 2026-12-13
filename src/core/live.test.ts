import { describe, expect, it } from 'vitest';
import { fourAccounts, affordLive, billsLeft, refillFor, monthlyCost, collides, daysToGo, defaultLayout, guessKind, healthLine, layoutFor, monthsText, savingsHealth, settle, tileSpecs, todaysRoom } from './live';
import { DEFAULT_SETTINGS, type Account, type BudgetData, type Checkin } from './types';

const DAY = '2026-12-11';

function acct(id: string, name: string, role: Account['role'], sort: number, linked = true): Account {
  return { id, name, role, toleranceCents: 500, sort, plaidAccountId: linked ? `p_${id}` : null, plaidItemId: linked ? 'item' : null };
}
function bal(accountId: string, date: string, cents: number): Checkin {
  return { id: `c_${accountId}_${date}`, accountId, date, bankCents: cents, createdAt: `${date}T08:00:00Z`, auto: true } as Checkin;
}
function data(): BudgetData {
  return {
    accounts: [acct('main', 'Main checking', 'main', 0), acct('living', 'Living', 'living', 1), acct('fun', 'Fun', 'fun', 2), acct('sav', 'Savings', 'savings', 3)],
    plans: [{ month: '2026-01', incomeCents: 500000, livingCents: 80000, funCents: 50000, savingsCents: 0, bufferCents: 0 }],
    bills: [
      { id: 'b1', name: 'Mortgage', amountCents: 185000, isEstimate: false, dueDay: 1, frequency: 'monthly', accountId: 'main', active: true },
      { id: 'b2', name: 'Electric', amountCents: 14200, isEstimate: true, dueDay: 15, frequency: 'monthly', accountId: 'main', active: true },
      { id: 'b3', name: 'Internet', amountCents: 7000, isEstimate: false, dueDay: 18, frequency: 'monthly', accountId: 'main', active: true },
    ],
    transactions: [],
    checkins: [bal('main', DAY, 40571), bal('living', DAY, 42000), bal('fun', DAY, 3012), bal('sav', '2026-11-30', 1350000), bal('sav', DAY, 1400255)],
    goals: [], closes: [], settings: { ...DEFAULT_SETTINGS },
  };
}

describe('Clack dashboard math', () => {
  it('guesses what an account is for', () => {
    expect(guessKind('Ally High Yield Savings')).toBe('savings');
    expect(guessKind('Fun money')).toBe('spending');
    expect(guessKind('Everyday checking', 'main')).toBe('spending');
    expect(guessKind('Main checking')).toBe('bills');
    expect(guessKind('Roth IRA')).toBe('show');
  });

  it('spreads the spending balances over the days left, today included', () => {
    expect(daysToGo(DAY)).toBe(21);
    const r = todaysRoom(data(), DAY)!;
    expect(r.totalCents).toBe(45012);
    expect(r.perDayCents).toBe(Math.floor(45012 / 21));
  });

  it('only uses the accounts you have', () => {
    const d = data();
    d.accounts = d.accounts.filter((a) => a.id !== 'fun');
    expect(todaysRoom(d, DAY)!.counted.map((l) => l.account.id)).toEqual(['living']);
    const ids = tileSpecs(d, DAY).map((t) => t.i);
    expect(ids).not.toContain('acct:fun');
    d.accounts = d.accounts.filter((a) => a.id !== 'living');
    expect(todaysRoom(d, DAY)).toBeNull();
    expect(tileSpecs(d, DAY).map((t) => t.i)).not.toContain('room');
  });

  it('leaves an unlinked account out of the room and says so', () => {
    const d = data();
    d.accounts[1] = { ...d.accounts[1], plaidAccountId: null };
    d.checkins = d.checkins.filter((c) => c.accountId !== 'living');
    const r = todaysRoom(d, DAY)!;
    expect(r.missing.map((l) => l.account.id)).toEqual(['living']);
    expect(r.totalCents).toBe(3012);
  });

  it('counts only bills still to come and takes matched payments as paid', () => {
    const d = data();
    let b = billsLeft(d, DAY)!;
    expect(b.due.map((x) => x.bill.id)).toEqual(['b2', 'b3']);
    expect(b.cushionCents).toBe(40571 - 21200);
    d.transactions.push({ id: 't1', accountId: 'main', date: '2026-12-10', amountCents: -7000, description: 'COMCAST INTERNET', category: 'Bills', kind: 'expense', source: 'plaid', pending: false, estimated: false, createdAt: '2026-12-10T09:00:00Z' } as BudgetData['transactions'][number]);
    d.settings = { ...d.settings, billsPaid: { b2: '2026-12' } };
    b = billsLeft(d, DAY)!;
    expect(b.due).toEqual([]);
    expect(b.cushionCents).toBe(40571);
  });

  it('shows savings growth and months covered', () => {
    const s = savingsHealth(data(), DAY)!;
    expect(s.growthCents).toBe(1400255 - 1350000);
    // No amounts to set: with no spending history yet, a month costs just the bills.
    expect(s.costCents).toBe(185000 + 14200 + 7000);
    expect(s.months).toBeCloseTo(1400255 / 206200, 3);
  });

  it('answers can I afford it from live balances', () => {
    const no = affordLive(data(), DAY, 9900, 'fun');
    expect(no.ok).toBe(false);
    expect(no.answer).toContain('$69 short');
    expect(no.tradeoffs.some((t) => t.includes('Living'))).toBe(true);
    expect(affordLive(data(), DAY, 2000, 'living').ok).toBe(true);
  });

  it('writes one line on how things stand', () => {
    expect(healthLine(data(), DAY)).toMatch(/^Bills are covered, you have \$21\.43 a day to spend, and savings covers about 7 months\.$/);
  });

  it('keeps the savings months believable', () => {
    expect(monthsText(0.5)).toBe('2 weeks');
    expect(monthsText(2.3)).toBe('2.5 months');
    expect(monthsText(9.4)).toBe('9 months');
    expect(monthsText(2456.5)).toBe('204 years');
    // No bills and no spending seen: the cost guess is near zero, so no months at all.
    const d = data(); d.bills = [];
    expect(savingsHealth(d, DAY)!.months).toBeNull();
    expect(healthLine(d, DAY)).not.toContain('savings covers');
  });
});

describe('tile grid', () => {
  it('lays out the default tiles without overlaps', () => {
    const l = defaultLayout(tileSpecs(data(), DAY));
    for (const a of l) for (const b of l) expect(collides(a, b)).toBe(false);
    expect(l.find((t) => t.i === 'four')).toMatchObject({ x: 0, y: 0, w: 12 });
    expect(l.find((t) => t.i === 'room')).toMatchObject({ x: 0, y: 4 });
  });

  it('moves others out of the way of the tile you hold', () => {
    const l = settle([{ i: 'a', x: 0, y: 0, w: 4, h: 2 }, { i: 'b', x: 0, y: 2, w: 4, h: 2 }, { i: 'c', x: 0, y: 0, w: 4, h: 2 }], 'c');
    for (const a of l) for (const b of l) expect(collides(a, b)).toBe(false);
    expect(l.find((t) => t.i === 'c')!.y).toBe(0);
  });

  it('keeps your layout and finds room for new tiles', () => {
    const specs = tileSpecs(data(), DAY);
    const saved = [{ i: 'sync', x: 0, y: 0, w: 12, h: 2 }, { i: 'gone', x: 0, y: 2, w: 3, h: 3 }];
    const l = layoutFor(specs, saved);
    // The four-account tile is new here, so it takes the top row and the rest slide down.
    expect(l.find((t) => t.i === 'four')).toMatchObject({ x: 0, y: 0, w: 12 });
    expect(l.find((t) => t.i === 'sync')).toMatchObject({ x: 0, y: 4, w: 12 });
    expect(l.some((t) => t.i === 'gone')).toBe(false);
    expect(l.length).toBe(specs.length);
  });
});

describe('balance over time', () => {
  it('rebuilds days before the first balance from transactions, marked estimated', async () => {
    const { balanceSeries, seriesTotal } = await import('./live');
    const d = data();
    const id = 'main';
    const tx = (accountId: string, date: string, amountCents: number, description: string) =>
      ({ id: `t${date}`, accountId, date, amountCents, description, category: 'x', kind: 'expense', source: 'plaid', pending: false, estimated: false, createdAt: `${date}T09:00:00Z` }) as BudgetData['transactions'][number];
    d.checkins = [{ id: 'c1', accountId: id, date: '2026-12-10', bankCents: 50000, expectedCents: 50000, diffCents: 0, status: 'within', auto: true, createdAt: '2026-12-10T08:00:00Z' }];
    d.transactions = [
      tx(id, '2026-12-05', -2000, 'Coffee'),
      tx(id, '2026-12-08', -3000, 'Groceries'),
      tx(id, '2026-12-11', -1000, 'Snack'),
    ];
    const s = balanceSeries(d, id, '2026-12-12', 10);
    expect(s[0].day).toBe('2026-12-04');
    expect(s.find((p) => p.day === '2026-12-04')).toMatchObject({ cents: 55000, estimated: true });
    expect(s.find((p) => p.day === '2026-12-07')).toMatchObject({ cents: 53000, estimated: true });
    expect(s.find((p) => p.day === '2026-12-10')).toMatchObject({ cents: 50000, estimated: false });
    expect(s[s.length - 1]).toMatchObject({ day: '2026-12-12', cents: 49000, estimated: false });
    expect(seriesTotal(d, [id, id], '2026-12-12', 3).map((p) => p.cents)).toEqual([100000, 98000, 98000]);
  });

  it('learns refills from deposits and uses the balance as the budget', () => {
    const d = data();
    const tx = (id: string, date: string, amountCents: number, kind: 'income' | 'expense' | 'transfer' = 'expense') =>
      ({ id, accountId: 'living', date, amountCents, kind, description: id, stashId: null, billId: null }) as unknown as BudgetData['transactions'][number];
    d.transactions = [
      tx('in1', '2026-11-13', 60000, 'transfer'), tx('g1', '2026-11-20', -9000),
      tx('in2', '2026-11-27', 60000, 'transfer'), tx('g2', '2026-12-03', -12000), tx('g3', '2026-12-09', -6000),
    ];
    d.checkins = d.checkins.filter((c) => c.accountId !== 'living');
    d.checkins.push(bal('living', '2026-12-01', 51000));
    const r = refillFor(d, 'living', DAY);
    expect(r).toMatchObject({ last: '2026-11-27', next: '2026-12-25', days: 14, learned: true, lastCents: 60000 });
    // Balance right after the refill, rebuilt back from the Dec 1 balance.
    expect(r.startCents).toBe(51000);
    const room = todaysRoom(d, DAY)!;
    const living = room.counted.find((l) => l.account.id === 'living')!;
    expect(living.cents).toBe(51000 - 12000 - 6000);
    // Fun has no deposits, so it falls back to month end.
    expect(room.next).toBe('2026-12-25');
    expect(room.perDayCents).toBe(Math.floor(33000 / 14) + Math.floor(3012 / 21));
    expect(monthlyCost(d, DAY)).toBeGreaterThan(206200);
    const wait = affordLive(d, DAY, 40000, 'living');
    expect(wait.tradeoffs[0]).toContain('Dec 25');
  });

  it('fills the four places and lets more accounts have their own tiles', () => {
    const d = data();
    d.accounts.push(acct('trip', 'Japan trip', 'savings', 4));
    d.checkins.push(bal('trip', DAY, 90000));
    const f = fourAccounts(d);
    expect([f.main?.id, f.living?.id, f.fun?.id, f.savings?.id]).toEqual(['main', 'living', 'fun', 'sav']);
    const ids = tileSpecs(d, DAY).map((t) => t.i);
    expect(ids[0]).toBe('four');
    expect(ids).toContain('acct:trip');
    expect(ids).not.toContain('acct:living');
    d.settings = { ...d.settings, four: { fun: null }, fourTile: false };
    expect(fourAccounts(d).fun).toBeNull();
    expect(tileSpecs(d, DAY).map((t) => t.i)).toContain('acct:living');
  });

  it('checks a bills account against the bills still due', () => {
    const ok = affordLive(data(), DAY, 1000, 'main');
    expect(ok.ok).toBe(true);
    expect(ok.answer).toContain('bills due');
    const no = affordLive(data(), DAY, 30000, 'main');
    expect(no.ok).toBe(false);
    expect(no.answer).toContain('bills are still due');
  });
});
