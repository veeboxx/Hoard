import { createContext, useContext } from 'react';
import type { Day } from '../core/dates';

export type SettingsTab = 'accounts' | 'bills' | 'banks' | 'look';

export interface ClackActions {
  day: Day;
  syncing: boolean;
  lastSync: string | null;
  syncNow: () => void;
  settings: (tab?: SettingsTab) => void;
  toast: (msg: string) => void;
  celebrate: (title: string, line: string) => void;
}

export const ClackCtx = createContext<ClackActions | null>(null);
export function useClack(): ClackActions {
  const c = useContext(ClackCtx);
  if (!c) throw new Error('Clack context missing');
  return c;
}
