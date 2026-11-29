/**
 * Exact answers for the LP view's instances, made without a solver library, so the dataset carries its own truth:
 *
 * - `minCostFlow`: successive shortest paths with potentials on integer capacities and costs. A network model's
 *   optimum is a whole number in its units, found exactly; no rounding reaches it.
 * - `simplex`: a two-phase dense simplex in exact rational arithmetic (BigInt), with Bland's rule so it cannot cycle.
 *   For small models only; its objective is a fraction, exact.
 * - `knapsack`: dynamic programming over whole weights.
 *
 * These are a generator's checks, not a solver to use: each is the plainest algorithm that is exact for its case.
 */
import type { Model } from './model.ts';

// ------------------------------------------------------------------ min-cost flow

export interface Arc {
  from: number;
  to: number;
  /** Whole units; Infinity for no limit. */
  cap: number;
  /** Whole units of cost a unit of flow, 0 or more. */
  cost: number;
}

export interface FlowResult {
  /** Every supply reached a demand. */
  feasible: boolean;
  /** Σ cost × flow, exact. */
  cost: bigint;
  /** Flow on each arc, in the order given. */
  flow: number[];
}

const BIG = 4503599627370496; // 2^52

/**
 * The cheapest flow that sends each node's supply (positive) to the nodes that demand it (negative). Supplies must sum
 * to zero; a node may be both a route and a supply. Costs must not be negative.
 */
export function minCostFlow(nodes: number, arcs: readonly Arc[], supply: readonly number[]): FlowResult {
  let total = 0;
  let net = 0;
  for (const b of supply) {
    if (!Number.isInteger(b)) throw new Error(`a supply is not whole: ${b}`);
    if (b > 0) total += b;
    net += b;
  }
  if (net !== 0) throw new Error(`supplies sum to ${net}, not 0`);
  const S = nodes;
  const T = nodes + 1;
  const V = nodes + 2;
  const E = 2 * (arcs.length + V);
  const to = new Int32Array(E);
  const cap = new Float64Array(E);
  const cost = new Float64Array(E);
  const next = new Int32Array(E);
  const head = new Int32Array(V).fill(-1);
  let e = 0;
  const add = (u: number, v: number, c: number, w: number) => {
    to[e] = v; cap[e] = c; cost[e] = w; next[e] = head[u]!; head[u] = e++;
    to[e] = u; cap[e] = 0; cost[e] = -w; next[e] = head[v]!; head[v] = e++;
  };
  for (const a of arcs) {
    if (!Number.isInteger(a.cost) || a.cost < 0) throw new Error(`an arc's cost is not a whole number ≥ 0: ${a.cost}`);
    add(a.from, a.to, a.cap === Infinity ? BIG : a.cap, a.cost);
  }
  supply.forEach((b, i) => {
    if (b > 0) add(S, i, b, 0);
    else if (b < 0) add(i, T, -b, 0);
  });
  const pi = new Float64Array(V);
  const dist = new Float64Array(V);
  const done = new Uint8Array(V);
  const via = new Int32Array(V);
  // A binary heap of [distance, node], lazy: stale entries are skipped.
  let hk = new Float64Array(1024);
  let hv = new Int32Array(1024);
  let hn = 0;
  const push = (k: number, v: number) => {
    if (hn === hk.length) {
      const k2 = new Float64Array(hn * 2); k2.set(hk); hk = k2;
      const v2 = new Int32Array(hn * 2); v2.set(hv); hv = v2;
    }
    let i = hn++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hk[p]! <= k) break;
      hk[i] = hk[p]!; hv[i] = hv[p]!; i = p;
    }
    hk[i] = k; hv[i] = v;
  };
  const pop = (): number => {
    const top = hv[0]!;
    const k = hk[--hn]!;
    const v = hv[hn]!;
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= hn) break;
      if (c + 1 < hn && hk[c + 1]! < hk[c]!) c++;
      if (hk[c]! >= k) break;
      hk[i] = hk[c]!; hv[i] = hv[c]!; i = c;
    }
    hk[i] = k; hv[i] = v;
    return top;
  };
  let sent = 0;
  while (sent < total) {
    dist.fill(Infinity);
    done.fill(0);
    hn = 0;
    dist[S] = 0;
    push(0, S);
    while (hn > 0) {
      const k = hk[0]!;
      const u = pop();
      if (done[u] || k > dist[u]!) continue;
      done[u] = 1;
      if (u === T) break;
      for (let a = head[u]!; a !== -1; a = next[a]!) {
        if (cap[a]! <= 0) continue;
        const v = to[a]!;
        const nd = dist[u]! + cost[a]! + pi[u]! - pi[v]!;
        if (nd < dist[v]!) {
          dist[v] = nd;
          via[v] = a;
          push(nd, v);
        }
      }
    }
    if (!done[T]) break;
    const dT = dist[T]!;
    for (let v = 0; v < V; v++) pi[v]! += done[v] ? dist[v]! : dT;
    let push_ = total - sent;
    for (let v = T; v !== S; v = to[via[v]! ^ 1]!) push_ = Math.min(push_, cap[via[v]!]!);
    for (let v = T; v !== S; v = to[via[v]! ^ 1]!) {
      cap[via[v]!]! -= push_;
      cap[via[v]! ^ 1]! += push_;
    }
    sent += push_;
  }
  const flow: number[] = [];
  let sum = 0n;
  for (let k = 0; k < arcs.length; k++) {
    const f = cap[2 * k + 1]!;
    flow.push(f);
    if (f) sum += BigInt(f) * BigInt(arcs[k]!.cost);
  }
  return { feasible: sent === total, cost: sum, flow };
}

// ------------------------------------------------------------------ exact rationals

export interface Rat {
  n: bigint;
  d: bigint;
}

const abs = (a: bigint) => (a < 0n ? -a : a);
function gcd(a: bigint, b: bigint): bigint {
  a = abs(a);
  b = abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}
export function rat(n: bigint, d = 1n): Rat {
  if (d === 0n) throw new Error('division by zero');
  if (d < 0n) [n, d] = [-n, -d];
  const g = gcd(n, d);
  return g > 1n ? { n: n / g, d: d / g } : { n, d };
}
const ZERO = rat(0n);
const add = (a: Rat, b: Rat) => (a.d === b.d ? rat(a.n + b.n, a.d) : rat(a.n * b.d + b.n * a.d, a.d * b.d));
const sub = (a: Rat, b: Rat) => (a.d === b.d ? rat(a.n - b.n, a.d) : rat(a.n * b.d - b.n * a.d, a.d * b.d));
const mul = (a: Rat, b: Rat) => (a.n === 0n || b.n === 0n ? ZERO : rat(a.n * b.n, a.d * b.d));
const div = (a: Rat, b: Rat) => rat(a.n * b.d, a.d * b.n);
const sign = (a: Rat) => (a.n > 0n ? 1 : a.n < 0n ? -1 : 0);
const less = (a: Rat, b: Rat) => a.n * b.d < b.n * a.d;

/** A decimal's exact value (the text `dec` writes). */
export function ratOf(text: string): Rat {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) throw new Error(`not a decimal: ${text}`);
  const frac = m[3] ?? '';
  const n = BigInt(m[2]! + frac) * (m[1] ? -1n : 1n);
  return rat(n, 10n ** BigInt(frac.length));
}

/** A fraction as a decimal rounded half away from zero to `places`, and whether that is exact. */
export function ratText(a: Rat, places = 9): { text: string; exact: boolean } {
  const scale = 10n ** BigInt(places);
  const neg = a.n < 0n;
  const num = abs(a.n) * scale;
  let q = num / a.d;
  const r = num % a.d;
  if (2n * r >= a.d) q += 1n;
  let s = q.toString().padStart(places + 1, '0');
  s = `${s.slice(0, -places)}.${s.slice(-places)}`.replace(/0+$/, '').replace(/\.$/, '');
  return { text: neg && s !== '0' ? `-${s}` : s, exact: (abs(a.n) * scale) % a.d === 0n };
}

export const ratString = (a: Rat) => (a.d === 1n ? a.n.toString() : `${a.n}/${a.d}`);

// ------------------------------------------------------------------ exact simplex

export interface SimplexResult {
  status: 'optimal' | 'infeasible' | 'unbounded';
  objective: Rat | null;
  x: Rat[] | null;
  /** Every nonbasic column's reduced cost is positive at the optimum, so x is the only optimal point. */
  unique: boolean;
  pivots: number;
}

/**
 * Solves a small model exactly. Columns must have a finite lower bound (shifted to 0) and integers are ignored (an LP
 * only). Decimal coefficients are read as written (`dec`), so the answer is the model's, not a float's.
 */
export function simplex(m: Model, text: (v: number) => string): SimplexResult {
  const n = m.cols.length;
  const lo = m.cols.map((c) => {
    if (c.lo === null) throw new Error(`${m.name}: the exact simplex needs every column bounded below`);
    return ratOf(text(c.lo));
  });
  // Rows: the model's, then a row for each finite upper bound; b shifted by the lower bounds.
  type R = { a: Map<number, Rat>; sense: '<=' | '>=' | '='; b: Rat };
  const rows: R[] = m.rows.map((r) => ({ a: new Map(), sense: r.sense, b: ratOf(text(r.rhs)) }));
  m.byCol.forEach((entries, j) => {
    for (const [i, v] of entries) rows[i]!.a.set(j, ratOf(text(v)));
  });
  m.cols.forEach((c, j) => {
    if (c.up !== null) rows.push({ a: new Map([[j, rat(1n)]]), sense: '<=', b: ratOf(text(c.up)) });
  });
  for (const r of rows) for (const [j, v] of r.a) r.b = sub(r.b, mul(v, lo[j]!));
  for (const r of rows) {
    if (sign(r.b) < 0) {
      for (const [j, v] of r.a) r.a.set(j, rat(-v.n, v.d));
      r.b = rat(-r.b.n, r.b.d);
      r.sense = r.sense === '<=' ? '>=' : r.sense === '>=' ? '<=' : '=';
    }
  }
  const mRows = rows.length;
  const slackOf: number[] = [];
  const artOf: number[] = [];
  let N = n;
  for (const r of rows) slackOf.push(r.sense === '=' ? -1 : N++);
  const firstArt = N;
  for (const r of rows) artOf.push(r.sense === '<=' ? -1 : N++);
  const W = N + 1; // the last column is the right-hand side
  const t: Rat[][] = rows.map((r, i) => {
    const row = new Array<Rat>(W).fill(ZERO);
    for (const [j, v] of r.a) row[j] = v;
    if (slackOf[i]! >= 0) row[slackOf[i]!] = rat(r.sense === '<=' ? 1n : -1n);
    if (artOf[i]! >= 0) row[artOf[i]!] = rat(1n);
    row[N] = r.b;
    return row;
  });
  const basis = rows.map((r, i) => (r.sense === '<=' ? slackOf[i]! : artOf[i]!));
  let pivots = 0;
  const pivot = (pr: number, pc: number) => {
    pivots++;
    const p = t[pr]![pc]!;
    const row = t[pr]!;
    for (let j = 0; j < W; j++) if (row[j]!.n !== 0n) row[j] = div(row[j]!, p);
    for (let i = 0; i < mRows; i++) {
      if (i === pr) continue;
      const f = t[i]![pc]!;
      if (f.n === 0n) continue;
      const ri = t[i]!;
      for (let j = 0; j < W; j++) if (row[j]!.n !== 0n) ri[j] = sub(ri[j]!, mul(f, row[j]!));
    }
    basis[pr] = pc;
  };
  // Reduced costs for a cost vector, from the current basis.
  const reduced = (c: Rat[], allowed: (j: number) => boolean): Rat[] => {
    const d = new Array<Rat>(N).fill(ZERO);
    for (let j = 0; j < N; j++) {
      if (!allowed(j)) continue;
      let z = c[j]!;
      for (let i = 0; i < mRows; i++) if (t[i]![j]!.n !== 0n) z = sub(z, mul(c[basis[i]!]!, t[i]![j]!));
      d[j] = z;
    }
    return d;
  };
  const run = (c: Rat[], allowed: (j: number) => boolean): 'optimal' | 'unbounded' => {
    for (;;) {
      const d = reduced(c, allowed);
      let enter = -1;
      for (let j = 0; j < N; j++) if (allowed(j) && !basis.includes(j) && sign(d[j]!) < 0) { enter = j; break; }
      if (enter < 0) return 'optimal';
      let leave = -1;
      let best: Rat | null = null;
      for (let i = 0; i < mRows; i++) {
        const a = t[i]![enter]!;
        if (sign(a) <= 0) continue;
        const ratio = div(t[i]![N]!, a);
        if (best === null || less(ratio, best) || (!less(best, ratio) && basis[i]! < basis[leave]!)) {
          best = ratio;
          leave = i;
        }
      }
      if (leave < 0) return 'unbounded';
      pivot(leave, enter);
    }
  };
  // Phase 1: drive the artificials to zero.
  const c1 = new Array<Rat>(N).fill(ZERO);
  for (let j = firstArt; j < N; j++) c1[j] = rat(1n);
  run(c1, () => true);
  let infeas = ZERO;
  for (let i = 0; i < mRows; i++) if (basis[i]! >= firstArt) infeas = add(infeas, t[i]![N]!);
  if (sign(infeas) > 0) return { status: 'infeasible', objective: null, x: null, unique: false, pivots };
  // Artificials still basic at zero: pivot them out where a real column can enter, else their row is redundant.
  for (let i = 0; i < mRows; i++) {
    if (basis[i]! < firstArt) continue;
    for (let j = 0; j < firstArt; j++) if (t[i]![j]!.n !== 0n) { pivot(i, j); break; }
  }
  // Phase 2.
  const flip = m.sense === 'maximize';
  const c2 = new Array<Rat>(N).fill(ZERO);
  m.cols.forEach((col, j) => {
    const v = ratOf(text(col.cost));
    c2[j] = flip ? rat(-v.n, v.d) : v;
  });
  const real = (j: number) => j < firstArt;
  const status = run(c2, real);
  if (status === 'unbounded') return { status, objective: null, x: null, unique: false, pivots };
  const x = lo.slice();
  for (let i = 0; i < mRows; i++) if (basis[i]! < n) x[basis[i]!] = add(lo[basis[i]!]!, t[i]![N]!);
  let obj = ZERO;
  m.cols.forEach((col, j) => (obj = add(obj, mul(ratOf(text(col.cost)), x[j]!))));
  const d = reduced(c2, real);
  let unique = true;
  for (let j = 0; j < firstArt; j++) if (!basis.includes(j) && sign(d[j]!) <= 0) unique = false;
  return { status: 'optimal', objective: obj, x, unique, pivots };
}

// ------------------------------------------------------------------ 0–1 knapsack

/** The most value under a weight limit, each item taken once or not at all; whole weights. */
export function knapsack(values: readonly number[], weights: readonly number[], limit: number): { value: number; take: boolean[] } {
  const n = values.length;
  const best = new Float64Array(limit + 1);
  const took = new Uint8Array(n * (limit + 1));
  for (let i = 0; i < n; i++) {
    const w = weights[i]!;
    const v = values[i]!;
    for (let c = limit; c >= w; c--) {
      const with_ = best[c - w]! + v;
      if (with_ > best[c]!) {
        best[c] = with_;
        took[i * (limit + 1) + c] = 1;
      }
    }
  }
  const take = new Array<boolean>(n).fill(false);
  let c = limit;
  for (let i = n - 1; i >= 0; i--) {
    if (took[i * (limit + 1) + c]) {
      take[i] = true;
      c -= weights[i]!;
    }
  }
  return { value: best[limit]!, take };
}
