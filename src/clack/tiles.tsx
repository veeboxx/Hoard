// What each tile shows. A tile gets its size (s, m or l) and shows more as it grows.

import { useMemo, useState, type ReactNode } from 'react';
import { accountBalance } from '../core/budget';
import { type Cents, fmt } from '../core/money';
import { type Day, addDays, daysInMonth, monthOf, shortDay } from '../core/dates';
import { newId } from '../core/ops';
import {
  KIND_LABEL, affordLive, billsLeft, daysToGo, liveAccounts, monthsText, savingsHealth, todaysRoom, wishLooks, type LiveAccount,
} from '../core/live';
import type { BudgetData } from '../core/types';
import { store } from '../store';
import { Icon, Money, MoneyInput, Seg } from '../ui/kit';
import { useClack } from './ctx';
import type { TileSize, TileView } from './Grid';

const Dot = ({ color }: { color: string }) => <i className="kdot" style={{ background: color }} />;

/** "3 min ago", "2 hours ago", "yesterday". */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return 'not yet';
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ${h === 1 ? 'hour' : 'hours'} ago`;
  return h < 48 ? 'yesterday' : `${Math.round(h / 24)} days ago`;
}

/** The last few weeks of an account's balance, from its first known balance on. */
function history(data: BudgetData, id: string, day: Day, n = 30): Cents[] {
  const first = data.checkins.filter((c) => c.accountId === id).reduce<Day | null>((a, c) => (!a || c.date < a ? c.date : a), null);
  if (!first) return [];
  const out: Cents[] = [];
  for (let k = n - 1; k >= 0; k--) {
    const d = addDays(day, -k);
    if (d >= first) out.push(accountBalance(data, id, d).cents);
  }
  return out;
}

function Spark({ points, color }: { points: Cents[]; color: string }) {
  if (points.length < 3) return null;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = hi - lo || 1;
  const xy = points.map((p, k) => [(k / (points.length - 1)) * 100, 28 - ((p - lo) / span) * 24]);
  const line = xy.map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');
  const id = `g${color.replace('#', '')}`;
  return (
    <svg className="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".22" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <path d={`${line} L100 30 L0 30 Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function Meter({ share, pace, color }: { share: number; pace?: number; color: string }) {
  const w = Math.max(0, Math.min(1, share));
  return (
    <div className="meter">
      <i style={{ transform: `scaleX(${w})`, background: color }} />
      {pace !== undefined && <b style={{ left: `${Math.max(0, Math.min(1, pace)) * 100}%` }} title="Where an even pace would put you" />}
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <div className="tile-empty">{children}</div>;

// ---------- Today's room ----------

function Room({ data, size }: { data: BudgetData; size: TileSize }) {
  const { day } = useClack();
  const r = todaysRoom(data, day)!;
  const left = daysToGo(day) / daysInMonth(monthOf(day));
  if (!r.counted.length) return <Empty>{r.missing.map((l) => l.account.name).join(' and ')} {r.missing.length === 1 ? "isn't" : "aren't"} linked yet. Link it or enter a balance to see your room.</Empty>;
  return (
    <div className="room">
      <div className="hero-num"><Money cents={r.perDayCents} exact /></div>
      <div className="sub">a day for the {r.days} {r.days === 1 ? 'day' : 'days'} left</div>
      {size !== 's' && <div className="room-total"><Money cents={r.totalCents} /> to spend this month across {r.counted.map((l) => l.account.name).join(' and ')}</div>}
      {size !== 's' && (
        <div className="room-list">
          {r.counted.map((l) => (
            <div className="room-row" key={l.account.id}>
              <div className="row"><Dot color={l.meta.color} /><span className="nm">{l.account.name}</span><span className="spacer" /><Money cents={l.cents!} /></div>
              {l.meta.monthlyCents > 0 && <Meter share={l.cents! / l.meta.monthlyCents} pace={left} color={l.meta.color} />}
            </div>
          ))}
          {r.missing.length > 0 && <div className="faint small">{r.missing.map((l) => l.account.name).join(' and ')} not counted: no balance yet.</div>}
        </div>
      )}
    </div>
  );
}

// ---------- One account ----------

function Account({ data, l, size }: { data: BudgetData; l: LiveAccount; size: TileSize }) {
  const { day } = useClack();
  const [editing, setEditing] = useState(false);
  const [cents, setCents] = useState<Cents | null>(null);
  const points = useMemo(() => (size === 's' ? [] : history(data, l.account.id, day)), [data, l.account.id, day, size]);
  const save = async () => {
    if (cents === null) return;
    await store.checkIn(l.account.id, cents, day);
    setEditing(false); setCents(null);
  };
  if (editing || l.cents === null) {
    return (
      <div className="acct-tile">
        {l.cents === null && !editing ? (
          <>
            <div className="faint small">No balance yet.</div>
            <button className="btn sm" onClick={() => setEditing(true)}>Enter balance</button>
          </>
        ) : (
          <form className="enter" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <MoneyInput cents={cents} onChange={setCents} autoFocus placeholder={l.cents !== null ? (l.cents / 100).toFixed(2) : '0.00'} />
            <div className="row"><button className="btn sm primary" type="submit" disabled={cents === null}>Save</button><button className="btn sm ghost" type="button" onClick={() => setEditing(false)}>Cancel</button></div>
          </form>
        )}
      </div>
    );
  }
  const monthly = l.meta.kind === 'spending' && l.meta.monthlyCents > 0 ? l.meta.monthlyCents : 0;
  return (
    <div className="acct-tile">
      <div className="big-num"><Money cents={l.cents} /></div>
      <div className="sub">
        {monthly ? `of ${fmt(monthly)} this month` : KIND_LABEL[l.meta.kind]}
        {size !== 's' && <> · {l.linked ? 'linked' : <button className="link" onClick={() => setEditing(true)}>{l.asOf ? `entered ${shortDay(l.asOf)}` : 'update'}</button>}</>}
      </div>
      {size !== 's' && <Spark points={points} color={l.meta.color} />}
    </div>
  );
}

// ---------- Bills ----------

function Bills({ data, size }: { data: BudgetData; size: TileSize }) {
  const { day, toast } = useClack();
  const b = billsLeft(data, day)!;
  const markPaid = async (id: string, name: string) => {
    await store.saveSettings({ ...store.data.settings, billsPaid: { ...store.data.settings.billsPaid, [id]: monthOf(day) } });
    toast(`${name} marked paid for this month`);
  };
  const cushion = b.cushionCents;
  return (
    <div className="bills">
      <div className="head-row">
        <div>
          <div className="big-num">{b.due.length ? <Money cents={b.dueCents} /> : <span className="num">Done</span>}</div>
          <div className="sub">{b.due.length ? `${b.due.length} still to pay this month` : 'every bill this month is paid'}</div>
        </div>
        {cushion !== null && size !== 's' && <span className={`pill ${cushion >= 0 ? 'good' : 'bad'}`}>{cushion >= 0 ? `${fmt(cushion)} to spare` : `${fmt(-cushion)} short`}</span>}
      </div>
      {size === 's' && cushion !== null && <div className={`small ${cushion >= 0 ? 'good-text' : 'bad-text'}`}>{cushion >= 0 ? `${fmt(cushion)} to spare` : `${fmt(-cushion)} short`}</div>}
      {size !== 's' && b.due.length > 0 && (
        <div className="list">
          {b.due.map((d) => (
            <div className="li-row" key={d.bill.id}>
              <span className="when">{shortDay(d.due)}</span>
              <span className="nm">{d.bill.name}{d.bill.isEstimate && <span className="faint"> (about)</span>}</span>
              <span className="spacer" />
              <span className="num">{fmt(d.bill.amountCents)}</span>
              <button className="btn sm ghost" onClick={() => markPaid(d.bill.id, d.bill.name)} title="Mark paid for this month">Paid</button>
            </div>
          ))}
        </div>
      )}
      {size !== 's' && b.accounts.some((l) => l.cents === null) && <div className="faint small">Add a balance for {b.accounts.filter((l) => l.cents === null).map((l) => l.account.name).join(' and ')} to see the cushion.</div>}
    </div>
  );
}

// ---------- Savings ----------

function Savings({ data, size }: { data: BudgetData; size: TileSize }) {
  const { day } = useClack();
  const s = savingsHealth(data, day)!;
  const months = s.months ?? 0;
  const cells = Math.max(6, Math.min(24, Math.ceil(months / 6) * 6));
  return (
    <div className="savings">
      <div className="head-row">
        <div>
          <div className="big-num"><Money cents={s.cents} /></div>
          <div className="sub">
            {s.growthCents !== null && <span className={s.growthCents >= 0 ? 'good-text' : 'bad-text'}>{s.growthCents >= 0 ? '+' : '−'}{fmt(Math.abs(s.growthCents))} this month</span>}
            {s.growthCents === null && 'savings'}
          </div>
        </div>
        {s.months !== null && size !== 's' && <span className="pill good">about {monthsText(s.months)}</span>}
      </div>
      {s.months !== null && size !== 's' && (
        <>
          <div className="blocks" style={{ ['--cells' as string]: cells }} title={`Covers about ${monthsText(months)} of costs`}>
            {Array.from({ length: cells }, (_, k) => {
              const fill = Math.max(0, Math.min(1, months - k));
              return <i key={k} style={{ ['--fill' as string]: fill, ['--k' as string]: k }} />;
            })}
          </div>
          <div className="faint small">Each block is a month of bills and spending ({fmt(s.costCents)}).</div>
        </>
      )}
      {s.months !== null && size === 's' && <div className="small muted">covers about {monthsText(s.months)}</div>}
    </div>
  );
}

// ---------- Can I afford it ----------

function Afford({ data, size }: { data: BudgetData; size: TileSize }) {
  const { day, toast } = useClack();
  const choices = liveAccounts(data, day).filter((l) => l.meta.kind === 'spending' || l.meta.kind === 'savings');
  const [cents, setCents] = useState<Cents | null>(null);
  const [pick, setPick] = useState<string>(choices[0]?.account.id ?? '');
  const [name, setName] = useState('');
  const accountId = choices.some((l) => l.account.id === pick) ? pick : choices[0]?.account.id ?? '';
  const res = cents && cents > 0 && accountId ? affordLive(data, day, cents, accountId) : null;
  const wait = data.settings.wishWaitDays || 3;
  const park = async () => {
    if (!cents) return;
    const w = { id: newId('wish'), name: name.trim() || `Something for ${fmt(cents)}`, priceCents: cents, accountId, addedOn: day, checkOn: addDays(day, wait) };
    await store.saveSettings({ ...store.data.settings, wishes: [...(store.data.settings.wishes ?? []), w] });
    toast(`Parked. I'll bring it back on ${shortDay(w.checkOn)}.`);
    setCents(null); setName('');
  };
  return (
    <div className="afford">
      <div className="afford-in">
        <MoneyInput cents={cents} onChange={setCents} className="input money big-input" placeholder="How much?" />
        {size === 'l' && <input className="input" placeholder="What is it? (optional)" value={name} onChange={(e) => setName(e.target.value)} />}
      </div>
      {choices.length > 1 && <Seg value={accountId} onChange={setPick} options={choices.map((l) => [l.account.id, l.account.name] as [string, string])} />}
      {res && (
        <div className={`verdict ${res.ok === true ? 'yes' : res.ok === false ? 'no' : ''}`} key={`${cents}-${accountId}`}>
          {res.ok !== null && <b className="yn">{res.ok ? 'Yes' : 'No'}</b>}
          <span>{res.ok ? res.answer.replace(/^Yes\. /, '') : res.answer}</span>
          {size !== 's' && res.tradeoffs.length > 0 && <ul>{res.tradeoffs.map((t) => <li key={t}>{t}</li>)}</ul>}
        </div>
      )}
      {res && data.settings.features.wishlist && size !== 's' && (
        <div className="row"><button className="btn sm" onClick={park}>Wait {wait} days on it</button><span className="faint small">It goes on your wishlist.</span></div>
      )}
      {!res && size !== 's' && <div className="faint small">Type a price and pick where it would come from.</div>}
    </div>
  );
}

// ---------- Wishlist ----------

function Wishes({ data, size }: { data: BudgetData; size: TileSize }) {
  const { day, toast, celebrate } = useClack();
  const looks = wishLooks(data, day);
  const drop = async (id: string) => store.saveSettings({ ...store.data.settings, wishes: store.data.settings.wishes.filter((w) => w.id !== id) });
  if (!looks.length) return <Empty>Nothing waiting. In Can I afford it, choose Wait on it to park something here.</Empty>;
  return (
    <div className="list wishes">
      {looks.map(({ wish, due, afford }) => (
        <div className={`wish ${due ? 'due' : ''}`} key={wish.id}>
          <div className="row"><span className="nm">{wish.name}</span><span className="spacer" /><span className="num">{fmt(wish.priceCents)}</span></div>
          {due ? (
            <div className="row wrap">
              <span className={`pill ${afford.ok ? 'good' : 'warn'}`}>{afford.ok ? 'You can afford it' : 'Still short'}</span>
              <span className="spacer" />
              <button className="btn sm" onClick={async () => { await drop(wish.id); if (data.settings.features.celebrations) celebrate('Enjoy it', `${wish.name} waited its turn.`); }}>Bought</button>
              <button className="btn sm ghost" onClick={async () => { await drop(wish.id); toast(`Skipped ${wish.name}. That's ${fmt(wish.priceCents)} still yours.`); }}>Skip</button>
            </div>
          ) : (
            size !== 's' && <div className="faint small">Back on {shortDay(wish.checkOn)}</div>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------- Bank sync ----------

function Sync({ data, size }: { data: BudgetData; size: TileSize }) {
  const { syncing, lastSync, syncNow, settings } = useClack();
  const linked = data.accounts.filter((a) => a.plaidAccountId);
  const stale = lastSync ? Date.now() - Date.parse(lastSync) > 6 * 3600_000 : true;
  return (
    <div className="sync">
      <div className="row">
        <i className={`status ${!linked.length ? '' : syncing ? 'busy' : stale ? 'warn' : 'ok'}`} />
        <b>{!linked.length ? 'No banks linked' : syncing ? 'Refreshing…' : lastSync ? `Updated ${ago(lastSync)}` : 'Not refreshed yet'}</b>
      </div>
      {linked.length > 0 && <div className="sub">{linked.length} linked {linked.length === 1 ? 'account' : 'accounts'}</div>}
      {size !== 's' && linked.length > 0 && <div className="list">{linked.map((a) => <div className="small muted" key={a.id}>{a.name}</div>)}</div>}
      <div className="row wrap">
        {linked.length > 0 && <button className="btn sm" onClick={syncNow} disabled={syncing}><Icon name="refresh" className={syncing ? 'spin' : ''} />Refresh</button>}
        <button className={`btn sm ${linked.length ? 'ghost' : 'primary'}`} onClick={() => settings('banks')}>{linked.length ? 'Bank links' : 'Link a bank'}</button>
      </div>
    </div>
  );
}

// ---------- The tile for an id ----------

export function tileView(id: string, size: TileSize, data: BudgetData, day: Day): TileView | null {
  if (id === 'room') return todaysRoom(data, day) ? { title: "Today's room", body: <Room data={data} size={size} />, tone: 'feature' } : null;
  if (id === 'bills') return billsLeft(data, day) ? { title: 'Bills left', body: <Bills data={data} size={size} /> } : null;
  if (id === 'savings') return savingsHealth(data, day) ? { title: 'Savings', body: <Savings data={data} size={size} /> } : null;
  if (id === 'afford') return { title: 'Can I afford it?', body: <Afford data={data} size={size} /> };
  if (id === 'wish') return { title: 'Wishlist', body: <Wishes data={data} size={size} /> };
  if (id === 'sync') return { title: 'Bank sync', body: <Sync data={data} size={size} /> };
  if (id.startsWith('acct:')) {
    const l = liveAccounts(data, day).find((x) => x.account.id === id.slice(5));
    if (!l) return null;
    return { title: <><Dot color={l.meta.color} />{l.account.name}</>, body: <Account data={data} l={l} size={size} />, tone: 'account' };
  }
  return null;
}

