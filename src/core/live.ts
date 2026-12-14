// Clack: the dashboard math. Every number starts from the live bank balance of an account,
// not from a plan or a running total, so there is nothing to reconcile or close out.

import { accountBalance, billsForMonth, latestCheckin, type BillDue } from './budget';
import { type Cents, divCents, fmt, fmtExact, sum } from './money';
import { type Day, addDays, addMonths, daysBetween, daysInMonth, monthOf, parts, shortDay, today } from './dates';
import type { Account, AccountKind, AccountMeta, Bill, BudgetData, FourSlot, RingKind, Tier, TilePlace, Wish } from './types';
import { payLook } from './payday';

export const PALETTE = ['#3d6fe0', '#e2662b', '#2a9d62', '#8a5cf0', '#d8468c', '#0f9aa6', '#c99a14', '#6b7280'];
export const KIND_LABEL: Record<AccountKind, string> = {
  spending: 'Spending', bills: 'Bills', savings: 'Savings', show: 'Just show', hide: 'Hidden',
};

/** A first guess at what an account is for, from its role in Hoard's data or its name. */
export function guessKind(name: string, role?: Account['role']): AccountKind {
  const n = name.toLowerCase();
  if (/saving|reserve|emergency|hysa|money market|rainy/.test(n)) return 'savings';
  if (/invest|brokerage|\bira\b|401|roth|retire|crypto/.test(n)) return 'show';
  if (/fun|play|treat|living|grocer|everyday|household|spend|allowance/.test(n)) return 'spending';
  if (/bill|main|checking|primary/.test(n)) return 'bills';
  if (role === 'main') return 'bills';
  if (role === 'living' || role === 'fun') return 'spending';
  if (role === 'savings') return 'savings';
  if (/credit|card|visa|amex|mastercard/.test(n)) return 'show';
  return 'show';
}

const ROLE_COLOR: Record<Account['role'], string> = { main: '#6b7280', living: '#3d6fe0', fun: '#e2662b', savings: '#2a9d62', investing: '#8a5cf0' };

/** What this account does on the dashboard: saved choices first, then a guess. */
export function metaFor(data: BudgetData, a: Account, day: Day = today()): AccountMeta {
  const saved = data.settings.accountMeta?.[a.id];
  if (saved) return saved;
  void day;
  return { kind: guessKind(a.name, a.role), color: ROLE_COLOR[a.role] ?? PALETTE[a.sort % PALETTE.length] };
}

/** The balance at the end of a day: real from the first known balance on, rebuilt from transactions before it. */
export function balanceOn(data: BudgetData, accountId: string, d: Day): { cents: Cents; estimated: boolean } | null {
  const cks = data.checkins.filter((c) => c.accountId === accountId);
  if (!cks.length) return null;
  const firstDay = cks.reduce((a, c) => (c.date < a ? c.date : a), cks[0].date);
  if (d >= firstDay) return { cents: accountBalance(data, accountId, d).cents, estimated: false };
  const firstCents = accountBalance(data, accountId, firstDay).cents;
  const between = data.transactions.filter((t) => t.accountId === accountId && t.kind !== 'adjustment' && t.date > d && t.date <= firstDay);
  return { cents: firstCents - sum(between.map((t) => t.amountCents)), estimated: true };
}

/**
 * When money comes into a spending account. There is no amount to set: the balance is the budget.
 * A refill is a day when a good share of money came in. The next one is guessed from the usual gap between them,
 * or the first of next month until there are two to go by. The balance right after the last refill is the starting point
 * for "how much is used".
 */
export interface Refill { last: Day | null; lastCents: Cents | null; next: Day; days: number; startCents: Cents | null; learned: boolean }

export function refillFor(data: BudgetData, accountId: string, day: Day): Refill {
  const byDay = new Map<Day, Cents>();
  const since = addDays(day, -180);
  for (const t of data.transactions) {
    if (t.accountId !== accountId || t.amountCents <= 0 || t.kind === 'adjustment' || t.date > day || t.date <= since) continue;
    byDay.set(t.date, (byDay.get(t.date) ?? 0) + t.amountCents);
  }
  const biggest = Math.max(0, ...byDay.values());
  const dates = [...byDay.entries()].filter(([, c]) => c >= Math.max(2000, biggest * 0.3)).map(([d]) => d).sort();
  const last = dates.length ? dates[dates.length - 1] : null;
  let next = `${addMonths(monthOf(day), 1)}-01`;
  let learned = false;
  if (dates.length >= 2) {
    const gaps = dates.slice(1).map((d, k) => daysBetween(dates[k], d)).sort((a, b) => a - b);
    const gap = gaps[Math.floor(gaps.length / 2)];
    if (gap >= 5 && gap <= 40) {
      next = addDays(last!, gap);
      while (next <= day) next = addDays(next, gap);
      learned = true;
    }
  }
  const start = last ? balanceOn(data, accountId, last) : null;
  return {
    last, lastCents: last ? byDay.get(last)! : null, next, days: Math.max(1, daysBetween(day, next)),
    startCents: start && start.cents > 0 ? start.cents : null, learned,
  };
}

export interface LiveAccount {
  account: Account;
  meta: AccountMeta;
  linked: boolean;
  /** The balance, or null when the account isn't linked and has no balance entered. */
  cents: Cents | null;
  /** The day that balance comes from. */
  asOf: Day | null;
  /** Spending accounts only: when money last came in and when it should come next. */
  refill: Refill | null;
}

export function liveAccount(data: BudgetData, a: Account, day: Day): LiveAccount {
  const meta = metaFor(data, a, day);
  const linked = !!a.plaidAccountId;
  const c = latestCheckin(data, a.id, day);
  const refill = meta.kind === 'spending' ? refillFor(data, a.id, day) : null;
  if (!linked && !c) return { account: a, meta, linked, cents: null, asOf: null, refill };
  return { account: a, meta, linked, cents: accountBalance(data, a.id, day).cents, asOf: c?.date ?? null, refill };
}

/** Every account that shows on the dashboard, in your order. */
export function liveAccounts(data: BudgetData, day: Day): LiveAccount[] {
  return [...data.accounts].sort((a, b) => a.sort - b.sort).map((a) => liveAccount(data, a, day)).filter((l) => l.meta.kind !== 'hide');
}

// ---------- The four-account system ----------

export const FOUR_SLOTS: FourSlot[] = ['main', 'living', 'fun', 'savings'];
export const FOUR_LABEL: Record<FourSlot, string> = { main: 'Main', living: 'Living', fun: 'Fun', savings: 'Savings' };
export const FOUR_KIND: Record<FourSlot, AccountKind> = { main: 'bills', living: 'spending', fun: 'spending', savings: 'savings' };
const FOUR_NAME: Record<FourSlot, RegExp> = { main: /main|bill|checking|primary/i, living: /living|life|everyday|grocer|household/i, fun: /fun|play|treat|spend/i, savings: /saving|reserve|emergency|rainy/i };

/** Which account fills each place in the four-account system: your picks first, then a guess from Hoard's roles and names. */
export function fourAccounts(data: BudgetData): Record<FourSlot, Account | null> {
  const saved = data.settings.four ?? {};
  const taken = new Set<string>();
  const out = {} as Record<FourSlot, Account | null>;
  for (const slot of FOUR_SLOTS) {
    if (slot in saved) { const a = data.accounts.find((x) => x.id === saved[slot]) ?? null; out[slot] = a; if (a) taken.add(a.id); }
  }
  const pool = [...data.accounts].sort((a, b) => a.sort - b.sort).filter((a) => data.settings.accountMeta?.[a.id]?.kind !== 'hide');
  for (const slot of FOUR_SLOTS) {
    if (slot in saved) continue;
    const a = pool.find((x) => !taken.has(x.id) && x.role === slot && FOUR_NAME[slot].test(x.name))
      ?? pool.find((x) => !taken.has(x.id) && FOUR_NAME[slot].test(x.name))
      ?? pool.find((x) => !taken.has(x.id) && x.role === slot) ?? null;
    out[slot] = a;
    if (a) taken.add(a.id);
  }
  return out;
}

export const ofKind = (ls: LiveAccount[], k: AccountKind) => ls.filter((l) => l.meta.kind === k);

/** Days left in the month, today included. */
export function daysToGo(day: Day): number {
  return daysInMonth(monthOf(day)) - parts(day).d + 1;
}

export interface Room {
  perDayCents: Cents;
  /** What the counted accounts hold, before bills come out. */
  totalCents: Cents;
  /** Days until the soonest refill or payday, today included. */
  days: number; next: Day;
  /** What the spending accounts held right after their last refills, when every one of them is known. */
  startCents: Cents | null;
  counted: LiveAccount[]; missing: LiveAccount[];
  /** Bills still due before money comes in, paid from the counted accounts, taken out first. */
  billsCents: Cents;
  /** Each counted account's share of the math. */
  pieces: RoomPiece[];
}
export interface RoomPiece { l: LiveAccount; cents: Cents; billsCents: Cents; days: number; perDayCents: Cents }

/** Unpaid bills due from one day up to (not including) another, soonest first. */
export function billsBetween(data: BudgetData, from: Day, to: Day): BillDue[] {
  const out: BillDue[] = [];
  const first = monthOf(from);
  for (let i = 0; i < 4; i++) {
    const m = addMonths(first, i);
    if (`${m}-01` >= to) break;
    for (const b of billsForMonth(data, m, from)) {
      if (b.due < from || b.due >= to || b.status === 'paid' || data.settings.billsPaid?.[b.bill.id] === m) continue;
      if (m === first && billPaymentMatch(data, b.bill, from, [b.bill.accountId])) continue;
      out.push(b);
    }
  }
  return out.sort((a, b) => a.due.localeCompare(b.due) || b.bill.amountCents - a.bill.amountCents);
}

/** Which accounts count toward today's limit: the ones picked in settings, or every Spending account. */
export function roomAccounts(data: BudgetData, day: Day): LiveAccount[] {
  const all = liveAccounts(data, day);
  const pick = data.settings.room?.accounts ?? [];
  const picked = pick.length ? all.filter((l) => pick.includes(l.account.id)) : [];
  return picked.length ? picked : ofKind(all, 'spending');
}

/**
 * What you can spend each day: what the counted accounts hold, less bills still due from them before money comes in,
 * spread over the days until then. With paydays set, every account runs to the next payday; without, each runs to its own refill.
 */
export function todaysRoom(data: BudgetData, day: Day): Room | null {
  const pool = roomAccounts(data, day);
  if (!pool.length) return null;
  const counted = pool.filter((l) => l.cents !== null);
  let pay = payLook(data.settings.pay, day);
  // Payday today: that money is already in, so the stretch runs to the payday after.
  if (pay && pay.days === 0) pay = payLook(data.settings.pay, addDays(day, 1));
  const minus = data.settings.room?.minusBills ?? true;
  const pieces: RoomPiece[] = counted.map((l) => {
    const next = pay?.next ?? l.refill?.next ?? `${addMonths(monthOf(day), 1)}-01`;
    const days = Math.max(1, pay ? daysBetween(day, pay.next) : l.refill?.days ?? daysToGo(day));
    const cents = Math.max(l.cents!, 0);
    const due = minus ? sum(billsBetween(data, day, next).filter((b) => b.bill.accountId === l.account.id).map((b) => b.bill.amountCents)) : 0;
    const billsCents = Math.min(due, cents);
    return { l, cents, billsCents, days, perDayCents: divCents(cents - billsCents, days) };
  });
  const soonest = counted.map((l) => l.refill!).filter(Boolean).sort((a, b) => a.next.localeCompare(b.next))[0];
  const next = pay?.next ?? soonest?.next ?? `${addMonths(monthOf(day), 1)}-01`;
  const starts = counted.map((l) => l.refill?.startCents ?? null);
  const startCents = counted.length && starts.every((c) => c !== null) ? sum(starts as Cents[]) : null;
  return {
    perDayCents: sum(pieces.map((p) => p.perDayCents)), totalCents: sum(pieces.map((p) => p.cents)),
    days: pay ? Math.max(1, daysBetween(day, pay.next)) : soonest?.days ?? daysToGo(day), next,
    startCents, counted, missing: pool.filter((l) => l.cents === null), billsCents: sum(pieces.map((p) => p.billsCents)), pieces,
  };
}

export interface ScoreLook { name: string; targetCents: Cents; cents: Cents; share: number; leftCents: Cents; account: Account; done: boolean }

/** Next score: how close the one thing you're saving for is, from what sits in its account. */
export function scoreLook(data: BudgetData, day: Day): ScoreLook | null {
  const g = data.settings.score;
  if (!g || !g.name.trim() || g.targetCents <= 0) return null;
  const a = data.accounts.find((x) => x.id === g.accountId);
  if (!a) return null;
  const cents = Math.max(0, liveAccount(data, a, day).cents ?? 0);
  return { name: g.name.trim(), targetCents: g.targetCents, cents, share: Math.min(1, cents / g.targetCents), leftCents: Math.max(0, g.targetCents - cents), account: a, done: cents >= g.targetCents };
}

export const RING_LABEL: Record<RingKind, string> = { pace: 'Pace', tier: 'To next tier', left: 'Left since payday', spare: 'Spare after bills', none: 'No ring' };

/** What an account's ring shows: your pick, or what's left for spending, the next tier for savings, spare for bills.
 *  Pace is set aside for now (its colors weren't reading right), so an old Pace pick shows what's left instead. */
export function ringKindFor(data: BudgetData, a: Account, kind: AccountKind): RingKind {
  const pick = data.settings.rings?.[a.id];
  if (pick === 'pace') return 'left';
  if (pick) return pick;
  return kind === 'spending' ? 'left' : kind === 'savings' ? 'tier' : kind === 'bills' ? 'spare' : 'none';
}

export interface PaceLook { start: Day; end: Day; startCents: Cents; moneyShare: number; timeShare: number; onPace: boolean; aheadCents: Cents }

/**
 * Pace: how much of the money is left next to how much of the time is left, from the last payday (or the end of last month)
 * to the next payday (or the end of this month). On pace while the money left keeps up with the days left.
 */
export function paceLook(data: BudgetData, day: Day, l: LiveAccount): PaceLook | null {
  if (l.cents === null) return null;
  let p = payLook(data.settings.pay, day);
  if (p && p.days === 0) p = payLook(data.settings.pay, addDays(day, 1));
  const start = p ? p.prev : addDays(`${monthOf(day)}-01`, -1);
  const end = p ? p.next : `${addMonths(monthOf(day), 1)}-01`;
  let startCents = balanceOn(data, l.account.id, start)?.cents ?? 0;
  // Money that came in after the period started (a late paycheck, a transfer in) counts as part of the start.
  if (l.refill?.last && l.refill.last > start && l.refill.last <= day && l.refill.startCents) startCents = Math.max(startCents, l.refill.startCents);
  if (startCents <= 0) return null;
  const span = Math.max(1, daysBetween(start, end));
  const timeShare = Math.min(1, Math.max(0, daysBetween(day, end) / span));
  const moneyShare = Math.min(1, Math.max(0, l.cents / startCents));
  const aheadCents = Math.round(startCents * timeShare) - l.cents;
  return { start, end, startCents, moneyShare, timeShare, onPace: moneyShare >= timeShare - 0.03, aheadCents };
}

/** The per-day math in words: "$436 in Joint Checking and Matts Personal, less $89 of bills due, over 19 days." */
export function roomMath(data: BudgetData, r: Room): string {
  if (!r.pieces.length) return '';
  const names = (ps: RoomPiece[]) => {
    const n = ps.map((p) => nick(data, p.l.account));
    return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : n[0];
  };
  const one = (ps: RoomPiece[]) => {
    const cents = sum(ps.map((p) => p.cents));
    const bills = sum(ps.map((p) => p.billsCents));
    const d = ps[0].days;
    return `${fmt(cents)} in ${names(ps)}${bills ? `, less ${fmt(bills)} of bills due,` : ''} over ${d} ${d === 1 ? 'day' : 'days'}`;
  };
  if (r.pieces.every((p) => p.days === r.pieces[0].days)) return `${one(r.pieces)} is ${fmtExact(r.perDayCents)} a day.`;
  return `${r.pieces.map((p) => `${one([p])} (${fmtExact(p.perDayCents)} a day)`).join(', plus ')}.`;
}

/** How far through the stretch between refills you are, 0 to 1, for the even-pace marker. */
export function stretchLeft(r: Refill | null, day: Day): number {
  if (r?.last) { const span = daysBetween(r.last, r.next); return span > 0 ? Math.min(1, daysBetween(day, r.next) / span) : 0; }
  return daysToGo(day) / daysInMonth(monthOf(day));
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);

/** A bank payment this month that looks like this bill: a close amount and, unless the amount is exact, a shared word. */
export function billPaymentMatch(data: BudgetData, bill: Bill, day: Day, accountIds: string[]): boolean {
  const month = monthOf(day);
  const name = words(bill.name);
  return data.transactions.some((t) => {
    if (!accountIds.includes(t.accountId) || monthOf(t.date) !== month || t.amountCents >= 0 || t.kind === 'adjustment') return false;
    if (t.billId === bill.id) return true;
    const amt = -t.amountCents;
    const exact = Math.abs(amt - bill.amountCents) <= 50;
    const close = Math.abs(amt - bill.amountCents) <= Math.max(200, bill.amountCents * (bill.isEstimate ? 0.35 : 0.05));
    const desc = words(t.description);
    return exact || (close && name.some((w) => desc.some((d) => d.startsWith(w) || w.startsWith(d))));
  });
}

export interface BillsLeft { accounts: LiveAccount[]; balanceCents: Cents | null; due: BillDue[]; dueCents: Cents; cushionCents: Cents | null; paidCount: number }

/**
 * Bills still to come this month, against the bills accounts. Bills already due are taken as paid,
 * because the live balance already shows them, and so are any that match a bank payment or that you marked paid.
 */
export function billsLeft(data: BudgetData, day: Day): BillsLeft | null {
  const accounts = ofKind(liveAccounts(data, day), 'bills');
  if (!accounts.length) return null;
  const ids = accounts.map((l) => l.account.id);
  const month = monthOf(day);
  const all = billsForMonth(data, month, day);
  const due = all.filter((b) => b.due >= day && b.status !== 'paid' && data.settings.billsPaid?.[b.bill.id] !== month && !billPaymentMatch(data, b.bill, day, ids));
  const known = accounts.filter((l) => l.cents !== null);
  const balanceCents = known.length ? sum(known.map((l) => l.cents!)) : null;
  const dueCents = sum(due.map((b) => b.bill.amountCents));
  return { accounts, balanceCents, due, dueCents, cushionCents: balanceCents === null ? null : balanceCents - dueCents, paidCount: all.length - due.length };
}

/** What a month costs you: bills (yearly ones spread out) plus what usually leaves your spending accounts in a month. */
export function monthlyCost(data: BudgetData, day: Day): Cents {
  const bills = sum(data.bills.filter((b) => b.active).map((b) => (b.frequency === 'yearly' ? Math.round(b.amountCents / 12) : b.amountCents)));
  const ids = new Set(ofKind(liveAccounts(data, day), 'spending').map((l) => l.account.id));
  const from = addDays(day, -90);
  const out = data.transactions.filter((t) => ids.has(t.accountId) && t.amountCents < 0 && t.kind !== 'adjustment' && t.kind !== 'transfer' && t.date > from && t.date <= day);
  if (!out.length) return bills;
  const earliest = out.reduce((a, t) => (t.date < a ? t.date : a), out[0].date);
  const span = Math.max(14, Math.min(90, daysBetween(earliest, day) + 1));
  return bills + Math.round((-sum(out.map((t) => t.amountCents)) / span) * 30.4);
}

/** Below this a month's costs can't be real: the app just hasn't seen enough bills or spending yet. */
const MIN_MONTHLY_COST = 20000;

export interface SavingsHealth { accounts: LiveAccount[]; cents: Cents; growthCents: Cents | null; since: Day | null; costCents: Cents; months: number | null }

export function savingsHealth(data: BudgetData, day: Day): SavingsHealth | null {
  const accounts = ofKind(liveAccounts(data, day), 'savings');
  if (!accounts.length) return null;
  const known = accounts.filter((l) => l.cents !== null);
  const cents = sum(known.map((l) => l.cents!));
  const monthStart = `${monthOf(day)}-01`;
  const lastMonthEnd = addDays(monthStart, -1);
  let growth: Cents | null = null;
  let since: Day | null = null;
  for (const l of known) {
    // Compare with the end of last month, or with the first balance this month when that's all there is.
    const before = latestCheckin(data, l.account.id, lastMonthEnd);
    let base: Cents | null = null;
    let from: Day | null = null;
    if (before) { base = accountBalance(data, l.account.id, lastMonthEnd).cents; from = monthStart; }
    else {
      const first = data.checkins.filter((c) => c.accountId === l.account.id && c.date >= monthStart && c.date <= day).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))[0];
      if (first) { base = first.bankCents; from = first.date; }
    }
    if (base === null) continue;
    growth = (growth ?? 0) + (l.cents! - base);
    if (from !== null && (since === null || from > since)) since = from;
  }
  const costCents = monthlyCost(data, day);
  // With no bills entered and little spending seen, the cost guess is a few dollars and the months come out absurd, so say nothing.
  return { accounts, cents, growthCents: growth, since, costCents, months: costCents >= MIN_MONTHLY_COST ? cents / costCents : null };
}

export interface LiveAfford { ok: boolean | null; answer: string; tradeoffs: string[] }

/** Can I afford it, answered from the account's live balance. */
export function affordLive(data: BudgetData, day: Day, amountCents: Cents, accountId: string): LiveAfford {
  const ls = liveAccounts(data, day);
  const l = ls.find((x) => x.account.id === accountId);
  if (!l) return { ok: null, answer: 'Pick an account.', tradeoffs: [] };
  const name = nick(data, l.account);
  if (l.cents === null) return { ok: null, answer: `${name} isn't linked yet, so I can't see what's in it.`, tradeoffs: [] };
  const after = l.cents - amountCents;
  const days = l.refill?.days ?? daysToGo(day);
  const tradeoffs: string[] = [];
  if (after >= 0) {
    if (l.meta.kind === 'spending') {
      return { ok: true, answer: `Yes. ${name} drops to ${fmt(after)}, about ${fmtExact(divCents(after, days))} a day until ${shortDay(l.refill?.next ?? addDays(day, days))}.`, tradeoffs };
    }
    if (l.meta.kind === 'savings') {
      return { ok: true, answer: `Yes. ${name} drops to ${fmt(after)}.`, tradeoffs };
    }
    if (l.meta.kind === 'bills') {
      const b = billsLeft(data, day);
      if (b && b.dueCents > 0) {
        const spare = after - b.dueCents;
        if (spare < 0) return { ok: false, answer: `Not from ${name} right now. It holds ${fmt(l.cents)}, but ${fmt(b.dueCents)} of bills are still due, so you'd be ${fmt(-spare)} short for them.`, tradeoffs: coverFrom(data, ls, accountId, -spare) };
        return { ok: true, answer: `Yes. ${name} drops to ${fmt(after)}, which still covers the ${fmt(b.dueCents)} of bills due and leaves ${fmt(spare)}.`, tradeoffs };
      }
    }
    return { ok: true, answer: `Yes. ${name} has ${fmt(l.cents)}, leaving ${fmt(after)}.`, tradeoffs };
  }
  const short = -after;
  const answer = `Not from ${name} right now. It holds ${fmt(Math.max(l.cents, 0))}, so you'd be ${fmt(short)} short.`;
  if (l.refill?.lastCents && l.refill.learned) {
    tradeoffs.push(`Wait ${days} ${days === 1 ? 'day' : 'days'} until about ${shortDay(l.refill.next)}, when ${name} usually gets ${fmt(l.refill.lastCents)}.`);
  }
  tradeoffs.push(...coverFrom(data, ls, accountId, short));
  return { ok: false, answer, tradeoffs: tradeoffs.slice(0, 3) };
}

function coverFrom(data: BudgetData, ls: LiveAccount[], accountId: string, short: Cents): string[] {
  const out: string[] = [];
  for (const o of ls) {
    if (o.account.id === accountId || o.cents === null || (o.meta.kind !== 'spending' && o.meta.kind !== 'savings')) continue;
    if (o.cents >= short) out.push(`Cover the ${fmt(short)} from ${nick(data, o.account)}, which leaves ${fmt(o.cents - short)} there.`);
  }
  return out.slice(0, 3);
}

export function monthsText(m: number): string {
  if (m < 1) return `${Math.max(1, Math.round(m * 4))} ${Math.round(m * 4) === 1 ? 'week' : 'weeks'}`;
  if (m >= 24) return `${Math.floor(m / 12)} years`;
  const r = m >= 6 ? Math.round(m) : Math.round(m * 2) / 2;
  return `${r % 1 ? r.toFixed(1) : r} ${r === 1 ? 'month' : 'months'}`;
}

/** One sentence on how things stand, built from what you have. */
export function healthLine(data: BudgetData, day: Day): string {
  const parts: string[] = [];
  const b = billsLeft(data, day);
  const r = todaysRoom(data, day);
  if (b && b.cushionCents !== null) parts.push(b.due.length === 0 ? 'Every bill this month is behind you' : b.cushionCents >= 0 ? 'Bills are covered' : `Bills are ${fmt(-b.cushionCents)} short`);
  if (r && r.counted.length) parts.push(`you have ${fmtExact(r.perDayCents)} a day to spend`);
  if (!parts.length) return 'Link an account to see how things stand.';
  const first = parts[0][0].toUpperCase() + parts[0].slice(1);
  if (parts.length === 1) return `${first}.`;
  return `${[first, ...parts.slice(1, -1)].join(', ')}${parts.length > 2 ? ',' : ''} and ${parts[parts.length - 1]}.`;
}

export interface WishLook { wish: Wish; due: boolean; afford: LiveAfford; account?: Account }

export function wishLooks(data: BudgetData, day: Day): WishLook[] {
  return (data.settings.wishes ?? []).map((w) => ({
    wish: w, due: w.checkOn <= day, afford: affordLive(data, day, w.priceCents, w.accountId), account: data.accounts.find((a) => a.id === w.accountId),
  })).sort((a, b) => a.wish.checkOn.localeCompare(b.wish.checkOn));
}

// ---------- Balance over time ----------

export interface BalancePoint { day: Day; cents: Cents; estimated: boolean }

/**
 * Daily balances for the last n days, today included. From the first known balance on, each day is the real balance.
 * Days before it are rebuilt by walking back from that balance through the bank's transactions, as far back as they go,
 * and marked estimated. Bank sync records a balance every day it runs, so the real part grows on its own.
 */
export function balanceSeries(data: BudgetData, accountId: string, day: Day, n = 30): BalancePoint[] {
  const cks = data.checkins.filter((c) => c.accountId === accountId && c.date <= day);
  if (!cks.length) return [];
  const firstDay = cks.reduce((a, c) => (c.date < a ? c.date : a), cks[0].date);
  const firstCents = accountBalance(data, accountId, firstDay).cents;
  const before = data.transactions.filter((t) => t.accountId === accountId && t.kind !== 'adjustment' && t.date <= firstDay);
  const earliest = before.reduce<Day | null>((a, t) => (!a || t.date < a ? t.date : a), null);
  const from = earliest ? addDays(earliest, -1) : firstDay;
  const out: BalancePoint[] = [];
  for (let k = n - 1; k >= 0; k--) {
    const d = addDays(day, -k);
    if (d >= firstDay) out.push({ day: d, cents: accountBalance(data, accountId, d).cents, estimated: false });
    else if (d >= from) out.push({ day: d, cents: firstCents - sum(before.filter((t) => t.date > d).map((t) => t.amountCents)), estimated: true });
  }
  return out;
}

/** Several accounts added up day by day, over the days they all have. */
export function seriesTotal(data: BudgetData, ids: string[], day: Day, n = 30): BalancePoint[] {
  const all = ids.map((id) => balanceSeries(data, id, day, n)).filter((s) => s.length);
  if (!all.length) return [];
  const start = all.reduce((a, s) => (s[0].day > a ? s[0].day : a), all[0][0].day);
  const trimmed = all.map((s) => s.filter((p) => p.day >= start));
  return trimmed[0].map((p, k) => ({ day: p.day, cents: sum(trimmed.map((s) => s[k]?.cents ?? 0)), estimated: trimmed.some((s) => s[k]?.estimated) }));
}

// ---------- The tile grid ----------

export const COLS = 12;

export interface TileSpec { i: string; w: number; h: number; minW: number; minH: number }

/** Which tiles exist, given your accounts, with their default and smallest sizes. */
export function tileSpecs(data: BudgetData, day: Day): TileSpec[] {
  const ls = liveAccounts(data, day);
  const out: TileSpec[] = [];
  if (ofKind(ls, 'spending').length) out.push({ i: 'room', w: 4, h: 7, minW: 2, minH: 3 });
  const four = Object.values(fourAccounts(data)).filter((a): a is Account => !!a);
  const together = data.settings.fourTile !== false && four.length > 0;
  if (together) out.unshift({ i: 'four', w: 12, h: 4, minW: 4, minH: 3 });
  for (const l of ls) if (!together || !four.some((a) => a.id === l.account.id)) out.push({ i: `acct:${l.account.id}`, w: 3, h: 3, minW: 2, minH: 2 });
  if (ofKind(ls, 'bills').length) out.push({ i: 'bills', w: 4, h: 4, minW: 2, minH: 2 });
  if (ofKind(ls, 'savings').length) out.push({ i: 'savings', w: 4, h: 4, minW: 2, minH: 2 });
  if (ls.some((l) => l.meta.kind === 'spending' || l.meta.kind === 'savings')) out.push({ i: 'afford', w: 6, h: 5, minW: 3, minH: 3 });
  if (data.settings.features.wishlist) out.push({ i: 'wish', w: 3, h: 5, minW: 2, minH: 3 });
  out.push({ i: 'sync', w: 3, h: 5, minW: 2, minH: 2 });
  return out;
}

export function collides(a: TilePlace, b: TilePlace): boolean {
  return a.i !== b.i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** The first free spot, top to bottom and left to right. */
export function firstFit(placed: TilePlace[], i: string, w: number, h: number): TilePlace {
  for (let y = 0; ; y++) {
    for (let x = 0; x + w <= COLS; x++) {
      const p = { i, x, y, w, h };
      if (!placed.some((q) => collides(p, q))) return p;
    }
  }
}

/** Pushes tiles out of each other's way and floats them up, keeping the one you hold where you put it. */
export function settle(items: TilePlace[], heldId?: string): TilePlace[] {
  const held = items.find((t) => t.i === heldId);
  const rest = items.filter((t) => t.i !== heldId).sort((a, b) => a.y - b.y || a.x - b.x);
  const placed: TilePlace[] = held ? [{ ...held }] : [];
  for (const t of rest) {
    const p = { ...t, x: Math.max(0, Math.min(t.x, COLS - t.w)) };
    while (placed.some((q) => collides(p, q))) p.y++;
    while (p.y > 0 && !placed.some((q) => collides({ ...p, y: p.y - 1 }, q))) p.y--;
    placed.push(p);
  }
  if (held) {
    const f = placed[0];
    while (f.y > 0 && !placed.some((q) => q !== f && collides({ ...f, y: f.y - 1 }, q))) f.y--;
  }
  return placed;
}

/** Your saved layout for the tiles that exist now. New tiles find a free spot and removed ones drop out. */
export function layoutFor(specs: TileSpec[], saved: TilePlace[]): TilePlace[] {
  const placed: TilePlace[] = [];
  for (const s of saved) {
    const spec = specs.find((x) => x.i === s.i);
    if (spec) placed.push({ ...s, w: Math.max(spec.minW, Math.min(s.w, COLS)), h: Math.max(spec.minH, s.h) });
  }
  // The four-account tile is new to an arranged dashboard: give it the top row and slide the rest down.
  const four = specs.find((x) => x.i === 'four');
  if (four && placed.length && !placed.some((p) => p.i === 'four')) placed.unshift({ i: 'four', x: 0, y: 0, w: COLS, h: four.h });
  const settled = settle(placed, placed[0]?.i === 'four' ? 'four' : undefined);
  for (const s of specs) if (!settled.some((p) => p.i === s.i)) settled.push(firstFit(settled, s.i, s.w, s.h));
  return settled;
}

export function defaultLayout(specs: TileSpec[]): TilePlace[] {
  return layoutFor(specs, []);
}

// ---------- Nicknames and tiers ----------

/** The name to show for an account: your nickname for it, or its own name. */
export function nick(data: BudgetData, a: Account): string {
  return data.settings.nicknames?.[a.id]?.trim() || a.name;
}

const tr = (name: string, dollars: number): Tier => ({ name, cents: dollars * 100 });
export const TIER_SETS: { id: string; label: string; list: Tier[] }[] = [
  { id: 'ramen', label: 'Ramen to yacht', list: [tr('Ramen Rich', 1000), tr('Couch Cushion King', 5000), tr('Shrimp Cocktail Tier', 10000), tr('Boat Shoes', 25000), tr('Yacht Mode', 50000)] },
  { id: 'stash', label: 'Stash puns', list: [tr('Stash Strapped', 500), tr('Stash Flow', 2500), tr('Stash Cow', 10000), tr('Stash Bash', 25000), tr('Stashionaire', 100000)] },
  { id: 'heist', label: 'The job', list: [tr('Pocket Change', 500), tr('Getaway Car', 2500), tr('The Score', 10000), tr('Inside Job', 25000), tr('The Big One', 75000)] },
  { id: 'goblin', label: 'Goblin hoard', list: [tr('Copper Pile', 500), tr('Silver Sack', 2500), tr('Gold Hoard', 10000), tr('Gem Vault', 25000), tr("Dragon's Bed", 100000)] },
];

/** The tier ladder in use: a preset, or your own once you've renamed or changed one. Always sorted by amount. */
export function tierList(data: BudgetData): Tier[] {
  const s = data.settings.tiers;
  const list = s?.set === 'custom' && s.list.length ? s.list : (TIER_SETS.find((x) => x.id === s?.set) ?? TIER_SETS[0]).list;
  return [...list].sort((a, b) => a.cents - b.cents);
}

export interface TierLook { list: Tier[]; cents: Cents; accounts: Account[]; reached: number; next: Tier | null; share: number }

/** How far up the ladder you are, measured on the accounts you chose (every savings account when you chose none). */
export function tierLook(data: BudgetData, day: Day): TierLook | null {
  const list = tierList(data);
  const chosen = (data.settings.tiers?.accounts ?? []).map((id) => data.accounts.find((a) => a.id === id)).filter((a): a is Account => !!a);
  const ls = chosen.length ? chosen.map((a) => liveAccount(data, a, day)) : ofKind(liveAccounts(data, day), 'savings');
  if (!ls.length || !list.length) return null;
  const cents = sum(ls.filter((l) => l.cents !== null).map((l) => l.cents!));
  let reached = -1;
  list.forEach((x, k) => { if (cents >= x.cents) reached = k; });
  const next = list[reached + 1] ?? null;
  const floor = reached >= 0 ? list[reached].cents : 0;
  const share = next ? Math.max(0, Math.min(1, (cents - floor) / (next.cents - floor))) : 1;
  return { list, cents, accounts: ls.map((l) => l.account), reached, next, share };
}
