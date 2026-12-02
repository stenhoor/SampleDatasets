/**
 * What every view shares: where its outputs go, and reading the core tables it is built from (held in a MemorySink:
 * views are built from the core in memory, up to the medium tier).
 */
import { pow10 } from '../dmath.ts';
import type { Cell } from '../format.ts';
import type { Column, ColumnType, Table } from '../schema.ts';
import type { MemorySink } from '../sink.ts';
import type { World } from '../world.ts';

/** Where a view writes: tables (as rows, appended) and files (text or bytes). */
export interface ViewOut {
  table(view: string, t: Table, rows: Cell[][]): void;
  file(path: string, data: string | Uint8Array): void;
}

/** Keeps a view's outputs in memory, for tests and a page. */
export class MemoryViewOut implements ViewOut {
  readonly tables = new Map<string, { table: Table; rows: Cell[][] }>();
  readonly files = new Map<string, string | Uint8Array>();
  table(view: string, t: Table, rows: Cell[][]): void {
    const k = `${view}/${t.name}`;
    let e = this.tables.get(k);
    if (!e) this.tables.set(k, (e = { table: t, rows: [] }));
    for (const r of rows) e.rows.push(r);
  }
  file(path: string, data: string | Uint8Array): void {
    this.files.set(path, data);
  }
}

export interface ViewContext {
  world: World;
  core: MemorySink;
  out: ViewOut;
}

/** A table's rows and the index of each column by name. */
export function read(core: MemorySink, table: string): { rows: Cell[][]; at: Record<string, number> } {
  const t = core.tables.get(table);
  if (!t) return { rows: [], at: {} };
  return { rows: t.rows, at: Object.fromEntries(t.table.columns.map((c, i) => [c.name, i])) };
}

export const col = (name: string, type: ColumnType, about: string, extra: Partial<Column> = {}): Column => ({ name, type, about, ...extra });

export function viewTable(name: string, about: string, grain: string, key: string[], columns: Column[]): Table {
  return { name, group: 'sales', about, grain, key, columns };
}

/** Local minor units to US cents on a day: × 10^(2 − places) ÷ units per dollar. */
export function toUsdCents(world: World, minor: number, currency: string, day: number, places: number): number {
  const s = world.fx[currency]!;
  const per = s.values[Math.min(s.values.length - 1, Math.max(0, day - s.from))]!;
  return (minor * pow10(2 - places)) / per;
}
