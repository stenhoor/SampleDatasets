/**
 * Where generated rows go. The generator opens each table once, then writes its rows in blocks, by month for the big
 * tables (`part` is YYYY-MM). A sink can keep them in memory (tests, a page), write files (Node), or load an engine.
 */
import type { Cell } from './format.ts';
import type { Table } from './schema.ts';

export interface Sink {
  open(table: Table): void;
  write(table: string, rows: Cell[][], part?: string): void;
  close(): void | Promise<void>;
}

/** Keeps every row in memory, by table: for tests and the small tiers in a page. */
export class MemorySink implements Sink {
  readonly tables = new Map<string, { table: Table; rows: Cell[][] }>();
  open(table: Table): void {
    if (!this.tables.has(table.name)) this.tables.set(table.name, { table, rows: [] });
  }
  write(table: string, rows: Cell[][]): void {
    const t = this.tables.get(table);
    if (!t) throw new Error(`write to ${table} before it was opened`);
    for (const r of rows) t.rows.push(r);
  }
  close(): void {}
  /** A table's rows as objects keyed by column name. */
  objects(table: string): Record<string, Cell>[] {
    const t = this.tables.get(table);
    if (!t) return [];
    const names = t.table.columns.map((c) => c.name);
    return t.rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? null])));
  }
  rows(table: string): Cell[][] {
    return this.tables.get(table)?.rows ?? [];
  }
}

/** Counts rows by table, writing nothing: for planning and benchmarks. */
export class CountSink implements Sink {
  readonly counts = new Map<string, number>();
  open(table: Table): void {
    if (!this.counts.has(table.name)) this.counts.set(table.name, 0);
  }
  write(table: string, rows: Cell[][]): void {
    this.counts.set(table, (this.counts.get(table) ?? 0) + rows.length);
  }
  close(): void {}
}

/** Sends every write to several sinks. */
export class TeeSink implements Sink {
  readonly #sinks: Sink[];
  constructor(sinks: Sink[]) {
    this.#sinks = sinks;
  }
  open(table: Table): void {
    for (const s of this.#sinks) s.open(table);
  }
  write(table: string, rows: Cell[][], part?: string): void {
    for (const s of this.#sinks) s.write(table, rows, part);
  }
  async close(): Promise<void> {
    for (const s of this.#sinks) await s.close();
  }
}
