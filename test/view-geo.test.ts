import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { before, describe, test } from 'node:test';
import { generate } from '../src/generate.ts';
import { csvRow } from '../src/format.ts';
import { MemorySink } from '../src/sink.ts';
import { MemoryViewOut } from '../src/views/common.ts';
import { cutAtAntimeridian, GEO_TABLES, geoView, greatCircle } from '../src/views/geo.ts';
import { makeWorld, type World } from '../src/world.ts';

type LngLat = [number, number];
interface Geometry { type: string; coordinates: unknown }
interface Feature { type: 'Feature'; id: string; geometry: Geometry; properties: Record<string, unknown> }

function build(tier: 'xs' | 's'): { w: World; out: MemoryViewOut } {
  const w = makeWorld({ tier, seed: 1 });
  const core = new MemorySink();
  generate(w, core);
  const out = new MemoryViewOut();
  geoView({ world: w, core, out });
  return { w, out };
}

function digest(out: MemoryViewOut): string {
  const h = createHash('sha256');
  for (const [k, e] of out.tables) h.update(k).update(e.rows.map((r) => csvRow(r)).join('\n'));
  for (const [k, f] of [...out.files].sort()) h.update(k).update(f);
  return h.digest('hex');
}

const features = (out: MemoryViewOut, file: string): Feature[] => {
  const doc = JSON.parse(out.files.get(file) as string) as { type: string; features: Feature[] };
  assert.equal(doc.type, 'FeatureCollection', file);
  return doc.features;
};
const rowsOf = (out: MemoryViewOut, table: string) => {
  const e = out.tables.get(`geo/${table}`)!;
  const at = Object.fromEntries(e.table.columns.map((c, i) => [c.name, i]));
  return { rows: e.rows, at };
};

/** Signed area of a closed ring in degrees (counter-clockwise positive). */
function signedArea(ring: LngLat[]): number {
  let s = 0;
  for (let i = 0; i + 1 < ring.length; i++) s += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
  return s / 2;
}
function inside(p: LngLat, ring: LngLat[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function kmBetween(a: LngLat, b: LngLat): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b[1] - a[1]) * r) / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

describe('the geo view', () => {
  let xs: { w: World; out: MemoryViewOut };
  let s: { w: World; out: MemoryViewOut };
  before(() => {
    xs = build('xs');
    s = build('s');
  });

  test('the same seed and tier give the same bytes', () => {
    assert.equal(digest(build('xs').out), digest(xs.out));
  });

  test('every table is as wide as its columns, with its key unique and its required columns filled', () => {
    for (const { out } of [xs, s]) {
      for (const t of GEO_TABLES) {
        const e = out.tables.get(`geo/${t.name}`);
        assert.ok(e && e.rows.length > 0, `${t.name} has rows`);
        const keys = new Set<string>();
        for (const r of e.rows) {
          assert.equal(r.length, t.columns.length, t.name);
          t.columns.forEach((c, i) => {
            if (!c.nullable) assert.ok(r[i] !== null && r[i] !== undefined, `${t.name}.${c.name} is filled`);
          });
          const k = t.key.map((c) => String(r[t.columns.findIndex((x) => x.name === c)])).join('|');
          assert.ok(!keys.has(k), `${t.name} key ${k} is unique`);
          keys.add(k);
        }
      }
    }
  });

  test('coordinates are on the map, rings closed and counter-clockwise, lines never jump the antimeridian', () => {
    for (const { out } of [xs, s]) {
      for (const file of ['geo/network.geojson', 'geo/customers.geojson', 'geo/lanes.geojson', 'geo/catchments.geojson', 'geo/cells.geojson']) {
        for (const f of features(out, file)) {
          const g = f.geometry;
          const check = (p: LngLat) => assert.ok(Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 85, `${file} ${f.id} ${p}`);
          if (g.type === 'Point') check(g.coordinates as LngLat);
          else if (g.type === 'LineString' || g.type === 'MultiLineString') {
            const parts = (g.type === 'LineString' ? [g.coordinates] : g.coordinates) as LngLat[][];
            for (const line of parts) {
              assert.ok(line.length >= 2, `${f.id} has two points`);
              line.forEach(check);
              for (let i = 1; i < line.length; i++) assert.ok(Math.abs(line[i]![0] - line[i - 1]![0]) <= 180, `${f.id} crosses the antimeridian uncut`);
            }
          } else if (g.type === 'Polygon') {
            const [ring] = g.coordinates as LngLat[][];
            assert.ok(ring!.length >= 4, `${f.id} ring has 4 points`);
            assert.deepEqual(ring![0], ring![ring!.length - 1], `${f.id} ring is closed`);
            ring!.forEach(check);
            assert.ok(signedArea(ring!) > 0, `${f.id} ring is counter-clockwise`);
          } else assert.fail(`unexpected geometry ${g.type}`);
        }
      }
    }
  });

  test('a great circle bends toward the pole and is cut where it crosses the antimeridian', () => {
    // Tokyo to Portland crosses the Pacific: the path runs north of both ends and is cut at ±180.
    const line = greatCircle([139.65, 35.68], [-122.68, 45.52], 32);
    assert.ok(Math.max(...line.map((p) => p[1])) > 48);
    const parts = cutAtAntimeridian(line);
    assert.equal(parts.length, 2);
    assert.equal(parts[0]![parts[0]!.length - 1]![0], 180);
    assert.equal(parts[1]![0]![0], -180);
    assert.equal(parts[0]![parts[0]!.length - 1]![1], parts[1]![0]![1]);
  });

  test('each café’s catchment holds the café, and every point in it is nearer that café than any other open then', () => {
    for (const { w, out } of [xs, s]) {
      const cats = features(out, 'geo/catchments.geojson');
      const cafes = new Map(w.net.cafes.map((c) => [c.id, c]));
      const spans = new Map<string, Feature[]>();
      for (const f of cats) {
        const c = cafes.get(f.properties.cafe_id as number)!;
        const ring = (f.geometry.coordinates as LngLat[][])[0]!;
        assert.ok(inside([c.lng, c.lat], ring), `café ${c.id} lies in its catchment`);
        const k = `${f.properties.metro}|${f.properties.valid_from}`;
        spans.set(k, [...(spans.get(k) ?? []), f]);
      }
      for (const group of spans.values()) {
        if (group.length < 2) continue;
        const rings = group.map((f) => (f.geometry.coordinates as LngLat[][])[0]!);
        const all = rings.flat();
        const [x0, x1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
        const [y0, y1] = [Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))];
        for (let i = 0; i <= 30; i++) {
          for (let j = 0; j <= 30; j++) {
            const p: LngLat = [x0 + ((x1 - x0) * i) / 30, y0 + ((y1 - y0) * j) / 30];
            const holders = group.filter((_, k) => inside(p, rings[k]!));
            assert.ok(holders.length <= 1, 'catchments of one span don’t overlap');
            if (holders.length === 0) continue;
            const dist = group.map((f) => kmBetween(p, [cafes.get(f.properties.cafe_id as number)!.lng, cafes.get(f.properties.cafe_id as number)!.lat]));
            const sorted = [...dist].sort((a, b) => a - b);
            if (sorted[1]! - sorted[0]! < 0.02 * sorted[0]!) continue; // too near a boundary to judge on a sphere
            assert.equal(holders[0], group[dist.indexOf(sorted[0]!)], 'a point belongs to its nearest café');
          }
        }
      }
    }
  });

  test('cells count the customers who live in them, near their centres', () => {
    for (const { out } of [xs, s]) {
      const cells = rowsOf(out, 'cells');
      const cust = rowsOf(out, 'customer_points');
      const counted = new Map<string, number>();
      for (const r of cust.rows) {
        const id = r[cust.at.cell_id!] as string | null;
        if (id !== null) counted.set(id, (counted.get(id) ?? 0) + 1);
      }
      const centres = new Map(cells.rows.map((r) => [r[cells.at.cell_id!] as string, [Number(r[cells.at.lng!]), Number(r[cells.at.lat!])] as LngLat]));
      for (const r of cells.rows) assert.equal(counted.get(r[cells.at.cell_id!] as string), r[cells.at.customers!]);
      for (const r of cust.rows) {
        const id = r[cust.at.cell_id!] as string | null;
        if (id === null) continue;
        // A hexagon's corners are 1.5 km from its centre; a home is rounded to 0.01° (under a kilometre).
        assert.ok(kmBetween([Number(r[cust.at.lng!]), Number(r[cust.at.lat!])], centres.get(id)!) < 2.5, `customer ${r[0]} near cell ${id}`);
      }
      assert.ok(cells.rows.reduce((t, r) => t + (r[cells.at.customers!] as number), 0) > cust.rows.length / 3, 'most customers live in a café metro');
    }
  });

  test('trips move forward in time, from stop to stop, as their table says', () => {
    for (const { out } of [xs, s]) {
      const trips = rowsOf(out, 'trips');
      const pts = rowsOf(out, 'trip_points');
      const byTrip = new Map<number, unknown[][]>();
      for (const r of pts.rows) byTrip.set(r[0] as number, [...(byTrip.get(r[0] as number) ?? []), r]);
      for (const t of trips.rows) {
        const list = byTrip.get(t[trips.at.trip_id!] as number)!;
        assert.equal(list.length, t[trips.at.points!]);
        assert.equal(list[0]![pts.at.t!], t[trips.at.t_start!]);
        assert.equal(list[list.length - 1]![pts.at.t!], t[trips.at.t_end!]);
        assert.equal(list[0]![pts.at.stop!], true);
        assert.equal(list[list.length - 1]![pts.at.stop!], true);
        for (let i = 1; i < list.length; i++) assert.ok(Number(list[i]![pts.at.t!]) >= Number(list[i - 1]![pts.at.t!]), 'times never go back');
        assert.ok(Number(t[trips.at.t_end!]) > Number(t[trips.at.t_start!]));
        assert.ok(Number(t[trips.at.t_start!]) >= 0.25 && Number(t[trips.at.t_start!]) < 28);
      }
    }
  });

  test('arcs carry what moved: dollars from suppliers, kilograms elsewhere', () => {
    for (const { out } of [xs, s]) {
      const arcs = rowsOf(out, 'arcs');
      let moved = 0;
      for (const r of arcs.rows) {
        assert.equal(r[arcs.at.unit!], r[arcs.at.from_kind!] === 'supplier' ? 'usd' : 'kg');
        assert.ok((r[arcs.at.volume!] as number) >= 0 && (r[arcs.at.moves!] as number) >= 0);
        if ((r[arcs.at.moves!] as number) > 0) moved++;
      }
      assert.ok(moved > arcs.rows.length / 4, 'a good share of lanes carried something in the window');
      assert.equal(features(out, 'geo/lanes.geojson').length, arcs.rows.length);
    }
  });
});
