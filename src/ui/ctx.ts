import { createContext, useContext } from 'react';
import type { Day } from '../core/dates';
import type { Transaction } from '../core/types';

export type ViewId = 'today' | 'inbox' | 'transactions' | 'accounts' | 'budget' | 'insights' | 'chat';
export const VIEWS: [ViewId, string][] = [
  ['today', 'Today'], ['inbox', 'To sort'], ['transactions', 'Transactions'], ['accounts', 'Accounts'],
  ['budget', 'Budget & bills'], ['insights', 'Insights'], ['chat', 'Ask your budget'],
];

export interface Actions {
  newTx: (prefill?: Partial<Transaction>) => void;
  editTx: (id: string) => void;
  splitTx: (id: string) => void;
  checkIn: (accountId?: string) => void;
  importCsv: () => void;
  receipt: (note?: { text: string; name?: string }) => void;
  settings: (section?: string) => void;
  go: (v: ViewId) => void;
  toast: (msg: string, undo?: boolean) => void;
  syncNow: () => void;
}

export interface Ctx { day: Day; act: Actions; narrow: boolean; syncing: boolean; lastSync: string | null }

export const AppCtx = createContext<Ctx | null>(null);
export function useApp(): Ctx {
  const c = useContext(AppCtx);
  if (!c) throw new Error('AppCtx missing');
  return c;
}
