// Plaid in the app: opens Plaid Link, then keeps linked accounts current.
// Access tokens never reach this side; Rust keeps them in the Keychain.
import { today } from './core/dates';
import type { Transaction } from './core/types';
import { guessCategory } from './csv';
import { plaid, type PlaidAccount, type PlaidTxn } from './native';
import { store } from './store';

/**
 * Links a bank through Plaid's Hosted Link, in the default browser. Plaid Link inside the app can't open
 * banks that sign you in on their own website (OAuth), because the app's web view blocks the new window,
 * so the browser does that part. Hoard asks Plaid every few seconds whether the person finished.
 * Resolves with the new accounts, or null if they closed Link or stopped waiting.
 */
export async function linkBank(env: string, signal?: AbortSignal): Promise<PlaidAccount[] | null> {
  const { link_token } = await plaid.hostedLink(env);
  const until = Date.now() + 30 * 60 * 1000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 2500));
    if (signal?.aborted) return null;
    const r = await plaid.hostedStatus(env, link_token);
    if (r.state === 'done') {
      const all: PlaidAccount[] = [];
      for (const t of r.public_tokens) all.push(...(await plaid.exchange(env, t, r.institution)));
      return all;
    }
    if (r.state === 'exited') return null;
  }
  throw new Error('The bank link timed out after 30 minutes. Try Link a bank again.');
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
