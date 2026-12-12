import { describe, expect, it } from 'vitest';
import { heatLevel, missionLook } from './game';
import { tierLook } from './live';
import { weekStart } from './dates';
import { DEFAULT_SETTINGS, type Account, type BudgetData, type Checkin, type Mission, type Transaction } from './types';

const DAY = '2026-12-11';

function acct(id: string, name: string, role: Account['role'], sort: number): Account {
  return { id, name, role, toleranceCents: 500, sort, plaidAccountId: `p_${id}`, plaidItemId: 'item' };
}
function bal(accountId: string, date: string, cents: number): Checkin {
  return { id: `c_${accountId}_${date}`, accountId, date, bankCents: cents, createdAt: `${date}T08:00:00Z`, auto: true } as Checkin;
}
function tx(id: string, accountId: string, date: string, amountCents: number, category = 'Eating out'): Transaction {
  return { id, accountId, date, amountCents, description: id, category, kind: amountCents < 0 ? 'expense' : 'income', source: 'plaid', pending: false, estimated: false } as Transaction;
}
function data(): BudgetData {
  return {
    accounts: [acct('main', 'Main checking', 'main', 0), acct('living', 'Living', 'living', 1), acct('fun', 'Fun', 'fun', 2), acct('sav', 'Savings', 'savings', 3)],
    plans: [], bills: [], transactions: [],
    checkins: [bal('main', DAY, 40571), bal('living', DAY, 42000), bal('fun', DAY, 3012), bal('sav', DAY, 1400255)],
    goals: [], closes: [], settings: { ...DEFAULT_SETTINGS },
  };
}

describe('StashMe tiers', () => {
  it('climbs the preset ladder on savings', () => {
    const d = data();
    d.settings = { ...d.settings, tiers: { set: 'ramen', list: [], accounts: [] } } as BudgetData['settings'];
    const t = tierLook(d, DAY)!;
    expect(t.cents).toBe(1400255);
    expect(t.list[t.reached].name).toBe('Shrimp Cocktail Tier');
    expect(t.next?.name).toBe('Boat Shoes');
    expect(t.share).toBeGreaterThan(0);
    expect(t.share).toBeLessThan(1);
  });

  it('adds up the accounts you choose', () => {
    const d = data();
    d.settings = { ...d.settings, tiers: { set: 'ramen', list: [], accounts: ['living', 'fun'] } } as BudgetData['settings'];
    expect(tierLook(d, DAY)!.cents).toBe(45012);
  });
});

describe('StashMe heat', () => {
  it('stays cold with no spending and heats up with a lot', () => {
    const d = data();
    expect(heatLevel(d, DAY)?.stars ?? 0).toBe(0);
    d.transactions = [tx('t1', 'living', DAY, -60000), tx('t2', 'fun', DAY, -20000)];
    expect(heatLevel(d, DAY)!.stars).toBeGreaterThan(0);
  });
});

describe('StashMe missions', () => {
  const cap: Mission = { id: 'm1', kind: 'cap', category: 'Eating out', capCents: 5000, endDow: 7, on: true };
  it('is on until the cap is blown', () => {
    const d = data();
    const start = weekStart(DAY);
    d.transactions = [tx('e1', 'fun', start, -2000)];
    expect(missionLook(d, cap, DAY).state).toBe('on');
    d.transactions.push(tx('e2', 'fun', start, -4000));
    expect(missionLook(d, cap, DAY).state).toBe('busted');
  });

  it('marks a stash goal done once enough lands in savings', () => {
    const d = data();
    const m: Mission = { id: 'm2', kind: 'save', goalCents: 10000, endDow: 7, on: true };
    expect(missionLook(d, m, DAY).state).not.toBe('done');
    d.transactions = [tx('s1', 'sav', weekStart(DAY), 12000, 'Savings')];
    expect(missionLook(d, m, DAY).state).toBe('done');
  });
});
