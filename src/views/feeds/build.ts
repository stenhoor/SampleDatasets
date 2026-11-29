/**
 * The feeds as their systems would send them if nothing went wrong: each source's file for each day it covers, built
 * from the clean core rows. Incidents (incidents.ts) are planted on these drafts afterwards, so the clean truth of
 * every file is known: each row carries the core key it was made from.
 */
import { iso, localToInstant, offsetAt, weekday, ZONES, easter, type Day } from '../../calendar.ts';
import { fixed, money } from '../../format.ts';
import { CURRENCIES } from '../../geo.ts';
import { read } from '../common.ts';
import type { World } from '../../world.ts';
import type { MemorySink } from '../../sink.ts';
import { euStamp, mark, Num, PLAIN, secondsOf, usStamp, type Dialect, type JsonValue } from './text.ts';

export type SourceId = 'pos_americas' | 'pos_europe' | 'pos_apac' | 'pos_hourly' | 'web_orders' | 'wholesale_orders' | 'erp_products' | 'wms_inventory' | 'crm_customers' | 'fx_rates';

export interface SourceDef {
  id: SourceId;
  /** What it is, in a sentence. */
  about: string;
  /** One row (or NDJSON object) is … */
  grain: string;
  format: 'csv' | 'ndjson';
  dialect: Dialect;
  /** Which days have a file. */
  cadence: 'daily' | 'business days' | 'weekly' | 'snapshot days';
  /** What a file's day means. */
  dayIs: string;
  /** When its system exports a day's file: days after the day it covers, and the UTC minute of that day. */
  exportAt: { days: number; minute: number; jitter: number };
  /** The first version's header (CSV) or top-level keys (NDJSON). */
  columns: string[];
  /** How a row relates to the clean core: its key there and how its values map. */
  relates: string;
  /** How its times are written. */
  times: string;
}

const EU: Dialect = { delimiter: ';', decimal: ',', eol: '\r\n', bom: false };
const APAC: Dialect = { delimiter: ',', decimal: '.', eol: '\n', bom: true };

export const SOURCES: SourceDef[] = [
  {
    id: 'pos_americas', about: 'Café tills in the United States, Canada and Mexico (one vendor): every ticket line of the day, all cafés in one file.', grain: 'a ticket line', format: 'csv', dialect: PLAIN, cadence: 'daily',
    dayIs: 'the café’s local business date', exportAt: { days: 1, minute: 8 * 60 + 5, jitter: 20 },
    columns: ['store', 'register', 'ticket', 'line', 'timestamp', 'sku', 'description', 'qty', 'unit_price', 'discount', 'amount', 'tax', 'currency', 'tender', 'member'],
    relates: 'core order_lines of café orders: ticket = orders.order_number, line = line_no; store = cafes.code; sku = skus.sku_code; qty, unit_price, discount, amount (= net) and tax are the line’s, in the currency’s decimal places; member = customer_id.',
    times: 'local wall clock with no offset, American style (M/D/YYYY h:mm:ss AM)',
  },
  {
    id: 'pos_europe', about: 'Café tills in Europe (another vendor): semicolons, decimal commas and Windows line endings.', grain: 'a ticket line', format: 'csv', dialect: EU, cadence: 'daily',
    dayIs: 'the café’s local business date', exportAt: { days: 1, minute: 2 * 60 + 15, jitter: 15 },
    columns: ['shop_code', 'till', 'receipt_no', 'line', 'sold_at', 'article', 'article_name', 'quantity', 'price', 'discount', 'line_total', 'vat', 'currency', 'payment', 'loyalty_id'],
    relates: 'core order_lines of café orders: receipt_no = orders.order_number, line = line_no; shop_code = cafes.code; article = skus.sku_code; quantity, price, discount, line_total (= net, VAT included) and vat are the line’s with a decimal comma; payment is orders.payment in the café country’s language (the answer key’s tender words); loyalty_id = customer_id.',
    times: 'local wall clock with no offset, DD.MM.YYYY HH:MM:SS',
  },
  {
    id: 'pos_apac', about: 'Café tills in Japan, Australia and New Zealand (a third vendor): ISO times, a UTF-8 byte-order mark.', grain: 'a ticket line', format: 'csv', dialect: APAC, cadence: 'daily',
    dayIs: 'the café’s local business date', exportAt: { days: 0, minute: 15 * 60 + 35, jitter: 15 },
    columns: ['store_code', 'pos_id', 'txn_id', 'seq', 'txn_time', 'item_code', 'item_name', 'units', 'unit_price', 'disc', 'net_amount', 'gst', 'ccy', 'tender_type', 'member_no'],
    relates: 'core order_lines of café orders: txn_id = orders.order_number, seq = line_no; store_code = cafes.code; item_code = skus.sku_code; units, unit_price, disc, net_amount (= net) and gst are the line’s (yen whole); member_no = customer_id.',
    times: 'local wall clock with no offset, YYYY-MM-DD HH:MM:SS',
  },
  {
    id: 'pos_hourly', about: 'The till vendors’ cloud summary: every café’s tickets, units and sales for every hour of its local day, zero hours included.', grain: 'a café in an hour of its local day', format: 'csv', dialect: PLAIN, cadence: 'daily',
    dayIs: 'the café’s local business date', exportAt: { days: 1, minute: 9 * 60, jitter: 10 },
    columns: ['store', 'business_date', 'hour', 'tickets', 'units', 'net_sales', 'currency'],
    relates: 'core café orders summed by café and the local hour they began in (by orders.ordered_at, so the two 01 hours of a night the clocks go back are told apart in the core, not in the file): tickets = orders, units = Σ qty, net_sales = Σ net.',
    times: 'the local hour as a label 00 to 23: a night the clocks go back has one label twice, a night they go forward one label missing',
  },
  {
    id: 'web_orders', about: 'The online shop’s orders as NDJSON, one object an order with its lines nested, delivered at least once.', grain: 'an online order (subscription deliveries included)', format: 'ndjson', dialect: PLAIN, cadence: 'daily',
    dayIs: 'the UTC date the order was placed', exportAt: { days: 1, minute: 25, jitter: 10 },
    columns: ['order', 'placed_at', 'shop', 'currency', 'customer', 'subscription', 'lines', 'subtotal', 'discount', 'tax', 'total', 'payment', 'dc'],
    relates: 'core online orders: order = orders.order_number, placed_at = ordered_at; customer.id = customers.uuid; each of lines is an order_lines row in line order; amounts in the currency’s decimal places (yen whole).',
    times: 'UTC, ISO 8601 with Z',
  },
  {
    id: 'wholesale_orders', about: 'Wholesale orders from the accounts’ EDI: cases (CS) or each (EA), and one account that orders coffee by the pound (LB).', grain: 'an order line', format: 'csv', dialect: PLAIN, cadence: 'daily',
    dayIs: 'the order’s local date', exportAt: { days: 1, minute: 6 * 60 + 20, jitter: 25 },
    columns: ['account', 'po_number', 'order_date', 'line', 'sku', 'qty', 'uom', 'units_per_case', 'unit_price', 'discount_pct', 'line_amount', 'currency'],
    relates: 'core order_lines of wholesale orders: po_number = orders.order_number, line = line_no; account = accounts.code. Units = qty × units_per_case for CS, qty for EA, and qty × 453.59237 ÷ net grams (rounded) for LB.',
    times: 'dates only',
  },
  {
    id: 'erp_products', about: 'The ERP’s product and price master, a snapshot every Monday: each SKU’s list price in each country it is sold in.', grain: 'a SKU in a country', format: 'csv', dialect: PLAIN, cadence: 'weekly',
    dayIs: 'the Monday of the snapshot', exportAt: { days: 0, minute: 5 * 60, jitter: 5 },
    columns: ['sku', 'gtin', 'product', 'name', 'category', 'status', 'net_content_g', 'weight_g', 'country', 'currency', 'list_price', 'price_valid_from'],
    relates: 'core skus, products and the prices row in force that day: sku = sku_code, gtin, product = product_code, category = category_id, net_content_g = net_content, list_price = list_price, price_valid_from = valid_from.',
    times: 'dates only',
  },
  {
    id: 'wms_inventory', about: 'The warehouses’ stock counts on the core’s snapshot days, every centre in one file.', grain: 'a SKU at a centre', format: 'csv', dialect: PLAIN, cadence: 'snapshot days',
    dayIs: 'the snapshot day', exportAt: { days: 0, minute: 4 * 60 + 30, jitter: 10 },
    columns: ['snapshot_at', 'dc', 'sku', 'on_hand', 'on_order'],
    relates: 'core inventory: snapshot_at is the snapshot day at 04:00 UTC; dc = distribution_centres.code, sku = skus.sku_code; on_hand and on_order as they are.',
    times: 'UTC, ISO 8601 with Z',
  },
  {
    id: 'crm_customers', about: 'The CRM’s changes of the day: sign-ups and opt-outs, with personal data (fictional).', grain: 'a change to a customer record', format: 'csv', dialect: PLAIN, cadence: 'daily',
    dayIs: 'the UTC date of the change', exportAt: { days: 1, minute: 70, jitter: 10 },
    columns: ['crm_id', 'loyalty_no', 'email', 'full_name', 'phone', 'country', 'postal_code', 'marketing_opt_in', 'created_at', 'updated_at', 'event'],
    relates: 'core customers: crm_id = customers.uuid (a duplicate sign-up has its own, mapped in the answer key), loyalty_no = customer_id for members; email, name, phone, country and postal code as they are; marketing_opt_in Y/N is marketing_consent as it stands at the window’s end.',
    times: 'UTC, ISO 8601 with Z',
  },
  {
    id: 'fx_rates', about: 'A reference-rate publisher’s daily rates against the euro, wide, on its business days only (no weekends, no TARGET holidays).', grain: 'a publication day', format: 'csv', dialect: PLAIN, cadence: 'business days',
    dayIs: 'the publication day', exportAt: { days: 0, minute: 15 * 60 + 5, jitter: 5 },
    columns: ['Date', 'USD'],
    relates: 'core fx_rates: per_usd(c) = rate(c) ÷ rate(USD) on a publication day (to the published places); per_usd(EUR) = 1 ÷ rate(USD). The core has a rate every day; on days the publisher has none, carry the last forward.',
    times: 'the date in words (03 November 2025); ", " between fields and a comma at the end of every line',
  },
];

export const SOURCE_BY_ID = Object.fromEntries(SOURCES.map((s) => [s.id, s])) as Record<SourceId, SourceDef>;

/** A source's file for a day, as cells (CSV, already in its dialect) or objects (NDJSON), each row with its core key. */
export interface Draft {
  source: SourceId;
  day: Day;
  header: string[];
  rows: (string | null)[][];
  objects: JsonValue[];
  /** Each row's (or object's) key in the core: '' where it has none (a row an incident added). */
  refs: string[];
  /** A till row's local wall clock as the core has it (YYYY-MM-DD HH:MM:SS), for re-stamping; '' elsewhere. */
  locals: string[];
}

/** How a European till writes the tender, in its country's language (card, cash, mobile, gift card, invoice). */
export const EU_TENDER: Record<string, Record<string, string>> = {
  GB: { card: 'Card', cash: 'Cash', mobile: 'Mobile', 'gift card': 'Gift card', invoice: 'Invoice' },
  IE: { card: 'Card', cash: 'Cash', mobile: 'Mobile', 'gift card': 'Gift card', invoice: 'Invoice' },
  DE: { card: 'Karte', cash: 'Bar', mobile: 'Mobil', 'gift card': 'Gutschein', invoice: 'Rechnung' },
  CH: { card: 'Karte', cash: 'Bar', mobile: 'Mobil', 'gift card': 'Gutschein', invoice: 'Rechnung' },
  FR: { card: 'Carte', cash: 'Espèces', mobile: 'Mobile', 'gift card': 'Carte cadeau', invoice: 'Facture' },
  NL: { card: 'Pin', cash: 'Contant', mobile: 'Mobiel', 'gift card': 'Cadeaukaart', invoice: 'Factuur' },
  ES: { card: 'Tarjeta', cash: 'Efectivo', mobile: 'Móvil', 'gift card': 'Tarjeta regalo', invoice: 'Factura' },
  IT: { card: 'Carta', cash: 'Contanti', mobile: 'Mobile', 'gift card': 'Carta regalo', invoice: 'Fattura' },
  SE: { card: 'Kort', cash: 'Kontant', mobile: 'Mobil', 'gift card': 'Presentkort', invoice: 'Faktura' },
  PL: { card: 'Karta', cash: 'Gotówka', mobile: 'Mobilna', 'gift card': 'Karta podarunkowa', invoice: 'Faktura' },
};

const AMERICAS = new Set(['US', 'CA', 'MX']);
const APAC_COUNTRIES = new Set(['JP', 'AU', 'NZ']);
export const posOf = (country: string): SourceId => (AMERICAS.has(country) ? 'pos_americas' : APAC_COUNTRIES.has(country) ? 'pos_apac' : 'pos_europe');

/** The publisher's business days: weekdays but New Year's Day, Good Friday, Easter Monday, 1 May and 25 and 26 December. */
export function publishes(day: Day): boolean {
  if (weekday(day) > 5) return false;
  const s = iso(day);
  const md = s.slice(5);
  if (md === '01-01' || md === '05-01' || md === '12-25' || md === '12-26') return false;
  const e = easter(Number(s.slice(0, 4)));
  return day !== e - 2 && day !== e + 1;
}

/** What the views of the feeds are built from: the clean core, indexed for the window. */
export interface Basis {
  world: World;
  from: Day;
  to: Day;
  days: Day[];
  /** Every draft by source, then day. */
  drafts: Map<SourceId, Map<Day, Draft>>;
  /** Facts the incidents need. */
  cafeZone: Map<string, string>;
  cafeCountry: Map<string, string>;
  cafeOpen: Map<string, [Day, Day | null]>;
  /** The account that orders coffee by the pound, where there is one. */
  poundAccount: string | null;
  /** The currencies the fx file carries, in its order. */
  fxCurrencies: string[];
  /** Café closures inside the window. */
  closures: { cafe: string; closed: string }[];
}

const BAG_DEPARTMENTS = new Set(['CF', 'TE']);

export function buildBasis(world: World, core: MemorySink): Basis {
  const to = world.to;
  const from = to - world.tier.feedDays + 1;
  const days: Day[] = [];
  for (let d = from; d <= to; d++) days.push(d);
  const inWindow = (s: string) => s >= iso(from) && s <= iso(to);
  const drafts = new Map<SourceId, Map<Day, Draft>>();
  const draftOf = (source: SourceId, day: Day): Draft => {
    let m = drafts.get(source);
    if (!m) drafts.set(source, (m = new Map()));
    let d = m.get(day);
    if (!d) m.set(day, (d = { source, day, header: [...SOURCE_BY_ID[source].columns], rows: [], objects: [], refs: [], locals: [] }));
    return d;
  };
  const dayNum = (s: string): Day => Math.floor(secondsOf(`${s} 00:00:00`) / 86400);

  // ---------------------------------------------------------------- reference data
  const products = read(core, 'products');
  const productOf = new Map<number, { code: string; name: string; category: string; launched: string; discontinued: string | null }>();
  for (const r of products.rows) productOf.set(r[products.at.product_id!] as number, { code: r[products.at.product_code!] as string, name: r[products.at.name!] as string, category: r[products.at.category_id!] as string, launched: r[products.at.launched_on!] as string, discontinued: r[products.at.discontinued_on!] as string | null });
  const skus = read(core, 'skus');
  const skuOf = new Map<number, { code: string; gtin: string; product: number; variant: string; content: number | null; weight: number }>();
  for (const r of skus.rows) skuOf.set(r[skus.at.sku_id!] as number, { code: r[skus.at.sku_code!] as string, gtin: r[skus.at.gtin!] as string, product: r[skus.at.product_id!] as number, variant: r[skus.at.variant!] as string, content: r[skus.at.net_content!] as number | null, weight: r[skus.at.weight_g!] as number });
  const describe = (sku: number) => {
    const s = skuOf.get(sku)!;
    const p = productOf.get(s.product)!;
    return s.variant ? `${p.name}, ${s.variant}` : p.name;
  };
  const cafes = read(core, 'cafes');
  const cafeCode = new Map<number, string>();
  const cafeZone = new Map<string, string>();
  const cafeCountry = new Map<string, string>();
  const cafeOpen = new Map<string, [Day, Day | null]>();
  const cities = read(core, 'cities');
  const cityZone = new Map<string, string>();
  const cityCountry = new Map<string, string>();
  for (const r of cities.rows) {
    cityZone.set(r[cities.at.city_id!] as string, r[cities.at.time_zone!] as string);
    cityCountry.set(r[cities.at.city_id!] as string, r[cities.at.country_code!] as string);
  }
  const closures: { cafe: string; closed: string }[] = [];
  for (const r of cafes.rows) {
    const code = r[cafes.at.code!] as string;
    const city = r[cafes.at.city_id!] as string;
    cafeCode.set(r[cafes.at.cafe_id!] as number, code);
    cafeZone.set(code, cityZone.get(city)!);
    cafeCountry.set(code, cityCountry.get(city)!);
    const closed = r[cafes.at.closed_on!] as string | null;
    cafeOpen.set(code, [dayNum(r[cafes.at.opened_on!] as string), closed === null ? null : dayNum(closed)]);
    if (closed !== null && inWindow(closed)) closures.push({ cafe: code, closed });
  }
  const dcs = read(core, 'distribution_centres');
  const dcCode = new Map<number, string>();
  for (const r of dcs.rows) dcCode.set(r[dcs.at.dc_id!] as number, r[dcs.at.code!] as string);
  const accounts = read(core, 'accounts');
  const accountOf = new Map<number, { code: string; country: string; discount: string }>();
  for (const r of accounts.rows) accountOf.set(r[accounts.at.account_id!] as number, { code: r[accounts.at.code!] as string, country: r[accounts.at.country_code!] as string, discount: r[accounts.at.discount!] as string });
  const customers = read(core, 'customers');
  const customerAt = new Map<number, number>();
  customers.rows.forEach((r, i) => customerAt.set(r[customers.at.customer_id!] as number, i));

  // ---------------------------------------------------------------- the window's orders and their lines
  const orders = read(core, 'orders');
  const o = orders.at;
  const EPOCH = dayNum('2008-01-01');
  const lo = (from - 2 - EPOCH) * 1e10;
  const hi = (to + 2 - EPOCH) * 1e10;
  const lines = read(core, 'order_lines');
  const l = lines.at;
  const linesOf = new Map<number, (typeof lines.rows)[number][]>();
  for (const r of lines.rows) {
    const id = r[l.order_id!] as number;
    if (id < lo || id >= hi) continue;
    let list = linesOf.get(id);
    if (!list) linesOf.set(id, (list = []));
    list.push(r);
  }
  const placesOf = (cur: string) => CURRENCIES[cur]!.places;

  // Café tickets, by the café's local business date, into the region's file and the hourly summary.
  const hourly = new Map<string, { tickets: number; units: number; net: number }>();
  const cafeOrders = orders.rows.filter((r) => r[o.channel!] === 'cafe' && inWindow((r[o.ordered_local!] as string).slice(0, 10)));
  cafeOrders.sort((a, b) => {
    const ca = cafeCode.get(a[o.cafe_id!] as number)!, cb = cafeCode.get(b[o.cafe_id!] as number)!;
    return ca < cb ? -1 : ca > cb ? 1 : (a[o.order_id!] as number) - (b[o.order_id!] as number);
  });
  const register = (id: number, cafe: string) => `${cafe.slice(1)}-${1 + (Math.floor(id / 7) % 3)}`;
  for (const r of cafeOrders) {
    const store = cafeCode.get(r[o.cafe_id!] as number)!;
    const country = cafeCountry.get(store)!;
    const source = posOf(country);
    const local = r[o.ordered_local!] as string;
    const day = dayNum(local.slice(0, 10));
    const d = draftOf(source, day);
    const id = r[o.order_id!] as number;
    const cur = r[o.currency_code!] as string;
    const pl = placesOf(cur);
    const dialect = SOURCE_BY_ID[source].dialect;
    const amount = (minor: number) => mark(money(minor, pl), dialect);
    const stamp = source === 'pos_americas' ? usStamp(local) : source === 'pos_europe' ? euStamp(local) : local;
    const member = r[o.customer_id!] === null ? null : String(r[o.customer_id!]);
    const payment = source === 'pos_europe' ? EU_TENDER[country]![r[o.payment!] as string]! : (r[o.payment!] as string);
    // Bucket for the hourly summary: the UTC hour from the café's local midnight.
    const zone = ZONES[cafeZone.get(store)!]!;
    const t0 = localToInstant(zone, day * 86400);
    const bucket = Math.floor((secondsOf(r[o.ordered_at!] as string) - t0) / 3600);
    const hk = `${store}|${day}|${bucket}`;
    const h = hourly.get(hk) ?? { tickets: 0, units: 0, net: 0 };
    h.tickets++;
    for (const ln of linesOf.get(id) ?? []) {
      const qty = ln[l.qty!] as number;
      h.units += qty;
      h.net += ln[l.net!] as number;
      const sku = ln[l.sku_id!] as number;
      d.rows.push([store, register(id, store), r[o.order_number!] as string, String(ln[l.line_no!]), stamp, skuOf.get(sku)!.code, describe(sku), String(qty), amount(ln[l.unit_price!] as number), amount(ln[l.discount!] as number), amount(ln[l.net!] as number), amount(ln[l.tax!] as number), cur, payment, member]);
      d.refs.push(`${id}:${ln[l.line_no!]}`);
      d.locals.push(local);
    }
    hourly.set(hk, h);
  }
  // Every source has a file every day it covers, rows or none.
  for (const day of days) for (const s of ['pos_americas', 'pos_europe', 'pos_apac', 'pos_hourly', 'web_orders', 'wholesale_orders', 'crm_customers'] as SourceId[]) draftOf(s, day);

  // The hourly summary: every café open that day, every hour of its local day as the wall clock labels it.
  const curOfCountry = new Map<string, string>();
  for (const r of read(core, 'countries').rows) curOfCountry.set(r[0] as string, r[4] as string);
  const openCafes = [...cafeOpen.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (const day of days) {
    const d = draftOf('pos_hourly', day);
    for (const [store, [opened, closed]] of openCafes) {
      if (opened > day || (closed !== null && closed < day)) continue;
      const zone = ZONES[cafeZone.get(store)!]!;
      const cur = curOfCountry.get(cafeCountry.get(store)!)!;
      const t0 = localToInstant(zone, day * 86400);
      const t1 = localToInstant(zone, (day + 1) * 86400);
      for (let k = 0; t0 + k * 3600 < t1; k++) {
        const t = t0 + k * 3600;
        const label = Math.floor((((t + offsetAt(zone, t) * 60) % 86400) + 86400) % 86400 / 3600);
        const h = hourly.get(`${store}|${day}|${k}`) ?? { tickets: 0, units: 0, net: 0 };
        d.rows.push([store, iso(day), label < 10 ? `0${label}` : String(label), String(h.tickets), String(h.units), money(h.net, placesOf(cur)), cur]);
        d.refs.push(`${store}|${iso(day)}|${k}`);
      }
    }
  }

  // Online orders by the UTC date they were placed.
  const webOrders = orders.rows.filter((r) => r[o.channel!] === 'online' && inWindow((r[o.ordered_at!] as string).slice(0, 10)));
  webOrders.sort((a, b) => ((a[o.ordered_at!] as string) < (b[o.ordered_at!] as string) ? -1 : (a[o.ordered_at!] as string) > (b[o.ordered_at!] as string) ? 1 : (a[o.order_id!] as number) - (b[o.order_id!] as number)));
  for (const r of webOrders) {
    const id = r[o.order_id!] as number;
    const cur = r[o.currency_code!] as string;
    const pl = placesOf(cur);
    const n = (minor: number) => (pl === 0 ? minor : new Num(money(minor, pl)));
    const cust = r[o.customer_id!] as number | null;
    const crow = cust === null ? null : customers.rows[customerAt.get(cust)!]!;
    const obj: JsonValue = {
      order: r[o.order_number!] as string,
      placed_at: r[o.ordered_at!] as string,
      shop: r[o.country_code!] as string,
      currency: cur,
      customer: crow === null ? null : { id: crow[customers.at.uuid!] as string, email: crow[customers.at.email!] as string },
      subscription: r[o.subscription_id!] as number | null,
      lines: (linesOf.get(id) ?? []).map((ln) => ({ sku: skuOf.get(ln[l.sku_id!] as number)!.code, qty: ln[l.qty!] as number, unit_price: n(ln[l.unit_price!] as number), discount: n(ln[l.discount!] as number), tax: n(ln[l.tax!] as number) })),
      subtotal: n(r[o.subtotal!] as number),
      discount: n(r[o.discount!] as number),
      tax: n(r[o.tax!] as number),
      total: n(r[o.total!] as number),
      payment: r[o.payment!] as string,
      dc: r[o.dc_id!] === null ? null : dcCode.get(r[o.dc_id!] as number)!,
    };
    const d = draftOf('web_orders', dayNum((r[o.ordered_at!] as string).slice(0, 10)));
    d.objects.push(obj);
    d.refs.push(String(id));
  }

  // Wholesale lines by the order's local date; the largest account in the United States with orders in the window
  // orders its coffee by the pound.
  const wholesale = orders.rows.filter((r) => r[o.channel!] === 'wholesale' && inWindow((r[o.ordered_local!] as string).slice(0, 10)));
  wholesale.sort((a, b) => (a[o.order_id!] as number) - (b[o.order_id!] as number));
  const ordering = [...new Set(wholesale.map((r) => r[o.account_id!] as number))].sort((a, b) => a - b);
  const pound = ordering.find((a) => accountOf.get(a)!.country === 'US') ?? null;
  const poundAccount = pound === null ? null : accountOf.get(pound)!.code;
  for (const r of wholesale) {
    const id = r[o.order_id!] as number;
    const acct = accountOf.get(r[o.account_id!] as number)!;
    const cur = r[o.currency_code!] as string;
    const pl = placesOf(cur);
    const day = dayNum((r[o.ordered_local!] as string).slice(0, 10));
    const d = draftOf('wholesale_orders', day);
    for (const ln of linesOf.get(id) ?? []) {
      const sku = skuOf.get(ln[l.sku_id!] as number)!;
      const dept = productOf.get(sku.product)!.category.slice(0, 2);
      const units = ln[l.qty!] as number;
      const perCase = !BAG_DEPARTMENTS.has(dept) || sku.content === null ? 1 : sku.content >= 1000 ? 6 : 12;
      let qty: string;
      let uom: string;
      if (acct.code === poundAccount && dept === 'CF' && sku.content !== null) {
        qty = fixed((units * sku.content) / 453.59237, 2);
        uom = 'LB';
      } else if (perCase > 1 && units % perCase === 0) {
        qty = String(units / perCase);
        uom = 'CS';
      } else {
        qty = String(units);
        uom = 'EA';
      }
      d.rows.push([acct.code, r[o.order_number!] as string, (r[o.ordered_local!] as string).slice(0, 10), String(ln[l.line_no!]), sku.code, qty, uom, String(perCase), money(ln[l.unit_price!] as number, pl), acct.discount, money(ln[l.net!] as number, pl), cur]);
      d.refs.push(`${id}:${ln[l.line_no!]}`);
    }
  }

  // The ERP's Monday snapshots: SKUs on sale, or discontinued in the last 90 days, at each country's price that day.
  const prices = read(core, 'prices');
  const pricesOf = new Map<number, (typeof prices.rows)[number][]>();
  for (const r of prices.rows) {
    const sku = r[prices.at.sku_id!] as number;
    let list = pricesOf.get(sku);
    if (!list) pricesOf.set(sku, (list = []));
    list.push(r);
  }
  const skuIds = [...skuOf.keys()].sort((a, b) => a - b);
  for (const day of days) {
    if (weekday(day) !== 1) continue;
    const s = iso(day);
    const back = iso(day - 90);
    const d = draftOf('erp_products', day);
    for (const id of skuIds) {
      const sku = skuOf.get(id)!;
      const p = productOf.get(sku.product)!;
      if (p.launched > s || (p.discontinued !== null && p.discontinued < back)) continue;
      const status = p.discontinued !== null && p.discontinued < s ? 'discontinued' : 'active';
      const inForce = (pricesOf.get(id) ?? []).filter((r) => (r[prices.at.valid_from!] as string) <= s && (r[prices.at.valid_to!] === null || (r[prices.at.valid_to!] as string) >= s));
      inForce.sort((a, b) => ((a[prices.at.country_code!] as string) < (b[prices.at.country_code!] as string) ? -1 : 1));
      for (const r of inForce) {
        const cur = r[prices.at.currency_code!] as string;
        d.rows.push([sku.code, sku.gtin, p.code, p.name, p.category, status, sku.content === null ? null : String(sku.content), String(sku.weight), r[prices.at.country_code!] as string, cur, money(r[prices.at.list_price!] as number, placesOf(cur)), r[prices.at.valid_from!] as string]);
        d.refs.push(`${id}:${r[prices.at.country_code!]}`);
      }
    }
  }

  // The warehouses' counts on the core's snapshot days.
  const inv = read(core, 'inventory');
  for (const r of inv.rows) {
    const s = r[inv.at.snapshot_on!] as string;
    if (!inWindow(s)) continue;
    const d = draftOf('wms_inventory', dayNum(s));
    const dc = dcCode.get(r[inv.at.dc_id!] as number)!;
    const sku = skuOf.get(r[inv.at.sku_id!] as number)!.code;
    d.rows.push([`${s}T04:00:00Z`, dc, sku, String(r[inv.at.on_hand!]), String(r[inv.at.on_order!])]);
    d.refs.push(`${s}|${r[inv.at.dc_id!]}|${r[inv.at.sku_id!]}`);
  }

  // The publisher's rates, against the euro, on its business days.
  const fx = read(core, 'fx_rates');
  const rateOn = new Map<string, number>();
  const currencies = new Set<string>();
  for (const r of fx.rows) {
    const s = r[fx.at.day!] as string;
    if (!inWindow(s)) continue;
    rateOn.set(`${s}|${r[fx.at.currency_code!]}`, Number(r[fx.at.per_usd!]));
    currencies.add(r[fx.at.currency_code!] as string);
  }
  const ORDER = ['USD', 'JPY', 'GBP', 'CHF', 'SEK', 'PLN', 'CAD', 'AUD', 'NZD', 'MXN'];
  const fxCurrencies = ORDER.filter((c) => c === 'USD' || currencies.has(c));
  for (const day of days) {
    if (!publishes(day)) continue;
    const s = iso(day);
    const eur = rateOn.get(`${s}|EUR`);
    if (eur === undefined) continue;
    const d = draftOf('fx_rates', day);
    d.header = ['Date', ...fxCurrencies];
    d.rows.push([s, ...fxCurrencies.map((c) => fixed(c === 'USD' ? 1 / eur : rateOn.get(`${s}|${c}`)! / eur, c === 'JPY' ? 2 : 4))]);
    d.refs.push(s);
  }

  return { world, from, to, days, drafts, cafeZone, cafeCountry, cafeOpen, poundAccount, fxCurrencies, closures };
}

/** The core customers as the CRM feed needs them. */
export interface CrmPerson {
  id: number;
  uuid: string;
  loyalty: string | null;
  email: string;
  name: string;
  phone: string;
  country: string;
  postal: string;
  optIn: boolean;
  joined: string;
}

export function crmPeople(core: MemorySink): CrmPerson[] {
  const c = read(core, 'customers');
  const a = c.at;
  return c.rows.map((r) => ({
    id: r[a.customer_id!] as number,
    uuid: r[a.uuid!] as string,
    loyalty: r[a.member!] === true ? String(r[a.customer_id!]) : null,
    email: r[a.email!] as string,
    name: r[a.name!] as string,
    phone: r[a.phone!] as string,
    country: r[a.country_code!] as string,
    postal: r[a.postal_code!] as string,
    optIn: r[a.marketing_consent!] === true,
    joined: r[a.joined_on!] as string,
  }));
}
