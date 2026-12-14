// Clack's game pieces: heat stars for spending faster than today's limit, and weekly missions.

import { spendLines } from './budget';
import { type Cents, fmt, sum } from './money';
import { type Day, addDays, daysBetween, weekStart } from './dates';
import { metaFor, todaysRoom } from './live';
import type { BudgetData, Mission } from './types';

// ---------- Heat ----------

export interface Heat {
  /** 0 to 5 stars. */
  stars: number;
  /** Recent spending as a multiple of today's limit, or null when there's no limit to compare with. */
  ratio: number | null;
  /** Recent spending per day, with today counting most. */
  avgCents: Cents;
  perDayCents: Cents;
}

const WEIGHT = 0.6;
/** How many times today's limit you've been spending a day before each star lights. */
export const HEAT_LEVELS = [1.1, 1.4, 1.8, 2.5, 3.5];
const LEVELS = HEAT_LEVELS;

/** What left your spending accounts on each of the last seven days, newest first. Transfers and corrections don't count. */
export function recentSpend(data: BudgetData, ids: Set<string>, day: Day): Cents[] {
  const out = Array.from({ length: 7 }, () => 0);
  const from = addDays(day, -6);
  for (const t of data.transactions) {
    if (!ids.has(t.accountId) || t.amountCents >= 0 || t.kind === 'transfer' || t.kind === 'adjustment' || t.date < from || t.date > day) continue;
    out[daysBetween(t.date, day)] += -t.amountCents;
  }
  return out;
}

/**
 * Heat rises when you spend faster than today's limit and cools as you slow down: spending over the last week,
 * with each day counting a little less than the one after it, against what you can spend a day.
 */
export function heatLevel(data: BudgetData, day: Day): Heat | null {
  const r = todaysRoom(data, day);
  if (!r || !r.counted.length) return null;
  const spend = recentSpend(data, new Set(r.counted.map((l) => l.account.id)), day);
  const w = spend.map((_, k) => WEIGHT ** k);
  const avgCents = Math.round(sum(spend.map((s, k) => s * w[k])) / sum(w));
  const ratio = r.perDayCents > 0 ? avgCents / r.perDayCents : avgCents > 0 ? Infinity : 0;
  const stars = LEVELS.filter((x) => ratio >= x).length;
  return { stars, ratio: r.perDayCents > 0 ? ratio : null, avgCents, perDayCents: r.perDayCents };
}

export function heatLine(h: Heat): string {
  const how = ' Heat compares what you spent this past week, with recent days counting most, against today’s limit, and cools off as you slow down.';
  if (h.stars === 0) return 'No heat: you’re spending at or under today’s limit.' + how;
  if (h.ratio === null) return `${h.stars} of 5 stars: about ${fmt(h.avgCents)} a day going out with nothing left to spend.` + how;
  return `${h.stars} of 5 stars: about ${fmt(h.avgCents)} a day going out, ${h.ratio.toFixed(1)}× today’s limit of ${fmt(h.perDayCents)}.` + how;
}

// ---------- Missions ----------

const WEEKDAY = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const weekdayName = (dow: number) => WEEKDAY[dow] ?? 'Sunday';

export type MissionState = 'on' | 'busted' | 'done' | 'passed' | 'missed';

export interface MissionLook {
  mission: Mission;
  title: string;
  start: Day;
  end: Day;
  progressCents: Cents;
  targetCents: Cents;
  state: MissionState;
  /** How full the bar is, 0 to 1. */
  share: number;
  line: string;
}

export function missionTitle(m: Mission): string {
  // Missions already sit under "this week", so a week-long one needs no end in its name.
  const until = m.endDow >= 7 ? '' : ` until ${weekdayName(m.endDow)}`;
  if (m.kind === 'save') return `Stash ${fmt(m.goalCents ?? 0)}${m.endDow >= 7 ? '' : ` by ${weekdayName(m.endDow)}`}`;
  const cat = m.category || 'Eating out';
  if (!m.capCents) return `No ${cat.toLowerCase()}${until}`;
  return `${cat} under ${fmt(m.capCents)}${until}`;
}

function capSpend(data: BudgetData, category: string, from: Day, to: Day): Cents {
  let c = 0;
  for (const t of data.transactions) {
    if (t.kind !== 'expense' || t.date < from || t.date > to) continue;
    for (const l of spendLines(t)) {
      if (l.category !== category) continue;
      const a = data.accounts.find((x) => x.id === l.pot);
      if (a && (metaFor(data, a).kind === 'savings' || a.role === 'investing')) continue;
      c += -l.amountCents;
    }
  }
  return c;
}

function savedIn(data: BudgetData, from: Day, to: Day): Cents {
  const ids = new Set(data.accounts.filter((a) => metaFor(data, a).kind === 'savings').map((a) => a.id));
  return sum(data.transactions.filter((t) => ids.has(t.accountId) && t.amountCents > 0 && t.kind !== 'adjustment' && t.date >= from && t.date <= to).map((t) => t.amountCents));
}

/** Where a mission stands for the week that holds `day`. Once the week's end day has passed, it's passed or busted for good. */
export function missionLook(data: BudgetData, m: Mission, day: Day, final = false): MissionLook {
  const start = weekStart(day);
  const end = addDays(start, Math.max(1, Math.min(7, m.endDow)) - 1);
  const over = final || day > end;
  const to = over ? end : day;
  const title = missionTitle(m);
  if (m.kind === 'save') {
    const goal = m.goalCents ?? 0;
    const got = savedIn(data, start, to);
    const done = got >= goal && goal > 0;
    const state: MissionState = done ? 'done' : over ? 'missed' : 'on';
    return { mission: m, title, start, end, progressCents: got, targetCents: goal, state, share: goal > 0 ? Math.min(1, got / goal) : 0,
      line: done ? `Done. ${fmt(got)} stashed.` : over ? `Ended with ${fmt(got)} of ${fmt(goal)} stashed.` : `${fmt(got)} of ${fmt(goal)} stashed so far.` };
  }
  const cap = m.capCents ?? 0;
  const cat = m.category || 'Eating out';
  const spent = capSpend(data, cat, start, to);
  const busted = spent > cap;
  const state: MissionState = busted ? 'busted' : over ? 'passed' : 'on';
  const daysLeft = daysBetween(day, end) + 1;
  let line: string;
  if (busted) line = cap ? `${fmt(spent)} spent, ${fmt(spent - cap)} over.` : `${fmt(spent)} spent on ${cat.toLowerCase()}.`;
  else if (over) line = cap ? `Passed with ${fmt(cap - spent)} to spare.` : 'Passed. Not a cent spent.';
  else line = cap ? `${fmt(cap - spent)} left, ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} to go.` : `Clean so far, ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} to go.`;
  return { mission: m, title, start, end, progressCents: spent, targetCents: cap, state, share: cap > 0 ? Math.min(1, spent / cap) : busted ? 1 : 0, line };
}

/** Missions worth a celebration right now: ones finished this week, and ones that finished last week. */
export function missionWins(data: BudgetData, day: Day): MissionLook[] {
  const out: MissionLook[] = [];
  for (const m of data.settings.missions ?? []) {
    if (!m.on) continue;
    for (const [d, final] of [[day, false], [addDays(weekStart(day), -1), true]] as const) {
      const look = missionLook(data, m, d, final);
      if (look.state === 'done' || look.state === 'passed') out.push(look);
    }
  }
  return out;
}
