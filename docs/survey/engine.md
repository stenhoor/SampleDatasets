# Survey: the engine and its plugins (smaltdb, smaltdb-io, smaltdb-external, smaltdb-parquet, smaltdb-node, smaltdb-sucrase)

For: the unified, generated test dataset for the smalt family (working idea: a fictional manufacturer-retailer, tiers XS to XL).

- **Date:** 2026-11-29. Read-only survey of shallow clones of each repository's `main`; nothing was built, run or changed.
- **Clones read** (HEAD as cloned): smaltdb `1a995ea` (2026-11-25), smaltdb-io `1110d65`, smaltdb-external `40c0bd9`,
  smaltdb-parquet `025ae9e`, smaltdb-node `6190d14` (all 2026-11-24), smaltdb-sucrase `1813864` (2026-11-08).
- **Paths** are relative to a folder of shallow clones of `github.com/stenhoor/<repository>` (each path starts with the repository's name), e.g. `smaltdb/docs/adr/0019-dates-and-times.md`.
- **Conventions.** Every statement of fact cites the file it comes from. Anything inferred is marked **Assumption**.
  Recommendations (what the dataset should contain) are marked **Proposal**; they are not facts about the code.
  Numbers marked "computed" are arithmetic on figures the cited files state.

---

## 0. The decision-relevant findings in one page

1. **Size scale the engine is built for:** databases up to about 1 GB, about 10 million rows
   (`smaltdb/docs/adr/0001-initial-design-decisions.md` decision 1; `smaltdb/docs/OPEN_QUESTIONS.md` Q-1). The
   performance targets name 10M rows × 5 numeric columns, a 1M × 10M hash join, a cold open of a 1 GB file and TPC-H
   SF 0.1/1 (`smaltdb/docs/PERFORMANCE.md` §1–2). **No TPC-H, YCSB or "app-like" suite exists in `smaltdb/bench/`**:
   the benchmarks that exist top out at 100k–1M rows (§1.8). A unified dataset with scale factors would fill a gap
   the engine's own targets already name.
2. **Thresholds a tier plan should straddle** (all from code/ADRs, §1.6): exact statistics up to 4,096 rows then
   sampling; columnar row groups of 8,192 rows; morsel parallelism only for tables of at least 200k rows; default page
   cache 16 MiB (about 300k narrow rows, computed); `work_mem` 256 MiB before sorts and hash aggregates spill; graph
   index limited to 256 MiB (about 5M relationships, computed) and to ids below 2^31.
3. **Time:** the engine keeps **system time only** (opt-in version history, `asOf` a commit or a time;
   `smaltdb/docs/adr/0033-property-graphs-and-history.md` §3). **Valid time has no engine support**: it must be data
   columns, read with the `asof` join (backward / forward / nearest, with tolerance; `smaltdb/src/engine/plan/ops.ts`
   `AsofMatch`). **Commit times cannot be back-dated:** a commit's time is `max(Date.now(), previous)`
   (`smaltdb/src/engine/storage/pager.ts:447-448`). An "as known on" history set in 2019–2024 can be replayed as
   successive commits (with `author` / `message`), but not stamped with those dates; it needs a mapping table or its
   own columns.
4. **No decimal type.** `DECIMAL(10,2)` declared in SQL becomes NUMERIC affinity, holding any value
   (`smaltdb/src/engine/plan/catalog.ts` `storageTypeFor`); Parquet DECIMAL is read as REAL
   (`smaltdb-parquet/src/index.ts` `parquetDeclType`). Money in the dataset should be integer minor units (or REAL)
   for exact cross-engine checks (**Proposal**).
5. **Datetime fast path is years 1685–2255** (µs in a JS number); outside it values are bigints, "exact, slower"
   (`smaltdb/docs/adr/0019-dates-and-times.md` §1). A `9999-12-31` "open end" sentinel in a `datetime` column takes
   the slow path; in a `date` column (days) it doesn't.
6. **Index keys must fit about 2 KB** (2,027 bytes with 8 KiB pages, computed from `smaltdb/src/engine/storage/btree.ts:253-254`
   and `format.ts`): a longer key fails with `SMALT_TOOBIG` (`smaltdb/src/engine/exec/write.ts:329`). Long-text
   columns that get indexed (URLs, descriptions) must stay below it, or be the deliberate edge case.
7. **Messy-feed reality of the readers:** the CSV reader fails the whole read on one ragged row or an unterminated
   quote (no `on_error`, no `escape` option, though ADR 0011 lists them); it infers only INTEGER / REAL / TEXT (no dates,
   no booleans), so `007` becomes the integer 7 (`smaltdb-io/src/formats.ts`, `src/text.ts`,
   `test/formats.test.ts:53-63`). JSON booleans become 1 / 0, nested values JSON text. External data is materialized in
   memory as rows for the statement (`smaltdb/src/engine/external/external.ts` `ExternalData.rows`), and CSV / JSON
   files are decoded whole into one string. These are the behaviours a raw daily-feed tier would exercise.
8. **Generation advice from the engine's own history:** periodic test data (`i % k`) aliased with the planner's
   periodic sampling ("every run landed on the same customer ids"), which is why sampling is jittered
   (`smaltdb/docs/adr/0005-cost-based-optimizer.md` decision 2). smaltdb's benchmark and fixture data are closed-form
   modulo / multiplicative formulas, and its differential tests use small seeded-random tables (40–400 rows) (§1.8);
   none models skew, correlation or realistic distributions. The planner has no histograms or most-common values
   (ADR 0005, "Not done in M3"), so skewed data would likely expose estimate errors (**Assumption**; ADR 0005 already
   shows 5–10× misestimates from fixed range selectivities).
9. **Oracles in use:** SQLite WASM (differential tests and browser benchmarks), native SQLite (`node:sqlite`, Node
   benchmarks), PGlite and DuckDB-WASM (browser benchmarks), sqllogictest (in smaltql), Polars (smaltdf), smaltcy's
   in-memory engine (graph). A dataset meant to be checked against them needs a projection into types they hold
   (lists / structs / maps as JSON text, dates as text) and expected answers (§1.8, §1.10 item 9).
10. **Outside code:** smaltdb's rules require the owner's yes before any dependency (`smaltdb/CLAUDE.md`, "Ask before
    adding outside code"). The only stand-alone fixture generator in these repos (the rest is generated inline by
    tests and benchmarks) is Python + pyarrow for Parquet fixtures
    (`smaltdb-parquet/scripts/gen-parquet-fixtures.py`), chosen as "an independent writer" so the reader is tested
    against someone else's files. A TypeScript-only generator would need its own Parquet writer or an approved
    dependency, and would lose that independence if it shared code with the reader (**Assumption** on the
    consequence; the "independent writer" wording is the script's own).

---

## 1. smaltdb (the engine)

### 1.1 What it is, and its status

- An embedded database engine for browsers, in TypeScript, no WASM: it runs in a dedicated Web Worker, stores data in
  OPFS (or memory), and runs **plans** (queries and writes as plain data); SQL is a separate package, smaltql
  (`smaltdb/README.md`; `smaltdb/docs/adr/0015-smaltql.md`).
- **Status: 0.9.0, preview**, not yet on npm; "the on-disk format may still change before 1.0" (`smaltdb/README.md`;
  `smaltdb/package.json` version `0.9.0`; `smaltdb/CLAUDE.md`, "Before the first publish" pattern via `packed.json`).
- Milestones M0–M9 done (WAL and crash safety, cost-based planner, dialect breadth, MVs and columnar segments,
  multi-tab and parallel readers, spilling, columnar base tables, morsels, MV matching, external tables M8.1–8.3,
  parallel readers everywhere); property graphs and version history (ADR 0033 steps 0–7) done; M8.5 remote databases
  and M8.4 Excel remain before 1.0 (`smaltdb/docs/ROADMAP.md`).
- Size: about 49.5k lines of TypeScript in `smaltdb/src`, 163 test files in `smaltdb/test`, 32 ADRs in
  `smaltdb/docs/adr` (counted).
- Supported runtimes: Chromium, Firefox, Safari/iOS; minimum Chrome 108, Firefox 111, Safari 17; Node "for tests and
  tools" (`smaltdb/docs/OPEN_QUESTIONS.md` Q-17, Q-21; `smaltdb/README.md`, Non-goals).

### 1.2 Storage and index structures

**Files and pages** (`smaltdb/docs/STORAGE_FORMAT.md` §1–2; `smaltdb/src/engine/storage/format.ts`)
- Per database: `main.db` (fixed-size pages), `main.wal`, a spill file `<db>-spill` (readers `<db>-spill-r<n>`)
  (`STORAGE_FORMAT.md` §1; `smaltdb/docs/adr/0010-analytics-and-mixed-storage.md` §2).
- Page size: default 8 KiB, any power of two 512 B–64 KiB (`STORAGE_FORMAT.md` §2; `smaltdb/docs/reference/api/engine.md`
  option `pageSize`). Each page: 24-byte header, body, 4-byte reserved trailer holding a CRC-32C verified on every
  read. Format version 4.0 (unreleased); page numbers and the page count are u32 (`STORAGE_FORMAT.md` §2 header table).
- Header has a 64-bit commit id and a commit time (ms since epoch, never earlier than the previous commit), and
  required-feature bits (graphs `0x1`, history `0x2`) that older engines must refuse (`STORAGE_FORMAT.md` §2).

**Row tables: clustered B+trees** (`STORAGE_FORMAT.md` §3; `smaltdb/src/engine/storage/btree.ts`, `record.ts`)
- Keyed by a 64-bit rowid, or by the primary key for `WITHOUT ROWID` tables; a single-column INTEGER primary key is
  the rowid (`STORAGE_FORMAT.md` §3; `smaltdb/docs/reference/engine/schema.md`, Tables).
- Record format: null bitmap, fixed 8-byte slots for INTEGER / BOOLEAN / DATE / DATETIME / TIME / DURATION / REAL,
  then an offset table and variable data; LIST / STRUCT / MAP are variable, stored as blobs (`STORAGE_FORMAT.md` §3).
  Fixed 8-byte integers make tables about 2× SQLite's size (`smaltdb/docs/adr/0007-compact-cells-and-free-blocks.md`,
  Consequences: 1,307 pages vs SQLite's 628 for 200k rows).
- Values larger than `(usable − 24)/4 − 2` bytes (2,039 bytes at 8 KiB pages, computed) go to overflow chains
  (`STORAGE_FORMAT.md` §3; `btree.ts:253`); generated row decoders fall back to the generic reader for overflow cells
  (`smaltdb/docs/adr/0003-m1-executor-and-transactions.md`, Amendment).
- Interior keys are suffix-truncated; leaves have sibling links both ways; appends past the rightmost leaf start a new
  page instead of a 50/50 split (`STORAGE_FORMAT.md` §3; ADR 0003 Amendment). B-tree depth limit 40
  (`btree.ts:155`).

**Secondary indexes** (`STORAGE_FORMAT.md` §4; `smaltdb/src/engine/storage/key-codec.ts`;
`smaltdb/docs/adr/0006-compact-index-keys-and-in-memory-mode.md`)
- B+trees on `(key columns…, rowid)` with a memcmp-comparable encoding. Order: NULL < numbers (int and real mixed) <
  NaN < text (collated UTF-8, `00` escaped) < blob < typed values (`key-codec.ts` header). Numbers: a sign/exponent tag
  then 7-bit mantissa groups; 1–127 take 2 bytes, a double ≤ 9 bytes, an int64 ≤ 10; `-0` is `0`; DESC inverts bytes.
- Composite, unique, partial (`WHERE`) and expression indexes (`schema.md`, Indexes; `smaltdb/src/engine/plan/schema.ts`
  `IndexDef`). An expression index on `map_get(props, 'k')` indexes one map key
  (`smaltdb/docs/adr/0038-map-type.md` §4).
- Covering (index-only) scans are used when every column read is a key column (`smaltdb/src/engine/exec/planner.ts`
  ~line 2140). `STORAGE_FORMAT.md` §4 also mentions `INCLUDE` columns, but `IndexDef` has no such field
  (`src/engine/plan/schema.ts`); fact: no INCLUDE in the definition type.
- **One key per row:** no multi-entry / list-element index (`smaltdb/docs/adr/0033-property-graphs-and-history.md`
  §5.2 item 5).
- **Key size limit:** `maxKeySize = floor((usable − 24)/4) − 2 − 8 − 4` (`btree.ts:253-254`, `MAX_LEAF_HDR = 8`), i.e.
  **2,027 bytes at 8 KiB pages** (computed; about 16 KB at 64 KiB pages). A longer index key fails with
  `SMALT_TOOBIG` "index key too large" (`smaltdb/src/engine/exec/write.ts:329`). ADR 0004 records this as a known
  limitation versus SQLite, which spills large keys to overflow pages (`smaltdb/docs/adr/0004-wal-and-crash-safety.md`,
  Consequences).

**Columnar storage** (`STORAGE_FORMAT.md` §5; `smaltdb/src/engine/storage/columnar.ts`;
`smaltdb/docs/adr/0008-materialized-views-and-columnar-segments.md`; ADR 0010 §3)
- For `storage = 'columnar'` materialized views and base tables. Segments live in an ordinary B+tree keyed by
  `(u32 row group, u16 column)`; **row groups of 8,192 rows** (`columnar.ts` `ROW_GROUP_ROWS`).
- Chunk encodings chosen per chunk: all-NULL, F64, I32 (only when every value is int32), dictionary text (when
  distinct values ≤ half the rows; u16/u32 codes), plain text, blob, tagged ANY (mixed types, int64 beyond 2^53)
  (`columnar.ts` header; ADR 0008 decision 8).
- **Zone maps** per row group and column: null count, numeric min/max, BINARY text min/max **only when every non-NULL
  text is at most 64 UTF-8 bytes** (`columnar.ts` `Zone`). Scans skip row groups that can't match a comparison with
  a constant or parameter.
- Columnar base tables: a row-format delta store (all INSERTs land there), segments, and a deletion tree; compaction
  appends whole 8,192-row groups once the delta holds that many, and rewrites when deletions exceed a quarter (ADR 0010
  §3). **Not supported on columnar tables:** secondary indexes, UNIQUE other than INTEGER PRIMARY KEY, foreign keys
  to or from them, ALTER other than RENAME, TEMP columnar tables, ANALYZE statistics (ADR 0010 §3).
- Measured (Node, 1M rows × 5 columns): aggregates 84.6 → 13.7 ms, filtered aggregate 72.3 → 2.2 ms, but point
  lookup 0.02 → 1.24 ms and 1M-row INSERT 2.9 → 4.2 s (ADR 0010, Consequences).

**Caches, memory and modes**
- Page cache: default 16 MiB (`smaltdb/src/engine/storage/pager.ts:183`; `engine.md` `cacheSizeBytes`), CLOCK
  replacement, no-steal; scan-resistant CLOCK-Pro "later" (`STORAGE_FORMAT.md` §7).
- Read-ahead: a cache miss reads the aligned 64 KiB extent, because each OPFS read call cost about 200 µs in the
  project's measurements (ADR 0004 decision 6; `smaltdb/docs/research/benchmark-methodology.md`, OPFS per-call cost;
  `smaltdb/bench/browser/opfs-probe.ts`).
- In-memory databases (`Database.openMemory()`, `open(':memory:')`): no file, WAL or checksums (ADR 0006 decision 5).
  A second in-memory page store inside an OPFS database holds `CREATE TEMP TABLE` and
  `CREATE MATERIALIZED VIEW … WITH (location = 'memory')` (ADR 0010 §1).
- Decoded columnar chunks cached per MV, 64 MiB budget (ADR 0008 decision 10).
- Shared block cache for proxy readers: 32 MiB (twice the page cache) (`smaltdb/docs/adr/0021-parallel-readers-everywhere.md`).

**Spilling** (ADR 0010 §2; `smaltdb/src/engine/exec/spill.ts`)
- `work_mem` default **256 MiB** (`spill.ts:20`); sorts become external merge sorts, hash aggregates grace hash (16
  partitions, up to 6 levels). **Not spilling yet: window partitions, hash joins and DISTINCT** (ADR 0010,
  Consequences). Measured: `ORDER BY` over 1M rows 1,500 ms in memory, 1,443 ms spilled at a 16 MiB limit; a GROUP BY
  with 300k groups spilled at 8 MiB (ADR 0010).

**Graph structures** (ADR 0033 §2; `smaltdb/docs/adr/0040-graph-index-and-relationships.md`;
`smaltdb/docs/adr/0041-properties-in-the-graph-index.md`; `smaltdb/docs/reference/engine/schema.md`, The graph index)
- A property graph is a catalog record over tables: a node table per label with an integer node id unique across the
  graph and a catch-all `props map<text, any>`; an edge table per relationship type with `start`, `end`, declared
  columns, catch-all, and B+tree indexes on `(start, end)` and `(end, start)`; a label index table `<graph>_labels`
  for multi-label nodes; optional per-label copies; tables made on first use (ADR 0033 §2, decisions 4–6, 11, 18).
- **Graph index** (in memory, derived, never written to the file): per node and direction, entries of three 32-bit
  integers (type, other node, rowid), sorted; chunks of at most 1,024 entries per node; also label sets and remembered
  property maps. Built on first use: 13.9 ms for 60,025 relationships, 191.5 ms for 599,834; 39–55 bytes per
  relationship (ADR 0040 §1 and "Built since").
- **Limits:** node ids and rowids 0 to 2^31 − 1, and `graphIndexMem` 256 MiB by default; a graph outside either runs on
  the B+trees with the same results (ADR 0040 §1; `smaltdb/src/engine/database.ts:143`). 256 MiB / 55 bytes ≈ 4.9M
  relationships before property maps (computed).
- Plan operations: `relationships`, `paths` (modes walk / trail / acyclic / simple; selectors any / any shortest /
  all shortest / shortest k; optional `target`), `iterate` with `key` and `maxDepth`, and the graph writes
  `graphCreate` / `graphSet` / `graphDelete` / `graphMerge` (`smaltdb/src/engine/plan/ops.ts`; ADR 0033 §1). `paths`
  measures length in hops; a weighted shortest path (Dijkstra) is an `iterate` with an `order` on the cost and a `key`
  where the lowest wins (G2; `smaltdb/docs/research/graph-on-plans.md` §2–3). **G3
  `loop` (set-at-a-time fixpoint for PageRank, components) is not built** (no `loop` op in `ops.ts`; ADR 0033 §6
  "when graph algorithms are wanted").

**Spatial, full-text, vector indexes: none.** ADR 0028 (pluggable storage engines) was deferred on 2026-11-14; its
outcome says "future growth is new index kinds, not table layouts: vector (nearest neighbours), full text, spatial and
graph adjacency" (`smaltdb/docs/adr/0028-pluggable-storage-engines.md`, Outcome). No such index exists in `src/`.

### 1.3 Transactions, versioning, time travel

- **WAL**: physical page frames, commit = one write + one flush; salts and chained CRC-32C; checkpoint at 4 MiB, on close
  or by pragma (ADR 0004; `engine.md` `walAutoCheckpointBytes`). Crash-injection tests check prefix, torn-write and
  lost-unflushed models (`smaltdb/test/crash.test.ts`, `test/crash-vfs.ts`; ADR 0004 Verification: >3,500 crash states).
- **Isolation:** snapshot isolation, single writer; **no MVCC** (no row versions; sessions run one at a time; reader
  workers refresh snapshots from the WAL) (`smaltdb/docs/adr/0002-second-round-decisions.md` decision 1; ADR 0033 §5.2
  item 6; `smaltdb/docs/adr/0009-concurrency.md`).
- Savepoints and a per-statement journal (ADR 0003 decision 3; ADR 0004 decision 5). Durability `synchronous=full` by
  default (ADR 0001 decision 10).
- **Multi-tab**: Web Locks leader election, BroadcastChannel to the owner (copies, no transfers); transactions of
  different tabs are serialized (ADR 0009 decisions 2, 6).
- **Parallel readers**: up to three reader workers on Chromium with `readwrite-unsafe` handles (ADR 0009 decision 7);
  proxy readers through a shared block cache on Firefox/Safari when cross-origin isolated (ADR 0021). Routing sends a
  read to a reader only when other requests wait (ADR 0009 decision 7).
- **Morsels**: partial aggregates over rowid ranges on readers, for a single-table SELECT with exactly mergeable
  aggregates (count, sum, total, min, max, avg), no joins/subqueries/windows/DISTINCT, **at least 200k rows**
  (ADR 0010 §4). Measured: a 600k-row GROUP BY 37 ms on 3 readers vs 184 ms on the owner (ADR 0010).
- **Version history** (system time): opt-in per table (`history: 'versions'` default, or `'log'`), row tables in `main`
  only; columnar tables, MVs and external tables out of scope (ADR 0033 §3, §5.2 item 7; `schema.md`, History).
  - Versions are database commit ids; `asOf` a commit or a time on a `scan` (and on `relationships`); every commit that
    writes such a table is recorded in `smalt_commits` with its time; optional `author` and `message` per commit
    (ADR 0033 §3 "As built"; `smaltdb/src/engine/exec/history.ts`; `schema.md`, History).
  - `forget` drops versions before a commit; reading earlier is `SMALT_RANGE` (`schema.md`, History).
  - Reserved column names in such tables: `$rowid`, `$from`, `$to`, `$commit`, `$op` (`history.ts`
    `HISTORY_COLUMN_NAMES`).
  - Costs measured (100k rows, 20 update commits): `versions` 1.4× inserts, 2.3× updates/deletes, file 23.4 MiB vs
    4.4 MiB; far-past read 15 ms vs `log`'s 186 ms (ADR 0033 §3 step 7;
    `smaltdb/bench/results/2026-11-17-node-history-810484b.json`). The browser run "is still to do"
    (`smaltdb/docs/ROADMAP.md`, Graphs and history).
  - **Commit time = `Math.max(Date.now(), commitTime)`** when the transaction first asks (`smaltdb/src/engine/storage/pager.ts:447-448`):
    history can't carry fictional past dates.
- **Valid time:** no engine feature (no "valid time", "application time" or "PERIOD FOR" anywhere in `smaltdb/docs` or
  `src`; searched). The tools for it are data columns plus the `asof` join (`ops.ts` `AsofMatch`: backward, forward,
  nearest, optional tolerance) and window functions.
- SQL syntax for reading the past (`FOR SYSTEM_TIME AS OF` or similar) is smaltql's step 6a, pending (ADR 0033 §6).

### 1.4 Constraints, defaults, views, external tables

- **Tables are STRICT** (no `LOOSE` tables yet): a value must fit the column's storage type; numeric-looking text is
  converted for INTEGER / REAL / NUMERIC; anything else fails with `SMALT_CONSTRAINT_DATATYPE`
  (`smaltdb/README.md`, Key decisions; `smaltdb/src/engine/catalog/schema.ts` ~lines 280–330).
- PRIMARY KEY (incl. `AUTOINCREMENT`), UNIQUE, NOT NULL (with conflict action), CHECK, DEFAULT (expression or
  constant), FOREIGN KEY with `SET NULL`, `SET DEFAULT`, `CASCADE`, `RESTRICT`, `NO ACTION`, deferrable
  (`smaltdb/src/engine/plan/schema.ts` `KeyDef`, `ForeignKeyDef`, `CheckDef`, `DefaultDef`). FK enforcement is in v1
  (`OPEN_QUESTIONS.md` Q-8). Conflict resolution `OR REPLACE` / `OR IGNORE` / upsert (`ops.ts` `ConflictAction`;
  `smaltdb/docs/ROADMAP.md` M4).
- **Not there:** triggers (only a `drop` object name; no create op; `plan/schema.ts` `DropObject`, deferred per
  ADR 0001 decision 8), sequences, generated columns (no field in `ColumnDef`), `track_changes`, `uuid7()` / `ulid()`
  (planned "Sync groundwork", `ROADMAP.md`; no code found).
- **Views**: plain and TEMP views; since ADR 0027 every new view stores an **interface** (typed column list) that
  later DDL from any language is checked against (`smaltdb/docs/adr/0027-view-interfaces.md`).
- **Materialized views**: full refresh and `REFRESH … CONCURRENTLY` (copy-on-write), `WITH NO DATA`, row or columnar
  storage, `location = 'memory'`, freshness tracking, opt-in MV matching (`PRAGMA matview_rewrite = 1`) for roll-ups
  (ADR 0008; ADR 0010 §5). Incremental / on-commit refresh deferred (`OPEN_QUESTIONS.md` Q-7).
- **External tables** (framework in core, sources and formats in plugins): `CREATE CONNECTION`, `CREATE EXTERNAL TABLE`,
  `read_csv` / `read_json` / `read_parquet`; read-only, cannot be indexed; an async fetch phase then synchronous
  execution (`queryAsync` in process; the sync API throws `SMALT_ASYNC_REQUIRED`); caching as MVs with freshness
  (`REFRESH … IF CHANGED`, `refresh_every`, `refresh_on_reconnect`) (`smaltdb/docs/adr/0011-external-tables.md`;
  `smaltdb/src/engine/external/external.ts`). Loaded rows are held in memory for the statement
  (`external.ts` `ExternalData.rows`). Formats may give temporal, list and struct columns, **not maps**
  (`external.ts` `isFormatType`).
- Catalog: `information_schema` (incl. `materialized_views`, `external_tables`), `sqlite_schema`, PRAGMAs
  (`smaltdb/src/engine/catalog/information-schema.ts`; ADR 0008 decision 6; ADR 0011 §1).

### 1.5 The type system, type by type

Storage types: `INTEGER`, `BOOLEAN`, `DATE`, `TIME`, `DATETIME`, `DURATION`, `LIST`, `STRUCT`, `MAP`, `REAL`, `TEXT`,
`BLOB`, `ANY`, `NUMERIC` (`smaltdb/src/engine/plan/schema.ts:31`). Plan (static) types: `int`, `bool`, `real`, `num`,
`text`, `blob`, `null`, `any`, the temporal types and nested type strings (`smaltdb/src/engine/exec/convert.ts`
`StaticType`).

| Requested type | In smaltdb | Notes and evidence |
|---|---|---|
| Integers | `INTEGER` = int64 | A JS number within ±(2^53−1), a bigint beyond; a JS number outside that range is a REAL (`convert.ts` `isIntValue`; ADR 0003 Amendment). Overflow raises "integer overflow" (`exec/functions.ts` `abs` of −2^63; `smaltdb/docs/research/sqllogictest.md`, remaining failure). Columnar I32 only when all values are int32 (`columnar.ts`). |
| Bigint (beyond int64) | No | Integers beyond 64 bits become REAL "as in SQLite" (JSON reader: `smaltdb-io/src/text.ts` `parseJson`). JSON in plans tags them `{"$bigint": "…"}` (`smaltdb/docs/reference/plan/values.md`). |
| Decimal | **No type** | Declared `DECIMAL` / `NUMERIC` → `NUMERIC` affinity (any value) (`plan/catalog.ts` `storageTypeFor`). Rounding operations `round_half_even`, `round_half_away` exist (`docs/reference/plan/functions/math/`). Parquet DECIMAL → REAL (`smaltdb-parquet/src/index.ts`). |
| Float | `REAL` = float64 | NaN is a value distinct from NULL in a total order: NaN = NaN, sorts after +Infinity, before text; SQL-named operations (`add`, `sum`, `avg`, math functions) still turn NaN results into NULL, IEEE ones (`div_float`, `sum_float`, `avg_float`) keep it (`smaltdb/docs/adr/0018-bool-and-nan.md` §2). ±Infinity supported (`smaltdb/test/infinity.test.ts`); `-0` is `0` in keys (`key-codec.ts`). Integral REALs through untyped expressions are a "known gap" (ADR 0003 decision 2). |
| Bool | `BOOLEAN` storage, `bool` plan type | Values 0/1 at run time; results give `true`/`false`; `BOOLEAN` storage only for plan-defined tables; SQL's declared `BOOLEAN` stays NUMERIC; a bool written to ANY/NUMERIC reads back as int (ADR 0018 §1). |
| Text | `TEXT`, UTF-8 | Collations `binary`, `nocase` (ASCII letters only: `Ä` ≠ `ä`), `rtrim`; no locale collations (`smaltdb/docs/reference/plan/collations.md`; ADR 0002 decision 5). `lower`/`upper` ASCII only; `lower_unicode`/`upper_unicode` full (`docs/reference/plan/functions/text/lower_unicode.md`). `length` counts code points (`exec/functions.ts` `charLength`). A leading U+FEFF inside a value is kept (`test/text-bom.test.ts`; `convert.ts` `ignoreBOM`). Regex functions with flags `i`, `m`, `s` (`functions/text/regex_match.md`). |
| Dates | `DATE` (days since 1970-01-01) | Any date at full speed (ADR 0019 §1). Results as `2026-11-07` text. SQL's declared `DATE` stays NUMERIC; SQL sees temporal values as text (ADR 0019 §6). |
| Times | `TIME` (µs since midnight) | 0 … 86,400,000,000 − 1 (ADR 0019 §1). |
| Timestamps / time zones | `DATETIME` (µs since epoch, naive) | Fast path years 1685–2255; beyond, bigint (ADR 0019 §1). **No zone in the type:** a zone is a value passed to `to_zone`, `from_zone`, `zone_offset` (IANA names, `UTC`, fixed offsets), per row allowed; gaps move forward, overlaps take the earlier instant (or `later` / `reject`); conversion via `Intl`, no tz database bundled; unknown zone → `SMALT_MISMATCH` (ADR 0019 §2; `smaltdb/test/temporal-zones.test.ts`, incl. `Asia/Kathmandu`, `Pacific/Chatham`, `Australia/Lord_Howe`, `America/Sao_Paulo`, `Mars/Olympus`). SQLite's `localtime`/`utc` modifiers use the host's zone (ADR 0019, Context). |
| Intervals | `DURATION` (µs) | ±285 years at full speed. Calendar offsets are text in `offset_by` (`1mo`, `1y3mo`, `-2d`; month-end clamps) (ADR 0019 §4; `functions/temporal/offset_by.md`). No month-based interval value. |
| Lists | `LIST`, `list<T>` | Encoded key components under a static type; nested to any depth; order element by element, shorter first; `[]`, NULL and `[NULL]` distinct; SQL sees JSON text (`smaltdb/docs/adr/0020-lists-and-structs.md`). 40-odd `list_*` functions, `each` expressions, `explode` as a lateral join, `implode` (`smaltdb/docs/adr/0031-processing-lists-and-structs.md`; `docs/reference/plan/functions/list/`). |
| Structs | `STRUCT`, `struct<a T, …>` | Field by field; `struct_of`, `struct_field` (ADR 0020). |
| Maps | `MAP`, `map<text, V>` | Text keys only; entries sorted by key; repeated key: last wins; `{a: null}` keeps the entry; `map_get`, `map_merge`, `map_remove`, … (`smaltdb/docs/adr/0038-map-type.md`). Parquet maps stay `list<struct<key, value>>` for now (ADR 0038 §5). |
| Any / JSON | `ANY`; typed values | `ANY` holds any value; booleans and nested values under `any` keep their type as a `TypedValue` (ADR 0039; `any_type`, `any_bool`, `any_list`, `any_map`). Order NULL < numbers < text < blob < typed values. **No JSON type or JSON functions** (planned post-1.0, `OPEN_QUESTIONS.md` Q-12; none in `docs/reference/plan/functions`). Dates under `any` are plain numbers (ADR 0039, Steps). |
| Blobs | `BLOB` | Bytes; `00` escaped in keys (`key-codec.ts`). |
| UUIDs | **No type or function** | None in `src/engine` (searched). Parquet UUID → TEXT (`smaltdb-parquet/src/index.ts`). `uuid7()` / `ulid()` are planned "Sync groundwork" (`ROADMAP.md`; ADR 0011 §9). |

### 1.6 Known limits and thresholds (numbers a tier plan can aim at)

| Limit / threshold | Value | Source |
|---|---|---|
| Design size | ~1 GB, ~10M rows | ADR 0001 decision 1; `OPEN_QUESTIONS.md` Q-1 |
| Page size | 8 KiB default; 512 B–64 KiB | `STORAGE_FORMAT.md` §2 |
| Index key max | 2,027 B at 8 KiB pages (computed) → `SMALT_TOOBIG` | `btree.ts:253-254`; `exec/write.ts:329` |
| Inline cell max (else overflow) | 2,039 B at 8 KiB pages (computed) | `btree.ts:253`; `STORAGE_FORMAT.md` §3 |
| B-tree depth | 40 | `btree.ts:155` |
| Page cache | 16 MiB default | `pager.ts:183`; `engine.md` |
| Rows that fit the default cache | ~300k narrow 5-column rows (computed: 200k rows ≈ 10–11 MiB) | `benchmark-methodology.md` (22.3 → 11.1 MiB); ADR 0007 (1,307 pages) |
| Read-ahead extent | 64 KiB | ADR 0004 decision 6 |
| WAL auto-checkpoint | 4 MiB | ADR 0004; `engine.md` |
| `work_mem` (spill) | 256 MiB default | `exec/spill.ts:20` |
| Columnar row group | 8,192 rows | `columnar.ts` |
| Text zone maps | only if all texts ≤ 64 UTF-8 bytes | `columnar.ts` `Zone` |
| Dictionary encoding | distinct ≤ half the rows | ADR 0008 decision 8 |
| MV decoded-chunk cache | 64 MiB | ADR 0008 decision 10 |
| Exact statistics | tables ≤ 4,096 rows; larger: 32 runs × 48 rows, jittered | ADR 0005 decision 2 |
| NDV sketch | HyperLogLog, 4,096 registers (~1.6%) | ADR 0005 decision 1 |
| Re-plan on growth | table estimate changes 4× | ADR 0005 decision 6 |
| Join ordering | DP up to 8 sources, greedy above | ADR 0005 decision 5 |
| Morsels | single table ≥ 200k rows | ADR 0010 §4 |
| Readers | up to 3 (Chromium) | ADR 0009 decision 7 |
| Graph index | ids < 2^31; 256 MiB (`graphIndexMem`); ~4.9M relationships at 55 B (computed) | ADR 0040 §1; `database.ts:143` |
| Datetime fast path | years 1685–2255 | ADR 0019 §1 |
| Statement cache | 64 per language | `engine.md` `statementCacheSize` |
| Interrupt check | every 256 page fetches | ADR 0009 decision 4 |
| JS text decode fast path | ASCII ≤ 64 bytes in browsers (24 in Node) | `smaltdb/src/engine/storage/record.ts` `JS_DECODE_MAX` |
| printf / formatted output | ≤ 1,000,000,000 characters | `smaltdb/src/engine/exec/printf.ts:13` |

### 1.7 Roadmap: what a dataset should anticipate

From `smaltdb/docs/ROADMAP.md` unless noted:
- **Before 1.0:** M8.5 remote databases (connector interface, Neon / PlanetScale / libSQL / D1 connectors,
  `smaltdb-gateway` on Kysely, pushdown of filters/projection/limit) and M8.4 Excel (`.xlsx` sheet by name or index, A1
  ranges such as `'Sales!A1:F200'`, tables and defined names, dates; library undecided) (ADR 0011 §2, §5, Phasing).
  1.0 freezes the format.
- **Graphs and history follow-ups:** smaltql's `FOR SYSTEM_TIME AS OF` (step 6a), smaltcy compiling Cypher to smaltdb
  plans (steps 8–9), the history browser benchmark, G3 `loop` for graph algorithms (ADR 0033 §6), sharing the graph
  index with readers and keeping it in pages (ADR 0040, "Later").
- **User-defined functions from plugins** (ADR 0036, accepted 2026-11-15): `addScalarFunction` (per row) then batched
  functions, with `predict()` from smaltml as the first plugin. Not built yet (no `addScalarFunction` in
  `smaltdb/src/engine/plugin.ts`). A dataset with feature / label tables would serve it directly (**Proposal**).
- **Sync groundwork** (own milestone, before the sync plugin): change capture in the same commit (`track_changes`), a
  hybrid logical clock, `uuid7()` / `ulid()` for stable row identity (ADR 0011 §9; ROADMAP "Sync groundwork").
- **Post-1.0:** `smaltdb-sync`, incremental / on-commit MVs, triggers, JSON functions, JS UDFs, live queries,
  encryption at rest, SQLite import, ATTACH, locale collations (ROADMAP "Post-1.0"; `OPEN_QUESTIONS.md`).
- **Optimizer follow-ups:** histograms and most-common values, transitive predicate inference, covering scans
  (partly done), merge join, multi-index OR (ADR 0005 "Not done in M3"; ROADMAP).
- **Spilling follow-ups:** hash joins, window partitions, DISTINCT (ADR 0010, Consequences).
- **Index kinds if ever needed:** vector, full text, spatial, adjacency (ADR 0028, Outcome).
- **Parquet maps as `map<text, V>`** (ADR 0038 step 5, optional).
- **Benchmarks named but not built:** TPC-H SF 0.1/1, a YCSB-like OLTP workload, an app-like mixed workload; a CI
  gate failing >5% regressions (`smaltdb/docs/PERFORMANCE.md` §2). CI today runs typecheck, `npm test` (twice, once
  with `SMALT_PLAN_ROUNDTRIP=1`) and the browser tests, no benchmark step (`smaltdb/.github/workflows/ci.yml`).

### 1.8 Test data today: every dataset, fixture, generator and benchmark workload

All smaltdb data is generated in code at test or benchmark time (no data files checked in), except the docs' sample
JSON plan file. Generators are closed-form formulas (`i % k`, multiplicative hashing such as `(i * 7919) % N`) or a
seeded PRNG (mulberry32, `smaltdb/test/helpers.ts` `rng`; an LCG `s = s*1103515245 + 12345` in the benchmarks).

#### Benchmark workloads (engine comparison)

| Name / file | Tables and columns | Size | Made how | What it tests |
|---|---|---|---|---|
| OLTP table `t` (`smaltdb/bench/browser/adapter.ts`, `bench/shared/workloads.ts`) | `t(k INTEGER PRIMARY KEY, v TEXT)`, `v = ('value-'+k).padEnd(32,'.')` | 100,000 rows (`--rows`); 10,000 lookups; 200 single-row txns | formula; lookup keys from an LCG seeded 42 | bulk insert (1 txn), point lookups warm/cold, full scan, durable small commits, reopen (cold) |
| Analytic table `a` (`adapter.ts` `analyticRow`) | `a(id INTEGER PK, b INT = i%1000, c REAL = ((i*7919)%1000)+0.5, d INT = i%100, e TEXT = 'x' + (i%50))` | 200,000 rows (`--analytic-rows`) | formula | load; `sum(b) WHERE c>500`; `GROUP BY d` (100 groups) with count/avg/max; arithmetic filter + aggregate; each as first run and median of 5 repeats |
| MV section (`workloads.ts`) | `a_proj` = columnar MV of `a` (others: CREATE TABLE AS) | 200,000 | from `a` | projection build, the 3 analytic queries on it, clustered range ×20 (5% each), refresh |
| Index section (`workloads.ts`) | indexes `a(b)`, `a(d,c)`, `a(lower(e))`; table `ix` like `a` with 3 indexes | 200,000 + 100,000 | formula; keys from an LCG seeded 7 | index builds; 10k equality lookups (200 rows each), 1k range (1%), composite, expression lookups; UPDATE of an indexed column (10k rows), DELETE 10k, insert 100k into a 3-index table |
| Join set (`smaltdb/bench/shared/joins.ts`) | `customers(id, region INT, name TEXT)`, `orders(id, customer_id, amount REAL, status INT)`, `products(id, category INT, price REAL)`, `line_items(id, order_id, product_id, qty)`; indexes on `orders(customer_id)`, `line_items(order_id)` | 10k + 200k + 2k + 400k = 612,000 rows | multiplicative hashing (`*7919`, `*104729`) | J1 join+group by; J2 selective filter on small side; J3 bad written order; J4 3-way + group by; J5 point join; J6 left join unmatched; J7 join on non-indexed column |
| OPFS probe (`smaltdb/bench/browser/opfs-probe.ts`) | a 2,000-page file | ~16 MB | zeros | per-call cost of `FileSystemSyncAccessHandle.read` by size and pattern |

**Methodology** (`smaltdb/docs/research/benchmark-methodology.md`; `smaltdb/bench/browser/run.mjs`; `bench/node/run.mjs`;
`bench/shared/workloads.ts`):
- Browser harness (`npm run bench:browser`): every engine in its own dedicated worker, persisted to OPFS (smaltdb sync
  handles; SQLite `opfs-sahpool`; PGlite `opfs-ahp`; DuckDB `opfs://`), 5 repetitions in fresh workers, engine order
  rotated; engines `smaltdb`, `sqlite-off`, `sqlite-wal`, `sqlite-journal`, `pglite`, `duckdb`, plus in-memory
  `smaltdb-mem`, `sqlite-mem`; like-for-like durability declared per adapter.
- Node harness (`npm run bench:native`): same workloads against native SQLite through `node:sqlite` (WAL with
  `synchronous=FULL` and `NORMAL`, memory) and SQLite WASM in memory; smaltdb on a benchmark-only file VFS with fsync
  on flush (`smaltdb/bench/node/node-vfs.ts`, `bench/node/engine.ts`).
- Verdicts: median, min, max; "faster/slower" only when min–max ranges don't overlap; cold vs warm; first run vs repeat
  (JIT); every read workload returns a canonical checksum (numbers to 9 significant digits, bigint as number, rows
  sorted) that must agree across engines, else the run fails; environment recorded (`workloads.ts` `canon`).
- Results saved as JSON: 36 files in `smaltdb/bench/results/` (31 Chromium, 4 Node, 1 sqllogictest run).
- Latest published comparisons: `smaltdb/docs/research/benchmark-2026-11-04.md` (browser OPFS, browser memory, Node
  file, Node memory); history methods `bench/results/2026-11-17-node-history-810484b.json`.

#### Micro-benchmarks (`smaltdb/bench/micro/`, `npm run bench`, `npm run bench:micro -- <name>`)

| File | Data | Size (default) | Oracle | What it measures |
|---|---|---|---|---|
| `storage.ts` | B-tree keys `encodeKey([i])`, 32-byte values, sequential and shuffled (LCG 12345) | 100,000 keys, 8 KiB pages | — | B-tree insert (sequential vs random), point get, has, cursor scan, key codec |
| `indexes.ts` | table `a` | 200,000 | SQLite WASM in Node | the index section, with plans |
| `joins.ts` | join set | 612,000 | SQLite WASM; `--analyze` | the J1–J7 queries, plans; drove M3 |
| `columnar-spike.ts` | `a` + clustered `ts INT` | 200,000; blocks of 4,096 | typed arrays by hand | row store vs ideal columnar, zone-map pruning on a clustered column |
| `history.ts` | `t(id, v TEXT, n INT)` via plans; history none/versions/log | 100,000 rows, 2,000 single inserts, 20 update commits, 3 rounds | — | write cost, current/recent/far-past reads, file size |
| `m7-perf.ts` | columnar `c(id, g, x)`; `t(id, a, b)`; `w`, 20 small tables, an MV | 100k/500k; 300k sort; 5,000 DML | — | columnar single-row inserts, segment UPDATE/DELETE, scans with deletions, sort, DML |
| `map-get.ts` | `t(name TEXT, props map<text, any>)`, 8 keys (text, int, real, bool, list) like a graph node, 1 in 10 with `extra` | 20,000 | — | `map_get` filters and sums by key position |
| `math.ts` | `t(id, x REAL, i INT, k INT)` row and columnar | 1,000,000 | SQLite WASM | math functions per row |
| `nested.ts` | `t(id, v list<int>)`, 10 elements on 6 rows in 7, empty otherwise | 100,000 | — | `explode`, `each`, list functions |
| `prepare.ts` | small tables `t`, `u`, `w`, `w2` | 3,000 statements × 7 rounds | — | planning cost per statement shape |
| `stats.ts` | `t(id, x, y, k)` row and columnar | 1,000,000 (window part 100,000) | SQLite WASM where it has the function | variance, stddev, skewness, kurtosis, covariance, corr, median, percentiles, windowed median |
| `vectorization-review.ts` | table `a` | 1,000,000 | SQLite WASM | row-at-a-time vs vectorized vs columnar loops |
| `window.ts` | `t(id, x, i, k)` | 100,000 | SQLite WASM (result check 1e-6) | ranking, navigation, running, sliding, RANGE frames |
| `result-shape.mjs` | JS arrays only | 1,000,000 | — | objects vs arrays as result rows |

#### Test fixtures (`smaltdb/test/`)

| Fixture | Tables / shape | Size | Made how | Tests |
|---|---|---|---|---|
| Plan-shape corpus DB (`test/plan-shapes.test.ts` `fixture()`) | `customers(id, name, region TEXT 5 values, tier)`, `orders(id, customer_id FK, day INT, status TEXT 4 values, amount)`, `products(sku TEXT PK, category, price)`, `items(id, order_id, sku, qty)`, `tiers`, `empty_t`, columnar `events(id, kind, ts, v)`; views `paid_orders`, `customer_totals`; MVs `region_day` (row) and `events_by_kind` (columnar); ANALYZE | 2,000 / 20,000 / 300 / 50,000 / 4 / 0 / 30,000 | `WITH RECURSIVE` + modulo | golden physical plans (`test/plan-shapes/*.txt`, 9 files) |
| Generated-code corpus (`test/codegen-source.test.ts`) | typed tables | small | SQL | emitted JS (`test/codegen-source/*.txt`, 4 files) |
| Differential vs SQLite (`test/differential.test.ts`) | `t1(a INT PK, b INT, c REAL, d TEXT, e ANY) STRICT` + 2 indexes; `t2(x INT PK, y INT, z TEXT)` + 2 indexes | 60 + 40 rows; texts `'a' 'B' 'b' 'abc' 'Abc' '' '10' ' x' 'zz' '5'`; 8–15% NULLs | mulberry32 seeds | 3,000 random queries and 600 random DML steps by default (`DIFF_QUERIES`, `DIFF_DML`), multiset comparison |
| Differential joins (`test/differential-joins.test.ts`) | `big(400)`, `mid(120)`, `small(15)`, `tiny(5)` with NULLs | 540 rows | seeded | 600 random 2–4-table joins by default (`DIFF_JOINS`), with and without ANALYZE |
| B-tree model tests (`test/btree.test.ts`) | random keys vs a `Map` | 6 seeds × 6,000 ops (`BTREE_SEEDS`) | seeded | order, integrity, reopen, overflow, oversized keys |
| Key codec property tests (`test/key-codec.test.ts`) | fast-check values | 20,000 and 5,000 runs | fast-check | byte order = SQLite value order (int/real near 2^53, NOCASE/RTRIM, DESC), round trips |
| Crash tests (`test/crash.test.ts`, `crash-vfs.ts`) | writes logged per crash point | 2 seeds default (`CRASH_SEEDS`) | seeded | prefix / torn / lost-unflushed recovery |
| Edge-value suites | e.g. `infinity`, `nan-order`, `nan-operations`, `text-bom`, `temporal-zones`, `typed-any`, `map-type`, `nested`, `graph-*`, `history-*` | tiny, inline | literals | behaviour at the edges |
| Browser tests (`test/browser/opfs-worker.ts`, `client-test.ts`) | OPFS store; `items` (2,000 rows); `huge(id, g = i%50, x = i/3.0)` | 50,000 rows; 600,000 rows (~12 MB, `docs/research/m9-parallel-readers.md`) | SQL | OPFS persistence, client API, streams, readers, morsels |
| Docs sample data (`smaltdb/docs/reference/plan/sample.json`, `sample-data.md`) | `fruit(id, name, color, price, qty)` 5 rows; `orders(id, fruit, n, day date)` 6; `baskets(id, owner, items list<text>, counts list<int>)` 4; graph `social`: 4 `Person` nodes with `props` maps, 4 `KNOWS` edges with `since` | 8,482-byte JSON of plan statements | checked in | every example on the plan-language pages |

#### Oracles and reference implementations
- **SQLite WASM** (`@sqlite.org/sqlite-wasm` ^3.54.1) for differential tests and browser/Node benchmarks; **native
  SQLite** via `node:sqlite` for Node benchmarks; **PGlite** (^0.5.14) and **DuckDB-WASM** (^1.33.1-dev57) in the
  browser harness (`smaltdb/package.json` devDependencies; `bench/browser/adapters/`).
- **sqllogictest**: SQLite's corpus, a 25-file subset of 122,334 records, run by smaltql's runner against smaltdb;
  122,333 pass; downloaded from a GitHub mirror and cached (`smaltdb/docs/research/sqllogictest.md`;
  `bench/results/slt-2026-11-01.json`). The full corpus is about 5.9M records.
- **Polars** for smaltdf, and **smaltcy's in-memory engine** for graph work: smaltcy's benchmark graph is 20,000
  `Person` nodes plus `City` nodes (20,008 nodes) with `KNOWS` and `LIVES_IN` (60,025 relationships), its queries 1–3
  hops, variable length, shortest paths, triangles, label scans, group by city (`smaltcy/bench/queries.ts`,
  `bench/run.ts` `BENCH_PEOPLE = 20000`; ADR 0040 Context). (Context only: smaltcy is outside this survey's scope.)

#### What counts as "large" here
- Benchmarks: 100k (OLTP table), 200k (analytic), 612k (join set), 1M (math, stats, vectorization), 300k (sort),
  500k (columnar), 600k (browser morsels) rows (above). Graph: 60k and 600k relationships (ADR 0040).
- Targets: 10M rows × 5 numeric columns, hash join 1M × 10M, cold open of a 1 GB database, 1M rows × 5 columns
  delivered to the client, TPC-H SF1 within 1.5× of DuckDB-WASM (`smaltdb/docs/PERFORMANCE.md` §1).

### 1.9 What the unified dataset must exercise in smaltdb

**Types and edge values** (each tied to code above):
- Integers: 0, ±1, int32 boundaries (columnar I32 vs F64), ±(2^53 − 1) and ±2^53 (number vs bigint), int64 min/max
  (overflow errors), small (1–127, 2-byte keys) and large magnitudes.
- Reals: NaN (total order; SQL ops make NULL; Parquet top-level NaN becomes NULL), ±Infinity, −0.0, subnormals and
  values ≥ 2^64 (the key codec's TINY/HUGE tags), integral reals (2.0) through `coalesce` / `ANY`.
- Money as integer minor units and as REAL; values with half-cent rounding cases for `round_half_even` vs
  `round_half_away` (**Proposal**).
- Text: ASCII ≤ 64 bytes (JS decode path), non-ASCII (TextDecoder path), > 64 bytes (text zone maps off), > 2 KB
  (overflow cells; > 2,027 bytes as an index key → `SMALT_TOOBIG`), embedded U+0000, a leading U+FEFF inside a value,
  trailing spaces (RTRIM), ASCII and non-ASCII case variants (NOCASE is ASCII-only), Greek final sigma, combining
  marks, emoji and ZWJ sequences (code points vs graphemes), right-to-left scripts, numeric-looking text (`'10'`,
  `' x'`, `'007'`).
- Temporal: dates before 1970 and far future; `datetime` beyond 1685–2255 (bigint path); leap days; ISO weeks;
  month-end offsets (Jan 31 + `1mo`); DST gaps and overlaps; zones at 30/45-minute offsets and with changed rules;
  a zone column with one zone per row; invalid zone names; `time` at 23:59:59.999999.
- Nested: `[]`, NULL list, `[NULL]`, nested lists, `list<struct>`, long lists (explode cost), mixed-type elements
  (typed values), structs with NULL fields, maps with NULL values, maps under `map<text, any>` holding bools and lists.
- `ANY` columns with mixed kinds (type order NULL < numbers < text < blob < typed).
- Blobs with `00` and `FF` bytes, empty blobs. UUIDs as text (random v4 and time-ordered v7 / ULID) and as 16-byte
  blobs (**Proposal**).

**Shapes:**
- Tall narrow facts and wide tables (dozens to hundreds of columns: record fixed offsets, columnar `u16` column ids,
  Parquet projection).
- Rowid tables, composite-PK `WITHOUT ROWID` tables, TEXT primary keys.
- Key order variants of the same table: sequential (append splits), shuffled (50/50 splits), time-clustered (zone-map
  pruning), unclustered (no pruning), random UUID vs time-ordered UUID keys.
- Composite, DESC, partial, expression indexes; low-cardinality columns (5 statuses: ADR 0005's misestimate case),
  high-cardinality keys, Zipf-skewed and correlated columns, NULL fractions from 0 to 100%.
- Hierarchies for `iterate`: deep trees (org chart), wide shallow trees (category tree), DAGs with shared children
  (BOM), and a "messy" copy with a cycle.
- Graphs as property graphs: multiple labels per node, several relationship types, relationship properties,
  power-law degree (hubs with > 1,024 relationships cross a chunk), node ids below 2^31.
- Daily snapshots and event streams for `asof` joins (with tolerance) and window functions.

**Workloads:** point lookups (prepared, warm and cold), rowid and index range scans, zone-map ranges, every join kind
(inner, left, right, full, semi, anti, cross, asof; ≥ 9 sources to cross DP → greedy), joins written in a bad order,
joins on non-indexed and text-collated columns, low- and high-cardinality GROUP BY (300k+ groups to spill), DISTINCT
aggregates, statistical aggregates, pivot / unpivot, windows (ROWS / RANGE / GROUPS, EXCLUDE, `ignoreNulls`),
recursion and `paths`, graph hops and triangles, `asOf` reads of history, MV build / refresh / matching, columnar
delta + compaction, bulk loads, single-row durable commits, indexed UPDATE / DELETE, FK cascades, upserts, `sample`
with a seed, external `read_*` with partitions and pruning, multi-tab and morsel queries on ≥ 200k-row tables.

### 1.10 Concrete asks for smaltdb (Proposals)

1. **A TPC-H-like star at scale factors** (the retailer's orders / lines / products / customers / suppliers / regions)
   with a fixed query set and expected checksums, so `PERFORMANCE.md`'s TPC-H SF 0.1/1 target can finally be measured,
   in the existing harness's "canonical checksum" style (`workloads.ts` `canon`).
2. **A YCSB-like OLTP slice** (customers or inventory keyed by id: read / update / insert mixes, Zipf key choice) and
   an **app-like mixed workload** (orders arriving as small durable transactions while dashboards query), the two
   other suites `PERFORMANCE.md` names.
3. **A "type zoo" table** (XS): one row per edge value of each type in §1.5, plus the same values in an `ANY` column, a
   `list<any>` and a `map<text, any>`, with the expected sort order and equality classes as a second table.
4. **History-ready tables:** `products`, `prices` and `customers` declared with `history: 'versions'`, plus a change
   script that replays N "as known on" days as N commits with `author` / `message` and a `load_batches(commit_id,
   known_on)` table, since commit times can't be back-dated (`pager.ts:448`).
5. **Valid-time tables** (`valid_from`, `valid_to` as `date`, with a `9999-12-31` open end, and the same in a
   `datetime` variant) for `asof` joins: price in effect at order time, FX rate at shipment time, the plant that
   could make a product on a day.
6. **Property-graph form** of the supply network, BOM, org chart and referral network: node tables per label with
   `props map<text, any>`, edge tables with `(start, end)` and `(end, start)` indexes, a label table, multi-label
   nodes, ids < 2^31, sizes on both sides of the graph-index limit (60k, 600k, ~5M relationships).
7. **Columnar candidates:** the line-item and inventory-snapshot facts, time-clustered, with no FKs on the columnar
   copies (unsupported, ADR 0010 §3), and row-table twins for comparison.
8. **Realistic distributions:** Zipf product popularity, seasonal demand, correlated region / city / zone, and
   no modulo-periodic columns in the "realistic" tables (ADR 0005's aliasing lesson); keep a modulo "synthetic" set
   alongside for checksums if wanted.
9. **Expected answers** for every tier's query set, computed independently (an oracle run in SQLite / DuckDB on a
   projection of the data), shipped as data.
10. **Keep the existing bench workloads untouched** (their 36 saved result files compare across commits); add the
   dataset suites beside them.

### 1.11 Gaps (in what "database, graph database, relational, B-tree/tree structures" would cover)

- **Columnar storage and zone maps:** pruning depends on how data is clustered; the dataset needs sorted and unsorted
  copies, and texts ≤ 64 bytes vs longer.
- **Durability and concurrency:** WAL, crash recovery, many small commits, long transactions, checkpoints, multi-tab,
  parallel readers. Static tables don't exercise these; an operation log (a stream of writes) does.
- **System-time history** vs **valid time**: the engine has only the first; the dataset must model the second in data.
- **Spilling and memory budgets**, and the operators that don't spill (hash join, window partitions, DISTINCT).
- **The optimizer's blind spots:** skew, correlation, periodicity, stale statistics and growth (re-plan at 4×).
- **Nested and semi-structured data:** lists, structs, maps, property bags, `ANY`.
- **External data:** files on HTTP / S3 / Azure / registered files, Hive partitions, ETags, CORS, compressed hosting.
- **Text semantics:** collations (binary / ASCII nocase / rtrim), Unicode, BOM, NUL, long strings, key-size limits.
- **Numeric semantics:** NaN, ±Infinity, −0, int64 / bigint, no decimal.
- **Temporal semantics:** µs units, fast-path range, per-row time zones, DST.
- **Cross-language equality:** the same plans from smaltql and smaltdf must agree; oracles need SQLite / DuckDB
  projections.
- **Future index kinds:** embeddings (vector), long text (full text), coordinates (spatial) if they are to be ready
  when ADR 0028's "new index kinds" arrive.
- **Sync:** stable row ids and conflicting edits from several "devices".

---

## 2. smaltdb-io (`@smaltdb/io`)

### 2.1 What it is, and its status
- The CSV, TSV and JSON / NDJSON (`jsonl`) formats for external tables, `read_csv()` / `read_json()`, and CSV / JSON
  import and export (`importCSV`, `importJSON`, `exportCSV`, `exportJSON` via `@smaltdb/io/client`); no dependencies;
  version 0.9.0, not on npm yet; ~826 lines of source, 3 test files (`smaltdb-io/README.md`, `package.json`,
  `src/index.ts`; counted). Plugin API v1 (`src/index.ts` `apiVersion: 1`).

### 2.2 Formats and behaviour (from `smaltdb-io/src/formats.ts`, `src/text.ts`, `src/import-export.ts`, `src/options.ts`)
- **Registered formats:** `csv` (extensions `csv`, `txt`), `tsv`, `json` (aliases `ndjson`, `jsonl`); `read_csv` picks
  TSV for `.tsv` locations (`src/index.ts`).
- **CSV options accepted:** `header` (default true), `delimiter`, `quote` (single characters), `null` (a text read as
  NULL), `skip` (leading records), `encoding` (any `TextDecoder` label; invalid bytes become U+FFFD since `fatal:
  false`). Unknown options are refused (`src/index.ts` `CSV_OPTIONS`; `test/formats.test.ts:81-89`).
- **Not implemented:** `escape` and `on_error = 'fail' | 'null' | 'skip'`, which ADR 0011 and the M8 research list
  (`smaltdb/docs/adr/0011-external-tables.md` §2; `smaltdb/docs/research/m8-external-tables.md` lines 100–106).
- **Parsing (RFC 4180, lenient):** a leading BOM is skipped; CRLF, LF and a lone CR end records; doubled quotes escape;
  quoted fields may hold delimiters and newlines; text between a closing quote and the delimiter is kept; blank lines
  are skipped (`text.ts` `csvRecords`).
- **Errors fail the whole read:** a record with a different field count ("CSV line 3: expected 2 fields but found
  1"), an unterminated quote (`formats.ts` `readCsv`; `test/formats.test.ts:81-89`). Reported as `SMALT_EXTERNAL`.
- **Header:** names trimmed; duplicates get `_2`, empty names `columnN`; declared columns match the header by name
  (case-insensitive) when all are present, else by position with equal counts (`formats.ts`).
- **NULLs:** unquoted empty → NULL (import: unless `emptyAsNull: false`); quoted `""` → empty text; `null` option text
  → NULL (`formats.ts`; `options.ts`; `test/import-export.test.ts:19-38`).
- **Type inference over all values:** INTEGER, REAL or TEXT only (no dates, booleans, blobs); `007` → 7, `1e2` → 100.0
  (`text.ts` `inferType`; `test/formats.test.ts:53-63`). Declared column types convert text by affinity
  (`convertText`).
- **JSON:** a top-level array (whole text `JSON.parse`) or NDJSON (line by line); objects or arrays, not mixed; object
  keys matched case-insensitively (first spelling names the column); missing keys → NULL; `true`/`false` → 1/0;
  nested arrays/objects → JSON text; integers beyond 2^53 kept exact as bigints when the text has a 16-digit run,
  beyond int64 → REAL; column types INTEGER / REAL / TEXT, `ANY` when mixed (`formats.ts` `readJson`, `jsonType`;
  `text.ts` `jsonValue`, `parseJson`).
- **Memory:** the format reads the file's bytes (`access: 'bytes'`) and decodes them into one string, then builds all
  records and rows in arrays (`src/index.ts`, `formats.ts`). Imports read the whole source as text first
  (`import-export.ts` `sourceText`).
- **Import:** one transaction (or a savepoint inside the caller's), all constraints apply, rolled back whole on failure,
  `create: true` infers INTEGER / REAL / TEXT (`import-export.ts` `load`; `options.ts`).
- **Export:** CSV (`header`, `delimiter`, `nullString`, `crlf`) and JSON (`array` or `ndjson`); a query as SQL text or
  as a plan statement (`options.ts`; README).

### 2.3 Test data today
- Inline strings and bytes in `smaltdb-io/test/formats.test.ts` and `test/import-export.test.ts`: e.g. a CSV with a
  BOM, CRLF, quoted commas, doubled quotes, an embedded newline and `1e2`; a `;`-delimited file with a comment line and
  `NA` as NULL; duplicate and empty header names; a Latin-1 byte `0xE9`; JSON integers beyond 2^53. Each a few rows.
  No files, no generator, no benchmark.

### 2.4 What the dataset should exercise here, and asks (Proposals)
- Raw feeds in CSV, TSV, JSON array and NDJSON, in UTF-8 with and without BOM, CRLF and LF, and one Latin-1 /
  Windows-1252 feed (the `encoding` option), with quoted commas, quotes and newlines.
- Feeds that **should** fail as the reader is written (a ragged row, an unterminated quote), labelled as expected
  failures, so a later `on_error` option has its test data ready.
- Codes with leading zeros (store codes, SKUs, postal codes) to show the INTEGER inference trap, and a declared-column
  variant that keeps them as text.
- Booleans and dates as text in CSV (not inferred), JSON booleans (1/0), nested JSON values (JSON text), keys
  differing only in case, missing keys, big integers.
- Files whose header order differs from the declared columns, and files with extra or missing columns (schema drift).
- File sizes that test whole-file decoding: 10 MB, 100 MB, ~500 MB CSV (**Assumption:** V8's maximum string length,
  about 2^29–2^30 characters, caps a single decoded file; untested here).

---

## 3. smaltdb-external (`@smaltdb/external`)

### 3.1 What it is, and its status
- External data sources: `http(s)://` URLs (and paths relative to an `http` connection), `s3://` (SigV4, S3-compatible
  stores, virtual-hosted or path style, presigned URLs, session tokens), `az://` (SAS, Shared Key, bearer tokens),
  `file:<name>` (registered `File`, `Blob`, handle, bytes or text), plain Node paths; connection types `http`, `s3`,
  `azure`; methods `registerFile`, `registerCredentials`, `setFetch`; no runtime dependencies; 0.9.0; ~773 lines
  (`smaltdb-external/README.md`, `src/index.ts`, `src/sign.ts`; counted).

### 3.2 Behaviour that matters for data
- **Patterns** `*`, `**`, `?`, `[…]`, `{a,b}` listed on S3, Azure, registered files and local paths (README; listing
  follows continuation tokens, `test/external-objectstores.test.ts:222-241`).
- **Hive partitions:** `key=value` path segments become columns typed by inference (`year=2024` → 2024, `month=01` →
  1), filters on them prune files (including `IN`, casts and expressions it can decide), `hive_partitioning => false`
  turns them off; a LEFT-joined external table is not pruned (`test/external-objectstores.test.ts:216-261`, `:422-445`).
- Files of one table with columns in another order are matched by header names; non-matching files in the folder
  (`notes.txt`, `skip.json`) are skipped by extension (same tests).
- **Remote reads:** the file size comes from a 1-byte range probe (not HEAD), because hosts that compress responses
  report the compressed size; a server that ignores `Range` gets one whole download; no total size (CORS) → whole file
  (`src/index.ts:337-364`).
- **Freshness:** ETag / Last-Modified / file times, `REFRESH … IF CHANGED`, `refresh_every`, `refresh_on_reconnect`
  (`test/external-followups.test.ts:48-183`).
- **Credentials** are bound to an endpoint and never stored in the catalog (`test/external.test.ts:103-153`).

### 3.3 Test data today
- In-process fake S3 and Azure servers on `node:http` (`test/external-objectstores.test.ts` `fakeS3`, `fakeAzure`)
  holding small inline objects: `analytics/sales/year=2023/month=12/a.csv` … `year=2024/month=02/b.csv` (columns in
  another order), a `notes.txt`, `one.json` with a key containing a space; temporary local directories
  `region=eu/2024/a.csv` etc.; one checked-in Parquet file `test/fixtures/parquet/sales-none.parquet` (252,232 bytes,
  identical to smaltdb-parquet's, md5 `3045ba75…`; checked). AWS SigV4 published test vectors.

### 3.4 Asks (Proposals)
- Publish each tier's raw feeds as a **static file tree** with Hive-style partitions (`source=…/year=YYYY/month=MM/
  day=DD/part-N.ext`), servable from GitHub Pages (which compresses responses: smaltdb-parquet issue #32,
  `smaltdb-parquet/test/external-parquet.test.ts:283`), with a manifest of sizes and hashes.
- Include late-arriving partitions (a day added after the first load: `IF CHANGED`, `refresh_every`), restated files
  (same name, new ETag), empty partitions, partitions with mixed formats, and non-data files.
- Partition values that look numeric (`month=01`) and some that don't (`region=eu`), and a key whose value is
  `__HIVE_DEFAULT_PARTITION__`-style placeholder (**Assumption:** how the reader types such a value is untested).

---

## 4. smaltdb-parquet (`@smaltdb/parquet`)

### 4.1 What it is, and its status
- The Parquet format for external tables and `read_parquet()`, decoded by **hyparquet 1.31.4** with
  **hyparquet-compressors 1.1.2** (gzip, zstd, Brotli, LZ4; loaded only for files that use them); Snappy and
  uncompressed built in; 0.9.0; ~287 lines (`smaltdb-parquet/README.md`, `package.json` dependencies,
  `src/index.ts`). Among the live repositories surveyed these are the only third-party runtime dependencies (smaltdb,
  smaltdb-io, smaltdb-external and smaltdb-node have none; the retired smaltdb-sucrase depends on `sucrase` 3.35.1;
  each `package.json`), carried by the plugin under ADR 0012's rule (`smaltdb/docs/adr/0012-plugins.md`, 2026-11-08
  amendment).

### 4.2 How Parquet maps to smaltdb types (`smaltdb-parquet/src/index.ts`)
- INT32 / INT64 / BOOLEAN → INTEGER (top-level booleans as 1/0; integers beyond 2^53 as bigints); FLOAT / DOUBLE → REAL;
  **DECIMAL and FLOAT16 → REAL**; UTF8 / STRING / ENUM / JSON / **UUID → TEXT**; other byte arrays → BLOB
  (`parquetDeclType`, `parquetValue`).
- DATE → `date`; TIMESTAMP (ms, µs, ns) and INT96 → `datetime` in µs, **nanoseconds floored to µs**; a UTC-adjusted
  timestamp's values are taken as stored (`PARQUET_PARSERS`, `parquetTemporalType`; ADR 0019 §5).
- **NaN → NULL** at the top level and inside nested values (`parquetValue`, `leafValue`), unlike the engine's NaN
  (ADR 0018).
- LIST → `list<…>` (three-level or legacy two-level); groups → `struct<…>` only if every field name matches
  `^[A-Za-z_][A-Za-z0-9_]*$`; MAP → `list<struct<key K, value V>>` with keys text, int, real, date or datetime; a
  VARIANT, an unholdable field name or key type, or a repeated field outside a LIST stays **JSON text**; booleans in
  lists are `bool` (`nestedShape`, `elementType`).
- **Reads:** footer first (initial 16 KB from the end), files under 64 KB in one request, then only the projected
  columns of row groups whose statistics survive the filters; zone maps from top-level column statistics only (numeric,
  or text via `min_value`/`max_value`); a missing footer retries once with the whole file (`readParquet`,
  `rowGroupZones`). Rows of surviving row groups are materialized in memory (`rows: SqlValue[][]`).

### 4.3 Test data today (all generated by `smaltdb-parquet/scripts/gen-parquet-fixtures.py`, pyarrow, checked in)

| File | Shape | Size | Purpose |
|---|---|---|---|
| `test/fixtures/parquet/types.parquet` | 3 rows × 14 columns: `i32`, `i64` (2^40, −2^62), `u8` (255), `f32`, `f64`, `b`, `s` (`'héllo'`, `''`), `bin`, `d` (2024-02-29, 1970-01-01), `ts` (ms), `tsu` (µs, UTC), `dec` decimal128(9,2), `lst` list<int64>, `st` struct; NULLs in each | 4,159 B | every common type |
| `sales-{snappy,gzip,zstd,none}.parquet` | 4,000 rows: `id` int64 ascending, `region` (4 values, dictionary), `amount` (`i % 97`), `day` (date, +1 per 50 rows), `note` (41+ chars, a wide column to skip) in row groups of 500 | 61,609 / 41,082 / 31,924 / 252,232 B | codecs, projection, row-group pruning |
| `events/year=YYYY/month=MM/part-0.parquet` | 4 files (2023–2024 × months 01–02), 2 rows each, `n` int32 | 452 B each | Hive partitions |
| `nested.parquet` | 3 rows × 8 columns: `pts` list<struct<x, tag>>, `grid` list<list<int64>>, `attrs` map<string,int32>, `byid` map<int64,string>, `flags` list<bool>, `days` list<date32>, `odd` struct with field `a-b` | 4,045 B | nested types, the JSON-text fallback |

Tests: `test/external-parquet.test.ts` (types, temporal values, codecs, partitions, nested, ranged reads, pruning,
compressed hosts, retry), `test/docs-examples.test.ts` (smaltql's Parquet docs examples), a browser test over HTTP
(`test/browser/`, with `compressing.mjs`, a server that compresses responses).

### 4.4 Asks (Proposals)
- Parquet versions of the facts with **many row groups sorted on a key or date** (pruning) and **unsorted** (none),
  with dictionary and plain text columns, wide tables (projection), and every codec.
- Nested columns as the dataset uses them (`list<struct>` order lines inside an order, `map<string, …>` attributes, a
  struct with a non-identifier field name to keep the JSON fallback tested).
- DECIMAL money columns (read as REAL), nanosecond timestamps (truncation), INT96 (legacy writers), UUID logical
  type, NaN values (→ NULL), unsigned integers, a UTC-adjusted and a naive timestamp.
- Keep the fixtures written by an **independent writer** (pyarrow today); a TypeScript writer in the generator would
  need an owner-approved dependency or own code (`smaltdb/CLAUDE.md`, "Ask before adding outside code";
  `smaltdb/docs/research/m8-external-tables.md` line 112: hyparquet "also has a writer package").
- Sizes for ranged reads: one file of ~100 MB with ~100 row groups (**Proposal**; nothing that large is tested now).

---

## 5. smaltdb-node (`@smaltworks/smaltdb-node`)

- **What:** a `Vfs` over `node:fs` so the in-process engine keeps a database in files in Node: `<path>`, `<path>-wal`,
  `<path>-spill`, and a lock file `<path>.lock` holding the process id; a second open fails with `SMALT_BUSY`; a lock
  left by a killed process is taken over; `flush` is fsync; shared handles (parallel readers) take no lock
  (`smaltdb-node/README.md`; `src/index.ts`). No dependencies; 0.9.0; "Not yet for production" (README).
- **Tests:** `test/vfs.test.ts` (byte-offset reads and writes, short reads, locks), `test/database.test.ts` (rows survive
  close/open; a process killed after commit keeps its rows, `test/helpers/commit-and-die.mjs`). Tiny inline data.
- **For the dataset (Proposal):** the natural loader for L / XL tiers outside the browser (files on disk, fsync per
  commit); the stress tier's "durable bulk load in Node" case. smaltdb's own Node benchmarks use a separate
  benchmark-only file VFS (`smaltdb/bench/node/node-vfs.ts`).

## 6. smaltdb-sucrase

Retired on 2026-11-08 (TypeScript stripping moved to smaltty through `smaltkit/typescript`); kept for reference; no
data needs (`smaltdb-sucrase/README.md`).

---

## 7. Cross-cutting: what the dataset needs, for the engine and its plugins

### 7.1 Size tiers mapped to the engine's thresholds (Proposal)

Bytes per row: a narrow 5-column row takes about 50–60 bytes in a row table (computed from 200k rows ≈ 10.2–11.1 MiB:
ADR 0007, `benchmark-methodology.md`).

| Tier | Largest table | Why this size, for smaltdb | Where it runs |
|---|---|---|---|
| **XS** | ≤ ~4,000 rows; whole set ≤ ~20k rows, < 1 MiB | Below the 4,096-row exact-statistics threshold and one 8,192-row group; loadable in milliseconds as `values` from typed columns (`docs/reference/plan/values.md`, "Values as columns"); comparable to today's unit fixtures (5–60 rows; 540 rows in differential joins) | Unit tests, Node and browser |
| **S** | ~50k–100k | Crosses into sampled statistics and several row groups; fits the 16 MiB page cache; like the plan-shape fixture (50k items) and the 100k OLTP table | Unit / integration tests |
| **M** | ~200k–1M | Crosses the 200k morsel threshold and the default page cache (~300k narrow rows); matches current benchmark sizes (200k, 612k, 1M) | Benchmarks, browser and Node |
| **L** | ~5M–10M (~1 GB) | The design target and the PERFORMANCE.md targets (10M × 5 columns; 1M × 10M join; cold open of 1 GB; TPC-H SF1); high-cardinality GROUP BY and big sorts reach `work_mem` (256 MiB); graph index near its 256 MiB limit (~5M relationships) | Browser (OPFS) feasible but slow to build; Node |
| **XL** | > 10M / > 1 GB | Beyond the design target: quota and memory failures, no-spill operators (hash join build sides, windows, DISTINCT) running out of memory, graphs falling back to B+trees; for stress only | Node first (smaltdb-node); browser to find limits |

**Browser vs Node stress (facts from the cited sources):**
- Browser-only costs: OPFS per-call read cost (~200 µs per call measured in a container; noisy cold reads,
  `benchmark-methodology.md`), worker text decoding (TextDecoder contended across Chromium workers; ADR 0009 "Found on
  the way"), BroadcastChannel copies for other tabs (ADR 0009 decision 6), parallel readers needing cross-origin
  isolation (ADR 0021), storage quotas (`smaltdb/docs/ARCHITECTURE.md` §6).
- Both: memory for external data (rows held in memory), CSV / JSON decoded whole, `work_mem`, no-spill operators.
- Node-only harness facts: native SQLite comparison, file VFS with fsync; parallelism measurements (readers, morsels)
  come from browsers (ADR 0009, 0010, 0021).

### 7.2 Determinism and generation (Proposals, with the facts behind them)
- Seeded PRNG streams per table (the engine's tests use mulberry32: `smaltdb/test/helpers.ts`); the engine itself has
  a platform-independent `random_at(seed, index)` that the `sample` operation uses
  (`smaltdb/src/engine/exec/functions.ts` `randomAt`; `docs/reference/plan/functions/general/random_at.md`), which an
  in-engine generator could use for identical XS data from plans alone (**Proposal**).
- Avoid host-dependent values: SQLite-style `localtime` uses the host's zone (ADR 0019, Context); `random()` gives a
  new value each time and `randomblob()` uses `crypto.getRandomValues` (`smaltdb/src/engine/exec/functions.ts:737-746`;
  `docs/reference/plan/functions/general/random_at.md`, Notes).
- Avoid exactly periodic columns in realistic tables (ADR 0005 decision 2, sampling aliasing).
- Generate in TypeScript with no dependencies (the family rule, `smaltdb/CLAUDE.md`), emitting typed-array columns with
  null bitmaps for fast loading (`values.md`), plus files (CSV / TSV / JSON / NDJSON; Parquet via an independent
  writer, §4.4).

### 7.3 The temporal design the engine can carry (Proposal)
- **Valid time** as data: `valid_from` / `valid_to` columns (`date`, and a `datetime` variant), read with `asof` joins
  and range predicates; overlapping promotions; closed and open-ended rows.
- **As known on** (transaction / system time): replay daily "as known on" states as commits into `history:
  'versions'` tables, each commit with `author` and `message`, plus a `load_batches(commit_id, known_on)` table; read
  with `asOf { commit }`. Do not rely on `asOf { time }` for fictional dates (commit times are wall-clock).
- Both together (bitemporal) means one dimension in data and one in the engine's history.
- Edge dates: 1970-01-01, pre-1970, leap days, years outside 1685–2255 in a `datetime`, the `9999-12-31` sentinel,
  DST transitions in the zones the stores sit in (include a 45-minute zone and a southern-hemisphere DST zone).

### 7.4 Ingestion formats and quirks matrix (facts from §2–§4; Proposals in the right column)

| Format | What the readers do | Raw-feed defects to include |
|---|---|---|
| CSV / TSV | RFC 4180, lenient; BOM skipped; CRLF/LF/CR; whole read fails on ragged rows or unterminated quotes; INTEGER/REAL/TEXT inference; `null`, `skip`, `encoding` | BOM / no BOM, Latin-1 feed, quoted delimiters and newlines, ragged row (expected failure), `NA` / `NULL` / empty as NULL, leading-zero codes, dates and booleans as text, duplicated header names, header order changes, a dropped and an added column, duplicated rows, late files |
| JSON / NDJSON | whole-array `JSON.parse` or line-by-line; booleans 1/0; nested as JSON text; bigints exact; case-insensitive keys | missing keys, extra keys, keys differing in case, nested objects and arrays, big integers, a malformed line (expected failure) |
| Parquet | hyparquet; projection and row-group pruning; DECIMAL→REAL; NaN→NULL; ns→µs; maps→list<struct>; odd field names→JSON text | sorted and unsorted row groups, all codecs, nested columns, decimals, ns timestamps, INT96, UUID, NaN |
| Partitioned trees | Hive `key=value` columns, pruning, globs over S3 / Azure / registered files / local paths, ETag freshness | late partitions, restated files, empty partitions, non-data files, numeric-looking keys |
| Excel (M8.4, not built) | — | an `.xlsx` workbook (plan vs actuals, a named range, a date column) ready for when the reader lands |
| Remote DBs (M8.5, not built) | — | a SQL load script for Postgres / MySQL / SQLite of the same tables, for connector tests later |

### 7.5 Concrete tables and properties that would be ideal for these repos (Proposal)

| Table / view | Engine features it exercises |
|---|---|
| `order_lines` (tall fact; composite key `(order_id, line_no)` as a `WITHOUT ROWID` variant; FKs; partial index on open lines; columnar twin) | bulk load, composite keys, FK cascades, columnar segments and zone maps, hash and index joins, morsels at M+ |
| `orders` (header; `placed_at datetime`, `store_zone text` per row; status with 5–7 values, skewed) | per-row time zones, low-cardinality misestimates, asof to prices / FX |
| `customers` (10^4–10^7; uuid7 and v4 text ids; names in many scripts; `email` with NOCASE index; `props map<text, any>`; `tags list<text>`; lat/lon; signup / churn dates) | Unicode and collations, map and list types, high-cardinality keys, index key sizes, history (`versions`) |
| `products` (SKU text with leading zeros; category path; `specs struct<…>`; long description > 2 KB on a few rows; an `embedding list<real>` of fixed length) | text PKs, overflow cells, `SMALT_TOOBIG` edge case, nested types, future vector / full-text indexes |
| `prices` / `promotions` (valid time) and `fx_rates` (daily) | `asof` joins (backward, nearest, tolerance), window functions |
| `inventory_snapshots` (daily per location × product, time-clustered) | zone-map pruning, columnar compaction, time-series windows, big GROUP BY |
| `shipments` / `shipment_events` (timestamps in local zones across DST) | temporal operations and zones, event-to-snapshot asof |
| `returns` (some orphaned in raw feeds) | anti joins, FK violations in import, data-quality checks |
| `plants`, `warehouses`, `stores` (geo, zones), `can_make(plant, product, from, to)` | valid-time capability, spatial-ready coordinates |
| `suppliers`, `supply_edges` (property graph; hubs; weights such as cost and lead time) | graph index, `paths` (hops), weighted shortest paths through `iterate` with `order` + `key`, power-law degree, multi-label nodes; PageRank / components later (G3) |
| `bom(parent, child, qty)` (DAG; a cyclic copy in "messy") | `iterate` with `key` / `maxDepth`, cycle detection |
| `employees(manager_id)` (deep org chart, reorganizations over time) | recursion, history of the tree |
| `category_tree` | wide shallow recursion, roll-ups |
| `web_events` (high volume; `payload map<text, any>`, `items list<struct<sku, qty>>`) | explode / `each`, maps, NDJSON feeds, morsels |
| `reviews` (free text, ratings, emoji, RTL) | text functions, regex, future full text |
| `calendar` (date dimension: ISO weeks, fiscal periods, holidays per country) | date functions, joins on dates, `trunc_temporal` |
| `type_zoo` + `type_zoo_order` (XS) | every edge value and the expected order / equality classes |
| `load_batches(commit_id, known_on)` + history-enabled `products` / `prices` / `customers` | `asOf` reads, `forget`, history costs |
| `demand_truth`, `plant_capacity`, `lane_costs`, ML feature / label tables | statistical aggregates and, later, `predict()` UDFs (ADR 0036) |
| Op log (`ops` stream of inserts / updates / deletes with timestamps) | durable small commits, WAL growth and checkpoints, MV freshness, sync groundwork later |

### 7.6 Gaps checklist (what a list of "database, graph database, relational, B-tree/tree structures" misses here)

1. Columnar storage, zone maps and clustering order. 2. Write-ahead logging, crash recovery, small durable commits,
checkpoints. 3. Multi-tab, parallel readers, morsels (≥ 200k-row tables). 4. System-time history and `asOf`; valid
time in data. 5. Materialized views, freshness, MV matching. 6. Spilling, memory budgets, operators that don't spill.
7. Optimizer statistics: skew, correlation, periodicity, growth. 8. Nested types (lists, structs, maps, `ANY`, typed
values). 9. Type edges (NaN, ±Infinity, −0, int64 / bigint, no decimal, µs temporal units and range, time zones,
Unicode, BOM, NUL). 10. Collations (ASCII NOCASE, RTRIM). 11. External tables: HTTP / S3 / Azure / registered files,
partitions, ETags, CORS, compressed hosting. 12. Format readers' exact behaviour (CSV inference, JSON booleans,
Parquet decimals and NaN). 13. Graph-index limits (ids < 2^31, 256 MiB) and property graphs' table layout.
14. Cross-engine oracles and expected answers. 15. Future index kinds (vector, full text, spatial). 16. Sync (stable
ids, conflicting edits). 17. Excel and remote databases (M8.4, M8.5). 18. UDFs / `predict()` (ADR 0036).

---

*Memory:* no notes were available in this session's memory (the store was empty); nothing here comes from memory.
