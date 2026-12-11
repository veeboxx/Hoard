import { describe, expect, it } from 'vitest';
import { findDate, findReceiptMatch, parseReceipt, planReceipt, receiptTransaction, spreadTotal } from './receipt';
import { spendLines, spentIn } from './budget';
import { sampleData } from './sample';
import { sum } from './money';

const DAY = '2026-12-11';

describe('receipt parsing', () => {
  it('reads a Siri dictation of a Target run', () => {
    const r = parseReceipt('Target yesterday, groceries 42 dollars and 18 cents, Zelda 59.99, paper towels 8.49, tax 8.40, total 119.06', DAY);
    expect(r.merchant).toBe('Target');
    expect(r.date).toBe('2026-12-10');
    expect(r.items.map((i) => [i.name, i.cents, i.role, i.category])).toEqual([
      ['groceries', 4218, 'living', 'Groceries'],
      ['Zelda', 5999, 'fun', 'Games'],
      ['paper towels', 849, 'living', 'Household'],
    ]);
    expect(r.taxCents).toBe(840);
    expect(r.totalCents).toBe(11906);
    expect(r.warnings).toEqual([]);
  });

  it('reads a Markdown note with frontmatter, hashtags and a discount', () => {
    const r = parseReceipt(`---
store: Target
date: 2026-12-09
---
- Bananas $1.29
- Dice set $14.99 #fun
- Shampoo $6.49
- Circle discount -$2.00
Tax: $1.85
Total: $22.62`, DAY);
    expect(r.merchant).toBe('Target');
    expect(r.date).toBe('2026-12-09');
    expect(r.items.find((i) => i.name === 'Dice set')).toMatchObject({ role: 'fun', told: true, category: 'Games' });
    expect(r.items.find((i) => i.name === 'Shampoo')?.category).toBe('Personal care');
    expect(r.items.find((i) => i.name.startsWith('Circle'))?.cents).toBe(-200);
    expect(r.subtotalCents).toBe(2077);
    expect(r.totalCents).toBe(2262);
    expect(r.warnings).toEqual([]);
  });

  it('a heading names the store, and "for fun" sends a book to Fun', () => {
    const r = parseReceipt('# Fred Meyer, Dec 8\n- milk 3.99\n- a novel 17.00 for fun\n- total 21.99', DAY);
    expect(r.merchant).toBe('Fred Meyer');
    expect(r.date).toBe('2026-12-08');
    expect(r.items.map((i) => i.role)).toEqual(['living', 'fun']);
  });

  it('splits a spoken list on "and" without breaking "mac and cheese"', () => {
    const r = parseReceipt('Safeway mac and cheese $3.49 and a board game $24.99', DAY);
    expect(r.merchant).toBe('Safeway');
    expect(r.items.map((i) => [i.name, i.role])).toEqual([['mac and cheese', 'living'], ['a board game', 'fun']]);
  });

  it('treats a small unexplained gap as tax when no tax line was given', () => {
    const r = parseReceipt('Safeway, eggs 5.00, cheese 5.00, total 10.80', DAY);
    expect(r.taxCents).toBe(80);
    expect(r.warnings).toEqual([]);
  });

  it('warns when the total does not match, and still uses the total', () => {
    const r = parseReceipt('Target, milk 4.00, game 60.00, tax 5.00, total 90.00', DAY);
    expect(r.totalCents).toBe(9000);
    expect(r.warnings[0]).toContain('$69.00');
  });

  it('finds dates written different ways', () => {
    expect(findDate('on 12/3', DAY)).toBe('2026-12-03');
    expect(findDate('Dec 25', DAY)).toBe('2025-12-25'); // no year and in the future: last year's
    expect(findDate('nothing here', DAY)).toBe(null);
  });
});

describe('receipt splits', () => {
  it('spreads tax to the cent so the lines add up to the charge', () => {
    const r = parseReceipt('Target, groceries 42.18, Zelda 59.99, paper towels 8.49, tax 8.40, total 119.06', DAY);
    const lines = spreadTotal(r);
    expect(sum(lines.map((l) => l.withTaxCents))).toBe(11906);
    expect(lines.find((l) => l.name === 'Zelda')!.withTaxCents).toBe(5999 + 455);
    const plan = planReceipt(r);
    expect(plan.splits.map((s) => [s.role, s.category])).toEqual([['fun', 'Games'], ['living', 'Groceries'], ['living', 'Household']]);
    expect(sum(plan.splits.map((s) => s.amountCents))).toBe(-11906);
  });

  it('splits the matching bank charge instead of adding a second one', () => {
    const data = sampleData(DAY);
    data.transactions.push({ id: 'bank', accountId: 'acc_living', date: '2026-12-10', amountCents: -11906, description: 'TARGET 00012', category: 'Household', kind: 'expense', source: 'plaid', plaidTxnId: 'p1', pending: false, estimated: false, toSort: true, createdAt: '2026-12-10T20:00:00.000Z' });
    const r = parseReceipt('Target yesterday, groceries 42.18, Zelda 59.99, paper towels 8.49, tax 8.40, total 119.06', DAY);
    const match = findReceiptMatch(data, r, DAY);
    expect(match?.id).toBe('bank');
    const funBefore = spentIn(data, 'acc_fun', '2026-12');
    const t = receiptTransaction(data, r, planReceipt(r), { match, accountId: 'acc_living', todayDay: DAY, id: 'x', createdAt: 'now' });
    expect(t.id).toBe('bank');
    expect(t.plaidTxnId).toBe('p1');
    expect(t.toSort).toBe(false);
    expect(sum(spendLines(t).map((l) => l.amountCents))).toBe(-11906);
    const next = { ...data, transactions: data.transactions.map((x) => (x.id === 'bank' ? t : x)) };
    expect(spentIn(next, 'acc_fun', '2026-12') - funBefore).toBe(6454);
    expect(t.note).toContain('Zelda $59.99');
  });

  it('without a bank charge, makes one receipt entry that bank sync can link later', () => {
    const data = sampleData(DAY);
    const r = parseReceipt('Powells, a novel 17.00 for fun, total 18.70', DAY);
    expect(findReceiptMatch(data, r, DAY)).toBeUndefined();
    const t = receiptTransaction(data, r, planReceipt(r), { accountId: 'acc_living', todayDay: DAY, id: 'new', createdAt: 'now' });
    expect(t).toMatchObject({ id: 'new', source: 'receipt', amountCents: -1870, date: DAY, potAccountId: 'acc_fun', category: 'Books', splits: null });
  });
});

describe('receipt lines that look like totals or discounts', () => {
  it('keeps an item whose name starts with card, and a quantity after a list bullet', () => {
    const r = parseReceipt('- Card game 12.99\n- 2 bananas 1.50\n- bread 3.00\n- Coupon -$1.00\n- Total 16.49', DAY);
    expect(r.items.map((i) => [i.name, i.cents])).toEqual([['Card game', 1299], ['2 bananas', 150], ['bread', 300], ['Coupon', -100]]);
    expect(r.totalCents).toBe(1649);
  });
});

