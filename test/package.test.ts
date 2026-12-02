/**
 * The package another repository installs (`npm run build` writes dist/): what it holds, that its entry points load by
 * its name, that its CLI runs, and that it writes the extra-small tier byte for byte as the reference hashes say, so the
 * built JavaScript is the same generator as src/.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hashes, moved, readVectors } from './hashes.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = (p: string) => fileURLToPath(new URL(`../dist/${p}`, import.meta.url));

describe('the package', () => {
  test('is built (`npm run build`; `npm run check` builds first)', () => {
    for (const p of ['index.js', 'index.d.ts', 'node/index.js', 'node/index.d.ts', 'node/cli.js']) assert.ok(existsSync(dist(p)), `dist/${p} is missing: run npm run build`);
  });

  test('holds dist/, the README and the license, and nothing of src/, test/ or scripts/', () => {
    const out = execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const files = (JSON.parse(out) as { files: { path: string }[] }[])[0]!.files.map((f) => f.path);
    for (const p of ['package.json', 'README.md', 'LICENSE', 'dist/index.js', 'dist/index.d.ts', 'dist/node/index.js', 'dist/node/index.d.ts', 'dist/node/cli.js']) assert.ok(files.includes(p), `${p} is packed`);
    assert.deepEqual(files.filter((p) => /^(src|test|scripts)\//.test(p)), []);
  });

  test('loads by its own name, and writes the extra-small tier as the reference hashes say', async () => {
    const pkg = (await import('@smaltworks/sampledatasets' as string)) as typeof import('../src/index.ts');
    const node = (await import('@smaltworks/sampledatasets/node' as string)) as typeof import('../src/node/index.ts');
    const sink = new pkg.MemorySink();
    pkg.generate(pkg.makeWorld({ tier: 'xs', seed: 1 }), sink);
    assert.ok(sink.rows('orders').length > 1000, 'generates in memory, as a page would');
    const dir = mkdtempSync(join(tmpdir(), 'smaltset-package-'));
    try {
      node.writeDataset(dir, { tier: 'xs', seed: 1, views: ['all'] });
      const differ = moved(readVectors('xs').files, hashes(dir));
      assert.deepEqual(differ, [], `the built package writes ${differ.length} file(s) unlike src/ (${differ.slice(0, 8).join(', ')})`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('its CLI runs', () => {
    assert.ok(readFileSync(dist('node/cli.js'), 'utf8').startsWith('#!/usr/bin/env node\n'));
    const dir = mkdtempSync(join(tmpdir(), 'smaltset-cli-'));
    try {
      const said = execFileSync(process.execPath, [dist('node/cli.js'), '--out', dir, '--tier', 'xs', '--tables', 'reference'], { encoding: 'utf8' });
      assert.match(said, /^smaltset: xs \(seed 1/);
      assert.ok(existsSync(join(dir, 'core', 'regions.csv')));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
