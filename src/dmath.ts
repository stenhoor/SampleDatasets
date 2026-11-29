/**
 * Deterministic math: exp, log, sin, cos, atan and the functions built on them, from +, −, ×, ÷ and bit operations
 * only, so every JavaScript engine gives the same bits.
 *
 * ECMAScript leaves Math.exp, Math.log, Math.sin, Math.cos, Math.atan and Math.pow "implementation-approximated": V8,
 * SpiderMonkey and JavaScriptCore may differ in the last bit. A dataset generated in a browser must hash the same as one
 * generated in Node (smaltfl hashes every dataset it reads), so nothing that reaches an output may call them.
 * Math.sqrt, Math.round, Math.floor and the arithmetic operators are exact in IEEE 754 and safe.
 *
 * Accuracy is a few units in the last place, which is far more than a generator needs; determinism is the point.
 */

const view = new DataView(new ArrayBuffer(8));

/** 2^k exactly, for any integer k from −1074 to 1023. */
function pow2(k: number): number {
  if (k > 1023) return Infinity;
  if (k >= -1022) {
    view.setUint32(0, (k + 1023) << 20);
    view.setUint32(4, 0);
    return view.getFloat64(0);
  }
  if (k < -1074) return 0;
  // Subnormal: 2^(k + 54) · 2^−54, both normal.
  return pow2(k + 54) * 5.551115123125783e-17;
}

const LN2_HI = 6.93147180369123816490e-1;
const LN2_LO = 1.90821492927058770002e-10;
const INV_LN2 = 1.4426950408889634;

/** 1/n! for n from 0 to 14, each a division of exact whole numbers. */
const EXP_COEFF: number[] = (() => {
  const out = [1];
  let f = 1;
  for (let n = 1; n <= 14; n++) {
    f *= n;
    out.push(1 / f);
  }
  return out;
})();

/** e^x. */
export function exp(x: number): number {
  if (x !== x) return NaN;
  if (x > 709.782712893384) return Infinity;
  if (x < -745.1332191019411) return 0;
  const k = Math.round(x * INV_LN2);
  const r = x - k * LN2_HI - k * LN2_LO;
  // e^r − 1 for |r| ≤ ln2/2 by Taylor's series to r^14 (Horner on 1/n!), then 1 added last, so the sum's one rounding
  // is the result's.
  let q = EXP_COEFF[14]!;
  for (let n = 13; n >= 1; n--) q = q * r + EXP_COEFF[n]!;
  const p = 1 + q * r;
  if (k < -1021) return p * pow2(k + 60) * pow2(-60);
  return p * pow2(k);
}


const SQRT2 = 1.4142135623730951;

/** The natural logarithm. */
export function log(x: number): number {
  if (x !== x || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  let e = 0;
  if (x < 2.2250738585072014e-308) {
    x *= 18014398509481984; // 2^54
    e = -54;
  }
  view.setFloat64(0, x);
  const hi = view.getUint32(0);
  e += ((hi >>> 20) & 0x7ff) - 1023;
  view.setUint32(0, (hi & 0x000fffff) | 0x3ff00000);
  let m = view.getFloat64(0); // in [1, 2)
  if (m > SQRT2) {
    m *= 0.5;
    e += 1;
  }
  const f = m - 1;
  const s = f / (2 + f); // |s| ≤ 0.1716
  const z = s * s;
  // log(m) = 2·atanh(s) = 2s(1 + z/3 + z²/5 + …), to z^10.
  let t = 1 / 21;
  for (let n = 19; n >= 3; n -= 2) t = t * z + 1 / n;
  t = t * z + 1;
  return e * LN2_HI + (2 * s * t + e * LN2_LO);
}

const TENS = [1, 10, 100, 1000, 10000, 100000, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15];

/** 10^n for a whole n from −15 to 15: exact for n ≥ 0, one correctly rounded division below. */
export function pow10(n: number): number {
  return n >= 0 ? TENS[n]! : 1 / TENS[-n]!;
}

/** log base 10. */
export function log10(x: number): number {
  return log(x) / 2.302585092994046;
}

/** x^y for x > 0, or a whole y. */
export function pow(x: number, y: number): number {
  if (y === 0) return 1;
  if (Number.isInteger(y) && Math.abs(y) <= 64) {
    let r = 1;
    let b = x;
    let n = Math.abs(y);
    while (n > 0) {
      if (n & 1) r *= b;
      b *= b;
      n = Math.floor(n / 2);
    }
    return y < 0 ? 1 / r : r;
  }
  if (x === 0) return y > 0 ? 0 : Infinity;
  if (x < 0) return NaN;
  return exp(y * log(x));
}

// π/2 in three parts (fdlibm's pio2_1, pio2_2, pio2_3), for Cody–Waite reduction.
const PIO2_1 = 1.57079632673412561417e0;
const PIO2_2 = 6.07710050630396597660e-11;
const PIO2_3 = 2.02226624871116645580e-21;
const TWO_OVER_PI = 0.6366197723675814;

export const PI = 3.141592653589793;

function sinPoly(r: number): number {
  const z = r * r;
  // r − r³/3! + r⁵/5! − … to r^17, nested: r(1 − z/(2·3)(1 − z/(4·5)(…(1 − z/(16·17))))).
  let p = 1;
  for (let n = 16; n >= 2; n -= 2) p = 1 - (z / (n * (n + 1))) * p;
  return r * p;
}

function cosPoly(r: number): number {
  const z = r * r;
  // 1 − r²/2! + r⁴/4! − … to r^18, nested: 1 − z/(1·2)(1 − z/(3·4)(…(1 − z/(17·18)))).
  let p = 1;
  for (let n = 17; n >= 1; n -= 2) p = 1 - (z / (n * (n + 1))) * p;
  return p;
}

function reduce(x: number): { r: number; q: number } {
  const k = Math.round(x * TWO_OVER_PI);
  const r = x - k * PIO2_1 - k * PIO2_2 - k * PIO2_3;
  return { r, q: ((k % 4) + 4) % 4 };
}

/** The sine, for |x| below about 10⁶ (all a generator needs). */
export function sin(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  const { r, q } = reduce(x);
  switch (q) {
    case 0:
      return sinPoly(r);
    case 1:
      return cosPoly(r);
    case 2:
      return -sinPoly(r);
    default:
      return -cosPoly(r);
  }
}

/** The cosine, for |x| below about 10⁶. */
export function cos(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  const { r, q } = reduce(x);
  switch (q) {
    case 0:
      return cosPoly(r);
    case 1:
      return -sinPoly(r);
    case 2:
      return -cosPoly(r);
    default:
      return sinPoly(r);
  }
}

const TAN_PI_8 = 0.41421356237309503;
const PI_4 = 0.7853981633974483;
const PI_2 = 1.5707963267948966;

/** The arctangent. */
export function atan(x: number): number {
  if (x !== x) return NaN;
  if (x < 0) return -atan(-x);
  if (x > 1) return PI_2 - atan(1 / x);
  // x in [0, 1]: move it into [−tan(π/8), tan(π/8)] around π/4.
  let base = 0;
  let y = x;
  if (x > TAN_PI_8) {
    base = PI_4;
    y = (x - 1) / (x + 1);
  }
  const z = y * y;
  // atan(y) = y − y³/3 + y⁵/5 − … to y^45 (|y| ≤ 0.4143).
  let t = 0;
  for (let n = 45; n >= 3; n -= 2) t = 1 / n - z * t;
  return base + y * (1 - z * t);
}

/** The arcsine. */
export function asin(x: number): number {
  if (x > 1 || x < -1 || x !== x) return NaN;
  if (x === 1) return PI_2;
  if (x === -1) return -PI_2;
  // (1 − x)(1 + x) rather than 1 − x², which cancels near ±1.
  return atan(x / Math.sqrt((1 - x) * (1 + x)));
}

/** The angle of the point (x, y) from the x axis, in (−π, π]. */
export function atan2(y: number, x: number): number {
  if (x > 0) return atan(y / x);
  if (x < 0) return y >= 0 ? atan(y / x) + PI : atan(y / x) - PI;
  if (y > 0) return PI_2;
  if (y < 0) return -PI_2;
  return 0;
}

/** 1 / (1 + e^−x). */
export function logistic(x: number): number {
  return 1 / (1 + exp(-x));
}

/** The hyperbolic tangent. */
export function tanh(x: number): number {
  if (x > 20) return 1;
  if (x < -20) return -1;
  const e2 = exp(2 * x);
  return (e2 - 1) / (e2 + 1);
}

const EARTH_KM = 6371.0088;
const RAD = PI / 180;

/** The great-circle distance in kilometres between two points given in degrees. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const p1 = lat1 * RAD;
  const p2 = lat2 * RAD;
  const dp = (lat2 - lat1) * RAD;
  const dl = (lng2 - lng1) * RAD;
  const a = sin(dp / 2) ** 2 + cos(p1) * cos(p2) * sin(dl / 2) ** 2;
  return 2 * EARTH_KM * asin(Math.sqrt(Math.min(1, a)));
}

const LOG_FACT_TABLE: number[] = (() => {
  const t = [0];
  for (let k = 1; k < 256; k++) t.push(t[k - 1]! + log(k));
  return t;
})();

/** log(k!) for a whole k ≥ 0 (a table to 255, Stirling's series beyond). */
export function logFactorial(k: number): number {
  if (k < 256) return LOG_FACT_TABLE[k]!;
  const n = k + 1;
  // log Γ(n) by Stirling: (n − ½)log n − n + ½log 2π + 1/12n − 1/360n³ + 1/1260n⁵.
  const inv = 1 / n;
  const inv2 = inv * inv;
  return (n - 0.5) * log(n) - n + 0.9189385332046728 + inv * (1 / 12 - inv2 * (1 / 360 - inv2 / 1260));
}
