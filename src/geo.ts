/**
 * Where Smalt Coffee & Tea is: its sales regions, the countries it sells in, their currencies and taxes, and the cities
 * its cafés, plants and distribution centres are in. The extra-small tier's countries are the seven smaltbi's sample
 * already sells in (the United States, Canada, the United Kingdom, Germany, France, Japan, Australia); Switzerland comes
 * in at the small tier, as smaltui's demo shop has customers there.
 *
 * The places are real, so a map (smaltgl's basemap is OpenStreetMap) puts them where they are; the company and
 * everything it does are not. Coordinates, populations (metropolitan, in thousands) and tax rates are written from
 * general knowledge and rounded: close enough to draw and to reason with, not authoritative. Tax rates keep the
 * changes of the span, each with the day it took effect, since effective-dated facts are what a temporal test needs.
 */
import { ZONES, type Zone } from './calendar.ts';

export interface Currency {
  code: string;
  /** Decimal places of its minor unit (JPY none). */
  places: number;
  /** Units per US dollar around 2022, the anchor of its generated path. */
  perUsd: number;
}

export const CURRENCIES: Record<string, Currency> = {
  USD: { code: 'USD', places: 2, perUsd: 1 },
  CAD: { code: 'CAD', places: 2, perUsd: 1.32 },
  MXN: { code: 'MXN', places: 2, perUsd: 19.2 },
  GBP: { code: 'GBP', places: 2, perUsd: 0.8 },
  EUR: { code: 'EUR', places: 2, perUsd: 0.93 },
  SEK: { code: 'SEK', places: 2, perUsd: 10.4 },
  PLN: { code: 'PLN', places: 2, perUsd: 4.3 },
  JPY: { code: 'JPY', places: 0, perUsd: 128 },
  AUD: { code: 'AUD', places: 2, perUsd: 1.44 },
  NZD: { code: 'NZD', places: 2, perUsd: 1.58 },
  CHF: { code: 'CHF', places: 2, perUsd: 0.95 },
};

/** A tax rate from a day: `added` taxes are charged on top of the shelf price (the United States, Canada), included
 * ones are in it (VAT, GST). */
export interface TaxRate {
  from: string;
  rate: number;
}

export interface Country {
  code: string;
  name: string;
  /** The sales region it belongs to. */
  region: string;
  currency: string;
  /** How tax meets the price. */
  tax: 'added' | 'included';
  /** The national rate over time (for `added`, a default where a state or province has none of its own). */
  rates: TaxRate[];
  southern: boolean;
  /** The language its customers' names and its stores' words are drawn in. */
  culture: Culture;
  /** The tier from which the company sells there: 0 extra small (every kind of edge case once), 3 large and up. */
  tier: number;
}

export type Culture = 'en' | 'es' | 'fr' | 'de' | 'nl' | 'it' | 'sv' | 'pl' | 'ja';

export const REGIONS = [
  { id: 'NA-E', name: 'North America East' },
  { id: 'NA-C', name: 'North America Central' },
  { id: 'NA-W', name: 'North America West' },
  { id: 'LATAM', name: 'Latin America' },
  { id: 'EU-N', name: 'Europe North' },
  { id: 'EU-S', name: 'Europe South' },
  { id: 'UKI', name: 'United Kingdom and Ireland' },
  { id: 'APAC', name: 'Asia Pacific' },
] as const;

export type RegionId = (typeof REGIONS)[number]['id'];

export const COUNTRIES: Country[] = [
  { code: 'US', name: 'United States', region: 'NA-C', currency: 'USD', tax: 'added', rates: [{ from: '2000-01-01', rate: 0 }], southern: false, culture: 'en', tier: 0 },
  { code: 'CA', name: 'Canada', region: 'NA-E', currency: 'CAD', tax: 'added', rates: [{ from: '2008-01-01', rate: 0.05 }], southern: false, culture: 'en', tier: 0 },
  { code: 'GB', name: 'United Kingdom', region: 'UKI', currency: 'GBP', tax: 'included', rates: [{ from: '2011-01-04', rate: 0.2 }], southern: false, culture: 'en', tier: 0 },
  { code: 'DE', name: 'Germany', region: 'EU-N', currency: 'EUR', tax: 'included', rates: [{ from: '2007-01-01', rate: 0.19 }, { from: '2020-07-01', rate: 0.16 }, { from: '2021-01-01', rate: 0.19 }], southern: false, culture: 'de', tier: 0 },
  { code: 'JP', name: 'Japan', region: 'APAC', currency: 'JPY', tax: 'included', rates: [{ from: '2014-04-01', rate: 0.08 }, { from: '2019-10-01', rate: 0.1 }], southern: false, culture: 'ja', tier: 0 },
  { code: 'AU', name: 'Australia', region: 'APAC', currency: 'AUD', tax: 'included', rates: [{ from: '2000-07-01', rate: 0.1 }], southern: true, culture: 'en', tier: 0 },
  { code: 'FR', name: 'France', region: 'EU-S', currency: 'EUR', tax: 'included', rates: [{ from: '2014-01-01', rate: 0.2 }], southern: false, culture: 'fr', tier: 0 },
  { code: 'MX', name: 'Mexico', region: 'LATAM', currency: 'MXN', tax: 'included', rates: [{ from: '2010-01-01', rate: 0.16 }], southern: false, culture: 'es', tier: 1 },
  { code: 'CH', name: 'Switzerland', region: 'EU-N', currency: 'CHF', tax: 'included', rates: [{ from: '2011-01-01', rate: 0.08 }, { from: '2018-01-01', rate: 0.077 }, { from: '2024-01-01', rate: 0.081 }], southern: false, culture: 'de', tier: 1 },
  { code: 'NL', name: 'Netherlands', region: 'EU-N', currency: 'EUR', tax: 'included', rates: [{ from: '2012-10-01', rate: 0.21 }], southern: false, culture: 'nl', tier: 2 },
  { code: 'IE', name: 'Ireland', region: 'UKI', currency: 'EUR', tax: 'included', rates: [{ from: '2012-01-01', rate: 0.23 }, { from: '2020-09-01', rate: 0.21 }, { from: '2021-03-01', rate: 0.23 }], southern: false, culture: 'en', tier: 2 },
  { code: 'ES', name: 'Spain', region: 'EU-S', currency: 'EUR', tax: 'included', rates: [{ from: '2012-09-01', rate: 0.21 }], southern: false, culture: 'es', tier: 2 },
  { code: 'SE', name: 'Sweden', region: 'EU-N', currency: 'SEK', tax: 'included', rates: [{ from: '1990-07-01', rate: 0.25 }], southern: false, culture: 'sv', tier: 2 },
  { code: 'IT', name: 'Italy', region: 'EU-S', currency: 'EUR', tax: 'included', rates: [{ from: '2013-10-01', rate: 0.22 }], southern: false, culture: 'it', tier: 3 },
  { code: 'PL', name: 'Poland', region: 'EU-N', currency: 'PLN', tax: 'included', rates: [{ from: '2011-01-01', rate: 0.23 }], southern: false, culture: 'pl', tier: 3 },
  { code: 'NZ', name: 'New Zealand', region: 'APAC', currency: 'NZD', tax: 'included', rates: [{ from: '2010-10-01', rate: 0.15 }], southern: true, culture: 'en', tier: 3 },
];

/** State and province taxes added at the till (approximate state or provincial rates, without local add-ons). */
export const SUBDIVISION_RATES: Record<string, TaxRate[]> = {
  'US-NY': [{ from: '2000-01-01', rate: 0.04 }],
  'US-CA': [{ from: '2017-01-01', rate: 0.0725 }],
  'US-IL': [{ from: '2000-01-01', rate: 0.0625 }],
  'US-TX': [{ from: '2000-01-01', rate: 0.0625 }],
  'US-AZ': [{ from: '2000-01-01', rate: 0.056 }],
  'US-PA': [{ from: '2000-01-01', rate: 0.06 }],
  'US-FL': [{ from: '2000-01-01', rate: 0.06 }],
  'US-OH': [{ from: '2013-09-01', rate: 0.0575 }],
  'US-NC': [{ from: '2013-07-01', rate: 0.0475 }],
  'US-IN': [{ from: '2008-04-01', rate: 0.07 }],
  'US-WA': [{ from: '2000-01-01', rate: 0.065 }],
  'US-CO': [{ from: '2001-01-01', rate: 0.029 }],
  'US-DC': [{ from: '2013-10-01', rate: 0.06 }, { from: '2025-10-01', rate: 0.065 }],
  'US-MA': [{ from: '2009-08-01', rate: 0.0625 }],
  'US-TN': [{ from: '2002-07-15', rate: 0.07 }],
  'US-MI': [{ from: '2000-01-01', rate: 0.06 }],
  'US-OR': [{ from: '2000-01-01', rate: 0 }],
  'US-NV': [{ from: '2015-07-01', rate: 0.0685 }],
  'US-GA': [{ from: '2000-01-01', rate: 0.04 }],
  'US-MN': [{ from: '2000-01-01', rate: 0.06875 }],
  'US-MO': [{ from: '2000-01-01', rate: 0.04225 }],
  'US-UT': [{ from: '2000-01-01', rate: 0.0485 }],
  'US-NM': [{ from: '2000-01-01', rate: 0.05125 }, { from: '2023-07-01', rate: 0.04875 }],
  'US-ID': [{ from: '2006-10-01', rate: 0.06 }],
  'US-NE': [{ from: '2002-10-01', rate: 0.055 }],
  'US-WI': [{ from: '2000-01-01', rate: 0.05 }],
  'US-LA': [{ from: '2018-07-01', rate: 0.0445 }, { from: '2025-01-01', rate: 0.05 }],
  'US-HI': [{ from: '2000-01-01', rate: 0.04 }],
  'US-AK': [{ from: '2000-01-01', rate: 0 }],
  'CA-ON': [{ from: '2010-07-01', rate: 0.13 }],
  'CA-QC': [{ from: '2013-01-01', rate: 0.14975 }],
  'CA-BC': [{ from: '2013-04-01', rate: 0.12 }],
  'CA-AB': [{ from: '2008-01-01', rate: 0.05 }],
  'CA-NS': [{ from: '2010-07-01', rate: 0.15 }, { from: '2025-04-01', rate: 0.14 }],
  'CA-NL': [{ from: '2016-07-01', rate: 0.15 }],
  // Mexico's northern border region pays half the IVA since 2019.
  'MX-BC': [{ from: '2010-01-01', rate: 0.16 }, { from: '2019-01-01', rate: 0.08 }],
};

/** Which way the water is from a coastal city's centre, so points scattered around it stay on land. */
export type Coast = 'N' | 'S' | 'E' | 'W' | 'NE' | 'NW' | 'SE' | 'SW';

export interface City {
  id: string;
  name: string;
  /** The name in its own script, where that differs (東京). */
  native?: string;
  /** State, province, region or prefecture code. */
  subdivision: string;
  country: string;
  lat: number;
  lng: number;
  zone: string;
  /** Metropolitan population, thousands. */
  pop: number;
  coast?: Coast;
  /** A manufacturing centre: plants are put in these first. */
  industry?: boolean;
  /** A logistics hub: distribution centres are put in these first. */
  hub?: boolean;
}

type Row = [name: string, subdivision: string, lat: number, lng: number, zone: string, pop: number, extra?: Partial<City>];

const BY_COUNTRY: Record<string, Row[]> = {
  US: [
    ['New York', 'NY', 40.7128, -74.006, 'America/New_York', 19500, { coast: 'SE' }],
    ['Los Angeles', 'CA', 34.0522, -118.2437, 'America/Los_Angeles', 12900, { coast: 'SW', hub: true }],
    ['Chicago', 'IL', 41.8781, -87.6298, 'America/Chicago', 9500, { coast: 'E', hub: true }],
    ['Dallas', 'TX', 32.7767, -96.797, 'America/Chicago', 7600, { hub: true }],
    ['Houston', 'TX', 29.7604, -95.3698, 'America/Chicago', 7100],
    ['Washington', 'DC', 38.9072, -77.0369, 'America/New_York', 6300],
    ['Philadelphia', 'PA', 39.9526, -75.1652, 'America/New_York', 6200, { coast: 'E' }],
    ['Atlanta', 'GA', 33.749, -84.388, 'America/New_York', 6100, { hub: true }],
    ['Miami', 'FL', 25.7617, -80.1918, 'America/New_York', 6100, { coast: 'E' }],
    ['Phoenix', 'AZ', 33.4484, -112.074, 'America/Phoenix', 4900],
    ['Boston', 'MA', 42.3601, -71.0589, 'America/New_York', 4900, { coast: 'E' }],
    ['San Francisco', 'CA', 37.7749, -122.4194, 'America/Los_Angeles', 4700, { coast: 'NW' }],
    ['Detroit', 'MI', 42.3314, -83.0458, 'America/Detroit', 4300, { coast: 'SE', industry: true }],
    ['Seattle', 'WA', 47.6062, -122.3321, 'America/Los_Angeles', 4000, { coast: 'W' }],
    ['Minneapolis', 'MN', 44.9778, -93.265, 'America/Chicago', 3700],
    ['San Diego', 'CA', 32.7157, -117.1611, 'America/Los_Angeles', 3300, { coast: 'W' }],
    ['Tampa', 'FL', 27.9506, -82.4572, 'America/New_York', 3200, { coast: 'SW' }],
    ['Denver', 'CO', 39.7392, -104.9903, 'America/Denver', 2900],
    ['St. Louis', 'MO', 38.627, -90.1994, 'America/Chicago', 2800, { coast: 'E' }],
    ['Charlotte', 'NC', 35.2271, -80.8431, 'America/New_York', 2700, { industry: true }],
    ['Orlando', 'FL', 28.5383, -81.3792, 'America/New_York', 2700],
    ['San Antonio', 'TX', 29.4241, -98.4936, 'America/Chicago', 2600],
    ['Portland', 'OR', 45.5152, -122.6784, 'America/Los_Angeles', 2500],
    ['Pittsburgh', 'PA', 40.4406, -79.9959, 'America/New_York', 2400, { industry: true }],
    ['Sacramento', 'CA', 38.5816, -121.4944, 'America/Los_Angeles', 2400, { hub: true }],
    ['Austin', 'TX', 30.2672, -97.7431, 'America/Chicago', 2300],
    ['Las Vegas', 'NV', 36.1699, -115.1398, 'America/Los_Angeles', 2300],
    ['Cincinnati', 'OH', 39.1031, -84.512, 'America/New_York', 2300],
    ['Kansas City', 'MO', 39.0997, -94.5786, 'America/Chicago', 2200, { hub: true }],
    ['Columbus', 'OH', 39.9612, -82.9988, 'America/New_York', 2100, { industry: true, hub: true }],
    ['Indianapolis', 'IN', 39.7684, -86.1581, 'America/Indiana/Indianapolis', 2100, { hub: true }],
    ['Cleveland', 'OH', 41.4993, -81.6944, 'America/New_York', 2100, { coast: 'N', industry: true }],
    ['San Jose', 'CA', 37.3382, -121.8863, 'America/Los_Angeles', 2000],
    ['Nashville', 'TN', 36.1627, -86.7816, 'America/Chicago', 2000],
    ['Milwaukee', 'WI', 43.0389, -87.9065, 'America/Chicago', 1600, { coast: 'E', industry: true }],
    ['Jacksonville', 'FL', 30.3322, -81.6557, 'America/New_York', 1600],
    ['Raleigh', 'NC', 35.7796, -78.6382, 'America/New_York', 1500],
    ['Salt Lake City', 'UT', 40.7608, -111.891, 'America/Denver', 1300],
    ['New Orleans', 'LA', 29.9511, -90.0715, 'America/Chicago', 1300],
    ['Omaha', 'NE', 41.2565, -95.9345, 'America/Chicago', 1000],
    ['Honolulu', 'HI', 21.3069, -157.8583, 'Pacific/Honolulu', 1000, { coast: 'S' }],
    ['Albuquerque', 'NM', 35.0844, -106.6504, 'America/Denver', 900],
    ['Boise', 'ID', 43.615, -116.2023, 'America/Boise', 800],
    ['Anchorage', 'AK', 61.2181, -149.9003, 'America/Anchorage', 400, { coast: 'W' }],
  ],
  CA: [
    ['Toronto', 'ON', 43.6532, -79.3832, 'America/Toronto', 6200, { coast: 'S', hub: true }],
    ['Montréal', 'QC', 45.5017, -73.5673, 'America/Toronto', 4300],
    ['Vancouver', 'BC', 49.2827, -123.1207, 'America/Vancouver', 2600, { coast: 'W' }],
    ['Calgary', 'AB', 51.0447, -114.0719, 'America/Edmonton', 1500],
    ['Ottawa', 'ON', 45.4215, -75.6972, 'America/Toronto', 1400],
    ['Edmonton', 'AB', 53.5461, -113.4938, 'America/Edmonton', 1400],
    ['Québec', 'QC', 46.8139, -71.208, 'America/Toronto', 800],
    ['Halifax', 'NS', 44.6488, -63.5752, 'America/Halifax', 450, { coast: 'E' }],
    ["St. John's", 'NL', 47.5615, -52.7126, 'America/St_Johns', 210, { coast: 'E' }],
  ],
  MX: [
    ['Ciudad de México', 'CMX', 19.4326, -99.1332, 'America/Mexico_City', 21800, { hub: true }],
    ['Monterrey', 'NLE', 25.6866, -100.3161, 'America/Monterrey', 5300, { industry: true }],
    ['Guadalajara', 'JAL', 20.6597, -103.3496, 'America/Mexico_City', 5200, { industry: true }],
    ['Puebla', 'PUE', 19.0414, -98.2063, 'America/Mexico_City', 3200],
    ['Tijuana', 'BC', 32.5149, -117.0382, 'America/Tijuana', 2200],
    ['Querétaro', 'QUE', 20.5888, -100.3899, 'America/Mexico_City', 1400, { industry: true }],
  ],
  GB: [
    ['London', 'ENG', 51.5074, -0.1278, 'Europe/London', 9700],
    ['Birmingham', 'ENG', 52.4862, -1.8904, 'Europe/London', 2900, { hub: true, industry: true }],
    ['Manchester', 'ENG', 53.4808, -2.2426, 'Europe/London', 2800],
    ['Leeds', 'ENG', 53.8008, -1.5491, 'Europe/London', 1900],
    ['Glasgow', 'SCT', 55.8642, -4.2518, 'Europe/London', 1700],
    ['Liverpool', 'ENG', 53.4084, -2.9916, 'Europe/London', 1500, { coast: 'W' }],
    ['Edinburgh', 'SCT', 55.9533, -3.1883, 'Europe/London', 900, { coast: 'N' }],
    ['Bristol', 'ENG', 51.4545, -2.5879, 'Europe/London', 700],
  ],
  IE: [
    ['Dublin', 'L', 53.3498, -6.2603, 'Europe/Dublin', 1400, { coast: 'E' }],
    ['Cork', 'M', 51.8985, -8.4756, 'Europe/Dublin', 300],
  ],
  DE: [
    ['Berlin', 'BE', 52.52, 13.405, 'Europe/Berlin', 3700],
    ['Hamburg', 'HH', 53.5511, 9.9937, 'Europe/Berlin', 1900, { hub: true }],
    ['München', 'BY', 48.1351, 11.582, 'Europe/Berlin', 1500],
    ['Köln', 'NW', 50.9375, 6.9603, 'Europe/Berlin', 1100],
    ['Frankfurt am Main', 'HE', 50.1109, 8.6821, 'Europe/Berlin', 760, { hub: true }],
    ['Stuttgart', 'BW', 48.7758, 9.1829, 'Europe/Berlin', 630, { industry: true }],
    ['Düsseldorf', 'NW', 51.2277, 6.7735, 'Europe/Berlin', 620],
    ['Leipzig', 'SN', 51.3397, 12.3731, 'Europe/Berlin', 600, { industry: true }],
  ],
  FR: [
    ['Paris', 'IDF', 48.8566, 2.3522, 'Europe/Paris', 11000, { hub: true }],
    ['Lyon', 'ARA', 45.764, 4.8357, 'Europe/Paris', 1700, { industry: true }],
    ['Marseille', 'PAC', 43.2965, 5.3698, 'Europe/Paris', 1600, { coast: 'SW' }],
    ['Lille', 'HDF', 50.6292, 3.0573, 'Europe/Paris', 1200],
    ['Toulouse', 'OCC', 43.6047, 1.4442, 'Europe/Paris', 1000],
    ['Bordeaux', 'NAQ', 44.8378, -0.5792, 'Europe/Paris', 900],
    ['Nantes', 'PDL', 47.2184, -1.5536, 'Europe/Paris', 650],
  ],
  NL: [
    ['Amsterdam', 'NH', 52.3676, 4.9041, 'Europe/Amsterdam', 2400],
    ['Rotterdam', 'ZH', 51.9244, 4.4777, 'Europe/Amsterdam', 1000, { hub: true }],
    ['Utrecht', 'UT', 52.0907, 5.1214, 'Europe/Amsterdam', 350],
    ['Eindhoven', 'NB', 51.4416, 5.4697, 'Europe/Amsterdam', 230, { industry: true }],
  ],
  ES: [
    ['Madrid', 'MD', 40.4168, -3.7038, 'Europe/Madrid', 6600, { hub: true }],
    ['Barcelona', 'CT', 41.3851, 2.1734, 'Europe/Madrid', 5500, { coast: 'SE' }],
    ['Valencia', 'VC', 39.4699, -0.3763, 'Europe/Madrid', 1600, { coast: 'E', industry: true }],
    ['Sevilla', 'AN', 37.3891, -5.9845, 'Europe/Madrid', 1500],
    ['Bilbao', 'PV', 43.263, -2.935, 'Europe/Madrid', 1000],
  ],
  SE: [
    ['Stockholm', 'AB', 59.3293, 18.0686, 'Europe/Stockholm', 2400, { coast: 'E' }],
    ['Göteborg', 'O', 57.7089, 11.9746, 'Europe/Stockholm', 1000, { coast: 'W', hub: true }],
    ['Malmö', 'M', 55.605, 13.0038, 'Europe/Stockholm', 700, { coast: 'W' }],
  ],
  IT: [
    ['Roma', 'LAZ', 41.9028, 12.4964, 'Europe/Rome', 4300],
    ['Milano', 'LOM', 45.4642, 9.19, 'Europe/Rome', 3200, { hub: true, industry: true }],
    ['Napoli', 'CAM', 40.8518, 14.2681, 'Europe/Rome', 3000, { coast: 'S' }],
    ['Torino', 'PIE', 45.0703, 7.6869, 'Europe/Rome', 2200, { industry: true }],
    ['Bologna', 'EMR', 44.4949, 11.3426, 'Europe/Rome', 1000],
  ],
  PL: [
    ['Warszawa', 'MZ', 52.2297, 21.0122, 'Europe/Warsaw', 3100, { hub: true }],
    ['Kraków', 'MA', 50.0647, 19.945, 'Europe/Warsaw', 1500],
    ['Wrocław', 'DS', 51.1079, 17.0385, 'Europe/Warsaw', 1200, { industry: true }],
    ['Łódź', 'LD', 51.7592, 19.456, 'Europe/Warsaw', 1100, { industry: true }],
    ['Poznań', 'WP', 52.4064, 16.9252, 'Europe/Warsaw', 1000],
  ],
  JP: [
    ['Tokyo', '13', 35.6762, 139.6503, 'Asia/Tokyo', 37000, { native: '東京', coast: 'SE', hub: true }],
    ['Osaka', '27', 34.6937, 135.5023, 'Asia/Tokyo', 19000, { native: '大阪', coast: 'W' }],
    ['Nagoya', '23', 35.1815, 136.9066, 'Asia/Tokyo', 9500, { native: '名古屋', industry: true }],
    ['Fukuoka', '40', 33.5904, 130.4017, 'Asia/Tokyo', 5500, { native: '福岡', coast: 'N' }],
    ['Sapporo', '01', 43.0618, 141.3545, 'Asia/Tokyo', 2600, { native: '札幌' }],
  ],
  AU: [
    ['Sydney', 'NSW', -33.8688, 151.2093, 'Australia/Sydney', 5300, { coast: 'E', hub: true }],
    ['Melbourne', 'VIC', -37.8136, 144.9631, 'Australia/Melbourne', 5100, { coast: 'S', industry: true }],
    ['Brisbane', 'QLD', -27.4698, 153.0251, 'Australia/Brisbane', 2600],
    ['Perth', 'WA', -31.9505, 115.8605, 'Australia/Perth', 2200, { coast: 'W' }],
    ['Adelaide', 'SA', -34.9285, 138.6007, 'Australia/Adelaide', 1400, { coast: 'W' }],
  ],
  CH: [
    ['Zürich', 'ZH', 47.3769, 8.5417, 'Europe/Zurich', 1400],
    ['Genève', 'GE', 46.2044, 6.1432, 'Europe/Zurich', 600, { coast: 'NE' }],
    ['Basel', 'BS', 47.5596, 7.5886, 'Europe/Zurich', 550],
  ],
  NZ: [
    ['Auckland', 'AUK', -36.8485, 174.7633, 'Pacific/Auckland', 1700, { coast: 'NE', hub: true }],
    ['Christchurch', 'CAN', -43.5321, 172.6362, 'Pacific/Auckland', 400, { coast: 'E' }],
    ['Wellington', 'WGN', -41.2865, 174.7762, 'Pacific/Auckland', 215, { coast: 'S' }],
  ],
};


export function cityId(country: string, name: string): string {
  const ascii = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .replace(/[^A-Za-z0-9]+/g, '')
    .toUpperCase()
    .slice(0, 6);
  return `${country}-${ascii}`;
}

export const CITIES: City[] = Object.entries(BY_COUNTRY).flatMap(([country, rows]) =>
  rows.map(([name, subdivision, lat, lng, zone, pop, extra]) => ({ id: cityId(country, name), name, subdivision, country, lat, lng, zone, pop, ...extra })),
);

export const COUNTRY_BY_CODE: Record<string, Country> = Object.fromEntries(COUNTRIES.map((c) => [c.code, c]));
export const CITY_BY_ID: Record<string, City> = Object.fromEntries(CITIES.map((c) => [c.id, c]));

/** The zone a city keeps time in. */
export function zoneOf(city: City): Zone {
  const z = ZONES[city.zone];
  if (!z) throw new Error(`no zone ${city.zone} for ${city.name}`);
  return z;
}

/** The rate in force on a day, from rates sorted by `from`. */
export function rateOn(rates: readonly TaxRate[], isoDay: string): number {
  let r = rates[0]?.rate ?? 0;
  for (const x of rates) if (x.from <= isoDay) r = x.rate;
  return r;
}

/** The sales tax or VAT a sale in a city pays on a day. */
export function taxOn(city: City, isoDay: string): number {
  const sub = SUBDIVISION_RATES[`${city.country}-${city.subdivision}`];
  const country = COUNTRY_BY_CODE[city.country]!;
  if (country.code === 'CA') {
    // HST provinces' rate includes the GST; the others add the province's to it.
    return sub ? rateOn(sub, isoDay) : rateOn(country.rates, isoDay);
  }
  return sub ? rateOn(sub, isoDay) : rateOn(country.rates, isoDay);
}

/** The US sales regions the way Superstore-style reports group states. */
export const US_REGION_OF_STATE: Record<string, RegionId> = {
  NY: 'NA-E', PA: 'NA-E', MA: 'NA-E', DC: 'NA-E', FL: 'NA-E', GA: 'NA-E', NC: 'NA-E', OH: 'NA-E', MI: 'NA-E', IN: 'NA-E',
  IL: 'NA-C', TX: 'NA-C', MN: 'NA-C', MO: 'NA-C', TN: 'NA-C', WI: 'NA-C', LA: 'NA-C', NE: 'NA-C',
  CA: 'NA-W', AZ: 'NA-W', WA: 'NA-W', CO: 'NA-W', OR: 'NA-W', NV: 'NA-W', UT: 'NA-W', NM: 'NA-W', ID: 'NA-W', HI: 'NA-W', AK: 'NA-W',
};

/** The sales region a city's sales are reported in. */
export function regionOf(city: City): RegionId {
  if (city.country === 'US') return US_REGION_OF_STATE[city.subdivision]!;
  if (city.country === 'CA') return ['BC', 'AB'].includes(city.subdivision) ? 'NA-W' : 'NA-E';
  return COUNTRY_BY_CODE[city.country]!.region as RegionId;
}
