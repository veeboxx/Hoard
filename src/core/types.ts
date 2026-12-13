import type { Cents } from './money';
import type { Day, Month } from './dates';

export type Role = 'main' | 'living' | 'fun' | 'savings' | 'investing';
export const ROLES: Role[] = ['main', 'living', 'fun', 'savings', 'investing'];

export interface Account {
  id: string;
  name: string;
  role: Role;
  /** Check-in differences within this many cents are "close enough". */
  toleranceCents: Cents;
  plaidAccountId?: string | null;
  plaidItemId?: string | null;
  sort: number;
}

export interface MonthPlan {
  /** The month this plan starts applying. A plan carries forward until a newer one. */
  month: Month;
  incomeCents: Cents;
  livingCents: Cents;
  funCents: Cents;
  savingsCents: Cents;
  /** Cushion kept in main checking for forgotten purchases. */
  bufferCents: Cents;
}

export interface Bill {
  id: string;
  name: string;
  amountCents: Cents;
  /** Exact bills have known amounts; estimates (utilities) are labeled as such. */
  isEstimate: boolean;
  dueDay: number; // 1-31, clamped to month length
  frequency: 'monthly' | 'yearly';
  /** For yearly bills: which month (1-12). */
  dueMonth?: number | null;
  accountId: string;
  active: boolean;
}

export type TxKind = 'expense' | 'income' | 'transfer' | 'adjustment';
export type TxSource = 'manual' | 'plaid' | 'csv' | 'receipt';

export interface Transaction {
  id: string;
  accountId: string;
  date: Day;
  /** Signed: negative is money leaving the account. */
  amountCents: Cents;
  description: string;
  category: string;
  kind: TxKind;
  source: TxSource;
  pending: boolean;
  /** Estimated amounts are allowed and labeled. */
  estimated: boolean;
  billId?: string | null;
  checkinId?: string | null;
  /** For transfers: the other side's transaction id. */
  pairId?: string | null;
  plaidTxnId?: string | null;
  importHash?: string | null;
  note?: string;
  /** Which pot's budget this counts against, when it isn't the account it was paid from. */
  potAccountId?: string | null;
  /** One receipt, several pots or categories. The lines add up to amountCents. */
  splits?: Split[] | null;
  /** A transfer that pays one pot back for an item another pot fronted. */
  settlesId?: string | null;
  /** New bank or CSV charges wait in the "to sort" inbox until confirmed. */
  toSort?: boolean;
  createdAt: string; // ISO timestamp
}

export interface Split {
  category: string;
  /** null means the account the receipt was paid from. */
  potAccountId: string | null;
  /** Signed like the transaction: negative is spending. */
  amountCents: Cents;
  note?: string;
}

export interface Checkin {
  id: string;
  accountId: string;
  date: Day;
  bankCents: Cents;
  expectedCents: Cents;
  diffCents: Cents;
  /** within: inside tolerance. review: bigger than tolerance, flagged but never blocking. */
  status: 'within' | 'review' | 'reviewed';
  /** Made by bank sync rather than typed in. */
  auto?: boolean;
  createdAt: string;
}

export interface Goal {
  id: string;
  name: string;
  targetCents: Cents;
  accountId: string;
  /** Savings already there before you started tracking. */
  startingCents: Cents;
}

/** Something you'd like to buy, parked for a few days before you decide. */
export interface WishItem {
  id: string;
  name: string;
  priceCents: Cents;
  /** Which stash it would come from. */
  pot: 'fun' | 'living' | 'savings';
  addedOn: Day;
  /** The day Hoard checks back with you. */
  checkOn: Day;
  status: 'waiting' | 'bought' | 'skipped';
  decidedOn?: Day | null;
}

/** Extras that can each be switched off in Settings > Features. */
export interface Features {
  wishlist: boolean;
  menuBar: boolean;
  eatingOut: boolean;
  celebrations: boolean;
  /** Purchases logged on the iPhone with a Shortcut, read from a synced folder. */
  phone: boolean;
}

/** The look. Add new theme ids here and in ui/themes.ts. */
export type ThemeId =
  | 'quiet' | 'goblin' | 'brutal' | 'synth' | 'night' | 'coral'
  | 'broadsheet' | 'observatory' | 'observatory-day' | 'almanac' | 'signboard' | 'cutout' | 'jelly';

export interface Settings {
  staleDays: number;
  aiProvider: 'anthropic' | 'openai' | 'none';
  aiModel: string;
  aiBaseUrl: string;
  plaidEnv: 'sandbox' | 'production';
  rollover: boolean;
  /** Minutes between automatic Plaid refreshes while the app is open. 0 turns it off. */
  plaidAutoMinutes: number;
  /** Optional monthly targets for single categories, like Eating out. */
  categoryTargets: Record<string, Cents>;
  /** Animations: 'full' or 'reduced' (also follows the system's Reduce Motion). */
  motion: 'full' | 'reduced';
  /** Look: the calm default, or goblin mode with dice for dollars and a goblin in the sidebar. */
  theme: ThemeId;
  features: Features;
  /** Days a wishlist item waits before Hoard checks back. */
  wishWaitDays: number;
  wishlist: WishItem[];
  /** Weekly limit for the eating out challenge. */
  eatingOutWeeklyCents: Cents;
  /** Which category the challenge watches. */
  eatingOutCategory: string;
  /** The highest milestone (25, 50, 75 or 100) already celebrated for each savings goal. */
  celebrated: Record<string, number>;
  /** The folder the iPhone Shortcut saves purchases to. Empty means the iCloud Drive default. */
  phoneFolder: string;
  /** Clack: what each account does on the dashboard, keyed by account id. */
  accountMeta: Record<string, AccountMeta>;
  /** Clack: things you'd like to buy, waiting a few days. */
  wishes: Wish[];
  /** Clack: where each tile sits on the grid. Empty means the default layout. */
  tiles: TilePlace[];
  /** Clack: the look. */
  look: 'light' | 'jelly';
  /** Clack: bills you marked paid by hand, as billId to the month you marked. */
  billsPaid: Record<string, string>;
  /** Clack: how each tile shows its numbers and which type it uses, keyed by tile id. */
  tileStyle: Record<string, TileStyle>;
  /** Clack: which account fills each place in the four-account system. A missing key means guess; null means none. */
  four: Partial<Record<FourSlot, string | null>>;
  /** Clack: show the four together in one tile instead of four tiles. */
  fourTile: boolean;
  /** Clack: your own short names for accounts, keyed by account id. Blank means the account's name. */
  nicknames: Record<string, string>;
  /** Clack: the badge icon for each account, keyed by account id. */
  acctIcons: Record<string, AcctIcon>;
  /** Clack: the picture behind the dashboard. */
  backdrop: Backdrop;
  /** Clack: how frosted the glass panels are, 0 (clear) to 100 (milky). */
  frost: number;
  /** Clack: how each account shows beside its number: a labeled ring, a tile icon, or just a color dot. */
  acctStyle?: AcctStyle;
  tierStyle?: TierStyle;
  /** Clack: which accounts count toward today's limit (empty means every Spending account), and whether bills due come out first. */
  room?: { accounts: string[]; minusBills: boolean };
  /** Clack: what each account's ring measures, by account id. Missing means the default for its kind. */
  rings?: Record<string, RingKind>;
  /** Clack: when you get paid, for the payday counter and today's limit. */
  pay?: PaySchedule;
  /** Clack: the one thing you're saving for right now, for the Next score widget. */
  score?: ScoreGoal;
  /** Clack: the savings tiers. */
  tiers: TierSettings;
  /** Clack: which game pieces show on the StashMe screen. */
  hud: HudToggles;
  /** Clack: weekly missions. */
  missions: Mission[];
  /** Clack: sound effects, and how loud, 0 to 100. */
  sound: { on: boolean; volume: number };
}

/** Clack account kinds. Spending counts toward Today's room, Bills is checked against bills due, Savings gets growth and months covered. */
export type AccountKind = 'spending' | 'bills' | 'savings' | 'show' | 'hide';
/** monthlyCents is no longer used: in Clack the balance is the budget. Kept so older saved settings still load. */
export interface AccountMeta { kind: AccountKind; color: string; monthlyCents?: Cents }
export interface Wish { id: string; name: string; priceCents: Cents; accountId: string; addedOn: Day; checkOn: Day }
export type FourSlot = 'main' | 'living' | 'fun' | 'savings';
export type TileDisplay = 'number' | 'ring' | 'bar' | 'line';
export type TileFont = 'clean' | 'round' | 'serif' | 'mono';
export interface TileStyle { display?: TileDisplay; font?: TileFont; scale?: 's' | 'm' | 'l' }
export type Backdrop = 'dusk' | 'beach' | 'coral' | 'lagoon' | 'lilac';
export type AcctStyle = 'ring' | 'tile' | 'dot';
export type TierStyle = 'plain' | 'meter' | 'board';
/** pace: money left against time left until payday or month end; tier: progress to the next stash tier; left: share left since money came in; spare: what's left after bills. */
export type RingKind = 'pace' | 'tier' | 'left' | 'spare' | 'none';
export type AcctIcon = 'vault' | 'cash' | 'house' | 'wallet' | 'cocktail' | 'coins' | 'gem' | 'plane' | 'bag' | 'card' | 'stash';
export interface Tier { name: string; cents: Cents }
/** Which preset the tiers come from ('custom' once you rename or change one), and which accounts they add up. An empty list means every savings account. */
export interface TierSettings { set: string; list: Tier[]; accounts: string[] }
export interface HudToggles { tiers: boolean; payday: boolean; heat: boolean; missions: boolean; cooldown: boolean; bills: boolean; paycount: boolean; score: boolean }
/**
 * When you get paid. 'days' lists days of the month (31 means the last day); 'weekly' and 'biweekly' count from anchor, any past payday.
 * weekend says where a payday on a Saturday or Sunday lands: the Friday before, the Monday after, or the day itself.
 */
export interface PaySchedule { kind: 'first' | 'last' | 'days' | 'weekly' | 'biweekly'; days?: number[]; anchor?: Day; weekend?: 'before' | 'after' | 'keep' }
/** Next score: one thing to save for, filled by what sits in one account. */
export interface ScoreGoal { name: string; targetCents: Cents; accountId: string }
/**
 * A weekly mission. 'cap' keeps a category at or under capCents from Monday until the day it ends (0 means none at all);
 * 'save' moves goalCents into savings during the week. endDow is the weekday the mission ends, 1 Monday to 7 Sunday.
 */
export interface Mission { id: string; kind: 'cap' | 'save'; category?: string; capCents?: Cents; goalCents?: Cents; endDow: number; on: boolean }
export interface TilePlace { i: string; x: number; y: number; w: number; h: number }

export const DEFAULT_FEATURES: Features = { wishlist: true, menuBar: true, eatingOut: true, celebrations: true, phone: false };

export const DEFAULT_SETTINGS: Settings = {
  staleDays: 7,
  aiProvider: 'none',
  aiModel: 'claude-sonnet-4-5',
  aiBaseUrl: 'http://localhost:11434/v1',
  plaidEnv: 'sandbox',
  rollover: false,
  plaidAutoMinutes: 30,
  categoryTargets: {},
  motion: 'full',
  theme: 'quiet',
  features: { ...DEFAULT_FEATURES },
  wishWaitDays: 2,
  wishlist: [],
  eatingOutWeeklyCents: 6000,
  eatingOutCategory: 'Eating out',
  celebrated: {},
  phoneFolder: '',
  accountMeta: {},
  wishes: [],
  tiles: [],
  look: 'light',
  billsPaid: {}, tileStyle: {}, four: {}, fourTile: true,
  nicknames: {}, acctIcons: {}, backdrop: 'dusk', frost: 60, tiers: { set: 'ramen', list: [], accounts: [] },
  hud: { tiers: true, payday: true, heat: true, missions: true, cooldown: true, bills: true, paycount: true, score: true },
  missions: [{ id: 'mission-eatout', kind: 'cap', category: 'Eating out', capCents: 6000, endDow: 7, on: true }],
  sound: { on: true, volume: 60 },
};

/** What happened when a month was closed out. One per month; undoing it removes its transfers. */
export interface MonthClose {
  month: Month;
  /** The day the money moved: the month's last day. */
  date: Day;
  /** Main checking above the buffer, moved to savings. */
  mainSweepCents: Cents;
  livingLeftoverCents: Cents;
  funLeftoverCents: Cents;
  livingAction: 'rollover' | 'sweep';
  funAction: 'rollover' | 'sweep';
  /** The transfer transactions this close created, so it can be undone. */
  transferIds: string[];
  closedAt: string;
}

export interface BudgetData {
  accounts: Account[];
  plans: MonthPlan[];
  bills: Bill[];
  transactions: Transaction[];
  checkins: Checkin[];
  goals: Goal[];
  closes: MonthClose[];
  settings: Settings;
}

export const CATEGORIES = [
  'Groceries', 'Eating out', 'Household', 'Clothing', 'Personal care', 'Pets', 'Gas & transit', 'Health',
  'Games', 'Books', 'Hobbies', 'Entertainment', 'Gadgets', 'Gifts',
  'Bills', 'Income', 'Transfer', 'Adjustment', 'Uncategorized',
] as const;
