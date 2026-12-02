/**
 * smaltset in Node: write a tier's dataset to a folder, with its schema and a manifest of every file's SHA-256.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Cell } from '../format.ts';
import { generate, resolveTables } from '../generate.ts';
import { VERSION } from '../index.ts';
import { ddl, TABLES, type Table } from '../schema.ts';
import { MemorySink, type Sink } from '../sink.ts';
import { EVENTS } from '../stories.ts';
import { buildViews, resolveViews, VIEW_TIERS, type ViewOut } from '../views/index.ts';
import { makeWorld, type Options } from '../world.ts';
import { CsvSink, type FileInfo } from './csv-sink.ts';

export { CsvSink, type FileInfo };

export interface WriteOptions extends Options {
  /** Tables and groups to write (default all). */
  tables?: string[];
  /** Views to build beside the core ('all' for every view; default none). Up to the medium tier. */
  views?: string[];
}

export interface ViewFiles {
  name: string;
  about: string;
  files: { path: string; rows: number | null; bytes: number; sha256: string }[];
}

export interface Manifest {
  generator: string;
  dataset: string;
  notice: string;
  seed: number;
  tier: string;
  from: string;
  to: string;
  files: FileInfo[];
  rows: Record<string, number>;
  events: string[];
  views: ViewFiles[];
}

/** Passes on only the chosen tables (the views read every table; the folder gets the chosen ones). */
class Only implements Sink {
  readonly #inner: Sink;
  readonly #names: Set<string>;
  constructor(inner: Sink, names: Set<string>) {
    this.#inner = inner;
    this.#names = names;
  }
  open(table: Table): void {
    if (this.#names.has(table.name)) this.#inner.open(table);
  }
  write(table: string, rows: Cell[][], part?: string): void {
    if (this.#names.has(table)) this.#inner.write(table, rows, part);
  }
  close(): void {}
}

/** Both sinks get every table. */
class Both implements Sink {
  readonly #a: Sink;
  readonly #b: Sink;
  constructor(a: Sink, b: Sink) {
    this.#a = a;
    this.#b = b;
  }
  open(table: Table): void {
    this.#a.open(table);
    this.#b.open(table);
  }
  write(table: string, rows: Cell[][], part?: string): void {
    this.#a.write(table, rows, part);
    this.#b.write(table, rows, part);
  }
  close(): void {}
}

/** Generate and write: `<dir>/core/<table>.csv` (monthly files for the big tables), `<dir>/schema.json`,
 * `<dir>/schema.sql` and `<dir>/manifest.json`. The manifest holds no time of making, so the same seed and tier give
 * a byte-identical folder. */
export function writeDataset(dir: string, o: WriteOptions = {}): Manifest {
  const views = o.views?.length ? resolveViews(o.views) : [];
  if (views.length && !VIEW_TIERS.includes(o.tier ?? 'xs')) throw new Error(`views are built up to the medium tier (the core in memory); ${o.tier} writes the core only`);
  const world = makeWorld(o);
  mkdirSync(dir, { recursive: true });
  // Monthly files from the medium tier up; one file a table below, as a test or a page would rather load.
  const sink = new CsvSink(join(dir, 'core'), !['xs', 's'].includes(world.tier.name));
  const tables = resolveTables(o.tables ?? 'all');
  const core = views.length ? new MemorySink() : null;
  generate(world, core ? new Both(new Only(sink, tables), core) : sink, core ? resolveTables('all') : tables);
  sink.close();
  // The views: each a folder of CSV tables and its own files, under views/.
  const viewFiles: ViewFiles[] = [];
  for (const v of views) {
    const csv = new CsvSink(join(dir, 'views', v.name), false);
    const opened = new Set<string>();
    const files: ViewFiles['files'] = [];
    const out: ViewOut = {
      table(_view, t, rows) {
        if (!opened.has(t.name)) {
          csv.open(t);
          opened.add(t.name);
        }
        csv.write(t.name, rows);
      },
      file(path, data) {
        const full = join(dir, 'views', path);
        mkdirSync(dirname(full), { recursive: true });
        const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
        writeFileSync(full, bytes);
        files.push({ path: `views/${path}`, rows: null, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
      },
    };
    buildViews(world, core!, [v], out);
    csv.close();
    for (const f of csv.files) files.push({ path: `views/${v.name}/${f.path}`, rows: f.rows, bytes: f.bytes, sha256: f.sha256 });
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    viewFiles.push({ name: v.name, about: v.about, files });
  }
  const chosen = TABLES.filter((t) => tables.has(t.name));
  writeFileSync(join(dir, 'schema.json'), `${JSON.stringify({ dataset: 'Smalt Coffee & Tea', generator: `smaltset ${VERSION}`, tables: chosen, views: views.map((v) => ({ name: v.name, about: v.about, tables: v.tables })) }, null, 2)}\n`);
  writeFileSync(join(dir, 'schema.sql'), ddl(chosen));
  const rows: Record<string, number> = {};
  for (const f of sink.files) rows[f.table] = (rows[f.table] ?? 0) + f.rows;
  const manifest: Manifest = {
    generator: `smaltset ${VERSION}`,
    dataset: 'Smalt Coffee & Tea',
    notice: 'Sample data only. A fictional company on real geography; people, businesses and figures are generated.',
    seed: world.seed,
    tier: world.tier.name,
    from: world.tier.from,
    to: world.tier.to,
    files: sink.files.map((f) => ({ ...f, path: `core/${f.path}` })),
    rows,
    events: EVENTS.map((e) => e.id),
    views: viewFiles,
  };
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
