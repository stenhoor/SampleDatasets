/**
 * Items, bills of materials and routings, with valid time, and standard costs rolled up from them.
 *
 * Green coffee is roasted (losing weight: a kilogram of medium roast takes 1.19 kg of green), roasts are blended by
 * recipes that change every couple of years, blends are bagged, ground, filled into capsules or brewed cold; tea leaves
 * and botanicals are blended and packed or bagged; equipment is assembled from subassemblies made of materials and
 * bought components, the power cord matching the plug. Smalt-blue glass and glaze take cobalt oxide, which only one
 * refinery supplies. A gift box contains other SKUs, so the graph is a DAG that shares children.
 */
import { dayOf, parseDay, ymd, type Day } from './calendar.ts';
import type { Capability } from './catalog.ts';
import { BOTANICALS, COFFEE_ORIGINS, SUPPLIES, TEA_ORIGINS } from './materials.ts';
import { ANCHOR_IDS, type Product, type Sku } from './products.ts';
import { pow } from './dmath.ts';
import { at, type Series } from './prices.ts';
import { Rng } from './rng.ts';

export type ItemKind = 'green' | 'roast' | 'blend' | 'tealeaf' | 'teablend' | 'botanical' | 'material' | 'component' | 'packaging' | 'cafe' | 'subassembly' | 'sku';

export interface Item {
  id: string;
  kind: ItemKind;
  name: string;
  uom: 'kg' | 'ea' | 'l';
  /** Bought or made. */
  source: 'buy' | 'make';
  /** US cents a unit around 2022 for bought items (made items are rolled up). */
  cost: number;
  shelfLife: number | null;
  /** The SKU an item of kind `sku` is. */
  sku?: number;
}

export interface BomRow {
  parent: string;
  child: string;
  /** Quantity of the child per unit of the parent, in the child's unit. */
  qty: number;
  from: Day;
  to: Day | null;
}

export interface Routing {
  item: string;
  seq: number;
  capability: Capability;
  /** Minutes a unit of the item (a kilogram, a litre or one) takes. */
  minutes: number;
}

export interface Bom {
  items: Map<string, Item>;
  rows: BomRow[];
  routings: Routing[];
  /** The children of an item on a day. */
  childrenOn(parent: string, day: Day): BomRow[];
  /** A SKU's item id. */
  skuItem(sku: Sku): string;
  /** What a café uses to make one unit of a menu SKU. */
  menuRecipe(sku: Sku): BomRow[];
  /** An item's routing steps. */
  routingOf(item: string): Routing[];
}

const LOSS: Record<string, number> = { light: 1.16, medium: 1.19, dark: 1.23 };
const LEVEL = { light: 'L', medium: 'M', dark: 'D' } as const;

type Style = 'house' | 'espresso' | 'dark' | 'bright' | 'decaf' | 'instant';

/** The origins a blend of a style draws on, in order of preference. */
const BLEND_POOLS: Record<Style, string[]> = {
  house: ['BRA-CER', 'COL-HUI', 'GTM-ANT', 'ETH-SID', 'HND-MAR', 'PER-CAJ', 'BRA-SUL'],
  espresso: ['BRA-CER', 'BRA-SUL', 'COL-HUI', 'VNM-DAK', 'GTM-ANT', 'IND-KAR'],
  dark: ['IDN-GAY', 'BRA-CER', 'GTM-HUE', 'PNG-EHL', 'IND-KAR', 'VNM-DAK'],
  bright: ['ETH-YIR', 'KEN-NYE', 'COL-NAR', 'CRI-TAR', 'RWA-HUY', 'ETH-SID'],
  decaf: ['COL-HUI', 'MEX-CHI', 'PER-CAJ', 'BRA-SUL'],
  instant: ['VNM-DAK', 'BRA-CER', 'BRA-SUL'],
};

function styleOf(p: Product): Style {
  if (p.leaf.id === 'CF-WB-DC') return 'decaf';
  if (p.leaf.id === 'CF-IN-IN') return 'instant';
  if (p.leaf.id.endsWith('-ES') || p.leaf.id === 'CF-CP-CAP') return 'espresso';
  if (p.roast === 'dark') return 'dark';
  if (p.roast === 'light') return 'bright';
  return 'house';
}

/** A tea blend's leaves and botanicals by name, or by leaf type. */
const TEA_RECIPES: Record<string, [string, number][]> = {
  'Earl Grey Supreme': [['LKA-NUW', 0.6], ['IND-ASM', 0.38], ['BT-BERG', 0.02]],
  'English Breakfast': [['IND-ASM', 0.6], ['KEN-KER', 0.4]],
  'Irish Breakfast': [['IND-ASM', 0.75], ['KEN-KER', 0.25]],
  'Chai Spice': [['IND-ASM', 0.7], ['BT-CINN', 0.1], ['BT-GING', 0.1], ['BT-CARD', 0.1]],
  'Jasmine Pearls': [['CHN-FUD', 0.95], ['BT-JASM', 0.05]],
  'Moroccan Mint': [['CHN-HAN', 0.5], ['BT-MINT', 0.5]],
  'Chamomile Calm': [['EGY-FAY', 1]],
  'Rooibos Vanilla': [['ZAF-CLW', 0.96], ['BT-VAN', 0.04]],
  'Hibiscus Berry': [['BT-HIBI', 0.7], ['ZAF-CLW', 0.3]],
  Peppermint: [['BT-MINT', 1]],
  'Lemon Ginger': [['BT-GING', 0.6], ['ZAF-CLW', 0.4]],
};
const TEA_DEFAULT: Record<string, [string, number][]> = {
  'TE-LL-BK': [['IND-ASM', 0.5], ['LKA-NUW', 0.5]],
  'TE-LL-GR': [['JPN-SHZ', 0.7], ['CHN-HAN', 0.3]],
  'TE-LL-OO': [['TWN-LUG', 1]],
  'TE-LL-WH': [['CHN-FUD', 1]],
  'TE-LL-HB': [['ZAF-CLW', 0.5], ['EGY-FAY', 0.5]],
  'TE-TB-BK': [['IND-ASM', 0.5], ['KEN-KER', 0.5]],
  'TE-TB-GR': [['CHN-HAN', 0.6], ['JPN-SHZ', 0.4]],
  'TE-TB-HB': [['BT-MINT', 0.5], ['EGY-FAY', 0.5]],
  'TE-CH-CH': [['IND-ASM', 0.7], ['BT-CINN', 0.1], ['BT-GING', 0.1], ['BT-CARD', 0.1]],
  'TE-CH-LM': [['JPN-UJI', 1]],
  'TE-MT-MT': [['JPN-UJI', 1]],
};

/** The bill of materials of a world's products and SKUs. */
export function makeBom(seed: number, products: readonly Product[], skus: readonly Sku[]): Bom {
  const items = new Map<string, Item>();
  const rows: BomRow[] = [];
  const routings: Routing[] = [];
  const item = (i: Item) => {
    if (!items.has(i.id)) items.set(i.id, i);
    return i.id;
  };
  const row = (parent: string, child: string, qty: number, from: Day = dayOf(2008, 1, 1), to: Day | null = null) => rows.push({ parent, child, qty: Math.round(qty * 1e6) / 1e6, from, to });
  const routed = new Set<string>();
  const route = (it: string, steps: [Capability, number][]) => {
    if (routed.has(it)) return;
    routed.add(it);
    steps.forEach(([capability, minutes], seq) => routings.push({ item: it, seq: seq + 1, capability, minutes }));
  };

  for (const s of SUPPLIES) item({ id: s.id, kind: s.kind === 'cafe' ? 'cafe' : s.kind, name: s.name, uom: s.uom, source: 'buy', cost: s.cost, shelfLife: s.id === 'CS-MILK' || s.id === 'CS-OATMILK' ? 10 : s.kind === 'cafe' && s.id !== 'CS-CUP' && s.id !== 'CS-SYRUP' ? 1 : null });
  for (const o of COFFEE_ORIGINS) item({ id: `GC-${o.id}`, kind: 'green', name: `Green coffee, ${o.countryName} ${o.region}`, uom: 'kg', source: 'buy', cost: Math.round((o.species === 'robusta' ? 300 : 520) + o.premium * 100), shelfLife: 365 });
  for (const o of TEA_ORIGINS) item({ id: `TL-${o.id}`, kind: 'tealeaf', name: `${o.type === 'tencha' ? 'Tencha' : o.type === 'herbal' ? 'Herbal' : `${o.type[0]!.toUpperCase()}${o.type.slice(1)} tea`}, ${o.region}`, uom: 'kg', source: 'buy', cost: o.price * 100, shelfLife: 730 });
  for (const b of BOTANICALS) item({ id: b.id, kind: 'botanical', name: b.name, uom: 'kg', source: 'buy', cost: b.price * 100, shelfLife: 540 });

  const roast = (origin: string, level: 'light' | 'medium' | 'dark') => {
    const o = COFFEE_ORIGINS.find((x) => x.id === origin)!;
    const id = item({ id: `RC-${origin}-${LEVEL[level]}`, kind: 'roast', name: `Roasted coffee, ${o.countryName} ${o.region}, ${level}`, uom: 'kg', source: 'make', cost: 0, shelfLife: 270 });
    if (!routed.has(id)) {
      row(id, `GC-${origin}`, LOSS[level]!);
      route(id, [['roasting', 1.2]]);
    }
    return id;
  };
  const decafGreen = (origin: string) => {
    const o = COFFEE_ORIGINS.find((x) => x.id === origin)!;
    const id = item({ id: `GC-${origin}-DECAF`, kind: 'green', name: `Decaffeinated green coffee, ${o.countryName} ${o.region}`, uom: 'kg', source: 'buy', cost: Math.round(640 + o.premium * 100), shelfLife: 365 });
    return id;
  };

  // The coffee in a product: a roast for a single origin, a blend for the rest (shared by name, so House Blend and its
  // ground and capsule versions share one blend).
  const coffeeOf = new Map<number, string>();
  const blendByName = new Map<string, string>();
  for (const p of products) {
    if (p.leaf.department !== 'CF') continue;
    const r = Rng.of(seed, 'recipe', p.id);
    const level = p.roast ?? 'medium';
    if (p.leaf.id === 'CF-WB-SO' && p.origin) {
      coffeeOf.set(p.id, roast(p.origin, level));
      continue;
    }
    const style = styleOf(p);
    const key = p.collection && p.privateLabel === null ? `${p.collection}|${style}|${level}` : `P${p.id}`;
    const existing = blendByName.get(key);
    if (existing) {
      coffeeOf.set(p.id, existing);
      continue;
    }
    const id = item({ id: `BL-${p.code}`, kind: 'blend', name: style === 'decaf' ? `${p.name} (decaf blend)` : `${p.collection ?? p.name} blend, ${level}`, uom: 'kg', source: 'make', cost: 0, shelfLife: 270 });
    blendByName.set(key, id);
    coffeeOf.set(p.id, id);
    route(id, [['blending', 0.3]]);
    // Recipes: one from launch, revised every year or two, each a few origins whose shares sum to one.
    let start = Math.min(p.launch, dayOf(2025, 1, 1));
    const pool = BLEND_POOLS[style];
    let picks = r.sample(pool.slice(0, 4), style === 'decaf' || style === 'instant' ? 1 + r.int(2) : 2 + r.int(2));
    for (let rev = 0; start <= dayOf(2025, 12, 31); rev++) {
      const next = start + r.between(420, 900);
      const shares = picks.map(() => r.range(0.6, 1.6));
      const sum = shares.reduce((s, x) => s + x, 0);
      const end = next <= dayOf(2025, 12, 31) ? next - 1 : null;
      picks.forEach((o, k) => {
        const child = style === 'decaf' ? decafGreen(o) : style === 'instant' ? `GC-${o}` : roast(o, level);
        row(id, child, Math.round((shares[k]! / sum) * 100) / 100, start, end);
      });
      if (end === null) break;
      start = next;
      // A revision swaps one origin for another of the style's, now and then.
      if (r.chance(0.5)) picks = [...picks.slice(0, -1), r.pick(pool.filter((o) => !picks.includes(o)))];
    }
  }
  // Tea blends.
  const teaOf = new Map<number, string>();
  for (const p of products) {
    if (p.leaf.department !== 'TE') continue;
    const id = item({ id: `TB-${p.code}`, kind: 'teablend', name: `${p.name} blend`, uom: 'kg', source: 'make', cost: 0, shelfLife: 720 });
    teaOf.set(p.id, id);
    const recipe = p.origin ? [[p.origin, 1] as [string, number]] : (TEA_RECIPES[p.name] ?? TEA_DEFAULT[p.leaf.id] ?? [['IND-ASM', 1]]);
    for (const [part, share] of recipe) row(id, part.startsWith('BT-') ? part : `TL-${part}`, share);
    route(id, [[p.leaf.id === 'TE-MT-MT' || p.leaf.id === 'TE-CH-LM' ? 'matcha_milling' : 'tea_blending', p.leaf.id === 'TE-MT-MT' ? 20 : 0.5]]);
  }

  const cobalt = (colour: string | undefined) => colour === 'SMB';
  const sub = (id: string, name: string, parts: [string, number][], steps: [Capability, number][]) => {
    if (!items.has(id)) {
      item({ id, kind: 'subassembly', name, uom: 'ea', source: 'make', cost: 0, shelfLife: null });
      for (const [c, q] of parts) row(id, c, q);
      route(id, steps);
    }
    return id;
  };
  const skuItems = new Map<number, string>();
  const menu = new Map<number, BomRow[]>();
  const forte = coffeeOf.get(ANCHOR_IDS['forte-espresso']!) ?? [...coffeeOf.values()][0]!;
  const house = coffeeOf.get(ANCHOR_IDS['house-blend']!) ?? forte;
  const earl = teaOf.get(ANCHOR_IDS['earl-grey']!) ?? [...teaOf.values()][0] ?? 'TL-IND-ASM';

  for (const sku of skus) {
    const p = sku.product;
    const colour = sku.options.find((o) => ['SMB', 'BLK', 'WHT', 'STL', 'CRM', 'SPK', 'CHR'].includes(o.code))?.code;
    const plug = sku.options.find((o) => ['US', 'EU', 'CH', 'UK', 'AU'].includes(o.code))?.code;
    const id = `SKU-${sku.code}`;
    const kg = (sku.content ?? 0) / 1000;
    const t = p.leaf.template;
    const isBuy = p.leaf.source === 'buy';
    const isMenu = p.leaf.source === 'menu';
    const isService = p.leaf.source === 'service';
    item({ id, kind: 'sku', name: `${p.name}${sku.label && sku.label !== 'One size' ? `, ${sku.label}` : ''}`, uom: 'ea', source: isBuy || isService ? 'buy' : 'make', cost: isBuy ? Math.round(p.basePrice * sku.priceFactor * p.leaf.cost) : 0, shelfLife: p.leaf.shelfLife ?? null, sku: sku.id });
    skuItems.set(sku.id, id);
    if (isBuy || isService) continue;
    if (isMenu) {
      const size = sku.options[0]?.price ?? 1;
      const recipe: [string, number][] =
        t === 'menu-espresso' ? [[forte, 0.018 * size], ['CS-CUP', 1]]
        : t === 'menu-milk' ? [[forte, 0.018], ['CS-MILK', 0.22 * size], ['CS-CUP', 1], ...(p.leaf.id === 'CM-SE-SP' || p.name === 'Mocha' ? ([['CS-SYRUP', 0.02]] as [string, number][]) : [])]
        : t === 'menu-filter' ? [[house, 0.015 * size], ['CS-CUP', 1]]
        : t === 'menu-iced' ? [[forte, 0.025 * size], ['CS-MILK', 0.12 * size], ['CS-CUP', 1]]
        : t === 'menu-tea' ? [[earl, 0.004 * size], ['CS-CUP', 1]]
        : t === 'menu-tealatte' ? [[earl, 0.006 * size], ['CS-MILK', 0.2 * size], ['CS-CUP', 1]]
        : p.leaf.id === 'CM-FD-SW' ? [['CS-SANDWICH', 1]] : [['CS-PASTRY', 1]];
      menu.set(sku.id, recipe.map(([child, qty]) => ({ parent: id, child, qty: Math.round(qty * 1e6) / 1e6, from: p.launch, to: null })));
      continue;
    }
    const coffee = coffeeOf.get(p.id);
    const tea = teaOf.get(p.id);
    const count = (sku.content ?? 0) > 0 ? sku.content! : 1;
    switch (t) {
      case 'coffee':
      case 'blend':
      case 'decaf':
        row(id, coffee!, kg);
        row(id, kg <= 0.34 ? 'PK-BAG-S' : kg <= 0.91 ? 'PK-BAG-M' : kg <= 1 ? 'PK-BAG-L' : 'PK-BAG-XL', 1);
        route(id, [['bagging', 0.6]]);
        break;
      case 'ground':
        row(id, coffee!, kg);
        row(id, kg <= 0.34 ? 'PK-BAG-S' : kg <= 0.91 ? 'PK-BAG-M' : kg <= 1 ? 'PK-BAG-L' : 'PK-BAG-XL', 1);
        route(id, [['grinding', 0.5], ['bagging', 0.6]]);
        break;
      case 'capsule': {
        const n = Math.round(count / 5.5);
        row(id, coffee!, n * 0.0055);
        row(id, 'PK-CAPSULE', n);
        row(id, 'PK-BOX', 1);
        route(id, [['capsule_filling', 0.03 * n]]);
        break;
      }
      case 'dripbag': {
        const n = Math.round(count / 10);
        row(id, coffee!, n * 0.01);
        row(id, 'PK-DRIPBAG', n);
        row(id, 'PK-BOX', 1);
        route(id, [['bagging', 0.05 * n]]);
        break;
      }
      case 'coldbrew': {
        const litres = count / 1000;
        row(id, coffee!, litres * 0.08);
        if (count >= 1000 && count % 330 !== 0) row(id, 'PK-BOTTLE-L', 1);
        else row(id, 'PK-BOTTLE', Math.max(1, Math.round(count / 330)));
        route(id, [['cold_brew', 0.5 * litres]]);
        break;
      }
      case 'instant':
        row(id, coffee!, kg * 2.6);
        row(id, 'PK-JAR', 1);
        route(id, [['freeze_drying', 3 * Math.max(kg, 0.05)]]);
        break;
      case 'tea':
      case 'matcha':
        row(id, tea!, kg);
        row(id, kg <= 0.05 ? 'PK-TIN' : 'PK-POUCH', 1);
        route(id, [[t === 'matcha' && p.leaf.id === 'TE-MT-MT' ? 'matcha_milling' : 'tea_blending', 0.3]]);
        break;
      case 'teabag': {
        const n = Math.round(count / 2.2);
        row(id, tea!, n * 0.0022);
        row(id, 'PK-TEABAG', n);
        row(id, 'PK-BOX', 1);
        route(id, [['tea_bagging', 0.02 * n]]);
        break;
      }
      case 'chai':
        row(id, tea!, (count / 1000) * 0.06);
        row(id, 'PK-BOTTLE-L', 1);
        route(id, [['cold_brew', 0.5]]);
        break;
      case 'grinder':
        row(id, sub('SA-MOTOR', 'Grinder motor assembly', [['CP-MOTOR', 1], ['CP-PCB', 1]], [['electronics_assembly', 12]]), 1);
        row(id, sub('SA-BURR', 'Burr assembly', [['CP-BURR', 1]], [['metal_fab', 6]]), 1);
        row(id, sub(`SA-HOUSING-${colour ?? 'BLK'}`, `Moulded housing, ${colour ?? 'BLK'}`, [['RM-ABS', 0.6]], [['injection_molding', 4]]), 1);
        row(id, `CP-CORD-${plug ?? 'US'}`, 1);
        row(id, 'PK-CARTON', 1);
        route(id, [['equipment_assembly', 18]]);
        break;
      case 'kettle': {
        const smart = p.tags.includes('smart') || p.collection === 'Cobalt';
        row(id, sub(smart ? 'SA-HEATBASE-SMART' : 'SA-HEATBASE', smart ? 'Smart heating base' : 'Heating base', [['CP-HEAT', 1], ['CP-THERM', 1], ['CP-PCB', 1], ...(smart ? ([['CP-RADIO', 1]] as [string, number][]) : [])], [['electronics_assembly', smart ? 14 : 10]]), 1);
        row(id, sub(`SA-BODY-${colour ?? 'STL'}`, `Stainless body, ${colour ?? 'STL'}`, [['RM-STAINLESS', 0.7]], [['metal_fab', 9]]), 1);
        row(id, sub(`SA-KNOB-${colour ?? 'STL'}`, `Glass lid knob, ${colour ?? 'STL'}`, [['RM-GLASS', 0.05], ...(cobalt(colour) ? ([['RM-COBALT', 0.002]] as [string, number][]) : [])], [['glass_forming', 2]]), 1);
        row(id, `CP-CORD-${plug ?? 'US'}`, 1);
        row(id, 'PK-CARTON', 1);
        route(id, [['equipment_assembly', 14]]);
        break;
      }
      case 'brewer': {
        row(id, sub('SA-HEATBASE', 'Heating base', [['CP-HEAT', 1], ['CP-THERM', 1], ['CP-PCB', 1]], [['electronics_assembly', 10]]), 1);
        row(id, sub(`SA-HOUSING-${colour ?? 'BLK'}`, `Moulded housing, ${colour ?? 'BLK'}`, [['RM-ABS', 0.6]], [['injection_molding', 4]]), 1);
        if (p.leaf.id === 'EQ-BR-PD') row(id, 'CP-PUMP', 1);
        else row(id, sub('SA-CARAFE', 'Glass carafe', [['RM-BORO', 0.5]], [['glass_forming', 5]]), 1);
        row(id, `CP-CORD-${plug ?? 'US'}`, 1);
        row(id, 'PK-CARTON', 1);
        route(id, [['equipment_assembly', 20]]);
        break;
      }
      case 'espresso':
        row(id, sub('SA-BOILER', 'Boiler', [['RM-STAINLESS', 1.8], ['RM-BRASS', 0.4]], [['metal_fab', 25]]), 1);
        row(id, 'CP-PUMP', 1);
        row(id, 'CP-GROUP', 1);
        row(id, sub('SA-CONTROL', 'Control assembly', [['CP-PCB', 1], ['CP-THERM', 1]], [['electronics_assembly', 15]]), 1);
        row(id, sub(`SA-CASE-${colour ?? 'STL'}`, `Steel case, ${colour ?? 'STL'}`, [['RM-STAINLESS', 3]], [['metal_fab', 20]]), 1);
        row(id, `CP-CORD-${plug ?? 'US'}`, 1);
        row(id, 'PK-CARTON', 1);
        route(id, [['equipment_assembly', 60]]);
        break;
      case 'press':
        row(id, sub('SA-BEAKER', 'Borosilicate beaker', [['RM-BORO', 0.4]], [['glass_forming', 4]]), 1);
        row(id, sub(`SA-FRAME-${colour ?? 'STL'}`, `Steel frame, ${colour ?? 'STL'}`, [['RM-STAINLESS', 0.3]], [['metal_fab', 5]]), 1);
        row(id, 'CP-MESH', 1);
        row(id, 'PK-BOX', 1);
        route(id, [['equipment_assembly', 6]]);
        break;
      case 'metalware':
        row(id, sub(`SA-BODY-${colour ?? 'STL'}`, `Stainless body, ${colour ?? 'STL'}`, [['RM-STAINLESS', 0.7]], [['metal_fab', 9]]), 1);
        row(id, 'PK-BOX', 1);
        route(id, [['equipment_assembly', 5]]);
        break;
      case 'glass': {
        const set = Number(sku.options.find((o) => ['1', '2', '4'].includes(o.code))?.code ?? 1);
        row(id, sub(`SA-GLASS-${colour ?? 'CLR'}`, `Glass body, ${colour === 'SMB' ? 'smalt blue' : 'clear'}`, [['RM-BORO', 0.3], ...(cobalt(colour) ? ([['RM-COBALT', 0.004]] as [string, number][]) : [])], [['glass_forming', 6]]), set);
        row(id, 'PK-BOX', 1);
        route(id, [['glass_forming', 1]]);
        break;
      }
      case 'ceramic': {
        const set = Number(sku.options.find((o) => ['1', '2', '4'].includes(o.code))?.code ?? 1);
        row(id, sub(`SA-CERAMIC-${colour ?? 'CRM'}`, `Ceramic body, ${colour ?? 'CRM'} glaze`, [['RM-CLAY', 0.5], ['RM-GLAZE', 0.05], ...(cobalt(colour) ? ([['RM-COBALT', 0.003]] as [string, number][]) : [])], [['ceramics_firing', 8]]), set);
        row(id, 'PK-BOX', 1);
        route(id, [['ceramics_firing', 1]]);
        break;
      }
      default:
        break;
    }
  }
  // Gift boxes contain other SKUs: the holiday box, a capsule pack, a smalt-blue mug and a smalt-blue dripper; the
  // others, a coffee or tea and a piece of drinkware.
  const skuBy = (pid: number, pred: (s: Sku) => boolean = () => true) => skus.find((s) => s.product.id === pid && pred(s));
  for (const sku of skus) {
    if (sku.product.leaf.template !== 'kit') continue;
    const id = skuItems.get(sku.id)!;
    const r = Rng.of(seed, 'kit', sku.id);
    const parts = sku.product.anchor === 'holiday-box'
      ? [skuBy(ANCHOR_IDS['house-capsules']!, (s) => s.options[0]?.code === '10'), skuBy(ANCHOR_IDS['smalt-mug']!, (s) => s.options.some((o) => o.code === 'SMB') && s.options.some((o) => o.code === '1')), skuBy(ANCHOR_IDS['smalt-dripper']!, (s) => s.options.some((o) => o.code === 'SMB'))]
      : [r.pick(skus.filter((s) => (s.product.leaf.id === 'CF-CP-CAP' || s.product.leaf.id === 'TE-LL-BK') && s.countries === null && s.product.privateLabel === null)), r.pick(skus.filter((s) => s.product.leaf.department === 'DW' && s.countries === null))];
    for (const part of parts) if (part) row(id, skuItems.get(part.id)!, 1, sku.product.launch);
    row(id, 'PK-GIFTBOX', 1, sku.product.launch);
    route(id, [['kitting', 4]]);
  }

  const byParent = new Map<string, BomRow[]>();
  for (const r of rows) {
    let list = byParent.get(r.parent);
    if (!list) byParent.set(r.parent, (list = []));
    list.push(r);
  }
  const byItem = new Map<string, Routing[]>();
  for (const r of routings) {
    let list = byItem.get(r.item);
    if (!list) byItem.set(r.item, (list = []));
    list.push(r);
  }
  return {
    routingOf: (it) => byItem.get(it) ?? [],
    items,
    rows,
    routings,
    childrenOn: (parent, day) => (byParent.get(parent) ?? []).filter((r) => r.from <= day && (r.to === null || r.to >= day)),
    skuItem: (sku) => skuItems.get(sku.id)!,
    menuRecipe: (sku) => menu.get(sku.id) ?? [],
  };
}

/** A unit's standard cost on a day in US cents: bought items at their price (green coffee at the index plus its
 * premium), made items rolled up from their children and their routing at `hourly` cents an hour. */
export function standardCost(bom: Bom, id: string, day: Day, index: { arabica: Series; robusta: Series }, hourly = 3600, memo = new Map<string, number>()): number {
  const known = memo.get(id);
  if (known !== undefined) return known;
  const it = bom.items.get(id);
  if (!it) return 0;
  let cost: number;
  if (it.kind === 'green') {
    const origin = COFFEE_ORIGINS.find((o) => id.includes(o.id));
    const base = origin?.species === 'robusta' ? at(index.robusta, day) : at(index.arabica, day);
    cost = Math.round((base + (origin?.premium ?? 0) + (id.endsWith('-DECAF') ? 1.2 : 0)) * 100);
  } else if (it.source === 'buy' && it.kind !== 'sku') {
    // Bought materials drift up with inflation, about 3% a year from 2022.
    const years = (ymd(day)[0] - 2022) as number;
    cost = Math.round(it.cost * pow(1.03, years));
  } else if (it.kind === 'sku' && it.source === 'buy') {
    cost = it.cost;
  } else {
    let sum = 0;
    for (const r of bom.childrenOn(id, day)) sum += r.qty * standardCost(bom, r.child, day, index, hourly, memo);
    for (const rt of bom.routingOf(id)) sum += (rt.minutes / 60) * hourly;
    cost = Math.round(sum);
  }
  memo.set(id, cost);
  return cost;
}

export { parseDay };
