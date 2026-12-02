import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { generate } from '../src/generate.ts';
import { fixed, type Cell } from '../src/format.ts';
import { ddl, TABLE_BY_NAME } from '../src/schema.ts';
import { MemorySink } from '../src/sink.ts';
import { answersOf, answersView, type Answer } from '../src/views/answers.ts';
import { MemoryViewOut } from '../src/views/common.ts';
import { makeWorld, type World } from '../src/world.ts';

function build(tier: 'xs' | 's'): { w: World; core: MemorySink; answers: Answer[] } {
  const w = makeWorld({ tier, seed: 1 });
  const core = new MemorySink();
  generate(w, core);
  return { w, core, answers: answersOf({ world: w, core }) };
}

/** smaltdb and smaltql, the builds pinned in packed.json (`npm run deps` installs them, again after every `npm ci`). */
async function engine(): Promise<{ openMemory(): { exec(sql: string): void; prepare(sql: string): { run(p: unknown[]): unknown }; query(sql: string): { columns: string[]; rows: unknown[][] } } }> {
  try {
    await import('@smaltworks/smaltql/register' as string);
    const m = (await import('smaltdb/engine' as string)) as { Database: { openMemory(): never } };
    return m.Database;
  } catch (e) {
    throw new Error(`smaltdb and smaltql aren't installed: run \`npm run deps\` (again after every npm ci). ${String(e)}`);
  }
}

describe('the answers view', () => {
  let xs: ReturnType<typeof build>;
  before(() => {
    xs = build('xs');
  });

  test('every question has SQL, columns and rows as wide as them, in a set order', () => {
    assert.ok(xs.answers.length >= 12);
    assert.equal(new Set(xs.answers.map((a) => a.id)).size, xs.answers.length);
    for (const a of xs.answers) {
      assert.ok(a.rows.length > 0, `${a.id} has rows`);
      for (const r of a.rows) assert.equal(r.length, a.columns.length, a.id);
      if (a.rows.length > 1) assert.match(a.sql, /ORDER BY/, `${a.id} orders its rows`);
      for (const t of a.tables) assert.ok(TABLE_BY_NAME[t], `${a.id} reads ${t}`);
      for (const r of a.rows) for (const v of r) assert.ok(v === null || typeof v === 'string' || Number.isInteger(v), `${a.id}: ${v} is text or whole`);
    }
  });

  test('the answers agree with one another and with the rows', () => {
    const get = (id: string) => xs.answers.find((a) => a.id.startsWith(id))!;
    const orders = xs.core.rows('orders');
    assert.equal(get('q01').rows.reduce((t, r) => t + (r[2] as number), 0), orders.length);
    const customers = xs.core.rows('customers').length;
    const buyers = new Set(orders.map((r) => r[4]).filter((c) => c !== null)).size;
    assert.equal(get('q09').rows.reduce((t, r) => t + (r[1] as number), 0), customers - buyers);
    assert.deepEqual(get('q10').rows, [[0]], 'NOT IN over a column with NULLs passes nothing');
    assert.equal(get('q07').rows.at(-1)![3], buyers, 'the running total ends at every buyer');
    const path = get('q12').rows.filter((r) => r[1] === 1).map((r) => r[2]);
    assert.deepEqual(path, ['TE-CH', 'TE-MT'], 'Latte Mixes moved on 2024-03-01');
    const tickets = orders.filter((r) => r[2] === 'cafe').length;
    assert.equal(get('q14').rows.reduce((t, r) => t + (r[2] as number), 0), tickets);
    assert.equal(get('q06').rows.reduce((t, r) => t + (r[2] as number), 0), tickets, 'every café ticket falls in one region span');
  });

  test('the view writes the questions as a table and as JSON', () => {
    const out = new MemoryViewOut();
    answersView({ world: xs.w, core: xs.core, out });
    const doc = JSON.parse(out.files.get('answers/questions.json') as string) as { questions: { id: string; expected: { rows: Cell[][] } }[] };
    assert.equal(doc.questions.length, xs.answers.length);
    assert.equal(out.tables.get('answers/questions')!.rows.length, xs.answers.length);
    assert.deepEqual(doc.questions[0]!.expected.rows, xs.answers[0]!.rows);
  });

  test('on the engine, every question’s SQL gives its expected rows', async () => {
    const Database = await engine();
    const tables = Object.values(TABLE_BY_NAME).filter((x) => xs.answers.some((a) => a.tables.includes(x.name)));
    const db = Database.openMemory();
    db.exec(ddl(tables));
    for (const tb of tables) {
      const st = db.prepare(`INSERT INTO ${tb.name} VALUES (${tb.columns.map(() => '?').join(', ')})`);
      db.exec('BEGIN');
      for (const r of xs.core.rows(tb.name)) st.run(tb.columns.map((c, i) => (r[i] === null || r[i] === undefined ? null : c.type === 'bool' ? (r[i] ? 1 : 0) : c.type.startsWith('decimal') ? Number(r[i]) : r[i])));
      db.exec('COMMIT');
    }
    for (const a of xs.answers) {
      const res = db.query(a.sql);
      assert.deepEqual(res.columns, a.columns, a.id);
      const real = new Map(Object.entries(a.real ?? {}).map(([k, p]) => [res.columns.indexOf(k), p]));
      const got = res.rows.map((row) => row.map((v, i) => (typeof v === 'bigint' ? Number(v) : real.has(i) && typeof v === 'number' ? fixed(v, real.get(i)!) : v)));
      assert.deepEqual(got, a.rows, a.id);
    }
  });
});
