import { describe, expect, it } from 'vitest';
import { alreadyImported, findManualMatch, parseAmount, parseDay, parsePhoneEntry, phoneKey, phoneTransaction } from './phone';
import { sampleData } from './sample';
import type { BudgetData, Transaction } from './types';

const DAY = '2026-12-11';
const acct = (d: BudgetData, role: string) => d.accounts.find((a) => a.role === role)!.id;
const entry = (text: string) => { const p = parsePhoneEntry(text, DAY); if (!p.ok) throw new Error(p.error); return p.entry; };

describe('phone file parsing', () => {
  it('reads the Shortcut dictionary', () => {
    const e = entry('{"amount":"12.5","stash":"Fun","note":"  Dice   set ","date":"2026-12-10T19:04:12-08:00"}');
    expect(e).toEqual({ amountCents: 1250, stash: 'fun', note: 'Dice set', date: '2026-12-10' });
  });

  it('takes a number amount and Shortcuts’ own date format', () => {
    expect(entry('{"amount": 7, "stash": "Living", "date": "Dec 9, 2026 at 8:15 AM"}')).toMatchObject({ amountCents: 700, date: '2026-12-09', note: '' });
  });

  it('reads key: value lines and the one-line shorthand', () => {
    expect(entry('---\namount: $1,234.56\npot: savings\nnote: Couch\n---')).toMatchObject({ amountCents: 123456, stash: 'savings', note: 'Couch' });
    expect(entry('12.50 fun coffee with Sam')).toMatchObject({ amountCents: 1250, stash: 'fun', note: 'coffee with Sam', date: DAY });
    expect(entry('4.25 bagel')).toMatchObject({ amountCents: 425, stash: '', note: 'bagel' });
  });

  it('turns down files with no amount, a zero, broken JSON or a huge typo', () => {
    expect(parsePhoneEntry('', DAY).ok).toBe(false);
    expect(parsePhoneEntry('{"stash":"fun"}', DAY).ok).toBe(false);
    expect(parsePhoneEntry('{"amount": 0}', DAY).ok).toBe(false);
    expect(parsePhoneEntry('{"amount": "12", ', DAY).ok).toBe(false);
    expect(parsePhoneEntry('{"amount": 250000}', DAY).ok).toBe(false);
  });

  it('reads amounts and dates carefully', () => {
    expect(parseAmount('12,50')).toBe(1250);
    expect(parseAmount('USD 3.99')).toBe(399);
    expect(parseAmount('-5')).toBe(null);
    expect(parseAmount('abc')).toBe(null);
    expect(parseDay('2027-01-04', DAY)).toBe(DAY); // the future counts as today
    expect(parseDay('2026-02-30', DAY)).toBe(DAY);
    expect(parseDay(undefined, DAY)).toBe(DAY);
  });
});

describe('phone import', () => {
  it('makes a hand-entered To sort charge on the chosen stash', () => {
    const d = sampleData(DAY);
    const t = phoneTransaction(d, entry('{"amount":"18.40","stash":"Fun","note":"Paperback"}'), { key: 'k', id: 'tx1', createdAt: 'now', category: 'Books' })!;
    expect(t).toMatchObject({ accountId: acct(d, 'fun'), amountCents: -1840, description: 'Paperback', source: 'manual', kind: 'expense', toSort: true, importHash: 'phone:k', category: 'Books' });
  });

  it('matches an account by its own name, and falls back to Living with a note', () => {
    const d = sampleData(DAY);
    const main = d.accounts.find((a) => a.role === 'main')!;
    expect(phoneTransaction(d, entry(`{"amount":5,"stash":"${main.name}"}`), { key: 'a', id: 'x', createdAt: '', category: 'Uncategorized' })!.accountId).toBe(main.id);
    const odd = phoneTransaction(d, entry('{"amount":5,"stash":"Vacation jar"}'), { key: 'b', id: 'y', createdAt: '', category: 'Uncategorized' })!;
    expect(odd.accountId).toBe(acct(d, 'living'));
    expect(odd.note).toContain("didn't match");
  });

  it('knows a file it already read, even when every file is called Dictionary.json', () => {
    const d = sampleData(DAY);
    const a = phoneKey('Dictionary.json', '{"amount":5,"date":"2026-12-11T08:00:00-08:00"}');
    const b = phoneKey('Dictionary.json', '{"amount":5,"date":"2026-12-11T08:00:09-08:00"}');
    expect(a).not.toBe(b);
    d.transactions.push(phoneTransaction(d, entry('{"amount":5}'), { key: a, id: 'p1', createdAt: '', category: 'Uncategorized' })!);
    expect(alreadyImported(d, a)).toBe(true);
    expect(alreadyImported(d, b)).toBe(false);
  });
});

describe('bank charges and what you logged', () => {
  const setup = () => {
    const d = sampleData(DAY);
    const fun = acct(d, 'fun');
    const living = acct(d, 'living');
    const phone = (id: string, cents: number, accountId: string, date = DAY) =>
      ({ ...phoneTransaction(d, { amountCents: cents, stash: '', note: id, date }, { key: id, id, createdAt: '', category: 'Eating out' })!, accountId });
    return { d, fun, living, phone };
  };

  it('links the exact amount on the same account within three days, closest first', () => {
    const { fun, phone } = setup();
    const older = { ...phone('old', 1250, fun, '2026-12-08'), accountId: fun };
    const newer = { ...phone('new', 1250, fun, '2026-12-10'), accountId: fun };
    const hit = findManualMatch([older, newer], { accountId: fun, amountCents: -1250, date: DAY, category: 'Games' });
    expect(hit).toEqual({ tx: newer, exact: true });
  });

  it('never links across accounts, past three days, or a charge already linked', () => {
    const { fun, living, phone } = setup();
    const t = { ...phone('a', 1250, fun), accountId: fun };
    expect(findManualMatch([t], { accountId: living, amountCents: -1250, date: DAY, category: 'Games' })).toBeUndefined();
    expect(findManualMatch([t], { accountId: fun, amountCents: -1250, date: '2026-12-15', category: 'Games' })).toBeUndefined();
    expect(findManualMatch([{ ...t, plaidTxnId: 'p' }], { accountId: fun, amountCents: -1250, date: DAY, category: 'Games' })).toBeUndefined();
  });

  it('allows a tip on an eating-out charge logged on the phone, up to 30%', () => {
    const { living, phone } = setup();
    const t = { ...phone('dinner', 4000, living), accountId: living };
    expect(findManualMatch([t], { accountId: living, amountCents: -4800, date: DAY, category: 'Eating out' })).toEqual({ tx: t, exact: false });
    expect(findManualMatch([t], { accountId: living, amountCents: -5300, date: DAY, category: 'Eating out' })).toBeUndefined();
    expect(findManualMatch([t], { accountId: living, amountCents: -4800, date: DAY, category: 'Groceries' })).toBeUndefined();
  });

  it('allows no tip guess when two phone entries could fit, or for a charge typed in by hand', () => {
    const { living, phone } = setup();
    const a = { ...phone('a', 4000, living), accountId: living };
    const b = { ...phone('b', 4100, living), accountId: living };
    expect(findManualMatch([a, b], { accountId: living, amountCents: -4800, date: DAY, category: 'Eating out' })).toBeUndefined();
    const typed: Transaction = { ...a, importHash: null };
    expect(findManualMatch([typed], { accountId: living, amountCents: -4800, date: DAY, category: 'Eating out' })).toBeUndefined();
  });
});
