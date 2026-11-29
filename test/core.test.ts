import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { before, describe, test } from 'node:test';
import { generate } from '../src/generate.ts';
import { csvRow, type Cell } from '../src/format.ts';
import { TABLES, TABLE_BY_NAME } from '../src/schema.ts';
import { MemorySink } from '../src/sink.ts';
import { makeWorld, type World } from '../src/world.ts';
import { parseDay } from '../src/calendar.ts';
import { ANCHOR_IDS } from '../src/products.ts';
import { CAFE_IDS, PLANT_IDS } from '../src/network.ts';

function build(tier: 'xs' | 's', seed = 1): { w: World; sink: MemorySink } {
  const w = makeWorld({ tier, seed });
  const sink = new MemorySink();
  generate(w, sink);
  return { w, sink };
}

function digest(rows: Cell[][]): string {
  const h = createHash('sha256');
  for (const r of rows) h.update(`${csvRow(r)}\n`);
  return h.digest('hex');
}

describe('the extra-small tier', () => {
  let xs: { w: World; sink: MemorySink };
  before(() => {
    xs = build('xs');
  });

  test('the same seed gives the same rows, another seed others', () => {
    const again = build('xs');
    for (const t of TABLES) assert.equal(digest(again.sink.rows(t.name)), digest(xs.sink.rows(t.name)), t.name);
    const other = build('xs', 2);
    assert.notEqual(digest(other.sink.rows('order_lines')), digest(xs.sink.rows('order_lines')));
  });

  test('every table is written, each row as wide as its columns', () => {
    for (const t of TABLES) {
      const rows = xs.sink.rows(t.name);
      assert.ok(xs.sink.tables.has(t.name), `${t.name} written`);
      for (const r of rows) assert.equal(r.length, t.columns.length, `${t.name} row width`);
      t.columns.forEach((c, i) => {
        if (c.nullable) return;
        for (const r of rows) assert.ok(r[i] !== null && r[i] !== undefined, `${t.name}.${c.name} is never empty`);
      });
    }
  });

  test('keys are unique and every foreign key resolves', () => {
    for (const t of TABLES) {
      const rows = xs.sink.rows(t.name);
      const idx = t.key.map((k) => t.columns.findIndex((c) => c.name === k));
      const seen = new Set<string>();
      for (const r of rows) {
        const k = idx.map((i) => String(r[i])).join('|');
        assert.ok(!seen.has(k), `${t.name} key ${k} repeats`);
        seen.add(k);
      }
      t.columns.forEach((c, i) => {
        if (!c.ref) return;
        const [rt, rc] = c.ref.split('.') as [string, string];
        const target = TABLE_BY_NAME[rt]!;
        const ti = target.columns.findIndex((x) => x.name === rc);
        const values = new Set(xs.sink.rows(rt).map((r) => String(r[ti])));
        for (const r of rows) if (r[i] !== null && r[i] !== undefined) assert.ok(values.has(String(r[i])), `${t.name}.${c.name} = ${r[i]} has no ${c.ref}`);
      });
    }
  });

  test('the largest table stays under smaltdb’s exact-statistics limit of 4,096 rows (truth and reference aside)', () => {
    for (const name of ['orders', 'order_lines', 'customers', 'returns', 'reviews', 'shipments', 'work_orders', 'purchase_orders', 'prices', 'inventory']) {
      assert.ok(xs.sink.rows(name).length <= 4096, `${name}: ${xs.sink.rows(name).length}`);
    }
  });

  test('orders add up: lines to orders, tax added or included', () => {
    const lines = new Map<number, Record<string, Cell>[]>();
    for (const l of xs.sink.objects('order_lines')) {
      assert.equal(l.net, (l.qty as number) * (l.unit_price as number) - (l.discount as number));
      let list = lines.get(l.order_id as number);
      if (!list) lines.set(l.order_id as number, (list = []));
      list.push(l);
    }
    const added = new Set(xs.sink.objects('countries').filter((c) => c.tax_mode === 'added').map((c) => c.country_code));
    for (const o of xs.sink.objects('orders')) {
      const ls = lines.get(o.order_id as number) ?? [];
      assert.equal(o.items, ls.length);
      assert.equal(o.subtotal, ls.reduce((s, l) => s + (l.qty as number) * (l.unit_price as number), 0));
      assert.equal(o.discount, ls.reduce((s, l) => s + (l.discount as number), 0));
      assert.equal(o.tax, ls.reduce((s, l) => s + (l.tax as number), 0));
      assert.equal(o.total, (o.subtotal as number) - (o.discount as number) + (added.has(o.country_code) ? (o.tax as number) : 0));
    }
  });

  test('nothing is sold where or when it couldn’t be', () => {
    const cafes = new Map(xs.sink.objects('cafes').map((c) => [c.cafe_id, c]));
    const skus = new Map(xs.sink.objects('skus').map((s) => [s.sku_id, s]));
    const products = new Map(xs.sink.objects('products').map((p) => [p.product_id, p]));
    const orders = new Map(xs.sink.objects('orders').map((o) => [o.order_id, o]));
    for (const o of orders.values()) {
      const day = (o.ordered_local as string).slice(0, 10);
      assert.ok(day >= xs.w.tier.from && day <= xs.w.tier.to, `order on ${day}`);
      if (o.channel === 'cafe') {
        const c = cafes.get(o.cafe_id)!;
        assert.ok(day >= (c.opened_on as string) && (c.closed_on === null || day <= (c.closed_on as string)), `ticket at ${c.name} on ${day}`);
      }
    }
    for (const l of xs.sink.objects('order_lines')) {
      const o = orders.get(l.order_id)!;
      const sku = skus.get(l.sku_id)!;
      const p = products.get(sku.product_id)!;
      const day = (o.ordered_local as string).slice(0, 10);
      assert.ok(day >= (p.launched_on as string) && (p.discontinued_on === null || day <= (p.discontinued_on as string)), `${p.name} sold on ${day}`);
      if (sku.country_codes) assert.ok(JSON.parse(sku.country_codes as string).includes(o.country_code), `${sku.sku_code} sold in ${o.country_code}`);
      const channels = JSON.parse(sku.channels as string) as string[];
      assert.ok(o.channel === 'cafe' ? channels.includes('cafe') || channels.includes('shelf') : channels.includes(o.channel as string), `${sku.sku_code} through ${o.channel}`);
    }
  });

  test('returns come after their orders and refund no more than was paid', () => {
    const orders = new Map(xs.sink.objects('orders').map((o) => [o.order_id, o]));
    const lines = new Map(xs.sink.objects('order_lines').map((l) => [`${l.order_id}|${l.line_no}`, l]));
    for (const r of xs.sink.objects('returns')) {
      const o = orders.get(r.order_id)!;
      const l = lines.get(`${r.order_id}|${r.line_no}`)!;
      assert.ok((r.returned_on as string) > (o.ordered_local as string).slice(0, 10));
      assert.ok((r.qty as number) <= (l.qty as number));
      assert.ok((r.refund as number) <= (l.net as number));
    }
  });

  test('the story’s anchors keep their ids and their days', () => {
    const products = xs.sink.objects('products');
    assert.equal(products[ANCHOR_IDS['cobalt-kettle']! - 1]!.name, 'Cobalt Gooseneck Kettle');
    assert.equal(products[ANCHOR_IDS['house-blend']! - 1]!.name, 'House Blend');
    const cafes = xs.sink.objects('cafes');
    assert.equal(cafes[CAFE_IDS['tokyo-ginza']! - 1]!.opened_on, '2025-05-16');
    assert.equal(cafes[CAFE_IDS.chicago! - 1]!.closed_on, '2025-10-31');
    assert.equal(xs.sink.objects('plants')[PLANT_IDS.monterrey! - 1]!.name, 'Monterrey plant');
    const regions = xs.sink.objects('cafe_regions').filter((r) => r.cafe_id === CAFE_IDS.toronto);
    assert.deepEqual(regions.map((r) => [r.region_id, r.valid_from]), [['NA-E', '2016-06-06'], ['CAN', '2024-01-01']]);
  });
});

describe('the small tier tells the story', () => {
  let s: { w: World; sink: MemorySink };
  before(() => {
    s = build('s');
  });

  test('volumes land near the tier’s targets', () => {
    const by: Record<string, number> = {};
    for (const o of s.sink.objects('orders')) by[o.channel as string] = (by[o.channel as string] ?? 0) + 1;
    assert.ok(Math.abs(by.cafe! - s.w.tier.cafeTickets) / s.w.tier.cafeTickets < 0.05, `cafe ${by.cafe}`);
    assert.ok(Math.abs(by.online! - s.w.tier.onlineOrders) / s.w.tier.onlineOrders < 0.15, `online ${by.online}`);
    assert.ok(Math.abs(by.wholesale! - s.w.tier.wholesaleOrders) / s.w.tier.wholesaleOrders < 0.15, `wholesale ${by.wholesale}`);
  });

  test('Mexico ends daylight saving time in October 2022', () => {
    const offset = (o: Record<string, Cell>) => (Date.parse(`${(o.ordered_local as string).replace(' ', 'T')}Z`) - Date.parse(o.ordered_at as string)) / 3600000;
    const mx = s.sink.objects('orders').filter((o) => o.time_zone === 'America/Mexico_City');
    const july22 = mx.filter((o) => (o.ordered_local as string).startsWith('2022-07'));
    const july23 = mx.filter((o) => (o.ordered_local as string).startsWith('2023-07'));
    assert.ok(july22.length > 0 && july23.length > 0);
    for (const o of july22) assert.equal(offset(o), -5);
    for (const o of july23) assert.equal(offset(o), -6);
  });

  test('the Nimbus Pod Machine is returned far more than the rest', () => {
    const skuProduct = new Map(s.sink.objects('skus').map((x) => [x.sku_id, x.product_id]));
    const lineProduct = new Map(s.sink.objects('order_lines').map((l) => [`${l.order_id}|${l.line_no}`, skuProduct.get(l.sku_id)]));
    const sold = new Map<Cell, number>();
    for (const l of s.sink.objects('order_lines')) sold.set(skuProduct.get(l.sku_id) as Cell, (sold.get(skuProduct.get(l.sku_id) as Cell) ?? 0) + 1);
    const returned = new Map<Cell, number>();
    for (const r of s.sink.objects('returns')) {
      const p = lineProduct.get(`${r.order_id}|${r.line_no}`)!;
      returned.set(p, (returned.get(p) ?? 0) + 1);
    }
    const nimbus = ANCHOR_IDS['nimbus-pod']!;
    const rate = (p: Cell) => (returned.get(p) ?? 0) / Math.max(1, sold.get(p) ?? 0);
    const others = [...sold.keys()].filter((p) => p !== nimbus && (sold.get(p) ?? 0) > 50);
    const mean = others.reduce((sum: number, p) => sum + rate(p), 0) / others.length;
    assert.ok(rate(nimbus) > 3 * mean, `nimbus ${rate(nimbus)} vs ${mean}`);
  });

  test('the kettle sells out after it goes viral, until Monterrey’s second line', () => {
    const kettle = ANCHOR_IDS['cobalt-kettle']!;
    const rows = s.sink.objects('truth_demand').filter((r) => r.product_id === kettle);
    const lostIn = (from: string, to: string) => rows.filter((r) => (r.day as string) >= from && (r.day as string) <= to).reduce((sum, r) => sum + (r.lost_units as number), 0);
    const soldIn = (from: string, to: string) => rows.filter((r) => (r.day as string) >= from && (r.day as string) <= to).reduce((sum, r) => sum + (r.sold_units as number), 0);
    const viral = lostIn('2023-05-15', '2023-08-31') / Math.max(1, soldIn('2023-05-15', '2023-08-31') + lostIn('2023-05-15', '2023-08-31'));
    const after = lostIn('2024-01-01', '2024-12-31') / Math.max(1, soldIn('2024-01-01', '2024-12-31') + lostIn('2024-01-01', '2024-12-31'));
    assert.ok(viral > 0.15, `lost share while viral ${viral}`);
    assert.ok(after < viral / 3, `lost share in 2024 ${after}`);
  });

  test('the Toronto roastery makes nothing after it closes, the Chicago café sells nothing after it closes', () => {
    const toronto = PLANT_IDS.toronto!;
    assert.ok(s.sink.objects('work_orders').some((w) => w.plant_id === toronto && (w.week_of as string) < '2024-06-28'));
    assert.ok(!s.sink.objects('work_orders').some((w) => w.plant_id === toronto && (w.week_of as string) > '2024-06-28'));
    const chicago = CAFE_IDS.chicago!;
    assert.ok(!s.sink.objects('orders').some((o) => o.cafe_id === chicago && (o.ordered_local as string) > '2025-10-31 23:59:59'));
  });

  test('referrals only from March 2025; prices in Japan up on 1 September 2025', () => {
    for (const c of s.sink.objects('customers')) if (c.referred_by !== null) assert.ok((c.joined_on as string) >= '2025-03-01');
    const jp = s.sink.objects('prices').filter((p) => p.country_code === 'JP' && p.valid_from === '2025-09-01');
    assert.ok(jp.length > 50 && jp.every((p) => p.reason === 'yen-2025'));
  });

  test('iced drinks sell more in the heat wave than in the rest of July', () => {
    const iced = new Set(s.w.products.filter((p) => p.season === 'iced' && p.leaf.source === 'menu').map((p) => p.id));
    const skuProduct = new Map(s.sink.objects('skus').map((x) => [x.sku_id, x.product_id]));
    const orders = new Map(s.sink.objects('orders').map((o) => [o.order_id, o]));
    const europe = new Set(['GB', 'DE', 'FR', 'CH']);
    let heat = 0, heatAll = 0, rest = 0, restAll = 0;
    for (const l of s.sink.objects('order_lines')) {
      const o = orders.get(l.order_id)!;
      if (o.channel !== 'cafe' || !europe.has(o.country_code as string)) continue;
      const day = (o.ordered_local as string).slice(0, 10);
      if (!day.startsWith('2022-07')) continue;
      const isIced = iced.has(skuProduct.get(l.sku_id) as number);
      if (day >= '2022-07-11' && day <= '2022-07-24') {
        heatAll++;
        if (isIced) heat++;
      } else {
        restAll++;
        if (isIced) rest++;
      }
    }
    // Odds rather than shares: iced is already a big share of a July menu.
    const odds = (a: number, all: number) => a / (all - a);
    assert.ok(odds(heat, heatAll) > odds(rest, restAll) * 1.3, `${heat}/${heatAll} vs ${rest}/${restAll}`);
  });

  test('a shorter window runs the same business: its days have the café tickets the tier’s own window has on them', () => {
    const own = build('xs');
    const short = new MemorySink();
    generate(makeWorld({ tier: 'xs', seed: 1, from: '2025-11-01', to: '2025-12-31' }), short);
    const tickets = (sink: MemorySink) => {
      const byDay = new Map<string, number>();
      for (const o of sink.objects('orders')) {
        const day = (o.ordered_local as string).slice(0, 10);
        if (o.channel === 'cafe' && day >= '2025-11-01') byDay.set(day, (byDay.get(day) ?? 0) + 1);
      }
      return [...byDay.entries()].sort();
    };
    // Each day's count is drawn from its own rate and key; only a ticket lost to an empty shelf can differ, since stock
    // depends on where the run began.
    const a = new Map(tickets(own.sink));
    const b = new Map(tickets(short));
    assert.ok(a.size > 30, 'the tier’s own window has café days in its last two months');
    const sum = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
    assert.ok(Math.abs(sum(b) - sum(a)) <= 0.05 * sum(a), `${sum(b)} tickets against ${sum(a)}`);
    const same = [...a].filter(([d, n]) => b.get(d) === n).length;
    assert.ok(same >= 0.8 * a.size, `${same} of ${a.size} days the same`);
    assert.ok(parseDay('2025-11-01') > 0);
  });
});
