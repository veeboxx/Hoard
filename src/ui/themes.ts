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
  swatch: { bg: string; card: string; text: string; accent: string; living: string; fun: string; side?: string };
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
  {
    id: 'brutal', name: 'Brutal', className: 'brutal',
    blurb: 'Thick black lines, hard shadows and one loud yellow. Buttons you can feel click.',
    swatch: { bg: '#f7f7f2', card: '#ffffff', text: '#111111', accent: '#e8ff3a', living: '#1f3fff', fun: '#cf370b' },
  },
  {
    id: 'synth', name: 'Synth panel', className: 'synth',
    blurb: 'A grey hardware panel with keycap buttons, a dot-matrix readout and one orange light.',
    swatch: { bg: '#d8d8d4', card: '#e9e9e4', text: '#141414', accent: '#ff5a1f', living: '#55554f', fun: '#ff5a1f', side: '#0b0b0b' },
  },
  {
    id: 'night', name: 'Night path', className: 'night',
    blurb: 'Deep blue, soft round shapes and a mint glow. Easy on the eyes after dark.',
    swatch: { bg: '#18213a', card: '#26335a', text: '#eef0f8', accent: '#9be0cc', living: '#9be0cc', fun: '#bac3fa' },
  },
  {
    id: 'coral', name: 'Coral pocket', className: 'coral',
    blurb: 'Warm paper, a navy sidebar and coral highlights. Buttons are pressed in like letterpress.',
    swatch: { bg: '#f6f3ef', card: '#ffffff', text: '#14233c', accent: '#ff5a48', living: '#2b73b4', fun: '#c98a0f', side: '#14233c' },
  },
  {
    id: 'broadsheet', name: 'Broadsheet', className: 'broadsheet',
    blurb: 'Type is the design: a big serif headline on grid paper, tags and rules like a front page.',
    swatch: { bg: '#ece8de', card: '#fdf8ee', text: '#1a1814', accent: '#1a1814', living: '#24457a', fun: '#a8321c' },
  },
  {
    id: 'observatory', name: 'Observatory', className: 'observatory',
    blurb: 'Black sky, gold rings and a red mark for today. Buttons glow like brass instruments.',
    swatch: { bg: '#0d0c0a', card: '#16140f', text: '#efe6d2', accent: '#e9b33d', living: '#e9b33d', fun: '#e2553c', side: '#0a0908' },
  },
  {
    id: 'observatory-day', name: 'Observatory day', className: 'observatory-day',
    blurb: 'The observatory in daylight: ivory paper, ink and gold, with the same ringed buttons.',
    swatch: { bg: '#f3eee2', card: '#fffcf4', text: '#1f1b14', accent: '#1f1b14', living: '#8f6810', fun: '#b3321e' },
  },
  {
    id: 'almanac', name: 'Almanac', className: 'almanac',
    blurb: 'Cream paper, ink lines and vermilion seals, like an old printed calendar.',
    swatch: { bg: '#f2ece0', card: '#fbf8f1', text: '#2a2521', accent: '#c63e2a', living: '#2e4a7d', fun: '#b8371f' },
  },
  {
    id: 'signboard', name: 'Signboard', className: 'signboard',
    blurb: 'Neon street signs at night: a red sign for a sidebar, yellow tubes for buttons.',
    swatch: { bg: '#0b1124', card: '#16224d', text: '#f4f1e8', accent: '#ffd23f', living: '#7aa5ff', fun: '#ff6b63', side: '#c8261f' },
  },
  {
    id: 'cutout', name: 'Cutout', className: 'cutout',
    blurb: 'A paper collage: taped cards, cardboard buttons that tilt, and highlighter on the headline.',
    swatch: { bg: '#f4f0e6', card: '#fbfaf6', text: '#191919', accent: '#f5c518', living: '#1d63c4', fun: '#f25c54' },
  },
  {
    id: 'jelly', name: 'Jelly', className: 'jelly',
    blurb: 'Squishy pastel buttons that squash when you press them, on a soft rainbow.',
    swatch: { bg: '#f1ecff', card: '#ffffff', text: '#2b2240', accent: '#ffcd1f', living: '#2b78a8', fun: '#ff6a1a' },
  },
];

export const themeById = (id: string): ThemeInfo => THEMES.find((t) => t.id === id) ?? THEMES[0];

/** Puts the theme's class on <html> and takes the others off. */
export function applyTheme(id: string) {
  const el = document.documentElement;
  for (const t of THEMES) if (t.className) el.classList.toggle(t.className, t.id === id);
}
