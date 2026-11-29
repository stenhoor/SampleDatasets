import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { dayOf, iso, parseDay, ymd } from '../src/calendar.ts';
import { csvRow, type Cell } from '../src/format.ts';
import { MemoryViewOut } from '../src/views/common.ts';
import { ZOO_CASES, ZOO_TABLES, zooView } from '../src/views/zoo.ts';
import { makeWorld } from '../src/world.ts';
import { MemorySink } from '../src/sink.ts';

function zoo(): MemoryViewOut {
  const out = new MemoryViewOut();
  zooView({ world: makeWorld({ tier: 'xs', seed: 1 }), core: new MemorySink(), out });
  return out;
}

/** An RFC 4180 record read back (one record, no line ending). */
function readCsv(line: string): string[] {
  const out: string[] = [];
  let i = 0;
  for (;;) {
    let v = '';
    if (line[i] === '"') {
      i++;
      for (;;) {
        if (line[i] === '"' && line[i + 1] === '"') (v += '"'), (i += 2);
        else if (line[i] === '"') {
          i++;
          break;
        } else v += line[i++];
      }
    } else while (i < line.length && line[i] !== ',') v += line[i++];
    out.push(v);
    if (i >= line.length) return out;
    assert.equal(line[i], ',');
    i++;
  }
}

/** A wall clock in a zone at an instant, by Node's ICU. */
function wall(instant: string, zone: string): string {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

describe('the type zoo', () => {
  const out = zoo();
  const rows = out.tables.get('zoo/zoo')!.rows;
  const cols = ZOO_TABLES[0]!.columns.map((c) => c.name);

  test('each case fills only the column of its type, and the same at every tier', () => {
    assert.equal(rows.length, ZOO_CASES.length);
    const valueCols = ['i', 'big', 'code', 'txt', 'day', 'at', 'local', 'dec', 'num_text', 'flag', 'doc'];
    rows.forEach((r, k) => {
      const filled = valueCols.filter((c) => r[cols.indexOf(c)] !== null);
      const c = ZOO_CASES[k]!;
      assert.deepEqual(filled, c.value === null ? [] : [c.column], `case ${k + 1}`);
    });
    const other = new MemoryViewOut();
    zooView({ world: makeWorld({ tier: 's', seed: 7 }), core: new MemorySink(), out: other });
    assert.deepEqual(other.tables.get('zoo/zoo')!.rows, rows);
  });

  test('values are what their columns say', () => {
    for (const c of ZOO_CASES) {
      if (c.value === null) continue;
      const v = c.value;
      if (c.column === 'i') assert.ok(Number.isSafeInteger(v), String(v));
      if (c.column === 'big') {
        const b = BigInt(v as string);
        assert.ok(b > BigInt(Number.MAX_SAFE_INTEGER) || b < BigInt(Number.MIN_SAFE_INTEGER), String(v));
      }
      if (c.column === 'day') {
        // A real civil date (calendar.ts's iso() writes years under 1000 unpadded, so check by numbers).
        const [y, m, d] = (v as string).split('-').map(Number) as [number, number, number];
        assert.deepEqual(ymd(dayOf(y, m, d)), [y, m, d], String(v));
      }
      if (c.column === 'at') assert.equal(new Date(v as string).toISOString().replace('.000', ''), v);
      if (c.column === 'dec') assert.match(v as string, /^-?\d+\.\d{6}$/);
      if (c.column === 'doc') assert.doesNotThrow(() => JSON.parse(v as string), String(v));
      if (c.column === 'flag') assert.equal(typeof v, 'boolean');
    }
    assert.equal(iso(parseDay('2100-02-28') + 1), '2100-03-01', '2100 is no leap year');
  });

  test('every row survives CSV: quoted where it must be, read back as written', () => {
    for (const r of rows) {
      const back = readCsv(csvRow(r));
      assert.deepEqual(back, r.map((v: Cell) => (v === null || v === undefined ? '' : typeof v === 'boolean' ? String(v) : String(v))));
    }
    const long = out.tables.get('zoo/zoo_values')!.rows;
    assert.equal(long.length, ZOO_CASES.length);
  });

  test('a local time reads as the generator’s rule says, by Node’s own time zones', () => {
    const at = (name: string) => cols.indexOf(name);
    for (const r of rows) {
      const local = r[at('local')] as string | null;
      if (local === null) continue;
      const zone = r[at('zone')] as string;
      const reads = r[at('reads_as')] as string;
      const c = ZOO_CASES[(r[0] as number) - 1]!;
      const shown = wall(reads, zone);
      if (c.expect.startsWith('Skipped')) {
        // The wall clock never showed it: it reads an hour later.
        const later = iso(parseDay(local.slice(0, 10))) + ` ${String(Number(local.slice(11, 13)) + 1).padStart(2, '0')}${local.slice(13)}`;
        assert.equal(shown, later, `${zone} ${local}`);
      } else {
        assert.equal(shown, local, `${zone} ${local}`);
        if (c.expect.startsWith('Repeated')) {
          // It is the first of the two: an hour on, the clock shows the same time again.
          assert.equal(wall(new Date(Date.parse(reads) + 3600_000).toISOString(), zone), local, `${zone} ${local} repeats`);
        }
      }
    }
  });

  test('JSON keeps an empty string apart from NULL', () => {
    const doc = JSON.parse(out.files.get('zoo/zoo.json') as string) as { cases: { value: unknown; column: string }[] };
    const txt = doc.cases.filter((c) => c.column === 'txt').map((c) => c.value);
    assert.ok(txt.includes('') && txt.includes(null));
  });
});
