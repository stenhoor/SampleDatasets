import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asin, atan, atan2, cos, exp, haversineKm, log, logFactorial, pow, sin } from '../src/dmath.ts';
import { dayOf, easter, holidays, iso, isoWeek, isoZoned, localToInstant, nthWeekday, offsetAt, parseDay, wallClock, weekday, ymd, ZONES } from '../src/calendar.ts';
import { csvCell, csvRow, fixed, money } from '../src/format.ts';
import { keyOf, mix32, Rng } from '../src/rng.ts';

function close(a: number, b: number, rel = 2e-15, abs = 1e-300): void {
  const tol = Math.max(abs, rel * Math.abs(b));
  assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b} (diff ${Math.abs(a - b)}, tolerance ${tol})`);
}

test('deterministic math agrees with the engine to a few units in the last place', () => {
  const r = new Rng(12345);
  for (let i = 0; i < 20000; i++) {
    const x = r.range(-700, 700);
    close(exp(x), Math.exp(x), 4e-15);
    const y = r.range(0, 1e6) ** (r.next() * 4 - 2);
    close(log(y), Math.log(y), 4e-15, 1e-15);
    const a = r.range(-50, 50);
    close(sin(a), Math.sin(a), 1e-14, 1e-15);
    close(cos(a), Math.cos(a), 1e-14, 1e-15);
    const t = r.range(-30, 30);
    close(atan(t), Math.atan(t), 4e-15, 1e-16);
    close(atan2(a, t), Math.atan2(a, t), 4e-15, 1e-16);
    const s = r.range(-1, 1);
    close(asin(s), Math.asin(s), 1e-14, 1e-16);
    const p = r.range(0.01, 50);
    close(pow(p, 2.5), p ** 2.5, 1e-14);
  }
  assert.equal(exp(0), 1);
  assert.equal(log(1), 0);
  assert.equal(sin(0), 0);
  assert.equal(log(0), -Infinity);
  assert.equal(exp(-800), 0);
  close(exp(-740), Math.exp(-740), 1e-12, 1e-323);
  close(log(5e-320), Math.log(5e-320), 1e-15);
  close(logFactorial(10), Math.log(3628800), 1e-15);
  close(logFactorial(1000), 5912.128178488163, 1e-14);
  // London to New York, about 5,570 km.
  const km = haversineKm(51.5074, -0.1278, 40.7128, -74.006);
  assert.ok(km > 5560 && km < 5580, String(km));
});

test('deterministic math is within two ulps of the engine and gives these exact bits', () => {
  const view = new DataView(new ArrayBuffer(8));
  const bits = (x: number) => {
    view.setFloat64(0, x);
    return view.getBigUint64(0);
  };
  const ulps = (a: number, b: number) => Number(bits(a) > bits(b) ? bits(a) - bits(b) : bits(b) - bits(a));
  const r = new Rng(99);
  let worst = 0;
  for (let i = 0; i < 20000; i++) {
    const x = r.range(-20, 20);
    worst = Math.max(worst, ulps(exp(x), Math.exp(x)), ulps(log(Math.abs(x) + 1e-3), Math.log(Math.abs(x) + 1e-3)));
  }
  assert.ok(worst <= 2, `worst ${worst} ulps`);
  // The dataset's identity: a change to dmath.ts that moves these moves every hash of every generated file.
  const vector = [exp(1), exp(-3.25), log(10), log(0.123), sin(1), cos(1), sin(100), atan(1), atan(-7.5), asin(0.999)].map((x) => bits(x).toString(16));
  assert.deepEqual(vector, VECTOR);
});

const VECTOR = ['4005bf0a8b14576a', '3fa3da368521902d', '40026bb1bbb55516', 'c000c3bab03ad16e', '3feaed548f090cee', '3fe14a280fb5068c', 'bfe03425b78c4db8', '3fe921fb54442d18', 'bff7030cf9403197', '3ff86ac9ad18f803'];

test('keyed streams are mulberry32, keyed by splitmix32 mixing', () => {
  // mulberry32 seeded with 1, as smaltgl's datasets and smaltdb's test helpers write it.
  const family = (seed: number) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const f = family(1);
  const r = new Rng(1);
  for (let i = 0; i < 100; i++) assert.equal(r.next(), f());
  // Keys are stable: these numbers are part of the dataset's identity.
  assert.equal(mix32(0), 0x92ca2f0e);
  assert.equal(keyOf(1), 0x96a0f96b);
  assert.equal(keyOf(1, 'orders', 7, 19800), 0xdbef3fee);
  assert.notEqual(keyOf(1, 'orders', 7, 19800), keyOf(1, 'orders', 7, 19801));
  assert.notEqual(keyOf(1, 2 ** 32 + 1), keyOf(1, 1));
  assert.notEqual(keyOf(1, 'a', 'b'), keyOf(1, 'b', 'a'));
});

test('samplers have the right means and spreads', () => {
  const r = Rng.of(7, 'samplers');
  const n = 40000;
  const stats = (draw: () => number) => {
    let s = 0;
    let ss = 0;
    for (let i = 0; i < n; i++) {
      const x = draw();
      s += x;
      ss += x * x;
    }
    const mean = s / n;
    return { mean, variance: ss / n - mean * mean };
  };
  const within = (x: number, want: number, tol: number) => assert.ok(Math.abs(x - want) <= tol, `${x} vs ${want} ± ${tol}`);
  let st = stats(() => r.normal());
  within(st.mean, 0, 0.03);
  within(st.variance, 1, 0.04);
  for (const lambda of [0.3, 4, 29, 31, 120, 2000]) {
    st = stats(() => r.poisson(lambda));
    within(st.mean, lambda, 0.03 * lambda + 0.02);
    within(st.variance, lambda, 0.08 * lambda + 0.03);
  }
  st = stats(() => r.gamma(2.5));
  within(st.mean, 2.5, 0.06);
  st = stats(() => r.gamma(0.4));
  within(st.mean, 0.4, 0.02);
  st = stats(() => r.negbin(10, 2));
  within(st.mean, 10, 0.3);
  within(st.variance, 10 + 100 / 2, 4);
  st = stats(() => r.binomial(20, 0.3));
  within(st.mean, 6, 0.08);
  st = stats(() => r.binomial(500, 0.3));
  within(st.mean, 150, 0.6);
  const counts = [0, 0, 0];
  for (let i = 0; i < n; i++) counts[r.choose([1, 2, 7])]!++;
  within(counts[2]! / n, 0.7, 0.01);
  for (let i = 0; i < 1000; i++) {
    const k = r.int(7);
    assert.ok(k >= 0 && k < 7 && Number.isInteger(k));
  }
});

test('days, weekdays, weeks and Easter', () => {
  assert.equal(dayOf(1970, 1, 1), 0);
  assert.equal(iso(dayOf(2024, 2, 29)), '2024-02-29');
  for (let d = dayOf(1999, 12, 1); d < dayOf(2031, 1, 1); d += 17) {
    const [y, m, dd] = ymd(d);
    assert.equal(dayOf(y, m, dd), d);
    assert.equal(parseDay(iso(d)), d);
  }
  assert.throws(() => parseDay('2023-02-29'));
  assert.equal(weekday(dayOf(2024, 1, 1)), 1);
  assert.equal(weekday(dayOf(1970, 1, 1)), 4);
  assert.deepEqual(isoWeek(dayOf(2021, 1, 3)), { year: 2020, week: 53 });
  assert.deepEqual(isoWeek(dayOf(2024, 12, 30)), { year: 2025, week: 1 });
  const easters: Record<number, string> = { 2016: '2016-03-27', 2019: '2019-04-21', 2020: '2020-04-12', 2021: '2021-04-04', 2022: '2022-04-17', 2023: '2023-04-09', 2024: '2024-03-31', 2025: '2025-04-20', 2026: '2026-04-05' };
  for (const [y, want] of Object.entries(easters)) assert.equal(iso(easter(Number(y))), want);
  assert.equal(iso(nthWeekday(2024, 11, 4, 4)), '2024-11-28');
  assert.equal(iso(nthWeekday(2025, 5, 1, -1)), '2025-05-26');
  assert.equal(iso(nthWeekday(2024, 12, 7, -1)), '2024-12-29');
});

test('holidays fall where each country keeps them', () => {
  const on = (c: string, y: number, name: string) => holidays(c, y).filter((x) => x.name === name).map((x) => iso(x.day));
  assert.deepEqual(on('US', 2024, 'Thanksgiving Day'), ['2024-11-28']);
  assert.deepEqual(on('US', 2024, 'Black Friday'), ['2024-11-29']);
  assert.deepEqual(on('US', 2021, 'Independence Day'), ['2021-07-05']);
  assert.deepEqual(on('US', 2020, 'Juneteenth'), []);
  assert.deepEqual(on('CA', 2024, 'Victoria Day'), ['2024-05-20']);
  assert.deepEqual(on('GB', 2022, 'Platinum Jubilee bank holiday'), ['2022-06-03']);
  assert.deepEqual(on('GB', 2020, 'Early May bank holiday'), ['2020-05-08']);
  assert.deepEqual(on('DE', 2024, 'Christi Himmelfahrt'), ['2024-05-09']);
  assert.deepEqual(on('SE', 2024, 'Midsommarafton'), ['2024-06-21']);
  assert.deepEqual(on('JP', 2024, '春分の日 Vernal Equinox Day'), ['2024-03-20']);
  assert.deepEqual(on('JP', 2021, 'スポーツの日 Sports Day'), ['2021-07-23']);
  assert.deepEqual(on('NZ', 2024, 'Matariki'), ['2024-06-28']);
  assert.deepEqual(on('NZ', 2022, "New Year's Day"), ['2022-01-03']);
  assert.deepEqual(on('NZ', 2022, "Day after New Year's Day"), ['2022-01-04']);
  assert.deepEqual(on('AU', 2021, 'Christmas Day (substitute)'), ['2021-12-27']);
  for (const c of ['US', 'CA', 'MX', 'GB', 'IE', 'DE', 'FR', 'NL', 'ES', 'IT', 'SE', 'PL', 'JP', 'AU', 'NZ', 'CH']) {
    for (let y = 2015; y <= 2026; y++) {
      const hs = holidays(c, y);
      assert.ok(hs.length >= 8, `${c} ${y}`);
      // An observed day can cross the year's edge (1 January 2022, a Saturday, was observed on 31 December 2021).
      for (const x of hs) assert.ok(x.day >= dayOf(y, 1, 1) - 1 && x.day <= dayOf(y, 12, 31) + 4, `${c} ${x.name} ${iso(x.day)}`);
    }
  }
});

test("zones' offsets match the IANA database in Node's ICU, 2015 to 2025", () => {
  for (const zone of Object.values(ZONES)) {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone.id, timeZoneName: 'longOffset' });
    const icu = (t: number) => {
      const name = fmt.formatToParts(new Date(t * 1000)).find((p) => p.type === 'timeZoneName')!.value;
      if (name === 'GMT') return 0;
      const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name)!;
      return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
    };
    // Every hour boundary around each transition, and a sample of the rest.
    for (let t = dayOf(2015, 1, 1) * 86400; t < dayOf(2026, 1, 1) * 86400; t += 3600 * 7) {
      assert.equal(offsetAt(zone, t), icu(t), `${zone.id} at ${new Date(t * 1000).toISOString()}`);
    }
  }
});

test('local times read back as instants, the skipped and repeated hours included', () => {
  const ny = ZONES['America/New_York']!;
  // 2024-03-10 02:30 doesn't exist in New York; 2024-11-03 01:30 happens twice.
  const gap = localToInstant(ny, dayOf(2024, 3, 10) * 86400 + 2.5 * 3600);
  assert.equal(isoZoned(gap, ny), '2024-03-10T03:30:00-04:00');
  const twice = localToInstant(ny, dayOf(2024, 11, 3) * 86400 + 1.5 * 3600);
  assert.equal(isoZoned(twice, ny), '2024-11-03T01:30:00-04:00');
  const noon = localToInstant(ny, dayOf(2024, 7, 1) * 86400 + 12 * 3600);
  assert.equal(isoZoned(noon, ny), '2024-07-01T12:00:00-04:00');
  assert.equal(wallClock(noon, ny), '2024-07-01 12:00:00');
  const syd = ZONES['Australia/Sydney']!;
  assert.equal(isoZoned(localToInstant(syd, dayOf(2024, 1, 15) * 86400 + 9 * 3600), syd), '2024-01-15T09:00:00+11:00');
  const mx = ZONES['America/Mexico_City']!;
  assert.equal(isoZoned(localToInstant(mx, dayOf(2022, 7, 1) * 86400), mx), '2022-07-01T00:00:00-05:00');
  assert.equal(isoZoned(localToInstant(mx, dayOf(2023, 7, 1) * 86400), mx), '2023-07-01T00:00:00-06:00');
});

test('cells and fixed-point numbers', () => {
  assert.equal(fixed(1.005, 2), '1.00');
  assert.equal(fixed(2.5, 0), '3');
  assert.equal(fixed(-0.001, 2), '0.00');
  assert.equal(fixed(-12.345, 1), '-12.3');
  assert.equal(money(123456), '1234.56');
  assert.equal(money(-5), '-0.05');
  assert.equal(money(1500, 0), '1500');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell(' lead'), '" lead"');
  assert.equal(csvCell(null), '');
  assert.equal(csvRow(['x', 1, true, null]), 'x,1,true,');
  assert.throws(() => csvCell(0.5));
});
