import { describe, expect, it } from 'vitest';
import { buildWish, celebrationLine, decideWish, eatingOutChallenge, menuBarRoom, milestoneCheck, reviewWish, skippedTotal, wishlistReviews } from './extras';
import { addDays, weekStart } from './dates';
import { settingsFrom } from './schema';
import { sampleData } from './sample';
import type { BudgetData, Transaction } from './types';

const DAY = '2026-12-11'; // a Friday

function withSettings(data: BudgetData, s: Partial<BudgetData['settings']>): BudgetData {
  return { ...data, settings: { ...data.settings, ...s } };
}

describe('dates for weeks', () => {
  it('weeks start on Monday', () => {
    expect(weekStart('2026-12-11')).toBe('2026-12-07');
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // Sunday belongs to the week before
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });
});

describe('wishlist with a wait', () => {
  const data = sampleData(DAY);

  it('parks an item for the waiting period', () => {
    const w = buildWish('  New game ', 7000, 'fun', DAY, 2);
    expect(w.name).toBe('New game');
    expect(w.checkOn).toBe('2026-12-13');
    expect(w.status).toBe('waiting');
  });

  it('waits, then checks back with the afford math', () => {
    const w = buildWish('New game', 7000, 'fun', DAY, 2);
    const early = reviewWish(data, DAY, w);
    expect(early.due).toBe(false);
    expect(early.daysToWait).toBe(2);
    expect(early.line).toContain('Waiting 2 more days');
    const later = reviewWish(data, '2026-12-13', w);
    expect(later.due).toBe(true);
    expect(later.afford.ok).toBe(true);
    expect(later.line).toMatch(/^Still want it\? It fits: Fun drops to/);
  });

  it('says plainly when it no longer fits', () => {
    const w = buildWish('Console', 60000, 'fun', DAY, 0);
    const r = reviewWish(data, DAY, w);
    expect(r.due).toBe(true);
    expect(r.afford.ok).toBe(false);
    expect(r.line).toContain('Not from Fun right now');
  });

  it('lists items ready to decide first and leaves decided ones out', () => {
    const a = buildWish('Later', 1000, 'fun', DAY, 5);
    const b = buildWish('Ready', 1000, 'fun', addDays(DAY, -3), 2);
    const c = decideWish(buildWish('Skipped', 2500, 'fun', DAY, 2), 'skipped', DAY);
    const d = withSettings(data, { wishlist: [a, b, c] });
    expect(wishlistReviews(d, DAY).map((r) => r.item.name)).toEqual(['Ready', 'Later']);
    expect(skippedTotal(d)).toBe(2500);
  });
});

describe('menu bar number', () => {
  it('adds the Living and Fun daily room', () => {
    const r = menuBarRoom(sampleData(DAY), DAY);
    expect(r.cents).toBe(2570 + 1625);
    expect(r.title).toBe('$42 today');
    expect(r.tooltip).toContain('Living $25.70 and Fun $16.25');
  });
});

describe('eating out challenge', () => {
  const base: BudgetData = { ...sampleData(DAY), transactions: [] };
  let n = 0;
  const meal = (date: string, cents: number, extra: Partial<Transaction> = {}): Transaction => ({
    id: `m${++n}`, accountId: 'acc_living', date, amountCents: -cents, description: 'Dinner', category: 'Eating out',
    kind: 'expense', source: 'manual', pending: false, estimated: false, createdAt: '2026-01-01T00:00:00Z', ...extra,
  });

  it('counts finished weeks under the limit in a row', () => {
    const d = withSettings({ ...base, transactions: [
      meal('2026-11-03', 9000), // week of Nov 2: over $60
      meal('2026-11-10', 4000), // week of Nov 9: under
      // week of Nov 16: nothing spent, under
      meal('2026-11-24', 5500), // week of Nov 23: under
      meal('2026-12-01', 6000), // week of Nov 30: exactly the limit counts
      meal('2026-12-08', 2500), // this week so far
    ] }, { eatingOutWeeklyCents: 6000 });
    const c = eatingOutChallenge(d, DAY);
    expect(c.streak).toBe(4);
    expect(c.best).toBe(4);
    expect(c.thisWeek.start).toBe('2026-12-07');
    expect(c.thisWeek.spentCents).toBe(2500);
    expect(c.thisWeek.leftCents).toBe(3500);
    expect(c.thisWeek.daysLeft).toBe(2);
    expect(c.recent.map((w) => w.under)).toEqual([false, true, true, true, true]);
  });

  it('an over week breaks the streak but keeps the best run', () => {
    const d = withSettings({ ...base, transactions: [
      meal('2026-11-03', 1000), meal('2026-11-10', 1000), meal('2026-11-17', 1000),
      meal('2026-12-02', 8000), // last week was over
    ] }, { eatingOutWeeklyCents: 6000 });
    const c = eatingOutChallenge(d, DAY);
    expect(c.streak).toBe(0);
    expect(c.best).toBe(4); // Nov 2, 9, 16 and the empty week of Nov 23
  });

  it('counts split receipt lines and ignores other categories', () => {
    const d = withSettings({ ...base, transactions: [
      meal('2026-11-30', 9000, { category: 'Groceries', splits: [
        { category: 'Groceries', potAccountId: null, amountCents: -5000 },
        { category: 'Eating out', potAccountId: null, amountCents: -4000 },
      ] }),
      meal('2026-12-09', 3000, { category: 'Groceries' }),
    ] }, { eatingOutWeeklyCents: 6000 });
    const c = eatingOutChallenge(d, DAY);
    expect(c.recent[c.recent.length - 1].spentCents).toBe(4000);
    expect(c.thisWeek.spentCents).toBe(0);
    expect(c.streak).toBe(1);
  });

  it('a brand new budget has no streak yet', () => {
    expect(eatingOutChallenge(base, DAY).streak).toBe(0);
  });
});

describe('savings celebrations', () => {
  const data = sampleData(DAY);

  it('records goals quietly the first time', () => {
    const r = milestoneCheck(data, DAY);
    expect(r.celebrate).toEqual([]);
    expect(r.changed).toBe(true);
    expect(r.celebrated.goal_ef).toBe(50); // $8,400 of $12,000 is 70%
  });

  it('celebrates the next milestone once', () => {
    const first = milestoneCheck(withSettings(data, { celebrated: { goal_ef: 25 } }), DAY);
    expect(first.celebrate.map((c) => c.milestone)).toEqual([50]);
    expect(celebrationLine(first.celebrate[0])).toBe('Emergency fund just passed 50%, with $8,400 of $12,000 saved.');
    const again = milestoneCheck(withSettings(data, { celebrated: first.celebrated }), DAY);
    expect(again.celebrate).toEqual([]);
    expect(again.changed).toBe(false);
  });

  it('says fully funded at 100%', () => {
    const d = { ...data, goals: [{ ...data.goals[0], targetCents: 800000 }], settings: { ...data.settings, celebrated: { goal_ef: 75 } } };
    const r = milestoneCheck(d, DAY);
    expect(r.celebrate[0].milestone).toBe(100);
    expect(celebrationLine(r.celebrate[0])).toBe('Emergency fund is fully funded at $8,400.');
  });

  it('forgets deleted goals', () => {
    const r = milestoneCheck(withSettings(data, { celebrated: { goal_ef: 50, gone: 25 } }), DAY);
    expect(r.celebrated).toEqual({ goal_ef: 50 });
    expect(r.changed).toBe(true);
  });
});

describe('feature settings', () => {
  it('older saved settings get the new features at their defaults', () => {
    const s = settingsFrom([{ key: 'settings', value: JSON.stringify({ theme: 'goblin', features: { menuBar: false } }) }]);
    expect(s.features).toEqual({ wishlist: true, menuBar: false, eatingOut: true, celebrations: true, phone: false });
    expect(s.wishWaitDays).toBe(2);
    expect(s.wishlist).toEqual([]);
  });
});
