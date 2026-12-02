/**
 * People: customers, wholesale accounts and employees.
 *
 * Customers are computed from their id rather than stored: a customer's home (a café, or a country's online shop), the
 * day they joined, the day they left, how often they buy and what kind of buyer they are all follow from the seed and
 * the id, so even the extra-large tier's fifteen million customers cost nothing until a day draws one. Their behaviour
 * cluster is hidden truth: the clustering view asks a model to find it.
 */
import { dayOf, parseDay, type Day } from './calendar.ts';
import { pow, pow10 } from './dmath.ts';
import { cityId, CITIES, COUNTRY_BY_CODE, type City } from './geo.ts';
import { accountName, asciiOf, emailOf, EMAIL_DOMAINS, personName, type PersonName } from './names.ts';
import type { Cafe, Network } from './network.ts';
import { nearCity } from './network.ts';
import { keyOf, mix32, Rng } from './rng.ts';
import type { Tier } from './tiers.ts';

/** How a customer buys: the hidden truth behind their purchases. */
export const CLUSTERS = ['daily regular', 'weekend treat', 'home brewer', 'tea lover', 'gear enthusiast', 'gifter'] as const;
export type Cluster = (typeof CLUSTERS)[number];

/** smaltbi's sample segments, at its 6 : 3 : 1. */
export const SEGMENTS = ['Consumer', 'Small Business', 'Corporate'] as const;
export type Segment = (typeof SEGMENTS)[number];

/** Each cluster's channel mix (café, online), visits a week at a café, orders a year online, mean years before leaving,
 * and how much more it buys of each department than an average customer. */
export const CLUSTER_TRAITS: Record<Cluster, { cafe: number; online: number; visits: number; orders: number; years: number; affinity: Record<string, number> }> = {
  'daily regular': { cafe: 1, online: 0.15, visits: 3.5, orders: 2, years: 5, affinity: { CF: 1.2, TE: 0.6, EQ: 0.6, DW: 0.9, CM: 1.4, GS: 0.6 } },
  'weekend treat': { cafe: 1, online: 0.25, visits: 0.9, orders: 2, years: 2.5, affinity: { CF: 0.7, TE: 0.9, EQ: 0.5, DW: 1, CM: 1.2, GS: 1 } },
  'home brewer': { cafe: 0.35, online: 1, visits: 0.4, orders: 9, years: 4, affinity: { CF: 2.2, TE: 0.5, EQ: 1.4, DW: 1, CM: 0.6, GS: 1.2 } },
  'tea lover': { cafe: 0.6, online: 0.8, visits: 1, orders: 6, years: 4.5, affinity: { CF: 0.3, TE: 3, EQ: 0.8, DW: 1.2, CM: 0.9, GS: 0.9 } },
  'gear enthusiast': { cafe: 0.4, online: 1, visits: 0.5, orders: 5, years: 3, affinity: { CF: 1.2, TE: 0.4, EQ: 4, DW: 1.6, CM: 0.6, GS: 0.8 } },
  gifter: { cafe: 0.5, online: 0.9, visits: 0.4, orders: 3, years: 2, affinity: { CF: 0.9, TE: 1, EQ: 1.2, DW: 1.5, CM: 0.7, GS: 3 } },
};

export interface Home {
  /** A café id, or null for a country's online shop. */
  cafe: number | null;
  country: string;
  city: City;
  first: number;
  count: number;
  /** The first day a customer of this home could have joined. */
  opened: Day;
}

/** What a customer does when their café closes. */
export type Fate = 'follows' | 'online' | 'leaves';

/** What drawing a customer needs, computed fast. */
export interface CustomerCore {
  id: number;
  home: Home;
  joined: Day;
  /** The day they stop buying, or null if they don't within the universe. */
  left: Day | null;
  cluster: Cluster;
  segment: Segment;
  /** Café visits a week, and online orders a year, at their peak. */
  visits: number;
  orders: number;
  /** A member of the loyalty programme (café tickets carry their id). */
  member: boolean;
  fate: Fate;
  referredBy: number | null;
}

export interface Customer extends CustomerCore {
  name: PersonName;
  email: string;
  phone: string;
  birthYear: number;
  city: City;
  postal: string;
  street: string;
  lat: number;
  lng: number;
  /** A time-ordered UUID (version 7) from the day they joined, deterministic. */
  uuid: string;
  marketing: boolean;
  language: string;
}

const CULTURE_LANGUAGE: Record<string, string> = { en: 'en', es: 'es', fr: 'fr', de: 'de', nl: 'nl', it: 'it', sv: 'sv', pl: 'pl', ja: 'ja' };

/** The loyalty programme's change of points (2024-11-01) drives away weekend-treat customers over the winter. */
export const LOYALTY_CHANGE = parseDay('2024-11-01');
/** The referral programme opens (2025-03-01): from then on some new customers name the customer who brought them. */
export const REFERRALS_FROM = parseDay('2025-03-01');

export interface People {
  homes: Home[];
  total: number;
  /** A customer's core, computed (and cached in typed arrays per home on first use). */
  core(id: number): CustomerCore;
  /** A customer in full, for the customers table. */
  customer(id: number): Customer;
  accounts: Account[];
  employees: Employee[];
  roles: EmployeeRole[];
}

export interface Account {
  id: number;
  code: string;
  name: string;
  kind: 'office' | 'hotel' | 'restaurant' | 'independent café' | 'grocer' | 'university' | 'lounge';
  segment: Segment;
  country: string;
  city: City;
  opened: Day;
  closed: Day | null;
  /** Orders a week. */
  rate: number;
  /** How big its orders are, relative. */
  scale: number;
  /** Its discount off list, a share. */
  discount: number;
  terms: 'net 15' | 'net 30' | 'net 60';
  /** The account manager (an employee id). */
  manager: number | null;
  creditLimit: number;
}

export interface Employee {
  id: number;
  code: string;
  name: PersonName;
  email: string;
  hired: Day;
  left: Day | null;
  country: string;
  birthYear: number;
}

/** One stretch of an employee's career: a title, where, and whom they report to, from a day to a day. */
export interface EmployeeRole {
  employee: number;
  title: string;
  department: string;
  /** 'hq', or a café, plant or distribution centre by kind and id. */
  site: string;
  manager: number | null;
  from: Day;
  to: Day | null;
  /** Yearly salary in minor units of the site's currency. */
  salary: number;
  currency: string;
}

/** A fictional phone number in a range reserved for fiction or examples where one exists. */
function phoneOf(r: Rng, country: string): string {
  const n = (k: number) => String(r.int(pow10(k))).padStart(k, '0');
  switch (country) {
    case 'US':
    case 'CA':
      return `+1 ${r.pick(['212', '312', '416', '604', '415', '206'])} 555 01${n(2)}`;
    case 'GB':
      return `+44 7700 900${n(3)}`;
    case 'AU':
      return `+61 491 570 ${String(r.between(6, 159)).padStart(3, '0')}`;
    default:
      return `+${({ DE: '49', FR: '33', JP: '81', MX: '52', CH: '41', NL: '31', SE: '46', IE: '353', ES: '34', IT: '39', PL: '48', NZ: '64' } as Record<string, string>)[country] ?? '0'} 00 ${n(4)} ${n(4)}`;
  }
}

function postalOf(r: Rng, country: string): string {
  const d = (k: number) => String(r.int(pow10(k))).padStart(k, '0');
  switch (country) {
    case 'US':
    case 'DE':
    case 'FR':
    case 'ES':
    case 'IT':
    case 'MX':
      return d(5);
    case 'CA':
      return `${r.pick(['M', 'H', 'V', 'T', 'K'])}${r.int(10)}${r.pick(['A', 'B', 'C', 'E', 'G', 'H', 'J', 'K', 'L', 'M'])} ${r.int(10)}${r.pick(['N', 'P', 'R', 'S', 'T', 'V', 'W', 'X'])}${r.int(10)}`;
    case 'GB':
      return `${r.pick(['E1', 'N7', 'SW4', 'M1', 'B15', 'LS6', 'G12', 'EH3'])} ${r.int(10)}${r.pick(['AB', 'DX', 'JR', 'NP', 'QT', 'WZ'])}`;
    case 'JP':
      return `${d(3)}-${d(4)}`;
    case 'NL':
      return `${r.between(1000, 9999)} ${r.pick(['AB', 'CD', 'GH', 'KL', 'MN', 'PR'])}`;
    case 'SE':
      return `${d(3)} ${d(2)}`;
    case 'PL':
      return `${d(2)}-${d(3)}`;
    case 'IE':
      return `${r.pick(['D02', 'D04', 'D08', 'T12'])} ${r.pick(['X', 'Y', 'K', 'F'])}${d(3)}`;
    default:
      return d(4);
  }
}

const STREETS: Record<string, string[]> = {
  en: ['Maple Street', 'Oak Avenue', 'Station Road', 'High Street', 'Church Lane', 'Park Road', 'Mill Lane', 'King Street', 'Victoria Road', 'Elm Close'],
  es: ['Calle Mayor', 'Avenida Juárez', 'Calle del Sol', 'Paseo de la Reforma', 'Calle Hidalgo', 'Calle Real'],
  fr: ['rue des Lilas', 'avenue Victor Hugo', 'rue de la Gare', 'boulevard Voltaire', 'rue du Moulin', 'place de l’Église'],
  de: ['Hauptstraße', 'Bahnhofstraße', 'Gartenweg', 'Lindenallee', 'Schulstraße', 'Mühlweg'],
  nl: ['Dorpsstraat', 'Kerkstraat', 'Molenweg', 'Stationsweg', 'Prinsengracht', 'Beukenlaan'],
  it: ['Via Roma', 'Via Garibaldi', 'Corso Italia', 'Via Dante', 'Via Mazzini', 'Piazza del Duomo'],
  sv: ['Storgatan', 'Kyrkogatan', 'Skolgatan', 'Drottninggatan', 'Ringvägen', 'Björkvägen'],
  pl: ['ul. Długa', 'ul. Kwiatowa', 'ul. Polna', 'ul. Lipowa', 'ul. Słoneczna', 'ul. Ogrodowa'],
  ja: ['1-chōme', '2-chōme', '3-chōme', '4-chōme', '5-chōme'],
};

function streetOf(r: Rng, culture: string): string {
  const street = r.pick(STREETS[culture] ?? STREETS.en!);
  const n = r.between(1, 240);
  if (culture === 'ja') return `${street} ${r.between(1, 30)}-${r.between(1, 20)}`;
  return culture === 'en' || culture === 'fr' ? `${n} ${street}` : `${street} ${n}`;
}

/** A version 7 UUID from an instant (seconds) and a key: time-ordered, deterministic. */
export function uuid7(seconds: number, key: number): string {
  const ms = seconds * 1000 + (mix32(key) % 1000);
  const hex = (v: number, w: number) => (v >>> 0).toString(16).padStart(w, '0');
  const hi = Math.floor(ms / 65536);
  const lo = ms % 65536;
  const r1 = mix32(key ^ 0x1234567);
  const r2 = mix32(key ^ 0x7654321);
  const r3 = mix32(key ^ 0x0abcdef);
  return `${hex(hi, 8)}-${hex(lo, 4)}-7${hex(r1 & 0xfff, 3)}-${hex(0x8000 | (r2 & 0x3fff), 4)}-${hex(r3, 8)}${hex(mix32(r3) & 0xffff, 4)}`;
}

/** The people of a tier's world. */
export function makePeople(seed: number, tier: Tier, net: Network): People {
  const winTo = parseDay(tier.to);
  // Homes: every café, then every country's online shop, each with a share of the tier's customers.
  const homes: Home[] = [];
  const weights: number[] = [];
  for (const c of net.cafes) {
    const years = Math.max(0.3, ((c.closed ?? winTo) - Math.max(c.opened, dayOf(2009, 1, 5))) / 365);
    homes.push({ cafe: c.id, country: c.city.country, city: c.city, first: 0, count: 0, opened: c.opened });
    weights.push(c.size * Math.sqrt(years));
  }
  const cafeWeight = weights.reduce((s, w) => s + w, 0);
  for (const code of net.countries) {
    const city = CITIES.filter((c) => c.country === code).sort((a, b) => b.pop - a.pop)[0]!;
    homes.push({ cafe: null, country: code, city, first: 0, count: 0, opened: dayOf(2011, 5, 2) });
    weights.push((cafeWeight * 0.45 * Math.sqrt(city.pop / 1000)) / Math.max(1, net.countries.length));
  }
  const totalW = weights.reduce((s, w) => s + w, 0);
  let next = 1;
  homes.forEach((h, i) => {
    h.first = next;
    h.count = Math.max(4, Math.round((tier.customers * weights[i]!) / totalW));
    next += h.count;
  });
  const total = next - 1;

  const homeOf = (id: number): Home => {
    let lo = 0;
    let hi = homes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (homes[mid]!.first <= id) lo = mid;
      else hi = mid - 1;
    }
    return homes[lo]!;
  };
  const cafeById = new Map(net.cafes.map((c) => [c.id, c] as const));

  const coreOf = (id: number): CustomerCore => {
    const home = homeOf(id);
    const r = Rng.of(seed, 'customer', id);
    const cafe = home.cafe !== null ? cafeById.get(home.cafe)! : null;
    const cluster = home.cafe === null ? CLUSTERS[2 + r.int(4)]! : CLUSTERS[r.choose([3, 2, 1.2, 1, 0.6, 0.8])]!;
    const traits = CLUSTER_TRAITS[cluster];
    const opened = Math.max(home.opened, dayOf(2009, 3, 2));
    const end = Math.min(cafe?.closed ?? winTo, winTo);
    // More customers joined recently than long ago: the base grows.
    const joined = Math.round(opened + Math.max(0, end - opened) * pow(r.next(), 0.75));
    let left: Day | null = Math.round(joined + r.exponential(traits.years * 365));
    if (cluster === 'weekend treat' && left > LOYALTY_CHANGE && joined < LOYALTY_CHANGE && r.chance(0.35)) left = LOYALTY_CHANGE + r.between(5, 110);
    if (left > parseDay('2025-12-31')) left = null;
    const segment = SEGMENTS[r.choose([6, 3, 1])]!;
    const fate: Fate = r.chance(0.6) ? 'follows' : r.chance(0.5) ? 'online' : 'leaves';
    if (cafe?.closed && (left === null || left > cafe.closed) && fate === 'leaves') left = cafe.closed + r.between(0, 30);
    const referredBy = joined >= REFERRALS_FROM && r.chance(0.3) ? home.first + r.int(Math.max(1, id - home.first)) : null;
    return {
      id,
      home,
      joined,
      left,
      cluster,
      segment,
      visits: traits.visits * traits.cafe * r.lognormal(0, 0.45),
      orders: traits.orders * traits.online * r.lognormal(0, 0.5),
      member: home.cafe === null || r.chance(0.7),
      fate,
      referredBy: referredBy !== null && referredBy < id ? referredBy : null,
    };
  };

  // The cores are cached by home on first use: drawing a customer is a rejection loop over a home's range.
  const cache = new Map<number, CustomerCore>();
  const core = (id: number): CustomerCore => {
    let c = cache.get(id);
    if (!c) {
      c = coreOf(id);
      if (cache.size < 2_000_000) cache.set(id, c);
    }
    return c;
  };

  const customer = (id: number): Customer => {
    const c = core(id);
    const r = Rng.of(seed, 'customer-profile', id);
    const culture = COUNTRY_BY_CODE[c.home.country]!.culture;
    const name = personName(r, culture);
    // Online customers live anywhere in their country, by population; café customers near their café.
    const city = c.home.cafe !== null ? c.home.city : (() => {
      const cs = CITIES.filter((x) => x.country === c.home.country);
      return cs[r.choose(cs.map((x) => Math.sqrt(x.pop)))]!;
    })();
    const [lat, lng] = nearCity(r, city, c.home.cafe !== null ? 8 : 15);
    return {
      ...c,
      name,
      email: emailOf(r, name, r.pick(EMAIL_DOMAINS)),
      phone: phoneOf(r, c.home.country),
      birthYear: 1945 + Math.min(60, Math.floor(r.gamma(4) * 7)),
      city,
      postal: postalOf(r, c.home.country),
      street: streetOf(r, culture),
      lat,
      lng,
      uuid: uuid7(c.joined * 86400 + r.int(86400), keyOf(seed, 'uuid', id)),
      marketing: r.chance(0.55),
      language: CULTURE_LANGUAGE[culture] ?? 'en',
    };
  };

  // Wholesale accounts.
  const accounts: Account[] = [];
  const kinds: Account['kind'][] = ['office', 'hotel', 'restaurant', 'independent café', 'grocer', 'university', 'lounge'];
  const countryW = net.countries.map((code) => Math.sqrt(CITIES.filter((c) => c.country === code).reduce((s, c) => s + c.pop, 0)));
  for (let i = 0; i < tier.accounts; i++) {
    const r = Rng.of(seed, 'account', i);
    const country = net.countries[r.choose(countryW)]!;
    const cities = CITIES.filter((c) => c.country === country);
    const city = cities[r.choose(cities.map((c) => Math.sqrt(c.pop)))]!;
    const kind = kinds[r.choose([3, 1.5, 2, 1.5, 0.6, 0.8, 0.4])]!;
    const culture = COUNTRY_BY_CODE[country]!.culture;
    const opened = r.between(dayOf(2012, 1, 2), winTo - 60);
    const closed = r.chance(0.3) ? opened + r.between(200, 3000) : null;
    const scale = kind === 'grocer' ? r.lognormal(1.6, 0.5) : kind === 'hotel' || kind === 'university' ? r.lognormal(0.8, 0.4) : r.lognormal(0, 0.5);
    accounts.push({
      id: i + 1,
      code: `A${String(i + 1).padStart(5, '0')}`,
      name: accountName(r, country, () => personName(r, culture).family.split(' ')[0]!),
      kind,
      segment: kind === 'grocer' || kind === 'university' || kind === 'hotel' ? 'Corporate' : 'Small Business',
      country,
      city,
      opened,
      closed: closed !== null && closed <= winTo ? closed : null,
      rate: kind === 'grocer' ? r.range(0.5, 1) : r.range(0.25, 1.5),
      scale,
      discount: Math.round(r.range(0.08, kind === 'grocer' ? 0.32 : 0.22) * 100) / 100,
      terms: kind === 'grocer' ? 'net 60' : r.chance(0.5) ? 'net 30' : 'net 15',
      manager: null,
      creditLimit: Math.round(scale * r.range(5, 20)) * 100000,
    });
  }
  // Largest first, so the biggest accounts are the ones with private labels.
  accounts.sort((a, b) => b.scale - a.scale || a.id - b.id);
  accounts.forEach((a, i) => {
    a.id = i + 1;
    a.code = `A${String(i + 1).padStart(5, '0')}`;
  });

  const { employees, roles } = makeEmployees(seed, tier, net, accounts);
  return { homes, total, core, customer, accounts, employees, roles };
}

const SALARY: Record<string, number> = { CEO: 380000, 'Chief Operating Officer': 290000, 'Chief Financial Officer': 280000, 'Chief Marketing Officer': 240000, 'Chief Technology Officer': 270000, 'Chief People Officer': 220000, VP: 190000, 'Regional Director': 140000, 'Café Manager': 62000, 'Shift Supervisor': 42000, Barista: 33000, 'Plant Manager': 120000, 'Shift Lead': 58000, Operator: 44000, 'DC Manager': 98000, 'Warehouse Associate': 38000, 'Account Manager': 76000, Buyer: 82000, Analyst: 78000 };
const COUNTRY_PAY: Record<string, number> = { US: 1, CA: 0.85, GB: 0.8, DE: 0.85, FR: 0.8, JP: 0.75, AU: 0.9, MX: 0.3, CH: 1.35, NL: 0.85, SE: 0.8, IE: 0.85, ES: 0.6, IT: 0.65, PL: 0.4, NZ: 0.8 };
const CURRENCY: Record<string, string> = { US: 'USD', CA: 'CAD', GB: 'GBP', DE: 'EUR', FR: 'EUR', JP: 'JPY', AU: 'AUD', MX: 'MXN', CH: 'CHF', NL: 'EUR', SE: 'SEK', IE: 'EUR', ES: 'EUR', IT: 'EUR', PL: 'PLN', NZ: 'NZD' };
const PER_USD: Record<string, number> = { USD: 1, CAD: 1.32, GBP: 0.8, EUR: 0.93, JPY: 128, AUD: 1.44, MXN: 19.2, CHF: 0.95, SEK: 10.4, PLN: 4.3, NZD: 1.58 };

/** The employees and their roles: executives and staff at the head office, a manager and staff at every café, plant and
 * centre, each position held by a sequence of people over the years. */
function makeEmployees(seed: number, tier: Tier, net: Network, accounts: Account[]): { employees: Employee[]; roles: EmployeeRole[] } {
  const employees: Employee[] = [];
  const roles: EmployeeRole[] = [];
  const winTo = parseDay(tier.to);
  const hq = CITIES.find((c) => c.id === cityId('US', 'Portland'))!;
  const hire = (r: Rng, country: string, hired: Day, left: Day | null): Employee => {
    const culture = COUNTRY_BY_CODE[country]?.culture ?? 'en';
    const name = personName(r, culture);
    const id = employees.length + 1;
    const e: Employee = { id, code: `E${String(id).padStart(6, '0')}`, name, email: `${asciiOf(name.latin).toLowerCase().replace(/[^a-z]+/g, '.')}.${id}@smalt-coffee.example`, hired, left, country, birthYear: 1950 + r.between(0, 52) };
    employees.push(e);
    return e;
  };
  const pay = (title: string, country: string, r: Rng) => {
    const base = SALARY[title] ?? SALARY[title.startsWith('VP') ? 'VP' : 'Analyst']!;
    const cur = CURRENCY[country] ?? 'USD';
    const usd = base * (COUNTRY_PAY[country] ?? 1) * r.range(0.9, 1.12);
    return { salary: Math.round(usd * PER_USD[cur]! * (cur === 'JPY' ? 1 : 100)), currency: cur };
  };
  /** Who reports to whom: the manager on a day, and the days that can change. */
  interface Line {
    at(day: Day): number | null;
    days(): Day[];
  }
  /**
   * A position over time: a sequence of holders from `from` to `to`, each staying about `tenure` years, the next starting
   * the day after the last leaves (no vacancies, so a reporting line never breaks). A holder's role is split wherever
   * their manager changes, so every role names the person who held the manager's post through all of it.
   */
  const position = (key: string, title: string, department: string, site: string, country: string, from: Day, to: Day | null, tenure: number, line: Line): number[] => {
    const holders: number[] = [];
    let start = from;
    let k = 0;
    const end = to ?? winTo;
    const changes = [...new Set(line.days())].sort((a, b) => a - b);
    while (start <= end) {
      const r = Rng.of(seed, 'position', key, k++);
      const stay = Math.max(60, Math.round(r.exponential(tenure * 365)));
      const leave = start + stay;
      const e = hire(r, country, start, leave <= end ? leave : to !== null && to <= winTo ? to : null);
      holders.push(e.id);
      const { salary, currency } = pay(title, country, r);
      const last = e.left ?? end;
      let segStart = start;
      let boss = line.at(start);
      for (const d of changes) {
        if (d <= start || d > last) continue;
        const next = line.at(d);
        if (next === boss) continue;
        roles.push({ employee: e.id, title, department, site, manager: boss, from: segStart, to: d - 1, salary, currency });
        segStart = d;
        boss = next;
      }
      roles.push({ employee: e.id, title, department, site, manager: boss, from: segStart, to: e.left, salary, currency });
      if (e.left === null) break;
      start = e.left + 1;
    }
    return holders;
  };
  /** Who held a position on a day (nobody before its first holder starts or after its last leaves). */
  const holderOn = (holders: number[], day: Day): number | null => {
    for (const id of holders) {
      const e = employees[id - 1]!;
      if (e.hired <= day && (e.left === null || e.left >= day)) return id;
    }
    return null;
  };
  /** The days a position's holder can change. */
  const daysOf = (holders: number[]): Day[] => holders.flatMap((id) => {
    const e = employees[id - 1]!;
    return e.left === null ? [e.hired] : [e.hired, e.left + 1];
  });
  const under = (holders: number[]): Line => ({ at: (d) => holderOn(holders, d), days: () => daysOf(holders) });
  const nobody: Line = { at: () => null, days: () => [] };
  const founded = dayOf(2008, 9, 1);
  const ceo = position('ceo', 'CEO', 'Executive', 'hq', 'US', founded, null, 12, nobody);
  const exec = (key: string, title: string, dept: string, from: string) => position(key, title, dept, 'hq', 'US', parseDay(from), null, 6, under(ceo));
  const coo = exec('coo', 'Chief Operating Officer', 'Operations', '2010-02-01');
  const cfo = exec('cfo', 'Chief Financial Officer', 'Finance', '2011-06-01');
  const cmo = exec('cmo', 'Chief Marketing Officer', 'Marketing', '2012-03-05');
  exec('cto', 'Chief Technology Officer', 'Technology', '2014-01-06');
  exec('cpo', 'Chief People Officer', 'People', '2015-09-07');
  const vp = (key: string, title: string, dept: string, from: string) => position(key, title, dept, 'hq', 'US', parseDay(from), null, 5, under(coo));
  const vpRetail = vp('vp-retail', 'VP Retail', 'Retail', '2011-01-03');
  const vpSupply = vp('vp-supply', 'VP Supply Chain', 'Supply Chain', '2012-01-02');
  const vpCoffee = vp('vp-coffee', 'VP Coffee & Tea Sourcing', 'Sourcing', '2009-03-02');
  const vpWholesale = vp('vp-wholesale', 'VP Wholesale', 'Wholesale', '2013-04-01');
  for (let i = 0; i < Math.max(2, Math.round(tier.cafes / 20)); i++) {
    position(`analyst-${i}`, 'Analyst', i % 2 ? 'Finance' : 'Marketing', 'hq', 'US', founded + 400 + i * 97, null, 3, under(i % 2 ? cfo : cmo));
  }
  for (let i = 0; i < Math.max(2, Math.round(tier.cafes / 25)); i++) {
    position(`buyer-${i}`, 'Buyer', 'Sourcing', 'hq', 'US', founded + 200 + i * 131, null, 4, under(vpCoffee));
  }
  // Regional directors: one per region with cafés. On 2024-01-01 the regions are redrawn: Canada leaves North America
  // East for a region of its own, with its own director (the reorganisation the story records).
  const REORG = parseDay('2024-01-01');
  const directors = new Map<string, number[]>();
  const regionOfCafe = (c: Cafe, day: Day) => (c.city.country === 'CA' ? (day >= REORG ? 'CAN' : 'US') : c.city.country === 'US' ? 'US' : c.city.country);
  for (const c of net.cafes) {
    // Every region a café's manager can report to, whatever the window (a café's roles run to its closing day).
    for (const key of [regionOfCafe(c, dayOf(2020, 1, 1)), regionOfCafe(c, winTo), regionOfCafe(c, REORG)]) {
      if (!directors.has(key)) directors.set(key, position(`director-${key}`, 'Regional Director', 'Retail', 'hq', key === 'CAN' ? 'CA' : key === 'US' ? 'US' : key, key === 'CAN' ? REORG : dayOf(2011, 1, 3), null, 5, under(vpRetail)));
    }
  }
  // Café managers report to their region's director, which for Canada's cafés changes on the reorganisation day: their
  // role is split there.
  for (const c of net.cafes) {
    const site = `cafe:${c.id}`;
    const country = c.city.country;
    const managerOf: Line = {
      at: (d) => holderOn(directors.get(regionOfCafe(c, d)) ?? [], d),
      days: () => [REORG, ...[...new Set([regionOfCafe(c, dayOf(2020, 1, 1)), regionOfCafe(c, winTo), regionOfCafe(c, REORG)])].flatMap((k) => daysOf(directors.get(k) ?? []))],
    };
    const mgrs = position(`cafe-${c.id}-manager`, 'Café Manager', 'Retail', site, country, c.opened - 30, c.closed, 4, managerOf);
    // Canada's café managers report to Canada's director from the reorganisation: the line splits their role there.
    const staff = Math.max(2, tier.staffPerCafe - 1);
    for (let k = 0; k < staff; k++) {
      const title = k === 0 ? 'Shift Supervisor' : 'Barista';
      position(`cafe-${c.id}-staff-${k}`, title, 'Retail', site, country, c.opened - 14 + k * 3, c.closed, title === 'Barista' ? 1.4 : 2.5, under(mgrs));
    }
  }
  for (const p of net.plants) {
    const site = `plant:${p.id}`;
    const mgrs = position(`plant-${p.id}-manager`, 'Plant Manager', 'Supply Chain', site, p.city.country, p.opened - 60, p.closed, 6, under(vpSupply));
    const n = Math.max(3, Math.round(tier.staffPerCafe * 1.5));
    for (let k = 0; k < n; k++) position(`plant-${p.id}-op-${k}`, k < 2 ? 'Shift Lead' : 'Operator', 'Supply Chain', site, p.city.country, p.opened - 20 + k * 2, p.closed, k < 2 ? 4 : 3, under(mgrs));
  }
  for (const d of net.dcs) {
    const site = `dc:${d.id}`;
    const mgrs = position(`dc-${d.id}-manager`, 'DC Manager', 'Supply Chain', site, d.city.country, d.opened - 45, d.closed, 5, under(vpSupply));
    for (let k = 0; k < Math.max(2, Math.round(tier.staffPerCafe / 2)); k++) position(`dc-${d.id}-assoc-${k}`, 'Warehouse Associate', 'Supply Chain', site, d.city.country, d.opened - 10 + k, d.closed, 2, under(mgrs));
  }
  // Account managers: one per fifty accounts, each account looked after by one.
  const ams: number[][] = [];
  for (let i = 0; i < Math.max(1, Math.ceil(accounts.length / 50)); i++) ams.push(position(`am-${i}`, 'Account Manager', 'Wholesale', 'hq', 'US', dayOf(2013, 6, 3) + i * 41, null, 3.5, under(vpWholesale)));
  for (const a of accounts) a.manager = holderOn(ams[a.id % ams.length]!, Math.max(a.opened, dayOf(2013, 6, 3)));
  void hq;
  return { employees, roles };
}
