import { createContext, useContext } from 'react';
import type { Day } from '../core/dates';
import type { SplashInfo } from './heist';

export type SettingsTab = 'accounts' | 'bills' | 'banks' | 'game' | 'look' | 'tiers';

/** How the bank refresh is doing: when it last worked, and the problem if the latest try failed. */
export interface SyncHealth { lastOk: string | null; error: { at: string; message: string; signIn: boolean } | null }

export interface ClackActions {
  day: Day;
  syncing: boolean;
  lastSync: string | null;
  /** Goes up by one on each refresh you asked for, or one that moved a balance. */
  refreshed: number;
  health: SyncHealth;
  syncNow: () => void;
  settings: (tab?: SettingsTab) => void;
  toast: (msg: string) => void;
  celebrate: (title: string, line: string) => void;
  splash: (s: SplashInfo) => void;
}

export const ClackCtx = createContext<ClackActions | null>(null);
export function useClack(): ClackActions {
  const c = useContext(ClackCtx);
  if (!c) throw new Error('Clack context missing');
  return c;
}
