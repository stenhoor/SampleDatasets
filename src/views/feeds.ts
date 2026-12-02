/**
 * The feeds view (smaltfl): the company's raw source files for the window's last days, as their systems send them:
 * three till vendors with their own formats, an hourly summary in local hours, web orders as NDJSON delivered at least
 * once, wholesale EDI in cases and pounds, weekly ERP and warehouse snapshots, the CRM's changes and a rate publisher
 * that rests at weekends. Incidents are planted on them (late, missing, sent twice, corrected, empty, cut off, a column
 * renamed and one added, grams as kilograms, negative quantities, a currency mix-up, a surge of duplicates, a till
 * clock left on the old offset, Latin-1, a centre missing), each in the answer key with the rows it touches and how
 * the clean core rows are had back.
 *
 * Files go under feeds/: days/<source>_<day>[.vN].<csv|ndjson>, answer_key.json, deliveries.json, loads.json (shaped as
 * smaltfl's data list, format 2) and story.json (smaltfl-story/1: the later deliveries). The tables are the same facts
 * to query. Only this view is messy: every other view reads the clean core.
 */
import { iso, isoUtc } from '../calendar.ts';
import type { Cell } from '../format.ts';
import { col, viewTable, type ViewContext } from './common.ts';
import { buildBasis, EU_TENDER, SOURCE_BY_ID, SOURCES, type SourceId } from './feeds/build.ts';
import { asBytes, plant, render, rowsIn, textOf, type Delivered } from './feeds/plant.ts';
import { sha256Hex } from './feeds/text.ts';

const FILES = viewTable('feed_files', 'Every file delivered, each version of a day’s file: when it was exported and arrived, whether the day’s first run had it, its rows, bytes and sha256.', 'a version of a source’s file for a day', ['source', 'day', 'version'], [
  col('source', 'text', 'Source.'), col('day', 'date', 'The day it covers.'), col('version', 'int', '1 for the day’s first file, then each sent again.'), col('file', 'text', 'Path under feeds/.'), col('format', 'text', 'csv or ndjson.'),
  col('exported_at', 'timestamp', 'When its system exported it (UTC).'), col('arrived_at', 'timestamp', 'When it arrived (UTC).'), col('on_time', 'bool', 'Arrived by the day’s first run (10:00 UTC the next day).'),
  col('n', 'int', 'smaltfl’s number for it that day: 0 for a file the first run had, else its place among the day’s later deliveries in the order they arrived.'),
  col('rows', 'int', 'Data rows it holds whole.'), col('bytes', 'int', 'Size.'), col('sha256', 'text', 'SHA-256 of its bytes.'), col('why', 'text', 'Why it came late or again.', { nullable: true }),
]);
const INCIDENTS = viewTable('feed_incidents', 'The incidents planted on the feeds: what, where, how many rows, what should catch it and how the clean truth is had back.', 'an incident', ['incident_id'], [
  col('incident_id', 'text', 'I01 …'), col('kind', 'text', 'Kind.'), col('source', 'text', 'Source.'), col('day', 'date', 'First day it touches.', { nullable: true }), col('until', 'date', 'Last day, for one that runs on.', { nullable: true }),
  col('rows', 'int', 'Rows it touches.'), col('files', 'json', 'Files, a list.'), col('detail', 'text', 'What happened.'), col('catch', 'text', 'What should catch it in smaltfl.'), col('recover', 'text', 'How the clean rows are had back.'),
  col('refs', 'json', 'The core keys of the rows it touches (at most 200).'), col('skipped', 'text', 'Why this draw has none, where it has none.', { nullable: true }),
]);
const TRAPS = viewTable('feed_traps', 'How the sources work that a pipeline must know (an hour twice when the clocks go back, no rates at weekends, a customer who signs up twice, an order delivered twice): not errors, never fixed by a later file.', 'a trap', ['trap_no'], [
  col('trap_no', 'int', 'Number.'), col('kind', 'text', 'Kind.'), col('source', 'text', 'Source.'), col('day', 'date', 'Day, where it has one.', { nullable: true }), col('rows', 'int', 'Rows.'), col('detail', 'text', 'What to know.'), col('refs', 'json', 'Core keys, a list.'),
]);
const EXPECTED = viewTable('feed_expected', 'Each source’s day against the clean core: the rows it should have, the rows the day’s first run had, and the rows of its last version.', 'a source’s day', ['source', 'day'], [
  col('source', 'text', 'Source.'), col('day', 'date', 'Day.'), col('clean_rows', 'int', 'Rows the clean core gives it.'), col('first_rows', 'int', 'Rows in the file the day’s first run had.', { nullable: true }),
  col('final_rows', 'int', 'Rows in its last version.', { nullable: true }), col('versions', 'int', 'Files delivered for it.'), col('incidents', 'json', 'Incidents on it, a list.'),
]);
const SOURCES_TABLE = viewTable('feed_sources', 'The sources: what each is, its grain, format and dialect, when it sends, and how its rows relate to the clean core.', 'a source', ['source'], [
  col('source', 'text', 'Source id.'), col('about', 'text', 'What it is.'), col('grain', 'text', 'One row is …'), col('format', 'text', 'csv or ndjson.'), col('delimiter', 'text', 'Field delimiter (CSV).'), col('decimal_mark', 'text', 'Decimal mark.'),
  col('line_end', 'text', 'LF or CRLF.'), col('bom', 'bool', 'Starts with a UTF-8 byte-order mark.'), col('cadence', 'text', 'Which days have a file.'), col('day_is', 'text', 'What a file’s day means.'), col('times', 'text', 'How its times are written.'), col('relates', 'text', 'How a row relates to the clean core.'),
]);

export const FEEDS_TABLES = [FILES, INCIDENTS, TRAPS, EXPECTED, SOURCES_TABLE];

const CUTOFF = 34 * 3600;

export function feedsView({ world, core, out }: ViewContext): void {
  const V = 'feeds';
  const basis = buildBasis(world, core);
  const { files, incidents, traps } = plant(basis, core);

  // The bytes, hashes and smaltfl's numbering of the day's later deliveries.
  const facts = new Map<Delivered, { sha256: string; bytes: number; rows: number; n: number; onTime: boolean }>();
  const byDay = new Map<number, Delivered[]>();
  for (const f of files) {
    const bytes = render(f);
    const onTime = f.arrived <= f.day * 86400 + CUTOFF;
    facts.set(f, { sha256: sha256Hex(bytes), bytes: bytes.length, rows: rowsIn(f, bytes), n: 0, onTime });
    out.file(`feeds/${f.path}`, asBytes(f) ? bytes : textOf(f));
    if (!onTime) {
      let list = byDay.get(f.day);
      if (!list) byDay.set(f.day, (list = []));
      list.push(f);
    }
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => a.arrived - b.arrived || (a.source < b.source ? -1 : a.source > b.source ? 1 : a.version - b.version));
    list.forEach((f, k) => (facts.get(f)!.n = k + 1));
  }
  const fileRow = (f: Delivered): Cell[] => {
    const x = facts.get(f)!;
    return [f.source, iso(f.day), f.version, f.path, SOURCE_BY_ID[f.source].format, isoUtc(f.exported), isoUtc(f.arrived), x.onTime, x.n, x.rows, x.bytes, x.sha256, f.why];
  };
  out.table(V, FILES, files.map(fileRow));
  out.table(V, INCIDENTS, incidents.map((i) => [i.id, i.kind, i.source, i.day || null, i.until ?? null, i.rows, JSON.stringify(i.files), i.detail, i.catch, i.recover, JSON.stringify(i.refs), i.skipped ?? null]));
  out.table(V, TRAPS, traps.map((t, k) => [k + 1, t.kind, t.source, t.day, t.rows, t.detail, JSON.stringify(t.refs.slice(0, 200))]));

  // Each source's day against the clean core.
  const versions = new Map<string, Delivered[]>();
  for (const f of files) {
    const k = `${f.source}|${f.day}`;
    let list = versions.get(k);
    if (!list) versions.set(k, (list = []));
    list.push(f);
  }
  const expected: Cell[][] = [];
  const expectedJson: Record<string, unknown>[] = [];
  for (const def of SOURCES) {
    const drafts = basis.drafts.get(def.id);
    if (!drafts) continue;
    for (const [day, d] of [...drafts.entries()].sort((a, b) => a[0] - b[0])) {
      const clean = def.format === 'ndjson' ? d.objects.length : d.rows.length;
      const list = (versions.get(`${def.id}|${day}`) ?? []).sort((a, b) => a.version - b.version);
      const firstRun = list.filter((f) => facts.get(f)!.onTime).at(-1);
      const last = list.at(-1);
      const touched = incidents.filter((i) => !i.skipped && i.source === def.id && i.day <= iso(day) && iso(day) <= (i.until ?? i.day)).map((i) => i.id);
      // A day merged into the next day's file is touched by that incident too.
      for (const i of incidents) if (i.kind === 'gap_merged' && i.source === def.id && iso(day - 1) === i.day && !touched.includes(i.id)) touched.push(i.id);
      const row = { source: def.id, day: iso(day), clean_rows: clean, first_rows: firstRun ? facts.get(firstRun)!.rows : null, final_rows: last ? facts.get(last)!.rows : null, versions: list.length, incidents: touched };
      expected.push([row.source, row.day, row.clean_rows, row.first_rows, row.final_rows, row.versions, JSON.stringify(row.incidents)]);
      expectedJson.push(row);
    }
  }
  out.table(V, EXPECTED, expected);
  out.table(V, SOURCES_TABLE, SOURCES.filter((s) => basis.drafts.has(s.id)).map((s) => [s.id, s.about, s.grain, s.format, s.format === 'csv' ? s.dialect.delimiter : null, s.dialect.decimal, s.dialect.eol === '\r\n' ? 'CRLF' : 'LF', s.dialect.bom, s.cadence, s.dayIs, s.times, s.relates]));

  // deliveries.json: every file.
  const deliveries = files.map((f) => {
    const x = facts.get(f)!;
    return { source: f.source, day: iso(f.day), version: f.version, file: f.path, sha256: x.sha256, bytes: x.bytes, rows: x.rows, exported_at: isoUtc(f.exported), arrived_at: isoUtc(f.arrived), on_time: x.onTime, n: x.n, why: f.why };
  });
  out.file('feeds/deliveries.json', `${JSON.stringify(deliveries, null, 1)}\n`);

  // loads.json, as smaltfl's data list (format 2) reads it: each source bound to a table, its day's first files as
  // loads, the rest as later deliveries.
  const sources: Record<string, unknown> = {};
  for (const def of SOURCES) {
    const mine = files.filter((f) => f.source === def.id);
    if (!basis.drafts.has(def.id)) continue;
    const firsts = new Map<number, Delivered>();
    for (const f of mine) if (facts.get(f)!.onTime) firsts.set(f.day, f);
    const header = def.id === 'fx_rates' ? ['Date', ...basis.fxCurrencies] : def.columns;
    sources[def.id] = {
      table: `${def.id}_file`,
      format: def.format,
      file: `${def.id}.${def.format}`,
      ...(def.format === 'csv' ? { header: true } : {}),
      columns: header.map((c) => [c, 'TEXT']),
      ...(def.format === 'csv' ? { delimiter: def.dialect.delimiter, decimal: def.dialect.decimal, bom: def.dialect.bom } : {}),
      loads: [...firsts.values()].sort((a, b) => a.day - b.day).map((f) => {
        const x = facts.get(f)!;
        return { day: iso(f.day), file: f.path, sha256: x.sha256, bytes: x.bytes, rows: x.rows, exported_at: isoUtc(f.exported) };
      }),
      deliveries: mine.filter((f) => !facts.get(f)!.onTime).sort((a, b) => a.day - b.day || facts.get(a)!.n - facts.get(b)!.n).map((f) => {
        const x = facts.get(f)!;
        return { day: iso(f.day), n: x.n, file: f.path, sha256: x.sha256, bytes: x.bytes, rows: x.rows, exported_at: isoUtc(f.exported), arrived: isoUtc(f.arrived), why: f.why ?? '' };
      }),
    };
  }
  const loads = {
    format: 2,
    data: null,
    flow: null,
    flows: {},
    estates: [],
    catalogue: [],
    sources,
    histories: {},
    samples: {},
    ranges: {},
    judged: null,
    smaltset: {
      about: 'Smalt Coffee & Tea’s raw feeds for the window’s last days, as smaltfl’s data list (loads.json, format 2) shapes a month: each source bound to a table, its days’ first files as loads, files that came late or again as deliveries.',
      differences: [
        'No flow, histories, samples or ranges: the feeds are data for a flow to be written over them.',
        'No `before`: nothing is written for the day before the window, so the first load’s `fresh` has nothing to be told against.',
        'web_orders is NDJSON (`format: "ndjson"`), which @smaltdb/io reads but smaltfl’s Binding (csv or parquet) doesn’t name yet.',
        'Paths are relative to the feeds folder and every file’s sha256 and size are given here; a build adds them to MANIFEST.json.',
        'A weekly or business-day source has no file on its other days: a day’s load simply lacks it (smaltfl reads several daily sources by day).',
        '`delimiter`, `decimal` and `bom` on a CSV binding are smaltset’s, for a reader; smaltfl ignores them.',
        'A day’s first run is taken to read what arrived by 10:00 UTC the next day; a later delivery is numbered from 1 within its day across sources, in the order it arrived, as smaltfl numbers them.',
      ],
    },
  };
  out.file('feeds/loads.json', `${JSON.stringify(loads, null, 1)}\n`);

  // story.json: the later deliveries, as smaltfl's recorded story lists them.
  const story = {
    format: 'smaltfl-story/1',
    flow: 'smalt-coffee-feeds',
    deliveries: files.filter((f) => !facts.get(f)!.onTime).sort((a, b) => a.arrived - b.arrived || (a.source < b.source ? -1 : 1)).map((f) => ({ day: iso(f.day), file: f.source, at: isoUtc(f.arrived), why: f.why ?? '' })),
    decisions: [],
  };
  out.file('feeds/story.json', `${JSON.stringify(story, null, 1)}\n`);

  // answer_key.json: the sources, the incidents, the traps and every source's day against the core.
  const key = {
    format: 'smaltset-feeds/1',
    tier: world.tier.name,
    seed: world.seed,
    window: { from: iso(basis.from), to: iso(basis.to) },
    firstRun: 'A day’s first run reads what arrived by 10:00 UTC the next day; anything later is a later delivery.',
    sources: SOURCES.filter((s) => basis.drafts.has(s.id)).map((s) => ({
      id: s.id, about: s.about, grain: s.grain, format: s.format, cadence: s.cadence, dayIs: s.dayIs, times: s.times, relates: s.relates,
      columns: s.id === 'fx_rates' ? ['Date', ...basis.fxCurrencies] : s.columns,
      ...(s.format === 'csv' ? { dialect: { delimiter: s.dialect.delimiter, decimal: s.dialect.decimal, lineEnd: s.dialect.eol === '\r\n' ? 'CRLF' : 'LF', bom: s.dialect.bom } } : {}),
      exports: `${s.exportAt.days === 0 ? 'the day' : `${s.exportAt.days} day after`} at ${String(Math.floor(s.exportAt.minute / 60)).padStart(2, '0')}:${String(s.exportAt.minute % 60).padStart(2, '0')} UTC, up to ${s.exportAt.jitter} minutes later`,
    })),
    tenderWords: EU_TENDER,
    poundAccount: basis.poundAccount,
    incidents: incidents.map((i) => ({ ...i, refs: i.refs })),
    traps: traps.map((t, k) => ({ no: k + 1, ...t, refs: t.refs.slice(0, 200) })),
    expected: expectedJson,
    totals: { files: files.length, bytes: files.reduce((s, f) => s + facts.get(f)!.bytes, 0), incidents: incidents.filter((i) => !i.skipped).length, skipped: incidents.filter((i) => i.skipped).length, traps: traps.length },
  };
  out.file('feeds/answer_key.json', `${JSON.stringify(key, null, 1)}\n`);
}

export type { SourceId };
