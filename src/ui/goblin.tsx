// Goblin mode: a switchable look for Hoard. Dollars wear a gold coin instead of "$",
// and a small goblin keeps watch over the hoard from the sidebar.
// All amounts stay real numbers; the coins are decoration, never a different value.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useData } from '../store';
import { monthSummary } from '../core/budget';
import { fmt } from '../core/money';
import { useApp } from './ctx';

export type Mood = 'idle' | 'happy' | 'worried' | 'flip';

export function useGoblin(): boolean {
  return useData().settings.theme === 'goblin';
}

/** Small gold coin that stands in for the dollar sign. `spin` changes when the amount changes, to flip it. */
export function Coin({ spin, size = '0.8em' }: { spin?: number | string; size?: string }) {
  return (
    <svg key={spin} className="coin" viewBox="0 0 24 24" width={size} height={size} aria-label="dollars" role="img">
      <circle cx="12" cy="12" r="10.5" className="coin-rim" />
      <circle cx="12" cy="12" r="7.6" className="coin-face" />
      <path d="M9.2 14.6c.6.9 1.6 1.4 2.8 1.4 1.5 0 2.6-.8 2.6-2s-1-1.7-2.6-2c-1.5-.3-2.4-.8-2.4-1.9S10.6 8 12 8c1.1 0 2 .4 2.5 1.2M12 6.6v1.4M12 16v1.4" className="coin-mark" />
      <path d="M6.2 8.4a7 7 0 0 1 4-3" className="coin-shine" />
    </svg>
  );
}

const say = (mood: Mood, line: string) => window.dispatchEvent(new CustomEvent('hoard-goblin', { detail: { mood, line } }));
/** Lets any screen nudge the goblin, like the "Can I afford it?" answer. */
export const goblinSays = say;

function Character({ mood }: { mood: Mood }) {
  return (
    <svg className={`goblin-svg mood-${mood}`} viewBox="0 0 120 120" aria-hidden>
      <ellipse cx="60" cy="112" rx="30" ry="5" className="g-shadow" />
      <g className="g-body">
        {/* coin sack */}
        <path d="M86 84c10 0 16 8 16 16s-7 10-16 10-16-2-16-10 6-16 16-16z" className="g-sack" />
        <path d="M80 85c2-4 10-4 12 0" className="g-sack-tie" />
        <circle cx="86" cy="100" r="4" className="g-coin" />
        {/* tunic */}
        <path d="M38 78c4-8 40-8 44 0l6 30H32z" className="g-tunic" />
        <path d="M60 80v26" className="g-seam" />
        {/* ears */}
        <path className="g-ear g-ear-l" d="M34 46 4 30l12 24 20 4z" />
        <path className="g-ear g-ear-r" d="M86 46l30-16-12 24-20 4z" />
        {/* head */}
        <ellipse cx="60" cy="52" rx="30" ry="27" className="g-skin" />
        {/* hood */}
        <path d="M30 48c0-22 13-34 30-34s30 12 30 34c-8-12-18-17-30-17S38 36 30 48z" className="g-hood" />
        {/* eyes */}
        <g className="g-eyes">
          <ellipse cx="48" cy="52" rx="6" ry="7" className="g-eye" />
          <ellipse cx="72" cy="52" rx="6" ry="7" className="g-eye" />
          <circle cx="49.5" cy="53" r="3" className="g-pupil" />
          <circle cx="73.5" cy="53" r="3" className="g-pupil" />
        </g>
        <path d="M44 42l9 3M76 42l-9 3" className="g-brow" />
        <ellipse cx="60" cy="61" rx="4" ry="3" className="g-nose" />
        {/* mouth */}
        <path className="g-mouth" d="M47 68q13 9 26 0" />
        <path d="M52 70l2 4 2-3M64 71l2 3 2-4" className="g-teeth" />
        {/* coin held up in one hand */}
        <g className="g-flip">
          <circle cx="26" cy="80" r="8" className="coin-rim" />
          <circle cx="26" cy="80" r="5.5" className="coin-face" />
        </g>
        <circle cx="30" cy="92" r="5" className="g-skin" />
      </g>
    </svg>
  );
}

function idleLine(headline: string, sweep: number, onTrack: boolean): string {
  if (headline.includes('over by')) return 'Ooh. A stash is leaking. We patch it, no shame.';
  if (!onTrack) return 'Savings looks a bit light. Small treasure still counts.';
  if (headline.startsWith("You're on track")) return `Hoard is safe. About ${fmt(Math.max(0, sweep))} to the vault this month.`;
  return 'Counting coins. Ask me if you can afford a shiny thing.';
}

const HEADS = ['Heads! The hoard approves of saving today.', 'Heads! A good day to leave the cart alone.', 'Heads! Shiny savings.'];
const TAILS = ['Tails! A small treat from Fun is fine.', 'Tails! Spend kindly, keep the vault fed.', 'Tails! Count twice, buy once.'];

/** The goblin in the sidebar. Click it to flip a coin. */
export function GoblinCorner() {
  const data = useData();
  const { day } = useApp();
  const s = useMemo(() => (data.accounts.length ? monthSummary(data, day) : null), [data, day]);
  const base = s ? idleLine(s.headline, s.main.sweepCents, s.main.onTrack) : 'A new hoard! Set up your four stashes and I will guard them.';
  const [mood, setMood] = useState<Mood>('idle');
  const [line, setLine] = useState(base);
  const timer = useRef<number>();

  const show = (m: Mood, l: string, ms = 4200) => {
    setMood(m); setLine(l);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setMood('idle'); setLine(base); }, ms);
  };

  useEffect(() => { setLine(base); }, [base]);
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<{ mood: Mood; line: string }>).detail; show(d.mood, d.line); };
    window.addEventListener('hoard-goblin', on);
    return () => { window.removeEventListener('hoard-goblin', on); window.clearTimeout(timer.current); };
  });

  const flip = () => {
    setMood('flip'); setLine('Flipping…');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const pick = (a: string[]) => a[Math.floor(Math.random() * a.length)];
      show('happy', Math.random() < 0.5 ? pick(HEADS) : pick(TAILS));
    }, 900);
  };

  return (
    <div className="goblin-corner">
      <div className="g-bubble" key={line}>{line}</div>
      <button className="goblin-btn" onClick={flip} title="Flip a coin" aria-label="Goblin. Click to flip a coin.">
        <Character mood={mood} />
      </button>
    </div>
  );
}
