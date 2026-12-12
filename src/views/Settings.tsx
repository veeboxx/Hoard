import { useEffect, useRef, useState, type ReactNode } from 'react';
import { monthName, monthOf, today } from '../core/dates';
import { fmtExact } from '../core/money';
import { CATEGORIES, type BudgetData, type Settings as S } from '../core/types';
import { toCsv } from '../csv';
import { dbPath, deleteSecret, exportMarkdown, hasSecret, mcpServerPath, phoneDefaultFolder, pickFolder, plaid, printReport, receiptsFolder, saveTextFile, setSecret, type PlaidAccount, type SecretName } from '../native';
import { checkPhone } from '../phone';
import { buildMarkdownExport } from '../core/markdown';
import { buildReport, REPORTS, type ReportKind } from '../core/pdf';
import type { Actions } from '../ui/ctx';
import { linkBank } from '../plaid';
import { isTauri, store, useData } from '../store';
import { Field, Icon, MoneyInput, Seg, Sheet } from '../ui/kit';
import { THEMES, type ThemeInfo } from '../ui/themes';
import { useApp } from '../ui/ctx';

type Section = 'general' | 'appearance' | 'features' | 'ai' | 'plaid' | 'claude' | 'siri' | 'data';
const SECTIONS: [Section, string][] = [['general', 'General'], ['appearance', 'Appearance'], ['features', 'Features'], ['ai', 'Chat model'], ['plaid', 'Bank links'], ['claude', 'Claude (MCP)'], ['siri', 'Siri'], ['data', 'Data']];

export function SettingsSheet({ section, onClose }: { section?: string; onClose: () => void }) {
  const [tab, setTab] = useState<Section>((section as Section) ?? 'general');
  return (
    <Sheet title="Settings" wide onClose={onClose} foot={<button className="btn primary" onClick={onClose}>Done</button>}>
      <Seg value={tab} onChange={setTab} options={SECTIONS} />
      <div key={tab} style={{ animation: 'fadeUp var(--dur) var(--ease)' }} className="stack">
        {tab === 'general' && <General />}
        {tab === 'appearance' && <Appearance />}
        {tab === 'features' && <FeaturesPane />}
        {tab === 'ai' && <Ai />}
        {tab === 'plaid' && <Plaid />}
        {tab === 'claude' && <Claude />}
        {tab === 'siri' && <Siri />}
        {tab === 'data' && <Data onClose={onClose} />}
      </div>
    </Sheet>
  );
}

function useSettings(): [S, (p: Partial<S>) => void] {
  const data = useData();
  return [data.settings, (p) => store.saveSettings({ ...data.settings, ...p })];
}

function General() {
  const [s, set] = useSettings();
  return (
    <>
      <Field label="Remind me to check in after" hint="Balances older than this are labeled as estimates."><select className="input" value={s.staleDays} onChange={(e) => set({ staleDays: Number(e.target.value) })}>{[3, 5, 7, 10, 14].map((d) => <option key={d} value={d}>{d} days</option>)}</select></Field>
    </>
  );
}

function Toggle({ on, label, hint, onChange, children }: { on: boolean; label: string; hint: string; onChange: (v: boolean) => void; children?: ReactNode }) {
  return (
    <div className="feature">
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <b>{label}</b>
          <div className="faint small" style={{ marginTop: 2 }}>{hint}</div>
        </div>
        <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)}><i /></button>
      </div>
      {on && children && <div className="feature-more">{children}</div>}
    </div>
  );
}

function FeaturesPane() {
  const [s, set] = useSettings();
  const f = s.features;
  const flip = (k: keyof typeof f) => (v: boolean) => set({ features: { ...f, [k]: v } });
  return (
    <>
      <Toggle on={f.wishlist} onChange={flip('wishlist')} label="Wishlist with a wait" hint="Park something you want. After the wait, Hoard asks whether you still want it and whether it still fits.">
        <Field label="Wait before checking back"><select className="input" value={s.wishWaitDays} onChange={(e) => set({ wishWaitDays: Number(e.target.value) })}>{[1, 2, 3, 5, 7, 14, 30].map((d) => <option key={d} value={d}>{d} {d === 1 ? 'day' : 'days'}</option>)}</select></Field>
      </Toggle>
      <Toggle on={f.menuBar} onChange={flip('menuBar')} label="Menu bar number" hint="Today's spending room, Living and Fun together, sits in your Mac's menu bar." />
      <Toggle on={f.eatingOut} onChange={flip('eatingOut')} label="Eating out challenge" hint="Set a weekly limit and build a streak of weeks under it. Weeks run Monday to Sunday.">
        <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
          <Field label="Weekly limit"><div style={{ width: 120 }}><MoneyInput cents={s.eatingOutWeeklyCents} onChange={(c) => set({ eatingOutWeeklyCents: c ?? 0 })} /></div></Field>
          <Field label="Category"><select className="input" value={s.eatingOutCategory} onChange={(e) => set({ eatingOutCategory: e.target.value })}>{CATEGORIES.filter((c) => !['Bills', 'Income', 'Transfer', 'Adjustment', 'Uncategorized'].includes(c)).map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
        </div>
      </Toggle>
      <Toggle on={f.celebrations} onChange={flip('celebrations')} label="Savings celebrations" hint="A short animation when a savings goal passes 25, 50, 75 and 100%. Calm animations keep it still." />
      <Toggle on={f.phone} onChange={flip('phone')} label="iPhone logging" hint="Log a purchase on your phone with a Shortcut. It lands in To sort, and when the bank charge comes in, Hoard links it to what you logged instead of counting it twice.">
        <PhoneSetup />
      </Toggle>
    </>
  );
}

function PhoneSetup() {
  const [s, set] = useSettings();
  const [def, setDef] = useState<{ path: string; icloud: boolean } | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { phoneDefaultFolder().then(setDef).catch(() => {}); }, []);
  const usingDefault = !s.phoneFolder;
  const shown = s.phoneFolder || (def ? 'iCloud Drive › Shortcuts › Hoard' : '');
  const choose = async () => { const dir = await pickFolder('Choose the folder your iPhone Shortcut saves to'); if (dir) set({ phoneFolder: dir }); };
  const look = async () => {
    setMsg('Looking…');
    const r = await checkPhone();
    if (r.error) { setMsg(r.error); return; }
    const parts = [r.added ? `${r.added} new to sort` : 'Nothing new'];
    if (r.skipped) parts.push(`${r.skipped} couldn't be read and went to the Couldn't read folder`);
    if (r.waiting) parts.push(`${r.waiting} still downloading from iCloud`);
    setMsg(parts.join(', ') + '.');
  };
  return (
    <div className="stack" style={{ gap: 12 }}>
      <Field label="Folder" hint={usingDefault && def && !def.icloud ? "iCloud Drive's Shortcuts folder isn't on this Mac yet. Turn on iCloud Drive in System Settings, or choose another synced folder." : 'Hoard looks here when it opens, when you come back to it, and every minute. Read files move into a Processed folder beside it.'}>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="code" style={{ flex: 1, minWidth: 200, padding: '6px 10px' }} title={s.phoneFolder || def?.path}>{shown}</span>
          <button className="btn" onClick={choose}>Change…</button>
          {!usingDefault && <button className="btn ghost" onClick={() => set({ phoneFolder: '' })}>Use iCloud Drive</button>}
          <button className="btn" onClick={look}>Check now</button>
        </div>
      </Field>
      {msg && <div className="faint small" role="status">{msg}</div>}
      <div>On your iPhone, make a Shortcut called <b>Log a purchase</b>:</div>
      <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
        <li>Open Shortcuts, tap <b>+</b>, and name it Log a purchase.</li>
        <li>Add <b>Ask for Input</b>, set to Number, with the prompt "How much?".</li>
        <li>Add <b>List</b> with Living, Fun and Savings, then <b>Choose from List</b> with the prompt "Which stash?".</li>
        <li>Add <b>Ask for Input</b>, set to Text, with the prompt "What was it?".</li>
        <li>Add <b>Dictionary</b> with four Text items: <b>amount</b> set to the first Provided Input, <b>stash</b> set to Chosen Item, <b>note</b> set to the second Provided Input, and <b>date</b> set to Current Date. Tap Current Date, choose ISO 8601 and turn on Include ISO 8601 Time.</li>
        <li>Add <b>Save File</b> with the Dictionary. Turn off Ask Where to Save, keep the folder as Shortcuts, and set the subpath to <b>Hoard/</b>.</li>
        <li>Optional: add <b>Show Notification</b> saying "Logged". Then add the Shortcut to your Home Screen, or say "Hey Siri, log a purchase".</li>
      </ol>
      <div className="faint small">{usingDefault ? 'That saves to iCloud Drive › Shortcuts › Hoard, which is the folder above.' : 'If you chose your own folder, point Save File at that same folder instead.'} A text note works too, like "12.50 fun coffee" or lines such as "amount: 12.50". The first time, your Mac may ask whether Hoard can use iCloud Drive.</div>
    </div>
  );
}

function Appearance() {
  const [s, set] = useSettings();
  return (
    <>
      <div>
        <b>Theme</b>
        <div className="faint small" style={{ marginTop: 2 }}>Changes colours, type and a few touches. Your numbers stay the same. Quiet native and Goblin follow your Mac's light or dark setting. The others keep their own colours.</div>
      </div>
      <div className="theme-grid" role="radiogroup" aria-label="Theme">
        {THEMES.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={s.theme === t.id} className={`theme-card ${s.theme === t.id ? 'on' : ''}`} onClick={() => set({ theme: t.id })}>
            <ThemePreview t={t} />
            <span className="theme-name">{t.name}{s.theme === t.id && <Icon name="check" className="icon-sm" />}</span>
            <span className="faint small">{t.blurb}</span>
          </button>
        ))}
      </div>
      <Field label="Animations"><Seg value={s.motion} onChange={(v) => set({ motion: v })} options={[['full', 'Full'], ['reduced', 'Calm']]} /></Field>
    </>
  );
}

/** A tiny drawing of Today in the theme's colours. */
function ThemePreview({ t }: { t: ThemeInfo }) {
  const c = t.swatch;
  return (
    <svg className="theme-preview" viewBox="0 0 160 96" aria-hidden="true">
      <rect width="160" height="96" rx="8" fill={c.bg} />
      <rect x="0" y="0" width="38" height="96" rx="8" fill={c.side ?? c.text} opacity={c.side ? 1 : 0.06} />
      <rect x="8" y="12" width="22" height="4" rx="2" fill={c.side ? c.bg : c.text} opacity="0.45" />
      <rect x="8" y="22" width="18" height="4" rx="2" fill={c.side ? c.bg : c.text} opacity="0.25" />
      <rect x="8" y="32" width="20" height="4" rx="2" fill={c.side ? c.bg : c.text} opacity="0.25" />
      <rect x="48" y="12" width="70" height="7" rx="3" fill={c.text} />
      <rect x="48" y="24" width="52" height="4" rx="2" fill={c.text} opacity="0.35" />
      <rect x="48" y="36" width="104" height="50" rx="6" fill={c.card} stroke={c.text} strokeOpacity="0.1" />
      <rect x="56" y="46" width="30" height="4" rx="2" fill={c.text} opacity="0.6" />
      <rect x="56" y="55" width="88" height="4" rx="2" fill={c.text} opacity="0.08" />
      <rect x="56" y="55" width="46" height="4" rx="2" fill={c.living} />
      <rect x="56" y="68" width="88" height="4" rx="2" fill={c.text} opacity="0.08" />
      <rect x="56" y="68" width="30" height="4" rx="2" fill={c.fun} />
      <rect x="122" y="10" width="30" height="12" rx="6" fill={c.accent} />
      {t.coins && <circle cx="140" cy="48" r="6" fill="#d4a32f" stroke="#9c7417" strokeWidth="1.5" />}
    </svg>
  );
}

export function SecretField({ name, label }: { name: SecretName; label: string }) {
  const [has, setHas] = useState(false);
  const [val, setVal] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [err, setErr] = useState('');
  useEffect(() => {
    setState('idle'); setErr('');
    hasSecret(name).then(setHas).catch((e) => { setHas(false); setState('error'); setErr(`Couldn't check the Keychain: ${String(e).replace(/^Error:\s*/, '')}`); });
  }, [name]);
  const save = async () => {
    setState('saving'); setErr('');
    try {
      const slow = new Promise<never>((_, no) => setTimeout(() => no(new Error('No answer from the Mac Keychain after 20 seconds. If a Keychain window is open behind this one, choose Always Allow, then Save again.')), 20000));
      await Promise.race([setSecret(name, val.trim()), slow]);
      const ok = await Promise.race([hasSecret(name), slow]);
      if (!ok) throw new Error('The Keychain said it saved, but the app still can\'t find it.');
      setVal(''); setHas(true); setState('saved');
    } catch (e) {
      setState('error'); setErr(String(e).replace(/^Error:\s*/, ''));
    }
  };
  const hint = state === 'error' ? err
    : state === 'saving' ? 'Saving to your Mac Keychain…'
    : state === 'saved' ? 'Saved in your Mac Keychain.'
    : has ? 'Saved in your Mac Keychain.' : 'Stored in your Mac Keychain, never in the budget file.';
  return (
    <Field label={label} hint={<span className={state === 'error' ? 'secret-err' : state === 'saved' ? 'secret-ok' : undefined}>{state === 'saved' ? '✓ ' : ''}{hint}</span>}>
      <div className="row">
        <input className="input" type="password" autoComplete="off" placeholder={has ? '•••••••• saved' : 'Paste here'} value={val}
          onChange={(e) => { setVal(e.target.value); if (state !== 'saving') setState('idle'); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && val.trim() && state !== 'saving') save(); }} />
        <button className="btn" disabled={!val.trim() || state === 'saving'} onClick={save}>{state === 'saving' ? 'Saving…' : 'Save'}</button>
        {has && <button className="btn ghost" onClick={async () => {
          try { await deleteSecret(name); setHas(false); setState('idle'); } catch (e) { setState('error'); setErr(String(e).replace(/^Error:\s*/, '')); }
        }}>Remove</button>}
      </div>
    </Field>
  );
}

function Ai() {
  const [s, set] = useSettings();
  return (
    <>
      <Field label="Model"><Seg value={s.aiProvider} onChange={(v) => set({ aiProvider: v, aiModel: v === 'anthropic' ? 'claude-sonnet-4-5' : v === 'openai' ? (s.aiBaseUrl.includes('11434') ? 'llama3.1' : 'gpt-4o-mini') : s.aiModel })} options={[['none', 'Off'], ['anthropic', 'Anthropic'], ['openai', 'OpenAI or local']]} /></Field>
      {s.aiProvider === 'anthropic' && <>
        <Field label="Model name" hint="Any Claude model id your key can use."><input className="input" value={s.aiModel} onChange={(e) => set({ aiModel: e.target.value })} /></Field>
        <SecretField name="anthropic_api_key" label="Anthropic API key" />
      </>}
      {s.aiProvider === 'openai' && <>
        <Field label="Server" hint="https://api.openai.com/v1 for OpenAI, or http://localhost:11434/v1 for Ollama on this Mac."><input className="input" value={s.aiBaseUrl} onChange={(e) => set({ aiBaseUrl: e.target.value })} /></Field>
        <Field label="Model name"><input className="input" value={s.aiModel} onChange={(e) => set({ aiModel: e.target.value })} /></Field>
        {!/localhost|127\.0\.0\.1/.test(s.aiBaseUrl) && <SecretField name="openai_api_key" label="API key" />}
      </>}
      <div className="faint small">The chat sends a short summary of this month (stashes, bills, recent charges) with each question. With a local model, nothing leaves your Mac.</div>
    </>
  );
}

function Plaid() {
  const data = useData();
  const [s, set] = useSettings();
  const { act } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [mapping, setMapping] = useState<PlaidAccount[] | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const linked = data.accounts.filter((a) => a.plaidAccountId);
  return (
    <>
      <div className="grid2">
        <Field label="Plaid environment"><Seg value={s.plaidEnv} onChange={(v) => set({ plaidEnv: v })} options={[['sandbox', 'Sandbox (test)'], ['production', 'Production']]} /></Field>
        <Field label="Refresh automatically"><select className="input" value={s.plaidAutoMinutes} onChange={(e) => set({ plaidAutoMinutes: Number(e.target.value) })}>{[[0, 'Off'], [15, 'Every 15 minutes'], [30, 'Every 30 minutes'], [60, 'Every hour'], [240, 'Every 4 hours']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
      </div>
      <SecretField name="plaid_client_id" label="Plaid client ID" />
      <SecretField name={s.plaidEnv === 'production' ? 'plaid_secret_production' : 'plaid_secret_sandbox'} label={`Plaid secret (${s.plaidEnv})`} />
      <div className="row">
        <button className="btn primary" disabled={busy || !isTauri} onClick={async () => {
          setBusy(true); setErr('');
          stop.current = new AbortController();
          try { const accts = await linkBank(s.plaidEnv, stop.current.signal); if (accts) setMapping(accts); } catch (e) { setErr(String(e).replace(/^Error:\s*/, '')); } finally { setBusy(false); stop.current = null; }
        }}>Link a bank</button>
        {busy && <button className="btn" onClick={() => stop.current?.abort()}>Stop waiting</button>}
        {linked.length > 0 && <button className="btn" onClick={() => act.syncNow()}>Refresh now</button>}
        {!isTauri && <span className="faint small">Bank linking works in the Mac app.</span>}
      </div>
      {busy && <div className="muted small">Plaid opened in your browser. Pick your bank and sign in there, and Hoard picks up the accounts when you finish.</div>}
      {err && <div className="answer no">{err}</div>}
      {linked.length > 0 && (
        <div className="card">
          <h3>Linked</h3>
          {linked.map((a) => (
            <div className="li" key={a.id}><span className={`dot ${a.role}`} /><span>{a.name}</span><span className="spacer" />
              <button className="btn ghost" onClick={async () => {
                const others = data.accounts.filter((x) => x.plaidItemId === a.plaidItemId);
                if (others.length === 1 && a.plaidItemId) await plaid.unlink(a.plaidItemId).catch(() => {});
                await store.saveAccount({ ...a, plaidAccountId: null, plaidItemId: null });
              }}>Unlink</button>
            </div>
          ))}
        </div>
      )}
      <div className="faint small">Balances refresh while the app is open, as often as Plaid gets new data from your bank (usually a few times a day). Link a bank opens Plaid in your browser, so banks that sign you in on their own website work too. For those in Production, Plaid wants your dashboard's Application profile and Company profile filled in, and the bank listed as ready on its OAuth institutions page.</div>
      {mapping && <MapAccounts accounts={mapping} onClose={() => setMapping(null)} />}
    </>
  );
}

function MapAccounts({ accounts, onClose }: { accounts: PlaidAccount[]; onClose: () => void }) {
  const data = useData();
  const { act } = useApp();
  const [pick, setPick] = useState<Record<string, string>>(() => Object.fromEntries(accounts.map((p) => [p.account_id, ''])));
  return (
    <div className="card stack" style={{ background: 'var(--sunk)', borderColor: 'transparent' }}>
      <b>Which stash is each account?</b>
      {accounts.map((p) => (
        <div className="row" key={p.account_id}>
          <span style={{ flex: 1 }}>{p.institution ? `${p.institution} ` : ''}{p.name}{p.mask ? ` ••${p.mask}` : ''}<span className="faint small"> {typeof p.current === 'number' ? fmtExact(Math.round(p.current * 100)) : ''}</span></span>
          <select className="input" style={{ width: 180 }} value={pick[p.account_id]} onChange={(e) => setPick({ ...pick, [p.account_id]: e.target.value })}>
            <option value="">Don't track</option>
            {data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
      ))}
      <div className="row"><span className="spacer" /><button className="btn primary" onClick={async () => {
        const restart = new Set<string>();
        for (const p of accounts) {
          const a = data.accounts.find((x) => x.id === pick[p.account_id]);
          if (a && a.plaidAccountId !== p.account_id) restart.add(p.item_id);
          if (a) await store.saveAccount({ ...a, plaidAccountId: p.account_id, plaidItemId: p.item_id });
        }
        // A newly matched account gets its history: that bank's sync starts over, and charges already here are updated, not doubled.
        for (const id of restart) await plaid.resetCursor(id).catch(() => {});
        onClose();
        act.syncNow();
      }}>Save and refresh</button></div>
    </div>
  );
}

function Claude() {
  const [path, setPath] = useState('');
  const [db, setDb] = useState('');
  useEffect(() => { mcpServerPath().then(setPath); dbPath().then(setDb); }, []);
  const cfg = JSON.stringify({ mcpServers: { 'hoard': { command: 'node', args: ['--no-warnings', path, '--db', db] } } }, null, 2);
  return (
    <>
      <div>Claude Desktop, Claude Code and other MCP apps can read your budget through a small read-only server that ships inside this app. It can answer "can I afford it", list bills and spending, and never changes anything.</div>
      <Field label="Add this to Claude Desktop's config (Settings › Developer › Edit Config)"><div className="code">{cfg}</div></Field>
      <div className="row"><button className="btn" onClick={() => navigator.clipboard.writeText(cfg)}>Copy</button><span className="faint small">Needs Node 22.13 or newer on this Mac.</span></div>
    </>
  );
}

function Siri() {
  const [path, setPath] = useState('');
  const [db, setDb] = useState('');
  const [folder, setFolder] = useState('');
  useEffect(() => { mcpServerPath().then(setPath); dbPath().then(setDb); receiptsFolder().then(setFolder); }, []);
  const script = `export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"\nnode --no-warnings "${path}" --db "${db}" afford "$1" fun`;
  const receipt = `export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"\nnode --no-warnings "${path}" --db "${db}" receipt "$1"`;
  return (
    <>
      <div>Make a Shortcut called <b>Can I afford it</b>, then say "Hey Siri, can I afford it" and tell it the price.</div>
      <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
        <li>Open Shortcuts and make a new shortcut named Can I afford it.</li>
        <li>Add <b>Ask for Input</b>, set to Number, with the prompt "How much?".</li>
        <li>Add <b>Run Shell Script</b>. Set Pass Input to "as arguments" and paste the script below.</li>
        <li>Add <b>Speak Text</b> (or Show Result) with the Shell Script Result.</li>
      </ol>
      <div className="code">{script}</div>
      <div className="row"><button className="btn" onClick={() => navigator.clipboard.writeText(script)}>Copy script</button><span className="faint small">Change "fun" to "living" for an everyday purchase. Needs Node 22.13 or newer.</span></div>
      <div style={{ marginTop: 18 }}>A second Shortcut, <b>Log a receipt</b>, lets you read a receipt out loud: "Target, groceries 42.18, Zelda 59.99 for fun, tax 8.40, total 110.57". It waits in To sort, and Hoard splits the bank charge when you confirm it.</div>
      <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
        <li>Make a new shortcut named Log a receipt.</li>
        <li>Add <b>Dictate Text</b>.</li>
        <li>Add <b>Run Shell Script</b>, Pass Input "as arguments", and paste the script below.</li>
        <li>Add <b>Speak Text</b> with the Shell Script Result, so Siri reads back what it heard.</li>
      </ol>
      <div className="code">{receipt}</div>
      <div className="row"><button className="btn" onClick={() => navigator.clipboard.writeText(receipt)}>Copy script</button><span className="faint small">Notes you save to {folder || 'the receipts folder'} as .md or .txt show up too.</span></div>
    </>
  );
}

/** Writes month notes and an index into a folder the person picks. Reruns overwrite the same notes with fresh numbers. */
export async function runObsidianExport(act: Actions) {
  const files = buildMarkdownExport(store.data, today());
  try {
    const where = await exportMarkdown(files);
    if (where) act.toast(`Wrote ${files.length} notes to ${where.split('/').pop() || where}`);
  } catch (err) {
    act.toast(`Export didn't work: ${String(err).replace(/^Error:\s*/, '')}`);
  }
}

/** Months with any entries, newest first, always including this month. */
function reportMonths(data: BudgetData): string[] {
  const set = new Set([monthOf(today()), ...data.transactions.map((t) => monthOf(t.date)), ...data.closes.map((c) => c.month)]);
  return [...set].filter((m) => m <= monthOf(today())).sort().reverse();
}

/** Kami-styled report pages, printed to PDF by the Mac's own print sheet. */
function PdfExport() {
  const data = useData();
  const { act } = useApp();
  const months = reportMonths(data);
  const [kind, setKind] = useState<ReportKind>('monthly');
  const [month, setMonth] = useState(months[0]);
  const info = REPORTS.find((r) => r.kind === kind)!;
  const go = async () => {
    try {
      const html = buildReport(kind, data, month, today());
      await printReport(html, `Hoard ${monthName(month)} ${month.slice(0, 4)} ${info.name.toLowerCase()}`);
    } catch (err) {
      act.toast(`Couldn't make the PDF: ${String(err).replace(/^Error:\s*/, '')}`);
    }
  };
  return (
    <Field label="Export as PDF">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <select value={kind} onChange={(e) => setKind(e.target.value as ReportKind)}>
          {REPORTS.map((r) => <option key={r.kind} value={r.kind}>{r.name}</option>)}
        </select>
        <select value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m) => <option key={m} value={m}>{monthName(m)} {m.slice(0, 4)}</option>)}
        </select>
        <button className="btn primary" onClick={go}>Export as PDF…</button>
      </div>
      <div className="faint small" style={{ marginTop: 6 }}>{info.blurb} {isTauri ? 'In the print window, choose PDF, then Save as PDF.' : 'In the print dialog, choose Save as PDF.'}</div>
    </Field>
  );
}

function Data({ onClose }: { onClose: () => void }) {
  const data = useData();
  const { act } = useApp();
  const [db, setDb] = useState('');
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { dbPath().then(setDb); }, []);
  const name = (id: string | null | undefined) => data.accounts.find((a) => a.id === id)?.name ?? '';
  return (
    <>
      <Field label="Your budget file"><div className="code">{db}</div></Field>
      <PdfExport />
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => saveTextFile(`hoard-${today()}.json`, JSON.stringify({ app: 'hoard', version: 1, ...data }, null, 2))}>Back up (JSON)</button>
        <button className="btn" onClick={() => saveTextFile(`transactions-${today()}.csv`, toCsv([
          ['Date', 'Description', 'Amount', 'Account', 'Counts against', 'Category', 'Kind', 'Pending', 'Estimate', 'Note'],
          ...[...data.transactions].sort((a, b) => a.date.localeCompare(b.date)).flatMap((t) => (t.splits?.length
            ? t.splits.map((s) => [t.date, t.description, (s.amountCents / 100).toFixed(2), name(t.accountId), name(s.potAccountId ?? t.accountId), s.category, t.kind, t.pending ? 'yes' : '', t.estimated ? 'yes' : '', t.note ?? ''])
            : [[t.date, t.description, (t.amountCents / 100).toFixed(2), name(t.accountId), name(t.potAccountId ?? t.accountId), t.category, t.kind, t.pending ? 'yes' : '', t.estimated ? 'yes' : '', t.note ?? '']])),
        ]))}>Export CSV for Google Sheets</button>
        <button className="btn" onClick={() => runObsidianExport(act)}>Export to Obsidian…</button>
        <label className="btn">Restore a backup…<input type="file" accept=".json" hidden onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            const j = JSON.parse(await f.text()) as BudgetData & { app?: string };
            if (j.app !== 'hoard' || !Array.isArray(j.accounts)) throw new Error('not a Hoard backup');
            await store.replaceAll({ accounts: j.accounts, plans: j.plans ?? [], bills: j.bills ?? [], transactions: j.transactions ?? [], checkins: j.checkins ?? [], goals: j.goals ?? [], closes: j.closes ?? [], settings: { ...data.settings, ...j.settings } });
            act.toast('Backup restored'); onClose();
          } catch (err) { act.toast(`Couldn't restore: ${String(err).replace(/^Error:\s*/, '')}`); }
        }} /></label>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        {!confirm ? <button className="btn danger" onClick={() => setConfirm(true)}>Erase everything…</button> : <>
          <span>This deletes every account, transaction and check-in in the app. Your bank is not touched.</span>
          <button className="btn" onClick={() => setConfirm(false)}>Keep</button>
          <button className="btn danger" onClick={async () => { await store.replaceAll({ accounts: [], plans: [], bills: [], transactions: [], checkins: [], goals: [], closes: [], settings: data.settings }); act.toast('Erased'); onClose(); }}>Erase</button>
        </>}
      </div>
    </>
  );
}
