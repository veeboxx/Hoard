// Clack's settings: what each account is for, bills, bank links and the look.

import { useEffect, useRef, useState } from 'react';
import { type Cents, fmtExact } from '../core/money';
import { newId } from '../core/ops';
import { FOUR_KIND, FOUR_LABEL, FOUR_SLOTS, KIND_LABEL, PALETTE, fourAccounts, guessKind, metaFor } from '../core/live';
import type { Account, AccountKind, AccountMeta, Bill, FourSlot, Role } from '../core/types';
import { plaid, type PlaidAccount } from '../native';
import { linkBank } from '../plaid';
import { isTauri, store, useData } from '../store';
import { Field, MoneyInput, Seg, Sheet } from '../ui/kit';
import { SecretField } from '../views/Settings';
import { useClack, type SettingsTab } from './ctx';

const KINDS: AccountKind[] = ['spending', 'bills', 'savings', 'show', 'hide'];
const KIND_HINT: Record<AccountKind, string> = {
  spending: 'Its balance is what you have to spend, spread over the days until money comes in.',
  bills: 'Bills are paid from here.',
  savings: 'Counts toward months covered.',
  show: 'Shows its balance, nothing more.',
  hide: 'Left off the dashboard.',
};
const ROLE_FOR: Record<AccountKind, Role> = { spending: 'living', bills: 'main', savings: 'savings', show: 'investing', hide: 'main' };

const sorted = (as: Account[]) => [...as].sort((a, b) => a.sort - b.sort);

async function saveMeta(a: Account, patch: Partial<AccountMeta>) {
  const s = store.data.settings;
  const cur = metaFor(store.data, a);
  await store.saveSettings({ ...s, accountMeta: { ...s.accountMeta, [a.id]: { ...cur, ...patch } } });
}

export async function addAccount(name: string, kind: AccountKind, extra: Partial<Account> = {}): Promise<Account> {
  const data = store.data;
  const a: Account = {
    id: newId('acct'), name, role: ROLE_FOR[kind], toleranceCents: 500, plaidAccountId: null, plaidItemId: null,
    sort: Math.max(0, ...data.accounts.map((x) => x.sort)) + 1, ...extra,
  };
  await store.saveAccount(a);
  const color = PALETTE[data.accounts.length % PALETTE.length];
  await store.saveSettings({ ...store.data.settings, accountMeta: { ...store.data.settings.accountMeta, [a.id]: { kind, color } } });
  return a;
}

export function ClackSettings({ tab, onClose }: { tab?: SettingsTab; onClose: () => void }) {
  const [t, setT] = useState<SettingsTab>(tab ?? 'accounts');
  return (
    <Sheet title="Settings" wide onClose={onClose} foot={<button className="btn primary" onClick={onClose}>Done</button>}>
      <Seg value={t} onChange={setT} options={[['accounts', 'Accounts'], ['bills', 'Bills'], ['banks', 'Bank links'], ['look', 'Look']]} />
      {t === 'accounts' && <Accounts />}
      {t === 'bills' && <Bills />}
      {t === 'banks' && <Banks />}
      {t === 'look' && <Look onClose={onClose} />}
    </Sheet>
  );
}

// ---------- Accounts ----------

function Accounts() {
  const data = useData();
  const { day } = useClack();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<AccountKind>('spending');
  return (
    <div className="stack">
      <FourPlaces />
      <h3 className="sheet-h">All accounts</h3>
      <div className="muted">Add as many as you like. Each one does a job on the dashboard, and any account outside the four gets a tile of its own.</div>
      {sorted(data.accounts).map((a) => <AccountRow key={a.id} a={a} day={day} />)}
      <form className="acct-add" onSubmit={async (e) => { e.preventDefault(); if (!name.trim()) return; await addAccount(name.trim(), kind); setName(''); }}>
        <input className="input" placeholder="New account name" value={name} onChange={(e) => { setName(e.target.value); setKind(guessKind(e.target.value)); }} />
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value as AccountKind)}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
        <button className="btn" type="submit" disabled={!name.trim()}>Add</button>
      </form>
    </div>
  );
}

const FOUR_HINT: Record<FourSlot, string> = {
  main: 'Pay lands here and bills go out.',
  living: 'Groceries, gas and everyday costs.',
  fun: 'Guilt-free spending.',
  savings: 'Money set aside.',
};

/** The four-account system gets its own place: one account in each of Main, Living, Fun and Savings. */
function FourPlaces() {
  const data = useData();
  const four = fourAccounts(data);
  const s = data.settings;
  const pickFor = async (slot: FourSlot, id: string) => {
    const next = { ...store.data.settings.four };
    // An account sits in one place at a time.
    for (const k of FOUR_SLOTS) if (k !== slot && (next[k] ?? four[k]?.id) === id) next[k] = null;
    for (const k of FOUR_SLOTS) if (!(k in next)) next[k] = four[k]?.id ?? null;
    next[slot] = id || null;
    await store.saveSettings({ ...store.data.settings, four: next });
    const a = store.data.accounts.find((x) => x.id === id);
    if (a) await saveMeta(a, { kind: FOUR_KIND[slot] });
  };
  return (
    <div className="four-places">
      <h3 className="sheet-h">Your four accounts</h3>
      <div className="four-grid">
        {FOUR_SLOTS.map((slot) => {
          const a = four[slot];
          const color = a ? metaFor(data, a).color : 'var(--line-strong)';
          return (
            <label className="four-place" key={slot} style={{ ['--acc' as string]: color }}>
              <span className="four-slot">{FOUR_LABEL[slot]}</span>
              <select className="input" value={a?.id ?? ''} onChange={(e) => pickFor(slot, e.target.value)}>
                <option value="">None</option>
                {sorted(data.accounts).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              <span className="faint small">{FOUR_HINT[slot]}</span>
            </label>
          );
        })}
      </div>
      <label className="row"><input type="checkbox" checked={s.fourTile !== false} onChange={(e) => store.saveSettings({ ...store.data.settings, fourTile: e.target.checked })} />Show the four together in one tile</label>
    </div>
  );
}

function AccountRow({ a, day }: { a: Account; day: string }) {
  const data = useData();
  const meta = metaFor(data, a, day);
  const [name, setName] = useState(a.name);
  const [bal, setBal] = useState<Cents | null>(null);
  useEffect(() => setName(a.name), [a.name]);
  const used = data.transactions.some((t) => t.accountId === a.id) || data.bills.some((b) => b.accountId === a.id);
  return (
    <div className="acct-edit" style={{ ['--acc' as string]: meta.color }}>
      <div className="row">
        <i className="kdot big" />
        <input className="input name" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== a.name && store.saveAccount({ ...a, name: name.trim() })} />
        <select className="input kind" value={meta.kind} onChange={(e) => saveMeta(a, { kind: e.target.value as AccountKind })}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
      </div>
      <div className="row wrap">
        <div className="swatches" role="radiogroup" aria-label="Color">
          {PALETTE.map((c) => <button key={c} type="button" role="radio" aria-checked={c === meta.color} className={c === meta.color ? 'on' : ''} style={{ background: c }} onClick={() => saveMeta(a, { color: c })} title={c} />)}
        </div>
        <span className="faint small">{KIND_HINT[meta.kind]}</span>
      </div>
      <div className="row wrap">
        {a.plaidAccountId ? <span className="pill good">Linked</span> : (
          <>
            <span className="small muted">Balance</span>
            <div style={{ width: 140 }}><MoneyInput cents={bal} onChange={setBal} placeholder="0.00" /></div>
            <button className="btn sm" disabled={bal === null} onClick={async () => { await store.checkIn(a.id, bal!, day); setBal(null); }}>Set</button>
          </>
        )}
        <span className="spacer" />
        {!used && !a.plaidAccountId && <button className="btn sm ghost danger" onClick={() => store.deleteAccount(a.id)}>Delete</button>}
      </div>
    </div>
  );
}

// ---------- Bills ----------

function Bills() {
  const data = useData();
  const homes = sorted(data.accounts).filter((a) => metaFor(data, a).kind === 'bills');
  const home = homes[0] ?? sorted(data.accounts)[0];
  return (
    <div className="stack">
      <div className="muted">Bills due later this month count against your bills account. Ones already past are taken as paid, and so is any that matches a payment from the bank.</div>
      {[...data.bills].sort((a, b) => a.dueDay - b.dueDay).map((b) => <BillRow key={b.id} b={b} />)}
      {home ? (
        <div><button className="btn" onClick={() => store.saveBill({ id: newId('bill'), name: 'New bill', amountCents: 0, isEstimate: false, dueDay: 1, frequency: 'monthly', dueMonth: null, accountId: home.id, active: true })}>Add a bill</button></div>
      ) : <div className="faint">Add an account first.</div>}
    </div>
  );
}

function BillRow({ b }: { b: Bill }) {
  const data = useData();
  const [name, setName] = useState(b.name);
  const save = (p: Partial<Bill>) => store.saveBill({ ...b, ...p });
  return (
    <div className="bill-edit">
      <input className="input" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== b.name && save({ name: name.trim() })} />
      <div style={{ width: 110 }}><MoneyInput cents={b.amountCents} onChange={(c) => c !== null && save({ amountCents: c })} /></div>
      <select className="input" style={{ width: 92 }} value={b.dueDay} onChange={(e) => save({ dueDay: Number(e.target.value) })} aria-label="Due day">
        {Array.from({ length: 31 }, (_, k) => <option key={k} value={k + 1}>Day {k + 1}</option>)}
      </select>
      <select className="input" style={{ width: 130 }} value={b.accountId} onChange={(e) => save({ accountId: e.target.value })} aria-label="Paid from">
        {sorted(data.accounts).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      <label className="small row" style={{ gap: 4 }}><input type="checkbox" checked={b.isEstimate} onChange={(e) => save({ isEstimate: e.target.checked })} />About</label>
      <label className="small row" style={{ gap: 4 }}><input type="checkbox" checked={b.active} onChange={(e) => save({ active: e.target.checked })} />On</label>
      <button className="icon-btn" title="Delete bill" onClick={() => store.deleteBill(b.id)}>×</button>
    </div>
  );
}

// ---------- Bank links ----------

function Banks() {
  const data = useData();
  const { syncNow } = useClack();
  const s = data.settings;
  const set = (p: Partial<typeof s>) => store.saveSettings({ ...store.data.settings, ...p });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [mapping, setMapping] = useState<PlaidAccount[] | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const linked = sorted(data.accounts).filter((a) => a.plaidAccountId);
  return (
    <div className="stack">
      <div className="grid2">
        <Field label="Plaid environment"><Seg value={s.plaidEnv} onChange={(v) => set({ plaidEnv: v })} options={[['sandbox', 'Sandbox (test)'], ['production', 'Production']]} /></Field>
        <Field label="Refresh automatically"><select className="input" value={s.plaidAutoMinutes} onChange={(e) => set({ plaidAutoMinutes: Number(e.target.value) })}>{[[0, 'Off'], [15, 'Every 15 minutes'], [30, 'Every 30 minutes'], [60, 'Every hour'], [240, 'Every 4 hours']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
      </div>
      <SecretField name="plaid_client_id" label="Plaid client ID" />
      <SecretField key={s.plaidEnv} name={s.plaidEnv === 'production' ? 'plaid_secret_production' : 'plaid_secret_sandbox'} label={`Plaid secret (${s.plaidEnv})`} />
      <div className="row">
        <button className="btn primary" disabled={busy || !isTauri} onClick={async () => {
          setBusy(true); setErr('');
          stop.current = new AbortController();
          try { const accts = await linkBank(s.plaidEnv, stop.current.signal); if (accts) setMapping(accts); } catch (e) { setErr(String(e).replace(/^Error:\s*/, '')); } finally { setBusy(false); stop.current = null; }
        }}>Link a bank</button>
        {busy && <button className="btn" onClick={() => stop.current?.abort()}>Stop waiting</button>}
        {linked.length > 0 && <button className="btn" onClick={syncNow}>Refresh now</button>}
        {!isTauri && <span className="faint small">Bank linking works in the Mac app.</span>}
      </div>
      {busy && <div className="muted small">Plaid opened in your browser. Pick your bank and sign in there, and Clack picks up the accounts when you finish.</div>}
      {err && <div className="answer no">{err}</div>}
      {mapping && <MapAccounts accounts={mapping} onClose={() => setMapping(null)} />}
      {linked.length > 0 && (
        <div className="card">
          <h3>Linked</h3>
          {linked.map((a) => (
            <div className="li" key={a.id}><i className="kdot" style={{ background: metaFor(data, a).color }} /><span>{a.name}</span><span className="spacer" />
              <button className="btn ghost" onClick={async () => {
                const others = store.data.accounts.filter((x) => x.plaidItemId === a.plaidItemId);
                if (others.length === 1 && a.plaidItemId) await plaid.unlink(a.plaidItemId).catch(() => {});
                await store.saveAccount({ ...a, plaidAccountId: null, plaidItemId: null });
              }}>Unlink</button>
            </div>
          ))}
        </div>
      )}
      <div className="faint small">Clack keeps its own Plaid keys and bank links, separate from Hoard. Balances refresh while the app is open, as often as Plaid gets new data from your bank.</div>
    </div>
  );
}

const NEW = '__new__';

function guessFromPlaid(p: PlaidAccount): AccountKind {
  const sub = (p.subtype ?? '').toLowerCase();
  if (/saving|money market|cd/.test(sub)) return 'savings';
  if (/credit|loan|mortgage|brokerage|ira|401/.test(sub)) return 'show';
  return guessKind(p.name);
}

function MapAccounts({ accounts, onClose }: { accounts: PlaidAccount[]; onClose: () => void }) {
  const data = useData();
  const { syncNow } = useClack();
  const [pick, setPick] = useState<Record<string, string>>(() => Object.fromEntries(accounts.map((p) => {
    const same = data.accounts.find((a) => !a.plaidAccountId && a.name.toLowerCase() === p.name.toLowerCase());
    return [p.account_id, same ? same.id : NEW];
  })));
  const [kinds, setKinds] = useState<Record<string, AccountKind>>(() => Object.fromEntries(accounts.map((p) => [p.account_id, guessFromPlaid(p)])));
  return (
    <div className="card stack" style={{ background: 'var(--sunk)', borderColor: 'transparent' }}>
      <b>Where should each account go?</b>
      {accounts.map((p) => (
        <div className="row wrap" key={p.account_id}>
          <span style={{ flex: 1, minWidth: 160 }}>{p.institution ? `${p.institution} ` : ''}{p.name}{p.mask ? ` ••${p.mask}` : ''}<span className="faint small"> {typeof p.current === 'number' ? fmtExact(Math.round(p.current * 100)) : ''}</span></span>
          <select className="input" style={{ width: 170 }} value={pick[p.account_id]} onChange={(e) => setPick({ ...pick, [p.account_id]: e.target.value })}>
            <option value={NEW}>New account</option>
            <option value="">Don't track</option>
            {sorted(data.accounts).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          {pick[p.account_id] === NEW && (
            <select className="input" style={{ width: 120 }} value={kinds[p.account_id]} onChange={(e) => setKinds({ ...kinds, [p.account_id]: e.target.value as AccountKind })}>
              {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          )}
        </div>
      ))}
      <div className="row"><span className="spacer" /><button className="btn primary" onClick={async () => {
        const restart = new Set<string>();
        for (const p of accounts) {
          const choice = pick[p.account_id];
          if (!choice) continue;
          if (choice === NEW) {
            await addAccount(p.name, kinds[p.account_id], { plaidAccountId: p.account_id, plaidItemId: p.item_id });
            restart.add(p.item_id);
            continue;
          }
          const a = store.data.accounts.find((x) => x.id === choice);
          if (a && a.plaidAccountId !== p.account_id) restart.add(p.item_id);
          if (a) await store.saveAccount({ ...a, plaidAccountId: p.account_id, plaidItemId: p.item_id });
        }
        for (const id of restart) await plaid.resetCursor(id).catch(() => {});
        onClose();
        syncNow();
      }}>Save and refresh</button></div>
    </div>
  );
}

// ---------- Look ----------

function Look({ onClose }: { onClose: () => void }) {
  const data = useData();
  const { toast } = useClack();
  const s = data.settings;
  const set = (p: Partial<typeof s>) => store.saveSettings({ ...store.data.settings, ...p });
  const feat = (k: keyof typeof s.features, v: boolean) => set({ features: { ...s.features, [k]: v } });
  return (
    <div className="stack">
      <Field label="Look"><Seg value={s.look ?? 'light'} onChange={(v) => set({ look: v })} options={[['light', 'Light'], ['jelly', 'Jelly']]} /></Field>
      <Field label="Animations"><Seg value={s.motion} onChange={(v) => set({ motion: v })} options={[['full', 'Bouncy'], ['reduced', 'Calm']]} /></Field>
      <label className="row"><input type="checkbox" checked={s.features.menuBar} onChange={(e) => feat('menuBar', e.target.checked)} />Today's room in the menu bar</label>
      <label className="row"><input type="checkbox" checked={s.features.celebrations} onChange={(e) => feat('celebrations', e.target.checked)} />Celebrate savings milestones</label>
      <label className="row"><input type="checkbox" checked={s.features.wishlist} onChange={(e) => feat('wishlist', e.target.checked)} />Wishlist tile</label>
      {s.features.wishlist && (
        <Field label="Wishlist wait"><select className="input" style={{ width: 160 }} value={s.wishWaitDays} onChange={(e) => set({ wishWaitDays: Number(e.target.value) })}>{[1, 2, 3, 5, 7, 14].map((d) => <option key={d} value={d}>{d} {d === 1 ? 'day' : 'days'}</option>)}</select></Field>
      )}
      <div className="row"><button className="btn" onClick={async () => { await set({ tiles: [], tileStyle: {} }); toast('Tiles are back in their first places'); onClose(); }}>Reset tile layout and styles</button></div>
    </div>
  );
}
