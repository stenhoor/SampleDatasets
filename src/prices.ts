/**
 * Money over time: exchange rates, the green coffee market, list prices and how they change, and local price points.
 *
 * Exchange rates and the coffee indices are generated paths, shaped after the years they cover (the yen's slide from
 * 2021, the 2021 Brazilian frost and the 2024–25 run-up in coffee) but not real data: sample data only. List prices are
 * set from an anchor rate and revised on the company's price-change days, so a product's price is a step function a
 * temporal join reads ("the price in force when the order was placed").
 */
import { dayOf, iso, parseDay, weekday, ymd, type Day } from './calendar.ts';
import { CURRENCIES, COUNTRY_BY_CODE } from './geo.ts';
import { exp, log, pow10 } from './dmath.ts';
import { Rng } from './rng.ts';
import type { Product, Sku } from './products.ts';

/** A daily series from a first day. */
export interface Series {
  from: Day;
  values: Float64Array;
}

export function at(s: Series, day: Day): number {
  const i = Math.min(s.values.length - 1, Math.max(0, day - s.from));
  return s.values[i]!;
}

/** The yen weakens 12% over August 2025: the story's currency shock. */
export const YEN_SHOCK = parseDay('2025-08-04');

/** Anchors (day, units per dollar) shaping a currency's path; between them a mean-reverting wander. Shaped after the
 * period, not real rates. */
const FX_ANCHORS: Record<string, [string, number][]> = {
  JPY: [['2008-01-01', 110], ['2012-01-02', 78], ['2015-06-01', 123], ['2016-09-01', 102], ['2019-06-03', 108], ['2021-01-04', 104], ['2022-01-03', 115], ['2022-10-03', 147], ['2023-06-01', 140], ['2024-06-03', 158], ['2025-07-31', 147], ['2025-12-31', 166]],
  MXN: [['2008-01-01', 11], ['2016-11-01', 20.5], ['2020-04-01', 24], ['2021-06-01', 20], ['2023-07-03', 17], ['2025-06-02', 19.5], ['2025-12-31', 18.5]],
};

/** Units of each currency per US dollar, every day from `from` to `to`: a mean-reverting wander around a path. */
export function fxPaths(seed: number, from: Day, to: Day): Record<string, Series> {
  const out: Record<string, Series> = {};
  const n = to - from + 1;
  for (const cur of Object.values(CURRENCIES)) {
    const values = new Float64Array(n);
    const r = Rng.of(seed, 'fx', cur.code);
    const anchors = (FX_ANCHORS[cur.code] ?? [['2008-01-01', cur.perUsd], ['2025-12-31', cur.perUsd]]).map(([d, v]) => [parseDay(d), log(v)] as const);
    let x = 0;
    for (let i = 0; i < n; i++) {
      const day = from + i;
      let k = 0;
      while (k < anchors.length - 2 && anchors[k + 1]![0] <= day) k++;
      const [d0, v0] = anchors[k]!;
      const [d1, v1] = anchors[k + 1]!;
      const t = Math.min(1, Math.max(0, (day - d0) / Math.max(1, d1 - d0)));
      // The yen's shock: 12% over August 2025, on top of the path.
      const shock = cur.code === 'JPY' && day >= YEN_SHOCK ? 0.12 * Math.min(1, (day - YEN_SHOCK) / 28) - 0.12 * Math.min(1, Math.max(0, day - YEN_SHOCK - 28) / 120) : 0;
      x = 0.99 * x + 0.004 * r.normal();
      values[i] = cur.code === 'USD' ? 1 : exp(v0 + (v1 - v0) * t + x + shock);
    }
    out[cur.code] = { from, values };
  }
  return out;
}

/** The Brazilian frost (2021-07-20): arabica jumps. */
export const FROST = parseDay('2021-07-20');

/** The green coffee indices in US dollars a kilogram, every day: arabica and robusta. A walk around a path shaped after
 * the period (low in 2019–20, the 2021 frost, a run-up through 2024 into 2025). */
export function coffeeIndex(seed: number, from: Day, to: Day): { arabica: Series; robusta: Series } {
  const n = to - from + 1;
  const arabica = new Float64Array(n);
  const robusta = new Float64Array(n);
  const r = Rng.of(seed, 'coffee-index');
  const anchors: [string, number, number][] = [
    ['2008-01-01', 3.1, 1.8],
    ['2011-05-01', 6.2, 2.4],
    ['2013-11-01', 2.4, 1.7],
    ['2016-11-01', 3.6, 2.3],
    ['2019-05-01', 2.1, 1.5],
    ['2020-12-01', 2.7, 1.4],
    ['2021-07-19', 3.4, 1.7],
    ['2021-08-20', 4.6, 2.0],
    ['2022-02-01', 5.3, 2.3],
    ['2023-01-02', 3.6, 2.0],
    ['2024-01-02', 4.2, 3.1],
    ['2024-12-02', 7.0, 5.2],
    ['2025-03-03', 8.6, 5.6],
    ['2025-12-31', 7.4, 4.6],
  ];
  const ad = anchors.map(([d, a, b]) => [parseDay(d), log(a), log(b)] as const);
  let xa = 0;
  let xr = 0;
  for (let i = 0; i < n; i++) {
    const day = from + i;
    let k = 0;
    while (k < ad.length - 2 && ad[k + 1]![0] <= day) k++;
    const [d0, a0, b0] = ad[k]!;
    const [d1, a1, b1] = ad[k + 1]!;
    const t = Math.min(1, Math.max(0, (day - d0) / Math.max(1, d1 - d0)));
    xa = 0.97 * xa + 0.012 * r.normal();
    xr = 0.97 * xr + 0.012 * r.normal();
    arabica[i] = exp(a0 + (a1 - a0) * t + xa);
    robusta[i] = exp(b0 + (b1 - b0) * t + xr);
  }
  return { arabica: { from, values: arabica }, robusta: { from, values: robusta } };
}

/** Where a country's prices sit against the United States', for the same thing. */
export const PRICE_INDEX: Record<string, number> = { US: 1, CA: 1.04, GB: 1, DE: 1.03, FR: 1.05, JP: 1.08, AU: 1.12, MX: 0.72, CH: 1.38, NL: 1.03, SE: 1.08, IE: 1.06, ES: 0.94, IT: 0.95, PL: 0.7, NZ: 1.12 };

/** The company's price changes: a day, which departments, which countries (all if empty), and the factor. */
export interface PriceChange {
  id: string;
  day: Day;
  departments: string[];
  countries: string[];
  factor: number;
  reason: string;
}

export const PRICE_CHANGES: PriceChange[] = [
  { id: 'coffee-2022', day: parseDay('2022-01-10'), departments: ['CF', 'GS'], countries: [], factor: 1.08, reason: 'Green coffee costs after the 2021 frost' },
  { id: 'equipment-2022', day: parseDay('2022-07-04'), departments: ['EQ', 'DW'], countries: [], factor: 1.05, reason: 'Freight and component costs' },
  { id: 'menu-2023', day: parseDay('2023-03-06'), departments: ['CM'], countries: [], factor: 1.06, reason: 'Café wages and milk' },
  { id: 'all-2024', day: parseDay('2024-01-15'), departments: ['CF', 'TE', 'EQ', 'DW', 'CM', 'GS'], countries: [], factor: 1.03, reason: 'Annual review' },
  { id: 'coffee-2025', day: parseDay('2025-03-03'), departments: ['CF', 'GS'], countries: [], factor: 1.12, reason: 'Green coffee at record highs' },
  { id: 'yen-2025', day: parseDay('2025-09-01'), departments: ['CF', 'TE', 'EQ', 'DW', 'CM', 'GS'], countries: ['JP'], factor: 1.1, reason: 'The yen’s fall' },
];

/** Gift card faces by currency (the base variant's face; the others are 2× and 4×). */
const GIFT_FACE: Record<string, number> = { USD: 25, CAD: 25, GBP: 25, EUR: 25, JPY: 3000, AUD: 25, CHF: 25, SEK: 250, PLN: 100, MXN: 500, NZD: 25 };

/** An amount in minor units, rounded to the price points shoppers expect in a currency. `menu` rounds as a café's board
 * does (to the nearest 5, 10 or 25 minor units), not to .99. */
export function pricePoint(amount: number, currency: string, menu = false): number {
  const c = CURRENCIES[currency]!;
  const major = amount / pow10(c.places);
  const roundTo = (step: number) => Math.max(step, Math.round(major / step) * step);
  let v: number;
  switch (currency) {
    case 'JPY':
      v = menu ? roundTo(10) : major < 1000 ? roundTo(10) : roundTo(100) - 20;
      break;
    case 'SEK':
      v = menu ? roundTo(1) : major < 100 ? roundTo(10) - 1 : roundTo(10) - 1;
      break;
    case 'MXN':
      v = menu ? roundTo(1) : major < 100 ? roundTo(5) - 1 : roundTo(10) - 1;
      break;
    case 'CHF':
      v = menu ? roundTo(0.1) : major < 10 ? roundTo(0.1) : roundTo(1) - 0.1;
      break;
    case 'GBP':
      v = menu ? roundTo(0.05) : major < 10 ? roundTo(0.5) - 0.01 : major < 200 ? roundTo(1) - 0.01 : roundTo(10) - 0.01;
      break;
    default:
      v = menu ? roundTo(currency === 'USD' || currency === 'CAD' || currency === 'AUD' || currency === 'NZD' ? 0.25 : 0.1) : major < 10 ? roundTo(0.5) - 0.01 : major < 200 ? roundTo(1) - 0.01 : roundTo(10) - 0.01;
  }
  return Math.round(v * pow10(c.places));
}

/** A product's own price changes: a clearance before it ends, a markdown when it declines. */
function ownChanges(p: Product): { day: Day; factor: number }[] {
  const out: { day: Day; factor: number }[] = [];
  if (p.end !== null && p.leaf.department !== 'CM' && p.leaf.source !== 'service') out.push({ day: p.end - 45, factor: 0.7 });
  if (p.profile === 'decline') out.push({ day: p.launch + 730, factor: 0.85 });
  return out.filter((c) => c.day > p.launch);
}

export interface PriceRow {
  sku: number;
  country: string;
  currency: string;
  from: Day;
  /** The last day it was in force, or null if it still is. */
  to: Day | null;
  /** List price in minor units: what the shelf says (VAT included where the country includes it). */
  price: number;
  reason: string;
}

/** Every SKU's list price history in every country it is sold in. */
export function priceHistory(skus: readonly Sku[], countries: readonly string[], to: Day): PriceRow[] {
  const rows: PriceRow[] = [];
  for (const sku of skus) {
    const p = sku.product;
    const where = (sku.countries ?? countries).filter((c) => countries.includes(c));
    for (const country of where) {
      const currency = COUNTRY_BY_CODE[country]!.currency;
      const changes = [
        ...PRICE_CHANGES.filter((c) => c.departments.includes(p.leaf.department) && (c.countries.length === 0 || c.countries.includes(country)) && c.day > p.launch).map((c) => ({ day: c.day, factor: c.factor, reason: c.id })),
        ...ownChanges(p).map((c) => ({ ...c, reason: c.factor < 0.8 ? 'clearance' : 'markdown' })),
      ].sort((a, b) => a.day - b.day);
      const last = p.end ?? to;
      let factor = 1;
      let price = listAt(sku, country, currency, factor);
      let start = p.launch;
      let reason = 'launch';
      for (const ch of changes) {
        if (ch.day > last) break;
        factor *= ch.factor;
        const next = listAt(sku, country, currency, factor);
        if (next === price) continue;
        rows.push({ sku: sku.id, country, currency, from: start, to: ch.day - 1, price, reason });
        price = next;
        start = ch.day;
        reason = ch.reason;
      }
      rows.push({ sku: sku.id, country, currency, from: start, to: p.end, price, reason });
    }
  }
  return rows;
}

function listAt(sku: Sku, country: string, currency: string, factor: number): number {
  const p = sku.product;
  if (p.leaf.id === 'GS-GFT') return Math.round(GIFT_FACE[currency]! * sku.priceFactor * pow10(CURRENCIES[currency]!.places));
  const usd = (p.basePrice / 100) * sku.priceFactor * factor * (PRICE_INDEX[country] ?? 1);
  return pricePoint(usd * CURRENCIES[currency]!.perUsd * pow10(CURRENCIES[currency]!.places), currency, p.leaf.department === 'CM');
}

/** A lookup of the price in force on a day, built once from the history. */
export class PriceBook {
  #rows = new Map<string, PriceRow[]>();
  constructor(rows: readonly PriceRow[]) {
    for (const r of rows) {
      const k = `${r.sku}|${r.country}`;
      let list = this.#rows.get(k);
      if (!list) this.#rows.set(k, (list = []));
      list.push(r);
    }
  }
  /** The list price on a day, or null if it isn't sold there then. */
  on(sku: number, country: string, day: Day): number | null {
    const list = this.#rows.get(`${sku}|${country}`);
    if (!list) return null;
    for (const r of list) if (r.from <= day && (r.to === null || r.to >= day)) return r.price;
    return null;
  }
  rows(): PriceRow[] {
    return [...this.#rows.values()].flat();
  }
}

export { iso, weekday, ymd };
