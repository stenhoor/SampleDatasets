/**
 * What Smalt Coffee & Tea sells: departments, categories and leaf categories, the plant capabilities that make them,
 * and for each leaf how its products behave: their season, prices, margin, how they are made (roasted, blended,
 * assembled, bought or served), the variants a product comes in, and the channels that sell it.
 *
 * Smalt Coffee & Tea is the family's sample company (smaltbi's sample report "Smalt Coffee & Tea — Sales", smaltui's demo
 * shop), grown up: it roasts coffee and blends tea in its own plants, makes brewing equipment and its signature cobalt
 * "smalt blue" glass, and sells through its cafés (a menu and a retail shelf), its online shop (one-off orders and
 * subscriptions) and wholesale. The tree is department › category › leaf › product › SKU, with one ragged branch (gift
 * cards sit straight under their department), so roll-ups meet a missing level.
 */

export const CAPABILITIES = [
  'roasting',
  'blending',
  'grinding',
  'bagging',
  'capsule_filling',
  'cold_brew',
  'freeze_drying',
  'tea_blending',
  'tea_bagging',
  'matcha_milling',
  'electronics_assembly',
  'metal_fab',
  'injection_molding',
  'equipment_assembly',
  'glass_forming',
  'ceramics_firing',
  'kitting',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** How a leaf's demand moves through the year: `harvest` follows its origins' fresh crop, `iced` the heat. */
export type Season = 'none' | 'winter' | 'iced' | 'holiday' | 'gifting' | 'autumn' | 'spring' | 'harvest';

/** Where a product is sold: the café menu, the café's retail shelf, the online shop, wholesale. */
export type Channel = 'cafe' | 'shelf' | 'online' | 'wholesale';

/** What a leaf's products are and how they come to be. */
export type Source = 'make' | 'buy' | 'menu' | 'service';

export interface Department {
  id: string;
  name: string;
}

export interface CategoryNode {
  id: string;
  name: string;
  department: string;
}

/** A variant axis: what a product's SKUs differ by (a size, a grind, a plug, a colour). */
export interface VariantAxis {
  name: string;
  options: readonly VariantOption[];
}

export interface VariantOption {
  code: string;
  label: string;
  /** Price relative to the product's base price. */
  price: number;
  /** Net content in grams or millilitres, where it has one (a bag, a tin, a bottle). */
  content?: number;
  /** Only in these channels (wholesale sizes), or only in these countries (plugs). */
  channels?: readonly Channel[];
  countries?: readonly string[];
}

export interface Leaf {
  id: string;
  name: string;
  department: string;
  /** The middle level; null for the ragged branch. */
  category: string | null;
  noun: string;
  season: Season;
  /** Base price range at launch, US dollars, before the variant's multiplier. */
  price: [number, number];
  /** Standard cost as a share of price. */
  cost: number;
  source: Source;
  /** The recipe template its products are made by (products.ts). */
  template: string;
  channels: readonly Channel[];
  variants: readonly VariantAxis[];
  /** Extra units on a line beyond the first, on average (retail; wholesale buys by the case). */
  qty: number;
  /** Share of units returned (menu items and services: refunds). */
  returns: number;
  /** Price elasticity of demand. */
  elasticity: number;
  /** Best-by in days from production, for what spoils (roasted coffee, cold brew, food). */
  shelfLife?: number;
}

export const DEPARTMENTS: Department[] = [
  { id: 'CF', name: 'Coffee' },
  { id: 'TE', name: 'Tea' },
  { id: 'EQ', name: 'Brewing Equipment' },
  { id: 'DW', name: 'Drinkware & Accessories' },
  { id: 'CM', name: 'Café Menu' },
  { id: 'GS', name: 'Gifts & Subscriptions' },
];

export const CATEGORIES: CategoryNode[] = [
  { id: 'CF-WB', name: 'Whole Bean', department: 'CF' },
  { id: 'CF-GR', name: 'Ground', department: 'CF' },
  { id: 'CF-CP', name: 'Capsules & Drip Bags', department: 'CF' },
  { id: 'CF-RD', name: 'Ready to Drink', department: 'CF' },
  { id: 'CF-IN', name: 'Instant', department: 'CF' },
  { id: 'TE-LL', name: 'Loose Leaf', department: 'TE' },
  { id: 'TE-MT', name: 'Matcha', department: 'TE' },
  { id: 'TE-TB', name: 'Tea Bags', department: 'TE' },
  { id: 'TE-CH', name: 'Chai & Latte Mixes', department: 'TE' },
  { id: 'EQ-GR', name: 'Grinders', department: 'EQ' },
  { id: 'EQ-BR', name: 'Brewers', department: 'EQ' },
  { id: 'EQ-KT', name: 'Kettles', department: 'EQ' },
  { id: 'EQ-TB', name: 'Tea Brewing', department: 'EQ' },
  { id: 'EQ-TL', name: 'Tools', department: 'EQ' },
  { id: 'DW-MG', name: 'Mugs & Cups', department: 'DW' },
  { id: 'DW-TR', name: 'Travel', department: 'DW' },
  { id: 'DW-SU', name: 'Filters & Supplies', department: 'DW' },
  { id: 'DW-ST', name: 'Storage', department: 'DW' },
  { id: 'CM-ES', name: 'Espresso Drinks', department: 'CM' },
  { id: 'CM-BR', name: 'Brewed & Iced', department: 'CM' },
  { id: 'CM-TE', name: 'Tea Drinks', department: 'CM' },
  { id: 'CM-SE', name: 'Seasonal Specials', department: 'CM' },
  { id: 'CM-FD', name: 'Food', department: 'CM' },
  { id: 'GS-GB', name: 'Gift Sets', department: 'GS' },
  { id: 'GS-SB', name: 'Subscriptions', department: 'GS' },
];

// ------------------------------------------------------------------ variant axes

const opt = (code: string, label: string, price: number, content?: number, extra: Partial<VariantOption> = {}): VariantOption => ({ code, label, price, ...(content === undefined ? {} : { content }), ...extra });

/** Bag sizes; the United States sells by the ounce and the pound (12 oz is 340 g, 2 lb is 907 g), so a feed that mixes
 * units has to be read with care. */
const BAG: VariantAxis = {
  name: 'size',
  options: [
    opt('250G', '250 g', 1, 250, { countries: ['CA', 'GB', 'DE', 'FR', 'JP', 'AU', 'MX', 'NL', 'CH', 'SE', 'IE', 'ES', 'IT', 'PL', 'NZ'] }),
    opt('12OZ', '12 oz', 1.3, 340, { countries: ['US'] }),
    opt('500G', '500 g', 1.85, 500, { countries: ['CA', 'GB', 'DE', 'FR', 'JP', 'AU', 'MX', 'NL', 'CH', 'SE', 'IE', 'ES', 'IT', 'PL', 'NZ'] }),
    opt('1KG', '1 kg', 3.4, 1000, { countries: ['CA', 'GB', 'DE', 'FR', 'JP', 'AU', 'MX', 'NL', 'CH', 'SE', 'IE', 'ES', 'IT', 'PL', 'NZ'] }),
    opt('2LB', '2 lb', 3.2, 907, { countries: ['US'] }),
    opt('2KG', '2 kg (wholesale)', 6.2, 2000, { channels: ['wholesale'] }),
  ],
};
const GRIND: VariantAxis = { name: 'grind', options: [opt('ESP', 'Espresso', 1), opt('FIL', 'Filter', 1), opt('PRS', 'French press', 1), opt('MOK', 'Moka pot', 1)] };
const CAPS: VariantAxis = { name: 'pack', options: [opt('10', '10 capsules', 1, 55), opt('30', '30 capsules', 2.7, 165), opt('100', '100 capsules (wholesale)', 8, 550, { channels: ['wholesale'] })] };
const DRIPBAGS: VariantAxis = { name: 'pack', options: [opt('8', '8 drip bags', 1, 80), opt('24', '24 drip bags', 2.6, 240)] };
const BOTTLE: VariantAxis = { name: 'pack', options: [opt('1', '330 ml bottle', 1, 330), opt('4', '4 × 330 ml', 3.6, 1320), opt('1L', '1 l concentrate', 2.4, 1000)] };
const JAR: VariantAxis = { name: 'pack', options: [opt('100G', '100 g jar', 1, 100), opt('25S', '25 sticks', 0.8, 50)] };
const TIN: VariantAxis = { name: 'size', options: [opt('50G', '50 g tin', 1, 50), opt('100G', '100 g pouch', 1.6, 100), opt('500G', '500 g (wholesale)', 6.5, 500, { channels: ['wholesale'] })] };
const MATCHA: VariantAxis = { name: 'size', options: [opt('30G', '30 g tin', 1, 30), opt('100G', '100 g pouch', 2.6, 100)] };
const TEABAGS: VariantAxis = { name: 'pack', options: [opt('20', '20 bags', 1, 44), opt('50', '50 bags', 2.1, 110), opt('100', '100 bags (wholesale)', 3.8, 220, { channels: ['wholesale'] })] };
const LITRE: VariantAxis = { name: 'pack', options: [opt('1L', '1 l', 1, 1000)] };
/** Mains plugs: an electric SKU is sold only where its plug fits. */
const PLUG: VariantAxis = {
  name: 'plug',
  options: [
    opt('US', 'Type A/B', 1, undefined, { countries: ['US', 'CA', 'MX', 'JP'] }),
    opt('EU', 'Type C/F', 1, undefined, { countries: ['DE', 'FR', 'NL', 'SE', 'ES', 'IT', 'PL'] }),
    opt('CH', 'Type J', 1.02, undefined, { countries: ['CH'] }),
    opt('UK', 'Type G', 1.01, undefined, { countries: ['GB', 'IE'] }),
    opt('AU', 'Type I', 1.03, undefined, { countries: ['AU', 'NZ'] }),
  ],
};
const COLOUR: VariantAxis = { name: 'colour', options: [opt('SMB', 'Smalt Blue', 1.05), opt('BLK', 'Matte Black', 1), opt('WHT', 'Chalk White', 1), opt('STL', 'Brushed Steel', 1.08)] };
const GLAZE: VariantAxis = { name: 'colour', options: [opt('SMB', 'Smalt Blue', 1.05), opt('CRM', 'Cream', 1), opt('SPK', 'Speckled', 1), opt('CHR', 'Charcoal', 1)] };
const SET: VariantAxis = { name: 'set', options: [opt('1', 'Single', 1), opt('2', 'Set of 2', 1.8), opt('4', 'Set of 4', 3.3)] };
const FILTERS: VariantAxis = { name: 'pack', options: [opt('100', '100 filters', 1), opt('400', '400 filters', 3.2), opt('2000', '2,000 filters (wholesale)', 14, undefined, { channels: ['wholesale'] })] };
const DRINK: VariantAxis = { name: 'size', options: [opt('S', 'Small', 1), opt('M', 'Medium', 1.2), opt('L', 'Large', 1.4)] };
const ONE: VariantAxis = { name: 'size', options: [opt('ONE', 'One size', 1)] };
const EVERY: VariantAxis = { name: 'every', options: [opt('2W', 'Every 2 weeks', 1), opt('4W', 'Every 4 weeks', 1)] };
const DENOM: VariantAxis = { name: 'value', options: [opt('25', '25', 1), opt('50', '50', 2), opt('100', '100', 4)] };

const RETAIL: Channel[] = ['shelf', 'online', 'wholesale'];
const NO_WHOLESALE: Channel[] = ['shelf', 'online'];

type LeafRow = [id: string, name: string, noun: string, season: Season, price: [number, number], cost: number, source: Source, template: string, channels: Channel[], variants: VariantAxis[], qty: number, returns: number, elasticity: number, shelfLife?: number];

const LEAVES_BY_CATEGORY: Record<string, LeafRow[]> = {
  'CF-WB': [
    ['CF-WB-SO', 'Single Origin', 'Single Origin', 'harvest', [14, 26], 0.38, 'make', 'coffee', RETAIL, [BAG], 0.4, 0.01, 1.3, 270],
    ['CF-WB-BL', 'Blends', 'Blend', 'none', [12, 19], 0.34, 'make', 'blend', RETAIL, [BAG], 0.5, 0.01, 1.5, 270],
    ['CF-WB-ES', 'Espresso', 'Espresso Roast', 'none', [13, 21], 0.35, 'make', 'blend', RETAIL, [BAG], 0.5, 0.01, 1.4, 270],
    ['CF-WB-DC', 'Decaf', 'Decaf', 'none', [14, 20], 0.4, 'make', 'decaf', RETAIL, [BAG], 0.3, 0.01, 1.3, 270],
  ],
  'CF-GR': [
    ['CF-GR-FL', 'Filter Ground', 'Ground Coffee', 'none', [12, 19], 0.35, 'make', 'ground', RETAIL, [BAG, GRIND], 0.5, 0.01, 1.5, 180],
    ['CF-GR-ES', 'Espresso Ground', 'Espresso Ground', 'none', [13, 20], 0.36, 'make', 'ground', RETAIL, [BAG, GRIND], 0.4, 0.01, 1.4, 180],
  ],
  'CF-CP': [
    ['CF-CP-CAP', 'Capsules', 'Capsules', 'none', [6, 9], 0.32, 'make', 'capsule', RETAIL, [CAPS], 1.2, 0.01, 1.7, 365],
    ['CF-CP-DRB', 'Drip Bags', 'Drip Bags', 'gifting', [9, 14], 0.33, 'make', 'dripbag', NO_WHOLESALE, [DRIPBAGS], 0.6, 0.01, 1.6, 365],
  ],
  'CF-RD': [
    ['CF-RD-CB', 'Cold Brew', 'Cold Brew', 'iced', [3.5, 5], 0.3, 'make', 'coldbrew', RETAIL, [BOTTLE], 1.4, 0.01, 1.8, 60],
    ['CF-RD-CN', 'Concentrates', 'Coffee Concentrate', 'iced', [11, 16], 0.3, 'make', 'coldbrew', RETAIL, [LITRE], 0.3, 0.01, 1.5, 90],
  ],
  'CF-IN': [['CF-IN-IN', 'Instant Coffee', 'Instant Coffee', 'none', [9, 15], 0.33, 'make', 'instant', RETAIL, [JAR], 0.6, 0.01, 1.6, 730]],
  'TE-LL': [
    ['TE-LL-GR', 'Green Tea', 'Green Tea', 'spring', [9, 28], 0.3, 'make', 'tea', RETAIL, [TIN], 0.4, 0.01, 1.3, 540],
    ['TE-LL-BK', 'Black Tea', 'Black Tea', 'winter', [8, 24], 0.3, 'make', 'tea', RETAIL, [TIN], 0.5, 0.01, 1.4, 720],
    ['TE-LL-OO', 'Oolong', 'Oolong', 'none', [12, 32], 0.3, 'make', 'tea', NO_WHOLESALE, [TIN], 0.3, 0.01, 1.2, 720],
    ['TE-LL-WH', 'White Tea', 'White Tea', 'spring', [14, 36], 0.3, 'make', 'tea', NO_WHOLESALE, [TIN], 0.2, 0.01, 1.1, 720],
    ['TE-LL-HB', 'Herbal & Rooibos', 'Herbal Infusion', 'winter', [7, 18], 0.28, 'make', 'tea', RETAIL, [TIN], 0.5, 0.01, 1.5, 720],
  ],
  'TE-MT': [['TE-MT-MT', 'Matcha', 'Matcha', 'none', [18, 42], 0.35, 'make', 'matcha', RETAIL, [MATCHA], 0.2, 0.01, 1.3, 365]],
  'TE-TB': [
    ['TE-TB-BK', 'Black Tea Bags', 'Black Tea Bags', 'winter', [5, 9], 0.28, 'make', 'teabag', RETAIL, [TEABAGS], 0.8, 0.01, 1.7, 720],
    ['TE-TB-GR', 'Green Tea Bags', 'Green Tea Bags', 'none', [5, 9], 0.28, 'make', 'teabag', RETAIL, [TEABAGS], 0.7, 0.01, 1.7, 540],
    ['TE-TB-HB', 'Herbal Tea Bags', 'Herbal Tea Bags', 'winter', [4.5, 8], 0.27, 'make', 'teabag', RETAIL, [TEABAGS], 0.8, 0.01, 1.7, 720],
  ],
  'TE-CH': [
    ['TE-CH-CH', 'Chai Concentrate', 'Chai Concentrate', 'autumn', [9, 14], 0.3, 'make', 'chai', RETAIL, [LITRE], 0.4, 0.01, 1.5, 120],
    ['TE-CH-LM', 'Latte Mixes', 'Latte Mix', 'winter', [10, 18], 0.32, 'make', 'matcha', RETAIL, [TIN], 0.3, 0.01, 1.4, 365],
  ],
  'EQ-GR': [
    ['EQ-GR-EL', 'Electric Grinders', 'Burr Grinder', 'gifting', [90, 380], 0.48, 'make', 'grinder', NO_WHOLESALE, [PLUG, COLOUR], 0, 0.06, 1.2],
    ['EQ-GR-HD', 'Hand Grinders', 'Hand Grinder', 'gifting', [35, 160], 0.45, 'buy', 'buy', NO_WHOLESALE, [COLOUR], 0, 0.04, 1.3],
  ],
  'EQ-BR': [
    ['EQ-BR-PO', 'Pour-Over Drippers', 'Dripper', 'gifting', [18, 60], 0.3, 'make', 'ceramic', RETAIL, [GLAZE], 0.1, 0.03, 1.4],
    ['EQ-BR-DR', 'Drip Brewers', 'Drip Brewer', 'none', [70, 260], 0.5, 'make', 'brewer', NO_WHOLESALE, [PLUG, COLOUR], 0, 0.07, 1.2],
    ['EQ-BR-FP', 'French Presses', 'French Press', 'gifting', [25, 90], 0.36, 'make', 'press', NO_WHOLESALE, [COLOUR], 0, 0.04, 1.4],
    ['EQ-BR-ES', 'Espresso Machines', 'Espresso Machine', 'gifting', [380, 1800], 0.55, 'make', 'espresso', ['shelf', 'online', 'wholesale'], [PLUG, COLOUR], 0, 0.08, 1.1],
    ['EQ-BR-CB', 'Cold Brew Makers', 'Cold Brew Maker', 'iced', [24, 70], 0.35, 'make', 'glass', NO_WHOLESALE, [ONE], 0, 0.05, 1.4],
    ['EQ-BR-PD', 'Pod Machines', 'Pod Machine', 'gifting', [90, 220], 0.55, 'make', 'brewer', NO_WHOLESALE, [PLUG, COLOUR], 0, 0.09, 1.3],
  ],
  'EQ-KT': [
    ['EQ-KT-EL', 'Electric Kettles', 'Gooseneck Kettle', 'gifting', [60, 190], 0.46, 'make', 'kettle', NO_WHOLESALE, [PLUG, COLOUR], 0, 0.05, 1.3],
    ['EQ-KT-ST', 'Stovetop Kettles', 'Stovetop Kettle', 'winter', [35, 110], 0.4, 'make', 'metalware', NO_WHOLESALE, [COLOUR], 0, 0.03, 1.3],
  ],
  'EQ-TB': [
    ['EQ-TB-TP', 'Teapots', 'Teapot', 'gifting', [30, 140], 0.32, 'make', 'glass', NO_WHOLESALE, [GLAZE], 0, 0.04, 1.3],
    ['EQ-TB-IN', 'Infusers', 'Tea Infuser', 'none', [8, 25], 0.3, 'buy', 'buy', RETAIL, [ONE], 0.4, 0.02, 1.6],
  ],
  'EQ-TL': [
    ['EQ-TL-SC', 'Scales', 'Coffee Scale', 'gifting', [30, 160], 0.5, 'buy', 'buy', NO_WHOLESALE, [COLOUR], 0, 0.05, 1.3],
    ['EQ-TL-FR', 'Milk Frothers', 'Milk Frother', 'gifting', [25, 140], 0.5, 'make', 'kettle', NO_WHOLESALE, [PLUG, COLOUR], 0, 0.06, 1.4],
    ['EQ-TL-TM', 'Tampers', 'Tamper', 'none', [20, 90], 0.35, 'make', 'metalware', NO_WHOLESALE, [ONE], 0, 0.02, 1.3],
  ],
  'DW-MG': [
    ['DW-MG-CM', 'Ceramic Mugs', 'Mug', 'gifting', [12, 32], 0.3, 'make', 'ceramic', RETAIL, [GLAZE, SET], 0.5, 0.03, 1.5],
    ['DW-MG-GC', 'Glass Cups', 'Double-Wall Cup', 'gifting', [14, 36], 0.3, 'make', 'glass', RETAIL, [SET], 0.4, 0.04, 1.5],
    ['DW-MG-EC', 'Espresso Cups', 'Espresso Cup', 'gifting', [10, 28], 0.3, 'make', 'ceramic', RETAIL, [GLAZE, SET], 0.4, 0.03, 1.5],
  ],
  'DW-TR': [
    ['DW-TR-TM', 'Travel Mugs', 'Travel Mug', 'none', [20, 45], 0.42, 'buy', 'buy', RETAIL, [COLOUR], 0.3, 0.04, 1.5],
    ['DW-TR-TB', 'Tumblers', 'Tumbler', 'iced', [18, 40], 0.42, 'buy', 'buy', RETAIL, [COLOUR], 0.3, 0.04, 1.5],
  ],
  'DW-SU': [
    ['DW-SU-PF', 'Paper Filters', 'Paper Filters', 'none', [4, 9], 0.35, 'buy', 'buy', RETAIL, [FILTERS], 1.2, 0.005, 2.0],
    ['DW-SU-RF', 'Reusable Filters', 'Reusable Filter', 'none', [9, 24], 0.35, 'buy', 'buy', RETAIL, [ONE], 0.2, 0.02, 1.6],
    ['DW-SU-DS', 'Descaler & Cleaners', 'Descaler', 'none', [8, 18], 0.3, 'buy', 'buy', RETAIL, [ONE], 0.5, 0.01, 1.8],
  ],
  'DW-ST': [['DW-ST-CN', 'Canisters', 'Canister', 'gifting', [18, 45], 0.38, 'buy', 'buy', NO_WHOLESALE, [COLOUR], 0.3, 0.03, 1.4]],
  'CM-ES': [
    ['CM-ES-ES', 'Espresso & Americano', 'Espresso', 'none', [2.8, 3.6], 0.18, 'menu', 'menu-espresso', ['cafe'], [DRINK], 0.15, 0.002, 0.7],
    ['CM-ES-ML', 'Milk Drinks', 'Latte', 'winter', [4.2, 5.6], 0.2, 'menu', 'menu-milk', ['cafe'], [DRINK], 0.15, 0.003, 0.8],
  ],
  'CM-BR': [
    ['CM-BR-FC', 'Filter Coffee', 'Filter Coffee', 'none', [2.6, 3.4], 0.15, 'menu', 'menu-filter', ['cafe'], [DRINK], 0.1, 0.002, 0.7],
    ['CM-BR-IC', 'Iced & Cold Brew', 'Iced Coffee', 'iced', [4, 5.5], 0.17, 'menu', 'menu-iced', ['cafe'], [DRINK], 0.15, 0.003, 0.9],
  ],
  'CM-TE': [
    ['CM-TE-HT', 'Hot Tea', 'Pot of Tea', 'winter', [3, 4.5], 0.12, 'menu', 'menu-tea', ['cafe'], [DRINK], 0.1, 0.002, 0.8],
    ['CM-TE-LT', 'Tea Lattes', 'Tea Latte', 'winter', [4.5, 5.8], 0.2, 'menu', 'menu-tealatte', ['cafe'], [DRINK], 0.12, 0.003, 0.9],
  ],
  'CM-SE': [['CM-SE-SP', 'Seasonal Drinks', 'Seasonal Drink', 'autumn', [5, 6.5], 0.22, 'menu', 'menu-milk', ['cafe'], [DRINK], 0.12, 0.004, 0.9]],
  'CM-FD': [
    ['CM-FD-PS', 'Pastries', 'Pastry', 'none', [3, 4.8], 0.4, 'menu', 'menu-food', ['cafe'], [ONE], 0.25, 0.005, 1.1, 1],
    ['CM-FD-SW', 'Sandwiches', 'Sandwich', 'none', [6.5, 9.5], 0.42, 'menu', 'menu-food', ['cafe'], [ONE], 0.05, 0.005, 1.0, 2],
  ],
  'GS-GB': [['GS-GB-GB', 'Gift Boxes', 'Gift Box', 'holiday', [35, 120], 0.45, 'make', 'kit', NO_WHOLESALE, [ONE], 0.2, 0.02, 1.2]],
  'GS-SB': [
    ['GS-SB-CF', 'Coffee Subscriptions', 'Coffee Subscription', 'none', [14, 22], 0.38, 'service', 'subscription', ['online'], [EVERY], 0, 0, 0.9],
    ['GS-SB-TE', 'Tea Subscriptions', 'Tea Subscription', 'none', [12, 18], 0.32, 'service', 'subscription', ['online'], [EVERY], 0, 0, 0.9],
  ],
};

/** The ragged branch: leaves straight under their department, with no category between. */
const RAGGED: LeafRow[] = [['GS-GFT', 'Gift Cards', 'Gift Card', 'holiday', [25, 25], 0, 'service', 'giftcard', ['shelf', 'online'], [DENOM], 0.1, 0, 0.3]];

function leafOf(row: LeafRow, department: string, category: string | null): Leaf {
  const [id, name, noun, season, price, cost, source, template, channels, variants, qty, returns, elasticity, shelfLife] = row;
  return { id, name, department, category, noun, season, price, cost, source, template, channels, variants, qty, returns, elasticity, ...(shelfLife === undefined ? {} : { shelfLife }) };
}

export const LEAVES: Leaf[] = [
  ...Object.entries(LEAVES_BY_CATEGORY).flatMap(([cat, rows]) => rows.map((r) => leafOf(r, cat.slice(0, 2), cat))),
  ...RAGGED.map((r) => leafOf(r, 'GS', null)),
];

export const LEAF_BY_ID: Record<string, Leaf> = Object.fromEntries(LEAVES.map((l) => [l.id, l]));
export const CATEGORY_BY_ID: Record<string, CategoryNode> = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));
export const DEPARTMENT_BY_ID: Record<string, Department> = Object.fromEntries(DEPARTMENTS.map((d) => [d.id, d]));
