// Pure builders for the records a user action creates. The store persists what these return.

import type { Cents } from './money';
import type { Day } from './dates';
import { previewCheckin } from './budget';
import type { BudgetData, Checkin, Transaction } from './types';

let counter = 0;
export function newId(prefix = 'id'): string {
  counter += 1;
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${rnd}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export interface CheckinResult {
  checkin: Checkin;
  /** A separately labeled, reversible adjustment. Never categorized, never income. */
  adjustment?: Transaction;
}

/**
 * Balance Check-In: the bank balance becomes the new starting point.
 * Any difference is logged as an adjustment so it stays visible and can be undone.
 */
export function buildCheckin(data: BudgetData, accountId: string, bankCents: Cents, date: Day, createdAt = nowIso()): CheckinResult {
  const p = previewCheckin(data, accountId, bankCents, date);
  const checkin: Checkin = {
    id: newId('chk'),
    accountId,
    date,
    bankCents,
    expectedCents: p.expectedCents,
    diffCents: p.diffCents,
    status: p.within ? 'within' : 'review',
    createdAt,
  };
  let adjustment: Transaction | undefined;
  if (p.diffCents !== 0) {
    adjustment = {
      id: newId('tx'),
      accountId,
      date,
      amountCents: p.diffCents,
      description: p.within ? 'Check-in adjustment (close enough)' : 'Check-in adjustment (worth a look)',
      category: 'Adjustment',
      kind: 'adjustment',
      source: 'manual',
      pending: false,
      estimated: false,
      checkinId: checkin.id,
      createdAt,
    };
  }
  return { checkin, adjustment };
}

/** Both sides of a transfer between your own accounts. Transfers are never income or spending. */
export function buildTransfer(fromId: string, toId: string, amountCents: Cents, date: Day, description: string, createdAt = nowIso()): [Transaction, Transaction] {
  const a = newId('tx');
  const b = newId('tx');
  const base = { date, category: 'Transfer', kind: 'transfer' as const, source: 'manual' as const, pending: false, estimated: false, description, createdAt };
  return [
    { ...base, id: a, accountId: fromId, amountCents: -Math.abs(amountCents), pairId: b },
    { ...base, id: b, accountId: toId, amountCents: Math.abs(amountCents), pairId: a },
  ];
}

/** Pays a pot back for something another pot fronted, e.g. Fun pays Living for the game on a Target receipt. */
export function buildSettle(tx: Transaction, fromPotId: string, cents: Cents, date: Day, label: string, createdAt = nowIso()): [Transaction, Transaction] {
  const [a, b] = buildTransfer(fromPotId, tx.accountId, cents, date, label, createdAt);
  return [{ ...a, settlesId: tx.id }, { ...b, settlesId: tx.id }];
}
