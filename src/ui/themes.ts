// The theme catalog. Each theme is a set of CSS tokens under :root.<className> in styles.css.
// To add one: add its id to ThemeId in core/types.ts, an entry here, and its token block in styles.css.
import type { ThemeId } from '../core/types';

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  blurb: string;
  /** Class put on <html>; null for the default look. */
  className: string | null;
  /** Colours for the small preview in Settings: background, card, text, accent, Living, Fun. */
  swatch: { bg: string; card: string; text: string; accent: string; living: string; fun: string };
  /** Shows money as gold coins and adds the goblin. */
  coins?: boolean;
}

export const THEMES: ThemeInfo[] = [
  {
    id: 'quiet', name: 'Quiet native', className: null,
    blurb: 'System fonts, soft surfaces, nothing loud. Looks like it came with your Mac.',
    swatch: { bg: '#fbfbfa', card: '#ffffff', text: '#1d1d1f', accent: '#0a63d1', living: '#0b63ce', fun: '#c2410c' },
  },
  {
    id: 'goblin', name: 'Goblin', className: 'goblin', coins: true,
    blurb: 'Parchment, gold coins for dollars, and a goblin who guards your hoard.',
    swatch: { bg: '#f3ead3', card: '#fffaf0', text: '#2e2414', accent: '#4d7a26', living: '#2f6f8f', fun: '#b0452a' },
  },
];

export const themeById = (id: string): ThemeInfo => THEMES.find((t) => t.id === id) ?? THEMES[0];

/** Puts the theme's class on <html> and takes the others off. */
export function applyTheme(id: string) {
  const el = document.documentElement;
  for (const t of THEMES) if (t.className) el.classList.toggle(t.className, t.id === id);
}
