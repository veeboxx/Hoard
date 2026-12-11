-- Hoard local database. All money is integer cents.
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
  tolerance_cents INTEGER NOT NULL DEFAULT 500,
  plaid_account_id TEXT, plaid_item_id TEXT, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS plans (
  month TEXT PRIMARY KEY, income_cents INTEGER NOT NULL, living_cents INTEGER NOT NULL,
  fun_cents INTEGER NOT NULL, savings_cents INTEGER NOT NULL, buffer_cents INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bills (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, amount_cents INTEGER NOT NULL, is_estimate INTEGER NOT NULL DEFAULT 0,
  due_day INTEGER NOT NULL, frequency TEXT NOT NULL DEFAULT 'monthly', due_month INTEGER,
  account_id TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL, date TEXT NOT NULL, amount_cents INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'Uncategorized',
  kind TEXT NOT NULL, source TEXT NOT NULL, pending INTEGER NOT NULL DEFAULT 0, estimated INTEGER NOT NULL DEFAULT 0,
  bill_id TEXT, checkin_id TEXT, pair_id TEXT, plaid_txn_id TEXT, import_hash TEXT, note TEXT,
  pot_account_id TEXT, splits TEXT, settles_id TEXT, to_sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tx_date ON transactions(date);
CREATE INDEX IF NOT EXISTS tx_account ON transactions(account_id);
CREATE UNIQUE INDEX IF NOT EXISTS tx_plaid ON transactions(plaid_txn_id) WHERE plaid_txn_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS checkins (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL, date TEXT NOT NULL, bank_cents INTEGER NOT NULL,
  expected_cents INTEGER NOT NULL, diff_cents INTEGER NOT NULL, status TEXT NOT NULL, auto INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, target_cents INTEGER NOT NULL, account_id TEXT NOT NULL,
  starting_cents INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS plaid_items (id TEXT PRIMARY KEY, institution TEXT, cursor TEXT);
