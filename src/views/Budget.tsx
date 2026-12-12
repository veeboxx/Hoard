import { useMemo, useState } from 'react';
import { billsForMonth, planFor } from '../core/budget';
import { type Cents, fmt, fmtExact, sum } from '../core/money';
import { addMonths, monthName, monthOf, shortDay } from '../core/dates';
import { CATEGORIES, type Bill, type Goal, type MonthPlan } from '../core/types';
import { newId } from '../core/ops';
import { payStatus } from '../core/pay';
import { store, useData } from '../store';
import { Field, Icon, MoneyInput, Seg, Sheet } from '../ui/kit';
import { useApp } from '../ui/ctx';
import { CloseSheet } from './CloseSheet';

const monthlyCost = (b: Bill) => (b.frequency === 'yearly' ? Math.round(b.amountCents / 12) : b.amountCents);

/** The plan: income, the two allowances, savings and the buffer. Changes apply from the chosen month onward. */
export function Budget() {
  const data = useData();
  const { day, act } = useApp();
  const [month, setMonth] = useState(monthOf(day));
  const saved = planFor(data, month);
  const [draft, setDraft] = useState<MonthPlan | null>(null);
  const p = draft && draft.month === month ? draft : { ...saved, month };
  const set = (k: keyof MonthPlan, v: Cents | null) => setDraft({ ...p, [k]: v ?? 0 });
  const billsMonthly = sum(data.bills.filter((b) => b.active).map(monthlyCost));
  const left = p.incomeCents - billsMonthly - p.livingCents - p.funCents - p.savingsCents;
  const dirty = !!draft && draft.month === month && JSON.stringify(draft) !== JSON.stringify({ ...saved, month });
  const [bill, setBill] = useState<Bill | null>(null);
  const [goal, setGoal] = useState<Goal | null>(null);
  const due = useMemo(() => billsForMonth(data, monthOf(day), day), [data, day]);
  const targets = data.settings.categoryTargets ?? {};
  const pay = useMemo(() => payStatus(data, monthOf(day)), [data, day]);
  const usePay = async (cents: Cents) => {
    await store.savePlan({ ...planFor(data, monthOf(day)), month: monthOf(day), incomeCents: cents });
    setDraft(null);
    act.toast(`Take-home pay set to ${fmt(cents)} from ${monthName(monthOf(day))} on`);
  };

  return (
    <div className="view stack" style={{ paddingTop: 10 }}>
      <div className="card">
        <div className="row" style={{ marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Monthly plan</h3>
          <span className="spacer" />
          <button className="icon-btn" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month"><Icon name="chevL" className="icon-sm" /></button>
          <span style={{ minWidth: 96, textAlign: 'center' }}>From {monthName(month)}</span>
          <button className="icon-btn" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month"><Icon name="chevR" className="icon-sm" /></button>
        </div>
        <div className="grid3">
          <Field label="Take-home pay"><MoneyInput cents={p.incomeCents} onChange={(c) => set('incomeCents', c)} /></Field>
          <Field label="Living allowance"><MoneyInput cents={p.livingCents} onChange={(c) => set('livingCents', c)} /></Field>
          <Field label="Fun allowance"><MoneyInput cents={p.funCents} onChange={(c) => set('funCents', c)} /></Field>
          <Field label="Savings goal"><MoneyInput cents={p.savingsCents} onChange={(c) => set('savingsCents', c)} /></Field>
          <Field label="Buffer kept in Main" hint="A cushion for forgotten charges."><MoneyInput cents={p.bufferCents} onChange={(c) => set('bufferCents', c)} /></Field>
          <Field label="Bills, per month"><div className="input money num" style={{ background: 'var(--sunk)' }}>{fmtExact(billsMonthly)}</div></Field>
        </div>
        {month === monthOf(day) && (pay.thisMonthCents > 0 || pay.lastMonthCents > 0) && (
          <div className="row pay-line" style={{ marginTop: 14, flexWrap: 'wrap', gap: 8 }}>
            <span className="muted small">
              Paychecks into Main: {fmt(pay.thisMonthCents)} so far in {monthName(pay.month)}
              {pay.thisMonthCount > 1 ? ` from ${pay.thisMonthCount} deposits` : ''}, {fmt(pay.lastMonthCents)} in {monthName(pay.lastMonth)}.
            </span>
            {pay.suggestCents !== null && (
              <>
                <span className="spacer" />
                <span className="small">{pay.plannedCents === 0 ? 'No take-home pay set yet.' : `Your plan says ${fmt(pay.plannedCents)}, and ${pay.why}.`}</span>
                <button className="btn" onClick={() => usePay(pay.suggestCents!)}>Use {fmt(pay.suggestCents)}</button>
              </>
            )}
          </div>
        )}
        <div className="row" style={{ marginTop: 14 }}>
          {p.incomeCents === 0 ? <span className="pill">Add your take-home pay to see how the plan adds up.</span>
            : left === 0 ? <span className="pill good">Every dollar has a job</span>
            : left > 0 ? <span className="pill">{fmt(left)} a month unassigned. It ends up in the savings move.</span>
              : <span className="pill bad">{fmt(-left)} more planned than you earn</span>}
          <span className="spacer" />
          {dirty && <button className="btn" onClick={() => setDraft(null)}>Discard</button>}
          <button className="btn primary" disabled={!dirty} onClick={async () => { await store.savePlan(p); setDraft(null); act.toast(`Plan saved from ${monthName(month)} on`); }}>Save plan</button>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 6 }}><h3 style={{ margin: 0 }}>Recurring bills and subscriptions</h3><span className="spacer" /><button className="btn" onClick={() => setBill({ id: newId('bill'), name: '', amountCents: 0, isEstimate: false, dueDay: 1, frequency: 'monthly', dueMonth: null, accountId: data.accounts.find((a) => a.role === 'main')?.id ?? '', active: true })}><Icon name="plus" />Add</button></div>
        <div className="list">
          {[...data.bills].sort((a, b) => a.dueDay - b.dueDay).map((b) => {
            const d = due.find((x) => x.bill.id === b.id);
            return (
              <div className="li tx" key={b.id} onClick={() => setBill(b)} style={{ gridTemplateColumns: '1fr auto auto' }}>
                <div style={{ opacity: b.active ? 1 : 0.5 }}>
                  <div>{b.name}{b.isEstimate && <span className="tag-est">estimate</span>}{!b.active && <span className="pill" style={{ marginLeft: 6 }}>paused</span>}</div>
                  <div className="faint small">{b.frequency === 'yearly' ? `Yearly, ${monthName(`2000-${String(b.dueMonth ?? 1).padStart(2, '0')}`)} ${b.dueDay}` : `Monthly on the ${ordinal(b.dueDay)}`}{d && ` · ${d.status === 'paid' ? 'paid this month' : d.status === 'past-due' ? `was due ${shortDay(d.due)}` : `next on ${shortDay(d.due)}`}`}</div>
                </div>
                {d?.status === 'paid' ? <span className="pill good">Paid</span> : <span />}
                <div className="num" style={{ textAlign: 'right', minWidth: 80 }}>{fmtExact(b.amountCents)}</div>
              </div>
            );
          })}
          {!data.bills.length && <div className="muted">No bills yet. Add rent, phone, streaming and anything else that repeats.</div>}
        </div>
      </div>

      <div className="cols">
        <div className="card">
          <h3>Category targets</h3>
          <div className="faint small" style={{ marginBottom: 10 }}>Optional limits inside a stash, like keeping eating out under a number.</div>
          {Object.entries(targets).map(([c, v]) => (
            <div className="row" key={c} style={{ marginBottom: 8 }}>
              <span style={{ flex: 1 }}>{c}</span>
              <div style={{ width: 120 }}><MoneyInput cents={v} onChange={(x) => store.saveSettings({ ...data.settings, categoryTargets: { ...targets, [c]: x ?? 0 } })} /></div>
              <button className="icon-btn" title="Remove" onClick={() => { const n = { ...targets }; delete n[c]; store.saveSettings({ ...data.settings, categoryTargets: n }); }}>×</button>
            </div>
          ))}
          <select className="input" value="" onChange={(e) => e.target.value && store.saveSettings({ ...data.settings, categoryTargets: { ...targets, [e.target.value]: 10000 } })}>
            <option value="">Add a target…</option>
            {CATEGORIES.filter((c) => !targets[c] && !['Income', 'Transfer', 'Adjustment', 'Bills'].includes(c)).map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div className="card">
          <div className="row" style={{ marginBottom: 6 }}><h3 style={{ margin: 0 }}>Savings goals</h3><span className="spacer" /><button className="btn ghost" onClick={() => setGoal({ id: newId('goal'), name: '', targetCents: 0, accountId: data.accounts.find((a) => a.role === 'savings')?.id ?? '', startingCents: 0 })}>Add</button></div>
          <div className="list">
            {data.goals.map((g) => (
              <div className="li tx" key={g.id} onClick={() => setGoal(g)} style={{ gridTemplateColumns: '1fr auto' }}>
                <span>{g.name}</span><span className="num muted">{g.targetCents ? fmt(g.targetCents) : 'No target yet'}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <Closes />
      {bill && <BillSheet bill={bill} onClose={() => setBill(null)} />}
      {goal && <GoalSheet goal={goal} onClose={() => setGoal(null)} />}
    </div>
  );
}

/** Past close-outs, with the default for leftovers and a way to take a close back. */
function Closes() {
  const data = useData();
  const { day, act } = useApp();
  const [closing, setClosing] = useState<string | null>(null);
  const cur = monthOf(day);
  const open = [addMonths(cur, -1), cur].filter((m) => !data.closes.some((c) => c.month === m));
  const list = [...data.closes].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 12);
  const potWord = (left: number, action: string) => (left < 0 ? `${fmt(-left)} over, carried` : action === 'rollover' ? `${fmt(left)} rolled over` : `${fmt(left)} to savings`);
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 6 }}>
        <h3 style={{ margin: 0 }}>Month close-outs</h3>
        <span className="spacer" />
        {open.map((m) => <button key={m} className="btn ghost" onClick={() => setClosing(m)}>Close {monthName(m)}</button>)}
      </div>
      <div className="row" style={{ marginBottom: 10 }}>
        <span className="faint small" style={{ flex: 1 }}>At month end, Main's extra moves to Savings. Stash leftovers can roll over or move too; you can change it each time.</span>
        <Seg value={data.settings.rollover ? 'rollover' : 'sweep'} onChange={(v) => store.saveSettings({ ...data.settings, rollover: v === 'rollover' })} options={[['sweep', 'Leftovers to savings'], ['rollover', 'Roll over']]} />
      </div>
      <div className="list">
        {list.map((c) => {
          const total = c.mainSweepCents + (c.livingAction === 'sweep' ? Math.max(0, c.livingLeftoverCents) : 0) + (c.funAction === 'sweep' ? Math.max(0, c.funLeftoverCents) : 0);
          return (
            <div className="li" key={c.month}>
              <div><div>{monthName(c.month)}: {fmt(total)} to Savings</div><div className="faint small">Living {potWord(c.livingLeftoverCents, c.livingAction)}. Fun {potWord(c.funLeftoverCents, c.funAction)}.</div></div>
              <button className="btn ghost" onClick={async () => { await store.reopenMonth(c.month); act.toast(`${monthName(c.month)} reopened`); }}>Reopen</button>
            </div>
          );
        })}
        {!list.length && <div className="muted">No months closed yet.</div>}
      </div>
      {closing && <CloseSheet month={closing} onClose={() => setClosing(null)} />}
    </div>
  );
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

function BillSheet({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const data = useData();
  const { act } = useApp();
  const [b, setB] = useState(bill);
  const exists = data.bills.some((x) => x.id === b.id);
  return (
    <Sheet title={exists ? `Edit ${bill.name}` : 'Add a recurring bill'} onClose={onClose} foot={<>
      {exists && <button className="btn danger" onClick={async () => { await store.deleteBill(b.id); act.toast('Bill removed', true); onClose(); }}>Remove</button>}
      <span className="spacer" />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!b.name.trim() || b.amountCents <= 0} onClick={async () => { await store.saveBill({ ...b, name: b.name.trim() }); act.toast('Saved'); onClose(); }}>Save</button>
    </>}>
      <div className="grid2">
        <Field label="Name"><input className="input" autoFocus value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} placeholder="Rent" /></Field>
        <Field label="Amount"><MoneyInput cents={b.amountCents || null} onChange={(c) => setB({ ...b, amountCents: c ?? 0 })} /></Field>
      </div>
      <Seg value={b.frequency} onChange={(v) => setB({ ...b, frequency: v, dueMonth: v === 'yearly' ? b.dueMonth ?? 1 : null })} options={[['monthly', 'Monthly'], ['yearly', 'Yearly']]} />
      <div className="grid2">
        {b.frequency === 'yearly' && (
          <Field label="Month"><select className="input" value={b.dueMonth ?? 1} onChange={(e) => setB({ ...b, dueMonth: Number(e.target.value) })}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{monthName(`2000-${String(i + 1).padStart(2, '0')}`)}</option>)}</select></Field>
        )}
        <Field label="Due day" hint="29, 30 and 31 move to the last day in shorter months."><input className="input" type="number" min={1} max={31} value={b.dueDay} onChange={(e) => setB({ ...b, dueDay: Math.max(1, Math.min(31, Number(e.target.value) || 1)) })} /></Field>
        <Field label="Paid from"><select className="input" value={b.accountId} onChange={(e) => setB({ ...b, accountId: e.target.value })}>{data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      </div>
      <div className="row" style={{ gap: 18 }}>
        <label className="check"><input type="checkbox" checked={b.isEstimate} onChange={(e) => setB({ ...b, isEstimate: e.target.checked })} />Amount changes month to month (estimate)</label>
        <label className="check"><input type="checkbox" checked={!b.active} onChange={(e) => setB({ ...b, active: !e.target.checked })} />Paused</label>
      </div>
    </Sheet>
  );
}

function GoalSheet({ goal, onClose }: { goal: Goal; onClose: () => void }) {
  const data = useData();
  const [g, setG] = useState(goal);
  const exists = data.goals.some((x) => x.id === g.id);
  return (
    <Sheet title={exists ? 'Edit goal' : 'Add a savings goal'} onClose={onClose} foot={<>
      {exists && <button className="btn danger" onClick={async () => { await store.deleteGoal(g.id); onClose(); }}>Remove</button>}
      <span className="spacer" />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!g.name.trim()} onClick={async () => { await store.saveGoal({ ...g, name: g.name.trim() }); onClose(); }}>Save</button>
    </>}>
      <Field label="Name"><input className="input" autoFocus value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} placeholder="Emergency fund" /></Field>
      <div className="grid2">
        <Field label="Target"><MoneyInput cents={g.targetCents || null} onChange={(c) => setG({ ...g, targetCents: c ?? 0 })} /></Field>
        <Field label="Account"><select className="input" value={g.accountId} onChange={(e) => setG({ ...g, accountId: e.target.value })}>{data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      </div>
    </Sheet>
  );
}
