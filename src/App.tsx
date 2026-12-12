import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { accountBalance, inbox, planFor } from './core/budget';
import { fmt } from './core/money';
import { monthName, monthOf, today } from './core/dates';
import { prefillPay } from './core/pay';
import type { Transaction } from './core/types';
import { onMenu, setMenuBarRoom } from './native';
import { menuBarRoom } from './core/extras';
import { Celebrations } from './views/Extras';
import { syncAll } from './plaid';
import { isTauri, store, useData } from './store';
import { AppCtx, VIEWS, type Actions, type ViewId } from './ui/ctx';
import { Icon, useToday } from './ui/kit';
import { Today } from './views/Today';
import { Inbox, Transactions } from './views/Transactions';
import { Accounts, CheckinSheet } from './views/Accounts';
import { Budget } from './views/Budget';
import { Insights } from './views/Insights';
import { Chat } from './views/Chat';
import { TxSheet } from './views/TxSheet';
import { ImportSheet } from './views/ImportSheet';
import { GoblinCorner } from './ui/goblin';
import { applyTheme } from './ui/themes';
import { ReceiptSheet } from './views/ReceiptSheet';
import { refreshReceipts, useReceiptNotes } from './receipts';
import { checkPhone } from './phone';
import { SettingsSheet, runObsidianExport } from './views/Settings';

interface Layout { split: boolean; left: ViewId; right: ViewId; rightW: number }
const LAYOUT_KEY = 'hoard-layout';
const DEFAULT_LAYOUT: Layout = { split: true, left: 'today', right: 'chat', rightW: 380 };

type Modal =
  | { k: 'tx'; id?: string; prefill?: Partial<Transaction>; split?: boolean }
  | { k: 'checkin'; accountId?: string }
  | { k: 'import' }
  | { k: 'receipt'; text?: string; name?: string }
  | { k: 'settings'; section?: string };

const VIEW_COMPONENT: Record<ViewId, () => JSX.Element> = { today: Today, inbox: Inbox, transactions: Transactions, accounts: Accounts, budget: Budget, insights: Insights, chat: Chat };

export function App() {
  const data = useData();
  const day = useToday();
  const [layout, setLayoutState] = useState<Layout>(() => {
    try { return { ...DEFAULT_LAYOUT, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}') }; } catch { return DEFAULT_LAYOUT; }
  });
  const setLayout = useCallback((p: Partial<Layout>) => setLayoutState((l) => { const n = { ...l, ...p }; localStorage.setItem(LAYOUT_KEY, JSON.stringify(n)); return n; }), []);
  const [modal, setModal] = useState<Modal | null>(null);
  const [toast, setToast] = useState<{ msg: string; undo: boolean; n: number } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [splitEntered, setSplitEntered] = useState(false);

  useEffect(() => { document.documentElement.classList.toggle('reduced', data.settings.motion === 'reduced'); }, [data.settings.motion]);
  useEffect(() => { applyTheme(data.settings.theme); }, [data.settings.theme]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.undo ? 6000 : 3200); return () => clearTimeout(t); }, [toast]);

  // Today's spending room in the Mac menu bar, when that feature is on.
  const room = useMemo(() => (data.settings.features.menuBar && data.accounts.length ? menuBarRoom(data, day) : null), [data, day]);
  useEffect(() => { setMenuBarRoom(room?.title ?? null, room?.tooltip).catch(() => {}); }, [room?.title, room?.tooltip]);

  const showToast = useCallback((msg: string, undo = false) => setToast({ msg, undo, n: Date.now() }), []);

  // Receipts dictated through the Siri Shortcut: look on open and whenever the window comes back.
  const receiptNotes = useReceiptNotes();
  useEffect(() => {
    refreshReceipts();
    window.addEventListener('focus', refreshReceipts);
    return () => window.removeEventListener('focus', refreshReceipts);
  }, []);

  // Purchases logged on the iPhone: on open, when the window comes back, and every minute.
  const phoneOn = data.settings.features.phone && isTauri;
  useEffect(() => {
    if (!phoneOn) return;
    const look = async () => {
      const r = await checkPhone();
      if (r.added) showToast(`${r.added} ${r.added === 1 ? 'purchase' : 'purchases'} from your iPhone to sort`);
      else if (r.skipped) showToast(`Couldn't read ${r.skipped} iPhone ${r.skipped === 1 ? 'file' : 'files'}. ${r.skipped === 1 ? "It's" : "They're"} in the Couldn't read folder.`);
    };
    look();
    const t = setInterval(look, 60_000);
    window.addEventListener('focus', look);
    return () => { clearInterval(t); window.removeEventListener('focus', look); };
  }, [phoneOn, data.settings.phoneFolder, showToast]);

  const linked = data.accounts.some((a) => a.plaidAccountId);
  const syncing$ = useRef(false);
  const lastSync$ = useRef(0);
  const syncNow = useCallback(async (quiet = false) => {
    if (!isTauri || syncing$.current || !store.data.accounts.some((a) => a.plaidAccountId)) return;
    syncing$.current = true; setSyncing(true);
    try {
      const r = await syncAll(store.data.settings.plaidEnv);
      // No take-home pay planned yet: fill it in from the paychecks that came in. After that, Budget only offers updates.
      const payDay = today();
      const fill = prefillPay(store.data, payDay);
      if (fill) {
        await store.savePlan({ ...planFor(store.data, monthOf(payDay)), month: monthOf(payDay), incomeCents: fill });
        showToast(`Take-home pay set to ${fmt(fill)} from your deposits`);
      }
      setLastSync(new Date().toISOString());
      lastSync$.current = Date.now();
      if (!quiet || r.added) showToast(r.added ? `${r.added} new ${r.added === 1 ? 'charge' : 'charges'} to sort` : 'Balances are up to date');
    } catch (e) {
      if (!quiet) showToast(`Bank refresh didn't work: ${String(e).replace(/^Error:\s*/, '')}`);
    } finally { syncing$.current = false; setSyncing(false); }
  }, [showToast]);

  // Keep linked balances current: on open, on a timer, and when the window comes back into focus.
  useEffect(() => {
    if (!linked || !data.settings.plaidAutoMinutes) return;
    syncNow(true);
    const t = setInterval(() => syncNow(true), data.settings.plaidAutoMinutes * 60_000);
    // Coming back to the window refreshes at most once every ten minutes. The ref holds the latest time, not the one from setup.
    const onFocus = () => { if (Date.now() - lastSync$.current > 10 * 60_000) syncNow(true); };
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, data.settings.plaidAutoMinutes]);

  const act: Actions = useMemo(() => ({
    newTx: (prefill) => setModal({ k: 'tx', prefill }),
    editTx: (id) => setModal({ k: 'tx', id }),
    splitTx: (id) => setModal({ k: 'tx', id, split: true }),
    checkIn: (accountId) => setModal({ k: 'checkin', accountId }),
    importCsv: () => setModal({ k: 'import' }),
    receipt: (note) => setModal({ k: 'receipt', text: note?.text, name: note?.name }),
    settings: (section) => setModal({ k: 'settings', section }),
    go: (v) => setLayout({ left: v }),
    toast: showToast,
    syncNow: () => syncNow(false),
  }), [setLayout, showToast, syncNow]);

  const toggleSplit = useCallback(() => { setSplitEntered(true); setLayout({ split: !layout.split }); }, [layout.split, setLayout]);

  // Menu bar commands from the Mac side, plus the same shortcuts in the browser preview.
  useEffect(() => {
    const run = (id: string) => {
      if (id === 'new_tx') act.newTx();
      else if (id === 'checkin') act.checkIn();
      else if (id === 'import') act.importCsv();
      else if (id === 'import_receipt') act.receipt();
      else if (id === 'export_markdown') runObsidianExport(act);
      else if (id === 'export_pdf') act.settings('data');
      else if (id === 'settings') act.settings();
      else if (id === 'toggle_split') toggleSplit();
      else if (id === 'sync') act.syncNow();
      else if (id === 'undo') store.undo().then(() => showToast('Undone'));
      else if (id.startsWith('view_')) setLayout({ left: id.slice(5) as ViewId });
      else if (id.startsWith('right_')) setLayout({ split: true, right: id.slice(6) as ViewId });
    };
    const un = onMenu(run);
    const key = (e: KeyboardEvent) => {
      if (isTauri || !e.metaKey) return;
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
      if (e.key === 'n') { e.preventDefault(); run('new_tx'); }
      else if (e.key === ',') { e.preventDefault(); run('settings'); }
      else if (e.key === '\\') { e.preventDefault(); run('toggle_split'); }
      else if (e.key === 'z' && !typing) { e.preventDefault(); run('undo'); }
      else if (/^[1-7]$/.test(e.key)) { e.preventDefault(); run(`view_${VIEWS[Number(e.key) - 1][0]}`); }
    };
    window.addEventListener('keydown', key);
    return () => { un.then((f) => f()); window.removeEventListener('keydown', key); };
  }, [act, toggleSplit, setLayout, showToast]);

  if (!store.ready) return <div className="welcome muted">Opening your budget…</div>;
  if (store.error) return <div className="welcome"><h1>Something's off</h1><p>{store.error}</p></div>;

  const toSort = inbox(data).length + receiptNotes.length;
  const ctx = { day, act, syncing, lastSync };
  return (
    <div className="shell">
      <aside className="sidebar" data-tauri-drag-region>
        <div className="wordmark" aria-hidden data-tauri-drag-region><b>Hoard</b><span className="wm-sub">{monthName(day.slice(0, 7))} almanac</span></div>
        {VIEWS.map(([v, label], i) => (
          <div key={v} className={`nav ${layout.left === v ? 'on' : ''}`} onClick={() => setLayout({ left: v })} title={`⌘${i + 1}`}>
            <Icon name={v} />{label}{v === 'inbox' && toSort > 0 && <span className="badge" key={toSort}>{toSort}</span>}
          </div>
        ))}
        {data.accounts.length > 0 && <div className="side-label">Accounts</div>}
        {[...data.accounts].sort((a, b) => a.sort - b.sort).map((a) => (
          <div className="acct" key={a.id} onClick={() => act.checkIn(a.id)} title="Check in this balance">
            <span className={`dot ${a.role}`} /><span>{a.name}</span><span className="amt num small">{fmt(accountBalance(data, a.id, day).cents)}</span>
          </div>
        ))}
        {data.settings.theme === 'goblin' && <AppCtx.Provider value={{ ...ctx, narrow: false }}><GoblinCorner /></AppCtx.Provider>}
        <div className="side-foot">
          {linked && <button className="btn ghost" style={{ justifyContent: 'flex-start' }} onClick={() => act.syncNow()} disabled={syncing}><Icon name="refresh" className={syncing ? 'spin' : ''} />{syncing ? 'Refreshing…' : 'Refresh banks'}</button>}
          <button className="btn ghost" style={{ justifyContent: 'flex-start' }} onClick={() => act.settings()}><Icon name="gear" />Settings</button>
        </div>
      </aside>
      <main className={`panels ${layout.split ? 'split' : ''}`} style={{ ['--right-w' as string]: `${layout.rightW}px` }}>
        <Panel ctx={ctx} view={layout.left} onPick={(v) => setLayout({ left: v })} tools={<>
          <button className="icon-btn" title="New transaction (⌘N)" onClick={() => act.newTx()}><Icon name="plus" /></button>
          <button className="btn" onClick={() => act.checkIn()}>Check in</button>
          <button className={`icon-btn ${layout.split ? 'on' : ''}`} title="Show a second panel (⌘\)" onClick={toggleSplit}><Icon name="panel" /></button>
        </>} />
        {layout.split && (
          <Panel ctx={ctx} view={layout.right} enter={splitEntered} onPick={(v) => setLayout({ right: v })} resize={(w) => setLayout({ rightW: w })} tools={
            <button className="icon-btn" title="Close panel (⌘\)" onClick={toggleSplit}><Icon name="close" /></button>
          } />
        )}
      </main>
      {modal?.k === 'tx' && <AppCtx.Provider value={{ ...ctx, narrow: false }}><TxSheet id={modal.id} prefill={modal.prefill} split={modal.split} onClose={() => setModal(null)} /></AppCtx.Provider>}
      {modal?.k === 'checkin' && <AppCtx.Provider value={{ ...ctx, narrow: false }}><CheckinSheet accountId={modal.accountId} onClose={() => setModal(null)} /></AppCtx.Provider>}
      {modal?.k === 'import' && <AppCtx.Provider value={{ ...ctx, narrow: false }}><ImportSheet onClose={() => setModal(null)} /></AppCtx.Provider>}
      {modal?.k === 'receipt' && <AppCtx.Provider value={{ ...ctx, narrow: false }}><ReceiptSheet text={modal.text} noteName={modal.name} onClose={() => setModal(null)} /></AppCtx.Provider>}
      {modal?.k === 'settings' && <AppCtx.Provider value={{ ...ctx, narrow: false }}><SettingsSheet section={modal.section} onClose={() => setModal(null)} /></AppCtx.Provider>}
      <AppCtx.Provider value={{ ...ctx, narrow: false }}><Celebrations /></AppCtx.Provider>
      {toast && (
        <div className="toast" key={toast.n}>
          <span>{toast.msg}</span>
          {toast.undo && store.lastUndo && <button onClick={() => { store.undo(); setToast(null); }}>Undo</button>}
        </div>
      )}
    </div>
  );
}

function Panel({ ctx, view, onPick, tools, enter, resize }: { ctx: Omit<Parameters<typeof AppCtx.Provider>[0]['value'] & object, 'narrow'>; view: ViewId; onPick: (v: ViewId) => void; tools: ReactNode; enter?: boolean; resize?: (w: number) => void }) {
  const ref = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < 680));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { body.current?.scrollTo({ top: 0 }); setScrolled(false); }, [view]);
  const View = VIEW_COMPONENT[view];
  return (
    <section ref={ref} className={`panel ${narrow ? 'narrow' : ''} ${enter ? 'enter' : ''}`} style={{ position: 'relative' }}>
      {resize && <div title="Drag to resize" style={{ position: 'absolute', left: -3, top: 0, bottom: 0, width: 6, cursor: 'col-resize', zIndex: 3 }}
        onPointerDown={(e) => {
          (e.target as Element).setPointerCapture(e.pointerId);
          const move = (ev: PointerEvent) => resize(Math.max(320, Math.min(720, window.innerWidth - ev.clientX)));
          const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
          window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
        }} />}
      <div className={`panel-head ${scrolled ? 'scrolled' : ''}`} data-tauri-drag-region>
        <select className="picker" value={view} onChange={(e) => onPick(e.target.value as ViewId)} aria-label="What this panel shows">
          {VIEWS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <span className="spacer" data-tauri-drag-region />
        <div className="row" style={{ gap: 4 }}>{tools}</div>
      </div>
      <div className="panel-body" ref={body} onScroll={(e) => setScrolled((e.target as HTMLElement).scrollTop > 4)}>
        <AppCtx.Provider value={{ ...ctx, narrow }}>
          <View key={view} />
        </AppCtx.Provider>
      </div>
    </section>
  );
}
