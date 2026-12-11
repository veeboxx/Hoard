// Cards and touches for the optional extras. Each one hides itself when its switch in Settings > Features is off.

import { useEffect, useMemo, useState } from 'react';
import { buildWish, celebrationLine, decideWish, eatingOutChallenge, milestoneCheck, skippedTotal, wishlistReviews, type Celebration } from '../core/extras';
import { type Cents, fmt } from '../core/money';
import { shortDay } from '../core/dates';
import type { WishItem } from '../core/types';
import { store, useData } from '../store';
import { Icon, MoneyInput, Seg } from '../ui/kit';
import { useApp } from '../ui/ctx';
import { Coin } from '../ui/goblin';

/** Adds an item to the wishlist from anywhere: the Afford card and the wishlist card both use it. */
export async function addToWishlist(name: string, priceCents: Cents, pot: WishItem['pot'], day: string): Promise<WishItem> {
  const s = store.data.settings;
  const w = buildWish(name, priceCents, pot, day, s.wishWaitDays);
  await store.saveSettings({ ...s, wishlist: [...(s.wishlist ?? []), w] });
  return w;
}

async function setWish(w: WishItem | null, id: string) {
  const s = store.data.settings;
  const list = (s.wishlist ?? []).filter((x) => x.id !== id);
  await store.saveSettings({ ...s, wishlist: w ? [...list, w] : list });
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

export function WishlistCard() {
  const data = useData();
  const { day, act } = useApp();
  const reviews = useMemo(() => wishlistReviews(data, day), [data, day]);
  const saved = skippedTotal(data);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [price, setPrice] = useState<Cents | null>(null);
  const [pot, setPot] = useState<WishItem['pot']>('fun');
  if (!data.settings.features.wishlist) return null;
  const wait = data.settings.wishWaitDays;
  const add = async () => {
    if (!name.trim() || !price || price <= 0) return;
    await addToWishlist(name, price, pot, day);
    act.toast(`${name.trim()} is on the wishlist. I'll check back in ${days(wait)}.`);
    setName(''); setPrice(null); setAdding(false);
  };
  return (
    <div className="card wishlist">
      <div className="row" style={{ marginBottom: 6 }}>
        <h3 style={{ margin: 0 }}>Wishlist</h3>
        <span className="spacer" />
        {!adding && <button className="btn ghost" onClick={() => setAdding(true)}><Icon name="plus" className="icon-sm" />Add</button>}
      </div>
      {adding && (
        <div className="wish-add">
          <input className="input" placeholder="What is it?" value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          <MoneyInput cents={price} onChange={setPrice} placeholder="Price" />
          <Seg value={pot} onChange={setPot} options={[['fun', 'Fun'], ['living', 'Living'], ['savings', 'Savings']]} />
          <div className="row">
            <button className="btn primary" disabled={!name.trim() || !price} onClick={add}>Wait {days(wait)}</button>
            <button className="btn ghost" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </div>
      )}
      {reviews.length === 0 && !adding && <div className="faint small">Park something you want here. After {days(wait)}, Hoard asks whether you still want it and whether it still fits.</div>}
      <div className="list">
        {reviews.map((r) => (
          <div className={`li wish ${r.due ? 'due' : ''}`} key={r.item.id}>
            <div style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 8 }}><b>{r.item.name}</b><span className={`pill ${r.item.pot === 'savings' ? '' : r.item.pot}`}>{r.item.pot === 'fun' ? 'Fun' : r.item.pot === 'living' ? 'Living' : 'Savings'}</span></div>
              <div className={`small ${r.due ? '' : 'faint'}`} style={{ marginTop: 3 }}>{r.due ? r.line : `Checking back ${shortDay(r.item.checkOn)}. Right now it ${r.afford.ok ? 'would fit' : "wouldn't fit"}.`}</div>
              {r.due && (
                <div className="row" style={{ marginTop: 8 }}>
                  <button className="btn" onClick={async () => { await setWish(decideWish(r.item, 'bought', day), r.item.id); act.newTx({ description: r.item.name, amountCents: -r.item.priceCents, accountId: data.accounts.find((a) => a.role === r.item.pot)?.id }); }}>I bought it</button>
                  <button className="btn" onClick={async () => { await setWish(decideWish(r.item, 'skipped', day), r.item.id); act.toast(`Skipped ${r.item.name}. That's ${fmt(r.item.priceCents)} still in ${r.item.pot === 'fun' ? 'Fun' : r.item.pot === 'living' ? 'Living' : 'Savings'}.`); }}>Skip it</button>
                </div>
              )}
            </div>
            <div className="amt num">{fmt(r.item.priceCents)}</div>
            <button className="icon-btn" title="Remove from wishlist" aria-label={`Remove ${r.item.name}`} onClick={() => setWish(null, r.item.id)}><Icon name="close" /></button>
          </div>
        ))}
      </div>
      {saved > 0 && <div className="faint small" style={{ marginTop: 10 }}>Waiting has kept {fmt(saved)} in your stashes so far.</div>}
    </div>
  );
}

/** Small row under the Afford answer: park this price on the wishlist instead of buying now. */
export function WaitOnIt({ priceCents, pot }: { priceCents: Cents; pot: string }) {
  const data = useData();
  const { day, act } = useApp();
  const [name, setName] = useState('');
  if (!data.settings.features.wishlist || (pot !== 'fun' && pot !== 'living' && pot !== 'savings')) return null;
  const wait = data.settings.wishWaitDays;
  const go = async () => {
    const label = name.trim() || `Something for ${fmt(priceCents)}`;
    await addToWishlist(label, priceCents, pot, day);
    act.toast(`${label} is on the wishlist. I'll check back in ${days(wait)}.`);
    setName('');
  };
  return (
    <div className="row wait-on-it">
      <input className="input sm" placeholder="What is it?" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
      <button className="btn" onClick={go}>Wait {days(wait)} on it</button>
    </div>
  );
}

export function EatingOutCard() {
  const data = useData();
  const { day } = useApp();
  const c = useMemo(() => eatingOutChallenge(data, day), [data, day]);
  if (!data.settings.features.eatingOut || c.limitCents <= 0) return null;
  const max = Math.max(c.limitCents, ...c.recent.map((w) => w.spentCents), c.thisWeek.spentCents, 1);
  const weeks = [...c.recent, { start: c.thisWeek.start, spentCents: c.thisWeek.spentCents, under: c.thisWeek.under }];
  return (
    <div className="card">
      <h3>{c.category} challenge</h3>
      <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
        <span className="big num">{c.streak}</span>
        <span>{c.streak === 1 ? 'week' : 'weeks'} in a row under {fmt(c.limitCents)}</span>
        {c.best > c.streak && <span className="faint small">Best run: {c.best}</span>}
      </div>
      <div className="streak-bars" role="img" aria-label={`Spending on ${c.category} for the last ${weeks.length} weeks against ${fmt(c.limitCents)} a week`}>
        <div className="streak-limit" style={{ bottom: `${(c.limitCents / max) * 100}%` }} />
        {weeks.map((w, i) => (
          <div key={w.start} className={`streak-bar ${w.under ? 'under' : 'over'} ${i === weeks.length - 1 ? 'now' : ''}`} title={`Week of ${shortDay(w.start)}: ${fmt(w.spentCents)}`}>
            <i style={{ transform: `scaleY(${Math.max(w.spentCents / max, 0.02)})` }} />
          </div>
        ))}
      </div>
      <div className="muted small" style={{ marginTop: 10 }}>
        {c.thisWeek.leftCents >= 0
          ? <>This week: {fmt(c.thisWeek.spentCents)} so far, {fmt(c.thisWeek.leftCents)} to go with {days(c.thisWeek.daysLeft + 1)} left, counting today.</>
          : <>This week is {fmt(-c.thisWeek.leftCents)} over, so the streak starts again on Monday.</>}
      </div>
    </div>
  );
}

/** Watches savings goals and shows a short celebration when one crosses 25, 50, 75 or 100%. */
export function Celebrations() {
  const data = useData();
  const { day } = useApp();
  const [shown, setShown] = useState<Celebration | null>(null);
  const on = data.settings.features.celebrations;
  useEffect(() => {
    if (!on || !store.ready) return;
    const r = milestoneCheck(data, day);
    if (r.changed) store.saveSettings({ ...store.data.settings, celebrated: r.celebrated });
    if (r.celebrate.length) setShown(r.celebrate[r.celebrate.length - 1]);
    // The store edits its lists in place, so watch the whole snapshot, which is new after every change.
  }, [data, on, day]);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(null), 5200);
    return () => clearTimeout(t);
  }, [shown]);
  if (!shown) return null;
  const goblin = data.settings.theme === 'goblin';
  const bits = Array.from({ length: 22 }, (_, i) => i);
  return (
    <div className="celebrate" role="status" onClick={() => setShown(null)}>
      <div className="celebrate-bits" aria-hidden>
        {bits.map((i) => (
          <span key={i} style={{ ['--x' as string]: `${(i * 37) % 100}%`, ['--d' as string]: `${(i % 7) * 90}ms`, ['--r' as string]: `${(i * 53) % 360}deg` }} className={`bit b${i % 4}`}>
            {goblin ? <Coin size="16px" /> : null}
          </span>
        ))}
      </div>
      <div className="celebrate-card">
        <Icon name="sparkle" className="celebrate-icon" />
        <b>{shown.milestone >= 100 ? 'Goal reached' : `${shown.milestone}% there`}</b>
        <span>{celebrationLine(shown)}</span>
      </div>
    </div>
  );
}
