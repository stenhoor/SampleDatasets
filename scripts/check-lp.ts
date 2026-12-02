#!/usr/bin/env node
/**
 *   node scripts/check-lp.ts --smaltlp ../smaltlp [xs] [s] [m]
 *
 * Checks every LP instance the view makes against smaltlp itself, from all four of its inputs: free MPS, fixed MPS,
 * CPLEX LP and the tables form. Each must give the same status as the instance's answer and, where optimal, the
 * objective within 1e-7 relative. Integer programs are solved at `gapRel: 0`, as smaltlp's own compare solves them: its
 * default gap of 1e-4 can stop a little short of the optimum.
 *
 * smaltlp isn't a dependency: point `--smaltlp` at a checkout of github.com/stenhoor/smaltlp (Node runs its TypeScript
 * sources as they are). Exits 1 on any disagreement. The tiers default to xs and s; m takes a few minutes more.
 */
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import type { Cell } from '../src/format.ts';
import { generate } from '../src/generate.ts';
import { MemorySink } from '../src/sink.ts';
import type { TierName } from '../src/tiers.ts';
import { MemoryViewOut } from '../src/views/common.ts';
import { lpView } from '../src/views/lp.ts';
import { makeWorld } from '../src/world.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--smaltlp');
if (at < 0 || !args[at + 1]) {
  console.log('usage: node scripts/check-lp.ts --smaltlp DIR [xs] [s] [m]   (DIR: a checkout of github.com/stenhoor/smaltlp)');
  process.exit(1);
}
const dir = resolve(args[at + 1]!);
const tiers = (args.filter((a, i) => i !== at && i !== at + 1) as TierName[]);
const from = (path: string) => import(pathToFileURL(join(dir, path)).href);
const io = await from('src/io/index.ts');
const model = await from('src/model/index.ts');
const tables = await from('src/tables/index.ts');

const word: Record<string, string> = { Optimal: 'optimal', Infeasible: 'infeasible', Unbounded: 'unbounded' };
let disagree = 0;
for (const tier of tiers.length ? tiers : (['xs', 's'] as TierName[])) {
  const world = makeWorld({ tier, seed: 1 });
  const core = new MemorySink();
  generate(world, core);
  const out = new MemoryViewOut();
  lpView({ world, core, out });
  const rowsOf = (table: string, inst: string): Record<string, Cell>[] => {
    const e = out.tables.get(`lp/${table}`)!;
    const cols = e.table.columns.map((c) => c.name);
    return e.rows.filter((r) => r[0] === inst).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] ?? null])));
  };
  let n = 0;
  for (const r of out.tables.get('lp/lp_instances')!.rows) {
    const id = r[0] as string;
    const status = r[9] as string;
    const objective = r[10] as string | null;
    const results: string[] = [];
    const check = (label: string, prob: any) => {
      const s = prob.solveSync({ gapRel: 0 });
      const got = word[s.statusStr] ?? s.statusStr;
      let ok = got === status;
      if (ok && status === 'optimal') ok = Math.abs((s.objective ?? Number.NaN) - Number(objective)) <= 1e-7 * Math.max(1, Math.abs(Number(objective)));
      if (!ok) disagree++;
      results.push(ok ? `${label} ok` : `${label} DIFFERS (${s.statusStr}, ${s.objective})`);
    };
    check('mps', io.mpsToProblem(io.readMps(out.files.get(`lp/${id}.mps`) as string)));
    const fixed = out.files.get(`lp/${id}.fixed.mps`) as string | undefined;
    if (fixed) check('fixed', io.mpsToProblem(io.readMps(fixed, { format: 'fixed' })));
    check('lp', io.mpsToProblem(io.readLp(out.files.get(`lp/${id}.lp`) as string)));
    const meta = JSON.parse(out.files.get(`lp/${id}.json`) as string) as { sense: string };
    const prob = new model.LpProblem(id, meta.sense === 'maximize' ? model.LpMaximize : model.LpMinimize);
    const vars = rowsOf('lp_variables', id).map((v) => ({ ...v, low: v.low === null ? null : Number(v.low), up: v.up === null ? null : Number(v.up), cost: Number(v.cost) }));
    const xs = tables.addVariables(prob, vars, { name: 'name', lowBound: 'low', upBound: 'up', cat: 'cat' });
    prob.setObjective(tables.dotColumn(vars, 'cost', xs));
    tables.addConstraints(
      prob,
      { rows: rowsOf('lp_constraints', id).map((c) => ({ ...c, rhs: Number(c.rhs) })), name: 'name', sense: 'sense', rhs: 'rhs' },
      { rows: rowsOf('lp_terms', id).map((t) => ({ ...t, coefficient: Number(t.coefficient) })), constraint: 'constraint', variable: 'variable', coefficient: 'coefficient' },
    );
    check('tables', prob);
    n++;
    console.log(`${tier.padEnd(3)} ${id.padEnd(28)} ${status.padEnd(10)} ${String(objective ?? '').padEnd(16)} ${results.join(', ')}`);
  }
  console.log(`${tier}: ${n} instances`);
}
console.log(disagree ? `${disagree} disagreements` : 'smaltlp agrees with every answer');
process.exit(disagree ? 1 : 0);
