/**
 * smaltset in Node: write a tier's dataset to a folder, with its schema and a manifest of every file's SHA-256.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generate, resolveTables } from '../generate.ts';
import { VERSION } from '../index.ts';
import { ddl, TABLES } from '../schema.ts';
import { EVENTS } from '../stories.ts';
import { makeWorld, type Options } from '../world.ts';
import { CsvSink, type FileInfo } from './csv-sink.ts';

export { CsvSink, type FileInfo };

export interface WriteOptions extends Options {
  /** Tables and groups to write (default all). */
  tables?: string[];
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
}

/** Generate and write: `<dir>/core/<table>.csv` (monthly files for the big tables), `<dir>/schema.json`,
 * `<dir>/schema.sql` and `<dir>/manifest.json`. The manifest holds no time of making, so the same seed and tier give
 * a byte-identical folder. */
export function writeDataset(dir: string, o: WriteOptions = {}): Manifest {
  const world = makeWorld(o);
  mkdirSync(dir, { recursive: true });
  // Monthly files from the medium tier up; one file a table below, as a test or a page would rather load.
  const sink = new CsvSink(join(dir, 'core'), !['xs', 's'].includes(world.tier.name));
  const tables = resolveTables(o.tables ?? 'all');
  generate(world, sink, tables);
  sink.close();
  const chosen = TABLES.filter((t) => tables.has(t.name));
  writeFileSync(join(dir, 'schema.json'), `${JSON.stringify({ dataset: 'Smalt Coffee & Tea', generator: `smaltset ${VERSION}`, tables: chosen }, null, 2)}\n`);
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
  };
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
