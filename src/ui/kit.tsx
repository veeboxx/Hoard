import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Cents, fmt, fmtExact, toCents } from '../core/money';
import { today, type Day } from '../core/dates';
import type { Account, Role } from '../core/types';
import { useData } from '../store';
import { Coin } from './goblin';

/** Today's date, rolling over at midnight. */
export function useToday(): Day {
  const [d, setD] = useState(today());
  useEffect(() => {
    const t = setInterval(() => setD((cur) => (cur === today() ? cur : today())), 30_000);
    return () => clearInterval(t);
  }, []);
  return d;
}

const reduced = () => document.documentElement.classList.contains('reduced') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A number that rolls to its new value instead of jumping. */
export function Money({ cents, exact, className, signed }: { cents: Cents; exact?: boolean; className?: string; signed?: boolean }) {
  const [shown, setShown] = useState(cents);
  const from = useRef(cents);
  useEffect(() => {
    if (reduced() || from.current === cents) { setShown(cents); from.current = cents; return; }
    const start = performance.now();
    const a = from.current;
    const dur = 650;
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - p, 4);
      setShown(Math.round(a + (cents - a) * e));
      if (p < 1) raf = requestAnimationFrame(step); else from.current = cents;
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); from.current = cents; };
  }, [cents]);
  const goblin = useData().settings.theme === 'goblin';
  const s = exact ? fmtExact(shown) : fmt(shown);
  const sign = signed && shown > 0 ? '+' : '';
  if (goblin && s.includes('$')) {
    const [before, after] = s.split('$');
    return <span className={`num ${className ?? ''}`}>{sign}{before}<Coin spin={cents} />{after}</span>;
  }
  return <span className={`num ${className ?? ''}`}>{sign}{s}</span>;
}

export function Bar({ share, pace, color, grow }: { share: number; pace?: number; color: string; grow?: boolean }) {
  const w = Math.max(0, Math.min(1, share)) * 100;
  return (
    <div className={`bar ${grow ? 'grow' : ''}`}>
      <i style={{ transform: `scaleX(${w / 100})`, background: share > 1 ? 'var(--bad)' : color }} />
      {pace !== undefined && <b style={{ left: `${Math.min(1, pace) * 100}%` }} title="Where you'd be at an even pace" />}
    </div>
  );
}

export function Sheet({ title, sub, children, foot, onClose, wide }: { title: string; sub?: ReactNode; children: ReactNode; foot?: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`sheet ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="sheet-head"><h2>{title}</h2>{sub && <div className="muted" style={{ marginTop: 4 }}>{sub}</div>}</div>
        <div className="sheet-body">{children}</div>
        {foot && <div className="sheet-foot">{foot}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <span className="faint small" style={{ fontWeight: 400 }}>{hint}</span>}</label>;
}

/** A dollar input that keeps exact cents and accepts $1,234.56, (12.00) and -12. */
export function MoneyInput({ cents, onChange, autoFocus, placeholder, className }: { cents: Cents | null; onChange: (c: Cents | null) => void; autoFocus?: boolean; placeholder?: string; className?: string }) {
  const [text, setText] = useState(cents === null ? '' : (cents / 100).toFixed(2));
  const last = useRef(cents);
  useEffect(() => {
    if (cents !== last.current) { setText(cents === null ? '' : (cents / 100).toFixed(2)); last.current = cents; }
  }, [cents]);
  return (
    <input
      className={className ?? 'input money'}
      inputMode="decimal"
      autoFocus={autoFocus}
      placeholder={placeholder ?? '0.00'}
      value={text}
      onChange={(e) => { setText(e.target.value); const c = toCents(e.target.value); last.current = c; onChange(c); }}
    />
  );
}

/** A segmented choice. The chosen chip slides to the new stop instead of jumping. */
export function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const el = box.current;
      const on = el?.querySelector<HTMLElement>('button.on');
      if (!el || !on) return;
      el.style.setProperty('--seg-x', `${on.offsetLeft}px`);
      el.style.setProperty('--seg-w', `${on.offsetWidth}px`);
      el.style.setProperty('--seg-y', `${on.offsetTop}px`);
      el.style.setProperty('--seg-h', `${on.offsetHeight}px`);
      el.classList.add('ride');
    };
    place();
    // A theme's font can arrive after the first paint and change the widths.
    document.fonts?.ready.then(place);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (ro && box.current) ro.observe(box.current);
    return () => ro?.disconnect();
  }, [value, options.length]);
  return (
    <div className="seg" ref={box}>
      {options.map(([v, l]) => <button key={v} type="button" className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

export const roleClass = (r?: Role) => r ?? 'main';

export function PotSwitch({ accounts, value, onChange }: { accounts: Account[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="pot-switch">
      {accounts.map((a) => (
        <button key={a.id} type="button" className={`${a.id === value ? 'on' : ''} ${a.role}`} onClick={() => onChange(a.id)}>
          <span className={`dot ${a.role}`} />{a.name}
        </button>
      ))}
    </div>
  );
}

export function Est({ show, label = 'estimate' }: { show: boolean; label?: string }) {
  return show ? <span className="tag-est"> {label}</span> : null;
}

const paths: Record<string, string> = {
  today: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  inbox: 'M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z',
  transactions: 'M4 6h16M4 12h16M4 18h10',
  accounts: 'M3 9l9-5 9 5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18',
  budget: 'M12 3v18M17 7.5c0-1.9-2.2-3-5-3s-5 1.1-5 3 2.2 2.6 5 3.2 5 1.4 5 3.3-2.2 3.5-5 3.5-5-1.2-5-3.2',
  insights: 'M4 19V9M10 19V5M16 19v-7M22 19H2',
  chat: 'M4 5h16v11H9l-5 4z',
  split: 'M8 3v6l-5 5M16 3v6l5 5M8 9h8',
  panel: 'M3 4h18v16H3zM14 4v16',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  gear: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 13a7.5 7.5 0 0 0 0-2l2-1.5-2-3.4-2.4 1a7 7 0 0 0-1.7-1L15 3.5h-4l-.3 2.6a7 7 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.5a7.5 7.5 0 0 0 0 2l-2 1.5 2 3.4 2.4-1a7 7 0 0 0 1.7 1l.3 2.6h4l.3-2.6a7 7 0 0 0 1.7-1l2.4 1 2-3.4z',
  close: 'M6 6l12 12M18 6L6 18',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  chevL: 'M15 5l-7 7 7 7',
  chevR: 'M9 5l7 7-7 7',
  receipt: 'M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21zM9 8h6M9 12h6M9 16h3',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z',
};
export function Icon({ name, className }: { name: keyof typeof paths | string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className={className ? `ic ${className}` : 'ic'} aria-hidden>
      <path d={paths[name] ?? ''} />
    </svg>
  );
}
