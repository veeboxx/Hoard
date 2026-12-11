-- Month close-outs: what moved to savings and what rolled over, one row per month.
CREATE TABLE IF NOT EXISTS month_closes (
  month TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  main_sweep_cents INTEGER NOT NULL DEFAULT 0,
  living_leftover_cents INTEGER NOT NULL DEFAULT 0,
  fun_leftover_cents INTEGER NOT NULL DEFAULT 0,
  living_action TEXT NOT NULL DEFAULT 'sweep',
  fun_action TEXT NOT NULL DEFAULT 'sweep',
  transfer_ids TEXT,
  closed_at TEXT NOT NULL
);
