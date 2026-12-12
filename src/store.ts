// The app's data store: everything lives in memory for instant math, and every change is written
// straight to the local SQLite file (or to localStorage when running in a plain browser for development).

import { useSyncExternalStore } from 'react';
import { TABLES, type TableName, dataFromRows, normalizeSettings, upsertSql } from './core/schema';
import type { Account, Bill, BudgetData, Checkin, Goal, MonthClose, MonthPlan, Role, Settings, Split, Transaction } from './core/types';
import { DEFAULT_SETTINGS } from './core/types';
import { buildCheckin, buildSettle, buildTransfer, newId, nowIso } from './core/ops';
import { freshRows, importHash } from './core/budget';
import { fmtExact, type Cents } from './core/money';
import { alreadyImported, findManualMatch, phoneTransaction, type PhoneEntry } from './core/phone';
import { guessCategory } from './csv';
import { type Day, monthOf } from './core/dates';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export const DB_NAME = 'clack.db';

interface Adapter {
  loadAll(): Promise<BudgetData>;
  upsert(t: TableName, rec: object): Promise<void>;
  remove(t: TableName, key: string): Promise<void>;
  saveSettings(s: Settings): Promise<void>;
  replaceAll(d: BudgetData): Promise<void>;
}

const EMPTY: BudgetData = { accounts: [], plans: [], bills: [], transactions: [], checkins: [], goals: [], closes: [], settings: { ...DEFAULT_SETTINGS } };

class SqliteAdapter implements Adapter {
  private db: Promise<import('@tauri-apps/plugin-sql').default>;
  constructor() {
    this.db = import('@tauri-apps/plugin-sql').then((m) => m.default.load(`sqlite:${DB_NAME}`));
  }
  async loadAll() {
    const db = await this.db;
    const rows = {} as Record<TableName, Record<string, unknown>[]>;
    for (const n of Object.keys(TABLES) as TableName[]) rows[n] = await db.select(`SELECT * FROM ${TABLES[n].table}`);
    const settings = await db.select<{ key: string; value: string }[]>('SELECT key, value FROM settings');
    return dataFromRows(rows, settings);
  }
  async upsert(t: TableName, rec: object) {
    const db = await this.db;
    const { sql, vals } = upsertSql(TABLES[t], rec as Record<string, unknown>);
    await db.execute(sql, vals);
  }
  async remove(t: TableName, key: string) {
    const db = await this.db;
    const spec = TABLES[t];
    await db.execute(`DELETE FROM ${spec.table} WHERE ${spec.key === 'id' ? 'id' : spec.key} = $1`, [key]);
  }
  async saveSettings(s: Settings) {
    const db = await this.db;
    await db.execute("INSERT INTO settings (key, value) VALUES ('settings', $1) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(s)]);
  }
  async replaceAll(d: BudgetData) {
    const db = await this.db;
    for (const n of Object.keys(TABLES) as TableName[]) await db.execute(`DELETE FROM ${TABLES[n].table}`);
    for (const n of Object.keys(TABLES) as TableName[]) {
      for (const rec of d[n] as object[]) await this.upsert(n, rec);
    }
    await this.saveSettings(d.settings);
  }
}

class LocalAdapter implements Adapter {
  private key = 'clack-dev-data';
  private data: BudgetData = EMPTY;
  async loadAll() {
    try {
      const raw = localStorage.getItem(this.key);
      if (raw) { const d = JSON.parse(raw); this.data = { ...EMPTY, ...d, settings: normalizeSettings(d.settings) }; } else this.data = structuredClone(EMPTY);
    } catch {
      this.data = structuredClone(EMPTY);
    }
    return structuredClone(this.data);
  }
  private flush() {
    try { localStorage.setItem(this.key, JSON.stringify(this.data)); } catch { /* dev only */ }
  }
  async upsert(t: TableName, rec: object) {
    const k = TABLES[t].key as string;
    const list = this.data[t] as unknown as Record<string, unknown>[];
    const r = rec as Record<string, unknown>;
    const i = list.findIndex((x) => x[k] === r[k]);
    if (i >= 0) list[i] = { ...r }; else list.push({ ...r });
    this.flush();
  }
  async remove(t: TableName, key: string) {
    const k = TABLES[t].key as string;
    (this.data as unknown as Record<string, Record<string, unknown>[]>)[t] = (this.data[t] as unknown as Record<string, unknown>[]).filter((x) => x[k] !== key);
    this.flush();
  }
  async saveSettings(s: Settings) { this.data.settings = s; this.flush(); }
  async replaceAll(d: BudgetData) { this.data = structuredClone(d); this.flush(); }
}

type Listener = () => void;

class Store {
  data: BudgetData = EMPTY;
  ready = false;
  error: string | null = null;
  private adapter: Adapter = isTauri ? new SqliteAdapter() : new LocalAdapter();
  private listeners = new Set<Listener>();
  private undoStack: { label: string; run: () => Promise<void> }[] = [];

  subscribe = (l: Listener) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  getSnapshot = () => this.data;
  private emit() { this.data = { ...this.data }; for (const l of this.listeners) l(); }

  async init() {
    try {
      const d = await this.adapter.loadAll();
      this.data = { ...d, settings: normalizeSettings(d.settings) };
    } catch (e) {
      this.error = `Couldn't open the database: ${String(e)}`;
    }
    this.ready = true;
    this.emit();
  }

  get lastUndo() { return this.undoStack[this.undoStack.length - 1]?.label; }
  private pushUndo(label: string, run: () => Promise<void>) {
    this.undoStack.push({ label, run });
    if (this.undoStack.length > 30) this.undoStack.shift();
  }
  async undo() {
    const u = this.undoStack.pop();
    if (u) { await u.run(); this.emit(); }
  }

  private async put<T extends object>(t: TableName, rec: T, list: T[], key: keyof T) {
    const i = list.findIndex((x) => x[key] === rec[key]);
    if (i >= 0) list[i] = rec; else list.push(rec);
    await this.adapter.upsert(t, rec);
  }
  private async drop<T extends object>(t: TableName, list: T[], key: keyof T, value: string) {
    const i = list.findIndex((x) => x[key] === value);
    if (i >= 0) list.splice(i, 1);
    await this.adapter.remove(t, value);
  }

  // Transactions
  async saveTransaction(t: Transaction, withUndo = true) {
    const prev = this.data.transactions.find((x) => x.id === t.id);
    await this.put('transactions', t, this.data.transactions, 'id');
    // Editing one side of a transfer moves the other side with it, so both accounts still agree.
    const pair = t.kind === 'transfer' && t.pairId ? this.data.transactions.find((x) => x.id === t.pairId) : undefined;
    const pairBefore = pair ? { ...pair } : undefined;
    if (pair && (pair.amountCents !== -t.amountCents || pair.date !== t.date)) {
      await this.put('transactions', { ...pair, amountCents: -t.amountCents, date: t.date }, this.data.transactions, 'id');
    }
    if (withUndo) this.pushUndo(prev ? 'Edit transaction' : 'Add transaction', async () => {
      if (prev) await this.put('transactions', prev, this.data.transactions, 'id');
      else await this.drop('transactions', this.data.transactions, 'id', t.id);
      if (pairBefore) await this.put('transactions', pairBefore, this.data.transactions, 'id');
    });
    this.emit();
  }
  async deleteTransaction(id: string) {
    const t = this.data.transactions.find((x) => x.id === id);
    if (!t) return;
    const pair = t.pairId ? this.data.transactions.find((x) => x.id === t.pairId) : undefined;
    await this.drop('transactions', this.data.transactions, 'id', id);
    if (pair) await this.drop('transactions', this.data.transactions, 'id', pair.id);
    this.pushUndo('Delete transaction', async () => {
      await this.put('transactions', t, this.data.transactions, 'id');
      if (pair) await this.put('transactions', pair, this.data.transactions, 'id');
    });
    this.emit();
  }
  async addTransfer(fromId: string, toId: string, cents: Cents, date: Day, description: string) {
    const [a, b] = buildTransfer(fromId, toId, cents, date, description);
    await this.put('transactions', a, this.data.transactions, 'id');
    await this.put('transactions', b, this.data.transactions, 'id');
    this.pushUndo('Add transfer', async () => {
      await this.drop('transactions', this.data.transactions, 'id', a.id);
      await this.drop('transactions', this.data.transactions, 'id', b.id);
    });
    this.emit();
  }
  /** Adds new rows, skipping duplicates. Returns how many were added and skipped. */
  async importTransactions(rows: Omit<Transaction, 'id' | 'createdAt' | 'importHash'>[]) {
    let added = 0;
    const { fresh, skipped } = freshRows(this.data, rows);
    const ids: string[] = [];
    for (const r of fresh) {
      const t: Transaction = { ...r, id: newId('tx'), createdAt: nowIso(), importHash: importHash(r.accountId, r.date, r.amountCents, r.description) };
      if (t.kind === 'expense') { t.toSort = true; t.potAccountId = this.guessPot(t.accountId, t.category); }
      await this.put('transactions', t, this.data.transactions, 'id');
      ids.push(t.id);
      added++;
    }
    if (added) this.pushUndo(`Import ${added} transactions`, async () => {
      for (const id of ids) await this.drop('transactions', this.data.transactions, 'id', id);
    });
    this.emit();
    return { added, skipped };
  }
  /** One purchase logged on the iPhone. Returns false when that file was already imported. */
  async importPhoneEntry(key: string, entry: PhoneEntry): Promise<boolean> {
    if (alreadyImported(this.data, key)) return false;
    const t = phoneTransaction(this.data, entry, { key, id: newId('tx'), createdAt: nowIso(), category: entry.note ? guessCategory(entry.note, -entry.amountCents) : 'Uncategorized' });
    if (!t) return false;
    t.potAccountId = this.guessPot(t.accountId, t.category);
    await this.put('transactions', t, this.data.transactions, 'id');
    this.emit();
    return true;
  }
  /**
   * Plaid sync: add new, update changed, remove deleted.
   * A posted charge replaces its pending version in place, and a charge you already typed in by hand
   * (same account and amount within three days) is linked to it instead of counted twice.
   */
  async applyPlaid(rows: (Omit<Transaction, 'id' | 'createdAt'> & { pendingPlaidId?: string | null })[], removedPlaidIds: string[]) {
    let n = 0;
    // Removals first: when a pending charge posts under a new id, the entry you logged is freed from the old id
    // and can link to the posted one, instead of the posted charge being added as a second copy.
    // A removed pending charge that a posted row names is kept, so the posted row can replace it in place.
    const replaced = new Set(rows.map((r) => r.pendingPlaidId).filter(Boolean));
    for (const pid of removedPlaidIds) {
      if (replaced.has(pid)) continue;
      const t = this.data.transactions.find((x) => x.plaidTxnId === pid);
      if (t && t.source === 'plaid') await this.drop('transactions', this.data.transactions, 'id', t.id);
      else if (t) await this.put('transactions', { ...t, plaidTxnId: null }, this.data.transactions, 'id');
    }
    for (const { pendingPlaidId, ...r } of rows) {
      const existing = this.data.transactions.find((x) => x.plaidTxnId && (x.plaidTxnId === r.plaidTxnId || (pendingPlaidId && x.plaidTxnId === pendingPlaidId)));
      if (existing) {
        await this.put('transactions', { ...existing, plaidTxnId: r.plaidTxnId, amountCents: r.amountCents, date: r.date, pending: r.pending, description: existing.source === 'plaid' ? r.description : existing.description }, this.data.transactions, 'id');
        continue;
      }
      const hit = findManualMatch(this.data.transactions, r);
      if (hit) {
        const { tx: manual, exact } = hit;
        // A tip added after you logged it on the phone: the bank's amount wins, and the note says what you logged.
        const tipped = exact ? {} : { amountCents: r.amountCents, note: [manual.note, `You logged ${fmtExact(-manual.amountCents)}; the bank charged ${fmtExact(-r.amountCents)}.`].filter(Boolean).join(' ') };
        await this.put('transactions', { ...manual, ...tipped, plaidTxnId: r.plaidTxnId, pending: r.pending }, this.data.transactions, 'id');
        continue;
      }
      const t: Transaction = { ...r, id: newId('tx'), createdAt: nowIso(), toSort: r.kind === 'expense' && r.amountCents < 0, potAccountId: r.kind === 'expense' ? this.guessPot(r.accountId, r.category) : null };
      await this.put('transactions', t, this.data.transactions, 'id');
      n++;
    }
    this.emit();
    return n;
  }

  // Sorting: the inbox and splits
  async confirmSorted(id: string) {
    const t = this.data.transactions.find((x) => x.id === id);
    if (!t) return;
    await this.saveTransaction({ ...t, toSort: false }, false);
    this.pushUndo('Confirm', async () => { await this.put('transactions', t, this.data.transactions, 'id'); });
  }
  async confirmAll() {
    const items = this.data.transactions.filter((x) => x.toSort);
    for (const t of items) await this.put('transactions', { ...t, toSort: false }, this.data.transactions, 'id');
    this.pushUndo(`Confirm ${items.length}`, async () => { for (const t of items) await this.put('transactions', t, this.data.transactions, 'id'); });
    this.emit();
  }
  /** Count the whole charge against another pot (null = the account it was paid from). */
  async moveToPot(id: string, potAccountId: string | null, category?: string) {
    const t = this.data.transactions.find((x) => x.id === id);
    if (!t) return;
    const pot = potAccountId === t.accountId ? null : potAccountId;
    await this.saveTransaction({ ...t, potAccountId: pot, splits: null, category: category ?? t.category, toSort: false });
  }
  /** Break one receipt into parts. Lines must add up to the charge; the store fixes the last line if cents drift. */
  async splitTransaction(id: string, lines: Split[]) {
    const t = this.data.transactions.find((x) => x.id === id);
    if (!t) return;
    const clean = lines.filter((l) => l.amountCents !== 0);
    if (clean.length <= 1) {
      const only = clean[0];
      await this.saveTransaction({ ...t, splits: null, potAccountId: only?.potAccountId === t.accountId ? null : only?.potAccountId ?? t.potAccountId, category: only?.category ?? t.category, toSort: false });
      return;
    }
    const total = clean.reduce((a, l) => a + l.amountCents, 0);
    clean[clean.length - 1] = { ...clean[clean.length - 1], amountCents: clean[clean.length - 1].amountCents + (t.amountCents - total) };
    await this.saveTransaction({ ...t, splits: clean.map((l) => ({ ...l, potAccountId: l.potAccountId === t.accountId ? null : l.potAccountId })), toSort: false });
  }
  /** Record that one pot paid another back. The money still has to move in the bank; this just keeps the books in step. */
  async settleMove(tx: Transaction, fromPotId: string, cents: Cents, date: Day) {
    const from = this.data.accounts.find((a) => a.id === fromPotId)?.name ?? 'Stash';
    const to = this.data.accounts.find((a) => a.id === tx.accountId)?.name ?? 'stash';
    const [a, b] = buildSettle(tx, fromPotId, cents, date, `${from} pays ${to} back: ${tx.description}`);
    await this.put('transactions', a, this.data.transactions, 'id');
    await this.put('transactions', b, this.data.transactions, 'id');
    this.pushUndo('Pay back', async () => {
      await this.drop('transactions', this.data.transactions, 'id', a.id);
      await this.drop('transactions', this.data.transactions, 'id', b.id);
    });
    this.emit();
  }
  // Month close-out
  /** Record a month's close: the savings moves and what happens to each stash's leftover. The bank moves are still yours to make. */
  async closeMonth(close: MonthClose, transfers: Transaction[]) {
    if (this.data.closes.some((c) => c.month === close.month)) return;
    for (const t of transfers) await this.put('transactions', t, this.data.transactions, 'id');
    await this.put('closes', close, this.data.closes, 'month');
    this.pushUndo(`Close ${close.month}`, async () => this.reopenMonth(close.month, false));
    this.emit();
  }
  /** Take a close back: removes its transfers and the record, so the month can be closed again. */
  async reopenMonth(month: string, emit = true) {
    const c = this.data.closes.find((x) => x.month === month);
    if (!c) return;
    for (const id of c.transferIds) await this.drop('transactions', this.data.transactions, 'id', id);
    await this.drop('closes', this.data.closes, 'month', month);
    if (emit) this.emit();
  }
  /** Guess which pot a new charge belongs to, from its category. */
  guessPot(accountId: string, category: string): string | null {
    const funCats = ['Games', 'Books', 'Hobbies', 'Entertainment', 'Gadgets', 'Gifts'];
    const livingCats = ['Groceries', 'Eating out', 'Household', 'Clothing', 'Personal care', 'Pets', 'Gas & transit', 'Health'];
    const role: Role | null = funCats.includes(category) ? 'fun' : livingCats.includes(category) ? 'living' : null;
    const paidFrom = this.data.accounts.find((a) => a.id === accountId);
    if (!role || !paidFrom || (paidFrom.role !== 'living' && paidFrom.role !== 'fun')) return null;
    const pot = this.data.accounts.find((a) => a.role === role);
    return pot && pot.id !== accountId ? pot.id : null;
  }

  /** Plaid's balance becomes today's check-in for a linked account. One per account per day, refreshed in place. */
  async autoCheckin(accountId: string, bankCents: Cents, date: Day) {
    const today = this.data.checkins.filter((c) => c.accountId === accountId && c.date === date && c.auto);
    for (const c of today) await this.removeCheckin(c.id, false);
    const r = buildCheckin(this.data, accountId, bankCents, date);
    const checkin = { ...r.checkin, auto: true };
    await this.put('checkins', checkin, this.data.checkins, 'id');
    if (r.adjustment) await this.put('transactions', { ...r.adjustment, description: r.adjustment.description.replace('Check-in', 'Bank sync') }, this.data.transactions, 'id');
    this.emit();
  }

  // Check-ins
  async checkIn(accountId: string, bankCents: Cents, date: Day) {
    const r = buildCheckin(this.data, accountId, bankCents, date);
    await this.put('checkins', r.checkin, this.data.checkins, 'id');
    if (r.adjustment) await this.put('transactions', r.adjustment, this.data.transactions, 'id');
    this.pushUndo('Balance check-in', async () => this.removeCheckin(r.checkin.id, false));
    this.emit();
    return r;
  }
  async removeCheckin(id: string, emit = true) {
    await this.drop('checkins', this.data.checkins, 'id', id);
    for (const t of this.data.transactions.filter((x) => x.checkinId === id)) await this.drop('transactions', this.data.transactions, 'id', t.id);
    if (emit) this.emit();
  }
  async markReviewed(c: Checkin) {
    await this.put('checkins', { ...c, status: 'reviewed' }, this.data.checkins, 'id');
    this.emit();
  }

  // Setup records
  async saveAccount(a: Account) { await this.put('accounts', a, this.data.accounts, 'id'); this.emit(); }
  async deleteAccount(id: string) { await this.drop('accounts', this.data.accounts, 'id', id); this.emit(); }
  async saveBill(b: Bill) { await this.put('bills', b, this.data.bills, 'id'); this.emit(); }
  async deleteBill(id: string) {
    const b = this.data.bills.find((x) => x.id === id);
    await this.drop('bills', this.data.bills, 'id', id);
    if (b) this.pushUndo('Delete bill', async () => { await this.put('bills', b, this.data.bills, 'id'); });
    this.emit();
  }
  async markBillPaid(b: Bill, date: Day) {
    const t: Transaction = {
      id: newId('tx'), accountId: b.accountId, date, amountCents: -b.amountCents, description: b.name, category: 'Bills',
      kind: 'expense', source: 'manual', pending: false, estimated: b.isEstimate, billId: b.id, createdAt: nowIso(),
    };
    await this.saveTransaction(t);
  }
  async savePlan(p: MonthPlan) { await this.put('plans', p, this.data.plans, 'month'); this.emit(); }
  async saveGoal(g: Goal) { await this.put('goals', g, this.data.goals, 'id'); this.emit(); }
  async deleteGoal(id: string) { await this.drop('goals', this.data.goals, 'id', id); this.emit(); }
  async saveSettings(s: Settings) { this.data.settings = s; await this.adapter.saveSettings(s); this.emit(); }

  async replaceAll(input: BudgetData) {
    const d = { ...input, settings: normalizeSettings(input.settings) };
    await this.adapter.replaceAll(d);
    this.data = structuredClone(d);
    this.undoStack = [];
    this.emit();
  }

  /** Quick setup: the four accounts with the brief's example plan, ready to edit. */
  async setupFourAccounts(month: string) {
    const accs: Account[] = [
      { id: newId('acc'), name: 'Main checking', role: 'main', toleranceCents: 500, sort: 0 },
      { id: newId('acc'), name: 'Living', role: 'living', toleranceCents: 500, sort: 1 },
      { id: newId('acc'), name: 'Fun', role: 'fun', toleranceCents: 500, sort: 2 },
      { id: newId('acc'), name: 'Savings', role: 'savings', toleranceCents: 1000, sort: 3 },
    ];
    for (const a of accs) await this.put('accounts', a, this.data.accounts, 'id');
    await this.put('plans', { month, incomeCents: 0, livingCents: 80000, funCents: 50000, savingsCents: 0, bufferCents: 20000 }, this.data.plans, 'month');
    await this.put('goals', { id: newId('goal'), name: 'Emergency fund', targetCents: 0, accountId: accs[3].id, startingCents: 0 }, this.data.goals, 'id');
    this.emit();
  }
}

export const store = new Store();

export function useData(): BudgetData {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

export function currentMonth(d: Day) { return monthOf(d); }
