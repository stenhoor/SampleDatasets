/**
 * How the feeds are written: SHA-256 (pure, so a file's hash is the same in every engine and needs no Node), CSV in a
 * source's own dialect, NDJSON with decimal numbers written from whole numbers, the date styles tills write, and
 * Latin-1 bytes for the file a till sent in the wrong encoding.
 */

// ------------------------------------------------------------------ SHA-256 (FIPS 180-4)

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** The SHA-256 of bytes, as 64 lowercase hex digits. */
export function sha256Hex(bytes: Uint8Array): string {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const n = bytes.length;
  // The message, a 1 bit, zeros, and its length in bits as 64 bits big-endian, to a whole number of 64-byte blocks.
  const total = (((n + 9 + 63) >>> 6) << 6);
  const m = new Uint8Array(total);
  m.set(bytes);
  m[n] = 0x80;
  const bits = n * 8;
  const hi = Math.floor(bits / 4294967296);
  const lo = bits >>> 0;
  m[total - 8] = hi >>> 24; m[total - 7] = (hi >>> 16) & 0xff; m[total - 6] = (hi >>> 8) & 0xff; m[total - 5] = hi & 0xff;
  m[total - 4] = lo >>> 24; m[total - 3] = (lo >>> 16) & 0xff; m[total - 2] = (lo >>> 8) & 0xff; m[total - 1] = lo & 0xff;
  const w = new Uint32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((m[j]! << 24) | (m[j + 1]! << 16) | (m[j + 2]! << 8) | m[j + 3]!) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!;
      const b = w[i - 2]!;
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h[0]!, b = h[1]!, c = h[2]!, d = h[3]!, e = h[4]!, f = h[5]!, g = h[6]!, k = h[7]!;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (k + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      k = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0; h[1] = (h[1]! + b) >>> 0; h[2] = (h[2]! + c) >>> 0; h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0; h[5] = (h[5]! + f) >>> 0; h[6] = (h[6]! + g) >>> 0; h[7] = (h[7]! + k) >>> 0;
  }
  let out = '';
  for (let i = 0; i < 8; i++) out += h[i]!.toString(16).padStart(8, '0');
  return out;
}

const encoder = new TextEncoder();

/** A text's UTF-8 bytes (what a writer puts on disk for a string). */
export const utf8 = (text: string): Uint8Array => encoder.encode(text);

/** A text as ISO-8859-1 bytes, as a till configured for Latin-1 writes it: a character beyond it becomes '?'. */
export function latin1(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out[i] = c < 256 ? c : 0x3f;
  }
  return out;
}

// ------------------------------------------------------------------ CSV dialects

export interface Dialect {
  delimiter: ',' | ';';
  /** The decimal mark numbers are written with. */
  decimal: '.' | ',';
  eol: '\n' | '\r\n';
  /** A UTF-8 byte-order mark first, as spreadsheet exports write. */
  bom: boolean;
}

export const PLAIN: Dialect = { delimiter: ',', decimal: '.', eol: '\n', bom: false };

/** One cell in a dialect: quoted when it holds the delimiter, a quote, a line break or edge spaces. */
export function cell(v: string | null, d: Dialect): string {
  if (v === null) return '';
  const needs = v.includes(d.delimiter) || v.includes('"') || v.includes('\n') || v.includes('\r') || /^\s|\s$/.test(v);
  return needs ? `"${v.replaceAll('"', '""')}"` : v;
}

/** A CSV file: the header and rows, in the dialect, each line ended. */
export function csvText(header: readonly string[], rows: readonly (readonly (string | null)[])[], d: Dialect): string {
  const lines = [header.map((h) => cell(h, d)).join(d.delimiter), ...rows.map((r) => r.map((c) => cell(c, d)).join(d.delimiter))];
  return `${d.bom ? '﻿' : ''}${lines.join(d.eol)}${d.eol}`;
}

/** A decimal string (made by `fixed` or `money`) with the dialect's mark. */
export const mark = (s: string, d: Dialect): string => (d.decimal === ',' ? s.replace('.', ',') : s);

// ------------------------------------------------------------------ NDJSON

/** A number written as it stands in the JSON text: a decimal made from whole numbers, never a float's own printing. */
export class Num {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

export type JsonValue = string | number | boolean | null | Num | JsonValue[] | { [key: string]: JsonValue };

/** A value as JSON text, keys in the order given; a non-whole number must come as a Num. */
export function jsonText(v: JsonValue): string {
  if (v === null) return 'null';
  if (v instanceof Num) return v.text;
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new Error(`write a non-whole number as a Num: ${v}`);
    return String(v);
  }
  if (Array.isArray(v)) return `[${v.map(jsonText).join(',')}]`;
  return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}:${jsonText(x)}`).join(',')}}`;
}

// ------------------------------------------------------------------ dates and times

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 'YYYY-MM-DD HH:MM:SS' as an American till writes it: M/D/YYYY h:mm:ss AM. */
export function usStamp(local: string): string {
  const y = local.slice(0, 4), m = Number(local.slice(5, 7)), d = Number(local.slice(8, 10));
  const h = Number(local.slice(11, 13));
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${m}/${d}/${y} ${h12}:${local.slice(14, 16)}:${local.slice(17, 19)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** 'YYYY-MM-DD HH:MM:SS' as a European till writes it: DD.MM.YYYY HH:MM:SS. */
export const euStamp = (local: string): string => `${local.slice(8, 10)}.${local.slice(5, 7)}.${local.slice(0, 4)} ${local.slice(11, 19)}`;

/** 'YYYY-MM-DD' in words, as the rate publisher writes it: 03 November 2025. */
export const wordsDate = (isoDay: string): string => `${isoDay.slice(8, 10)} ${MONTH_NAMES[Number(isoDay.slice(5, 7)) - 1]} ${isoDay.slice(0, 4)}`;

/** Seconds since the epoch of 'YYYY-MM-DDTHH:MM:SSZ' or 'YYYY-MM-DD HH:MM:SS' (read as UTC). */
export function secondsOf(stamp: string): number {
  const y = Number(stamp.slice(0, 4)), mo = Number(stamp.slice(5, 7)), d = Number(stamp.slice(8, 10));
  const yy = mo <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * ((mo + 9) % 12) + 2) / 5) + d - 1;
  const day = era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
  return day * 86400 + Number(stamp.slice(11, 13)) * 3600 + Number(stamp.slice(14, 16)) * 60 + Number(stamp.slice(17, 19));
}
