/**
 * Every table the generator writes: its columns, their types, keys, foreign keys, what each holds, and which hold
 * personal data. One registry feeds the CSV headers, schema.json, the SQL DDL (keys and foreign keys, so smaltbi's model
 * finds its relationships), the data dictionary, and smaltai's sensitive columns.
 *
 * Types are logical: `int` fits in ±2⁵³; `money` is a whole number of minor units of the row's currency (cents, öre;
 * yen are their own minor unit), since smaltdb has no decimal type and integer sums agree in every engine; `decimal(s)`
 * is written as fixed-point text with s places; `date` is YYYY-MM-DD; `timestamp` is UTC with a Z; `local` is a wall
 * clock with no offset (as a point-of-sale system writes it); `json` is JSON text (a list or an object).
 */

export type ColumnType = 'int' | 'money' | 'text' | 'bool' | 'date' | 'timestamp' | 'local' | 'json' | `decimal(${number})`;

export interface Column {
  name: string;
  type: ColumnType;
  nullable?: boolean;
  /** Personal data (smaltai's grants, a masking test). */
  pii?: boolean;
  /** Sensitive but not personal (salaries). */
  sensitive?: boolean;
  /** `table.column` it refers to. */
  ref?: string;
  /** A closed list of values. */
  values?: readonly string[];
  about: string;
}

export interface Table {
  name: string;
  /** Which part of the dataset: the clean core, the hidden truth, a view. */
  group: 'reference' | 'catalogue' | 'network' | 'people' | 'sales' | 'operations' | 'market' | 'truth';
  about: string;
  /** What one row is. */
  grain: string;
  key: string[];
  columns: Column[];
  /** Written as monthly files (big tables), else one file. */
  partition?: 'month';
}

const c = (name: string, type: ColumnType, about: string, extra: Partial<Column> = {}): Column => ({ name, type, about, ...extra });
const ref = (name: string, target: string, about: string, nullable = false): Column => ({ name, type: target.endsWith('_code') || target.includes('.code') || target.includes('country_code') || target.includes('currency_code') || target.includes('city_id') || target.includes('category_id') || target.includes('item_id') || target.includes('origin_id') || target.includes('region_id') ? 'text' : 'int', about, ref: target, ...(nullable ? { nullable } : {}) });

export const TABLES: Table[] = [
  // ------------------------------------------------------------- reference
  {
    name: 'regions', group: 'reference', grain: 'a sales region', key: ['region_id'], about: 'Sales regions; CAN exists from 2024-01-01 (the reorganisation).',
    columns: [c('region_id', 'text', 'Region code.'), c('name', 'text', 'Region name.'), c('valid_from', 'date', 'First day the region exists.'), c('valid_to', 'date', 'Last day, or empty while it exists.', { nullable: true })],
  },
  {
    name: 'countries', group: 'reference', grain: 'a country sold in or worked in', key: ['country_code'], about: 'Countries the company sells in, or has a plant, centre or café in: their currency and how tax meets the price.',
    columns: [c('country_code', 'text', 'ISO 3166 alpha-2.'), c('sells', 'bool', 'The company sells there (else it only makes or ships there).'), c('name', 'text', 'English name.'), ref('region_id', 'regions.region_id', 'Sales region (as first drawn; cafe_regions has the history).'), ref('currency_code', 'currencies.currency_code', 'ISO 4217 currency.'), c('tax_mode', 'text', 'added: tax goes on top of the shelf price; included: VAT or GST is in it.', { values: ['added', 'included'] }), c('southern', 'bool', 'Southern hemisphere: its summer is in December.'), c('language', 'text', 'Language its customers are named in.')],
  },
  {
    name: 'currencies', group: 'reference', grain: 'a currency', key: ['currency_code'], about: 'Currencies and their minor units.',
    columns: [c('currency_code', 'text', 'ISO 4217.'), c('minor_units', 'int', 'Decimal places of a minor unit (JPY 0).')],
  },
  {
    name: 'cities', group: 'reference', grain: 'a city', key: ['city_id'], about: 'Real cities with rounded coordinates (hand-entered, about a kilometre); a city may have cafés, plants or centres.',
    columns: [c('city_id', 'text', 'Country code and a short name.'), c('name', 'text', 'Name as written locally.'), c('native_name', 'text', 'Name in its own script, where it differs.', { nullable: true }), c('subdivision', 'text', 'State, province or prefecture code.'), ref('country_code', 'countries.country_code', 'Country.'), c('lat', 'decimal(4)', 'Latitude, degrees.'), c('lng', 'decimal(4)', 'Longitude, degrees.'), c('time_zone', 'text', 'IANA zone.'), c('population_k', 'int', 'Metropolitan population, thousands (rounded).')],
  },
  {
    name: 'tax_rates', group: 'reference', grain: 'a rate in force for a country or subdivision over a span', key: ['scope', 'valid_from'], about: 'Sales tax, VAT and GST rates with the days they changed (approximate state and national rates; not tax advice).',
    columns: [c('scope', 'text', 'Country code, or country and subdivision (US-CA).'), c('rate', 'decimal(5)', 'The rate, a share.'), c('mode', 'text', 'added or included.', { values: ['added', 'included'] }), c('valid_from', 'date', 'First day in force.'), c('valid_to', 'date', 'Last day, or empty while in force.', { nullable: true })],
  },
  {
    name: 'calendar', group: 'reference', grain: 'a day', key: ['day'], about: 'Every day of the window, with ISO weeks and the retail fiscal year (4-5-4 weeks from the Sunday nearest 1 February).',
    columns: [c('day', 'date', 'The day.'), c('year', 'int', 'Calendar year.'), c('quarter', 'int', '1 to 4.'), c('month', 'int', '1 to 12.'), c('iso_year', 'int', 'ISO week-numbering year.'), c('iso_week', 'int', 'ISO week, 1 to 53.'), c('weekday', 'int', 'ISO weekday: Monday 1 to Sunday 7.'), c('fiscal_year', 'int', 'Fiscal year (named by the calendar year it ends in).'), c('fiscal_period', 'int', 'Fiscal month, 1 to 12, in 4-5-4 weeks.'), c('fiscal_week', 'int', 'Week of the fiscal year, 1 to 53.')],
  },
  {
    name: 'holidays', group: 'reference', grain: 'a holiday in a country', key: ['day', 'country_code', 'name'], about: 'Public holidays and big retail days by country, by rule (an assumption until checked against official lists).',
    columns: [c('day', 'date', 'The day.'), ref('country_code', 'countries.country_code', 'Country.'), c('name', 'text', 'Holiday name, in the country’s language.'), c('kind', 'text', 'public, retail or observance.', { values: ['public', 'retail', 'observance'] }), c('closed', 'bool', 'Cafés close for the day.')],
  },
  {
    name: 'weather', group: 'reference', grain: 'a city on a day', key: ['day', 'city_id'], about: 'Generated daily weather for cities with cafés: shaped like weather, not observed.',
    columns: [c('day', 'date', 'The day.'), ref('city_id', 'cities.city_id', 'City.'), c('temp_c', 'decimal(1)', 'Mean temperature, °C.'), c('rain_mm', 'decimal(1)', 'Rain, mm.')],
  },
  {
    name: 'fx_rates', group: 'market', grain: 'a currency on a day', key: ['day', 'currency_code'], about: 'Units of a currency per US dollar, every day (generated paths shaped after the period).',
    columns: [c('day', 'date', 'The day.'), ref('currency_code', 'currencies.currency_code', 'Currency.'), c('per_usd', 'decimal(6)', 'Units per US dollar.')],
  },
  {
    name: 'market_prices', group: 'market', grain: 'an index on a day', key: ['day', 'market'], about: 'Green coffee indices, US dollars a kilogram (generated, shaped after the period).',
    columns: [c('day', 'date', 'The day.'), c('market', 'text', 'arabica or robusta.', { values: ['arabica', 'robusta'] }), c('usd_per_kg', 'decimal(4)', 'Price, US dollars a kilogram.')],
  },
  // ------------------------------------------------------------- catalogue
  {
    name: 'categories', group: 'catalogue', grain: 'a node of the category tree, as it is now', key: ['category_id'], about: 'The tree: departments (level 1), categories (2) and leaves (3); Gift Cards is a leaf at level 2 (the ragged branch).',
    columns: [c('category_id', 'text', 'Node id.'), ref('parent_id', 'categories.category_id', 'Parent node, empty for a department.', true), c('level', 'int', '1 department, 2 category, 3 leaf.'), c('name', 'text', 'Name.'), c('season', 'text', 'How its demand moves through the year (leaves).', { nullable: true }), c('source', 'text', 'make, buy, menu or service (leaves).', { nullable: true })],
  },
  {
    name: 'category_history', group: 'catalogue', grain: 'a node under a parent over a span', key: ['category_id', 'valid_from'], about: 'Which parent each node had when: Latte Mixes moved on 2024-03-01.',
    columns: [ref('category_id', 'categories.category_id', 'Node.'), ref('parent_id', 'categories.category_id', 'Parent in that span.', true), c('valid_from', 'date', 'First day.'), c('valid_to', 'date', 'Last day, or empty while it holds.', { nullable: true })],
  },
  {
    name: 'origins', group: 'catalogue', grain: 'a coffee, tea or botanical origin', key: ['origin_id'], about: 'Where green coffee, tea and botanicals come from: real regions, approximate harvests and flavour scores (0 to 10).',
    columns: [c('origin_id', 'text', 'Origin id.'), c('kind', 'text', 'coffee, tea or botanical.', { values: ['coffee', 'tea', 'botanical'] }), c('name', 'text', 'Region or botanical name.'), c('country_code', 'text', 'ISO country of origin (may be outside the countries sold in).'), c('country_name', 'text', 'Country name.'), c('town', 'text', 'Nearest town.'), c('lat', 'decimal(3)', 'Latitude.'), c('lng', 'decimal(3)', 'Longitude.'), c('species', 'text', 'arabica or robusta (coffee).', { nullable: true }), c('process', 'text', 'Processing (coffee).', { nullable: true }), c('tea_type', 'text', 'Tea type.', { nullable: true }), c('altitude_m', 'int', 'Growing altitude (coffee).', { nullable: true }), c('harvest_from', 'int', 'First harvest month.'), c('harvest_to', 'int', 'Last harvest month (may wrap the year).'), c('acidity', 'int', 'Flavour score (coffee).', { nullable: true }), c('body', 'int', 'Flavour score (coffee).', { nullable: true }), c('sweetness', 'int', 'Flavour score (coffee).', { nullable: true }), c('bitterness', 'int', 'Flavour score (coffee).', { nullable: true }), c('notes', 'json', 'Tasting notes, a list.')],
  },
  {
    name: 'products', group: 'catalogue', grain: 'a product (a style)', key: ['product_id'], about: 'What is sold, before variants; lifecycle truth is in truth_products.',
    columns: [c('product_id', 'int', 'Product id; the story’s anchors are 1 to 23 in every tier.'), c('product_code', 'text', 'P and five digits.'), c('name', 'text', 'Product name.'), ref('category_id', 'categories.category_id', 'Leaf category.'), c('collection', 'text', 'Blend or model family.', { nullable: true }), ref('origin_id', 'origins.origin_id', 'Single origin or estate.', true), c('roast', 'text', 'light, medium or dark.', { nullable: true, values: ['light', 'medium', 'dark'] }), c('launched_on', 'date', 'First day on sale.'), c('discontinued_on', 'date', 'Last day on sale.', { nullable: true }), c('assortment', 'int', '0 every café, 1 flagship and standard cafés, 2 flagships and online only.'), ref('private_label_account_id', 'accounts.account_id', 'A wholesale account’s own label.', true), ref('replaces_product_id', 'products.product_id', 'The model it replaces.', true), c('made_in_house_from', 'date', 'Equipment: made in the company’s plants from this day (bought before).', { nullable: true }), c('description', 'text', 'Product copy (full-text search).'), c('tags', 'json', 'Tags, a list (organic, fair trade, gift idea …).')],
  },
  {
    name: 'skus', group: 'catalogue', grain: 'a sellable variant', key: ['sku_id'], about: 'Variants: bag size and grind, capsule count, plug and colour; US sizes in ounces and pounds; a plug sold only where it fits.',
    columns: [c('sku_id', 'int', 'SKU id.'), c('sku_code', 'text', 'Product code and variant codes.'), c('gtin', 'text', 'GTIN-13 in GS1’s restricted-circulation range (prefix 2); keep as text.'), ref('product_id', 'products.product_id', 'Product.'), c('variant', 'text', 'Variant in words.'), c('net_content', 'int', 'Grams or millilitres.', { nullable: true }), c('weight_g', 'int', 'Shipping weight, grams.'), c('channels', 'json', 'Channels that sell it, a list.'), c('country_codes', 'json', 'Countries it is sold in (empty: wherever its product is).', { nullable: true })],
  },
  {
    name: 'prices', group: 'catalogue', grain: 'a SKU’s list price in a country over a span', key: ['sku_id', 'country_code', 'valid_from'], about: 'List prices in local currency, minor units; VAT or GST included where the country includes it.',
    columns: [ref('sku_id', 'skus.sku_id', 'SKU.'), ref('country_code', 'countries.country_code', 'Country.'), ref('currency_code', 'currencies.currency_code', 'Currency.'), c('valid_from', 'date', 'First day.'), c('valid_to', 'date', 'Last day, or empty while in force.', { nullable: true }), c('list_price', 'money', 'Shelf price, minor units.'), c('reason', 'text', 'Why it changed (launch, a company price change id, clearance, markdown).')],
  },
  {
    name: 'promotions', group: 'catalogue', grain: 'a promotion', key: ['promo_id'], about: 'Yearly campaigns and launch offers.',
    columns: [c('promo_id', 'int', 'Promotion id.'), c('code', 'text', 'Code.'), c('name', 'text', 'Name.'), c('discount', 'decimal(2)', 'Share off.'), c('starts_on', 'date', 'First day.'), c('ends_on', 'date', 'Last day.'), c('channels', 'json', 'Channels, a list.'), c('scope', 'text', 'department, leaf or product.', { values: ['department', 'leaf', 'product'] }), c('target', 'text', 'The department, leaf or product code.'), c('country_codes', 'json', 'Countries, a list; empty for all.', { nullable: true })],
  },
  {
    name: 'items', group: 'catalogue', grain: 'an item the bill of materials knows', key: ['item_id'], about: 'Green coffee, roasts, blends, tea, botanicals, materials, components, packaging, café supplies, subassemblies and SKUs.',
    columns: [c('item_id', 'text', 'Item id.'), c('kind', 'text', 'Item kind.', { values: ['green', 'roast', 'blend', 'tealeaf', 'teablend', 'botanical', 'material', 'component', 'packaging', 'cafe', 'subassembly', 'sku'] }), c('name', 'text', 'Name.'), c('uom', 'text', 'kg, l or ea.', { values: ['kg', 'l', 'ea'] }), c('source', 'text', 'buy or make.', { values: ['buy', 'make'] }), c('shelf_life_days', 'int', 'Days from production to best-by.', { nullable: true }), ref('sku_id', 'skus.sku_id', 'The SKU this item is.', true)],
  },
  {
    name: 'bom', group: 'catalogue', grain: 'a child in a parent’s recipe over a span', key: ['parent_item_id', 'child_item_id', 'valid_from'], about: 'Bills of materials with valid time; blends are revised every year or two; a DAG that shares children.',
    columns: [ref('parent_item_id', 'items.item_id', 'Parent item.'), ref('child_item_id', 'items.item_id', 'Child item.'), c('qty_per', 'decimal(6)', 'Child units per parent unit.'), c('valid_from', 'date', 'First day.'), c('valid_to', 'date', 'Last day, or empty while it holds.', { nullable: true })],
  },
  {
    name: 'routings', group: 'catalogue', grain: 'a step of a made item', key: ['item_id', 'seq'], about: 'What each made item takes: a capability and minutes a unit.',
    columns: [ref('item_id', 'items.item_id', 'Item.'), c('seq', 'int', 'Step.'), c('capability', 'text', 'Plant capability.'), c('minutes_per_unit', 'decimal(3)', 'Minutes a unit (a kilogram, a litre or one).')],
  },
  {
    name: 'standard_costs', group: 'catalogue', grain: 'an item’s standard cost for a year', key: ['item_id', 'year'], about: 'Rolled-up standard cost on 1 January of each year, US cents.',
    columns: [ref('item_id', 'items.item_id', 'Item.'), c('year', 'int', 'Year.'), c('cost_usd_cents', 'money', 'Cost a unit, US cents.')],
  },
  // ------------------------------------------------------------- network
  {
    name: 'plants', group: 'network', grain: 'a plant', key: ['plant_id'], about: 'Roasteries, the tea house, the glassworks, the ceramics works and the equipment plants, with the days they ran.',
    columns: [c('plant_id', 'int', 'Plant id.'), c('code', 'text', 'Code.'), c('name', 'text', 'Name (smaltgl’s demo names the “Monterrey plant”).'), ref('city_id', 'cities.city_id', 'City.'), c('lat', 'decimal(4)', 'Latitude.'), c('lng', 'decimal(4)', 'Longitude.'), c('opened_on', 'date', 'First day.'), c('closed_on', 'date', 'Last day.', { nullable: true }), c('hourly_cost_usd_cents', 'money', 'Conversion cost an hour, US cents.')],
  },
  {
    name: 'plant_capabilities', group: 'network', grain: 'a capability of a plant over a span', key: ['plant_id', 'capability', 'valid_from'], about: 'What each plant can make and how much, when: the capacities the LP view constrains.',
    columns: [ref('plant_id', 'plants.plant_id', 'Plant.'), c('capability', 'text', 'Capability.'), c('capacity_minutes_per_week', 'int', 'Minutes of that capability a week.'), c('valid_from', 'date', 'First day.'), c('valid_to', 'date', 'Last day, or empty while it holds.', { nullable: true })],
  },
  {
    name: 'distribution_centres', group: 'network', grain: 'a distribution centre', key: ['dc_id'], about: 'Distribution centres.',
    columns: [c('dc_id', 'int', 'Centre id.'), c('code', 'text', 'Code.'), c('name', 'text', 'Name.'), ref('city_id', 'cities.city_id', 'City.'), c('lat', 'decimal(4)', 'Latitude.'), c('lng', 'decimal(4)', 'Longitude.'), c('opened_on', 'date', 'First day.'), c('closed_on', 'date', 'Last day.', { nullable: true }), c('serves', 'json', 'Countries it serves, a list.')],
  },
  {
    name: 'cafes', group: 'network', grain: 'a café', key: ['cafe_id'], about: 'Cafés (flagship, café, kiosk, shop), with the days they were open and where their regulars went when they closed.',
    columns: [c('cafe_id', 'int', 'Café id; the story’s cafés are first.'), c('code', 'text', 'Code.'), c('name', 'text', 'Name.'), ref('city_id', 'cities.city_id', 'City.'), c('format', 'text', 'Format.', { values: ['flagship', 'cafe', 'kiosk', 'shop'] }), c('lat', 'decimal(5)', 'Latitude.'), c('lng', 'decimal(5)', 'Longitude.'), c('seats', 'int', 'Seats.'), c('opened_on', 'date', 'First day.'), c('closed_on', 'date', 'Last day.', { nullable: true }), ref('heir_cafe_id', 'cafes.cafe_id', 'Where its regulars went.', true)],
  },
  {
    name: 'cafe_regions', group: 'network', grain: 'a café in a region over a span', key: ['cafe_id', 'valid_from'], about: 'Each café’s sales region over time: Canada’s cafés move to CAN on 2024-01-01.',
    columns: [ref('cafe_id', 'cafes.cafe_id', 'Café.'), ref('region_id', 'regions.region_id', 'Region.'), c('valid_from', 'date', 'First day.'), c('valid_to', 'date', 'Last day, or empty while it holds.', { nullable: true })],
  },
  {
    name: 'suppliers', group: 'network', grain: 'a supplier', key: ['supplier_id'], about: 'Exporters at each origin, botanical traders, makers of materials, components and packaging, contract makers, and each café city’s dairy and bakery.',
    columns: [c('supplier_id', 'int', 'Supplier id.'), c('code', 'text', 'Code.'), c('name', 'text', 'Name (fictional).'), c('kind', 'text', 'Kind.', { values: ['coffee', 'tea', 'botanical', 'material', 'component', 'packaging', 'contract', 'dairy', 'bakery'] }), c('town', 'text', 'Town.'), c('country_code', 'text', 'Country (may be outside the countries sold in).'), c('lat', 'decimal(3)', 'Latitude.'), c('lng', 'decimal(3)', 'Longitude.'), c('supplies', 'json', 'Origins, items or trades it supplies, a list.'), c('onboarded_on', 'date', 'First day.'), c('offboarded_on', 'date', 'Last day.', { nullable: true }), c('lead_days', 'int', 'Days from order to delivery, on average.'), c('reliability', 'decimal(3)', 'Share delivered on time.')],
  },
  {
    name: 'lanes', group: 'network', grain: 'a transport lane over a span', key: ['lane_id'], about: 'How goods move: suppliers to plants, plants to centres, centres to cafés and to countries.',
    columns: [c('lane_id', 'int', 'Lane id.'), c('from_kind', 'text', 'supplier, plant or dc.', { values: ['supplier', 'plant', 'dc'] }), c('from_id', 'int', 'Origin id of that kind.'), c('to_kind', 'text', 'plant, dc, cafe or country.', { values: ['plant', 'dc', 'cafe', 'country'] }), c('to_id', 'text', 'Destination id of that kind (a country code for parcels).'), c('mode', 'text', 'Mode.', { values: ['sea', 'truck', 'rail', 'air', 'parcel'] }), c('km', 'int', 'Great-circle kilometres.'), c('transit_days', 'int', 'Days in transit.'), c('cost_usd_cents_per_kg', 'money', 'Cost a kilogram, US cents.'), c('valid_from', 'date', 'First day.'), c('valid_to', 'date', 'Last day.', { nullable: true })],
  },
  // ------------------------------------------------------------- people
  {
    name: 'customers', group: 'people', grain: 'an identified customer (a loyalty member or an online account)', key: ['customer_id'], about: 'Customers with fictional personal data (names drawn from lists, emails at example domains, phones in ranges reserved for fiction). When they stop buying is truth: truth_customers.',
    columns: [c('customer_id', 'int', 'Customer id.'), c('uuid', 'text', 'Time-ordered UUID (v7) from when they joined.'), ref('home_cafe_id', 'cafes.cafe_id', 'Their café, empty for an online customer.', true), ref('country_code', 'countries.country_code', 'Country.'), ref('city_id', 'cities.city_id', 'City.'), c('name', 'text', 'Full name as written in their culture.', { pii: true }), c('name_latin', 'text', 'Name in Latin letters without accents.', { pii: true }), c('email', 'text', 'Email address (example domains).', { pii: true }), c('phone', 'text', 'Phone number (fictional ranges).', { pii: true }), c('birth_year', 'int', 'Year of birth.', { pii: true }), c('street', 'text', 'Street address.', { pii: true }), c('postal_code', 'text', 'Postal code (may start with 0: keep as text).', { pii: true }), c('lat', 'decimal(4)', 'Home location, rounded.', { pii: true }), c('lng', 'decimal(4)', 'Home location, rounded.', { pii: true }), c('segment', 'text', 'smaltbi’s segments.', { values: ['Consumer', 'Small Business', 'Corporate'] }), c('joined_on', 'date', 'First day as a customer.'), c('member', 'bool', 'In the loyalty programme.'), c('marketing_consent', 'bool', 'Agreed to marketing.'), c('language', 'text', 'Preferred language.'), ref('referred_by', 'customers.customer_id', 'Who referred them (from March 2025).', true)],
  },
  {
    name: 'accounts', group: 'people', grain: 'a wholesale account', key: ['account_id'], about: 'Offices, hotels, restaurants, independent cafés, grocers, universities and lounges; the biggest have private labels.',
    columns: [c('account_id', 'int', 'Account id, largest first.'), c('code', 'text', 'Code.'), c('name', 'text', 'Name (fictional).'), c('kind', 'text', 'Kind.', { values: ['office', 'hotel', 'restaurant', 'independent café', 'grocer', 'university', 'lounge'] }), c('segment', 'text', 'Segment.', { values: ['Consumer', 'Small Business', 'Corporate'] }), ref('country_code', 'countries.country_code', 'Country.'), ref('city_id', 'cities.city_id', 'City.'), c('opened_on', 'date', 'First day.'), c('closed_on', 'date', 'Last day.', { nullable: true }), c('discount', 'decimal(2)', 'Share off list.'), c('payment_terms', 'text', 'Terms.', { values: ['net 15', 'net 30', 'net 60'] }), ref('account_manager_id', 'employees.employee_id', 'Account manager.', true), c('credit_limit', 'money', 'Credit limit, minor units of the country’s currency.')],
  },
  {
    name: 'employees', group: 'people', grain: 'a person employed', key: ['employee_id'], about: 'Employees from a year before the window (fictional).',
    columns: [c('employee_id', 'int', 'Employee id.'), c('code', 'text', 'Code.'), c('name', 'text', 'Name.', { pii: true }), c('email', 'text', 'Work email (example domain).', { pii: true }), c('hired_on', 'date', 'First day.'), c('left_on', 'date', 'Last day.', { nullable: true }), ref('country_code', 'countries.country_code', 'Country of work.'), c('birth_year', 'int', 'Year of birth.', { pii: true })],
  },
  {
    name: 'employee_roles', group: 'people', grain: 'a stretch of a career', key: ['employee_id', 'valid_from'], about: 'Title, site and manager over time: the org chart as it was on any day (Canada’s directors change on 2024-01-01).',
    columns: [ref('employee_id', 'employees.employee_id', 'Employee.'), c('title', 'text', 'Title.'), c('department', 'text', 'Department.'), c('site_kind', 'text', 'hq, cafe, plant or dc.', { values: ['hq', 'cafe', 'plant', 'dc'] }), c('site_id', 'int', 'Site id of that kind.', { nullable: true }), ref('manager_id', 'employees.employee_id', 'Manager.', true), c('valid_from', 'date', 'First day.'), c('valid_to', 'date', 'Last day.', { nullable: true }), c('salary', 'money', 'Yearly salary, minor units.', { sensitive: true }), ref('currency_code', 'currencies.currency_code', 'Salary currency.')],
  },
  {
    name: 'subscriptions', group: 'people', grain: 'a subscription', key: ['subscription_id'], about: 'Coffee and tea subscriptions: a SKU every two or four weeks until cancelled.',
    columns: [c('subscription_id', 'int', 'Subscription id.'), ref('customer_id', 'customers.customer_id', 'Customer.'), ref('product_id', 'products.product_id', 'The subscription product.'), ref('sku_id', 'skus.sku_id', 'What each delivery is.'), c('every_weeks', 'int', '2 or 4.'), c('started_on', 'date', 'First day.'), c('ended_on', 'date', 'Last day.', { nullable: true })],
  },
  // ------------------------------------------------------------- sales
  {
    name: 'orders', group: 'sales', grain: 'an order: a café ticket, an online order or a wholesale order', key: ['order_id'], partition: 'month', about: 'Every sale. Totals are the sums of the lines; tax is added on top in the United States and Canada and included elsewhere.',
    columns: [c('order_id', 'int', 'Order id: days since 2008 × 10¹⁰ + place × 10⁵ + sequence (a café id; 10000 + country for online, 20000 + country for subscriptions, 30000 + account for wholesale); under 2⁵³.'), c('order_number', 'text', 'The number on the receipt.'), c('channel', 'text', 'Channel.', { values: ['cafe', 'online', 'wholesale'] }), ref('cafe_id', 'cafes.cafe_id', 'Café (café tickets).', true), ref('customer_id', 'customers.customer_id', 'Customer, empty for an anonymous café ticket.', true), ref('account_id', 'accounts.account_id', 'Wholesale account.', true), ref('subscription_id', 'subscriptions.subscription_id', 'Subscription delivery.', true), ref('country_code', 'countries.country_code', 'Country of sale.'), ref('currency_code', 'currencies.currency_code', 'Currency.'), c('ordered_at', 'timestamp', 'When, UTC.'), c('ordered_local', 'local', 'The local wall clock (across daylight-saving changes, an hour repeats or is skipped).'), c('time_zone', 'text', 'IANA zone of ordered_local.'), c('payment', 'text', 'Payment method.', { values: ['card', 'cash', 'mobile', 'invoice', 'gift card'] }), ref('dc_id', 'distribution_centres.dc_id', 'Centre that fulfils it (online and wholesale).', true), c('shipped_on', 'date', 'Shipped (online and wholesale).', { nullable: true }), c('delivered_on', 'date', 'Delivered (online and wholesale).', { nullable: true }), c('items', 'int', 'Lines.'), c('subtotal', 'money', 'List value of the lines, minor units.'), c('discount', 'money', 'Discounts, minor units.'), c('tax', 'money', 'Tax, minor units (added or included).'), c('total', 'money', 'What the customer paid, minor units.')],
  },
  {
    name: 'order_lines', group: 'sales', grain: 'a line of an order', key: ['order_id', 'line_no'], partition: 'month', about: 'What each order bought.',
    columns: [ref('order_id', 'orders.order_id', 'Order.'), c('line_no', 'int', 'Line number from 1.'), ref('sku_id', 'skus.sku_id', 'SKU.'), c('qty', 'int', 'Units.'), c('unit_price', 'money', 'List price a unit, minor units.'), c('discount', 'money', 'Discount on the line, minor units.'), c('net', 'money', 'qty × unit_price − discount.'), c('tax', 'money', 'Tax on the line (added or included in net).'), ref('promo_id', 'promotions.promo_id', 'Promotion.', true), c('cost_usd_cents', 'money', 'Standard cost of the units, US cents.')],
  },
  {
    name: 'returns', group: 'sales', grain: 'a return of (part of) a line', key: ['return_id'], partition: 'month', about: 'Returns and refunds; recall returns from September 2024.',
    columns: [c('return_id', 'int', 'Return id.'), ref('order_id', 'orders.order_id', 'Order.'), c('line_no', 'int', 'Line.'), c('returned_on', 'date', 'Day received.'), c('qty', 'int', 'Units.'), c('reason', 'text', 'Reason.', { values: ['damaged', 'defective', 'not as described', 'changed mind', 'wrong item', 'recall', 'late'] }), c('refund', 'money', 'Refund, minor units.'), c('restocked', 'bool', 'Went back into stock.')],
  },
  {
    name: 'reviews', group: 'sales', grain: 'a review', key: ['review_id'], about: 'Product reviews (generated text; a few in the customer’s own language; a few with text that tries to instruct a model, flagged in truth_reviews).',
    columns: [c('review_id', 'int', 'Review id.'), ref('product_id', 'products.product_id', 'Product.'), ref('customer_id', 'customers.customer_id', 'Customer.'), ref('order_id', 'orders.order_id', 'Order.'), c('reviewed_on', 'date', 'Day.'), c('rating', 'int', '1 to 5 stars.'), c('title', 'text', 'Title.'), c('body', 'text', 'Text.'), c('language', 'text', 'Language.'), c('helpful_votes', 'int', 'Votes.')],
  },
  // ------------------------------------------------------------- operations
  {
    name: 'work_orders', group: 'operations', grain: 'a week’s production of an item at a plant', key: ['work_order_id'], about: 'Production.',
    columns: [c('work_order_id', 'int', 'Work order id.'), ref('plant_id', 'plants.plant_id', 'Plant.'), ref('item_id', 'items.item_id', 'Item.'), c('week_of', 'date', 'Monday of the week.'), c('qty_planned', 'int', 'Planned units.'), c('qty_good', 'int', 'Good units.'), c('qty_scrap', 'int', 'Scrapped units.'), c('minutes', 'int', 'Capability minutes used.')],
  },
  {
    name: 'purchase_orders', group: 'operations', grain: 'a purchase', key: ['po_id'], about: 'What plants and centres buy: green coffee, tea, materials, components, packaging, finished goods; late in a disruption.',
    columns: [c('po_id', 'int', 'Purchase order id.'), ref('supplier_id', 'suppliers.supplier_id', 'Supplier.'), c('ship_to_kind', 'text', 'plant or dc.', { values: ['plant', 'dc'] }), c('ship_to_id', 'int', 'Plant or centre id.'), ref('item_id', 'items.item_id', 'Item.'), c('qty', 'decimal(3)', 'Quantity, item units.'), c('unit_cost_usd_cents', 'money', 'Price a unit, US cents.'), c('ordered_on', 'date', 'Ordered.'), c('expected_on', 'date', 'Promised.'), c('received_on', 'date', 'Received, empty if not yet.', { nullable: true })],
  },
  {
    name: 'shipments', group: 'operations', grain: 'a shipment', key: ['shipment_id'], partition: 'month', about: 'Online and wholesale deliveries, café replenishment and plant-to-centre transfers. What was ordered or made in the window is followed to the end: a shipment can ship and arrive after the window’s last day (days for parcels and trucks, weeks for transfers by sea), as an extract taken later would show.',
    columns: [c('shipment_id', 'int', 'Shipment id.'), c('kind', 'text', 'Kind.', { values: ['customer', 'replenishment', 'transfer'] }), ref('order_id', 'orders.order_id', 'Order (customer shipments).', true), c('from_kind', 'text', 'plant or dc.', { values: ['plant', 'dc'] }), c('from_id', 'int', 'Origin.'), c('to_kind', 'text', 'dc, cafe or customer.', { values: ['dc', 'cafe', 'customer'] }), c('to_id', 'int', 'Destination (a customer or an account for customer shipments).', { nullable: true }), c('mode', 'text', 'Mode.', { values: ['sea', 'truck', 'rail', 'air', 'parcel'] }), c('carrier', 'text', 'Carrier (fictional).'), c('shipped_on', 'date', 'Shipped.'), c('expected_on', 'date', 'Promised.'), c('delivered_on', 'date', 'Delivered.'), c('weight_kg', 'decimal(3)', 'Weight, kg.'), c('cost_usd_cents', 'money', 'Cost, US cents.')],
  },
  {
    name: 'inventory', group: 'operations', grain: 'a SKU at a centre on a snapshot day', key: ['snapshot_on', 'dc_id', 'sku_id'], partition: 'month', about: 'Stock on hand (a semi-additive measure: sum over centres, never over days).',
    columns: [c('snapshot_on', 'date', 'Snapshot day.'), ref('dc_id', 'distribution_centres.dc_id', 'Centre.'), ref('sku_id', 'skus.sku_id', 'SKU.'), c('on_hand', 'int', 'Units on hand.'), c('on_order', 'int', 'Units on order.')],
  },
  {
    name: 'events', group: 'reference', grain: 'a story event', key: ['event_id'], about: 'The story: what happened, when, and where to see it.',
    columns: [c('event_id', 'text', 'Event id.'), c('kind', 'text', 'Kind.'), c('title', 'text', 'Title.'), c('starts_on', 'date', 'First day.'), c('ends_on', 'date', 'Last day.', { nullable: true }), c('effect', 'text', 'What changes.'), c('seen_in', 'json', 'Tables that show it, a list.')],
  },
  // ------------------------------------------------------------- truth
  {
    name: 'truth_products', group: 'truth', grain: 'a product', key: ['product_id'], about: 'Hidden truth: each product’s lifecycle profile and parameters.',
    columns: [ref('product_id', 'products.product_id', 'Product.'), c('profile', 'text', 'Lifecycle profile.', { values: ['evergreen', 'middling', 'decline', 'slowburn', 'hit', 'flop', 'fad', 'harvest', 'limited', 'successor'] }), c('popularity', 'decimal(4)', 'Relative demand within its leaf.'), c('quality', 'decimal(3)', '0 to 1.'), c('level', 'decimal(3)', 'Level once ramped.'), c('drift', 'decimal(3)', 'Change a year.'), c('trigger_on', 'date', 'A hit’s or fad’s moment.', { nullable: true }), c('peak', 'decimal(2)', 'Times its level at the peak.', { nullable: true })],
  },
  {
    name: 'truth_customers', group: 'truth', grain: 'a customer', key: ['customer_id'], about: 'Hidden truth: behaviour cluster, when they stop buying, rates, and what they did when their café closed.',
    columns: [ref('customer_id', 'customers.customer_id', 'Customer.'), c('cluster', 'text', 'Behaviour cluster.', { values: ['daily regular', 'weekend treat', 'home brewer', 'tea lover', 'gear enthusiast', 'gifter'] }), c('left_on', 'date', 'Last day they buy.', { nullable: true }), c('cafe_visits_per_week', 'decimal(3)', 'Visits a week at their peak.'), c('online_orders_per_year', 'decimal(3)', 'Online orders a year at their peak.'), c('fate', 'text', 'If their café closes.', { values: ['follows', 'online', 'leaves'] })],
  },
  {
    name: 'truth_demand', group: 'truth', grain: 'a product in a country and channel on a day (or week, at L and XL)', key: ['day', 'product_id', 'country_code', 'channel'], partition: 'month', about: 'What the model expected, what sold and what was lost to stock-outs: the forecasting ground truth.',
    columns: [c('day', 'date', 'The day (Monday of the week at L and XL).'), ref('product_id', 'products.product_id', 'Product.'), ref('country_code', 'countries.country_code', 'Country.'), c('channel', 'text', 'Channel.', { values: ['cafe', 'online', 'wholesale'] }), c('expected_units', 'decimal(3)', 'Units the model expected.'), c('sold_units', 'int', 'Units sold.'), c('lost_units', 'int', 'Units wanted but out of stock.'), c('revenue_usd_cents', 'money', 'Net revenue, US cents at the day’s rate.')],
  },
  {
    name: 'truth_daily', group: 'truth', grain: 'a product in a channel on a day', key: ['day', 'product_id', 'channel'], partition: 'month', about: 'The daily series every country together: expected, sold and lost units (the forecasting view’s target and truth).',
    columns: [c('day', 'date', 'The day.'), ref('product_id', 'products.product_id', 'Product.'), c('channel', 'text', 'Channel.', { values: ['cafe', 'online', 'wholesale'] }), c('expected_units', 'decimal(3)', 'Units the model expected.'), c('sold_units', 'int', 'Units sold.'), c('lost_units', 'int', 'Units wanted but out of stock.')],
  },
  {
    name: 'truth_reviews', group: 'truth', grain: 'a review line flagged', key: ['order_id', 'line_no'], about: 'Reviews whose text tries to instruct a model reading them (for smaltai’s defences): which, and what they try.',
    columns: [ref('order_id', 'orders.order_id', 'Order the review is about.'), c('line_no', 'int', 'Line.'), c('flag', 'text', 'What kind.', { values: ['injection'] }), c('detail', 'text', 'What the text tries.')],
  },
];

export const TABLE_BY_NAME: Record<string, Table> = Object.fromEntries(TABLES.map((t) => [t.name, t]));

/** SQL DDL in SQLite's dialect (smaltql reads it): tables in foreign-key order, with keys and foreign keys. */
export function ddl(tables: readonly Table[] = TABLES): string {
  const sqlType = (t: ColumnType): string => (t === 'int' || t === 'money' || t === 'bool' ? 'INTEGER' : t.startsWith('decimal') ? 'REAL' : 'TEXT');
  const out: string[] = ['-- Smalt Coffee & Tea: generated by smaltset. Sample data only.', ''];
  for (const t of tables) {
    const lines = t.columns.map((col) => `  ${col.name} ${sqlType(col.type)}${col.nullable ? '' : ' NOT NULL'}`);
    lines.push(`  PRIMARY KEY (${t.key.join(', ')})`);
    for (const col of t.columns) {
      if (!col.ref) continue;
      const [rt, rc] = col.ref.split('.');
      if (!tables.some((x) => x.name === rt)) continue;
      const target = tables.find((x) => x.name === rt)!;
      // A foreign key only to a whole key: references to part of a composite key are documented, not declared.
      if (target.key.length === 1 && target.key[0] === rc) lines.push(`  FOREIGN KEY (${col.name}) REFERENCES ${rt}(${rc})`);
    }
    out.push(`-- ${t.about}`, `CREATE TABLE ${t.name} (`, lines.join(',\n'), ');', '');
  }
  return out.join('\n');
}
