import { useMemo, useState } from 'react';
import { inbox } from '../core/budget';
import { fmtExact } from '../core/money';
import { addMonths, monthName, monthOf, shortDay } from '../core/dates';
import { CATEGORIES, type Transaction } from '../core/types';
import { store, useData } from '../store';
import { Icon, PotSwitch, Seg } from '../ui/kit';
import { useApp } from '../ui/ctx';
import { useReceiptNotes } from '../receipts';
import { parseReceipt } from '../core/receipt';

/** New charges from the bank or a CSV wait here with a guessed pot. One tap confirms or swaps. */
export function Inbox() {
  const data = useData();
  const { act } = useApp();
  const items = inbox(data);
  const notes = useReceiptNotes();
  const { day } = useApp();
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const pots = data.accounts.filter((a) => a.role === 'living' || a.role === 'fun');

  function out(id: string, then: () => Promise<void>) {
    setLeaving((s) => new Set(s).add(id));
    setTimeout(async () => { await then(); setLeaving((s) => { const n = new Set(s); n.delete(id); return n; }); }, 280);
  }

  const waiting = notes.map((n) => {
    const r = parseReceipt(n.text, day);
    return (
      <div key={n.name} className="card receipts-waiting">
        <Icon name="receipt" className="faint" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <b>Receipt{r.merchant ? ` from ${r.merchant}` : ''}, {fmtExact(r.totalCents)}</b>
          <div className="faint small ellip">{r.items.length} {r.items.length === 1 ? 'item' : 'items'} from Siri{r.date ? `, ${shortDay(r.date)}` : ''}</div>
        </div>
        <button className="btn primary" onClick={() => act.receipt({ text: n.text, name: n.name })}>Sort it</button>
      </div>
    );
  });
  if (!items.length) {
    return (
      <div className="view stack">
        {waiting}
        <div className="welcome" style={{ marginTop: 40 }}>
          <h1 style={{ fontSize: 22 }}>{notes.length ? 'No bank charges to sort.' : 'Nothing to sort.'}</h1>
          <p>New charges from your bank land here with a guessed stash. You can also add one by hand with ⌘N, or bring in a receipt that mixes Living and Fun.</p>
          <div className="row"><button className="btn" onClick={() => act.receipt()}><Icon name="receipt" />Import a receipt</button></div>
        </div>
      </div>
    );
  }
  return (
    <div className="view stack">
      {waiting}
      <div className="row" style={{ paddingTop: 10 }}>
        <span className="muted">{items.length} to sort. Tap a stash to confirm it, or split a mixed receipt.</span>
        <span className="spacer" />
        <button className="btn" onClick={() => { store.confirmAll(); act.toast('All confirmed as guessed', true); }}>Confirm all</button>
      </div>
      {items.map((t) => {
        const paid = data.accounts.find((a) => a.id === t.accountId);
        const current = t.potAccountId ?? t.accountId;
        const choices = pots.some((p) => p.id === t.accountId) ? pots : [...pots, ...(paid ? [paid] : [])];
        return (
          <div key={t.id} className={`inbox-card ${leaving.has(t.id) ? 'gone' : ''}`}>
            <div>
              <div className="row"><b>{t.description}</b>{t.pending && <span className="pill">Pending</span>}</div>
              <div className="faint small" style={{ marginTop: 2 }}>{shortDay(t.date)}, paid from {paid?.name}</div>
            </div>
            <div className="num" style={{ fontSize: 17, fontWeight: 600, textAlign: 'right' }}>{fmtExact(-t.amountCents)}</div>
            <div className="row" style={{ gridColumn: '1 / -1', flexWrap: 'wrap' }}>
              <PotSwitch accounts={choices} value={current} onChange={(id) => out(t.id, () => store.moveToPot(t.id, id))} />
              <select className="input sm" style={{ width: 150 }} value={t.category} onChange={(e) => store.saveTransaction({ ...t, category: e.target.value, potAccountId: store.guessPot(t.accountId, e.target.value) ?? t.potAccountId }, false)}>
                {CATEGORIES.filter((c) => !['Income', 'Transfer', 'Adjustment'].includes(c)).map((c) => <option key={c}>{c}</option>)}
              </select>
              <span className="spacer" />
              <button className="btn" onClick={() => act.splitTx(t.id)}><Icon name="split" />Split</button>
              <button className="btn primary" onClick={() => out(t.id, () => store.confirmSorted(t.id))}><Icon name="check" />Looks right</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Transactions() {
  const data = useData();
  const { day, act } = useApp();
  const [month, setMonth] = useState(monthOf(day));
  const [acct, setAcct] = useState('all');
  const [q, setQ] = useState('');
  const rows = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return data.transactions
      .filter((t) => monthOf(t.date) === month && (acct === 'all' || t.accountId === acct || t.potAccountId === acct || t.splits?.some((s) => s.potAccountId === acct)))
      .filter((t) => !ql || t.description.toLowerCase().includes(ql) || t.category.toLowerCase().includes(ql))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }, [data, month, acct, q]);
  const byDay = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of rows) m.set(t.date, [...(m.get(t.date) ?? []), t]);
    return [...m];
  }, [rows]);
  const nameOf = (id?: string | null) => data.accounts.find((a) => a.id === id);

  return (
    <div className="view">
      <div className="row" style={{ padding: '10px 0', flexWrap: 'wrap' }}>
        <button className="icon-btn" onClick={() => setMonth(addMonths(month, -1))} title="Previous month" aria-label="Previous month"><Icon name="chevL" className="icon-sm" /></button>
        <b style={{ minWidth: 110, textAlign: 'center' }}>{monthName(month)} {month.slice(0, 4)}</b>
        <button className="icon-btn" onClick={() => setMonth(addMonths(month, 1))} title="Next month" aria-label="Next month"><Icon name="chevR" className="icon-sm" /></button>
        <Seg value={acct} onChange={setAcct} options={[['all', 'All'], ...data.accounts.filter((a) => a.role !== 'investing').map((a) => [a.id, a.name] as [string, string])]} />
        <span className="spacer" />
        <input className="input" style={{ width: 160 }} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" onClick={() => act.receipt()}><Icon name="receipt" />Receipt</button>
        <button className="btn" onClick={() => act.importCsv()}>Import CSV</button>
        <button className="btn primary" onClick={() => act.newTx()}><Icon name="plus" />Add</button>
      </div>
      {!rows.length && <div className="muted" style={{ padding: '30px 0' }}>Nothing in {monthName(month)}{acct !== 'all' ? ' for this account' : ''}.</div>}
      {byDay.map(([d, ts]) => (
        <div key={d}>
          <div className="day-head">{shortDay(d)}</div>
          {ts.map((t) => {
            const paid = nameOf(t.accountId);
            const pot = t.potAccountId ? nameOf(t.potAccountId) : undefined;
            return (
              <div className="tx" key={t.id} onDoubleClick={() => act.editTx(t.id)} onClick={() => act.editTx(t.id)}>
                <span className={`dot ${(pot ?? paid)?.role ?? 'main'}`} style={{ justifySelf: 'center' }} />
                <div style={{ minWidth: 0 }}>
                  <div className="desc">{t.description}{t.toSort && <span className="pill" style={{ marginLeft: 6 }}>to sort</span>}{t.pending && <span className="pill" style={{ marginLeft: 6 }}>pending</span>}{t.estimated && <span className="tag-est"> estimate</span>}</div>
                  <div className="faint small">
                    {t.splits?.length ? t.splits.map((s) => `${nameOf(s.potAccountId ?? t.accountId)?.name} ${s.category} ${fmtExact(-s.amountCents)}`).join(' · ')
                      : `${t.category} · ${paid?.name}${pot ? ` → counts to ${pot.name}` : ''}`}
                  </div>
                </div>
                {t.kind === 'expense' ? <button className="icon-btn" title="Split" onClick={(e) => { e.stopPropagation(); act.splitTx(t.id); }}><Icon name="split" /></button> : <span />}
                <div className="num" style={{ textAlign: 'right', minWidth: 90, color: t.amountCents > 0 ? 'var(--good)' : undefined }}>{t.amountCents > 0 ? '+' : ''}{fmtExact(t.amountCents)}</div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
