/**
 * The feeds view on the extra-small tier: the same bytes every run, every file listed with its true hash, smaltfl's
 * data list shape, every incident either planted where the answer key says or skipped with a reason, and the clean rows
 * had back where nothing was planted.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { makeWorld } from '../src/world.ts';
import { generate } from '../src/generate.ts';
import { MemorySink } from '../src/sink.ts';
import { MemoryViewOut } from '../src/views/common.ts';
import { feedsView } from '../src/views/feeds.ts';
import { iso, parseDay, weekday } from '../src/calendar.ts';

type Key = {
  window: { from: string; to: string };
  incidents: { id: string; kind: string; source: string; day: string; until?: string; rows: number; files: string[]; refs: string[]; skipped?: string }[];
  traps: { kind: string; source: string; day: string | null; rows: number; refs: string[] }[];
  expected: { source: string; day: string; clean_rows: number; first_rows: number | null; final_rows: number | null; versions: number; incidents: string[] }[];
};
type Delivery = { source: string; day: string; version: number; file: string; sha256: string; bytes: number; rows: number; exported_at: string; arrived_at: string; on_time: boolean; n: number; why: string | null };

function run(seed: number) {
  const world = makeWorld({ tier: 'xs', seed });
  const core = new MemorySink();
  generate(world, core);
  const out = new MemoryViewOut();
  feedsView({ world, core, out });
  return { world, core, out };
}

/** A CSV line's fields (RFC 4180 quotes). */
function fields(line: string, delimiter = ','): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') (cur += '"'), i++;
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) (out.push(cur), (cur = ''));
    else cur += c;
  }
  out.push(cur);
  return out;
}

const bytesOf = (f: string | Uint8Array) => (typeof f === 'string' ? Buffer.from(f, 'utf8') : Buffer.from(f));
const json = <T>(out: MemoryViewOut, path: string) => JSON.parse(out.files.get(path) as string) as T;

const a = run(1);

test('the same bytes every run', () => {
  const out = new MemoryViewOut();
  feedsView({ world: a.world, core: a.core, out });
  assert.deepEqual([...out.files.keys()].sort(), [...a.out.files.keys()].sort());
  for (const [p, f] of a.out.files) assert.ok(bytesOf(f).equals(bytesOf(out.files.get(p)!)), p);
});

test('every file is listed with its true hash, size and rows; loads.json is smaltfl’s data list', () => {
  const deliveries = json<Delivery[]>(a.out, 'feeds/deliveries.json');
  const listed = new Set(deliveries.map((d) => `feeds/${d.file}`));
  const days = [...a.out.files.keys()].filter((p) => p.startsWith('feeds/days/'));
  assert.deepEqual([...listed].sort(), days.sort());
  for (const d of deliveries) {
    const b = bytesOf(a.out.files.get(`feeds/${d.file}`)!);
    assert.equal(createHash('sha256').update(b).digest('hex'), d.sha256, d.file);
    assert.equal(b.length, d.bytes, d.file);
    assert.equal(d.on_time, d.arrived_at <= `${iso(parseDay(d.day) + 1)}T10:00:00Z`, d.file);
    assert.equal(d.on_time, d.n === 0, d.file);
    assert.ok(d.exported_at <= d.arrived_at, d.file);
  }
  // Later deliveries are numbered 1, 2, … within their day, in the order they arrived.
  const late = new Map<string, Delivery[]>();
  for (const d of deliveries.filter((x) => x.n > 0)) late.set(d.day, [...(late.get(d.day) ?? []), d]);
  for (const list of late.values()) {
    list.sort((x, y) => x.n - y.n);
    list.forEach((d, k) => assert.equal(d.n, k + 1));
    for (let k = 1; k < list.length; k++) assert.ok(list[k - 1]!.arrived_at <= list[k]!.arrived_at);
  }
  const loads = json<{ format: number; sources: Record<string, { table: string; format: string; columns: [string, string][]; loads: { day: string; file: string; sha256: string; rows: number; exported_at: string }[]; deliveries: { day: string; n: number; arrived: string; why: string }[] }> }>(a.out, 'feeds/loads.json');
  assert.equal(loads.format, 2);
  for (const [id, s] of Object.entries(loads.sources)) {
    assert.equal(s.table, `${id}_file`);
    assert.equal(new Set(s.loads.map((l) => l.day)).size, s.loads.length, id);
    for (const l of s.loads) assert.ok(deliveries.some((d) => d.file === l.file && d.sha256 === l.sha256 && d.on_time), l.file);
    for (const d of s.deliveries) assert.ok(d.n > 0 && d.why.length > 0, `${id} ${d.day}`);
  }
  const story = json<{ format: string; deliveries: { day: string; file: string; at: string }[]; decisions: unknown[] }>(a.out, 'feeds/story.json');
  assert.equal(story.format, 'smaltfl-story/1');
  assert.equal(story.deliveries.length, deliveries.filter((d) => d.n > 0).length);
});

test('every incident is planted where the answer key says, or skipped with a reason', () => {
  for (const seed of [1, 2, 3]) {
    const { out } = seed === 1 ? a : run(seed);
    const key = json<Key>(out, 'feeds/answer_key.json');
    const kinds = new Set(key.incidents.map((i) => i.kind));
    for (const k of ['late', 'missing', 'gap_merged', 'resent_same', 'stale', 'correction', 'empty', 'truncated', 'renamed_column', 'added_column', 'unit_change', 'gtin_mangled', 'negative_qty', 'currency_mixup', 'duplicate_surge', 'till_clock', 'encoding', 'partial']) assert.ok(kinds.has(k), `${k} (seed ${seed})`);
    for (const i of key.incidents) {
      if (i.skipped) {
        assert.ok(i.skipped.length > 10, i.id);
        continue;
      }
      assert.ok(i.rows > 0, `${i.id} ${i.kind} (seed ${seed})`);
      assert.ok(i.day >= key.window.from && i.day <= key.window.to, i.id);
      for (const f of i.files) assert.ok(out.files.has(`feeds/${f}`), `${i.id}: ${f}`);
    }
    assert.ok(key.incidents.filter((i) => i.skipped).length <= 3, `seed ${seed}: at most three skipped at xs`);
  }
});

test('the incidents are what they say', () => {
  const key = json<Key>(a.out, 'feeds/answer_key.json');
  const deliveries = json<Delivery[]>(a.out, 'feeds/deliveries.json');
  const of = (kind: string) => key.incidents.find((i) => i.kind === kind && !i.skipped);
  const text = (file: string) => bytesOf(a.out.files.get(`feeds/${file}`)!).toString('utf8');
  const version = (source: string, day: string, v: number) => deliveries.find((d) => d.source === source && d.day === day && d.version === v);

  const renamed = of('renamed_column');
  if (renamed) for (const d of deliveries.filter((x) => x.source === 'pos_europe')) {
    const header = text(d.file).split('\r\n')[0]!.split(';');
    assert.ok(header.includes(d.day >= renamed.day ? 'qty' : 'quantity'), d.file);
  }
  const stale = of('stale');
  if (stale) assert.equal(version('pos_apac', stale.day, 1)!.sha256, version('pos_apac', iso(parseDay(stale.day) - 1), 1)!.sha256);
  const twice = of('resent_same');
  if (twice) assert.equal(version('pos_americas', twice.day, 2)!.sha256, version('pos_americas', twice.day, 1)!.sha256);
  const corr = of('correction');
  if (corr) {
    assert.ok(text(version('pos_americas', corr.day, 1)!.file).includes('TEST-'));
    const v2 = version('pos_americas', corr.day, 2)!;
    assert.ok(!text(v2.file).includes('TEST-'));
    assert.equal(v2.rows, key.expected.find((e) => e.source === 'pos_americas' && e.day === corr.day)!.clean_rows);
  }
  const cut = of('truncated');
  if (cut) {
    const v1 = bytesOf(a.out.files.get(`feeds/${version('web_orders', cut.day, 1)!.file}`)!);
    assert.notEqual(v1.at(-1), 10);
    for (const line of text(version('web_orders', cut.day, 2)!.file).trimEnd().split('\n')) JSON.parse(line);
  }
  const enc = of('encoding');
  if (enc) assert.throws(() => new TextDecoder('utf-8', { fatal: true }).decode(bytesOf(a.out.files.get(`feeds/${enc.files[0]!}`)!)));
  const surge = of('duplicate_surge');
  if (surge) {
    const orders = text(version('web_orders', surge.day, 1)!.file).trimEnd().split('\n').map((l) => (JSON.parse(l) as { order: string }).order);
    assert.ok(orders.length - new Set(orders).size >= surge.rows);
  }
  const neg = of('negative_qty');
  if (neg) assert.equal(text(version('pos_americas', neg.day, 1)!.file).split('\n').filter((l) => fields(l)[7]?.startsWith('-')).length, neg.rows);
  // The hourly summary has 24 hours a café a day, but a night the clocks change.
  const dst = new Set(key.traps.filter((t) => t.kind === 'dst_repeat' || t.kind === 'dst_skip').map((t) => t.day));
  for (const d of deliveries.filter((x) => x.source === 'pos_hourly' && x.version === 1)) {
    const per = new Map<string, number>();
    for (const line of text(d.file).trimEnd().split('\n').slice(1)) per.set(fields(line)[0]!, (per.get(fields(line)[0]!) ?? 0) + 1);
    for (const [store, n] of per) assert.ok(n === 24 || (dst.has(d.day) && (n === 23 || n === 25)), `${store} ${d.day}: ${n}`);
  }
  // No rates at weekends.
  for (const d of deliveries.filter((x) => x.source === 'fx_rates')) assert.ok(weekday(parseDay(d.day)) <= 5, d.day);
});

test('where nothing was planted, the clean core rows come back', () => {
  const key = json<Key>(a.out, 'feeds/answer_key.json');
  const deliveries = json<Delivery[]>(a.out, 'feeds/deliveries.json');
  const clean = key.expected.filter((e) => e.incidents.length === 0);
  for (const e of clean) {
    const firsts = deliveries.filter((d) => d.source === e.source && d.day === e.day && d.on_time);
    const dup = key.traps.filter((t) => t.kind === 'web_duplicate' && t.day === e.day).length;
    if (e.source === 'web_orders') assert.equal(e.first_rows, e.clean_rows + dup, `${e.source} ${e.day}`);
    else assert.equal(e.first_rows, e.clean_rows, `${e.source} ${e.day}`);
    assert.equal(firsts.length, 1, `${e.source} ${e.day}`);
  }
  // Every café line of a clean day is in its till's file: the tills' rows on clean days sum to the core's lines.
  const orders = a.core.tables.get('orders')!;
  const lines = a.core.tables.get('order_lines')!;
  const at = Object.fromEntries(orders.table.columns.map((c, i) => [c.name, i]));
  const dayOf = new Map<number, string>();
  for (const r of orders.rows) if (r[at.channel!] === 'cafe') dayOf.set(r[at.order_id!] as number, (r[at.ordered_local!] as string).slice(0, 10));
  const cleanTill = new Set(clean.filter((e) => e.source.startsWith('pos_') && e.source !== 'pos_hourly').map((e) => `${e.source}|${e.day}`));
  const tillDays = new Set([...cleanTill].map((k) => k.split('|')[1]!));
  // A day counts only where every till file that day is clean.
  const allClean = [...tillDays].filter((day) => ['pos_americas', 'pos_europe', 'pos_apac'].every((s) => cleanTill.has(`${s}|${day}`)));
  const coreLines = lines.rows.filter((r) => allClean.includes(dayOf.get(r[0] as number) ?? '')).length;
  const feedLines = key.expected.filter((e) => allClean.includes(e.day) && ['pos_americas', 'pos_europe', 'pos_apac'].includes(e.source)).reduce((s, e) => s + e.first_rows!, 0);
  assert.ok(allClean.length > 10);
  assert.equal(feedLines, coreLines);
});
