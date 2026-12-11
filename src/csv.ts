// Bank CSV import. Handles quoted fields, a single amount column or separate debit/credit columns.
import { toCents, type Cents } from './core/money';
import { isValidDay, type Day } from './core/dates';

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export interface CsvMapping { date: number; description: number; amount: number; debit: number; credit: number; flip: boolean }

export function guessMapping(header: string[]): CsvMapping {
  const h = header.map((x) => x.toLowerCase().trim());
  const find = (...names: string[]) => h.findIndex((x) => names.some((n) => x === n || x.includes(n)));
  return {
    date: find('posted date', 'transaction date', 'date'),
    description: find('description', 'payee', 'merchant', 'name', 'memo'),
    amount: find('amount'),
    debit: find('debit', 'withdrawal'),
    credit: find('credit', 'deposit'),
    flip: false,
  };
}

/** Accepts YYYY-MM-DD, M/D/YYYY and M/D/YY. */
export function normalizeDate(s: string): Day | null {
  const t = s.trim();
  if (isValidDay(t)) return t;
  const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return isValidDay(d) ? d : null;
}

export interface CsvRow { date: Day; description: string; amountCents: Cents }

export function mapRows(rows: string[][], map: CsvMapping): { ok: CsvRow[]; bad: number } {
  const ok: CsvRow[] = [];
  let bad = 0;
  for (const r of rows) {
    const date = normalizeDate(r[map.date] ?? '');
    let amt: Cents | null = null;
    if (map.amount >= 0) amt = toCents(r[map.amount] ?? '');
    else {
      const d = map.debit >= 0 ? toCents(r[map.debit] ?? '') : null;
      const c = map.credit >= 0 ? toCents(r[map.credit] ?? '') : null;
      if (d !== null || c !== null) amt = (c ?? 0) - Math.abs(d ?? 0);
    }
    if (!date || amt === null) { bad++; continue; }
    ok.push({ date, description: (r[map.description] ?? '').trim() || 'Imported', amountCents: map.flip ? -amt : amt });
  }
  return { ok, bad };
}

/** Rough category guess from the description. Always editable afterwards. */
export function guessCategory(desc: string, amountCents: Cents): string {
  const d = desc.toLowerCase();
  if (amountCents > 0) return /payroll|salary|direct dep/.test(d) ? 'Income' : 'Uncategorized';
  const rules: [RegExp, string][] = [
    [/steam|nintendo|playstation|xbox|epic games|game/, 'Games'],
    [/doordash|uber eats|grubhub|restaurant|cafe|coffee|starbucks|pizza|taco|burger|sushi|chipotle|mcdonald/, 'Eating out'],
    [/safeway|kroger|trader joe|whole foods|grocery|costco|fred meyer|qfc|aldi|market/, 'Groceries'],
    [/shell|chevron|arco|exxon|76 |fuel|gas|transit|orca|lyft|uber/, 'Gas & transit'],
    [/netflix|spotify|hulu|disney|movie|theater|cinema|youtube/, 'Entertainment'],
    [/amazon|target|walmart|home depot|ikea/, 'Household'],
    [/pharmacy|walgreens|cvs|clinic|dental/, 'Health'],
    [/book|kindle|audible/, 'Books'],
  ];
  for (const [re, cat] of rules) if (re.test(d)) return cat;
  return 'Uncategorized';
}

export function toCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map((c) => {
    const s = String(c);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\n') + '\n';
}
