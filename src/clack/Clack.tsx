// Clack: a tracking dashboard built on live bank balances, laid out as the StashMe screen.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fmtExact } from '../core/money';
import { longDay, today } from '../core/dates';
import { addDays } from '../core/dates';
import { missionWins } from '../core/game';
import { fmt as fmtMoney, sum } from '../core/money';
import { healthLine, liveAccounts, nick, tierLook, todaysRoom } from '../core/live';
import { sampleData } from '../core/sample';
import { onMenu, setMenuBarRoom } from '../native';
import { syncAll } from '../plaid';
import { isTauri, store, useData } from '../store';
import { Icon, useToday } from '../ui/kit';
import { ClackCtx, type ClackActions, type SettingsTab, type SyncHealth } from './ctx';
import { ClackSettings, addAccount } from './ClackSettings';
import { BackdropArt, StashMark, HeistView, Splash, hudOf, loadNumberFont, moneySplash, type SplashInfo } from './heist';
import { playSound, playUpdated } from './sound';

const SYNC_KEY = 'clack-last-sync';
const ERR_KEY = 'clack-sync-error';
const SEEN_KEY = 'clack-seen-inflows';

export function ClackApp() {
  const data = useData();
  const day = useToday();
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [toast, setToast] = useState<{ msg: string; n: number } | null>(null);
  const [party, setParty] = useState<{ title: string; line: string } | null>(null);
  const [splashes, setSplashes] = useState<SplashInfo[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(() => localStorage.getItem(SYNC_KEY));
  const [syncErr, setSyncErr] = useState<SyncHealth['error']>(() => { try { return JSON.parse(localStorage.getItem(ERR_KEY) ?? 'null'); } catch { return null; } });
  const noteErr = useCallback((e: SyncHealth['error']) => { setSyncErr(e); if (e) localStorage.setItem(ERR_KEY, JSON.stringify(e)); else localStorage.removeItem(ERR_KEY); }, []);

  // The look: always light, Jelly when chosen, calm motion when asked for.
  useEffect(() => {
    const el = document.documentElement;
    el.classList.add('clack');
    el.classList.toggle('jelly', data.settings.look === 'jelly');
    el.classList.toggle('reduced', data.settings.motion === 'reduced');
  }, [data.settings.look, data.settings.motion]);
  useEffect(() => { loadNumberFont(); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3400); return () => clearTimeout(t); }, [toast]);

  const showToast = useCallback((msg: string) => setToast({ msg, n: Date.now() }), []);
  const celebrate = useCallback((title: string, line: string) => setParty({ title, line }), []);
  const splash = useCallback((x: SplashInfo) => {
    setSplashes((q) => [...q, x]);
    if (x.tone === 'money') playSound('payday', store.data.settings.sound);
    if (x.tone === 'tier') playSound('tier', store.data.settings.sound);
  }, []);

  // Bank refresh: on open, on a timer, and when the window comes back.
  const linked = data.accounts.some((a) => a.plaidAccountId);
  const busy = useRef(false);
  // Counts refreshes you asked for, or ones that moved a balance, so the heat stars can play once each time.
  const [refreshed, setRefreshed] = useState(0);
  const last = useRef(lastSync ? Date.parse(lastSync) : 0);
  const syncNow = useCallback(async (quiet = false) => {
    if (!isTauri || busy.current || !store.data.accounts.some((a) => a.plaidAccountId)) return;
    busy.current = true; setSyncing(true);
    try {
      const before = liveAccounts(store.data, today()).map((l) => `${l.account.id}:${l.cents}`).join();
      await syncAll(store.data.settings.plaidEnv);
      const after = liveAccounts(store.data, today()).map((l) => `${l.account.id}:${l.cents}`).join();
      // A soft sound when a balance moved, or whenever you asked for the refresh yourself, unless the money-in splash already played one.
      if (before !== after || !quiet) { playUpdated(store.data.settings.sound); setRefreshed((n) => n + 1); }
      const now = new Date().toISOString();
      localStorage.setItem(SYNC_KEY, now);
      setLastSync(now); last.current = Date.now();
      noteErr(null);
      if (!quiet) showToast('Balances are up to date');
    } catch (e) {
      const message = String(e).replace(/^Error:\s*/, '');
      // Remembered so the dashboard can say so, even for the quiet refreshes on a timer.
      noteErr({ at: new Date().toISOString(), message, signIn: /sign in again|ITEM_LOGIN_REQUIRED|PENDING_EXPIRATION|consent/i.test(message) });
      if (!quiet) showToast(`Bank refresh didn't work: ${message}`);
    } finally { busy.current = false; setSyncing(false); }
  }, [showToast, noteErr]);
  useEffect(() => {
    if (!linked || !data.settings.plaidAutoMinutes) return;
    syncNow(true);
    const t = setInterval(() => syncNow(true), data.settings.plaidAutoMinutes * 60_000);
    const onFocus = () => { if (Date.now() - last.current > 10 * 60_000) syncNow(true); };
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, data.settings.plaidAutoMinutes]);

  // Today's room in the Mac menu bar.
  const room = useMemo(() => (data.accounts.length ? todaysRoom(data, day) : null), [data, day]);
  const barTitle = data.settings.features.menuBar && room && room.counted.length ? `${fmtExact(room.perDayCents)}/day` : null;
  useEffect(() => { setMenuBarRoom(barTitle, barTitle ? `Today's room: ${barTitle} for ${room!.days} days` : undefined).catch(() => {}); }, [barTitle, room]);

  const hud = hudOf(data);

  // Money in: a big green splash for each new deposit. The first look only learns what's already there.
  useEffect(() => {
    if (!store.ready || !data.accounts.length) return;
    const shown = new Set(data.accounts.filter((a) => data.settings.accountMeta?.[a.id]?.kind !== 'hide').map((a) => a.id));
    const recent = data.transactions.filter((t) => shown.has(t.accountId) && t.amountCents > 0 && !t.pending && t.kind !== 'transfer' && t.kind !== 'adjustment' && t.date >= addDays(day, -3));
    let seen: string[] | null = null;
    try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) ?? 'null'); } catch { seen = null; }
    const mark = (ids: string[]) => localStorage.setItem(SEEN_KEY, JSON.stringify(ids.slice(-400)));
    if (!Array.isArray(seen)) { mark(recent.map((t) => t.id)); return; }
    const fresh = recent.filter((t) => !seen!.includes(t.id));
    if (!fresh.length) return;
    mark([...seen, ...fresh.map((t) => t.id)]);
    if (!hud.payday) return;
    const cents = sum(fresh.map((t) => t.amountCents));
    const into = [...new Set(fresh.map((t) => t.accountId))].map((id) => data.accounts.find((a) => a.id === id)).filter(Boolean).map((a) => nick(data, a!));
    const pay = fresh.some((t) => t.kind === 'income') || cents >= 20000;
    splash(moneySplash(cents, `${pay ? 'Pay day' : 'Money in'} · into ${into.length > 2 ? `${into.length} accounts` : into.join(' and ')}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.transactions]);

  // A new tier: its own splash, once per tier per ladder.
  const tier = useMemo(() => (hud.tiers ? tierLook(data, day) : null), [data, day, hud.tiers]);
  useEffect(() => {
    if (!tier || !store.ready) return;
    const key = `clack-tier:${data.settings.tiers?.set ?? 'ramen'}`;
    const prev = data.settings.celebrated[key];
    if (prev === tier.reached) return;
    store.saveSettings({ ...store.data.settings, celebrated: { ...store.data.settings.celebrated, [key]: tier.reached } });
    if (prev !== undefined && tier.reached > prev) {
      const t = tier.list[tier.reached];
      splash({ big: t.name, tag: `New tier · past ${fmtMoney(t.cents)}`, tone: 'tier' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tier?.reached, data.settings.tiers?.set]);

  // A mission done: a splash, once per mission per week.
  useEffect(() => {
    if (!store.ready || !hud.missions) return;
    const first = data.settings.celebrated['mission:started'] === undefined;
    const wins = missionWins(data, day).filter((w) => data.settings.celebrated[`mission:${w.mission.id}:${w.start}`] === undefined);
    if (!wins.length && !first) return;
    const celebrated: Record<string, number> = { ...store.data.settings.celebrated, 'mission:started': 1 };
    for (const w of wins) celebrated[`mission:${w.mission.id}:${w.start}`] = 1;
    store.saveSettings({ ...store.data.settings, celebrated });
    // The first look only learns what's already won, so an old week doesn't splash on opening.
    if (first) return;
    for (const w of wins) splash({ big: 'Mission complete', tag: w.title, tone: 'mission' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.transactions, data.settings.missions, day, hud.missions]);

  const act: ClackActions = useMemo(() => ({
    day, syncing, lastSync, refreshed, health: { lastOk: lastSync, error: linked ? syncErr : null },
    syncNow: () => syncNow(false),
    settings: (tab) => setSettingsTab(tab ?? 'accounts'),
    toast: showToast,
    celebrate,
    splash,
  }), [day, syncing, lastSync, syncErr, linked, syncNow, showToast, celebrate, splash, refreshed]);

  // Menu commands, and the same shortcuts in the browser preview.
  useEffect(() => {
    const run = (id: string) => {
      if (id === 'settings') setSettingsTab('accounts');
      else if (id === 'sync') syncNow(false);
      else if (id === 'undo') store.undo().then(() => showToast('Undone'));
    };
    const un = onMenu(run);
    const key = (e: KeyboardEvent) => {
      if (isTauri || !e.metaKey) return;
      if (e.key === ',') { e.preventDefault(); run('settings'); }
    };
    window.addEventListener('keydown', key);
    return () => { un.then((f) => f()); window.removeEventListener('keydown', key); };
  }, [syncNow, showToast]);

  if (!store.ready) return <div className="welcome muted">Opening StashMe…</div>;
  if (store.error) return <div className="welcome"><h1>Something's off</h1><p>{store.error}</p></div>;

  const frost = Math.max(0, Math.min(100, data.settings.frost ?? 60));
  const look = {
    ['--frost-blur' as string]: `${(2 + frost * 0.32).toFixed(1)}px`,
    ['--frost-a' as string]: (0.3 + frost * 0.0054).toFixed(3),
  };
  return (
    <ClackCtx.Provider value={act}>
      <div className={`clack-app heist bd-on-${data.settings.backdrop ?? 'dusk'}`} style={look}>
        <BackdropArt kind={data.settings.backdrop ?? 'dusk'} />
        <div className="heist-ui">
          <header className="clack-head heist-head" data-tauri-drag-region>
            <div className="clack-title" data-tauri-drag-region>
              <div className="brand" data-tauri-drag-region><StashMark /><span className="sm-word">stashme</span><span className="date">{longDay(day)}</span></div>
              <h1 data-tauri-drag-region key={healthLine(data, day)}>{data.accounts.length ? healthLine(data, day) : 'Welcome to StashMe.'}</h1>
            </div>
            <div className="clack-tools">
              {linked && <button className="icon-btn glass-btn" title="Refresh banks (⌘R)" onClick={() => syncNow(false)} disabled={syncing}><Icon name="refresh" className={syncing ? 'spin' : ''} /></button>}
              <button className="icon-btn glass-btn" title="Settings (⌘,)" onClick={() => setSettingsTab('accounts')}><Icon name="gear" /></button>
            </div>
          </header>
          {data.accounts.length === 0 ? <main className="clack-main"><Welcome onLink={() => setSettingsTab('banks')} onAccounts={() => setSettingsTab('accounts')} /></main> : <HeistView data={data} day={day} />}
        </div>
        {settingsTab && <ClackSettings tab={settingsTab} onClose={() => setSettingsTab(null)} />}
        {toast && <div className="toast" key={toast.n}><span>{toast.msg}</span></div>}
        {party && <Party {...party} onDone={() => setParty(null)} />}
        {splashes[0] && <Splash key={splashes.length + splashes[0].big} {...splashes[0]} onDone={() => setSplashes((q) => q.slice(1))} />}
      </div>
    </ClackCtx.Provider>
  );
}

function Welcome({ onLink, onAccounts }: { onLink: () => void; onAccounts: () => void }) {
  const [name, setName] = useState('');
  return (
    <div className="welcome clack-welcome">
      <h1>Your money at a glance</h1>
      <p>Link a bank and StashMe shows live balances, what you can spend today, bills still to come and how long your savings would last. </p>
      <div className="row"><button className="btn primary" onClick={onLink}>Link a bank</button><button className="btn" onClick={onAccounts}>Add accounts by hand</button></div>
      <form className="row" style={{ marginTop: 14 }} onSubmit={async (e) => { e.preventDefault(); if (name.trim()) { await addAccount(name.trim(), 'spending'); setName(''); } }}>
        <input className="input" style={{ maxWidth: 240 }} placeholder="Or name one spending account" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn" type="submit" disabled={!name.trim()}>Add</button>
      </form>
      <p className="small faint" style={{ marginTop: 18 }}><button className="link" onClick={() => store.replaceAll(sampleData(today()))}>Try it with sample numbers</button></p>
    </div>
  );
}

function Party({ title, line, onDone }: { title: string; line: string; onDone: () => void }) {
  useEffect(() => { const t = setTimeout(onDone, 3600); return () => clearTimeout(t); }, [onDone]);
  return (
    <div className="celebrate" onClick={onDone}>
      <div className="celebrate-bits" aria-hidden>
        {Array.from({ length: 36 }, (_, k) => <i key={k} className={`bit b${k % 4}`} style={{ ['--x' as string]: `${(k * 37) % 100}%`, ['--d' as string]: `${(k % 9) * 70}ms` }} />)}
      </div>
      <div className="celebrate-card"><Icon name="sparkle" className="celebrate-icon" /><b>{title}</b><span className="muted">{line}</span></div>
    </div>
  );
}
