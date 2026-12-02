/**
 * Writing values: CSV cells and fixed-point numbers.
 *
 * Numbers reach an output only as whole numbers or as fixed-point strings made from whole numbers, never through a
 * float's own printing, so the bytes are the same in every engine. A non-whole number given to a cell is a bug and
 * throws.
 */

import { pow10 } from './dmath.ts';

export type Cell = string | number | boolean | null | undefined;

function padStart(s: string, w: number): string {
  while (s.length < w) s = `0${s}`;
  return s;
}

/** x with `places` decimal places (0 to 9), rounded half away from zero on x·10^places. */
export function fixed(x: number, places: number): string {
  if (!Number.isFinite(x)) throw new Error(`not a finite number: ${x}`);
  const scale = pow10(places);
  const n = Math.round(Math.abs(x) * scale);
  const sign = x < 0 && n !== 0 ? '-' : '';
  if (places === 0) return `${sign}${n}`;
  const whole = Math.floor(n / scale);
  const frac = n - whole * scale;
  return `${sign}${whole}.${padStart(String(frac), places)}`;
}

/** An amount held in minor units (cents, öre; yen are their own minor unit) with the currency's decimal places. */
export function money(minor: number, places = 2): string {
  if (!Number.isInteger(minor)) throw new Error(`money must be whole minor units: ${minor}`);
  if (places === 0) return String(minor);
  const scale = pow10(places);
  const a = Math.abs(minor);
  const whole = Math.floor(a / scale);
  return `${minor < 0 ? '-' : ''}${whole}.${padStart(String(a - whole * scale), places)}`;
}

/** Round to whole minor units. */
export function toMinor(amount: number, places = 2): number {
  return Math.round(amount * pow10(places));
}

/** A whole number zero-padded to a width. */
export function pad(n: number, width: number): string {
  return padStart(String(n), width);
}

const NEEDS_QUOTES = /[",\r\n]|^\s|\s$/;

/** One CSV cell (RFC 4180): empty for null, quoted when it holds a comma, a quote, a line break or edge spaces. */
export function csvCell(v: Cell): string {
  if (v === null || v === undefined) return '';
  // An empty string is written quoted, so it reads apart from NULL (an empty field).
  if (v === '') return '""';
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new Error(`format a non-whole number before writing it: ${v}`);
    return String(v);
  }
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return NEEDS_QUOTES.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
}

/** One CSV record, without its line ending. */
export function csvRow(cells: readonly Cell[], delimiter = ','): string {
  if (delimiter === ',') return cells.map(csvCell).join(',');
  return cells
    .map((c) => {
      const s = csvCell(c);
      return s.includes(delimiter) && !s.startsWith('"') ? `"${s}"` : s;
    })
    .join(delimiter);
}

/** A value as JSON, refusing non-whole numbers for the same reason as cells. */
export function jsonValue(v: unknown): string {
  return JSON.stringify(v, (_k, x) => {
    if (typeof x === 'number' && !Number.isInteger(x)) throw new Error(`format a non-whole number before writing it: ${x}`);
    return x;
  });
}
