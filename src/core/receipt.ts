// Receipt import: turn a dictated or typed receipt into pot splits.
// Works on Siri dictation ("Target, groceries 42.18, Zelda 59.99 for fun, tax 8.40, total 110.57")
// and on Markdown notes (a list of "- item $price" lines, with optional tax and total lines).
// When the bank charge is already in Hoard, the receipt splits that charge; otherwise it becomes a
// receipt entry that bank sync links to the charge later, so nothing is counted twice.

import { type Cents, sum, toCents } from './money';
import { type Day, daysBetween, parts } from './dates';
import { CATEGORIES, type BudgetData, type Role, type Split, type Transaction } from './types';

export const FUN_CATEGORIES = ['Games', 'Books', 'Hobbies', 'Entertainment', 'Gadgets', 'Gifts'];
export const LIVING_CATEGORIES = ['Groceries', 'Eating out', 'Household', 'Clothing', 'Personal care', 'Pets', 'Gas & transit', 'Health'];

export function roleForCategory(category: string): 'living' | 'fun' | null {
  return FUN_CATEGORIES.includes(category) ? 'fun' : LIVING_CATEGORIES.includes(category) ? 'living' : null;
}

export interface ReceiptItem {
  name: string;
  /** Positive: what the line cost before tax. A discount line is negative. */
  cents: Cents;
  category: string;
  role: 'living' | 'fun';
  /** True when the person said which pot (#fun, "for fun"); false when Hoard guessed. */
  told: boolean;
}

export interface Receipt {
  merchant: string;
  date: Day | null;
  items: ReceiptItem[];
  subtotalCents: Cents;
  taxCents: Cents;
  /** What the card was charged: the total line when there is one, else items plus tax. */
  totalCents: Cents;
  warnings: string[];
}

const ITEM_RULES: [RegExp, string][] = [
  [/\b(video ?game|game|switch|zelda|mario|pokemon|playstation|ps5|xbox|steam|controller|amiibo|dice|d20|minis?|miniatures?|warhammer|board ?game|card ?game|magic cards?|booster)\b/, 'Games'],
  [/\b(books?|novel|manga|comics?|graphic novel|kindle|paperback|hardcover|zine)\b/, 'Books'],
  [/\b(yarn|paint|brushes?|craft|lego|model kit|sketchbook|markers|canvas|fabric|beads)\b/, 'Hobbies'],
  [/\b(movie|dvd|blu-?ray|vinyl|record|album|concert|tickets?)\b/, 'Entertainment'],
  [/\b(charger|cable|headphones|earbuds|usb|phone case|keyboard|mouse|speaker|smart ?watch)\b/, 'Gadgets'],
  [/\b(gift|present|greeting card|birthday card|wrapping)\b/, 'Gifts'],
  [/\b(milk|eggs?|bread|bananas?|apples?|produce|fruit|veg|vegetables?|cheese|chicken|beef|pork|fish|salmon|rice|pasta|cereal|snacks?|chips|yogurt|butter|coffee beans|ground coffee|tea|juice|soda|water|groceries|grocery|food|frozen|meat|deli|bakery|flour|sugar|onions?|potatoes?|tomatoes?|lettuce|salad)\b/, 'Groceries'],
  [/\b(lunch|dinner|breakfast|takeout|take-out|latte|coffee|cafe|pizza|burger|tacos?|sushi|restaurant|drinks?)\b/, 'Eating out'],
  [/\b(paper towels?|toilet paper|tp|detergent|laundry|dish soap|cleaner|cleaning|trash bags?|batteries|light ?bulbs?|sponges?|storage|towels?|sheets|pillow|candles?|household|kitchen)\b/, 'Household'],
  [/\b(shampoo|conditioner|toothpaste|toothbrush|deodorant|lotion|razors?|makeup|skincare|soap|tampons|pads|floss|sunscreen)\b/, 'Personal care'],
  [/\b(shirt|t-shirt|tee|socks|pants|jeans|shoes|jacket|hoodie|sweater|dress|leggings|underwear|clothes|clothing)\b/, 'Clothing'],
  [/\b(cat food|dog food|kibble|litter|pet|treats|cat|dog|chew toy|flea)\b/, 'Pets'],
  [/\b(vitamins?|medicine|ibuprofen|tylenol|advil|allergy|bandages?|band-aids?|prescription|rx|first aid|cold medicine)\b/, 'Health'],
  [/\b(gas|fuel|bus pass|orca|parking|toll)\b/, 'Gas & transit'],
];

const MERCHANT_RULES: [RegExp, string][] = [
  [/safeway|kroger|trader joe|whole foods|grocery|costco|fred meyer|qfc|aldi|market|winco|sprouts/, 'Groceries'],
  [/target|walmart|amazon|ikea|home depot|lowe'?s|dollar/, 'Household'],
  [/gamestop|game|nintendo|steam/, 'Games'],
  [/barnes|powell|book/, 'Books'],
  [/walgreens|cvs|rite aid|pharmacy/, 'Health'],
  [/michaels|joann|hobby/, 'Hobbies'],
  [/petco|petsmart/, 'Pets'],
  [/starbucks|cafe|coffee|restaurant|pizza|taco|burger|sushi|chipotle|mcdonald/, 'Eating out'],
];

export function itemCategory(name: string, merchant: string): string {
  const n = name.toLowerCase();
  for (const [re, c] of ITEM_RULES) if (re.test(n)) return c;
  const m = merchant.toLowerCase();
  for (const [re, c] of MERCHANT_RULES) if (re.test(m)) return c;
  return 'Uncategorized';
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** Finds a date in the text: 2026-12-10, 12/10, 12/10/26, Dec 10, December 10th, today, yesterday. */
export function findDate(text: string, todayDay: Day): Day | null {
  const t = text.toLowerCase();
  const iso = t.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const { y } = parts(todayDay);
  const fix = (m: number, d: number, yy?: number): Day | null => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    let year = yy ?? y;
    if (year < 100) year += 2000;
    let day: Day = `${year}-${pad(m)}-${pad(d)}`;
    // A date with no year that lands in the future is last year's.
    if (yy === undefined && day > todayDay) day = `${year - 1}-${pad(m)}-${pad(d)}`;
    return day;
  };
  const slash = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (slash) return fix(Number(slash[1]), Number(slash[2]), slash[3] ? Number(slash[3]) : undefined);
  const named = t.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d\d))?\b/);
  if (named) return fix(MONTHS.indexOf(named[1].slice(0, 3)) + 1, Number(named[2]), named[3] ? Number(named[3]) : undefined);
  if (/\byesterday\b/.test(t)) {
    const d = new Date(todayDay + 'T12:00:00');
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  if (/\btoday\b/.test(t)) return todayDay;
  return null;
}

/** "42 dollars and 18 cents" and "$42.18" both become 42.18, so one amount rule covers dictation and typing. */
function spokenAmounts(s: string): string {
  return s
    .replace(/(\d+)\s*dollars?\s*(?:and\s*)?(\d{1,2})\s*cents?/gi, (_, d, c) => `${d}.${pad(Number(c))}`)
    .replace(/(\d+)\s*dollars?/gi, '$1.00')
    .replace(/(\d{1,2})\s*cents?/gi, (_, c) => `0.${pad(Number(c))}`);
}

const AMOUNT = /\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?/g;
const DATE_BITS = /\b20\d\d-\d\d-\d\d\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+20\d\d)?\b|\b(?:yesterday|today)\b/gi;

/** The line's price: the last amount with cents, else the last bare number. Returns the price and the rest of the line. */
function takeAmount(seg: string): { cents: Cents; rest: string } | null {
  const clean = seg.replace(DATE_BITS, ' ');
  const all = [...clean.matchAll(AMOUNT)];
  if (!all.length) return null;
  const withCents = all.filter((m) => m[2] || m[0].includes('$'));
  const m = withCents.length ? withCents[withCents.length - 1] : all[all.length - 1];
  const cents = toCents(m[1].replace(/,/g, '') + (m[2] ?? ''));
  if (cents === null) return null;
  const rest = clean.slice(0, m.index) + ' ' + clean.slice((m.index ?? 0) + m[0].length);
  return { cents, rest };
}

function hint(s: string): { role: 'living' | 'fun' | null; category: string | null; rest: string } {
  let role: 'living' | 'fun' | null = null;
  let category: string | null = null;
  let rest = s.replace(/#([a-z][\w&-]*)/gi, (_, tag: string) => {
    const t = tag.toLowerCase();
    if (t === 'fun' || t === 'living') role = t;
    else {
      const c = CATEGORIES.find((x) => x.toLowerCase().replace(/[^a-z]/g, '') === t.replace(/[^a-z]/g, ''));
      if (c) category = c;
    }
    return ' ';
  });
  rest = rest.replace(/\(\s*(fun|living)\s*\)|\b(?:for|from|in|on)\s+(fun|living)\b|\b(fun|living)\s*$/i, (_, a, b, c) => {
    role = (a ?? b ?? c).toLowerCase();
    return ' ';
  });
  return { role, category, rest };
}

const tidy = (s: string) => s.replace(/^[\s\-*+•>]+|\[[ xX]\]|^\d+[.)]\s+/g, '').replace(/[:\-–—=|]+\s*$/, '').replace(/\s+/g, ' ').replace(/^[:\s]+|[,:\s]+$/g, '').trim();

/** Splits "milk 3.99 and a game 59.99" on "and", but keeps "mac and cheese 3.49" whole: a piece without a price joins the next. */
function splitSpoken(piece: string): string[] {
  const parts = piece.split(/\band\b|\bplus\b|\bthen\b/i);
  const out: string[] = [];
  let carry = '';
  for (const p of parts) {
    const joined = carry ? `${carry} and ${p}` : p;
    if (/\d/.test(p) || p === parts[parts.length - 1]) { out.push(joined); carry = ''; } else carry = joined;
  }
  return out;
}

export function parseReceipt(text: string, todayDay: Day, opts: { defaultRole?: 'living' | 'fun' } = {}): Receipt {
  const warnings: string[] = [];
  let body = text.replace(/\r/g, '');
  let merchant = '';
  let dateText = '';
  // Markdown frontmatter: merchant/store, date, and anything else is ignored.
  const fm = body.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    for (const line of fm[1].split('\n')) {
      const kv = line.match(/^\s*(\w[\w ]*):\s*(.+)$/);
      if (!kv) continue;
      const k = kv[1].toLowerCase();
      if (/^(merchant|store|shop|where)$/.test(k)) merchant = kv[2].trim().replace(/^["']|["']$/g, '');
      if (k === 'date') dateText = kv[2];
      if (/^(total|tax|subtotal)$/.test(k)) body += `\n${k}: ${kv[2]}`;
    }
    body = body.slice(fm[0].length);
  }
  body = spokenAmounts(body);
  const date = findDate(dateText || body, todayDay);
  // One dictated sentence splits on commas and "and"; a note splits on lines.
  const multiLine = body.split('\n').filter((l) => l.trim()).length > 1;
  const segs = (multiLine ? body.split('\n') : body.split(/[,;]/).flatMap(splitSpoken)).map((s) => s.trim()).filter(Boolean);

  const items: ReceiptItem[] = [];
  let taxCents = 0;
  let totalCents: Cents | null = null;
  let subtotalGiven: Cents | null = null;
  const fees: Cents[] = [];
  for (const raw of segs) {
    if (/^#\s/.test(raw) && !merchant) { merchant = tidy(raw.replace(/^#+/, '').replace(DATE_BITS, '')); continue; }
    const h = hint(raw.replace(/^#+\s*/, ''));
    const amt = takeAmount(h.rest);
    const label = tidy((amt?.rest ?? h.rest.replace(DATE_BITS, ' ')).replace(/\$/g, ''));
    const low = label.toLowerCase();
    if (!amt) {
      // A line without a price is the store's name, if we don't have one yet.
      const m = low.match(/^(?:at|from|receipt from|bought at|shopping at)\s+(.+)$/);
      if (!merchant && label && label.split(' ').length <= 5) merchant = m ? tidy(label.slice(label.length - m[1].length)) : label;
      continue;
    }
    if (/^(sub ?total)\b/.test(low)) { subtotalGiven = amt.cents; continue; }
    if (/\b(sales )?tax\b/.test(low) && low.split(' ').length <= 3) { taxCents += amt.cents; continue; }
    // Only a line that is just a total label counts, so "Card game 12.99" stays an item.
    if (/^(total|grand total|amount|amount paid|amount due|paid|charged|balance|balance due|card total|total paid|total due)$|\btotal$/.test(low)) { totalCents = amt.cents; continue; }
    if (/\b(bag fee|fee|tip|delivery|service charge|deposit|crv)\b/.test(low)) { fees.push(amt.cents); continue; }
    // A minus sign on the price itself ("Coupon -$2"), not the list bullet in front of a quantity ("- 2 bananas 1.50").
    const unbulleted = raw.trim().replace(/^[-*•]\s+/, '');
    const discount = /\b(discount|coupon|savings|promo|off|circle|rewards?)\b/.test(low) || /(?:^|\s)-\$?\d/.test(unbulleted);
    const name = label.replace(/^(at|from)\s+\S+\s*/i, '') || 'Item';
    const category = h.category ?? itemCategory(name, merchant);
    const role = h.role ?? roleForCategory(category) ?? opts.defaultRole ?? 'living';
    items.push({ name, cents: discount ? -Math.abs(amt.cents) : amt.cents, category, role, told: !!h.role });
  }

  // A store name dictated at the start of a line, before its first item ("Target groceries 42.18").
  if (!merchant && items.length && !multiLine) {
    const first = items[0].name.split(' ');
    if (first.length > 1 && /^[A-Z]/.test(first[0]) && MERCHANT_RULES.some(([re]) => re.test(first[0].toLowerCase()))) {
      merchant = first[0];
      items[0] = { ...items[0], name: first.slice(1).join(' ') };
    }
  }

  const subtotal = sum(items.map((i) => i.cents));
  const feeCents = sum(fees);
  if (subtotalGiven !== null && subtotalGiven !== subtotal) {
    warnings.push(`The items add up to ${money(subtotal)}, but the subtotal says ${money(subtotalGiven)}. An item may be missing or misheard.`);
  }
  let total = subtotal + taxCents + feeCents;
  if (totalCents !== null && totalCents !== total) {
    const gap = totalCents - total;
    if (taxCents === 0 && gap > 0 && gap <= Math.max(subtotal * 0.15, 100)) {
      taxCents = gap;
    } else {
      warnings.push(`The items, tax and fees come to ${money(total)}, but the total says ${money(totalCents)}. Hoard uses the total and spreads the ${money(Math.abs(gap))} difference across the items.`);
    }
    total = totalCents;
  }
  if (!items.length) warnings.push('No items with prices were found. Each item needs a price, like "Zelda 59.99".');
  if (items.length && subtotal <= 0) warnings.push('The items add up to nothing or less, so there is nothing to split.');
  return { merchant: merchant || '', date, items, subtotalCents: subtotal, taxCents, totalCents: total, warnings };
}

const money = (c: Cents) => `$${(c / 100).toFixed(2)}`;

export interface ReceiptLine extends ReceiptItem {
  /** The item's share of the whole charge, tax and fees included. Positive. */
  withTaxCents: Cents;
}

/** Spreads tax, fees and any gap across the items by price, to the cent, so the lines add up to the charge exactly. */
export function spreadTotal(r: Receipt): ReceiptLine[] {
  const pos = r.items.filter((i) => i.cents > 0);
  const base = sum(pos.map((i) => i.cents));
  const extra = r.totalCents - base; // tax, fees, discounts (negative) and any gap, spread over the items
  if (base <= 0) return r.items.map((i) => ({ ...i, withTaxCents: i.cents }));
  const shares = pos.map((i) => (extra * i.cents) / base);
  const floors = shares.map((s) => Math.floor(s));
  let left = extra - sum(floors);
  const order = shares.map((s, k) => ({ k, frac: s - floors[k], cents: pos[k].cents })).sort((a, b) => b.frac - a.frac || b.cents - a.cents);
  for (const o of order) { if (left <= 0) break; floors[o.k]++; left--; }
  return pos.map((i, k) => ({ ...i, withTaxCents: i.cents + floors[k] }));
}

export interface ReceiptPlan {
  lines: ReceiptLine[];
  /** Grouped by pot and category, signed negative like spending. */
  splits: { role: 'living' | 'fun'; category: string; amountCents: Cents; names: string[] }[];
  note: string;
}

export function planReceipt(r: Receipt): ReceiptPlan {
  const lines = spreadTotal(r);
  const groups = new Map<string, ReceiptPlan['splits'][number]>();
  for (const l of lines) {
    const key = `${l.role}|${l.category}`;
    const g = groups.get(key) ?? { role: l.role, category: l.category, amountCents: 0, names: [] };
    g.amountCents -= l.withTaxCents;
    g.names.push(l.name);
    groups.set(key, g);
  }
  const splits = [...groups.values()].sort((a, b) => a.amountCents - b.amountCents);
  const note = ['Receipt' + (r.merchant ? ` from ${r.merchant}` : '') + ':', ...r.items.map((i) => `- ${i.name} ${money(i.cents)} (${i.role === 'fun' ? 'Fun' : 'Living'}, ${i.category})`), ...(r.taxCents ? [`- Tax ${money(r.taxCents)}`] : []), `- Total ${money(r.totalCents)}`].join('\n');
  return { lines, splits, note };
}

/** The bank charge this receipt is for: an expense of the same amount within four days, closest first. */
export function findReceiptMatch(data: BudgetData, r: Receipt, todayDay: Day, accountId?: string): Transaction | undefined {
  const target = -r.totalCents;
  const around = r.date ?? todayDay;
  const window = r.date ? 4 : 10;
  return data.transactions
    .filter((t) => t.kind === 'expense' && t.amountCents === target && (!accountId || t.accountId === accountId))
    .filter((t) => Math.abs(daysBetween(t.date, around)) <= window && (r.date || t.date <= todayDay))
    .sort((a, b) => Math.abs(daysBetween(a.date, around)) - Math.abs(daysBetween(b.date, around)))[0];
}

/**
 * What to save. With a matching bank charge, the charge keeps its id, bank link and account and gains the splits.
 * Without one, a new receipt entry paid from `accountId`; bank sync links it to the charge when it arrives.
 */
export function receiptTransaction(
  data: BudgetData, r: Receipt, plan: ReceiptPlan, opts: { match?: Transaction; accountId: string; todayDay: Day; id: string; createdAt: string },
): Transaction {
  const pots: Record<'living' | 'fun', string | undefined> = {
    living: data.accounts.find((a) => a.role === 'living')?.id,
    fun: data.accounts.find((a) => a.role === 'fun')?.id,
  };
  const base: Transaction = opts.match ?? {
    id: opts.id,
    accountId: opts.accountId,
    date: r.date ?? opts.todayDay,
    amountCents: -r.totalCents,
    description: r.merchant || 'Receipt',
    category: 'Uncategorized',
    kind: 'expense',
    source: 'receipt',
    pending: false,
    estimated: false,
    createdAt: opts.createdAt,
  };
  const paidFrom = base.accountId;
  const potOf = (role: 'living' | 'fun') => {
    const id = pots[role] ?? paidFrom;
    return id === paidFrom ? null : id;
  };
  const note = base.note ? `${base.note}\n\n${plan.note}` : plan.note;
  if (plan.splits.length <= 1) {
    const only = plan.splits[0];
    return { ...base, note, splits: null, category: only?.category ?? base.category, potAccountId: only ? potOf(only.role) : base.potAccountId, toSort: false };
  }
  const splits: Split[] = plan.splits.map((s) => ({ category: s.category, potAccountId: potOf(s.role), amountCents: s.amountCents, note: s.names.join(', ') }));
  // Cents drift guard: the splits must add up to the charge exactly.
  const drift = base.amountCents - sum(splits.map((s) => s.amountCents));
  if (drift) splits[0] = { ...splits[0], amountCents: splits[0].amountCents + drift };
  return { ...base, note, splits, category: plan.splits[0].category, potAccountId: null, toSort: false };
}

/** Which account a new receipt entry is paid from by default: the pot with the biggest share. */
export function defaultPaidFrom(data: BudgetData, plan: ReceiptPlan): string | undefined {
  const living = -sum(plan.splits.filter((s) => s.role === 'living').map((s) => s.amountCents));
  const fun = -sum(plan.splits.filter((s) => s.role === 'fun').map((s) => s.amountCents));
  const role: Role = fun > living ? 'fun' : 'living';
  return data.accounts.find((a) => a.role === role)?.id ?? data.accounts.find((a) => a.role === 'main')?.id;
}

