// What each tile shows. A tile gets its size (s, m or l) and shows more as it grows.

import { playUpdated } from './sound';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { type Cents, fmt } from '../core/money';
import { type Day, addDays, monthOf, shortDay } from '../core/dates';
import { newId } from '../core/ops';
import {
  FOUR_LABEL, FOUR_SLOTS, KIND_LABEL, affordLive, nick, fourAccounts, balanceSeries, billsLeft, liveAccounts, stretchLeft, monthsText, savingsHealth, seriesTotal, todaysRoom, wishLooks,
  type BalancePoint, type LiveAccount,
} from '../core/live';
import type { BudgetData, TileDisplay, TileFont, TileStyle } from '../core/types';
import { store } from '../store';
import { Icon, Money, MoneyInput } from '../ui/kit';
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

const span = (size: TileSize) => (size === 'l' ? 90 : 30);

/** A line of the balance over time. The part rebuilt from bank history before Clack's first balance is dotted. */
function Spark({ points, color, big }: { points: BalancePoint[]; color: string; big?: boolean }) {
  if (points.length < 3) return <div className="faint small spark-none">The line fills in as days go by.</div>;
  const vals = points.map((p) => p.cents);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const range = hi - lo || 1;
  const xy = vals.map((v, k) => [(k / (vals.length - 1)) * 100, 28 - ((v - lo) / range) * 24] as const);
  const path = (a: number, b: number) => xy.slice(a, b + 1).map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');
  const lastEst = points.reduce((a, p, k) => (p.estimated ? k : a), -1);
  const id = `g${color.replace('#', '')}${big ? 'b' : ''}`;
  return (
    <div className={`spark-wrap ${big ? 'big' : ''}`}>
      <svg className="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden>
        <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".22" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
        <path d={`${path(0, xy.length - 1)} L100 30 L0 30 Z`} fill={`url(#${id})`} />
        {lastEst >= 0 && <path d={path(0, Math.min(lastEst + 1, xy.length - 1))} fill="none" stroke={color} strokeWidth="1.6" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" strokeLinecap="round" opacity=".75" />}
        {lastEst + 1 < xy.length - 1 && <path d={path(Math.max(lastEst + 1, 0), xy.length - 1)} fill="none" stroke={color} strokeWidth="1.8" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />}
      </svg>
      {big && <div className="spark-axis"><span>{shortDay(points[0].day)}</span>{lastEst >= 0 && <span className="faint">dotted: rebuilt from bank history</span>}<span>{fmt(lo)} to {fmt(hi)}</span></div>}
    </div>
  );
}

/** A ring that fills from the top. */
function Ring({ share, color, children }: { share: number; color: string; children?: ReactNode }) {
  const f = Math.max(0, Math.min(1, share));
  const c = 2 * Math.PI * 42;
  return (
    <div className="ring">
      <svg viewBox="0 0 100 100" aria-hidden>
        <circle cx="50" cy="50" r="42" className="ring-track" />
        <circle cx="50" cy="50" r="42" className="ring-fill" style={{ stroke: color, strokeDasharray: `${c}`, strokeDashoffset: `${c * (1 - f)}` }} />
      </svg>
      <div className="ring-mid">{children}</div>
    </div>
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

function Room({ data, size, display }: { data: BudgetData; size: TileSize; display: TileDisplay }) {
  const { day } = useClack();
  const r = todaysRoom(data, day)!;
  const ids = r.counted.map((l) => l.account.id);
  const line = useMemo(() => (display === 'line' ? seriesTotal(data, ids, day, span(size)) : []), [display, data, ids.join(), day, size]);
  if (!r.counted.length) return <Empty>{r.missing.map((l) => l.account.name).join(' and ')} {r.missing.length === 1 ? "isn't" : "aren't"} linked yet. Link it or enter a balance to see your room.</Empty>;
  const start = r.startCents;
  const color = r.counted[0].meta.color;
  const head = (
    <>
      <div className="hero-num"><Money cents={r.perDayCents} exact /></div>
      <div className="sub">a day until money comes in around {shortDay(r.next)}</div>
    </>
  );
  const total = size !== 's' && <div className="room-total"><Money cents={r.totalCents} /> left across {r.counted.map((l) => l.account.name).join(' and ')}</div>;
  if (display === 'ring' && start) {
    const used = Math.min(1, Math.max(0, 1 - r.totalCents / start));
    return (
      <div className="room ring-layout">
        <Ring share={used} color={color}><Money cents={r.perDayCents} exact className="ring-num" /><span className="ring-cap">a day</span></Ring>
        <div className="ring-side">
          <div className="sub">{Math.round(used * 100)}% of what came in last time is spent, and more should come in around {shortDay(r.next)}.</div>
          {total}
        </div>
      </div>
    );
  }
  return (
    <div className="room">
      {head}
      {total}
      {display === 'line' && size !== 's' && <Spark points={line} color={color} big={size === 'l'} />}
      {display === 'bar' && size !== 's' && (
        <div className="room-list">
          {r.counted.map((l) => (
            <div className="room-row" key={l.account.id}>
              <div className="row"><Dot color={l.meta.color} /><span className="nm">{l.account.name}</span><span className="spacer" /><Money cents={l.cents!} /></div>
              {l.refill?.startCents ? <Meter share={l.cents! / l.refill.startCents} pace={stretchLeft(l.refill, day)} color={l.meta.color} /> : null}
            </div>
          ))}
          {r.missing.length > 0 && <div className="faint small">{r.missing.map((l) => l.account.name).join(' and ')} not counted: no balance yet.</div>}
        </div>
      )}
    </div>
  );
}

// ---------- One account ----------

function Account({ data, l, size, display }: { data: BudgetData; l: LiveAccount; size: TileSize; display: TileDisplay }) {
  const { day } = useClack();
  const [editing, setEditing] = useState(false);
  const [cents, setCents] = useState<Cents | null>(null);
  const points = useMemo(() => (size === 's' || display !== 'line' ? [] : balanceSeries(data, l.account.id, day, span(size))), [data, l.account.id, day, size, display]);
  const save = async () => {
    if (cents === null) return;
    await store.checkIn(l.account.id, cents, day);
    playUpdated(store.data.settings.sound);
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
  const monthly = l.refill?.startCents ?? 0;
  const sub = (
    <div className="sub">
      {monthly && l.refill?.last ? `left of ${fmt(monthly)} from ${shortDay(l.refill.last)}` : KIND_LABEL[l.meta.kind]}
      {size !== 's' && <> · {l.linked ? 'linked' : <button className="link" onClick={() => setEditing(true)}>{l.asOf ? `entered ${shortDay(l.asOf)}` : 'update'}</button>}</>}
    </div>
  );
  if (display === 'ring' && monthly) {
    return (
      <div className="acct-tile ring-layout">
        <Ring share={1 - l.cents / monthly} color={l.meta.color}><Money cents={l.cents} className="ring-num" /><span className="ring-cap">left</span></Ring>
        {size !== 's' && <div className="ring-side">{sub}</div>}
      </div>
    );
  }
  const left = stretchLeft(l.refill, day);
  return (
    <div className="acct-tile">
      <div className="big-num"><Money cents={l.cents} /></div>
      {sub}
      {display === 'bar' && monthly > 0 && <div className="acct-bar"><Meter share={l.cents / monthly} pace={left} color={l.meta.color} /></div>}
      {display === 'line' && size !== 's' && <Spark points={points} color={l.meta.color} big={size === 'l'} />}
    </div>
  );
}

// ---------- The four accounts ----------

function Four({ data, size }: { data: BudgetData; size: TileSize }) {
  const { day, settings } = useClack();
  const four = fourAccounts(data);
  const ls = liveAccounts(data, day);
  const b = billsLeft(data, day);
  const sav = savingsHealth(data, day);
  return (
    <div className="four">
      {FOUR_SLOTS.map((slot) => {
        const a = four[slot];
        const l = a ? ls.find((x) => x.account.id === a.id) : undefined;
        const color = l?.meta.color ?? 'var(--line-strong)';
        let note: ReactNode = null;
        let meter: ReactNode = null;
        if (l && l.cents !== null) {
          if (slot === 'main') note = b && b.dueCents > 0 ? <>{fmt(b.dueCents)} of bills still due</> : 'Bills paid for the month';
          else if (slot === 'savings') note = sav && sav.months !== null ? <>covers about {monthsText(sav.months)}</> : KIND_LABEL[l.meta.kind];
          else if (l.refill?.startCents && l.refill.last) {
            note = <>left of {fmt(l.refill.startCents)} from {shortDay(l.refill.last)}</>;
            meter = <Meter share={l.cents / l.refill.startCents} pace={stretchLeft(l.refill, day)} color={l.meta.color} />;
          } else note = 'to spend';
        }
        return (
          <div className={`four-col ${a ? '' : 'empty'}`} key={slot} style={{ ['--acc' as string]: color }}>
            <div className="four-slot">{FOUR_LABEL[slot]}{a && a.name.toLowerCase() !== FOUR_LABEL[slot].toLowerCase() && <span className="four-name">{a.name}</span>}</div>
            {l && l.cents !== null ? <div className="big-num"><Money cents={l.cents} /></div>
              : a ? <div className="faint small">No balance yet</div>
              : <button className="link small" onClick={() => settings('accounts')}>Pick an account</button>}
            {size !== 's' && note && <div className="sub">{note}</div>}
            {size !== 's' && meter && <div className="four-meter">{meter}</div>}
          </div>
        );
      })}
    </div>
  );
}

// ---------- Bills ----------

function Bills({ data, size, display }: { data: BudgetData; size: TileSize; display: TileDisplay }) {
  const { day, toast } = useClack();
  const b = billsLeft(data, day)!;
  const markPaid = async (id: string, name: string) => {
    await store.saveSettings({ ...store.data.settings, billsPaid: { ...store.data.settings.billsPaid, [id]: monthOf(day) } });
    toast(`${name} marked paid for this month`);
  };
  const cushion = b.cushionCents;
  const total = b.due.length + b.paidCount;
  const paidShare = total ? b.paidCount / total : 1;
  if (display === 'ring') {
    return (
      <div className="bills ring-layout">
        <Ring share={paidShare} color="var(--good)"><span className="ring-num num">{b.paidCount}/{total}</span><span className="ring-cap">paid</span></Ring>
        <div className="ring-side">
          <div className="big-num">{b.due.length ? <Money cents={b.dueCents} /> : <span className="num">Done</span>}</div>
          <div className="sub">{b.due.length ? 'still to pay' : 'all paid'}</div>
          {cushion !== null && size !== 's' && <span className={`pill ${cushion >= 0 ? 'good' : 'bad'}`}>{cushion >= 0 ? `${fmt(cushion)} to spare` : `${fmt(-cushion)} short`}</span>}
        </div>
      </div>
    );
  }
  return (
    <div className="bills">
      <div className="head-row">
        <div>
          <div className="big-num">{b.due.length ? <Money cents={b.dueCents} /> : <span className="num">Done</span>}</div>
          <div className="sub">{b.due.length ? `${b.due.length} still to pay this month` : 'every bill this month is paid'}</div>
        </div>
        {cushion !== null && size !== 's' && <span className={`pill ${cushion >= 0 ? 'good' : 'bad'}`}>{cushion >= 0 ? `${fmt(cushion)} to spare` : `${fmt(-cushion)} short`}</span>}
      </div>
      {display === 'bar' && <div className="acct-bar"><Meter share={paidShare} color="var(--good)" /><div className="faint small">{b.paidCount} of {total} bills paid</div></div>}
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

function Savings({ data, size, display }: { data: BudgetData; size: TileSize; display: TileDisplay }) {
  const { day } = useClack();
  const s = savingsHealth(data, day)!;
  const months = s.months ?? 0;
  const cells = Math.max(6, Math.min(24, Math.ceil(months / 6) * 6));
  const goal = months > 6 ? 12 : 6;
  const ids = s.accounts.map((l) => l.account.id);
  const color = s.accounts[0]?.meta.color ?? '#2a9d62';
  const line = useMemo(() => (display === 'line' ? seriesTotal(data, ids, day, span(size)) : []), [display, data, ids.join(), day, size]);
  const growth = s.growthCents !== null ? <span className={s.growthCents >= 0 ? 'good-text' : 'bad-text'}>{s.growthCents >= 0 ? '+' : '−'}{fmt(Math.abs(s.growthCents))} this month</span> : 'savings';
  if (display === 'ring' && s.months !== null) {
    return (
      <div className="savings ring-layout">
        <Ring share={months / goal} color={color}><span className="ring-num num">{months < 10 ? months.toFixed(1) : Math.round(months)}</span><span className="ring-cap">months</span></Ring>
        <div className="ring-side">
          <div className="big-num"><Money cents={s.cents} /></div>
          <div className="sub">{growth}</div>
          {size !== 's' && <div className="faint small">The ring fills at {goal} months of bills and spending.</div>}
        </div>
      </div>
    );
  }
  if (display === 'bar' || display === 'line') {
    return (
      <div className="savings">
        <div className="head-row">
          <div><div className="big-num"><Money cents={s.cents} /></div><div className="sub">{growth}</div></div>
          {s.months !== null && size !== 's' && <span className="pill good">about {monthsText(s.months)}</span>}
        </div>
        {display === 'bar' && s.months !== null && <div className="acct-bar"><Meter share={months / goal} color={color} /><div className="faint small">{monthsText(months)} of a {goal} month cushion</div></div>}
        {display === 'line' && size !== 's' && <Spark points={line} color={color} big={size === 'l'} />}
      </div>
    );
  }
  return (
    <div className="savings">
      <div className="head-row">
        <div>
          <div className="big-num"><Money cents={s.cents} /></div>
          <div className="sub">
            {growth}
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

export function Afford({ data, size }: { data: BudgetData; size: TileSize }) {
  const { day, toast } = useClack();
  // Every account you can see a balance for, spending ones first, so you can check against any of them.
  const rank: Record<string, number> = { spending: 0, savings: 1, bills: 2, show: 3 };
  const choices = liveAccounts(data, day).filter((l) => l.cents !== null).sort((a, b) => (rank[a.meta.kind] ?? 9) - (rank[b.meta.kind] ?? 9) || a.account.sort - b.account.sort);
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
    toast(`Cooling down. It unlocks on ${shortDay(w.checkOn)}.`);
    setCents(null); setName('');
  };
  return (
    <div className="afford">
      <div className="afford-in">
        <MoneyInput cents={cents} onChange={setCents} className="input money big-input" placeholder="How much?" />
        {size === 'l' && <input className="input" placeholder="What is it? (optional)" value={name} onChange={(e) => setName(e.target.value)} />}
      </div>
      {choices.length > 1 && (
        <div className="chips afford-pick" role="radiogroup" aria-label="Pay from">
          {choices.map((l) => (
            <button key={l.account.id} type="button" role="radio" aria-checked={l.account.id === accountId} className={l.account.id === accountId ? 'on' : ''} onClick={() => setPick(l.account.id)}>
              <Dot color={l.meta.color} />{nick(data, l.account)}<span className="chip-num"><Money cents={l.cents!} /></span>
            </button>
          ))}
        </div>
      )}
      {res && (
        <div className={`verdict ${res.ok === true ? 'yes' : res.ok === false ? 'no' : ''}`} key={`${cents}-${accountId}`}>
          {res.ok !== null && <b className="yn">{res.ok ? 'Yes' : 'No'}</b>}
          <span>{res.ok ? res.answer.replace(/^Yes\. /, '') : res.answer}</span>
          {size !== 's' && res.tradeoffs.length > 0 && <ul>{res.tradeoffs.map((t) => <li key={t}>{t}</li>)}</ul>}
        </div>
      )}
      {res && (data.settings.hud?.cooldown ?? data.settings.features.wishlist) && size !== 's' && (
        <div className="row cooldown-row"><button className="btn sm" onClick={park}>Cool down {wait} {wait === 1 ? 'day' : 'days'}</button><span className="faint small">{res.ok ? 'Still want it after that? It unlocks then.' : 'It waits, and unlocks once you can.'}</span></div>
      )}
      {!res && size !== 's' && <div className="faint small">Type a price, then tap the account it would come from.</div>}
    </div>
  );
}

// ---------- Wishlist ----------

export function Wishes({ data, size }: { data: BudgetData; size: TileSize }) {
  const { day, toast, celebrate } = useClack();
  const looks = wishLooks(data, day);
  const drop = async (id: string) => store.saveSettings({ ...store.data.settings, wishes: store.data.settings.wishes.filter((w) => w.id !== id) });
  if (!looks.length) return <Empty>Nothing cooling down. In Can I afford it, choose Cool down to park something here.</Empty>;
  return (
    <div className="list wishes">
      {looks.map(({ wish, due, afford }) => (
        <div className={`wish ${due ? 'due' : ''}`} key={wish.id}>
          <div className="row"><span className="nm">{wish.name}</span><span className="spacer" /><span className="num">{fmt(wish.priceCents)}</span></div>
          {due ? (
            <div className="row wrap">
              <span className={`pill ${afford.ok ? 'good' : 'warn'}`}>{afford.ok ? 'Unlocked' : 'Still short'}</span>
              <span className="spacer" />
              <button className="btn sm" onClick={async () => { await drop(wish.id); if (data.settings.features.celebrations) celebrate('Enjoy it', `${wish.name} waited its turn.`); }}>Bought</button>
              <button className="btn sm ghost" onClick={async () => { await drop(wish.id); toast(`Skipped ${wish.name}. That's ${fmt(wish.priceCents)} still yours.`); }}>Skip</button>
            </div>
          ) : (
            size !== 's' && <div className="faint small">Unlocks {shortDay(wish.checkOn)}</div>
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

// ---------- How each tile looks ----------

const DISPLAY_LABEL: Record<TileDisplay, string> = { number: 'Number', ring: 'Ring', bar: 'Bar', line: 'Line' };
export const FONTS: [TileFont, string][] = [['clean', 'Clean'], ['round', 'Rounded'], ['serif', 'Serif'], ['mono', 'Mono']];
const SCALE: Record<'s' | 'm' | 'l', number> = { s: 0.82, m: 1, l: 1.22 };

/** The ways a tile can show its number, first one being its default. */
export function displaysFor(id: string, data: BudgetData, day: Day): TileDisplay[] {
  if (id === 'room') return ['bar', 'number', 'ring', 'line'];
  if (id === 'savings') return ['number', 'ring', 'bar', 'line'];
  if (id === 'bills') return ['number', 'ring', 'bar'];
  if (id.startsWith('acct:')) {
    const l = liveAccounts(data, day).find((x) => x.account.id === id.slice(5));
    return l && l.meta.kind === 'spending' && l.refill?.startCents ? ['number', 'line', 'ring', 'bar'] : ['number', 'line'];
  }
  return [];
}

function TileMenu({ id, style, displays }: { id: string; style: TileStyle; displays: TileDisplay[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const set = (p: Partial<TileStyle>) => {
    const all = store.data.settings.tileStyle ?? {};
    store.saveSettings({ ...store.data.settings, tileStyle: { ...all, [id]: { ...all[id], ...p } } });
  };
  const display = style.display && displays.includes(style.display) ? style.display : displays[0];
  return (
    <div className={`tile-menu ${open ? 'open' : ''}`} ref={box}>
      <button className="tile-menu-btn" title="Change how this tile looks" aria-label="Tile style" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 16 16" aria-hidden><g fill="currentColor"><circle cx="3.5" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="12.5" cy="8" r="1.4" /></g></svg>
      </button>
      {open && (
        <div className="tile-pop" role="dialog" aria-label="Tile style">
          {displays.length > 1 && (
            <>
              <div className="pop-label">Show as</div>
              <div className="chips">{displays.map((d) => <button key={d} className={d === display ? 'on' : ''} onClick={() => set({ display: d })}><DisplayIcon d={d} />{DISPLAY_LABEL[d]}</button>)}</div>
            </>
          )}
          <div className="pop-label">Type</div>
          <div className="chips">{FONTS.map(([f, label]) => <button key={f} data-font={f} className={(style.font ?? 'clean') === f ? 'on' : ''} onClick={() => set({ font: f })}><span className="font-sample">Aa</span>{label}</button>)}</div>
          <div className="pop-label">Number size</div>
          <div className="chips">{(['s', 'm', 'l'] as const).map((z) => <button key={z} className={(style.scale ?? 'm') === z ? 'on' : ''} onClick={() => set({ scale: z })}>{z === 's' ? 'Small' : z === 'm' ? 'Medium' : 'Large'}</button>)}</div>
        </div>
      )}
    </div>
  );
}

function DisplayIcon({ d }: { d: TileDisplay }) {
  return (
    <svg className="dicon" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      {d === 'number' && <text x="8" y="12" textAnchor="middle" fill="currentColor" stroke="none" fontSize="11" fontWeight="700">8</text>}
      {d === 'ring' && <><circle cx="8" cy="8" r="5.5" opacity=".3" /><path d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" /></>}
      {d === 'bar' && <><path d="M2.5 8h11" opacity=".3" /><path d="M2.5 8h6.5" strokeWidth="3" /></>}
      {d === 'line' && <path d="M2 11l3.5-3 3 2 5-5.5" />}
    </svg>
  );
}

// ---------- The tile for an id ----------

export function tileView(id: string, size: TileSize, data: BudgetData, day: Day): TileView | null {
  const style = data.settings.tileStyle?.[id] ?? {};
  const displays = displaysFor(id, data, day);
  const display = style.display && displays.includes(style.display) ? style.display : displays[0] ?? 'number';
  const look = { menu: <TileMenu id={id} style={style} displays={displays} />, font: style.font ?? 'clean', scale: SCALE[style.scale ?? 'm'] };
  if (id === 'room') return todaysRoom(data, day) ? { title: "Today's room", body: <Room data={data} size={size} display={display} />, tone: 'feature', ...look } : null;
  if (id === 'bills') return billsLeft(data, day) ? { title: 'Bills left', body: <Bills data={data} size={size} display={display} />, ...look } : null;
  if (id === 'savings') return savingsHealth(data, day) ? { title: 'Savings', body: <Savings data={data} size={size} display={display} />, ...look } : null;
  if (id === 'four') return { title: 'Four accounts', body: <Four data={data} size={size} />, tone: 'quad', ...look };
  if (id === 'afford') return { title: 'Can I afford it?', body: <Afford data={data} size={size} />, ...look };
  if (id === 'wish') return { title: 'Wishlist', body: <Wishes data={data} size={size} />, ...look };
  if (id === 'sync') return { title: 'Bank sync', body: <Sync data={data} size={size} />, ...look };
  if (id.startsWith('acct:')) {
    const l = liveAccounts(data, day).find((x) => x.account.id === id.slice(5));
    if (!l) return null;
    return { title: <><Dot color={l.meta.color} />{l.account.name}</>, body: <Account data={data} l={l} size={size} display={display} />, tone: 'account', ...look };
  }
  return null;
}
