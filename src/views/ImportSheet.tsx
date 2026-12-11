import { useMemo, useState } from 'react';
import { fmtExact } from '../core/money';
import { guessCategory, guessMapping, mapRows, parseCsv, type CsvMapping } from '../csv';
import { store, useData } from '../store';
import { Field, Sheet } from '../ui/kit';
import { useApp } from '../ui/ctx';

export function ImportSheet({ onClose }: { onClose: () => void }) {
  const data = useData();
  const { act } = useApp();
  const [rows, setRows] = useState<string[][] | null>(null);
  const [map, setMap] = useState<CsvMapping | null>(null);
  const [acct, setAcct] = useState(data.accounts.find((a) => a.role === 'living')?.id ?? data.accounts[0]?.id ?? '');
  const [name, setName] = useState('');
  const header = rows?.[0] ?? [];
  const parsed = useMemo(() => (rows && map ? mapRows(rows.slice(1), map) : null), [rows, map]);

  async function pick(f: File | undefined) {
    if (!f) return;
    const r = parseCsv(await f.text());
    setRows(r);
    setMap(guessMapping(r[0] ?? []));
    setName(f.name);
  }
  const col = (k: keyof CsvMapping, label: string, optional = false) => (
    <Field label={label}>
      <select className="input" value={map![k] as number} onChange={(e) => setMap({ ...map!, [k]: Number(e.target.value) })}>
        {optional && <option value={-1}>None</option>}
        {header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
      </select>
    </Field>
  );

  return (
    <Sheet title="Import a bank CSV" sub="Charges you've already entered or imported are skipped. New ones land in To sort." wide onClose={onClose} foot={<>
      <span className="spacer" />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!parsed?.ok.length || !acct} onClick={async () => {
        const r = await store.importTransactions(parsed!.ok.map((x) => ({
          accountId: acct, date: x.date, amountCents: x.amountCents, description: x.description,
          category: guessCategory(x.description, x.amountCents), kind: x.amountCents > 0 && /payroll|salary|direct dep/i.test(x.description) ? 'income' : 'expense',
          source: 'csv', pending: false, estimated: false,
        })));
        act.toast(`Imported ${r.added}${r.skipped ? `, skipped ${r.skipped} already here` : ''}`, r.added > 0);
        onClose();
        if (r.added) act.go('inbox');
      }}>Import {parsed?.ok.length ?? ''}</button>
    </>}>
      <div className="row">
        <label className="btn"><input type="file" accept=".csv,text/csv" hidden onChange={(e) => pick(e.target.files?.[0])} />Choose file…</label>
        <span className="muted">{name || 'No file chosen'}</span>
      </div>
      {map && (
        <>
          <div className="grid3">
            <Field label="Into account"><select className="input" value={acct} onChange={(e) => setAcct(e.target.value)}>{data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
            {col('date', 'Date column')}
            {col('description', 'Description column')}
            {col('amount', 'Amount column', true)}
            {map.amount < 0 && col('debit', 'Money out column', true)}
            {map.amount < 0 && col('credit', 'Money in column', true)}
          </div>
          <label className="check"><input type="checkbox" checked={map.flip} onChange={(e) => setMap({ ...map, flip: e.target.checked })} />My bank shows spending as positive numbers</label>
          {parsed && (
            <div className="card" style={{ padding: '6px 14px', maxHeight: 220, overflowY: 'auto' }}>
              {parsed.ok.slice(0, 8).map((r, i) => <div className="li small" key={i}><span className="faint" style={{ width: 80 }}>{r.date}</span><span>{r.description}</span><span className="amt num">{fmtExact(r.amountCents)}</span></div>)}
              <div className="faint small" style={{ padding: '8px 0' }}>{parsed.ok.length} rows ready{parsed.bad ? `, ${parsed.bad} couldn't be read and will be left out` : ''}.</div>
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}
