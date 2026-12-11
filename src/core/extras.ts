// The optional extras: wishlist with a wait, the menu bar number, the eating out challenge and savings celebrations.
// Each can be switched off in Settings > Features. Pure functions; the store saves what they return.

import { type AffordAnswer, canIAfford, clock, goalStatus, monthSummary, spendLines } from './budget';
import { type Day, addDays, daysBetween, weekStart } from './dates';
import { type Cents, fmt, fmtExact, sum } from './money';
import { newId } from './ops';
import type { BudgetData, WishItem } from './types';

// ---------- Wishlist with a wait ----------

export function buildWish(name: string, priceCents: Cents, pot: WishItem['pot'], todayDay: Day, waitDays: number): WishItem {
  return {
    id: newId('wish'),
    name: name.trim(),
    priceCents: Math.abs(priceCents),
    pot,
    addedOn: todayDay,
    checkOn: addDays(todayDay, Math.max(0, Math.round(waitDays))),
    status: 'waiting',
    decidedOn: null,
  };
}

export interface WishReview {
  item: WishItem;
  /** The wait is over and it's time to decide. */
  due: boolean;
  daysToWait: number;
  afford: AffordAnswer;
  /** One plain line for the card. */
  line: string;
}

export function reviewWish(data: BudgetData, todayDay: Day, item: WishItem): WishReview {
  const afford = canIAfford(data, todayDay, item.priceCents, item.pot);
  const daysToWait = Math.max(0, daysBetween(todayDay, item.checkOn));
  const due = daysToWait === 0;
  let line: string;
  if (!due) line = `Waiting ${daysToWait} more ${daysToWait === 1 ? 'day' : 'days'}. Right now it ${afford.ok ? 'would fit' : "wouldn't fit"}.`;
  else if (afford.ok) line = `Still want it? It fits: ${afford.answer.replace(/^Yes\. /, '')}`;
  else line = `Still want it? ${afford.answer}`;
  return { item, due, daysToWait, afford, line };
}

/** Waiting items, the ones ready to decide first, then by when they come due. */
export function wishlistReviews(data: BudgetData, todayDay: Day): WishReview[] {
  return (data.settings.wishlist ?? [])
    .filter((w) => w.status === 'waiting')
    .map((w) => reviewWish(data, todayDay, w))
    .sort((a, b) => Number(b.due) - Number(a.due) || a.item.checkOn.localeCompare(b.item.checkOn));
}

export function decideWish(item: WishItem, status: 'bought' | 'skipped', todayDay: Day): WishItem {
  return { ...item, status, decidedOn: todayDay };
}

/** What waiting has saved: the items you decided to skip. */
export function skippedTotal(data: BudgetData): Cents {
  return sum((data.settings.wishlist ?? []).filter((w) => w.status === 'skipped').map((w) => w.priceCents));
}

// ---------- Menu bar number ----------

/** Today's spending room across Living and Fun, as shown in the menu bar. */
export function menuBarRoom(data: BudgetData, todayDay: Day): { cents: Cents; title: string; tooltip: string } {
  const s = monthSummary(data, todayDay);
  const cents = s.living.perDayCents + s.fun.perDayCents;
  const k = clock(todayDay);
  return {
    cents,
    title: `${fmt(cents)} today`,
    tooltip: `Living ${fmtExact(s.living.perDayCents)} and Fun ${fmtExact(s.fun.perDayCents)} a day for the ${Math.max(k.daysLeft, 1)} days left`,
  };
}

// ---------- Eating out challenge ----------

export interface WeekSpend {
  start: Day;
  spentCents: Cents;
  under: boolean;
}

export interface EatingOut {
  limitCents: Cents;
  category: string;
  thisWeek: WeekSpend & { leftCents: Cents; daysLeft: number };
  /** Finished weeks in a row at or under the limit, counting back from last week. */
  streak: number;
  best: number;
  /** The last eight finished weeks, oldest first. */
  recent: WeekSpend[];
}

function weeklySpend(data: BudgetData, category: string): Map<Day, Cents> {
  const m = new Map<Day, Cents>();
  for (const t of data.transactions) {
    if (t.kind !== 'expense') continue;
    for (const l of spendLines(t)) {
      if (l.category !== category) continue;
      const acct = data.accounts.find((a) => a.id === l.pot);
      if (acct && (acct.role === 'savings' || acct.role === 'investing')) continue;
      const w = weekStart(t.date);
      m.set(w, (m.get(w) ?? 0) - l.amountCents);
    }
  }
  return m;
}

/** Weeks run Monday to Sunday. Weeks before your first transaction don't count toward a streak. */
export function eatingOutChallenge(data: BudgetData, todayDay: Day): EatingOut {
  const limit = data.settings.eatingOutWeeklyCents;
  const category = data.settings.eatingOutCategory || 'Eating out';
  const spend = weeklySpend(data, category);
  const first = data.transactions.reduce<Day | null>((a, t) => (a === null || t.date < a ? t.date : a), null);
  const firstWeek = first ? weekStart(first) : weekStart(todayDay);
  const cur = weekStart(todayDay);
  const spentNow = spend.get(cur) ?? 0;

  const finished: WeekSpend[] = [];
  for (let w = addDays(cur, -7); w >= firstWeek && finished.length < 104; w = addDays(w, -7)) {
    const s = spend.get(w) ?? 0;
    finished.push({ start: w, spentCents: s, under: s <= limit });
  }
  // finished is newest first here.
  let streak = 0;
  while (streak < finished.length && finished[streak].under) streak++;
  let best = 0;
  let run = 0;
  for (const w of finished) {
    run = w.under ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return {
    limitCents: limit,
    category,
    thisWeek: { start: cur, spentCents: spentNow, under: spentNow <= limit, leftCents: limit - spentNow, daysLeft: 6 - daysBetween(cur, todayDay) },
    streak,
    best: Math.max(best, streak),
    recent: finished.slice(0, 8).reverse(),
  };
}

// ---------- Savings celebrations ----------

export const MILESTONES = [25, 50, 75, 100] as const;

export interface Celebration {
  goalId: string;
  name: string;
  milestone: number;
  savedCents: Cents;
  targetCents: Cents;
}

/**
 * Which goals crossed a new milestone. A goal seen for the first time is recorded quietly,
 * so turning the feature on doesn't throw a party for progress made long ago.
 */
export function milestoneCheck(data: BudgetData, todayDay: Day): { celebrate: Celebration[]; celebrated: Record<string, number>; changed: boolean } {
  const seen = { ...(data.settings.celebrated ?? {}) };
  const celebrate: Celebration[] = [];
  let changed = false;
  for (const g of goalStatus(data, todayDay, 0)) {
    const pct = g.share * 100;
    const reached = [...MILESTONES].reverse().find((m) => pct >= m) ?? 0;
    const before = seen[g.id];
    if (before === undefined) {
      seen[g.id] = reached;
      changed = true;
    } else if (reached > before) {
      celebrate.push({ goalId: g.id, name: g.name, milestone: reached, savedCents: g.savedCents, targetCents: g.targetCents });
      seen[g.id] = reached;
      changed = true;
    }
  }
  // Goals that were deleted drop out of the record.
  for (const id of Object.keys(seen)) if (!data.goals.some((g) => g.id === id)) { delete seen[id]; changed = true; }
  return { celebrate, celebrated: seen, changed };
}

export function celebrationLine(c: Celebration): string {
  if (c.milestone >= 100) return `${c.name} is fully funded at ${fmt(c.savedCents)}.`;
  return `${c.name} just passed ${c.milestone}%, with ${fmt(c.savedCents)} of ${fmt(c.targetCents)} saved.`;
}
