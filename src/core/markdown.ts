// Markdown export for an Obsidian vault: one note per month plus an index note that links them.
// Frontmatter holds the numbers so Dataview queries work; the body reads like a monthly review.
// Notes are rewritten in place on each export, so the vault always has the latest numbers.

import { monthSummary, spendingByCategory, spendLines } from './budget';
import { type Cents, fmtExact, sum } from './money';
import { type Day, type Month, daysInMonth, dayInMonth, monthName, monthOf, shortDay } from './dates';
import type { BudgetData, Transaction } from './types';

export interface NoteFile { name: string; contents: string }

const noteName = (m: Month) => `Hoard ${m} ${monthName(m)}`;
const cell = (s: string) => s.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
const line = (s: string) => s.replace(/\r?\n/g, ' ').trim();
const yamlNum = (c: Cents) => (c / 100).toFixed(2);
const money = fmtExact;

/** The months worth a note: any with entries, plus the current one, newest first, at most `limit`. */
export function exportMonths(data: BudgetData, todayDay: Day, limit = 24): Month[] {
  const set = new Set<Month>(data.transactions.map((t) => monthOf(t.date)));
  set.add(monthOf(todayDay));
  return [...set].filter((m) => m <= monthOf(todayDay)).sort().reverse().slice(0, limit);
}

export function monthNote(data: BudgetData, month: Month, todayDay: Day): string {
  const current = month === monthOf(todayDay);
  const asOf = current ? todayDay : dayInMonth(month, daysInMonth(month));
  const s = monthSummary(data, asOf);
  const close = data.closes.find((c) => c.month === month);
  const name = (id?: string | null) => data.accounts.find((a) => a.id === id)?.name ?? '';
  const txs = data.transactions.filter((t) => monthOf(t.date) === month).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const income = sum(txs.filter((t) => t.kind === 'income').map((t) => t.amountCents));
  const spent = s.living.spentCents + s.fun.spentCents;
  const savingsMove = close
    ? close.mainSweepCents + (close.livingAction === 'sweep' ? Math.max(0, close.livingLeftoverCents) : 0) + (close.funAction === 'sweep' ? Math.max(0, close.funLeftoverCents) : 0)
    : Math.max(0, s.main.sweepCents);

  const out: string[] = [
    '---',
    'type: hoard-month',
    `month: ${month}`,
    `income: ${yamlNum(income)}`,
    `living_allowance: ${yamlNum(s.living.allowanceCents)}`,
    `living_spent: ${yamlNum(s.living.spentCents)}`,
    `living_left: ${yamlNum(s.living.availableCents)}`,
    `fun_allowance: ${yamlNum(s.fun.allowanceCents)}`,
    `fun_spent: ${yamlNum(s.fun.spentCents)}`,
    `fun_left: ${yamlNum(s.fun.availableCents)}`,
    `savings_plan: ${yamlNum(s.main.planSavingsCents)}`,
    `savings_move: ${yamlNum(savingsMove)}`,
    `on_track: ${s.main.onTrack}`,
    `closed: ${!!close}`,
    `exported: ${todayDay}`,
    'tags: [hoard, budget]',
    '---',
    '',
    `# ${monthName(month)} ${month.slice(0, 4)}`,
    '',
    current ? `> ${line(s.headline)} ${line(s.subline)}` : close ? `> Closed with ${money(savingsMove)} to savings against a plan of ${money(s.main.planSavingsCents)}.` : `> ${money(spent)} spent from Living and Fun. Not closed yet.`,
    '',
    '## Stashes',
    '',
    '| Stash | Allowance | Carried in | Spent | Left |',
    '| --- | ---: | ---: | ---: | ---: |',
  ];
  for (const p of [s.living, s.fun]) {
    out.push(`| ${cell(p.name)} | ${money(p.allowanceCents)} | ${p.carryInCents ? money(p.carryInCents) : ''} | ${money(p.spentCents)} | ${money(p.availableCents)}${p.basis === 'estimated' ? ' (est.)' : ''} |`);
  }
  out.push('', '## Savings', '');
  if (close) {
    out.push(`- Moved from Main: ${money(close.mainSweepCents)}`);
    out.push(`- Living leftover: ${money(close.livingLeftoverCents)}, ${close.livingLeftoverCents < 0 ? 'carried as overspend' : close.livingAction === 'rollover' ? 'rolled over' : 'moved to savings'}`);
    out.push(`- Fun leftover: ${money(close.funLeftoverCents)}, ${close.funLeftoverCents < 0 ? 'carried as overspend' : close.funAction === 'rollover' ? 'rolled over' : 'moved to savings'}`);
  } else {
    out.push(`- Expected move at month end: about ${money(Math.max(0, s.main.sweepCents))} of ${money(s.main.planSavingsCents)} planned${s.main.onTrack ? ', on track' : ''}`);
    out.push(`- Buffer kept in Main: ${money(s.main.bufferCents)}`);
  }
  if (s.bills.length) {
    out.push('', '## Bills', '');
    for (const b of s.bills) out.push(`- [${b.status === 'paid' ? 'x' : ' '}] ${line(b.bill.name)} ${money(b.bill.amountCents)}${b.bill.isEstimate ? ' (estimate)' : ''}, due ${shortDay(b.due)}`);
  }
  const cats = [...spendingByCategory(data, month)].sort((a, b) => b[1] - a[1]);
  if (cats.length) {
    out.push('', '## By category', '', '| Category | Spent |', '| --- | ---: |');
    for (const [c, v] of cats) out.push(`| ${cell(c)} | ${money(v)} |`);
  }
  if (txs.length) {
    out.push('', '## Transactions');
    let lastDay = '';
    for (const t of txs) {
      if (t.date !== lastDay) { out.push('', `### ${shortDay(t.date)}`, ''); lastDay = t.date; }
      out.push(txLine(t, name));
      if (t.splits && t.splits.length > 1) {
        for (const l of spendLines(t)) out.push(`    - ${name(l.pot)} · ${line(l.category)} ${money(-l.amountCents)}`);
      }
    }
  }
  const checks = data.checkins.filter((c) => monthOf(c.date) === month).sort((a, b) => a.date.localeCompare(b.date));
  if (checks.length) {
    out.push('', '## Balance check-ins', '');
    for (const c of checks) out.push(`- ${shortDay(c.date)} ${name(c.accountId)}: ${money(c.bankCents)}${c.diffCents ? ` (off by ${money(c.diffCents)})` : ''}`);
  }
  out.push('', `[[Hoard]]`, '');
  return out.join('\n');
}

function txLine(t: Transaction, name: (id?: string | null) => string): string {
  const where = t.kind === 'transfer' ? 'transfer' : t.splits && t.splits.length > 1 ? `${name(t.accountId)} · split` : `${name(t.potAccountId ?? t.accountId)} · ${line(t.category)}`;
  const flags = [t.pending && 'pending', t.estimated && 'estimate'].filter(Boolean).join(', ');
  return `- ${line(t.description)} **${money(t.amountCents)}** · ${where}${flags ? ` (${flags})` : ''}`;
}

export function indexNote(data: BudgetData, months: Month[], todayDay: Day): string {
  const s = monthSummary(data, todayDay);
  const out = [
    '---',
    'type: hoard-index',
    `exported: ${todayDay}`,
    'tags: [hoard, budget]',
    '---',
    '',
    '# Hoard',
    '',
    `> ${line(s.headline)} ${line(s.subline)}`,
    '',
    '## Months',
    '',
    ...months.map((m) => {
      const c = data.closes.find((x) => x.month === m);
      return `- [[${noteName(m)}]]${c ? ' (closed)' : m === monthOf(todayDay) ? ' (this month)' : ''}`;
    }),
  ];
  if (s.goals.length) {
    out.push('', '## Goals', '');
    for (const g of s.goals) out.push(`- ${line(g.name)}: ${money(g.savedCents)}${g.targetCents ? ` of ${money(g.targetCents)} (${Math.round(g.share * 100)}%)` : ''}`);
  }
  out.push('', '## Plan', '', `- Take-home pay: ${money(s.plan.incomeCents)}`, `- Living: ${money(s.plan.livingCents)}`, `- Fun: ${money(s.plan.funCents)}`, `- Savings: ${money(s.plan.savingsCents)}`, `- Buffer in Main: ${money(s.plan.bufferCents)}`, '');
  return out.join('\n');
}

export function buildMarkdownExport(data: BudgetData, todayDay: Day, limit = 24): NoteFile[] {
  const months = exportMonths(data, todayDay, limit);
  return [
    { name: 'Hoard.md', contents: indexNote(data, months, todayDay) },
    ...months.map((m) => ({ name: `${noteName(m)}.md`, contents: monthNote(data, m, todayDay) })),
  ];
}
