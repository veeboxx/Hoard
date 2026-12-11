// Hoard's read-only MCP server, and the command line the Siri Shortcuts use.
// It opens the budget file read-only and answers with the same math as the app. It never writes to it.
//
//   node hoard-mcp.mjs [--db path]                 MCP over stdio (Claude Desktop, Claude Code)
//   node hoard-mcp.mjs [--db path] afford 70 fun   one answer, for Shortcuts
//   node hoard-mcp.mjs [--db path] summary         today's headline
//   node hoard-mcp.mjs [--db path] receipt <text>  saves a dictated receipt as a note in Hoard's receipts
//                                                   folder (text can also come on stdin); the app imports it

import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { TABLES, type TableName, dataFromRows } from '../src/core/schema';
import { billsForMonth, canIAfford, insights, monthSummary, spendingByCategory, unsettledMoves, accountBalance } from '../src/core/budget';
import { fmt, fmtExact, toCents } from '../src/core/money';
import { addMonths, monthName, monthOf, today, type Day } from '../src/core/dates';
import type { BudgetData, Role } from '../src/core/types';
import { parseReceipt, planReceipt } from '../src/core/receipt';

const args = process.argv.slice(2);
const dbFlag = args.indexOf('--db');
const DB = dbFlag >= 0 ? args.splice(dbFlag, 2)[1] : process.env.HOARD_DB ?? join(homedir(), 'Library', 'Application Support', 'local.hoard.app', 'hoard.db');

function load(): BudgetData {
  if (!existsSync(DB)) throw new Error(`No budget file at ${DB}. Open Hoard once, or pass --db.`);
  const db = new DatabaseSync(DB, { readOnly: true } as ConstructorParameters<typeof DatabaseSync>[1]);
  try {
    const rows = {} as Record<TableName, Record<string, unknown>[]>;
    for (const n of Object.keys(TABLES) as TableName[]) {
      // A table added by a newer version may not exist yet until the app has opened the file once.
      try { rows[n] = db.prepare(`SELECT * FROM ${TABLES[n].table}`).all() as Record<string, unknown>[]; } catch { rows[n] = []; }
    }
    const settings = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
    return dataFromRows(rows, settings);
  } finally {
    db.close();
  }
}

const POTS = ['living', 'fun', 'savings', 'main'] as const;

function afford(amount: string, pot: string, day: Day = today()): string {
  const cents = toCents(amount);
  if (!cents || cents <= 0) return "I didn't catch the price. Try a number like 70.";
  const p = (POTS as readonly string[]).includes(pot.toLowerCase()) ? (pot.toLowerCase() as Role) : 'fun';
  const a = canIAfford(load(), day, cents, p);
  return [a.answer, ...a.tradeoffs, a.caution ?? ''].filter(Boolean).join(' ');
}

function summaryText(day: Day = today()): string {
  const d = load();
  const s = monthSummary(d, day);
  return [
    `${s.headline} ${s.subline}`,
    `Living: ${fmt(s.living.availableCents)} left (${fmtExact(s.living.perDayCents)} a day, ${s.living.basis}).`,
    `Fun: ${fmt(s.fun.availableCents)} left (${fmtExact(s.fun.perDayCents)} a day, ${s.fun.basis}).`,
    `Savings move at month end: about ${fmt(Math.max(s.main.sweepCents, 0))} against a plan of ${fmt(s.main.planSavingsCents)}.`,
    `Balances last checked: ${s.staleness.days === null ? 'never' : `${s.staleness.days} days ago`}.`,
  ].join('\n');
}

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

async function serve() {
  const mcp = new McpServer({ name: 'hoard', version: '0.1.0' }, {
    instructions: "Read-only access to the person's Hoard budget: four accounts (Main for income and bills, Living, Fun, Savings). Money is shown in dollars; 'estimated' means not confirmed by a recent balance check-in. This server cannot change anything.",
  });
  // A thin, loosely typed wrapper: the SDK's generic types are too deep for the compiler here.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Handler = (a: any) => Promise<ReturnType<typeof text>>;
  const server = { registerTool: (name: string, cfg: object, cb: Handler) => (mcp.registerTool as unknown as (n: string, c: object, h: Handler) => void).call(mcp, name, cfg, cb) };

  server.registerTool('month_summary', { title: 'Month summary', description: "This month at a glance: what's left in Living and Fun, per-day amounts, bills still due and the savings move.", inputSchema: {}, annotations: { readOnlyHint: true } },
    async () => text(summaryText()));

  server.registerTool('can_i_afford', {
    title: 'Can I afford it?',
    description: 'Whether a purchase fits this month, from which stash, what it leaves per day, and trade-offs if it does not fit.',
    inputSchema: { amount: z.number().positive().describe('Price in dollars'), pot: z.enum(POTS).default('fun').describe('Which stash it would come from: living, fun, savings or main') },
    annotations: { readOnlyHint: true },
  }, async ({ amount, pot }: { amount: number; pot: string }) => text(afford(String(amount), pot)));

  server.registerTool('upcoming_bills', { title: 'Upcoming bills', description: "This month's recurring bills with due dates and whether each is paid.", inputSchema: {}, annotations: { readOnlyHint: true } },
    async () => {
      const day = today();
      const b = billsForMonth(load(), monthOf(day), day);
      return text(b.map((x) => `${x.due}  ${x.bill.name}  ${fmtExact(x.bill.amountCents)}${x.bill.isEstimate ? ' (estimate)' : ''}  ${x.status}`).join('\n') || 'No bills set up.');
    });

  server.registerTool('list_transactions', {
    title: 'List transactions',
    description: 'Transactions in a date range, newest first. Split receipts show each part.',
    inputSchema: {
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD, default the 1st of this month'),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD, default today'),
      category: z.string().optional(),
      limit: z.number().int().min(1).max(500).default(100),
    },
    annotations: { readOnlyHint: true },
  }, async ({ from, to, category, limit }: { from?: string; to?: string; category?: string; limit: number }) => {
    const d = load();
    const day = today();
    const f = from ?? `${monthOf(day)}-01`;
    const t = to ?? day;
    const name = (id?: string | null) => d.accounts.find((a) => a.id === id)?.name ?? '';
    const rows = d.transactions
      .filter((x) => x.date >= f && x.date <= t)
      .filter((x) => !category || x.category.toLowerCase() === category.toLowerCase() || x.splits?.some((s) => s.category.toLowerCase() === category.toLowerCase()))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, limit)
      .map((x) => `${x.date}  ${x.description}  ${fmtExact(x.amountCents)}  ${name(x.accountId)}  ${x.splits?.length ? x.splits.map((s) => `[${name(s.potAccountId ?? x.accountId)} ${s.category} ${fmtExact(s.amountCents)}]`).join(' ') : `${x.category}${x.potAccountId ? ` → ${name(x.potAccountId)}` : ''}`}${x.pending ? ' (pending)' : ''}`);
    return text(rows.join('\n') || 'No transactions in that range.');
  });

  server.registerTool('spending_by_category', {
    title: 'Spending by category',
    description: 'Everyday spending by category for recent months (bills and savings left out).',
    inputSchema: { months: z.number().int().min(1).max(12).default(3) },
    annotations: { readOnlyHint: true },
  }, async ({ months }: { months: number }) => {
    const d = load();
    const m0 = monthOf(today());
    const out: string[] = [];
    for (let i = months - 1; i >= 0; i--) {
      const m = addMonths(m0, -i);
      const cats = [...spendingByCategory(d, m)].sort((a, b) => b[1] - a[1]);
      out.push(`${monthName(m)} ${m.slice(0, 4)}${i === 0 ? ' (so far)' : ''}: ${cats.map(([c, v]) => `${c} ${fmt(v)}`).join(', ') || 'nothing'}`);
    }
    return text(out.join('\n'));
  });

  server.registerTool('balances_and_goals', { title: 'Balances and goals', description: 'Each account balance with when it was last checked, savings goals, and stashes that still owe each other for split receipts.', inputSchema: {}, annotations: { readOnlyHint: true } },
    async () => {
      const d = load();
      const day = today();
      const s = monthSummary(d, day);
      const lines = d.accounts.map((a) => {
        const b = accountBalance(d, a.id, day);
        return `${a.name}: ${fmtExact(b.cents)} (${b.checkin ? `checked ${b.checkin.date}` : 'never checked, estimated'})`;
      });
      for (const g of s.goals) lines.push(`Goal ${g.name}: ${fmt(g.savedCents)}${g.targetCents ? ` of ${fmt(g.targetCents)}` : ''}`);
      for (const m of unsettledMoves(d)) lines.push(`${d.accounts.find((a) => a.id === m.from)?.name} owes ${d.accounts.find((a) => a.id === m.to)?.name} ${fmtExact(m.cents)} for ${m.tx.description}`);
      return text(lines.join('\n'));
    });

  server.registerTool('insights', { title: 'Insights', description: 'Where small changes would free up money, and anything running ahead of usual.', inputSchema: {}, annotations: { readOnlyHint: true } },
    async () => text(insights(load(), today()).map((i) => `${i.title}. ${i.body}`).join('\n') || 'Nothing to flag yet.'));

  await mcp.connect(new StdioServerTransport());
}

/** Saves the receipt as a Markdown note for the app to import. The budget file itself is never touched. */
function saveReceipt(words: string[]): string {
  let body = words.join(' ').trim();
  if (!body && !process.stdin.isTTY) body = readFileSync(0, 'utf8').trim();
  if (!body) return 'Say the store, each item with its price, and the total, like: Target, groceries 42.18, Zelda 59.99 for fun, total 110.57.';
  if (body.length > 20000) return 'That receipt is too long to save.';
  const day = today();
  const r = parseReceipt(body, day);
  if (!r.items.length) return "I didn't hear any prices. Say each item with its price, like Zelda 59.99.";
  const dir = join(dirname(DB), 'receipts');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  writeFileSync(join(dir, `receipt-${stamp}.md`), `---\ndate: ${r.date ?? day}\nsource: siri\n---\n${body}\n`, { flag: 'wx' });
  const plan = planReceipt(r);
  const byPot = (role: 'living' | 'fun') => -plan.splits.filter((x) => x.role === role).reduce((a, x) => a + x.amountCents, 0);
  const parts = [byPot('fun') && `${fmtExact(byPot('fun'))} to Fun`, byPot('living') && `${fmtExact(byPot('living'))} to Living`].filter(Boolean).join(' and ');
  const where = r.merchant ? ` from ${r.merchant}` : '';
  return `Saved the ${fmtExact(r.totalCents)} receipt${where}: ${parts}. It's waiting in Hoard to sort.${r.warnings.length ? ' ' + r.warnings[0] : ''}`;
}

async function main() {
  const [cmd, ...rest] = args;
  try {
    if (cmd === 'afford') { console.log(afford(rest[0] ?? '', rest[1] ?? 'fun')); return; }
    if (cmd === 'summary') { console.log(summaryText()); return; }
    if (cmd === 'receipt') { console.log(saveReceipt(rest)); return; }
    if (cmd === 'help' || cmd === '--help') { console.log('Usage: hoard-mcp.mjs [--db file] [afford <amount> <fun|living|savings> | summary | receipt <what you bought>]'); return; }
  } catch (e) {
    console.log(String(e instanceof Error ? e.message : e));
    process.exitCode = 1;
    return;
  }
  await serve();
}

main();
