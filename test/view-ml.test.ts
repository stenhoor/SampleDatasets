import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { before, describe, test } from 'node:test';
import { csvRow } from '../src/format.ts';
import { generate } from '../src/generate.ts';
import { MemorySink } from '../src/sink.ts';
import { MemoryViewOut } from '../src/views/common.ts';
import { ML_TABLES, mlView } from '../src/views/ml.ts';
import { makeWorld, type World } from '../src/world.ts';

interface Meta {
  rows: { train: number; test: number };
  features: { name: string; places: number }[];
  files: Record<string, { path: string; shape: [number, number] }>;
}

const TASKS = ['churn', 'returns', 'segments', 'forecast'] as const;

function f64(out: MemoryViewOut, path: string): number[] {
  const b = out.files.get(path);
  assert.ok(b instanceof Uint8Array, `${path} is written as bytes`);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return Array.from({ length: b.byteLength / 8 }, (_, i) => v.getFloat64(i * 8, true));
}

function digest(out: MemoryViewOut): string {
  const h = createHash('sha256');
  for (const [name, e] of [...out.tables.entries()].sort()) {
    h.update(name);
    for (const r of e.rows) h.update(`${csvRow(r)}\n`);
  }
  for (const [name, f] of [...out.files.entries()].sort()) {
    h.update(name);
    h.update(typeof f === 'string' ? f : Buffer.from(f));
  }
  return h.digest('hex');
}

describe('the ML view, extra-small tier', () => {
  let w: World;
  let core: MemorySink;
  let out: MemoryViewOut;
  const meta = (task: string): Meta => JSON.parse(out.files.get(`ml/${task}/meta.json`) as string) as Meta;
  before(() => {
    w = makeWorld({ tier: 'xs', seed: 1 });
    core = new MemorySink();
    generate(w, core);
    out = new MemoryViewOut();
    mlView({ world: w, core, out });
  });

  test('the same core gives the same bytes', () => {
    const again = new MemoryViewOut();
    mlView({ world: w, core, out: again });
    assert.equal(digest(again), digest(out));
  });

  test('every task writes its table, its matrices and a meta.json that agree', () => {
    for (const t of ML_TABLES) assert.ok(out.tables.has(`ml/${t.name}`), t.name);
    for (const task of TASKS) {
      const m = meta(task);
      const table = out.tables.get(`ml/ml_${task}`)!;
      assert.equal(table.rows.length, m.rows.train + m.rows.test, `${task}: rows`);
      for (const r of table.rows) assert.equal(r.length, table.table.columns.length, `${task}: row width`);
      for (const [name, f] of Object.entries(m.files)) {
        const bytes = out.files.get(`ml/${task}/${f.path}`) as Uint8Array;
        assert.equal(bytes.byteLength, f.shape[0] * f.shape[1] * 8, `${task}/${name}: size`);
      }
      const p = m.features.length;
      assert.deepEqual(m.files.X_train!.shape, [m.rows.train, p], `${task}: X_train shape`);
      assert.deepEqual(m.files.X_test!.shape, [m.rows.test, p], `${task}: X_test shape`);
      assert.deepEqual(m.files.y_test!.shape, [m.rows.test, 1], `${task}: y_test shape`);
    }
  });

  test('the table and the float64 files hold the same numbers', () => {
    for (const task of ['churn', 'returns', 'forecast'] as const) {
      const m = meta(task);
      const table = out.tables.get(`ml/ml_${task}`)!;
      const at = Object.fromEntries(table.table.columns.map((c, i) => [c.name, i]));
      const train = table.rows.filter((r) => r[at.split!] === 'train');
      const X = f64(out, `ml/${task}/X_train.f64`);
      const n = train.length;
      m.features.forEach((f, j) => {
        for (let i = 0; i < n; i++) assert.equal(X[j * n + i], Number(train[i]![at[f.name]!]), `${task}: ${f.name} row ${i}`);
      });
    }
  });

  test('compare-safe variants: no ties, at most 256 distinct values a column', () => {
    for (const task of ['churn', 'returns'] as const) {
      const m = meta(task);
      const n = m.rows.train;
      const tf = f64(out, `ml/${task}/X_train.tiefree.f64`);
      const bn = f64(out, `ml/${task}/X_train.binned.f64`);
      const X = f64(out, `ml/${task}/X_train.f64`);
      for (let j = 0; j < m.features.length; j++) {
        const col = tf.slice(j * n, j * n + n);
        assert.equal(new Set(col).size, n, `${task}: ${m.features[j]!.name} tie-free`);
        assert.ok(new Set(bn.slice(j * n, j * n + n)).size <= 256, `${task}: ${m.features[j]!.name} binned`);
        // Order is kept: a strictly larger value stays larger.
        for (let i = 1; i < n; i++) if (X[j * n + i]! > X[j * n + i - 1]!) assert.ok(col[i]! > col[i - 1]!, `${task}: ${m.features[j]!.name} order`);
      }
    }
  });

  test('labels agree with the core: returns, churn and clusters', () => {
    const rt = core.tables.get('returns')!;
    const back = new Set(rt.rows.map((r) => `${r[1]}|${r[2]}`));
    const ret = out.tables.get('ml/ml_returns')!;
    const at = Object.fromEntries(ret.table.columns.map((c, i) => [c.name, i]));
    for (const r of ret.rows) {
      assert.equal(r[at.returned!], back.has(`${r[at.order_id!]}|${r[at.line_no!]}`) ? 1 : 0);
      const p = Number(r[at.truth_probability!]);
      assert.ok(p >= 0 && p <= 1);
    }
    const churn = out.tables.get('ml/ml_churn')!;
    const ca = Object.fromEntries(churn.table.columns.map((c, i) => [c.name, i]));
    for (const r of churn.rows) {
      const d = r[ca.truth_days_to_leave!] as number | null;
      assert.equal(r[ca.left_90!], d !== null && d < 90 ? 1 : 0);
      assert.ok(d === null || d >= 0, 'nobody in the task has left before the cutoff');
    }
    const y = [...f64(out, 'ml/segments/y_train.f64'), ...f64(out, 'ml/segments/y_test.f64')];
    assert.ok(y.every((k) => Number.isInteger(k) && k >= 0 && k < 6));
  });

  test('forecast: the held-out days are the window’s last 13 weeks, and the oracle is truth_daily’s', () => {
    const fc = out.tables.get('ml/ml_forecast')!;
    const at = Object.fromEntries(fc.table.columns.map((c, i) => [c.name, i]));
    const td = new Map(core.tables.get('truth_daily')!.rows.map((r) => [`${r[0]}|${r[1]}|${r[2]}`, r[3] as string]));
    for (const r of fc.rows) {
      const day = r[at.day!] as string;
      assert.equal(r[at.split!] === 'test', day >= '2025-10-02', day);
      assert.equal(r[at.expected_units!], td.get(`${day}|${r[at.product_id!]}|${r[at.channel!]}`) ?? '0.000');
    }
  });
});
