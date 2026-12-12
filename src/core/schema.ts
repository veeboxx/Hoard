// Maps app records to SQLite rows. Shared by the app and the MCP server.
import type { BudgetData, Settings } from './types';
import { DEFAULT_SETTINGS } from './types';

type FieldType = 'text' | 'int' | 'bool' | 'opt' | 'json';
export interface TableSpec { table: string; key: string; fields: [string, FieldType][] }

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

export const TABLES = {
  accounts: { table: 'accounts', key: 'id', fields: [['id', 'text'], ['name', 'text'], ['role', 'text'], ['toleranceCents', 'int'], ['plaidAccountId', 'opt'], ['plaidItemId', 'opt'], ['sort', 'int']] },
  plans: { table: 'plans', key: 'month', fields: [['month', 'text'], ['incomeCents', 'int'], ['livingCents', 'int'], ['funCents', 'int'], ['savingsCents', 'int'], ['bufferCents', 'int']] },
  bills: { table: 'bills', key: 'id', fields: [['id', 'text'], ['name', 'text'], ['amountCents', 'int'], ['isEstimate', 'bool'], ['dueDay', 'int'], ['frequency', 'text'], ['dueMonth', 'opt'], ['accountId', 'text'], ['active', 'bool']] },
  transactions: { table: 'transactions', key: 'id', fields: [['id', 'text'], ['accountId', 'text'], ['date', 'text'], ['amountCents', 'int'], ['description', 'text'], ['category', 'text'], ['kind', 'text'], ['source', 'text'], ['pending', 'bool'], ['estimated', 'bool'], ['billId', 'opt'], ['checkinId', 'opt'], ['pairId', 'opt'], ['plaidTxnId', 'opt'], ['importHash', 'opt'], ['note', 'opt'], ['potAccountId', 'opt'], ['splits', 'json'], ['settlesId', 'opt'], ['toSort', 'bool'], ['createdAt', 'text']] },
  checkins: { table: 'checkins', key: 'id', fields: [['id', 'text'], ['accountId', 'text'], ['date', 'text'], ['bankCents', 'int'], ['expectedCents', 'int'], ['diffCents', 'int'], ['status', 'text'], ['auto', 'bool'], ['createdAt', 'text']] },
  closes: { table: 'month_closes', key: 'month', fields: [['month', 'text'], ['date', 'text'], ['mainSweepCents', 'int'], ['livingLeftoverCents', 'int'], ['funLeftoverCents', 'int'], ['livingAction', 'text'], ['funAction', 'text'], ['transferIds', 'json'], ['closedAt', 'text']] },
  goals: { table: 'goals', key: 'id', fields: [['id', 'text'], ['name', 'text'], ['targetCents', 'int'], ['accountId', 'text'], ['startingCents', 'int']] },
} satisfies Record<string, TableSpec>;

export type TableName = keyof typeof TABLES;

export function toRow(spec: TableSpec, rec: Record<string, unknown>): { cols: string[]; vals: unknown[] } {
  const cols: string[] = [];
  const vals: unknown[] = [];
  for (const [f, t] of spec.fields) {
    cols.push(snake(f));
    const v = rec[f];
    vals.push(t === 'bool' ? (v ? 1 : 0) : t === 'json' ? (v == null ? null : JSON.stringify(v)) : v === undefined ? null : v);
  }
  return { cols, vals };
}

export function fromRow(spec: TableSpec, row: Record<string, unknown>): Record<string, unknown> {
  const rec: Record<string, unknown> = {};
  for (const [f, t] of spec.fields) {
    const v = row[snake(f)];
    if (t === 'bool') rec[f] = Boolean(v);
    else if (t === 'int') rec[f] = Number(v ?? 0);
    else if (t === 'opt') rec[f] = v ?? null;
    else if (t === 'json') {
      try { rec[f] = v == null || v === '' ? null : JSON.parse(String(v)); } catch { rec[f] = null; }
    }
    else rec[f] = v == null ? '' : String(v);
  }
  return rec;
}

export function upsertSql(spec: TableSpec, rec: Record<string, unknown>): { sql: string; vals: unknown[] } {
  const { cols, vals } = toRow(spec, rec);
  const ph = cols.map((_, i) => `$${i + 1}`).join(', ');
  const upd = cols.filter((c) => c !== snake(spec.key)).map((c) => `${c} = excluded.${c}`).join(', ');
  return { sql: `INSERT INTO ${spec.table} (${cols.join(', ')}) VALUES (${ph}) ON CONFLICT(${snake(spec.key)}) DO UPDATE SET ${upd}`, vals };
}

/** Fills in anything newer than the saved settings, including each feature switch. */
export function normalizeSettings(saved: Partial<Settings> | null | undefined): Settings {
  return { ...DEFAULT_SETTINGS, ...(saved ?? {}), features: { ...DEFAULT_SETTINGS.features, ...(saved?.features ?? {}) }, hud: { ...DEFAULT_SETTINGS.hud, ...(saved?.hud ?? {}) }, sound: { ...DEFAULT_SETTINGS.sound, ...(saved?.sound ?? {}) } };
}

export function settingsFrom(rows: { key: string; value: string }[]): Settings {
  const r = rows.find((x) => x.key === 'settings');
  if (!r) return { ...DEFAULT_SETTINGS };
  try {
    return normalizeSettings(JSON.parse(r.value));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Build BudgetData from raw rows of each table. */
export function dataFromRows(rows: Record<TableName, Record<string, unknown>[]>, settingsRows: { key: string; value: string }[]): BudgetData {
  const conv = <T>(n: TableName) => rows[n].map((r) => fromRow(TABLES[n], r) as T);
  return {
    accounts: conv('accounts'),
    plans: conv('plans'),
    bills: conv('bills'),
    transactions: conv('transactions'),
    checkins: conv('checkins'),
    goals: conv('goals'),
    closes: rows.closes ? conv<import('./types').MonthClose>('closes').map((c) => ({ ...c, transferIds: c.transferIds ?? [] })) : [],
    settings: settingsFrom(settingsRows),
  };
}
