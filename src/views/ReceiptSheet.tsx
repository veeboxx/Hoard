import { useMemo, useState } from 'react';
import { type ReceiptPlan, defaultPaidFrom, findReceiptMatch, parseReceipt, planReceipt, receiptTransaction } from '../core/receipt';
import { fmtExact } from '../core/money';
import { shortDay } from '../core/dates';
import { CATEGORIES } from '../core/types';
import { newId, nowIso } from '../core/ops';
import { store, useData } from '../store';
import { pickTextNote } from '../native';
import { finishReceipt } from '../receipts';
import { Field, Icon, Seg, Sheet } from '../ui/kit';
import { useApp } from '../ui/ctx';

const EXAMPLE = `Target, Dec 10
- groceries 42.18
- Zelda 59.99 #fun
- paper towels 8.49
Tax 8.40
Total 119.06`;

/**
 * Paste or open a receipt (a Siri dictation or a Markdown note), check which pot each item goes to,
 * and split the bank charge it belongs to. With no charge yet, it saves a receipt entry that bank sync links later.
 */
export function ReceiptSheet({ text: initial = '', noteName, onClose }: { text?: string; noteName?: string; onClose: () => void }) {
  const data = useData();
  const { day, act } = useApp();
  const [text, setText] = useState(initial);
  const [edits, setEdits] = useState<Record<number, { role?: 'living' | 'fun'; category?: string }>>({});
  const parsed = useMemo(() => parseReceipt(text, day), [text, day]);
  const r = useMemo(() => ({
    ...parsed,
    items: parsed.items.map((it, k) => {
      const e = edits[k];
      return e ? { ...it, role: e.role ?? it.role, category: e.category ?? it.category, told: it.told || !!e.role } : it;
    }),
  }), [parsed, edits]);
  const plan: ReceiptPlan = useMemo(() => planReceipt(r), [r]);
  // plan.lines keeps the order of the priced items, so each line maps back to its item for edits.
  const positives = useMemo(() => {
    let p = 0;
    return r.items.flatMap((it, k) => (it.cents > 0 ? [{ l: plan.lines[p++], k }] : []));
  }, [r, plan]);
  const match = useMemo(() => (r.items.length ? findReceiptMatch(data, r, day) : undefined), [data, r, day]);
  const spendAccounts = data.accounts.filter((a) => a.role !== 'savings' && a.role !== 'investing');
  const [paidFrom, setPaidFrom] = useState<string | null>(null);
  const from = paidFrom ?? defaultPaidFrom(data, plan) ?? spendAccounts[0]?.id ?? '';
  const ok = r.items.length > 0 && r.totalCents > 0 && (!!match || !!from);
  const nameOf = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? '';
  const potTotal = (role: 'living' | 'fun') => -plan.splits.filter((s) => s.role === role).reduce((a, s) => a + s.amountCents, 0);

  const save = async () => {
    const t = receiptTransaction(data, r, plan, { match, accountId: from, todayDay: day, id: newId('tx'), createdAt: nowIso() });
    await store.saveTransaction(t);
    if (noteName) await finishReceipt(noteName);
    onClose();
    act.toast(match ? `Split the ${fmtExact(r.totalCents)} ${match.description} charge` : `Saved the ${fmtExact(r.totalCents)} receipt`, true);
  };
  const dismiss = async () => { if (noteName) await finishReceipt(noteName); onClose(); act.toast('Receipt note set aside'); };

  return (
    <Sheet
      wide
      title="Import a receipt"
      sub="Paste a dictated receipt or a note. Hoard splits it into stashes and spreads the tax."
      onClose={onClose}
      foot={<>
        {noteName ? <button className="btn ghost" onClick={dismiss}>Set aside</button>
          : <button className="btn ghost" onClick={async () => { const t = await pickTextNote(); if (t !== null) { setText(t); setEdits({}); } }}><Icon name="receipt" />Open a note…</button>}
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!ok} onClick={save}>{match ? 'Split the charge' : 'Save receipt'}</button>
      </>}
    >
      <div className="receipt-grid">
        <textarea className="input receipt-text" value={text} placeholder={EXAMPLE} autoFocus={!initial} spellCheck={false}
          onChange={(e) => { setText(e.target.value); setEdits({}); }} />
        <div className="stack" style={{ gap: 12 }}>
          {!r.items.length ? (
            <div className="faint small receipt-help">
              One item a line with its price. Add <b>#fun</b> or <b>for fun</b> to send an item to Fun; Hoard guesses the rest. Tax and Total lines are optional. A store name and a date help match the bank charge.
            </div>
          ) : (
            <>
              <div className="row" style={{ alignItems: 'baseline' }}>
                <b>{r.merchant || 'Receipt'}</b>
                <span className="faint small">{r.date ? shortDay(r.date) : 'no date, so today'}</span>
                <span className="spacer" />
                <span className="num" style={{ fontSize: 18, fontWeight: 600 }}>{fmtExact(r.totalCents)}</span>
              </div>
              <div className="list">
                {positives.map(({ l, k }) => (
                  <div className="li receipt-line" key={k}>
                    <div style={{ minWidth: 0 }}><div className="ellip">{l.name}</div><div className="faint small num">{fmtExact(l.cents)}{l.withTaxCents !== l.cents && ` + ${fmtExact(l.withTaxCents - l.cents)} tax`}</div></div>
                    <select className="input" value={l.category} onChange={(e) => setEdits({ ...edits, [k]: { ...edits[k], category: e.target.value } })}>
                      {CATEGORIES.filter((c) => !['Income', 'Transfer', 'Adjustment', 'Bills'].includes(c)).map((c) => <option key={c}>{c}</option>)}
                    </select>
                    <Seg value={l.role} onChange={(v) => setEdits({ ...edits, [k]: { ...edits[k], role: v } })} options={[['living', 'Living'], ['fun', 'Fun']]} />
                  </div>
                ))}
                {r.items.filter((i) => i.cents < 0).map((i) => <div className="li small faint" key={i.name}>{i.name} {fmtExact(i.cents)}, spread across the items</div>)}
              </div>
              <div className="row small">
                {potTotal('living') > 0 && <span className="pill"><span className="dot living" /> Living {fmtExact(potTotal('living'))}</span>}
                {potTotal('fun') > 0 && <span className="pill"><span className="dot fun" /> Fun {fmtExact(potTotal('fun'))}</span>}
                {r.taxCents > 0 && <span className="faint">includes {fmtExact(r.taxCents)} tax</span>}
              </div>
              {r.warnings.map((w) => <div key={w} className="small" style={{ color: 'var(--warn)' }}>{w}</div>)}
              <div className="receipt-match">
                {match ? (
                  <div className="row"><Icon name="check" className="icon-sm" /><span>Matches the <b>{match.description}</b> charge on {shortDay(match.date)} from {nameOf(match.accountId)}. That charge gets split, so nothing counts twice.</span></div>
                ) : (
                  <>
                    <div className="small muted">No {fmtExact(r.totalCents)} bank charge yet. Hoard saves the receipt now and links it when the charge arrives.</div>
                    <Field label="Paid from">
                      <select className="input" value={from} onChange={(e) => setPaidFrom(e.target.value)}>
                        {spendAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    </Field>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </Sheet>
  );
}
