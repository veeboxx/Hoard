// Plaid in the app: opens Plaid Link, then keeps linked accounts current.
// Access tokens never reach this side; Rust keeps them in the Keychain.
import { today } from './core/dates';
import type { Transaction } from './core/types';
import { guessCategory } from './csv';
import { plaid, type PlaidAccount, type PlaidTxn } from './native';
import { store } from './store';

declare global {
  interface Window { Plaid?: { create(o: Record<string, unknown>): { open(): void; destroy(): void } } }
}

function loadLinkScript(): Promise<void> {
  if (window.Plaid) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
    s.onload = () => res();
    s.onerror = () => rej(new Error("Couldn't load Plaid Link. Check the internet connection."));
    document.head.appendChild(s);
  });
}

/** Opens Plaid Link. Resolves with the new item's accounts, or null if closed. */
export async function linkBank(env: string): Promise<PlaidAccount[] | null> {
  const token = await plaid.linkToken(env);
  await loadLinkScript();
  return new Promise((resolve, reject) => {
    const h = window.Plaid!.create({
      token,
      onSuccess: async (publicToken: string, meta: { institution?: { name?: string } }) => {
        try { resolve(await plaid.exchange(env, publicToken, meta?.institution?.name ?? null)); } catch (e) { reject(e); } finally { h.destroy(); }
      },
      onExit: (err: unknown) => { h.destroy(); if (err) reject(new Error('Plaid Link closed with an error.')); else resolve(null); },
    });
    h.open();
  });
}

const cents = (dollars: number) => Math.round(dollars * 100);

function toTx(p: PlaidTxn, accountId: string): Omit<Transaction, 'id' | 'createdAt'> {
  const amount = -cents(p.amount); // Plaid: positive means money out
  const pfc = (p.category ?? '').toUpperCase();
  const kind: Transaction['kind'] = pfc.startsWith('TRANSFER') ? 'transfer' : pfc === 'INCOME' ? 'income' : 'expense';
  const category = kind === 'income' ? 'Income' : kind === 'transfer' ? 'Transfer' : guessCategory(p.name, amount < 0 ? amount : -1);
  return { accountId, date: p.date, amountCents: amount, description: p.name, category, kind, source: 'plaid', pending: p.pending, estimated: false, plaidTxnId: p.transaction_id, pendingPlaidId: p.pending_transaction_id ?? null } as Omit<Transaction, 'id' | 'createdAt'>;
}

/** One refresh: new and changed transactions, then each linked balance becomes today's check-in. */
export async function syncAll(env: string): Promise<{ added: number }> {
  const data = store.data;
  const map = new Map(data.accounts.filter((a) => a.plaidAccountId).map((a) => [a.plaidAccountId!, a.id]));
  if (!map.size) return { added: 0 };
  const res = await plaid.sync(env);
  const rows = [...res.added, ...res.modified].filter((t) => map.has(t.account_id)).map((t) => toTx(t, map.get(t.account_id)!));
  const added = await store.applyPlaid(rows, res.removed);
  await plaid.commit(res.cursors);
  const accts = await plaid.accounts(env);
  const day = today();
  for (const a of accts) {
    const id = map.get(a.account_id);
    const bal = a.available ?? a.current;
    if (id && typeof bal === 'number') await store.autoCheckin(id, cents(bal), day);
  }
  return { added };
}
