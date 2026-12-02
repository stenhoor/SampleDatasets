/**
 * Every LP instance of the extra-small tier, read and solved by smaltlp itself (pinned in package.json) from each of
 * the four inputs the view writes: free MPS, fixed MPS, CPLEX LP and the tables form. Each must give the status the
 * instance's answer gives and, where optimal, its objective within 1e-7 relative. Integer programs are solved at
 * `gapRel: 0`, as smaltlp's own compare solves them: its default gap of 1e-4 can stop a little short of the optimum.
 */
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { addConstraints, addVariables, dotColumn, LpMaximize, LpMinimize, LpProblem, mpsToProblem, readLp, readMps } from '@smaltworks/smaltlp';
import type { Cell } from '../src/format.ts';
import { generate } from '../src/generate.ts';
import { MemorySink } from '../src/sink.ts';
import { MemoryViewOut } from '../src/views/common.ts';
import { lpView } from '../src/views/lp.ts';
import { makeWorld } from '../src/world.ts';

const STATUS: Record<string, string> = { Optimal: 'optimal', Infeasible: 'infeasible', Unbounded: 'unbounded' };

describe('smaltlp agrees with every LP answer of the extra-small tier', () => {
  const out = new MemoryViewOut();
  before(() => {
    const world = makeWorld({ tier: 'xs', seed: 1 });
    const core = new MemorySink();
    generate(world, core);
    lpView({ world, core, out });
  });
  const rowsOf = (table: string, instance: string): Record<string, Cell>[] => {
    const e = out.tables.get(`lp/${table}`)!;
    const cols = e.table.columns.map((c) => c.name);
    return e.rows.filter((r) => r[0] === instance).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] ?? null])));
  };
  const agrees = (prob: LpProblem, status: string, objective: string | null, what: string) => {
    const s = prob.solveSync({ gapRel: 0 });
    assert.equal(STATUS[s.statusStr] ?? s.statusStr, status, `${what}: status`);
    if (status === 'optimal') {
      const want = Number(objective);
      assert.ok(Math.abs((s.objective ?? Number.NaN) - want) <= 1e-7 * Math.max(1, Math.abs(want)), `${what}: objective ${s.objective}, the answer ${objective}`);
    }
  };

  test('from free MPS, fixed MPS, LP and the tables form', () => {
    const instances = out.tables.get('lp/lp_instances')!.rows;
    assert.ok(instances.length >= 12);
    for (const r of instances) {
      const id = r[0] as string;
      const status = r[9] as string;
      const objective = r[10] as string | null;
      agrees(mpsToProblem(readMps(out.files.get(`lp/${id}.mps`) as string)), status, objective, `${id}.mps`);
      const fixed = out.files.get(`lp/${id}.fixed.mps`) as string | undefined;
      if (fixed) agrees(mpsToProblem(readMps(fixed, { format: 'fixed' })), status, objective, `${id}.fixed.mps`);
      agrees(mpsToProblem(readLp(out.files.get(`lp/${id}.lp`) as string)), status, objective, `${id}.lp`);
      const meta = JSON.parse(out.files.get(`lp/${id}.json`) as string) as { sense: string };
      const prob = new LpProblem(id, meta.sense === 'maximize' ? LpMaximize : LpMinimize);
      const vars = rowsOf('lp_variables', id).map((v) => ({ ...v, low: v.low === null ? null : Number(v.low), up: v.up === null ? null : Number(v.up), cost: Number(v.cost) }));
      const xs = addVariables(prob, vars, { name: 'name', lowBound: 'low', upBound: 'up', cat: 'cat' });
      prob.setObjective(dotColumn(vars, 'cost', xs));
      addConstraints(
        prob,
        { rows: rowsOf('lp_constraints', id).map((c) => ({ ...c, rhs: Number(c.rhs) })), name: 'name', sense: 'sense', rhs: 'rhs' },
        { rows: rowsOf('lp_terms', id).map((t) => ({ ...t, coefficient: Number(t.coefficient) })), constraint: 'constraint', variable: 'variable', coefficient: 'coefficient' },
      );
      agrees(prob, status, objective, `${id} (tables)`);
    }
  });
});
