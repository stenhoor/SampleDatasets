/**
 * The story: the dated events every tier tells (where its window reaches them), each with what it changes and where
 * to see it; and the promotions the company runs each year.
 *
 * Events are both data (the `events` table, the answer key) and what the generator acts on: the code that plants an
 * event names it here. A test checks each event's effect is visible in the data it names.
 */
import { dayOf, holidays, nthWeekday, parseDay, ymd, type Day } from './calendar.ts';
import type { Product } from './products.ts';

export interface StoryEvent {
  id: string;
  kind: 'launch' | 'hit' | 'flop' | 'fad' | 'plant' | 'cafe' | 'supply' | 'price' | 'market' | 'weather' | 'reorg' | 'catalogue' | 'recall' | 'customers' | 'currency' | 'clock' | 'disruption';
  title: string;
  starts: string;
  ends: string | null;
  /** What changes, in a sentence. */
  effect: string;
  /** The tables a test or a reader sees it in. */
  seenIn: string[];
}

export const EVENTS: StoryEvent[] = [
  { id: 'cafe-closures-2020', kind: 'disruption', title: 'Cafés close their seating', starts: '2020-03-16', ends: '2020-08-31', effect: 'Public health orders close cafés to sit-in customers: takeaway falls to a quarter, online orders more than double, and both recover over the summer. Shaped after the period.', seenIn: ['orders'] },
  { id: 'matcha-fad', kind: 'fad', title: 'Matcha Latte Mix goes viral', starts: '2021-02-08', ends: '2021-04-30', effect: 'A video makes Matcha Latte Mix sell nine times its level for a few weeks, then it fades.', seenIn: ['order_lines', 'ts_daily'] },
  { id: 'cold-brew-plant', kind: 'plant', title: 'Los Angeles cold brew plant opens', starts: '2021-04-01', ends: null, effect: 'Cold brew is made in-house from April 2021 and Cold Brew Original launches on 6 April; it grows over two years and peaks every summer.', seenIn: ['plants', 'products', 'work_orders'] },
  { id: 'brazil-frost', kind: 'market', title: 'Frost in Brazil', starts: '2021-07-20', ends: null, effect: 'The arabica index jumps by a third in a month (shaped after the 2021 frost).', seenIn: ['market_prices', 'standard_costs'] },
  { id: 'coffee-2022', kind: 'price', title: 'Coffee prices up 8%', starts: '2022-01-10', ends: null, effect: 'List prices of coffee and gifts rise 8% everywhere.', seenIn: ['prices'] },
  { id: 'heat-wave-2022', kind: 'weather', title: 'Heat wave', starts: '2022-07-11', ends: '2022-07-24', effect: 'Up to 8 °C above normal in Europe and North America: iced drinks and cold brew surge, hot drinks dip.', seenIn: ['weather', 'order_lines'] },
  { id: 'monterrey-opens', kind: 'plant', title: 'Monterrey plant opens', starts: '2022-09-01', ends: null, effect: 'Grinders, kettles and brewers move from contract makers to the company’s own plant.', seenIn: ['plants', 'plant_capabilities', 'work_orders', 'purchase_orders'] },
  { id: 'nimbus-launch', kind: 'flop', title: 'Nimbus Pod Machine launches and flops', starts: '2022-10-17', ends: '2023-07-31', effect: 'Launched at 25% off for three weeks; leaks lead to one-star reviews and three times the usual returns; cleared and ended at the end of July 2023, its capsules eight months later.', seenIn: ['products', 'order_lines', 'returns', 'reviews', 'promotions'] },
  { id: 'mexico-dst', kind: 'clock', title: 'Mexico ends daylight saving time', starts: '2022-10-30', ends: null, effect: 'Mexico City and Monterrey stay on UTC−6 all year from 30 October 2022; Tijuana keeps the United States’ rule.', seenIn: ['orders'] },
  { id: 'kettle-launch', kind: 'launch', title: 'Cobalt Gooseneck Kettle launches', starts: '2023-03-01', ends: null, effect: 'A smart kettle from a contract maker, made in Monterrey from September 2023.', seenIn: ['products'] },
  { id: 'cobalt-outage', kind: 'supply', title: 'Cobalt oxide refinery stops', starts: '2023-04-03', ends: '2023-07-31', effect: 'The only cobalt oxide supplier stops shipping: every smalt-blue piece (glass, glaze and the kettle’s knob) runs short through the summer.', seenIn: ['purchase_orders', 'inventory_snapshots', 'order_lines'] },
  { id: 'kettle-viral', kind: 'hit', title: 'The kettle goes viral', starts: '2023-05-10', ends: '2023-08-31', effect: 'Demand for the Cobalt Gooseneck Kettle jumps sevenfold; the contract maker can’t keep up and it sells out until Monterrey’s second line opens on 1 September 2023.', seenIn: ['order_lines', 'inventory_snapshots', 'truth_demand'] },
  { id: 'canada-region', kind: 'reorg', title: 'Canada becomes a region', starts: '2024-01-01', ends: null, effect: 'Canada leaves North America East for a region of its own, with its own director: reports by region change from the first of January.', seenIn: ['regions', 'cafe_regions', 'employee_roles'] },
  { id: 'all-2024', kind: 'price', title: 'Annual price review', starts: '2024-01-15', ends: null, effect: 'List prices rise 3% everywhere.', seenIn: ['prices'] },
  { id: 'latte-mix-moves', kind: 'catalogue', title: 'Latte mixes move to Matcha', starts: '2024-03-01', ends: null, effect: 'The Latte Mixes leaf moves from Chai & Latte Mixes to Matcha: a report by category reads differently as it was and as it is.', seenIn: ['categories', 'category_history'] },
  { id: 'toronto-closes', kind: 'plant', title: 'Toronto roastery closes', starts: '2024-06-28', ends: null, effect: 'Canada’s coffee is roasted in Philadelphia and Portland from July 2024.', seenIn: ['plants', 'work_orders', 'lanes'] },
  { id: 'kettle-recall', kind: 'recall', title: 'Kettle recall', starts: '2024-09-16', ends: '2024-11-15', effect: 'Kettles from a thermostat lot made in June and July 2024 are recalled: returns with reason recall for kettles sold from June to mid-September.', seenIn: ['returns', 'events'] },
  { id: 'loyalty-change', kind: 'customers', title: 'Loyalty points devalued', starts: '2024-11-01', ends: '2025-02-28', effect: 'A third of weekend-treat members leave over the winter.', seenIn: ['customers', 'truth_customers', 'orders'] },
  { id: 'referrals', kind: 'customers', title: 'Referral programme opens', starts: '2025-03-01', ends: null, effect: 'Three in ten new customers name the customer who brought them: the referral graph grows from March 2025.', seenIn: ['customers'] },
  { id: 'coffee-2025', kind: 'price', title: 'Coffee prices up 12%', starts: '2025-03-03', ends: null, effect: 'Green coffee at record highs: coffee and gifts rise 12%.', seenIn: ['prices', 'market_prices'] },
  { id: 'grinder-2', kind: 'launch', title: 'Aurora Burr Grinder II replaces the original', starts: '2025-04-01', ends: '2025-07-31', effect: 'The second generation launches; the first is cleared and ends on 31 July 2025.', seenIn: ['products', 'order_lines'] },
  { id: 'ginza-opens', kind: 'cafe', title: 'Tokyo Ginza flagship opens', starts: '2025-05-16', ends: null, effect: 'A second Tokyo café, the largest in Japan; its traffic builds over five months.', seenIn: ['cafes', 'orders'] },
  { id: 'yen-falls', kind: 'currency', title: 'The yen falls', starts: '2025-08-04', ends: '2025-09-01', effect: 'The yen loses 12% over August; Japanese prices rise 10% on 1 September 2025.', seenIn: ['fx_rates', 'prices'] },
  { id: 'chicago-closes', kind: 'cafe', title: 'Chicago Loop café closes', starts: '2025-10-31', ends: null, effect: 'Its lease ends: six in ten regulars follow to the nearest café in the country, two in ten move online, the rest leave.', seenIn: ['cafes', 'orders'] },
];

export const EVENT_DAY: Record<string, Day> = Object.fromEntries(EVENTS.map((e) => [e.id, parseDay(e.starts)]));

/** The 2020 closures' factor on café traffic, and the boost to online orders. */
export function closures2020(day: Day): { cafe: number; online: number } {
  const start = parseDay('2020-03-16');
  if (day < start || day > parseDay('2021-06-30')) return { cafe: 1, online: 1 };
  const t = day - start;
  if (t < 77) return { cafe: 0.25, online: 2.4 };
  // Recovery: back to nine tenths by September, whole by mid-2021; online settles at 1.4× then eases.
  const rec = Math.min(1, (t - 77) / 90);
  const late = Math.min(1, Math.max(0, (t - 167) / 300));
  return { cafe: 0.25 + 0.65 * rec + 0.1 * late, online: 2.4 - 1.0 * rec - 0.3 * late };
}

export interface Promotion {
  id: number;
  code: string;
  name: string;
  kind: 'percent' | 'bogo';
  discount: number;
  starts: Day;
  ends: Day;
  channels: ('cafe' | 'shelf' | 'online' | 'wholesale')[];
  /** What it applies to: a department, a leaf, a product, or the SKUs of a pack size. */
  scope: 'department' | 'leaf' | 'product';
  target: string;
  countries: string[] | null;
}

/** The yearly promotions from the first year to the last, plus each launch's: Nimbus at 25% off for three weeks. */
export function makePromotions(from: Day, to: Day, products: readonly Product[], countries: readonly string[]): Promotion[] {
  const out: Promotion[] = [];
  const add = (p: Omit<Promotion, 'id'>) => {
    if (p.ends < from || p.starts > to) return;
    out.push({ ...p, id: out.length + 1 });
  };
  const [y0] = ymd(from);
  const [y1] = ymd(to);
  for (let y = y0; y <= y1; y++) {
    add({ code: `BEANS${y}`, name: `New Year beans ${y}`, kind: 'percent', discount: 0.15, starts: dayOf(y, 1, 5), ends: dayOf(y, 1, 19), channels: ['shelf', 'online'], scope: 'department', target: 'CF', countries: null });
    add({ code: `TEA${y}`, name: `Spring tea week ${y}`, kind: 'percent', discount: 0.2, starts: dayOf(y, 4, 7), ends: dayOf(y, 4, 20), channels: ['shelf', 'online'], scope: 'department', target: 'TE', countries: null });
    add({ code: `ICED${y}`, name: `Summer cold brew ${y}`, kind: 'percent', discount: 0.25, starts: dayOf(y, 7, 1), ends: dayOf(y, 7, 31), channels: ['shelf', 'online'], scope: 'leaf', target: 'CF-RD-CB', countries: null });
    const bf = nthWeekday(y, 11, 4, 4) + 1;
    add({ code: `BF${y}`, name: `Black Friday ${y}`, kind: 'percent', discount: 0.2, starts: bf, ends: bf + 3, channels: ['shelf', 'online'], scope: 'department', target: 'EQ', countries: countries.filter((c) => c !== 'JP') });
    add({ code: `BFDW${y}`, name: `Black Friday drinkware ${y}`, kind: 'percent', discount: 0.2, starts: bf, ends: bf + 3, channels: ['shelf', 'online'], scope: 'department', target: 'DW', countries: countries.filter((c) => c !== 'JP') });
    add({ code: `GIFT${y}`, name: `Holiday gifts ${y}`, kind: 'percent', discount: 0.1, starts: dayOf(y, 12, 1), ends: dayOf(y, 12, 24), channels: ['shelf', 'online'], scope: 'leaf', target: 'GS-GB-GB', countries: null });
    add({ code: `SPICE${y}`, name: `Autumn Spice opening week ${y}`, kind: 'percent', discount: 0.2, starts: dayOf(y, 9, 1), ends: dayOf(y, 9, 7), channels: ['cafe'], scope: 'leaf', target: 'CM-SE-SP', countries: null });
    // Boxing Day where it is kept.
    const boxing = countries.filter((c) => holidays(c, y).some((h) => h.name.startsWith('Boxing') || h.name === "St Stephen's Day"));
    if (boxing.length) add({ code: `BOX${y}`, name: `Boxing Day ${y}`, kind: 'percent', discount: 0.25, starts: dayOf(y, 12, 26), ends: dayOf(y, 12, 28), channels: ['shelf', 'online'], scope: 'department', target: 'EQ', countries: boxing });
  }
  for (const p of products) {
    if (p.leaf.department === 'CM' || p.leaf.source === 'service' || p.privateLabel !== null) continue;
    if (p.anchor === 'nimbus-pod') add({ code: 'NIMBUS25', name: 'Nimbus launch', kind: 'percent', discount: 0.25, starts: p.launch, ends: p.launch + 20, channels: ['shelf', 'online'], scope: 'product', target: p.code, countries: null });
    else if (p.id % 4 === 0) add({ code: `NEW${p.code}`, name: `${p.name} launch`, kind: 'percent', discount: 0.1, starts: p.launch, ends: p.launch + 13, channels: ['shelf', 'online'], scope: 'product', target: p.code, countries: null });
  }
  return out.sort((a, b) => a.starts - b.starts || a.id - b.id).map((p, i) => ({ ...p, id: i + 1 }));
}
