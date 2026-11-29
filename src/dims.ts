/**
 * The tables that don't happen day by day: reference data, the catalogue, the network and the people, written from a
 * world.
 */
import { dayOf, holidays, iso, isoWeek, parseDay, weekday, ymd, type Day } from './calendar.ts';
import { CATEGORIES, DEPARTMENTS, LEAVES } from './catalog.ts';
import { fixed } from './format.ts';
import { CITIES, COUNTRIES, COUNTRY_BY_CODE, CURRENCIES, REGIONS, SUBDIVISION_RATES, regionOf } from './geo.ts';
import { BOTANICALS, COFFEE_ORIGINS, TEA_ORIGINS } from './materials.ts';
import { shareOn } from './network.ts';
import { standardCost } from './bom.ts';
import type { Sink } from './sink.ts';
import { EVENTS } from './stories.ts';
import { TABLE_BY_NAME, type Table } from './schema.ts';
import type { World } from './world.ts';
import type { Cell } from './format.ts';

const d = (day: Day | null): string | null => (day === null ? null : iso(day));
const json = (v: unknown): string => JSON.stringify(v);

/** The retail fiscal year: 4-5-4 weeks from the Sunday nearest 1 February, named by the calendar year it ends in. */
export function fiscalOf(day: Day): { year: number; period: number; week: number } {
  const startOf = (y: number) => {
    const feb1 = dayOf(y, 2, 1);
    const w = weekday(feb1) % 7; // Sunday 0
    return w <= 3 ? feb1 - w : feb1 + (7 - w);
  };
  let y = ymd(day)[0];
  let start = startOf(y);
  if (day < start) start = startOf(--y);
  const week = Math.floor((day - start) / 7) + 1;
  const pattern = [4, 5, 4, 4, 5, 4, 4, 5, 4, 4, 5, 4];
  let acc = 0;
  let period = 12;
  for (let i = 0; i < 12; i++) {
    acc += pattern[i]!;
    if (week <= acc) {
      period = i + 1;
      break;
    }
  }
  return { year: y + 1, period, week };
}

/** The window's capacity in minutes a week of each capability: generate.ts fixes the scale after calibration. */
export interface DimOptions {
  capacity: (plantId: number, capability: string, share: number) => number;
}

export function writeDims(w: World, sink: Sink, want: (t: string) => boolean, opt: DimOptions): void {
  const out = (name: string, rows: Cell[][]) => {
    if (!want(name)) return;
    const t: Table = TABLE_BY_NAME[name]!;
    sink.open(t);
    sink.write(name, rows);
  };
  const { net, people } = w;
  const countries = net.countries.map((c) => COUNTRY_BY_CODE[c]!);
  // Countries where the company only makes or ships (Mexico's plant in the extra-small tier) are listed too.
  const worked = [...new Set([...net.plants.map((p) => p.city.country), ...net.dcs.map((x) => x.city.country)])].filter((c) => !net.countries.includes(c)).map((c) => COUNTRY_BY_CODE[c]!);
  const reorg = parseDay('2024-01-01');

  out('regions', [...REGIONS.map((r) => [r.id, r.name, '2008-01-01', null] as Cell[]), ['CAN', 'Canada', iso(reorg), null]]);
  out('countries', [...countries.map((c) => [c.code, true] as const), ...worked.map((c) => [c.code, false] as const)].map(([code, sells]) => {
    const c = COUNTRY_BY_CODE[code]!;
    return [c.code, sells, c.name, c.code === 'US' ? 'NA-C' : c.region, c.currency, c.tax, c.southern, c.culture];
  }));
  out('currencies', [...new Set([...countries, ...worked].map((c) => c.currency).concat('USD'))].map((code) => [code, CURRENCIES[code]!.places]));
  const usedCities = new Set<string>([...net.cafes.map((c) => c.city.id), ...net.plants.map((p) => p.city.id), ...net.dcs.map((x) => x.city.id), ...people.accounts.map((a) => a.city.id)]);
  for (const c of CITIES) if (net.countries.includes(c.country)) usedCities.add(c.id);
  for (const id of [...usedCities]) if (!net.countries.includes(id.slice(0, 2)) && !worked.some((c) => c.code === id.slice(0, 2))) usedCities.delete(id);
  out('cities', CITIES.filter((c) => usedCities.has(c.id)).map((c) => [c.id, c.name, c.native ?? null, c.subdivision, c.country, fixed(c.lat, 4), fixed(c.lng, 4), c.zone, c.pop]));
  const taxRows: Cell[][] = [];
  for (const c of countries) {
    c.rates.forEach((r, i) => taxRows.push([c.code, fixed(r.rate, 5), c.tax, r.from, c.rates[i + 1] ? iso(parseDay(c.rates[i + 1]!.from) - 1) : null]));
  }
  for (const [scope, rates] of Object.entries(SUBDIVISION_RATES)) {
    if (!net.countries.includes(scope.slice(0, 2))) continue;
    rates.forEach((r, i) => taxRows.push([scope, fixed(r.rate, 5), COUNTRY_BY_CODE[scope.slice(0, 2)]!.tax, r.from, rates[i + 1] ? iso(parseDay(rates[i + 1]!.from) - 1) : null]));
  }
  out('tax_rates', taxRows);
  const cal: Cell[][] = [];
  for (let day = w.from; day <= w.to; day++) {
    const [y, m] = ymd(day);
    const wk = isoWeek(day);
    const f = fiscalOf(day);
    cal.push([iso(day), y, Math.floor((m - 1) / 3) + 1, m, wk.year, wk.week, weekday(day), f.year, f.period, f.week]);
  }
  out('calendar', cal);
  const hol: Cell[][] = [];
  for (let y = ymd(w.from)[0]; y <= ymd(w.to)[0]; y++) for (const c of net.countries) for (const h of holidays(c, y)) if (h.day >= w.from && h.day <= w.to) hol.push([iso(h.day), c, h.name, h.kind, h.closed]);
  out('holidays', hol);
  if (want('weather')) {
    sink.open(TABLE_BY_NAME.weather!);
    for (let day = w.from; day <= w.to; day++) {
      const rows: Cell[][] = [];
      for (const [cityId, temps] of w.weather.temp) {
        const i = day - w.weather.from;
        rows.push([iso(day), cityId, fixed(temps[i]! / 10, 1), fixed(w.weather.rain.get(cityId)![i]! / 10, 1)]);
      }
      sink.write('weather', rows);
    }
  }
  if (want('fx_rates')) {
    sink.open(TABLE_BY_NAME.fx_rates!);
    const codes = [...new Set(countries.map((c) => c.currency))].filter((c) => c !== 'USD');
    const rows: Cell[][] = [];
    for (let day = w.from; day <= w.to; day++) for (const code of codes) rows.push([iso(day), code, fixed(w.fx[code]!.values[day - w.fx[code]!.from]!, 6)]);
    sink.write('fx_rates', rows);
  }
  if (want('market_prices')) {
    sink.open(TABLE_BY_NAME.market_prices!);
    const rows: Cell[][] = [];
    for (let day = w.from; day <= w.to; day++) {
      rows.push([iso(day), 'arabica', fixed(w.coffee.arabica.values[day - w.coffee.arabica.from]!, 4)], [iso(day), 'robusta', fixed(w.coffee.robusta.values[day - w.coffee.robusta.from]!, 4)]);
    }
    sink.write('market_prices', rows);
  }

  // Catalogue.
  const moved = parseDay('2024-03-01');
  const parentNow = (leafId: string, cat: string | null, dept: string) => (leafId === 'TE-CH-LM' ? 'TE-MT' : (cat ?? dept));
  out('categories', [
    ...DEPARTMENTS.map((x) => [x.id, null, 1, x.name, null, null] as Cell[]),
    ...CATEGORIES.map((x) => [x.id, x.department, 2, x.name, null, null] as Cell[]),
    ...LEAVES.map((l) => [l.id, parentNow(l.id, l.category, l.department), l.category ? 3 : 2, l.name, l.season, l.source] as Cell[]),
  ]);
  out('category_history', [
    ...DEPARTMENTS.map((x) => [x.id, null, '2008-01-01', null] as Cell[]),
    ...CATEGORIES.map((x) => [x.id, x.department, '2008-01-01', null] as Cell[]),
    ...LEAVES.flatMap((l): Cell[][] => (l.id === 'TE-CH-LM' ? [[l.id, l.category, '2008-01-01', iso(moved - 1)], [l.id, 'TE-MT', iso(moved), null]] : [[l.id, l.category ?? l.department, '2008-01-01', null]])),
  ]);
  out('origins', [
    ...COFFEE_ORIGINS.map((o) => [o.id, 'coffee', o.region, o.country, o.countryName, o.city, fixed(o.lat, 3), fixed(o.lng, 3), o.species, o.process, null, o.altitude, o.harvest[0], o.harvest[1], o.acidity, o.body, o.sweetness, o.bitterness, json(o.notes)] as Cell[]),
    ...TEA_ORIGINS.map((o) => [o.id, 'tea', o.region, o.country, o.countryName, o.city, fixed(o.lat, 3), fixed(o.lng, 3), null, null, o.type, null, o.harvest[0], o.harvest[1], null, null, null, null, json(o.notes)] as Cell[]),
    ...BOTANICALS.map((o) => [o.id, 'botanical', o.name, o.country, o.countryName, o.city, fixed(o.lat, 3), fixed(o.lng, 3), null, null, null, null, o.harvest[0], o.harvest[1], null, null, null, null, json([])] as Cell[]),
  ]);
  out('products', w.products.map((p) => [p.id, p.code, p.name, p.leaf.id, p.collection, p.origin, p.roast, iso(p.launch), d(p.end), p.assortment, p.privateLabel, p.replaces, d(p.makeFrom), p.description, json(p.tags)]));
  out('skus', w.skus.map((s) => [s.id, s.code, s.gtin, s.product.id, s.label, s.content, s.weight, json(s.channels), s.countries ? json(s.countries) : null]));
  out('prices', w.prices.map((r) => [r.sku, r.country, r.currency, iso(r.from), d(r.to), r.price, r.reason]));
  out('promotions', w.promotions.map((p) => [p.id, p.code, p.name, fixed(p.discount, 2), iso(p.starts), iso(p.ends), json(p.channels), p.scope, p.target, p.countries ? json(p.countries) : null]));
  out('items', [...w.bom.items.values()].map((i) => [i.id, i.kind, i.name, i.uom, i.source, i.shelfLife, i.sku ?? null]));
  out('bom', w.bom.rows.map((r) => [r.parent, r.child, fixed(r.qty, 6), iso(r.from), d(r.to)]));
  out('routings', w.bom.routings.map((r) => [r.item, r.seq, r.capability, fixed(r.minutes, 3)]));
  if (want('standard_costs')) {
    const rows: Cell[][] = [];
    for (let y = ymd(w.from)[0]; y <= ymd(w.to)[0]; y++) {
      const memo = new Map<string, number>();
      const day = dayOf(y, 1, 1);
      for (const it of w.bom.items.values()) if (it.kind === 'sku' || it.kind === 'blend' || it.kind === 'roast' || it.kind === 'teablend' || it.kind === 'subassembly') rows.push([it.id, y, standardCost(w.bom, it.id, day, w.coffee, 3600, memo)]);
    }
    out('standard_costs', rows);
  }

  // Network.
  out('plants', net.plants.map((p) => [p.id, p.code, p.name, p.city.id, fixed(p.city.lat, 4), fixed(p.city.lng, 4), iso(p.opened), d(p.closed), p.hourly]));
  out('plant_capabilities', net.plants.flatMap((p) => p.capabilities.map((c) => [p.id, c.capability, opt.capacity(p.id, c.capability, c.share), iso(Math.max(c.from, p.opened)), d(c.to ?? p.closed)] as Cell[])));
  out('distribution_centres', net.dcs.map((x) => [x.id, x.code, x.name, x.city.id, fixed(x.city.lat, 4), fixed(x.city.lng, 4), iso(x.opened), d(x.closed), json(x.serves)]));
  out('cafes', net.cafes.map((c) => [c.id, c.code, c.name, c.city.id, c.format, fixed(c.lat, 5), fixed(c.lng, 5), c.seats, iso(c.opened), d(c.closed), c.heir]));
  out('cafe_regions', net.cafes.flatMap((c): Cell[][] => {
    const before = regionOf(c.city);
    if (c.city.country === 'CA' && c.opened < reorg && (c.closed === null || c.closed >= reorg)) return [[c.id, before, iso(c.opened), iso(reorg - 1)], [c.id, 'CAN', iso(reorg), d(c.closed)]];
    return [[c.id, c.city.country === 'CA' && c.opened >= reorg ? 'CAN' : before, iso(c.opened), d(c.closed)]];
  }));
  out('suppliers', net.suppliers.map((s) => [s.id, s.code, s.name, s.kind, s.place.city, s.place.country, fixed(s.place.lat, 3), fixed(s.place.lng, 3), json(s.supplies), iso(s.onboarded), d(s.offboarded), s.leadDays, fixed(s.reliability, 3)]));
  out('lanes', net.lanes.map((l) => [l.id, l.fromKind, l.from, l.toKind, String(l.to), l.mode, l.km, l.days, l.costPerKg, iso(l.from_), d(l.to_)]));

  // People. Customers are written in blocks, so the extra-large tier's millions never sit in memory.
  if (want('customers') || want('truth_customers')) {
    if (want('customers')) sink.open(TABLE_BY_NAME.customers!);
    if (want('truth_customers')) sink.open(TABLE_BY_NAME.truth_customers!);
    const block = 50000;
    for (let start = 1; start <= people.total; start += block) {
      const rows: Cell[][] = [];
      const truth: Cell[][] = [];
      for (let id = start; id < Math.min(people.total + 1, start + block); id++) {
        const core = people.core(id);
        if (core.joined > w.to) continue;
        if (want('customers')) {
          const c = people.customer(id);
          rows.push([c.id, c.uuid, c.home.cafe, c.home.country, c.city.id, c.name.full, c.name.latin, c.email, c.phone, c.birthYear, c.street, c.postal, fixed(c.lat, 4), fixed(c.lng, 4), c.segment, iso(c.joined), c.member, c.marketing, c.language, c.referredBy]);
        }
        if (want('truth_customers')) truth.push([id, core.cluster, d(core.left), fixed(core.visits, 3), fixed(core.orders, 3), core.fate]);
      }
      if (want('customers')) sink.write('customers', rows);
      if (want('truth_customers')) sink.write('truth_customers', truth);
    }
  }
  out('accounts', people.accounts.map((a) => [a.id, a.code, a.name, a.kind, a.segment, a.country, a.city.id, iso(a.opened), d(a.closed), fixed(a.discount, 2), a.terms, a.manager, a.creditLimit]));
  const histFrom = w.from - 365;
  const keep = new Set(people.employees.filter((e) => (e.left === null || e.left >= histFrom) && e.hired <= w.to).map((e) => e.id));
  out('employees', people.employees.filter((e) => keep.has(e.id)).map((e) => [e.id, e.code, e.name.full, e.email, iso(e.hired), d(e.left), e.country, e.birthYear]));
  out('employee_roles', people.roles.filter((r) => keep.has(r.employee) && r.from <= w.to).map((r) => {
    const [kind, id] = r.site.includes(':') ? r.site.split(':') : ['hq', null];
    return [r.employee, r.title, r.department, kind, id === null ? null : Number(id), r.manager !== null && keep.has(r.manager) ? r.manager : null, iso(r.from), d(r.to), r.salary, r.currency] as Cell[];
  }));
  out('events', EVENTS.map((e) => [e.id, e.kind, e.title, e.starts, e.ends, e.effect, json(e.seenIn)]));
  out('truth_products', w.products.map((p) => [p.id, p.profile, fixed(p.popularity, 4), fixed(p.quality, 3), fixed(p.life.level, 3), fixed(p.life.drift, 3), d(p.life.trigger ?? null), p.life.peak === undefined ? null : fixed(p.life.peak, 2)]));
  void shareOn;
}
