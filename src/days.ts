/**
 * The day-by-day pass: café tickets, online orders, subscriptions and wholesale orders; returns and reviews when they
 * happen; stock at every distribution centre, replenished weekly by production and purchases that capacity can ration;
 * shipments; and the forecasting truth (what the model expected, what sold, what was lost to a stock-out).
 *
 * Every draw is keyed by the day and the place (and the order, and the line), never by a stream run through the whole
 * window, so a day is the same whatever came before it except through stock, which is the one thing a day inherits.
 * The pass starts eight weeks before the window to settle stock and its forecasts, and writes nothing until the window.
 */
import { holidays, iso, localToInstant, isoUtc, parseDay, wallClock, weekday, ymd, dayOf, ZONES, type Day, type Holiday } from './calendar.ts';
import { LEAVES, type Channel, type Leaf } from './catalog.ts';
import { cos, exp, log, pow, pow10 } from './dmath.ts';
import { fixed, type Cell } from './format.ts';
import { COUNTRY_BY_CODE, CITIES, rateOn, taxOn, CURRENCIES, type City } from './geo.ts';
import { cafeOpen, shareOn, type Cafe } from './network.ts';
import { CLUSTERS, CLUSTER_TRAITS, type CustomerCore } from './people.ts';
import { at, PRICE_CHANGES } from './prices.ts';
import { cropAt, lifeAt, seasonAt, ANCHOR_IDS, type Product, type Sku } from './products.ts';
import { keyOf, Rng, unit } from './rng.ts';
import { TABLE_BY_NAME } from './schema.ts';
import { TIERS } from './tiers.ts';
import type { Sink } from './sink.ts';
import { closures2020, EVENT_DAY } from './stories.ts';
import { standardCost } from './bom.ts';
import { reviewText } from './text.ts';
import type { World } from './world.ts';

const CH = ['cafe', 'online', 'wholesale'] as const;
type OrderChannel = (typeof CH)[number];
/** The retail channels a product is drawn for: a café's shelf, online, wholesale. */
const RETAIL: Channel[] = ['shelf', 'online', 'wholesale'];
const EPOCH = dayOf(2008, 1, 1);

export const HOURS_CAFE = [0, 0, 0, 0, 0, 0, 0.3, 1.4, 2, 1.6, 1.1, 1, 1.3, 1.1, 0.9, 0.9, 0.8, 0.6, 0.4, 0.25, 0.15, 0.1, 0, 0];
const HOURS_ONLINE = [0.3, 0.15, 0.1, 0.08, 0.08, 0.1, 0.3, 0.6, 0.8, 0.9, 1, 1, 1.2, 1.1, 1, 1, 1, 1.1, 1.2, 1.5, 1.7, 1.6, 1.1, 0.6];
const CASH: Record<string, number> = { JP: 0.45, DE: 0.35, AU: 0.15, US: 0.2, GB: 0.15, CA: 0.12, FR: 0.2, MX: 0.5, CH: 0.25, NL: 0.1, SE: 0.03, IE: 0.15, ES: 0.3, IT: 0.35, PL: 0.3, NZ: 0.12 };
const CARRIERS = ['Swiftlark Post', 'Coastline Parcel', 'Meridian Freightways', 'Bluefinch Express', 'Harborline Logistics'];
const RETURN_REASONS = ['damaged', 'defective', 'not as described', 'changed mind', 'wrong item'] as const;

/** Opening hours by format: first and last hour (24-hour clock); Sundays an hour shorter at each end. */
export const OPEN: Record<Cafe['format'], [number, number]> = { flagship: [7, 21], cafe: [7, 19], kiosk: [6, 18], shop: [10, 19] };

export interface DayStats {
  orders: number;
  lines: number;
  lost: number;
  returns: number;
  reviews: number;
}

export function runDays(w: World, sink: Sink, want: (t: string) => boolean, capacityOf: Map<string, number>): DayStats {
  const { net, people, products, skus } = w;
  const seed = w.seed;
  const countries = net.countries;
  const C = countries.length;
  const ci = new Map(countries.map((c, i) => [c, i] as const));
  const P = products.length;
  const N = skus.length;
  const D = net.dcs.length;
  const warm = w.from - 56;
  const stats: DayStats = { orders: 0, lines: 0, lost: 0, returns: 0, reviews: 0 };

  // ------------------------------------------------------------ outputs, buffered by month
  const buffers = new Map<string, Cell[][]>();
  let month = '';
  const opened = new Set<string>();
  const emit = (table: string, row: Cell[]) => {
    if (!want(table)) return;
    let b = buffers.get(table);
    if (!b) buffers.set(table, (b = []));
    b.push(row);
    if (b.length >= 20000) flushTable(table);
  };
  const flushTable = (table: string) => {
    const b = buffers.get(table);
    if (!b || !b.length) return;
    if (!opened.has(table)) {
      sink.open(TABLE_BY_NAME[table]!);
      opened.add(table);
    }
    sink.write(table, b, month);
    buffers.set(table, []);
  };
  const flushAll = () => {
    for (const t of buffers.keys()) flushTable(t);
  };
  for (const t of ['orders', 'order_lines', 'returns', 'reviews', 'shipments', 'work_orders', 'purchase_orders', 'inventory', 'truth_demand', 'truth_daily', 'subscriptions', 'truth_reviews']) {
    if (want(t)) {
      sink.open(TABLE_BY_NAME[t]!);
      opened.add(t);
    }
  }

  // ------------------------------------------------------------ products and SKUs by channel and country
  const leafIndex = new Map(LEAVES.map((l, i) => [l.id, i] as const));
  const L = LEAVES.length;
  const prodIndex = new Map(products.map((p, i) => [p.id, i] as const));
  /** availability[(p * C + c) * 3 + ch]: a SKU of p sells in country c through retail channel ch. */
  const avail = new Uint8Array(P * C * 3);
  /** The SKUs of a product for a country and retail channel, with their draw weights. */
  const skuChoice = new Map<number, { skus: Sku[]; cum: Float64Array }>();
  for (const s of skus) {
    const p = s.product;
    const pi = prodIndex.get(p.id)!;
    for (let c = 0; c < C; c++) {
      if (s.countries && !s.countries.includes(countries[c]!)) continue;
      for (let k = 0; k < 3; k++) {
        if (!s.channels.includes(RETAIL[k]!)) continue;
        avail[(pi * C + c) * 3 + k] = 1;
        const key = (pi * C + c) * 3 + k;
        let e = skuChoice.get(key);
        if (!e) skuChoice.set(key, (e = { skus: [], cum: new Float64Array(0) }));
        e.skus.push(s);
      }
    }
  }
  for (const [key, e] of skuChoice) {
    // Smaller packs sell more often (a SKU's weight falls with its price factor); wholesale buys its own sizes first.
    const wholesale = key % 3 === 2;
    const wts = e.skus.map((s) => (wholesale ? (s.channels.length === 1 && s.channels[0] === 'wholesale' ? 12 : 1) : 1 / pow(s.priceFactor, 0.7)));
    let acc = 0;
    e.cum = Float64Array.from(wts.map((x) => (acc += x)));
  }
  const menuProducts = products.filter((p) => p.leaf.source === 'menu');
  const menuSkus = new Map<number, { skus: Sku[]; cum: Float64Array }>();
  for (const p of menuProducts) {
    const list = w.skusOf.get(p.id) ?? [];
    menuSkus.set(p.id, { skus: list, cum: Float64Array.from([]) });
  }
  const sizeShare = (country: string): number[] => (country === 'US' || country === 'CA' ? [0.25, 0.45, 0.3] : country === 'JP' ? [0.5, 0.4, 0.1] : [0.45, 0.4, 0.15]);
  const retailProducts = RETAIL.map((ch) => products.filter((p) => p.leaf.source !== 'menu' && p.leaf.channels.includes(ch)));
  const byLeaf = RETAIL.map((_, k) => {
    const lists: Product[][] = Array.from({ length: L }, () => []);
    for (const p of retailProducts[k]!) lists[leafIndex.get(p.leaf.id)!]!.push(p);
    return lists;
  });

  // ------------------------------------------------------------ prices, costs, taxes
  const priceIdx = new Map<number, { from: Day; to: Day | null; price: number }[]>();
  for (const r of w.prices) {
    const key = r.sku * 64 + ci.get(r.country)!;
    let list = priceIdx.get(key);
    if (!list) priceIdx.set(key, (list = []));
    list.push({ from: r.from, to: r.to, price: r.price });
  }
  const priceOn = (sku: number, c: number, day: Day): number | null => {
    const list = priceIdx.get(sku * 64 + c);
    if (!list) return null;
    for (const r of list) if (r.from <= day && (r.to === null || r.to >= day)) return r.price;
    return null;
  };
  const costYear = new Map<number, Int32Array>();
  const costOf = (sku: Sku, day: Day): number => {
    const y = ymd(day)[0];
    let arr = costYear.get(y);
    if (!arr) {
      arr = new Int32Array(N);
      const memo = new Map<string, number>();
      const d0 = dayOf(y, 1, 1);
      for (const s of skus) arr[s.id - 1] = s.product.leaf.source === 'menu' ? Math.round(s.product.basePrice * s.priceFactor * s.product.leaf.cost) : standardCost(w.bom, w.bom.skuItem(s), d0, w.coffee, 3600, memo);
      costYear.set(y, arr);
    }
    return arr[sku.id - 1]!;
  };
  const fxOn = (cur: string, day: Day) => at(w.fx[cur]!, day);

  // ------------------------------------------------------------ demand factors
  const holidayCache = new Map<string, Map<Day, Holiday[]>>();
  const holidaysOn = (country: string, day: Day): Holiday[] => {
    const y = ymd(day)[0];
    const k = `${country}${y}`;
    let m = holidayCache.get(k);
    if (!m) {
      m = new Map();
      for (const h of holidays(country, y)) {
        let list = m.get(h.day);
        if (!list) m.set(h.day, (list = []));
        list.push(h);
      }
      holidayCache.set(k, m);
    }
    return m.get(day) ?? [];
  };
  const southern = countries.map((c) => COUNTRY_BY_CODE[c]!.southern);
  /** The company's list price changes up to a day, by department and country: demand eases a little after a rise. */
  const priceLevel = (dept: string, country: string, day: Day): number => {
    let f = 1;
    for (const ch of PRICE_CHANGES) if (ch.day <= day && ch.departments.includes(dept) && (ch.countries.length === 0 || ch.countries.includes(country))) f *= ch.factor;
    return f;
  };
  const yearsSince = (day: Day, y: number) => (day - dayOf(y, 1, 1)) / 365.25;

  const cafeWeekday = (c: Cafe, day: Day): number => {
    const wd = weekday(day);
    if (c.format === 'shop' && wd === 7 && ['DE', 'PL', 'CH'].includes(c.city.country)) return 0;
    if (c.format === 'kiosk') return wd >= 6 ? 0.6 : 1.05;
    if (c.format === 'shop') return wd === 6 ? 1.3 : wd === 7 ? 0.7 : 0.95;
    return wd === 6 ? 1.12 : wd === 7 ? 0.88 : 1;
  };
  const cafeLambda = (c: Cafe, day: Day): number => {
    if (!cafeOpen(c, day)) return 0;
    const country = c.city.country;
    let f = c.size * cafeWeekday(c, day);
    for (const h of holidaysOn(country, day)) {
      if (h.closed) return 0;
      if (h.kind === 'public') f *= c.format === 'kiosk' ? 0.5 : 0.75;
    }
    f *= 1 - 0.55 * exp(-(day - c.opened) / Math.max(1, c.rampDays));
    const { temp, rain } = weatherOf(c.city, day);
    f *= 1 - Math.min(0.15, rain / 60);
    if (temp > 32) f *= 0.95;
    f *= closures2020(day).cafe;
    f *= 1 + 0.03 * Math.max(0, yearsSince(day, 2016));
    return f;
  };
  const weatherOf = (city: City, day: Day) => {
    const i = day - w.weather.from;
    const t = w.weather.temp.get(city.id);
    const r = w.weather.rain.get(city.id);
    return t && r && i >= 0 && i < t.length ? { temp: t[i]! / 10, rain: r[i]! / 10 } : { temp: 15, rain: 0 };
  };
  const countryWeight = countries.map((c) => Math.sqrt(CITIES.filter((x) => x.country === c).reduce((s, x) => s + x.pop, 0)));
  const onlineLambda = (c: number, day: Day): number => {
    const country = countries[c]!;
    if (day < dayOf(2011, 5, 2)) return 0;
    const years = (day - dayOf(2020, 1, 1)) / 365.25;
    let f = countryWeight[c]! * Math.max(0.3, 1 + 0.12 * years);
    const wd = weekday(day);
    f *= wd === 1 ? 1.1 : wd === 5 ? 0.9 : wd === 6 ? 0.85 : wd === 7 ? 1.15 : 1;
    const [, m, dd] = ymd(day);
    for (const h of holidaysOn(country, day)) {
      if (h.name === 'Black Friday') f *= 3;
      else if (h.name === 'Cyber Monday') f *= 3.5;
      else if (h.name.startsWith('Boxing') || h.name === "St Stephen's Day") f *= 2;
      else if (h.closed) f *= 0.45;
    }
    if (m === 12 && dd <= 20) f *= 1.4;
    else if (m === 12 && dd <= 26) f *= 0.6;
    f *= closures2020(day).online;
    return f;
  };
  const accountLambda = (a: (typeof people.accounts)[number], day: Day): number => {
    if (day < a.opened || (a.closed !== null && day > a.closed)) return 0;
    const wd = weekday(day);
    if (wd >= 6) return 0;
    if (holidaysOn(a.country, day).some((h) => h.kind === 'public')) return 0;
    let f = a.rate / 5;
    if (a.kind !== 'grocer') f *= 0.2 + 0.8 * Math.min(1, closures2020(day).cafe / 0.9);
    return f;
  };

  // ------------------------------------------------------------ subscriptions
  interface Sub {
    id: number;
    customer: number;
    product: Product;
    sku: Sku;
    delivered: Sku;
    every: number;
    start: Day;
    end: Day | null;
    country: number;
  }
  const subs: Sub[] = [];
  const coffeeSub = products.find((p) => p.anchor === 'coffee-sub');
  const teaSub = products.find((p) => p.leaf.id === 'GS-SB-TE') ?? coffeeSub;
  const houseSku = (country: string) => skus.find((s) => s.product.anchor === 'house-blend' && s.options[0]?.code === (country === 'US' ? '12OZ' : '250G'));
  const earlSku = skus.find((s) => s.product.anchor === 'earl-grey' && s.options[0]?.code === '50G');
  if (coffeeSub) {
    for (let id = 1; id <= people.total; id++) {
      if (unit(keyOf(seed, 'subscriber', id)) >= 0.06) continue;
      const core = people.core(id);
      if (core.cluster !== 'home brewer' && core.cluster !== 'tea lover') continue;
      const r = Rng.of(seed, 'subscription', id);
      const start = Math.max(core.joined + r.between(14, 500), coffeeSub.launch);
      if (start > w.to) continue;
      let end: Day | null = Math.round(start + r.exponential(650));
      if (core.left !== null && core.left < end) end = core.left;
      if (end > w.to) end = null;
      if (end !== null && end < warm) continue;
      const tea = core.cluster === 'tea lover';
      const product = tea ? teaSub! : coffeeSub;
      const every = r.chance(0.6) ? 4 : 2;
      const sku = (w.skusOf.get(product.id) ?? []).find((s) => s.options[0]?.code === (every === 2 ? '2W' : '4W'));
      const delivered = tea ? earlSku : houseSku(core.home.country);
      if (!sku || !delivered) continue;
      subs.push({ id: subs.length + 1, customer: id, product, sku, delivered, every, start, end, country: ci.get(core.home.country)! });
    }
  }
  for (const s of subs) emit('subscriptions', [s.id, s.customer, s.product.id, s.delivered.id, s.every, iso(s.start), s.end === null ? null : iso(s.end)]);
  flushTable('subscriptions');
  // Due deliveries: by period (14 or 28 days) and the start's residue, so a day looks only at the subscriptions due.
  const dueBy = new Map<string, Sub[]>();
  for (const s of subs) {
    const period = s.every * 7;
    const k = `${period}:${(((s.start - EPOCH) % period) + period) % period}`;
    let list = dueBy.get(k);
    if (!list) dueBy.set(k, (list = []));
    list.push(s);
  }

  // ------------------------------------------------------------ calibration
  // A tier's order targets are for its own window. Rates are set there, so a shorter or longer window asked for runs the
  // same business at the same rates rather than squeezing the targets into it.
  const demandOver = (from: Day, to: Day) => {
    const e = { cafe: 0, online: 0, wholesale: 0 };
    for (let day = from; day <= to; day++) {
      for (const c of net.cafes) e.cafe += cafeLambda(c, day);
      for (let c = 0; c < C; c++) e.online += onlineLambda(c, day);
      for (const a of people.accounts) e.wholesale += accountLambda(a, day);
    }
    return e;
  };
  const expected = { ...demandOver(w.from, w.to), subs: 0 };
  const ownFrom = parseDay(TIERS[w.tier.name].from);
  const ownTo = parseDay(TIERS[w.tier.name].to);
  const own = ownFrom === w.from && ownTo === w.to ? expected : demandOver(ownFrom, ownTo);
  for (const s of subs) {
    const first = Math.max(s.start, w.from);
    const last = Math.min(s.end ?? w.to, w.to);
    if (last >= first) expected.subs += Math.floor((last - first) / (s.every * 7)) + 1;
  }
  const cafeScale = own.cafe > 0 ? w.tier.cafeTickets / own.cafe : 0;
  // Online orders share the window's part of the target with subscriptions' deliveries.
  const share = own.online > 0 ? expected.online / own.online : 0;
  const onlineTarget = Math.max(w.tier.onlineOrders * share * 0.35, w.tier.onlineOrders * share - expected.subs);
  const onlineScale = expected.online > 0 ? onlineTarget / expected.online : 0;
  const wholesaleScale = own.wholesale > 0 ? w.tier.wholesaleOrders / own.wholesale : 0;

  // ------------------------------------------------------------ stock
  const stock = new Float64Array(N * D);
  const onOrder = new Float64Array(N * D);
  // Each SKU's forecast at each centre: an exponentially weighted mean of what was asked a day, kept lazily (the value
  // as of `last`, decayed by 0.94 a day since), so a day touches only what sold.
  const ewma = new Float64Array(N * D);
  const last = new Int32Array(N * D).fill(warm - 1);
  const daySold = new Float64Array(N * D);
  const touched: number[] = [];
  const touchedFlag = new Uint8Array(N * D);
  const active: number[] = [];
  const activeFlag = new Uint8Array(N * D);
  const POW94 = new Float64Array(w.to - warm + 3);
  POW94[0] = 1;
  for (let k = 1; k < POW94.length; k++) POW94[k] = POW94[k - 1]! * 0.94;
  const forecast = (idx: number, day: Day) => ewma[idx]! * POW94[Math.max(0, day - last[idx]!)]!;
  const arrivals = new Map<Day, [number, number][]>();
  const dcFor = (country: string, day: Day): number => {
    let best = -1;
    for (let k = 0; k < D; k++) {
      const dc = net.dcs[k]!;
      if (dc.opened > day || (dc.closed !== null && dc.closed < day)) continue;
      if (dc.serves.includes(country)) return k;
      if (best < 0) best = k;
    }
    return Math.max(0, best);
  };
  const dcLane = new Map<string, (typeof net.lanes)[number]>();
  const plantLane = new Map<string, (typeof net.lanes)[number]>();
  const cafeLane = new Map<number, (typeof net.lanes)[number]>();
  for (const l of net.lanes) {
    if (l.fromKind === 'dc' && l.toKind === 'country') dcLane.set(`${l.from}|${l.to}`, l);
    if (l.fromKind === 'plant' && l.toKind === 'dc') plantLane.set(`${l.from}|${l.to}`, l);
    if (l.fromKind === 'dc' && l.toKind === 'cafe' && !cafeLane.has(l.to as number)) cafeLane.set(l.to as number, l);
  }
  const plantCache = new Map<string, (typeof net.plants)[number] | null>();
  /** The plant that makes an item with a capability for a centre: the most of that capability, discounted by distance
   * (half as attractive two thousand kilometres away). Chosen afresh every four weeks, as plants open and close. */
  const plantOf = (cap: string, dc: number, day: Day): (typeof net.plants)[number] | null => {
    const k = `${cap}|${dc}|${Math.floor(day / 28)}`;
    let pl = plantCache.get(k);
    if (pl === undefined) {
      const dcCity = net.dcs[dc]!.city;
      const score = (q: (typeof net.plants)[number]) => shareOn(q, cap as never, day) / (1 + dist(q.city, dcCity) / 2000);
      const plants = net.plants.filter((q) => shareOn(q, cap as never, day) > 0).sort((a, b) => score(b) - score(a) || a.id - b.id);
      pl = plants[0] ?? null;
      plantCache.set(k, pl);
    }
    return pl;
  };
  /** The plant a week's batch of a SKU for a centre is made in: drawn among the plants with the capability by the
   * square of their distance-discounted share, so the best placed make most and the others some. */
  const drawPlant = (cap: string, dc: number, day: Day, sku: number): (typeof net.plants)[number] | null => {
    const dcCity = net.dcs[dc]!.city;
    const plants = net.plants.filter((q) => shareOn(q, cap as never, day) > 0);
    if (!plants.length) return null;
    const score = plants.map((q) => {
      const v = shareOn(q, cap as never, day) / (1 + dist(q.city, dcCity) / 2000);
      return v * v;
    });
    return plants[Rng.of(seed, 'plant-draw', sku, dc, day).choose(score)]!;
  };
  /** Days from the plant that makes a SKU to a centre. */
  const leadToDc = (sku: Sku, dc: number, day: Day): number => {
    const first = finalCaps(sku)[0]?.capability;
    if (!first) return 7;
    const pl = plantOf(first, dc, day);
    return pl ? (plantLane.get(`${pl.id}|${net.dcs[dc]!.id}`)?.days ?? 7) : 30;
  };
  let constrained = false;
  /** Take units from stock; false (and the line is lost) when there aren't enough. Before the constrained run, stock is
   * never short: the warm-up learns the forecasts. */
  /** Take units from stock: how many it gave (all, some, or none, and the rest are lost). A wholesale line is
   * backordered rather than lost: stock goes below zero and the next replenishment covers it. The first time a SKU is
   * wanted at a centre, it arrives with a launch allocation, as a new product is stocked before it goes on sale. */
  const take = (sku: Sku, dc: number, qty: number, backorder = false): number => {
    if (sku.product.leaf.source === 'service' || sku.product.leaf.source === 'menu') return qty;
    const idx = (sku.id - 1) * D + dc;
    daySold[idx]! += qty;
    if (!touchedFlag[idx]) {
      touchedFlag[idx] = 1;
      touched.push(idx);
    }
    if (!activeFlag[idx]) {
      activeFlag[idx] = 1;
      active.push(idx);
      if (constrained) stock[idx] = Math.max(6, qty * 6);
    }
    if (!constrained) return qty;
    if (stock[idx]! >= qty || backorder) {
      if (stock[idx]! < qty) backordered = true;
      stock[idx]! -= qty;
      return qty;
    }
    const some = Math.max(0, Math.floor(stock[idx]!));
    stock[idx]! -= some;
    return some;
  };
  let backordered = false;
  // Capacity: each capability's minutes a week follow what is asked of them, slowly (a plant adds shifts over months),
  // so a sudden surge outruns them.
  const capScale = new Map<string, number>();
  const sizeScale = new Map<string, number>();
  const contractCap = new Float64Array(N);
  const cobaltSkus = new Set<number>();
  const containsCobalt = (item: string, day: Day, depth = 0): boolean => depth < 6 && w.bom.childrenOn(item, day).some((r) => r.child === 'RM-COBALT' || containsCobalt(r.child, day, depth + 1));
  for (const s of skus) if (s.options.some((o) => o.code === 'SMB') && containsCobalt(w.bom.skuItem(s), w.to)) cobaltSkus.add(s.id);
  const cobaltOut: [Day, Day] = [EVENT_DAY['cobalt-outage']!, EVENT_DAY['cobalt-outage']! + 119];
  const finalCaps = (s: Sku) => w.bom.routingOf(w.bom.skuItem(s));
  // The minutes a unit of a SKU takes upstream (roasting and blending a coffee, blending a tea): plants' capacities are
  // sized for these too, though only a SKU's own steps ration what is made.
  const upMemo = new Map<string, Map<string, number>>();
  const upstreamOf = (item: string, day: Day): Map<string, number> => {
    const hit = upMemo.get(item);
    if (hit) return hit;
    const out = new Map<string, number>();
    for (const r of w.bom.childrenOn(item, day)) {
      if (w.bom.items.get(r.child)?.source !== 'make') continue;
      for (const rt of w.bom.routingOf(r.child)) out.set(rt.capability, (out.get(rt.capability) ?? 0) + r.qty * rt.minutes);
      for (const [c, m] of upstreamOf(r.child, day)) out.set(c, (out.get(c) ?? 0) + r.qty * m);
    }
    upMemo.set(item, out);
    return out;
  };

  // ------------------------------------------------------------ truth accumulators
  const hourly = w.tier.hourly;
  const weeklyTruth = true;
  const T = P * C * 3;
  // The daily series by product and channel (every country together), for forecasting.
  const dExp = new Float64Array(P * 3);
  const dSold = new Float64Array(P * 3);
  const dLost = new Float64Array(P * 3);
  let tExp = new Float64Array(T);
  let tSold = new Float64Array(T);
  let tLost = new Float64Array(T);
  let tRev = new Float64Array(T);
  let tStart = warm;
  const tKey = (pi: number, c: number, ch: number) => (pi * C + c) * 3 + ch;
  const flushTruth = () => {
    if (tStart >= w.from && want('truth_demand')) {
      for (let pi = 0; pi < P; pi++)
        for (let c = 0; c < C; c++)
          for (let ch = 0; ch < 3; ch++) {
            const k = tKey(pi, c, ch);
            if (tExp[k]! < 0.05 && tSold[k] === 0 && tLost[k] === 0) continue;
            emit('truth_demand', [iso(tStart), products[pi]!.id, countries[c], CH[ch], fixed(tExp[k]!, 3), tSold[k]!, tLost[k]!, Math.round(tRev[k]!)]);
          }
    }
    tExp = new Float64Array(T);
    tSold = new Float64Array(T);
    tLost = new Float64Array(T);
    tRev = new Float64Array(T);
  };

  // ------------------------------------------------------------ the pending
  const pending = new Map<Day, { table: string; row: Cell[] }[]>();
  const later = (day: Day, table: string, row: Cell[]) => {
    if (day > w.to || !want(table)) return;
    let list = pending.get(day);
    if (!list) pending.set(day, (list = []));
    list.push({ table, row });
  };
  let returnId = 0;
  let reviewId = 0;
  let shipmentId = 0;
  let workId = 0;
  let poId = 0;
  const kettleId = ANCHOR_IDS['cobalt-kettle']!;
  const recallFrom = EVENT_DAY['kettle-recall']!;
  const nimbusId = ANCHOR_IDS['nimbus-pod']!;

  // ------------------------------------------------------------ one order's lines
  interface Line {
    sku: Sku;
    qty: number;
    unit: number;
    discount: number;
    promo: number | null;
  }
  const promoFor = (p: Product, c: number, channel: Channel, day: Day): { id: number; discount: number } | null => {
    const country = countries[c]!;
    for (const pr of todaysPromos) {
      if (pr.starts > day || pr.ends < day || !pr.channels.includes(channel as never)) continue;
      if (pr.countries && !pr.countries.includes(country)) continue;
      if ((pr.scope === 'department' && pr.target === p.leaf.department) || (pr.scope === 'leaf' && pr.target === p.leaf.id) || (pr.scope === 'product' && pr.target === p.code)) return { id: pr.id, discount: pr.discount };
    }
    return null;
  };
  // Today's promotions, for the demand they draw.
  let todaysPromos: typeof w.promotions = [];
  const promoLift = (p: Product, c: number, k: number, day: Day): number => {
    let lift = 1;
    const country = countries[c]!;
    for (const pr of todaysPromos) {
      if (!pr.channels.includes(RETAIL[k] as never) && !(k === 0 && pr.channels.includes('cafe'))) continue;
      if (pr.countries && !pr.countries.includes(country)) continue;
      if ((pr.scope === 'department' && pr.target === p.leaf.department) || (pr.scope === 'leaf' && pr.target === p.leaf.id) || (pr.scope === 'product' && pr.target === p.code)) lift = Math.max(lift, 1.1 * pow(1 / (1 - pr.discount), p.leaf.elasticity));
    }
    void day;
    return lift;
  };

  // Daily product weights by retail channel, leaf cumulatives, and leaf weights by country, channel and cluster.
  const prodW = RETAIL.map(() => new Float64Array(P));
  const leafProdCum: Float64Array[][] = RETAIL.map((_, k) => byLeaf[k]!.map((list) => new Float64Array(list.length)));
  const leafSum = RETAIL.map(() => new Float64Array(L));
  const NCL = CLUSTERS.length + 1; // the last: anonymous
  const leafCum: Float64Array[] = Array.from({ length: C * 3 * NCL }, () => new Float64Array(L));
  const affinity = [...CLUSTERS.map((cl) => CLUSTER_TRAITS[cl].affinity), { CF: 1, TE: 1, EQ: 1, DW: 1, CM: 1, GS: 1 }];

  const pickRetail = (r: Rng, c: number, k: number, cluster: number, day: Day, cafe: Cafe | null, account: number | null): Product | null => {
    const cum = leafCum[(c * 3 + k) * NCL + cluster]!;
    if (!(cum[L - 1]! > 0)) return null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const li = r.weighted(cum);
      const list = byLeaf[k]![li]!;
      const pc = leafProdCum[k]![li]!;
      if (!list.length || !(pc[pc.length - 1]! > 0)) continue;
      const p = list[r.weighted(pc)]!;
      const pi = prodIndex.get(p.id)!;
      if (!avail[(pi * C + c) * 3 + k]) continue;
      if (p.privateLabel !== null && p.privateLabel !== account) continue;
      if (cafe && p.assortment > (cafe.format === 'flagship' ? 2 : cafe.format === 'cafe' ? 1 : 0)) continue;
      return p;
    }
    return null;
  };
  const pickSku = (r: Rng, p: Product, c: number, k: number): Sku | null => {
    const e = skuChoice.get((prodIndex.get(p.id)! * C + c) * 3 + k);
    if (!e || !e.skus.length) return null;
    return e.skus[r.weighted(e.cum)]!;
  };

  // A customer of a home drawn by rejection: active on the day, weighted by their rate.
  const homeOfCafe = new Map(people.homes.filter((h) => h.cafe !== null).map((h) => [h.cafe!, h] as const));
  const heirsOf = new Map<number, { home: (typeof people.homes)[number]; closed: Day }[]>();
  for (const o of net.cafes) {
    if (o.heir === null || o.closed === null) continue;
    let list = heirsOf.get(o.heir);
    if (!list) heirsOf.set(o.heir, (list = []));
    list.push({ home: homeOfCafe.get(o.id)!, closed: o.closed });
  }
  // Customers fade before they leave: from 180 days before their last day they come in and order less, down to 15% as
  // often, so who is about to leave can be learned from what they did (the ML view's churn).
  const fadeOf = (core: CustomerCore, day: Day): number => {
    if (core.left === null) return 1;
    const ahead = core.left - day;
    return ahead >= 180 ? 1 : 0.15 + (0.85 * ahead) / 180;
  };
  const drawCafeCustomer = (r: Rng, cafe: Cafe, day: Day): CustomerCore | null => {
    const own = homeOfCafe.get(cafe.id);
    const inherited = (heirsOf.get(cafe.id) ?? []).filter((x) => x.closed < day).map((x) => x.home);
    const pools = own ? [own, ...inherited] : inherited;
    if (!pools.length) return null;
    for (let t = 0; t < 30; t++) {
      const h = pools[r.int(pools.length)]!;
      const id = h.first + r.int(h.count);
      const core = people.core(id);
      if (core.joined > day || (core.left !== null && core.left < day) || !core.member) continue;
      if (h.cafe !== cafe.id && core.fate !== 'follows') continue;
      if (r.next() * 8 > core.visits * fadeOf(core, day)) continue;
      return core;
    }
    return null;
  };
  const onlineHomes = countries.map((code) => people.homes.filter((h) => h.cafe === null && h.country === code));
  const cafeHomes = countries.map((code) => people.homes.filter((h) => h.cafe !== null && h.country === code));
  const cafeById = new Map(net.cafes.map((c) => [c.id, c] as const));
  const drawOnlineCustomer = (r: Rng, c: number, day: Day): CustomerCore | null => {
    for (let t = 0; t < 40; t++) {
      const fromCafe = r.chance(0.4) && cafeHomes[c]!.length > 0;
      const pool = fromCafe ? cafeHomes[c]! : onlineHomes[c]!;
      if (!pool.length) continue;
      const h = pool[r.int(pool.length)]!;
      const id = h.first + r.int(h.count);
      const core = people.core(id);
      if (core.joined > day || (core.left !== null && core.left < day)) continue;
      if (h.cafe !== null) {
        const cafe = cafeById.get(h.cafe)!;
        if (cafe.closed !== null && cafe.closed < day && core.fate === 'leaves') continue;
      }
      if (r.next() * 20 > core.orders * fadeOf(core, day)) continue;
      return core;
    }
    return null;
  };

  // ------------------------------------------------------------ writing an order
  const writeOrder = (o: { id: number; number: string; channel: OrderChannel; cafe: Cafe | null; customer: number | null; account: number | null; sub: number | null; c: number; instant: number; zone: string; payment: string; dc: number | null; shipped: Day | null; delivered: Day | null; city: City; lines: Line[]; day: Day; lateBy: number }) => {
    const country = countries[o.c]!;
    const cinfo = COUNTRY_BY_CODE[country]!;
    const rate = taxOn(o.city, iso(o.day));
    let subtotal = 0;
    let discount = 0;
    let tax = 0;
    const cur = cinfo.currency;
    // Local minor units to US cents: × 10^(2 − places) ÷ units per dollar.
    const fx = fxOn(cur, o.day) * pow10(CURRENCIES[cur]!.places - 2);
    o.lines.forEach((ln, i) => {
      const gross = ln.unit * ln.qty;
      const net = gross - ln.discount;
      const lineTax = cinfo.tax === 'added' ? Math.round(net * rate) : Math.round((net * rate) / (1 + rate));
      subtotal += gross;
      discount += ln.discount;
      tax += lineTax;
      const cost = costOf(ln.sku, o.day) * ln.qty;
      if (o.day >= w.from) {
        emit('order_lines', [o.id, i + 1, ln.sku.id, ln.qty, ln.unit, ln.discount, net, lineTax, ln.promo, cost]);
        const pi = prodIndex.get(ln.sku.product.id)!;
        const ch = CH.indexOf(o.channel);
        tSold[tKey(pi, o.c, ch)]! += ln.qty;
        tRev[tKey(pi, o.c, ch)]! += net / fx;
        dSold[pi * 3 + ch]! += ln.qty;
        stats.lines++;
      }
      // Returns and reviews, planted on the day they happen.
      if (o.day < w.from) return;
      const p = ln.sku.product;
      const r = Rng.of(seed, 'after', o.id, i);
      const base = o.delivered ?? o.day;
      if (p.id === kettleId && o.day >= recallFrom - 105 && o.day < recallFrom && r.chance(0.35)) {
        later(recallFrom + r.between(0, 60), 'returns', [0, o.id, i + 1, null, ln.qty, 'recall', net, false]);
      } else if (p.leaf.source !== 'menu' && p.leaf.source !== 'service') {
        let pr = p.leaf.returns * (1.6 - p.quality) * (p.id === nimbusId ? 2.2 : 1) * (o.lateBy > 2 ? 2 : 1);
        if (o.channel === 'cafe') pr *= 0.4;
        if (r.chance(pr)) {
          const qty = ln.qty > 1 && r.chance(0.3) ? r.between(1, ln.qty - 1) : ln.qty;
          const reason = o.lateBy > 2 && r.chance(0.5) ? 'late' : p.quality < 0.4 ? (r.chance(0.7) ? 'defective' : 'not as described') : RETURN_REASONS[r.int(RETURN_REASONS.length)]!;
          later(base + r.between(2, 30), 'returns', [0, o.id, i + 1, null, qty, reason, Math.round((net * qty) / ln.qty), reason === 'changed mind' || reason === 'wrong item' || reason === 'late']);
        }
      }
      if (o.customer !== null && o.channel === 'online' && p.leaf.source !== 'service') {
        const pr = (p.leaf.department === 'EQ' ? 0.08 : 0.035) * (p.quality < 0.4 ? 3 : 1);
        if (r.chance(pr)) {
          const mean = 1 + 4 * pow(p.quality, 0.8) - (o.lateBy > 2 ? 1 : 0);
          const rating = Math.max(1, Math.min(5, Math.round(mean + r.gauss(0, 0.8))));
          const lang = people.core(o.customer).home.country;
          const text = reviewText(Rng.of(seed, 'review-text', o.id, i), p, rating, COUNTRY_BY_CODE[lang]!.culture, o.lateBy > 2);
          later(base + r.between(3, 40), 'reviews', [0, p.id, o.customer, o.id, null, rating, text.title, text.body, text.language, r.geometric(0.35)]);
          if (text.injection) later(base + r.between(3, 40), 'truth_reviews', [o.id, i + 1, 'injection', text.injection]);
        }
      }
    });
    const total = subtotal - discount + (cinfo.tax === 'added' ? tax : 0);
    if (o.day < w.from) return;
    stats.orders++;
    emit('orders', [o.id, o.number, o.channel, o.cafe?.id ?? null, o.customer, o.account, o.sub, country, cur, isoUtc(o.instant), wallClock(o.instant, ZONES[o.zone]!), o.zone, o.payment, o.dc === null ? null : net.dcs[o.dc]!.id, o.shipped === null ? null : iso(o.shipped), o.delivered === null ? null : iso(o.delivered), o.lines.length, subtotal, discount, tax, total]);
    if (o.dc !== null && o.shipped !== null) {
      shipmentId++;
      const weight = o.lines.reduce((s, ln) => s + ln.sku.weight * ln.qty, 0) / 1000;
      const lane = dcLane.get(`${net.dcs[o.dc]!.id}|${country}`);
      emit('shipments', [shipmentId, 'customer', o.id, 'dc', net.dcs[o.dc]!.id, 'customer', o.customer ?? o.account, o.channel === 'wholesale' ? 'truck' : 'parcel', CARRIERS[(o.id % 5 + 5) % 5], iso(o.shipped), iso(o.delivered! - o.lateBy), iso(o.delivered!), fixed(weight, 3), Math.round((lane?.costPerKg ?? 120) * Math.max(0.5, weight))]);
    }
  };

  const paymentOf = (r: Rng, country: string, day: Day, channel: OrderChannel): string => {
    if (channel === 'wholesale') return 'invoice';
    const years = Math.max(0, yearsSince(day, 2016));
    if (channel === 'online') return r.chance(0.05) ? 'gift card' : r.chance(0.2 + 0.02 * years) ? 'mobile' : 'card';
    let cash = (CASH[country] ?? 0.2) * Math.max(0.15, 1 - 0.07 * years);
    if (day >= EVENT_DAY['cafe-closures-2020']!) cash *= 0.7;
    const mobile = Math.min(0.45, 0.05 + 0.04 * years);
    const x = r.next();
    return x < cash ? 'cash' : x < cash + mobile ? 'mobile' : x < cash + mobile + 0.015 ? 'gift card' : 'card';
  };
  const localInstant = (r: Rng, day: Day, zone: string, hours: number[], from: number, to: number): number => {
    let total = 0;
    for (let h = from; h < to; h++) total += hours[h] ?? 0;
    let x = r.next() * total;
    let hour = from;
    for (let h = from; h < to; h++) {
      x -= hours[h] ?? 0;
      if (x <= 0) {
        hour = h;
        break;
      }
    }
    const sec = hour * 3600 + r.int(3600);
    return localToInstant(ZONES[zone]!, day * 86400 + sec);
  };
  const menuCumFor = (cafe: Cafe, day: Day, c: number): { items: Product[]; cum: Float64Array } => {
    const { temp } = weatherOf(cafe.city, day);
    const items: Product[] = [];
    const wts: number[] = [];
    for (const p of menuProducts) {
      const life = lifeAt(p, day);
      if (life <= 0) continue;
      let f = p.popularity * life * seasonAt(p.season, day, southern[c]!);
      if (p.season === 'iced') f *= Math.min(6, Math.max(0.15, exp(0.11 * (temp - 18))));
      else if (p.season === 'winter') f *= Math.min(2, Math.max(0.35, exp(-0.045 * (temp - 15))));
      f *= promoLift(p, c, 0, day);
      items.push(p);
      wts.push(f);
    }
    let acc = 0;
    return { items, cum: Float64Array.from(wts.map((x) => (acc += x))) };
  };

  /** Spread `lines` of a country and retail channel over products as the draw would: by a cluster mix over leaves, then
   * by product weight among the products sold there. */
  const ONLINE_MIX = [0.08, 0.07, 0.3, 0.2, 0.2, 0.15, 0];
  const ANON_MIX = [0, 0, 0, 0, 0, 0, 1];
  const shelfLines = new Float64Array(C);
  const leafMix = new Float64Array(L);
  const expect = (c: number, k: number, lines: number, mix: number[]) => {
    leafMix.fill(0);
    for (let cl = 0; cl < NCL; cl++) {
      if (!mix[cl]) continue;
      const cum = leafCum[(c * 3 + k) * NCL + cl]!;
      const total = cum[L - 1]!;
      if (!(total > 0)) continue;
      for (let li = 0; li < L; li++) leafMix[li]! += (mix[cl]! * (cum[li]! - (li ? cum[li - 1]! : 0))) / total;
    }
    for (let li = 0; li < L; li++) {
      if (!(leafMix[li]! > 0)) continue;
      const list = byLeaf[k]![li]!;
      const pc = leafProdCum[k]![li]!;
      let availSum = 0;
      for (let j = 0; j < list.length; j++) if (avail[(prodIndex.get(list[j]!.id)! * C + c) * 3 + k]) availSum += pc[j]! - (j ? pc[j - 1]! : 0);
      if (!(availSum > 0)) continue;
      const qty = 1 + LEAVES[li]!.qty * (k === 0 ? 0.5 : 1);
      for (let j = 0; j < list.length; j++) {
        const pi = prodIndex.get(list[j]!.id)!;
        if (!avail[(pi * C + c) * 3 + k]) continue;
        const e = lines * leafMix[li]! * ((pc[j]! - (j ? pc[j - 1]! : 0)) / availSum) * qty;
        const ch = k === 0 ? 0 : k;
        tExp[tKey(pi, c, ch)]! += e;
        dExp[pi * 3 + ch]! += e;
      }
    }
  };
  const subSeq = new Int32Array(C);
  const cafeKg = new Float64Array(net.cafes.length + 1);

  // ------------------------------------------------------------ the days
  for (let day = warm; day <= w.to; day++) {
    shelfLines.fill(0);
    subSeq.fill(0);
    if (day === w.from - 14) {
      // The constrained run begins: stock set to what each SKU's forecast says it should hold.
      constrained = true;
      for (const idx of active) stock[idx] = Math.ceil(forecast(idx, day) * 45);
    }
    const m = iso(day).slice(0, 7);
    if (m !== month) {
      flushAll();
      month = m;
    }
    // Arrivals and the pending (returns, reviews) of the day.
    for (const [idx, qty] of arrivals.get(day) ?? []) {
      stock[idx]! += qty;
      onOrder[idx] = Math.max(0, onOrder[idx]! - qty);
    }
    arrivals.delete(day);
    for (const ev of pending.get(day) ?? []) {
      if (ev.table === 'returns') {
        ev.row[0] = ++returnId;
        ev.row[3] = iso(day);
        stats.returns++;
      } else if (ev.table === 'reviews') {
        ev.row[0] = ++reviewId;
        ev.row[4] = iso(day);
        stats.reviews++;
      }
      emit(ev.table, ev.row);
    }
    pending.delete(day);

    // Today's weights.
    todaysPromos = w.promotions.filter((pr) => pr.starts <= day && pr.ends >= day);
    for (let k = 0; k < 3; k++) {
      const pw = prodW[k]!;
      for (let pi = 0; pi < P; pi++) {
        const p = products[pi]!;
        if (p.leaf.source === 'menu' || !p.leaf.channels.includes(RETAIL[k]!)) {
          pw[pi] = 0;
          continue;
        }
        const life = lifeAt(p, day);
        pw[pi] = life > 0 ? p.popularity * life * (p.season !== p.leaf.season ? seasonAt(p.season, day, false) / Math.max(0.05, seasonAt(p.leaf.season, day, false)) : 1) : 0;
      }
      leafSum[k]!.fill(0);
      for (let li = 0; li < L; li++) {
        const list = byLeaf[k]![li]!;
        const cum = leafProdCum[k]![li]!;
        let acc = 0;
        for (let j = 0; j < list.length; j++) cum[j] = acc += pw[prodIndex.get(list[j]!.id)!]!;
        leafSum[k]![li] = acc;
      }
    }
    // Leaf weights by country, channel and cluster: the seasons (one value a season and hemisphere today) and the price
    // levels (one a department and country) are worked out once a day, not once a leaf.
    const seasonNorth = new Map<string, number>();
    const seasonSouth = new Map<string, number>();
    for (const leaf of LEAVES) {
      if (!seasonNorth.has(leaf.season)) {
        seasonNorth.set(leaf.season, seasonAt(leaf.season, day, false));
        seasonSouth.set(leaf.season, seasonAt(leaf.season, day, true));
      }
    }
    for (let c = 0; c < C; c++) {
      const country = countries[c]!;
      const seasons = southern[c] ? seasonSouth : seasonNorth;
      const level = new Map<string, number>();
      for (let k = 0; k < 3; k++) {
        const base = new Float64Array(L);
        for (let li = 0; li < L; li++) {
          const s = leafSum[k]![li]!;
          if (!(s > 0)) continue;
          const leaf = LEAVES[li]!;
          let pl = level.get(leaf.department);
          if (pl === undefined) level.set(leaf.department, (pl = priceLevel(leaf.department, country, day)));
          const lift = todaysPromos.length ? promoLiftLeaf(leaf, c, k) : 1;
          base[li] = s * seasons.get(leaf.season)! * lift * pow(pl, -0.5 * leaf.elasticity);
        }
        for (let cl = 0; cl < NCL; cl++) {
          const cum = leafCum[(c * 3 + k) * NCL + cl]!;
          const aff = affinity[cl] as Record<string, number>;
          let acc = 0;
          for (let li = 0; li < L; li++) cum[li] = acc += base[li]! > 0 ? base[li]! * (aff[LEAVES[li]!.department] ?? 1) : 0;
        }
      }
    }

    // Café tickets.
    for (const cafe of net.cafes) {
      const lam = cafeLambda(cafe, day) * cafeScale;
      if (lam <= 0) continue;
      const c = ci.get(cafe.city.country)!;
      const r = Rng.of(seed, 'cafe-day', cafe.id, day);
      const n = r.poisson(lam);
      const menu = menuCumFor(cafe, day, c);
      const menuTotal = menu.cum[menu.cum.length - 1] ?? 0;
      const [h0, h1] = OPEN[cafe.format];
      const sunday = weekday(day) === 7;
      const dc = dcFor(cafe.city.country, day);
      // The model's expectation, for the truth: menu items by their share, shelf products by the anonymous mix.
      if (day >= w.from || !constrained) {
        const lines = lam * 1.55;
        for (let j = 0; j < menu.items.length; j++) {
          const share = (menu.cum[j]! - (j ? menu.cum[j - 1]! : 0)) / (menuTotal || 1);
          const pi = prodIndex.get(menu.items[j]!.id)!;
          tExp[tKey(pi, c, 0)]! += lines * 0.94 * share * 1.1;
          dExp[pi * 3]! += lines * 0.94 * share * 1.1;
        }
        shelfLines[c]! += lines * 0.06;
      }
      for (let t = 0; t < n; t++) {
        const tr = Rng.of(seed, 'ticket', cafe.id, day, t);
        const member = tr.chance(0.25 + 0.025 * Math.max(0, yearsSince(day, 2016))) ? drawCafeCustomer(tr, cafe, day) : null;
        const cluster = member ? CLUSTERS.indexOf(member.cluster) : NCL - 1;
        const nl = 1 + tr.poisson(member ? 0.45 : 0.55);
        const lines: Line[] = [];
        for (let k = 0; k < nl; k++) {
          if (tr.chance(cafe.format === 'flagship' ? 0.9 : 0.94) && menuTotal > 0) {
            const p = menu.items[tr.weighted(menu.cum)]!;
            const ms = menuSkus.get(p.id)!.skus;
            const sizes = sizeShare(cafe.city.country);
            const sku = ms.length === 3 ? ms[tr.choose(sizes)]! : ms[0]!;
            const unitPrice = priceOn(sku.id, c, day);
            if (unitPrice === null) continue;
            const qty = tr.chance(0.1) ? 2 : 1;
            const promo = promoFor(p, c, 'cafe', day);
            lines.push({ sku, qty, unit: unitPrice, discount: promo ? Math.round(unitPrice * qty * promo.discount) : 0, promo: promo?.id ?? null });
            take(sku, dc, qty);
            cafeKg[cafe.id]! += 0.02 * qty;
          } else {
            const p = pickRetail(tr, c, 0, cluster, day, cafe, null);
            if (!p) continue;
            const sku = pickSku(tr, p, c, 0);
            if (!sku) continue;
            const unitPrice = priceOn(sku.id, c, day);
            if (unitPrice === null) continue;
            const asked = 1 + tr.poisson(p.leaf.qty * 0.5);
            const pi = prodIndex.get(p.id)!;
            const qty = take(sku, dc, asked);
            if (qty < asked && day >= w.from) {
              tLost[tKey(pi, c, 0)]! += asked - qty;
              dLost[pi * 3]! += asked - qty;
              stats.lost++;
            }
            if (qty === 0) continue;
            const promo = promoFor(p, c, 'shelf', day);
            lines.push({ sku, qty, unit: unitPrice, discount: promo ? Math.round(unitPrice * qty * promo.discount) : 0, promo: promo?.id ?? null });
          }
        }
        if (!lines.length) continue;
        const open = sunday ? h0 + 1 : h0;
        const close = sunday ? h1 - 1 : h1;
        const instant = localInstant(tr, day, cafe.city.zone, HOURS_CAFE, open, close);
        const id = (day - EPOCH) * 1e10 + cafe.id * 1e5 + t;
        writeOrder({ id, number: `${cafe.code}-${iso(day).replaceAll('-', '')}-${String(t + 1).padStart(4, '0')}`, channel: 'cafe', cafe, customer: member?.id ?? null, account: null, sub: null, c, instant, zone: cafe.city.zone, payment: paymentOf(tr, cafe.city.country, day, 'cafe'), dc: null, shipped: null, delivered: null, city: cafe.city, lines, day, lateBy: 0 });
      }
    }

    // Online orders and subscription deliveries.
    for (let c = 0; c < C; c++) {
      const country = countries[c]!;
      const lam = onlineLambda(c, day) * onlineScale;
      const dc = dcFor(country, day);
      const lane = dcLane.get(`${net.dcs[dc]!.id}|${country}`);
      const transit = lane?.days ?? 3;
      const zone = CITIES.filter((x) => x.country === country).sort((a, b) => b.pop - a.pop)[0]!.zone;
      // The expectation, for the truth: the mean cluster mix of online customers.
      if (lam > 0 && (day >= w.from || !constrained)) expect(c, 1, lam * 2.1, ONLINE_MIX);
      const r = Rng.of(seed, 'online-day', c, day);
      const n = r.poisson(lam);
      const orders: { customer: CustomerCore; lines: Line[]; sub: Sub | null; tr: Rng; t: number }[] = [];
      for (let t = 0; t < n; t++) {
        const tr = Rng.of(seed, 'online', c, day, t);
        const customer = drawOnlineCustomer(tr, c, day);
        if (!customer) continue;
        const cluster = CLUSTERS.indexOf(customer.cluster);
        const nl = 1 + tr.poisson(1.1);
        const lines: Line[] = [];
        for (let k = 0; k < nl; k++) {
          const p = pickRetail(tr, c, 1, cluster, day, null, null);
          if (!p) continue;
          const sku = pickSku(tr, p, c, 1);
          if (!sku) continue;
          const unitPrice = priceOn(sku.id, c, day);
          if (unitPrice === null) continue;
          const asked = 1 + tr.poisson(p.leaf.qty);
          const qty = take(sku, dc, asked);
          if (qty < asked && day >= w.from) {
            tLost[tKey(prodIndex.get(p.id)!, c, 1)]! += asked - qty;
            dLost[prodIndex.get(p.id)! * 3 + 1]! += asked - qty;
            stats.lost++;
          }
          if (qty === 0) continue;
          const promo = promoFor(p, c, 'online', day);
          lines.push({ sku, qty, unit: unitPrice, discount: promo ? Math.round(unitPrice * qty * promo.discount) : 0, promo: promo?.id ?? null });
        }
        if (lines.length) orders.push({ customer, lines, sub: null, tr, t });
      }
      for (const period of [14, 28]) {
        const due = dueBy.get(`${period}:${(((day - EPOCH) % period) + period) % period}`) ?? [];
        for (const s of due) {
          if (s.country !== c || s.start > day || (s.end !== null && s.end < day)) continue;
          const tr = Rng.of(seed, 'sub-delivery', s.id, day);
          const unitPrice = priceOn(s.sku.id, c, day);
          if (unitPrice === null) continue;
          take(s.delivered, dc, 1);
          orders.push({ customer: people.core(s.customer), lines: [{ sku: s.sku, qty: 1, unit: unitPrice, discount: 0, promo: null }], sub: s, tr, t: subSeq[c]!++ });
        }
      }
      for (const ord of orders) {
        const { tr } = ord;
        const instant = ord.sub ? localToInstant(ZONES[zone]!, day * 86400 + 6 * 3600 + tr.int(3600)) : localInstant(tr, day, zone, HOURS_ONLINE, 0, 24);
        const shipped = day + (weekday(day) >= 5 ? 8 - weekday(day) : tr.chance(0.7) ? 0 : 1);
        const [, mm, dd] = ymd(day);
        const lateBy = (mm === 12 && dd >= 10 && dd <= 22 && tr.chance(0.3) ? tr.between(1, 3) : 0) + (tr.chance(0.04) ? tr.between(2, 6) : 0);
        const delivered = shipped + transit + tr.between(0, 1) + lateBy;
        const id = (day - EPOCH) * 1e10 + ((ord.sub ? 20000 : 10000) + c) * 1e5 + ord.t;
        writeOrder({ id, number: `${ord.sub ? 'S' : 'W'}-${country}-${iso(day).replaceAll('-', '')}-${String(ord.t + 1).padStart(5, '0')}`, channel: 'online', cafe: null, customer: ord.customer.id, account: null, sub: ord.sub?.id ?? null, c, instant, zone, payment: paymentOf(tr, country, day, 'online'), dc, shipped, delivered, city: ord.customer.home.city, lines: ord.lines, day, lateBy });
      }
    }

    // Wholesale orders.
    const wholesaleLines = new Float64Array(C);
    for (const a of people.accounts) {
      const lam = accountLambda(a, day) * wholesaleScale;
      if (lam <= 0) continue;
      const c = ci.get(a.country)!;
      wholesaleLines[c]! += Math.min(0.95, lam) * 6.5;
      const r = Rng.of(seed, 'wholesale-day', a.id, day);
      if (!r.chance(Math.min(0.95, lam))) continue;
      const dc = dcFor(a.country, day);
      const nl = 3 + r.poisson(3.5);
      backordered = false;
      const lines: Line[] = [];
      for (let k = 0; k < nl; k++) {
        const p = pickRetail(r, c, 2, NCL - 1, day, null, a.id);
        if (!p) continue;
        const sku = pickSku(r, p, c, 2);
        if (!sku) continue;
        const unitPrice = priceOn(sku.id, c, day);
        if (unitPrice === null) continue;
        const qty = Math.max(1, Math.round(r.lognormal(log(3 + 3 * a.scale), 0.6)));
        take(sku, dc, qty, true);
        lines.push({ sku, qty, unit: unitPrice, discount: Math.round(unitPrice * qty * a.discount), promo: null });
      }
      if (!lines.length) continue;
      const zone = a.city.zone;
      const instant = localToInstant(ZONES[zone]!, day * 86400 + (8 + r.int(9)) * 3600 + r.int(3600));
      const lane = dcLane.get(`${net.dcs[dc]!.id}|${a.country}`);
      const late = backordered ? r.between(5, 15) : 0;
      backordered = false;
      const shipped = day + 1 + (weekday(day) === 5 ? 2 : 0) + late;
      const delivered = shipped + Math.max(1, (lane?.days ?? 3) - 1);
      const id = (day - EPOCH) * 1e10 + (30000 + a.id) * 1e5;
      writeOrder({ id, number: `B-${a.code}-${iso(day).replaceAll('-', '')}`, channel: 'wholesale', cafe: null, customer: null, account: a.id, sub: null, c, instant, zone, payment: 'invoice', dc, shipped, delivered, city: a.city, lines, day, lateBy: 0 });
    }

    if (day >= w.from || !constrained) {
      for (let c = 0; c < C; c++) {
        if (shelfLines[c]! > 0) expect(c, 0, shelfLines[c]!, ANON_MIX);
        if (wholesaleLines[c]! > 0) expect(c, 2, wholesaleLines[c]!, ANON_MIX);
      }
    }
    if (day >= w.from && want('truth_daily')) {
      for (let pi = 0; pi < P; pi++)
        for (let ch = 0; ch < 3; ch++) {
          const k = pi * 3 + ch;
          if (dExp[k]! < 0.02 && dSold[k] === 0 && dLost[k] === 0) continue;
          emit('truth_daily', [iso(day), products[pi]!.id, CH[ch], fixed(dExp[k]!, 3), dSold[k]!, dLost[k]!]);
        }
    }
    dExp.fill(0);
    dSold.fill(0);
    dLost.fill(0);
    // End of day: forecasts learn from what was asked (sold or lost).
    for (const idx of touched) {
      ewma[idx] = POW94[day - last[idx]!]! * ewma[idx]! + 0.06 * daySold[idx]!;
      last[idx] = day;
      daySold[idx] = 0;
      touchedFlag[idx] = 0;
    }
    touched.length = 0;
    const isMonday = weekday(day) === 1;
    const truthEnds = weeklyTruth ? weekday(day) === 7 : true;
    if (truthEnds) {
      flushTruth();
      tStart = day + 1;
    }
    if (isMonday && day >= w.from - 21) replenish(day);
    if (isMonday && day >= w.from) {
      for (const cafe of net.cafes) {
        const kg = cafeKg[cafe.id]!;
        cafeKg[cafe.id] = 0;
        if (kg <= 0) continue;
        const lane = cafeLane.get(cafe.id);
        if (!lane) continue;
        shipmentId++;
        emit('shipments', [shipmentId, 'replenishment', null, 'dc', lane.from, 'cafe', cafe.id, lane.mode, CARRIERS[cafe.id % 5], iso(day), iso(day + lane.days), iso(day + lane.days), fixed(kg, 3), Math.round(lane.costPerKg * kg)]);
      }
    }
    const snapshot = w.tier.inventory === 'day' || (w.tier.inventory === 'week' && isMonday) || (w.tier.inventory === 'month' && ymd(day)[2] === 1);
    if (snapshot && day >= w.from && want('inventory')) {
      const rows = active.filter((idx) => forecast(idx, day) >= 0.02 || stock[idx]! > 0 || onOrder[idx]! > 0).sort((a, b) => (a % D) - (b % D) || a - b);
      for (const idx of rows) emit('inventory', [iso(day), net.dcs[idx % D]!.id, skus[Math.floor(idx / D)]!.id, Math.max(0, Math.round(stock[idx]!)), Math.round(onOrder[idx]!)]);
    }
  }
  flushAll();
  return stats;

  // ------------------------------------------------------------ weekly replenishment
  function promoLiftLeaf(leaf: Leaf, c: number, k: number): number {
    let lift = 1;
    const country = countries[c]!;
    for (const pr of todaysPromos) {
      if (!pr.channels.includes(RETAIL[k] as never)) continue;
      if (pr.countries && !pr.countries.includes(country)) continue;
      if ((pr.scope === 'department' && pr.target === leaf.department) || (pr.scope === 'leaf' && pr.target === leaf.id)) lift = Math.max(lift, 1.1 * pow(1 / (1 - pr.discount), leaf.elasticity));
    }
    return lift;
  }

  function replenish(day: Day): void {
    // What each SKU at each centre needs: enough for its cover, less what it holds and has on order.
    const want_: { s: Sku; dc: number; qty: number; make: boolean }[] = [];
    const asked = new Map<string, number>();
    const askedUp = new Map<string, number>();
    const openCaps = new Set<string>();
    for (const pl of net.plants) for (const span of pl.capabilities) if (shareOn(pl, span.capability, day) > 0) openCaps.add(span.capability);
    const makeOf = new Map<number, boolean>();
    for (const idx of [...active].sort((a, b) => a - b)) {
      const s = Math.floor(idx / D);
      const k = idx % D;
      const sku = skus[s]!;
      const p = sku.product;
      if (day > (p.end ?? Infinity)) continue;
      let make = makeOf.get(s);
      if (make === undefined) {
        make = p.leaf.source === 'make' && (p.makeFrom === null || day >= p.makeFrom) && finalCaps(sku).every((rt) => openCaps.has(rt.capability));
        makeOf.set(s, make);
      }
      // A base stock: the lead time and two weeks more (a week to make and the lane to the centre, or the supplier's
      // lead), safety for Poisson demand over it at about 95% service, and never fewer than two units of anything that
      // sells, so a slow seller at a centre isn't always out.
      const e = forecast(idx, day);
      if (e < 0.01) continue;
      const lead = make ? 7 + leadToDc(sku, k, day) : 55;
      const cover = e * (lead + 14);
      const need = Math.max(2, cover + 1.65 * Math.sqrt(cover)) - stock[idx]! - onOrder[idx]!;
      if (need < 1) continue;
      const qty = Math.ceil(need);
      want_.push({ s: sku, dc: k, qty, make });
      if (make) for (const rt of finalCaps(sku)) asked.set(rt.capability, (asked.get(rt.capability) ?? 0) + qty * rt.minutes);
      if (make) for (const [c, m] of upstreamOf(w.bom.skuItem(sku), day)) askedUp.set(c, (askedUp.get(c) ?? 0) + qty * m);
    }
    // Capacity: rationed where asked outruns it; it follows the asking slowly.
    const ratio = new Map<string, number>();
    for (const [cap, minutes] of asked) {
      let scale = capScale.get(cap);
      const capShare = net.plants.reduce((sum, pl) => sum + shareOn(pl, cap as never, day), 0);
      if (scale === undefined || day < w.from - 14) scale = (minutes * 1.3) / Math.max(0.05, capShare);
      else scale += 0.04 * ((minutes * 1.15) / Math.max(0.05, capShare) - scale);
      capScale.set(cap, scale);
      const capacity = scale * capShare;
      ratio.set(cap, Math.min(1, capacity / Math.max(1, minutes)));
    }
    // What each capability is sized for: the SKUs' own steps and the steps upstream of them, followed as rationing's is.
    const sized = new Map(asked);
    for (const [cap, minutes] of askedUp) sized.set(cap, (sized.get(cap) ?? 0) + minutes);
    for (const [cap, minutes] of sized) {
      let scale = sizeScale.get(cap);
      const capShare = net.plants.reduce((sum, pl) => sum + shareOn(pl, cap as never, day), 0);
      if (scale === undefined || day < w.from - 14) scale = (minutes * 1.3) / Math.max(0.05, capShare);
      else scale += 0.04 * ((minutes * 1.15) / Math.max(0.05, capShare) - scale);
      sizeScale.set(cap, scale);
      capacityOf.set(cap, scale);
    }
    const contract = net.suppliers.find((sp) => sp.kind === 'contract' && sp.onboarded <= day && (sp.offboarded === null || sp.offboarded >= day)) ?? net.suppliers.find((sp) => sp.kind === 'contract');
    // A contract maker's capacity a SKU: one a week for all its centres, following what they ask for slowly.
    const contractAsk = new Map<number, number>();
    for (const x of want_) if (!x.make) contractAsk.set(x.s.id, (contractAsk.get(x.s.id) ?? 0) + x.qty);
    const contractRatio = new Map<number, number>();
    for (const [id, ask] of contractAsk) {
      const s0 = id - 1;
      if (contractCap[s0] === 0 || day < w.from - 14) contractCap[s0] = ask * 1.3;
      else contractCap[s0]! += (skus[s0]!.product.id === kettleId ? 0.006 : 0.06) * (ask * 1.2 - contractCap[s0]!);
      contractRatio.set(id, Math.min(1, contractCap[s0]! / Math.max(1, ask)));
    }
    const produced = new Map<string, { plant: number; sku: Sku; planned: number; good: number; minutes: number }>();
    const transfers = new Map<string, { plant: number; dc: number; kg: number }>();
    for (const x of want_) {
      const idx = (x.s.id - 1) * D + x.dc;
      let qty = x.qty;
      const inCobaltOut = cobaltSkus.has(x.s.id) && day >= cobaltOut[0] && day <= cobaltOut[1];
      if (inCobaltOut) qty = Math.floor(qty * 0.08);
      if (x.make) {
        let r = 1;
        for (const rt of finalCaps(x.s)) r = Math.min(r, ratio.get(rt.capability) ?? 1);
        qty = Math.floor(qty * r);
        if (qty <= 0) continue;
        // The plant: the largest share of the item's first capability among open plants, near the centre first.
        const pl = drawPlant(finalCaps(x.s)[0]!.capability, x.dc, day, x.s.id);
        if (!pl) continue;
        const lane = plantLane.get(`${pl.id}|${net.dcs[x.dc]!.id}`);
        const ramp = Math.min(1, 0.85 + 0.13 * ((day - pl.opened) / pl.rampDays));
        const good = Math.max(1, Math.round(qty * ramp));
        const arrive = day + 7 + (lane?.days ?? 4);
        onOrder[idx]! += good;
        let list = arrivals.get(arrive);
        if (!list) arrivals.set(arrive, (list = []));
        list.push([idx, good]);
        const key = `${pl.id}|${x.s.id}`;
        const e = produced.get(key) ?? { plant: pl.id, sku: x.s, planned: 0, good: 0, minutes: 0 };
        e.planned += qty;
        e.good += good;
        e.minutes += finalCaps(x.s).reduce((sum, rt) => sum + rt.minutes * qty, 0);
        produced.set(key, e);
        const tk = `${pl.id}|${x.dc}`;
        const t = transfers.get(tk) ?? { plant: pl.id, dc: x.dc, kg: 0 };
        t.kg += (good * x.s.weight) / 1000;
        transfers.set(tk, t);
      } else {
        // Bought: from a contract maker whose capacity follows demand slowly (the kettle before Monterrey).
        const r0 = Rng.of(seed, 'buy', x.s.id, x.dc, day);
        qty = Math.floor(qty * (contractRatio.get(x.s.id) ?? 1));
        if (qty <= 0) continue;
        const supplier = contract;
        const lead = supplier ? Math.max(5, Math.round(supplier.leadDays + r0.gauss(0, supplier.leadSpread))) : 45;
        const arrive = day + lead;
        onOrder[idx]! += qty;
        let list = arrivals.get(arrive);
        if (!list) arrivals.set(arrive, (list = []));
        list.push([idx, qty]);
        if (day >= w.from && supplier) {
          poId++;
          const unitCost = costOf(x.s, day);
          emit('purchase_orders', [poId, supplier.id, 'dc', net.dcs[x.dc]!.id, w.bom.skuItem(x.s), fixed(qty, 3), unitCost, iso(day), iso(day + supplier.leadDays), arrive <= w.to ? iso(arrive) : null]);
        }
      }
    }
    if (day < w.from) return;
    for (const e of produced.values()) {
      workId++;
      emit('work_orders', [workId, e.plant, w.bom.skuItem(e.sku), iso(day), e.planned, e.good, e.planned - e.good, Math.round(e.minutes)]);
    }
    for (const t of transfers.values()) {
      shipmentId++;
      const lane = plantLane.get(`${t.plant}|${net.dcs[t.dc]!.id}`);
      emit('shipments', [shipmentId, 'transfer', null, 'plant', t.plant, 'dc', net.dcs[t.dc]!.id, lane?.mode ?? 'truck', CARRIERS[(t.plant + t.dc) % 5], iso(day + 7), iso(day + 7 + (lane?.days ?? 4)), iso(day + 7 + (lane?.days ?? 4)), fixed(t.kg, 3), Math.round((lane?.costPerKg ?? 20) * t.kg)]);
    }
    // Materials for the week's production: bought monthly on the first Monday, from the suppliers of each.
    if (ymd(day)[2] <= 7) buyMaterials(day, [...produced.values()]);
  }

  function buyMaterials(day: Day, made: { plant: number; sku: Sku; good: number }[]): void {
    // Explode each produced SKU to what is bought, by plant, scaled to a month.
    const need = new Map<string, number>();
    const explode = (item: string, qty: number, plant: number, depth: number) => {
      if (depth > 6) return;
      const it = w.bom.items.get(item);
      if (!it) return;
      if (it.source === 'buy') {
        const k = `${plant}|${item}`;
        need.set(k, (need.get(k) ?? 0) + qty);
        return;
      }
      for (const r of w.bom.childrenOn(item, day)) explode(r.child, qty * r.qty, plant, depth + 1);
    };
    for (const m of made) explode(w.bom.skuItem(m.sku), m.good * 4.3, m.plant, 0);
    for (const [k, qty] of need) {
      const [plantId, item] = k.split('|') as [string, string];
      const origin = item.startsWith('GC-') || item.startsWith('TL-') ? item.slice(3).replace(/-DECAF$/, '') : item;
      const candidates = net.suppliers.filter((s) => s.supplies.includes(origin) && s.onboarded <= day && (s.offboarded === null || s.offboarded >= day));
      if (!candidates.length) continue;
      const r = Rng.of(seed, 'material', k, day);
      const sp = candidates[r.int(candidates.length)]!;
      let lead = Math.max(1, Math.round(sp.leadDays + r.gauss(0, sp.leadSpread)));
      if (!r.chance(sp.reliability)) lead += r.between(3, 20);
      if (item === 'RM-COBALT' && day >= cobaltOut[0] && day <= cobaltOut[1]) lead = cobaltOut[1] - day + r.between(14, 30);
      poId++;
      const it = w.bom.items.get(item)!;
      const received = day + lead;
      emit('purchase_orders', [poId, sp.id, 'plant', Number(plantId), item, fixed(qty, 3), standardCost(w.bom, item, day, w.coffee), iso(day), iso(day + sp.leadDays), received <= w.to ? iso(received) : null]);
      void it;
    }
  }

  function dist(a: City, b: City): number {
    const dx = (a.lng - b.lng) * cos(((a.lat + b.lat) / 2) * (3.141592653589793 / 180));
    const dy = a.lat - b.lat;
    return Math.sqrt(dx * dx + dy * dy) * 111;
  }
}

export { rateOn, cropAt };
