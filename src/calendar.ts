/**
 * Days, holidays and time zones, by rule, without Date or Intl.
 *
 * A day is a whole number of days since 1970-01-01; an instant is a whole number of seconds since 1970-01-01T00:00Z.
 * Date's local time and Intl's time zones depend on the host's time zone database, which changes between releases
 * and engines: the same dataset must come out of every engine, so zones are rules written here, one per zone the world
 * uses, and holidays are each country's rules.
 *
 * The zones' rules are those in force from 2015 to 2025, the span the world is drawn over; the tests hold them to the
 * IANA database in Node's ICU over those years (time zone rules change: the database Node ships already moves some zones
 * after 2025).
 *
 * Holidays are the national public holidays and the big retail days of each country, by their rules; the one-off days
 * of the span (the United Kingdom's jubilee, funeral and coronation; Japan's Olympic moves; New Zealand's Matariki
 * dates) are listed by date. They are written from knowledge, not copied from a database: an assumption until checked
 * against each country's official list.
 */

export type Day = number;
export type Instant = number;

// ------------------------------------------------------------------ days

/** The day number of a civil date (Hinnant's days_from_civil). */
export function dayOf(y: number, m: number, d: number): Day {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const mp = (m + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** The civil date of a day number (Hinnant's civil_from_days). */
export function ymd(day: Day): [number, number, number] {
  const z = day + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** YYYY-MM-DD. */
export function iso(day: Day): string {
  const [y, m, d] = ymd(day);
  return `${pad(y, 4)}-${pad2(m)}-${pad2(d)}`;
}

/** The day of a YYYY-MM-DD date. */
export function parseDay(s: string): Day {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throw new Error(`not a date: ${s}`);
  const day = dayOf(Number(m[1]), Number(m[2]), Number(m[3]));
  if (iso(day) !== s) throw new Error(`not a date: ${s}`);
  return day;
}

/** The ISO weekday: Monday 1 … Sunday 7. */
export function weekday(day: Day): number {
  return ((((day + 3) % 7) + 7) % 7) + 1;
}

/** The day of the month's nth given weekday (n from 1), or its last for n = −1. */
export function nthWeekday(y: number, m: number, wd: number, n: number): Day {
  if (n < 0) {
    const end = monthEnd(y, m);
    return end - ((weekday(end) - wd + 7) % 7);
  }
  const first = dayOf(y, m, 1);
  return first + ((wd - weekday(first) + 7) % 7) + (n - 1) * 7;
}

/** The last day of a month. */
export function monthEnd(y: number, m: number): Day {
  return m === 12 ? dayOf(y, 12, 31) : dayOf(y, m + 1, 1) - 1;
}

/** Easter Sunday (the anonymous Gregorian algorithm). */
export function easter(y: number): Day {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return dayOf(y, month, day);
}

/** The ISO week: its year and number. */
export function isoWeek(day: Day): { year: number; week: number } {
  const thursday = day + 4 - weekday(day);
  const year = ymd(thursday)[0];
  const week = Math.floor((thursday - dayOf(year, 1, 1)) / 7) + 1;
  return { year, week };
}

/** The Monday of the day's ISO week. */
export function weekStart(day: Day): Day {
  return day - weekday(day) + 1;
}

/** The first day of the day's month. */
export function monthStart(day: Day): Day {
  const [y, m] = ymd(day);
  return dayOf(y, m, 1);
}

/** The day's year as a fraction of the way through it, in [0, 1). */
export function yearFraction(day: Day): number {
  const [y] = ymd(day);
  const start = dayOf(y, 1, 1);
  return (day - start) / (dayOf(y + 1, 1, 1) - start);
}

// ------------------------------------------------------------------ holidays

export type HolidayKind = 'public' | 'retail' | 'observance';

export interface Holiday {
  day: Day;
  name: string;
  kind: HolidayKind;
  /** Stores close for the day. */
  closed: boolean;
}

/** A Saturday or Sunday holiday observed on the Friday before or the Monday after (the United States' rule). */
function observedUS(day: Day): Day {
  const w = weekday(day);
  return w === 6 ? day - 1 : w === 7 ? day + 1 : day;
}

/** A weekend holiday observed on the next weekday (the United Kingdom's, Canada's, Australia's and New Zealand's
 * substitute days). */
function observedNext(day: Day): Day {
  const w = weekday(day);
  return w === 6 ? day + 2 : w === 7 ? day + 1 : day;
}

function h(day: Day, name: string, kind: HolidayKind = 'public', closed = false): Holiday {
  return { day, name, kind, closed };
}

/** Christmas and Boxing Day with their substitute days, as the United Kingdom, Australia and New Zealand observe them. */
function christmasBoxing(y: number, closedChristmas: boolean): Holiday[] {
  const xmas = dayOf(y, 12, 25);
  const boxing = dayOf(y, 12, 26);
  const out = [h(xmas, 'Christmas Day', 'public', closedChristmas), h(boxing, 'Boxing Day', 'retail')];
  const wx = weekday(xmas);
  if (wx === 6) out.push(h(xmas + 2, 'Christmas Day (substitute)'), h(boxing + 2, 'Boxing Day (substitute)'));
  else if (wx === 7) out.push(h(xmas + 2, 'Christmas Day (substitute)'));
  else if (wx === 5) out.push(h(boxing + 2, 'Boxing Day (substitute)'));
  return out;
}

/** Japan's vernal and autumnal equinox days (the usual formula, for 1980 to 2099). */
function equinoxJP(y: number, autumn: boolean): Day {
  const base = autumn ? 23.2488 : 20.8431;
  const d = Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
  return dayOf(y, autumn ? 9 : 3, d);
}

const MATARIKI: Record<number, string> = {
  2022: '2022-06-24',
  2023: '2023-07-14',
  2024: '2024-06-28',
  2025: '2025-06-20',
  2026: '2026-07-10',
};

function blackFriday(y: number): Day {
  return nthWeekday(y, 11, 4, 4) + 1;
}

function common(y: number, country: string): Holiday[] {
  // Retail days most of the world now keeps.
  const out: Holiday[] = [h(dayOf(y, 2, 14), "Valentine's Day", 'retail'), h(dayOf(y, 12, 24), 'Christmas Eve', 'retail'), h(dayOf(y, 12, 31), "New Year's Eve", 'retail')];
  if (country !== 'JP') out.push(h(blackFriday(y), 'Black Friday', 'retail'), h(blackFriday(y) + 3, 'Cyber Monday', 'retail'));
  return out;
}

/** The holidays of a country in a year, sorted by day. */
export function holidays(country: string, y: number): Holiday[] {
  const E = easter(y);
  const out: Holiday[] = common(y, country);
  switch (country) {
    case 'US': {
      out.push(
        h(observedUS(dayOf(y, 1, 1)), "New Year's Day"),
        h(nthWeekday(y, 1, 1, 3), 'Martin Luther King Jr. Day'),
        h(nthWeekday(y, 2, 1, 3), "Presidents' Day", 'public'),
        h(E, 'Easter Sunday', 'observance'),
        h(nthWeekday(y, 5, 7, 2), "Mother's Day", 'retail'),
        h(nthWeekday(y, 5, 1, -1), 'Memorial Day'),
        h(nthWeekday(y, 6, 7, 3), "Father's Day", 'retail'),
        h(observedUS(dayOf(y, 7, 4)), 'Independence Day'),
        h(nthWeekday(y, 9, 1, 1), 'Labor Day'),
        h(nthWeekday(y, 10, 1, 2), 'Columbus Day'),
        h(dayOf(y, 10, 31), 'Halloween', 'retail'),
        h(observedUS(dayOf(y, 11, 11)), 'Veterans Day'),
        h(nthWeekday(y, 11, 4, 4), 'Thanksgiving Day', 'public', true),
        h(dayOf(y, 12, 25), 'Christmas Day', 'public', true),
      );
      if (y >= 2021) out.push(h(observedUS(dayOf(y, 6, 19)), 'Juneteenth'));
      break;
    }
    case 'CA': {
      const may25 = dayOf(y, 5, 25);
      out.push(
        h(observedNext(dayOf(y, 1, 1)), "New Year's Day", 'public', true),
        h(E - 2, 'Good Friday'),
        h(may25 - (weekday(may25) === 1 ? 7 : weekday(may25) - 1), 'Victoria Day'),
        h(dayOf(y, 7, 1), 'Canada Day'),
        h(nthWeekday(y, 8, 1, 1), 'Civic Holiday'),
        h(nthWeekday(y, 9, 1, 1), 'Labour Day'),
        h(nthWeekday(y, 10, 1, 2), 'Thanksgiving'),
        h(dayOf(y, 11, 11), 'Remembrance Day'),
        h(dayOf(y, 12, 25), 'Christmas Day', 'public', true),
        h(dayOf(y, 12, 26), 'Boxing Day', 'retail'),
      );
      break;
    }
    case 'MX':
      out.push(
        h(dayOf(y, 1, 1), 'Año Nuevo', 'public', true),
        h(nthWeekday(y, 2, 1, 1), 'Día de la Constitución'),
        h(nthWeekday(y, 3, 1, 3), 'Natalicio de Benito Juárez'),
        h(dayOf(y, 5, 1), 'Día del Trabajo'),
        h(dayOf(y, 5, 10), 'Día de las Madres', 'retail'),
        h(dayOf(y, 9, 16), 'Día de la Independencia'),
        h(dayOf(y, 11, 2), 'Día de Muertos', 'observance'),
        h(nthWeekday(y, 11, 1, 3), 'Día de la Revolución'),
        h(dayOf(y, 12, 25), 'Navidad', 'public', true),
      );
      break;
    case 'GB': {
      out.push(h(observedNext(dayOf(y, 1, 1)), "New Year's Day"), h(E - 21, 'Mothering Sunday', 'retail'), h(E - 2, 'Good Friday'), h(E, 'Easter Sunday', 'observance', true), h(E + 1, 'Easter Monday'));
      // The early May bank holiday moved to VE Day in 2020; the spring one to the jubilee in 2022.
      out.push(h(y === 2020 ? dayOf(2020, 5, 8) : nthWeekday(y, 5, 1, 1), 'Early May bank holiday'));
      if (y === 2022) out.push(h(dayOf(2022, 6, 2), 'Spring bank holiday'), h(dayOf(2022, 6, 3), 'Platinum Jubilee bank holiday'), h(dayOf(2022, 9, 19), 'State Funeral of Queen Elizabeth II', 'public', true));
      else out.push(h(nthWeekday(y, 5, 1, -1), 'Spring bank holiday'));
      if (y === 2023) out.push(h(dayOf(2023, 5, 8), 'Coronation bank holiday'));
      out.push(h(nthWeekday(y, 6, 7, 3), "Father's Day", 'retail'), h(nthWeekday(y, 8, 1, -1), 'Summer bank holiday'), ...christmasBoxing(y, true));
      break;
    }
    case 'CH':
      out.push(h(dayOf(y, 1, 1), 'Neujahr', 'public', true), h(dayOf(y, 1, 2), 'Berchtoldstag'), h(E - 2, 'Karfreitag', 'public', true), h(E + 1, 'Ostermontag', 'public', true), h(E + 39, 'Auffahrt', 'public', true), h(E + 50, 'Pfingstmontag', 'public', true), h(dayOf(y, 8, 1), 'Bundesfeier', 'public', true), h(dayOf(y, 12, 25), 'Weihnachten', 'public', true), h(dayOf(y, 12, 26), 'Stephanstag', 'public', true));
      break;
    case 'IE':
      out.push(h(observedNext(dayOf(y, 1, 1)), "New Year's Day"), h(dayOf(y, 3, 17), "St Patrick's Day"), h(E + 1, 'Easter Monday'), h(nthWeekday(y, 5, 1, 1), 'May bank holiday'), h(nthWeekday(y, 6, 1, 1), 'June bank holiday'), h(nthWeekday(y, 8, 1, 1), 'August bank holiday'), h(nthWeekday(y, 10, 1, -1), 'October bank holiday'), h(dayOf(y, 12, 25), 'Christmas Day', 'public', true), h(dayOf(y, 12, 26), "St Stephen's Day", 'retail'));
      if (y >= 2023) {
        const feb1 = dayOf(y, 2, 1);
        out.push(h(weekday(feb1) === 5 ? feb1 : nthWeekday(y, 2, 1, 1), "St Brigid's Day"));
      }
      break;
    case 'DE':
      out.push(h(dayOf(y, 1, 1), 'Neujahr', 'public', true), h(E - 2, 'Karfreitag', 'public', true), h(E + 1, 'Ostermontag', 'public', true), h(dayOf(y, 5, 1), 'Tag der Arbeit', 'public', true), h(E + 39, 'Christi Himmelfahrt', 'public', true), h(nthWeekday(y, 5, 7, 2), 'Muttertag', 'retail'), h(E + 50, 'Pfingstmontag', 'public', true), h(dayOf(y, 10, 3), 'Tag der Deutschen Einheit', 'public', true), h(dayOf(y, 12, 25), '1. Weihnachtstag', 'public', true), h(dayOf(y, 12, 26), '2. Weihnachtstag', 'public', true));
      break;
    case 'FR':
      out.push(h(dayOf(y, 1, 1), "Jour de l'an", 'public', true), h(E + 1, 'Lundi de Pâques'), h(dayOf(y, 5, 1), 'Fête du Travail', 'public', true), h(dayOf(y, 5, 8), 'Victoire 1945'), h(E + 39, 'Ascension'), h(E + 50, 'Lundi de Pentecôte'), h(dayOf(y, 7, 14), 'Fête nationale'), h(dayOf(y, 8, 15), 'Assomption'), h(dayOf(y, 11, 1), 'Toussaint'), h(dayOf(y, 11, 11), 'Armistice 1918'), h(dayOf(y, 12, 25), 'Noël', 'public', true));
      break;
    case 'NL': {
      const apr27 = dayOf(y, 4, 27);
      out.push(h(dayOf(y, 1, 1), 'Nieuwjaarsdag', 'public', true), h(E + 1, 'Tweede Paasdag'), h(weekday(apr27) === 7 ? apr27 - 1 : apr27, 'Koningsdag'), h(E + 39, 'Hemelvaartsdag'), h(E + 50, 'Tweede Pinksterdag'), h(dayOf(y, 12, 5), 'Sinterklaasavond', 'retail'), h(dayOf(y, 12, 25), 'Eerste Kerstdag', 'public', true), h(dayOf(y, 12, 26), 'Tweede Kerstdag'));
      if (y % 5 === 0) out.push(h(dayOf(y, 5, 5), 'Bevrijdingsdag'));
      break;
    }
    case 'ES':
      out.push(h(dayOf(y, 1, 1), 'Año Nuevo', 'public', true), h(dayOf(y, 1, 6), 'Epifanía del Señor', 'public', true), h(E - 2, 'Viernes Santo'), h(dayOf(y, 5, 1), 'Fiesta del Trabajo', 'public', true), h(dayOf(y, 8, 15), 'Asunción de la Virgen'), h(dayOf(y, 10, 12), 'Fiesta Nacional de España'), h(dayOf(y, 11, 1), 'Todos los Santos'), h(dayOf(y, 12, 6), 'Día de la Constitución'), h(dayOf(y, 12, 8), 'Inmaculada Concepción'), h(dayOf(y, 12, 25), 'Navidad', 'public', true));
      break;
    case 'IT':
      out.push(h(dayOf(y, 1, 1), 'Capodanno', 'public', true), h(dayOf(y, 1, 6), 'Epifania'), h(E + 1, "Lunedì dell'Angelo"), h(dayOf(y, 4, 25), 'Festa della Liberazione'), h(dayOf(y, 5, 1), 'Festa del Lavoro', 'public', true), h(dayOf(y, 6, 2), 'Festa della Repubblica'), h(dayOf(y, 8, 15), 'Ferragosto'), h(dayOf(y, 11, 1), 'Ognissanti'), h(dayOf(y, 12, 8), 'Immacolata Concezione'), h(dayOf(y, 12, 25), 'Natale', 'public', true), h(dayOf(y, 12, 26), 'Santo Stefano'));
      break;
    case 'SE': {
      // Midsummer Eve: the Friday from 19 to 25 June; All Saints' Day: the Saturday from 31 October to 6 November.
      const mid = dayOf(y, 6, 19) + ((5 - weekday(dayOf(y, 6, 19)) + 7) % 7);
      const allSaints = dayOf(y, 10, 31) + ((6 - weekday(dayOf(y, 10, 31)) + 7) % 7);
      out.push(h(dayOf(y, 1, 1), 'Nyårsdagen', 'public', true), h(dayOf(y, 1, 6), 'Trettondedag jul'), h(E - 2, 'Långfredagen'), h(E + 1, 'Annandag påsk'), h(dayOf(y, 5, 1), 'Första maj'), h(E + 39, 'Kristi himmelsfärds dag'), h(dayOf(y, 6, 6), 'Sveriges nationaldag'), h(mid, 'Midsommarafton', 'public', true), h(mid + 1, 'Midsommardagen'), h(allSaints, 'Alla helgons dag'), h(dayOf(y, 12, 25), 'Juldagen', 'public', true), h(dayOf(y, 12, 26), 'Annandag jul'));
      break;
    }
    case 'PL':
      out.push(h(dayOf(y, 1, 1), 'Nowy Rok', 'public', true), h(dayOf(y, 1, 6), 'Święto Trzech Króli', 'public', true), h(E, 'Wielkanoc', 'public', true), h(E + 1, 'Poniedziałek Wielkanocny', 'public', true), h(dayOf(y, 5, 1), 'Święto Pracy', 'public', true), h(dayOf(y, 5, 3), 'Święto Konstytucji 3 Maja', 'public', true), h(E + 60, 'Boże Ciało', 'public', true), h(dayOf(y, 8, 15), 'Wniebowzięcie Najświętszej Maryi Panny', 'public', true), h(dayOf(y, 11, 1), 'Wszystkich Świętych', 'public', true), h(dayOf(y, 11, 11), 'Narodowe Święto Niepodległości', 'public', true), h(dayOf(y, 12, 25), 'Boże Narodzenie', 'public', true), h(dayOf(y, 12, 26), 'Drugi dzień Bożego Narodzenia', 'public', true));
      break;
    case 'JP': {
      const days: [Day, string][] = [[dayOf(y, 1, 1), '元日 New Year’s Day'], [nthWeekday(y, 1, 1, 2), '成人の日 Coming of Age Day'], [dayOf(y, 2, 11), '建国記念の日 National Foundation Day'], [equinoxJP(y, false), '春分の日 Vernal Equinox Day'], [dayOf(y, 4, 29), '昭和の日 Shōwa Day'], [dayOf(y, 5, 3), '憲法記念日 Constitution Day'], [dayOf(y, 5, 4), 'みどりの日 Greenery Day'], [dayOf(y, 5, 5), 'こどもの日 Children’s Day'], [nthWeekday(y, 9, 1, 3), '敬老の日 Respect for the Aged Day'], [equinoxJP(y, true), '秋分の日 Autumnal Equinox Day'], [dayOf(y, 11, 3), '文化の日 Culture Day'], [dayOf(y, 11, 23), '勤労感謝の日 Labour Thanksgiving Day']];
      if (y >= 2020) days.push([dayOf(y, 2, 23), '天皇誕生日 Emperor’s Birthday']);
      // The Olympic years moved three holidays.
      if (y === 2020) days.push([dayOf(2020, 7, 23), '海の日 Marine Day'], [dayOf(2020, 7, 24), 'スポーツの日 Sports Day'], [dayOf(2020, 8, 10), '山の日 Mountain Day']);
      else if (y === 2021) days.push([dayOf(2021, 7, 22), '海の日 Marine Day'], [dayOf(2021, 7, 23), 'スポーツの日 Sports Day'], [dayOf(2021, 8, 8), '山の日 Mountain Day']);
      else days.push([nthWeekday(y, 7, 1, 3), '海の日 Marine Day'], [nthWeekday(y, 10, 1, 2), y >= 2020 ? 'スポーツの日 Sports Day' : '体育の日 Health and Sports Day'], [dayOf(y, 8, 11), '山の日 Mountain Day']);
      const taken = new Set(days.map(([d]) => d));
      for (const [d, name] of days) {
        out.push(h(d, name, 'public', d === dayOf(y, 1, 1)));
        // A holiday on a Sunday moves to the next day that isn't one.
        if (weekday(d) === 7) {
          let s = d + 1;
          while (taken.has(s)) s++;
          taken.add(s);
          out.push(h(s, '振替休日 Substitute holiday'));
        }
      }
      break;
    }
    case 'AU': {
      out.push(h(observedNext(dayOf(y, 1, 1)), "New Year's Day"), h(observedNext(dayOf(y, 1, 26)), 'Australia Day'), h(E - 2, 'Good Friday', 'public', true), h(E - 1, 'Easter Saturday'), h(E + 1, 'Easter Monday'), h(dayOf(y, 4, 25), 'Anzac Day'), h(nthWeekday(y, 5, 7, 2), "Mother's Day", 'retail'), h(nthWeekday(y, 6, 1, 2), y >= 2023 ? "King's Birthday" : "Queen's Birthday"), h(nthWeekday(y, 9, 7, 1), "Father's Day", 'retail'), h(nthWeekday(y, 10, 1, 1), 'Labour Day'), ...christmasBoxing(y, true));
      break;
    }
    case 'NZ': {
      // 1 and 2 January, each moved to the next weekday that isn't the other.
      const jan1 = dayOf(y, 1, 1);
      const w1 = weekday(jan1);
      const [ny, after] = w1 <= 4 ? [jan1, jan1 + 1] : w1 === 5 ? [jan1, jan1 + 3] : w1 === 6 ? [jan1 + 2, jan1 + 3] : [jan1 + 2, jan1 + 1];
      out.push(h(ny, "New Year's Day"), h(after, "Day after New Year's Day"), h(dayOf(y, 2, 6), 'Waitangi Day'), h(E - 2, 'Good Friday', 'public', true), h(E + 1, 'Easter Monday'), h(dayOf(y, 4, 25), 'Anzac Day'), h(nthWeekday(y, 6, 1, 1), y >= 2023 ? "King's Birthday" : "Queen's Birthday"), h(nthWeekday(y, 10, 1, 4), 'Labour Day'), ...christmasBoxing(y, true));
      if (MATARIKI[y]) out.push(h(parseDay(MATARIKI[y]!), 'Matariki'));
      break;
    }
    default:
      throw new Error(`no holiday rules for ${country}`);
  }
  // By day, then name by code unit (localeCompare would depend on the engine's locale data).
  return out.sort((a, b) => a.day - b.day || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Countries whose shops close on Sundays by law (Germany's Ladenschluss, Poland's Sunday trading ban). */
export const SUNDAY_CLOSED = new Set(['DE', 'PL']);

// ------------------------------------------------------------------ time zones

/** How a zone keeps daylight saving time. */
export type DstRule = 'none' | 'us' | 'eu' | 'au' | 'nz' | 'mx';

export interface Zone {
  id: string;
  /** Standard time's offset from UTC, in minutes. */
  std: number;
  dst: DstRule;
}

export const ZONES: Record<string, Zone> = {
  'America/New_York': { id: 'America/New_York', std: -300, dst: 'us' },
  'America/Toronto': { id: 'America/Toronto', std: -300, dst: 'us' },
  'America/Chicago': { id: 'America/Chicago', std: -360, dst: 'us' },
  'America/Denver': { id: 'America/Denver', std: -420, dst: 'us' },
  'America/Edmonton': { id: 'America/Edmonton', std: -420, dst: 'us' },
  'America/Phoenix': { id: 'America/Phoenix', std: -420, dst: 'none' },
  'America/Boise': { id: 'America/Boise', std: -420, dst: 'us' },
  'America/Detroit': { id: 'America/Detroit', std: -300, dst: 'us' },
  'America/Indiana/Indianapolis': { id: 'America/Indiana/Indianapolis', std: -300, dst: 'us' },
  'America/Anchorage': { id: 'America/Anchorage', std: -540, dst: 'us' },
  'America/Halifax': { id: 'America/Halifax', std: -240, dst: 'us' },
  'America/St_Johns': { id: 'America/St_Johns', std: -210, dst: 'us' },
  'America/Tijuana': { id: 'America/Tijuana', std: -480, dst: 'us' },
  'Pacific/Honolulu': { id: 'Pacific/Honolulu', std: -600, dst: 'none' },
  'America/Los_Angeles': { id: 'America/Los_Angeles', std: -480, dst: 'us' },
  'America/Vancouver': { id: 'America/Vancouver', std: -480, dst: 'us' },
  'America/Mexico_City': { id: 'America/Mexico_City', std: -360, dst: 'mx' },
  'America/Monterrey': { id: 'America/Monterrey', std: -360, dst: 'mx' },
  'Europe/London': { id: 'Europe/London', std: 0, dst: 'eu' },
  'Europe/Dublin': { id: 'Europe/Dublin', std: 0, dst: 'eu' },
  'Europe/Berlin': { id: 'Europe/Berlin', std: 60, dst: 'eu' },
  'Europe/Paris': { id: 'Europe/Paris', std: 60, dst: 'eu' },
  'Europe/Amsterdam': { id: 'Europe/Amsterdam', std: 60, dst: 'eu' },
  'Europe/Madrid': { id: 'Europe/Madrid', std: 60, dst: 'eu' },
  'Europe/Rome': { id: 'Europe/Rome', std: 60, dst: 'eu' },
  'Europe/Zurich': { id: 'Europe/Zurich', std: 60, dst: 'eu' },
  'Europe/Stockholm': { id: 'Europe/Stockholm', std: 60, dst: 'eu' },
  'Europe/Warsaw': { id: 'Europe/Warsaw', std: 60, dst: 'eu' },
  'Asia/Tokyo': { id: 'Asia/Tokyo', std: 540, dst: 'none' },
  'Australia/Sydney': { id: 'Australia/Sydney', std: 600, dst: 'au' },
  'Australia/Melbourne': { id: 'Australia/Melbourne', std: 600, dst: 'au' },
  'Australia/Brisbane': { id: 'Australia/Brisbane', std: 600, dst: 'none' },
  'Australia/Perth': { id: 'Australia/Perth', std: 480, dst: 'none' },
  'Australia/Adelaide': { id: 'Australia/Adelaide', std: 570, dst: 'au' },
  'Pacific/Auckland': { id: 'Pacific/Auckland', std: 720, dst: 'nz' },
};

const H = 3600;

/** The instants daylight saving starts and ends in a year, in UTC; for the southern rules, the start is in the
 * year's spring (September or October) and the end in its autumn (April). */
function dstBounds(rule: DstRule, std: number, y: number): [Instant, Instant] | null {
  const off = std * 60;
  switch (rule) {
    case 'us':
      // Since 2007: the second Sunday of March at 02:00 standard, to the first Sunday of November at 02:00 daylight.
      return [nthWeekday(y, 3, 7, 2) * 86400 + 2 * H - off, nthWeekday(y, 11, 7, 1) * 86400 + 2 * H - off - H];
    case 'eu':
      // The last Sunday of March at 01:00 UTC to the last Sunday of October at 01:00 UTC.
      return [nthWeekday(y, 3, 7, -1) * 86400 + H, nthWeekday(y, 10, 7, -1) * 86400 + H];
    case 'mx':
      // The first Sunday of April to the last Sunday of October, at 02:00 local, until Mexico ended it in October 2022.
      if (y > 2022) return null;
      return [nthWeekday(y, 4, 7, 1) * 86400 + 2 * H - off, nthWeekday(y, 10, 7, -1) * 86400 + 2 * H - off - H];
    case 'au':
      // The first Sunday of October at 02:00 standard; ends the first Sunday of April at 03:00 daylight.
      return [nthWeekday(y, 10, 7, 1) * 86400 + 2 * H - off, nthWeekday(y, 4, 7, 1) * 86400 + 3 * H - off - H];
    case 'nz':
      // The last Sunday of September at 02:00 standard; ends the first Sunday of April at 03:00 daylight.
      return [nthWeekday(y, 9, 7, -1) * 86400 + 2 * H - off, nthWeekday(y, 4, 7, 1) * 86400 + 3 * H - off - H];
    default:
      return null;
  }
}

/** The zone's offset from UTC at an instant, in minutes. */
export function offsetAt(zone: Zone, t: Instant): number {
  if (zone.dst === 'none') return zone.std;
  const y = ymd(Math.floor(t / 86400))[0];
  const b = dstBounds(zone.dst, zone.std, y);
  if (!b) return zone.std;
  const [start, end] = b;
  const southern = zone.dst === 'au' || zone.dst === 'nz';
  const inDst = southern ? t >= start || t < end : t >= start && t < end;
  return inDst ? zone.std + 60 : zone.std;
}

/** The instant of a local wall-clock time (seconds since the epoch as if the zone were UTC). A time that doesn't exist
 * (the hour skipped in spring) is read an hour later; a time that happens twice (the hour repeated in autumn) is read
 * as the first. */
export function localToInstant(zone: Zone, local: number): Instant {
  const guess = local - zone.std * 60;
  const o1 = offsetAt(zone, guess - 60 * 60);
  const t1 = local - o1 * 60;
  if (offsetAt(zone, t1) === o1) return t1;
  const o2 = offsetAt(zone, guess + 60 * 60);
  const t2 = local - o2 * 60;
  if (offsetAt(zone, t2) === o2) return t2;
  // In the gap: the wall clock jumps over it, so read it on standard time, which is the daylight clock an hour later.
  return local - zone.std * 60;
}

function pad(n: number, w: number): string {
  let s = String(n);
  while (s.length < w) s = `0${s}`;
  return s;
}

function clock(sec: number): string {
  const s = ((sec % 86400) + 86400) % 86400;
  return `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`;
}

/** An instant as UTC: 2024-03-15T18:23:05Z. */
export function isoUtc(t: Instant): string {
  return `${iso(Math.floor(t / 86400))}T${clock(t)}Z`;
}

/** An instant in a zone, with its offset: 2024-03-15T14:23:05-04:00. */
export function isoZoned(t: Instant, zone: Zone): string {
  const off = offsetAt(zone, t);
  const local = t + off * 60;
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return `${iso(Math.floor(local / 86400))}T${clock(local)}${sign}${pad2(Math.floor(a / 60))}:${pad2(a % 60)}`;
}

/** An instant as the zone's wall clock, with no offset, as a point-of-sale system writes it: 2024-03-15 14:23:05. */
export function wallClock(t: Instant, zone: Zone): string {
  const local = t + offsetAt(zone, t) * 60;
  return `${iso(Math.floor(local / 86400))} ${clock(local)}`;
}

export { pad };
