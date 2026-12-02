/**
 * Writes tables as CSV files (RFC 4180, UTF-8, a header row, LF line endings): `<dir>/<table>.csv`, or for a table
 * partitioned by month `<dir>/<table>/<YYYY-MM>.csv`. Node only. Each file's SHA-256 goes in the manifest the CLI
 * writes, so a dataset made anywhere can be checked against one made here.
 */
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { csvRow, type Cell } from '../format.ts';
import type { Table } from '../schema.ts';
import type { Sink } from '../sink.ts';

interface Open {
  fd: number;
  hash: ReturnType<typeof createHash>;
  rows: number;
  bytes: number;
  buffer: string[];
  size: number;
}

export interface FileInfo {
  path: string;
  table: string;
  rows: number;
  bytes: number;
  sha256: string;
}

export class CsvSink implements Sink {
  readonly files: FileInfo[] = [];
  #tables = new Map<string, Table>();
  #open = new Map<string, Open>();
  /** The part a partitioned table is writing: months come in order, so an older one is closed when a newer begins. */
  #current = new Map<string, string>();

  readonly dir: string;
  readonly #partition: boolean;

  /** `partition`: write the big tables a file a month (the large tiers), else one file a table. */
  constructor(dir: string, partition = true) {
    this.dir = dir;
    this.#partition = partition;
    mkdirSync(dir, { recursive: true });
  }

  open(table: Table): void {
    this.#tables.set(table.name, this.#partition ? table : { ...table, partition: undefined });
    if (!this.#tables.get(table.name)!.partition) this.#file(table.name, `${table.name}.csv`);
  }

  #file(table: string, rel: string): Open {
    let f = this.#open.get(rel);
    if (f) return f;
    const path = join(this.dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    const t = this.#tables.get(table)!;
    f = { fd: openSync(path, 'w'), hash: createHash('sha256'), rows: 0, bytes: 0, buffer: [], size: 0 };
    this.#open.set(rel, f);
    this.#append(f, `${t.columns.map((c) => c.name).join(',')}\n`);
    return f;
  }

  #append(f: Open, s: string): void {
    f.buffer.push(s);
    f.size += s.length;
    if (f.size > 1 << 20) this.#flush(f);
  }

  #flush(f: Open): void {
    if (!f.buffer.length) return;
    const chunk = Buffer.from(f.buffer.join(''), 'utf8');
    writeSync(f.fd, chunk);
    f.hash.update(chunk);
    f.bytes += chunk.length;
    f.buffer = [];
    f.size = 0;
  }

  write(table: string, rows: Cell[][], part?: string): void {
    const t = this.#tables.get(table);
    if (!t) throw new Error(`write to ${table} before it was opened`);
    const rel = t.partition ? `${table}/${part ?? 'all'}.csv` : `${table}.csv`;
    if (t.partition) {
      const was = this.#current.get(table);
      if (was && was !== rel && was < rel) this.#finish(was);
      if (!was || was < rel) this.#current.set(table, rel);
    }
    const f = this.#file(table, rel);
    let s = '';
    for (const r of rows) {
      s += `${csvRow(r)}\n`;
      if (s.length > 1 << 16) {
        this.#append(f, s);
        s = '';
      }
    }
    if (s) this.#append(f, s);
    f.rows += rows.length;
  }

  #finish(rel: string): void {
    const f = this.#open.get(rel);
    if (!f) return;
    this.#flush(f);
    closeSync(f.fd);
    this.files.push({ path: rel, table: rel.split('/')[0]!.replace(/\.csv$/, ''), rows: f.rows, bytes: f.bytes, sha256: f.hash.digest('hex') });
    this.#open.delete(rel);
  }

  close(): void {
    for (const rel of [...this.#open.keys()]) this.#finish(rel);
    this.files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
}
