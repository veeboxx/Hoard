import { useState } from 'react';
import { accountBalance, adjustmentStats, previewCheckin } from '../core/budget';
import { type Cents, fmt, fmtExact } from '../core/money';
import { shortDay } from '../core/dates';
import { ROLES, type Account, type Role } from '../core/types';
import { newId } from '../core/ops';
import { store, useData } from '../store';
import { Field, Icon, Money, MoneyInput, Sheet } from '../ui/kit';
import { useApp } from '../ui/ctx';

const ROLE_NAME: Record<Role, string> = { main: 'Main (income and bills)', living: 'Living', fun: 'Fun', savings: 'Savings', investing: 'Investing (kept separate)' };

export function Accounts() {
  const data = useData();
  const { day, act, syncing, lastSync } = useApp();
  const [edit, setEdit] = useState<Account | null>(null);
  const linked = data.accounts.some((a) => a.plaidAccountId);
  const history = [...data.checkins].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, 12);
  return (
    <div className="view stack" style={{ paddingTop: 10 }}>
      <div className="row">
        <span className="muted">{linked ? `Linked accounts refresh on their own${lastSync ? `, last at ${new Date(lastSync).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}.` : 'Check in a real balance whenever you like. Close is good enough.'}</span>
        <span className="spacer" />
        {linked && <button className="btn" onClick={() => act.syncNow()} disabled={syncing}><Icon name="refresh" className={syncing ? 'spin' : ''} />Refresh</button>}
        <button className="btn" onClick={() => act.settings('plaid')}>{linked ? 'Bank links' : 'Link a bank'}</button>
        <button className="btn primary" onClick={() => act.checkIn()}>Balance check-in</button>
      </div>
      <div className="grid2">
        {[...data.accounts].sort((a, b) => a.sort - b.sort).map((a) => {
          const b = accountBalance(data, a.id, day);
          const st = adjustmentStats(data, a.id, day);
          return (
            <div className="card lift" key={a.id}>
              <div className="row"><span className={`dot ${a.role}`} /><b>{a.name}</b>{a.plaidAccountId && <span className="pill good">Linked</span>}<span className="spacer" /><button className="icon-btn" title="Edit account" onClick={() => setEdit(a)}><Icon name="gear" /></button></div>
              <div style={{ margin: '10px 0 4px' }}><Money cents={b.cents} exact className="big" />{b.basis === 'estimated' && <span className="tag-est"> estimated</span>}</div>
              <div className="faint small">{b.checkin ? `Checked ${shortDay(b.checkin.date)}${b.checkin.auto ? ' by bank sync' : ''}` : 'Never checked in'}{b.pendingCents !== 0 && `, ${fmtExact(-b.pendingCents)} pending`}</div>
              {st.count > 0 && <div className={`small ${st.repeated ? '' : 'faint'}`} style={{ marginTop: 6, color: st.repeated ? 'var(--warn)' : undefined }}>Small differences this year: {fmtExact(st.yearCents)} over {st.count} check-ins{st.repeated && ', often the same way. Maybe a fee or subscription.'}</div>}
              <div className="row" style={{ marginTop: 12 }}><button className="btn" onClick={() => act.checkIn(a.id)}>Check in</button></div>
            </div>
          );
        })}
        <button className="card" style={{ borderStyle: 'dashed', background: 'transparent', color: 'var(--text-2)', minHeight: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }} onClick={() => setEdit({ id: newId('acc'), name: '', role: 'investing', toleranceCents: 500, sort: data.accounts.length })}>
          <Icon name="plus" className="icon-sm" /> Add an account
        </button>
      </div>
      {history.length > 0 && (
        <div className="card">
          <h3>Recent check-ins</h3>
          <div className="list">
            {history.map((c) => {
              const a = data.accounts.find((x) => x.id === c.accountId);
              return (
                <div className="li" key={c.id}>
                  <span className={`dot ${a?.role}`} />
                  <div><div>{a?.name}: {fmtExact(c.bankCents)}</div><div className="faint small">{shortDay(c.date)}{c.auto ? ', bank sync' : ''}</div></div>
                  <span className="amt" />
                  {c.diffCents === 0 ? <span className="pill good">Exact</span>
                    : c.status === 'review' ? <span className="pill warn">{fmtExact(c.diffCents)} worth a look</span>
                      : <span className="pill">{fmtExact(c.diffCents)}{c.status === 'reviewed' ? ' reviewed' : ' close enough'}</span>}
                  {c.status === 'review' && <button className="btn" onClick={() => store.markReviewed(c)}>Looked at it</button>}
                  <button className="btn ghost" onClick={async () => { await store.removeCheckin(c.id); act.toast('Check-in undone'); }}>Undo</button>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {edit && <AccountSheet account={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function AccountSheet({ account, onClose }: { account: Account; onClose: () => void }) {
  const data = useData();
  const { act } = useApp();
  const [a, setA] = useState(account);
  const exists = data.accounts.some((x) => x.id === a.id);
  const used = data.transactions.some((t) => t.accountId === a.id);
  return (
    <Sheet title={exists ? `Edit ${account.name}` : 'Add an account'} onClose={onClose} foot={<>
      {exists && !used && <button className="btn danger" onClick={async () => { await store.deleteAccount(a.id); onClose(); }}>Remove</button>}
      <span className="spacer" />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!a.name.trim()} onClick={async () => { await store.saveAccount({ ...a, name: a.name.trim() }); act.toast('Saved'); onClose(); }}>Save</button>
    </>}>
      <Field label="Name"><input className="input" autoFocus value={a.name} onChange={(e) => setA({ ...a, name: e.target.value })} /></Field>
      <Field label="Job"><select className="input" value={a.role} onChange={(e) => setA({ ...a, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}</select></Field>
      <Field label="Close enough" hint="Check-in differences up to this amount are quietly logged as an adjustment."><MoneyInput cents={a.toleranceCents} onChange={(c) => setA({ ...a, toleranceCents: Math.max(0, c ?? 0) })} /></Field>
    </Sheet>
  );
}

/** Balance Check-In: type what the bank says. Small differences are logged and you move on. */
export function CheckinSheet({ accountId, onClose }: { accountId?: string; onClose: () => void }) {
  const data = useData();
  const { day, act } = useApp();
  const accounts = [...data.accounts].sort((a, b) => a.sort - b.sort);
  const [id, setId] = useState(accountId ?? accounts.find((a) => a.role === 'main')?.id ?? accounts[0]?.id ?? '');
  const [bank, setBank] = useState<Cents | null>(null);
  const [queue, setQueue] = useState<string[]>([]);
  const p = bank !== null && id ? previewCheckin(data, id, bank, day) : null;
  const acct = data.accounts.find((a) => a.id === id);

  async function save(andNext: boolean) {
    if (bank === null || !id) return;
    const r = await store.checkIn(id, bank, day);
    const msg = !r.adjustment ? `${acct?.name} matches exactly` : r.checkin.status === 'within' ? `${acct?.name} updated, ${fmtExact(r.checkin.diffCents)} logged as close enough` : `${acct?.name} updated. The ${fmtExact(r.checkin.diffCents)} difference is flagged to look at later`;
    act.toast(msg, true);
    const done = [...queue, id];
    const next = accounts.find((a) => !done.includes(a.id) && a.role !== 'investing');
    if (andNext && next) { setQueue(done); setId(next.id); setBank(null); } else onClose();
  }

  return (
    <Sheet title="Balance check-in" sub="Type the balance your bank shows right now. Pending charges are fine either way." onClose={onClose} foot={<>
      <span className="spacer" />
      <button className="btn" onClick={() => save(true)} disabled={bank === null}>Save and next account</button>
      <button className="btn primary" onClick={() => save(false)} disabled={bank === null}>Save</button>
    </>}>
      <Field label="Account"><select className="input" value={id} onChange={(e) => { setId(e.target.value); setBank(null); }}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      <Field label="Bank balance"><MoneyInput key={id} cents={bank} onChange={setBank} autoFocus /></Field>
      {p && (
        <div className={`answer ${p.within ? 'yes' : 'no'}`}>
          {p.diffCents === 0 ? 'Exactly what the app expected.'
            : p.within ? `The app expected ${fmtExact(p.expectedCents)}. The ${fmtExact(Math.abs(p.diffCents))} difference is within ${fmt(p.toleranceCents)}, so it's logged as a small adjustment and you're done.`
              : `The app expected ${fmtExact(p.expectedCents)}, a ${fmtExact(Math.abs(p.diffCents))} difference. Your bank number wins. The difference is flagged for a look when you have time, and nothing is blocked.`}
        </div>
      )}
    </Sheet>
  );
}
