/**
 * Daily weather for every city with a café: a mean temperature and rain, from the city's latitude and a seasonal
 * normal plus a day-to-day wander, with the July 2022 heat wave planted. Generated, not observed: shaped like weather,
 * so iced drinks sell in the heat and café traffic dips in the rain.
 */
import { dayOf, parseDay, ymd, type Day } from './calendar.ts';
import { cos, PI } from './dmath.ts';
import type { City } from './geo.ts';
import { Rng } from './rng.ts';

export interface Weather {
  from: Day;
  /** Mean temperature in tenths of a degree Celsius, by city id then day. */
  temp: Map<string, Int16Array>;
  /** Rain in tenths of a millimetre. */
  rain: Map<string, Int16Array>;
}

/** The European and North American heat wave, July 2022. */
export const HEAT_WAVE: [Day, Day] = [parseDay('2022-07-11'), parseDay('2022-07-24')];
const HEAT_COUNTRIES = new Set(['GB', 'FR', 'DE', 'NL', 'CH', 'ES', 'IT', 'IE', 'PL', 'SE', 'US', 'CA']);

/** A city's seasonal normal on a day, degrees Celsius. */
export function normalTemp(city: City, day: Day): number {
  const lat = Math.abs(city.lat);
  const coastal = city.coast ? 1 : 0;
  const mean = 27.5 - 0.42 * lat + 1.5 * coastal;
  const amp = lat < 20 ? 2 : (1.5 + 0.3 * lat) * (coastal ? 0.75 : 1);
  const [y] = ymd(day);
  const doy = day - dayOf(y, 1, 1);
  const peak = city.lat >= 0 ? 200 : 20;
  return mean + amp * cos((2 * PI * (doy - peak)) / 365.25);
}

export function makeWeather(seed: number, cities: readonly City[], from: Day, to: Day): Weather {
  const n = to - from + 1;
  const temp = new Map<string, Int16Array>();
  const rain = new Map<string, Int16Array>();
  for (const city of cities) {
    const r = Rng.of(seed, 'weather', city.id);
    const t = new Int16Array(n);
    const p = new Int16Array(n);
    let a = 0;
    const wetness = city.coast ? 0.38 : 0.3;
    for (let i = 0; i < n; i++) {
      const day = from + i;
      a = 0.8 * a + 2.1 * r.normal();
      let v = normalTemp(city, day) + a;
      if (day >= HEAT_WAVE[0] && day <= HEAT_WAVE[1] && HEAT_COUNTRIES.has(city.country)) {
        const mid = (HEAT_WAVE[0] + HEAT_WAVE[1]) / 2;
        v += 8 * (1 - Math.abs(day - mid) / ((HEAT_WAVE[1] - HEAT_WAVE[0]) / 2 + 1));
      }
      t[i] = Math.round(v * 10);
      const wet = r.next() < wetness;
      p[i] = wet ? Math.round(r.gamma(0.8) * 60) : 0;
    }
    temp.set(city.id, t);
    rain.set(city.id, p);
  }
  return { from, temp, rain };
}

/** A city's temperature (°C) and rain (mm) on a day. */
export function weatherOn(w: Weather, cityId: string, day: Day): { temp: number; rain: number } {
  const i = day - w.from;
  const t = w.temp.get(cityId);
  const p = w.rain.get(cityId);
  if (!t || !p || i < 0 || i >= t.length) return { temp: 15, rain: 0 };
  return { temp: t[i]! / 10, rain: p[i]! / 10 };
}
