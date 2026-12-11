import { useEffect, useMemo, useRef, useState } from 'react';
import { monthToClose } from '../core/close';
import { CloseSheet } from './CloseSheet';
import { canIAfford, categoryTargets, inbox, monthSummary, unsettledMoves, type Pot } from '../core/budget';
import { type Cents, fmt, fmtExact } from '../core/money';
import { longDay, monthName, shortDay } from '../core/dates';
import type { Role } from '../core/types';
import { store, useData } from '../store';
import { Bar, Icon, Money, MoneyInput, Seg } from '../ui/kit';
import { useApp } from '../ui/ctx';
import { Coin, goblinSays } from '../ui/goblin';
import { EatingOutCard, WaitOnIt, WishlistCard } from './Extras';
import { hasStage, Stage } from './Stage';

export function Today() {
  const data = useData();
  const { day, act } = useApp();
  const s = useMemo(() => monthSummary(data, day), [data, day]);
  if (!data.accounts.length) return <Welcome />;
  const won = s.headline.startsWith("You're on track");
  const toSort = inbox(data);
  const moves = unsettledMoves(data);
  const targets = categoryTargets(data, day);
  const toClose = monthToClose(data, day);
  const staged = hasStage(data.settings.theme);
  return (
    <div className={`view stack ${staged ? 'staged' : ''}`}>
      {staged ? <Stage s={s} toSort={toSort.length} /> : (
        <div className="hero">
          <div className="muted small">{longDay(day)}</div>
          <h1 className={won ? 'won' : ''} key={s.headline}>{themeHeadline(data.settings.theme, s.headline, monthName(s.clock.month))}</h1>
          <p>{s.subline}</p>
        </div>
      )}
      {s.staleness.stale && (
        <div className="card row" style={{ background: 'var(--warn-soft)', borderColor: 'transparent' }}>
          <span>{s.staleness.days === null ? 'Main checking has no balance yet.' : `Balances were last checked ${s.staleness.days} days ago.`} A check-in takes about 30 seconds.</span>
          <span className="spacer" />
          <button className="btn primary" onClick={() => act.checkIn()}>Check in</button>
        </div>
      )}
      {toClose && <CloseCard month={toClose} />}
      <div className="cols">
        <div className="stack">
          {!staged && (
            <div className="card">
              <h3>Left to spend in {monthName(s.clock.month)}</h3>
              <PotRow p={s.living} daysLeft={s.clock.daysLeft} />
              <PotRow p={s.fun} daysLeft={s.clock.daysLeft} />
            </div>
          )}
          <div id="afford-card"><Afford /></div>
          <EatingOutCard />
          {targets.length > 0 && (
            <div className="card">
              <h3>Category targets</h3>
              {targets.map((t) => (
                <div key={t.category} className="pot" style={{ padding: '10px 0' }}>
                  <div>{t.category}</div>
                  <div className="num">{t.leftCents >= 0 ? `${fmt(t.leftCents)} left of ${fmt(t.targetCents)}` : `${fmt(-t.leftCents)} over ${fmt(t.targetCents)}`}</div>
                  <Bar share={t.share} pace={t.paceShare} color="var(--good)" grow />
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="stack">
          {toSort.length > 0 && !staged && (
            <div className="card sort-card">
              <h3>{toSort.length} new {toSort.length === 1 ? 'charge' : 'charges'} to sort</h3>
              <div className="muted">Each has a guessed stash. One tap confirms or swaps it.</div>
              <button className="btn primary" onClick={() => act.go('inbox')}>Sort {toSort.length === 1 ? 'it' : 'them'}</button>
            </div>
          )}
          <WishlistCard />
          {moves.length > 0 && (
            <div className="card">
              <h3>Stashes to even up</h3>
              {moves.map((m) => {
                const from = data.accounts.find((a) => a.id === m.from);
                const to = data.accounts.find((a) => a.id === m.to);
                return (
                  <div className="li" key={m.tx.id + m.from}>
                    <div><div>{from?.name} owes {to?.name} {fmt(m.cents)}</div><div className="faint small">{m.tx.description}, {shortDay(m.tx.date)}</div></div>
                    <button className="btn amt" onClick={() => { store.settleMove(m.tx, m.from, m.cents, day); act.toast(`Recorded ${fmt(m.cents)} from ${from?.name} to ${to?.name}`, true); }}>Moved it</button>
                  </div>
                );
              })}
              <div className="faint small" style={{ marginTop: 8 }}>Optional. Tap once you've moved the money in your bank, so the two balances match the stashes.</div>
            </div>
          )}
          <div className="card">
            <h3>Coming up</h3>
            <div className="list">
              {s.bills.filter((b) => b.status !== 'paid').slice(0, 6).map((b) => (
                <div className="li" key={b.bill.id}>
                  <div><div>{b.bill.name}{b.bill.isEstimate && <span className="tag-est"> estimate</span>}</div><div className={`small ${b.status === 'past-due' ? '' : 'faint'}`} style={b.status === 'past-due' ? { color: 'var(--bad)' } : undefined}>{b.status === 'past-due' ? `Was due ${shortDay(b.due)}` : shortDay(b.due)}</div></div>
                  <div className="amt num">{fmt(b.bill.amountCents)}</div>
                  <button className="icon-btn" title="Mark paid" onClick={() => { store.markBillPaid(b.bill, day); act.toast(`${b.bill.name} marked paid`, true); }}><Icon name="check" /></button>
                </div>
              ))}
              {s.bills.every((b) => b.status === 'paid') && <div className="muted">Every bill this month is paid.</div>}
            </div>
          </div>
          <div className="card">
            <h3>Savings move at month end</h3>
            <div className="row" style={{ alignItems: 'baseline' }}>
              <Money cents={Math.max(s.main.sweepCents, 0)} className="big" />
              <span className="muted">of {fmt(s.main.planSavingsCents)} planned</span>
              <span className="spacer" />
              <span className={`pill ${s.main.onTrack ? 'good' : 'warn'}`}>{s.main.onTrack ? 'On track' : 'Short'}</span>
            </div>
            <details style={{ marginTop: 10 }}>
              <summary className="muted small">How this is worked out</summary>
              <div className="list" style={{ marginTop: 6 }}>
                {s.main.lines.map((l, i) => (
                  <div className="li small" key={i}><span>{l.label}</span>{l.kind !== 'checked' && <span className="tag-est">{l.kind}</span>}<span className="amt num">{fmtExact(l.cents)}</span></div>
                ))}
                <div className="li small"><span>Keep as a buffer</span><span className="amt num">-{fmtExact(s.main.bufferCents)}</span></div>
              </div>
            </details>
            {s.goals.map((g) => (
              <div key={g.id} style={{ marginTop: 14 }}>
                <div className="row"><span>{g.name}</span><span className="spacer" /><span className="num muted">{fmt(g.savedCents)}{g.targetCents > 0 && ` of ${fmt(g.targetCents)}`}</span></div>
                {g.targetCents > 0 && <div style={{ marginTop: 6 }}><Bar share={g.share} color="var(--good)" grow /></div>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The same verdict in each theme's own voice, the way its mockup words it. */
function themeHeadline(theme: string, headline: string, month: string): string {
  if (!headline.startsWith("You're on track")) return headline;
  if (theme === 'brutal' || theme === 'synth') return `On track to win ${month}.`;
  if (theme === 'night') return `A calm ${month} so far.`;
  return headline;
}

function CloseCard({ month }: { month: string }) {
  const [open, setOpen] = useState(false);
  const name = monthName(month);
  return (
    <>
      <div className="card row close-card">
        <Icon name="check" className="faint" />
        <span className="close-text">{name} is ready to close out. Leftovers move to savings or roll over, and the new month starts clean.</span>
        <button className="btn primary" onClick={() => setOpen(true)}>Close {name}</button>
      </div>
      {open && <CloseSheet month={month} onClose={() => setOpen(false)} />}
    </>
  );
}

function PotRow({ p, daysLeft }: { p: Pot; daysLeft: number }) {
  const color = p.role === 'living' ? 'var(--living)' : 'var(--fun)';
  const paceLabel = { on: 'On pace', under: 'Under pace', ahead: 'Spending fast', over: 'Over' }[p.pace];
  const paceTone = { on: 'good', under: 'good', ahead: 'warn', over: 'bad' }[p.pace];
  return (
    <div className="pot">
      <div>
        <div className="row"><span className={`dot ${p.role}`} /><b>{p.name}</b><span className={`pill ${paceTone}`}>{paceLabel}</span>{p.basis === 'estimated' && <span className="tag-est">estimated</span>}</div>
        <div className="muted small" style={{ marginTop: 3 }}>{fmt(p.spentCents)} spent of {fmt(p.allowanceCents)}{p.carryInCents !== 0 && <> {p.carryInCents > 0 ? `+ ${fmt(p.carryInCents)} rolled over` : `- ${fmt(-p.carryInCents)} from last month`}</>}{daysLeft > 0 && <>, about <b className="num">{fmtExact(p.perDayCents)}</b> a day for {daysLeft} days</>}</div>
      </div>
      <div style={{ textAlign: 'right' }}><Money cents={p.availableCents} className="big" /><div className="faint small">left</div></div>
      <Bar share={p.allowanceCents ? p.spentCents / p.allowanceCents : 0} pace={p.paceShare} color={color} grow />
    </div>
  );
}

export function Afford({ compact }: { compact?: boolean }) {
  const data = useData();
  const { day } = useApp();
  const [amt, setAmt] = useState<Cents | null>(null);
  const [pot, setPot] = useState<Role>('fun');
  const a = amt && amt > 0 ? canIAfford(data, day, amt, pot) : null;
  const goblin = data.settings.theme === 'goblin';
  const said = useRef('');
  useEffect(() => {
    if (!goblin || !a) return;
    const k = `${amt}-${pot}-${a.ok}`;
    if (said.current === k) return;
    said.current = k;
    const t = window.setTimeout(() => goblinSays(a.ok ? 'happy' : 'worried', a.ok ? 'Yes! The hoard can spare it.' : 'Hmm. That one costs more than this pot holds. See the trade-offs.'), 700);
    return () => window.clearTimeout(t);
  });
  return (
    <div className="card">
      <h3>Can I afford it?</h3>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <span className="muted" style={{ fontSize: 22 }}>{goblin ? <Coin size="22px" spin={pot} /> : '$'}</span>
        <MoneyInput cents={amt} onChange={setAmt} className="afford-amt num" placeholder="70" />
        <span className="muted">from</span>
        <Seg value={pot} onChange={setPot} options={[['fun', 'Fun'], ['living', 'Living'], ['savings', 'Savings']]} />
      </div>
      {a && (
        <div className={`answer ${a.ok ? 'yes' : 'no'}`} key={`${a.ok}-${pot}`}>
          <div>{a.answer}</div>
          {a.tradeoffs.length > 0 && <ul>{a.tradeoffs.map((t) => <li key={t}>{t}</li>)}</ul>}
          {a.caution && <div className="small muted" style={{ marginTop: 8 }}>{a.caution}</div>}
          <WaitOnIt priceCents={a.amountCents} pot={pot} />
        </div>
      )}
      {!a && !compact && <div className="faint small" style={{ marginTop: 10 }}>Type a price. The answer shows what it does to the rest of the month, not just whether the money is there.</div>}
    </div>
  );
}

function Welcome() {
  const { day, act } = useApp();
  return (
    <div className="view welcome">
      <h1>Hoard</h1>
      <p>Four accounts: Main for income and bills, Living for everyday spending, Fun for the things you enjoy, and Savings for what's left. Check in your real balances now and then, and the app tells you what's left to spend.</p>
      <div className="row">
        <button className="btn primary" onClick={async () => { await store.setupFourAccounts(day.slice(0, 7)); act.go('budget'); act.toast('Four accounts ready. Set your amounts next.'); }}>Set up my four accounts</button>
        <button className="btn" onClick={async () => { const { sampleData } = await import('../core/sample'); await store.replaceAll(sampleData(day)); act.toast('Loaded a sample month to explore'); }}>Explore a sample month</button>
      </div>
    </div>
  );
}
