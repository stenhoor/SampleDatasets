/**
 * The reference hashes: the extra-small and small tiers at seed 1, with every view, file by file. A change that moves
 * any of them changes the datasets everyone gets, so it is made on purpose: rewrite them with
 *
 *   SMALTSET_WRITE_VECTORS=1 node --test test/vectors.test.ts
 *
 * and say in the commit message what moved and why.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { VERSION } from '../src/index.ts';
import { writeDataset } from '../src/node/index.ts';
import { hashes, moved, readVectors, type Vectors } from './hashes.ts';

const WRITE = process.env.SMALTSET_WRITE_VECTORS === '1';

describe('the reference hashes', () => {
  for (const tier of ['xs', 's'] as const) {
    test(`the ${tier} tier at seed 1, with every view, is the same file for file`, () => {
      const dir = mkdtempSync(join(tmpdir(), `smaltset-${tier}-`));
      try {
        writeDataset(dir, { tier, seed: 1, views: ['all'] });
        const got: Vectors = { generator: `smaltset ${VERSION}`, tier, seed: 1, views: 'all', files: hashes(dir) };
        if (WRITE) {
          writeFileSync(new URL(`vectors/${tier}.json`, import.meta.url), `${JSON.stringify(got, null, 1)}\n`);
          return;
        }
        const want = readVectors(tier);
        const differ = moved(want.files, got.files);
        assert.deepEqual(differ, [], `${differ.length} file(s) differ from test/vectors/${tier}.json (${differ.slice(0, 8).join(', ')}${differ.length > 8 ? ', …' : ''}): if that is meant, rewrite them with SMALTSET_WRITE_VECTORS=1 and say so in the commit`);
        assert.equal(got.generator, want.generator);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
