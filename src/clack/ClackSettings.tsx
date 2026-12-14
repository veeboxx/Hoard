// Clack's settings: what each account is for, bills, bank links and the look.

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type Cents, fmt, fmtExact } from '../core/money';
import { shortDay } from '../core/dates';
import { payDaysOf, payLook, payText } from '../core/payday';
import { newId } from '../core/ops';
import { FOUR_KIND, FOUR_LABEL, FOUR_SLOTS, KIND_LABEL, PALETTE, TIER_SETS, fourAccounts, guessKind, liveAccounts, metaFor, RING_LABEL, ringKindFor, nick, roomAccounts, roomMath, tierList, todaysRoom } from '../core/live';
import { missionTitle, weekdayName, HEAT_LEVELS, heatLevel, heatLine } from '../core/game';
import type { Account, AccountKind, AccountMeta, AcctIcon, Bill, FourSlot, HudToggles, Mission, PaySchedule, RingKind, Role, Tier } from '../core/types';

const RING_KINDS: RingKind[] = ['tier', 'left', 'spare', 'none'];
import { plaid, type PlaidAccount } from '../native';
import { linkBank } from '../plaid';
import { isTauri, store, useData } from '../store';
import { Field, MoneyInput, Seg, Sheet } from '../ui/kit';
import { SecretField } from '../views/Settings';
import { useClack, type SettingsTab } from './ctx';
import { ago } from './tiles';
import { BACKDROPS, Glyph, ICONS, ICON_LABEL, SLOT_COLOR, SLOT_PLACEHOLDER, clearNumberFont, hudOf, iconFor, loadNumberFont, moneySplash, numberFontName, saveNumberFont, Stars } from './heist';
import { SOUND_KINDS, canPlay, clearSound, loadSound, playSound, playUpdated, saveSound, type SoundKind } from './sound';

const KINDS: AccountKind[] = ['spending', 'bills', 'savings', 'show', 'hide'];
const KIND_HINT: Record<AccountKind, string> = {
  spending: 'Its balance is what you have to spend, spread over the days until money comes in.',
  bills: 'Bills are paid from here.',
  savings: 'Counts toward your stash tiers.',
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
  const [t, setT] = useState<SettingsTab>(tab === 'tiers' ? 'game' : tab ?? 'accounts');
  return (
    <Sheet title="Settings" wide onClose={onClose} foot={<button className="btn primary" onClick={onClose}>Done</button>}>
      <Seg value={t} onChange={setT} options={[['accounts', 'Accounts'], ['bills', 'Bills'], ['banks', 'Bank links'], ['game', 'Game'], ['look', 'Look']]} />
      {t === 'accounts' && <Accounts />}
      {t === 'bills' && <Bills />}
      {t === 'banks' && <Banks />}
      {t === 'game' && <Game />}
      {t === 'look' && <Look />}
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
      <div className="muted">Add as many as you like. Each one does a job on the dashboard, and any account outside the four shows as a smaller number under them.</div>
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
            <div className="four-place" key={slot} style={{ ['--acc' as string]: SLOT_COLOR[slot] ?? color }}>
              <span className="four-slot">{FOUR_LABEL[slot]}</span>
              <select className="input" value={a?.id ?? ''} onChange={(e) => pickFor(slot, e.target.value)} aria-label={`${FOUR_LABEL[slot]} account`}>
                <option value="">None</option>
                {sorted(data.accounts).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              {a && <NickField a={a} placeholder={SLOT_PLACEHOLDER[slot]} />}
              {a && <IconPick a={a} value={iconFor(data, a, slot)} />}
              <span className="faint small">{FOUR_HINT[slot]}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Your own short name for an account, shown on the StashMe screen. Blank goes back to the account's name. */
function NickField({ a, placeholder }: { a: Account; placeholder: string }) {
  const data = useData();
  const saved = data.settings.nicknames?.[a.id] ?? '';
  const [v, setV] = useState(saved);
  useEffect(() => setV(saved), [saved]);
  const save = () => {
    if (v.trim() === saved) return;
    const next = { ...store.data.settings.nicknames };
    if (v.trim()) next[a.id] = v.trim(); else delete next[a.id];
    store.saveSettings({ ...store.data.settings, nicknames: next });
  };
  return <input className="input" value={v} placeholder={`Nickname, like ${placeholder}`} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} aria-label={`Nickname for ${a.name}`} />;
}

function IconPick({ a, value, compact }: { a: Account; value: AcctIcon; compact?: boolean }) {
  const set = (i: AcctIcon) => store.saveSettings({ ...store.data.settings, acctIcons: { ...store.data.settings.acctIcons, [a.id]: i } });
  return (
    <div className={`icon-pick ${compact ? 'compact' : ''}`} role="radiogroup" aria-label={`Icon for ${a.name}`}>
      {ICONS.map((i) => (
        <button key={i} type="button" role="radio" aria-checked={i === value} className={i === value ? 'on' : ''} title={ICON_LABEL[i]} onClick={() => set(i)}><Glyph name={i} /></button>
      ))}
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
        <span className="small muted">Ring</span>
        <Seg value={ringKindFor(data, a, meta.kind)} onChange={(v) => store.saveSettings({ ...store.data.settings, rings: { ...store.data.settings.rings, [a.id]: v } })}
          options={RING_KINDS.filter((k) => k !== 'spare' || meta.kind === 'bills').map((k) => [k, RING_LABEL[k]] as [RingKind, string])} />
      </div>
      <div className="row wrap">
        {a.plaidAccountId ? <span className="pill good">Linked</span> : (
          <>
            <span className="small muted">Balance</span>
            <div style={{ width: 140 }}><MoneyInput cents={bal} onChange={setBal} placeholder="0.00" /></div>
            <button className="btn sm" disabled={bal === null} onClick={async () => { await store.checkIn(a.id, bal!, day); setBal(null); playUpdated(store.data.settings.sound); }}>Set</button>
          </>
        )}
        <span className="spacer" />
        <IconPick a={a} value={iconFor(data, a)} compact />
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

/** A status light for the bank connection: green when the last refresh worked, blue while it runs, red when it needs you. */
function SyncLight() {
  const { health, syncing } = useClack();
  const e = health.error;
  const auto = useData().settings.plaidAutoMinutes;
  const state = syncing ? 'busy' : e ? 'bad' : health.lastOk ? 'good' : 'idle';
  const title = syncing ? 'Refreshing now' : e ? (e.signIn ? 'Needs you: sign in to your bank again' : 'Needs attention: the last refresh didn’t work') : health.lastOk ? 'Connected' : 'Not refreshed yet';
  const line = e
    ? `${e.signIn ? 'Unlink the bank below and link it again.' : e.message} Last good refresh ${ago(health.lastOk)}.`
    : health.lastOk ? `Last refresh ${ago(health.lastOk)}${auto ? `, and it refreshes ${auto >= 60 ? `every ${auto === 60 ? 'hour' : `${auto / 60} hours`}` : `every ${auto} minutes`} while StashMe is open` : ''}.` : 'Refresh now to pull in your balances.';
  return (
    <div className={`sync-light ${state}`} id="set-banks" role="status">
      <i className="sa-light" aria-hidden />
      <div><b>{title}</b><span>{line}</span></div>
    </div>
  );
}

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
      {linked.length > 0 && <SyncLight />}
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
      {busy && <div className="muted small">Plaid opened in your browser. Pick your bank and sign in there, and StashMe picks up the accounts when you finish.</div>}
      {err && <div className="answer no">{err}</div>}
      {mapping && <MapAccounts accounts={mapping} onClose={() => setMapping(null)} />}
      <Connections key={mapping ? 'm' : 'n'} />
      <div className="faint small">StashMe keeps its own Plaid keys and bank links, separate from Hoard. Balances refresh while the app is open, as often as Plaid gets new data from your bank.</div>
    </div>
  );
}

interface Conn { id: string; env: string; name: string; hoard?: boolean }

/** Each bank connection Clack holds, with the accounts it feeds. Disconnect removes it at Plaid, which stops Plaid billing for it. */
function Connections() {
  const data = useData();
  const [items, setItems] = useState<Conn[] | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const load = () => {
    const of = (hoard: boolean) => (xs: { item_id: string; env: string; institution: string | null }[]) => xs.map((x) => ({ id: x.item_id, env: x.env, name: x.institution ?? 'Bank', hoard }));
    if (isTauri) {
      Promise.all([plaid.items().then(of(false)), plaid.hoardItems().then(of(true)).catch(() => [] as Conn[])]).then(([a, b]) => setItems([...a, ...b])).catch((e) => setErr(String(e)));
    } else {
      const ids = [...new Set(data.accounts.map((a) => a.plaidItemId).filter((x): x is string => !!x))];
      const demo: Conn[] = localStorage.getItem('clack-demo-hoard') ? [{ id: 'hoard_demo', env: 'production', name: 'Gesa Credit Union', hoard: true }] : [];
      setItems([...ids.map((id) => ({ id, env: data.settings.plaidEnv, name: 'Gesa Credit Union' })), ...demo]);
    }
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!items) return null;
  if (!items.length) return <div className="faint small">No bank connections yet.</div>;
  const disconnect = async (c: Conn) => {
    setBusy(c.id); setErr('');
    try {
      if (isTauri) await (c.hoard ? plaid.hoardUnlink(c.id) : plaid.unlink(c.id));
      for (const a of store.data.accounts.filter((x) => x.plaidItemId === c.id)) await store.saveAccount({ ...a, plaidAccountId: null, plaidItemId: null });
      setAsk(null); load();
    } catch (e) { setErr(String(e).replace(/^Error:\s*/, '')); } finally { setBusy(null); }
  };
  return (
    <div className="card conns">
      <h3>Bank connections</h3>
      {items.map((c) => {
        const accts = c.hoard ? [] : sorted(data.accounts).filter((a) => a.plaidItemId === c.id);
        return (
          <div className="conn" key={c.id}>
            <div className="conn-head">
              <div className="conn-name"><b>{c.name}</b><span className="faint small">{c.env === 'production' ? 'Production' : 'Sandbox'} · {c.hoard ? 'left behind by Hoard, still billed' : accts.length ? `${accts.length} ${accts.length === 1 ? 'account' : 'accounts'}` : 'no accounts matched'}</span></div>
              <span className="spacer" />
              {ask === c.id ? (
                <>
                  <button className="btn" onClick={() => setAsk(null)} disabled={busy === c.id}>Keep</button>
                  <button className="btn danger" onClick={() => disconnect(c)} disabled={busy === c.id}>{busy === c.id ? 'Removing…' : 'Disconnect'}</button>
                </>
              ) : <button className="btn ghost" onClick={() => setAsk(c.id)}>Disconnect</button>}
            </div>
            {ask === c.id && <div className="muted small">This removes the connection at Plaid, so Plaid stops billing for it. Balances you already have stay, and you can link the bank again later.</div>}
            {accts.length > 0 && <div className="conn-accts">{accts.map((a) => <span key={a.id} className="conn-acct"><i className="kdot" style={{ background: metaFor(data, a).color }} />{nick(data, a)}</span>)}</div>}
          </div>
        );
      })}
      {err && <div className="answer no">{err}</div>}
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

// ---------- Game ----------

const HUD_LABEL: [keyof HudToggles, string, string][] = [
  ['tiers', 'Stash tiers', 'The savings ladder up front, with a splash for each new tier.'],
  ['payday', 'Green splash when money comes in', 'With your sound, if sound is on.'],
  ['heat', 'Heat stars', 'A wanted level for your spending. How it works is just below.'],
  ['missions', 'Missions', 'Small weekly challenges, with a splash when you finish one.'],
  ['cooldown', 'Cooldown', 'In Can I afford it, park a buy for a few days before it unlocks.'],
  ['paycount', 'Next payday', 'A countdown to payday, with the days of this pay period as dots.'],
  ['bills', 'Upcoming bills', 'The next few bills, with amounts and the account each comes from.'],
  ['score', 'Next score', 'One thing you’re saving for, with its own progress bar.'],
];

function Game() {
  const data = useData();
  const s = data.settings;
  const hud = hudOf(data);
  const setHud = (k: keyof HudToggles, v: boolean) => store.saveSettings({ ...store.data.settings, hud: { ...hudOf(store.data), [k]: v } });
  return (
    <div className="stack">
      <h3 className="sheet-h">What shows</h3>
      {HUD_LABEL.map(([k, label, hint]) => (
        <label className="row toggle-row" key={k}><input type="checkbox" checked={hud[k]} onChange={(e) => setHud(k, e.target.checked)} /><span><b>{label}</b><span className="faint small"> {hint}</span></span></label>
      ))}
      {hud.heat && <HeatExplainer />}
      {hud.cooldown && (
        <Field label="Cooldown length"><select className="input" style={{ width: 160 }} value={s.wishWaitDays} onChange={(e) => store.saveSettings({ ...store.data.settings, wishWaitDays: Number(e.target.value) })}>{[1, 2, 3, 5, 7, 14].map((d) => <option key={d} value={d}>{d} {d === 1 ? 'day' : 'days'}</option>)}</select></Field>
      )}
      <RoomEditor />
      <PayEditor />
      {hud.score && <ScoreEditor />}
      <TiersEditor />
      <MissionsEditor />
    </div>
  );
}

function HeatExplainer() {
  const data = useData();
  const day = useClack().day;
  const h = heatLevel(data, day);
  return (
    <div className="heat-explain">
      <b>How heat works</b>
      <p>StashMe looks at what went out of your Today’s limit accounts over the past week, with the most recent days counting the most, and compares that daily pace with today’s limit. Spend faster and stars light up from the right. Spend at or under the limit and they cool off over the next few days. Bills paid from other accounts and moves between your own accounts don’t count.</p>
      <div className="heat-levels">
        {HEAT_LEVELS.map((x, i) => <span key={x}><Stars n={i + 1} /><small>{x}× the limit</small></span>)}
      </div>
      {h && <p className="faint small">Right now: {heatLine(h).split(' Heat compares')[0]}</p>}
    </div>
  );
}

function RoomEditor() {
  const data = useData();
  const day = useClack().day;
  const room = data.settings.room ?? { accounts: [], minusBills: true };
  const shown = liveAccounts(data, day);
  const picked = roomAccounts(data, day).map((l) => l.account.id);
  const save = (p: Partial<typeof room>) => store.saveSettings({ ...store.data.settings, room: { ...room, accounts: picked, ...p } });
  const r = todaysRoom(data, day);
  return (
    <div className="stack">
      <h3 className="sheet-h" id="set-room">Today's limit</h3>
      <div className="muted small">Tick the accounts you spend from. Their balances, less any bills still due from them, are spread over the days until money comes in. The menu bar shows the same number.</div>
      <div className="room-picks">
        {shown.map((l) => (
          <label className="row toggle-row" key={l.account.id}>
            <input type="checkbox" checked={picked.includes(l.account.id)} onChange={(e) => save({ accounts: e.target.checked ? [...picked, l.account.id] : picked.filter((id) => id !== l.account.id) })} />
            <span><b>{nick(data, l.account)}</b><span className="faint small"> {l.cents === null ? 'not linked yet' : fmt(l.cents)}</span></span>
          </label>
        ))}
      </div>
      <label className="row toggle-row"><input type="checkbox" checked={room.minusBills} onChange={(e) => save({ minusBills: e.target.checked })} /><span><b>Take out bills due before payday</b><span className="faint small"> Only bills paid from the accounts ticked above.</span></span></label>
      {r && r.counted.length > 0 && <div className="room-math">{roomMath(data, r)}</div>}
    </div>
  );
}

const PAY_KINDS: [PaySchedule['kind'], string][] = [['first', '1st of the month'], ['last', 'Last of the month'], ['days', 'Pick days'], ['biweekly', 'Every two weeks'], ['weekly', 'Every week']];

function PayEditor() {
  const data = useData();
  const day = useClack().day;
  const s = data.settings.pay;
  const save = (next: PaySchedule | undefined) => store.saveSettings({ ...store.data.settings, pay: next });
  const set = (p: Partial<PaySchedule>) => save({ weekend: 'before', ...(s ?? { kind: 'first' }), ...p });
  const days = s?.kind === 'days' ? payDaysOf(s) : [];
  const flip = (d: number) => {
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
    set({ days: next.length ? next : [d] });
  };
  const p = payLook(s, day);
  return (
    <div className="stack">
      <h3 className="sheet-h" id="set-pay">Paydays</h3>
      <div className="muted small">When money comes in. The payday counter and today's limit both count down to the next one.</div>
      <div className="chips pay-kinds">
        {PAY_KINDS.map(([k, label]) => (
          <button key={k} className={s?.kind === k ? 'on' : ''} onClick={() => set({ kind: k, days: k === 'days' ? (s?.days?.length ? s.days : [15, 31]) : s?.days, anchor: k === 'weekly' || k === 'biweekly' ? s?.anchor ?? day : s?.anchor })}>{label}</button>
        ))}
        {s && <button className="clear" onClick={() => save(undefined)}>Not set</button>}
      </div>
      {s?.kind === 'days' && (
        <div className="pay-days" role="group" aria-label="Paydays">
          {Array.from({ length: 30 }, (_, i) => i + 1).map((d) => <button key={d} className={days.includes(d) ? 'on' : ''} onClick={() => flip(d)}>{d}</button>)}
          <button className={`last ${days.includes(31) ? 'on' : ''}`} onClick={() => flip(31)}>Last day</button>
        </div>
      )}
      {(s?.kind === 'weekly' || s?.kind === 'biweekly') && (
        <Field label="A recent payday"><input className="input" type="date" style={{ width: 180 }} value={s.anchor ?? day} max={day} onChange={(e) => e.target.value && set({ anchor: e.target.value })} /></Field>
      )}
      {s && (
        <Group label="When payday lands on a weekend">
          <Seg value={s.weekend ?? 'before'} onChange={(v) => set({ weekend: v })} options={[['before', 'Friday before'], ['after', 'Monday after'], ['keep', 'Same day']]} />
        </Group>
      )}
      {s && p && <div className="room-math">{payText(s)}. Next one is {shortDay(p.next)}{p.days === 0 ? ', today' : `, in ${p.days} ${p.days === 1 ? 'day' : 'days'}`}.</div>}
    </div>
  );
}

function ScoreEditor() {
  const data = useData();
  const day = useClack().day;
  const g = data.settings.score;
  const shown = liveAccounts(data, day);
  const fallback = shown.find((l) => l.meta.kind === 'savings')?.account.id ?? shown[0]?.account.id ?? '';
  const set = (p: Partial<NonNullable<typeof g>>) => store.saveSettings({ ...store.data.settings, score: { name: '', targetCents: 0, accountId: fallback, ...(g ?? {}), ...p } });
  return (
    <div className="stack">
      <h3 className="sheet-h" id="set-score">Next score</h3>
      <div className="muted small">The one thing you're saving for. It fills up from what sits in the account you pick.</div>
      <div className="row wrap score-edit">
        <input className="input" style={{ flex: '1 1 180px' }} placeholder="Like Tokyo trip" value={g?.name ?? ''} onChange={(e) => set({ name: e.target.value })} aria-label="What you're saving for" />
        <div style={{ width: 130 }}><MoneyInput cents={g?.targetCents || null} onChange={(c) => set({ targetCents: c ?? 0 })} placeholder="Goal" /></div>
        <select className="input" style={{ width: 180 }} value={g?.accountId ?? fallback} onChange={(e) => set({ accountId: e.target.value })} aria-label="Account it fills from">
          {shown.map((l) => <option key={l.account.id} value={l.account.id}>{nick(data, l.account)}</option>)}
        </select>
      </div>
    </div>
  );
}

function TiersEditor() {
  const data = useData();
  const ts = data.settings.tiers ?? { set: 'ramen', list: [], accounts: [] };
  const list = tierList(data);
  const save = (p: Partial<typeof ts>) => store.saveSettings({ ...store.data.settings, tiers: { ...ts, ...p } });
  // Any change to a tier makes the ladder your own, starting from the one showing.
  const edit = (next: Tier[]) => save({ set: 'custom', list: next });
  const savingsIds = sorted(data.accounts).filter((a) => metaFor(data, a).kind === 'savings').map((a) => a.id);
  const counted = ts.accounts.length ? ts.accounts : savingsIds;
  const toggleAcct = (id: string, on: boolean) => {
    const next = on ? [...new Set([...counted, id])] : counted.filter((x) => x !== id);
    save({ accounts: next.length && next.join() !== savingsIds.join() ? next : [] });
  };
  return (
    <div className="stack tiers-edit">
      <h3 className="sheet-h">Stash tiers</h3>
      <div className="chips" role="radiogroup" aria-label="Tier set">
        {TIER_SETS.map((x) => <button key={x.id} type="button" role="radio" aria-checked={ts.set === x.id} className={ts.set === x.id ? 'on' : ''} onClick={() => save({ set: x.id })}>{x.label}</button>)}
        {ts.set === 'custom' && <button type="button" role="radio" aria-checked className="on">Your own</button>}
      </div>
      {list.map((x, k) => (
        <div className="tier-edit" key={k}>
          <span className="rung-n">{k + 1}</span>
          <TextField value={x.name} onSave={(name) => edit(list.map((y, j) => (j === k ? { ...y, name } : y)))} label={`Tier ${k + 1} name`} />
          <div style={{ width: 130 }}><MoneyInput cents={x.cents} onChange={(c) => c !== null && c > 0 && edit(list.map((y, j) => (j === k ? { ...y, cents: c } : y)))} /></div>
          <button className="icon-btn" title="Remove tier" disabled={list.length <= 1} onClick={() => edit(list.filter((_, j) => j !== k))}>×</button>
        </div>
      ))}
      <div className="row"><button className="btn sm" onClick={() => edit([...list, { name: 'New tier', cents: (list[list.length - 1]?.cents ?? 0) * 2 || 100000 }])}>Add a tier</button>
        {ts.set === 'custom' && <span className="faint small">Pick a set above to start over from it.</span>}</div>
      <div className="small muted">Counts toward the tiers{ts.accounts.length ? '' : ' (every savings account until you pick)'}:</div>
      <div className="chips">
        {sorted(data.accounts).filter((a) => metaFor(data, a).kind !== 'hide').map((a) => {
          const on = counted.includes(a.id);
          return <button key={a.id} type="button" role="checkbox" aria-checked={on} className={on ? 'on' : ''} onClick={() => toggleAcct(a.id, !on)}>{nick(data, a)}</button>;
        })}
      </div>
    </div>
  );
}

function TextField({ value, onSave, label }: { value: string; onSave: (v: string) => void; label: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <input className="input" value={v} aria-label={label} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() && v.trim() !== value && onSave(v.trim())} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />;
}

function MissionsEditor() {
  const data = useData();
  const ms = data.settings.missions ?? [];
  const cats = [...new Set(['Eating out', ...data.transactions.filter((t) => t.kind === 'expense' && t.category).map((t) => t.category)])].sort();
  const save = (next: Mission[]) => store.saveSettings({ ...store.data.settings, missions: next });
  const patch = (id: string, p: Partial<Mission>) => save(ms.map((m) => (m.id === id ? { ...m, ...p } : m)));
  const add = (m: Omit<Mission, 'id'>) => save([...ms, { ...m, id: newId('mission') }]);
  return (
    <div className="stack missions-edit">
      <h3 className="sheet-h">Missions</h3>
      <div className="muted small">Each runs Monday to the day you pick, and starts fresh every week.</div>
      {ms.map((m) => (
        <div className="mission-edit" key={m.id}>
          <div className="row"><input type="checkbox" checked={m.on} onChange={(e) => patch(m.id, { on: e.target.checked })} aria-label="On" /><b>{missionTitle(m)}</b><span className="spacer" /><button className="icon-btn" title="Delete mission" onClick={() => save(ms.filter((x) => x.id !== m.id))}>×</button></div>
          <div className="row wrap">
            {m.kind === 'cap' ? (
              <>
                <select className="input" style={{ width: 170 }} value={m.category ?? 'Eating out'} onChange={(e) => patch(m.id, { category: e.target.value })} aria-label="Category">{cats.map((c) => <option key={c} value={c}>{c}</option>)}</select>
                <span className="small muted">at most</span>
                <div style={{ width: 120 }}><MoneyInput cents={m.capCents ?? 0} onChange={(c) => patch(m.id, { capCents: c ?? 0 })} placeholder="0.00" /></div>
              </>
            ) : (
              <><span className="small muted">Move</span><div style={{ width: 120 }}><MoneyInput cents={m.goalCents ?? 0} onChange={(c) => patch(m.id, { goalCents: c ?? 0 })} /></div><span className="small muted">into savings</span></>
            )}
            <span className="small muted">until</span>
            <select className="input" style={{ width: 130 }} value={m.endDow} onChange={(e) => patch(m.id, { endDow: Number(e.target.value) })} aria-label="Ends">{[1, 2, 3, 4, 5, 6, 7].map((d) => <option key={d} value={d}>{weekdayName(d)}</option>)}</select>
          </div>
        </div>
      ))}
      <div className="row wrap">
        <button className="btn sm" onClick={() => add({ kind: 'cap', category: 'Eating out', capCents: 6000, endDow: 7, on: true })}>Add a spending cap</button>
        <button className="btn sm" onClick={() => add({ kind: 'cap', category: 'Eating out', capCents: 0, endDow: 5, on: true })}>Add a no-spend run</button>
        <button className="btn sm" onClick={() => add({ kind: 'save', goalCents: 10000, endDow: 7, on: true })}>Add a stash goal</button>
      </div>
    </div>
  );
}

// ---------- Look ----------

/** Like Field, but a plain block, so a click on its words never presses the first button inside. */
function Group({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field"><span>{label}</span>{children}</div>;
}

function SoundRow({ kind, volume }: { kind: SoundKind; volume: number }) {
  const { toast } = useClack();
  const k = SOUND_KINDS.find((x) => x.id === kind)!;
  const [name, setName] = useState<string | null>(null);
  useEffect(() => { loadSound(kind).then((f) => setName(f?.name ?? null)); }, [kind]);
  const pick = useRef<HTMLInputElement>(null);
  return (
    <div className="sound-row">
      <button className="play-btn" title={`Play ${k.label.toLowerCase()}`} aria-label={`Play ${k.label}`} onClick={() => playSound(kind, { on: true, volume }, true)}><svg viewBox="0 0 16 16"><path d="M5 3.5v9l7.5-4.5z" /></svg></button>
      <div className="sound-text"><b>{k.label}</b><span className="faint small">{name ?? k.stand} · {k.hint}</span></div>
      <button className="btn sm" onClick={() => pick.current?.click()}>Choose sound…</button>
      {name && <button className="btn sm ghost" onClick={async () => { await clearSound(kind); setName(null); }}>Reset</button>}
      <input ref={pick} type="file" accept="audio/*,.mp3,.m4a,.wav,.aiff" hidden onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = '';
        if (!f) return;
        if (f.size > 8 * 1024 * 1024) { toast('That file is over 8 MB. A short clip works best.'); return; }
        try { await saveSound(kind, f); } catch { toast("StashMe couldn't keep that file. Try it again, or a different one."); return; }
        if (!(await canPlay(kind))) { await clearSound(kind); setName(null); toast(`StashMe can't play ${f.name}. An MP3, M4A or WAV file works.`); return; }
        setName(f.name);
        playSound(kind, { on: true, volume }, true);
      }} />
    </div>
  );
}

/** Reads a picked file as a data address, for fonts. */
const asDataUrl = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(f); });

function Look() {
  const data = useData();
  const { toast, splash } = useClack();
  const s = data.settings;
  const set = (p: Partial<typeof s>) => store.saveSettings({ ...store.data.settings, ...p });
  const feat = (k: keyof typeof s.features, v: boolean) => set({ features: { ...s.features, [k]: v } });
  const sound = s.sound ?? { on: true, volume: 60 };
  const [fontName, setFontName] = useState<string | null>(numberFontName());
  const fontIn = useRef<HTMLInputElement>(null);
  return (
    <div className="stack">
      <Group label="Background">
        <div className="bd-pick" role="radiogroup" aria-label="Background">
          {BACKDROPS.map((b) => (
            <button key={b.id} type="button" role="radio" aria-checked={(s.backdrop ?? 'dusk') === b.id} className={(s.backdrop ?? 'dusk') === b.id ? 'on' : ''} onClick={() => set({ backdrop: b.id })}>
              <i style={{ background: b.swatch }} /><span>{b.label}</span>
            </button>
          ))}
        </div>
      </Group>
      <Group label={`Frosted glass: ${(s.frost ?? 60) < 25 ? 'clear' : (s.frost ?? 60) < 60 ? 'light' : (s.frost ?? 60) < 85 ? 'frosted' : 'milky'}`}>
        <input type="range" min={0} max={100} value={s.frost ?? 60} onChange={(e) => set({ frost: Number(e.target.value) })} className="slider" aria-label="How frosted" />
      </Group>
      <Group label="Account style"><Seg value={s.acctStyle ?? 'ring'} onChange={(v) => set({ acctStyle: v })} options={[['ring', 'Labeled ring'], ['tile', 'Tile icons'], ['dot', 'Color dot']]} /></Group>
      <Group label="Tier bar"><Seg value={s.tierStyle ?? 'plain'} onChange={(v) => set({ tierStyle: v })} options={[['plain', 'Plain bar'], ['meter', 'Vault meter'], ['board', 'Loot board']]} /></Group>
      <Group label="Number font">
        <div className="row wrap">
          <span className="small">{fontName ?? 'Anton, built in'}</span>
          <button className="btn sm" onClick={() => fontIn.current?.click()}>Choose font file…</button>
          {fontName && <button className="btn sm ghost" onClick={() => { clearNumberFont(); setFontName(null); }}>Use built in</button>}
          <input ref={fontIn} type="file" accept=".otf,.ttf,.woff,.woff2,font/*" hidden onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = '';
            if (!f) return;
            saveNumberFont(f.name.replace(/\.[^.]+$/, ''), await asDataUrl(f));
            const ok = await loadNumberFont();
            if (ok) setFontName(ok); else { clearNumberFont(); toast('That file didn’t load as a font.'); }
          }} />
        </div>
        <div className="faint small">Your font stays on this Mac. Pick your Pricedown file here.</div>
      </Group>
      <Group label="Sounds">
        <div className="row wrap">
          <input type="checkbox" checked={sound.on} onChange={(e) => set({ sound: { ...sound, on: e.target.checked } })} aria-label="Sounds on" />
          <span className="vol-lbl">{sound.on ? 'Volume' : 'Off'}</span>
          <input type="range" min={0} max={100} value={sound.volume} onChange={(e) => set({ sound: { ...sound, volume: Number(e.target.value) } })} className="slider vol" aria-label="Volume" disabled={!sound.on} />
          <span className="faint small vol-n">{sound.volume}%</span>
        </div>
        <div className="sound-list">
          {SOUND_KINDS.map((k) => <SoundRow key={k.id} kind={k.id} volume={sound.volume} />)}
        </div>
        <div className="faint small">Your files stay on this Mac. A short clip under 8 MB works best.</div>
      </Group>
      <div className="row"><button className="btn sm" onClick={() => splash(moneySplash(240000, 'Pay day · a preview'))}>Preview the green splash</button></div>
      <Group label="Animations"><Seg value={s.motion} onChange={(v) => set({ motion: v })} options={[['full', 'Bouncy'], ['reduced', 'Calm']]} /></Group>
      <label className="row"><input type="checkbox" checked={s.features.menuBar} onChange={(e) => feat('menuBar', e.target.checked)} />Today's limit in the menu bar</label>
      <label className="row"><input type="checkbox" checked={s.features.celebrations} onChange={(e) => feat('celebrations', e.target.checked)} />A little cheer when a cooled-down buy is bought</label>
    </div>
  );
}
