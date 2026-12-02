/**
 * What Smalt Coffee & Tea buys: green coffee by origin, tea and botanicals by origin, the materials and components its
 * plants make equipment and glassware from, packaging, and what its cafés use.
 *
 * Origins are real coffee and tea regions with a town near where the crop is gathered; harvest months, flavour scores and
 * price premiums are approximate, written from general knowledge for a generator to reason with, not trade data. A
 * green coffee's flavour scores (0 to 10) are what a blending model constrains; its harvest months decide when fresh
 * crop arrives (and when a single origin can be sold at all).
 */

export interface Place {
  /** The town or city nearest the source, as a supplier's address. */
  city: string;
  country: string;
  countryName: string;
  lat: number;
  lng: number;
}

export interface CoffeeOrigin extends Place {
  id: string;
  /** The growing region, as a product name says it. */
  region: string;
  species: 'arabica' | 'robusta';
  process: 'washed' | 'natural' | 'honey' | 'pulped natural' | 'wet-hulled';
  altitude: number;
  /** Main harvest, first and last month (1 to 12; a window may wrap the year). */
  harvest: [number, number];
  /** Premium over the green coffee index, US dollars a kilogram (robusta below it). */
  premium: number;
  acidity: number;
  body: number;
  sweetness: number;
  bitterness: number;
  notes: readonly string[];
}

const co = (id: string, region: string, city: string, country: string, countryName: string, lat: number, lng: number, species: CoffeeOrigin['species'], process: CoffeeOrigin['process'], altitude: number, harvest: [number, number], premium: number, [acidity, body, sweetness, bitterness]: [number, number, number, number], notes: string[]): CoffeeOrigin => ({ id, region, city, country, countryName, lat, lng, species, process, altitude, harvest, premium, acidity, body, sweetness, bitterness, notes });

export const COFFEE_ORIGINS: CoffeeOrigin[] = [
  co('ETH-YIR', 'Yirgacheffe', 'Yirgacheffe', 'ET', 'Ethiopia', 6.162, 38.205, 'arabica', 'washed', 1900, [10, 1], 3.2, [9, 4, 7, 2], ['jasmine', 'bergamot', 'lemon']),
  co('ETH-SID', 'Sidama', 'Hawassa', 'ET', 'Ethiopia', 7.062, 38.476, 'arabica', 'natural', 1800, [10, 1], 2.6, [8, 5, 8, 2], ['blueberry', 'cocoa', 'red wine']),
  co('COL-HUI', 'Huila', 'Pitalito', 'CO', 'Colombia', 1.853, -76.051, 'arabica', 'washed', 1600, [9, 12], 1.8, [7, 6, 7, 3], ['caramel', 'red fruit', 'panela']),
  co('BRA-CER', 'Cerrado Mineiro', 'Patrocínio', 'BR', 'Brazil', -18.944, -46.993, 'arabica', 'natural', 1000, [5, 9], 0.6, [4, 8, 7, 5], ['chocolate', 'hazelnut', 'brown sugar']),
  co('GTM-ANT', 'Antigua', 'Antigua Guatemala', 'GT', 'Guatemala', 14.557, -90.733, 'arabica', 'washed', 1600, [12, 3], 1.9, [7, 7, 6, 4], ['dark chocolate', 'spice', 'smoke']),
  co('VNM-DAK', 'Đắk Lắk', 'Buôn Ma Thuột', 'VN', 'Vietnam', 12.667, 108.038, 'robusta', 'natural', 500, [11, 1], -1.2, [2, 9, 3, 8], ['dark chocolate', 'earth', 'toasted grain']),
  co('KEN-NYE', 'Nyeri', 'Nyeri', 'KE', 'Kenya', -0.42, 36.95, 'arabica', 'washed', 1700, [10, 12], 3.4, [9, 6, 6, 3], ['blackcurrant', 'grapefruit', 'tomato']),
  co('COL-NAR', 'Nariño', 'Pasto', 'CO', 'Colombia', 1.214, -77.281, 'arabica', 'washed', 1900, [4, 6], 2.4, [8, 5, 7, 2], ['citrus', 'honey', 'florals']),
  co('BRA-SUL', 'Sul de Minas', 'Varginha', 'BR', 'Brazil', -21.551, -45.43, 'arabica', 'pulped natural', 1100, [5, 9], 0.7, [5, 7, 7, 4], ['hazelnut', 'cocoa', 'caramel']),
  co('CRI-TAR', 'Tarrazú', 'San Marcos de Tarrazú', 'CR', 'Costa Rica', 9.661, -84.021, 'arabica', 'honey', 1700, [11, 3], 2.3, [8, 5, 8, 2], ['honey', 'orange', 'brown sugar']),
  co('IDN-GAY', 'Aceh Gayo', 'Takengon', 'ID', 'Indonesia', 4.624, 96.843, 'arabica', 'wet-hulled', 1400, [10, 12], 1.6, [3, 9, 5, 5], ['cedar', 'earth', 'dark chocolate']),
  co('GTM-HUE', 'Huehuetenango', 'Huehuetenango', 'GT', 'Guatemala', 15.319, -91.471, 'arabica', 'washed', 1800, [1, 4], 2.1, [8, 6, 7, 3], ['stone fruit', 'red wine', 'cocoa']),
  co('RWA-HUY', 'Huye', 'Huye', 'RW', 'Rwanda', -2.597, 29.739, 'arabica', 'washed', 1750, [3, 7], 2.2, [7, 5, 7, 2], ['red apple', 'black tea', 'orange']),
  co('HND-MAR', 'Marcala', 'Marcala', 'HN', 'Honduras', 14.157, -88.034, 'arabica', 'washed', 1500, [11, 3], 1.2, [6, 6, 6, 4], ['toffee', 'apricot', 'almond']),
  co('PER-CAJ', 'Cajamarca', 'Cajamarca', 'PE', 'Peru', -7.164, -78.512, 'arabica', 'washed', 1750, [5, 9], 1.1, [6, 6, 6, 3], ['milk chocolate', 'almond', 'plum']),
  co('MEX-CHI', 'Chiapas', 'Tapachula', 'MX', 'Mexico', 14.906, -92.264, 'arabica', 'washed', 1300, [11, 3], 1.0, [6, 6, 6, 4], ['cocoa', 'walnut', 'mild citrus']),
  co('PNG-EHL', 'Eastern Highlands', 'Goroka', 'PG', 'Papua New Guinea', -6.083, 145.386, 'arabica', 'washed', 1600, [4, 9], 1.3, [6, 7, 6, 3], ['tropical fruit', 'cocoa', 'herbs']),
  co('IND-KAR', 'Chikkamagaluru', 'Chikkamagaluru', 'IN', 'India', 13.315, 75.775, 'arabica', 'washed', 1200, [11, 2], 0.9, [4, 8, 5, 5], ['spice', 'cocoa', 'earth']),
];

export type TeaType = 'black' | 'green' | 'oolong' | 'white' | 'herbal' | 'tencha';

export interface TeaOrigin extends Place {
  id: string;
  region: string;
  type: TeaType;
  /** The months its best (or only) harvest comes in. */
  harvest: [number, number];
  /** US dollars a kilogram, as bought. */
  price: number;
  notes: readonly string[];
}

const te = (id: string, region: string, city: string, country: string, countryName: string, lat: number, lng: number, type: TeaType, harvest: [number, number], price: number, notes: string[]): TeaOrigin => ({ id, region, city, country, countryName, lat, lng, type, harvest, price, notes });

export const TEA_ORIGINS: TeaOrigin[] = [
  te('IND-ASM', 'Assam', 'Dibrugarh', 'IN', 'India', 27.472, 94.912, 'black', [5, 6], 9, ['malt', 'robust']),
  te('LKA-NUW', 'Nuwara Eliya', 'Nuwara Eliya', 'LK', 'Sri Lanka', 6.949, 80.789, 'black', [1, 3], 12, ['citrus', 'bright']),
  te('JPN-SHZ', 'Shizuoka', 'Shizuoka', 'JP', 'Japan', 34.976, 138.383, 'green', [4, 5], 38, ['grassy', 'umami']),
  te('ZAF-CLW', 'Cederberg', 'Clanwilliam', 'ZA', 'South Africa', -32.179, 18.892, 'herbal', [1, 4], 7, ['honey', 'vanilla']),
  te('IND-DAR', 'Darjeeling', 'Darjeeling', 'IN', 'India', 27.036, 88.263, 'black', [3, 4], 48, ['muscatel', 'florals']),
  te('KEN-KER', 'Kericho', 'Kericho', 'KE', 'Kenya', -0.368, 35.283, 'black', [1, 12], 4, ['brisk', 'coppery']),
  te('CHN-HAN', 'West Lake', 'Hangzhou', 'CN', 'China', 30.274, 120.155, 'green', [3, 4], 55, ['chestnut', 'sweet']),
  te('JPN-UJI', 'Uji', 'Uji', 'JP', 'Japan', 34.884, 135.8, 'tencha', [5, 5], 90, ['umami', 'sweet cream']),
  te('CHN-FUD', 'Fuding', 'Fuding', 'CN', 'China', 27.324, 120.2, 'white', [3, 4], 45, ['honey', 'melon']),
  te('TWN-LUG', 'Lugu', 'Lugu', 'TW', 'Taiwan', 23.746, 120.753, 'oolong', [4, 5], 50, ['orchid', 'butter']),
  te('CHN-ANX', 'Anxi', 'Anxi', 'CN', 'China', 25.056, 118.186, 'oolong', [4, 5], 35, ['orchid', 'cream']),
  te('EGY-FAY', 'Faiyum', 'Faiyum', 'EG', 'Egypt', 29.308, 30.842, 'herbal', [3, 5], 8, ['apple', 'hay']),
  te('NPL-ILM', 'Ilam', 'Ilam', 'NP', 'Nepal', 26.911, 87.927, 'black', [3, 5], 30, ['honey', 'apricot']),
  te('CHN-YUN', 'Pu’er', 'Pu’er', 'CN', 'China', 22.789, 100.974, 'black', [3, 5], 20, ['earth', 'dried date']),
];

export interface Botanical extends Place {
  id: string;
  name: string;
  /** US dollars a kilogram. */
  price: number;
  harvest: [number, number];
}

export const BOTANICALS: Botanical[] = [
  { id: 'BT-BERG', name: 'Bergamot oil', city: 'Reggio Calabria', country: 'IT', countryName: 'Italy', lat: 38.111, lng: 15.647, price: 120, harvest: [11, 3] },
  { id: 'BT-CARD', name: 'Green cardamom', city: 'Cobán', country: 'GT', countryName: 'Guatemala', lat: 15.47, lng: -90.371, price: 25, harvest: [8, 1] },
  { id: 'BT-CINN', name: 'Ceylon cinnamon', city: 'Galle', country: 'LK', countryName: 'Sri Lanka', lat: 6.033, lng: 80.217, price: 12, harvest: [1, 12] },
  { id: 'BT-GING', name: 'Dried ginger', city: 'Kochi', country: 'IN', countryName: 'India', lat: 9.931, lng: 76.267, price: 9, harvest: [12, 3] },
  { id: 'BT-VAN', name: 'Vanilla bean', city: 'Antalaha', country: 'MG', countryName: 'Madagascar', lat: -14.9, lng: 50.278, price: 300, harvest: [6, 9] },
  { id: 'BT-MINT', name: 'Spearmint', city: 'Meknes', country: 'MA', countryName: 'Morocco', lat: 33.895, lng: -5.555, price: 6, harvest: [5, 9] },
  { id: 'BT-HIBI', name: 'Hibiscus', city: 'Aswan', country: 'EG', countryName: 'Egypt', lat: 24.089, lng: 32.899, price: 7, harvest: [10, 12] },
  { id: 'BT-JASM', name: 'Jasmine blossom', city: 'Fuzhou', country: 'CN', countryName: 'China', lat: 26.074, lng: 119.296, price: 40, harvest: [6, 8] },
];

/** A thing bought by unit of measure: a material, a component, packaging, a café supply. */
export interface Supply {
  id: string;
  name: string;
  kind: 'material' | 'component' | 'packaging' | 'cafe';
  uom: 'kg' | 'ea' | 'l';
  /** US cents a unit around 2022. */
  cost: number;
  /** Where its suppliers are (cities of the sourcing list), or `local` for each café's own town. */
  from: readonly string[];
}

export const SUPPLIES: Supply[] = [
  { id: 'RM-STAINLESS', name: 'Stainless steel sheet', kind: 'material', uom: 'kg', cost: 420, from: ['CN-NINGBO', 'DE-STUTTG'] },
  { id: 'RM-ABS', name: 'ABS pellets', kind: 'material', uom: 'kg', cost: 260, from: ['CN-DONGGU', 'MX-QUERET'] },
  { id: 'RM-BRASS', name: 'Brass rod', kind: 'material', uom: 'kg', cost: 890, from: ['IT-MILANO', 'DE-STUTTG'] },
  { id: 'RM-GLASS', name: 'Soda-lime glass batch', kind: 'material', uom: 'kg', cost: 90, from: ['DE-LEIPZI', 'CZ-NOVYBO'] },
  { id: 'RM-BORO', name: 'Borosilicate glass batch', kind: 'material', uom: 'kg', cost: 210, from: ['DE-LEIPZI', 'CZ-NOVYBO'] },
  // One refinery: when it stops, every smalt-blue piece stops with it.
  { id: 'RM-COBALT', name: 'Cobalt oxide', kind: 'material', uom: 'kg', cost: 6200, from: ['FI-KOKKOL'] },
  { id: 'RM-CLAY', name: 'Stoneware clay body', kind: 'material', uom: 'kg', cost: 60, from: ['JP-SETO'] },
  { id: 'RM-GLAZE', name: 'Glaze', kind: 'material', uom: 'kg', cost: 480, from: ['JP-SETO'] },
  { id: 'CP-BURR', name: 'Conical burr set', kind: 'component', uom: 'ea', cost: 1450, from: ['DE-STUTTG', 'TW-TAIPEI'] },
  { id: 'CP-MOTOR', name: 'Grinder motor', kind: 'component', uom: 'ea', cost: 1100, from: ['CN-SHENZH'] },
  { id: 'CP-HEAT', name: 'Heating element', kind: 'component', uom: 'ea', cost: 380, from: ['CN-SHENZH', 'CN-NINGBO'] },
  { id: 'CP-THERM', name: 'Thermostat', kind: 'component', uom: 'ea', cost: 160, from: ['CN-SHENZH'] },
  { id: 'CP-PCB', name: 'Control board', kind: 'component', uom: 'ea', cost: 410, from: ['CN-SHENZH', 'TW-TAIPEI'] },
  { id: 'CP-RADIO', name: 'Wireless module', kind: 'component', uom: 'ea', cost: 520, from: ['TW-TAIPEI'] },
  { id: 'CP-PUMP', name: 'Vibration pump', kind: 'component', uom: 'ea', cost: 2400, from: ['IT-MILANO'] },
  { id: 'CP-GROUP', name: 'Group head', kind: 'component', uom: 'ea', cost: 3800, from: ['IT-MILANO'] },
  { id: 'CP-MESH', name: 'Mesh filter', kind: 'component', uom: 'ea', cost: 90, from: ['CN-NINGBO'] },
  { id: 'CP-GASKET', name: 'Silicone gasket', kind: 'component', uom: 'ea', cost: 30, from: ['CN-DONGGU'] },
  { id: 'CP-CORD-US', name: 'Power cord, type A/B', kind: 'component', uom: 'ea', cost: 190, from: ['MX-QUERET', 'CN-SHENZH'] },
  { id: 'CP-CORD-EU', name: 'Power cord, type C/F', kind: 'component', uom: 'ea', cost: 190, from: ['CN-SHENZH', 'PL-WROCLA'] },
  { id: 'CP-CORD-CH', name: 'Power cord, type J', kind: 'component', uom: 'ea', cost: 240, from: ['CN-SHENZH'] },
  { id: 'CP-CORD-UK', name: 'Power cord, type G', kind: 'component', uom: 'ea', cost: 210, from: ['CN-SHENZH'] },
  { id: 'CP-CORD-AU', name: 'Power cord, type I', kind: 'component', uom: 'ea', cost: 210, from: ['CN-SHENZH'] },
  { id: 'PK-BAG-S', name: 'Valve bag, 250 g / 12 oz', kind: 'packaging', uom: 'ea', cost: 18, from: ['PL-WROCLA', 'MX-QUERET'] },
  { id: 'PK-BAG-M', name: 'Valve bag, 500 g / 2 lb', kind: 'packaging', uom: 'ea', cost: 26, from: ['PL-WROCLA', 'MX-QUERET'] },
  { id: 'PK-BAG-L', name: 'Valve bag, 1 kg', kind: 'packaging', uom: 'ea', cost: 34, from: ['PL-WROCLA', 'MX-QUERET'] },
  { id: 'PK-BAG-XL', name: 'Valve bag, 2 kg', kind: 'packaging', uom: 'ea', cost: 48, from: ['PL-WROCLA', 'MX-QUERET'] },
  { id: 'PK-TIN', name: 'Tea tin, 50 g', kind: 'packaging', uom: 'ea', cost: 55, from: ['PL-WROCLA', 'CN-NINGBO'] },
  { id: 'PK-POUCH', name: 'Pouch, 100 g', kind: 'packaging', uom: 'ea', cost: 14, from: ['PL-WROCLA'] },
  { id: 'PK-TEABAG', name: 'Filter paper, one bag', kind: 'packaging', uom: 'ea', cost: 1, from: ['PL-WROCLA'] },
  { id: 'PK-CAPSULE', name: 'Capsule shell and lid', kind: 'packaging', uom: 'ea', cost: 4, from: ['PL-WROCLA', 'CN-DONGGU'] },
  { id: 'PK-DRIPBAG', name: 'Drip bag filter', kind: 'packaging', uom: 'ea', cost: 3, from: ['JP-SETO', 'PL-WROCLA'] },
  { id: 'PK-BOX', name: 'Retail box', kind: 'packaging', uom: 'ea', cost: 22, from: ['PL-WROCLA', 'MX-QUERET'] },
  { id: 'PK-BOTTLE', name: 'Glass bottle, 330 ml', kind: 'packaging', uom: 'ea', cost: 21, from: ['MX-MONTER', 'DE-LEIPZI'] },
  { id: 'PK-BOTTLE-L', name: 'Glass bottle, 1 l', kind: 'packaging', uom: 'ea', cost: 38, from: ['MX-MONTER', 'DE-LEIPZI'] },
  { id: 'PK-JAR', name: 'Glass jar, 100 g', kind: 'packaging', uom: 'ea', cost: 24, from: ['DE-LEIPZI'] },
  { id: 'PK-CARTON', name: 'Equipment carton', kind: 'packaging', uom: 'ea', cost: 140, from: ['MX-QUERET', 'CN-DONGGU'] },
  { id: 'PK-GIFTBOX', name: 'Gift box', kind: 'packaging', uom: 'ea', cost: 260, from: ['PT-PORTO', 'PL-WROCLA'] },
  { id: 'CS-MILK', name: 'Whole milk', kind: 'cafe', uom: 'l', cost: 110, from: ['local'] },
  { id: 'CS-OATMILK', name: 'Oat drink', kind: 'cafe', uom: 'l', cost: 210, from: ['local'] },
  { id: 'CS-SYRUP', name: 'Syrup', kind: 'cafe', uom: 'l', cost: 640, from: ['local'] },
  { id: 'CS-CUP', name: 'Cup with lid', kind: 'cafe', uom: 'ea', cost: 9, from: ['local'] },
  { id: 'CS-PASTRY', name: 'Pastry from the bakery', kind: 'cafe', uom: 'ea', cost: 120, from: ['local'] },
  { id: 'CS-SANDWICH', name: 'Sandwich from the kitchen', kind: 'cafe', uom: 'ea', cost: 310, from: ['local'] },
];

export const SUPPLY_BY_ID: Record<string, Supply> = Object.fromEntries(SUPPLIES.map((s) => [s.id, s]));

/** Where materials, components and packaging come from: cities with no café, many in countries the company only buys
 * from. */
export const SOURCING: (Place & { id: string })[] = [
  { id: 'CN-SHENZH', city: 'Shenzhen', country: 'CN', countryName: 'China', lat: 22.543, lng: 114.058 },
  { id: 'CN-DONGGU', city: 'Dongguan', country: 'CN', countryName: 'China', lat: 23.021, lng: 113.752 },
  { id: 'CN-NINGBO', city: 'Ningbo', country: 'CN', countryName: 'China', lat: 29.868, lng: 121.544 },
  { id: 'TW-TAIPEI', city: 'Taipei', country: 'TW', countryName: 'Taiwan', lat: 25.033, lng: 121.565 },
  { id: 'IT-MILANO', city: 'Milano', country: 'IT', countryName: 'Italy', lat: 45.464, lng: 9.19 },
  { id: 'DE-STUTTG', city: 'Stuttgart', country: 'DE', countryName: 'Germany', lat: 48.776, lng: 9.183 },
  { id: 'DE-LEIPZI', city: 'Leipzig', country: 'DE', countryName: 'Germany', lat: 51.34, lng: 12.373 },
  { id: 'CZ-NOVYBO', city: 'Nový Bor', country: 'CZ', countryName: 'Czechia', lat: 50.758, lng: 14.555 },
  { id: 'FI-KOKKOL', city: 'Kokkola', country: 'FI', countryName: 'Finland', lat: 63.838, lng: 23.13 },
  { id: 'JP-SETO', city: 'Seto', country: 'JP', countryName: 'Japan', lat: 35.223, lng: 137.084 },
  { id: 'MX-QUERET', city: 'Querétaro', country: 'MX', countryName: 'Mexico', lat: 20.589, lng: -100.39 },
  { id: 'MX-MONTER', city: 'Monterrey', country: 'MX', countryName: 'Mexico', lat: 25.687, lng: -100.316 },
  { id: 'PL-WROCLA', city: 'Wrocław', country: 'PL', countryName: 'Poland', lat: 51.108, lng: 17.039 },
  { id: 'PT-PORTO', city: 'Porto', country: 'PT', countryName: 'Portugal', lat: 41.158, lng: -8.629 },
  { id: 'VN-HOCHIM', city: 'Ho Chi Minh City', country: 'VN', countryName: 'Vietnam', lat: 10.823, lng: 106.63 },
  { id: 'TH-BANGKO', city: 'Bangkok', country: 'TH', countryName: 'Thailand', lat: 13.756, lng: 100.502 },
  { id: 'US-CLEVEL', city: 'Cleveland', country: 'US', countryName: 'United States', lat: 41.499, lng: -81.694 },
];

export const SOURCING_BY_ID: Record<string, Place & { id: string }> = Object.fromEntries(SOURCING.map((s) => [s.id, s]));

/** Whether a month (1 to 12) falls in a harvest window that may wrap the year. */
export function inHarvest(window: [number, number], month: number): boolean {
  const [a, b] = window;
  return a <= b ? month >= a && month <= b : month >= a || month <= b;
}
