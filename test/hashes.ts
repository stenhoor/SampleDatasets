/** Every file of a written dataset by its path in the folder, with its SHA-256: what the reference hashes hold. */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface Vectors {
  generator: string;
  tier: string;
  seed: number;
  views: string;
  files: Record<string, string>;
}

export function hashes(dir: string): Record<string, string> {
  const paths = (readdirSync(dir, { recursive: true }) as string[]).filter((p) => statSync(join(dir, p)).isFile()).map((p) => p.split('\\').join('/'));
  paths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(paths.map((p) => [p, createHash('sha256').update(readFileSync(join(dir, p))).digest('hex')]));
}

/** The files whose hashes differ between two sets, sorted. */
export function moved(want: Record<string, string>, got: Record<string, string>): string[] {
  return Object.keys({ ...want, ...got })
    .filter((p) => want[p] !== got[p])
    .sort();
}

export function readVectors(tier: string): Vectors {
  return JSON.parse(readFileSync(new URL(`vectors/${tier}.json`, import.meta.url), 'utf8')) as Vectors;
}
