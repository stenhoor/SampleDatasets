/**
 * Products and SKUs: the anchors every tier has (the story's products, with the same ids everywhere), the café menu,
 * and the products a tier adds; each with a lifecycle (when it launches, how its demand grows and fades, when it ends),
 * a season, a price, a quality, and the SKUs its variants make.
 *
 * Demand for a product on a day is its popularity × lifecycle(day) × season(day) × the day's effects (demand.ts).
 */
import { dayOf, parseDay, ymd, type Day } from './calendar.ts';
import { CATEGORY_BY_ID, LEAF_BY_ID, LEAVES, type Channel, type Leaf, type VariantAxis, type VariantOption } from './catalog.ts';
import { cos, exp, log, PI } from './dmath.ts';
import { COLLECTIONS } from './names.ts';
import { COFFEE_ORIGINS, TEA_ORIGINS, inHarvest, type CoffeeOrigin, type TeaOrigin } from './materials.ts';
import { Rng } from './rng.ts';
import type { Tier } from './tiers.ts';

export type Profile = 'evergreen' | 'middling' | 'decline' | 'slowburn' | 'hit' | 'flop' | 'fad' | 'harvest' | 'limited' | 'successor';

export interface Life {
  /** Days for demand to ramp up after launch. */
  ramp: number;
  /** Level relative to a typical product once ramped. */
  level: number;
  /** Change per year after the ramp (decline negative). */
  drift: number;
  /** A hit's or a fad's moment: the day it takes off. */
  trigger?: Day;
  /** How many times its level a hit or a fad peaks at. */
  peak?: number;
  /** Days a fad takes to fade, or a hit to settle. */
  fade?: number;
  /** A limited item's window each year: first and last day of year (1 to 366). */
  window?: [number, number];
}

export interface Product {
  id: number;
  code: string;
  name: string;
  leaf: Leaf;
  /** The family a blend or a model belongs to, or null. */
  collection: string | null;
  /** The coffee or tea origin of a single origin or a single-estate tea. */
  origin: string | null;
  roast: 'light' | 'medium' | 'dark' | null;
  launch: Day;
  /** The last day it is sold, or null if it is still sold at the end of the universe. */
  end: Day | null;
  profile: Profile;
  life: Life;
  /** Relative demand among products of its leaf (log-normal: a few sell most). */
  popularity: number;
  /** Price of its base variant at launch, US cents. */
  basePrice: number;
  /** 0 to 1: better products are returned less and reviewed better. */
  quality: number;
  /** 0 in every café, 1 in flagship and standard cafés, 2 online and in flagships only. */
  assortment: 0 | 1 | 2;
  anchor: string | null;
  /** Sold only in these countries (null: wherever its SKUs fit). */
  countries: string[] | null;
  /** A wholesale account's own label, sold only to it. */
  privateLabel: number | null;
  /** The product this one replaces, for a model's next generation. */
  replaces: number | null;
  /** Made in the company's own plants from this day (equipment bought from contract makers before). */
  makeFrom: Day | null;
  description: string;
  tags: string[];
  /** An override of the leaf's season (an iced tea on a hot-tea leaf). */
  season: Leaf['season'];
  /** A single origin's harvest window: fresh crop decides when it can be sold. */
  crop: [number, number] | null;
}

export interface Sku {
  id: number;
  code: string;
  /** GTIN-13 in GS1's restricted-circulation range (prefix 2), with its check digit. */
  gtin: string;
  product: Product;
  options: VariantOption[];
  label: string;
  /** Net content in grams or millilitres, if it has one. */
  content: number | null;
  priceFactor: number;
  channels: Channel[];
  /** Sold only in these countries (plugs, US sizes), or null for any. */
  countries: string[] | null;
  /** Shipping weight, grams. */
  weight: number;
}

// ------------------------------------------------------------------ anchors

interface AnchorSpec {
  key: string;
  leaf: string;
  name: string;
  launch: string;
  end?: string;
  profile: Profile;
  life?: Partial<Life> & { triggerOn?: string };
  popularity: number;
  price: number;
  quality?: number;
  assortment?: 0 | 1 | 2;
  collection?: string;
  origin?: string;
  roast?: Product['roast'];
  makeFrom?: string;
  replaces?: string;
  tags?: string[];
  season?: Leaf['season'];
}

/** The story's products. Their ids are their places here, in every tier. */
export const ANCHORS: AnchorSpec[] = [
  { key: 'house-blend', leaf: 'CF-WB-BL', name: 'House Blend', launch: '2009-03-02', profile: 'evergreen', popularity: 6, price: 1499, quality: 0.85, assortment: 0, collection: 'House', roast: 'medium', tags: ['bestseller', 'fair trade'] },
  { key: 'house-ground', leaf: 'CF-GR-FL', name: 'House Blend Ground', launch: '2009-03-02', profile: 'evergreen', popularity: 4, price: 1499, quality: 0.83, assortment: 0, collection: 'House', roast: 'medium', tags: ['bestseller', 'fair trade'] },
  { key: 'forte-espresso', leaf: 'CF-WB-ES', name: 'Forte Espresso', launch: '2010-06-01', profile: 'evergreen', popularity: 4, price: 1599, quality: 0.86, assortment: 0, collection: 'Forte', roast: 'dark', tags: ['bestseller'] },
  { key: 'yirgacheffe', leaf: 'CF-WB-SO', name: 'Ethiopia Yirgacheffe', launch: '2011-05-02', profile: 'harvest', popularity: 2.5, price: 1999, quality: 0.92, assortment: 0, origin: 'ETH-YIR', roast: 'light', tags: ['single origin', 'organic'] },
  { key: 'earl-grey', leaf: 'TE-LL-BK', name: 'Earl Grey Supreme', launch: '2009-03-02', profile: 'evergreen', popularity: 3, price: 1199, quality: 0.84, assortment: 0, collection: 'Supreme', tags: ['bestseller'] },
  { key: 'darjeeling-ff', leaf: 'TE-LL-BK', name: 'Darjeeling First Flush', launch: '2012-05-01', profile: 'harvest', popularity: 1.2, price: 2399, quality: 0.93, assortment: 1, origin: 'IND-DAR', tags: ['single estate', 'limited'] },
  { key: 'cold-brew', leaf: 'CF-RD-CB', name: 'Cold Brew Original', launch: '2021-04-06', profile: 'slowburn', popularity: 3, price: 399, quality: 0.8, assortment: 0, life: { level: 1.3 }, tags: ['new'] },
  { key: 'matcha-latte', leaf: 'TE-CH-LM', name: 'Matcha Latte Mix', launch: '2020-11-02', profile: 'fad', popularity: 1, price: 1499, quality: 0.7, assortment: 0, life: { triggerOn: '2021-02-08', peak: 9, fade: 24, level: 0.35 }, tags: ['new'] },
  { key: 'cobalt-kettle', leaf: 'EQ-KT-EL', name: 'Cobalt Gooseneck Kettle', launch: '2023-03-01', profile: 'hit', popularity: 1.5, price: 12999, quality: 0.88, assortment: 0, collection: 'Cobalt', makeFrom: '2023-09-01', life: { triggerOn: '2023-05-10', peak: 7, fade: 240, level: 1 }, tags: ['smart', 'gift idea', 'bestseller'] },
  { key: 'nimbus-pod', leaf: 'EQ-BR-PD', name: 'Nimbus Pod Machine', launch: '2022-10-17', end: '2023-07-31', profile: 'flop', popularity: 2, price: 14999, quality: 0.22, assortment: 0, collection: 'Nimbus', makeFrom: '2022-10-17', tags: ['new'] },
  { key: 'nimbus-capsules', leaf: 'CF-CP-CAP', name: 'Nimbus Capsules', launch: '2022-10-17', end: '2024-03-29', profile: 'flop', popularity: 1.2, price: 699, quality: 0.5, assortment: 0, collection: 'Nimbus', roast: 'medium', life: { level: 0.5, drift: -0.9 } },
  { key: 'aurora-grinder', leaf: 'EQ-GR-EL', name: 'Aurora Burr Grinder', launch: '2019-09-02', end: '2025-07-31', profile: 'evergreen', popularity: 1.8, price: 17999, quality: 0.86, assortment: 1, collection: 'Aurora', makeFrom: '2022-09-01', tags: ['bestseller'] },
  { key: 'aurora-grinder-2', leaf: 'EQ-GR-EL', name: 'Aurora Burr Grinder II', launch: '2025-04-01', profile: 'successor', popularity: 2, price: 19999, quality: 0.9, assortment: 1, collection: 'Aurora', makeFrom: '2025-04-01', replaces: 'aurora-grinder', tags: ['new'] },
  { key: 'smalt-cups', leaf: 'DW-MG-GC', name: 'Smalt Double-Wall Cups', launch: '2016-10-03', profile: 'evergreen', popularity: 1.5, price: 2400, quality: 0.87, assortment: 0, collection: 'Smalt', tags: ['gift idea'] },
  { key: 'smalt-dripper', leaf: 'EQ-BR-PO', name: 'Smalt Ceramic Dripper', launch: '2014-03-03', profile: 'evergreen', popularity: 1.6, price: 3200, quality: 0.9, assortment: 0, collection: 'Smalt', tags: ['bestseller'] },
  { key: 'paper-filters', leaf: 'DW-SU-PF', name: 'Paper Filters No. 4', launch: '2009-03-02', profile: 'evergreen', popularity: 3, price: 599, quality: 0.8, assortment: 0 },
  { key: 'holiday-box', leaf: 'GS-GB-GB', name: 'Holiday Gift Box', launch: '2015-11-02', profile: 'limited', popularity: 2, price: 5900, quality: 0.85, assortment: 0, life: { window: [305, 365] }, tags: ['gift idea', 'limited'] },
  { key: 'hand-grinder', leaf: 'EQ-GR-HD', name: 'Classic Hand Grinder', launch: '2009-09-01', profile: 'decline', popularity: 1.4, price: 5900, quality: 0.78, assortment: 1, life: { drift: -0.2 } },
  { key: 'gift-card', leaf: 'GS-GFT', name: 'Gift Card', launch: '2010-11-01', profile: 'evergreen', popularity: 1.5, price: 2500, quality: 1, assortment: 0 },
  { key: 'coffee-sub', leaf: 'GS-SB-CF', name: 'Coffee Subscription', launch: '2017-05-01', profile: 'slowburn', popularity: 2, price: 1899, quality: 0.85, assortment: 0 },
  { key: 'house-capsules', leaf: 'CF-CP-CAP', name: 'House Blend Capsules', launch: '2019-03-04', profile: 'slowburn', popularity: 2.2, price: 649, quality: 0.8, assortment: 0, collection: 'House', roast: 'medium' },
  { key: 'smalt-mug', leaf: 'DW-MG-CM', name: 'Smalt Mug', launch: '2010-03-01', profile: 'evergreen', popularity: 2, price: 1800, quality: 0.86, assortment: 0, collection: 'Smalt', tags: ['gift idea'] },
  { key: 'aurora-espresso', leaf: 'EQ-BR-ES', name: 'Aurora Espresso Machine', launch: '2021-10-04', profile: 'evergreen', popularity: 0.6, price: 89900, quality: 0.84, assortment: 2, collection: 'Aurora', makeFrom: '2022-09-01' },
];

export const ANCHOR_IDS: Record<string, number> = Object.fromEntries(ANCHORS.map((a, i) => [a.key, i + 1]));

// ------------------------------------------------------------------ the café menu

interface MenuSpec {
  name: string;
  leaf: string;
  price: number;
  popularity: number;
  launch?: string;
  window?: [number, number];
  season?: Leaf['season'];
}

/** The menu; a tier serves the first `tier.menu` items. Prices in US cents for a small. */
export const MENU: MenuSpec[] = [
  { name: 'Latte', leaf: 'CM-ES-ML', price: 450, popularity: 10 },
  { name: 'Espresso', leaf: 'CM-ES-ES', price: 300, popularity: 5 },
  { name: 'Filter Coffee', leaf: 'CM-BR-FC', price: 275, popularity: 7 },
  { name: 'Cappuccino', leaf: 'CM-ES-ML', price: 440, popularity: 6 },
  { name: 'Americano', leaf: 'CM-ES-ES', price: 340, popularity: 6 },
  { name: 'Iced Latte', leaf: 'CM-BR-IC', price: 480, popularity: 4, season: 'iced' },
  { name: 'Croissant', leaf: 'CM-FD-PS', price: 350, popularity: 6 },
  { name: 'Chai Latte', leaf: 'CM-TE-LT', price: 480, popularity: 3 },
  { name: 'Pot of Earl Grey', leaf: 'CM-TE-HT', price: 360, popularity: 2.5 },
  { name: 'Flat White', leaf: 'CM-ES-ML', price: 460, popularity: 4 },
  { name: 'Matcha Latte', leaf: 'CM-TE-LT', price: 520, popularity: 2.5, launch: '2016-03-01' },
  { name: 'Cold Brew', leaf: 'CM-BR-IC', price: 450, popularity: 3, launch: '2021-04-06', season: 'iced' },
  { name: 'Autumn Spice Latte', leaf: 'CM-SE-SP', price: 560, popularity: 6, launch: '2014-09-01', window: [244, 334] },
  { name: 'Ham & Cheese Toastie', leaf: 'CM-FD-SW', price: 750, popularity: 2.5 },
  { name: 'Mocha', leaf: 'CM-ES-ML', price: 490, popularity: 2.5 },
  { name: 'Cortado', leaf: 'CM-ES-ML', price: 390, popularity: 1.8, launch: '2013-05-01' },
  { name: 'Pot of Sencha', leaf: 'CM-TE-HT', price: 380, popularity: 1.2 },
  { name: 'Iced Tea', leaf: 'CM-TE-HT', price: 360, popularity: 2, season: 'iced' },
  { name: 'Pain au Chocolat', leaf: 'CM-FD-PS', price: 380, popularity: 3 },
  { name: 'Cinnamon Bun', leaf: 'CM-FD-PS', price: 420, popularity: 3, season: 'winter' },
  { name: 'Winter Mint Mocha', leaf: 'CM-SE-SP', price: 580, popularity: 4, launch: '2015-12-01', window: [335, 59] },
  { name: 'Summer Citrus Cold Brew', leaf: 'CM-SE-SP', price: 540, popularity: 3, launch: '2021-06-01', window: [152, 243], season: 'iced' },
  { name: 'Caprese Sandwich', leaf: 'CM-FD-SW', price: 820, popularity: 2 },
  { name: 'Banana Bread', leaf: 'CM-FD-PS', price: 380, popularity: 2 },
  { name: 'Oat Flat White', leaf: 'CM-ES-ML', price: 500, popularity: 2.5, launch: '2018-01-08' },
  { name: 'Espresso Tonic', leaf: 'CM-BR-IC', price: 520, popularity: 1.2, launch: '2019-05-06', season: 'iced' },
  { name: 'Hot Chocolate', leaf: 'CM-ES-ML', price: 420, popularity: 2, season: 'winter' },
  { name: 'Spring Blossom Latte', leaf: 'CM-SE-SP', price: 560, popularity: 2.5, launch: '2019-03-01', window: [60, 151] },
  { name: 'Egg & Cress Sandwich', leaf: 'CM-FD-SW', price: 690, popularity: 1.5 },
  { name: 'Almond Croissant', leaf: 'CM-FD-PS', price: 430, popularity: 2 },
  { name: 'Macchiato', leaf: 'CM-ES-ES', price: 340, popularity: 1.2 },
  { name: 'Iced Matcha', leaf: 'CM-TE-LT', price: 540, popularity: 1.5, launch: '2020-05-04', season: 'iced' },
  { name: 'Pot of Assam', leaf: 'CM-TE-HT', price: 360, popularity: 1 },
  { name: 'Lemon Drizzle Cake', leaf: 'CM-FD-PS', price: 410, popularity: 1.5 },
  { name: 'Hojicha Latte', leaf: 'CM-TE-LT', price: 520, popularity: 1, launch: '2022-10-03' },
  { name: 'Affogato', leaf: 'CM-ES-ES', price: 550, popularity: 0.8, season: 'iced' },
  { name: 'Ginger Molasses Cookie', leaf: 'CM-FD-PS', price: 290, popularity: 1.2, season: 'holiday' },
  { name: 'Avocado Toast', leaf: 'CM-FD-SW', price: 890, popularity: 1.2, launch: '2017-02-06' },
  { name: 'Red Eye', leaf: 'CM-BR-FC', price: 360, popularity: 0.8 },
  { name: 'London Fog', leaf: 'CM-TE-LT', price: 500, popularity: 1, launch: '2015-01-05' },
];

// ------------------------------------------------------------------ lifecycles and seasons

const YEAR = 365.2425;

/** How a product's demand stands on a day relative to its level, before seasons and the day's effects. */
export function lifeAt(p: Product, day: Day): number {
  if (day < p.launch || (p.end !== null && day > p.end)) return 0;
  const age = day - p.launch;
  const L = p.life;
  const ramp = 1 - exp(-age / Math.max(1, L.ramp));
  const years = age / YEAR;
  switch (p.profile) {
    case 'evergreen':
    case 'middling':
      return ramp * L.level * Math.max(0.2, 1 + L.drift * years);
    case 'decline':
      return ramp * L.level * exp(L.drift * years);
    case 'slowburn':
      return L.level * (0.25 + 0.75 / (1 + exp(-(years - 1.2) * 2.2))) * ramp;
    case 'successor':
      return ramp * L.level;
    case 'flop':
      return ramp * L.level * exp(L.drift * years);
    case 'hit': {
      const t = L.trigger ?? p.launch;
      if (day < t) return ramp * L.level;
      // From the trigger it climbs over a couple of weeks towards its peak, which settles over `fade` days to twice its
      // level.
      const since = day - t;
      const rise = 1 - exp(-since / 12);
      const target = 2 + (L.peak! - 2) * exp(-since / L.fade!);
      return L.level * (1 + (target - 1) * rise);
    }
    case 'fad': {
      const t = L.trigger ?? p.launch;
      if (day < t) return ramp * L.level;
      const since = day - t;
      const spike = since < 10 ? since / 10 : exp(-(since - 10) / L.fade!);
      return L.level * (1 + (L.peak! - 1) * spike);
    }
    case 'limited': {
      const [a, b] = L.window!;
      const doy = day - dayOf(ymd(day)[0], 1, 1) + 1;
      const inside = a <= b ? doy >= a && doy <= b : doy >= a || doy <= b;
      return inside ? L.level : 0;
    }
    case 'harvest':
      return ramp * L.level * (p.crop ? cropAt(p.crop, day) : 1);
  }
}

/** A season's factor on a day (mean about 1 over a year); a southern store's year is half a year on. */
export function seasonAt(season: Leaf['season'], day: Day, southern: boolean): number {
  const [y] = ymd(day);
  let f = (day - dayOf(y, 1, 1)) / YEAR;
  if (southern && season !== 'holiday' && season !== 'gifting') f = (f + 0.5) % 1;
  switch (season) {
    case 'none':
    case 'harvest':
      return 1;
    case 'winter':
      return 1 + 0.25 * cos(2 * PI * (f - 0.02));
    case 'iced':
      return 1 + 0.65 * cos(2 * PI * (f - 0.55));
    case 'autumn':
      return 1 + 0.45 * cos(2 * PI * (f - 0.8));
    case 'spring':
      return 1 + 0.35 * cos(2 * PI * (f - 0.33));
    case 'holiday': {
      // Most of the year's sales in the weeks before 24 December.
      const d = f - 0.94;
      return 0.35 + 6.5 * exp(-(d * d) / (2 * 0.035 * 0.035));
    }
    case 'gifting': {
      const d = f - 0.94;
      return 0.85 + 1.6 * exp(-(d * d) / (2 * 0.04 * 0.04));
    }
  }
}

/** Whether fresh crop of an origin is on sale: it arrives about four months after its harvest ends and sells for
 * about eight; a factor in [0, 1] with soft edges. */
export function cropAt(harvest: [number, number], day: Day): number {
  const [, m, d] = ymd(day);
  const end = harvest[1];
  // Months since the harvest ended, 0 to 12.
  let since = (m - end + 12) % 12;
  since += (d - 1) / 30;
  if (since < 3.5) return Math.max(0, (since - 2.5) / 1);
  if (since <= 11) return 1;
  return Math.max(0, 12 - since);
}

// ------------------------------------------------------------------ making the products

const PROFILE_WEIGHTS: [Profile, number][] = [
  ['evergreen', 0.3],
  ['middling', 0.28],
  ['decline', 0.14],
  ['slowburn', 0.08],
  ['flop', 0.1],
  ['fad', 0.04],
  ['hit', 0.03],
  ['successor', 0.03],
];

/** How many of a tier's products each leaf gets, by weight. */
const LEAF_WEIGHT: Record<string, number> = {
  'CF-WB-SO': 9, 'CF-WB-BL': 6, 'CF-WB-ES': 3, 'CF-WB-DC': 1.5, 'CF-GR-FL': 3, 'CF-GR-ES': 1.5, 'CF-CP-CAP': 3, 'CF-CP-DRB': 1.5,
  'CF-RD-CB': 1.5, 'CF-RD-CN': 0.8, 'CF-IN-IN': 0.8, 'TE-LL-GR': 3, 'TE-LL-BK': 4, 'TE-LL-OO': 1.5, 'TE-LL-WH': 1, 'TE-LL-HB': 3,
  'TE-MT-MT': 1, 'TE-TB-BK': 2, 'TE-TB-GR': 1, 'TE-TB-HB': 1.5, 'TE-CH-CH': 0.8, 'TE-CH-LM': 0.8, 'EQ-GR-EL': 1.2, 'EQ-GR-HD': 0.8,
  'EQ-BR-PO': 1.2, 'EQ-BR-DR': 1, 'EQ-BR-FP': 1, 'EQ-BR-ES': 0.6, 'EQ-BR-CB': 0.6, 'EQ-BR-PD': 0.5, 'EQ-KT-EL': 1, 'EQ-KT-ST': 0.6,
  'EQ-TB-TP': 1, 'EQ-TB-IN': 0.6, 'EQ-TL-SC': 0.6, 'EQ-TL-FR': 0.6, 'EQ-TL-TM': 0.4, 'DW-MG-CM': 2.5, 'DW-MG-GC': 1, 'DW-MG-EC': 1,
  'DW-TR-TM': 1.2, 'DW-TR-TB': 1, 'DW-SU-PF': 0.6, 'DW-SU-RF': 0.5, 'DW-SU-DS': 0.4, 'DW-ST-CN': 0.8, 'GS-GB-GB': 1, 'GS-SB-TE': 0.3,
};

const ROASTS: Product['roast'][] = ['light', 'medium', 'dark'];
const TEA_BLENDS: Record<string, string[]> = {
  'TE-LL-BK': ['English Breakfast', 'Irish Breakfast', 'Lapsang Souchong', 'Russian Caravan', 'Ceylon Orange Pekoe', 'Smoked Earl Grey', 'Assam Malty'],
  'TE-LL-GR': ['Jasmine Pearls', 'Genmaicha', 'Gunpowder', 'Sencha Kabuse', 'Moroccan Mint'],
  'TE-LL-HB': ['Chamomile Calm', 'Rooibos Vanilla', 'Hibiscus Berry', 'Peppermint', 'Lemon Ginger', 'Turmeric Glow'],
  'TE-LL-OO': ['Tieguanyin', 'Milk Oolong', 'Oriental Beauty', 'Dong Ding'],
  'TE-LL-WH': ['Silver Needle', 'White Peony', 'Shou Mei'],
  'TE-TB-BK': ['Breakfast Tea Bags', 'Earl Grey Tea Bags', 'Decaf Breakfast Tea Bags'],
  'TE-TB-GR': ['Green Tea Bags', 'Jasmine Tea Bags', 'Sencha Tea Bags'],
  'TE-TB-HB': ['Peppermint Tea Bags', 'Chamomile Tea Bags', 'Rooibos Tea Bags', 'Berry Tea Bags'],
};

function originFor(r: Rng, leaf: Leaf): CoffeeOrigin | TeaOrigin | null {
  if (leaf.id === 'CF-WB-SO' || leaf.id === 'CF-WB-DC') return r.pick(COFFEE_ORIGINS);
  if (leaf.id.startsWith('TE-LL') || leaf.id === 'TE-MT-MT') {
    const type = leaf.id === 'TE-LL-GR' ? 'green' : leaf.id === 'TE-LL-BK' ? 'black' : leaf.id === 'TE-LL-OO' ? 'oolong' : leaf.id === 'TE-LL-WH' ? 'white' : leaf.id === 'TE-MT-MT' ? 'tencha' : 'herbal';
    const fits = TEA_ORIGINS.filter((t) => t.type === type);
    return fits.length ? r.pick(fits) : null;
  }
  return null;
}

function nameFor(r: Rng, leaf: Leaf, origin: CoffeeOrigin | TeaOrigin | null, collection: string, roast: Product['roast'], generation: number): string {
  const gen = generation > 1 ? ` ${'I'.repeat(Math.min(generation, 3))}` : '';
  switch (leaf.id) {
    case 'CF-WB-SO':
      return `${(origin as CoffeeOrigin).countryName} ${(origin as CoffeeOrigin).region}${r.chance(0.35) ? ` Lot ${r.between(2, 48)}` : ''}`;
    case 'CF-WB-DC':
      return `Decaf ${(origin as CoffeeOrigin).countryName}`;
    case 'CF-WB-BL':
      return `${collection} ${r.pick(['Blend', 'Blend', 'Breakfast Blend', 'Dark Blend', 'Morning Blend'])}`;
    case 'CF-WB-ES':
      return `${collection} Espresso`;
    case 'CF-GR-FL':
    case 'CF-GR-ES':
      return `${collection} ${leaf.id === 'CF-GR-ES' ? 'Espresso ' : ''}Ground`;
    case 'CF-CP-CAP':
      return `${collection} Capsules Intensity ${r.between(4, 12)}`;
    case 'CF-CP-DRB':
      return `${collection} Drip Bags`;
    case 'CF-RD-CB':
      return `Cold Brew ${r.pick(['Black', 'Oat Latte', 'Vanilla', 'Nitro', 'Mocha'])}`;
    case 'CF-RD-CN':
      return `${collection} Cold Brew Concentrate`;
    case 'CF-IN-IN':
      return `${collection} Instant`;
    default:
      break;
  }
  if (leaf.department === 'TE') {
    const blends = TEA_BLENDS[leaf.id];
    if (origin && (!blends || r.chance(0.5))) return `${(origin as TeaOrigin).region} ${leaf.noun}`;
    if (blends) return r.pick(blends);
    return `${collection} ${leaf.noun}`;
  }
  return `${collection} ${leaf.noun}${gen}`;
}

const DESCRIBE: Record<string, (p: { name: string; notes: readonly string[]; roast: string | null; noun: string; collection: string | null }) => string> = {
  CF: (p) => `${p.name} is a ${p.roast ?? 'medium'} roast with notes of ${p.notes.slice(0, -1).join(', ')} and ${p.notes.at(-1)}. Roasted to order in our own roasteries and sealed in a one-way valve bag.`,
  TE: (p) => `${p.name}: ${p.notes.join(' and ')}. Steep with fresh water just off the boil; good for a second infusion.`,
  EQ: (p) => `The ${p.name} is part of our ${p.collection ?? 'Smalt'} range: ${p.noun.toLowerCase()} built for daily use, with a two-year warranty.`,
  DW: (p) => `${p.name}, made for coffee and tea at home and on the go. Dishwasher safe unless the care label says otherwise.`,
  CM: (p) => `${p.name}, made in our cafés.`,
  GS: (p) => `${p.name} from Smalt Coffee & Tea.`,
};

/** A GTIN-13 in GS1's restricted range (prefix 2): 12 digits from the number, then the check digit. */
export function gtinOf(n: number): string {
  const body = `2${String(n).padStart(11, '0')}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body[i]) * (i % 2 === 0 ? 1 : 3);
  return body + String((10 - (sum % 10)) % 10);
}

/** The products and SKUs of a world. `countries` are the codes it sells in. */
export function makeProducts(seed: number, tier: Tier, countries: readonly string[], accounts: { id: number; name: string; country: string }[]): { products: Product[]; skus: Sku[] } {
  let gtinCounter = 0;
  const products: Product[] = [];
  const add = (p: Omit<Product, 'id' | 'code'>): Product => {
    const id = products.length + 1;
    const full = { ...p, id, code: `P${String(id).padStart(5, '0')}` } as Product;
    products.push(full);
    return full;
  };
  const baseLife = (profile: Profile, r: Rng): Life => {
    switch (profile) {
      case 'evergreen':
        return { ramp: r.range(20, 60), level: 1, drift: r.range(-0.04, 0.05) };
      case 'middling':
        return { ramp: r.range(20, 60), level: r.range(0.35, 0.75), drift: r.range(-0.08, 0.02) };
      case 'decline':
        return { ramp: r.range(20, 50), level: r.range(0.6, 1.1), drift: -r.range(0.15, 0.45) };
      case 'slowburn':
        return { ramp: r.range(30, 90), level: r.range(0.8, 1.4), drift: 0 };
      case 'flop':
        return { ramp: r.range(10, 25), level: r.range(0.15, 0.4), drift: -r.range(1.2, 2.5) };
      case 'fad':
        return { ramp: r.range(5, 15), level: r.range(0.1, 0.25), drift: 0, peak: r.range(6, 14), fade: r.range(14, 35) };
      case 'hit':
        return { ramp: r.range(15, 40), level: r.range(0.6, 1), drift: 0, peak: r.range(4, 8), fade: r.range(150, 320) };
      case 'successor':
        return { ramp: r.range(20, 45), level: r.range(0.9, 1.3), drift: 0 };
      case 'harvest':
        return { ramp: 14, level: r.range(0.6, 1.2), drift: 0 };
      case 'limited':
        return { ramp: 7, level: 1, drift: 0 };
    }
  };

  // The anchors, in every tier, with ids 1 … A.
  for (const a of ANCHORS) {
    const leaf = LEAF_BY_ID[a.leaf]!;
    const r = Rng.of(seed, 'anchor', a.key);
    const life = { ...baseLife(a.profile, r), ...a.life };
    if (a.life?.triggerOn) life.trigger = parseDay(a.life.triggerOn);
    const origin = a.origin ? [...COFFEE_ORIGINS, ...TEA_ORIGINS].find((o) => o.id === a.origin)! : null;
    add({
      name: a.name,
      leaf,
      collection: a.collection ?? null,
      origin: a.origin ?? null,
      roast: a.roast ?? null,
      launch: parseDay(a.launch),
      end: a.end ? parseDay(a.end) : null,
      profile: a.profile,
      life,
      popularity: a.popularity,
      basePrice: a.price,
      quality: a.quality ?? 0.8,
      assortment: a.assortment ?? 0,
      anchor: a.key,
      countries: null,
      privateLabel: null,
      replaces: a.replaces ? ANCHOR_IDS[a.replaces]! : null,
      makeFrom: a.makeFrom ? parseDay(a.makeFrom) : null,
      description: (DESCRIBE[leaf.department] ?? DESCRIBE.GS!)({ name: a.name, notes: origin ? origin.notes : ['cocoa', 'caramel', 'toasted nuts'], roast: a.roast ?? null, noun: leaf.noun, collection: a.collection ?? null }),
      tags: a.tags ?? [],
      season: a.season ?? leaf.season,
      crop: a.profile === 'harvest' && origin ? origin.harvest : null,
    });
  }

  // The menu.
  for (const m of MENU.slice(0, tier.menu)) {
    const leaf = LEAF_BY_ID[m.leaf]!;
    const r = Rng.of(seed, 'menu', m.name);
    add({
      name: m.name,
      leaf,
      collection: null,
      origin: null,
      roast: null,
      launch: parseDay(m.launch ?? '2009-03-02'),
      end: null,
      profile: m.window ? 'limited' : 'evergreen',
      life: m.window ? { ramp: 3, level: 1, drift: 0, window: m.window } : { ramp: 10, level: 1, drift: r.range(-0.02, 0.03) },
      popularity: m.popularity,
      basePrice: m.price,
      quality: r.range(0.7, 0.95),
      assortment: 0,
      anchor: null,
      countries: null,
      privateLabel: null,
      replaces: null,
      makeFrom: null,
      description: DESCRIBE.CM!({ name: m.name, notes: [], roast: null, noun: leaf.noun, collection: null }),
      tags: m.window ? ['limited'] : [],
      season: m.season ?? leaf.season,
      crop: null,
    });
  }

  // The tier's own products: each leaf's share by weight (largest remainders, so a tier's mix is exact), in a shuffled
  // order, launched across the universe and the window.
  const retailLeaves = LEAVES.filter((l) => l.source !== 'menu' && l.id !== 'GS-GFT' && LEAF_WEIGHT[l.id] !== undefined);
  const want = Math.max(0, tier.products - ANCHORS.length);
  const totalW = retailLeaves.reduce((s, l) => s + LEAF_WEIGHT[l.id]!, 0);
  const quota = retailLeaves.map((l) => (want * LEAF_WEIGHT[l.id]!) / totalW);
  const counts = quota.map(Math.floor);
  const order = quota.map((q, k) => [q - Math.floor(q), k] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; counts.reduce((s, c) => s + c, 0) < want; k++) counts[order[k % order.length]![1]]!++;
  const slots = Rng.of(seed, 'leaf-mix').shuffle(retailLeaves.flatMap((l, k) => Array<Leaf>(counts[k]!).fill(l)));
  const winFrom = parseDay(tier.from);
  const winTo = parseDay(tier.to);
  const founded = dayOf(2009, 3, 2);
  for (let i = 0; i < want; i++) {
    const r = Rng.of(seed, 'product', i);
    const leaf = slots[i]!;
    let profile = PROFILE_WEIGHTS[r.choose(PROFILE_WEIGHTS.map(([, w]) => w))]![0];
    if (leaf.id === 'CF-WB-SO' && r.chance(0.6)) profile = 'harvest';
    if (leaf.source === 'service') profile = 'slowburn';
    const life = baseLife(profile, r);
    // A third launched before the window (established), the rest across it.
    const before = r.chance(0.4);
    const launch = before ? r.between(founded, Math.max(founded, winFrom - 30)) : r.between(Math.max(founded, winFrom - 365), winTo - 20);
    let end: Day | null = null;
    if (profile === 'flop') end = launch + r.between(150, 400);
    else if (profile === 'fad') end = launch + r.between(150, 300);
    else if (profile === 'decline' && r.chance(0.6)) end = launch + r.between(900, 2400);
    else if (profile === 'middling' && r.chance(0.25)) end = launch + r.between(700, 2000);
    if (life.peak !== undefined) life.trigger = launch + r.between(15, 90);
    const origin = originFor(r, leaf);
    const collection = r.pick(COLLECTIONS);
    const roast = leaf.department === 'CF' ? r.pick(ROASTS) : null;
    const generation = profile === 'successor' ? 2 : 1;
    const name = nameFor(r, leaf, origin, collection, roast, generation);
    const priceUsd = leaf.price[0] * exp(r.next() * log(leaf.price[1] / leaf.price[0]));
    const popularity = r.lognormal(0, 0.9);
    const quality = Math.min(0.98, Math.max(0.15, profile === 'flop' ? r.range(0.2, 0.55) : r.beta(5, 2)));
    const assortment: 0 | 1 | 2 = leaf.department === 'EQ' && priceUsd > 300 ? 2 : popularity > 1.6 ? 0 : popularity > 0.7 ? 1 : 2;
    const tags: string[] = [];
    if (r.chance(0.2)) tags.push('organic');
    if (r.chance(0.25) && (leaf.department === 'CF' || leaf.department === 'TE')) tags.push('fair trade');
    if (leaf.season === 'gifting' && r.chance(0.5)) tags.push('gift idea');
    if (launch >= winTo - 180) tags.push('new');
    if (popularity > 2.2) tags.push('bestseller');
    // A regional product: some teas and blends only where they were made for.
    const regional = r.chance(0.08) ? [r.pick(countries)] : null;
    const equipment = leaf.department === 'EQ' && leaf.source === 'make';
    add({
      name,
      leaf,
      collection: leaf.department === 'CF' || leaf.department === 'TE' ? (origin ? null : collection) : collection,
      origin: origin?.id ?? null,
      roast,
      launch,
      end,
      profile,
      life,
      popularity,
      basePrice: Math.round(priceUsd * 100),
      quality,
      assortment,
      anchor: null,
      countries: regional,
      privateLabel: null,
      replaces: null,
      // Equipment made by contract makers until the Monterrey plant opened, then in-house for most models.
      makeFrom: equipment ? Math.max(launch, dayOf(2022, 9, 1) + (r.chance(0.5) ? 0 : r.between(0, 600))) : null,
      description: (DESCRIBE[leaf.department] ?? DESCRIBE.GS!)({ name, notes: origin?.notes ?? ['cocoa', 'caramel', 'toasted nuts'], roast, noun: leaf.noun, collection }),
      tags,
      season: leaf.season,
      crop: profile === 'harvest' && origin ? origin.harvest : null,
    });
  }

  // A model's next generation replaces it: the older one ends a few months after.
  for (const p of products) {
    if (p.profile !== 'successor' || p.replaces !== null) continue;
    const older = products.find((q) => q.leaf.id === p.leaf.id && q.id < p.id && q.profile !== 'successor' && q.launch < p.launch - 365 && (q.end === null || q.end > p.launch) && q.anchor === null);
    if (older) {
      p.replaces = older.id;
      older.end = p.launch + 75 + (older.id % 60);
    }
  }

  // Private labels: the largest wholesale accounts' own blends, at the bigger tiers.
  const labelled = accounts.slice(0, Math.floor(accounts.length / 40));
  for (const acct of labelled) {
    const r = Rng.of(seed, 'private-label', acct.id);
    const leaf = LEAF_BY_ID[r.chance(0.7) ? 'CF-WB-BL' : 'CF-CP-CAP']!;
    const launch = r.between(dayOf(2014, 1, 1), winTo - 90);
    add({
      name: `${acct.name.split(' ')[0]} House ${leaf.id === 'CF-CP-CAP' ? 'Capsules' : 'Blend'}`,
      leaf,
      collection: 'Private label',
      origin: null,
      roast: 'medium',
      launch,
      end: null,
      profile: 'evergreen',
      life: { ramp: 20, level: 1, drift: 0 },
      popularity: r.lognormal(0, 0.5),
      basePrice: Math.round(leaf.price[0] * 90),
      quality: r.range(0.6, 0.85),
      assortment: 2,
      anchor: null,
      countries: [acct.country],
      privateLabel: acct.id,
      replaces: null,
      makeFrom: null,
      description: `Roasted by Smalt Coffee & Tea for ${acct.name}.`,
      tags: ['private label'],
      season: 'none',
      crop: null,
    });
  }

  // SKUs: every product's allowed combinations of its leaf's variant axes.
  const skus: Sku[] = [];
  for (const p of products) {
    const r = Rng.of(seed, 'skus', p.id);
    let axes: VariantAxis[] = [...p.leaf.variants];
    // Colours: a model comes in two or three of them, not all.
    axes = axes.map((ax) => (ax.name === 'colour' && ax.options.length > 2 ? { ...ax, options: r.sample(ax.options, r.between(2, 3)).sort((a, b) => ax.options.indexOf(a) - ax.options.indexOf(b)) } : ax));
    // Ground coffee: two or three grinds per product.
    axes = axes.map((ax) => (ax.name === 'grind' ? { ...ax, options: r.sample(ax.options, r.between(2, 3)).sort((a, b) => ax.options.indexOf(a) - ax.options.indexOf(b)) } : ax));
    let combos: VariantOption[][] = [[]];
    for (const ax of axes) combos = combos.flatMap((c) => ax.options.map((o) => [...c, o]));
    for (const options of combos) {
      const channels = p.leaf.channels.filter((ch) => options.every((o) => !o.channels || o.channels.includes(ch)));
      if (!channels.length) continue;
      if (p.privateLabel !== null && !channels.includes('wholesale')) continue;
      let countriesOf: string[] | null = null;
      for (const o of options) if (o.countries) countriesOf = countriesOf ? countriesOf.filter((c) => o.countries!.includes(c)) : [...o.countries];
      if (p.countries) countriesOf = countriesOf ? countriesOf.filter((c) => p.countries!.includes(c)) : [...p.countries];
      if (countriesOf) countriesOf = countriesOf.filter((c) => countries.includes(c));
      if (countriesOf && countriesOf.length === 0) continue;
      const content = options.find((o) => o.content !== undefined)?.content ?? null;
      const priceFactor = options.reduce((f, o) => f * o.price, 1);
      const code = [p.code, ...options.filter((o) => o.code !== 'ONE').map((o) => o.code)].join('-');
      const weight = Math.round(content !== null ? content * 1.08 + 60 : p.leaf.department === 'EQ' ? 900 + (p.basePrice / 100) * 9 : p.leaf.department === 'CM' || p.leaf.department === 'GS' ? 0 : 450);
      skus.push({ id: skus.length + 1, code, gtin: gtinOf(++gtinCounter), product: p, options, label: options.map((o) => o.label).join(', '), content, priceFactor, channels: channels.filter((ch) => p.privateLabel === null || ch === 'wholesale'), countries: countriesOf, weight });
    }
  }
  return { products, skus };
}

/** Whether a product is on sale on a day (launched, not ended). */
export function onSale(p: Product, day: Day): boolean {
  return day >= p.launch && (p.end === null || day <= p.end);
}

/** The full name of a product's place in the tree: department › category › leaf. */
export function pathOf(p: Product): string[] {
  const leaf = p.leaf;
  return leaf.category ? [leaf.department, leaf.category, leaf.id] : [leaf.department, leaf.id];
}

export { CATEGORY_BY_ID };

/** Whether an origin's fresh crop is in a month: re-exported for the tests. */
export const harvestMonth = inHarvest;
