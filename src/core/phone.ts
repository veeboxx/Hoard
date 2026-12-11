// Purchases logged on the iPhone with a Shortcut. Each one is a small JSON (or text) file in a synced folder.
// The app reads them into To sort as hand-entered charges, so a later bank charge links to them instead of counting twice.
import { daysBetween, isValidDay, type Day } from './dates';
import type { Cents } from './money';
import type { BudgetData, Role, Transaction } from './types';

export interface PhoneEntry {
  amountCents: Cents;
  /** The stash as written on the phone, lowercased. Empty when none was given. */
  stash: string;
  note: string;
  date: Day;
}

export type PhoneParse = { ok: true; entry: PhoneEntry } | { ok: false; error: string };

/** Marks a transaction that came from a phone file, so the same file is never imported twice. */
export const PHONE_HASH = 'phone:';

const MAX_CENTS = 10_000_000; // $100,000: anything bigger is a typo.

/** "12.5", "$1,234.56", "12,50" (comma as the decimal mark), or a plain number. Returns cents, or null. */
export function parseAmount(v: unknown): Cents | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : null;
  if (typeof v !== 'string') return null;
  let s = v.trim().replace(/^[^\d.,-]+/, '').replace(/[^\d.,]+$/, '');
  if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  s = s.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(s)) return null;
  const c = Math.round(Number(s) * 100);
  return c > 0 ? c : null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A date from the phone: ISO ("2026-12-11T15:04:00-08:00" keeps its local day) or Shortcuts' "Dec 11, 2026 at 3:04 PM". */
export function parseDay(v: unknown, todayDay: Day): Day {
  if (typeof v !== 'string' || !v.trim()) return todayDay;
  const s = v.trim();
  let day: Day | null = null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) day = `${iso[1]}-${iso[2]}-${iso[3]}`;
  else {
    const t = Date.parse(s.replace(/\s+at\s+/i, ' '));
    if (!Number.isNaN(t)) { const d = new Date(t); day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  }
  if (!day || !isValidDay(day)) return todayDay;
  // A date in the future is a slip of the clock: count it today.
  return day > todayDay ? todayDay : day;
}

const clean = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/\s+/g, ' ').trim().slice(0, max);

const KEYS: Record<string, 'amount' | 'stash' | 'note' | 'date'> = {
  amount: 'amount', price: 'amount', total: 'amount', cost: 'amount',
  stash: 'stash', pot: 'stash', from: 'stash', account: 'stash',
  note: 'note', what: 'note', description: 'note', memo: 'note', for: 'note',
  date: 'date', when: 'date', time: 'date',
};

/** Pulls amount, stash, note and date out of a phone file: a JSON object, "key: value" lines, or one line like "12.50 fun coffee". */
export function parsePhoneEntry(text: string, todayDay: Day): PhoneParse {
  const raw: Partial<Record<'amount' | 'stash' | 'note' | 'date', unknown>> = {};
  const body = text.replace(/^﻿/, '').trim();
  if (!body) return { ok: false, error: 'The file is empty.' };
  let parsed = false;
  if (body.startsWith('{')) {
    try {
      const obj = JSON.parse(body) as unknown;
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        for (const [k, v] of Object.entries(obj)) { const key = KEYS[k.trim().toLowerCase()]; if (key && raw[key] === undefined) raw[key] = v; }
        parsed = true;
      }
    } catch { /* not JSON after all; try the other shapes */ }
    if (!parsed) return { ok: false, error: "The file looks like JSON but couldn't be read." };
  }
  if (!parsed) {
    const lines = body.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && l !== '---');
    for (const l of lines) {
      const m = /^[-*]?\s*([A-Za-z]+)\s*[:=]\s*(.*)$/.exec(l);
      const key = m && KEYS[m[1].toLowerCase()];
      if (key && raw[key] === undefined) { raw[key] = m![2]; parsed = true; }
    }
    if (!parsed && lines.length === 1) {
      // Shorthand: "12.50 fun coffee with Sam"
      const m = /^\$?\s*([\d.,]+)\s*(.*)$/.exec(lines[0]);
      if (m) {
        raw.amount = m[1];
        const [first, ...rest] = m[2].split(/\s+/);
        if (first && STASH_WORDS[first.toLowerCase()]) { raw.stash = first; raw.note = rest.join(' '); } else raw.note = m[2];
      }
    }
  }
  const amountCents = parseAmount(raw.amount);
  if (amountCents == null) return { ok: false, error: 'No amount found.' };
  if (amountCents > MAX_CENTS) return { ok: false, error: 'The amount is over $100,000, so it looks like a typo.' };
  return { ok: true, entry: { amountCents, stash: clean(raw.stash, 60).toLowerCase(), note: clean(raw.note, 200), date: parseDay(raw.date, todayDay) } };
}

const STASH_WORDS: Record<string, Role> = {
  living: 'living', everyday: 'living', bills: 'living',
  fun: 'fun', play: 'fun',
  savings: 'savings', saving: 'savings', save: 'savings',
  main: 'main', checking: 'main',
  investing: 'investing',
};

/** Which account the purchase came out of: a stash word, an account's own name, or Living when unsure. */
export function phoneAccount(data: BudgetData, stash: string): { accountId: string | undefined; known: boolean } {
  const byName = stash ? data.accounts.find((a) => a.name.trim().toLowerCase() === stash) : undefined;
  if (byName) return { accountId: byName.id, known: true };
  const role = STASH_WORDS[stash.split(/\s+/)[0] ?? ''];
  const byRole = role ? data.accounts.find((a) => a.role === role) : undefined;
  if (byRole) return { accountId: byRole.id, known: true };
  const fallback = data.accounts.find((a) => a.role === 'living') ?? data.accounts.find((a) => a.role === 'main') ?? data.accounts[0];
  return { accountId: fallback?.id, known: !stash };
}

/** The To sort entry for one phone file. Hand-entered, so bank sync links the real charge to it later. */
export function phoneTransaction(
  data: BudgetData, entry: PhoneEntry, opts: { key: string; id: string; createdAt: string; category: string },
): Transaction | null {
  const { accountId, known } = phoneAccount(data, entry.stash);
  if (!accountId) return null;
  const notes = ['Logged on iPhone.'];
  if (!known) notes.push(`The stash "${entry.stash}" didn't match one of yours, so it went to ${data.accounts.find((a) => a.id === accountId)?.name ?? 'the first account'}.`);
  return {
    id: opts.id,
    accountId,
    date: entry.date,
    amountCents: -entry.amountCents,
    description: entry.note || 'iPhone purchase',
    category: opts.category,
    kind: 'expense',
    source: 'manual',
    pending: false,
    estimated: false,
    importHash: PHONE_HASH + opts.key,
    note: notes.join(' '),
    toSort: true,
    createdAt: opts.createdAt,
  };
}

/** What makes a phone file the same file: its name and its exact contents (the Shortcut names every file Dictionary.json). */
export function phoneKey(fileName: string, text: string): string {
  let h = 0x811c9dc5;
  const s = fileName + '\n' + text.trim();
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return fileName.slice(0, 80) + '#' + h.toString(16).padStart(8, '0');
}

export const isPhoneEntry = (t: Transaction) => (t.importHash ?? '').startsWith(PHONE_HASH);

/** Already imported: the same file was read before (a move that failed, or the file synced back). */
export function alreadyImported(data: BudgetData, key: string): boolean {
  return data.transactions.some((t) => t.importHash === PHONE_HASH + key);
}

export interface BankRow { accountId: string; amountCents: Cents; date: Day; category: string }

/**
 * The hand-entered charge a new bank charge is for, so it's linked instead of counted twice.
 * First the same account and the exact amount within three days, closest first.
 * Then, for an eating-out charge only, one phone entry the bank charged up to 30% more for (a tip added after you logged it).
 */
export function findManualMatch(transactions: Transaction[], row: BankRow): { tx: Transaction; exact: boolean } | undefined {
  const open = transactions.filter((x) => !x.plaidTxnId && x.source !== 'plaid' && x.kind !== 'adjustment' && x.accountId === row.accountId);
  const gap = (x: Transaction) => Math.abs(daysBetween(x.date, row.date));
  const exact = open.filter((x) => x.amountCents === row.amountCents && gap(x) <= 3).sort((a, b) => gap(a) - gap(b))[0];
  if (exact) return { tx: exact, exact: true };
  if (row.amountCents >= 0 || row.category !== 'Eating out') return undefined;
  const bank = -row.amountCents;
  const tipped = open.filter((x) => isPhoneEntry(x) && x.amountCents < 0 && gap(x) <= 2 && bank > -x.amountCents && bank <= Math.round(-x.amountCents * 1.3));
  return tipped.length === 1 ? { tx: tipped[0], exact: false } : undefined;
}
