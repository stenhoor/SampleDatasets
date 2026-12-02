/**
 * The graph view (smaltcy, smaltdb's graph index, smaltgl, smaltkit's graph): the company as a property graph, as
 * tables (one of nodes, one of relationships, valid time on the relationships that have it), as smaltcy's GraphJSON
 * (small tiers), as Cypher CREATE text (extra small), and as smaltgl's supply-chain dataset (its labels, relationship
 * types and properties, so its Cypher presets work on it).
 *
 * Properties are scalars and lists (smaltcy has no maps or dates in properties): dates are ISO text.
 */
import { iso } from '../calendar.ts';
import { CATEGORIES, DEPARTMENTS, LEAVES } from '../catalog.ts';
import { fixed, type Cell } from '../format.ts';
import { CITY_BY_ID, COUNTRY_BY_CODE } from '../geo.ts';
import { BOTANICALS, COFFEE_ORIGINS, TEA_ORIGINS } from '../materials.ts';
import { col, read, viewTable, type ViewContext } from './common.ts';

const NODES = viewTable('nodes', 'Every node: a numeric id under 2³¹ (smaltdb’s graph index), a key, its labels and properties.', 'a node', ['node_id'], [
  col('node_id', 'int', 'Node id, 1 up.'), col('key', 'text', 'Label and id: Cafe:C0004.'), col('labels', 'json', 'Labels, a list (smaltgl’s Store, Factory and Warehouse beside Cafe, Plant and DistributionCentre).'), col('name', 'text', 'Name.'), col('lat', 'decimal(5)', 'Latitude.', { nullable: true }), col('lng', 'decimal(5)', 'Longitude.', { nullable: true }), col('properties', 'json', 'Other properties, an object of scalars and lists.'),
]);
const RELS = viewTable('relationships', 'Every relationship, with valid time where it has one.', 'a relationship', ['rel_id'], [
  col('rel_id', 'int', 'Relationship id.'), col('type', 'text', 'Type.'), col('start_id', 'int', 'Start node.'), col('end_id', 'int', 'End node.'), col('valid_from', 'date', 'First day.', { nullable: true }), col('valid_to', 'date', 'Last day.', { nullable: true }), col('properties', 'json', 'Other properties.'),
]);
export const GRAPH_TABLES = [NODES, RELS];

type Props = Record<string, string | number | boolean | (string | number)[] | null>;

export function graphView({ world, core, out }: ViewContext): void {
  const nodes: { id: number; key: string; labels: string[]; name: string; lat: number | null; lng: number | null; props: Props }[] = [];
  const rels: { id: number; type: string; start: number; end: number; from: string | null; to: string | null; props: Props }[] = [];
  const byKey = new Map<string, number>();
  const node = (key: string, labels: string[], name: string, lat: number | null, lng: number | null, props: Props = {}) => {
    const id = nodes.length + 1;
    nodes.push({ id, key, labels, name, lat, lng, props });
    byKey.set(key, id);
    return id;
  };
  const rel = (type: string, a: string, b: string, from: string | null = null, to: string | null = null, props: Props = {}) => {
    const s = byKey.get(a);
    const e = byKey.get(b);
    if (s === undefined || e === undefined) return;
    rels.push({ id: rels.length + 1, type, start: s, end: e, from, to, props });
  };
  const d = (x: number | null) => (x === null ? null : iso(x));
  const where = (n: { lat: number | null; lng: number | null }): Props => (n.lat === null || n.lng === null ? {} : { lat: fixed(n.lat, 5), lng: fixed(n.lng, 5) });

  // Places: cities in countries; sales regions made of cafés (Canada's become a region of their own on 2024-01-01).
  const regions = read(core, 'regions');
  for (const r of regions.rows) node(`Region:${r[regions.at.region_id!]}`, ['Region'], r[regions.at.name!] as string, null, null, { id: r[regions.at.region_id!] as string, from: r[regions.at.valid_from!] as string });
  const cities = read(core, 'cities');
  const countries = new Set<string>();
  for (const r of cities.rows) countries.add(r[cities.at.country_code!] as string);
  for (const c of [...countries].sort()) node(`Country:${c}`, ['Country'], COUNTRY_BY_CODE[c]!.name, null, null, { code: c, currency: COUNTRY_BY_CODE[c]!.currency });
  for (const r of cities.rows) {
    const id = r[cities.at.city_id!] as string;
    const c = CITY_BY_ID[id]!;
    node(`City:${id}`, ['City'], c.name, c.lat, c.lng, { zone: c.zone, population_k: c.pop });
    rel('IN', `City:${id}`, `Country:${c.country}`);
  }
  // The network, with smaltgl's labels beside ours. `capacity` is a size to draw by: a factory's capability minutes a
  // week, a warehouse's kilograms shipped a week, a store's seats, a supplier's US dollars bought a week.
  const last = world.to;
  const weeksOpen = (from: number, to: number | null) => Math.max(1, (Math.min(to ?? last, last) - Math.max(from, world.from) + 1) / 7);
  const caps = read(core, 'plant_capabilities');
  const minutes = new Map<number, number>();
  for (const r of caps.rows) {
    const plant = r[caps.at.plant_id!] as number;
    const p = world.net.plants[plant - 1]!;
    const on = Math.min(p.closed ?? last, last);
    const from = r[caps.at.valid_from!] as string;
    const to = r[caps.at.valid_to!] as string | null;
    if (from <= iso(on) && (to === null || to >= iso(on))) minutes.set(plant, (minutes.get(plant) ?? 0) + (r[caps.at.capacity_minutes_per_week!] as number));
  }
  const sh = read(core, 'shipments');
  const shVolume = new Map<string, number>();
  const shippedFrom = new Map<number, number>();
  for (const r of sh.rows) {
    const kg = Number(r[sh.at.weight_kg!]);
    shVolume.set(`${r[sh.at.kind!]}|${r[sh.at.from_id!]}|${r[sh.at.to_id!]}`, (shVolume.get(`${r[sh.at.kind!]}|${r[sh.at.from_id!]}|${r[sh.at.to_id!]}`) ?? 0) + kg);
    if (r[sh.at.from_kind!] === 'dc') shippedFrom.set(r[sh.at.from_id!] as number, (shippedFrom.get(r[sh.at.from_id!] as number) ?? 0) + kg);
  }
  const po = read(core, 'purchase_orders');
  const spend = new Map<string, number>();
  const spent = new Map<number, number>();
  for (const r of po.rows) {
    const usd = (Number(r[po.at.qty!]) * (r[po.at.unit_cost_usd_cents!] as number)) / 100;
    const sup = r[po.at.supplier_id!] as number;
    spent.set(sup, (spent.get(sup) ?? 0) + usd);
    if (r[po.at.ship_to_kind!] === 'plant') spend.set(`${sup}|${r[po.at.ship_to_id!]}`, (spend.get(`${sup}|${r[po.at.ship_to_id!]}`) ?? 0) + usd);
  }
  for (const p of world.net.plants) {
    node(`Plant:${p.code}`, ['Plant', 'Factory'], p.name, p.city.lat, p.city.lng, { opened: iso(p.opened), closed: d(p.closed), capabilities: [...new Set(p.capabilities.map((c) => c.capability))].sort(), capacity: minutes.get(p.id) ?? 0 });
    rel('LOCATED_IN', `Plant:${p.code}`, `City:${p.city.id}`);
  }
  for (const x of world.net.dcs) {
    node(`DistributionCentre:${x.code}`, ['DistributionCentre', 'Warehouse'], x.name, x.city.lat, x.city.lng, { opened: iso(x.opened), closed: d(x.closed), serves: x.serves, capacity: Math.round((shippedFrom.get(x.id) ?? 0) / weeksOpen(x.opened, x.closed)) });
    rel('LOCATED_IN', `DistributionCentre:${x.code}`, `City:${x.city.id}`);
  }
  for (const c of world.net.cafes) {
    node(`Cafe:${c.code}`, ['Cafe', 'Store'], c.name, c.lat, c.lng, { format: c.format, seats: c.seats, opened: iso(c.opened), closed: d(c.closed), capacity: c.seats });
    rel('LOCATED_IN', `Cafe:${c.code}`, `City:${c.city.id}`);
  }
  const cr = read(core, 'cafe_regions');
  for (const r of cr.rows) rel('IN_REGION', `Cafe:${world.net.cafes[(r[cr.at.cafe_id!] as number) - 1]!.code}`, `Region:${r[cr.at.region_id!]}`, r[cr.at.valid_from!] as string, r[cr.at.valid_to!] as string | null);
  for (const c of world.net.cafes) if (c.heir !== null) rel('REGULARS_WENT_TO', `Cafe:${c.code}`, `Cafe:${world.net.cafes[c.heir - 1]!.code}`, d(c.closed), null);
  for (const o of [...COFFEE_ORIGINS.map((x) => ({ id: x.id, name: `${x.countryName} ${x.region}`, lat: x.lat, lng: x.lng, kind: 'coffee' })), ...TEA_ORIGINS.map((x) => ({ id: x.id, name: `${x.countryName} ${x.region}`, lat: x.lat, lng: x.lng, kind: 'tea' })), ...BOTANICALS.map((x) => ({ id: x.id, name: x.name, lat: x.lat, lng: x.lng, kind: 'botanical' }))]) {
    node(`Origin:${o.id}`, ['Origin'], o.name, o.lat, o.lng, { kind: o.kind });
  }
  for (const s of world.net.suppliers) {
    node(`Supplier:${s.code}`, ['Supplier'], s.name, s.place.lat, s.place.lng, { kind: s.kind, country: s.place.country, lead_days: s.leadDays, onboarded: iso(s.onboarded), offboarded: d(s.offboarded), capacity: Math.round((spent.get(s.id) ?? 0) / weeksOpen(s.onboarded, s.offboarded)) });
    for (const x of s.supplies) if (byKey.has(`Origin:${x}`)) rel('SOURCES', `Supplier:${s.code}`, `Origin:${x}`);
  }
  // The lanes goods moved over in the window: SUPPLIES in US dollars bought, SHIPS_TO and DELIVERS_TO in kilograms.
  for (const l of world.net.lanes) {
    if (l.fromKind === 'supplier' && l.toKind === 'plant') {
      const v = spend.get(`${l.from}|${l.to}`) ?? 0;
      if (v > 0) rel('SUPPLIES', `Supplier:${world.net.suppliers[l.from - 1]!.code}`, `Plant:${world.net.plants[(l.to as number) - 1]!.code}`, d(l.from_), d(l.to_), { volume: Math.round(v), unit: 'usd', days: l.days, mode: l.mode, km: l.km });
    } else if (l.fromKind === 'plant' && l.toKind === 'dc') {
      const v = shVolume.get(`transfer|${l.from}|${l.to}`) ?? 0;
      if (v > 0) rel('SHIPS_TO', `Plant:${world.net.plants[l.from - 1]!.code}`, `DistributionCentre:${world.net.dcs[(l.to as number) - 1]!.code}`, d(l.from_), d(l.to_), { volume: Math.round(v), unit: 'kg', days: l.days, mode: l.mode, km: l.km });
    } else if (l.fromKind === 'dc' && l.toKind === 'cafe') {
      rel('DELIVERS_TO', `DistributionCentre:${world.net.dcs[l.from - 1]!.code}`, `Cafe:${world.net.cafes[(l.to as number) - 1]!.code}`, d(l.from_), d(l.to_), { volume: Math.round(shVolume.get(`replenishment|${l.from}|${l.to}`) ?? 0), unit: 'kg', days: l.days, mode: l.mode, km: l.km });
    }
  }
  // The catalogue: the category tree, products, items and the bill of materials.
  for (const x of DEPARTMENTS) node(`Category:${x.id}`, ['Category', 'Department'], x.name, null, null, { level: 1 });
  for (const x of CATEGORIES) {
    node(`Category:${x.id}`, ['Category'], x.name, null, null, { level: 2 });
    rel('CHILD_OF', `Category:${x.id}`, `Category:${x.department}`);
  }
  for (const l of LEAVES) {
    node(`Category:${l.id}`, ['Category', 'Leaf'], l.name, null, null, { level: l.category ? 3 : 2, season: l.season });
    if (l.id === 'TE-CH-LM') {
      rel('CHILD_OF', `Category:${l.id}`, `Category:${l.category}`, null, '2024-02-29');
      rel('CHILD_OF', `Category:${l.id}`, 'Category:TE-MT', '2024-03-01', null);
    } else rel('CHILD_OF', `Category:${l.id}`, `Category:${l.category ?? l.department}`);
  }
  for (const p of world.products) {
    node(`Product:${p.code}`, ['Product'], p.name, null, null, { launched: iso(p.launch), discontinued: d(p.end), tags: p.tags, collection: p.collection });
    rel('IN_CATEGORY', `Product:${p.code}`, `Category:${p.leaf.id}`);
    if (p.replaces !== null) rel('REPLACES', `Product:${p.code}`, `Product:${world.products[p.replaces - 1]!.code}`, iso(p.launch), null);
  }
  for (const it of world.bom.items.values()) {
    node(`Item:${it.id}`, ['Item', it.kind === 'sku' ? 'Sku' : it.source === 'buy' ? 'Material' : 'Made'], it.name, null, null, { kind: it.kind, uom: it.uom });
    if (it.sku !== undefined) rel('HAS_SKU', `Product:${world.skus[it.sku - 1]!.product.code}`, `Item:${it.id}`);
    const origin = it.id.startsWith('GC-') || it.id.startsWith('TL-') ? it.id.slice(3).replace(/-DECAF$/, '') : it.id.startsWith('BT-') ? it.id : null;
    if (origin && byKey.has(`Origin:${origin}`)) rel('FROM', `Item:${it.id}`, `Origin:${origin}`);
  }
  for (const r of world.bom.rows) rel('CONTAINS', `Item:${r.parent}`, `Item:${r.child}`, iso(r.from), d(r.to), { qty: fixed(r.qty, 6) });
  // People.
  const emp = read(core, 'employees');
  for (const r of emp.rows) node(`Employee:${r[emp.at.employee_id!]}`, ['Employee'], r[emp.at.name!] as string, null, null, { hired: r[emp.at.hired_on!] as string, left: r[emp.at.left_on!] as string | null });
  const roles = read(core, 'employee_roles');
  for (const r of roles.rows) {
    const e = `Employee:${r[roles.at.employee_id!]}`;
    if (r[roles.at.manager_id!] !== null) rel('REPORTS_TO', e, `Employee:${r[roles.at.manager_id!]}`, r[roles.at.valid_from!] as string, r[roles.at.valid_to!] as string | null, { title: r[roles.at.title!] as string });
    const kind = r[roles.at.site_kind!];
    const site = r[roles.at.site_id!] as number | null;
    if (site !== null) {
      const key = kind === 'cafe' ? `Cafe:${world.net.cafes[site - 1]!.code}` : kind === 'plant' ? `Plant:${world.net.plants[site - 1]!.code}` : `DistributionCentre:${world.net.dcs[site - 1]!.code}`;
      rel('WORKS_AT', e, key, r[roles.at.valid_from!] as string, r[roles.at.valid_to!] as string | null, { title: r[roles.at.title!] as string });
    }
  }
  for (const a of world.people.accounts) {
    node(`Account:${a.code}`, ['Account'], a.name, a.city.lat, a.city.lng, { kind: a.kind, segment: a.segment, opened: iso(a.opened), closed: d(a.closed) });
    rel('LOCATED_IN', `Account:${a.code}`, `City:${a.city.id}`);
    if (a.manager !== null) rel('MANAGES', `Employee:${a.manager}`, `Account:${a.code}`);
  }
  const cust = read(core, 'customers');
  for (const r of cust.rows) {
    const id = r[cust.at.customer_id!] as number;
    node(`Customer:${id}`, ['Customer'], r[cust.at.name!] as string, null, null, { segment: r[cust.at.segment!] as string, joined: r[cust.at.joined_on!] as string, country: r[cust.at.country_code!] as string });
    rel('LIVES_IN', `Customer:${id}`, `City:${r[cust.at.city_id!]}`);
    const home = r[cust.at.home_cafe_id!] as number | null;
    if (home !== null) rel('REGULAR_AT', `Customer:${id}`, `Cafe:${world.net.cafes[home - 1]!.code}`, r[cust.at.joined_on!] as string, null);
  }
  for (const r of cust.rows) if (r[cust.at.referred_by!] !== null) rel('REFERRED', `Customer:${r[cust.at.referred_by!]}`, `Customer:${r[cust.at.customer_id!]}`, r[cust.at.joined_on!] as string, null);
  // Purchases, aggregated a customer and a product; products bought together, with lift.
  const ord = read(core, 'orders');
  const lines = read(core, 'order_lines');
  const customerOf = new Map<number, number>();
  for (const r of ord.rows) if (r[ord.at.customer_id!] !== null) customerOf.set(r[ord.at.order_id!] as number, r[ord.at.customer_id!] as number);
  const dayOf = new Map<number, string>();
  for (const r of ord.rows) dayOf.set(r[ord.at.order_id!] as number, (r[ord.at.ordered_local!] as string).slice(0, 10));
  const bought = new Map<string, { n: number; units: number; first: string; last: string }>();
  const basket = new Map<number, Set<number>>();
  for (const r of lines.rows) {
    const o = r[lines.at.order_id!] as number;
    const p = world.skus[(r[lines.at.sku_id!] as number) - 1]!.product.id;
    let b = basket.get(o);
    if (!b) basket.set(o, (b = new Set()));
    b.add(p);
    const c = customerOf.get(o);
    if (c === undefined) continue;
    const k = `${c}|${p}`;
    const day = dayOf.get(o)!;
    const e = bought.get(k) ?? { n: 0, units: 0, first: day, last: day };
    e.n++;
    e.units += r[lines.at.qty!] as number;
    if (day < e.first) e.first = day;
    if (day > e.last) e.last = day;
    bought.set(k, e);
  }
  for (const [k, e] of bought) {
    const [c, p] = k.split('|');
    rel('PURCHASED', `Customer:${c}`, `Product:${world.products[Number(p) - 1]!.code}`, e.first, e.last, { orders: e.n, units: e.units });
  }
  const single = new Map<number, number>();
  const pairs = new Map<string, number>();
  let baskets = 0;
  for (const b of basket.values()) {
    baskets++;
    const ps = [...b].sort((x, y) => x - y);
    for (const p of ps) single.set(p, (single.get(p) ?? 0) + 1);
    if (ps.length < 2 || ps.length > 12) continue;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) pairs.set(`${ps[i]}|${ps[j]}`, (pairs.get(`${ps[i]}|${ps[j]}`) ?? 0) + 1);
  }
  for (const [k, n] of [...pairs.entries()].sort()) {
    if (n < 2) continue;
    const [a, b] = k.split('|').map(Number) as [number, number];
    const lift = (n * baskets) / ((single.get(a) ?? 1) * (single.get(b) ?? 1));
    rel('BOUGHT_WITH', `Product:${world.products[a - 1]!.code}`, `Product:${world.products[b - 1]!.code}`, null, null, { count: n, lift: fixed(lift, 3) });
  }

  // Tables.
  const V = 'graph';
  const asProps = (p: Props) => JSON.stringify(p);
  for (let i = 0; i < nodes.length; i += 20000) out.table(V, NODES, nodes.slice(i, i + 20000).map((n) => [n.id, n.key, JSON.stringify(n.labels), n.name, n.lat === null ? null : fixed(n.lat, 5), n.lng === null ? null : fixed(n.lng, 5), asProps(n.props)] as Cell[]));
  for (let i = 0; i < rels.length; i += 20000) out.table(V, RELS, rels.slice(i, i + 20000).map((r) => [r.id, r.type, r.start, r.end, r.from, r.to, asProps(r.props)] as Cell[]));

  // smaltcy's GraphJSON (small tiers: a file a page can load).
  if (world.tier.name === 'xs' || world.tier.name === 's') {
    const graph = {
      format: 'smaltcy-graph',
      version: 1,
      nodes: nodes.map((n) => ({ id: n.key, labels: n.labels, properties: { name: n.name, ...where(n), ...n.props } })),
      relationships: rels.map((r) => ({ start: nodes[r.start - 1]!.key, end: nodes[r.end - 1]!.key, type: r.type, properties: { ...(r.from ? { valid_from: r.from } : {}), ...(r.to ? { valid_to: r.to } : {}), ...r.props } })),
      indexes: [{ label: 'Product', key: 'name' }, { label: 'Customer', key: 'name' }, { label: 'Cafe', key: 'name' }],
    };
    out.file('graph/graph.json', JSON.stringify(graph));
  }
  // Cypher CREATE text (extra small: a docs page's `dataset=empty` setup).
  if (world.tier.name === 'xs') {
    const lit = (v: unknown): string => (v === null ? 'null' : typeof v === 'string' ? `'${v.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'` : Array.isArray(v) ? `[${v.map(lit).join(', ')}]` : String(v));
    const props = (p: Props) => `{${Object.entries(p).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${lit(v)}`).join(', ')}}`;
    const cy: string[] = ['// Smalt Coffee & Tea, extra-small tier: sample data only.'];
    for (const n of nodes) cy.push(`CREATE (n${n.id}:${n.labels.join(':')} ${props({ name: n.name, ...where(n), ...n.props })})`);
    for (const r of rels) cy.push(`CREATE (n${r.start})-[:${r.type} ${props({ ...(r.from ? { valid_from: r.from } : {}), ...(r.to ? { valid_to: r.to } : {}), ...r.props })}]->(n${r.end})`);
    out.file('graph/create.cypher', `${cy.join('\n')}\n`);
  }
  // smaltgl's supply-chain dataset: nodes with a label, name, lng, lat and capacity; edges with a type, volume and days.
  const sg = {
    nodes: nodes.filter((n) => n.labels.some((l) => ['Supplier', 'Factory', 'Warehouse', 'Store'].includes(l))).map((n) => ({ id: n.key, label: n.labels.find((l) => ['Supplier', 'Factory', 'Warehouse', 'Store'].includes(l))!, name: n.name, lng: Number(fixed(n.lng ?? 0, 5)), lat: Number(fixed(n.lat ?? 0, 5)), capacity: (n.props.capacity as number | undefined) ?? 0 })),
    edges: rels.filter((r) => ['SUPPLIES', 'SHIPS_TO', 'DELIVERS_TO'].includes(r.type)).map((r) => ({ from: nodes[r.start - 1]!.key, to: nodes[r.end - 1]!.key, type: r.type, volume: r.props.volume as number, days: r.props.days as number })),
  };
  out.file('graph/supply_chain.json', JSON.stringify(sg));
}
