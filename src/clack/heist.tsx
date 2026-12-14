// The StashMe screen: a fixed heads-up layout over a sunset, with frosted glass panels.
// Big numbers top right for the four accounts, the stash tiers up front, today's limit and Can I afford it beside them.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { type Cents, fmt, fmtExact } from '../core/money';
import { type Day, addDays, daysBetween, shortDay } from '../core/dates';
import { payLook, payText } from '../core/payday';
import {
  FOUR_SLOTS, billsBetween, billsLeft, fourAccounts, liveAccount, liveAccounts, nick, paceLook, ringKindFor, roomMath, scoreLook, tierLook, todaysRoom,
  type LiveAccount,
} from '../core/live';
import type { Account, AcctIcon, AcctStyle, Backdrop, BudgetData, FourSlot, HudToggles, TierStyle } from '../core/types';
import { heatLevel, heatLine, missionLook, type MissionLook } from '../core/game';
import { DEFAULT_SETTINGS } from '../core/types';
import { useClack } from './ctx';
import { Afford, Wishes, ago } from './tiles';

// ---------- Icons, all drawn for Clack ----------

const GLYPHS: Record<AcctIcon, ReactNode> = {
  vault: <><rect x="3.5" y="4" width="17" height="15" rx="3" /><circle cx="12" cy="11.5" r="3.6" /><path d="M12 9.2v1M12 12.8v1M6.5 19v1.5M17.5 19v1.5" /></>,
  cash: <><rect x="2.5" y="6.5" width="19" height="11" rx="2.5" /><circle cx="12" cy="12" r="2.6" /><path d="M6 12h.01M18 12h.01" /></>,
  house: <><path d="M3.5 11.2 12 4l8.5 7.2" /><path d="M5.8 9.6V20h12.4V9.6" /><path d="M10 20v-5.4h4V20" /></>,
  wallet: <><path d="M18.5 7.5V6a1.5 1.5 0 0 0-1.5-1.5H5.5A2.5 2.5 0 0 0 3 7v11a2 2 0 0 0 2 2h14.5a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 19.5 8H5.5" /><path d="M21 12h-4a2 2 0 0 0 0 4h4" /></>,
  cocktail: <><path d="M4 4.5h16l-8 9z" /><path d="M12 13.5V20M8 20h8" /><path d="M14.5 4.5 17 2" /><circle cx="10" cy="7.5" r=".6" /></>,
  coins: <><ellipse cx="12" cy="6" rx="7" ry="2.5" /><path d="M5 6v4c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6" /><path d="M5 10v4c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-4" /><path d="M5 14v4c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-4" /></>,
  gem: <><path d="M6.5 4h11l3.5 5-9 11.5L3 9z" /><path d="M3 9h18M9.5 4 8 9l4 11.5L16 9l-1.5-5" /></>,
  plane: <><path d="M21 3.5 3 10.5l6.8 2.7L12.5 20l3-5.6" /><path d="M21 3.5 9.8 13.2" /></>,
  bag: <><path d="M9 3.5h6l-1.6 3h-2.8z" /><path d="M10.6 6.5C6.6 8 4 12 4 15.5 4 19 7 20.5 12 20.5s8-1.5 8-5c0-3.5-2.6-7.5-6.6-9" /><path d="M14 11.3c-.4-.7-1.1-1.1-2-1.1-1.1 0-2 .6-2 1.4 0 2 4 1 4 3 0 .8-.9 1.4-2 1.4-.9 0-1.7-.4-2.1-1.1M12 9.3v.9M12 16v.9" /></>,
  card: <><rect x="2.5" y="5.5" width="19" height="13" rx="2.2" /><path d="M2.5 9.5h19M6 15h4" /></>,
  stash: <><circle cx="12" cy="13" r="8" /><path d="M9.5 2.8h5" /><path d="M14.6 10.6c-.5-.9-1.5-1.5-2.7-1.5-1.5 0-2.6.8-2.6 1.9 0 2.7 5.6 1.4 5.6 4.2 0 1.1-1.2 2-2.8 2-1.3 0-2.4-.6-2.9-1.6M12 7.6v1.5M12 17.2v1.5" /></>,
};
export const ICON_LABEL: Record<AcctIcon, string> = {
  vault: 'Vault', cash: 'Cash', house: 'House', wallet: 'Wallet', cocktail: 'Cocktail', coins: 'Coins', gem: 'Gem', plane: 'Plane', bag: 'Money bag', card: 'Card', stash: 'Stash coin',
};
export const ICONS = Object.keys(GLYPHS) as AcctIcon[];

export function Glyph({ name, className }: { name: AcctIcon; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {GLYPHS[name] ?? GLYPHS.coins}
    </svg>
  );
}

const SLOT_ICON: Record<FourSlot, AcctIcon> = { main: 'cash', living: 'house', fun: 'cocktail', savings: 'vault' };
export const SLOT_COLOR: Record<FourSlot, string> = { main: '#ffb347', living: '#45d9e6', fun: '#4be08a', savings: '#c98bff' };
export const SLOT_PLACEHOLDER: Record<FourSlot, string> = { main: 'Bankroll', living: 'Safehouse', fun: 'Walking Money', savings: 'The Stash' };

export function iconFor(data: BudgetData, a: Account, slot?: FourSlot | null): AcctIcon {
  return data.settings.acctIcons?.[a.id] ?? (slot ? SLOT_ICON[slot] : 'coins');
}

// ---------- The number font ----------

const FONT_KEY = 'clack-number-font';
const FONT_NAME_KEY = 'clack-number-font-name';

/** Your own font for the big numbers (like Pricedown), kept on this Mac only. Clack ships with Anton until you pick one. */
export async function loadNumberFont(): Promise<string | null> {
  const url = localStorage.getItem(FONT_KEY);
  if (!url) return null;
  try {
    const face = new FontFace('ClackNumbers', `url(${url})`);
    await face.load();
    document.fonts.add(face);
    remeasure();
    return localStorage.getItem(FONT_NAME_KEY) ?? 'Your font';
  } catch { return null; }
}
export function saveNumberFont(name: string, dataUrl: string) { localStorage.setItem(FONT_KEY, dataUrl); localStorage.setItem(FONT_NAME_KEY, name); }
export function clearNumberFont() {
  localStorage.removeItem(FONT_KEY); localStorage.removeItem(FONT_NAME_KEY);
  document.fonts.forEach((f) => { if (f.family.replace(/"/g, '') === 'ClackNumbers') document.fonts.delete(f); });
  remeasure();
}
const remeasure = () => requestAnimationFrame(() => measureDigits(document.querySelector<HTMLElement>('.hnum')));
export const numberFontName = () => localStorage.getItem(FONT_NAME_KEY);

/** Where the middle of the digits sits in a big number's line, as a share of its font size, so the ring and the
 *  icon beside it line up with the digits themselves (not the $, the comma's tail or the name pill), whatever font is in use. */
export function measureDigits(el: HTMLElement | null) {
  if (!el) return;
  const cs = getComputedStyle(el);
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return;
  ctx.font = `${cs.fontWeight} 100px ${cs.fontFamily}`;
  const m = ctx.measureText('0123456789');
  const a = m.fontBoundingBoxAscent, d = m.fontBoundingBoxDescent;
  if (!(a > 0) || !(m.actualBoundingBoxAscent > 0)) return;
  // With line-height 1, the baseline sits at (1 + ascent - descent) / 2 of the line; the digits' middle is half their height above it.
  const base = (100 + a - d) / 2;
  const mid = base - (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
  document.documentElement.style.setProperty('--numc', (mid / 100).toFixed(4));
}

// ---------- Backdrops ----------

export const BACKDROPS: { id: Backdrop; label: string; swatch: string }[] = [
  { id: 'dusk', label: 'Dusk', swatch: 'linear-gradient(180deg,#463a78,#7a6cbc 45%,#f29fcb 72%,#ffb3a3)' },
  { id: 'beach', label: 'Beach', swatch: 'linear-gradient(180deg,#ffc6dc,#ffbe8a 62%,#62c9c8 63%,#ffd8b2 88%)' },
  { id: 'coral', label: 'Coral', swatch: 'linear-gradient(180deg,#ffd9c9,#ff9f8a 55%,#ff7f6b)' },
  { id: 'lagoon', label: 'Lagoon', swatch: 'linear-gradient(180deg,#9fe6e0,#c8f2dc 55%,#fff1c9)' },
  { id: 'lilac', label: 'Lilac', swatch: 'linear-gradient(180deg,#e2d8ff,#f6dcf0 60%,#ffe7e0)' },
];

const Soft = () => (
  <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="18" /></filter>
);

export function BackdropArt({ kind }: { kind: Backdrop }) {
  return (
    <div className={`backdrop bd-${kind}`} aria-hidden>
      <svg viewBox="0 0 1280 800" preserveAspectRatio="xMidYMid slice">
        <defs>
          <Soft />
          <linearGradient id="bd-dusk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#40356f" /><stop offset=".3" stopColor="#5b57a3" /><stop offset=".55" stopColor="#a47ec8" /><stop offset=".72" stopColor="#f39ecb" /><stop offset=".86" stopColor="#ffaeb0" /><stop offset="1" stopColor="#ffb79f" /></linearGradient>
          <linearGradient id="bd-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffc6dc" /><stop offset=".45" stopColor="#ffd3c2" /><stop offset=".8" stopColor="#ffbe8a" /><stop offset="1" stopColor="#ffab73" /></linearGradient>
          <linearGradient id="bd-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8fe0d6" /><stop offset="1" stopColor="#4cbfc2" /></linearGradient>
          <linearGradient id="bd-sand" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffe2c4" /><stop offset="1" stopColor="#ffd0a8" /></linearGradient>
          <linearGradient id="bd-sun" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff6c9" /><stop offset="1" stopColor="#ffcf8a" /></linearGradient>
          <linearGradient id="bd-coral" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffe1d2" /><stop offset=".5" stopColor="#ffb39a" /><stop offset="1" stopColor="#ff8a72" /></linearGradient>
          <linearGradient id="bd-lagoon" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8fe1dd" /><stop offset=".55" stopColor="#c9f1dd" /><stop offset="1" stopColor="#fff0c6" /></linearGradient>
          <linearGradient id="bd-lilac" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ddd2ff" /><stop offset=".6" stopColor="#f5dbef" /><stop offset="1" stopColor="#ffe6dd" /></linearGradient>
          <clipPath id="bd-sunclip"><circle cx="600" cy="520" r="170" /></clipPath>
        </defs>
        {kind === 'dusk' && <>
          <rect width="1280" height="800" fill="url(#bd-dusk)" />
          <ellipse cx="640" cy="760" rx="520" ry="200" fill="#ffd2b0" opacity=".55" filter="url(#soft)" />
          <g filter="url(#soft)" opacity=".75">
            <ellipse cx="300" cy="230" rx="260" ry="16" fill="#e98bc2" transform="rotate(-4 300 230)" />
            <ellipse cx="980" cy="300" rx="300" ry="14" fill="#d98ad2" transform="rotate(3 980 300)" />
            <ellipse cx="560" cy="120" rx="240" ry="10" fill="#8e6fc6" transform="rotate(-6 560 120)" />
            <ellipse cx="200" cy="560" rx="320" ry="18" fill="#ff9ccb" transform="rotate(2 200 560)" />
            <ellipse cx="1080" cy="590" rx="260" ry="14" fill="#ffa6c4" />
          </g>
          <g opacity=".3" fill="#fff" filter="url(#soft)"><ellipse cx="420" cy="380" rx="220" ry="9" /><ellipse cx="900" cy="440" rx="180" ry="8" /></g>
        </>}
        {kind === 'beach' && <>
          <rect width="1280" height="800" fill="url(#bd-sky)" />
          <g fill="#fff" opacity=".45"><ellipse cx="240" cy="190" rx="150" ry="22" /><ellipse cx="310" cy="172" rx="80" ry="18" /><ellipse cx="900" cy="250" rx="180" ry="20" /></g>
          <g clipPath="url(#bd-sunclip)"><rect x="420" y="340" width="360" height="360" fill="url(#bd-sun)" /><g fill="#ffbe8a"><rect x="420" y="550" width="360" height="9" /><rect x="420" y="572" width="360" height="11" /><rect x="420" y="596" width="360" height="13" /></g></g>
          <g fill="#d7a9df" opacity=".75"><rect x="0" y="520" width="1280" height="40" /><rect x="40" y="470" width="38" height="90" /><rect x="84" y="440" width="26" height="120" /><rect x="800" y="430" width="34" height="130" /><rect x="840" y="400" width="22" height="160" /><rect x="868" y="458" width="48" height="102" /><rect x="924" y="420" width="30" height="140" /><rect x="960" y="470" width="56" height="90" /><rect x="1060" y="490" width="70" height="70" /><rect x="1180" y="430" width="40" height="130" /></g>
          <rect y="556" width="1280" height="140" fill="url(#bd-sea)" />
          <g stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".6"><line x1="510" y1="582" x2="690" y2="582" /><line x1="540" y1="606" x2="660" y2="606" /><line x1="120" y1="600" x2="200" y2="600" /><line x1="980" y1="616" x2="1080" y2="616" /></g>
          <path d="M0 690 Q 400 660 780 690 T 1280 680 V800 H0Z" fill="url(#bd-sand)" />
          <g fill="#9b4f86"><path d="M168 800 C 176 700, 190 600, 222 512 L 232 516 C 204 600, 192 700, 186 800Z" /><path d="M226 512 C 180 486, 130 492, 92 520 C 140 500, 180 504, 222 522Z" /><path d="M226 512 C 250 470, 300 456, 346 470 C 300 470, 262 486, 232 520Z" /><path d="M226 512 C 196 470, 196 430, 214 400 C 210 438, 218 474, 234 512Z" /><path d="M226 512 C 270 500, 316 514, 338 552 C 304 526, 266 520, 228 522Z" /><path d="M1112 800 C 1104 712, 1090 640, 1060 568 L 1050 572 C 1076 644, 1088 714, 1094 800Z" /><path d="M1056 568 C 1096 540, 1146 540, 1184 566 C 1140 552, 1098 556, 1060 578Z" /><path d="M1056 568 C 1030 530, 984 518, 944 532 C 986 530, 1024 546, 1052 578Z" /><path d="M1056 568 C 1080 532, 1078 496, 1060 470 C 1066 504, 1060 536, 1048 568Z" /></g>
        </>}
        {kind === 'coral' && <>
          <rect width="1280" height="800" fill="url(#bd-coral)" />
          <circle cx="880" cy="560" r="210" fill="#fff1c4" opacity=".9" />
          <circle cx="880" cy="560" r="300" fill="#ffe0a8" opacity=".45" filter="url(#soft)" />
          <path d="M0 640 C 220 590 380 610 560 640 S 980 600 1280 630 V800 H0Z" fill="#f2736b" opacity=".55" />
          <path d="M0 700 C 260 660 520 690 760 710 S 1100 680 1280 700 V800 H0Z" fill="#e05f6a" opacity=".55" />
          <g filter="url(#soft)" opacity=".6" fill="#fff"><ellipse cx="260" cy="210" rx="220" ry="18" /><ellipse cx="620" cy="330" rx="200" ry="12" /></g>
        </>}
        {kind === 'lagoon' && <>
          <rect width="1280" height="800" fill="url(#bd-lagoon)" />
          <circle cx="360" cy="600" r="160" fill="#fff6d2" opacity=".95" />
          <g filter="url(#soft)" opacity=".7"><ellipse cx="900" cy="200" rx="280" ry="20" fill="#fff" /><ellipse cx="360" cy="600" rx="300" ry="120" fill="#fff0b8" /><ellipse cx="1100" cy="620" rx="260" ry="90" fill="#7ad6cf" /></g>
          <path d="M0 680 C 300 650 600 690 900 670 S 1180 650 1280 660 V800 H0Z" fill="#5cc7bf" opacity=".5" />
        </>}
        {kind === 'lilac' && <>
          <rect width="1280" height="800" fill="url(#bd-lilac)" />
          <g filter="url(#soft)" opacity=".8"><circle cx="240" cy="220" r="150" fill="#c7b4ff" /><circle cx="1060" cy="180" r="120" fill="#ffc4e4" /><circle cx="900" cy="620" r="200" fill="#ffd6c4" /><circle cx="360" cy="660" r="160" fill="#e3c8ff" /></g>
        </>}
      </svg>
    </div>
  );
}

/** The StashMe mark: a rounded s with three speed lines running into its top curve, white on money green. */
export function StashMark({ size = 24 }: { size?: number }) {
  return (
    <svg className="stash-mark" width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <defs><linearGradient id="sm-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4fd896" /><stop offset="1" stopColor="#139a5c" /></linearGradient></defs>
      <rect width="100" height="100" rx="23" fill="url(#sm-bg)" />
      <g transform="translate(2.9 -3.2) translate(50 50) skewX(-9) translate(-50 -50)" fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
        <path d="M71 40 C 65 30, 42 29, 39 41 C 36 53, 71 50, 70 63 C 69 77, 41 78, 33 67" strokeWidth="13.5" />
        <path d="M24 35.5 H 42 M16 43.5 H 39 M22 51.5 H 41" strokeWidth="6" />
      </g>
    </svg>
  );
}

// ---------- Pieces ----------

const R = 34, C = 2 * Math.PI * R;

function Badge({ icon, info, color, style, size = 'l' }: { icon: AcctIcon; info: ReadoutInfo; color: string; style: AcctStyle; size?: 'l' | 's' }) {
  if (style === 'tile') {
    return <div className={`htile ${size}`} style={{ ['--k' as string]: color }}><Glyph name={icon} className="hglyph" /></div>;
  }
  // The ring only shows where it measures something, with the percent and what it means inside.
  if (!info.word) return <div className={`hbadge ${size} none`} aria-hidden />;
  const s = Math.max(0, Math.min(1, info.share));
  const tick = info.tick;
  const ta = tick === undefined ? 0 : tick * 2 * Math.PI - Math.PI / 2;
  return (
    <div className={`hbadge ${size} ${info.tone ?? ''}`} title={tick === undefined ? `${Math.round(s * 100)}% ${info.word}` : `${Math.round(s * 100)}% of the money left, ${Math.round(tick * 100)}% of the time left`}>
      <svg viewBox="0 0 80 80" aria-hidden>
        <circle cx="40" cy="40" r={R} className="track" />
        <circle cx="40" cy="40" r={R} className="fill" strokeDasharray={`${Math.max(0.001, s * C)} ${C}`} transform="rotate(-90 40 40)" />
        {tick !== undefined && <line className="tick" x1={40 + (R - 7) * Math.cos(ta)} y1={40 + (R - 7) * Math.sin(ta)} x2={40 + (R + 7) * Math.cos(ta)} y2={40 + (R + 7) * Math.sin(ta)} />}
      </svg>
      <div className="hpct"><b>{Math.round(s * 100)}%</b><small>{info.word}</small></div>
    </div>
  );
}

/** word says what the ring measures; no word means the ring has nothing to show. tick marks where the time has got to, for pace. */
interface ReadoutInfo { share: number; sub: string; word?: string; tick?: number; tone?: 'good' | 'warn' }

function readout(data: BudgetData, day: Day, l: LiveAccount): ReadoutInfo {
  const c = l.cents;
  if (c === null) return { share: 0, sub: 'not linked yet' };
  const ring = ringKindFor(data, l.account, l.meta.kind);
  const b = l.meta.kind === 'bills' || ring === 'spare' ? billsLeft(data, day) : null;
  const mine = b && b.accounts.some((x) => x.account.id === l.account.id) ? b : null;
  const spareSub = mine && mine.dueCents > 0 ? (c - mine.dueCents >= 0 ? `${fmt(c - mine.dueCents)} spare after bills` : `${fmt(mine.dueCents - c)} short for bills`) : mine ? 'bills all paid' : '';
  const t = tierLook(data, day);
  const counted = t?.accounts.some((a) => a.id === l.account.id);
  const tierSub = counted && t?.next ? `${fmt(t.next.cents - t.cents)} to ${t.next.name}` : '';
  const start = l.refill?.startCents ?? null;
  const leftSub = start && start > 0 ? `left of ${fmt(start)}${l.refill?.last ? ` since ${shortDay(l.refill.last)}` : ''}` : '';
  // The words under the number follow the account's kind; the ring follows your pick.
  const sub = l.meta.kind === 'bills' ? spareSub : l.meta.kind === 'savings' ? tierSub : l.meta.kind === 'spending' ? leftSub || `until about ${shortDay(l.refill?.next ?? day)}` : '';
  if (ring === 'pace') {
    const p = paceLook(data, day, l);
    if (!p) return { share: 1, sub };
    const paceSub = p.onPace ? 'on pace' : `${fmt(p.aheadCents)} over pace`;
    return { share: p.moneyShare, word: p.onPace ? 'on pace' : 'fast', tick: p.timeShare, tone: p.onPace ? 'good' : 'warn', sub: [l.meta.kind === 'spending' ? `left of ${fmt(p.startCents)}` : sub, paceSub].filter(Boolean).join(' · ') };
  }
  if (ring === 'tier') {
    if (!t) return { share: 1, sub };
    return { share: t.next ? t.share : 1, word: t.next ? 'to tier' : 'top tier', sub: tierSub || sub };
  }
  if (ring === 'spare') {
    if (mine && mine.dueCents > 0) return { share: c > 0 ? Math.max(0, c - mine.dueCents) / c : 0, word: 'spare', sub: spareSub };
    return { share: 1, word: mine ? 'paid' : undefined, sub: sub || spareSub };
  }
  if (ring === 'left') {
    if (start && start > 0) return { share: c / start, word: 'left', sub: leftSub };
    return { share: 1, sub };
  }
  return { share: 1, sub };
}

function Readout({ data, day, l, slot, small }: { data: BudgetData; day: Day; l: LiveAccount; slot: FourSlot | null; small?: boolean }) {
  const info = readout(data, day, l);
  const color = slot ? SLOT_COLOR[slot] : l.meta.color;
  const neg = (l.cents ?? 0) < 0;
  const style: AcctStyle = data.settings.acctStyle ?? 'ring';
  return (
    <div className={`hrow ${small ? 'small' : ''} ${style === 'dot' ? 'nobadge' : ''}`}>
      <div className="htxt">
        <div className={`hnum ${neg ? 'neg' : ''}`} key={l.cents ?? 'x'}>{l.cents === null ? '—' : fmt(l.cents)}</div>
        <div className="hlbl">{style === 'dot' && <i className="hdot" style={{ ['--k' as string]: color }} />}<b>{nick(data, l.account)}</b>{info.sub && <em> · {info.sub}</em>}</div>
      </div>
      {style !== 'dot' && <Badge icon={iconFor(data, l.account, slot)} info={info} color={color} style={style} size={small ? 's' : 'l'} />}
    </div>
  );
}

function TiersHero({ data, day }: { data: BudgetData; day: Day }) {
  const { settings } = useClack();
  const t = tierLook(data, day);
  if (!t) {
    return (
      <section className="glass tiers-hero empty">
        <div className="kick">Stash tiers</div>
        <p>Mark an account as Savings, or pick the accounts to measure, and your tiers show up here.</p>
        <button className="btn sm" onClick={() => settings('tiers')}>Set up tiers</button>
      </section>
    );
  }
  const now = t.reached >= 0 ? t.list[t.reached] : null;
  const names = t.accounts.map((a) => nick(data, a));
  const src = names.length <= 2 ? names.join(' + ') : `${names.length} accounts`;
  const lastIdx = t.list.length - 1;
  // Where the fill on the ladder ends: whole steps reached, plus the share of the way to the next.
  const fill = lastIdx > 0 ? Math.min(1, (Math.max(0, t.reached) + (t.reached >= 0 ? t.share : 0)) / lastIdx) : 1;
  const style: TierStyle = data.settings.tierStyle ?? 'plain';
  return (
    <section className={`glass tiers-hero tier-${style}`}>
      <div className="th-top">
        <span className="kick">Stash tiers</span>
        <span className="spacer" />
        <button className="link" onClick={() => settings('tiers')}>Change</button>
      </div>
      <div className="th-main">
        <div className="th-now">
          <div className="th-cap">{now ? 'You made it to' : 'Next up'}</div>
          <div className="th-name" key={now?.name ?? 'none'}>{now ? now.name : t.list[0].name}</div>
        </div>
        <div className="th-total" title={`Counting ${src}`}><div className="th-cap">Saved</div><div className="th-sum">{fmt(t.cents)}</div><div className="th-src">in {src}</div></div>
      </div>
      {style === 'plain' && <PlainLadder t={t} fill={fill} />}
      {style === 'meter' && <VaultMeter t={t} />}
      {style === 'board' && <LootBoard t={t} />}
    </section>
  );
}

type Tiers = NonNullable<ReturnType<typeof tierLook>>;
const tierState = (t: Tiers, k: number) => (k <= t.reached ? 'got' : k === t.reached + 1 ? 'next' : 'lock');
const toGo = (t: Tiers) => (t.next ? <><b>{fmt(t.next.cents - t.cents)}</b> to {t.next.name}</> : null);
/** Short money for tight spots: $950, $5K, $12.5K, $1.2M. */
const shortMoney = (c: number) => { const d = c / 100; if (d >= 1e6) return `$${+(d / 1e6).toFixed(1)}M`; if (d >= 1e3) return `$${+(d / 1e3).toFixed(1)}K`; return `$${Math.round(d)}`; };

/** The first look: a thin bar to the next tier, and a row of check circles. */
function PlainLadder({ t, fill }: { t: Tiers; fill: number }) {
  return (
    <>
      {t.next ? (
        <div className="th-progress">
          <div className="th-bar"><i style={{ width: `${Math.round(t.share * 100)}%` }} /></div>
          <div className="th-to">{toGo(t)}</div>
        </div>
      ) : <div className="th-to top">Top of the ladder. Every tier is yours.</div>}
      <ol className="ladder" style={{ ['--fill' as string]: fill, ['--n' as string]: t.list.length }}>
        {t.list.map((x, k) => (
          <li key={`${x.name}-${k}`} className={tierState(t, k)} title={`${x.name}: ${fmt(x.cents)}`}>
            <span className="rung">{k <= t.reached ? '✓' : k + 1}</span>
            <span className="rn">{x.name}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

/** A chunky slanted meter, one striped segment a tier, with a marker where you are. */
function VaultMeter({ t }: { t: Tiers }) {
  const n = t.list.length;
  const at = t.next ? t.reached + 1 : n - 1;
  // The marker sits at the glowing edge of the segment you're filling.
  const pos = ((at + (t.next ? t.share : 1)) / n) * 100;
  return (
    <div className="vm" style={{ ['--n' as string]: n }}>
      <div className="vm-pin" style={{ left: `clamp(70px, ${pos}%, calc(100% - 70px))` }}>{t.next ? toGo(t) : <b>Every tier is yours</b>}</div>
      <div className="vm-segs">
        {t.list.map((x, k) => (
          <div key={`${x.name}-${k}`} className={`vm-seg ${tierState(t, k)}`} title={`${x.name}: ${fmt(x.cents)}`}>
            {k === t.reached + 1 && <span className="vm-fill" style={{ width: `${Math.round(t.share * 100)}%` }} />}
          </div>
        ))}
      </div>
      <div className="vm-labs">
        {t.list.map((x, k) => (
          <div key={`${x.name}-${k}`} className={`vm-lab ${tierState(t, k)}`}><span>{k <= t.reached ? '✓ ' : ''}{x.name}</span><small>{shortMoney(x.cents)}</small></div>
        ))}
      </div>
    </div>
  );
}

const LOOT: AcctIcon[] = ['coins', 'cash', 'bag', 'vault', 'gem'];
const lootIcon = (k: number, n: number): AcctIcon => (k === n - 1 ? 'gem' : LOOT[Math.min(k, LOOT.length - 2)]);

/** A board of loot tiles: cleared, the one you're on with its percent, and the locked ones. */
function LootBoard({ t }: { t: Tiers }) {
  const n = t.list.length;
  return (
    <>
      <div className="lb" style={{ ['--n' as string]: n }}>
        {t.list.map((x, k) => {
          const st = tierState(t, k);
          return (
            <div key={`${x.name}-${k}`} className={`lb-tile ${st}`} title={`${x.name}: ${fmt(x.cents)}`}>
              {st === 'got' && <span className="lb-stamp" aria-label="Cleared">✓</span>}
              {st === 'next' && <span className="lb-go">{Math.round(t.share * 100)}%</span>}
              {st === 'lock' && <svg className="lb-lock" viewBox="0 0 24 24" aria-hidden><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>}
              <div className="lb-ic" style={st === 'next' ? { ['--p' as string]: `${Math.round(t.share * 100)}%` } : undefined}><span><Glyph name={lootIcon(k, n)} /></span></div>
              <div className="lb-n">{x.name}</div>
              <div className="lb-a">{shortMoney(x.cents)}</div>
            </div>
          );
        })}
      </div>
      <div className="th-to">{t.next ? <>{toGo(t)}</> : 'Top of the board. Every tier is yours.'}</div>
    </>
  );
}

function Objective({ data, day }: { data: BudgetData; day: Day }) {
  const openAt = useOpenAt();
  const r = todaysRoom(data, day);
  const math = r ? roomMath(data, r) : '';
  return (
    <section className="glass objective">
      <div className="kick-row"><div className="kick">Today</div><button className="link" onClick={() => openAt('game', 'set-room')}>Change</button></div>
      {r && r.counted.length ? (
        <>
          <div className="obj-big" title={math}>Keep today under <b>{fmtExact(r.perDayCents)}</b></div>
          <p className="obj-math">{math.replace(/ is \$[\d,.]+ a day\.$/, `, until ${shortDay(r.next)}.`)}</p>
        </>
      ) : <p>Pick the accounts you spend from and today's limit shows up here.</p>}
    </section>
  );
}

// ---------- Optional widgets: next payday, upcoming bills, next score ----------

/** Opens settings on a tab, then scrolls to the part named by id once the sheet is up. */
function useOpenAt() {
  const { settings } = useClack();
  return (tab: 'game' | 'bills' | 'banks', id?: string) => {
    settings(tab);
    if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 380);
  };
}

function SetUp({ line, label, tab, at }: { line: string; label: string; tab: 'game' | 'bills'; at?: string }) {
  const openAt = useOpenAt();
  return <div className="w-setup"><p>{line}</p><button className="btn sm" onClick={() => openAt(tab, at)}>{label}</button></div>;
}

function PayCount({ data, day }: { data: BudgetData; day: Day }) {
  const s = data.settings.pay;
  const p = payLook(s, day);
  if (!s || !p) return <section className="glass paycount"><div className="kick">Next payday</div><SetUp line="Tell StashMe when you get paid and it counts down here." label="Set your paydays" tab="game" at="set-pay" /></section>;
  const span = Math.min(62, Math.max(1, daysBetween(p.prev, p.next)));
  const due = new Set(billsBetween(data, p.prev, p.next).map((b) => b.due));
  const dots = Array.from({ length: span }, (_, i) => {
    const d = addDays(p.prev, i);
    return <i key={d} className={`${d < day ? 'gone' : d === day ? 'now' : ''} ${due.has(d) ? 'bill' : ''}`} title={shortDay(d)} />;
  });
  return (
    <section className="glass paycount" title={payText(s)}>
      <div className="kick">Next payday</div>
      {p.days === 0
        ? <div className="pc-big">Today<small>payday</small></div>
        : <div className="pc-big">{p.days}<small>{p.days === 1 ? 'day' : 'days'}, {shortDay(p.next)}</small></div>}
      <div className="pc-dots" style={{ ['--n' as string]: Math.min(span, 16) }}>{dots}</div>
      <p className="pc-sub">{payText(s)}</p>
      <div className="pc-legend"><span className="gone">Gone by</span><span className="now">Today</span>{due.size > 0 && <span className="bill">Bill due</span>}</div>
    </section>
  );
}

function UpcomingBills({ data, day }: { data: BudgetData; day: Day }) {
  const active = data.bills.some((b) => b.active);
  const list = active ? billsBetween(data, day, addDays(day, 35)).slice(0, 5) : [];
  return (
    <section className="glass bills-card">
      <div className="kick">Upcoming bills</div>
      {!active ? <SetUp line="Add your bills and the next few show here, with the account each comes from." label="Add bills" tab="bills" />
        : !list.length ? <p className="w-quiet">Nothing due in the next five weeks.</p>
        : (
          <ul className="ub-list">
            {list.map((b) => {
              const a = data.accounts.find((x) => x.id === b.bill.accountId);
              const n = daysBetween(day, b.due);
              return (
                <li key={`${b.bill.id}:${b.due}`}>
                  <span className="ub-when"><b className={n <= 1 ? 'word' : ''}>{n === 0 ? 'Today' : n === 1 ? 'Tmrw' : shortDay(b.due).replace(/^\w+ /, '')}</b><small>{n === 0 || n === 1 ? shortDay(b.due) : shortDay(b.due).split(' ')[0]}</small></span>
                  <span className="ub-name">{b.bill.name}{a && <small>from {nick(data, a)}</small>}</span>
                  <b className="ub-amt">{b.bill.isEstimate ? '~' : ''}{fmt(b.bill.amountCents)}</b>
                </li>
              );
            })}
          </ul>
        )}
    </section>
  );
}

function NextScore({ data, day }: { data: BudgetData; day: Day }) {
  const sc = scoreLook(data, day);
  if (!sc) return <section className="glass score-card"><div className="kick">Next score</div><SetUp line="Pick one thing you're saving for, like a trip, and watch it fill up." label="Pick your score" tab="game" at="set-score" /></section>;
  return (
    <section className={`glass score-card ${sc.done ? 'done' : ''}`}>
      <div className="kick">Next score</div>
      <div className="sc-name">{sc.name}</div>
      <div className="sc-nums"><b>{fmt(sc.cents)}</b><span>of {fmt(sc.targetCents)}</span></div>
      <div className="sc-bar"><i style={{ width: `${Math.round(sc.share * 100)}%` }} /></div>
      <p className="sc-left">{sc.done ? `Fully funded in ${nick(data, sc.account)}. Go get it.` : `${fmt(sc.leftCents)} to go, from ${nick(data, sc.account)}.`}</p>
    </section>
  );
}

// ---------- Heat stars ----------

const STAR = 'M12 2.4l2.85 6.05 6.65.75-4.95 4.5 1.4 6.55L12 16.95 6.05 20.25l1.4-6.55L2.5 9.2l6.65-.75z';

/** A few words to sit beside the stars, so five empty ones don't read as a broken tile. */
const heatShort = (n: number) => (n === 0 ? 'No heat' : `Heat ${n} of 5`);

/** Still by default; give it play to run the light-up once (it replays whenever play changes). */
export function Stars({ n, title, play }: { n: number; title?: string; play?: number }) {
  return (
    <div key={play ?? 'still'} className={`stars s${n}${play ? ' play' : ''}`} title={title} aria-label={`Heat ${n} of 5`}>
      {/* Like a wanted level, stars light from the right, so the leftmost one is the last to go. */}
      {[0, 1, 2, 3, 4].map((k) => (
        <svg key={k} viewBox="0 0 24 24" className={k >= 5 - n ? 'lit' : ''} aria-hidden><path d={STAR} /></svg>
      ))}
    </div>
  );
}

// ---------- Missions ----------

const STATE_LABEL: Record<MissionLook['state'], string> = { on: 'On', busted: 'Busted', done: 'Done', passed: 'Passed', missed: 'Missed' };

function Missions({ data, day }: { data: BudgetData; day: Day }) {
  const { settings } = useClack();
  const looks = (data.settings.missions ?? []).filter((m) => m.on).map((m) => missionLook(data, m, day));
  if (!looks.length) return <div className="faint small">No missions on. <button className="link" onClick={() => settings('game')}>Pick one</button></div>;
  return (
    <div className="missions">
      {looks.map((l) => (
        <div className={`mission ${l.state}`} key={l.mission.id}>
          <div className="row"><span className="mt">{l.title}</span><span className="spacer" /><span className={`mpill ${l.state}`}>{STATE_LABEL[l.state]}</span></div>
          <div className="mbar"><i style={{ width: `${Math.round(l.share * 100)}%` }} /></div>
          <div className="ml">{l.line}</div>
        </div>
      ))}
    </div>
  );
}

// ---------- The screen ----------

export const hudOf = (data: BudgetData): HudToggles => ({ ...DEFAULT_SETTINGS.hud, ...(data.settings.hud ?? {}) });

/** Below this window size the extras fold into one strip so the balances stay big. */
export const COMPACT = { w: 980, h: 640 };

function useWindowSize() {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}

function Readouts({ data, day, heatOn, cols = 1, half = false }: { data: BudgetData; day: Day; heatOn: boolean; cols?: number; half?: boolean }) {
  const { lastSync, refreshed } = useClack();
  const four = fourAccounts(data);
  const order: FourSlot[] = ['savings', 'main', 'living', 'fun'];
  const fourIds = new Set(FOUR_SLOTS.map((k) => four[k]?.id).filter(Boolean) as string[]);
  const others = liveAccounts(data, day).filter((l) => !fourIds.has(l.account.id));
  const main = order.filter((k) => four[k]);
  const heat = heatOn ? heatLevel(data, day) : null;
  // Each big row takes one share of the height, each small one about two thirds, the stars half.
  const rows = Math.ceil(main.length / cols) + Math.ceil(others.length / cols) * 0.62 + (heat ? 0.5 : 0) + (lastSync ? 0.25 : 0);
  return (
    <div className={`heist-right ${cols > 1 ? 'cols' : ''} ${half ? 'half' : ''}`} style={{ ['--rows' as string]: half ? rows : Math.max(rows, cols > 1 ? 2 : 3) }}>
      {heat && <div className="hheat"><Stars n={heat.stars} title={heatLine(heat)} play={refreshed} />{half && <span className="hheat-line">{heatShort(heat.stars)}</span>}</div>}
      {main.map((slot) => <Readout key={slot} data={data} day={day} l={liveAccount(data, four[slot]!, day)} slot={slot} />)}
      {others.map((l) => <Readout key={l.account.id} data={data} day={day} l={l} slot={null} small />)}
      {lastSync && <div className="hsync">Updated {ago(lastSync)}</div>}
    </div>
  );
}

function Strip({ data, day, hud }: { data: BudgetData; day: Day; hud: HudToggles }) {
  const { refreshed } = useClack();
  const [open, setOpen] = useState<'afford' | 'missions' | 'tiers' | 'bills' | 'score' | null>(null);
  const pay = hud.paycount ? payLook(data.settings.pay, day) : null;
  const bills = hud.bills && data.bills.some((b) => b.active) ? billsBetween(data, day, addDays(day, 35)) : null;
  const score = hud.score ? scoreLook(data, day) : null;
  const r = todaysRoom(data, day);
  const t = hud.tiers ? tierLook(data, day) : null;
  const heat = hud.heat ? heatLevel(data, day) : null;
  const looks = hud.missions ? (data.settings.missions ?? []).filter((m) => m.on).map((m) => missionLook(data, m, day)) : [];
  const live = looks.filter((l) => l.state === 'on' || l.state === 'done' || l.state === 'passed').length;
  const toggle = (k: typeof open) => setOpen(open === k ? null : k);
  return (
    <div className="heist-strip-wrap">
      <div className="glass heist-strip">
        {r && r.counted.length > 0 && <div className="schip" title={roomMath(data, r)}><span className="sk">Today</span><b className="n">{fmtExact(r.perDayCents)}</b></div>}
        {t && <button className={`schip ${open === 'tiers' ? 'on' : ''}`} onClick={() => toggle('tiers')}><span className="sk">Tier</span><b>{t.reached >= 0 ? t.list[t.reached].name : 'None yet'}</b>{t.next && <span className="sbar"><i style={{ width: `${Math.round(t.share * 100)}%` }} /></span>}</button>}
        {pay && <div className="schip" title={payText(data.settings.pay!)}><span className="sk">Payday</span><b className="n">{pay.days === 0 ? 'Today' : `${pay.days}d`}</b></div>}
        {bills && <button className={`schip ${open === 'bills' ? 'on' : ''}`} onClick={() => toggle('bills')}><span className="sk">Next bill</span><b>{bills.length ? shortDay(bills[0].due) : 'None soon'}</b></button>}
        {score && <button className={`schip ${open === 'score' ? 'on' : ''}`} onClick={() => toggle('score')}><span className="sk">{score.name}</span><b className="n">{Math.round(score.share * 100)}%</b><span className="sbar"><i style={{ width: `${Math.round(score.share * 100)}%` }} /></span></button>}
        {heat && <div className="schip" title={heatLine(heat)}><span className="sk">Heat</span><Stars n={heat.stars} title={heatLine(heat)} play={refreshed} /></div>}
        {looks.length > 0 && <button className={`schip ${open === 'missions' ? 'on' : ''}`} onClick={() => toggle('missions')}><span className="sk">Missions</span><b>{live} of {looks.length}</b></button>}
        <button className={`schip ${open === 'afford' ? 'on' : ''}`} onClick={() => toggle('afford')}><span className="sk">Can I</span><b>afford it?</b></button>
      </div>
      {open && (
        <div className="glass strip-pop">
          {open === 'afford' && <Afford data={data} size="m" />}
          {open === 'missions' && <Missions data={data} day={day} />}
          {open === 'tiers' && <TiersHero data={data} day={day} />}
          {open === 'bills' && <UpcomingBills data={data} day={day} />}
          {open === 'score' && <NextScore data={data} day={day} />}
        </div>
      )}
    </div>
  );
}

export function HeistView({ data, day }: { data: BudgetData; day: Day }) {
  const hud = hudOf(data);
  const { w, h } = useWindowSize();
  useEffect(() => {
    const run = () => measureDigits(document.querySelector<HTMLElement>('.hnum'));
    run(); document.fonts.ready.then(run);
    document.fonts.addEventListener('loadingdone', run);
    return () => document.fonts.removeEventListener('loadingdone', run);
  }, []);
  // Narrow but tall, like half a Mac screen side by side with another app: one scrolling column.
  const half = w < COMPACT.w && h >= COMPACT.h;
  const compact = !half && (w < COMPACT.w || h < COMPACT.h);
  const hasWishes = hud.cooldown && (data.settings.wishes ?? []).length > 0;
  if (half) {
    return (
      <div className="heist-body half">
        <SyncAlert />
        <Readouts data={data} day={day} heatOn={hud.heat} cols={w >= 660 ? 2 : 1} half />
        {hud.tiers && <TiersHero data={data} day={day} />}
        <div className="half-cards">
          <Objective data={data} day={day} />
          {hud.paycount && <PayCount data={data} day={day} />}
          {hud.score && <NextScore data={data} day={day} />}
          {hud.bills && <UpcomingBills data={data} day={day} />}
          <section className="glass afford-card">
            <div className="kick">Can I afford it?</div>
            <Afford data={data} size="m" />
            {hasWishes && <div className="cool-in"><div className="kick sub">Cooling down</div><Wishes data={data} size="m" /></div>}
          </section>
          {hud.missions && <section className="glass missions-card"><div className="kick">Missions this week</div><Missions data={data} day={day} /></section>}
        </div>
      </div>
    );
  }
  if (compact) {
    return (
      <div className="heist-body compact">
        <SyncAlert />
        <Strip data={data} day={day} hud={hud} />
        <Readouts data={data} day={day} heatOn={false} cols={w >= 760 ? 2 : 1} />
      </div>
    );
  }
  // The small cards fill the left two columns in pairs; Can I afford it takes the right column at full height.
  const small: ReactNode[] = [<Objective key="obj" data={data} day={day} />];
  if (hud.paycount) small.push(<PayCount key="pay" data={data} day={day} />);
  if (hud.score) small.push(<NextScore key="score" data={data} day={day} />);
  if (hud.bills) small.push(<UpcomingBills key="bills" data={data} day={day} />);
  if (hud.missions) small.push(<section key="missions" className="glass missions-card"><div className="kick">Missions this week</div><Missions data={data} day={day} /></section>);
  const n = small.length;
  // One or two small cards stack in one column beside Can I afford it. Three or four pair up in two rows beside it.
  // Five fill a three by two grid with Can I afford it in the last spot.
  const pairs = n >= 3;
  const rows = pairs ? 2 : n;
  const placed = small.map((c, i) => {
    const wide = !pairs ? true : n === 3 && i === 0;
    return <div key={i} className="cell" style={{ gridColumn: wide ? '1 / span 2' : undefined }}>{c}</div>;
  });
  const afford = (
    <section key="afford" className="glass afford-card" style={n >= 5 ? undefined : { gridColumn: 3, gridRow: `1 / span ${rows}` }}>
      <div className="kick">Can I afford it?</div>
      <Afford data={data} size={n >= 5 ? 'm' : 'l'} />
      {hasWishes && <div className="cool-in"><div className="kick sub">Cooling down</div><Wishes data={data} size="m" /></div>}
    </section>
  );
  return (
    <div className={`heist-body ${hud.tiers ? 'with-tiers' : ''} ${pairs ? 'busy' : ''}`}>
      <div className="heist-left">
        <SyncAlert />
        {hud.tiers && <TiersHero data={data} day={day} />}
        <div className={`heist-grid ${pairs ? 'pairs' : ''}`} style={{ ['--rows' as string]: rows }}>{placed}{afford}</div>
      </div>
      <Readouts data={data} day={day} heatOn={hud.heat} />
    </div>
  );
}

// ---------- When the bank refresh stops ----------

/** Shows only while the latest bank refresh failed: what happened, and what to do about it. */
function SyncAlert() {
  const { health, syncNow, syncing } = useClack();
  const openAt = useOpenAt();
  const e = health.error;
  if (!e) return null;
  return (
    <section className="glass sync-alert" role="alert">
      <div className="sa-head"><i className="sa-light bad" aria-hidden /><b>{e.signIn ? 'Your bank needs you to sign in again' : 'Bank refresh stopped'}</b></div>
      <p>{e.signIn
        ? `Balances stopped updating ${ago(e.at)}. Open Bank links in Settings, unlink this bank and link it again, and the balances pick up from there.`
        : `The last try ${ago(e.at)} didn't work, so the balances are from ${health.lastOk ? ago(health.lastOk) : 'before that'}. StashMe keeps trying on its own.`}</p>
      {!e.signIn && <p className="sa-why">{e.message}</p>}
      <div className="sa-acts">
        {!e.signIn && <button className="btn sm" disabled={syncing} onClick={syncNow}>{syncing ? 'Trying…' : 'Try again'}</button>}
        <button className={`btn sm ${e.signIn ? 'primary' : ''}`} onClick={() => openAt('banks', 'set-banks')}>Open Bank links</button>
      </div>
    </section>
  );
}

// ---------- Splashes: money in, a mission done, a new tier ----------

export interface SplashInfo { big: string; tag: string; tone: 'money' | 'mission' | 'tier' }

export function Splash({ big, tag, tone, onDone }: SplashInfo & { onDone: () => void }) {
  useEffect(() => { const t = setTimeout(onDone, 4200); return () => clearTimeout(t); }, [onDone]);
  const rays = useMemo(() => Array.from({ length: 18 }, (_, k) => k * 20), []);
  return (
    <div className={`payday ${tone}`} onClick={onDone} role="status">
      <svg className="pd-rays" viewBox="-100 -100 200 200" aria-hidden>{rays.map((a) => <polygon key={a} points="0,0 -6,-100 6,-100" transform={`rotate(${a})`} />)}</svg>
      <div className="pd-card">
        <div className={`pd-num ${big.length > 12 ? 'long' : ''}`}>{big}</div>
        <div className="pd-tag">{tag}</div>
      </div>
    </div>
  );
}

export const moneySplash = (cents: Cents, tag: string): SplashInfo => ({ big: `+${fmt(cents)}`, tag, tone: 'money' });
