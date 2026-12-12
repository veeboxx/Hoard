// Clack: a tracking dashboard built on live bank balances. Tiles you arrange however you like.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fmtExact } from '../core/money';
import { longDay, today } from '../core/dates';
import { healthLine, layoutFor, savingsHealth, tileSpecs, todaysRoom } from '../core/live';
import { sampleData } from '../core/sample';
import type { TilePlace } from '../core/types';
import { onMenu, setMenuBarRoom } from '../native';
import { syncAll } from '../plaid';
import { isTauri, store, useData } from '../store';
import { Icon, useToday } from '../ui/kit';
import { ClackCtx, type ClackActions, type SettingsTab } from './ctx';
import { ClackSettings, addAccount } from './ClackSettings';
import { Grid } from './Grid';
import { tileView } from './tiles';

const SYNC_KEY = 'clack-last-sync';

export function ClackApp() {
  const data = useData();
  const day = useToday();
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [toast, setToast] = useState<{ msg: string; n: number } | null>(null);
  const [party, setParty] = useState<{ title: string; line: string } | null>(null);
  const [arranging, setArranging] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(() => localStorage.getItem(SYNC_KEY));

  // The look: always light, Jelly when chosen, calm motion when asked for.
  useEffect(() => {
    const el = document.documentElement;
    el.classList.add('clack');
    el.classList.toggle('jelly', data.settings.look === 'jelly');
    el.classList.toggle('reduced', data.settings.motion === 'reduced');
  }, [data.settings.look, data.settings.motion]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3400); return () => clearTimeout(t); }, [toast]);

  const showToast = useCallback((msg: string) => setToast({ msg, n: Date.now() }), []);
  const celebrate = useCallback((title: string, line: string) => setParty({ title, line }), []);

  // Bank refresh: on open, on a timer, and when the window comes back.
  const linked = data.accounts.some((a) => a.plaidAccountId);
  const busy = useRef(false);
  const last = useRef(lastSync ? Date.parse(lastSync) : 0);
  const syncNow = useCallback(async (quiet = false) => {
    if (!isTauri || busy.current || !store.data.accounts.some((a) => a.plaidAccountId)) return;
    busy.current = true; setSyncing(true);
    try {
      await syncAll(store.data.settings.plaidEnv);
      const now = new Date().toISOString();
      localStorage.setItem(SYNC_KEY, now);
      setLastSync(now); last.current = Date.now();
      if (!quiet) showToast('Balances are up to date');
    } catch (e) {
      if (!quiet) showToast(`Bank refresh didn't work: ${String(e).replace(/^Error:\s*/, '')}`);
    } finally { busy.current = false; setSyncing(false); }
  }, [showToast]);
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

  // A celebration each time savings covers one more whole month.
  const months = useMemo(() => savingsHealth(data, day)?.months ?? null, [data, day]);
  useEffect(() => {
    if (months === null || !store.ready) return;
    const n = Math.floor(months);
    const prev = data.settings.celebrated['clack-months'];
    if (prev === n) return;
    store.saveSettings({ ...store.data.settings, celebrated: { ...store.data.settings.celebrated, 'clack-months': n } });
    if (prev !== undefined && n > prev && n >= 1 && data.settings.features.celebrations) celebrate(`${n} ${n === 1 ? 'month' : 'months'} covered`, `Your savings now cover ${n} ${n === 1 ? 'month' : 'months'} of bills and spending.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [months]);

  const specs = useMemo(() => tileSpecs(data, day), [data, day]);
  const layout = useMemo(() => layoutFor(specs, data.settings.tiles ?? []), [specs, data.settings.tiles]);
  const commit = useCallback((l: TilePlace[]) => { store.saveSettings({ ...store.data.settings, tiles: l }); }, []);
  const resetLayout = useCallback(async () => { await store.saveSettings({ ...store.data.settings, tiles: [], tileStyle: {} }); showToast('Tiles are back in their first places'); }, [showToast]);

  const act: ClackActions = useMemo(() => ({
    day, syncing, lastSync,
    syncNow: () => syncNow(false),
    settings: (tab) => setSettingsTab(tab ?? 'accounts'),
    toast: showToast,
    celebrate,
  }), [day, syncing, lastSync, syncNow, showToast, celebrate]);

  // Menu commands, and the same shortcuts in the browser preview.
  useEffect(() => {
    const run = (id: string) => {
      if (id === 'settings') setSettingsTab('accounts');
      else if (id === 'sync') syncNow(false);
      else if (id === 'reset_layout') resetLayout();
      else if (id === 'edit_layout') setArranging((a) => !a);
      else if (id === 'undo') store.undo().then(() => showToast('Undone'));
    };
    const un = onMenu(run);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setArranging(false);
      if (isTauri || !e.metaKey) return;
      if (e.key === ',') { e.preventDefault(); run('settings'); }
      else if (e.key === 'e') { e.preventDefault(); run('edit_layout'); }
    };
    window.addEventListener('keydown', key);
    return () => { un.then((f) => f()); window.removeEventListener('keydown', key); };
  }, [syncNow, resetLayout, showToast]);

  if (!store.ready) return <div className="welcome muted">Opening Clack…</div>;
  if (store.error) return <div className="welcome"><h1>Something's off</h1><p>{store.error}</p></div>;

  return (
    <ClackCtx.Provider value={act}>
      <div className={`clack-app ${arranging ? 'arranging' : ''}`}>
        <header className="clack-head" data-tauri-drag-region>
          <div className="clack-title" data-tauri-drag-region>
            <div className={`date ${arranging ? 'hint' : ''}`} data-tauri-drag-region>{arranging ? 'Drag a tile by its title. Pull its bottom corner to resize.' : longDay(day)}</div>
            <h1 data-tauri-drag-region key={healthLine(data, day)}>{data.accounts.length ? healthLine(data, day) : 'Welcome to Clack.'}</h1>
          </div>
          <div className="clack-tools">
            {arranging && <button className="btn ghost" onClick={resetLayout}>Reset layout</button>}
            {data.accounts.length > 0 && (
              <button className={`btn ${arranging ? 'primary' : ''}`} onClick={() => setArranging(!arranging)} title="Move and resize tiles (⌘E)">{arranging ? 'Done' : 'Arrange'}</button>
            )}
            {linked && <button className="icon-btn" title="Refresh banks (⌘R)" onClick={() => syncNow(false)} disabled={syncing}><Icon name="refresh" className={syncing ? 'spin' : ''} /></button>}
            <button className="icon-btn" title="Settings (⌘,)" onClick={() => setSettingsTab('accounts')}><Icon name="gear" /></button>
          </div>
        </header>
        <main className="clack-main">
          {data.accounts.length === 0 ? <Welcome onLink={() => setSettingsTab('banks')} onAccounts={() => setSettingsTab('accounts')} /> : (
            <>
              <Grid layout={layout} specs={specs} arranging={arranging} onCommit={commit} render={(id, size) => tileView(id, size, data, day)} />
            </>
          )}
        </main>
        {settingsTab && <ClackSettings tab={settingsTab} onClose={() => setSettingsTab(null)} />}
        {toast && <div className="toast" key={toast.n}><span>{toast.msg}</span></div>}
        {party && <Party {...party} onDone={() => setParty(null)} />}
      </div>
    </ClackCtx.Provider>
  );
}

function Welcome({ onLink, onAccounts }: { onLink: () => void; onAccounts: () => void }) {
  const [name, setName] = useState('');
  return (
    <div className="welcome clack-welcome">
      <h1>Your money at a glance</h1>
      <p>Link a bank and Clack shows live balances, what you can spend today, bills still to come and how long your savings would last. Arrange the tiles however you like.</p>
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
