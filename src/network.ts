/**
 * Where things happen: plants and what they can make, distribution centres, cafés, suppliers, and the lanes goods move
 * along, each with the days it was there.
 *
 * Anchors come first in every list, so the story's places have the same ids in every tier; a tier takes the first N and
 * draws the rest. Capacities are shares here; generate.ts turns them into units from the tier's volume, so a constraint
 * binds the same way in every tier.
 */
import { dayOf, parseDay, type Day } from './calendar.ts';
import { CAPABILITIES, type Capability } from './catalog.ts';
import { cos, haversineKm, PI } from './dmath.ts';
import { CITIES, CITY_BY_ID, COUNTRY_BY_CODE, regionOf, type City } from './geo.ts';
import { BOTANICALS, COFFEE_ORIGINS, SOURCING, SUPPLIES, TEA_ORIGINS, type Place } from './materials.ts';
import { supplierName } from './names.ts';
import { Rng } from './rng.ts';
import type { Tier } from './tiers.ts';

export interface CapabilitySpan {
  capability: Capability;
  /** Share of the company's need for this capability the plant can meet, from `from` to `to`. */
  share: number;
  from: Day;
  to: Day | null;
}

export interface Plant {
  id: number;
  code: string;
  name: string;
  city: City;
  opened: Day;
  closed: Day | null;
  capabilities: CapabilitySpan[];
  /** Conversion cost, US cents an hour. */
  hourly: number;
  /** A new plant's yield: the share of good output rises over this many days. */
  rampDays: number;
  anchor: string | null;
}

export interface DistributionCentre {
  id: number;
  code: string;
  name: string;
  city: City;
  opened: Day;
  closed: Day | null;
  /** The countries it serves first. */
  serves: string[];
}

export type Format = 'flagship' | 'cafe' | 'kiosk' | 'shop';

export interface Cafe {
  id: number;
  code: string;
  name: string;
  city: City;
  format: Format;
  opened: Day;
  closed: Day | null;
  /** Relative traffic, before its format and city. */
  size: number;
  lat: number;
  lng: number;
  /** Seats (none at a kiosk or shop). */
  seats: number;
  /** Days its traffic takes to build after opening. */
  rampDays: number;
  /** Where its regulars go when it closes. */
  heir: number | null;
  anchor: string | null;
}

export type SupplierKind = 'coffee' | 'tea' | 'botanical' | 'material' | 'component' | 'packaging' | 'contract' | 'dairy' | 'bakery';

export interface Supplier {
  id: number;
  code: string;
  name: string;
  kind: SupplierKind;
  place: Place;
  /** The origin, material or trade it supplies. */
  supplies: string[];
  onboarded: Day;
  offboarded: Day | null;
  /** Days from order to delivery, on average; and how far off it runs. */
  leadDays: number;
  leadSpread: number;
  /** Share of deliveries on time. */
  reliability: number;
}

export type Mode = 'sea' | 'truck' | 'rail' | 'air' | 'parcel';

export interface Lane {
  id: number;
  fromKind: 'supplier' | 'plant' | 'dc';
  from: number;
  toKind: 'plant' | 'dc' | 'cafe' | 'country';
  to: number | string;
  mode: Mode;
  km: number;
  days: number;
  /** US cents a kilogram. */
  costPerKg: number;
  /** Kilograms a week, where it has a limit. */
  capacityKg: number | null;
  from_: Day;
  to_: Day | null;
}

// ------------------------------------------------------------------ anchors

const D = parseDay;
const cap = (capability: Capability, share: number, from: string, to: string | null = null): CapabilitySpan => ({ capability, share, from: D(from), to: to ? D(to) : null });

interface PlantSpec {
  key: string;
  name: string;
  city: string;
  opened: string;
  closed?: string;
  caps: CapabilitySpan[];
  hourly: number;
}

/** The story's plants, in order; a tier takes the first `tier.plants`. */
export const PLANT_SPECS: PlantSpec[] = [
  { key: 'portland', name: 'Portland roastery', city: 'US-PORTLA', opened: '2009-02-02', hourly: 4200, caps: [cap('roasting', 0.45, '2009-02-02'), cap('blending', 0.45, '2009-02-02'), cap('grinding', 0.45, '2009-02-02'), cap('bagging', 0.45, '2009-02-02'), cap('kitting', 0.6, '2015-09-01')] },
  { key: 'hamburg', name: 'Hamburg roastery and tea house', city: 'DE-HAMBUR', opened: '2012-04-02', hourly: 4600, caps: [cap('roasting', 0.3, '2012-04-02'), cap('blending', 0.3, '2012-04-02'), cap('grinding', 0.3, '2012-04-02'), cap('bagging', 0.3, '2012-04-02'), cap('tea_blending', 1, '2012-04-02'), cap('tea_bagging', 1, '2013-01-07'), cap('matcha_milling', 0.4, '2016-01-04')] },
  { key: 'toronto', name: 'Toronto roastery', city: 'CA-TORONT', opened: '2016-06-01', closed: '2024-06-28', hourly: 3900, caps: [cap('roasting', 0.15, '2016-06-01', '2024-06-28'), cap('blending', 0.15, '2016-06-01', '2024-06-28'), cap('grinding', 0.15, '2016-06-01', '2024-06-28'), cap('bagging', 0.15, '2016-06-01', '2024-06-28')] },
  // smaltgl's supply-chain demo already names a "Monterrey plant"; this is it.
  { key: 'monterrey', name: 'Monterrey plant', city: 'MX-MONTER', opened: '2022-09-01', hourly: 1600, caps: [cap('electronics_assembly', 0.7, '2022-09-01'), cap('metal_fab', 0.7, '2022-09-01'), cap('injection_molding', 0.8, '2022-09-01'), cap('equipment_assembly', 0.45, '2022-09-01', '2023-08-31'), cap('equipment_assembly', 0.9, '2023-09-01')] },
  { key: 'philadelphia', name: 'Philadelphia roastery', city: 'US-PHILAD', opened: '2014-09-01', hourly: 4300, caps: [cap('roasting', 0.25, '2014-09-01'), cap('blending', 0.25, '2014-09-01'), cap('grinding', 0.25, '2014-09-01'), cap('bagging', 0.25, '2014-09-01'), cap('capsule_filling', 0.7, '2019-03-04')] },
  { key: 'leipzig', name: 'Leipzig glassworks', city: 'DE-LEIPZI', opened: '2011-03-01', hourly: 3800, caps: [cap('glass_forming', 1, '2011-03-01')] },
  { key: 'los-angeles', name: 'Los Angeles cold brew plant', city: 'US-LOSANG', opened: '2021-04-01', hourly: 4100, caps: [cap('cold_brew', 1, '2021-04-01')] },
  { key: 'nagoya', name: 'Nagoya ceramics works', city: 'JP-NAGOYA', opened: '2015-04-01', hourly: 4400, caps: [cap('ceramics_firing', 1, '2015-04-01'), cap('matcha_milling', 0.6, '2015-04-01')] },
  { key: 'melbourne', name: 'Melbourne roastery', city: 'AU-MELBOU', opened: '2016-10-03', hourly: 4500, caps: [cap('roasting', 0.12, '2016-10-03'), cap('blending', 0.12, '2016-10-03'), cap('grinding', 0.12, '2016-10-03'), cap('bagging', 0.12, '2016-10-03')] },
  { key: 'queretaro', name: 'Querétaro plant', city: 'MX-QUERET', opened: '2020-03-02', hourly: 1500, caps: [cap('freeze_drying', 1, '2020-03-02'), cap('capsule_filling', 0.3, '2021-01-04')] },
  { key: 'manchester', name: 'Manchester roastery', city: 'GB-MANCHE', opened: '2018-02-05', hourly: 4000, caps: [cap('roasting', 0.12, '2018-02-05'), cap('blending', 0.12, '2018-02-05'), cap('grinding', 0.12, '2018-02-05'), cap('bagging', 0.12, '2018-02-05')] },
  { key: 'lodz', name: 'Łódź capsule plant', city: 'PL-LODZ', opened: '2019-05-06', hourly: 2200, caps: [cap('capsule_filling', 0.4, '2019-05-06'), cap('bagging', 0.1, '2019-05-06')] },
  { key: 'lyon', name: 'Lyon tea works', city: 'FR-LYON', opened: '2017-03-06', hourly: 3900, caps: [cap('tea_blending', 0.4, '2017-03-06'), cap('tea_bagging', 0.4, '2017-03-06')] },
  { key: 'guadalajara', name: 'Guadalajara electronics plant', city: 'MX-GUADAL', opened: '2024-03-04', hourly: 1500, caps: [cap('electronics_assembly', 0.4, '2024-03-04'), cap('equipment_assembly', 0.3, '2024-03-04')] },
];

interface DcSpec {
  key: string;
  city: string;
  opened: string;
  closed?: string;
  serves: string[];
}

/** The distribution centres, in order; a tier takes the first `tier.dcs`. */
export const DC_SPECS: DcSpec[] = [
  { key: 'indianapolis', city: 'US-INDIAN', opened: '2012-01-09', serves: ['US', 'CA', 'MX'] },
  { key: 'frankfurt', city: 'DE-FRANKF', opened: '2013-02-04', serves: ['DE', 'FR', 'GB', 'NL', 'CH', 'SE', 'IE', 'ES', 'IT', 'PL'] },
  { key: 'tokyo', city: 'JP-TOKYO', opened: '2016-09-05', serves: ['JP', 'AU', 'NZ'] },
  { key: 'sacramento', city: 'US-SACRAM', opened: '2015-05-04', serves: ['US'] },
  { key: 'birmingham', city: 'GB-BIRMIN', opened: '2017-01-09', serves: ['GB', 'IE'] },
  { key: 'sydney', city: 'AU-SYDNEY', opened: '2017-06-05', serves: ['AU', 'NZ'] },
  { key: 'toronto', city: 'CA-TORONT', opened: '2016-06-01', serves: ['CA'] },
  { key: 'mexico-city', city: 'MX-CIUDAD', opened: '2019-08-05', serves: ['MX'] },
  { key: 'atlanta', city: 'US-ATLANT', opened: '2018-03-05', serves: ['US'] },
  { key: 'madrid', city: 'ES-MADRID', opened: '2019-10-07', serves: ['ES', 'FR', 'IT'] },
];

interface CafeSpec {
  key: string;
  name: string;
  city: string;
  format: Format;
  opened: string;
  closed?: string;
  size: number;
}

/** The story's cafés, in order; a tier takes the first `tier.cafes` of these, then draws the rest. The extra-small tier's
 * ten are in all seven of smaltbi's sample countries, one in a half-hour zone (Adelaide), with the Tokyo flagship that
 * opens in May 2025 and the Chicago café that closes in October 2025. */
export const CAFE_SPECS: CafeSpec[] = [
  { key: 'new-york', name: 'Smalt New York Flagship', city: 'US-NEWYOR', format: 'flagship', opened: '2010-05-03', size: 2.4 },
  { key: 'london', name: 'Smalt London Flagship', city: 'GB-LONDON', format: 'flagship', opened: '2013-03-04', size: 2.2 },
  { key: 'tokyo', name: 'Smalt Tokyo Shibuya', city: 'JP-TOKYO', format: 'cafe', opened: '2017-04-03', size: 1.6 },
  { key: 'chicago', name: 'Smalt Chicago Loop', city: 'US-CHICAG', format: 'cafe', opened: '2012-09-03', closed: '2025-10-31', size: 1.2 },
  { key: 'berlin', name: 'Smalt Berlin Mitte', city: 'DE-BERLIN', format: 'cafe', opened: '2014-06-02', size: 1.2 },
  { key: 'paris', name: 'Smalt Paris Marais', city: 'FR-PARIS', format: 'cafe', opened: '2015-03-02', size: 1.3 },
  { key: 'toronto', name: 'Smalt Toronto Queen West', city: 'CA-TORONT', format: 'cafe', opened: '2016-06-06', size: 1.1 },
  { key: 'sydney', name: 'Smalt Sydney Surry Hills', city: 'AU-SYDNEY', format: 'cafe', opened: '2016-11-07', size: 1.1 },
  { key: 'adelaide', name: 'Smalt Adelaide Rundle', city: 'AU-ADELAI', format: 'kiosk', opened: '2019-07-01', size: 0.7 },
  { key: 'tokyo-ginza', name: 'Smalt Tokyo Ginza Flagship', city: 'JP-TOKYO', format: 'flagship', opened: '2025-05-16', size: 2.6 },
  { key: 'los-angeles', name: 'Smalt Los Angeles Silver Lake', city: 'US-LOSANG', format: 'cafe', opened: '2013-08-05', size: 1.2 },
  { key: 'phoenix', name: 'Smalt Phoenix Roosevelt', city: 'US-PHOENI', format: 'kiosk', opened: '2018-02-05', size: 0.8 },
  { key: 'mexico-city', name: 'Smalt Ciudad de México Roma', city: 'MX-CIUDAD', format: 'cafe', opened: '2019-04-01', size: 1.2 },
  { key: 'zurich', name: 'Smalt Zürich Kreis 4', city: 'CH-ZURICH', format: 'cafe', opened: '2020-09-07', size: 0.9 },
  { key: 'manchester', name: 'Smalt Manchester Northern Quarter', city: 'GB-MANCHE', format: 'cafe', opened: '2018-04-02', size: 1 },
  { key: 'munich', name: 'Smalt München Glockenbach', city: 'DE-MUNCHE', format: 'cafe', opened: '2019-02-04', size: 1 },
];

export const PLANT_IDS: Record<string, number> = Object.fromEntries(PLANT_SPECS.map((p, i) => [p.key, i + 1]));
export const CAFE_IDS: Record<string, number> = Object.fromEntries(CAFE_SPECS.map((c, i) => [c.key, i + 1]));

const FORMAT_SEATS: Record<Format, [number, number]> = { flagship: [60, 120], cafe: [24, 48], kiosk: [0, 0], shop: [0, 0] };
const FORMAT_SIZE: Record<Format, number> = { flagship: 2.2, cafe: 1, kiosk: 0.6, shop: 0.4 };

function cityOf(id: string): City {
  const c = CITY_BY_ID[id];
  if (!c) throw new Error(`no city ${id}`);
  return c;
}

/** A point near a city's centre, on its land side: scattered `km` at most, mirrored away from the water. */
export function nearCity(r: Rng, city: City, km: number): [number, number] {
  const dist = km * Math.sqrt(r.next());
  let dx = (r.next() * 2 - 1) * dist;
  let dy = (r.next() * 2 - 1) * dist;
  const coast = city.coast;
  if (coast) {
    if (coast.includes('E') && dx > 0) dx = -dx;
    if (coast.includes('W') && dx < 0) dx = -dx;
    if (coast.includes('N') && dy > 0) dy = -dy;
    if (coast.includes('S') && dy < 0) dy = -dy;
  }
  const lat = city.lat + dy / 111.32;
  const lng = city.lng + dx / (111.32 * Math.max(0.2, cos((city.lat * PI) / 180)));
  return [Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5];
}

export interface Network {
  plants: Plant[];
  dcs: DistributionCentre[];
  cafes: Cafe[];
  suppliers: Supplier[];
  lanes: Lane[];
  /** The countries sold in. */
  countries: string[];
}

/** The network of a tier's world. */
export function makeNetwork(seed: number, tier: Tier): Network {
  const countries = Object.values(COUNTRY_BY_CODE)
    .filter((c) => c.tier <= tier.countryTier)
    .map((c) => c.code);
  const inScope = (city: City) => countries.includes(city.country);

  // Plants: the anchors, then roasteries drawn in industrial cities of the countries sold in.
  const plants: Plant[] = [];
  for (const spec of PLANT_SPECS.slice(0, tier.plants)) {
    plants.push({ id: plants.length + 1, code: `PL${String(plants.length + 1).padStart(2, '0')}`, name: spec.name, city: cityOf(spec.city), opened: D(spec.opened), closed: spec.closed ? D(spec.closed) : null, capabilities: spec.caps, hourly: spec.hourly, rampDays: 120, anchor: spec.key });
  }
  const industrial = CITIES.filter((c) => inScope(c) && (c.industry || c.pop > 3000) && !plants.some((p) => p.city.id === c.id));
  for (let i = plants.length; i < tier.plants; i++) {
    const r = Rng.of(seed, 'plant', i);
    const city = industrial[r.int(industrial.length)] ?? r.pick(CITIES.filter(inScope));
    const opened = r.between(dayOf(2015, 1, 5), dayOf(2024, 6, 3));
    const roastery = r.chance(0.6);
    const share = r.range(0.05, 0.12);
    const caps = roastery
      ? (['roasting', 'blending', 'grinding', 'bagging'] as Capability[]).map((c) => ({ capability: c, share, from: opened, to: null }))
      : r.sample(['capsule_filling', 'tea_blending', 'tea_bagging', 'electronics_assembly', 'equipment_assembly', 'ceramics_firing', 'glass_forming'] as Capability[], 2).map((c) => ({ capability: c, share, from: opened, to: null }));
    const closed = r.chance(0.12) ? opened + r.between(700, 2500) : null;
    plants.push({ id: i + 1, code: `PL${String(i + 1).padStart(2, '0')}`, name: `${city.name} ${roastery ? 'roastery' : 'plant'}`, city, opened, closed: closed !== null && closed < dayOf(2025, 12, 1) ? closed : null, capabilities: caps, hourly: Math.round(r.range(1500, 4800)), rampDays: r.between(60, 200), anchor: null });
  }

  // Distribution centres.
  const dcs: DistributionCentre[] = DC_SPECS.slice(0, tier.dcs).map((s, i) => ({ id: i + 1, code: `DC${String(i + 1).padStart(2, '0')}`, name: `${cityOf(s.city).name} distribution centre`, city: cityOf(s.city), opened: D(s.opened), closed: s.closed ? D(s.closed) : null, serves: s.serves.filter((c) => countries.includes(c)) }));
  const hubs = CITIES.filter((c) => inScope(c) && c.hub && !dcs.some((d) => d.city.id === c.id));
  for (let i = dcs.length; i < tier.dcs; i++) {
    const r = Rng.of(seed, 'dc', i);
    const city = hubs.length ? hubs.splice(r.int(hubs.length), 1)[0]! : r.pick(CITIES.filter(inScope));
    dcs.push({ id: i + 1, code: `DC${String(i + 1).padStart(2, '0')}`, name: `${city.name} distribution centre`, city, opened: r.between(dayOf(2014, 1, 6), dayOf(2023, 1, 2)), closed: null, serves: [city.country] });
  }
  // Every country is served by some open centre: the first centre serving it, else the nearest.
  for (const code of countries) {
    if (!dcs.some((d) => d.serves.includes(code))) {
      const any = CITIES.find((c) => c.country === code)!;
      const nearest = [...dcs].sort((a, b) => haversineKm(a.city.lat, a.city.lng, any.lat, any.lng) - haversineKm(b.city.lat, b.city.lng, any.lat, any.lng))[0]!;
      nearest.serves.push(code);
    }
  }

  // Cafés: the anchors, then the rest by population, with openings spread over the company's growth and a few closures.
  const cafes: Cafe[] = [];
  for (const spec of CAFE_SPECS.slice(0, tier.cafes)) {
    const city = cityOf(spec.city);
    if (!inScope(city)) continue;
    const r = Rng.of(seed, 'cafe', spec.key);
    const [lat, lng] = nearCity(r, city, 3);
    const [s0, s1] = FORMAT_SEATS[spec.format];
    cafes.push({ id: cafes.length + 1, code: `C${String(cafes.length + 1).padStart(4, '0')}`, name: spec.name, city, format: spec.format, opened: D(spec.opened), closed: spec.closed ? D(spec.closed) : null, size: spec.size, lat, lng, seats: r.between(s0, s1), rampDays: 150, heir: null, anchor: spec.key });
  }
  const pool = CITIES.filter(inScope);
  const popCum: number[] = [];
  let acc = 0;
  for (const c of pool) popCum.push((acc += Math.sqrt(c.pop)));
  const growthFrom = dayOf(2010, 1, 4);
  const growthTo = dayOf(2025, 9, 1);
  for (let i = cafes.length; i < tier.cafes; i++) {
    const r = Rng.of(seed, 'cafe', i);
    const city = pool[r.weighted(popCum)]!;
    const format: Format = r.chance(0.05) ? 'flagship' : r.chance(0.72) ? 'cafe' : r.chance(0.75) ? 'kiosk' : 'shop';
    // Openings follow the company's growth: more in later years.
    const opened = Math.round(growthFrom + (growthTo - growthFrom) * Math.sqrt(r.next()));
    const closed = r.chance(0.1) ? opened + r.between(400, 3000) : null;
    const [lat, lng] = nearCity(r, city, 12);
    const [s0, s1] = FORMAT_SEATS[format];
    const district = r.pick(['Central', 'Old Town', 'Riverside', 'Station', 'Market', 'University', 'Harbour', 'Park', 'North', 'South', 'East', 'West', 'Midtown', 'Arts District']);
    cafes.push({ id: i + 1, code: `C${String(i + 1).padStart(4, '0')}`, name: `Smalt ${city.name} ${district}`, city, format, opened, closed: closed !== null && closed < growthTo ? closed : null, size: FORMAT_SIZE[format] * r.lognormal(0, 0.25), lat, lng, seats: r.between(s0, s1), rampDays: r.between(90, 240), heir: null, anchor: null });
  }
  // A closed café's regulars go to the nearest café in the same country that is open after it closes.
  for (const c of cafes) {
    if (c.closed === null) continue;
    const open = cafes.filter((o) => o.id !== c.id && o.city.country === c.city.country && o.opened <= c.closed! && (o.closed === null || o.closed > c.closed! + 90));
    open.sort((a, b) => haversineKm(c.lat, c.lng, a.lat, a.lng) - haversineKm(c.lat, c.lng, b.lat, b.lng));
    c.heir = open[0]?.id ?? null;
  }

  // Suppliers: exporters at each coffee and tea origin, botanicals, then material, component and packaging makers, then
  // a dairy and a bakery in every café city.
  const suppliers: Supplier[] = [];
  const addSupplier = (s: Omit<Supplier, 'id' | 'code'>) => suppliers.push({ ...s, id: suppliers.length + 1, code: `S${String(suppliers.length + 1).padStart(4, '0')}` });
  for (const o of COFFEE_ORIGINS) {
    for (let k = 0; k < tier.exporters; k++) {
      const r = Rng.of(seed, 'exporter', o.id, k);
      addSupplier({ kind: 'coffee', name: `${o.region} ${r.pick(['Coffee Exporters', 'Growers Cooperative', 'Specialty Coffee', 'Coffee Mill', 'Farmers Union'])}`, place: o, supplies: [o.id], onboarded: r.between(dayOf(2008, 6, 2), dayOf(2016, 1, 4)) + k * 400, offboarded: null, leadDays: r.between(45, 90), leadSpread: r.range(5, 20), reliability: r.range(0.8, 0.97) });
    }
  }
  for (const o of TEA_ORIGINS) {
    for (let k = 0; k < Math.max(1, tier.exporters - 1); k++) {
      const r = Rng.of(seed, 'tea-exporter', o.id, k);
      addSupplier({ kind: o.type === 'herbal' ? 'botanical' : 'tea', name: `${o.region} ${r.pick(['Tea Estates', 'Tea Company', 'Garden Exports', 'Leaf Traders'])}`, place: o, supplies: [o.id], onboarded: r.between(dayOf(2008, 6, 2), dayOf(2016, 1, 4)), offboarded: null, leadDays: r.between(30, 70), leadSpread: r.range(4, 14), reliability: r.range(0.82, 0.97) });
    }
  }
  for (const b of BOTANICALS) {
    const r = Rng.of(seed, 'botanical', b.id);
    addSupplier({ kind: 'botanical', name: `${b.city} ${r.pick(['Spice Traders', 'Botanicals', 'Naturals', 'Aromatics'])}`, place: b, supplies: [b.id], onboarded: r.between(dayOf(2009, 1, 5), dayOf(2016, 1, 4)), offboarded: null, leadDays: r.between(25, 60), leadSpread: r.range(3, 12), reliability: r.range(0.85, 0.98) });
  }
  // Makers of materials, components and packaging: each supply from each of its places, then contract makers of
  // finished equipment, until the tier's count.
  const makers: { place: Place & { id: string }; trade: string; kind: SupplierKind; supplies: string[] }[] = [];
  for (const s of SUPPLIES) {
    for (const from of s.from) {
      if (from === 'local') continue;
      const place = SOURCING.find((x) => x.id === from)!;
      const kind: SupplierKind = s.kind === 'material' ? 'material' : s.kind === 'component' ? 'component' : 'packaging';
      const existing = makers.find((m) => m.place.id === place.id && m.kind === kind);
      if (existing) existing.supplies.push(s.id);
      else makers.push({ place, trade: kind === 'material' ? (s.id.includes('GLASS') || s.id.includes('BORO') ? 'glass' : s.id.includes('COBALT') ? 'minerals' : s.id.includes('CLAY') || s.id.includes('GLAZE') ? 'ceramics' : 'metal') : kind === 'component' ? 'electronics' : 'packaging', kind, supplies: [s.id] });
    }
  }
  for (const place of ['CN-SHENZH', 'CN-DONGGU', 'CN-NINGBO', 'VN-HOCHIM', 'TH-BANGKO', 'US-CLEVEL']) {
    makers.push({ place: SOURCING.find((x) => x.id === place)!, trade: 'finished', kind: 'contract', supplies: ['finished goods'] });
  }
  for (let k = 0; k < Math.max(tier.suppliers, makers.length); k++) {
    const m = makers[k % makers.length]!;
    const r = Rng.of(seed, 'maker', k);
    addSupplier({ kind: m.kind, name: supplierName(r, m.trade, m.place.country, m.place.city), place: m.place, supplies: m.supplies, onboarded: r.between(dayOf(2009, 1, 5), dayOf(2020, 1, 6)) + (k >= makers.length ? r.between(0, 1500) : 0), offboarded: k >= makers.length && r.chance(0.15) ? dayOf(2021, 1, 4) + r.between(0, 1500) : null, leadDays: m.kind === 'contract' ? r.between(40, 75) : r.between(12, 50), leadSpread: r.range(2, 10), reliability: r.range(0.78, 0.98) });
  }
  const cafeCities = [...new Map(cafes.map((c) => [c.city.id, c.city])).values()];
  for (const city of cafeCities) {
    for (const kind of ['dairy', 'bakery'] as const) {
      const r = Rng.of(seed, kind, city.id);
      const word = kind === 'dairy' ? r.pick(['Dairy', 'Creamery', 'Milk Co.']) : r.pick(['Bakery', 'Bakehouse', 'Boulangerie', 'Patisserie']);
      addSupplier({ kind, name: `${city.name} ${word}`, place: { city: city.name, country: city.country, countryName: COUNTRY_BY_CODE[city.country]!.name, lat: city.lat, lng: city.lng }, supplies: kind === 'dairy' ? ['CS-MILK', 'CS-OATMILK'] : ['CS-PASTRY', 'CS-SANDWICH'], onboarded: dayOf(2009, 1, 5), offboarded: null, leadDays: 1, leadSpread: 0.2, reliability: r.range(0.93, 0.995) });
    }
  }

  // Lanes: suppliers to plants that use what they supply, plants to centres, centres to cafés and to countries.
  const lanes: Lane[] = [];
  const addLane = (l: Omit<Lane, 'id'>) => lanes.push({ ...l, id: lanes.length + 1 });
  const usesOf = (p: Plant): Set<string> => {
    const caps = new Set(p.capabilities.map((c) => c.capability));
    const uses = new Set<string>();
    if (caps.has('roasting') || caps.has('freeze_drying') || caps.has('cold_brew')) for (const o of COFFEE_ORIGINS) uses.add(o.id);
    if (caps.has('tea_blending') || caps.has('matcha_milling')) {
      for (const o of TEA_ORIGINS) uses.add(o.id);
      for (const b of BOTANICALS) uses.add(b.id);
    }
    for (const s of SUPPLIES) uses.add(s.id);
    return uses;
  };
  const modeOf = (km: number, sameCountry: boolean, overseas: boolean): Mode => (overseas ? 'sea' : sameCountry && km < 800 ? 'truck' : km < 2500 ? 'truck' : 'rail');
  for (const p of plants) {
    const uses = usesOf(p);
    for (const s of suppliers) {
      if (s.kind === 'dairy' || s.kind === 'bakery' || s.kind === 'contract') continue;
      if (!s.supplies.some((x) => uses.has(x))) continue;
      const km = Math.round(haversineKm(s.place.lat, s.place.lng, p.city.lat, p.city.lng));
      const overseas = km > 3000;
      const mode = modeOf(km, s.place.country === p.city.country, overseas);
      const r = Rng.of(seed, 'lane', 'sp', s.id, p.id);
      addLane({ fromKind: 'supplier', from: s.id, toKind: 'plant', to: p.id, mode, km, days: Math.max(1, Math.round(mode === 'sea' ? 12 + km / 450 : km / 600 + 1)), costPerKg: Math.round((mode === 'sea' ? 4 + km / 900 : 6 + km / 120) * r.range(0.9, 1.1)), capacityKg: null, from_: Math.max(s.onboarded, p.opened), to_: s.offboarded !== null && p.closed !== null ? Math.min(s.offboarded, p.closed) : (s.offboarded ?? p.closed) });
    }
    for (const d of dcs) {
      const km = Math.round(haversineKm(p.city.lat, p.city.lng, d.city.lat, d.city.lng));
      const mode = modeOf(km, p.city.country === d.city.country, km > 3500);
      addLane({ fromKind: 'plant', from: p.id, toKind: 'dc', to: d.id, mode, km, days: Math.max(1, Math.round(mode === 'sea' ? 10 + km / 450 : km / 650 + 1)), costPerKg: Math.round(mode === 'sea' ? 6 + km / 1000 : 8 + km / 140), capacityKg: null, from_: Math.max(p.opened, d.opened), to_: p.closed ?? d.closed });
    }
  }
  for (const d of dcs) {
    for (const c of cafes) {
      if (!d.serves.includes(c.city.country)) continue;
      const km = Math.round(haversineKm(d.city.lat, d.city.lng, c.lat, c.lng));
      addLane({ fromKind: 'dc', from: d.id, toKind: 'cafe', to: c.id, mode: km > 3500 ? 'air' : 'truck', km, days: Math.max(1, Math.round(km / 700 + 1)), costPerKg: Math.round(10 + km / 150), capacityKg: null, from_: Math.max(d.opened, c.opened), to_: c.closed ?? d.closed });
    }
    for (const code of d.serves) {
      const city = CITIES.filter((c) => c.country === code).sort((a, b) => b.pop - a.pop)[0]!;
      const km = Math.round(haversineKm(d.city.lat, d.city.lng, city.lat, city.lng));
      addLane({ fromKind: 'dc', from: d.id, toKind: 'country', to: code, mode: 'parcel', km, days: Math.max(1, Math.round(km / 900 + 1)), costPerKg: Math.round(60 + km / 60), capacityKg: null, from_: d.opened, to_: d.closed });
    }
  }
  return { plants, dcs, cafes, suppliers, lanes, countries };
}

/** The share of a capability a plant has on a day (0 if none, or it is closed). */
export function shareOn(p: Plant, c: Capability, day: Day): number {
  if (day < p.opened || (p.closed !== null && day > p.closed)) return 0;
  let s = 0;
  for (const span of p.capabilities) if (span.capability === c && day >= span.from && (span.to === null || day <= span.to)) s = span.share;
  return s;
}

/** Whether a café is open for business on a day (opened, not closed). */
export function cafeOpen(c: Cafe, day: Day): boolean {
  return day >= c.opened && (c.closed === null || day <= c.closed);
}

/** The sales region of a café. */
export function cafeRegion(c: Cafe): string {
  return regionOf(c.city);
}

export { CAPABILITIES };
