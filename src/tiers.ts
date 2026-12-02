/**
 * The size tiers: how many of each thing a world has, the days it covers, and how many transactions it sells.
 *
 * Each tier is aimed at thresholds the family's code has (the survey behind docs/DESIGN.md §4): XS keeps its largest
 * table under smaltdb's 4,096-row exact-statistics limit and smaltlp's and smaltml's committed compare sizes; S fits
 * smaltdb's page cache and smaltbi's sample scale; M crosses smaltdb's 200k-row parallel threshold and comes near its
 * design ceiling, and its purchase graph near the graph index's limit; L passes the engine's design target (about 10M
 * rows, 1 GB) with about 10M order lines and is for Node first; XL is ten times that, for stress, through smaltdb-node.
 * Customers and accounts keep about the medium tier's orders each (about ten a customer).
 *
 * Volumes are what a day's model expects over the window; the draws land near them. A tier is a sample of the company
 * as much as a size: an extra-small café sells a few tickets a day, an extra-large one a few dozen.
 */

export type TierName = 'xs' | 's' | 'm' | 'l' | 'xl';

export interface Tier {
  name: TierName;
  /** The first and last day generated. */
  from: string;
  to: string;
  /** Countries whose `tier` is at most this. */
  countryTier: number;
  cafes: number;
  plants: number;
  dcs: number;
  /** Retail products (styles), the story's anchors included; SKUs are several times this. */
  products: number;
  /** Café menu items. */
  menu: number;
  /** Suppliers of materials, components and packaging, beside one or more per coffee and tea origin. */
  suppliers: number;
  /** Exporters per coffee or tea origin. */
  exporters: number;
  /** Wholesale accounts (offices, hotels, restaurants, grocers). */
  accounts: number;
  /** Identified customers (loyalty members and online accounts) over the whole window. */
  customers: number;
  /** Staff per café; plants and offices add their own. */
  staffPerCafe: number;
  /** Expected transactions over the window, by channel. */
  cafeTickets: number;
  onlineOrders: number;
  wholesaleOrders: number;
  /** The days of raw source feeds written for the pipeline view: the window's last N days. */
  feedDays: number;
  /** Inventory snapshots: every day, every week (Mondays) or every month (the 1st). */
  inventory: 'day' | 'week' | 'month';
  /** Café sales for the forecasting view, by hour as well as by day. */
  hourly: boolean;
}

export const TIERS: Record<TierName, Tier> = {
  xs: { name: 'xs', from: '2024-01-01', to: '2025-12-31', countryTier: 0, cafes: 10, plants: 4, dcs: 3, products: 32, menu: 14, suppliers: 12, exporters: 1, accounts: 6, customers: 420, staffPerCafe: 6, cafeTickets: 1500, onlineOrders: 500, wholesaleOrders: 60, feedDays: 61, inventory: 'month', hourly: true },
  s: { name: 's', from: '2022-01-01', to: '2025-12-31', countryTier: 1, cafes: 40, plants: 7, dcs: 6, products: 220, menu: 24, suppliers: 40, exporters: 1, accounts: 60, customers: 12000, staffPerCafe: 10, cafeTickets: 60000, onlineOrders: 18000, wholesaleOrders: 2000, feedDays: 92, inventory: 'week', hourly: true },
  m: { name: 'm', from: '2020-01-01', to: '2025-12-31', countryTier: 2, cafes: 150, plants: 10, dcs: 10, products: 900, menu: 30, suppliers: 120, exporters: 2, accounts: 600, customers: 250000, staffPerCafe: 14, cafeTickets: 2000000, onlineOrders: 500000, wholesaleOrders: 40000, feedDays: 92, inventory: 'week', hourly: false },
  l: { name: 'l', from: '2018-01-01', to: '2025-12-31', countryTier: 3, cafes: 600, plants: 16, dcs: 20, products: 4000, menu: 36, suppliers: 400, exporters: 3, accounts: 1500, customers: 600000, staffPerCafe: 16, cafeTickets: 5000000, onlineOrders: 1250000, wholesaleOrders: 80000, feedDays: 92, inventory: 'week', hourly: false },
  xl: { name: 'xl', from: '2016-01-01', to: '2025-12-31', countryTier: 3, cafes: 2000, plants: 30, dcs: 40, products: 12000, menu: 40, suppliers: 1200, exporters: 4, accounts: 8000, customers: 6000000, staffPerCafe: 18, cafeTickets: 50000000, onlineOrders: 12500000, wholesaleOrders: 600000, feedDays: 92, inventory: 'month', hourly: false },
};

/** The earliest day anything in any tier begins: companies, plants and customers before a window keep their dates. */
export const UNIVERSE_FROM = '2008-01-01';
export const UNIVERSE_TO = '2025-12-31';

/** A tier scaled: entity counts by `entities`, transaction volumes by `volume` (both default 1). */
export function scaled(t: Tier, volume = 1, entities = 1): Tier {
  const n = (x: number, min = 1) => Math.max(min, Math.round(x * entities));
  return {
    ...t,
    cafes: n(t.cafes, 8),
    products: n(t.products, 24),
    customers: n(t.customers, 100),
    accounts: n(t.accounts, 3),
    suppliers: n(t.suppliers, 8),
    cafeTickets: Math.round(t.cafeTickets * volume),
    onlineOrders: Math.round(t.onlineOrders * volume),
    wholesaleOrders: Math.round(t.wholesaleOrders * volume),
  };
}
