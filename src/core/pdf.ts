// Printable reports for "Export as PDF". Each builder returns one self-contained HTML page that the Mac
// app opens in a print window, where Save as PDF writes the file. Nothing leaves the Mac.
//
// Design: Kami's parchment system (github.com/tw93/kami, MIT): warm paper, one ink-blue accent,
// a serif for everything, hairline rules, tabular figures. Fonts are system serifs only
// (Charter ships with macOS; Georgia and Palatino are fallbacks), so no font files are bundled.

import { monthSummary, spendingByCategory, spendLines } from './budget';
import { closePreview, closeTotal, type PotAction } from './close';
import { type Day, type Month, addMonths, daysInMonth, dayInMonth, longDay, monthName, monthOf, shortDay } from './dates';
import { type Cents, fmt, fmtExact, sum } from './money';
import type { BudgetData, Transaction } from './types';

export type ReportKind = 'monthly' | 'close' | 'transactions';

export const REPORTS: { kind: ReportKind; name: string; blurb: string }[] = [
  { kind: 'monthly', name: 'Monthly report', blurb: 'Stashes, bills, spending by category and savings for one month.' },
  { kind: 'close', name: 'Close-out summary', blurb: 'What moved to savings, what rolled over, and how the next month starts.' },
  { kind: 'transactions', name: 'Transaction list', blurb: "Every entry for the month, with splits and totals by account." },
];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const m$ = (c: Cents) => esc(fmtExact(c));
const title = (m: Month) => `${monthName(m)} ${m.slice(0, 4)}`;

const CSS = `
  @page { size: letter; margin: 0.6in 0.7in 0.7in; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  :root {
    --parchment: #f5f4ed; --ivory: #faf9f5; --near-black: #141413; --dark-warm: #3d3d3a;
    --olive: #504e49; --stone: #6b6a64; --brand: #1B365D; --brand-tint: #EEF2F7;
    --border: #e8e6dc; --tag-bg: #E4ECF5; --warm: #8b4513; --warm-bg: #f0e0d8;
    --serif: Charter, "Bitstream Charter", Georgia, Palatino, "Times New Roman", serif;
  }
  html, body { background: var(--parchment); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @media print { html, body { background: #fff; } }
  @media screen { body { max-width: 8.5in; margin: 0 auto; padding: 0.6in 0.7in; } }
  body { color: var(--near-black); font-family: var(--serif); font-size: 10pt; line-height: 1.5; font-variant-numeric: tabular-nums; }
  strong, b { font-weight: 600; }
  .brand { font-size: 10pt; color: var(--brand); font-weight: 600; margin-bottom: 4pt; }
  header { display: flex; justify-content: space-between; align-items: flex-start; gap: 24pt; padding-bottom: 10pt; border-bottom: 0.5pt solid var(--border); margin-bottom: 14pt; }
  h1 { font-size: 26pt; font-weight: 500; line-height: 1.12; letter-spacing: -0.3pt; margin-bottom: 4pt; }
  .sub { color: var(--olive); max-width: 34em; }
  .big { text-align: right; padding-top: 4pt; white-space: nowrap; }
  .big b { display: block; font-size: 30pt; font-weight: 500; line-height: 1; letter-spacing: -0.5pt; color: var(--near-black); }
  .big span { display: block; font-size: 9pt; color: var(--stone); margin-top: 4pt; }
  .metrics { display: flex; gap: 18pt; padding: 7pt 0; margin-bottom: 6pt; border-top: 0.3pt dotted var(--border); border-bottom: 0.3pt dotted var(--border); }
  .metric { flex: 1; }
  .metric b { display: block; font-size: 17pt; font-weight: 500; color: var(--brand); line-height: 1.1; white-space: nowrap; }
  .metric span { font-size: 9pt; color: var(--olive); }
  h2 { font-size: 15pt; font-weight: 500; margin: 18pt 0 4pt; break-after: avoid; }
  p { margin: 0 0 8pt; }
  .note { font-size: 9pt; color: var(--stone); }
  table { width: 100%; border-collapse: collapse; font-size: 9.5pt; margin: 6pt 0; }
  th { text-align: left; font-weight: 600; color: var(--dark-warm); padding: 5pt 8pt; border-bottom: 0.6pt solid var(--border); }
  td { padding: 4.5pt 8pt; border-bottom: 0.25pt solid var(--border); vertical-align: top; }
  th:first-child, td:first-child { padding-left: 0; } th:last-child, td:last-child { padding-right: 0; }
  td.n, th.n { text-align: right; white-space: nowrap; }
  tr { break-inside: avoid; }
  tr.total td { font-weight: 600; border-top: 0.6pt solid var(--border); border-bottom: 0; }
  tr.sub td { color: var(--olive); font-size: 8.5pt; border-bottom-style: dotted; }
  tr.sub td:first-child + td { padding-left: 16pt; }
  tr.day td { padding-top: 9pt; font-weight: 600; color: var(--brand); border-bottom: 0.6pt solid var(--border); }
  table.list td { font-size: 9pt; padding-top: 2.5pt; padding-bottom: 2.5pt; }
  table.list tr.day td { padding-top: 7pt; }
  .tag { display: inline-block; background: var(--tag-bg); color: var(--brand); font-size: 8pt; padding: 0 5pt; border-radius: 3pt; margin-left: 4pt; }
  .tag.est { background: var(--warm-bg); color: var(--warm); }
  .meter { height: 5pt; background: var(--border); border-radius: 3pt; overflow: hidden; min-width: 80pt; margin-top: 5pt; }
  .meter i { display: block; height: 100%; background: var(--brand); }
  .callout { background: var(--ivory); padding: 8pt 12pt; border-radius: 3pt; margin: 10pt 0; break-inside: avoid; }
  .callout ul { margin: 2pt 0 0 14pt; }
  .callout li::marker { color: var(--brand); }
  .keep { break-inside: avoid; page-break-inside: avoid; }
  td.goal { white-space: nowrap; }
  footer { margin-top: 18pt; padding-top: 6pt; border-top: 0.3pt dotted var(--border); font-size: 9pt; color: var(--stone); display: flex; justify-content: space-between; gap: 12pt; }
`;

function page(docTitle: string, body: string, todayDay: Day, footNote: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(docTitle)}</title>
<meta name="generator" content="Hoard"><style>${CSS}</style></head>
<body>
${body}
<footer><span>Made with Hoard on ${esc(longDay(todayDay))}</span><span>${esc(footNote)}</span></footer>
</body></html>`;
}

const est = (on: boolean) => (on ? '<span class="tag est">est.</span>' : '');
const asOfFor = (m: Month, todayDay: Day) => (m === monthOf(todayDay) ? todayDay : m < monthOf(todayDay) ? dayInMonth(m, daysInMonth(m)) : `${m}-01`);

// ---------- Monthly report ----------

export function monthlyReport(data: BudgetData, month: Month, todayDay: Day): string {
  const asOf = asOfFor(month, todayDay);
  const current = month === monthOf(todayDay);
  const s = monthSummary(data, asOf);
  const close = data.closes.find((c) => c.month === month);
  const toSavings = close
    ? close.mainSweepCents + (close.livingAction === 'sweep' ? Math.max(0, close.livingLeftoverCents) : 0) + (close.funAction === 'sweep' ? Math.max(0, close.funLeftoverCents) : 0)
    : Math.max(0, s.main.sweepCents);
  const sub = current ? `${s.headline} ${s.subline}` : close ? `Closed with ${fmt(toSavings)} moved to savings against a plan of ${fmt(s.main.planSavingsCents)}.` : `Not closed out yet. About ${fmt(toSavings)} is set to move to savings.`;
  const spent = s.living.spentCents + s.fun.spentCents;
  const billsTotal = sum(s.bills.map((b) => b.bill.amountCents));

  const pots = [s.living, s.fun].map((p) => `<tr><td>${esc(p.name)}${est(p.basis === 'estimated')}</td><td class="n">${m$(p.allowanceCents)}</td><td class="n">${p.carryInCents ? m$(p.carryInCents) : ''}</td><td class="n">${m$(p.spentCents)}</td><td class="n"><b>${m$(p.availableCents)}</b></td><td class="n">${current && s.clock.daysLeft > 0 ? m$(p.perDayCents) : ''}</td></tr>`).join('');

  const bills = s.bills.map((b) => {
    const status = b.status === 'paid' ? 'Paid' : b.status === 'past-due' ? (current ? `Was due ${shortDay(b.due)}` : 'Not marked paid') : 'Due';
    return `<tr><td>${esc(b.bill.name)}${est(b.bill.isEstimate)}</td><td>${esc(shortDay(b.due))}</td><td>${esc(status)}</td><td class="n">${m$(b.bill.amountCents)}</td></tr>`;
  }).join('');

  const cats = [...spendingByCategory(data, month)].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const catMax = Math.max(1, ...cats.map(([, v]) => v));
  const catTotal = sum(cats.map(([, v]) => v));
  const catRows = cats.map(([c, v]) => `<tr><td style="width:30%">${esc(c)}</td><td><div class="meter"><i style="width:${((v / catMax) * 100).toFixed(1)}%"></i></div></td><td class="n">${m$(v)}</td></tr>`).join('');

  const goals = s.goals.map((g) => `<tr><td class="goal">${esc(g.name)}</td><td><div class="meter"><i style="width:${Math.min(100, g.share * 100).toFixed(1)}%"></i></div></td><td class="n">${m$(g.savedCents)}${g.targetCents ? ` of ${m$(g.targetCents)}` : ''}</td></tr>`).join('');

  const body = `
<header>
  <div><div class="brand">Hoard monthly report</div><h1>${esc(title(month))}</h1><div class="sub">${esc(sub)}</div></div>
  <div class="big"><b>${m$(toSavings)}</b><span>${close ? 'moved to savings' : 'to savings at month end'}</span></div>
</header>
<div class="metrics">
  <div class="metric"><b>${m$(s.living.availableCents)}</b><span>left in ${esc(s.living.name)}</span></div>
  <div class="metric"><b>${m$(s.fun.availableCents)}</b><span>left in ${esc(s.fun.name)}</span></div>
  <div class="metric"><b>${m$(spent)}</b><span>spent from both</span></div>
  <div class="metric"><b>${m$(s.billsDueCents)}</b><span>of bills still due</span></div>
</div>
<h2>Stashes</h2>
<table><thead><tr><th>Stash</th><th class="n">Allowance</th><th class="n">Carried in</th><th class="n">Spent</th><th class="n">Left</th><th class="n">${current ? 'A day' : ''}</th></tr></thead><tbody>${pots}</tbody></table>
<h2>Bills</h2>
${s.bills.length ? `<table><thead><tr><th>Bill</th><th>Due</th><th>Status</th><th class="n">Amount</th></tr></thead><tbody>${bills}<tr class="total"><td>Total</td><td></td><td></td><td class="n">${m$(billsTotal)}</td></tr></tbody></table>` : '<p class="note">No bills set up yet.</p>'}
<section class="keep">
    <h2>Spending by category</h2>
    ${cats.length ? `<table><tbody>${catRows}<tr class="total"><td>Total</td><td></td><td class="n">${m$(catTotal)}</td></tr></tbody></table>` : '<p class="note">Nothing spent yet this month.</p>'}
</section>
<section class="keep">
    <h2>Savings</h2>
    <table><tbody>
      <tr><td>Planned this month</td><td class="n">${m$(s.main.planSavingsCents)}</td></tr>
      <tr><td>${close ? 'Moved at close' : 'Expected at month end'}</td><td class="n"><b>${m$(toSavings)}</b></td></tr>
      <tr><td>Buffer kept in Main</td><td class="n">${m$(s.main.bufferCents)}</td></tr>
    </tbody></table>
    ${goals ? `<table><tbody>${goals}</tbody></table>` : ''}
</section>`;
  return page(`Hoard ${title(month)} report`, body, todayDay, 'Amounts marked est. are estimates until a balance check-in.');
}

// ---------- Close-out summary ----------

export function closeReport(data: BudgetData, month: Month, todayDay: Day, plan: { living: PotAction; fun: PotAction } = { living: 'rollover', fun: 'rollover' }): string {
  const close = data.closes.find((c) => c.month === month);
  const p = closePreview(data, month);
  const living = close ? { name: p.living.name, left: close.livingLeftoverCents, action: close.livingAction } : { name: p.living.name, left: p.living.leftoverCents, action: plan.living };
  const fun = close ? { name: p.fun.name, left: close.funLeftoverCents, action: close.funAction } : { name: p.fun.name, left: p.fun.leftoverCents, action: plan.fun };
  const mainSweep = close ? close.mainSweepCents : p.main.sweepCents;
  const total = close
    ? mainSweep + (living.action === 'sweep' ? Math.max(0, living.left) : 0) + (fun.action === 'sweep' ? Math.max(0, fun.left) : 0)
    : closeTotal(p, plan.living, plan.fun);
  const what = (x: { left: Cents; action: PotAction }) => (x.left < 0 ? 'Comes off next month' : x.action === 'sweep' ? 'Moved to savings' : 'Rolled over');
  const moved = (x: { left: Cents; action: PotAction }) => (x.action === 'sweep' && x.left > 0 ? x.left : 0);
  const next = monthSummary(data, `${nextMonth(month)}-01`);
  const carry = (x: { left: Cents; action: PotAction }) => (x.left < 0 ? x.left : x.action === 'rollover' ? x.left : 0);
  const notes = close ? [] : p.notes;
  const status = close ? `Closed on ${shortDay(close.closedAt.slice(0, 10))}. Money moved on ${shortDay(close.date)}.` : `Preview. ${monthName(month)} isn't closed yet, so this shows Living and Fun rolling over.`;

  const body = `
<header>
  <div><div class="brand">Hoard close-out summary</div><h1>${esc(title(month))}</h1><div class="sub">${esc(status)}</div></div>
  <div class="big"><b>${m$(total)}</b><span>to savings</span></div>
</header>
<h2>What moved</h2>
<table><thead><tr><th>From</th><th>What happened</th><th class="n">Leftover</th><th class="n">To savings</th></tr></thead><tbody>
  <tr><td>Main checking</td><td>Everything above the ${m$(p.main.bufferCents)} buffer</td><td class="n"></td><td class="n">${m$(mainSweep)}</td></tr>
  <tr><td>${esc(living.name)}</td><td>${esc(what(living))}</td><td class="n">${m$(living.left)}</td><td class="n">${m$(moved(living))}</td></tr>
  <tr><td>${esc(fun.name)}</td><td>${esc(what(fun))}</td><td class="n">${m$(fun.left)}</td><td class="n">${m$(moved(fun))}</td></tr>
  <tr class="total"><td>Total</td><td></td><td class="n"></td><td class="n">${m$(total)}</td></tr>
</tbody></table>
<p class="note">Your plan for the month was ${m$(p.main.planSavingsCents)} to savings. ${total >= p.main.planSavingsCents ? 'The close met it.' : `The close came in ${m$(p.main.planSavingsCents - total)} under it.`}</p>
${notes.length ? `<div class="callout"><b>Worth knowing</b><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>` : ''}
<h2>How ${esc(monthName(nextMonth(month)))} starts</h2>
<table><thead><tr><th>Stash</th><th class="n">Allowance</th><th class="n">Carried in</th><th class="n">Starts with</th></tr></thead><tbody>
  <tr><td>${esc(living.name)}</td><td class="n">${m$(next.plan.livingCents)}</td><td class="n">${m$(carry(living))}</td><td class="n"><b>${m$(next.plan.livingCents + carry(living))}</b></td></tr>
  <tr><td>${esc(fun.name)}</td><td class="n">${m$(next.plan.funCents)}</td><td class="n">${m$(carry(fun))}</td><td class="n"><b>${m$(next.plan.funCents + carry(fun))}</b></td></tr>
</tbody></table>
${p.living.basis === 'estimated' || p.fun.basis === 'estimated' || p.main.basis === 'estimated' ? '<p class="note">Some of these amounts are estimates because a balance wasn\'t checked in at month end.</p>' : ''}`;
  return page(`Hoard ${title(month)} close-out`, body, todayDay, 'Hoard records these moves. The money itself moves in your bank.');
}

const nextMonth = (m: Month): Month => addMonths(m, 1);

// ---------- Transaction list ----------

export function transactionsReport(data: BudgetData, month: Month, todayDay: Day): string {
  const name = (id?: string | null) => data.accounts.find((a) => a.id === id)?.name ?? '';
  const inMonth = data.transactions.filter((t) => monthOf(t.date) === month);
  const ids = new Set(inMonth.map((t) => t.id));
  // A transfer is two entries, one in each account: list it once, from the side the money left.
  const txs = inMonth
    .filter((t) => !(t.kind === 'transfer' && t.amountCents > 0 && t.pairId && ids.has(t.pairId)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const byId = new Map(inMonth.map((t) => [t.id, t]));
  const spend = new Map<string, Cents>();
  for (const t of txs) if (t.kind === 'expense') for (const l of spendLines(t)) spend.set(l.pot, (spend.get(l.pot) ?? 0) - l.amountCents);
  const income = sum(txs.filter((t) => t.kind === 'income').map((t) => t.amountCents));
  const out = sum(txs.filter((t) => t.kind === 'expense').map((t) => -t.amountCents));

  let rows = '';
  let lastDay = '';
  for (const t of txs) {
    if (t.date !== lastDay) { rows += `<tr class="day"><td colspan="4">${esc(longDay(t.date))}</td></tr>`; lastDay = t.date; }
    rows += txRow(t, name, t.pairId ? byId.get(t.pairId) : undefined);
    if (t.splits && t.splits.length > 1) {
      for (const l of spendLines(t)) rows += `<tr class="sub"><td></td><td>${esc(name(l.pot))}</td><td>${esc(l.category)}</td><td class="n">${m$(l.amountCents)}</td></tr>`;
    }
  }
  const potRows = [...spend].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1]).map(([id, v]) => `<tr><td>${esc(name(id) || 'Other')}</td><td class="n">${m$(v)}</td></tr>`).join('');

  const body = `
<header>
  <div><div class="brand">Hoard transaction list</div><h1>${esc(title(month))}</h1><div class="sub">${txs.length} ${txs.length === 1 ? 'entry' : 'entries'}${month === monthOf(todayDay) ? `, through ${esc(shortDay(todayDay))}` : ''}. Split receipts show each part under the charge.</div></div>
  <div class="big"><b>${m$(out)}</b><span>spent this month</span></div>
</header>
<div class="metrics">
  <div class="metric"><b>${m$(income)}</b><span>income</span></div>
  <div class="metric"><b>${m$(out)}</b><span>spending</span></div>
  <div class="metric"><b>${txs.filter((t) => t.kind === 'transfer').length}</b><span>moves between your accounts</span></div>
</div>
${txs.length ? `<table class="list"><thead><tr><th>Description</th><th>Account</th><th>Category</th><th class="n">Amount</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="note">No entries this month.</p>'}
${potRows ? `<h2>Spending by account</h2><table><tbody>${potRows}<tr class="total"><td>Total</td><td class="n">${m$(out)}</td></tr></tbody></table>` : ''}`;
  return page(`Hoard ${title(month)} transactions`, body, todayDay, 'Transfers move money between your own accounts and never count as spending.');
}

function txRow(t: Transaction, name: (id?: string | null) => string, pair?: Transaction): string {
  if (t.kind === 'transfer') {
    const [from, to] = t.amountCents < 0 ? [t.accountId, pair?.accountId] : [pair?.accountId, t.accountId];
    const route = from && to ? `${name(from)} to ${name(to)}` : name(t.accountId);
    return `<tr><td>${esc(t.description)}</td><td>${esc(route)}</td><td>Transfer</td><td class="n">${m$(pair ? Math.abs(t.amountCents) : t.amountCents)}</td></tr>`;
  }
  const stash = t.splits && t.splits.length > 1 ? `${name(t.accountId)}, split` : name(t.potAccountId ?? t.accountId);
  const cat = t.splits && t.splits.length > 1 ? 'Split' : t.category;
  const flags = `${t.pending ? '<span class="tag">pending</span>' : ''}${t.estimated ? '<span class="tag est">est.</span>' : ''}`;
  return `<tr><td>${esc(t.description)}${flags}</td><td>${esc(stash)}</td><td>${esc(cat)}</td><td class="n">${m$(t.amountCents)}</td></tr>`;
}

export function buildReport(kind: ReportKind, data: BudgetData, month: Month, todayDay: Day): string {
  if (kind === 'close') return closeReport(data, month, todayDay);
  if (kind === 'transactions') return transactionsReport(data, month, todayDay);
  return monthlyReport(data, month, todayDay);
}

export function reportFileName(kind: ReportKind, month: Month): string {
  const what = kind === 'monthly' ? 'report' : kind === 'close' ? 'close-out' : 'transactions';
  return `Hoard ${month} ${monthName(month)} ${what}.pdf`;
}
