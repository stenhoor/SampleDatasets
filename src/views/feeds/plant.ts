/**
 * What goes wrong with the feeds: the files as delivered (each version of a day's file, when it was exported and when
 * it arrived), the incidents planted on them, and the traps that come from how a source works (an hour twice on the
 * night the clocks go back, no rates at weekends, a customer who signs up twice). Every one is recorded with the
 * rows it touches, so a pipeline's output can be checked against the clean core.
 */
import { iso, isoUtc, offsetAt, ZONES, type Day } from '../../calendar.ts';
import { fixed, money } from '../../format.ts';
import { uuid7 } from '../../people.ts';
import { keyOf, Rng } from '../../rng.ts';
import { crmPeople, posOf, SOURCE_BY_ID, type Basis, type Draft, type SourceId } from './build.ts';
import { csvText, euStamp, jsonText, latin1, Num, secondsOf, usStamp, utf8, type JsonValue } from './text.ts';
import type { MemorySink } from '../../sink.ts';

/** A file as delivered: one version of a source's file for a day. */
export interface Delivered {
  source: SourceId;
  day: Day;
  /** 1 for the first file of the day, then each one sent again. */
  version: number;
  path: string;
  header: string[];
  rows: (string | null)[][];
  objects: JsonValue[];
  refs: string[];
  /** Instants, seconds. */
  exported: number;
  arrived: number;
  why: string | null;
  /** How it is written: header only, cut short, in Latin-1, or byte for byte another file. */
  headerOnly?: boolean;
  truncateAt?: number;
  latin1?: boolean;
  sameAs?: Delivered;
}

export type IncidentKind =
  | 'late' | 'missing' | 'gap_merged' | 'resent_same' | 'stale' | 'correction' | 'empty' | 'truncated' | 'renamed_column' | 'added_column'
  | 'unit_change' | 'gtin_mangled' | 'negative_qty' | 'currency_mixup' | 'duplicate_surge' | 'till_clock' | 'encoding' | 'partial';

export interface Incident {
  id: string;
  kind: IncidentKind;
  source: SourceId;
  day: string;
  /** The last day it lasts, for one that runs on. */
  until?: string;
  detail: string;
  /** What should catch it in smaltfl. */
  catch: string;
  /** How the clean truth is had back. */
  recover: string;
  rows: number;
  files: string[];
  /** The core keys of the rows it touches (at most 200; `rows` counts them all). */
  refs: string[];
  /** Why it isn't in this draw, where it isn't. */
  skipped?: string;
}

export type TrapKind = 'dst_repeat' | 'dst_skip' | 'fx_gap' | 'crm_duplicate' | 'crm_empty_day' | 'web_duplicate' | 'pounds' | 'cafe_closed';

/** How a source works that a pipeline has to know: not an error, never fixed by a later file. */
export interface Trap {
  kind: TrapKind;
  source: SourceId;
  day: string | null;
  detail: string;
  rows: number;
  refs: string[];
}

export interface Planted {
  files: Delivered[];
  incidents: Incident[];
  traps: Trap[];
}

const DAY = 86400;
const pathOf = (source: SourceId, day: Day, version: number) => `days/${source}_${iso(day)}${version > 1 ? `.v${version}` : ''}.${SOURCE_BY_ID[source].format === 'ndjson' ? 'ndjson' : 'csv'}`;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A deep copy of a JSON value (Num kept). */
function cloneJson(v: JsonValue): JsonValue {
  if (v === null || typeof v !== 'object' || v instanceof Num) return v;
  if (Array.isArray(v)) return v.map(cloneJson);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cloneJson(x)]));
}

/** A file's text as its system wrote it, before any cut or wrong encoding. */
export function textOf(f: Delivered): string {
  if (f.sameAs) return textOf(f.sameAs);
  const def = SOURCE_BY_ID[f.source];
  if (def.format === 'ndjson') return f.objects.map((o) => `${jsonText(o)}\n`).join('');
  if (f.source === 'fx_rates') return [f.header, ...(f.headerOnly ? [] : f.rows)].map((r) => `${r.map((c) => c ?? '').join(', ')},\n`).join('');
  return csvText(f.header, f.headerOnly ? [] : f.rows, def.dialect);
}

/** Whether a file is delivered as bytes that aren't its text in UTF-8 (cut short, or in Latin-1). */
export const asBytes = (f: Delivered): boolean => (f.sameAs ? asBytes(f.sameAs) : f.latin1 === true || f.truncateAt !== undefined);

/** A file's bytes as delivered. */
export function render(f: Delivered): Uint8Array {
  if (f.sameAs) return render(f.sameAs);
  const text = textOf(f);
  const bytes = f.latin1 ? latin1(text) : utf8(text);
  return f.truncateAt === undefined ? bytes : bytes.slice(0, f.truncateAt);
}

/** The data rows a file holds whole (a line cut short isn't one). */
export function rowsIn(f: Delivered, bytes: Uint8Array): number {
  if (f.sameAs) return rowsIn(f.sameAs, bytes);
  if (f.headerOnly) return 0;
  const def = SOURCE_BY_ID[f.source];
  const n = def.format === 'ndjson' ? f.objects.length : f.rows.length;
  if (f.truncateAt === undefined) return n;
  let lines = 0;
  for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) lines++;
  return def.format === 'ndjson' ? lines : Math.max(0, lines - 1);
}

/** ×10 on a decimal string ("3.50" → "35.00", "350" → "3500"), as a mistyped price. */
function times10(s: string, decimalMark: string): string {
  const neg = s.startsWith('-');
  const body = neg ? s.slice(1) : s;
  const at = body.indexOf(decimalMark);
  const places = at < 0 ? 0 : body.length - at - 1;
  const minor = Number(body.replace(decimalMark, '')) * 10;
  const out = money(minor, places);
  return `${neg ? '-' : ''}${decimalMark === ',' ? out.replace('.', ',') : out}`;
}

/** A GTIN as a spreadsheet writes a 13-digit number back: 2.00000E+12. */
function scientific(gtin: string): string {
  const digits = gtin.replace(/^0+/, '');
  if (!/^\d+$/.test(digits) || digits.length < 7) return gtin;
  let n6 = Number(digits.slice(0, 6)) + (Number(digits[6]) >= 5 ? 1 : 0);
  let exp = digits.length - 1;
  if (n6 >= 1000000) {
    n6 = Math.round(n6 / 10);
    exp++;
  }
  const s = String(n6);
  return `${s[0]}.${s.slice(1)}E+${exp}`;
}

export function plant(b: Basis, core: MemorySink): Planted {
  const seed = b.world.seed;
  const plan = Rng.of(seed, 'feeds', 'plan');
  const files: Delivered[] = [];
  const incidents: Incident[] = [];
  const traps: Trap[] = [];
  const draft = (s: SourceId, day: Day): Draft | undefined => b.drafts.get(s)?.get(day);
  const rowCount = (d: Draft | undefined) => (d === undefined ? 0 : SOURCE_BY_ID[d.source].format === 'ndjson' ? d.objects.length : d.rows.length);

  // ---------------------------------------------------------------- the CRM's changes (draws, so built here)
  const crm = new Map<Day, { at: number; row: (string | null)[]; ref: string }[]>();
  const crmDup: Trap[] = [];
  const fromIso = iso(b.from);
  const toIso = iso(b.to);
  const addCrm = (at: number, row: (string | null)[], ref: string) => {
    const day = Math.floor(at / DAY);
    if (day < b.from || day > b.to) return false;
    let list = crm.get(day);
    if (!list) crm.set(day, (list = []));
    list.push({ at, row, ref });
    return true;
  };
  for (const p of crmPeople(core)) {
    const r = Rng.of(seed, 'feeds', 'crm', p.id);
    const yn = (v: boolean) => (v ? 'Y' : 'N');
    const joinedAt = Math.floor(secondsOf(`${p.joined} 00:00:00`) / DAY) * DAY + r.between(7 * 3600, 23 * 3600);
    if (p.joined >= fromIso && p.joined <= toIso) {
      addCrm(joinedAt, [p.uuid, p.loyalty, p.email, p.name, p.phone, p.country, p.postal, yn(p.optIn), isoUtc(joinedAt), isoUtc(joinedAt), 'created'], String(p.id));
      // One in twenty signs up again online, under another record, the email as typed the second time.
      if (r.chance(0.05)) {
        const later = joinedAt + r.between(180, 2 * DAY);
        const crmId = uuid7(later, keyOf(seed, 'feeds', 'crm-dup', p.id));
        const [local, domain] = p.email.split('@') as [string, string];
        const variant = r.int(3);
        const email = variant === 0 ? `${local.split('.').map((x) => (x ? x[0]!.toUpperCase() + x.slice(1) : x)).join('.')}@${domain}` : variant === 1 ? ` ${p.email} ` : `${local}@${domain.toUpperCase()}`;
        if (addCrm(later, [crmId, null, email, p.name, p.phone, p.country, p.postal, yn(p.optIn), isoUtc(later), isoUtc(later), 'created'], `${p.id}:dup`)) {
          crmDup.push({ kind: 'crm_duplicate', source: 'crm_customers', day: iso(Math.floor(later / DAY)), detail: `${crmId} is customer ${p.id} (${p.uuid}) signing up again; the email as sent was ${JSON.stringify(email)}`, rows: 1, refs: [`${p.id}:dup`] });
        }
      }
    } else if (p.joined < fromIso && !p.optIn && r.chance(0.03)) {
      // An opt-out in the window: the core's consent is the one at the window's end.
      const at = (b.from + r.int(b.days.length)) * DAY + r.between(6 * 3600, 22 * 3600);
      addCrm(at, [p.uuid, p.loyalty, p.email, p.name, p.phone, p.country, p.postal, 'N', isoUtc(joinedAt), isoUtc(at), 'updated'], String(p.id));
    }
  }
  for (const day of b.days) {
    const d = draft('crm_customers', day)!;
    const list = (crm.get(day) ?? []).sort((x, y) => x.at - y.at || cmp(x.ref, y.ref));
    for (const e of list) {
      d.rows.push(e.row);
      d.refs.push(e.ref);
      d.locals.push('');
    }
    if (!list.length) traps.push({ kind: 'crm_empty_day', source: 'crm_customers', day: iso(day), detail: 'No changes that day: the file is its header alone, and that is right.', rows: 0, refs: [] });
  }
  traps.push(...crmDup);

  // ---------------------------------------------------------------- every file as it would come
  const sources = [...b.drafts.keys()].sort(cmp);
  const firstOf = new Map<string, Delivered>();
  for (const source of sources) {
    const def = SOURCE_BY_ID[source];
    for (const [day, d] of [...b.drafts.get(source)!.entries()].sort((x, y) => x[0] - y[0])) {
      const t = Rng.of(seed, 'feeds', 'time', source, day);
      const exported = (day + def.exportAt.days) * DAY + def.exportAt.minute * 60 + t.int(def.exportAt.jitter * 60 + 1);
      const f: Delivered = { source, day, version: 1, path: pathOf(source, day, 1), header: d.header, rows: d.rows, objects: d.objects, refs: d.refs, exported, arrived: exported + 60 + t.int(8 * 60), why: null };
      files.push(f);
      firstOf.set(`${source}|${day}`, f);
    }
  }
  const first = (s: SourceId, day: Day) => firstOf.get(`${s}|${day}`);
  /** The first file, its rows and objects copied so they can be changed without changing the clean draft. */
  const own = (f: Delivered): Delivered => {
    f.rows = f.rows.map((r) => [...r]);
    f.objects = f.objects.map(cloneJson);
    f.refs = [...f.refs];
    f.header = [...f.header];
    return f;
  };
  /** A later version of a day's file, from the clean draft. */
  const again = (f: Delivered, exported: number, why: string): Delivered => {
    const d = draft(f.source, f.day)!;
    const v = files.filter((x) => x.source === f.source && x.day === f.day).length + 1;
    const g: Delivered = { source: f.source, day: f.day, version: v, path: pathOf(f.source, f.day, v), header: [...d.header], rows: d.rows.map((r) => [...r]), objects: d.objects.map(cloneJson), refs: [...d.refs], exported, arrived: exported + 120 + Rng.of(seed, 'feeds', 'again', f.source, f.day, v).int(6 * 60), why };
    files.push(g);
    return g;
  };
  const taken = new Set<string>();
  const take = (s: SourceId, day: Day) => taken.add(`${s}|${day}`);
  const removed = new Set<Delivered>();
  /** A day of a source with at least `min` rows, not taken, in [lo, hi] (window fractions), by the plan's draw. */
  const pick = (s: SourceId, min: number, lo = 0, hi = 1, ok: (day: Day) => boolean = () => true): Day | null => {
    const n = b.days.length;
    const cands = b.days.slice(Math.floor(lo * n), Math.max(Math.floor(lo * n) + 1, Math.ceil(hi * n))).filter((day) => !taken.has(`${s}|${day}`) && rowCount(draft(s, day)) >= min && ok(day));
    if (!cands.length) return null;
    const day = cands[plan.int(cands.length)]!;
    take(s, day);
    return day;
  };
  const record = (i: Omit<Incident, 'id' | 'refs'> & { refs?: string[] }) => {
    const refs = i.refs ?? [];
    incidents.push({ id: '', ...i, refs: refs.slice(0, 200) });
  };
  const skip = (kind: IncidentKind, source: SourceId, why: string, detail: string, catchBy: string) => record({ kind, source, day: '', detail, catch: catchBy, recover: '', rows: 0, files: [], skipped: why });
  const colOf = (f: Delivered, name: string) => f.header.indexOf(name);

  // ---------------------------------------------------------------- traps: how the sources work
  for (const day of b.days) {
    const d = draft('pos_hourly', day)!;
    const per = new Map<string, Map<string, number>>();
    d.rows.forEach((r) => {
      let m = per.get(r[0]!);
      if (!m) per.set(r[0]!, (m = new Map()));
      m.set(r[2]!, (m.get(r[2]!) ?? 0) + 1);
    });
    for (const [store, m] of [...per.entries()].sort((x, y) => cmp(x[0], y[0]))) {
      const total = [...m.values()].reduce((s, x) => s + x, 0);
      if (total === 24) continue;
      if (total > 24) {
        const hour = [...m.entries()].find(([, c]) => c > 1)![0];
        traps.push({ kind: 'dst_repeat', source: 'pos_hourly', day: iso(day), detail: `${store}'s clocks went back: hour ${hour} is in the file twice (the first is the earlier hour). Keyed by store, date and hour, the file has a duplicate key that is right.`, rows: 2, refs: d.refs.filter((x, k) => d.rows[k]![0] === store && d.rows[k]![2] === hour) });
      } else {
        const have = new Set(m.keys());
        const gone = Array.from({ length: 24 }, (_, h) => (h < 10 ? `0${h}` : String(h))).filter((h) => !have.has(h));
        traps.push({ kind: 'dst_skip', source: 'pos_hourly', day: iso(day), detail: `${store}'s clocks went forward: hour ${gone.join(', ')} isn't in the file; the day has 23 hours.`, rows: 0, refs: [] });
      }
    }
  }
  const noFx = b.days.filter((day) => !draft('fx_rates', day));
  if (noFx.length) traps.push({ kind: 'fx_gap', source: 'fx_rates', day: null, detail: `No file on ${noFx.length} days (weekends and the publisher's holidays): ${noFx.map(iso).join(', ')}. Carry the last rate forward.`, rows: 0, refs: [] });
  if (b.poundAccount) traps.push({ kind: 'pounds', source: 'wholesale_orders', day: null, detail: `Account ${b.poundAccount} orders coffee by the pound: uom LB, qty in pounds of net coffee to two places; units = qty × 453.59237 ÷ the SKU's net grams, rounded.`, rows: [...b.drafts.get('wholesale_orders')!.values()].reduce((s, d) => s + d.rows.filter((r) => r[6] === 'LB').length, 0), refs: [] });
  for (const c of b.closures) traps.push({ kind: 'cafe_closed', source: posOf(b.cafeCountry.get(c.cafe)!), day: c.closed, detail: `${c.cafe} closed for good after ${c.closed}: its rows stop, and pos_hourly lists it no more.`, rows: 0, refs: [] });

  // ---------------------------------------------------------------- incidents
  // A till's clock left on the old offset after the clocks changed.
  {
    const cands: { store: string; source: SourceId; day: Day; shift: number }[] = [];
    for (const [store, zid] of [...b.cafeZone.entries()].sort((x, y) => cmp(x[0], y[0]))) {
      const zone = ZONES[zid]!;
      if (zone.dst === 'none') continue;
      const c = b.cafeCountry.get(store)!;
      const source: SourceId = ['US', 'CA', 'MX'].includes(c) ? 'pos_americas' : ['JP', 'AU', 'NZ'].includes(c) ? 'pos_apac' : 'pos_europe';
      for (const day of b.days) {
        const before = offsetAt(zone, (day - 1) * DAY + 12 * 3600);
        const after = offsetAt(zone, day * DAY + 12 * 3600);
        if (before === after) continue;
        let n = 0;
        for (let k = 0; k < 7 && day + k <= b.to; k++) n += (draft(source, day + k)?.rows ?? []).filter((r) => r[0] === store).length;
        if (n > 0) cands.push({ store, source, day, shift: before - after });
      }
    }
    const rank = (s: SourceId) => (s === 'pos_americas' ? 0 : s === 'pos_europe' ? 1 : 2);
    cands.sort((x, y) => rank(x.source) - rank(y.source) || x.day - y.day || cmp(x.store, y.store));
    const c = cands.find((x) => [0, 1, 2, 3, 4, 5, 6].every((k) => !taken.has(`${x.source}|${x.day + k}`)));
    if (c) {
      const refs: string[] = [];
      const names: string[] = [];
      for (let k = 0; k < 7 && c.day + k <= b.to; k++) {
        take(c.source, c.day + k);
        const f = first(c.source, c.day + k);
        if (!f) continue;
        const d = draft(c.source, c.day + k)!;
        let touched = false;
        f.rows.forEach((_, i) => {
          if (d.rows[i]?.[0] !== c.store) return;
          if (!touched) {
            own(f);
            touched = true;
          }
          const local = d.locals[i]!;
          const t = secondsOf(local) + c.shift * 60;
          const shifted = `${iso(Math.floor(t / DAY))} ${String(Math.floor((t % DAY) / 3600)).padStart(2, '0')}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
          f.rows[i]![4] = c.source === 'pos_americas' ? usStamp(shifted) : c.source === 'pos_europe' ? euStamp(shifted) : shifted;
          refs.push(f.refs[i]!);
        });
        if (touched) names.push(f.path);
      }
      record({ kind: 'till_clock', source: c.source, day: iso(c.day), until: iso(Math.min(b.to, c.day + 6)), detail: `${c.store}'s tills kept the old offset for a week after the clocks changed: their times are ${Math.abs(c.shift)} minutes ${c.shift > 0 ? 'ahead' : 'behind'} the café’s real local time.`, catch: 'learned hours: the café’s day shifts by an hour against its own history and the other cafés’', recover: `Take ${c.shift > 0 ? '' : 'minus '}${Math.abs(c.shift)} minutes off those rows’ times.`, rows: refs.length, files: names, refs });
    } else skip('till_clock', 'pos_americas', 'no clock change in the window with a café selling in the week after', 'A till left on the old offset.', 'hours');
  }

  // A file in Latin-1 where UTF-8 is expected: a European till's day, else (where no till row that window has a letter
  // outside ASCII) a day of the CRM's, whose names do. A letter Latin-1 lacks (kanji, Ł) is lost as '?'.
  const outside = (c: string | null) => c !== null && /[^\x00-\x7f]/.test(c);
  const encSource = (['pos_europe', 'crm_customers'] as SourceId[]).find((s) => b.days.some((day) => !taken.has(`${s}|${day}`) && (draft(s, day)?.rows ?? []).some((r) => r.some(outside))));
  const enc = encSource ? pick(encSource, 1, 0.05, 1, (day) => (draft(encSource, day)?.rows ?? []).some((r) => r.some(outside))) : null;
  if (encSource && enc !== null) {
    const f = first(encSource, enc)!;
    f.latin1 = true;
    const hit = f.rows.map((r, k) => (r.some(outside) ? k : -1)).filter((k) => k >= 0);
    const lost = f.rows.filter((r) => r.some((c) => c !== null && /[^\x00-\xff]/.test(c))).length;
    record({
      kind: 'encoding', source: encSource, day: iso(enc),
      detail: encSource === 'pos_europe' ? 'A replacement till wrote the day in ISO-8859-1 (Latin-1), not UTF-8: Espèces, Móvil or Gotówka arrive as bytes that aren’t UTF-8.' : `The CRM’s connector wrote the day in ISO-8859-1 (Latin-1), not UTF-8: accented names arrive as bytes that aren’t UTF-8${lost ? `, and ${lost} row${lost > 1 ? 's' : ''} with letters Latin-1 lacks (kanji, Ł) have '?' in their place` : ''}.`,
      catch: 'values: words never seen (replacement characters where the reader decodes UTF-8)',
      recover: encSource === 'pos_europe' ? 'Decode the file as ISO-8859-1.' : `Decode the file as ISO-8859-1; a '?' that stands for a letter Latin-1 lacks is had back only from the core (the refs).`,
      rows: hit.length, files: [f.path], refs: hit.map((k) => f.refs[k]!),
    });
  } else skip('encoding', 'pos_europe', 'no European till row and no CRM row in the window has a letter outside ASCII', 'A file in Latin-1.', 'values');

  // A column renamed by a till firmware update, from a day on.
  const renameFrom = pick('pos_europe', 1, 0.5, 0.75);
  if (renameFrom !== null) {
    let rows = 0;
    const names: string[] = [];
    for (const f of files) if (f.source === 'pos_europe' && f.day >= renameFrom) {
      own(f);
      f.header[colOf(f, 'quantity')] = 'qty';
      rows += f.rows.length;
      names.push(f.path);
    }
    for (let d = renameFrom; d <= b.to; d++) take('pos_europe', d);
    record({ kind: 'renamed_column', source: 'pos_europe', day: iso(renameFrom), until: toIso, detail: 'A till firmware update writes the column quantity as qty from this day on; nothing else changes.', catch: 'schema: quantity is gone and qty is new, of the same type and values (smaltfl reads it as a renamed column and offers Read qty as quantity)', recover: 'Read qty as quantity.', rows, files: names, refs: [] });
  } else skip('renamed_column', 'pos_europe', 'no European till rows in the window', 'A till firmware update renames quantity to qty.', 'schema');
  // A column added, from a day on.
  const addFrom = pick('pos_americas', 1, 0.6, 0.85);
  if (addFrom !== null) {
    let rows = 0;
    const names: string[] = [];
    for (const f of files) if (f.source === 'pos_americas' && f.day >= addFrom) {
      own(f);
      f.header.push('loyalty_points');
      const amount = colOf(f, 'amount');
      const member = colOf(f, 'member');
      for (const r of f.rows) r.push(r[member] ? (r[amount] ?? '0').split('.')[0]! : null);
      rows += f.rows.length;
      names.push(f.path);
    }
    for (let d = addFrom; d <= b.to; d++) take('pos_americas', d);
    record({ kind: 'added_column', source: 'pos_americas', day: iso(addFrom), until: toIso, detail: 'The tills add a column, loyalty_points (whole points of the amount for a member, empty otherwise), at the end of every line from this day on.', catch: 'schema: a new column alone is noted, not held', recover: 'Nothing to recover: the other columns are as before; loyalty_points is not in the core (it is floor(amount) for members).', rows, files: names, refs: [] });
  } else skip('added_column', 'pos_americas', 'no American till rows in the window', 'The tills add a column, loyalty_points.', 'schema');

  // A day missing, never sent.
  const missing = pick('pos_europe', 1, 0.05, 0.5);
  if (missing !== null) {
    const f = first('pos_europe', missing)!;
    files.splice(files.indexOf(f), 1);
    removed.add(f);
    record({ kind: 'missing', source: 'pos_europe', day: iso(missing), detail: 'The European tills sent nothing for this day, and never did.', catch: 'the day has no pos_europe file at all (the load waits on it; amount on the days around is as usual)', recover: 'Not from the feeds: the core has the day’s tickets (the refs).', rows: f.rows.length, files: [], refs: f.refs });
  } else skip('missing', 'pos_europe', 'no European till rows in the first half of the window', 'A day never sent.', 'a missing file');
  // A file a day late.
  const lateEu = pick('pos_europe', 1, 0.05, 0.5);
  if (lateEu !== null) {
    const f = first('pos_europe', lateEu)!;
    f.exported += DAY + Rng.of(seed, 'feeds', 'late', 'eu').int(40 * 60);
    f.arrived = f.exported + 240;
    f.why = 'Arrived a day late: the export failed and ran again the next night.';
    record({ kind: 'late', source: 'pos_europe', day: iso(lateEu), detail: 'The day’s file arrived a day late (exported the night after), as it should have been.', catch: 'the day’s first run has no pos_europe file; it comes as a later delivery', recover: 'Take the later delivery: its rows are the day’s.', rows: f.rows.length, files: [f.path], refs: [] });
  } else skip('late', 'pos_europe', 'no European till rows', 'A file a day late.', 'a later delivery');
  // A file corrected: test tickets and a mistyped price in the first, taken out of the second.
  const corr = pick('pos_americas', 2, 0.05, 0.6);
  if (corr !== null) {
    const f = own(first('pos_americas', corr)!);
    const store = f.rows[0]![0]!;
    const local = draft('pos_americas', corr)!.locals[0]!;
    const cur = f.rows[0]![12]!;
    const typo = Rng.of(seed, 'feeds', 'typo', corr).int(f.rows.length);
    const r = f.rows[typo]!;
    r[8] = times10(r[8]!, '.');
    r[10] = times10(r[10]!, '.');
    const refs = [f.refs[typo]!];
    for (let k = 1; k <= 2; k++) {
      f.rows.push([store, `${store.slice(1)}-9`, `TEST-${store}-${iso(corr).replaceAll('-', '')}-${k}`, '1', usStamp(local), 'TEST-0001', 'Till test, do not count', '1', '0.01', '0.00', '0.01', '0.00', cur, 'cash', null]);
      f.refs.push('');
    }
    const g = again(f, (corr + 2) * DAY + 14 * 3600, 'Corrected: the till test tickets taken out and a mistyped price put right.');
    record({ kind: 'correction', source: 'pos_americas', day: iso(corr), detail: `The first file has two till test tickets (TEST-…) and one line whose unit price and amount were typed ten times over; the second, sent two days later, is right.`, catch: 'values and amount on the first (a new sku, a price far out of its band); the second is a later delivery to compare', recover: 'Take the second delivery.', rows: 3, files: [f.path, g.path], refs });
  } else skip('correction', 'pos_americas', 'no American till day with two lines', 'A corrected file.', 'a later delivery');
  // The same file sent twice.
  const twice = pick('pos_americas', 1, 0.05, 0.6);
  if (twice !== null) {
    const f = first('pos_americas', twice)!;
    const g: Delivered = { ...f, version: 2, path: pathOf('pos_americas', twice, 2), arrived: (twice + 1) * DAY + 13 * 3600 + Rng.of(seed, 'feeds', 'twice').int(1800), why: 'The same file again: the transfer scheduler ran twice.', sameAs: f };
    files.push(g);
    record({ kind: 'resent_same', source: 'pos_americas', day: iso(twice), detail: 'The day’s file arrived twice, the same bytes, the second hours after the first.', catch: 'the later delivery has the same sha256 as the first: a version that changes nothing', recover: 'Either: they are the same.', rows: f.rows.length, files: [f.path, g.path], refs: [] });
  } else skip('resent_same', 'pos_americas', 'no American till rows', 'A file sent twice.', 'a later delivery');
  // Quantities written negative.
  const neg = pick('pos_americas', 1, 0.05, 0.6);
  if (neg !== null) {
    const f = own(first('pos_americas', neg)!);
    const r = Rng.of(seed, 'feeds', 'neg', neg);
    const ks = r.sample(f.rows.map((_, k) => k), 1 + r.int(3)).sort((x, y) => x - y);
    for (const k of ks) f.rows[k]![7] = `-${f.rows[k]![7]}`;
    record({ kind: 'negative_qty', source: 'pos_americas', day: iso(neg), detail: `A till wrote ${ks.length} sale line${ks.length > 1 ? 's' : ''} with a negative quantity; the amounts are the sales’ (positive). They are not returns.`, catch: 'a written range rule (qty ≥ 1), or qty × unit_price − discount ≠ amount', recover: 'Take the quantity’s absolute value.', rows: ks.length, files: [f.path], refs: ks.map((k) => f.refs[k]!) });
  } else skip('negative_qty', 'pos_americas', 'no American till rows', 'Negative quantities.', 'range');

  // Yesterday's file again, then the right one.
  const stale = pick('pos_apac', 1, 0.1, 0.6, (day) => day > b.from && rowCount(draft('pos_apac', day - 1)) > 0 && !taken.has(`pos_apac|${day - 1}`));
  if (stale !== null) {
    take('pos_apac', stale - 1);
    const prev = first('pos_apac', stale - 1)!;
    const f = first('pos_apac', stale)!;
    f.sameAs = prev;
    f.exported = prev.exported;
    const g = again(f, (stale + 1) * DAY + 12 * 3600 + 40 * 60, 'The export ran again that night (Tokyo time): the day’s own tickets.');
    record({ kind: 'stale', source: 'pos_apac', day: iso(stale), detail: `The export didn’t run: the day’s file is ${iso(stale - 1)}'s again, byte for byte, exported then. The right file came after the day’s run.`, catch: 'fresh: the same sha256 as the last load’s, exported before the day it covers', recover: 'Take the later delivery.', rows: rowCount(draft('pos_apac', stale)), files: [f.path, g.path], refs: [] });
  } else skip('stale', 'pos_apac', 'no pair of days with APAC till rows', 'Yesterday’s file again.', 'fresh');
  // A header and nothing else, then the rows.
  const empty = pick('pos_apac', 1, 0.1, 0.9);
  if (empty !== null) {
    const f = first('pos_apac', empty)!;
    f.headerOnly = true;
    const g = again(f, (empty + 1) * DAY + 11 * 3600 + 20 * 60, 'The tills uploaded once the network was back.');
    record({ kind: 'empty', source: 'pos_apac', day: iso(empty), detail: 'The day’s first file is its header alone, though the cafés sold; the rows came after the day’s run.', catch: 'amount: no rows on a day that has them (not every empty file is wrong: see crm_empty_day)', recover: 'Take the later delivery.', rows: rowCount(draft('pos_apac', empty)), files: [f.path, g.path], refs: [] });
  } else skip('empty', 'pos_apac', 'no APAC till rows', 'A header-only file.', 'amount');

  // A day's orders in the next day's file.
  const gap = pick('web_orders', 1, 0.05, 0.9, (day) => day < b.to && !taken.has(`web_orders|${day + 1}`));
  if (gap !== null) {
    take('web_orders', gap + 1);
    const f = first('web_orders', gap)!;
    const g = own(first('web_orders', gap + 1)!);
    files.splice(files.indexOf(f), 1);
    removed.add(f);
    g.objects = [...f.objects.map(cloneJson), ...g.objects];
    g.refs = [...f.refs, ...g.refs];
    record({ kind: 'gap_merged', source: 'web_orders', day: iso(gap), detail: `No file for the day; the export resumed from its last mark, so ${iso(gap + 1)}'s file has both days’ orders.`, catch: 'the day has no web_orders file; the next day’s amount is about double', recover: `Split ${iso(gap + 1)}'s file by placed_at’s UTC date.`, rows: f.objects.length, files: [g.path], refs: f.refs });
  } else skip('gap_merged', 'web_orders', 'no online orders', 'A day’s orders in the next file.', 'amount');
  // Web orders are delivered at least once: about one in seventy again, later in the file or in the next day's.
  for (const day of b.days) {
    const f = first('web_orders', day);
    if (!f || removed.has(f)) continue;
    const nextFile = first('web_orders', day + 1);
    const next = nextFile && !removed.has(nextFile) ? nextFile : undefined;
    const r = Rng.of(seed, 'feeds', 'dups', day);
    const extra: { obj: JsonValue; ref: string; into: Delivered }[] = [];
    f.objects.forEach((obj, k) => {
      if (!r.chance(1 / 70)) return;
      const into = next && r.chance(0.4) ? next : f;
      extra.push({ obj, ref: f.refs[k]!, into });
    });
    for (const e of extra) {
      if (e.into.objects === draft('web_orders', e.into.day)!.objects) own(e.into);
      const after = e.into.refs.indexOf(e.ref);
      const at = e.into === f ? after + 1 + r.int(Math.max(1, e.into.objects.length - after)) : r.int(e.into.objects.length + 1);
      e.into.objects.splice(at, 0, cloneJson(e.obj));
      e.into.refs.splice(at, 0, e.ref);
      const placed = ((e.obj as Record<string, JsonValue>).placed_at as string).slice(0, 10);
      traps.push({ kind: 'web_duplicate', source: 'web_orders', day: iso(e.into.day), detail: `Order ${(e.obj as Record<string, JsonValue>).order as string} (placed ${placed}) delivered again${e.into === f ? ' in the same file' : ` in ${iso(e.into.day)}'s file`}: the same object, the same key.`, rows: 1, refs: [e.ref] });
    }
  }

  // A shop's orders labelled in the wrong currency.
  const nonUsd = (day: Day) => (draft('web_orders', day)?.objects ?? []).some((o) => (o as Record<string, JsonValue>).currency !== 'USD');
  const mix = pick('web_orders', 1, 0.05, 0.9, nonUsd);
  if (mix !== null) {
    const f = own(first('web_orders', mix)!);
    const shops = [...new Set(f.objects.map((o) => o as Record<string, JsonValue>).filter((o) => o.currency !== 'USD').map((o) => o.shop as string))].sort(cmp);
    const shop = shops[Rng.of(seed, 'feeds', 'mix', mix).int(shops.length)]!;
    const refs: string[] = [];
    f.objects.forEach((o, k) => {
      const x = o as Record<string, JsonValue>;
      if (x.shop !== shop) return;
      refs.push(`${f.refs[k]!}:${x.currency as string}`);
      x.currency = 'USD';
    });
    record({ kind: 'currency_mixup', source: 'web_orders', day: iso(mix), detail: `The ${shop} shop’s orders say USD after a configuration change; their amounts are still in the shop’s own currency.`, catch: 'pairs: shop × currency never seen together (the combination judge), or a written rule that a shop sells in its currency', recover: `Read the ${shop} shop’s amounts in its own currency (each ref ends with it).`, rows: refs.length, files: [f.path], refs });
  } else skip('currency_mixup', 'web_orders', 'no order from a shop outside the United States', 'A currency mix-up.', 'pairs');
  // A surge of the same orders delivered again.
  const surge = pick('web_orders', 2, 0.05, 0.9);
  if (surge !== null) {
    const f = own(first('web_orders', surge)!);
    const r = Rng.of(seed, 'feeds', 'surge', surge);
    const base = f.objects.length;
    const picks = r.sample(Array.from({ length: base }, (_, k) => k), Math.max(2, Math.round(base * 0.35))).sort((x, y) => x - y);
    const refs: string[] = [];
    for (const k of picks) for (let c = 0; c < 1 + r.int(2); c++) {
      f.objects.push(cloneJson(f.objects[k]!));
      f.refs.push(f.refs[k]!);
      refs.push(f.refs[k]!);
    }
    record({ kind: 'duplicate_surge', source: 'web_orders', day: iso(surge), detail: `A retry storm: ${picks.length} of the day’s ${base} orders delivered again once or twice, at the end of the file (${refs.length} extra objects).`, catch: 'key: the order key repeats far beyond the usual one in seventy', recover: 'Keep one object an order (the copies are identical).', rows: refs.length, files: [f.path], refs });
  } else skip('duplicate_surge', 'web_orders', 'no day with two online orders', 'Duplicate keys.', 'key');
  // A file cut off mid-object, then sent again whole.
  const cut = pick('web_orders', 2, 0.05, 0.9);
  if (cut !== null) {
    const f = first('web_orders', cut)!;
    const text = render({ ...f, truncateAt: undefined });
    const lineStarts: number[] = [0];
    for (let i = 0; i < text.length - 1; i++) if (text[i] === 10) lineStarts.push(i + 1);
    const at = Math.floor(text.length * 0.6);
    const line = lineStarts.filter((s) => s <= at).length - 1;
    const start = lineStarts[line]!;
    const end = line + 1 < lineStarts.length ? lineStarts[line + 1]! - 1 : text.length - 1;
    f.truncateAt = start + Math.max(1, Math.floor((end - start) / 2));
    const g = again(f, (cut + 1) * DAY + 15 * 3600, 'Sent again whole: the transfer was cut off.');
    record({ kind: 'truncated', source: 'web_orders', day: iso(cut), detail: `The transfer was cut off ${f.truncateAt} bytes in, in the middle of an order: the file’s last line isn’t whole JSON and ${f.objects.length - line} of its orders are missing. Sent again whole that afternoon.`, catch: 'schema (a line that isn’t JSON) and amount', recover: 'Take the later delivery.', rows: f.objects.length - line, files: [f.path, g.path], refs: f.refs.slice(line) });
  } else skip('truncated', 'web_orders', 'no day with two online orders', 'A file cut off.', 'schema');

  // A wholesale file two days late.
  const lateB2b = pick('wholesale_orders', 1, 0.05, 0.9, (day) => day + 2 <= b.to);
  if (lateB2b !== null) {
    const f = first('wholesale_orders', lateB2b)!;
    f.exported += 2 * DAY + Rng.of(seed, 'feeds', 'late', 'b2b').int(3600);
    f.arrived = f.exported + 300;
    f.why = 'Arrived two days late: the EDI gateway was down.';
    record({ kind: 'late', source: 'wholesale_orders', day: iso(lateB2b), detail: 'The day’s file arrived two days late, as it should have been.', catch: 'the day’s first run has no wholesale_orders file; it comes as a later delivery', recover: 'Take the later delivery.', rows: f.rows.length, files: [f.path], refs: [] });
  } else skip('late', 'wholesale_orders', 'no wholesale orders in the window', 'A file two days late.', 'a later delivery');

  // The ERP: grams as kilograms from a Monday on, and GTINs a spreadsheet mangled one Monday before.
  const mondays = [...(b.drafts.get('erp_products')?.keys() ?? [])].sort((x, y) => x - y);
  if (mondays.length >= 3) {
    const k = Math.max(2, Math.floor(mondays.length * 0.6));
    const from = mondays[k]!;
    let rows = 0;
    const names: string[] = [];
    for (const f of files) if (f.source === 'erp_products' && f.day >= from) {
      own(f);
      for (const r of f.rows) if (r[6] !== null) {
        r[6] = fixed(Number(r[6]) / 1000, 3);
        rows++;
      }
      names.push(f.path);
    }
    record({ kind: 'unit_change', source: 'erp_products', day: iso(from), until: toIso, detail: 'From this snapshot on the ERP writes net content in kilograms (0.250) under the same column, net_content_g.', catch: 'values: a learned shape or a written band on net_content_g (250 becomes 0.250)', recover: 'Multiply net_content_g by 1,000 from this snapshot on.', rows, files: names, refs: [] });
    const g = mondays[Math.max(0, k - 2)]!;
    const f = own(first('erp_products', g)!);
    for (const r of f.rows) r[1] = scientific(r[1]!);
    record({ kind: 'gtin_mangled', source: 'erp_products', day: iso(g), detail: 'Someone opened the snapshot in a spreadsheet and saved it: every GTIN is written in scientific notation (2.00000E+12), its last digits lost.', catch: 'values or key: gtin no longer 13 digits (a written pattern), every key changed', recover: 'Take gtin from the snapshot before (the last digits can’t be had back from this file).', rows: f.rows.length, files: [f.path], refs: [] });
  } else {
    skip('unit_change', 'erp_products', 'fewer than three snapshots in the window', 'Grams as kilograms.', 'values');
    skip('gtin_mangled', 'erp_products', 'fewer than three snapshots in the window', 'GTINs in scientific notation.', 'values');
  }
  // A warehouse missing from a snapshot.
  const snaps = [...(b.drafts.get('wms_inventory')?.keys() ?? [])].sort((x, y) => x - y).filter((day) => new Set(draft('wms_inventory', day)!.rows.map((r) => r[1])).size >= 2);
  if (snaps.length) {
    const day = snaps[Rng.of(seed, 'feeds', 'partial').int(snaps.length)]!;
    const f = own(first('wms_inventory', day)!);
    const dc = [...new Set(f.rows.map((r) => r[1]!))].sort(cmp).at(-1)!;
    const gone = f.refs.filter((_, k) => f.rows[k]![1] === dc);
    const keep = f.rows.map((r, k) => [r, f.refs[k]!] as const).filter(([r]) => r[1] !== dc);
    f.rows = keep.map(([r]) => r);
    f.refs = keep.map(([, x]) => x);
    record({ kind: 'partial', source: 'wms_inventory', day: iso(day), detail: `${dc}’s warehouse system didn’t report: the snapshot has every other centre and none of ${dc}’s ${gone.length} rows.`, catch: 'scope: a centre the snapshot should cover has no rows (a needs or reconcile rule against the centres)', recover: `Not from the feeds: the core has ${dc}’s counts (the refs).`, rows: gone.length, files: [f.path], refs: gone });
  } else skip('partial', 'wms_inventory', 'no snapshot with two centres in the window', 'A centre missing from a snapshot.', 'scope');

  incidents.forEach((i, k) => (i.id = `I${String(k + 1).padStart(2, '0')}`));
  files.sort((x, y) => cmp(x.source, y.source) || x.day - y.day || x.version - y.version);
  return { files, incidents, traps };
}
