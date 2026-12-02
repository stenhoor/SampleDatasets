/**
 * The ML view (smaltml; smaltdf and smaltnb readers too): learning tasks built from the core. Each task is a table
 * (CSV, for smaltdb and smaltdf) and the same numbers as column-major, little-endian float64 files, the layout
 * smaltml's benchmarks read (smaltml bench/data.mjs) and numpy reads as `np.fromfile(path, '<f8').reshape(p, n).T`;
 * a fixed train/held-out split; the truth the generator knows; and two compare-safe variants of the features, since
 * smaltml's exact compare tests need them (smaltml ADR 0039, decision 3: single trees match node for node only where
 * no split ties; compare/run.py: boosted trees match split for split only where a column has at most 256 distinct
 * values): `tiefree` (ties broken by less than half the column's resolution, order kept) and `binned` (a column with
 * more than 256 distinct values cut into 256 bins by rank, equal values in one bin).
 *
 * Every feature is a whole number over a power of ten (its `places`), so the CSV's fixed-point text and the float64
 * file hold the same double. The tasks:
 * - churn: customers on a cutoff 180 days before the window's end, what they did before it, and whether their last
 *   purchase falls in the 90 days from it (truth_customers.left_on). Learnable because customers fade before they
 *   leave (days.ts, `fadeOf`).
 * - returns: order lines, what was known at sale and on delivery, whether (part of) the line came back, and the exact
 *   probability the generator drew that with (days.ts), so a model can be scored against the Bayes-optimal one.
 * - segments: customers' behaviour over the window, with the cluster each was drawn from (six), for k-means and
 *   Gaussian mixtures, or as a six-class problem.
 * - forecast: daily units of the busiest product series, with calendar, holiday, promotion, price and temperature
 *   features, the last 13 weeks held out, and the units the generator expected as the oracle.
 */
import { dayOf, iso, weekday, ymd, type Day } from '../calendar.ts';
import { DEPARTMENTS } from '../catalog.ts';
import { pow10 } from '../dmath.ts';
import { fixed, jsonValue, type Cell } from '../format.ts';
import { COUNTRY_BY_CODE, CURRENCIES } from '../geo.ts';
import { CLUSTERS } from '../people.ts';
import { ANCHOR_IDS } from '../products.ts';
import { keyOf, unit } from '../rng.ts';
import type { Column, ColumnType, Table } from '../schema.ts';
import { EVENT_DAY } from '../stories.ts';
import type { World } from '../world.ts';
import { col, read, toUsdCents, viewTable, type ViewContext } from './common.ts';

const V = 'ml';
/** Share of rows held out, by a keyed draw on the row's id (or its order's, or its customer's). */
const HELD_OUT = 0.25;

// ------------------------------------------------------------------ features and files

/** A feature: a column of the table and of the matrices. Values are whole numbers over 10^places. */
interface Feature {
  name: string;
  kind: 'count' | 'days' | 'rate' | 'share' | 'usd' | 'flag' | 'onehot' | 'code' | 'celsius';
  places: number;
  about: string;
  values: number[];
}

const feat = (name: string, kind: Feature['kind'], places: number, about: string): Feature => ({ name, kind, places, about, values: [] });
/** x rounded to whole multiples of 10^−places. */
const q = (x: number, places: number): number => Math.round(x * pow10(places)) / pow10(places);
const put = (f: Feature, x: number): void => {
  f.values.push(q(x, f.places));
};
const typeOf = (f: Feature): ColumnType => (f.places === 0 ? 'int' : `decimal(${f.places})`);
const cellOf = (f: Feature, i: number): Cell => (f.places === 0 ? f.values[i]! : fixed(f.values[i]!, f.places));
const columnsOf = (fs: readonly Feature[]): Column[] => fs.map((f) => col(f.name, typeOf(f), f.about));

/** Columns (each indexed by row) as one column-major little-endian float64 file, over the rows given, in order. */
function f64(columns: readonly (readonly number[])[], rows: readonly number[]): Uint8Array {
  const n = rows.length;
  const view = new DataView(new ArrayBuffer(n * columns.length * 8));
  columns.forEach((c, j) => {
    for (let i = 0; i < n; i++) view.setFloat64((j * n + i) * 8, c[rows[i]!]!, true);
  });
  return new Uint8Array(view.buffer);
}

/** Row indexes sorted by value, ties by a keyed draw, then by index: one order every engine agrees on. */
function byValue(values: readonly number[], tie: readonly number[]): number[] {
  return values.map((_, i) => i).sort((a, b) => values[a]! - values[b]! || tie[a]! - tie[b]! || a - b);
}

/**
 * A column with its ties broken: within each run of equal values, the k-th of m (in a keyed order) moves up by
 * k/(m + 1) of half the smallest gap between distinct values, so the order of distinct values holds and no two rows
 * tie. Throws if two rows would still tie (a guard: it doesn't happen at the tiers' sizes).
 */
function tieFree(values: readonly number[], places: number, order: readonly number[]): number[] {
  let gap = 1 / pow10(places);
  for (let k = 1; k < order.length; k++) {
    const d = values[order[k]!]! - values[order[k - 1]!]!;
    if (d > 0 && d < gap) gap = d;
  }
  const half = gap / 2;
  const out = values.slice();
  for (let s = 0; s < order.length; ) {
    let e = s;
    while (e + 1 < order.length && values[order[e + 1]!] === values[order[s]!]) e++;
    const m = e - s + 1;
    if (m > 1) for (let r = 0; r < m; r++) out[order[s + r]!] = values[order[s + r]!]! + ((r + 1) / (m + 1)) * half;
    s = e + 1;
  }
  // Along the same order the new values must rise strictly: then no two tie and the order of distinct values held.
  for (let k = 1; k < order.length; k++) if (!(out[order[k]!]! > out[order[k - 1]!]!)) throw new Error('tie-free column still ties');
  return out;
}

/** A column with at most 256 distinct values: as it is if it has no more, else its rank's bin (0 to 255), equal values in one bin. */
function binned(values: readonly number[], order: readonly number[]): number[] {
  if (new Set(values).size <= 256) return values.slice();
  const n = order.length;
  const out = new Array<number>(n);
  for (let s = 0; s < n; ) {
    let e = s;
    while (e + 1 < n && values[order[e + 1]!] === values[order[s]!]) e++;
    const bin = Math.floor((s * 256) / n);
    for (let k = s; k <= e; k++) out[order[k]!] = bin;
    s = e + 1;
  }
  return out;
}

/** Each column standardized by the mean and population standard deviation of the rows given (a constant column: 0). */
function standardized(columns: readonly (readonly number[])[], fitRows: readonly number[]): { columns: number[][]; mean: number[]; std: number[] } {
  const mean: number[] = [];
  const std: number[] = [];
  const out = columns.map((c) => {
    let s = 0;
    for (const i of fitRows) s += c[i]!;
    const m = fitRows.length ? s / fitRows.length : 0;
    let ss = 0;
    for (const i of fitRows) ss += (c[i]! - m) * (c[i]! - m);
    const sd = fitRows.length ? Math.sqrt(ss / fitRows.length) : 0;
    mean.push(m);
    std.push(sd);
    return c.map((x) => (sd > 0 ? (x - m) / sd : 0));
  });
  return { columns: out, mean, std };
}

const rate = (k: number, n: number): string => (n > 0 ? fixed(k / n, 4) : '0.0000');

/** The file entry meta.json gives a matrix. */
const matrix = (path: string, n: number, p: number, about: string) => ({ path, shape: [n, p], dtype: 'float64', order: 'column-major', endian: 'little', about });

const READ = {
  numpy: "np.fromfile(path, '<f8').reshape(p, n).T (column-major: column j is values j·n to j·n + n − 1)",
  csv: 'the table holds the same numbers: each feature is fixed-point text with its places, which parses to the double in the file',
};

/** Writes a table's rows in blocks. */
function writeRows(out: ViewContext['out'], t: Table, rows: Cell[][]): void {
  for (let i = 0; i < rows.length; i += 20000) out.table(V, t, rows.slice(i, i + 20000));
  if (rows.length === 0) out.table(V, t, []);
}

/** A keyed draw per row for breaking ties (stable across tiers for the same id). */
const tieKeys = (world: World, task: string, ids: readonly number[]): number[] => ids.map((id) => keyOf(world.seed, V, task, 'tie', id));

/** The X files of a task: realistic, tie-free and binned, for train and test. */
function writeX(ctx: ViewContext, task: string, fs: readonly Feature[], tie: readonly number[], train: readonly number[], test: readonly number[], variants: boolean): Record<string, ReturnType<typeof matrix>> {
  const cols = fs.map((f) => f.values);
  const p = fs.length;
  const files: Record<string, ReturnType<typeof matrix>> = {};
  const emit = (name: string, columns: readonly (readonly number[])[], rows: readonly number[], about: string) => {
    ctx.out.file(`${V}/${task}/${name}.f64`, f64(columns, rows));
    files[name] = matrix(`${name}.f64`, rows.length, p, about);
  };
  emit('X_train', cols, train, 'Features of the training rows, in the order `features` lists them.');
  emit('X_test', cols, test, 'Features of the held-out rows.');
  if (variants) {
    const orders = fs.map((f) => byValue(f.values, tie));
    const tf = fs.map((f, j) => tieFree(f.values, f.places, orders[j]!));
    const bn = fs.map((f, j) => binned(f.values, orders[j]!));
    emit('X_train.tiefree', tf, train, 'Ties broken, order kept: for single trees matched node for node.');
    emit('X_test.tiefree', tf, test, 'The held-out rows, ties broken the same way.');
    emit('X_train.binned', bn, train, 'At most 256 distinct values a column (rank bins from all rows): for boosted trees matched split for split.');
    emit('X_test.binned', bn, test, 'The held-out rows, binned the same way.');
  }
  return files;
}

function vector(ctx: ViewContext, task: string, name: string, values: readonly number[], rows: readonly number[], about: string) {
  ctx.out.file(`${V}/${task}/${name}.f64`, f64([values], rows));
  return matrix(`${name}.f64`, rows.length, 1, about);
}

const featureMeta = (fs: readonly Feature[]) => fs.map((f, j) => ({ index: j, name: f.name, kind: f.kind, places: f.places, about: f.about }));

// ------------------------------------------------------------------ orders, read once

const DEPT = new Map(DEPARTMENTS.map((d, i) => [d.id, i] as const));
const ND = DEPARTMENTS.length;
const CHANNELS = ['cafe', 'online', 'wholesale'] as const;

/** Every order in compact columns, and each line's order (orders and their lines are written in the same order). */
interface Orders {
  n: number;
  id: number[];
  customer: Int32Array;
  day: Int32Array;
  hour: Uint8Array;
  wd: Uint8Array;
  channel: Uint8Array;
  /** Ex-tax value, US cents (rounded). */
  usd: Float64Array;
  lines: Uint16Array;
  /** Units a department, ND per order. */
  units: Float64Array;
  lineOrder: Int32Array;
}

const dateOf = (s: string): Day => dayOf(Number(s.slice(0, 4)), Number(s.slice(5, 7)), Number(s.slice(8, 10)));

function ordersOf(world: World, core: ViewContext['core']): Orders {
  const o = read(core, 'orders');
  const ln = read(core, 'order_lines');
  const n = o.rows.length;
  const d: Orders = {
    n,
    id: new Array<number>(n),
    customer: new Int32Array(n),
    day: new Int32Array(n),
    hour: new Uint8Array(n),
    wd: new Uint8Array(n),
    channel: new Uint8Array(n),
    usd: new Float64Array(n),
    lines: new Uint16Array(n),
    units: new Float64Array(n * ND),
    lineOrder: new Int32Array(ln.rows.length),
  };
  o.rows.forEach((r, i) => {
    const local = r[o.at.ordered_local!] as string;
    const day = dateOf(local);
    const country = r[o.at.country_code!] as string;
    const cur = r[o.at.currency_code!] as string;
    const exTax = (r[o.at.subtotal!] as number) - (r[o.at.discount!] as number) - (COUNTRY_BY_CODE[country]!.tax === 'included' ? (r[o.at.tax!] as number) : 0);
    d.id[i] = r[o.at.order_id!] as number;
    d.customer[i] = (r[o.at.customer_id!] as number | null) ?? -1;
    d.day[i] = day;
    d.hour[i] = Number(local.slice(11, 13));
    d.wd[i] = weekday(day);
    d.channel[i] = CHANNELS.indexOf(r[o.at.channel!] as (typeof CHANNELS)[number]);
    d.usd[i] = Math.round(toUsdCents(world, exTax, cur, day, CURRENCIES[cur]!.places));
  });
  let p = 0;
  ln.rows.forEach((r, j) => {
    const id = r[ln.at.order_id!] as number;
    while (p < n && d.id[p] !== id) p++;
    if (p === n) throw new Error(`order line ${j} (order ${id}) out of the orders' order`);
    d.lineOrder[j] = p;
    d.lines[p]!++;
    const dept = DEPT.get(world.skus[(r[ln.at.sku_id!] as number) - 1]!.product.leaf.department)!;
    d.units[p * ND + dept]! += r[ln.at.qty!] as number;
  });
  return d;
}

/** Customers by id: the table's row of each. */
function customersOf(core: ViewContext['core']) {
  const c = read(core, 'customers');
  const t = read(core, 'truth_customers');
  const max = c.rows.reduce((m, r) => Math.max(m, r[c.at.customer_id!] as number), 0);
  const row = new Int32Array(max + 1).fill(-1);
  c.rows.forEach((r, i) => (row[r[c.at.customer_id!] as number] = i));
  const truth = new Int32Array(max + 1).fill(-1);
  t.rows.forEach((r, i) => (truth[r[t.at.customer_id!] as number] = i));
  return { c, t, max, row, truth };
}

// ------------------------------------------------------------------ churn

const CHURN_HORIZON = 90;
const CHURN_CUTOFF_BEFORE_END = 180;
/**
 * The cutoff: the day the loyalty programme changed (stories.ts loyalty-change, 2024-11-01), where the window has a
 * half-year before it and the horizon after it, else 180 days before the window's end. On that day a third of the
 * weekend treats who joined before it start to leave within 110 days (people.ts), on top of every customer's fade.
 */
function churnCutoff(world: World): { day: Day; why: string } {
  const change = EVENT_DAY['loyalty-change']!;
  if (change - 180 >= world.from && change + CHURN_HORIZON <= world.to) return { day: change, why: 'the loyalty programme’s change (stories.ts loyalty-change): about a third of the weekend treats who joined before it leave in the 5 to 110 days after it (people.ts), on top of every customer’s fade' };
  return { day: world.to - CHURN_CUTOFF_BEFORE_END, why: `${CHURN_CUTOFF_BEFORE_END} days before the window's end (the window doesn't hold the loyalty programme's change with half a year before it)` };
}
/** Orders in the year before the cutoff a customer needs to be in the task (repeat customers: with fewer, leaving barely shows). */
const CHURN_MIN_ORDERS = 2;

const CHURN_LEAD: Column[] = [
  col('customer_id', 'int', 'Customer (a group id for cross-validation).', { ref: 'customers.customer_id' }),
  col('split', 'text', 'train or test (stratified by label, by a keyed draw on the customer id).', { values: ['train', 'test'] }),
  col('left_90', 'int', 'Label: 1 if their last purchase (truth_customers.left_on) falls in the 90 days from the cutoff.'),
  col('country_code', 'text', 'Country (text: encode it to use it).'),
  col('segment', 'text', 'Segment (one-hot in the features).'),
  col('home_cafe_id', 'int', 'Home café, empty for an online customer.', { nullable: true }),
];
const CHURN_TRUTH: Column[] = [
  col('truth_cluster', 'text', 'Truth, not a feature: the behaviour cluster they were drawn from.'),
  col('truth_left_on', 'date', 'Truth, not a feature: their last purchase day.', { nullable: true }),
  col('truth_days_to_leave', 'int', 'Truth, not a feature: left_on minus the cutoff.', { nullable: true }),
];
function churnFeatures(): Feature[] {
  return [
    feat('recency_days', 'days', 0, 'Days from their last order before the cutoff to the cutoff.'),
    feat('orders_365', 'count', 0, 'Orders in the 365 days before the cutoff.'),
    feat('orders_90', 'count', 0, 'Orders in the 90 days before the cutoff.'),
    feat('rate_90', 'rate', 4, 'Orders a week over the 90 days before the cutoff (from when they joined, if later).'),
    feat('rate_prior', 'rate', 4, 'Orders a week from 365 to 90 days before the cutoff (rate_90 where that is under 28 days).'),
    feat('trend', 'rate', 4, 'rate_90 minus rate_prior.'),
    feat('overdue', 'rate', 4, 'Orders they would usually have made since their last one: recency_days × rate_prior ÷ 7.'),
    feat('spend_365_usd', 'usd', 2, 'Ex-tax spend in the 365 days before the cutoff, US dollars.'),
    feat('tenure_days', 'days', 0, 'Days from joining to the cutoff.'),
    feat('cafe_share', 'share', 4, 'Share of their orders (before the cutoff) that were café tickets.'),
    feat('online_share', 'share', 4, 'Share that were online orders.'),
    feat('tea_share', 'share', 4, 'Share of their units that were tea.'),
    feat('gear_share', 'share', 4, 'Share of their units that were brewing equipment or drinkware.'),
    feat('weekend_share', 'share', 4, 'Share of their orders on a Saturday or Sunday (local).'),
    feat('basket_lines', 'rate', 4, 'Lines an order.'),
    feat('basket_usd', 'usd', 2, 'Ex-tax US dollars an order.'),
    feat('subscribed', 'flag', 0, '1 if a subscription was running on the cutoff.'),
    feat('home_closed', 'flag', 0, '1 if their home café had closed before the cutoff.'),
    feat('member', 'flag', 0, '1 if in the loyalty programme.'),
    feat('marketing', 'flag', 0, '1 if they agreed to marketing.'),
    feat('referred', 'flag', 0, '1 if another customer referred them.'),
    feat('seg_consumer', 'onehot', 0, 'Segment Consumer.'),
    feat('seg_small_business', 'onehot', 0, 'Segment Small Business.'),
    feat('seg_corporate', 'onehot', 0, 'Segment Corporate.'),
  ];
}
export const CHURN = viewTable('ml_churn', 'Churn: customers on a cutoff day (the loyalty programme’s change), what they did before it, and whether their last purchase falls in the 90 days from it.', 'a customer on the cutoff', ['customer_id'], [...CHURN_LEAD, ...columnsOf(churnFeatures()), ...CHURN_TRUTH]);

function churnTask(ctx: ViewContext, ord: Orders): void {
  const { world, core, out } = ctx;
  const cutoff = churnCutoff(world);
  const cut = cutoff.day;
  const cs = customersOf(core);
  const N = cs.max + 1;
  const last = new Int32Array(N).fill(-1);
  const all = new Int32Array(N);
  const n365 = new Int32Array(N);
  const n90 = new Int32Array(N);
  const nPrior = new Int32Array(N);
  const spend365 = new Float64Array(N);
  const cafe = new Int32Array(N);
  const online = new Int32Array(N);
  const weekend = new Int32Array(N);
  const lines = new Int32Array(N);
  const usd = new Float64Array(N);
  const units = new Float64Array(N * ND);
  for (let i = 0; i < ord.n; i++) {
    const c = ord.customer[i]!;
    const day = ord.day[i]!;
    if (c < 0 || day >= cut) continue;
    all[c]!++;
    if (day > last[c]!) last[c] = day;
    if (day >= cut - 365) {
      n365[c]!++;
      spend365[c]! += ord.usd[i]!;
      if (day >= cut - 90) n90[c]!++;
      else nPrior[c]!++;
    }
    if (ord.channel[i] === 0) cafe[c]!++;
    else if (ord.channel[i] === 1) online[c]!++;
    if (ord.wd[i]! >= 6) weekend[c]!++;
    lines[c]! += ord.lines[i]!;
    usd[c]! += ord.usd[i]!;
    for (let k = 0; k < ND; k++) units[c * ND + k]! += ord.units[i * ND + k]!;
  }
  const subs = read(core, 'subscriptions');
  const subscribed = new Uint8Array(N);
  const cutIso = iso(cut);
  for (const r of subs.rows) {
    const ended = r[subs.at.ended_on!] as string | null;
    if ((r[subs.at.started_on!] as string) <= cutIso && (ended === null || ended >= cutIso)) subscribed[r[subs.at.customer_id!] as number] = 1;
  }
  const fs = churnFeatures();
  const F = Object.fromEntries(fs.map((f) => [f.name, f])) as Record<string, Feature>;
  const ids: number[] = [];
  const label: number[] = [];
  const lead: Cell[][] = [];
  const truth: Cell[][] = [];
  const { c: cust, t: told } = cs;
  const TE = DEPT.get('TE')!;
  const EQ = DEPT.get('EQ')!;
  const DW = DEPT.get('DW')!;
  for (const r of cust.rows) {
    const id = r[cust.at.customer_id!] as number;
    const joined = dateOf(r[cust.at.joined_on!] as string);
    const tr = told.rows[cs.truth[id]!]!;
    const leftIso = tr[told.at.left_on!] as string | null;
    const left = leftIso === null ? null : dateOf(leftIso);
    if (joined > cut - 30 || (left !== null && left < cut) || n365[id]! < CHURN_MIN_ORDERS) continue;
    const y = left !== null && left < cut + CHURN_HORIZON ? 1 : 0;
    const from = Math.max(joined, world.from);
    const e90 = cut - Math.max(cut - 90, from);
    const ePrior = cut - 90 - Math.max(cut - 365, from);
    const rate90 = (n90[id]! / Math.max(1, e90)) * 7;
    const ratePrior = ePrior >= 28 ? (nPrior[id]! / ePrior) * 7 : rate90;
    const u = (k: number) => units[id * ND + k]!;
    const totalUnits = DEPARTMENTS.reduce((s, _, k) => s + u(k), 0);
    const home = r[cust.at.home_cafe_id!] as number | null;
    const homeCafe = home === null ? null : world.net.cafes[home - 1]!;
    const segment = r[cust.at.segment!] as string;
    put(F.recency_days!, cut - last[id]!);
    put(F.orders_365!, n365[id]!);
    put(F.orders_90!, n90[id]!);
    put(F.rate_90!, rate90);
    put(F.rate_prior!, ratePrior);
    put(F.trend!, q(rate90, 4) - q(ratePrior, 4));
    put(F.overdue!, ((cut - last[id]!) * ratePrior) / 7);
    put(F.spend_365_usd!, spend365[id]! / 100);
    put(F.tenure_days!, cut - joined);
    put(F.cafe_share!, cafe[id]! / all[id]!);
    put(F.online_share!, online[id]! / all[id]!);
    put(F.tea_share!, totalUnits > 0 ? u(TE) / totalUnits : 0);
    put(F.gear_share!, totalUnits > 0 ? (u(EQ) + u(DW)) / totalUnits : 0);
    put(F.weekend_share!, weekend[id]! / all[id]!);
    put(F.basket_lines!, lines[id]! / all[id]!);
    put(F.basket_usd!, usd[id]! / all[id]! / 100);
    put(F.subscribed!, subscribed[id]!);
    put(F.home_closed!, homeCafe !== null && homeCafe.closed !== null && homeCafe.closed < cut ? 1 : 0);
    put(F.member!, r[cust.at.member!] ? 1 : 0);
    put(F.marketing!, r[cust.at.marketing_consent!] ? 1 : 0);
    put(F.referred!, r[cust.at.referred_by!] !== null ? 1 : 0);
    put(F.seg_consumer!, segment === 'Consumer' ? 1 : 0);
    put(F.seg_small_business!, segment === 'Small Business' ? 1 : 0);
    put(F.seg_corporate!, segment === 'Corporate' ? 1 : 0);
    ids.push(id);
    label.push(y);
    lead.push([id, null, y, r[cust.at.country_code!] as string, segment, home]);
    truth.push([tr[told.at.cluster!] as string, leftIso, left === null ? null : left - cut]);
  }
  const { train, test, held } = stratified(world, 'churn', ids, label);
  const rows = lead.map((l, i) => {
    l[1] = held[i] ? 'test' : 'train';
    return [...l, ...fs.map((f) => cellOf(f, i)), ...truth[i]!];
  });
  writeRows(out, CHURN, rows);
  const files = writeX(ctx, 'churn', fs, tieKeys(world, 'churn', ids), train, test, true);
  files.y_train = vector(ctx, 'churn', 'y_train', label, train, 'Label left_90 of the training rows (0 or 1).');
  files.y_test = vector(ctx, 'churn', 'y_test', label, test, 'Label of the held-out rows.');
  const pos = (rs: readonly number[]) => rs.reduce((s, i) => s + label[i]!, 0);
  out.file(
    `${V}/churn/meta.json`,
    jsonValue({
      task: 'churn',
      kind: 'binary classification',
      about: 'Customers on a cutoff day, what they did before it, and whether their last purchase falls in the 90 days from it.',
      cutoff: cutIso,
      cutoff_why: cutoff.why,
      horizon_days: CHURN_HORIZON,
      population: `customers who joined at least 30 days before the cutoff, made at least ${CHURN_MIN_ORDERS} orders in the 365 days before it, and had not made their last purchase before it (truth_customers.left_on)`,
      label: { name: 'left_90', definition: 'left_on is on or after the cutoff and less than 90 days after it', positives: { train: pos(train), test: pos(test) }, rate: { train: rate(pos(train), train.length), test: rate(pos(test), test.length) } },
      rows: { train: train.length, test: test.length },
      split: `stratified by label: in each class, customers ordered by a keyed draw (rng.ts keyOf(seed, 'ml', 'churn', 'split', id)), the first ${fixed(HELD_OUT, 2)} of them held out (at least one on each side)`,
      groups: 'customer_id (one row a customer)',
      features: featureMeta(fs),
      files,
      truth: ['truth_cluster, truth_left_on and truth_days_to_leave in the table (not features)', 'the generator fades a customer for the 180 days before left_on, down to 0.15 as many visits and orders (days.ts fadeOf): the signal to find'],
      read: READ,
    }),
  );
}

function isTest(world: World, task: string, id: number): boolean {
  return unit(keyOf(world.seed, V, task, 'split', id)) < HELD_OUT;
}
function splitBy(world: World, task: string, ids: readonly number[]): { train: number[]; test: number[] } {
  const train: number[] = [];
  const test: number[] = [];
  ids.forEach((id, i) => (isTest(world, task, id) ? test : train).push(i));
  return { train, test };
}

/**
 * A split stratified by label: within each class, rows in a keyed order, the first round(n × 0.25) held out (at least
 * one, and at least one kept, where a class has two rows or more), so a small tier's rare class is on both sides.
 */
function stratified(world: World, task: string, ids: readonly number[], label: readonly number[]): { train: number[]; test: number[]; held: Uint8Array } {
  const held = new Uint8Array(ids.length);
  const draw = ids.map((id) => keyOf(world.seed, V, task, 'split', id));
  for (const k of [...new Set(label)].sort((a, b) => a - b)) {
    const rows = ids.map((_, i) => i).filter((i) => label[i] === k).sort((a, b) => draw[a]! - draw[b]! || ids[a]! - ids[b]!);
    const n = rows.length;
    const take = n < 2 ? 0 : Math.min(n - 1, Math.max(1, Math.round(n * HELD_OUT)));
    for (let r = 0; r < take; r++) held[rows[r]!] = 1;
  }
  const train: number[] = [];
  const test: number[] = [];
  ids.forEach((_, i) => (held[i] ? test : train).push(i));
  return { train, test, held };
}

// ------------------------------------------------------------------ returns

/** Lines a tier's returns task keeps at most (a keyed sample of the lines whose return would have been seen). */
const RETURNS_ROWS: Record<string, number> = { xs: 1e9, s: 20000, m: 200000, l: 400000, xl: 400000 };
/** Returns land 2 to 30 days after delivery (days.ts): a line delivered later than this before the end may not show its. */
const RETURN_SEEN = 30;

const RETURNS_LEAD: Column[] = [
  col('order_id', 'int', 'Order.', { ref: 'orders.order_id' }),
  col('line_no', 'int', 'Line.'),
  col('split', 'text', 'train or test (a keyed draw on the order id: an order’s lines stay together).', { values: ['train', 'test'] }),
  col('returned', 'int', 'Label: 1 if (part of) the line came back (returns).'),
  col('customer_id', 'int', 'Customer, empty for an anonymous café ticket (a group id).', { nullable: true }),
  col('product_id', 'int', 'Product (a group id; high cardinality).', { ref: 'products.product_id' }),
  col('sku_id', 'int', 'SKU.', { ref: 'skus.sku_id' }),
  col('channel', 'text', 'Channel (one-hot in the features).'),
  col('country_code', 'text', 'Country (text: encode it to use it).'),
  col('department', 'text', 'Department (one-hot in the features).'),
  col('category_id', 'text', 'Leaf category.'),
];
const RETURNS_TRUTH: Column[] = [
  col('truth_probability', 'decimal(6)', 'Truth, not a feature: the probability the generator drew the return with (days.ts).'),
  col('return_reason', 'text', 'Outcome, not a feature: why it came back.', { nullable: true }),
  col('return_qty', 'int', 'Outcome, not a feature: units that came back.', { nullable: true }),
];
function returnsFeatures(): Feature[] {
  return [
    feat('ch_cafe', 'onehot', 0, 'Channel café.'),
    feat('ch_online', 'onehot', 0, 'Channel online.'),
    feat('ch_wholesale', 'onehot', 0, 'Channel wholesale.'),
    ...DEPARTMENTS.map((d) => feat(`dept_${d.id}`, 'onehot', 0, `Department ${d.name}.`)),
    feat('unit_price_usd', 'usd', 2, 'List price a unit as paid (VAT in where the country includes it), US dollars.'),
    feat('qty', 'count', 0, 'Units on the line.'),
    feat('discount_share', 'share', 4, 'Discount over the line’s list value.'),
    feat('promo', 'flag', 0, '1 if a promotion applied.'),
    feat('product_age_days', 'days', 0, 'Days the product had been on sale.'),
    feat('days_late', 'days', 0, 'Days the delivery came after the promised day (known on delivery; 0 for café tickets and wholesale).'),
    feat('identified', 'flag', 0, '1 if the customer is known.'),
    feat('month', 'code', 0, 'Month of the sale, 1 to 12.'),
    feat('weekday', 'code', 0, 'ISO weekday of the sale, 1 to 7.'),
    feat('leaf_rate', 'share', 4, 'The leaf category’s usual share of units returned (catalogue knowledge).'),
  ];
}
export const RETURNS = viewTable('ml_returns', 'Returns: order lines (a keyed sample), what was known at sale and on delivery, whether the line came back, and the probability the generator drew that with.', 'an order line', ['order_id', 'line_no'], [...RETURNS_LEAD, ...columnsOf(returnsFeatures()), ...RETURNS_TRUTH]);

function returnsTask(ctx: ViewContext, ord: Orders): void {
  const { world, core, out } = ctx;
  const ln = read(core, 'order_lines');
  const o = read(core, 'orders');
  const sh = read(core, 'shipments');
  const rt = read(core, 'returns');
  const late = new Map<number, number>();
  for (const r of sh.rows) if (r[sh.at.kind!] === 'customer') late.set(r[sh.at.order_id!] as number, dateOf(r[sh.at.delivered_on!] as string) - dateOf(r[sh.at.expected_on!] as string));
  const back = new Map<string, { qty: number; reason: string }>();
  for (const r of rt.rows) {
    const k = `${r[rt.at.order_id!]}|${r[rt.at.line_no!]}`;
    const e = back.get(k);
    if (e) e.qty += r[rt.at.qty!] as number;
    else back.set(k, { qty: r[rt.at.qty!] as number, reason: r[rt.at.reason!] as string });
  }
  const seenBy = world.to - RETURN_SEEN;
  const baseOf = (oi: number): Day => {
    const delivered = o.rows[oi]![o.at.delivered_on!] as string | null;
    return delivered === null ? ord.day[oi]! : dateOf(delivered);
  };
  const eligible = (j: number): boolean => {
    const src = world.skus[(ln.rows[j]![ln.at.sku_id!] as number) - 1]!.product.leaf.source;
    return src !== 'menu' && src !== 'service' && baseOf(ord.lineOrder[j]!) <= seenBy;
  };
  let count = 0;
  for (let j = 0; j < ln.rows.length; j++) if (eligible(j)) count++;
  const keep = Math.min(1, (RETURNS_ROWS[world.tier.name] ?? 200000) / Math.max(1, count));
  const kettle = ANCHOR_IDS['cobalt-kettle']!;
  const nimbus = ANCHOR_IDS['nimbus-pod']!;
  const recall = EVENT_DAY['kettle-recall']!;
  const fs = returnsFeatures();
  const F = Object.fromEntries(fs.map((f) => [f.name, f])) as Record<string, Feature>;
  const orderIds: number[] = [];
  const lineNos: number[] = [];
  const label: number[] = [];
  const prob: number[] = [];
  const lead: Cell[][] = [];
  const tail: Cell[][] = [];
  for (let j = 0; j < ln.rows.length; j++) {
    if (!eligible(j)) continue;
    const r = ln.rows[j]!;
    const oi = ord.lineOrder[j]!;
    const orderId = ord.id[oi]!;
    const lineNo = r[ln.at.line_no!] as number;
    if (keep < 1 && !(unit(keyOf(world.seed, V, 'returns', 'pick', orderId, lineNo)) < keep)) continue;
    const orow = o.rows[oi]!;
    const sku = world.skus[(r[ln.at.sku_id!] as number) - 1]!;
    const p = sku.product;
    const channel = CHANNELS[ord.channel[oi]!]!;
    const day = ord.day[oi]!;
    const lateBy = late.get(orderId) ?? 0;
    // The generator's draw (days.ts writeOrder): a recall window for the kettle, else the leaf's rate scaled.
    let pr = p.leaf.returns * (1.6 - p.quality) * (p.id === nimbus ? 2.2 : 1) * (lateBy > 2 ? 2 : 1);
    if (channel === 'cafe') pr *= 0.4;
    const normal = Math.min(1, Math.max(0, pr));
    const pTrue = p.id === kettle && day >= recall - 105 && day < recall ? 0.35 + 0.65 * normal : normal;
    const qty = r[ln.at.qty!] as number;
    const unitPrice = r[ln.at.unit_price!] as number;
    const cur = orow[o.at.currency_code!] as string;
    const ret = back.get(`${orderId}|${lineNo}`);
    put(F.ch_cafe!, channel === 'cafe' ? 1 : 0);
    put(F.ch_online!, channel === 'online' ? 1 : 0);
    put(F.ch_wholesale!, channel === 'wholesale' ? 1 : 0);
    for (const d of DEPARTMENTS) put(F[`dept_${d.id}`]!, p.leaf.department === d.id ? 1 : 0);
    put(F.unit_price_usd!, toUsdCents(world, unitPrice, cur, day, CURRENCIES[cur]!.places) / 100);
    put(F.qty!, qty);
    put(F.discount_share!, qty * unitPrice > 0 ? (r[ln.at.discount!] as number) / (qty * unitPrice) : 0);
    put(F.promo!, r[ln.at.promo_id!] !== null ? 1 : 0);
    put(F.product_age_days!, day - p.launch);
    put(F.days_late!, lateBy);
    put(F.identified!, ord.customer[oi]! >= 0 ? 1 : 0);
    put(F.month!, ymd(day)[1]);
    put(F.weekday!, ord.wd[oi]!);
    put(F.leaf_rate!, p.leaf.returns);
    orderIds.push(orderId);
    lineNos.push(lineNo);
    label.push(ret ? 1 : 0);
    prob.push(pTrue);
    lead.push([orderId, lineNo, isTest(world, 'returns', orderId) ? 'test' : 'train', ret ? 1 : 0, ord.customer[oi]! >= 0 ? ord.customer[oi]! : null, p.id, sku.id, channel, orow[o.at.country_code!] as string, p.leaf.department, p.leaf.id]);
    tail.push([fixed(pTrue, 6), ret?.reason ?? null, ret?.qty ?? null]);
  }
  const { train, test } = splitBy(world, 'returns', orderIds);
  writeRows(out, RETURNS, lead.map((l, i) => [...l, ...fs.map((f) => cellOf(f, i)), ...tail[i]!]));
  const tie = orderIds.map((id, i) => keyOf(world.seed, V, 'returns', 'tie', id, lineNos[i]!));
  const files = writeX(ctx, 'returns', fs, tie, train, test, true);
  files.y_train = vector(ctx, 'returns', 'y_train', label, train, 'Label returned of the training rows (0 or 1).');
  files.y_test = vector(ctx, 'returns', 'y_test', label, test, 'Label of the held-out rows.');
  files.p_train = vector(ctx, 'returns', 'p_train', prob, train, 'The true probability of each training row’s return (exact; the CSV rounds it to 6 places).');
  files.p_test = vector(ctx, 'returns', 'p_test', prob, test, 'The true probability of each held-out row’s return.');
  const pos = (rs: readonly number[]) => rs.reduce((s, i) => s + label[i]!, 0);
  out.file(
    `${V}/returns/meta.json`,
    jsonValue({
      task: 'returns',
      kind: 'binary classification (imbalanced), with the true probabilities',
      about: 'Order lines, what was known at sale and on delivery, whether (part of) the line came back, and the probability the generator drew that with.',
      population: `lines of goods (not café menu items or services) delivered, or sold over the counter, at least ${RETURN_SEEN} days before the window's end, so their return would be in the data; ${keep < 1 ? `a keyed sample of ${fixed(keep, 6)} of the ${count}` : `all ${count}`}`,
      label: { name: 'returned', definition: 'a row in returns for the line (any quantity, any reason, recalls included)', positives: { train: pos(train), test: pos(test) }, rate: { train: rate(pos(train), train.length), test: rate(pos(test), test.length) } },
      rows: { train: train.length, test: test.length },
      split: `test where a keyed draw on the order id is under ${fixed(HELD_OUT, 2)}: an order's lines stay together`,
      groups: 'customer_id (empty for anonymous tickets), product_id',
      features: featureMeta(fs),
      files,
      truth: {
        probability: 'truth_probability in the table, p_train and p_test as files: min(1, leaf.returns × (1.6 − quality) × (2.2 for the Nimbus pod) × (2 if more than 2 days late) × (0.4 in a café)); a kettle sold in the 105 days before the recall (2024-09-16) is recalled with probability 0.35 first, so 0.35 + 0.65 × that',
        hidden: 'each product’s quality (truth_products.quality) is not a feature: product_id lets a model learn it',
        bayes: 'scoring the true probabilities gives the best log loss and AUC any model can reach on these features plus the product',
      },
      read: READ,
    }),
  );
}

// ------------------------------------------------------------------ segments

const SEGMENT_MIN_ORDERS = 4;

function segmentFeatures(): Feature[] {
  return [
    feat('cafe_visits_week', 'rate', 4, 'Café tickets a week while a customer in the window.'),
    feat('online_orders_year', 'rate', 4, 'Online orders a year while a customer in the window.'),
    feat('coffee_share', 'share', 4, 'Share of units that were coffee.'),
    feat('tea_share', 'share', 4, 'Share of units that were tea.'),
    feat('gear_share', 'share', 4, 'Share of units that were brewing equipment or drinkware.'),
    feat('gift_share', 'share', 4, 'Share of units that were gifts or subscriptions.'),
    feat('menu_share', 'share', 4, 'Share of units that were café menu items.'),
    feat('weekend_share', 'share', 4, 'Share of orders on a Saturday or Sunday (local).'),
    feat('morning_share', 'share', 4, 'Share of orders before 11:00 local.'),
    feat('december_share', 'share', 4, 'Share of orders in December.'),
    feat('basket_usd', 'usd', 2, 'Ex-tax US dollars an order.'),
    feat('basket_lines', 'rate', 4, 'Lines an order.'),
  ];
}
export const SEGMENTS = viewTable('ml_segments', 'Segments: customers’ behaviour over the window, with the cluster each was drawn from.', 'a customer', ['customer_id'], [
  col('customer_id', 'int', 'Customer.', { ref: 'customers.customer_id' }),
  col('split', 'text', 'train or test (stratified by cluster, by a keyed draw on the customer id), for the six-class problem.', { values: ['train', 'test'] }),
  col('cluster', 'int', 'Label: the cluster index, 0 to 5, in the order truth_customers lists them (meta.json names them).'),
  col('cluster_name', 'text', 'The cluster’s name.', { values: CLUSTERS }),
  col('orders', 'int', 'Orders in the window.'),
  ...columnsOf(segmentFeatures()),
]);

function segmentsTask(ctx: ViewContext, ord: Orders): void {
  const { world, core, out } = ctx;
  const cs = customersOf(core);
  const N = cs.max + 1;
  const all = new Int32Array(N);
  const cafe = new Int32Array(N);
  const online = new Int32Array(N);
  const weekend = new Int32Array(N);
  const morning = new Int32Array(N);
  const december = new Int32Array(N);
  const lines = new Int32Array(N);
  const usd = new Float64Array(N);
  const units = new Float64Array(N * ND);
  for (let i = 0; i < ord.n; i++) {
    const c = ord.customer[i]!;
    if (c < 0) continue;
    all[c]!++;
    if (ord.channel[i] === 0) cafe[c]!++;
    else if (ord.channel[i] === 1) online[c]!++;
    if (ord.wd[i]! >= 6) weekend[c]!++;
    if (ord.hour[i]! < 11) morning[c]!++;
    if (ymd(ord.day[i]!)[1] === 12) december[c]!++;
    lines[c]! += ord.lines[i]!;
    usd[c]! += ord.usd[i]!;
    for (let k = 0; k < ND; k++) units[c * ND + k]! += ord.units[i * ND + k]!;
  }
  const fs = segmentFeatures();
  const F = Object.fromEntries(fs.map((f) => [f.name, f])) as Record<string, Feature>;
  const ids: number[] = [];
  const label: number[] = [];
  const lead: Cell[][] = [];
  const { c: cust, t: told } = cs;
  const dept = (id: number, k: string) => units[id * ND + DEPT.get(k)!]!;
  for (const r of cust.rows) {
    const id = r[cust.at.customer_id!] as number;
    if (all[id]! < SEGMENT_MIN_ORDERS) continue;
    const tr = told.rows[cs.truth[id]!]!;
    const leftIso = tr[told.at.left_on!] as string | null;
    const start = Math.max(world.from, dateOf(r[cust.at.joined_on!] as string));
    const end = Math.min(world.to, leftIso === null ? world.to : dateOf(leftIso));
    const days = Math.max(7, end - start + 1);
    const totalUnits = DEPARTMENTS.reduce((s, d) => s + dept(id, d.id), 0);
    const share = (x: number) => (totalUnits > 0 ? x / totalUnits : 0);
    put(F.cafe_visits_week!, (cafe[id]! / days) * 7);
    put(F.online_orders_year!, (online[id]! / days) * 365);
    put(F.coffee_share!, share(dept(id, 'CF')));
    put(F.tea_share!, share(dept(id, 'TE')));
    put(F.gear_share!, share(dept(id, 'EQ') + dept(id, 'DW')));
    put(F.gift_share!, share(dept(id, 'GS')));
    put(F.menu_share!, share(dept(id, 'CM')));
    put(F.weekend_share!, weekend[id]! / all[id]!);
    put(F.morning_share!, morning[id]! / all[id]!);
    put(F.december_share!, december[id]! / all[id]!);
    put(F.basket_usd!, usd[id]! / all[id]! / 100);
    put(F.basket_lines!, lines[id]! / all[id]!);
    const cluster = tr[told.at.cluster!] as (typeof CLUSTERS)[number];
    const k = CLUSTERS.indexOf(cluster);
    ids.push(id);
    label.push(k);
    lead.push([id, null, k, cluster, all[id]!]);
  }
  const { train, test, held } = stratified(world, 'segments', ids, label);
  lead.forEach((l, i) => (l[1] = held[i] ? 'test' : 'train'));
  writeRows(out, SEGMENTS, lead.map((l, i) => [...l, ...fs.map((f) => cellOf(f, i))]));
  const p = fs.length;
  const raw = fs.map((f) => f.values);
  const tie = tieKeys(world, 'segments', ids);
  const tf = fs.map((f) => tieFree(f.values, f.places, byValue(f.values, tie)));
  const z = standardized(raw, train);
  const zt = standardized(tf, train);
  const files: Record<string, ReturnType<typeof matrix>> = {};
  const emit = (name: string, columns: readonly (readonly number[])[], rows: readonly number[], about: string, width = p) => {
    out.file(`${V}/segments/${name}.f64`, f64(columns, rows));
    files[name] = matrix(`${name}.f64`, rows.length, width, about);
  };
  emit('X_train', z.columns, train, 'Features standardized by the training rows’ mean and population standard deviation.');
  emit('X_test', z.columns, test, 'The held-out rows, standardized by the training rows’ mean and deviation.');
  emit('X_train.raw', raw, train, 'The features as in the table, not standardized.');
  emit('X_test.raw', raw, test, 'The held-out rows, not standardized.');
  emit('X_train.tiefree', zt.columns, train, 'Ties broken in the raw features (order kept), then standardized: no two rows equal, no equal distances by construction of ties.');
  emit('X_test.tiefree', zt.columns, test, 'The held-out rows, the same way.');
  files.y_train = vector(ctx, 'segments', 'y_train', label, train, 'Cluster index of the training rows (0 to 5).');
  files.y_test = vector(ctx, 'segments', 'y_test', label, test, 'Cluster index of the held-out rows.');
  // Starting centres for a compare test of k-means (smaltml takes the first centres from the caller): six training
  // rows drawn by a keyed shuffle, the same six on both sides.
  const k = CLUSTERS.length;
  const order = train.map((i) => [unit(keyOf(world.seed, V, 'segments', 'init', ids[i]!)), i] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const init = order.slice(0, Math.min(k, order.length)).map(([, i]) => i);
  emit('init', z.columns, init, `Six training rows (standardized) to start k-means from, drawn by a keyed shuffle: rows ${init.map((i) => ids[i]).join(', ')} by customer id.`);
  const counts = CLUSTERS.map((_, j) => ({ cluster: j, name: CLUSTERS[j], train: train.filter((i) => label[i] === j).length, test: test.filter((i) => label[i] === j).length }));
  out.file(
    `${V}/segments/meta.json`,
    jsonValue({
      task: 'segments',
      kind: 'clustering with the true clusters (k = 6), or six-class classification',
      about: 'Customers’ behaviour over the window, with the behaviour cluster each was drawn from.',
      population: `customers with at least ${SEGMENT_MIN_ORDERS} orders in the window`,
      label: { name: 'cluster', definition: 'truth_customers.cluster as an index', clusters: CLUSTERS, counts },
      rows: { train: train.length, test: test.length },
      split: `stratified by cluster: in each, customers ordered by a keyed draw, the first ${fixed(HELD_OUT, 2)} held out (at least one on each side)`,
      scaling: { fit: 'training rows', mean: z.mean.map((m) => fixed(m, 9)), std: z.std.map((s) => fixed(s, 9)), note: 'rounded here; the files were scaled with the exact values, which X_*.raw lets anyone recompute' },
      features: featureMeta(fs),
      files,
      truth: ['the cluster each customer was drawn from (people.ts CLUSTERS and CLUSTER_TRAITS: channel mix, visits, orders, department affinity)', 'clusters overlap by design: a perfect score is not reachable'],
      read: READ,
    }),
  );
}

// ------------------------------------------------------------------ forecast

/** Series a tier's forecast task follows: the busiest product × channel series by units sold. */
const FORECAST_SERIES: Record<string, number> = { xs: 12, s: 40, m: 150, l: 300, xl: 300 };
const FORECAST_TEST_DAYS = 91;

function forecastFeatures(): Feature[] {
  return [
    feat('series', 'code', 0, 'The series index (meta.json lists each series’ product and channel).'),
    feat('t', 'days', 0, 'Days from the window’s first day.'),
    feat('weekday', 'code', 0, 'ISO weekday, 1 to 7.'),
    feat('month', 'code', 0, 'Month, 1 to 12.'),
    feat('day_of_year', 'code', 0, 'Day of the year, 1 to 366.'),
    feat('holidays_public', 'count', 0, 'Countries the company sells in with a public holiday that day.'),
    feat('holidays_retail', 'count', 0, 'Countries with a big retail day that day (Black Friday, Boxing Day …).'),
    feat('promo', 'flag', 0, '1 if a promotion covering the product in the series’ channel runs that day in any country.'),
    feat('promo_discount', 'share', 2, 'The deepest such promotion’s share off.'),
    feat('price_index', 'rate', 4, 'The product’s first SKU’s list price that day over its price on the series’ first day (in the United States, else its first country).'),
    feat('temp_c', 'celsius', 1, 'Mean temperature over the cities with cafés, °C.'),
  ];
}
export const FORECAST = viewTable('ml_forecast', 'Forecast: daily units of the busiest product series, with calendar, holiday, promotion, price and temperature features, and the units the generator expected.', 'a series on a day', ['series', 'day'], [
  col('day', 'date', 'The day.'),
  col('product_id', 'int', 'Product.', { ref: 'products.product_id' }),
  col('channel', 'text', 'Channel.', { values: ['cafe', 'online', 'wholesale'] }),
  col('split', 'text', 'train, or test for the last 13 weeks of the window.', { values: ['train', 'test'] }),
  col('sold_units', 'int', 'Target: units sold (every country).'),
  col('lost_units', 'int', 'Units wanted but out of stock (demand above sales).'),
  col('expected_units', 'decimal(3)', 'Truth, not a feature: the units the generator expected (the oracle a forecast is scored against).'),
  ...columnsOf(forecastFeatures()),
]);

function forecastTask(ctx: ViewContext): void {
  const { world, core, out } = ctx;
  const td = read(core, 'truth_daily');
  // The busiest series.
  const sold = new Map<string, number>();
  for (const r of td.rows) {
    const k = `${r[td.at.product_id!]}|${r[td.at.channel!]}`;
    sold.set(k, (sold.get(k) ?? 0) + (r[td.at.sold_units!] as number));
  }
  const series = [...sold.entries()]
    .filter(([, n]) => n > 0)
    .map(([k, n]) => {
      const [p, ch] = k.split('|') as [string, string];
      return { product: Number(p), channel: ch, sold: n };
    })
    .sort((a, b) => b.sold - a.sold || a.product - b.product || (a.channel < b.channel ? -1 : a.channel > b.channel ? 1 : 0))
    .slice(0, FORECAST_SERIES[world.tier.name] ?? 150);
  const index = new Map<string, number>(series.map((s, i) => [`${s.product}|${s.channel}`, i]));
  const days = world.to - world.from + 1;
  const S = series.length;
  const exp = new Float64Array(S * days);
  const got = new Int32Array(S * days);
  const lost = new Int32Array(S * days);
  for (const r of td.rows) {
    const s = index.get(`${r[td.at.product_id!]}|${r[td.at.channel!]}`);
    if (s === undefined) continue;
    const d = dateOf(r[td.at.day!] as string) - world.from;
    exp[s * days + d] = Number(r[td.at.expected_units!] as string);
    got[s * days + d] = r[td.at.sold_units!] as number;
    lost[s * days + d] = r[td.at.lost_units!] as number;
  }
  // Calendar features shared by every series.
  const countries = read(core, 'countries');
  const sells = new Set(countries.rows.filter((r) => r[countries.at.sells!] === true).map((r) => r[countries.at.country_code!] as string));
  const hol = read(core, 'holidays');
  const pub = new Int32Array(days);
  const retail = new Int32Array(days);
  const seenHoliday = new Set<string>();
  for (const r of hol.rows) {
    const country = r[hol.at.country_code!] as string;
    if (!sells.has(country)) continue;
    const d = dateOf(r[hol.at.day!] as string) - world.from;
    if (d < 0 || d >= days) continue;
    const kind = r[hol.at.kind!] as string;
    const k = `${d}|${country}|${kind}`;
    if (seenHoliday.has(k)) continue;
    seenHoliday.add(k);
    if (kind === 'public') pub[d]!++;
    else if (kind === 'retail') retail[d]!++;
  }
  const wx = read(core, 'weather');
  const tempSum = new Float64Array(days);
  const tempN = new Int32Array(days);
  for (const r of wx.rows) {
    const d = dateOf(r[wx.at.day!] as string) - world.from;
    if (d < 0 || d >= days) continue;
    tempSum[d]! += Number(r[wx.at.temp_c!] as string);
    tempN[d]!++;
  }
  // Promotions by what they cover.
  const pr = read(core, 'promotions');
  const promos = pr.rows.map((r) => ({
    from: dateOf(r[pr.at.starts_on!] as string),
    to: dateOf(r[pr.at.ends_on!] as string),
    discount: Number(r[pr.at.discount!] as string),
    channels: JSON.parse(r[pr.at.channels!] as string) as string[],
    scope: r[pr.at.scope!] as string,
    target: r[pr.at.target!] as string,
  }));
  // Prices of each series' product's first SKU.
  const px = read(core, 'prices');
  const spans = new Map<number, Map<string, { from: Day; to: Day | null; price: number }[]>>();
  for (const r of px.rows) {
    const sku = r[px.at.sku_id!] as number;
    let byCountry = spans.get(sku);
    if (!byCountry) spans.set(sku, (byCountry = new Map()));
    const country = r[px.at.country_code!] as string;
    let list = byCountry.get(country);
    if (!list) byCountry.set(country, (list = []));
    const to = r[px.at.valid_to!] as string | null;
    list.push({ from: dateOf(r[px.at.valid_from!] as string), to: to === null ? null : dateOf(to), price: r[px.at.list_price!] as number });
  }
  const fs = forecastFeatures();
  const F = Object.fromEntries(fs.map((f) => [f.name, f])) as Record<string, Feature>;
  const rows: Cell[][] = [];
  const y: number[] = [];
  const truth: number[] = [];
  const train: number[] = [];
  const test: number[] = [];
  const testFrom = world.to - FORECAST_TEST_DAYS + 1;
  const meta: { series: number; product_id: number; product: string; channel: string; first_day: string; last_day: string; units_sold: number }[] = [];
  series.forEach((s, si) => {
    const p = world.products[s.product - 1]!;
    const first = Math.max(world.from, p.launch);
    const last = Math.min(world.to, p.end ?? world.to);
    if (last < first) return;
    meta.push({ series: si, product_id: p.id, product: p.name, channel: s.channel, first_day: iso(first), last_day: iso(last), units_sold: s.sold });
    const covers = promos.filter((m) => (s.channel === 'cafe' ? m.channels.includes('shelf') || m.channels.includes('cafe') : m.channels.includes(s.channel)) && ((m.scope === 'department' && m.target === p.leaf.department) || (m.scope === 'leaf' && m.target === p.leaf.id) || (m.scope === 'product' && m.target === p.code)));
    const sku = world.skusOf.get(p.id)?.[0];
    const byCountry = sku ? spans.get(sku.id) : undefined;
    const country = byCountry ? (byCountry.has('US') ? 'US' : [...byCountry.keys()].sort()[0]) : undefined;
    const list = country ? [...byCountry!.get(country)!].sort((a, b) => a.from - b.from) : [];
    const priceOn = (day: Day): number | null => {
      let price: number | null = null;
      for (const sp of list) {
        if (sp.from > day) break;
        if (sp.to === null || sp.to >= day) price = sp.price;
      }
      return price;
    };
    let ref = priceOn(first);
    for (let day = first; day <= last; day++) {
      const d = day - world.from;
      const k = si * days + d;
      const [, m] = ymd(day);
      const doy = day - dayOf(ymd(day)[0], 1, 1) + 1;
      let promo = 0;
      let depth = 0;
      for (const c of covers) {
        if (c.from > day || c.to < day) continue;
        promo = 1;
        depth = Math.max(depth, c.discount);
      }
      const price = priceOn(day);
      if (ref === null && price !== null) ref = price;
      put(F.series!, si);
      put(F.t!, d);
      put(F.weekday!, weekday(day));
      put(F.month!, m);
      put(F.day_of_year!, doy);
      put(F.holidays_public!, pub[d]!);
      put(F.holidays_retail!, retail[d]!);
      put(F.promo!, promo);
      put(F.promo_discount!, depth);
      put(F.price_index!, price !== null && ref !== null && ref > 0 ? price / ref : 1);
      put(F.temp_c!, tempN[d]! > 0 ? tempSum[d]! / tempN[d]! : 0);
      const i = y.length;
      (day >= testFrom ? test : train).push(i);
      y.push(got[k]!);
      truth.push(exp[k]!);
      rows.push([iso(day), p.id, s.channel, day >= testFrom ? 'test' : 'train', got[k]!, lost[k]!, fixed(exp[k]!, 3)]);
    }
  });
  writeRows(out, FORECAST, rows.map((r, i) => [...r, ...fs.map((f) => cellOf(f, i))]));
  const files = writeX(ctx, 'forecast', fs, [], train, test, false);
  files.y_train = vector(ctx, 'forecast', 'y_train', y, train, 'Units sold, training days.');
  files.y_test = vector(ctx, 'forecast', 'y_test', y, test, 'Units sold, held-out days.');
  files.expected_train = vector(ctx, 'forecast', 'expected_train', truth, train, 'The units the generator expected, training days (truth).');
  files.expected_test = vector(ctx, 'forecast', 'expected_test', truth, test, 'The units the generator expected, held-out days: the oracle a forecast is scored against.');
  out.file(
    `${V}/forecast/meta.json`,
    jsonValue({
      task: 'forecast',
      kind: 'daily demand forecasting (regression over time), with the oracle',
      about: 'Daily units of the busiest product series, every country together, with calendar, holiday, promotion, price and temperature features.',
      population: `the ${S} busiest product × channel series by units sold in the window, each from the product's launch (or the window's start) to its last day on sale (or the window's end); a day truth_daily leaves out had under 0.02 units expected and none sold, and reads as 0`,
      label: { name: 'sold_units', definition: 'units sold that day, every country (truth_daily.sold_units)' },
      rows: { train: train.length, test: test.length },
      split: `test for the last ${FORECAST_TEST_DAYS} days (13 weeks) of the window, from ${iso(testFrom)}`,
      series: meta,
      features: featureMeta(fs),
      files,
      truth: ['expected_units: the generator’s expected demand (product lifecycle, season, weekday, holidays, promotions, price, weather, stock); score a forecast against sold_units and against it', 'lost_units: demand a stock-out turned away, so sold_units is censored where lost_units > 0'],
      note: 'time series is an open point in smaltml (its ADR 0024, still to decide); this task is plain tables and files any library reads',
      read: READ,
    }),
  );
}

// ------------------------------------------------------------------ the view

export const ML_TABLES: Table[] = [CHURN, RETURNS, SEGMENTS, FORECAST];

export function mlView(ctx: ViewContext): void {
  const ord = ordersOf(ctx.world, ctx.core);
  churnTask(ctx, ord);
  returnsTask(ctx, ord);
  segmentsTask(ctx, ord);
  forecastTask(ctx);
}
