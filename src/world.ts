/**
 * A world: everything about Smalt Coffee & Tea that doesn't happen day by day, built once from a seed and a tier.
 */
import { parseDay, type Day } from './calendar.ts';
import { makeBom, type Bom } from './bom.ts';
import { CITIES, COUNTRY_BY_CODE } from './geo.ts';
import { makeNetwork, type Network } from './network.ts';
import { makePeople, type People } from './people.ts';
import { coffeeIndex, fxPaths, PriceBook, priceHistory, type PriceRow, type Series } from './prices.ts';
import { makeProducts, type Product, type Sku } from './products.ts';
import { makePromotions, type Promotion } from './stories.ts';
import { scaled, TIERS, UNIVERSE_FROM, UNIVERSE_TO, type Tier, type TierName } from './tiers.ts';
import { makeWeather, type Weather } from './weather.ts';

export interface Options {
  /** The draw (default 1). The same seed and tier give the same bytes in every engine. */
  seed?: number;
  tier?: TierName;
  /** Override the window. */
  from?: string;
  to?: string;
  /** Scale transaction volumes (default 1) and entity counts (default 1). */
  volume?: number;
  entities?: number;
}

export interface World {
  seed: number;
  tier: Tier;
  from: Day;
  to: Day;
  net: Network;
  people: People;
  products: Product[];
  skus: Sku[];
  bom: Bom;
  prices: PriceRow[];
  priceBook: PriceBook;
  fx: Record<string, Series>;
  coffee: { arabica: Series; robusta: Series };
  weather: Weather;
  promotions: Promotion[];
  /** SKUs by product id. */
  skusOf: Map<number, Sku[]>;
}

export function makeWorld(o: Options = {}): World {
  const seed = o.seed ?? 1;
  const base = TIERS[o.tier ?? 'xs'];
  const tier = { ...scaled(base, o.volume ?? 1, o.entities ?? 1), ...(o.from ? { from: o.from } : {}), ...(o.to ? { to: o.to } : {}) };
  const from = parseDay(tier.from);
  const to = parseDay(tier.to);
  if (to < from) throw new Error(`the window ends (${tier.to}) before it starts (${tier.from})`);
  const net = makeNetwork(seed, tier);
  const people = makePeople(seed, tier, net);
  const { products, skus } = makeProducts(seed, tier, net.countries, people.accounts);
  const bom = makeBom(seed, products, skus);
  const prices = priceHistory(skus, net.countries, to);
  const universeFrom = parseDay(UNIVERSE_FROM);
  const universeTo = parseDay(UNIVERSE_TO);
  const cafeCities = [...new Map(net.cafes.map((c) => [c.city.id, c.city])).values()];
  // Weather from a year before the window, so a warm-up has it too.
  const weather = makeWeather(seed, cafeCities.length ? cafeCities : CITIES.filter((c) => COUNTRY_BY_CODE[c.country]), Math.max(universeFrom, from - 400), to);
  const skusOf = new Map<number, Sku[]>();
  for (const s of skus) {
    let list = skusOf.get(s.product.id);
    if (!list) skusOf.set(s.product.id, (list = []));
    list.push(s);
  }
  return {
    seed,
    tier,
    from,
    to,
    net,
    people,
    products,
    skus,
    bom,
    prices,
    priceBook: new PriceBook(prices),
    fx: fxPaths(seed, universeFrom, universeTo),
    coffee: coffeeIndex(seed, universeFrom, universeTo),
    weather,
    promotions: makePromotions(from - 400, to, products, net.countries),
    skusOf,
  };
}
