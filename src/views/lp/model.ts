/**
 * A linear or mixed-integer model as smaltlp reads it, and its three written forms: MPS (free, and fixed where every
 * name and number fits), CPLEX LP, and the long tables `@smaltworks/smaltlp/tables` builds a model from (variables,
 * limits, terms).
 *
 * The writers follow smaltlp's own (src/io/mps.ts `writeMps`, src/io/lp.ts `writeLp`): one entry a line, integer
 * columns between MARKER lines, BV for a 0–1 integer, LO 0 for an integer with no upper bound, the objective a row
 * named first. Every number is a decimal of at most six places, written by `dec`, so the files are the same bytes in
 * every engine. No row is ranged: a band is two rows, since the tables form has no ranges.
 */
import { fixed } from '../../format.ts';

export type Sense = '<=' | '>=' | '=';

export interface Col {
  name: string;
  cost: number;
  /** null: no lower bound (−∞). */
  lo: number | null;
  /** null: no upper bound (+∞). */
  up: number | null;
  integer: boolean;
}

export interface Row {
  name: string;
  sense: Sense;
  rhs: number;
}

export class Model {
  readonly cols: Col[] = [];
  readonly rows: Row[] = [];
  /** Each column's entries: [row index, coefficient]. */
  readonly byCol: [number, number][][] = [];
  readonly #colAt = new Map<string, number>();
  readonly #rowAt = new Map<string, number>();
  readonly name: string;
  readonly sense: 'minimize' | 'maximize';
  readonly objectiveName: string;
  constructor(name: string, sense: 'minimize' | 'maximize', objectiveName = 'cost') {
    this.name = name;
    this.sense = sense;
    this.objectiveName = objectiveName;
  }
  col(name: string, cost: number, lo: number | null = 0, up: number | null = null, integer = false): number {
    if (this.#colAt.has(name)) throw new Error(`${this.name}: a second column named ${name}`);
    this.#colAt.set(name, this.cols.length);
    this.cols.push({ name, cost, lo, up, integer });
    this.byCol.push([]);
    return this.cols.length - 1;
  }
  row(name: string, sense: Sense, rhs: number): number {
    if (this.#rowAt.has(name)) throw new Error(`${this.name}: a second row named ${name}`);
    this.#rowAt.set(name, this.rows.length);
    this.rows.push({ name, sense, rhs });
    return this.rows.length - 1;
  }
  set(row: number, col: number, value: number): void {
    if (value !== 0) this.byCol[col]!.push([row, value]);
  }
  colIndex(name: string): number | undefined {
    return this.#colAt.get(name);
  }
  get nonzeros(): number {
    return this.byCol.reduce((s, e) => s + e.length, 0);
  }
  get integers(): number {
    return this.cols.filter((c) => c.integer).length;
  }
}

/** A number as a decimal of at most six places, trailing zeros dropped ("-0" never written). */
export function dec(v: number): string {
  const s = fixed(v, 6);
  if (!s.includes('.')) return s === '-0' ? '0' : s;
  const t = s.replace(/0+$/, '').replace(/\.$/, '');
  return t === '-0' ? '0' : t;
}

const shortCol = (j: number) => `C${String(j + 1).padStart(7, '0')}`;
const shortRow = (i: number) => `R${String(i + 1).padStart(7, '0')}`;

/** The names fixed MPS gives each column and row (8 characters: C0000001, R0000001); the tables carry both. */
export function shortNames(m: Model): { cols: string[]; rows: string[] } {
  return { cols: m.cols.map((_, j) => shortCol(j)), rows: m.rows.map((_, i) => shortRow(i)) };
}

/** Whether every number fits fixed MPS's 12 characters. */
export function fitsFixed(m: Model): boolean {
  const ok = (v: number) => dec(v).length <= 12;
  for (const c of m.cols) if (!ok(c.cost) || (c.lo !== null && !ok(c.lo)) || (c.up !== null && !ok(c.up))) return false;
  for (const r of m.rows) if (!ok(r.rhs)) return false;
  for (const e of m.byCol) for (const [, v] of e) if (!ok(v)) return false;
  return true;
}

/** MPS text, free or fixed (fixed uses the short names). */
export function mpsText(m: Model, form: 'free' | 'fixed' = 'free'): string {
  const fixedForm = form === 'fixed';
  const short = fixedForm ? shortNames(m) : null;
  const colName = (j: number) => (short ? short.cols[j]! : m.cols[j]!.name);
  const rowName = (i: number) => (short ? short.rows[i]! : m.rows[i]!.name);
  const obj = fixedForm ? 'COST' : m.objectiveName;
  const line = (code: string, ...f: string[]): string => {
    if (!fixedForm) return ` ${[code, ...f].filter((x) => x !== '').join(' ')}`;
    const starts = code === '' ? [4, 14, 24, 39, 49] : [1, 4, 14, 24, 39, 49];
    const parts = code === '' ? f : [code, ...f];
    let s = '';
    parts.forEach((x, k) => (s = s.padEnd(starts[k]!) + x));
    return s.trimEnd();
  };
  const out: string[] = [fixedForm ? `NAME          ${m.name}` : `NAME ${m.name}`];
  if (m.sense === 'maximize') out.push('OBJSENSE', '    MAX');
  out.push('ROWS', line('N', obj));
  m.rows.forEach((r, i) => out.push(line(r.sense === '=' ? 'E' : r.sense === '<=' ? 'L' : 'G', rowName(i))));
  out.push('COLUMNS');
  let inInt = false;
  let marker = 0;
  const markerLine = (start: boolean) => {
    const name = `MARKER${String(marker++).padStart(fixedForm ? 2 : 1, '0')}`;
    return fixedForm ? line('', name, "'MARKER'", '', start ? "'INTORG'" : "'INTEND'") : `    ${name} 'MARKER' ${start ? "'INTORG'" : "'INTEND'"}`;
  };
  m.cols.forEach((c, j) => {
    if (c.integer !== inInt) {
      out.push(markerLine(c.integer));
      inInt = c.integer;
    }
    const pairs: [string, number][] = [];
    if (c.cost !== 0) pairs.push([obj, c.cost]);
    for (const [i, v] of m.byCol[j]!) pairs.push([rowName(i), v]);
    if (pairs.length === 0) pairs.push([obj, 0]);
    for (const [rn, v] of pairs) out.push(line('', colName(j), rn, dec(v)));
  });
  if (inInt) out.push(markerLine(false));
  const rhs: string[] = [];
  m.rows.forEach((r, i) => {
    if (r.rhs !== 0) rhs.push(line('', 'RHS', rowName(i), dec(r.rhs)));
  });
  if (rhs.length) out.push('RHS', ...rhs);
  const bounds: string[] = [];
  m.cols.forEach((c, j) => {
    const b = (type: string, v?: number) => bounds.push(line(type, 'BND', colName(j), v === undefined ? '' : dec(v)));
    const lo = c.lo;
    const up = c.up;
    if (c.integer && lo === 0 && up === 1) return b('BV');
    if (lo !== null && up !== null && lo === up) return b('FX', lo);
    if (lo === null && up === null) return b('FR');
    if (lo === null) b('MI');
    else if (lo !== 0 || c.integer || (up !== null && up < 0)) b('LO', lo);
    if (up !== null) b('UP', up);
  });
  if (bounds.length) out.push('BOUNDS', ...bounds);
  out.push('ENDATA', '');
  return out.join('\n');
}

/** CPLEX LP text. */
export function lpText(m: Model, comment: string): string {
  const name = (j: number) => m.cols[j]!.name;
  const terms = (pairs: [number, number][]) => pairs.map(([j, v]) => `${v < 0 ? '-' : '+'}${dec(Math.abs(v))} ${name(j)}`).join(' ');
  const out: string[] = [`\\ ${comment}`, m.sense === 'maximize' ? 'Maximize' : 'Minimize'];
  const objPairs: [number, number][] = [];
  const mentioned = new Uint8Array(m.cols.length);
  m.cols.forEach((c, j) => {
    if (c.cost !== 0) {
      objPairs.push([j, c.cost]);
      mentioned[j] = 1;
    }
  });
  out.push(` ${m.objectiveName}:${objPairs.length ? ` ${terms(objPairs)}` : ''}`, 'Subject To');
  const byRow: [number, number][][] = m.rows.map(() => []);
  m.byCol.forEach((e, j) => {
    for (const [i, v] of e) {
      byRow[i]!.push([j, v]);
      mentioned[j] = 1;
    }
  });
  m.rows.forEach((r, i) => {
    const lhs = byRow[i]!.length ? terms(byRow[i]!) : `+0 ${name(0)}`;
    out.push(` ${r.name}: ${lhs} ${r.sense} ${dec(r.rhs)}`);
  });
  const bounds: string[] = [];
  const generals: string[] = [];
  const binaries: string[] = [];
  m.cols.forEach((c, j) => {
    const n = name(j);
    const lo = c.lo;
    const up = c.up;
    if (c.integer && lo === 0 && up === 1) return void binaries.push(n);
    if (c.integer) generals.push(n);
    if (lo !== null && up !== null && lo === up) bounds.push(` ${n} = ${dec(lo)}`);
    else if (lo === null && up === null) bounds.push(` ${n} free`);
    else if (lo === null) bounds.push(` -inf <= ${n} <= ${dec(up!)}`);
    else if (up === null) {
      if (lo !== 0 || (!mentioned[j] && !c.integer)) bounds.push(` ${n} >= ${dec(lo)}`);
    } else if (lo === 0 && up >= 0) bounds.push(` ${n} <= ${dec(up)}`);
    else bounds.push(` ${dec(lo)} <= ${n} <= ${dec(up)}`);
  });
  if (bounds.length) out.push('Bounds', ...bounds);
  if (generals.length) out.push('Generals', ...generals.map((s) => ` ${s}`));
  if (binaries.length) out.push('Binaries', ...binaries.map((s) => ` ${s}`));
  out.push('End', '');
  return out.join('\n');
}

/** A name safe in LP and free MPS files: letters, digits and underscores, starting with a letter. */
export function safeName(s: string): string {
  const t = s.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[A-Za-z]/.test(t) ? t : `x_${t}`;
}
