// Hoard: the money math. Pure functions over BudgetData so the app,
// the chat and the MCP server all give the same answers.

import { type Cents, divCents, fmt, fmtExact, sum } from './money';
import { type Day, type Month, addMonths, daysBetween, dayInMonth, daysInMonth, monthName, monthOf, parts } from './dates';
import type { Account, Bill, BudgetData, Checkin, MonthPlan, Role, Transaction } from './types';

export const EMPTY_PLAN = (month: Month): MonthPlan => ({
  month, incomeCents: 0, livingCents: 0, funCents: 0, savingsCents: 0, bufferCents: 0,
});

/** The newest plan that starts on or before this month. */
export function planFor(data: BudgetData, month: Month): MonthPlan {
  const ps = data.plans.filter((p) => p.month <= month).sort((a, b) => b.month.localeCompare(a.month));
  return ps[0] ? { ...ps[0], month } : EMPTY_PLAN(month);
}

export function accountByRole(data: BudgetData, role: Role): Account | undefined {
  return data.accounts.filter((a) => a.role === role).sort((a, b) => a.sort - b.sort)[0];
}

export function latestCheckin(data: BudgetData, accountId: string, onOrBefore?: Day): Checkin | undefined {
  return data.checkins
    .filter((c) => c.accountId === accountId && (!onOrBefore || c.date <= onOrBefore))
    .sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)))[0];
}

/** Does this transaction move the balance after the given check-in? */
function countsAfter(t: Transaction, c: Checkin, closeIds?: Set<string>): boolean {
  if (t.checkinId === c.id) return false; // the check-in's own adjustment is already in the bank figure
  if (t.date > c.date) return true;
  // A month close is dated on the month's last day but made later, and you move the money at the bank after that.
  // So it counts until a check-in made after the close.
  if (closeIds?.has(t.id)) return t.createdAt > c.createdAt;
  if (t.date === c.date) return t.createdAt > c.createdAt && t.kind !== 'adjustment';
  return false;
}

export interface Balance {
  cents: Cents;
  /** 'checked' when it starts from a check-in; 'estimated' when built only from entries. */
  basis: 'checked' | 'estimated';
  checkin?: Checkin;
  pendingCents: Cents;
}

/** Last check-in plus everything entered since. Pending payments count, because the money is spoken for. */
export function accountBalance(data: BudgetData, accountId: string, asOf?: Day): Balance {
  const c = latestCheckin(data, accountId, asOf);
  const txs = data.transactions.filter((t) => t.accountId === accountId && (!asOf || t.date <= asOf));
  const closeIds = c && data.closes?.length ? new Set(data.closes.flatMap((x) => x.transferIds)) : undefined;
  const after = c ? txs.filter((t) => countsAfter(t, c, closeIds)) : txs;
  const pendingCents = sum(after.filter((t) => t.pending).map((t) => t.amountCents));
  return {
    cents: (c ? c.bankCents : 0) + sum(after.map((t) => t.amountCents)),
    basis: c ? 'checked' : 'estimated',
    checkin: c,
    pendingCents,
  };
}

export interface BillDue {
  bill: Bill;
  due: Day;
  status: 'paid' | 'upcoming' | 'past-due';
  paid?: Transaction;
}

export function billsForMonth(data: BudgetData, month: Month, todayDay: Day): BillDue[] {
  const out: BillDue[] = [];
  for (const bill of data.bills) {
    if (!bill.active) continue;
    if (bill.frequency === 'yearly' && Number(month.slice(5, 7)) !== (bill.dueMonth ?? 1)) continue;
    const due = dayInMonth(month, bill.dueDay);
    const paid = data.transactions.find((t) => t.billId === bill.id && monthOf(t.date) === month);
    const status = paid ? 'paid' : due < todayDay ? 'past-due' : 'upcoming';
    out.push({ bill, due, status, paid });
  }
  return out.sort((a, b) => a.due.localeCompare(b.due) || a.bill.name.localeCompare(b.bill.name));
}

export interface SpendLine {
  tx: Transaction;
  /** The account the money actually left. */
  paidFrom: string;
  /** The pot whose budget it counts against. */
  pot: string;
  category: string;
  amountCents: Cents;
}

/** A receipt broken into what it was for. Without splits, one line counted against its own pot. */
export function spendLines(t: Transaction): SpendLine[] {
  if (t.splits && t.splits.length) {
    return t.splits.map((sp) => ({ tx: t, paidFrom: t.accountId, pot: sp.potAccountId || t.accountId, category: sp.category, amountCents: sp.amountCents }));
  }
  return [{ tx: t, paidFrom: t.accountId, pot: t.potAccountId || t.accountId, category: t.category, amountCents: t.amountCents }];
}

function expenseLines(data: BudgetData, month?: Month): SpendLine[] {
  const out: SpendLine[] = [];
  for (const t of data.transactions) {
    if (t.kind !== 'expense' || (month && monthOf(t.date) !== month)) continue;
    out.push(...spendLines(t));
  }
  return out;
}

/** Money spent from a pot's budget this month. Transfers and check-in adjustments never count as spending. */
export function spentIn(data: BudgetData, accountId: string, month: Month): Cents {
  return -sum(expenseLines(data, month).filter((l) => l.pot === accountId).map((l) => l.amountCents));
}

function settled(data: BudgetData, txId: string, potAccountId: string): boolean {
  return data.transactions.some((x) => x.settlesId === txId && x.accountId === potAccountId && x.amountCents < 0);
}

/**
 * Money one pot fronted for another and hasn't been paid back.
 * Positive: this account paid for other pots' items (its balance looks lower than its budget).
 * Negative: other accounts paid for this pot's items.
 */
export function crossPotCents(data: BudgetData, accountId: string): Cents {
  let c = 0;
  for (const l of expenseLines(data)) {
    if (l.pot === l.paidFrom || settled(data, l.tx.id, l.pot)) continue;
    if (l.paidFrom === accountId) c -= l.amountCents;
    if (l.pot === accountId) c += l.amountCents;
  }
  return c;
}

/** Items paid from one pot but counted to another, still waiting for a pay-back transfer. */
export function unsettledMoves(data: BudgetData): { tx: Transaction; from: string; to: string; cents: Cents }[] {
  const m = new Map<string, { tx: Transaction; from: string; to: string; cents: Cents }>();
  for (const l of expenseLines(data)) {
    if (l.pot === l.paidFrom || settled(data, l.tx.id, l.pot)) continue;
    const k = `${l.tx.id}|${l.pot}`;
    const e = m.get(k) ?? { tx: l.tx, from: l.pot, to: l.paidFrom, cents: 0 };
    e.cents -= l.amountCents;
    m.set(k, e);
  }
  return [...m.values()].filter((e) => e.cents !== 0);
}

export function inbox(data: BudgetData): Transaction[] {
  return data.transactions.filter((t) => t.toSort).sort((a, b) => b.date.localeCompare(a.date));
}

export interface Pot {
  role: 'living' | 'fun';
  name: string;
  account?: Account;
  allowanceCents: Cents;
  spentCents: Cents;
  /** What you can still spend. From the checked balance when there is one this month, otherwise allowance minus spending. */
  availableCents: Cents;
  basis: 'checked' | 'estimated';
  perDayCents: Cents;
  /** Carried in from last month's close: a rolled-over leftover, or an overspend that comes off this month. */
  carryInCents: Cents;
  spentShare: number; // 0..1+ of allowance
  paceShare: number; // share of month elapsed
  pace: 'on' | 'under' | 'ahead' | 'over';
}

export interface MonthClock {
  month: Month;
  day: number;
  daysInMonth: number;
  /** Days after today, as in the brief: Dec 11 has 20 left. Never below 1 for per-day math. */
  daysLeft: number;
}

export function clock(todayDay: Day): MonthClock {
  const month = monthOf(todayDay);
  const dim = daysInMonth(month);
  const day = parts(todayDay).d;
  return { month, day, daysInMonth: dim, daysLeft: dim - day };
}

/** Leftover carried into `month` from the close of the month before: rollovers, and any overspend. */
export function carryInCents(data: BudgetData, role: 'living' | 'fun', month: Month): Cents {
  const c = (data.closes ?? []).find((x) => x.month === addMonths(month, -1));
  if (!c) return 0;
  const left = role === 'living' ? c.livingLeftoverCents : c.funLeftoverCents;
  const action = role === 'living' ? c.livingAction : c.funAction;
  if (left < 0) return left;
  return action === 'rollover' ? left : 0;
}

export function potStatus(data: BudgetData, role: 'living' | 'fun', todayDay: Day): Pot {
  const k = clock(todayDay);
  const plan = planFor(data, k.month);
  const account = accountByRole(data, role);
  const allowance = role === 'living' ? plan.livingCents : plan.funCents;
  const spent = account ? spentIn(data, account.id, k.month) : 0;
  const carry = carryInCents(data, role, k.month);
  let available = allowance + carry - spent;
  let basis: 'checked' | 'estimated' = 'estimated';
  if (account) {
    const c = latestCheckin(data, account.id, todayDay);
    if (c && monthOf(c.date) === k.month) {
      available = accountBalance(data, account.id, todayDay).cents + crossPotCents(data, account.id);
      basis = 'checked';
    }
  }
  const spentShare = allowance > 0 ? spent / allowance : 0;
  const paceShare = k.day / k.daysInMonth;
  let pace: Pot['pace'] = 'on';
  if (available < 0) pace = 'over';
  else if (spentShare > paceShare + 0.1) pace = 'ahead';
  else if (spentShare < paceShare - 0.03) pace = 'under';
  return {
    role,
    name: account?.name ?? (role === 'living' ? 'Living' : 'Fun'),
    account,
    allowanceCents: allowance,
    spentCents: spent,
    availableCents: available,
    basis,
    carryInCents: carry,
    perDayCents: divCents(Math.max(available, 0), Math.max(k.daysLeft, 1)),
    spentShare,
    paceShare,
    pace,
  };
}

export interface Line {
  label: string;
  cents: Cents;
  kind: 'checked' | 'estimate' | 'forecast';
}

export interface MainProjection {
  account?: Account;
  balance: Balance;
  lines: Line[];
  /** Main checking at month end, before the savings move. */
  projectedEndCents: Cents;
  /** What can move to savings at month end after keeping the buffer. */
  sweepCents: Cents;
  planSavingsCents: Cents;
  bufferCents: Cents;
  onTrack: boolean;
}

function fundedThisMonth(data: BudgetData, account: Account | undefined, month: Month): boolean {
  if (!account) return true;
  return data.transactions.some(
    (t) => t.accountId === account.id && t.kind === 'transfer' && !t.settlesId && t.amountCents > 0 && monthOf(t.date) === month,
  );
}

export function mainProjection(data: BudgetData, todayDay: Day): MainProjection {
  const k = clock(todayDay);
  const plan = planFor(data, k.month);
  const main = accountByRole(data, 'main');
  const balance = main ? accountBalance(data, main.id, todayDay) : { cents: 0, basis: 'estimated' as const, pendingCents: 0 };
  const lines: Line[] = [
    { label: balance.basis === 'checked' ? 'Main checking now' : 'Main checking now (estimated)', cents: balance.cents, kind: balance.basis === 'checked' ? 'checked' : 'estimate' },
  ];
  if (main) {
    const gotIncome = data.transactions.some(
      (t) => t.accountId === main.id && t.kind === 'income' && monthOf(t.date) === k.month,
    );
    if (!gotIncome && plan.incomeCents > 0) lines.push({ label: 'Paycheck, not recorded yet', cents: plan.incomeCents, kind: 'forecast' });
    for (const role of ['living', 'fun'] as const) {
      const acct = accountByRole(data, role);
      const amt = role === 'living' ? plan.livingCents : plan.funCents;
      if (acct && amt > 0 && !fundedThisMonth(data, acct, k.month)) {
        lines.push({ label: `${acct.name} allowance, not moved yet`, cents: -amt, kind: 'forecast' });
      }
    }
    const due = billsForMonth(data, k.month, todayDay).filter((b) => b.status !== 'paid' && b.bill.accountId === main.id);
    for (const b of due) {
      lines.push({ label: `${b.bill.name}${b.bill.isEstimate ? ' (estimate)' : ''}`, cents: -b.bill.amountCents, kind: 'forecast' });
    }
  }
  const projectedEnd = sum(lines.map((l) => l.cents));
  const sweep = projectedEnd - plan.bufferCents;
  const tol = main?.toleranceCents ?? 500;
  return {
    account: main,
    balance,
    lines,
    projectedEndCents: projectedEnd,
    sweepCents: sweep,
    planSavingsCents: plan.savingsCents,
    bufferCents: plan.bufferCents,
    onTrack: sweep >= plan.savingsCents - tol,
  };
}

export interface GoalStatus {
  id: string;
  name: string;
  targetCents: Cents;
  savedCents: Cents;
  afterSweepCents: Cents;
  share: number;
}

export function goalStatus(data: BudgetData, todayDay: Day, sweepCents: Cents): GoalStatus[] {
  return data.goals.map((g) => {
    const bal = accountBalance(data, g.accountId, todayDay);
    const saved = bal.basis === 'checked' ? bal.cents : g.startingCents + bal.cents;
    const after = saved + Math.max(sweepCents, 0);
    return { id: g.id, name: g.name, targetCents: g.targetCents, savedCents: saved, afterSweepCents: after, share: g.targetCents > 0 ? saved / g.targetCents : 0 };
  });
}

export interface Staleness {
  stale: boolean;
  days: number | null; // null = never checked
  lastDate?: Day;
}

export function staleness(data: BudgetData, todayDay: Day): Staleness {
  const main = accountByRole(data, 'main');
  const c = main ? latestCheckin(data, main.id, todayDay) : undefined;
  if (!c) return { stale: true, days: null };
  const days = daysBetween(c.date, todayDay);
  return { stale: days > data.settings.staleDays, days, lastDate: c.date };
}

export interface MonthSummary {
  clock: MonthClock;
  plan: MonthPlan;
  living: Pot;
  fun: Pot;
  bills: BillDue[];
  billsDueCents: Cents;
  main: MainProjection;
  goals: GoalStatus[];
  staleness: Staleness;
  headline: string;
  subline: string;
}

export function monthSummary(data: BudgetData, todayDay: Day): MonthSummary {
  const k = clock(todayDay);
  const plan = planFor(data, k.month);
  const living = potStatus(data, 'living', todayDay);
  const fun = potStatus(data, 'fun', todayDay);
  const bills = billsForMonth(data, k.month, todayDay);
  const billsDue = sum(bills.filter((b) => b.status !== 'paid').map((b) => b.bill.amountCents));
  const main = mainProjection(data, todayDay);
  const goals = goalStatus(data, todayDay, main.sweepCents);
  const st = staleness(data, todayDay);
  const mName = monthName(k.month);

  let headline: string;
  if (!data.accounts.length) headline = 'Set up your four accounts to start.';
  else if (st.days === null) headline = `Check in your main checking balance to see where ${mName} stands.`;
  else if (living.availableCents < 0) headline = `Living is over by ${fmt(-living.availableCents)} this month.`;
  else if (fun.availableCents < 0) headline = `Fun is over by ${fmt(-fun.availableCents)} this month.`;
  else if (!main.onTrack) headline = `Savings is about ${fmt(main.planSavingsCents - main.sweepCents)} short of plan for ${mName}.`;
  else headline = `You're on track to win ${mName}.`;

  const parts2: string[] = [`${k.daysLeft} ${k.daysLeft === 1 ? 'day' : 'days'} left`];
  if (billsDue > 0) parts2.push(`${fmt(billsDue)} of bills still due`);
  else parts2.push('bills are covered');
  if (main.planSavingsCents > 0 || main.sweepCents > 0) parts2.push(`about ${fmt(Math.max(main.sweepCents, 0))} heading to savings at month end`);
  let subline = parts2.join(', ') + '.';
  subline = subline.charAt(0).toUpperCase() + subline.slice(1);
  if (st.stale && st.days !== null) subline += ` Your last balance check was ${st.days} days ago, so these are estimates.`;

  return { clock: k, plan, living, fun, bills, billsDueCents: billsDue, main, goals, staleness: st, headline, subline };
}

export interface AffordAnswer {
  ok: boolean;
  pot: Role;
  amountCents: Cents;
  availableCents: Cents;
  afterCents: Cents;
  perDayAfterCents?: Cents;
  answer: string;
  tradeoffs: string[];
  caution?: string;
}

/** Can I buy this from this account and still win the month? Shows the trade-off rather than false reassurance. */
export function canIAfford(data: BudgetData, todayDay: Day, amountCents: Cents, pot: Role): AffordAnswer {
  const s = monthSummary(data, todayDay);
  const k = s.clock;
  const next = addMonths(k.month, 1);
  const daysToNext = daysBetween(todayDay, `${next}-01`);
  const tradeoffs: string[] = [];
  let available: Cents;
  let label: string;
  let perDayAfter: Cents | undefined;

  if (pot === 'living' || pot === 'fun') {
    const p = pot === 'living' ? s.living : s.fun;
    available = p.availableCents;
    label = p.name;
  } else if (pot === 'main') {
    available = s.main.sweepCents - s.main.planSavingsCents;
    label = 'Main checking (above your savings plan)';
  } else {
    const acct = accountByRole(data, pot);
    available = acct ? accountBalance(data, acct.id, todayDay).cents : 0;
    label = acct?.name ?? pot;
  }

  const after = available - amountCents;
  const ok = after >= 0;
  let answer: string;

  if (ok && (pot === 'living' || pot === 'fun')) {
    perDayAfter = divCents(after, Math.max(k.daysLeft, 1));
    answer = `Yes. ${label} drops to ${fmt(after)}, about ${fmtExact(perDayAfter)} a day for the rest of ${monthName(k.month)}.`;
    if (s.main.onTrack) answer += ' Bills and savings stay the same.';
  } else if (ok) {
    answer = `Yes. ${label} has ${fmt(available)} to spare, leaving ${fmt(after)}.`;
  } else {
    const short = -after;
    answer = `Not from ${label} right now. It's ${fmt(short)} more than the ${fmt(Math.max(available, 0))} left.`;
    if (pot === 'living' || pot === 'fun') {
      const allowance = pot === 'living' ? s.plan.livingCents : s.plan.funCents;
      tradeoffs.push(`Wait ${daysToNext} ${daysToNext === 1 ? 'day' : 'days'} until ${monthName(next)} 1, when ${label} refills with ${fmt(allowance)}.`);
      const other = pot === 'living' ? s.fun : s.living;
      if (other.availableCents >= short) {
        tradeoffs.push(`Take ${fmt(short)} from ${other.name}, which leaves ${fmt(other.availableCents - short)} there.`);
      }
    }
    const spare = s.main.sweepCents;
    if (pot !== 'main' && spare >= short) {
      tradeoffs.push(`Take ${fmt(short)} from this month's savings move, which drops to ${fmt(spare - short)} against your plan of ${fmt(s.main.planSavingsCents)}.`);
    }
  }

  let caution: string | undefined;
  if (s.staleness.days === null) caution = 'Main checking has never been checked in, so this is a guess. A quick Balance Check-In makes it real.';
  else if (s.staleness.stale) caution = `Your balances were last checked ${s.staleness.days} days ago. A quick check-in before a big purchase is worth it.`;
  if (ok && !s.main.onTrack) {
    caution = (caution ? caution + ' ' : '') + `It fits, but savings is already about ${fmt(s.main.planSavingsCents - s.main.sweepCents)} short of plan this month.`;
  }

  return { ok, pot, amountCents, availableCents: available, afterCents: after, perDayAfterCents: perDayAfter, answer, tradeoffs, caution };
}

export interface CheckinPreview {
  expectedCents: Cents;
  diffCents: Cents;
  within: boolean;
  toleranceCents: Cents;
}

export function previewCheckin(data: BudgetData, accountId: string, bankCents: Cents, todayDay: Day): CheckinPreview {
  const acct = data.accounts.find((a) => a.id === accountId);
  const tol = acct?.toleranceCents ?? 500;
  const bal = accountBalance(data, accountId, todayDay);
  const hasHistory = bal.basis === 'checked' || data.transactions.some((t) => t.accountId === accountId);
  const expected = bal.cents;
  const diff = hasHistory ? bankCents - expected : 0;
  return { expectedCents: expected, diffCents: diff, within: Math.abs(diff) <= tol, toleranceCents: tol };
}

export interface AdjustmentStats {
  accountId: string;
  yearCents: Cents;
  count: number;
  /** Three or more same-direction differences in a row: worth a look. */
  repeated: boolean;
}

export function adjustmentStats(data: BudgetData, accountId: string, todayDay: Day): AdjustmentStats {
  const year = todayDay.slice(0, 4);
  const cs = data.checkins
    .filter((c) => c.accountId === accountId && c.date.startsWith(year) && c.diffCents !== 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  let run = 0;
  let best = 0;
  let sign = 0;
  for (const c of cs) {
    const s = Math.sign(c.diffCents);
    run = s === sign ? run + 1 : 1;
    sign = s;
    best = Math.max(best, run);
  }
  return { accountId, yearCents: sum(cs.map((c) => c.diffCents)), count: cs.length, repeated: best >= 3 };
}

export function spendingByCategory(data: BudgetData, month: Month): Map<string, Cents> {
  const m = new Map<string, Cents>();
  for (const l of expenseLines(data, month)) {
    const acct = data.accounts.find((a) => a.id === l.pot);
    if (acct && (acct.role === 'savings' || acct.role === 'investing')) continue;
    if (l.tx.billId) continue;
    m.set(l.category, (m.get(l.category) ?? 0) - l.amountCents);
  }
  return m;
}

export interface TargetStatus { category: string; targetCents: Cents; spentCents: Cents; leftCents: Cents; share: number; paceShare: number }

/** Optional per-category targets, like keeping Eating out under $240. */
export function categoryTargets(data: BudgetData, todayDay: Day): TargetStatus[] {
  const k = clock(todayDay);
  const spent = spendingByCategory(data, k.month);
  return Object.entries(data.settings.categoryTargets ?? {})
    .filter(([, v]) => v > 0)
    .map(([category, targetCents]) => {
      const s = spent.get(category) ?? 0;
      return { category, targetCents, spentCents: s, leftCents: targetCents - s, share: s / targetCents, paceShare: k.day / k.daysInMonth };
    });
}

export interface Insight {
  id: string;
  title: string;
  body: string;
  monthlyCents?: Cents;
  yearlyCents?: Cents;
}

const DISCRETIONARY = ['Eating out', 'Games', 'Entertainment', 'Hobbies', 'Gadgets', 'Books', 'Clothing'];

/** Opportunities, not guilt. Uses up to three complete months before this one. */
export function insights(data: BudgetData, todayDay: Day): Insight[] {
  const k = clock(todayDay);
  const months = [1, 2, 3].map((i) => addMonths(k.month, -i));
  const withData = months.filter((m) => data.transactions.some((t) => monthOf(t.date) === m && t.kind === 'expense'));
  const out: Insight[] = [];
  if (withData.length) {
    const avg = new Map<string, Cents>();
    for (const m of withData) for (const [c, v] of spendingByCategory(data, m)) avg.set(c, (avg.get(c) ?? 0) + v);
    for (const [c, v] of avg) avg.set(c, Math.round(v / withData.length));
    const ranked = DISCRETIONARY.map((c) => [c, avg.get(c) ?? 0] as const).filter(([, v]) => v >= 5000).sort((a, b) => b[1] - a[1]);
    for (const [cat, monthly] of ranked.slice(0, 2)) {
      const save = Math.round(monthly * 0.25);
      out.push({
        id: `cut-${cat}`,
        title: `${cat} averages ${fmt(monthly)} a month`,
        body: `Spending a quarter less would free about ${fmt(save)} a month, or ${fmt(save * 12)} a year${cat === 'Eating out' ? ', before any extra groceries' : ''}.`,
        monthlyCents: save,
        yearlyCents: save * 12,
      });
    }
    const now = spendingByCategory(data, k.month);
    const scale = k.daysInMonth / Math.max(k.day, 1);
    for (const [cat, spent] of now) {
      const a = avg.get(cat) ?? 0;
      if (a >= 5000 && k.day >= 7 && spent * scale > a * 1.3) {
        out.push({ id: `pace-${cat}`, title: `${cat} is running ahead of usual`, body: `${fmt(spent)} so far. At this pace it would be about ${fmt(Math.round(spent * scale))} by month end, against a usual ${fmt(a)}.` });
      }
    }
  }
  for (const acct of data.accounts) {
    const st = adjustmentStats(data, acct.id, todayDay);
    if (st.repeated || Math.abs(st.yearCents) > acct.toleranceCents * 4) {
      out.push({
        id: `leak-${acct.id}`,
        title: `${acct.name} keeps coming up ${st.yearCents < 0 ? 'short' : 'over'}`,
        body: `Check-in differences add up to ${fmt(Math.abs(st.yearCents))} this year across ${st.count} check-ins. Small, but it might be a subscription or fee worth finding.`,
      });
    }
  }
  return out;
}

/** Stable fingerprint for import duplicate detection. */
export function importHash(accountId: string, date: Day, amountCents: Cents, description: string): string {
  const norm = description.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 40);
  return `${accountId}|${date}|${amountCents}|${norm}`;
}

export function isDuplicate(data: BudgetData, t: Pick<Transaction, 'accountId' | 'date' | 'amountCents' | 'description' | 'plaidTxnId'>): boolean {
  if (t.plaidTxnId && data.transactions.some((x) => x.plaidTxnId === t.plaidTxnId)) return true;
  const h = importHash(t.accountId, t.date, t.amountCents, t.description);
  return data.transactions.some((x) => (x.importHash ?? importHash(x.accountId, x.date, x.amountCents, x.description)) === h);
}

/**
 * Which imported rows are new. Each row already here cancels one matching row in the file, so importing the same file
 * twice adds nothing, while two real same-day purchases of the same amount in one file are both kept.
 */
export function freshRows<T extends Pick<Transaction, 'accountId' | 'date' | 'amountCents' | 'description' | 'plaidTxnId'>>(data: BudgetData, rows: T[]): { fresh: T[]; skipped: number } {
  const have = new Map<string, number>();
  const plaidIds = new Set<string>();
  for (const x of data.transactions) {
    const h = x.importHash ?? importHash(x.accountId, x.date, x.amountCents, x.description);
    have.set(h, (have.get(h) ?? 0) + 1);
    if (x.plaidTxnId) plaidIds.add(x.plaidTxnId);
  }
  const fresh: T[] = [];
  let skipped = 0;
  for (const r of rows) {
    if (r.plaidTxnId && plaidIds.has(r.plaidTxnId)) { skipped++; continue; }
    const h = importHash(r.accountId, r.date, r.amountCents, r.description);
    const left = have.get(h) ?? 0;
    if (left > 0) { have.set(h, left - 1); skipped++; continue; }
    fresh.push(r);
  }
  return { fresh, skipped };
}

/** A compact plain-text picture of the month for the chat model. Numbers come from here, not from guesses. */
export function chatContext(data: BudgetData, todayDay: Day): string {
  const s = monthSummary(data, todayDay);
  const lines: string[] = [];
  lines.push(`Today: ${todayDay}. ${s.clock.daysLeft} days left in ${monthName(s.clock.month)}.`);
  lines.push(`Headline: ${s.headline} ${s.subline}`);
  for (const p of [s.living, s.fun]) {
    lines.push(`${p.name}: allowance ${fmt(p.allowanceCents)}${p.carryInCents ? `, carried from last month ${fmt(p.carryInCents)}` : ''}, spent ${fmt(p.spentCents)}, available ${fmt(p.availableCents)} (${p.basis}), ${fmt(p.perDayCents)} a day, pace ${p.pace}.`);
  }
  lines.push(`Main checking projection: ${s.main.lines.map((l) => `${l.label} ${fmt(l.cents)} [${l.kind}]`).join('; ')}. Month end ${fmt(s.main.projectedEndCents)}, buffer ${fmt(s.main.bufferCents)}, savings move ${fmt(s.main.sweepCents)} vs plan ${fmt(s.main.planSavingsCents)}.`);
  lines.push(`Bills: ${s.bills.map((b) => `${b.bill.name} ${fmt(b.bill.amountCents)} due ${b.due} ${b.status}`).join('; ') || 'none'}.`);
  const lastClose = [...(data.closes ?? [])].sort((a, b) => b.month.localeCompare(a.month))[0];
  if (lastClose) lines.push(`Last month closed: ${monthName(lastClose.month)}, ${fmt(lastClose.mainSweepCents)} from Main to savings, Living leftover ${fmt(lastClose.livingLeftoverCents)} (${lastClose.livingAction}), Fun leftover ${fmt(lastClose.funLeftoverCents)} (${lastClose.funAction}).`);
  for (const g of s.goals) lines.push(`Goal ${g.name}: ${fmt(g.savedCents)} of ${fmt(g.targetCents)}.`);
  lines.push(`Balances last checked: ${s.staleness.days === null ? 'never' : `${s.staleness.days} days ago`}.`);
  const cats = [...spendingByCategory(data, s.clock.month)].sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (cats.length) lines.push(`This month by category: ${cats.map(([c, v]) => `${c} ${fmt(v)}`).join(', ')}.`);
  for (const i of insights(data, todayDay)) lines.push(`Insight: ${i.title}. ${i.body}`);
  const recent = [...data.transactions].filter((t) => monthOf(t.date) === s.clock.month).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 25);
  if (recent.length) lines.push(`Recent: ${recent.map((t) => `${t.date} ${t.description} ${fmt(t.amountCents)} ${t.category}`).join('; ')}.`);
  return lines.join('\n');
}
