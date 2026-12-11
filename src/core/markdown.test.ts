import { describe, expect, it } from 'vitest';
import { buildMarkdownExport } from './markdown';
import { sampleData } from './sample';

const DAY = '2026-12-11';

describe('Obsidian export', () => {
  const files = buildMarkdownExport(sampleData(DAY), DAY);
  const dec = files.find((f) => f.name === 'Hoard 2026-12 December.md')!;

  it('writes an index and one note per month, with plain file names', () => {
    expect(files[0].name).toBe('Hoard.md');
    expect(files.some((f) => f.name === 'Hoard 2026-11 November.md')).toBe(true);
    expect(files.every((f) => /^[\w .-]+\.md$/.test(f.name))).toBe(true);
    expect(files[0].contents).toContain('[[Hoard 2026-12 December]] (this month)');
  });

  it('puts the month\'s numbers in frontmatter for Dataview', () => {
    expect(dec.contents.startsWith('---\ntype: hoard-month\nmonth: 2026-12\n')).toBe(true);
    expect(dec.contents).toContain('living_left: 514.00');
    expect(dec.contents).toContain('fun_left: 325.00');
    expect(dec.contents).toContain('closed: false');
  });

  it('lists pots, bills and transactions in readable Markdown', () => {
    expect(dec.contents).toContain('| Living | $800.00 |');
    expect(dec.contents).toMatch(/- \[[ x]\] /);
    expect(dec.contents).toContain('## Transactions');
  });

  it('keeps table cells safe from pipes in descriptions', () => {
    const d = sampleData(DAY);
    d.transactions.push({ id: 'p', accountId: 'acc_fun', date: DAY, amountCents: -100, description: 'A | B', category: 'Games|X', kind: 'expense', source: 'manual', pending: false, estimated: false, createdAt: 'x' });
    const n = buildMarkdownExport(d, DAY).find((f) => f.name.includes('2026-12'))!;
    expect(n.contents).toContain('| Games\\|X |');
  });
});
