/**
 * The BI view (smaltbi, smaltnb, smaltui, docs): a flat extract of every sale with Superstore-style columns, and a
 * star schema: dimensions with their hierarchies as level columns (smaltbi drills levels of one table), a sales fact at
 * line grain in US cents, a semi-additive inventory fact, a budget fact at another grain for drill-across, and a web
 * funnel. Revenue is ex-tax: VAT taken out where prices include it.
 */
import { iso, parseDay } from '../calendar.ts';
import { CATEGORY_BY_ID, DEPARTMENT_BY_ID, LEAF_BY_ID } from '../catalog.ts';
import { fixed, type Cell } from '../format.ts';
import { CITY_BY_ID, COUNTRY_BY_CODE, CURRENCIES, regionOf } from '../geo.ts';
import { Rng } from '../rng.ts';
import { col, read, toUsdCents, viewTable, type ViewContext } from './common.ts';

const FLAT = viewTable('flat_sales', 'Every sale line with everything a report needs, Superstore-style: US dollars ex-tax, one row a line.', 'an order line', ['row_id'], [
  col('row_id', 'int', 'Row number.'), col('order_id', 'int', 'Order.'), col('order_number', 'text', 'Receipt number.'), col('order_date', 'date', 'Local date of the order.'), col('order_hour', 'int', 'Local hour.'), col('ship_date', 'date', 'Shipped (online and wholesale).', { nullable: true }), col('channel', 'text', 'cafe, online or wholesale.'),
  col('customer_id', 'int', 'Customer.', { nullable: true }), col('customer_name', 'text', 'Customer (or account) name.', { nullable: true, pii: true }), col('segment', 'text', 'Consumer, Small Business or Corporate.', { nullable: true }), col('country', 'text', 'Country.'), col('state', 'text', 'State, province or region code.'), col('city', 'text', 'City.'), col('region', 'text', 'Sales region as it is now.'), col('cafe', 'text', 'Café.', { nullable: true }),
  col('product_id', 'int', 'Product.'), col('sku_code', 'text', 'SKU.'), col('department', 'text', 'Department.'), col('category', 'text', 'Category (the department again for the ragged branch).'), col('sub_category', 'text', 'Leaf category.'), col('product_name', 'text', 'Product.'),
  col('quantity', 'int', 'Units.'), col('sales', 'decimal(2)', 'Revenue ex-tax, US dollars.'), col('discount', 'decimal(2)', 'Share off list.'), col('profit', 'decimal(2)', 'Revenue less standard cost, US dollars.'), col('currency', 'text', 'Currency paid in.'), col('sales_local', 'decimal(2)', 'Revenue ex-tax in that currency (yen as whole yen).'),
]);

const DIM_DATE = viewTable('dim_date', 'Dates: calendar and fiscal (4-5-4 from the Sunday nearest 1 February) hierarchies.', 'a day', ['date_key'], [
  col('date_key', 'int', 'YYYYMMDD.'), col('date', 'date', 'The day.'), col('year', 'int', 'Year.'), col('quarter', 'text', 'Q1 to Q4.'), col('month', 'int', 'Month.'), col('month_name', 'text', 'Month name.'), col('iso_week', 'int', 'ISO week.'), col('weekday', 'text', 'Weekday name.'), col('is_weekend', 'bool', 'Saturday or Sunday.'), col('fiscal_year', 'text', 'FY2025 …'), col('fiscal_period', 'int', 'Fiscal month.'), col('fiscal_week', 'int', 'Fiscal week.'),
]);
const DIM_PRODUCT = viewTable('dim_product', 'SKUs with the whole product tree as level columns (department › category › leaf › product › SKU).', 'a SKU', ['sku_id'], [
  col('sku_id', 'int', 'SKU.'), col('sku_code', 'text', 'SKU code.'), col('variant', 'text', 'Variant.'), col('product_id', 'int', 'Product.'), col('product', 'text', 'Product.'), col('leaf', 'text', 'Leaf category.'), col('category', 'text', 'Category (the department again for gift cards).'), col('department', 'text', 'Department.'), col('collection', 'text', 'Collection.', { nullable: true }), col('launched_on', 'date', 'Launched.'), col('discontinued_on', 'date', 'Discontinued.', { nullable: true }),
]);
const DIM_CUSTOMER = viewTable('dim_customer', 'Customers and wholesale accounts as one dimension (accounts negative ids).', 'a customer or an account', ['customer_key'], [
  col('customer_key', 'int', 'Customer id, or minus the account id.'), col('name', 'text', 'Name.', { pii: true }), col('segment', 'text', 'Segment.'), col('kind', 'text', 'member, online or the account’s kind.'), col('country', 'text', 'Country.'), col('city', 'text', 'City.'), col('joined_on', 'date', 'Joined.'),
]);
const DIM_CAFE = viewTable('dim_cafe', 'Cafés with geography as level columns (region › country › city › café) and coordinates for maps.', 'a café', ['cafe_id'], [
  col('cafe_id', 'int', 'Café.'), col('cafe', 'text', 'Name.'), col('format', 'text', 'Format.'), col('city', 'text', 'City.'), col('state', 'text', 'State or region code.'), col('country', 'text', 'Country.'), col('region', 'text', 'Region now.'), col('latitude', 'decimal(5)', 'Latitude.'), col('longitude', 'decimal(5)', 'Longitude.'), col('opened_on', 'date', 'Opened.'), col('closed_on', 'date', 'Closed.', { nullable: true }),
]);
const FACT_SALES = viewTable('fact_sales', 'Sales at line grain in US cents (ex-tax), keyed to the dimensions; the ship date is a second role of dim_date.', 'an order line', ['order_id', 'line_no'], [
  col('order_id', 'int', 'Order.'), col('line_no', 'int', 'Line.'), col('date_key', 'int', 'Order date (dim_date).'), col('ship_date_key', 'int', 'Ship date (dim_date, a role).', { nullable: true }), col('sku_id', 'int', 'SKU (dim_product).'), col('customer_key', 'int', 'Customer or account (dim_customer).', { nullable: true }), col('cafe_id', 'int', 'Café (dim_cafe).', { nullable: true }), col('channel', 'text', 'Channel.'), col('country', 'text', 'Country.'), col('promo_id', 'int', 'Promotion.', { nullable: true }), col('quantity', 'int', 'Units.'), col('gross_usd_cents', 'money', 'List value ex-tax.'), col('discount_usd_cents', 'money', 'Discount.'), col('sales_usd_cents', 'money', 'Revenue ex-tax.'), col('cost_usd_cents', 'money', 'Standard cost.'), col('tax_usd_cents', 'money', 'Tax.'),
]);
const FACT_INVENTORY = viewTable('fact_inventory', 'Stock on hand: a semi-additive measure (sum over centres and SKUs, take the last over days).', 'a SKU at a centre on a snapshot day', ['date_key', 'dc_id', 'sku_id'], [
  col('date_key', 'int', 'Snapshot day.'), col('dc_id', 'int', 'Centre.'), col('sku_id', 'int', 'SKU.'), col('on_hand', 'int', 'Units.'), col('on_order', 'int', 'Units on order.'), col('value_usd_cents', 'money', 'On hand at standard cost.'),
]);
const FACT_BUDGET = viewTable('fact_budget', 'The budget at another grain (month × department × country): last year’s actual plus 8%, rounded to a thousand dollars; a target for drill-across.', 'a department in a country in a month', ['month', 'department', 'country'], [
  col('month', 'text', 'YYYY-MM.'), col('department', 'text', 'Department id.'), col('country', 'text', 'Country.'), col('budget_usd_cents', 'money', 'Budgeted revenue.'),
]);
const FACT_FUNNEL = viewTable('fact_funnel', 'The online shop’s funnel by day and country: sessions, product views, baskets, checkouts and orders (orders are the real ones; the stages above them are drawn at conversion rates).', 'a country on a day', ['date_key', 'country'], [
  col('date_key', 'int', 'Day.'), col('country', 'text', 'Country.'), col('sessions', 'int', 'Sessions.'), col('product_views', 'int', 'Sessions viewing a product.'), col('baskets', 'int', 'Sessions adding to the basket.'), col('checkouts', 'int', 'Sessions starting checkout.'), col('orders', 'int', 'Orders placed.'),
]);

export const BI_TABLES = [FLAT, DIM_DATE, DIM_PRODUCT, DIM_CUSTOMER, DIM_CAFE, FACT_SALES, FACT_INVENTORY, FACT_BUDGET, FACT_FUNNEL];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const key = (isoDay: string) => Number(isoDay.replaceAll('-', ''));
const biggestCity = new Map<string, (typeof CITY_BY_ID)[string]>();
function biggest(country: string): (typeof CITY_BY_ID)[string] {
  let c = biggestCity.get(country);
  if (!c) biggestCity.set(country, (c = Object.values(CITY_BY_ID).filter((x) => x.country === country).sort((a, b) => b.pop - a.pop)[0]!));
  return c;
}

export function biView({ world, core, out }: ViewContext): void {
  const V = 'bi';
  const cal = read(core, 'calendar');
  out.table(V, DIM_DATE, cal.rows.map((r) => {
    const d = r[cal.at.day!] as string;
    const wd = r[cal.at.weekday!] as number;
    return [key(d), d, r[cal.at.year!], `Q${r[cal.at.quarter!]}`, r[cal.at.month!], MONTHS[(r[cal.at.month!] as number) - 1]!, r[cal.at.iso_week!], WEEKDAYS[wd - 1]!, wd >= 6, `FY${r[cal.at.fiscal_year!]}`, r[cal.at.fiscal_period!], r[cal.at.fiscal_week!]];
  }));

  const leafPath = (leafId: string) => {
    const leaf = LEAF_BY_ID[leafId]!;
    const dept = DEPARTMENT_BY_ID[leaf.department]!.name;
    const cat = leaf.category ? CATEGORY_BY_ID[leaf.category]!.name : dept;
    return { dept, cat, leaf: leaf.name, deptId: leaf.department };
  };
  out.table(V, DIM_PRODUCT, world.skus.map((s) => {
    const p = s.product;
    const path = leafPath(p.leaf.id);
    return [s.id, s.code, s.label || 'One size', p.id, p.name, path.leaf, path.cat, path.dept, p.collection, iso(p.launch), p.end === null ? null : iso(p.end)];
  }));

  const cust = read(core, 'customers');
  const names = new Map<number, { name: string; segment: string; cityId: string }>();
  const dimCustomer: Cell[][] = [];
  for (const r of cust.rows) {
    const id = r[cust.at.customer_id!] as number;
    const city = CITY_BY_ID[r[cust.at.city_id!] as string]!;
    names.set(id, { name: r[cust.at.name!] as string, segment: r[cust.at.segment!] as string, cityId: city.id });
    dimCustomer.push([id, r[cust.at.name!], r[cust.at.segment!], r[cust.at.home_cafe_id!] === null ? 'online' : 'member', city.country, city.name, r[cust.at.joined_on!]]);
  }
  for (const a of world.people.accounts) {
    names.set(-a.id, { name: a.name, segment: a.segment, cityId: a.city.id });
    dimCustomer.push([-a.id, a.name, a.segment, a.kind, a.country, a.city.name, iso(a.opened)]);
  }
  out.table(V, DIM_CUSTOMER, dimCustomer);
  out.table(V, DIM_CAFE, world.net.cafes.map((c) => [c.id, c.name, c.format, c.city.name, c.city.subdivision, c.city.country, c.city.country === 'CA' ? 'CAN' : regionOf(c.city), fixed(c.lat, 5), fixed(c.lng, 5), iso(c.opened), c.closed === null ? null : iso(c.closed)]));

  // Sales: flat and fact, from the orders and their lines.
  const ord = read(core, 'orders');
  const orders = new Map<number, Cell[]>();
  for (const r of ord.rows) orders.set(r[ord.at.order_id!] as number, r);
  const ln = read(core, 'order_lines');
  const skuById = new Map(world.skus.map((s) => [s.id, s] as const));
  const cafeById = new Map(world.net.cafes.map((c) => [c.id, c] as const));
  const flat: Cell[][] = [];
  const fact: Cell[][] = [];
  const budgetActual = new Map<string, number>();
  let rowId = 0;
  const flush = () => {
    out.table(V, FLAT, flat.splice(0));
    out.table(V, FACT_SALES, fact.splice(0));
  };
  for (const r of ln.rows) {
    const o = orders.get(r[ln.at.order_id!] as number)!;
    const sku = skuById.get(r[ln.at.sku_id!] as number)!;
    const p = sku.product;
    const country = o[ord.at.country_code!] as string;
    const cinfo = COUNTRY_BY_CODE[country]!;
    const cur = o[ord.at.currency_code!] as string;
    const places = CURRENCIES[cur]!.places;
    const local = o[ord.at.ordered_local!] as string;
    const dayIso = local.slice(0, 10);
    const day = parseDay(dayIso);
    const qty = r[ln.at.qty!] as number;
    const unit = r[ln.at.unit_price!] as number;
    const discount = r[ln.at.discount!] as number;
    const net = r[ln.at.net!] as number;
    const tax = r[ln.at.tax!] as number;
    const exTax = cinfo.tax === 'included' ? net - tax : net;
    const grossEx = cinfo.tax === 'included' ? qty * unit - Math.round(((qty * unit) * tax) / Math.max(1, net)) : qty * unit;
    const usd = (m: number) => Math.round(toUsdCents(world, m, cur, day, places));
    const sales = usd(exTax);
    const cost = r[ln.at.cost_usd_cents!] as number;
    const cafeId = o[ord.at.cafe_id!] as number | null;
    const custId = o[ord.at.customer_id!] as number | null;
    const acct = o[ord.at.account_id!] as number | null;
    const ckey = custId ?? (acct === null ? null : -acct);
    const who = ckey === null ? null : names.get(ckey) ?? null;
    const cafe = cafeId === null ? null : cafeById.get(cafeId)!;
    const place = cafe ? cafe.city : who ? CITY_BY_ID[who.cityId]! : biggest(country);
    const path = leafPath(p.leaf.id);
    const shipped = o[ord.at.shipped_on!] as string | null;
    rowId++;
    flat.push([rowId, o[ord.at.order_id!], o[ord.at.order_number!], dayIso, Number(local.slice(11, 13)), shipped, o[ord.at.channel!], custId, who?.name ?? null, who?.segment ?? (o[ord.at.channel!] === 'cafe' ? 'Consumer' : null), country, place.subdivision, place.name, place.country === 'CA' ? 'CAN' : regionOf(place), cafe?.name ?? null, p.id, sku.code, path.dept, path.cat, path.leaf, p.name, qty, fixed(sales / 100, 2), fixed(qty * unit > 0 ? discount / (qty * unit) : 0, 2), fixed((sales - cost) / 100, 2), cur, fixed(exTax / (places === 0 ? 1 : 100), places === 0 ? 0 : 2)]);
    fact.push([o[ord.at.order_id!], r[ln.at.line_no!], key(dayIso), shipped ? key(shipped) : null, sku.id, ckey, cafeId, o[ord.at.channel!], country, r[ln.at.promo_id!], qty, usd(grossEx), usd(discount), sales, cost, usd(tax)]);
    const bk = `${dayIso.slice(0, 7)}|${path.deptId}|${country}`;
    budgetActual.set(bk, (budgetActual.get(bk) ?? 0) + sales);
    if (flat.length >= 20000) flush();
  }
  flush();

  // Inventory at standard cost.
  const inv = read(core, 'inventory');
  const sc = read(core, 'standard_costs');
  const costOf = new Map<string, number>();
  for (const r of sc.rows) costOf.set(`${r[sc.at.item_id!]}|${r[sc.at.year!]}`, r[sc.at.cost_usd_cents!] as number);
  out.table(V, FACT_INVENTORY, inv.rows.map((r) => {
    const d = r[inv.at.snapshot_on!] as string;
    const sku = skuById.get(r[inv.at.sku_id!] as number)!;
    const unitCost = costOf.get(`${world.bom.skuItem(sku)}|${d.slice(0, 4)}`) ?? 0;
    return [key(d), r[inv.at.dc_id!], sku.id, r[inv.at.on_hand!], r[inv.at.on_order!], (r[inv.at.on_hand!] as number) * unitCost];
  }));

  // The budget: each month's actual a year before, plus 8%, to the nearest thousand dollars; the window's first year
  // budgets on its own actuals (no year before it here).
  const budget: Cell[][] = [];
  const first = world.tier.from.slice(0, 4);
  for (const [k, sales] of [...budgetActual.entries()].sort()) {
    const [month, dept, country] = k.split('|') as [string, string, string];
    const prior = budgetActual.get(`${Number(month.slice(0, 4)) - 1}${month.slice(4)}|${dept}|${country}`);
    const base = prior ?? (month.startsWith(first) ? sales : null);
    if (base === null) continue;
    budget.push([month, dept, country, Math.round((base * 1.08) / 100000) * 100000]);
  }
  out.table(V, FACT_BUDGET, budget);

  // The funnel: the real orders, and above them sessions drawn at conversion rates.
  const perDay = new Map<string, number>();
  for (const r of ord.rows) {
    if (r[ord.at.channel!] !== 'online') continue;
    const k = `${(r[ord.at.ordered_local!] as string).slice(0, 10)}|${r[ord.at.country_code!]}`;
    perDay.set(k, (perDay.get(k) ?? 0) + 1);
  }
  out.table(V, FACT_FUNNEL, [...perDay.entries()].sort().map(([k, orders]) => {
    const [d, country] = k.split('|') as [string, string];
    const r = Rng.of(world.seed, 'funnel', d, country);
    const checkouts = orders + r.binomial(orders * 3, 0.15) + (r.chance(0.5) ? 1 : 0);
    const baskets = checkouts + r.binomial(checkouts * 4, 0.35);
    const views = baskets + r.binomial(baskets * 6, 0.45);
    const sessions = views + r.binomial(views * 3, 0.5);
    return [key(d), country, sessions, views, baskets, checkouts, orders];
  }));
}
