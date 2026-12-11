import { describe, expect, it } from 'vitest';
import { buildClose, closePreview } from './close';
import { buildReport, reportFileName, REPORTS } from './pdf';
import { sampleData } from './sample';
import type { BudgetData } from './types';

const DAY = '2026-12-11';

function closed(data: BudgetData, month: string): BudgetData {
  const { close, transfers } = buildClose(closePreview(data, month), 'rollover', 'sweep', '2026-12-01T08:00:00.000Z');
  return { ...data, transactions: [...data.transactions, ...transfers], closes: [...data.closes, close] };
}

describe('PDF reports', () => {
  const data = sampleData(DAY);

  it('builds a full page for each report, with system serif fonts and no outside requests', () => {
    for (const r of REPORTS) {
      const html = buildReport(r.kind, data, '2026-12', DAY);
      expect(html.startsWith('<!doctype html>')).toBe(true);
      expect(html).toContain('December 2026');
      expect(html).toContain('Charter');
      expect(html).not.toMatch(/https?:\/\//);
      expect(html).not.toMatch(/<script|<link|@import|url\(/i);
    }
  });

  it('escapes anything typed in, so a description cannot add markup', () => {
    const bad = { ...data, transactions: [...data.transactions, { ...data.transactions[0], id: 'x', date: '2026-12-05', description: '<img src=x onerror=alert(1)> & co' }] };
    const html = buildReport('transactions', bad, '2026-12', DAY);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; co');
  });

  it('monthly report shows the stashes, bills and savings', () => {
    const html = buildReport('monthly', data, '2026-12', DAY);
    for (const s of ['Stashes', 'Bills', 'Spending by category', 'Savings', 'Living', 'Fun']) expect(html).toContain(s);
  });

  it('close-out labels an open month as a preview and a closed one with its date', () => {
    expect(buildReport('close', data, '2026-11', DAY)).toContain('Preview.');
    const html = buildReport('close', closed(data, '2026-11'), '2026-11', DAY);
    expect(html).toContain('Closed on');
    expect(html).toContain('Moved to savings');
    expect(html).toContain('How December starts');
  });

  it('transaction list counts entries and groups them by day', () => {
    const html = buildReport('transactions', data, '2026-12', DAY);
    const dec = data.transactions.filter((t) => t.date.startsWith('2026-12'));
    const pairs = dec.filter((t) => t.kind === 'transfer' && t.amountCents > 0 && t.pairId).length;
    expect(html).toContain(`${dec.length - pairs} entries`);
    expect(html).toContain('Main checking to Living');
    expect(html).toContain('class="day"');
  });

  it('names files plainly', () => {
    expect(reportFileName('close', '2026-11')).toBe('Hoard 2026-11 November close-out.pdf');
  });
});
