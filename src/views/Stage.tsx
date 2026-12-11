// The top of Today for the themes that have their own layout: a dial for Observatory, a knob and a box a day for Jelly,
// a neon sign, an almanac's day chips, a newspaper front page and a paper collage. Every number comes from the month
// summary, so the stage is the same budget in another costume. The cards below the stage are the usual ones.
import { useState, type ReactNode } from 'react';
import { accountByRole, canIAfford, spendLines, type BillDue, type GoalStatus, type MonthSummary } from '../core/budget';
import { type Cents, fmt, fmtExact } from '../core/money';
import { addDays, daysBetween, longDay, monthName, monthOf, parts, shortDay, weekStart, type Day } from '../core/dates';
import type { BudgetData, Role, ThemeId } from '../core/types';
import { useData } from '../store';
import { MoneyInput, Seg } from '../ui/kit';
import { useApp } from '../ui/ctx';

export const STAGED: ThemeId[] = ['observatory', 'observatory-day', 'jelly', 'signboard', 'almanac', 'broadsheet', 'cutout'];
export const hasStage = (t: ThemeId) => STAGED.includes(t);

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dow = (d: Day) => { const p = parts(d); return WD[new Date(p.y, p.m - 1, p.d).getDay()]; };
const pct = (x: number) => `${Math.round(Math.max(0, x) * 100)}%`;
const upper = (x: string) => x.toUpperCase();

/** Money spent from Living and Fun on each day between two dates, with what it went on. */
function spendByDay(data: BudgetData, from: Day, to: Day): Map<Day, { cents: Cents; items: { what: string; cents: Cents }[] }> {
  const pots = new Set([accountByRole(data, 'living')?.id, accountByRole(data, 'fun')?.id].filter(Boolean));
  const out = new Map<Day, { cents: Cents; items: { what: string; cents: Cents }[] }>();
  for (const t of data.transactions) {
    if (t.kind !== 'expense' || t.date < from || t.date > to) continue;
    for (const l of spendLines(t)) {
      if (!pots.has(l.pot)) continue;
      const e = out.get(t.date) ?? { cents: 0, items: [] };
      e.cents -= l.amountCents;
      e.items.push({ what: t.description, cents: -l.amountCents });
      out.set(t.date, e);
    }
  }
  return out;
}

interface StageInfo {
  s: MonthSummary;
  day: Day;
  M: string;
  room: Cents;
  toSort: number;
  won: boolean;
  open: BillDue[];
  late: number;
  next?: BillDue;
  goal?: GoalStatus;
  sweep: Cents;
  bothOnPace: boolean;
}

function info(s: MonthSummary, day: Day, toSort: number): StageInfo {
  const open = s.bills.filter((b) => b.status !== 'paid').sort((a, b) => a.due.localeCompare(b.due));
  return {
    s, day, toSort, open,
    M: monthName(s.clock.month),
    room: Math.max(0, s.living.perDayCents) + Math.max(0, s.fun.perDayCents),
    won: s.headline.startsWith("You're on track"),
    late: open.filter((b) => b.status === 'past-due').length,
    next: open.find((b) => b.status === 'upcoming') ?? open[0],
    goal: s.goals.find((g) => g.targetCents > 0) ?? s.goals[0],
    sweep: Math.max(s.main.sweepCents, 0),
    bothOnPace: (['on', 'under'] as string[]).includes(s.living.pace) && (['on', 'under'] as string[]).includes(s.fun.pace),
  };
}

function when(due: Day, day: Day): string {
  const n = daysBetween(day, due);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n < 0) return `was due ${shortDay(due)}`;
  return shortDay(due);
}

function paceLine(i: StageInfo): string {
  if (i.bothOnPace) return 'Living and Fun are both right on pace.';
  const fast = [i.s.living, i.s.fun].filter((p) => p.pace === 'ahead' || p.pace === 'over').map((p) => p.name);
  return `${fast.join(' and ')} ${fast.length > 1 ? 'are' : 'is'} spending faster than the month.`;
}

function goToAfford() {
  const card = document.getElementById('afford-card');
  card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  window.setTimeout(() => card?.querySelector<HTMLInputElement>('input')?.focus(), 350);
}

function useAfford(start: Role = 'fun') {
  const data = useData();
  const { day } = useApp();
  const [amt, setAmt] = useState<Cents | null>(null);
  const [pot, setPot] = useState<Role>(start);
  const a = amt && amt > 0 ? canIAfford(data, day, amt, pot) : null;
  return { amt, setAmt, pot, setPot, a };
}

export function Stage({ s, toSort }: { s: MonthSummary; toSort: number }) {
  const data = useData();
  const { day } = useApp();
  const i = info(s, day, toSort);
  const t = data.settings.theme;
  let body: ReactNode = null;
  if (t === 'observatory' || t === 'observatory-day') body = <Observatory i={i} night={t === 'observatory'} />;
  else if (t === 'jelly') body = <Jelly i={i} data={data} />;
  else if (t === 'signboard') body = <Signboard i={i} />;
  else if (t === 'almanac') body = <Almanac i={i} data={data} />;
  else if (t === 'broadsheet') body = <Broadsheet i={i} data={data} />;
  else if (t === 'cutout') body = <Cutout i={i} />;
  return <section className={`stage stage-${t === 'observatory-day' ? 'observatory day' : t}`} aria-label={`${i.M} at a glance`}>{body}</section>;
}

/* ---------------- Observatory: the month as a dial ---------------- */

const P = (r: number, a: number): [number, number] => [250 + r * Math.sin((a * Math.PI) / 180), 250 - r * Math.cos((a * Math.PI) / 180)];
function arc(r: number, a0: number, a1: number): string {
  const [x0, y0] = P(r, a0);
  const [x1, y1] = P(r, a1);
  return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

function Ring({ r, share, cls, label }: { r: number; share: number; cls: string; label: string }) {
  const over = share > 1;
  return (
    <g>
      <circle cx="250" cy="250" r={r} className="o-track" strokeWidth="16" fill="none" />
      {share >= 0.999 ? <circle cx="250" cy="250" r={r} className={over ? 'o-over' : cls} strokeWidth="16" fill="none" />
        : share > 0.004 && <path d={arc(r, 0, share * 360)} className={cls} strokeWidth="16" fill="none" />}
      <text x="256" y={254 - r} className="o-ringlbl">{label}</text>
    </g>
  );
}

function Observatory({ i, night }: { i: StageInfo; night: boolean }) {
  const { s } = i;
  const n = s.clock.daysInMonth;
  const per = 360 / n;
  const mid = (d: number) => (d - 0.5) * per;
  const ticks = [];
  for (let d = 1; d <= n; d++) {
    const cls = d < s.clock.day ? 'o-gold' : d === s.clock.day ? 'o-red' : 'o-track';
    ticks.push(<path key={d} d={arc(214, (d - 1) * per + 0.9, d * per - 0.9)} className={cls} strokeWidth="22" fill="none" />);
    if (d % 5 === 1) {
      const [x, y] = P(236, mid(d));
      ticks.push(<text key={`t${d}`} x={x.toFixed(1)} y={(y + 4).toFixed(1)} textAnchor="middle" className="o-tick">{d}</text>);
    }
  }
  const [px, py] = P(226, mid(s.clock.day));
  const g = i.goal;
  return (
    <>
      <div className="o-dial">
        <div className="o-head">{upper(`${dow(i.day)} · ${shortDay(i.day)} · day ${s.clock.day} of ${n}`)}<b>{i.won ? `An even ${i.M}, so far.` : s.headline}</b></div>
        <svg viewBox="0 0 500 500" role="img" aria-label={`${i.M} as a dial: ${s.clock.day} of ${n} days gone, Living ${pct(s.living.spentShare)} spent, Fun ${pct(s.fun.spentShare)} spent${g ? `, ${g.name} ${pct(g.share)}` : ''}`}>
          {ticks}
          <circle cx="250" cy="250" r="190" className="o-track" strokeWidth="1" fill="none" strokeDasharray="2 5" />
          {i.open.map((b) => { const d = parts(b.due).d; const [x, y] = P(190, mid(d)); return <circle key={b.bill.id} cx={x.toFixed(1)} cy={y.toFixed(1)} r="4.5" className={b.status === 'past-due' ? 'o-billdot late' : 'o-billdot'}><title>{`${b.bill.name}, ${fmt(b.bill.amountCents)}, ${shortDay(b.due)}`}</title></circle>; })}
          <Ring r={160} share={s.living.spentShare} cls="o-gold" label="LIVING" />
          <Ring r={128} share={s.fun.spentShare} cls="o-red" label="FUN" />
          <Ring r={96} share={g ? g.share : s.main.planSavingsCents ? i.sweep / s.main.planSavingsCents : 0} cls="o-cream" label="SAVED" />
          <line x1="250" y1="250" x2={px.toFixed(1)} y2={py.toFixed(1)} className="o-hand" strokeWidth="1.5" strokeDasharray="3 3" />
          <circle cx="250" cy="250" r="62" className="o-core" />
          <circle cx="250" cy="250" r="54" fill="none" className="o-corering" />
          <text x="250" y="252" textAnchor="middle" className="o-center">{fmt(i.room)}</text>
          <text x="250" y="276" textAnchor="middle" className="o-centersub">TODAY</text>
        </svg>
      </div>
      <div className="o-right">
        <div className="o-table">
          <div><span>{night ? "TONIGHT'S SKY" : "TODAY'S SKY"}</span><span /></div>
          <div><span>Days left</span><span>{s.clock.daysLeft}</span></div>
          <div><span>Bills still due</span><span>{fmt(s.billsDueCents)}</span></div>
          <div><span>To savings</span><span>{fmt(i.sweep)}</span></div>
          <div><span>To sort</span><span>{i.toSort}</span></div>
        </div>
        <div className="o-note"><span className="o-num">1</span><div><b>{s.living.name}, {fmt(s.living.availableCents)} left</b><p>Gold ring. {pct(s.living.spentShare)} gone with {pct(s.living.paceShare)} of the month gone. About {fmtExact(s.living.perDayCents)} a day.</p></div></div>
        <div className="o-note"><span className="o-num">2</span><div><b>{s.fun.name}, {fmt(s.fun.availableCents)} left</b><p>Red ring. {pct(s.fun.spentShare)} gone. About {fmtExact(s.fun.perDayCents)} a day for {s.clock.daysLeft} days.</p></div></div>
        {g ? <div className="o-note"><span className="o-num">3</span><div><b>{g.name}, {pct(g.share)}</b><p>{night ? 'Cream' : 'Ink'} ring. {fmt(g.savedCents)}{g.targetCents > 0 && ` of ${fmt(g.targetCents)}`}. {i.M} adds about {fmt(i.sweep)}.</p></div></div>
          : <div className="o-note"><span className="o-num">3</span><div><b>Savings, {fmt(i.sweep)}</b><p>{night ? 'Cream' : 'Ink'} ring. What moves to savings when {i.M} closes.</p></div></div>}
        <div className="o-foot">● BILLS SIT ON THE DOTTED ORBIT{i.next && ` · NEXT: ${upper(i.next.bill.name)}, ${upper(shortDay(i.next.due))}`}</div>
      </div>
    </>
  );
}

/* ---------------- Jelly: a knob, a box a day, a thermometer ---------------- */

const JELLY = ['#f6a9a9', '#f8c29a', '#f3dc8a', '#a8e0b4', '#9fd7e8', '#b7b8f2', '#dcb2ef'];

function Jelly({ i, data }: { i: StageInfo; data: BudgetData }) {
  const { act } = useApp();
  const { s } = i;
  const af = useAfford();
  const mon = weekStart(i.day);
  const week = Array.from({ length: 7 }, (_, k) => addDays(mon, k));
  const spend = spendByDay(data, week[0], week[6]);
  const past = week.filter((d) => d <= i.day && spend.get(d));
  const big = past.sort((a, b) => (spend.get(b)?.cents ?? 0) - (spend.get(a)?.cents ?? 0))[0];
  const bigDay = big ? spend.get(big) : undefined;
  const g = i.goal;
  const gShare = g ? g.share : s.main.planSavingsCents ? i.sweep / s.main.planSavingsCents : 0;
  return (
    <>
      <div className="j-hello">
        <div><h1>{i.won ? 'Squishy and on track.' : s.headline}</h1><p>{longDay(i.day)} · {s.clock.daysLeft} days left · {s.billsDueCents > 0 ? `${fmt(s.billsDueCents)} of bills to go` : 'bills are covered'}</p></div>
        {i.toSort > 0 ? <button className="j-puff" onClick={() => act.go('inbox')}>Sort {i.toSort} {i.toSort === 1 ? 'charge' : 'charges'}</button>
          : <button className="j-puff" onClick={() => act.newTx()}>Add a charge</button>}
      </div>
      <div className="j-orange">
        <small>Today's room</small>
        <div className="j-knob"><b>{fmt(i.room)}</b><span>{s.living.name} {fmtExact(s.living.perDayCents)} · {s.fun.name} {fmtExact(s.fun.perDayCents)}</span></div>
        <div className="j-pills"><button onClick={() => document.getElementById('j-ask')?.focus()}>Afford it?</button><button onClick={() => act.checkIn()}>Check in</button></div>
        <label className="j-ask">
          <span className="j-askq">$<MoneyInput cents={af.amt} onChange={af.setAmt} className="num" placeholder="70" />?</span>
          <span>{af.a ? af.a.answer : 'Type a price to see what it does to the month.'}</span>
        </label>
        <div className="j-groove"><Seg value={af.pot} onChange={af.setPot} options={[['fun', 'Fun'], ['living', 'Living'], ['savings', 'Savings']]} /></div>
      </div>
      <div className="j-mid">
        <div className="j-week">
          <h3>This week, a box a day</h3>
          <div className="j-row">
            {week.map((d, k) => {
              const c = spend.get(d)?.cents ?? 0;
              return <div key={d} className={`j-cell ${d === i.day ? 'today' : ''} ${d > i.day ? 'later' : ''}`} style={{ ['--c' as string]: JELLY[k] }} title={`${longDay(d)}${d <= i.day ? `, ${fmt(c)}` : ''}`}><span className="j-lid">{dow(d)[0]}</span><span className="j-amt num">{d <= i.day ? fmt(c) : ''}</span></div>;
            })}
          </div>
          {bigDay && big && <div className="j-stamp"><span>{dow(big)} {shortDay(big)} · {fmt(bigDay.cents)} · the big one</span><span>{[...bigDay.items].sort((a, b) => b.cents - a.cents).slice(0, 2).map((x) => x.what.toLowerCase()).join(' + ')}</span></div>}
        </div>
        {i.open.length > 0 && <div className="j-bills"><span>Next up</span>{i.open.slice(0, 3).map((b, k) => <button key={b.bill.id} onClick={() => act.go('budget')}>{b.bill.name} {fmt(b.bill.amountCents)}{k === 0 && ` · ${dow(b.due)}`}</button>)}</div>}
        <div className="j-stashes">
          {[s.living, s.fun].map((p) => <div key={p.role} className={`j-st ${p.role}`}><small>{p.name} left</small><b className="num">{fmt(p.availableCents)}</b><div className="j-toggle"><i style={{ width: `${Math.min(100, Math.max(8, p.spentShare * 100))}%` }} /></div></div>)}
        </div>
      </div>
      <div className="j-therm">
        <small>{g ? g.name.split(' ')[0] : 'Savings'}</small><b>{pct(gShare)}</b>
        <div className="j-tube"><i style={{ height: `${Math.min(100, Math.max(6, gShare * 100))}%` }} /></div>
        <span>{g ? <>{fmt(g.savedCents)}{g.targetCents > 0 && <><br />of {fmt(g.targetCents)}</>}</> : <>{fmt(i.sweep)}<br />this month</>}</span>
      </div>
    </>
  );
}

/* ---------------- Signboard: neon on a dark street ---------------- */

function Signboard({ i }: { i: StageInfo }) {
  const { act } = useApp();
  const { s } = i;
  const af = useAfford();
  const g = i.goal;
  return (
    <>
      <div className="sb-board"><h2>{i.won ? `ON TRACK · WIN ${upper(i.M)}` : upper(s.headline.replace(/\.$/, ''))}</h2><div className="sb-en">{upper(`${dow(i.day)} ${shortDay(i.day)} · ${s.clock.daysLeft} days left · ${fmt(i.sweep)} to savings`)}</div></div>
      <div className="sb-strips">
        <div className="sb-strip g">TODAY'S ROOM {fmt(i.room)}</div>
        {i.toSort > 0 && <button className="sb-strip r" onClick={() => act.go('inbox')}>{i.toSort} NEW {i.toSort === 1 ? 'CHARGE' : 'CHARGES'} · SORT NOW</button>}
      </div>
      <div className="sb-cols">
        <div className="sb-tags">
          {[s.living, s.fun].map((p) => <div key={p.role} className={`sb-tag ${p.role}`}><span>{upper(p.name)}<small>{fmt(p.spentCents)} spent of {fmt(p.allowanceCents)} · {fmtExact(p.perDayCents)} a day</small></span><b className="num">{fmt(p.availableCents)}</b></div>)}
          <label className={`sb-tag ask ${af.a ? (af.a.ok ? 'yes' : 'no') : ''}`}>
            <span>CAN I AFFORD $<MoneyInput cents={af.amt} onChange={af.setAmt} className="num" placeholder="70" />?<small>{af.a ? af.a.answer : 'Type a price. Counted against Fun.'}</small></span>
            <b>{af.a ? (af.a.ok ? 'YES' : 'NO') : '?'}</b>
          </label>
          <div className="sb-tag goal"><span>{upper(g ? g.name : 'To savings')}<small>{g ? `${fmt(g.savedCents)}${g.targetCents > 0 ? ` of ${fmt(g.targetCents)}` : ''}. ${i.M} adds ${fmt(i.sweep)}.` : `Moves when ${i.M} closes.`}</small></span><b className="num">{g ? pct(g.share) : fmt(i.sweep)}</b></div>
        </div>
        <div className="sb-menu">
          <h3>BILLS · STILL TO PAY</h3>
          {i.open.map((b) => <div className="sb-row" key={b.bill.id}><span>{b.bill.name}</span><i /><span className={b.status === 'past-due' ? 'late' : ''}>{shortDay(b.due)}</span><b className="num">{fmt(b.bill.amountCents)}</b></div>)}
          {!i.open.length && <div className="sb-row"><span>Every bill this month is paid.</span></div>}
          <div className="sb-total">{fmt(s.billsDueCents)} IN ALL · {i.late ? `${i.late} LATE` : 'NOTHING LATE'}</div>
        </div>
      </div>
    </>
  );
}

/* ---------------- Almanac: an old printed calendar ---------------- */

const INK = ['#e9e1cf', '#d9c9a5', '#c7a96f', '#a9813f', '#7c5a2a'];

function Almanac({ i, data }: { i: StageInfo; data: BudgetData }) {
  const { act } = useApp();
  const { s } = i;
  const n = s.clock.daysInMonth;
  const first = `${s.clock.month}-01`;
  const days = Array.from({ length: n }, (_, k) => addDays(first, k));
  const spend = spendByDay(data, first, days[n - 1]);
  const max = Math.max(1, ...days.filter((d) => d <= i.day).map((d) => spend.get(d)?.cents ?? 0));
  const total = Math.max(1, s.living.allowanceCents + s.fun.allowanceCents);
  const w = (c: Cents) => `${Math.max(0, (c / total) * 100)}%`;
  return (
    <>
      <div className="al-text">
        <div className="al-date">{upper(longDay(i.day).replace(', ', ' · '))}<i>·</i>{s.clock.daysLeft} DAYS LEFT</div>
        <h1>{i.won ? <>{i.M} is<br /><em>quietly</em> winning.</> : s.headline}</h1>
        <p className="al-lede">{paceLine(i)} {s.billsDueCents > 0 ? `${fmt(s.billsDueCents)} of bills are still to come` : 'Every bill is paid'}, and about {fmt(i.sweep)} is set to move to savings when the month closes.</p>
        {i.toSort > 0 ? <button className="al-btn" onClick={() => act.go('inbox')}>SORT {i.toSort} NEW {i.toSort === 1 ? 'CHARGE' : 'CHARGES'}</button>
          : <button className="al-btn" onClick={() => act.newTx()}>ADD A CHARGE</button>}
      </div>
      <div className="al-card">
        <h3>{s.living.name}<span>{s.fun.name}</span></h3>
        <div className="al-bars" role="img" aria-label={`${s.living.name} ${pct(s.living.spentShare)} spent, ${s.fun.name} ${pct(s.fun.spentShare)} spent`}>
          <i style={{ width: w(Math.min(s.living.spentCents, s.living.allowanceCents)) }} className="ls" />
          <i style={{ width: w(Math.max(0, s.living.allowanceCents - s.living.spentCents)) }} className="ll" />
          <i style={{ width: w(Math.min(s.fun.spentCents, s.fun.allowanceCents)) }} className="fs" />
          <i style={{ width: w(Math.max(0, s.fun.allowanceCents - s.fun.spentCents)) }} className="fl" />
        </div>
        <div className="al-legend"><span>{s.living.name}: {fmt(s.living.spentCents)} spent, {fmt(s.living.availableCents)} left</span><span>{s.fun.name}: {fmt(s.fun.spentCents)}, {fmt(s.fun.availableCents)}</span></div>
        <div className="al-stats"><div><b className="num">{fmt(i.room)}</b><span>today's room</span></div><div><b className="num">{s.clock.daysLeft}</b><span>days left</span></div><div><b className="num">{fmt(s.billsDueCents)}</b><span>bills due</span></div></div>
      </div>
      <div className="al-chiplabel">EACH CHIP IS A DAY, DARKER MEANS MORE SPENT</div>
      <div className="al-chips">
        {days.map((d) => {
          const k = parts(d).d;
          const c = spend.get(d)?.cents ?? 0;
          if (d > i.day) return <div key={d} className="al-chip future"><span className="d">{k}</span><span className="v">{dow(d)}</span></div>;
          const r = c / max;
          const lvl = c <= 0 ? 0 : r < 0.25 ? 1 : r < 0.5 ? 2 : r < 0.8 ? 3 : 4;
          return <div key={d} className={`al-chip ${d === i.day ? 'today' : ''} ${lvl >= 3 ? 'dark' : ''}`} style={d === i.day ? undefined : { background: INK[lvl] }} title={`${longDay(d)}: ${fmt(c)}`}><span className="d">{k}</span><span className="v">{dow(d)} {fmt(c)}</span></div>;
        })}
      </div>
    </>
  );
}

/* ---------------- Broadsheet: a front page ---------------- */

function Broadsheet({ i, data }: { i: StageInfo; data: BudgetData }) {
  const { act } = useApp();
  const { s } = i;
  const both = Math.max(0, s.living.availableCents) + Math.max(0, s.fun.availableCents);
  const entries = data.transactions.filter((t) => monthOf(t.date) === s.clock.month).length;
  const checks = data.checkins.filter((c) => monthOf(c.date) === s.clock.month).length;
  const est = i.open.find((b) => b.bill.isEstimate);
  const fast = [s.living, s.fun].find((p) => p.pace === 'ahead' || p.pace === 'over');
  const move = i.toSort > 0
    ? `Sort the ${i.toSort} new ${i.toSort === 1 ? 'charge' : 'charges'}, then keep each day under ${fmt(i.room)}. That keeps ${i.M} on plan.`
    : fast ? `Go easy on ${fast.name} for a few days. It is spending faster than the month.` : `Keep each day under ${fmt(i.room)} and ${i.M} closes on plan.`;
  return (
    <>
      <div className="bs-dateline">{upper(longDay(i.day))} · FROM {entries} {entries === 1 ? 'ENTRY' : 'ENTRIES'} AND {checks} {checks === 1 ? 'CHECK-IN' : 'CHECK-INS'}</div>
      <div className="bs-sheet">
        <div className="bs-tags">
          <span className={i.won ? 'ok' : 'warn'}>VERDICT: {i.won ? 'ON TRACK' : 'WATCH IT'}</span>
          {i.toSort > 0 && <span>{i.toSort} TO SORT</span>}
          {s.staleness.lastDate && <span>LAST CHECK-IN: {upper(shortDay(s.staleness.lastDate))}</span>}
        </div>
        <h1>{i.won ? <>Can you spend <em>{fmt(i.room)}</em> today? Yes.</> : s.headline}</h1>
        <p className="bs-lede">{s.living.name} and {s.fun.name} together have {fmt(both)} for {s.clock.daysLeft} days. Spend under {fmt(i.room)} a day and {i.M} closes {s.main.onTrack ? 'on plan' : 'closer to plan'}, with about {fmt(i.sweep)} moving to savings.</p>
        <div className="bs-stats">
          {[s.living, s.fun].map((p) => <div key={p.role} className="bs-stat"><b className="num">{fmt(p.availableCents)}</b><p>left in {p.name}, {pct(p.spentShare)} spent with {pct(p.paceShare)} of the month gone.</p></div>)}
          <div className="bs-stat"><b className="num">{fmt(s.billsDueCents)}</b><p>of bills still to pay{i.next ? `, the next one ${when(i.next.due, i.day)}` : ''}.</p></div>
        </div>
        <div className="bs-ledger">
          {i.open.slice(0, 4).map((b) => <div key={b.bill.id}><span>{upper(shortDay(b.due))}</span><span>{b.bill.name}{b.bill.isEstimate && ', estimated'}</span><span className="num">{fmt(b.bill.amountCents)}</span></div>)}
        </div>
      </div>
      <div className="bs-rail">
        <button className="bs-move" onClick={() => (i.toSort > 0 ? act.go('inbox') : goToAfford())}><small>RECOMMENDED MOVE</small><p>{move}</p></button>
        <div className="bs-item"><h3>What could go wrong</h3><p>{est ? `${est.bill.name} is an estimate. If it lands over ${fmt(est.bill.amountCents)}, savings shrinks by the difference.` : s.staleness.stale ? 'Your balances are a while old, so these numbers are estimates. A check-in fixes that.' : 'Nothing stands out right now.'}</p></div>
        <div className="bs-item"><h3>Next bill</h3><p>{i.next ? `${i.next.bill.name}, ${fmt(i.next.bill.amountCents)}, ${when(i.next.due, i.day)}.` : 'Every bill this month is paid.'}</p></div>
        <div className="bs-item"><h3>Savings</h3><p>About {fmt(i.sweep)} moves to savings when {i.M} closes{s.main.planSavingsCents ? `, against ${fmt(s.main.planSavingsCents)} planned` : ''}.</p></div>
      </div>
    </>
  );
}

/* ---------------- Cutout: a paper collage ---------------- */

const FLOWERS: [number, number, string, string][] = [
  [3, 70, '$', '#f25c54'], [11, 107, '¢', '#f5c518'], [19, 144, '$', '#1d63c4'], [25, 91, '●', '#5fd38d'], [33, 128, '$', '#f25c54'],
  [41, 75, '✱', '#f5c518'], [47, 112, '$', '#1d63c4'], [55, 149, '●', '#f25c54'], [63, 96, '$', '#f5c518'], [69, 133, '✱', '#1d63c4'],
  [77, 80, '$', '#5fd38d'], [85, 117, '¢', '#f25c54'], [92, 154, '$', '#f5c518'],
];
const TILT = [-2, 1.5, -1];

function Cutout({ i }: { i: StageInfo }) {
  const { act } = useApp();
  const { s } = i;
  const g = i.goal;
  const grown = Math.round(Math.min(1, g ? g.share : s.main.planSavingsCents ? i.sweep / s.main.planSavingsCents : 0) * FLOWERS.length);
  const used = Math.min(1, (s.living.spentCents + s.fun.spentCents) / Math.max(1, s.living.allowanceCents + s.fun.allowanceCents));
  return (
    <>
      <div className="cu-left">
        <h1>{i.won ? <>Spend a little.<br />Grow a hoard.</> : s.headline}</h1>
        <p className="cu-sub">{s.clock.daysLeft} days left in {i.M}. {i.bothOnPace ? "You're right on pace" : paceLine(i).replace(/\.$/, '')}, and about {fmt(i.sweep)} is headed for savings.</p>
        <div className="cu-btns">
          {i.toSort > 0 ? <button className="yellow" onClick={() => act.go('inbox')}>Sort {i.toSort} {i.toSort === 1 ? 'charge' : 'charges'}</button>
            : <button className="yellow" onClick={() => act.newTx()}>Add a charge</button>}
          <button onClick={goToAfford}>Can I afford it?</button>
        </div>
        <div className="cu-tickets">
          {i.open.slice(0, 3).map((b, k) => <div key={b.bill.id} className="cu-tk" style={{ transform: `rotate(${TILT[k]}deg)` }}>{shortDay(b.due)} · {b.bill.name.split(' ')[0]}<b className="num">{fmt(b.bill.amountCents)}</b></div>)}
        </div>
      </div>
      <div className="cu-card">
        <div className="cu-roomrow"><span className="cu-chip">Today's room</span><div className="cu-tape"><i style={{ width: `${used * 100}%` }} /></div><b>{fmt(i.room)} a day</b></div>
        <div className="cu-boardwrap"><div className="cu-board">
          <span className="cu-tile y num">{fmt(s.living.availableCents)}</span><span className="cu-tile r">for</span><span className="cu-tile g">{s.living.name},</span>
          <span className="cu-tile b num">{fmt(s.fun.availableCents)}</span><span className="cu-tile y">for</span><span className="cu-tile r">{s.fun.name}.</span>
        </div></div>
        <div className="cu-cap"><span>{s.clock.day} days in, {i.late ? `${i.late} ${i.late === 1 ? 'bill' : 'bills'} past due` : 'every bill so far paid'}.</span>{i.next && <button onClick={() => act.go('budget')}>Next bill: {fmt(i.next.bill.amountCents)} {when(i.next.due, i.day)}</button>}</div>
      </div>
      <div className="cu-sticker"><b className="num">{fmt(i.sweep)}</b><small>to savings<br />this month</small></div>
      <div className="cu-hills" aria-hidden>
        <div className="cu-h1" />
        {FLOWERS.map(([x, h, c, col], k) => <div key={k} className={`cu-fl ${k < grown ? '' : 'sprout'}`} style={{ left: `${x}%`, height: k < grown ? h : 26 }}>{k < grown && <span style={{ color: col }}>{c}</span>}</div>)}
        <div className="cu-h2" /><div className="cu-h3" />
      </div>
      {g && <div className="cu-lbl">{g.name}: {fmt(g.savedCents)}{g.targetCents > 0 && ` of ${fmt(g.targetCents)}`} grown</div>}
    </>
  );
}
