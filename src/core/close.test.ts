import { describe, expect, it } from 'vitest';
import { buildClose, closePreview, closeTotal, monthToClose } from './close';
import { accountBalance, monthSummary, potStatus } from './budget';
import { sampleData } from './sample';
import { sum } from './money';
import type { BudgetData } from './types';

const DAY = '2026-12-11';

function closed(data: BudgetData, living: 'rollover' | 'sweep', fun: 'rollover' | 'sweep', month = '2026-12'): BudgetData {
  const p = closePreview(data, month);
  const { close, transfers } = buildClose(p, living, fun, '2026-12-31T20:00:00.000Z');
  return { ...data, transactions: [...data.transactions, ...transfers], closes: [...data.closes, close] };
}

describe('month close-out', () => {
  const data = sampleData(DAY);
  const p = closePreview(data, '2026-12');

  it('reads the brief\'s December numbers', () => {
    expect(p.date).toBe('2026-12-31');
    expect(p.main.sweepCents).toBe(109736); // $1,097 after keeping the $200 buffer
    expect(p.main.bufferCents).toBe(20000);
    expect(p.living.leftoverCents).toBe(51400);
    expect(p.fun.leftoverCents).toBe(32500);
    expect(p.savingsAccountId).toBe('acc_savings');
  });

  it('a $3 gap from the plan is close enough, so no shortfall note', () => {
    expect(p.notes.some((n) => n.includes('short of'))).toBe(false);
    expect(p.notes.some((n) => n.includes('estimate'))).toBe(true);
  });

  it('adds up what moves to savings for each choice', () => {
    expect(closeTotal(p, 'rollover', 'rollover')).toBe(109736);
    expect(closeTotal(p, 'sweep', 'rollover')).toBe(109736 + 51400);
    expect(closeTotal(p, 'sweep', 'sweep')).toBe(109736 + 51400 + 32500); // $1,936
  });

  it('builds balanced transfers dated the last day of the month', () => {
    const { close, transfers } = buildClose(p, 'sweep', 'sweep');
    expect(transfers).toHaveLength(6);
    expect(sum(transfers.map((t) => t.amountCents))).toBe(0);
    expect(transfers.every((t) => t.date === '2026-12-31' && t.kind === 'transfer')).toBe(true);
    const intoSavings = transfers.filter((t) => t.accountId === 'acc_savings');
    expect(sum(intoSavings.map((t) => t.amountCents))).toBe(193636);
    expect(close.transferIds.sort()).toEqual(transfers.map((t) => t.id).sort());
    expect(close.livingAction).toBe('sweep');
  });

  it('rolled-over money carries into January, swept money does not', () => {
    const jan = '2027-01-05';
    const rolled = closed(sampleData(DAY), 'rollover', 'sweep');
    const plain = potStatus(sampleData(DAY), 'living', jan);
    expect(potStatus(rolled, 'living', jan).carryInCents).toBe(51400);
    expect(potStatus(rolled, 'living', jan).availableCents).toBe(plain.availableCents + 51400);
    expect(potStatus(rolled, 'fun', jan).carryInCents).toBe(0);
  });

  it('an overspent pot is never swept, and the shortfall comes off next month', () => {
    const d = sampleData(DAY);
    d.transactions.push({ id: 'big', accountId: 'acc_fun', date: '2026-12-20', amountCents: -40000, description: 'Console', category: 'Games', kind: 'expense', source: 'manual', pending: false, estimated: false, createdAt: '2026-12-20T12:00:00.000Z' });
    const q = closePreview(d, '2026-12');
    expect(q.fun.leftoverCents).toBe(-7500);
    expect(q.notes.some((n) => n.includes('Fun went $75 over'))).toBe(true);
    const { transfers } = buildClose(q, 'rollover', 'sweep');
    expect(transfers.some((t) => t.accountId === 'acc_fun')).toBe(false);
    const after = closed(d, 'rollover', 'sweep');
    expect(potStatus(after, 'fun', '2027-01-05').carryInCents).toBe(-7500);
  });

  it('moves nothing out of Main when it would dip under the buffer', () => {
    const d = sampleData(DAY);
    d.transactions.push({ id: 'car', accountId: 'acc_main', date: '2026-12-20', amountCents: -150000, description: 'Car repair', category: 'Auto', kind: 'expense', source: 'manual', pending: false, estimated: false, createdAt: '2026-12-20T12:00:00.000Z' });
    const q = closePreview(d, '2026-12');
    expect(q.main.sweepCents).toBe(0);
    expect(q.notes[0]).toContain('under its $200 buffer');
    expect(buildClose(q, 'rollover', 'rollover').transfers).toHaveLength(0);
  });

  it('after closing, the savings account holds the move', () => {
    const before = accountBalance(sampleData(DAY), 'acc_savings', '2026-12-31').cents;
    const after = accountBalance(closed(sampleData(DAY), 'sweep', 'sweep'), 'acc_savings', '2026-12-31').cents;
    expect(after - before).toBe(193636);
  });

  it('offers last month in the first half of the month, and this month in its last days', () => {
    const d = sampleData(DAY);
    expect(monthToClose(d, DAY)).toBe('2026-11');
    expect(monthToClose(d, '2026-12-20')).toBe(null);
    expect(monthToClose(d, '2026-12-30')).toBe('2026-12');
    const done = closed(sampleData(DAY), 'rollover', 'rollover');
    expect(monthToClose(done, '2026-12-30')).toBe(null);
    expect(monthToClose({ ...d, accounts: [] }, DAY)).toBe(null);
  });

  it('leaves this month\'s brief numbers alone until a close exists', () => {
    expect(monthSummary(sampleData(DAY), DAY).living.availableCents).toBe(51400);
  });
});

describe('a close made after a check-in in the new month', () => {
  it('still moves the balances until a later check-in shows the money moved', () => {
    const base = sampleData(DAY);
    base.checkins.push({ id: 'cl', accountId: 'acc_living', date: '2027-01-02', bankCents: 30000, expectedCents: 30000, diffCents: 0, status: 'within', createdAt: '2027-01-02T09:00:00.000Z' });
    const p = closePreview(base, '2026-12');
    const { close, transfers } = buildClose(p, 'sweep', 'rollover', '2027-01-05T09:00:00.000Z');
    const data = { ...base, transactions: [...base.transactions, ...transfers], closes: [...base.closes, close] };
    const swept = p.living.leftoverCents;
    expect(swept).toBeGreaterThan(0);
    expect(accountBalance(data, 'acc_living', '2027-01-05').cents).toBe(30000 - swept);
    // After the money moves at the bank, the next check-in already includes it, so it isn't taken off twice.
    data.checkins.push({ id: 'cl2', accountId: 'acc_living', date: '2027-01-06', bankCents: 30000 - swept, expectedCents: 30000 - swept, diffCents: 0, status: 'within', createdAt: '2027-01-06T09:00:00.000Z' });
    expect(accountBalance(data, 'acc_living', '2027-01-06').cents).toBe(30000 - swept);
  });
});
