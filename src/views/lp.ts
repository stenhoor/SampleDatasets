/**
 * The LP view (smaltlp): models of the company's own decisions, built from the clean core, in every form smaltlp
 * reads (free MPS, fixed MPS, CPLEX LP, and the long tables its `/tables` entry builds a model from), each with its
 * answer worked out exactly here, without a solver library:
 *
 * | Model | Kind | Built from | Answer by |
 * | --- | --- | --- | --- |
 * | transport | LP | a week's roasted coffee, plants to centres | min-cost flow (whole grams and cents) |
 * | network | LP | the last weeks, plants to centres to cafés and countries, sea lead times, air, a co-packer, stock | min-cost flow |
 * | network surge | LP, infeasible | the same without the co-packer, demand above everything that can be made | its totals, and min-cost flow |
 * | staffing | ILP | the cafés' opening hours and traffic shape, shifts of 4, 6 and 8 hours | min-cost flow (an interval matrix: its relaxation is whole) |
 * | facility | MILP | where to put distribution centres: candidates, capacities, fixed costs, demand by city | every subset, each a min-cost flow |
 * | blending | LP | a blend's recipe re-made from the green coffees on offer, within its flavour band | exact rational simplex |
 * | blending, out of reach | LP, infeasible | a body no arabica reaches | exact rational simplex |
 * | blending, margin | LP, unbounded | as much blend as sells, no limit | exact rational simplex |
 * | promotions | MILP (0–1 knapsack) | the last quarter's revenue and margin by category and country | dynamic programming |
 *
 * Quantities are kilograms to three places (whole grams in the answer's arithmetic) and US cents, so every
 * objective is exact: a min-cost flow's in thousandths of a cent, a simplex's a fraction.
 */
import { dayOf, iso, weekday, ymd, type Day } from '../calendar.ts';
import { HOURS_CAFE, OPEN } from '../days.ts';
import { haversineKm } from '../dmath.ts';
import type { Cell } from '../format.ts';
import { CITIES, COUNTRY_BY_CODE, CURRENCIES, regionOf, type City } from '../geo.ts';
import { COFFEE_ORIGINS, inHarvest } from '../materials.ts';
import type { Cafe, Lane } from '../network.ts';
import { at } from '../prices.ts';
import { Rng } from '../rng.ts';
import { col, read, toUsdCents, viewTable, type ViewContext } from './common.ts';
import { dec, fitsFixed, lpText, Model, mpsText, safeName, shortNames } from './lp/model.ts';
import { knapsack, minCostFlow, rat, ratString, ratText, simplex, type Arc, type Rat } from './lp/solve.ts';

const V = 'lp';
const INSTANCES = viewTable('lp_instances', 'Each model: its size, its files and its answer (status and objective, worked out exactly).', 'an instance', ['instance'], [
  col('instance', 'text', 'Instance id; its files are lp/<instance>.mps, .fixed.mps, .lp and .json.'), col('model', 'text', 'Model family.'), col('kind', 'text', 'LP, ILP or MILP.', { values: ['LP', 'ILP', 'MILP'] }), col('sense', 'text', 'minimize or maximize.'), col('about', 'text', 'What it decides.'),
  col('variables', 'int', 'Columns.'), col('integers', 'int', 'Integer and binary columns.'), col('constraints', 'int', 'Rows (the objective not counted).'), col('nonzeros', 'int', 'Matrix entries.'),
  col('status', 'text', 'optimal, infeasible or unbounded.', { values: ['optimal', 'infeasible', 'unbounded'] }), col('objective', 'text', 'The optimum, as a decimal (9 places at most), empty unless optimal.', { nullable: true }), col('objective_exact', 'text', 'The optimum as an exact fraction.', { nullable: true }),
  col('unique', 'bool', 'x is the only optimal point (every nonbasic reduced cost positive); empty where not known.', { nullable: true }), col('method', 'text', 'How the answer was found.'), col('units', 'text', 'What the numbers are in.'), col('fixed_mps', 'bool', 'A fixed-MPS file was written (every number fits 12 characters).'),
]);
const VARIABLES = viewTable('lp_variables', 'Every model’s columns, as smaltlp/tables `addVariables` reads them.', 'a column of an instance', ['instance', 'name'], [
  col('instance', 'text', 'Instance.'), col('name', 'text', 'Column name (free MPS and LP files).'), col('short', 'text', 'Its 8-character name in the fixed MPS file.'), col('low', 'text', 'Lower bound, a decimal; empty for none.', { nullable: true }), col('up', 'text', 'Upper bound; empty for none.', { nullable: true }), col('cat', 'text', 'Continuous, Integer or Binary.', { values: ['Continuous', 'Integer', 'Binary'] }), col('cost', 'text', 'Objective coefficient.'),
]);
const LIMITS = viewTable('lp_constraints', 'Every model’s rows, as smaltlp/tables `addConstraints` reads its limits.', 'a row of an instance', ['instance', 'name'], [
  col('instance', 'text', 'Instance.'), col('name', 'text', 'Row name.'), col('short', 'text', 'Its 8-character name in the fixed MPS file.'), col('sense', 'text', '<=, >= or =.', { values: ['<=', '>=', '='] }), col('rhs', 'text', 'Right-hand side.'),
]);
const TERMS = viewTable('lp_terms', 'Every model’s matrix as a long table (constraint, variable, coefficient), as smaltlp/tables `addConstraints` reads its terms.', 'a matrix entry', ['instance', 'constraint', 'variable'], [
  col('instance', 'text', 'Instance.'), col('constraint', 'text', 'Row name.'), col('variable', 'text', 'Column name.'), col('coefficient', 'text', 'Coefficient.'),
]);
const SOLUTIONS = viewTable('lp_solutions', 'One optimal point of each small instance (where `unique` is false another may be as good): nonzero values only.', 'a column’s value', ['instance', 'variable'], [
  col('instance', 'text', 'Instance.'), col('variable', 'text', 'Column name.'), col('value', 'text', 'Its value, a decimal (exact where the instance’s answer is).'),
]);
export const LP_TABLES = [INSTANCES, VARIABLES, LIMITS, TERMS, SOLUTIONS];

/** Illustrative pay, US cents an hour (not sourced: the generator's own setting). */
const WAGE: Record<string, number> = { US: 1700, CA: 1650, MX: 350, GB: 1550, IE: 1700, DE: 1700, FR: 1650, NL: 1700, ES: 1250, IT: 1250, SE: 1800, PL: 750, CH: 2900, JP: 1100, AU: 2050, NZ: 1650 };
/** Roasted coffee held at a centre, US cents a kilogram a week. */
const HOLD = 3;
/** Minutes of roasting a kilogram takes (src/bom.ts). */
const ROAST_MINUTES = 1.2;

interface Truth {
  status: 'optimal' | 'infeasible' | 'unbounded';
  objective: Rat | null;
  unique: boolean | null;
  method: string;
}

interface Instance {
  id: string;
  model: string;
  kind: 'LP' | 'ILP' | 'MILP';
  about: string;
  units: string;
  m: Model;
  truth: Truth;
  /** One optimal point: column index → exact value. */
  solution?: Map<number, Rat>;
  notes?: Record<string, unknown>;
}

const kg = (grams: number) => grams / 1000;
const millicents = (n: bigint) => rat(n, 1000n);

export function lpView({ world, core, out }: ViewContext): void {
  const net = world.net;
  const tierName = world.tier.name;
  // The planning weeks: whole Monday-to-Sunday weeks ending on the window's last Sunday.
  const lastSunday = world.to - (weekday(world.to) % 7);
  const H = tierName === 'xs' ? 4 : tierName === 's' ? 8 : 13;
  const start = lastSunday - 7 * H + 1;

  // Roasted coffee a unit of each SKU holds or a café drink uses, kilograms (roasts and blends; a blend is roasted).
  const memo = new Map<string, number>();
  const kgOf = (item: string): number => {
    const hit = memo.get(item);
    if (hit !== undefined) return hit;
    const it = world.bom.items.get(item);
    let v = 0;
    if (it && (it.kind === 'roast' || it.kind === 'blend')) v = 1;
    else for (const r of world.bom.childrenOn(item, start)) v += r.qty * kgOf(r.child);
    memo.set(item, v);
    return v;
  };
  const skuKg = world.skus.map((s) => (s.product.leaf.department === 'CM' ? world.bom.menuRecipe(s).reduce((sum, r) => sum + r.qty * kgOf(r.child), 0) : kgOf(world.bom.skuItem(s))));

  // Demand: roasted coffee sold a week, grams, at each café and in each country (online, subscriptions, wholesale).
  const EPOCH = dayOf(2008, 1, 1); // order ids count days from here (src/days.ts)
  const accountById = new Map(world.people.accounts.map((a) => [a.id, a]));
  const cafeDemand = new Map<number, Float64Array>();
  const countryDemand = new Map<string, Float64Array>();
  const lines = read(core, 'order_lines');
  for (const r of lines.rows) {
    const id = r[lines.at.order_id!] as number;
    const day = Math.floor(id / 1e10) + EPOCH;
    if (day < start || day > lastSunday) continue;
    const g = (r[lines.at.qty!] as number) * skuKg[(r[lines.at.sku_id!] as number) - 1]! * 1000;
    if (g <= 0) continue;
    const k = Math.floor((day - start) / 7);
    const place = Math.floor(id / 1e5) % 1e5;
    let arr: Float64Array | undefined;
    if (place < 10000) {
      arr = cafeDemand.get(place);
      if (!arr) cafeDemand.set(place, (arr = new Float64Array(H)));
    } else {
      const cc = place < 30000 ? net.countries[place % 10000]! : accountById.get(place - 30000)!.country;
      arr = countryDemand.get(cc);
      if (!arr) countryDemand.set(cc, (arr = new Float64Array(H)));
    }
    arr[k]! += g;
  }
  for (const a of [...cafeDemand.values(), ...countryDemand.values()]) for (let k = 0; k < H; k++) a[k] = Math.round(a[k]!);

  // Plants that roast through the horizon, their capacity a week (grams) and their cost a kilogram (US cents).
  const caps = read(core, 'plant_capabilities');
  const roastMinutes = new Map<number, number>();
  for (const r of caps.rows) {
    if (r[caps.at.capability!] !== 'roasting') continue;
    const from = r[caps.at.valid_from!] as string;
    const to = r[caps.at.valid_to!] as string | null;
    if (from <= iso(start) && (to === null || to >= iso(lastSunday))) roastMinutes.set(r[caps.at.plant_id!] as number, r[caps.at.capacity_minutes_per_week!] as number);
  }
  const plants = net.plants.filter((p) => (roastMinutes.get(p.id) ?? 0) > 0);
  const capOf = new Map(plants.map((p) => [p.id, Math.floor((roastMinutes.get(p.id)! / ROAST_MINUTES) * 1000)]));
  const green = Math.round(at(world.coffee.arabica, start) * 100) + 150;
  const inbound = (plant: number) => {
    const ls = net.lanes.filter((l) => l.fromKind === 'supplier' && l.toKind === 'plant' && l.to === plant && net.suppliers[l.from - 1]!.kind === 'coffee');
    return ls.length ? Math.round(ls.reduce((s, l) => s + l.costPerKg, 0) / ls.length) : 40;
  };
  const prodCost = new Map(plants.map((p) => [p.id, Math.round((green + inbound(p.id)) * 1.19 + (p.hourly * 1.5) / 60)]));

  const open = (l: Lane) => l.from_ <= start && (l.to_ === null || l.to_ >= lastSunday);
  const dcs = net.dcs.filter((d) => d.opened <= start && (d.closed === null || d.closed >= lastSunday));
  const dcIds = new Set(dcs.map((d) => d.id));
  const plantLane = new Map<string, Lane>();
  const toCafe = new Map<number, Lane[]>();
  const toCountry = new Map<string, Lane[]>();
  for (const l of net.lanes) {
    if (!open(l)) continue;
    if (l.fromKind === 'plant' && l.toKind === 'dc' && capOf.has(l.from) && dcIds.has(l.to as number)) plantLane.set(`${l.from}|${l.to}`, l);
    else if (l.fromKind === 'dc' && dcIds.has(l.from) && l.toKind === 'cafe') {
      const list = toCafe.get(l.to as number) ?? [];
      list.push(l);
      toCafe.set(l.to as number, list);
    } else if (l.fromKind === 'dc' && dcIds.has(l.from) && l.toKind === 'country') {
      const list = toCountry.get(l.to as string) ?? [];
      list.push(l);
      toCountry.set(l.to as string, list);
    }
  }
  // Only demand a lane reaches.
  for (const id of [...cafeDemand.keys()]) if (!toCafe.has(id)) cafeDemand.delete(id);
  for (const cc of [...countryDemand.keys()]) if (!toCountry.has(cc)) countryDemand.delete(cc);
  const cafeIds = [...cafeDemand.keys()].sort((a, b) => a - b);
  const countryIds = [...countryDemand.keys()].sort();
  // Stock on hand at each centre on the last snapshot before the horizon, grams of roasted coffee.
  const inv = read(core, 'inventory');
  let snap = '';
  for (const r of inv.rows) {
    const s = r[inv.at.snapshot_on!] as string;
    if (s <= iso(start) && s > snap) snap = s;
  }
  const initial = new Map<number, number>();
  for (const r of inv.rows) {
    if (r[inv.at.snapshot_on!] !== snap) continue;
    const d = r[inv.at.dc_id!] as number;
    initial.set(d, (initial.get(d) ?? 0) + (r[inv.at.on_hand!] as number) * skuKg[(r[inv.at.sku_id!] as number) - 1]! * 1000);
  }
  for (const [d, g] of initial) initial.set(d, Math.round(g));

  const instances: Instance[] = [];
  const dcCode = (id: number) => net.dcs[id - 1]!.code;
  const plantCode = (id: number) => net.plants[id - 1]!.code;
  const cafeCode = (id: number) => net.cafes[id - 1]!.code;
  const totalDemand = (weeks: number) => {
    let s = 0;
    for (const a of [...cafeDemand.values(), ...countryDemand.values()]) for (let k = 0; k < weeks; k++) s += a[k]!;
    return s;
  };

  // ---------------------------------------------------------------- transport: one week, plants to centres
  {
    // Each centre's demand: what its cafés and countries took in the horizon's last week, each from its cheapest lane.
    const dem = new Map<number, number>();
    const k = H - 1;
    for (const id of cafeIds) {
      const l = [...toCafe.get(id)!].sort((a, b) => a.costPerKg - b.costPerKg || a.from - b.from)[0]!;
      dem.set(l.from, (dem.get(l.from) ?? 0) + cafeDemand.get(id)![k]!);
    }
    for (const cc of countryIds) {
      const l = [...toCountry.get(cc)!].sort((a, b) => a.costPerKg - b.costPerKg || a.from - b.from)[0]!;
      dem.set(l.from, (dem.get(l.from) ?? 0) + countryDemand.get(cc)![k]!);
    }
    const m = new Model(`transport-1w`, 'minimize');
    const cols: { j: number; arc: Arc }[] = [];
    const nodeOfPlant = new Map(plants.map((p, i) => [p.id, i]));
    const centres = dcs.filter((d) => (dem.get(d.id) ?? 0) > 0);
    const nodeOfDc = new Map(centres.map((d, i) => [d.id, plants.length + i]));
    const supplyRow = new Map(plants.map((p) => [p.id, m.row(`supply_${plantCode(p.id)}`, '<=', kg(capOf.get(p.id)!))]));
    const demandRow = new Map(centres.map((d) => [d.id, m.row(`demand_${dcCode(d.id)}`, '=', kg(dem.get(d.id)!))]));
    for (const p of plants) for (const d of centres) {
      const l = plantLane.get(`${p.id}|${d.id}`);
      if (!l) continue;
      const j = m.col(`ship_${plantCode(p.id)}_${dcCode(d.id)}`, l.costPerKg);
      m.set(supplyRow.get(p.id)!, j, 1);
      m.set(demandRow.get(d.id)!, j, 1);
      cols.push({ j, arc: { from: nodeOfPlant.get(p.id)!, to: nodeOfDc.get(d.id)!, cap: Infinity, cost: l.costPerKg } });
    }
    const END = plants.length + centres.length;
    const supply = [...plants.map((p) => capOf.get(p.id)!), ...centres.map((d) => -dem.get(d.id)!), 0];
    const totalCap = plants.reduce((s, p) => s + capOf.get(p.id)!, 0);
    const totalDem = centres.reduce((s, d) => s + dem.get(d.id)!, 0);
    supply[END] = totalDem - totalCap;
    const arcs = [...cols.map((c) => c.arc), ...plants.map((_, i) => ({ from: i, to: END, cap: Infinity, cost: 0 }))];
    const res = totalCap >= totalDem ? minCostFlow(END + 1, arcs, supply) : null;
    instances.push({
      id: m.name,
      model: 'transport',
      kind: 'LP',
      about: `Ship a week of roasted coffee (${iso(lastSunday - 6)} to ${iso(lastSunday)}) from the roasteries to the distribution centres at the least freight: the textbook transportation problem.`,
      units: 'kilograms (3 places), US cents a kilogram; objective US cents',
      m,
      truth: res && res.feasible ? { status: 'optimal', objective: millicents(res.cost), unique: null, method: 'min-cost flow on whole grams and cents' } : { status: 'infeasible', objective: null, unique: null, method: 'roasting capacity below demand' },
      solution: res && res.feasible ? new Map(cols.map((c, i) => [c.j, rat(BigInt(res.flow[i]!), 1000n)])) : undefined,
    });
  }

  // ---------------------------------------------------------------- network: the horizon's weeks, with stock
  const network = (surge: boolean) => {
    const m = new Model(surge ? `network-${H}w-surge` : `network-${H}w`, 'minimize');
    // Graph nodes: plant-weeks, centre-weeks, café-weeks, country-weeks, then SRC and END.
    let nn = 0;
    const pN = new Map<string, number>();
    const dN = new Map<string, number>();
    const cN = new Map<string, number>();
    const kN = new Map<string, number>();
    for (const p of plants) for (let k = 0; k < H; k++) pN.set(`${p.id}|${k}`, nn++);
    for (const d of dcs) for (let k = 0; k < H; k++) dN.set(`${d.id}|${k}`, nn++);
    const factor = surge ? Math.max(1.2, (1.2 * (plants.reduce((s, p) => s + capOf.get(p.id)!, 0) * H + dcs.reduce((s, d) => s + (initial.get(d.id) ?? 0), 0))) / Math.max(1, totalDemand(H))) : 1;
    const dem = (a: Float64Array, k: number) => Math.round(a[k]! * factor);
    for (const id of cafeIds) for (let k = 0; k < H; k++) if (dem(cafeDemand.get(id)!, k) > 0) cN.set(`${id}|${k}`, nn++);
    for (const cc of countryIds) for (let k = 0; k < H; k++) if (dem(countryDemand.get(cc)!, k) > 0) kN.set(`${cc}|${k}`, nn++);
    const SRC = nn++;
    const END = nn++;
    const arcs: Arc[] = [];
    const arcOfCol = new Map<number, number>();
    const supply = new Array<number>(nn).fill(0);
    // Rows.
    const plantRow = new Map<string, number>();
    const dcRow = new Map<string, number>();
    for (const p of plants) for (let k = 0; k < H; k++) plantRow.set(`${p.id}|${k}`, m.row(`plant_${plantCode(p.id)}_w${k + 1}`, '=', 0));
    for (const d of dcs) for (let k = 0; k < H; k++) dcRow.set(`${d.id}|${k}`, m.row(`dc_${dcCode(d.id)}_w${k + 1}`, '=', k === 0 ? -kg(initial.get(d.id) ?? 0) : 0));
    const demRow = new Map<string, number>();
    for (const id of cafeIds) for (let k = 0; k < H; k++) if (cN.has(`${id}|${k}`)) demRow.set(`c${id}|${k}`, m.row(`cafe_${cafeCode(id)}_w${k + 1}`, '=', kg(dem(cafeDemand.get(id)!, k))));
    for (const cc of countryIds) for (let k = 0; k < H; k++) if (kN.has(`${cc}|${k}`)) demRow.set(`k${cc}|${k}`, m.row(`country_${cc}_w${k + 1}`, '=', kg(dem(countryDemand.get(cc)!, k))));
    // A column and its arc together. `out`/`into` are the column's rows, as −1 and +1.
    const arcCol = (name: string, cost: number, up: number | null, from: number, to: number, outRow: number | null, inRow: number | null, arcCap = up) => {
      const j = m.col(name, cost, 0, up === null ? null : kg(up));
      if (outRow !== null) m.set(outRow, j, -1);
      if (inRow !== null) m.set(inRow, j, 1);
      arcOfCol.set(j, arcs.length);
      arcs.push({ from, to, cap: arcCap === null ? Infinity : arcCap, cost });
    };
    let D = 0;
    for (const id of cafeIds) for (let k = 0; k < H; k++) D += dem(cafeDemand.get(id)!, k);
    for (const cc of countryIds) for (let k = 0; k < H; k++) D += dem(countryDemand.get(cc)!, k);
    const capTotal = plants.reduce((s, p) => s + capOf.get(p.id)!, 0) * H;
    const buyCost = Math.round(Math.max(...[...prodCost.values()]) * 1.6) + 40;
    const holdCap = new Map(dcs.map((d) => [d.id, Math.max(initial.get(d.id) ?? 0, Math.round(((totalDemand(H) / H) * 3) / 4))]));
    for (const p of plants) for (let k = 0; k < H; k++) {
      const pn = pN.get(`${p.id}|${k}`)!;
      // make: from the source into the plant's balance (+1).
      arcCol(`make_${plantCode(p.id)}_w${k + 1}`, prodCost.get(p.id)!, capOf.get(p.id)!, SRC, pn, null, plantRow.get(`${p.id}|${k}`)!);
      for (const d of dcs) {
        const l = plantLane.get(`${p.id}|${d.id}`);
        if (!l) continue;
        const off = Math.floor(l.days / 7);
        if (k + off < H) arcCol(`ship_${plantCode(p.id)}_${dcCode(d.id)}_w${k + 1}`, l.costPerKg, null, pn, dN.get(`${d.id}|${k + off}`)!, plantRow.get(`${p.id}|${k}`)!, dcRow.get(`${d.id}|${k + off}`)!);
        if (off > 0) arcCol(`air_${plantCode(p.id)}_${dcCode(d.id)}_w${k + 1}`, l.costPerKg * 3 + 150, null, pn, dN.get(`${d.id}|${k}`)!, plantRow.get(`${p.id}|${k}`)!, dcRow.get(`${d.id}|${k}`)!);
      }
    }
    for (const d of dcs) for (let k = 0; k < H; k++) {
      const dn = dN.get(`${d.id}|${k}`)!;
      const row = dcRow.get(`${d.id}|${k}`)!;
      if (!surge) arcCol(`buy_${dcCode(d.id)}_w${k + 1}`, buyCost, null, SRC, dn, null, row, D);
      if (k < H - 1) arcCol(`hold_${dcCode(d.id)}_w${k + 1}`, HOLD, holdCap.get(d.id)!, dn, dN.get(`${d.id}|${k + 1}`)!, row, dcRow.get(`${d.id}|${k + 1}`)!);
      else arcCol(`left_${dcCode(d.id)}`, 0, null, dn, END, row, null);
      if (k === 0) supply[dn] = initial.get(d.id) ?? 0;
    }
    for (const id of cafeIds) for (let k = 0; k < H; k++) {
      const node = cN.get(`${id}|${k}`);
      if (node === undefined) continue;
      supply[node] = -dem(cafeDemand.get(id)!, k);
      for (const l of toCafe.get(id)!) arcCol(`send_${dcCode(l.from)}_${cafeCode(id)}_w${k + 1}`, l.costPerKg, null, dN.get(`${l.from}|${k}`)!, node, dcRow.get(`${l.from}|${k}`)!, demRow.get(`c${id}|${k}`)!);
    }
    for (const cc of countryIds) for (let k = 0; k < H; k++) {
      const node = kN.get(`${cc}|${k}`);
      if (node === undefined) continue;
      supply[node] = -dem(countryDemand.get(cc)!, k);
      for (const l of toCountry.get(cc)!) arcCol(`post_${dcCode(l.from)}_${cc}_w${k + 1}`, l.costPerKg, null, dN.get(`${l.from}|${k}`)!, node, dcRow.get(`${l.from}|${k}`)!, demRow.get(`k${cc}|${k}`)!);
    }
    // The source holds every gram that could be made or bought; what isn't needed goes straight to END.
    const initTotal = dcs.reduce((s, d) => s + (initial.get(d.id) ?? 0), 0);
    supply[SRC] = capTotal + (surge ? 0 : D);
    arcs.push({ from: SRC, to: END, cap: Infinity, cost: 0 });
    supply[END] = -(supply[SRC]! + initTotal - D);
    const short = capTotal + initTotal < D;
    const res = short ? null : minCostFlow(nn, arcs, supply);
    const ok = res !== null && res.feasible;
    instances.push({
      id: m.name,
      model: 'network',
      kind: 'LP',
      about: surge
        ? `The network plan with demand ${dec(Math.round(factor * 100) / 100)} times what sold and no co-packer: more than the roasteries can make, so it is infeasible (status 2).`
        : `Plan ${H} weeks (${iso(start)} to ${iso(lastSunday)}) of roasted coffee: what each roastery makes, what goes to each centre by sea or truck (arriving whole weeks later) or by air (the same week), what a co-packer supplies, what each centre holds, and what reaches each café and country.`,
      units: 'kilograms (3 places), US cents a kilogram; objective US cents',
      m,
      truth: ok ? { status: 'optimal', objective: millicents(res!.cost), unique: null, method: 'min-cost flow on whole grams and cents' } : { status: 'infeasible', objective: null, unique: null, method: short ? 'totals: demand exceeds what can be made plus stock' : 'min-cost flow found no flow' },
      solution: ok ? new Map([...arcOfCol].map(([j, a]) => [j, rat(BigInt(res!.flow[a]!), 1000n)])) : undefined,
      notes: { weeks: H, from: iso(start), to: iso(lastSunday), stockSnapshot: snap, surgeFactor: surge ? dec(Math.round(factor * 100) / 100) : null },
    });
  };
  network(false);
  network(true);

  // ---------------------------------------------------------------- staffing: the last week's shifts at every café
  const staffing = (id: string, cafes: Cafe[], days: number[]) => {
    const m = new Model(id, 'minimize');
    let total = 0n;
    const solution = new Map<number, Rat>();
    for (const cafe of cafes) {
      const wage = WAGE[cafe.city.country] ?? 1500;
      const [h0, h1] = OPEN[cafe.format];
      const minStaff = cafe.format === 'flagship' ? 2 : 1;
      const extra = (cafe.format === 'flagship' ? 2 + cafe.seats / 15 : cafe.format === 'cafe' ? 1 + cafe.seats / 24 : cafe.format === 'kiosk' ? 1 : 0.5) * cafe.size;
      for (const di of days) {
        const day = lastSunday - 6 + di;
        const sunday = weekday(day) === 7;
        const a0 = sunday ? h0 + 1 : h0;
        const a1 = sunday ? h1 - 1 : h1;
        const busy = weekday(day) === 6 ? 1.15 : sunday ? 0.95 : 1;
        const need: number[] = [];
        for (let h = a0; h < a1; h++) need.push(minStaff + Math.round((extra * busy * HOURS_CAFE[h]!) / 2));
        const tag = `${cafe.code}_${iso(day).slice(5).replace('-', '')}`;
        const rows = need.map((n, i) => m.row(`need_${tag}_h${String(a0 + i).padStart(2, '0')}`, '>=', n));
        // Shifts and the flow they make: hours are nodes 0..T, a shift from a to b an arc a→b, a surplus hour h+1→h.
        const T = a1 - a0;
        const arcs: Arc[] = [];
        const cols: number[] = [];
        for (let a = a0; a + 4 <= a1; a++) for (const len of [4, 6, 8]) {
          if (a + len > a1) continue;
          const cost = Math.round(len * wage * (len === 4 ? 1.1 : len === 6 ? 1 : 0.97));
          const j = m.col(`shift_${tag}_${String(a).padStart(2, '0')}_${len}h`, cost, 0, null, true);
          for (let h = a; h < a + len; h++) m.set(rows[h - a0]!, j, 1);
          cols.push(j);
          arcs.push({ from: a - a0, to: a - a0 + len, cap: Infinity, cost });
        }
        for (let h = 0; h < T; h++) arcs.push({ from: h + 1, to: h, cap: Infinity, cost: 0 });
        const supply = new Array<number>(T + 1).fill(0);
        for (let h = 0; h <= T; h++) supply[h] = (need[h] ?? 0) - (h > 0 ? need[h - 1]! : 0);
        const res = minCostFlow(T + 1, arcs, supply);
        if (!res.feasible) throw new Error(`${id}: staffing ${tag} has no cover`);
        total += res.cost;
        cols.forEach((j, i) => {
          if (res.flow[i]) solution.set(j, rat(BigInt(res.flow[i]!)));
        });
      }
    }
    instances.push({
      id,
      model: 'staffing',
      kind: 'ILP',
      about: `Cover each opening hour's staff need at ${cafes.length === 1 ? cafes[0]!.name : `${cafes.length} cafés`} over ${days.length === 1 ? iso(lastSunday - 6 + days[0]!) : `${iso(lastSunday - 6)} to ${iso(lastSunday)}`} with 4-, 6- and 8-hour shifts at the least pay. Each shift covers consecutive hours, so the matrix is an interval matrix and the relaxation's optimum is already whole: branch-and-bound should need no branching.`,
      units: 'staff (whole), US cents a shift',
      m,
      truth: { status: 'optimal', objective: rat(total), unique: null, method: 'min-cost flow on each café-day (the covering rows differenced into a network)' },
      solution,
    });
  };
  const staffed = net.cafes.filter((c) => c.opened <= lastSunday - 6 && (c.closed === null || c.closed >= lastSunday));
  const flagship = staffed.find((c) => c.format === 'flagship') ?? staffed[0];
  if (flagship) staffing('staffing-day', [flagship], [5]);
  if (staffed.length) staffing('staffing-week', staffed, [0, 1, 2, 3, 4, 5, 6]);

  // ---------------------------------------------------------------- facility: where the centres should be
  {
    const F = tierName === 'xs' ? 6 : tierName === 's' ? 8 : 10;
    // Demand points: cafés gathered by city, and each country's online and wholesale; average grams a week.
    const points = new Map<string, { city: City; grams: number }>();
    for (const id of cafeIds) {
      const city = net.cafes[id - 1]!.city;
      const p = points.get(city.id) ?? { city, grams: 0 };
      p.grams += cafeDemand.get(id)!.reduce((s, x) => s + x, 0) / H;
      points.set(city.id, p);
    }
    for (const cc of countryIds) {
      const city = CITIES.filter((c) => c.country === cc).sort((a, b) => b.pop - a.pop || (a.id < b.id ? -1 : 1))[0]!;
      const key = `country:${cc}`;
      points.set(key, { city, grams: countryDemand.get(cc)!.reduce((s, x) => s + x, 0) / H });
    }
    const pts = [...points.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([key, p]) => ({ key, city: p.city, grams: Math.round(p.grams) })).filter((p) => p.grams > 0);
    // Candidates: today's centres, then the largest hub cities the network sells near.
    const sells = new Set(net.countries);
    const cand: City[] = dcs.map((d) => d.city);
    for (const c of [...CITIES].sort((a, b) => b.pop - a.pop || (a.id < b.id ? -1 : 1))) {
      if (cand.length >= F) break;
      if (c.hub && sells.has(c.country) && !cand.some((x) => x.id === c.id)) cand.push(c);
    }
    const total = pts.reduce((s, p) => s + p.grams, 0);
    const r = Rng.of(world.seed, 'lp', 'facility');
    const capF = cand.map(() => Math.max(1, Math.round(total * r.range(0.3, 0.6))));
    const cost = cand.map((f) => pts.map((p) => {
      const km = haversineKm(f.lat, f.lng, p.city.lat, p.city.lng);
      return regionOf(f) === regionOf(p.city) ? Math.round(8 + km / 50) : Math.round(40 + km / 200);
    }));
    const meanCost = cost.flat().reduce((s, x) => s + x, 0) / Math.max(1, cost.flat().length);
    const fixedF = cand.map(() => Math.max(1, Math.round(((meanCost * kg(total)) / cand.length) * r.range(1.5, 3.5))));
    const m = new Model('facility', 'minimize');
    const openCol = cand.map((f, i) => m.col(`open_${safeName(f.id)}`, fixedF[i]!, 0, 1, true));
    const flowCol = cand.map((f, i) => pts.map((p, j) => m.col(`flow_${safeName(f.id)}_${safeName(p.key)}`, cost[i]![j]!)));
    pts.forEach((p, j) => {
      const row = m.row(`demand_${safeName(p.key)}`, '=', kg(p.grams));
      cand.forEach((_, i) => m.set(row, flowCol[i]![j]!, 1));
    });
    cand.forEach((f, i) => {
      const row = m.row(`cap_${safeName(f.id)}`, '<=', 0);
      pts.forEach((_, j) => m.set(row, flowCol[i]![j]!, 1));
      m.set(row, openCol[i]!, -kg(capF[i]!));
    });
    cand.forEach((f, i) => pts.forEach((p, j) => {
      const row = m.row(`link_${safeName(f.id)}_${safeName(p.key)}`, '<=', 0);
      m.set(row, flowCol[i]![j]!, 1);
      m.set(row, openCol[i]!, -kg(p.grams));
    }));
    // Every subset whose capacity covers demand, each a transportation problem: the cheapest is the optimum.
    let best: { cost: bigint; set: number; flow: number[] } | null = null;
    for (let set = 1; set < 1 << cand.length; set++) {
      const opened = cand.map((_, i) => (set >> i) & 1);
      let capSum = 0;
      let fixedSum = 0;
      opened.forEach((o, i) => {
        if (o) {
          capSum += capF[i]!;
          fixedSum += fixedF[i]!;
        }
      });
      if (capSum < total) continue;
      if (best && BigInt(fixedSum) * 1000n >= best.cost) continue;
      const fs = opened.map((o, i) => (o ? i : -1)).filter((i) => i >= 0);
      const arcs: Arc[] = [];
      fs.forEach((i, a) => pts.forEach((_, j) => arcs.push({ from: a, to: fs.length + j, cap: Infinity, cost: cost[i]![j]! })));
      const END = fs.length + pts.length;
      fs.forEach((_, a) => arcs.push({ from: a, to: END, cap: Infinity, cost: 0 }));
      const supply = [...fs.map((i) => capF[i]!), ...pts.map((p) => -p.grams), total - capSum];
      // Capacity bounds the arcs out of each centre: put it on the supply, with the slack to END.
      const res = minCostFlow(END + 1, arcs, supply);
      if (!res.feasible) continue;
      const c = BigInt(fixedSum) * 1000n + res.cost;
      if (!best || c < best.cost) {
        const flow = new Array<number>(cand.length * pts.length).fill(0);
        fs.forEach((i, a) => pts.forEach((_, j) => (flow[i * pts.length + j] = res.flow[a * pts.length + j]!)));
        best = { cost: c, set, flow };
      }
    }
    const solution = new Map<number, Rat>();
    if (best) {
      cand.forEach((_, i) => {
        if ((best!.set >> i) & 1) solution.set(openCol[i]!, rat(1n));
        pts.forEach((_, j) => {
          const g = best!.flow[i * pts.length + j]!;
          if (g) solution.set(flowCol[i]![j]!, rat(BigInt(g), 1000n));
        });
      });
    }
    instances.push({
      id: 'facility',
      model: 'facility',
      kind: 'MILP',
      about: `Choose distribution centres among ${cand.length} candidate cities (today's ${dcs.length} first), each with a weekly capacity and fixed cost, to serve ${pts.length} demand points (cafés by city, and each country's online and wholesale) at the least fixed and freight cost: capacitated facility location, with both the capacity rows and the stronger linking rows.`,
      units: 'kilograms a week (3 places), US cents a kilogram and a week; objective US cents',
      m,
      truth: best ? { status: 'optimal', objective: millicents(best.cost), unique: null, method: `every subset of the ${cand.length} candidates (${(1 << cand.length) - 1}), each a min-cost flow` } : { status: 'infeasible', objective: null, unique: null, method: 'no subset covers demand' },
      solution,
      notes: { candidates: cand.map((c, i) => ({ city: c.id, capacityKg: dec(kg(capF[i]!)), fixedCents: fixedF[i] })) },
    });
  }

  // ---------------------------------------------------------------- blending: recipes re-made from what's on offer
  {
    const ATTR = ['acidity', 'body', 'sweetness', 'bitterness'] as const;
    const originOf = (child: string) => COFFEE_ORIGINS.find((o) => child.startsWith(`RC-${o.id}-`));
    const blends = [...world.bom.items.values()].filter((it) => it.kind === 'blend').map((it) => it.id).sort();
    const want = tierName === 'xs' ? 3 : tierName === 's' ? 6 : 8;
    const months = tierName === 'xs' ? [1, 7] : tierName === 's' ? [1, 4, 7, 10] : [1, 4, 7, 10];
    const [lastYear] = ymd(lastSunday);
    const picked: string[] = [];
    for (const b of blends) {
      if (picked.length >= want) break;
      const rows = world.bom.childrenOn(b, lastSunday);
      if (rows.length >= 2 && rows.every((r) => originOf(r.child))) picked.push(b);
    }
    const priceOn = (o: (typeof COFFEE_ORIGINS)[number], day: Day, month: number) => Math.round((at(o.species === 'arabica' ? world.coffee.arabica : world.coffee.robusta, day) + o.premium) * 100 * (inHarvest(o.harvest, month) ? 1 : 1.25));
    const blendModel = (id: string, b: string, day: Day, month: number, kind: 'cost' | 'reach' | 'margin') => {
      const rows = world.bom.childrenOn(b, day);
      const target: Record<string, number> = {};
      for (const a of ATTR) target[a] = Math.round(rows.reduce((s, r) => s + r.qty * originOf(r.child)![a], 0) * 100) / 100;
      const arabicaShare = Math.round(rows.reduce((s, r) => s + (originOf(r.child)!.species === 'arabica' ? r.qty : 0), 0) * 100) / 100;
      const pool = kind === 'reach' ? COFFEE_ORIGINS.filter((o) => o.species === 'arabica') : COFFEE_ORIGINS;
      const m = new Model(id, kind === 'margin' ? 'maximize' : 'minimize', kind === 'margin' ? 'margin' : 'cost');
      const xs = pool.map((o) => m.col(`kg_${safeName(o.id)}`, kind === 'margin' ? -priceOn(o, day, month) : priceOn(o, day, month), 0, kind === 'margin' ? null : 0.6));
      const q = kind === 'margin' ? m.col('kg_blend', 2 * Math.max(...pool.map((o) => priceOn(o, day, month)))) : -1;
      const total = m.row('total', '=', kind === 'margin' ? 0 : 1);
      xs.forEach((j) => m.set(total, j, 1));
      if (q >= 0) m.set(total, q, -1);
      for (const a of ATTR) {
        const lo = kind === 'reach' && a === 'body' ? Math.max(...pool.map((o) => o.body)) + 0.5 : target[a]! - 0.5;
        const hi = target[a]! + 0.5;
        const rl = m.row(`${a}_lo`, '>=', q >= 0 ? 0 : lo);
        const rh = m.row(`${a}_hi`, '<=', q >= 0 ? 0 : Math.max(hi, lo));
        pool.forEach((o, i) => {
          m.set(rl, xs[i]!, o[a]);
          m.set(rh, xs[i]!, o[a]);
        });
        if (q >= 0) {
          m.set(rl, q, -lo);
          m.set(rh, q, -Math.max(hi, lo));
        }
      }
      if (arabicaShare > 0 && kind !== 'reach') {
        const ra = m.row('arabica', '>=', q >= 0 ? 0 : Math.max(0, Math.round((arabicaShare - 0.1) * 100) / 100));
        pool.forEach((o, i) => o.species === 'arabica' && m.set(ra, xs[i]!, 1));
        if (q >= 0) m.set(ra, q, -Math.max(0, Math.round((arabicaShare - 0.1) * 100) / 100));
      }
      const res = simplex(m, dec);
      const name = world.bom.items.get(b)!.name;
      instances.push({
        id,
        model: 'blending',
        kind: 'LP',
        about:
          kind === 'cost'
            ? `Re-make a kilogram of ${name} in ${iso(day).slice(0, 7)} from the green coffees on offer (each at most 60%, dearer out of its harvest), keeping acidity, body, sweetness and bitterness within half a point of today's recipe and its arabica share, at the least cost.`
            : kind === 'reach'
              ? `${name} from arabicas only with a body of ${dec(Math.max(...pool.map((o) => o.body)) + 0.5)} or more: no arabica has that body, so it is infeasible (status 2).`
              : `As much ${name} as sells at twice the dearest coffee's price, with no limit on how much: unbounded (status 3).`,
        units: kind === 'margin' ? 'kilograms, US cents a kilogram' : 'shares of a kilogram, US cents a kilogram',
        m,
        truth: { status: res.status, objective: res.objective, unique: res.status === 'optimal' ? res.unique : null, method: `exact rational simplex (Bland's rule, ${res.pivots} pivots)` },
        solution: res.x ? new Map(res.x.map((v, j) => [j, v] as const).filter(([, v]) => v.n !== 0n)) : undefined,
      });
    };
    for (const b of picked) for (const mo of months) {
      const day = Math.min(lastSunday, dayOf(lastYear, mo, 15));
      const rows = world.bom.childrenOn(b, day);
      if (rows.length < 2 || !rows.every((r) => originOf(r.child))) continue;
      blendModel(`blending-${safeName(b.slice(3))}-${lastYear}-${String(mo).padStart(2, '0')}`.replace(/_/g, '-'), b, day, mo, 'cost');
    }
    if (picked.length) {
      blendModel('blending-out-of-reach', picked[0]!, lastSunday, ymd(lastSunday)[1], 'reach');
      blendModel('blending-margin', picked[0]!, lastSunday, ymd(lastSunday)[1], 'margin');
    }
  }

  // ---------------------------------------------------------------- promotions: which to run next quarter
  {
    const from = lastSunday - 90;
    const byDept = tierName === 'xs';
    const value = new Map<string, { rev: number; cost: number }>();
    for (const r of lines.rows) {
      const id = r[lines.at.order_id!] as number;
      const day = Math.floor(id / 1e10) + EPOCH;
      if (day < from || day > lastSunday) continue;
      const place = Math.floor(id / 1e5) % 1e5;
      const cc = place < 10000 ? net.cafes[place - 1]!.city.country : place < 30000 ? net.countries[place % 10000]! : accountById.get(place - 30000)!.country;
      const sku = world.skus[(r[lines.at.sku_id!] as number) - 1]!;
      const leaf = sku.product.leaf;
      const key = `${byDept ? leaf.department : leaf.category ?? leaf.department}|${cc}`;
      const e = value.get(key) ?? { rev: 0, cost: 0 };
      // Revenue in US cents at the day's rate: net in local minor units, converted as the BI view does.
      const cur = COUNTRY_BY_CODE[cc]!.currency;
      e.rev += toUsdCents(world, r[lines.at.net!] as number, cur, day, CURRENCIES[cur]!.places);
      e.cost += r[lines.at.cost_usd_cents!] as number;
      value.set(key, e);
    }
    const r = Rng.of(world.seed, 'lp', 'promotions');
    const items: { key: string; value: number; spend: number; depth: number; elasticity: number }[] = [];
    for (const [key, e] of [...value.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (e.rev <= 0) continue;
      const depth = r.pick([0.1, 0.15, 0.2, 0.25]);
      const elasticity = r.range(1.5, 5.5);
      const mr = Math.max(0, (e.rev - e.cost) / e.rev);
      const u = elasticity * depth;
      const v = Math.round((e.rev * (u * mr - depth * (1 + u))) / 100);
      const spend = (depth * e.rev * (1 + u)) / 100;
      if (v > 0 && spend > 0) items.push({ key, value: v, spend, depth, elasticity: Math.round(elasticity * 100) / 100 });
    }
    const spendTotal = items.reduce((s, x) => s + x.spend, 0);
    let unit = 1;
    while ((spendTotal * 0.3) / unit > 20000) unit *= 10;
    const weights = items.map((x) => Math.max(1, Math.ceil(x.spend / unit)));
    const limit = Math.max(1, Math.floor((spendTotal * 0.3) / unit));
    const m = new Model('promotions', 'maximize', 'gain');
    const cols = items.map((x) => m.col(`promo_${safeName(x.key.replace('|', '_'))}`, x.value, 0, 1, true));
    const budget = m.row('budget', '<=', limit);
    cols.forEach((j, i) => m.set(budget, j, weights[i]!));
    const res = knapsack(items.map((x) => x.value), weights, limit);
    instances.push({
      id: 'promotions',
      model: 'promotions',
      kind: 'MILP',
      about: `Choose next quarter's promotions, one a ${byDept ? 'department' : 'category'} and country (${items.length} that would gain), each with a depth and a response drawn here and the last 13 weeks' revenue and margin, to gain the most within a budget of 30% of what all would cost: a 0–1 knapsack.`,
      units: `gain in US dollars; spend in units of ${unit} US dollar${unit === 1 ? '' : 's'}`,
      m,
      truth: { status: 'optimal', objective: rat(BigInt(res.value)), unique: null, method: 'dynamic programming over whole weights' },
      solution: new Map(cols.flatMap((j, i) => (res.take[i] ? [[j, rat(1n)] as const] : []))),
      notes: { items: items.map((x, i) => ({ key: x.key, gain: x.value, weight: weights[i], depth: x.depth, elasticity: dec(x.elasticity) })), unitDollars: unit },
    });
  }

  // ---------------------------------------------------------------- writing
  const small = (inst: Instance) => inst.m.cols.length <= 5000;
  const objectiveText = (t: Truth) => (t.objective ? ratText(t.objective, 9).text : null);
  const index: unknown[] = [];
  for (const inst of instances) {
    const m = inst.m;
    const fixedOk = fitsFixed(m);
    const short = shortNames(m);
    out.file(`lp/${inst.id}.mps`, mpsText(m, 'free'));
    if (fixedOk) out.file(`lp/${inst.id}.fixed.mps`, mpsText(m, 'fixed'));
    out.file(`lp/${inst.id}.lp`, lpText(m, `Smalt Coffee & Tea: ${inst.id} (smaltset)`));
    const truth = {
      status: inst.truth.status,
      objective: objectiveText(inst.truth),
      objectiveExact: inst.truth.objective ? ratString(inst.truth.objective) : null,
      unique: inst.truth.unique,
      method: inst.truth.method,
      scipyStatus: inst.truth.status === 'optimal' ? 0 : inst.truth.status === 'infeasible' ? 2 : 3,
    };
    const meta = {
      instance: inst.id,
      model: inst.model,
      kind: inst.kind,
      sense: m.sense,
      about: inst.about,
      units: inst.units,
      size: { variables: m.cols.length, integers: m.integers, constraints: m.rows.length, nonzeros: m.nonzeros },
      truth,
      files: { mps: `${inst.id}.mps`, fixedMps: fixedOk ? `${inst.id}.fixed.mps` : null, lp: `${inst.id}.lp` },
      notes: inst.notes ?? {},
    };
    index.push(meta);
    out.file(`lp/${inst.id}.json`, `${JSON.stringify(meta, null, 2)}\n`);
    out.table(V, INSTANCES, [[inst.id, inst.model, inst.kind, m.sense, inst.about, m.cols.length, m.integers, m.rows.length, m.nonzeros, inst.truth.status, truth.objective, truth.objectiveExact, inst.truth.unique, inst.truth.method, inst.units, fixedOk]]);
    const vrows: Cell[][] = m.cols.map((c, j) => [inst.id, c.name, short.cols[j]!, c.lo === null ? null : dec(c.lo), c.up === null ? null : dec(c.up), c.integer ? (c.lo === 0 && c.up === 1 ? 'Binary' : 'Integer') : 'Continuous', dec(c.cost)]);
    for (let i = 0; i < vrows.length; i += 20000) out.table(V, VARIABLES, vrows.slice(i, i + 20000));
    out.table(V, LIMITS, m.rows.map((r, i) => [inst.id, r.name, short.rows[i]!, r.sense, dec(r.rhs)]));
    let trows: Cell[][] = [];
    m.byCol.forEach((entries, j) => {
      for (const [i, v] of entries) {
        trows.push([inst.id, m.rows[i]!.name, m.cols[j]!.name, dec(v)]);
        if (trows.length >= 20000) {
          out.table(V, TERMS, trows);
          trows = [];
        }
      }
    });
    if (trows.length) out.table(V, TERMS, trows);
    if (inst.solution && small(inst)) {
      const srows = [...inst.solution].filter(([, v]) => v.n !== 0n).sort((a, b) => a[0] - b[0]).map(([j, v]) => [inst.id, m.cols[j]!.name, ratText(v, 9).text] as Cell[]);
      if (srows.length) out.table(V, SOLUTIONS, srows);
    }
  }
  out.file('lp/instances.json', `${JSON.stringify(index, null, 2)}\n`);
}
