import { useMemo, useRef, useState } from 'react';
import { type Cents, fmtExact } from '../core/money';
import { isValidDay } from '../core/dates';
import { CATEGORIES, type Split, type Transaction, type TxKind } from '../core/types';
import { newId, nowIso } from '../core/ops';
import { store, useData } from '../store';
import { Field, MoneyInput, PotSwitch, Seg, Sheet } from '../ui/kit';
import { useApp } from '../ui/ctx';

interface Line { category: string; pot: string; cents: Cents } // cents positive = spending

/** Add or edit one transaction. Opening with split=true goes straight to the split editor. */
export function TxSheet({ id, prefill, split: startSplit, onClose }: { id?: string; prefill?: Partial<Transaction>; split?: boolean; onClose: () => void }) {
  const data = useData();
  const { day, act } = useApp();
  const existing = id ? data.transactions.find((t) => t.id === id) : undefined;
  const pots = data.accounts.filter((a) => a.role !== 'investing').sort((a, b) => a.sort - b.sort);
  const defaultAcct = existing?.accountId ?? prefill?.accountId ?? pots.find((a) => a.role === 'living')?.id ?? pots[0]?.id ?? '';
  const [kind, setKind] = useState<TxKind>(existing?.kind ?? prefill?.kind ?? 'expense');
  const [cents, setCents] = useState<Cents | null>(existing ? Math.abs(existing.amountCents) : prefill?.amountCents ? Math.abs(prefill.amountCents) : null);
  const [date, setDate] = useState(existing?.date ?? prefill?.date ?? day);
  const [desc, setDesc] = useState(existing?.description ?? prefill?.description ?? '');
  const [acct, setAcct] = useState(defaultAcct);
  const [toAcct, setToAcct] = useState(pots.find((a) => a.id !== defaultAcct)?.id ?? '');
  const [cat, setCat] = useState(existing?.category ?? prefill?.category ?? 'Groceries');
  const [pot, setPot] = useState(existing?.potAccountId ?? existing?.accountId ?? defaultAcct);
  const [pending, setPending] = useState(existing?.pending ?? false);
  const [estimated, setEstimated] = useState(existing?.estimated ?? false);
  const [note, setNote] = useState(existing?.note ?? '');
  const [splitting, setSplitting] = useState(!!startSplit || !!existing?.splits?.length);
  const [lines, setLines] = useState<Line[]>(() => {
    if (existing?.splits?.length) return existing.splits.map((s) => ({ category: s.category, pot: s.potAccountId ?? existing.accountId, cents: -s.amountCents }));
    const total = existing ? -existing.amountCents : 0;
    const fun = pots.find((a) => a.role === 'fun');
    const base = existing?.potAccountId ?? existing?.accountId ?? defaultAcct;
    const other = fun && fun.id !== base ? fun.id : pots.find((a) => a.role === 'living' && a.id !== base)?.id ?? base;
    return [{ category: existing?.category ?? 'Groceries', pot: base, cents: total }, { category: other === fun?.id ? 'Games' : 'Groceries', pot: other, cents: 0 }];
  });

  const total = cents ?? 0;
  const linesSum = lines.reduce((a, l) => a + l.cents, 0);
  const isTransfer = kind === 'transfer' && !existing;
  const canSave = total > 0 && desc.trim() !== '' && isValidDay(date) && acct && (!isTransfer || (toAcct && toAcct !== acct)) && (!splitting || linesSum === total);

  async function save() {
    if (!canSave) return;
    if (isTransfer) {
      await store.addTransfer(acct, toAcct, total, date, desc.trim());
      act.toast('Transfer added', true);
      onClose();
      return;
    }
    // An edit keeps the sign it had: a refund stays money in, and the receiving side of a transfer stays positive.
    const sign = existing ? (existing.amountCents > 0 ? 1 : -1) : kind === 'income' ? 1 : -1;
    const signed = sign * total;
    const splits: Split[] | null = splitting && kind === 'expense'
      ? lines.filter((l) => l.cents > 0).map((l) => ({ category: l.category, potAccountId: l.pot === acct ? null : l.pot, amountCents: sign * l.cents }))
      : null;
    const t: Transaction = {
      ...(existing ?? { id: newId('tx'), source: 'manual', createdAt: nowIso() } as Transaction),
      accountId: acct, date, amountCents: signed, description: desc.trim(),
      category: kind === 'income' ? 'Income' : splits && splits.length > 1 ? splits[0].category : cat,
      kind, pending, estimated, note: note || undefined,
      potAccountId: kind === 'expense' && !splits && pot !== acct ? pot : null,
      splits: splits && splits.length > 1 ? splits : null,
      toSort: false,
    };
    if (splits && splits.length === 1) { t.category = splits[0].category; t.potAccountId = splits[0].potAccountId; }
    await store.saveTransaction(t);
    act.toast(existing ? 'Saved' : 'Added', true);
    onClose();
  }

  return (
    <Sheet
      title={existing ? (splitting ? 'Split this charge' : 'Edit transaction') : 'New transaction'}
      sub={existing ? `${existing.description}, ${fmtExact(Math.abs(existing.amountCents))}` : undefined}
      onClose={onClose}
      wide={splitting}
      foot={<>
        {existing && <button className="btn danger" onClick={async () => { await store.deleteTransaction(existing.id); act.toast('Deleted', true); onClose(); }}>Delete</button>}
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!canSave} onClick={save}>{existing ? 'Save' : 'Add'}</button>
      </>}
    >
      {!existing && <Seg value={kind} onChange={setKind} options={[['expense', 'Spending'], ['income', 'Income'], ['transfer', 'Transfer']]} />}
      <div className="grid2">
        <Field label="Amount"><MoneyInput cents={cents} onChange={setCents} autoFocus={!existing} /></Field>
        <Field label="Date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <Field label="Description"><input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={kind === 'income' ? 'Paycheck' : 'Target'} /></Field>
      <div className="grid2">
        <Field label={isTransfer ? 'From' : kind === 'income' ? 'Into' : 'Paid from'}>
          <select className="input" value={acct} onChange={(e) => { setAcct(e.target.value); if (!splitting) setPot(e.target.value); }}>
            {pots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        {isTransfer ? (
          <Field label="To"><select className="input" value={toAcct} onChange={(e) => setToAcct(e.target.value)}>{pots.filter((a) => a.id !== acct).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        ) : kind === 'expense' && !splitting ? (
          <Field label="Category"><select className="input" value={cat} onChange={(e) => setCat(e.target.value)}>{CATEGORIES.filter((c) => !['Income', 'Transfer', 'Adjustment'].includes(c)).map((c) => <option key={c}>{c}</option>)}</select></Field>
        ) : <div />}
      </div>
      {kind === 'expense' && !splitting && (
        <Field label="Counts against" hint="Paid with the Living card but it was a game? Count it against Fun.">
          <PotSwitch accounts={pots.filter((a) => a.role === 'living' || a.role === 'fun' || a.id === acct)} value={pot} onChange={setPot} />
        </Field>
      )}
      {kind === 'expense' && (
        <div className="row">
          <button type="button" className="btn ghost" onClick={() => {
            if (!splitting) setLines((ls) => [{ ...ls[0], cents: total - ls.slice(1).reduce((a, l) => a + l.cents, 0), pot: pot, category: cat }, ...ls.slice(1)]);
            setSplitting(!splitting);
          }}>{splitting ? 'Don\'t split' : 'Split across stashes or categories'}</button>
        </div>
      )}
      {splitting && kind === 'expense' && <SplitEditor total={total} lines={lines} setLines={setLines} paidFrom={acct} />}
      {kind !== 'transfer' && (
        <div className="row" style={{ gap: 18 }}>
          <label className="check"><input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} />Pending</label>
          <label className="check"><input type="checkbox" checked={estimated} onChange={(e) => setEstimated(e.target.checked)} />Amount is an estimate</label>
        </div>
      )}
      <Field label="Note (optional)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Sheet>
  );
}

function SplitEditor({ total, lines, setLines, paidFrom }: { total: Cents; lines: Line[]; setLines: (f: (l: Line[]) => Line[]) => void; paidFrom: string }) {
  const data = useData();
  const pots = data.accounts.filter((a) => a.role === 'living' || a.role === 'fun' || a.id === paidFrom);
  const trackRef = useRef<HTMLDivElement>(null);
  const two = lines.length === 2 && lines[0].pot !== lines[1].pot;
  const left = lines[0];
  const share = total > 0 ? Math.max(0, Math.min(1, left.cents / total)) : 1;
  const leftAcct = data.accounts.find((a) => a.id === lines[0].pot);
  const rightAcct = data.accounts.find((a) => a.id === lines[1]?.pot);
  const diff = total - lines.reduce((a, l) => a + l.cents, 0);

  function drag(e: React.PointerEvent) {
    const el = trackRef.current;
    if (!el || total <= 0) return;
    const r = el.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const step = total >= 2000 ? 100 : 1; // snap to whole dollars on bigger receipts
    let right = Math.round((total * (1 - f)) / step) * step;
    right = Math.max(0, Math.min(total, right));
    setLines((ls) => [{ ...ls[0], cents: total - right }, { ...ls[1], cents: right }, ...ls.slice(2)]);
  }
  const color = (id?: string) => (data.accounts.find((a) => a.id === id)?.role === 'fun' ? 'f' : 'l');

  const cats = useMemo(() => CATEGORIES.filter((c) => !['Income', 'Transfer', 'Adjustment', 'Bills'].includes(c)), []);
  return (
    <div className="card stack" style={{ background: 'var(--sunk)', borderColor: 'transparent' }}>
      {two && (
        <div>
          <div
            className="split-track"
            ref={trackRef}
            onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); drag(e); }}
            onPointerMove={(e) => { if (e.buttons) drag(e); }}
          >
            <div className={color(lines[0].pot)} style={{ flexBasis: `${share * 100}%` }}>{share > 0.18 && `${leftAcct?.name} ${fmtExact(left.cents)}`}</div>
            <div className={color(lines[1].pot)} style={{ flexBasis: `${(1 - share) * 100}%` }}>{share < 0.82 && `${rightAcct?.name} ${fmtExact(lines[1].cents)}`}</div>
            <span className="split-knob" style={{ left: `${share * 100}%` }} />
          </div>
          <div className="faint small" style={{ marginTop: 6 }}>Drag to move part of the charge. Exact amounts can be typed below.</div>
        </div>
      )}
      {lines.map((l, i) => (
        <div className="row" key={i}>
          <select className="input" style={{ width: 120 }} value={l.pot} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, pot: e.target.value } : x)))}>
            {pots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <select className="input" value={l.category} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, category: e.target.value } : x)))}>
            {cats.map((c) => <option key={c}>{c}</option>)}
          </select>
          <div style={{ width: 130, flex: 'none' }}><MoneyInput cents={l.cents} onChange={(c) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, cents: c ?? 0 } : x)))} /></div>
          {lines.length > 2 && <button className="icon-btn" title="Remove" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>×</button>}
        </div>
      ))}
      <div className="row">
        <button className="btn ghost" onClick={() => setLines((ls) => [...ls, { category: 'Household', pot: paidFrom, cents: Math.max(diff, 0) }])}>Add a line</button>
        <span className="spacer" />
        {diff === 0 ? <span className="pill good">Adds up to {fmtExact(total)}</span>
          : <button className="btn" onClick={() => setLines((ls) => ls.map((x, j) => (j === 0 ? { ...x, cents: x.cents + diff } : x)))}>{diff > 0 ? `${fmtExact(diff)} not assigned` : `${fmtExact(-diff)} too much`}, fix first line</button>}
      </div>
    </div>
  );
}
