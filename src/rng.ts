/**
 * Keyed random numbers. Every value the generator draws comes from a stream keyed by what it is about (the seed, a
 * name, then ids: a store, a day, an order), never from one stream run through the whole world. So a store's day is
 * the same whatever else is generated, a product keeps its attributes in every tier that has it, and generation can
 * be split by store or by day and still give the same bytes.
 *
 * Sources: the stream is mulberry32, the family's usual seeded generator (smaltdb's test helpers, smaltlp's and
 * smaltcy's tests, smaltgl's and smaltcy's datasets, smaltfl's fixtures); keys are mixed with splitmix32's finalizer,
 * as smaltml's `Random` seeds xoshiro128** (smaltml src/core/random.ts). Samplers that need exp, log, sin or cos use
 * dmath.ts, so they give the same numbers in every engine.
 */
import { cos, exp, log, logFactorial, sin } from './dmath.ts';

/** splitmix32's finalizer on x plus the golden ratio: a well-mixed 32-bit value. */
export function mix32(x: number): number {
  let z = (x + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

/** FNV-1a over a string's UTF-16 code units. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export type KeyPart = number | string;

/** A 32-bit key from a seed and parts, each mixed in turn. A number part must be a whole number below 2⁵³. */
export function keyOf(seed: number, ...parts: KeyPart[]): number {
  let h = mix32(seed >>> 0);
  for (const p of parts) {
    if (typeof p === 'string') h = mix32(h ^ hashString(p));
    else {
      // Both halves of a number up to 2⁵³, so 2³² + 1 and 1 key differently.
      const lo = p >>> 0;
      const hi = Math.floor(p / 4294967296) >>> 0;
      h = mix32(h ^ lo);
      if (hi !== 0) h = mix32(h ^ hi ^ 0x5bd1e995);
    }
  }
  return h;
}

/** A uniform number in [0, 1) from a key alone, without a stream: for one draw about one thing. */
export function unit(key: number): number {
  return mix32(key) / 4294967296;
}

/** A stream of numbers keyed by what it is about (mulberry32). */
export class Rng {
  #a: number;
  #spare: number | null = null;

  constructor(key: number) {
    this.#a = key >>> 0;
  }

  /** A stream from a seed and parts: `Rng.of(seed, 'orders', store, day)`. */
  static of(seed: number, ...parts: KeyPart[]): Rng {
    return new Rng(keyOf(seed, ...parts));
  }

  /** A whole number in [0, 2³²). */
  u32(): number {
    this.#a = (this.#a + 0x6d2b79f5) >>> 0;
    let t = this.#a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** A number in [0, 1). */
  next(): number {
    return this.u32() / 4294967296;
  }

  /** A number in (0, 1): never 0, for logarithms. */
  open(): number {
    return (this.u32() + 0.5) / 4294967296;
  }

  /** A whole number in [0, n), without bias, for n up to 2³². */
  int(n: number): number {
    if (n <= 1) return 0;
    const limit = 4294967296 - (4294967296 % n);
    let v = this.u32();
    while (v >= limit) v = this.u32();
    return v % n;
  }

  /** A whole number in [lo, hi]. */
  between(lo: number, hi: number): number {
    return lo + this.int(hi - lo + 1);
  }

  /** A number in [lo, hi). */
  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }

  /** True with probability p. */
  chance(p: number): boolean {
    return this.next() < p;
  }

  /** One of the items, uniformly. */
  pick<T>(items: readonly T[]): T {
    return items[this.int(items.length)]!;
  }

  /** The items in a random order (Fisher–Yates), as a new array. */
  shuffle<T>(items: readonly T[]): T[] {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const t = out[i]!;
      out[i] = out[j]!;
      out[j] = t;
    }
    return out;
  }

  /** k of the items without repeats, in a random order. */
  sample<T>(items: readonly T[], k: number): T[] {
    return this.shuffle(items).slice(0, Math.min(k, items.length));
  }

  /** A standard normal number (Box–Muller on deterministic log, sin and cos). */
  normal(): number {
    if (this.#spare !== null) {
      const s = this.#spare;
      this.#spare = null;
      return s;
    }
    const m = Math.sqrt(-2 * log(this.open()));
    const a = 6.283185307179586 * this.next();
    this.#spare = m * sin(a);
    return m * cos(a);
  }

  /** A normal number with this mean and standard deviation. */
  gauss(mean: number, sd: number): number {
    return mean + sd * this.normal();
  }

  /** A log-normal number whose logarithm has this mean and standard deviation. */
  lognormal(mu: number, sigma: number): number {
    return exp(mu + sigma * this.normal());
  }

  /** An exponential number with this mean. */
  exponential(mean: number): number {
    return -mean * log(this.open());
  }

  /** A Poisson count with this mean: Knuth's product below 30, PTRS (Hörmann 1993, as numpy) above. */
  poisson(lambda: number): number {
    if (!(lambda > 0)) return 0;
    if (lambda < 30) {
      const limit = exp(-lambda);
      let k = 0;
      let p = this.next();
      while (p > limit) {
        k++;
        p *= this.next();
      }
      return k;
    }
    const slam = Math.sqrt(lambda);
    const loglam = log(lambda);
    const b = 0.931 + 2.53 * slam;
    const a = -0.059 + 0.02483 * b;
    const invalpha = 1.1239 + 1.1328 / (b - 3.4);
    const vr = 0.9277 - 3.6224 / (b - 2);
    for (;;) {
      const u = this.next() - 0.5;
      const v = this.next();
      const us = 0.5 - Math.abs(u);
      const k = Math.floor(((2 * a) / us + b) * u + lambda + 0.43);
      if (us >= 0.07 && v <= vr) return k;
      if (k < 0 || (us < 0.013 && v > us)) continue;
      if (log(v) + log(invalpha) - log(a / (us * us) + b) <= -lambda + k * loglam - logFactorial(k)) return k;
    }
  }

  /** A gamma number with this shape and scale 1 (Marsaglia and Tsang 2000). */
  gamma(shape: number): number {
    if (shape < 1) return this.gamma(shape + 1) * exp(log(this.open()) / shape);
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x: number;
      let v: number;
      do {
        x = this.normal();
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = this.open();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (log(u) < 0.5 * x * x + d * (1 - v + log(v))) return d * v;
    }
  }

  /** A beta number. */
  beta(a: number, b: number): number {
    const x = this.gamma(a);
    const y = this.gamma(b);
    return x / (x + y);
  }

  /** A negative binomial count with this mean, overdispersed by `shape` (smaller is more spread; Poisson as shape
   * grows): Poisson of a gamma. */
  negbin(mean: number, shape: number): number {
    if (!(mean > 0)) return 0;
    return this.poisson((this.gamma(shape) * mean) / shape);
  }

  /** A binomial count: exact draws for n below 64, else the normal approximation, kept in [0, n]. */
  binomial(n: number, p: number): number {
    if (n <= 0 || p <= 0) return 0;
    if (p >= 1) return n;
    if (n < 64) {
      let k = 0;
      for (let i = 0; i < n; i++) if (this.next() < p) k++;
      return k;
    }
    const k = Math.round(n * p + Math.sqrt(n * p * (1 - p)) * this.normal());
    return Math.max(0, Math.min(n, k));
  }

  /** A geometric count of failures before the first success, with success probability p. */
  geometric(p: number): number {
    if (p >= 1) return 0;
    return Math.floor(log(this.open()) / log(1 - p));
  }

  /** An index drawn by weight from cumulative weights (`cum[i]` the sum of weights 0 … i), over the first `n`. */
  weighted(cum: ArrayLike<number>, n = cum.length): number {
    const total = cum[n - 1]!;
    if (!(total > 0)) return this.int(n);
    const x = this.next() * total;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cum[mid]! <= x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** An index drawn by weight. */
  choose(weights: readonly number[]): number {
    return this.weighted(cumulative(weights));
  }
}

/** Running sums of weights, for `Rng.weighted`. */
export function cumulative(weights: ArrayLike<number>): Float64Array {
  const out = new Float64Array(weights.length);
  let s = 0;
  for (let i = 0; i < weights.length; i++) out[i] = s += Math.max(0, weights[i]!);
  return out;
}
