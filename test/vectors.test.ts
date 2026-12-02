/**
 * The reference hashes: the extra-small and small tiers at seed 1, with every view, file by file. A change that moves
 * any of them changes the datasets everyone gets, so it is made on purpose: rewrite them with
 *
 *   SMALTSET_WRITE_VECTORS=1 node --test test/vectors.test.ts
 *
 * and say in the commit message what moved and why.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { VERSION } from '../src/index.ts';
import { writeDataset } from '../src/node/index.ts';

interface Vectors {
  generator: string;
  tier: string;
  seed: number;
  views: string;
  files: Record<string, string>;
}

const WRITE = process.env.SMALTSET_WRITE_VECTORS === '1';

/** Every file of a written dataset, by its path in the folder, with its SHA-256. */
function hashes(dir: string): Record<string, string> {
  const paths = (readdirSync(dir, { recursive: true }) as string[]).filter((p) => statSync(join(dir, p)).isFile()).map((p) => p.split('\\').join('/'));
  paths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(paths.map((p) => [p, createHash('sha256').update(readFileSync(join(dir, p))).digest('hex')]));
}

describe('the reference hashes', () => {
  for (const tier of ['xs', 's'] as const) {
    test(`the ${tier} tier at seed 1, with every view, is the same file for file`, () => {
      const dir = mkdtempSync(join(tmpdir(), `smaltset-${tier}-`));
      try {
        writeDataset(dir, { tier, seed: 1, views: ['all'] });
        const got: Vectors = { generator: `smaltset ${VERSION}`, tier, seed: 1, views: 'all', files: hashes(dir) };
        const file = new URL(`vectors/${tier}.json`, import.meta.url);
        if (WRITE) {
          writeFileSync(file, `${JSON.stringify(got, null, 1)}\n`);
          return;
        }
        const want = JSON.parse(readFileSync(file, 'utf8')) as Vectors;
        const moved = Object.keys({ ...want.files, ...got.files })
          .filter((p) => want.files[p] !== got.files[p])
          .sort();
        assert.deepEqual(moved, [], `${moved.length} file(s) differ from test/vectors/${tier}.json (${moved.slice(0, 8).join(', ')}${moved.length > 8 ? ', …' : ''}): if that is meant, rewrite them with SMALTSET_WRITE_VECTORS=1 and say so in the commit`);
        assert.equal(got.generator, want.generator);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
