/**
 * The geo view (smaltgl, smaltkit's maps, smaltbi's map visual): the company on real geography, as GeoJSON a map can
 * draw and as tables a GPU layer can filter.
 *
 * - Points: the network (cafés, plants, centres, suppliers, origins, wholesale accounts) and a sample of customers'
 *   homes, rounded to two decimal places (about a kilometre).
 * - Lanes: every transport lane as a great-circle line (cut at the antimeridian, as RFC 7946 asks), with what moved
 *   over it; and the same as flat arcs (smaltgl draws its own curve from the two ends).
 * - Shapes to colour by, which the family has none of (smaltkit bundles no shapes; the data must bring them): each
 *   café's catchment, the part of its metro nearer to it than to any other café open then, one polygon for each span of
 *   days the metro's cafés were the same (valid_from, valid_to); and a hexagon grid over each café metro, with the
 *   customers living in each cell and what they bought.
 * - Trips: the window's last four weeks of shipments as legs with times, for playback. Times are days since the
 *   trips' first day (small numbers, since a GPU filter column is 32-bit).
 *
 * The metros are drawn as the points were placed (network.ts `nearCity`): a disc around the city's centre, cut along a
 * straight line through it on a coastal city's water side. That is the generator's coast, not a real one: shapes and
 * sea legs (drawn as great circles) can cross real water. Cities' coordinates are hand-entered and rounded; no boundary
 * data is embedded.
 *
 * Coordinates and decimals are written as fixed-point text inside the JSON (a JSON number, never a float's own
 * printing), so every engine writes the same bytes.
 */
import { iso, parseDay, yearFraction, ymd, type Day } from '../calendar.ts';
import { asin, atan2, cos, PI, sin } from '../dmath.ts';
import { fixed, type Cell } from '../format.ts';
import { CITY_BY_ID, COUNTRY_BY_CODE, CURRENCIES, type City } from '../geo.ts';
import { col, read, toUsdCents, viewTable, type ViewContext } from './common.ts';

const V = 'geo';

// ------------------------------------------------------------------ codes

/** Coded columns' values, in code order (smaltgl colours categories by code 0, 1, 2…). */
export const GEO_CODES = {
  kind: ['cafe', 'plant', 'dc', 'supplier', 'origin', 'account', 'customer'],
  mode: ['sea', 'truck', 'rail', 'air', 'parcel'],
  trip: ['transfer', 'replenishment', 'customer'],
  format: ['flagship', 'cafe', 'kiosk', 'shop'],
  segment: ['Consumer', 'Small Business', 'Corporate'],
} as const;
const codeOf = (list: readonly string[], v: string): number => {
  const i = list.indexOf(v);
  if (i < 0) throw new Error(`no code for ${v}`);
  return i;
};

// ------------------------------------------------------------------ tables

const CUSTOMER_POINTS = viewTable('customer_points', 'Every customer at their home rounded to two decimal places (about a kilometre), with what they bought: for scatter, heatmap and hexagon layers.', 'a customer', ['customer_id'], [
  col('customer_id', 'int', 'Customer.', { ref: 'customers.customer_id' }),
  col('lng', 'decimal(2)', 'Longitude, rounded.'),
  col('lat', 'decimal(2)', 'Latitude, rounded.'),
  col('country_code', 'text', 'Country.', { ref: 'countries.country_code' }),
  col('city_id', 'text', 'City.', { ref: 'cities.city_id' }),
  col('home_cafe_id', 'int', 'Their café, empty for an online customer.', { ref: 'cafes.cafe_id', nullable: true }),
  col('segment_code', 'int', 'Segment as a code (codes.json: segment).'),
  col('joined_on', 'date', 'Joined.'),
  col('joined_year', 'decimal(3)', 'Joined, as a fractional year (2024.500): a small number a 32-bit filter keeps.'),
  col('orders', 'int', 'Orders over the window.'),
  col('spend_usd_cents', 'int', 'What they spent over the window, US cents at each day’s rate.'),
  col('cell_id', 'text', 'The hexagon they live in, where they live in a café metro.', { nullable: true }),
]);

const ARCS = viewTable('arcs', 'Every transport lane as its two ends, with what moved over it in the window: for an arcs layer.', 'a lane', ['lane_id'], [
  col('lane_id', 'int', 'Lane.', { ref: 'lanes.lane_id' }),
  col('from_kind', 'text', 'supplier, plant or dc.'),
  col('from_id', 'int', 'Origin id of that kind.'),
  col('to_kind', 'text', 'plant, dc, cafe or country.'),
  col('to_id', 'text', 'Destination id of that kind (a country code for parcels).'),
  col('mode_code', 'int', 'Mode as a code (codes.json: mode).'),
  col('source_lng', 'decimal(5)', 'Origin longitude.'),
  col('source_lat', 'decimal(5)', 'Origin latitude.'),
  col('target_lng', 'decimal(5)', 'Destination longitude (a country’s largest city for parcels).'),
  col('target_lat', 'decimal(5)', 'Destination latitude.'),
  col('km', 'int', 'Great-circle kilometres.'),
  col('transit_days', 'int', 'Days in transit.'),
  col('valid_from', 'date', 'First day.'),
  col('valid_to', 'date', 'Last day.', { nullable: true }),
  col('moves', 'int', 'Purchase orders (from a supplier) or shipments over it in the window.'),
  col('volume', 'int', 'What moved: US dollars bought from a supplier, else kilograms.'),
  col('unit', 'text', 'usd or kg.', { values: ['usd', 'kg'] }),
]);

const CATCHMENTS = viewTable('catchments', 'Each café’s catchment over each span of days its metro’s cafés stayed the same, with its sales then: the properties of catchments.geojson.', 'a café over a span of days', ['cafe_id', 'valid_from'], [
  col('cafe_id', 'int', 'Café.', { ref: 'cafes.cafe_id' }),
  col('code', 'text', 'The café’s code, the shape’s key (smaltkit matches a feature’s code).'),
  col('name', 'text', 'The café’s name.'),
  col('metro', 'text', 'The metro: the café’s city.', { ref: 'cities.city_id' }),
  col('valid_from', 'date', 'First day of the span.'),
  col('valid_to', 'date', 'Last day, or empty when it lasts to the window’s end.', { nullable: true }),
  col('cafes_open', 'int', 'Cafés open in the metro over the span.'),
  col('area_km2', 'decimal(2)', 'Area, square kilometres.'),
  col('tickets', 'int', 'Café tickets over the span.'),
  col('sales', 'money', 'Their totals, minor units of the café’s currency.'),
  col('currency_code', 'text', 'Currency.', { ref: 'currencies.currency_code' }),
]);

const CELLS = viewTable('cells', 'A hexagon grid over each café metro (1.5 km sides), with the customers who live in each cell and what they bought: the properties of cells.geojson.', 'a cell with customers in it', ['cell_id'], [
  col('cell_id', 'text', 'Metro, then the cell’s axial coordinates: US-NEWYOR:3:-2. The shape’s key.'),
  col('metro', 'text', 'The metro.', { ref: 'cities.city_id' }),
  col('q', 'int', 'Axial column.'),
  col('r', 'int', 'Axial row.'),
  col('lng', 'decimal(5)', 'Centre longitude.'),
  col('lat', 'decimal(5)', 'Centre latitude.'),
  col('customers', 'int', 'Customers living there.'),
  col('members', 'int', 'Of them, loyalty members.'),
  col('orders', 'int', 'Their orders over the window.'),
  col('spend_usd_cents', 'int', 'What they spent, US cents at each day’s rate.'),
]);

const TRIPS = viewTable('trips', 'The window’s last four weeks of shipments as legs, for playback (customer legs: the latest, up to a cap a tier).', 'a shipment', ['trip_id'], [
  col('trip_id', 'int', 'The shipment.', { ref: 'shipments.shipment_id' }),
  col('kind_code', 'int', 'Kind as a code (codes.json: trip).'),
  col('mode_code', 'int', 'Mode as a code (codes.json: mode).'),
  col('from_kind', 'text', 'plant or dc.'),
  col('from_id', 'int', 'Origin.'),
  col('to_kind', 'text', 'dc, cafe, customer or account.'),
  col('to_id', 'int', 'Destination of that kind.'),
  col('shipped_on', 'date', 'Shipped.'),
  col('delivered_on', 'date', 'Delivered (may be after the window: a leg under way).'),
  col('km', 'int', 'Great-circle kilometres.'),
  col('weight_kg', 'decimal(3)', 'Weight.'),
  col('points', 'int', 'Points in trip_points.'),
  col('t_start', 'decimal(4)', 'Leaves: days since the trips’ first day.'),
  col('t_end', 'decimal(4)', 'Arrives.'),
]);

const TRIP_POINTS = viewTable('trip_points', 'The legs’ points in order, with times (days since the trips’ first day): a trips layer’s paths.', 'a point of a leg', ['trip_id', 'seq'], [
  col('trip_id', 'int', 'Leg.'),
  col('seq', 'int', 'Point, from 0.'),
  col('lng', 'decimal(5)', 'Longitude.'),
  col('lat', 'decimal(5)', 'Latitude.'),
  col('t', 'decimal(4)', 'Days since the trips’ first day; never decreasing along a leg.'),
  col('stop', 'bool', 'An end of the leg (else a point on the way).'),
]);

export const GEO_TABLES = [CUSTOMER_POINTS, ARCS, CATCHMENTS, CELLS, TRIPS, TRIP_POINTS];

// ------------------------------------------------------------------ JSON with fixed-point numbers

/** A number already written as fixed-point text, put into JSON as a number. */
class Num {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}
const num = (x: number, places: number): Num => new Num(fixed(x, places));

/** JSON text: strings by JSON.stringify, whole numbers as they are, Num as its text; a non-whole number throws. */
export function geoJson(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (v instanceof Num) return v.text;
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new Error(`format a non-whole number before writing it: ${v}`);
    return String(v);
  }
  if (Array.isArray(v)) return `[${v.map(geoJson).join(',')}]`;
  return `{${Object.entries(v as Record<string, unknown>).map(([k, x]) => `${JSON.stringify(k)}:${geoJson(x)}`).join(',')}}`;
}

type LngLat = [number, number];
const coord = ([lng, lat]: LngLat): Num[] => [num(lng, 5), num(lat, 5)];
const point = (p: LngLat) => ({ type: 'Point', coordinates: coord(p) });
const feature = (id: string, geometry: unknown, properties: Record<string, unknown>) => ({ type: 'Feature', id, geometry, properties });
const collection = (features: unknown[]) => geoJson({ type: 'FeatureCollection', features });

// ------------------------------------------------------------------ geometry

const RAD = PI / 180;
const SQRT3 = Math.sqrt(3);

/** acos from atan2 (exact operations and dmath only). */
const acos = (x: number): number => atan2(Math.sqrt(Math.max(0, (1 - x) * (1 + x))), x);

/** Points along the great circle from a to b: n segments, n + 1 points, longitudes in [−180, 180]. */
export function greatCircle(a: LngLat, b: LngLat, n: number): LngLat[] {
  const [l1, p1] = [a[0] * RAD, a[1] * RAD];
  const [l2, p2] = [b[0] * RAD, b[1] * RAD];
  const va = [cos(p1) * cos(l1), cos(p1) * sin(l1), sin(p1)] as const;
  const vb = [cos(p2) * cos(l2), cos(p2) * sin(l2), sin(p2)] as const;
  const dot = Math.min(1, Math.max(-1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const w = acos(dot);
  const out: LngLat[] = [];
  for (let i = 0; i <= n; i++) {
    if (i === 0) {
      out.push([a[0], a[1]]);
      continue;
    }
    if (i === n) {
      out.push([b[0], b[1]]);
      continue;
    }
    const t = i / n;
    let x: number, y: number, z: number;
    if (w < 1e-9) {
      x = va[0] + (vb[0] - va[0]) * t;
      y = va[1] + (vb[1] - va[1]) * t;
      z = va[2] + (vb[2] - va[2]) * t;
    } else {
      const s = sin(w);
      const s1 = sin((1 - t) * w) / s;
      const s2 = sin(t * w) / s;
      x = s1 * va[0] + s2 * vb[0];
      y = s1 * va[1] + s2 * vb[1];
      z = s1 * va[2] + s2 * vb[2];
    }
    out.push([atan2(y, x) / RAD, atan2(z, Math.sqrt(x * x + y * y)) / RAD]);
  }
  return out;
}

/** A line cut where it crosses the antimeridian (RFC 7946 §3.1.9): one part or several. */
export function cutAtAntimeridian(line: LngLat[]): LngLat[][] {
  const parts: LngLat[][] = [[line[0]!]];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    if (Math.abs(b[0] - a[0]) > 180) {
      const east = a[0] > 0;
      const bx = east ? b[0] + 360 : b[0] - 360;
      const edge = east ? 180 : -180;
      const t = (edge - a[0]) / (bx - a[0]);
      const lat = a[1] + (b[1] - a[1]) * t;
      parts[parts.length - 1]!.push([edge, lat]);
      parts.push([[-edge, lat], b]);
    } else parts[parts.length - 1]!.push(b);
  }
  return parts;
}

/** Web Mercator draws to ±85.05°: a line that would pass nearer a pole (a great circle between far ends) runs along 85°. */
const MAX_LAT = 85;
const drawable = (p: LngLat): LngLat => [p[0], Math.max(-MAX_LAT, Math.min(MAX_LAT, p[1]))];

const lineGeometry = (line: LngLat[]) => {
  const parts = cutAtAntimeridian(line.map(drawable));
  return parts.length === 1 ? { type: 'LineString', coordinates: parts[0]!.map(coord) } : { type: 'MultiLineString', coordinates: parts.map((p) => p.map(coord)) };
};

/** Great-circle kilometres (the haversine on dmath, as the lanes' km are). */
function km(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * RAD;
  const dLng = (b[0] - a[0]) * RAD;
  const h = sin(dLat / 2) * sin(dLat / 2) + cos(a[1] * RAD) * cos(b[1] * RAD) * sin(dLng / 2) * sin(dLng / 2);
  return 2 * 6371.0088 * asin(Math.min(1, Math.sqrt(h)));
}

type XY = [number, number];

/** A metro: a city's centre, its local projection (nearCity's), its disc and its land side. */
interface Metro {
  city: City;
  kx: number;
  ky: number;
  radius: number;
  /** Half-planes a·x + b·y ≤ c the metro keeps: its land side. */
  land: [number, number, number][];
}

const KM_PER_DEG = 111.32;
const COAST_KM = 0.25;

function metroOf(city: City): Metro {
  const land: [number, number, number][] = [];
  const coast = city.coast ?? '';
  // The water side begins a quarter of a kilometre past the centre, so a point placed on the line is inside.
  if (coast.includes('E')) land.push([1, 0, COAST_KM]);
  if (coast.includes('W')) land.push([-1, 0, COAST_KM]);
  if (coast.includes('N')) land.push([0, 1, COAST_KM]);
  if (coast.includes('S')) land.push([0, -1, COAST_KM]);
  return { city, kx: KM_PER_DEG * Math.max(0.2, cos(city.lat * RAD)), ky: KM_PER_DEG, radius: 0, land };
}
const toXY = (m: Metro, p: LngLat): XY => [(p[0] - m.city.lng) * m.kx, (p[1] - m.city.lat) * m.ky];
const toLL = (m: Metro, p: XY): LngLat => [m.city.lng + p[0] / m.kx, m.city.lat + p[1] / m.ky];

/** A convex polygon (a ring without its closing point, counter-clockwise) cut by the half-plane a·x + b·y ≤ c. */
export function clipHalfPlane(poly: XY[], a: number, b: number, c: number): XY[] {
  const out: XY[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const fp = a * p[0] + b * p[1] - c;
    const fq = a * q[0] + b * q[1] - c;
    if (fp <= 0) out.push(p);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) {
      const t = fp / (fp - fq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

/** Shoelace area (positive for a counter-clockwise ring). */
export function ringArea(poly: XY[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s / 2;
}

const DISC_SIDES = 48;

/** The metro's disc (a 48-gon) on its land side. */
function metroShape(m: Metro): XY[] {
  let poly: XY[] = [];
  for (let k = 0; k < DISC_SIDES; k++) {
    const t = (2 * PI * k) / DISC_SIDES;
    poly.push([m.radius * cos(t), m.radius * sin(t)]);
  }
  for (const [a, b, c] of m.land) poly = clipHalfPlane(poly, a, b, c);
  return poly;
}

const polygonGeometry = (m: Metro, ring: XY[]) => {
  const ll = ring.map((p) => toLL(m, p));
  return { type: 'Polygon', coordinates: [[...ll, ll[0]!].map(coord)] };
};

/** Hexagons with sides of HEX km, pointy side up, in a metro's local kilometres. */
const HEX = 1.5;
function hexOf(p: XY): [number, number] {
  const qf = ((SQRT3 / 3) * p[0] - p[1] / 3) / HEX;
  const rf = ((2 / 3) * p[1]) / HEX;
  const sf = -qf - rf;
  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);
  const dq = Math.abs(q - qf);
  const dr = Math.abs(r - rf);
  const ds = Math.abs(s - sf);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return [q + 0, r + 0];
}
const hexCentre = (q: number, r: number): XY => [HEX * SQRT3 * (q + r / 2), HEX * 1.5 * r];
function hexRing(q: number, r: number): XY[] {
  const [x, y] = hexCentre(q, r);
  const h = (HEX * SQRT3) / 2;
  return [[x + h, y + HEX / 2], [x, y + HEX], [x - h, y + HEX / 2], [x - h, y - HEX / 2], [x, y - HEX], [x + h, y - HEX / 2]];
}

// ------------------------------------------------------------------ the view

/** Customer legs kept in the trips, at most, by tier (the latest first). */
const CUSTOMER_LEGS: Record<string, number> = { xs: 200, s: 1000, m: 3000, l: 5000, xl: 10000 };
/** Customers in customers.geojson, at most. */
const CUSTOMER_SAMPLE = 2000;

export function geoView({ world, core, out }: ViewContext): void {
  const n = (x: Cell) => Number(x);
  const dayOfLocal = (s: string): Day => parseDay(s.slice(0, 10));

  // Where things are, from the core's own tables.
  const cities = read(core, 'cities');
  const countryOfCity = new Map<string, string>();
  for (const r of cities.rows) countryOfCity.set(r[cities.at.city_id!] as string, r[cities.at.country_code!] as string);
  const cafes = read(core, 'cafes');
  const plants = read(core, 'plants');
  const dcs = read(core, 'distribution_centres');
  const sups = read(core, 'suppliers');
  const origins = read(core, 'origins');
  const accounts = read(core, 'accounts');
  const cust = read(core, 'customers');
  const at = (t: { at: Record<string, number> }, name: string) => t.at[name]!;
  const where = new Map<string, LngLat>();
  for (const r of cafes.rows) where.set(`cafe:${r[at(cafes, 'cafe_id')]}`, [n(r[at(cafes, 'lng')]), n(r[at(cafes, 'lat')])]);
  for (const r of plants.rows) where.set(`plant:${r[at(plants, 'plant_id')]}`, [n(r[at(plants, 'lng')]), n(r[at(plants, 'lat')])]);
  for (const r of dcs.rows) where.set(`dc:${r[at(dcs, 'dc_id')]}`, [n(r[at(dcs, 'lng')]), n(r[at(dcs, 'lat')])]);
  for (const r of sups.rows) where.set(`supplier:${r[at(sups, 'supplier_id')]}`, [n(r[at(sups, 'lng')]), n(r[at(sups, 'lat')])]);
  for (const r of accounts.rows) {
    const c = CITY_BY_ID[r[at(accounts, 'city_id')] as string]!;
    where.set(`account:${r[at(accounts, 'account_id')]}`, [c.lng, c.lat]);
  }
  // A country's parcels are drawn to its largest city.
  const biggest = new Map<string, City>();
  for (const r of cities.rows) {
    const c = CITY_BY_ID[r[at(cities, 'city_id')] as string]!;
    const b = biggest.get(c.country);
    if (!b || c.pop > b.pop || (c.pop === b.pop && c.id < b.id)) biggest.set(c.country, c);
  }
  for (const [code, c] of biggest) where.set(`country:${code}`, [c.lng, c.lat]);

  // What each customer bought.
  const ord = read(core, 'orders');
  const spend = new Map<number, number>();
  const orders = new Map<number, number>();
  const orderInfo = new Map<number, { customer: number | null; account: number | null; country: string }>();
  for (const r of ord.rows) {
    const id = r[at(ord, 'order_id')] as number;
    const c = r[at(ord, 'customer_id')] as number | null;
    orderInfo.set(id, { customer: c, account: r[at(ord, 'account_id')] as number | null, country: r[at(ord, 'country_code')] as string });
    if (c === null) continue;
    const cur = r[at(ord, 'currency_code')] as string;
    const usd = toUsdCents(world, r[at(ord, 'total')] as number, cur, dayOfLocal(r[at(ord, 'ordered_local')] as string), CURRENCIES[cur]!.places);
    spend.set(c, (spend.get(c) ?? 0) + usd);
    orders.set(c, (orders.get(c) ?? 0) + 1);
  }

  // ---------------------------------------------------------------- metros, cells and customers
  const metros = new Map<string, Metro>();
  for (const c of world.net.cafes) {
    const m = metros.get(c.city.id) ?? metroOf(c.city);
    const [x, y] = toXY(m, [c.lng, c.lat]);
    // Every café inside its metro, and the customers placed around the centre (8 km) with room to spare.
    m.radius = Math.max(m.radius, 10, Math.sqrt(x * x + y * y) + 1.5);
    metros.set(c.city.id, m);
  }
  const homeOf = new Map<number, LngLat>();
  const cells = new Map<string, { metro: Metro; q: number; r: number; customers: number; members: number; orders: number; spend: number }>();
  const cellOf = new Map<number, string>();
  for (const r of cust.rows) {
    const id = r[at(cust, 'customer_id')] as number;
    const p: LngLat = [n(r[at(cust, 'lng')]), n(r[at(cust, 'lat')])];
    homeOf.set(id, p);
    const m = metros.get(r[at(cust, 'city_id')] as string);
    if (!m) continue;
    const xy = toXY(m, p);
    if (xy[0] * xy[0] + xy[1] * xy[1] > m.radius * m.radius) continue;
    const [q, rr] = hexOf(xy);
    const key = `${m.city.id}:${q}:${rr}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { metro: m, q, r: rr, customers: 0, members: 0, orders: 0, spend: 0 }));
    cell.customers++;
    if (r[at(cust, 'member')] === true) cell.members++;
    cell.orders += orders.get(id) ?? 0;
    cell.spend += spend.get(id) ?? 0;
    cellOf.set(id, key);
  }
  const cellKeys = [...cells.keys()].sort();
  const cellRows: Cell[][] = [];
  const cellFeatures: unknown[] = [];
  for (const key of cellKeys) {
    const c = cells.get(key)!;
    const centre = toLL(c.metro, hexCentre(c.q, c.r));
    cellRows.push([key, c.metro.city.id, c.q, c.r, fixed(centre[0], 5), fixed(centre[1], 5), c.customers, c.members, c.orders, Math.round(c.spend)]);
    cellFeatures.push(feature(key, polygonGeometry(c.metro, hexRing(c.q, c.r)), { code: key, name: key, metro: c.metro.city.id, customers: c.customers, members: c.members, orders: c.orders, spend_usd_cents: Math.round(c.spend) }));
  }
  for (let i = 0; i < cellRows.length; i += 20000) out.table(V, CELLS, cellRows.slice(i, i + 20000));
  out.file('geo/cells.geojson', collection(cellFeatures));

  const custRows: Cell[][] = [];
  const sample: unknown[] = [];
  const step = Math.max(1, Math.ceil(cust.rows.length / CUSTOMER_SAMPLE));
  cust.rows.forEach((r, i) => {
    const id = r[at(cust, 'customer_id')] as number;
    const [lng, lat] = homeOf.get(id)!;
    const joined = r[at(cust, 'joined_on')] as string;
    const jd = parseDay(joined);
    const jy = ymd(jd)[0] + yearFraction(jd);
    const seg = codeOf(GEO_CODES.segment, r[at(cust, 'segment')] as string);
    const row: Cell[] = [id, fixed(lng, 2), fixed(lat, 2), r[at(cust, 'country_code')], r[at(cust, 'city_id')], r[at(cust, 'home_cafe_id')], seg, joined, fixed(jy, 3), orders.get(id) ?? 0, Math.round(spend.get(id) ?? 0), cellOf.get(id) ?? null];
    custRows.push(row);
    if (i % step === 0) {
      sample.push(feature(`customer:${id}`, { type: 'Point', coordinates: [num(lng, 2), num(lat, 2)] }, { kind: 'customer', kind_code: codeOf(GEO_CODES.kind, 'customer'), customer_id: id, country_code: row[3], home_cafe_id: row[5] ?? null, segment_code: seg, joined_year: num(jy, 3), orders: row[9], spend_usd_cents: row[10] }));
    }
    if (custRows.length === 20000) out.table(V, CUSTOMER_POINTS, custRows.splice(0));
  });
  out.table(V, CUSTOMER_POINTS, custRows);
  out.file('geo/customers.geojson', collection(sample));

  // ---------------------------------------------------------------- the network's points
  const net: unknown[] = [];
  const kind = (k: string) => ({ kind: k, kind_code: codeOf(GEO_CODES.kind, k) });
  for (const r of cafes.rows) {
    const id = r[at(cafes, 'cafe_id')];
    net.push(feature(`cafe:${id}`, point(where.get(`cafe:${id}`)!), { ...kind('cafe'), id, code: r[at(cafes, 'code')], name: r[at(cafes, 'name')], format_code: codeOf(GEO_CODES.format, r[at(cafes, 'format')] as string), seats: r[at(cafes, 'seats')], city_id: r[at(cafes, 'city_id')], country_code: countryOfCity.get(r[at(cafes, 'city_id')] as string)!, opened_on: r[at(cafes, 'opened_on')], closed_on: r[at(cafes, 'closed_on')] }));
  }
  for (const r of plants.rows) {
    const id = r[at(plants, 'plant_id')];
    net.push(feature(`plant:${id}`, point(where.get(`plant:${id}`)!), { ...kind('plant'), id, code: r[at(plants, 'code')], name: r[at(plants, 'name')], city_id: r[at(plants, 'city_id')], country_code: countryOfCity.get(r[at(plants, 'city_id')] as string)!, opened_on: r[at(plants, 'opened_on')], closed_on: r[at(plants, 'closed_on')] }));
  }
  for (const r of dcs.rows) {
    const id = r[at(dcs, 'dc_id')];
    net.push(feature(`dc:${id}`, point(where.get(`dc:${id}`)!), { ...kind('dc'), id, code: r[at(dcs, 'code')], name: r[at(dcs, 'name')], city_id: r[at(dcs, 'city_id')], country_code: countryOfCity.get(r[at(dcs, 'city_id')] as string)!, opened_on: r[at(dcs, 'opened_on')], closed_on: r[at(dcs, 'closed_on')] }));
  }
  for (const r of sups.rows) {
    const id = r[at(sups, 'supplier_id')];
    net.push(feature(`supplier:${id}`, point(where.get(`supplier:${id}`)!), { ...kind('supplier'), id, code: r[at(sups, 'code')], name: r[at(sups, 'name')], supplier_kind: r[at(sups, 'kind')], country_code: r[at(sups, 'country_code')], opened_on: r[at(sups, 'onboarded_on')], closed_on: r[at(sups, 'offboarded_on')] }));
  }
  for (const r of origins.rows) {
    const id = r[at(origins, 'origin_id')] as string;
    net.push(feature(`origin:${id}`, point([n(r[at(origins, 'lng')]), n(r[at(origins, 'lat')])]), { ...kind('origin'), id, name: r[at(origins, 'name')], origin_kind: r[at(origins, 'kind')], country_code: r[at(origins, 'country_code')] }));
  }
  for (const r of accounts.rows) {
    const id = r[at(accounts, 'account_id')];
    net.push(feature(`account:${id}`, point(where.get(`account:${id}`)!), { ...kind('account'), id, code: r[at(accounts, 'code')], name: r[at(accounts, 'name')], account_kind: r[at(accounts, 'kind')], city_id: r[at(accounts, 'city_id')], country_code: r[at(accounts, 'country_code')], opened_on: r[at(accounts, 'opened_on')], closed_on: r[at(accounts, 'closed_on')] }));
  }
  out.file('geo/network.geojson', collection(net));

  // ---------------------------------------------------------------- lanes, with what moved over them
  const lanes = read(core, 'lanes');
  type LaneRow = { id: number; fromKind: string; from: number; toKind: string; to: string; mode: string; km: number; days: number; vf: string; vt: string | null; moves: number; volume: number };
  const laneRows: LaneRow[] = lanes.rows.map((r) => ({ id: r[at(lanes, 'lane_id')] as number, fromKind: r[at(lanes, 'from_kind')] as string, from: r[at(lanes, 'from_id')] as number, toKind: r[at(lanes, 'to_kind')] as string, to: r[at(lanes, 'to_id')] as string, mode: r[at(lanes, 'mode')] as string, km: r[at(lanes, 'km')] as number, days: r[at(lanes, 'transit_days')] as number, vf: r[at(lanes, 'valid_from')] as string, vt: r[at(lanes, 'valid_to')] as string | null, moves: 0, volume: 0 }));
  const lanesBy = new Map<string, LaneRow[]>();
  for (const l of laneRows) {
    const k = `${l.fromKind}:${l.from}>${l.toKind}:${l.to}`;
    let list = lanesBy.get(k);
    if (!list) lanesBy.set(k, (list = []));
    list.push(l);
  }
  /** The lane a move went over: the one valid that day, of its mode where there is one. */
  const laneFor = (k: string, day: string, mode: string | null): LaneRow | undefined => {
    const list = (lanesBy.get(k) ?? []).filter((l) => l.vf <= day && (l.vt === null || l.vt >= day));
    return list.find((l) => mode === null || l.mode === mode) ?? list[0];
  };
  const po = read(core, 'purchase_orders');
  for (const r of po.rows) {
    if (r[at(po, 'ship_to_kind')] !== 'plant') continue;
    const l = laneFor(`supplier:${r[at(po, 'supplier_id')]}>plant:${r[at(po, 'ship_to_id')]}`, r[at(po, 'ordered_on')] as string, null);
    if (!l) continue;
    l.moves++;
    l.volume += (n(r[at(po, 'qty')]) * (r[at(po, 'unit_cost_usd_cents')] as number)) / 100;
  }
  const sh = read(core, 'shipments');
  for (const r of sh.rows) {
    const kindOf = r[at(sh, 'kind')] as string;
    const fk = r[at(sh, 'from_kind')] as string;
    const fid = r[at(sh, 'from_id')];
    let to: string;
    if (kindOf === 'customer') to = `country:${orderInfo.get(r[at(sh, 'order_id')] as number)?.country}`;
    else to = `${r[at(sh, 'to_kind')]}:${r[at(sh, 'to_id')]}`;
    const l = laneFor(`${fk}:${fid}>${to}`, r[at(sh, 'shipped_on')] as string, kindOf === 'customer' ? null : (r[at(sh, 'mode')] as string));
    if (!l) continue;
    l.moves++;
    l.volume += n(r[at(sh, 'weight_kg')]);
  }
  const arcRows: Cell[][] = [];
  const laneFeatures: unknown[] = [];
  for (const l of laneRows) {
    const a = where.get(`${l.fromKind}:${l.from}`);
    const b = where.get(`${l.toKind}:${l.to}`);
    if (!a || !b) continue;
    const unit = l.fromKind === 'supplier' ? 'usd' : 'kg';
    const volume = Math.round(l.volume);
    arcRows.push([l.id, l.fromKind, l.from, l.toKind, l.to, codeOf(GEO_CODES.mode, l.mode), fixed(a[0], 5), fixed(a[1], 5), fixed(b[0], 5), fixed(b[1], 5), l.km, l.days, l.vf, l.vt, l.moves, volume, unit]);
    const segs = Math.min(64, Math.max(1, Math.ceil(l.km / 250)));
    laneFeatures.push(feature(`lane:${l.id}`, lineGeometry(greatCircle(a, b, segs)), { lane_id: l.id, from_kind: l.fromKind, from_id: l.from, to_kind: l.toKind, to_id: l.to, mode: l.mode, mode_code: codeOf(GEO_CODES.mode, l.mode), km: l.km, transit_days: l.days, valid_from: l.vf, valid_to: l.vt, moves: l.moves, volume, unit }));
  }
  out.table(V, ARCS, arcRows);
  out.file('geo/lanes.geojson', collection(laneFeatures));

  // ---------------------------------------------------------------- catchments, a span of days at a time
  const tickets = new Map<number, { day: Day; total: number }[]>();
  for (const r of ord.rows) {
    if (r[at(ord, 'channel')] !== 'cafe') continue;
    const c = r[at(ord, 'cafe_id')] as number;
    let list = tickets.get(c);
    if (!list) tickets.set(c, (list = []));
    list.push({ day: dayOfLocal(r[at(ord, 'ordered_local')] as string), total: r[at(ord, 'total')] as number });
  }
  const catchRows: Cell[][] = [];
  const catchFeatures: unknown[] = [];
  for (const cityId of [...metros.keys()].sort()) {
    const m = metros.get(cityId)!;
    const here = world.net.cafes.filter((c) => c.city.id === cityId);
    const isOpen = (c: (typeof here)[number], d: Day) => c.opened <= d && (c.closed === null || c.closed >= d);
    const changes = new Set<Day>([world.from]);
    for (const c of here) {
      if (c.opened > world.from && c.opened <= world.to) changes.add(c.opened);
      if (c.closed !== null && c.closed + 1 > world.from && c.closed + 1 <= world.to) changes.add(c.closed + 1);
    }
    const starts = [...changes].sort((a, b) => a - b);
    const shape = metroShape(m);
    starts.forEach((from, k) => {
      const to = k + 1 < starts.length ? starts[k + 1]! - 1 : world.to;
      const open = here.filter((c) => isOpen(c, from));
      for (const c of open) {
        const ci = toXY(m, [c.lng, c.lat]);
        let ring = shape;
        for (const o of open) {
          if (o === c) continue;
          const cj = toXY(m, [o.lng, o.lat]);
          const dx = cj[0] - ci[0];
          const dy = cj[1] - ci[1];
          if (dx * dx + dy * dy < 1e-12) continue;
          ring = clipHalfPlane(ring, 2 * dx, 2 * dy, cj[0] * cj[0] + cj[1] * cj[1] - ci[0] * ci[0] - ci[1] * ci[1]);
        }
        if (ring.length < 3) continue;
        let count = 0;
        let sales = 0;
        for (const t of tickets.get(c.id) ?? []) {
          if (t.day < from || t.day > to) continue;
          count++;
          sales += t.total;
        }
        const cur = COUNTRY_BY_CODE[countryOfCity.get(c.city.id)!]!.currency;
        const vt = to === world.to ? null : iso(to);
        const area = ringArea(ring);
        catchRows.push([c.id, c.code, c.name, cityId, iso(from), vt, open.length, fixed(area, 2), count, sales, cur]);
        catchFeatures.push(feature(`catchment:${c.id}:${iso(from)}`, polygonGeometry(m, ring), { cafe_id: c.id, code: c.code, name: c.name, metro: cityId, valid_from: iso(from), valid_to: vt, cafes_open: open.length, area_km2: num(area, 2), tickets: count, sales, currency_code: cur }));
      }
    });
  }
  out.table(V, CATCHMENTS, catchRows);
  out.file('geo/catchments.geojson', collection(catchFeatures));

  // ---------------------------------------------------------------- trips: the last four weeks of shipments
  const first = world.to - 27;
  // Shipped in the four weeks (a late wholesale order can ship after the window: left out).
  const legs = sh.rows.filter((r) => {
    const d = parseDay(r[at(sh, 'shipped_on')] as string);
    return d >= first && d <= world.to;
  });
  const customerLegs = legs
    .filter((r) => r[at(sh, 'kind')] === 'customer')
    .sort((x, y) => ((x[at(sh, 'shipped_on')] as string) < (y[at(sh, 'shipped_on')] as string) ? -1 : (x[at(sh, 'shipped_on')] as string) > (y[at(sh, 'shipped_on')] as string) ? 1 : (x[at(sh, 'shipment_id')] as number) - (y[at(sh, 'shipment_id')] as number)));
  const cap = CUSTOMER_LEGS[world.tier.name] ?? 1000;
  const keep = new Set(customerLegs.slice(Math.max(0, customerLegs.length - cap)).map((r) => r[at(sh, 'shipment_id')] as number));
  const tripRows: Cell[][] = [];
  const pointRows: Cell[][] = [];
  const SPEED: Record<string, number> = { sea: 30, truck: 60, rail: 70, air: 700, parcel: 50 };
  for (const r of legs) {
    const id = r[at(sh, 'shipment_id')] as number;
    const k = r[at(sh, 'kind')] as string;
    if (k === 'customer' && !keep.has(id)) continue;
    const fromKind = r[at(sh, 'from_kind')] as string;
    const fromId = r[at(sh, 'from_id')] as number;
    let toKind = r[at(sh, 'to_kind')] as string;
    let toId = r[at(sh, 'to_id')] as number | null;
    let b: LngLat | undefined;
    if (k === 'customer') {
      const o = orderInfo.get(r[at(sh, 'order_id')] as number);
      if (o?.account !== null && o?.account !== undefined) {
        toKind = 'account';
        toId = o.account;
        b = where.get(`account:${toId}`);
      } else if (toId !== null) {
        const h = homeOf.get(toId);
        // A customer's home, rounded as in customer_points.
        b = h ? [Number(fixed(h[0], 2)), Number(fixed(h[1], 2))] : undefined;
      }
    } else b = where.get(`${toKind}:${toId}`);
    const a = where.get(`${fromKind}:${fromId}`);
    if (!a || !b || toId === null) continue;
    const mode = r[at(sh, 'mode')] as string;
    const dist = km(a, b);
    const shipped = parseDay(r[at(sh, 'shipped_on')] as string);
    const delivered = parseDay(r[at(sh, 'delivered_on')] as string);
    // Leaves at six in the morning; arrives at half past ten on the day it was delivered, or after the drive the same day.
    const t0 = shipped - first + 0.25;
    const t1 = Math.max(t0 + Math.max(dist / SPEED[mode]! / 24, 1 / 96), delivered - first + 0.4375);
    const segs = Math.min(32, Math.max(1, Math.ceil(dist / 250)));
    const path = greatCircle(a, b, segs).map(drawable);
    // Times along the way by distance covered.
    const cum: number[] = [0];
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1]! + km(path[i - 1]!, path[i]!));
    const total = cum[cum.length - 1]!;
    path.forEach((p, i) => {
      const t = i === path.length - 1 ? t1 : t0 + (total > 0 ? (t1 - t0) * (cum[i]! / total) : 0);
      pointRows.push([id, i, fixed(p[0], 5), fixed(p[1], 5), fixed(t, 4), i === 0 || i === path.length - 1]);
    });
    tripRows.push([id, codeOf(GEO_CODES.trip, k), codeOf(GEO_CODES.mode, mode), fromKind, fromId, toKind, toId, iso(shipped), iso(delivered), Math.round(dist), r[at(sh, 'weight_kg')], path.length, fixed(t0, 4), fixed(t1, 4)]);
  }
  out.table(V, TRIPS, tripRows);
  for (let i = 0; i < pointRows.length; i += 20000) out.table(V, TRIP_POINTS, pointRows.slice(i, i + 20000));

  out.file('geo/about.json', `${JSON.stringify({
    view: 'geo',
    coordinates: 'WGS 84 longitude and latitude in degrees, fixed-point text with five places (customers two).',
    codes: GEO_CODES,
    trips: { first_day: iso(first), last_day: iso(world.to), t: 'days since first_day (06:00 is 0.25)', customer_legs_kept: keep.size, customer_legs_in_period: customerLegs.length },
    cells: { shape: 'hexagon, pointy side up', side_m: HEX * 1000, metros: [...metros.keys()].sort() },
    catchments: 'Each café’s share of its metro (nearer to it than to any other café open then), a polygon for each span of days its metro’s cafés were the same.',
    metros: 'A disc around the city’s centre covering its cafés and the customers placed around it, cut along a straight line a quarter of a kilometre past the centre on a coastal city’s water side: the generator’s coast, not a real one.',
    lines: 'Great circles, cut at the antimeridian; a line that would pass nearer a pole than 85° runs along 85° (Web Mercator stops at 85.05°). Sea lanes are drawn the same way, so they can cross land or the Arctic: there is no sea routing.',
    provenance: 'Cities hand-entered and rounded to about a kilometre (smaltset geo.ts); every other point is generated around them. No boundary data is embedded. Sample data only.',
  }, null, 2)}\n`);
}
