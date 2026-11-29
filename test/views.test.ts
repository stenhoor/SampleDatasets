import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, describe, test } from 'node:test';
import type { Cell } from '../src/format.ts';
import { generate } from '../src/generate.ts';
import { writeDataset } from '../src/node/index.ts';
import { MemorySink } from '../src/sink.ts';
import { MemoryViewOut } from '../src/views/common.ts';
import { biView } from '../src/views/bi.ts';
import { graphView } from '../src/views/graph.ts';
import { lpView } from '../src/views/lp.ts';
import { minCostFlow, simplex } from '../src/views/lp/solve.ts';
import { dec, Model } from '../src/views/lp/model.ts';
import { makeWorld, type World } from '../src/world.ts';

const objects = (out: MemoryViewOut, key: string): Record<string, Cell>[] => {
  const e = out.tables.get(key);
  assert.ok(e, `${key} written`);
  const names = e.table.columns.map((c) => c.name);
  return e.rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? null])));
};

describe('the views on the extra-small tier', () => {
  let w: World;
  let core: MemorySink;
  let out: MemoryViewOut;
  before(() => {
    w = makeWorld({ tier: 'xs', seed: 1 });
    core = new MemorySink();
    generate(w, core);
    out = new MemoryViewOut();
    for (const v of [biView, graphView, lpView]) v({ world: w, core, out });
  });

  test('every view table row is as wide as its columns, and required columns are filled', () => {
    for (const [key, e] of out.tables) {
      for (const r of e.rows) assert.equal(r.length, e.table.columns.length, `${key} row width`);
      e.table.columns.forEach((c, i) => {
        if (!c.nullable) for (const r of e.rows) assert.ok(r[i] !== null && r[i] !== undefined, `${key}.${c.name} filled`);
      });
    }
  });

  test('the BI view’s sales fact adds up to the core’s lines', () => {
    const fact = objects(out, 'bi/fact_sales');
    assert.equal(fact.length, core.rows('order_lines').length);
    const units = core.objects('order_lines').reduce((s, r) => s + (r.qty as number), 0);
    assert.equal(fact.reduce((s, r) => s + (r.quantity as number), 0), units);
    assert.equal(objects(out, 'bi/flat_sales').length, fact.length);
  });

  test('the graph view’s relationships join nodes, and its GraphJSON is smaltcy’s format', () => {
    const nodes = objects(out, 'graph/nodes');
    const ids = new Set(nodes.map((n) => n.node_id));
    for (const n of nodes) assert.ok((n.node_id as number) < 2 ** 31);
    for (const r of objects(out, 'graph/relationships')) {
      assert.ok(ids.has(r.start_id) && ids.has(r.end_id), `relationship ${r.rel_id} joins nodes`);
      for (const v of Object.values(JSON.parse(r.properties as string))) assert.ok(v === null || ['string', 'number', 'boolean'].includes(typeof v) || Array.isArray(v), 'properties are scalars or lists');
    }
    const g = JSON.parse(out.files.get('graph/graph.json') as string);
    assert.equal(g.format, 'smaltcy-graph');
    assert.equal(g.version, 1);
    assert.equal(g.nodes.length, nodes.length);
    const sc = JSON.parse(out.files.get('graph/supply_chain.json') as string);
    assert.deepEqual([...new Set(sc.nodes.map((n: { label: string }) => n.label))].sort(), ['Factory', 'Store', 'Supplier', 'Warehouse']);
    assert.ok((out.files.get('graph/create.cypher') as string).startsWith('// Smalt Coffee & Tea'));
  });

  test('every LP instance has its files, and the planted outcomes are what they say', () => {
    const inst = objects(out, 'lp/lp_instances');
    const status = Object.fromEntries(inst.map((r) => [r.instance, r.status]));
    for (const r of inst) {
      for (const ext of ['mps', 'lp', 'json']) assert.ok(out.files.has(`lp/${r.instance}.${ext}`), `${r.instance}.${ext}`);
      assert.equal(out.files.has(`lp/${r.instance}.fixed.mps`), r.fixed_mps);
    }
    assert.equal(status['network-4w-surge'], 'infeasible');
    assert.equal(status['blending-out-of-reach'], 'infeasible');
    assert.equal(status['blending-margin'], 'unbounded');
    for (const id of ['transport-1w', 'network-4w', 'staffing-day', 'staffing-week', 'facility', 'promotions']) assert.equal(status[id], 'optimal', id);
  });

  test('each LP answer’s point satisfies every row and bound and reaches the stated objective', () => {
    const inst = objects(out, 'lp/lp_instances');
    const vars = objects(out, 'lp/lp_variables');
    const limits = objects(out, 'lp/lp_constraints');
    const terms = objects(out, 'lp/lp_terms');
    const sol = objects(out, 'lp/lp_solutions');
    for (const r of inst) {
      if (r.status !== 'optimal') continue;
      const id = r.instance as string;
      const x = new Map(sol.filter((s) => s.instance === id).map((s) => [s.variable as string, Number(s.value)]));
      let obj = 0;
      for (const v of vars.filter((v) => v.instance === id)) {
        const val = x.get(v.name as string) ?? 0;
        if (v.low !== null) assert.ok(val >= Number(v.low) - 1e-9, `${id} ${v.name} ≥ low`);
        if (v.up !== null) assert.ok(val <= Number(v.up) + 1e-9, `${id} ${v.name} ≤ up`);
        if (v.cat !== 'Continuous') assert.equal(val, Math.round(val), `${id} ${v.name} whole`);
        obj += Number(v.cost) * val;
      }
      assert.ok(Math.abs(obj - Number(r.objective)) <= 1e-6 * Math.max(1, Math.abs(obj)), `${id} objective ${obj} vs ${r.objective}`);
      const lhs = new Map<string, number>();
      for (const t of terms) if (t.instance === id) lhs.set(t.constraint as string, (lhs.get(t.constraint as string) ?? 0) + Number(t.coefficient) * (x.get(t.variable as string) ?? 0));
      for (const c of limits.filter((c) => c.instance === id)) {
        const a = lhs.get(c.name as string) ?? 0;
        const b = Number(c.rhs);
        const tol = 1e-6 * Math.max(1, Math.abs(b));
        if (c.sense === '<=') assert.ok(a <= b + tol, `${id} ${c.name}: ${a} <= ${b}`);
        else if (c.sense === '>=') assert.ok(a >= b - tol, `${id} ${c.name}: ${a} >= ${b}`);
        else assert.ok(Math.abs(a - b) <= tol, `${id} ${c.name}: ${a} = ${b}`);
      }
    }
  });

  test('fixed MPS keeps names to 8 characters and numbers to 12', () => {
    const text = out.files.get('lp/transport-1w.fixed.mps') as string;
    for (const line of text.split('\n')) {
      if (!line.startsWith(' ')) continue;
      const name1 = line.slice(4, 12).trim();
      const name2 = line.slice(14, 22).trim();
      assert.ok(name1.length <= 8 && name2.length <= 8, line);
      assert.ok(line.slice(24, 36).trim().length <= 12, line);
    }
  });

  test('the views are the same bytes when built again', () => {
    const again = new MemoryViewOut();
    for (const v of [biView, graphView, lpView]) v({ world: w, core, out: again });
    const hash = (o: MemoryViewOut) => {
      const h = createHash('sha256');
      for (const [k, f] of [...o.files].sort((a, b) => (a[0] < b[0] ? -1 : 1))) h.update(`${k}\n${f as string}\n`);
      for (const [k, e] of [...o.tables].sort((a, b) => (a[0] < b[0] ? -1 : 1))) h.update(`${k}\n${JSON.stringify(e.rows)}\n`);
      return h.digest('hex');
    };
    assert.equal(hash(again), hash(out));
  });
});

describe('the LP view’s exact answers', () => {
  test('min-cost flow finds the cheaper route and reports a shortfall', () => {
    const arcs = [{ from: 0, to: 2, cap: Infinity, cost: 10 }, { from: 0, to: 1, cap: Infinity, cost: 6 }, { from: 1, to: 2, cap: Infinity, cost: 6 }];
    assert.equal(minCostFlow(3, arcs, [1, 0, -1]).cost, 10n);
    assert.equal(minCostFlow(3, arcs, [1, 1, -2]).cost, 16n);
    assert.equal(minCostFlow(2, [{ from: 0, to: 1, cap: 1, cost: 1 }], [2, -2]).feasible, false);
  });

  test('the rational simplex solves, and says infeasible and unbounded', () => {
    // min −x − y, x + 2y ≤ 4, 3x + y ≤ 6: optimum at (8/5, 6/5), −14/5.
    const m = new Model('t', 'minimize');
    const x = m.col('x', -1);
    const y = m.col('y', -1);
    const a = m.row('a', '<=', 4);
    const b = m.row('b', '<=', 6);
    m.set(a, x, 1); m.set(a, y, 2); m.set(b, x, 3); m.set(b, y, 1);
    const r = simplex(m, dec);
    assert.equal(r.status, 'optimal');
    assert.deepEqual(r.objective, { n: -14n, d: 5n });
    assert.equal(r.unique, true);
    const inf = new Model('i', 'minimize');
    const z = inf.col('z', 1, 0, 1);
    inf.set(inf.row('c', '>=', 2), z, 1);
    assert.equal(simplex(inf, dec).status, 'infeasible');
    const unb = new Model('u', 'maximize');
    unb.col('q', 1);
    assert.equal(simplex(unb, dec).status, 'unbounded');
  });
});

describe('the writer with views', () => {
  test('writes each view under views/ with its files in the manifest, the same bytes each time', () => {
    const dir = mkdtempSync(join(tmpdir(), 'smaltset-'));
    try {
      const m1 = writeDataset(join(dir, 'a'), { tier: 'xs', views: ['lp'] });
      const m2 = writeDataset(join(dir, 'b'), { tier: 'xs', views: ['lp'] });
      assert.deepEqual(m1.views.map((v) => v.name), ['lp']);
      assert.deepEqual(m1, m2);
      const f = m1.views[0]!.files.find((x) => x.path === 'views/lp/transport-1w.mps')!;
      assert.equal(createHash('sha256').update(readFileSync(join(dir, 'a', f.path))).digest('hex'), f.sha256);
      assert.throws(() => writeDataset(join(dir, 'c'), { tier: 'l', views: ['lp'] }), /medium tier/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
