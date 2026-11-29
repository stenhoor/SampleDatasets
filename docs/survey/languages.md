# The languages: what a unified smalt dataset must serve

Survey of **smaltql** (SQL), **smaltdf** (dataframes), **smaltts** (the typed API) and **smaltcy** (Cypher and graphs),
for one generated, deterministic test dataset for the whole smalt family (working idea: a fictional
manufacturer-retailer, in size tiers XS to XL).

- **Date:** 2026-11-29.
- **Sources:** shallow clones of each repository's `main`, read only. Every path below is relative to
  a folder of shallow clones of `github.com/stenhoor/<repository>` (each path starts with the repository's name).

  | Clone | HEAD |
  |---|---|
  | smaltql | `6aa1632` (2026-11-24) |
  | smaltdf | `3ff152c` (2026-11-24) |
  | smaltts | `732a847` (2026-11-24) |
  | smaltcy | `54dedc2` (2026-11-24) |
  | smaltdb (engine, read for the ADRs the languages build on) | `1a995ea` (2026-11-25) |
  | smaltworks (family direction) | `67057e5` (2026-11-24) |

- **Method:** files read and searched only. Nothing in the clones was built, tested or executed. Sizes come from the
  repositories' own docs, tests and benchmark write-ups, or were counted by hand from generator source; counts of the
  second kind say so. GitHub issues and PRs were not read: the roadmap is what the files say.
- **Labels:** everything not marked otherwise is a fact with its source. Inferences and proposals are marked
  **Assumption** or **Proposal**.

---

## 0. The findings that matter most for the decision

1. **A shared sample already exists, in two languages.** smaltql's and smaltdf's playgrounds load the identical
   `customer` (3 rows), `product` (3) and `sale` (6) tables and show the same query and result
   (`smaltql/docs/playground.md`, `smaltdf/docs/playground.md`). The documentation standard asks for "One query, every
   language: the same query in SQL and in smaltdf, and the plan both build", and a Plan tab on every SQL and smaltdf
   playground (`smaltworks/STANDARDS.md`, Documentation rule 8). **Proposal:** make the XS tier a strict superset of that
   sample so the existing pages keep their results.
2. **smaltcy is the only language with a dataset library**, and it is the template to follow:
   `@smaltworks/smaltcy/datasets` (`smaltcy/src/datasets/`) has 12 generators plus an empty graph, all "made up here: no
   outside data", seeded (xorshift), deterministic, any size (tested at 50, 1,000 and 100,000 nodes, each under 3 s),
   each able to come "with its growth as history" (one commit per step, with time, author and message). Docs fences pick
   one by name (```` ```cypher dataset=metro ````), and the worker generates it on demand.
3. **Two kinds of time are wanted; the engine has one.** smaltdb's history is system time only: commits, read with
   SQL's `FOR SYSTEM_TIME AS OF` and Cypher's `AT VERSION` / `AT TIME`. No language has valid time (application-time
   periods). And **smaltdb stamps each commit with `Date.now()`** (never earlier than the commit before;
   `smaltdb/src/engine/storage/pager.ts`, `nextCommit`), so a generated "as known on" history replayed into smaltdb
   keeps its order and commit ids but not its historical timestamps. smaltcy's own in-memory engine does accept
   supplied commit times (GraphJSON format 2, a `clock` option). smaltcy's ADR 0004 records this difference itself
   (`smaltcy/docs/adr/0004-cypher-on-smaltdb.md`, Consequences).
4. **SQL has SQLite's types only.** It has no date, list, struct or map types. Columns of those engine types come from
   smaltdf, smaltts or Parquet, and SQL reads them as text or as JSON text (`smaltql/docs/reference/sql/types.md`;
   `smaltql/test/temporal.test.ts`, `smaltql/test/nested.test.ts`). The same data loaded through SQL or through smaltts
   therefore ends up with different engine types. **Proposal:** the dataset defines one canonical engine schema (plan
   types), a loader per language, and the expected SQL rendering.
5. **SQL coverage is broad but has holes a dataset should anticipate.** It has every join kind (but `USING`/`NATURAL`
   with RIGHT/FULL), windows with `ROWS|RANGE|GROUPS` and `EXCLUDE`, `IGNORE NULLS`, `WITH RECURSIVE`, PIVOT/UNPIVOT
   (constant value lists), ASOF JOIN, DISTINCT ON, TABLESAMPLE, `unnest … WITH ORDINALITY` (one list), upserts with
   RETURNING, `FOR SYSTEM_TIME AS OF`, columnar tables, materialized views, lists, struct field reads, regex and
   statistical aggregates. It does **not** have GROUPING SETS/ROLLUP/CUBE, QUALIFY, MERGE, general LATERAL, JSON
   functions, `AT TIME ZONE`, dynamic PIVOT, `generate_series`, triggers, generated columns, row values, `ORDER BY`
   inside aggregates, or locale collations (section 1.2).
6. **smaltdf has no rolling windows, resampling, fill or `when/then`, and almost no string methods** (only `lower`,
   `upper`, `contains`, `toDate`, `toDatetime`). It has no non-equi joins other than `joinAsof`, and no map type. Its
   oracle is **Polars 2.1.0**, run from Python with the tables passed as typed JSON (`smaltdf/compare/`): 96 of 109
   cases agree.
7. **smaltts needs schemas over time, not just data over time.** It needs versioned schemas with declared renames, type
   changes classified lossless or lossy, saved change-set files replayed in order, view interfaces, every engine type,
   and a 500-column table. Its oracle is smaltdb's raw plan API, with no outside database (`smaltts/docs/DESIGN.md`,
   `smaltts/docs/MILESTONES.md`).
8. **smaltcy's graph model is narrow**, and the move onto smaltdb narrows it further:
   - Properties are only null, boolean, number, string or list (`smaltcy/src/values.ts:73`). No maps, no temporal or
     spatial types (`date()`, `point()` unsupported).
   - Not supported: `CALL`, procedures, graph algorithms, weighted shortest paths, `reduce`, percentiles, quantified
     path patterns, constraints.
   - On smaltdb, refused today: `commits()`, `commit()`, `history()`; variable-length and shortest paths under
     `AT VERSION`; `keys()`.
   - On smaltdb, different: text order follows UTF-8 bytes where smaltcy follows UTF-16 code units.
   - The benchmark bar for switching to smaltdb is a ratio of 1.00 or less on every query and write, at 20,000 people
     (20,008 nodes and 60,025 relationships).
9. **The oracles that exist:**
   - SQLite: smaltql's sqllogictest subset of 122k records, CTAS results "as SQLite 3.53 makes it", and the engine's
     differential tests against SQLite WASM and `node:sqlite`.
   - PGlite and DuckDB-WASM, in smaltdb's browser benchmark with canonical checksums.
   - Polars 2.1.0, for smaltdf.
   - smaltcy against itself: two stores, and its own engine against smaltdb.
   - None external for Cypher (no Neo4j, no Memgraph) or for smaltts.
10. **Docs playgrounds constrain the XS slice.**
    - Every example runs in place from a fresh in-memory database, and its printed result is checked in CI.
    - smaltql's pages that read files turn their playgrounds off (`playground: false`).
    - Each language loads data its own way: SQL text (or hidden `<!-- docs:setup -->`); smaltdf `frame({…})` code (never
      SQL); smaltts specs and `db.load`; smaltcy a generator name resolved in the worker.
    - Re-recording results: smaltdf (`UPDATE=1`) and smaltcy (`UPDATE_DOCS=1`) can rewrite their printed results;
      smaltql's examples test has no such mode, so changing its data means editing tables by hand across about 638
      SQL fences.

---

## 1. smaltql (SQL)

### 1.1 What it is and its status

- "SQL for smaltdb: the SQLite dialect, parsed and bound to smaltdb plans." It registers with the engine as a language
  and reaches it only through `smaltdb/language` (`smaltql/README.md`, `smaltql/CLAUDE.md`).
- Package `@smaltworks/smaltql` 0.9.0, "in development, with smaltdb 0.9.0; neither is on npm yet"
  (`smaltql/README.md`, `smaltql/package.json`). Its pins are smaltdb, `@smaltdb/io` and `@smaltdb/external`
  (`smaltql/packed.json`).
- Rule: "SQL results must match SQLite: `npm run slt` stays at smaltdb's pass rate" (`smaltql/CLAUDE.md`). That rate is
  122,333 of 122,334 records (`smaltdb/docs/research/sqllogictest.md`).
- smaltql is "a superset of SQLite": it grows "only by adding to SQL, never by changing what working SQL means" (owner's
  decision 1 in `smaltdb/docs/adr/0022-sql-for-the-new-engine-features.md`).

### 1.2 Language coverage a dataset must exercise

Source pages: `smaltql/docs/reference/sql/select.md`, `smaltql/docs/guide/sqlite-differences.md`,
`smaltql/docs/reference/functions/index.md`, `smaltql/docs/reference/sql/types.md`, plus tests named in the table.

| Area | Status | Evidence |
|---|---|---|
| INNER, CROSS, LEFT, RIGHT, FULL joins, `USING`, `NATURAL` | Yes. `USING`/`NATURAL` with RIGHT or FULL is `SMALT_UNSUPPORTED`, and so is `a LEFT JOIN (b JOIN c …)` | `select.md` "Joins" |
| Semi and anti joins | As `IN`, `EXISTS` and `NOT EXISTS` subqueries | `select.md` "WHERE" |
| Range and inequality joins | Any `ON` condition | `select.md` |
| ASOF JOIN, ASOF LEFT JOIN (one inequality plus equality conditions) | Yes (DuckDB-style extension) | `select.md#asof-join`, `test/m7-asof.test.ts` |
| Window functions | `row_number`, `rank`, `dense_rank`, `percent_rank`, `cume_dist`, `ntile`, `lag`, `lead`, `first_value`, `last_value`, `nth_value`, every aggregate with `OVER`. Frames `ROWS`, `RANGE`, `GROUPS`, `EXCLUDE`, named windows, `FILTER`. `RANGE` with N PRECEDING needs exactly one ORDER BY term. No `DISTINCT` inside a window call | `docs/reference/functions/window/index.md` |
| `IGNORE NULLS` on navigation windows | Yes | `test/m4-functions.test.ts`; ADR 0022 §3 |
| `WITH`, `WITH RECURSIVE` (`UNION` / `UNION ALL`, `LIMIT` stops it, `ORDER BY` picks the queue order) | Yes | `select.md` "WITH RECURSIVE" |
| GROUPING SETS, ROLLUP, CUBE | **No.** No match anywhere in smaltql's `src/`, `docs/` or `test/`, nor in smaltdb's docs | grep |
| PIVOT, UNPIVOT (`INCLUDE NULLS`) | Yes, in the SQL-standard `FROM`-clause form. The PIVOT values must be constants: "a pivot can't read them from the data" | `select.md#pivot`, `#unpivot`; `test/m7-pivot.test.ts`, `test/m7-unpivot.test.ts` |
| LATERAL | **Not general.** Only `unnest(…)` and table functions may read earlier `FROM` items. General LATERAL "gets its own record if it's wanted" | ADR 0022, owner's decision 4; `src/frontend/select.ts:1256` |
| `unnest(list)` in FROM, `WITH ORDINALITY`, `LEFT JOIN unnest(…) ON true` | One list only. Neither `unnest(a, b)` nor `unnest` in the select list | `select.md#unnest`; ADR 0022 decision 5 |
| QUALIFY | **No** (the only match is an unrelated helper named `qualify` in `src/frontend/flatten.ts`) | grep |
| DISTINCT ON | Yes | `select.md#distinct-on`, `test/m7-distinct-on.test.ts` |
| TABLESAMPLE BERNOULLI/SYSTEM (p) REPEATABLE (seed) | Yes. DuckDB's `USING SAMPLE` is not done | `select.md#tablesample`, `test/m7-sample.test.ts`; ADR 0022 "Done" |
| MERGE | **No.** Upserts instead | `docs/reference/sql/insert.md` |
| Upsert `ON CONFLICT (cols) DO UPDATE … WHERE`, `DO NOTHING`, `RETURNING`, `INSERT OR …` | Yes. Not supported: a conflict target with `WHERE`, `DO UPDATE` without a target, row-value `SET (a, b) = …`. `OR FAIL` behaves as `ABORT` | `insert.md`, `sqlite-differences.md` |
| Lists | `ARRAY[…]`, `array_agg`, `cardinality`, `list_extract` (negative positions from the end), `array_slice`, `array_contains`, `= ANY`, `array_cat`, `array_sort`, `array_distinct`, `array_reverse`, `array_to_string`, `list_sum/mean/min/max`, about 20 `list_*` functions. Positions count from 1. A list shows as JSON text | `docs/reference/functions/list/`, `test/m5-lists.test.ts` |
| Structs | Read only: `(s).name`, as JSON text. `(s).*` is not done. SQL cannot build a struct | `select.md#struct-fields`; ADR 0022 "Not in SQL" and "Done" |
| Maps (`map<text, V>`, smaltdb ADR 0038) | **Not in smaltql yet.** ADR 0038 says only its engine steps 1–2 are done; step 3, "smaltql: map columns as JSON text", is not. No `map<` handling in smaltql's `src/` | `smaltdb/docs/adr/0038-map-type.md` |
| JSON functions (`json_*`, `->`, `->>`, `json_each`) | **No.** "no such function" or `SMALT_UNSUPPORTED`. Planned post-1.0 | `functions/index.md#not-available`; `smaltdb/docs/ROADMAP.md` "Post-1.0" |
| Dates and times | SQLite's `date`, `time`, `datetime`, `julianday`, `unixepoch`, `strftime`, `timediff`. Extensions: `EXTRACT`, `date_part`, `date_trunc`, `DATE`/`TIME`/`TIMESTAMP` literals, `INTERVAL`, `now()`, `make_date`, `make_datetime`, `strptime`, `offset_by`, `year` … `microsecond`, `weekday`, `day_of_year` | `functions/dates/index.md`, `functions/datetime/`; `test/m3-*.test.ts` |
| Time zones | `to_zone(ts, zone)`, `from_zone(ts, zone)`, `zone_offset(ts, zone)`, with IANA names. **No `AT TIME ZONE`**: "without a zoned type its direction is ambiguous" | `functions/dates/to_zone.md`; ADR 0022 §3 |
| Date storage | No date type in SQL: dates are TEXT in ISO 8601. A column declared `DATE` gets NUMERIC affinity, so `'2024'` turns into the integer 2024 | `types.md` "Dates and times" |
| Strings | `char`, `concat`, `concat_ws`, `hex`, `instr`, `length`, `lower`, `upper`, `lower_unicode`, `upper_unicode`, `ltrim`, `rtrim`, `trim`, `octet_length`, `printf`, `quote`, `replace`, `substr`, `unicode`. Regex: `REGEXP`, `regexp_like`, `regexp_substr`, `regexp_replace`, `regex_*`. Not available: `unhex`, `unistr`, `like()` and `glob()` as functions | `functions/string/`, `functions/regex/`, `functions/index.md#not-available` |
| Collations | `BINARY` (code point order), `NOCASE` (ASCII letters only), `RTRIM`. **No locale collations** and no custom ones (post-1.0). In `GROUP BY`/`DISTINCT` over NOCASE, the spelling shown is the first scanned | `types.md#collations`; `sqlite-differences.md` |
| NULL semantics | SQLite's: three-valued logic; NULLs equal in `GROUP BY`/`DISTINCT`/compounds; `UNIQUE` allows many NULLs; NULLs first ascending. Primary keys are never NULL | `types.md#null`, `sqlite-differences.md` |
| Numbers | 64-bit INTEGER (values beyond 2^53 reach JS as `bigint`), REAL; division by zero gives NULL. An integral REAL can come back INTEGER in ANY or NUMERIC columns (`2.0` → `integer`). `DECIMAL(10,2)` is NUMERIC affinity, precision not enforced. A NaN parameter binds as NULL | `types.md`; `test/types.test.ts` |
| Aggregates | `count`, `sum`, `total`, `avg`, `min`, `max`, `group_concat`, `string_agg`, `array_agg`, `first`, `last`, `arg_min`, `arg_max`, `median`, `percentile`, `percentile_cont`, `percentile_disc`, `var_*`, `stddev_*`, `covar_*`, `corr`, `skewness*`, `kurtosis*`. `DISTINCT` and `FILTER` allowed; `ORDER BY` inside an aggregate is parsed but `SMALT_UNSUPPORTED` | `functions/aggregate/`, `select.md` |
| Table functions | `read_csv`, `read_json`, `read_parquet` (through plugins), `pragma_*`. **No `generate_series`**: the docs use recursive CTEs | `functions/table-valued/index.md` |
| Storage features | STRICT tables (default); foreign keys enforced by default; `WITH (storage = 'columnar')` (no secondary indexes, UNIQUE, foreign keys or ALTER TABLE); `WITH (history = true)`, which cannot be combined with columnar; materialized views with query rewrite; TEMP tables; index keys limited to about 2 KB | `create-table.md`, `docs/guide/analytics.md`, `sqlite-differences.md`, `test/m8-history.test.ts` |
| History | `FOR SYSTEM_TIME AS OF COMMIT n` / `TRANSACTION n` / `TIMESTAMP t`. `smalt_commits` lists commits and their times. Reading forgotten history is `SMALT_RANGE` | `select.md#as-of`, `test/m8-history.test.ts` |
| Not supported at all | Triggers, `ATTACH`, virtual tables (FTS, R*Tree), `VACUUM`, `WITHOUT ROWID`, generated columns, LOOSE tables, `WITH … INSERT … VALUES`, `UPDATE`/`DELETE` with `ORDER BY`/`LIMIT`, row values, user-defined functions | `sqlite-differences.md` "Not supported" |

### 1.3 Roadmap items a dataset should anticipate

- **ADR 0022 (SQL for the new engine features)** is done. Its "Not done" list: `(s).*`, `USING SAMPLE`, `INTERVAL` on
  a `time`. It also names what is kept out of SQL by design: `AT TIME ZONE`, building structs, dynamic pivot,
  `unnest(a, b)`, general LATERAL (`smaltdb/docs/adr/0022-sql-for-the-new-engine-features.md`).
- **Map columns as JSON text, and building maps where SQL can:** ADR 0038 step 3, not done (`smaltdb/docs/adr/0038-map-type.md`).
- **smaltdb's post-1.0 list:** JSON functions, triggers, JS UDFs, live queries, incremental and on-commit materialized
  views, SQLite import, ATTACH, locale collations (`smaltdb/docs/ROADMAP.md`).
- **Before 1.0:** M8.5 remote databases, then M8.4 Excel (`.xlsx` external tables with an A1 range) (`smaltdb/docs/ROADMAP.md`).
- **User-defined functions from plugins**, with `predict()` first. The ADR's SQL example is
  `SELECT id, predict('churn', age, spend, tenure) AS risk FROM customers` (`smaltdb/docs/adr/0036-user-defined-functions.md`).
- **The Plan tab:** "smaltql gives the plan of a statement" is not started (`smaltworks/WORK.md`, documentation
  standard M5; `smaltworks/STANDARDS.md` rule 8).
- **SQL/PGQ:** smaltdb's research note names "SQL/PGQ's `GRAPH_TABLE` in smaltql" as a possible graph language on the
  same plan (`smaltdb/docs/research/graph-on-plans.md` §3). It is a research note, not a decision.
- **Open question, typed column lists in views:** `CREATE VIEW v(a INTEGER, b REAL) AS …` (`smaltts/docs/DESIGN.md` §14, Open 2).

### 1.4 Test data today

| What | Path | Shape and size | How made | What it tests |
|---|---|---|---|---|
| Docs example files (18) | `smaltql/docs/examples/` | Tiny, 2–8 rows each: `ext-products.csv` (5 rows; quoted comma, empty cell), `ext-orders.ndjson` (4), `ext-stores.json` (3; nulls, an empty and a missing array, a mixed int/real column), `ext-revenue.txt` (`;`, a `#` comment line, `NA`), `ext-sales.parquet` (8 rows: sold, region, product, units, price), `fn-cities.{csv,tsv,json,parquet}` (Oslo, Bergen, Lyon; the Parquet has a `founded` date in 1048), `fn-latin1.csv` (Latin-1 bytes), `fn-part-{1,2}.csv` (partitioned months), `fn-weather.csv` (comment, `;`, `NA`, a quoted `;`), `fn-items.ndjson` (null list), `sql-*.csv/json` | Hand-written, checked in | File reading and its quirks. Registered as `file:<name>` by `test/docs-examples.test.ts` through `@smaltdb/external`'s `registerFile`. Parquet examples run in smaltdb-parquet (`<!-- docs:plugin @smaltdb/parquet -->`) |
| Inline docs tables | `smaltql/docs/**/*.md` (about 638 ```` ```sql ```` fences) | Ad hoc, a few rows per page. Most common, by `CREATE TABLE` statements: `sale` 13, `score` 12, `book` and `author` 7 each, then `customer`, `orders`, `emp`/`dept`, `trades`/`quotes`, `events`, `visit` … | Hand-written | Every SQL example runs and its printed table must match (`test/docs-examples.test.ts`). Markers: `docs:skip`, `docs:error CODE`, `docs:unordered`, `docs:setup` (supported; no page uses it today) |
| Playground sample | `smaltql/docs/playground.md` | `customer(id, name, city)` 3 rows; `product(id, name, price)` 3; `sale(id, customer_id, product_id, quantity, sold DATE)` 6, Oct–Nov 2026 | Hand-written. **Identical to smaltdf's playground** | The site's free-form playground |
| Generated in tests | e.g. `test/m7-sample.test.ts` (1..100 by recursive CTE), `test/m8-history.test.ts` (three commits on `t(id, v)`) | Tiny | Inline SQL | Features one at a time, as smaltdb ADR 0022 and 0033 steps (the `m3`…`m8` files) |
| Random statements | `test/grammar.test.ts` | Statements derived from `docs/grammar.ebnf` | Random derivation | That the parser accepts every grammar form (no data) |
| sqllogictest subset | `test/slt/run.ts` | 25 corpus files, 122k records | Downloaded from a GitHub mirror (`gregrahn/sqllogictest`) into `.cache/slt`, not committed; the corpus is public domain | SQLite parity |
| CTAS expectations | `test/create-table-as.test.ts` | Small | "The expected texts and rows are SQLite 3.53's" | `CREATE TABLE … AS SELECT` |

- No benchmarks live in smaltql. The engine's are in smaltdb: one million rows of five columns for row against columnar
  (ADR 0010, quoted in `smaltql/docs/guide/analytics.md`); `bench/micro/` (joins, window, stats, math, nested, map-get,
  history); and `bench/shared/workloads.ts` (bulk insert, point lookups, scans, small transactions, analytic queries,
  joins).
- **Playground loading:** each Run opens a fresh in-memory database in a worker, runs the page's setup (every tested
  example above it, plus `docs:setup` SQL), then the code (`smaltql/docs/.vitepress/theme/playground.ts`, `smaltql.ts`).
  Pages that read files set `playground: false`: `guide/external-data.md`, `reference/sql/external.md`, the
  `read_csv`/`read_json`/`read_parquet` pages, `table-valued/index.md`, `information-schema.md` and `index.md`. **So
  the site's playgrounds can load data only as SQL text today.**

### 1.5 Comparison oracles

- **SQLite:**
  - the sqllogictest corpus (`npm run slt`; failures from SQLite's loose typing are counted apart as "strict typing",
    `test/slt/run.ts`);
  - SQLite 3.53's output for CTAS;
  - in the engine, differential tests against **SQLite WASM** (`DIFF_QUERIES=20000 …`) and benchmarks against native
    SQLite through **`node:sqlite`** (`smaltdb/docs/TESTING.md`).
- **PGlite (PostgreSQL in WASM) and DuckDB-WASM:** smaltdb's browser benchmark runs the same workloads on smaltdb,
  SQLite, PGlite and DuckDB and fails if their canonical result checksums differ (numbers to 9 significant digits, rows
  sorted; `smaltdb/bench/shared/workloads.ts`, `smaltdb/docs/research/benchmark-methodology.md`). This is the engine's
  harness, not smaltql's.
- **Postgres and DuckDB as references for semantics, not as runners:** the spelling rule is "SQLite first, then
  Postgres, then DuckDB" (ADR 0022 §1), and tests cite them in comments (`test/m5-lists.test.ts`: "as PostgreSQL",
  "as DuckDB's").
- **What these oracles need as input:**
  - SQLite-dialect SQL scripts: dates as ISO text, lists and structs as JSON text, booleans as 0/1, since SQLite has
    no such types.
  - A STRICT-compatible typing.
  - Load order that respects foreign keys, which smaltql enforces by default and SQLite does not.

### 1.6 What smaltql needs from the dataset

- **A star schema over a normalized OLTP core**, joined many ways: inner, left, right, full, cross, semi and anti
  through subqueries, ASOF, and range joins on validity intervals.
- **Hierarchies for `WITH RECURSIVE`:** an org chart (self foreign key), a category tree, a multi-level bill of
  materials (a DAG with shared parts and quantities to multiply), geography. Uneven depths; and a deliberately cyclic
  variant in a raw feed only, to test `UNION` against `UNION ALL` and `LIMIT` stopping the recursion.
- **Time-ordered fact tables big enough for columnar storage:** row groups are 8,192 rows and zone maps only skip when
  values are clustered by insert order (`docs/guide/analytics.md`). So events and order lines must be inserted in time
  order, with at least several groups, roughly 100,000 rows or more (**Assumption**).
- **Data for each extension:** prices and FX rates for ASOF; "latest status per order" for DISTINCT ON; months or
  quarters with a known value list for PIVOT; wide monthly columns for UNPIVOT; `tags` lists for `unnest`; a table
  worth sampling with a seed.
- **Times in many zones:** UTC instants plus each store's IANA zone (including a half-hour offset), for `to_zone`,
  `from_zone`, `strftime`, `date_trunc`, `EXTRACT`.
- **History tables:** a row-storage table opened `WITH (history = true)` and changed in a known sequence of commits,
  for `FOR SYSTEM_TIME AS OF COMMIT n` (commit ids are reproducible; timestamps are not, per finding 3).
- **Text for `LIKE`, `REGEXP`, `instr`, `replace`, `printf`:** names with accents and mixed case (for NOCASE against
  `lower_unicode`), trailing spaces (RTRIM), and review text.
- **NULLs everywhere SQLite treats them specially:** nullable foreign keys, NULL group keys, NULLs in sort keys, many
  NULLs in a UNIQUE column.
- **Numeric edge cases:** whole-number REALs, integers beyond 2^53, money that must not drift.

### 1.7 Concrete asks for smaltql

- A **SQL load script** for every tier, ordered to satisfy foreign keys, with STRICT-friendly declared types. Dates
  should be declared `TEXT`, not `DATE`, or they get NUMERIC affinity.
- An **XS script** that reproduces `customer`/`product`/`sale` exactly as in `docs/playground.md`, with any additions
  in new tables, so no printed result changes.
- **Money as integer cents** (`unit_price_cents INTEGER`), plus a REAL view for display. `DECIMAL` is not exact, and the
  oracles disagree on decimals (PGlite's `numeric` comes back as text; `canon()` in `bench/shared/workloads.ts` parses
  it).
- Facts that MVs can answer (daily revenue by store), for "Queries that a materialized view answers read it instead of
  the base tables" (`docs/index.md`).
- A **commit script** for one history table: applies the same changes in the same order, so `AS OF COMMIT n` results
  are stable.

### 1.8 Gaps (in the language) a dataset should not depend on today

GROUPING SETS/ROLLUP/CUBE, QUALIFY, MERGE, general LATERAL, JSON functions, maps, `AT TIME ZONE`, dynamic PIVOT,
`generate_series`, building structs, `(s).*`, `unnest` of several lists, locale collations, triggers, generated
columns, user-defined functions (until ADR 0036's plugins). **Proposal:** keep scenarios for them in the catalogue,
marked "expected to fail with SMALT_SYNTAX or SMALT_UNSUPPORTED today". The docs already test refusals that way
(`<!-- docs:error CODE -->`).

---

## 2. smaltdf (dataframes)

### 2.1 What it is and its status

- "A TypeScript language for smaltdb with dataframe interfaces: frames, expressions and method chains that run in the
  smaltdb engine." Polars inspired its functions, but it has its own spec (`smaltdf/README.md`, `smaltdf/CLAUDE.md`).
- **The rule that comes first:** "No code in smaltdf generates, compiles to, or runs SQL", the owner's explicit
  directive. It builds plans for the shared plan layer (`smaltdf/CLAUDE.md`).
- `@smaltworks/smaltdf` 0.1.0, in development, not published. Steps 2–9 of `docs/DESIGN.md` are in: frames,
  aggregation, joins, windows, reshaping, data from JavaScript, writing, views, the Polars comparison tests. "Next: the
  first release … together with smaltdb 0.9.0" (`smaltdf/docs/guide/status.md`).
- Every test runs on **row and columnar tables, in process and through the worker, with no language registered**
  (`smaltdf/test/helpers/db.ts`, the `KINDS` list; DESIGN decision 6).

### 2.2 Language coverage

From `smaltdf/docs/reference/` (one page per method) and `smaltdf/docs/guide/`.

| Area | What exists | Not there |
|---|---|---|
| Sources | `table`, `frame({…})` from arrays and typed arrays, `concat` | Reading files directly (files reach smaltdf as tables the plugins make) |
| Rows and columns | `select`, `withColumns`, `filter`, `sort` (stable; descending and `nullsLast` per key), `head`, `tail`, `slice`, `unique` (subset, `keep: 'first' \| 'last'`, `maintainOrder`), `sample` (`n` or `fraction`, `withReplacement`, `seed`) | — |
| Aggregation | `groupBy(…, { maintainOrder }).agg(…)`: `sum`, `mean`, `min`, `max`, `count`, `len`, `first`, `last`, `median`, `std`, `var`, `implode` | Quantiles, `valueCounts`, top-k, describe |
| Joins | `join` on equal keys (`on`, `leftOn`, `rightOn`): `inner`, `left`, `right`, `full`, `semi`, `anti`, `cross`, `suffix`, `maintainOrder`. `joinAsof` (`on`, `by`, `strategy: backward \| forward \| nearest`, `tolerance`) | **Non-equi or range joins** other than asof (`frames/join.md`: "Rows of two frames matched on equal keys") |
| Windows | `over(partitionBy, { orderBy, descending })`, `cumSum`, `cumMin`, `cumMax`, `cumCount`, `shift(n, fill)`, `rank({ method: 'min' \| 'dense' \| 'ordinal', descending })` | **Rolling windows, frames, ewm**, `cumProd`, `pctChange`, `diff` on columns (`list.diff` exists) |
| Reshaping | `pivot(on, { index, values, aggregate, columns, maintainOrder })`, which without `columns` orders new columns by value; `unpivot`; `explode` of one or several list columns (zipped); `unnest` of a struct | `melt` under that name, `transpose` |
| Time series | `dt.*`: `year`, `month`, `day`, `hour`, `minute`, `second`, `microsecond`, `weekday`, `ordinalDay`, `date`, `truncate` (`1mo`, `1w`, `1h`, `1q`), `offsetBy`, `strftime`, `toZone`, `fromZone` (with `ambiguous: earliest \| latest \| raise`; times in a gap move forward), `zoneOffset`. `datetime − datetime` gives a duration, summable | **Resample, `groupByDynamic`, `upsample`, interpolation** |
| Text | `str.lower`, `str.upper` (Unicode), `str.contains` (regex), `str.toDate`, `str.toDatetime` | Every other string method: replace, split, slice, strip, length, pad … |
| Nulls | Three-valued `and`/`or`/`not`, `isNull`, `isNotNull`, `eqMissing`. `sum` of no values is 0, `mean`/`min`/`max` null (owner's decision B) | `fillNull`, `when/then/otherwise`, `coalesce` as a method (`coalesce` appears only inside generated plans) |
| Lists and structs | About 40 `list.*` methods: `len`, `get` (`nullOnOob`), `contains` (`nullsEqual`), `sort`, `unique`, `sum`, `mean`, `min`, `max`, `median`, `std`, `var`, `nUnique`, `argMin`, `argMax`, `countMatches`, `all`, `any`, `dropNulls`, `shift`, `diff`, `gather`, `gatherEvery`, `item`, `sample`, `setUnion`, `setIntersection`, `setDifference`, `setSymmetricDifference`, `join`, `slice`, `head`, `tail`, `concat`, `eval`, `filter`, `agg`, `element()`, `toStruct`. Plus `struct()`, `concatList`, `struct.field`, `withFields`, `renameFields`, `drop`, `select`, `jsonEncode` | **Maps:** ADR 0038 step 4 ("smaltdf: map methods and comparison tests") is not done |
| Types | `int`, `real` (NaN and Infinity; NaN sorts after every number), `bool`, `text`, `blob`, `date`, `datetime` (µs), `time`, `duration`, `list<T>`, `struct<…>`, `any`, `null` | `map`, decimal |
| Semantics | Strict arithmetic: integer overflow is `SMALT_RANGE`, a value that doesn't convert is `SMALT_MISMATCH` (decision E). `div` is always `real`. `groupBy`, `join`, `unique` and `pivot` give no order unless `maintainOrder` | — |
| Writing and views | `createTable`, `insertInto`, `update`, `deleteFrom`, `createView` (plain or materialized, stored as smaltdf's own frame), `refreshView`, `dfLanguage` | — |

**Type inference trap:** `frame({…})` types "numbers, all whole" as `int` and only numbers with a fraction as `real`. A
column mixing kinds is an error (`smaltdf/docs/guide/javascript-data.md`). A price column whose sample happens to hold
only whole numbers therefore becomes `int`, unless passed as a `Float64Array`.

### 2.3 Roadmap

- The first release with smaltdb 0.9.0 (`docs/guide/status.md`).
- Map methods and their comparison tests (ADR 0038 step 4).
- The documentation standard's "Other sites to the standard: smaltdf, then smaltts …" is not started
  (`smaltworks/WORK.md`, M8). It includes the Plan tab.
- "Graph frames in smaltdf" is named as a possible graph language in smaltdb's research note
  (`smaltdb/docs/research/graph-on-plans.md` §3). Research only.
- New types follow smaltdb ADR 0016 step 11, "one type at a time" (`docs/DESIGN.md`).

### 2.4 Test data today

| What | Path | Shape and size | How made | What it tests |
|---|---|---|---|---|
| Comparison tables | `compare/cases.ts` (`TABLES`) | `orders(id, region, qty, price)` 6 rows with NULLs; `regions` 3; `nums(a, b, x)` 5 with `9223372036854775807n` and a NULL; `words` 5 (`'Apple'`, `'bANANA'`, `'ÄRGER'`, NULL, `'cherry pie'`); `trades` and `quotes` 4 each; `scores` 5; `wide(id, q1, q2)` 2; `events(id, d date, ts datetime, s text)` 4: 2024-01-31, 2024-02-29, 1969-12-31 23:59:59.999, NULL, with µs and `dd/mm/yyyy` text | Hand-written | 109 cases against Polars |
| Nested data | `compare/cases.ts` (`lists()`, `ones()`) | 4 rows: `v` int lists with `[]`, NULL and `[5, null, 5]`; `t` text lists; `pt` struct `{x, y}` with a NULL field and a NULL struct; boolean lists; index lists with `-1` and out of range | Hand-written | List and struct methods; explode of zipped lists of unequal lengths |
| Engine tables | `test/helpers/db.ts` | Tables made from specs and filled by plan statements (`p.append` of `p.values`) | Inline per test | The same results on row and columnar storage, in process and through the worker |
| Docs frames | `docs/**/*.md` (about 432 ```` ```ts ```` fences) | By `const … = frame(` occurrences: `posts` 37, `orders` 22, `sales` 20, `nums` and `events` 12 each, `names` 9 … | Hand-written | Every example runs as its playground runs it (`docs/.vitepress/theme/df-examples.ts`); printed tables checked; `UPDATE=1` rewrites them |
| Playground sample | `docs/playground.md` | The same customer/product/sale as smaltql, made with `frame({…}).createTable(db, …)` | Hand-written | The free playground |

No benchmarks, generators or real-world data in smaltdf.

### 2.5 Comparison oracles

- **Polars 2.1.0** (`compare/requirements.txt`), in its own CI job with Python 3.13 (`.github/workflows/ci.yml`), not
  part of `npm run check` (owner's decision D).
- **How the data crosses:** `compare/compare.test.ts` sends the tables and cases as JSON on stdin to
  `compare/run_polars.py`. A table is `{ columns: [name, 'int' | 'real' | 'text' | 'date' | 'datetime'][], rows }`,
  with dates and datetimes as smaltdb's result text, big integers tagged `{ $int }` and non-finite reals `{ $real }`.
  Lists and structs are Python literals inside the case's Polars expression.
- **How results are compared:** columns, types and rows (unordered where neither side orders), numbers to a relative
  1e-12, errors on both sides counting as agreement.
- **Where the two differ** (13 documented cases, written into `docs/guide/polars.md`): overflow, `unique keep: 'last'`
  order, full and right join key columns, asof `nearest` ties, `rank` default, pivot column order, unpivot order,
  `list.get` out of range, `list.sample`'s random generator, `setDifference` order, `element()` reading row columns,
  `jsonEncode`.
- **Implication:** the dataset must export the CompareTable JSON form, or an Arrow or Parquet file Polars reads
  (**Assumption:** Polars reads Parquet natively; using that in the harness is a test-tooling choice for smaltdf's
  owner).

### 2.6 What smaltdf needs from the dataset

- **Order-sensitive data:** ties in sort keys (stable `sort`), duplicate keys for `unique` first or last, equally near
  asof keys (`nearest` tie rule), late-arriving rows, groups whose first appearance differs from value order (pivot).
- **Nested columns:** order tags (`list<text>`), line attributes (`struct`), lists with `[]`, NULL and NULL elements,
  NULL structs, lists of structs (Parquet `list<struct>` already appears in `smaltdb-parquet`'s `nested.parquet`).
- **Several zipped list columns of equal length**, for `explode([a, b])`.
- **Times:** datetimes with µs; dates before 1970; the leap day; DST overlaps and gaps in `Europe/Paris` and
  `America/New_York`; a per-row zone column; `Asia/Kolkata` (+05:30), as in the comparison cases.
- **Numbers:** a column at `2^63−1` (overflow under strict arithmetic), NaN in reals, `-0.5`, ints that must stay ints,
  reals that are whole.
- **Text:** non-ASCII case mapping (`'ÄRGER'`) and regex targets.

### 2.7 Concrete asks for smaltdf

- An **XS slice as `frame({…})` literals**, one per table: plain JavaScript that is also TypeScript, statements ending
  in `;` (the docs runner's rule, `df-examples.ts`). Real columns must be typed explicitly, for instance with a
  `Float64Array` or a fraction present.
- **Typed arrays for S and up:** "through the client, typed arrays cross to the worker as binary data, so a column of
  a million numbers is one copy" (`docs/guide/javascript-data.md`). The generator should emit column-major typed arrays
  for numeric columns.
- **The same tables as CompareTable JSON**, so `compare/cases.ts` can grow cases on dataset tables without hand-written
  rows.
- **No SQL anywhere in the smaltdf loading path** (the owner's rule). A dataset whose only loader is a SQL script cannot
  be used by smaltdf's tests.

### 2.8 Gaps a dataset should not depend on today

Rolling and time-based windows, resampling, fill, `when`, string processing beyond case and contains, range joins,
maps, quantiles.

---

## 3. smaltts (the typed API)

### 3.1 What it is and its status

- "A thin, typed TypeScript API over smaltdb's plan and schema operations, with structured flows, for applications and
  layers that want neither SQL nor dataframes" (`smaltts/docs/DESIGN.md` §1; ADR 0023). Its first-class thing is "the
  database: its objects, their changes, and plans (DDL first)".
- **No SQL, anywhere.** Builders return JSON-safe data, and running is a separate call (`smaltts/CLAUDE.md`).
- `@smaltworks/smaltts` 0.0.1, private, "in early development: not on npm yet, and its API may change"
  (`smaltts/docs/guide/status.md`, as of 2026-11-23). Pinned to smaltdb `b82ad6f` and, for tests only, to
  `@smaltdb/external` and `@smaltdb/parquet` (`smaltts/packed.json`).
- **Milestones** (`smaltts/docs/MILESTONES.md`):
  - done: M0–M6, M9 (plugins and external data), M10 (client and browser; Chromium, Firefox, WebKit);
  - not started: M7 flows (waits on the owner's gate C, "with smaltfl"), M8 plan review (waits on smaltdb E2,
    stenhoor/smaltdb#187);
  - M11 docs and publish: site done, publish waits on smaltdb's.
- **smaltfl is to be built on smaltts** (DESIGN §14 decision 1, ADR 0023 owner's decision 1).

### 3.2 Coverage a dataset must exercise

| Area | What exists | Evidence |
|---|---|---|
| Specs: schemas as values | `table(name, columns, options)`, `inferTable(rows)`, `tableSpec(json)`. Columns `int`, `real`, `numeric`, `text`, `blob`, `any`, `bool`, `date`, `datetime` (µs; read as `Date` loses µs unless `{ temporal: 'text' }`), `time`, `duration`, `list(T)`, `struct({…})`. Modifiers `notNull`, `primaryKey`, `unique`, `indexed`, `collate`, `default`, `defaultExpr`, `references`, `renamedFrom`. CHECKs, foreign keys, `storage: 'row' \| 'columnar'`. **No `map` builder** (`src/spec.ts`) | DESIGN §5, §5.1; `test/types.test.ts`, `test/constraints.test.ts` |
| Catalog | The database read back as specs, including views, foreign keys, CHECKs, defaults, connections, external tables | DESIGN §6; `src/catalog.ts` |
| Diff and change sets | Steps `createTable`, `renameTable`, `renameColumn` (only from a declared `renamedFrom`), `addColumn`, `dropColumn`, `createIndex`, `dropIndex`, `rebuildTable`, `dropTable` (with `prune`), each with an impact (`metadata`, `instant`, `build`, `rewrite`) and a data loss (`none`, `possible`, `certain`). Data loss is decided by types, never by data; conversions follow DESIGN §8.3 | DESIGN §6, §8.3; `src/changes.ts`, `src/conversions.ts`; `test/diff.test.ts` (one case per spec field) |
| Apply and history | One transaction under a policy (`allowDataLoss`, `maxImpact`), recorded in `smaltts_history` with a checksum | DESIGN §6 |
| Saved change sets (migrations on disk) | `changeSetFile`, `parseChangeSetFile`, `db.migrateFiles(files)`: replays unapplied files in order, refuses edited files, reports drift | MILESTONES M4; `src/files.ts`; `test/files.test.ts` (schemas v1 → v2 → v3: a column added, an index added, `total` renamed to `amount`, a table added) |
| Typed plans | `scan`, `values`, `fromColumns`, `tableFunction`, `filter`, `select`/`extend`/`pick`, `join` (inner, left, right, full, semi, anti, cross, asof, `ordered`), `aggregate` (`ordered`), `window` (frames, `ignoreNulls`), `sort`, `limit` (`fromEnd`), `distinct` (`keep`), `setop`, `iterate` (recursion), `pivot`, `unpivot`, `sample` (seeded), `explode`, correlated subqueries, CASE. Expressions are the engine's operations by engine name (`fn.*`, `agg.*`) | DESIGN §7; `test/plans.test.ts` |
| Views | Plain and materialized; interfaces held by the engine (smaltdb ADR 0027); sources that follow renames; change sets that refuse breaking a view | DESIGN §8; `test/views.test.ts` |
| Loads | `append`, `upsert`, `replace`, `swap`. **`merge` planned (M7)**; incremental loads wait on engine change capture (E8) | DESIGN §9; REFERENCE.md "Loads" |
| Flows | Planned (M7): `flow(name, [migrate, apply, load, refresh, check, analyze, call])`, `db.plan(flow)` previews, `db.run(flow, { transaction: 'all' \| 'step' })` with resume | DESIGN §9.1 |
| Plugins and external data | Connections and external tables as specs, diffed and applied; typed plugin descriptors; Parquet read through `@smaltdb/parquet` | MILESTONES M9; `test/plugins.test.ts` |
| Explain | A tree with estimated and actual rows. Costs wait on E2 | DESIGN §10 |

### 3.3 Roadmap

- M7 flows (gate C: "what a flow holds and what smaltfl adds"), including `merge` loads.
- M8 plan review (smaltdb E2).
- M11 publish.
- Typed comparison methods wait on stenhoor/smaltty#48 (`docs/guide/status.md`).
- A column's default zone, `datetime({ zone })`, is "planned": it "needs somewhere to be kept" (DESIGN §5.1).
- "A 500-column declared table checks in under a second with smaltty's checker" is milestone 2's open measurement:
  "The 500-column measurement waits for smaltty's checker" (`docs/MILESTONES.md` M2).
- Engine proposals still open (DESIGN §11):
  - E4: more in-place changes;
  - E5: impact and dependents from a dry run;
  - E8: change capture and resumable rebuilds;
  - E9: a materialized-view refresh that adapts its columns.
- "Typed path calls in smaltts" are named in smaltdb's graph research note (research only).

### 3.4 Test data today

| What | Path | Shape | How made | What it tests |
|---|---|---|---|---|
| Scenarios | `test/scenarios.ts` | `orders(id, customer, total real, paid bool, day date, tags list<text>)` 3 rows with a NULL date and an empty list; `customers(name, region)` 2 | Hand-written | Seven scenarios run in process, through the client in Node, and in three browsers (`test/client.test.ts`, `test/browser/`) |
| Diff cases | `test/diff.test.ts` | One table `t(id, a, b)` against 23 changed versions, and a conversion table on real values | Inline | Every spec field's step and class |
| Change-set files | `test/files.test.ts` | Schema versions v1, v2, v3 | Inline | Replay, refusal of edited files, drift |
| Plans | `test/plans.test.ts` | `t(id, g, x, y)`, `u(id, tid, w)`, `l(id, tags)` | Inline | Each operation through smaltts and through the raw plan API, with the same rows |
| Parquet fixture | `test/fixtures/types.parquet` (4,159 bytes) | 3 rows. Columns `i32`, `i64` (2^40, −2^62), `u8`, `f32`, `f64` (π), `b`, `s` (`'héllo'`, `''`), `bin`, `d` (2024-02-29, 1970-01-01), `ts` (ms), `tsu` (µs, UTC), `dec` (decimal 9,2), `lst` (`[1,2]`, NULL, `[]`), `st` (struct with a NULL field) | **Byte-identical copy** of `smaltdb-parquet/test/fixtures/parquet/types.parquet` (same sha256 `7d90f3ca…`), written by pyarrow, "an independent writer" (`smaltdb-parquet/scripts/gen-parquet-fixtures.py`) | External table, typed `read_parquet`, a load into a declared table |
| Reference examples | `docs/REFERENCE.md` (15 ```` ```ts ```` fences) | Small | Hand-written; stripped with smaltty and run (`test/reference.test.ts`); `<!-- spec:planned -->` marks API not built | The API reference is the specification |

- No benchmarks and no generator.
- The docs site has **no playground**: the theme has no `playground.ts` (`smaltts/docs/.vitepress/theme/`).

### 3.5 Comparison oracles

- **The raw plan API:** "each operation has a test that runs it through smaltts and through the raw plan API and gets
  the same rows; and the compiled plans of the common pipelines are the ones the raw builders give" (MILESTONES M5;
  `same(…)` in `test/plans.test.ts`).
- **smaltty's checker against tsc** for compile-time tests: no false errors on smaltts's code and on 1,076 mutants of
  its examples (MILESTONES, "Alongside").
- No external database.

### 3.6 What smaltts needs from the dataset

- **Schema evolution as data:**
  - a sequence of schema versions of the same tables (a column added nullable or with a default, a column renamed with
    `renamedFrom`, a type widened losslessly such as INTEGER → NUMERIC or DATE → DATETIME, a lossy change such as
    REAL → INTEGER, nullability tightened, a primary key changed, storage switched to columnar, an index added);
  - the change-set files CI would save for each step;
  - rows that exist before each step, so rebuilds copy real data.
- **Every engine type in one table** (as `scenarios.ts` and `types.parquet` do), at every tier.
- **Wide tables:** at least one of 500 columns, for the checker measurement. **Assumption:** a product-attribute or ML
  feature table is the natural candidate.
- **Views with interfaces over changing tables**, so change sets that would break a view are exercised.
- **Load modes:** `upsert` on keyed snapshots (a daily customer file with changed and new rows), `replace` and `swap`
  for full refreshes, and in time `merge` (insert, update or delete per match) from a feed with deletions.

### 3.7 Concrete asks for smaltts

- **Specs as code** for every dataset table (`table('order_line', { … })`), generated, so a row type comes with each.
- **Rows as JavaScript objects** with `Date` for `date` and `datetime`, arrays for lists, plain objects for structs (the
  value forms of DESIGN §5.1).
- **A `schemas/` series** (v1…vN) with the matching `changeSetFile` JSON for each step, and the dates each version took
  effect, so a test can replay "the database as of each schema".
- **A 500-column table spec.**

### 3.8 Gaps

Flows and merge loads are planned, not built; maps aren't in specs; a column's default zone isn't kept; there are no
browser playgrounds. Engine history is not reachable from smaltts yet: there is no `history` table option in specs and
no `asOf` on `scan`, only asof joins (`src/rel.ts`, `src/spec.ts`, `docs/REFERENCE.md`, by grep), although smaltdb
ADR 0033 decision 14 says every language reads the past.

---

## 4. smaltcy (Cypher and graphs)

### 4.1 What it is and its status

- "A graph database for the browser that speaks Cypher, written in TypeScript." Cypher compiles to graph plans (JSON)
  that an engine runs on pluggable stores: `MemoryStore` (adjacency lists with an undo log) and `CsrStore`
  (compressed sparse rows, read-only). A WebGPU renderer draws graphs (`smaltcy/README.md`).
- **Status 0.1.0, work in progress.** It has a Cypher subset, two stores, graph history with time travel (`AT VERSION`,
  `AT TIME`), a Web Worker client, JSON import and export, and the GPU renderer. Graphs live in memory (`README.md`).
- Its only runtime dependency is smaltkit, pinned to a commit (`package.json`).
- **Moving onto smaltdb:**
  - smaltdb ADR 0033 decides "What runs Cypher: smaltdb only". smaltcy becomes "a parser and a compiler to smaltdb
    plans", and "its own engine and stores go once the work here is done" (`smaltdb/docs/adr/0033-property-graphs-and-history.md`,
    decisions 1–2, 20–21).
  - smaltcy's ADR 0004 (proposed) is that compiler: one node table with `props map<text, any>`, a label index, an edge
    table per type, history on smaltdb's commits, Cypher registered as a smaltdb language
    (`smaltcy/docs/adr/0004-cypher-on-smaltdb.md`).
  - The renderer, timeline and GraphJSON import and export move to smaltkit (ADR 0033 decision 21; drawing already
    lives in smaltkit per smaltcy ADR 0003).
  - The switch is gated on "the bar for switching" (finding 8; section 4.5).
- **Where the compiler stands** (ADR 0004 "Consequences"): 58 of 59 read cases compile (`keys()` refused); all 14 write
  cases run; history runs (`AT VERSION`, `AT TIME`, `version()`, `forget`); `CREATE INDEX` and `DROP INDEX` run.

### 4.2 The graph model and the language

**Graph model** (`smaltcy/src/engine/io.ts`, `src/values.ts`, `docs/reference/cypher/index.md`):

- **Property values:** `null | boolean | number | string | list` of those (`values.ts:73`). Writes refuse "a map or a
  list of lists as a property" (ADR 0004, SET and REMOVE). Maps are query values only (`{name: 'Ada'}`).
- **Labels:** several per node (`(:Person:Admiral)`, `:Product:Engine`). Relationships have exactly one type.
  Labels and types are case-sensitive.
- **Numbers:** JavaScript doubles. A literal written with a point is a float; integers are exact to 2^53; a whole
  number read from a property acts as an integer (`docs/reference/divergences.md`). On smaltdb integers are 64-bit and
  overflow is an error (ADR 0004).
- **Indexes:** `CREATE INDEX FOR (n:L) ON (n.k)` on one label and key. `CsrStore` indexes every (label, key) pair the
  first time a query looks it up (`docs/reference/stores.md`).

**Clauses** (`docs/reference/cypher/index.md`):

- `MATCH`, `OPTIONAL MATCH`, `WHERE`, `RETURN` (`DISTINCT`, `ORDER BY`, `SKIP`, `LIMIT`), `WITH`, `UNWIND`, `UNION`;
- `CREATE`, `MERGE` (`ON CREATE`, `ON MATCH`), `SET`, `REMOVE`, `DELETE`, `DETACH DELETE`;
- `CREATE INDEX`, `DROP INDEX`, `EXPLAIN`, `AT VERSION`, `AT TIME`.

**Patterns** (`docs/reference/cypher/patterns.md`):

- several labels, type alternatives `[:A|B]`, either direction;
- variable length `*`, `*2`, `*1..3`, `*..3`, `*2..`, with a property map checked on every hop;
- named paths with `nodes()`, `relationships()`, `length()`;
- `shortestPath` and `allShortestPaths`, **unweighted** (hop count). A path `WHERE` is checked after the search.

**Expressions** (`docs/reference/cypher/expressions.md`): arithmetic, chained comparisons, `STARTS WITH`, `ENDS WITH`,
`CONTAINS`, `=~`, `IN`, CASE, list and map literals, slices, list comprehensions, `any`/`all`/`none`/`single`,
pattern predicates, `EXISTS { … }`, pattern comprehensions, label tests. **No `reduce`** (no match in the parser or
reference).

**Functions** (`docs/reference/functions/index.md`):

| Kind | Functions |
|---|---|
| Graph | `id`, `elementId`, `labels`, `type`, `properties`, `keys`, `startNode`, `endNode`, `nodes`, `relationships`, `length`, `degree(node, 'out' \| 'in' \| 'both', type)` (smaltcy's own) |
| Lists | `size`, `head`, `last`, `tail`, `reverse`, `range`, `isEmpty` |
| Strings | `toUpper`, `toLower`, `trim`, `ltrim`, `rtrim`, `substring`, `left`, `right`, `replace`, `split` |
| Conversion | `toString`, `toInteger`, `toFloat`, `toBoolean`, `valueType` |
| Math | The usual set, including `rand` |
| Aggregates | `avg`, `collect`, `count`, `max`, `min`, `stDev`, `stDevP`, `sum` (**no percentiles**) |
| Other | `coalesce`, `exists`, `timestamp` |
| History | `version()`, `commits()`, `commit(v)`, `history(x)` |

**Not supported** (`docs/reference/divergences.md`):

- `CALL` procedures and subqueries, `FOREACH`, `LOAD CSV`, `USE` and multiple graphs;
- temporal and spatial types (`date()`, `point()`);
- label expressions (`:A|B`, `:!A`);
- quantified path patterns and GQL path modes;
- `CREATE CONSTRAINT`;
- `shortestPath` with a filtering `WHERE` applied during the search.

**Graph algorithms:** none. The only graph statistic is `degree()`. smaltdb's ADR 0033 lists "G3 `loop`, a
set-at-a-time fixpoint, for graph algorithms (PageRank, components): later, when wanted", and its research note G6 lists
degree statistics, a CSR index kind and a worst-case-optimal join for cyclic patterns "when measurements ask for it"
(`smaltdb/docs/research/graph-on-plans.md`).

**History and time** (smaltcy ADR 0002; `docs/guide/time-travel.md`; `docs/reference/cypher/at.md`):

- Every committed write is a version, with time, author and message. Version 0 is empty.
- `AT VERSION n` and `AT TIME t` (ISO text or ms) apply to the whole query and cannot write.
- `diff(a, b)` drives the timeline. History keeps a snapshot every 2,000 changes; ids are never reused.
- ADR 0002 names the gap: "An index of when each element was valid would make such queries fast at scale, and would
  allow joining versions in one query".
- **On smaltdb** (ADR 0004 Consequences):
  - versions are smaltdb commit ids, with gaps;
  - commit time is smaltdb's clock (`Date.now()`);
  - `commits()`, `commit(v)` and `history(x)` are refused, and so are variable-length and shortest paths under
    `AT VERSION` or `AT TIME`.

**Differences recorded between the two engines** (ADR 0004): text order (UTF-8 bytes on smaltdb, UTF-16 code units in
smaltcy, so characters above U+FFFF against U+E000–U+FFFF sort differently); `-0`; map keys sorted on smaltdb (hence
`keys()` refused, and `properties()` keys come back sorted); which of several equal shortest paths is returned;
pattern-comprehension order; new ids after a failed statement.

### 4.3 Roadmap

- **smaltdb ADR 0033 steps 8–9:**
  - step 8, the compiler, is smaltcy ADR 0004 (proposed; the step is accepted);
  - step 9, the switch, waits for the benchmarks to meet the bar;
  - smaltkit's step 10 (renderer, timeline, GraphJSON) is "Next" on smaltdb's roadmap (`smaltdb/docs/ROADMAP.md`).
- **smaltdb ADRs 0040–0042:** a graph index in memory with relationships as a relation; properties in the graph index;
  graph writes as one plan (`smaltdb/docs/adr/0040-…`, `0041-…`, `0042-…`).
- **Possible future graph languages on the same plan:** GQL, SQL/PGQ `GRAPH_TABLE` in smaltql, graph frames in smaltdf,
  typed path calls in smaltts (`smaltdb/docs/research/graph-on-plans.md` §3; smaltcy ADR 0001 Consequences: "Another
  graph language (GQL, a TypeScript builder) can target the same plans").
- **Engine features named for later:** graph algorithms through `loop` (G3), a valid-time index (smaltcy ADR 0002), the
  hybrid "relationships in the graph, data in relational tables" (smaltcy ADR 0001 Context).

### 4.4 Test data today: every dataset

All of the generators are TypeScript in `smaltcy/src/datasets/`, exported as `@smaltworks/smaltcy/datasets`. They are
"made up here: no outside data" (`src/datasets/index.ts`, header comment), and none uses real-world data, so no licence
question arises. Randomness is a 32-bit xorshift seeded per call (`rng(seed)` in `index.ts` and `real-world.ts`).
Output is GraphJSON: `{ nodes: [{ id, labels, properties }], relationships: [{ start, end, type, properties }],
indexes }`, and with history it is format 2 (`format: 'smaltcy-graph', version: 2, history: { base, commits }`)
(`src/engine/io.ts`, `src/datasets/history.ts`).

**Fixed and hand-scripted graphs** (`src/datasets/index.ts`):

| Dataset | Labels | Relationship types (properties) | Node properties | Size | History | Index |
|---|---|---|---|---|---|---|
| `social()` | `Person` (12, computing pioneers), `City` (5), `Topic` (5) | `LIVES_IN` (12), `KNOWS {since}` (14), `LIKES` (13) | `name`, `born` | 22 nodes, 39 relationships (counted from source; the docs show 39 rows) | Loaded as one commit in the playground | `Person.name` |
| `family()` | `Product:Engine`, `Product:Language`, `Product:App`, `Product:Kit`, `Plugin`, `Platform`, `Role` | `BUILT_ON`, `USES`, `EXTENDS`, `RUNS_ON`, `WORKS_IN` | `name`, `line` | 16 nodes, 25 relationships (counted; the docs show 25 rows) | — | — |
| `metro(lines = 8, stationsPerLine = 30, seed = 7)` | `Line`, `Station` | `ON`, `CONNECTS {line, minutes}` (stored both ways) | `name` (syllables), `x`, `y` on a 40×40 grid | 8 lines; at most 240 stations (lines share cells; the playground says "~240"); 240 `ON`; 158 `CONNECTS` rows with `id(a) < id(b)` in the docs, and each is stored with its reverse, so 316 `CONNECTS` (counted) | — | `Station.name` |
| `network(people = 2000, seed = 42, { history })` | `Person`, `City` (8) | `LIVES_IN`, `KNOWS {since: 2000–2025}` | `name` (`'Bo 1'`…), `community` 0–5, `age` 18–77 | people + 8 nodes. At 20,000 people: **20,008 nodes and 60,025 relationships** (`docs/research/benchmarks.md`). The docstring says "5,000 people make about 25,000 relationships"; **Assumption:** the 20,000 figure implies about 3 per person, so about 15,000 | Optional: a commit for the cities, then one per person an hour apart from 2025-01-01 | `Person.name` |
| `ontology()` | `System`, `Dataset` (some also `PII`), `Flow`, `Team`, `Dashboard` | `STORED_IN`, `OWNS`, `READS`, `WRITES`, `SHOWS` | `name`, `kind`, `rows`, `schedule`, `status` | 26 commits by 4 authors from 2026-05-04 over about six months; 7 nodes at version 3 and 24 at version 13 (docs). 31 nodes at the end (counted from source) | Always: built commit by commit with deletes, renames, label adds and property updates | `Dataset.name` |

How `network` grows: preferential attachment (80% of picks from a list of past endpoints), 6 communities, and an 85%
preference for one's own community.

**"Real-world shapes"** (`src/datasets/real-world.ts`): each takes `(size = 1000, { seed = 7, history })`, is "made in
the order the real thing would grow", and with history gives one commit per growth step.

| Generator | Shape | Labels | Relationship types (properties) | Node properties | Growth starts |
|---|---|---|---|---|---|
| `orgChart` | A deep tree: a CEO, 8 weighted departments, managers splitting headcount | `Employee` | `REPORTS_TO` (n − 1), `MENTORS` (about 2%, across departments) | `name`, `title`, `department`, `level` (≥4 levels at 1,000), `hired` (year) | 2014, hire by hire |
| `packages` | A few huge hubs: preferential attachment, 90% from popular packages | `Package` | `DEPENDS_ON` | `name`, `version`, `category` (8), `license` (80% MIT) | 2015 |
| `airline` | Hub and spoke: round(0.8·√n) hubs, at least 6; small airports have 1–2 routes | `Airport`, `Airport:Hub` | `ROUTE {airline, km}` | `name`, `code`, `region` (6), `hub`, `lat`, `lon` | 2000 |
| `powerGrid` | A sparse mesh on a grid, growing from the centre; about 3% extra plant nodes | `Substation`, `Plant` | `LINE {kV, km}`, `FEEDS` | Substation: `name`, `operator` (5), `x`, `y`, `kV`; Plant: `kind`, `MW` | 1965 |
| `gitHistory` | A long main line with branches that fork and merge (90% merge) | `Commit`, `Commit:Merge` | `PARENT` (1 or 2 per commit) | `name`, `hash`, `message`, `author`, `branch`, `kind` | 2021-03 |
| `supplyChain` | Five tiers, shares 6/14/8/10/62%, 12 cities, local suppliers preferred | `Supplier`, `Manufacturer`, `Factory`, `Warehouse`, `Store` | `SUPPLIES {product, leadDays}` (only one tier down) | `name`, `tier`, `city` | 2010 |
| `microservices` | Team clusters: teams = clamp(round(n/25), 3, 64); calls across teams under 10% | `Service`, `Service:Gateway`, `Database` | `CALLS {rpm}`, `USES` | `name`, `team`, `language`; Database `engine` | 2019 |

The index key of each shape is `Employee.name`, `Package.name`, `Airport.code`, `Substation.name`, `Commit.hash`,
`Store.name` and `Service.name` respectively.

What `test/datasets-shapes.test.ts` holds each to:

- the size asked for, give or take 6% (the grid's plants), at 50 and 1,000;
- the same JSON for the same seed;
- no isolated nodes;
- each shape's own invariant: a tree; a hub over 100 dependents and most packages with none at 2,000; hubs under 50
  and small airports with at most 2 routes; LINE degree at most 8; one root commit and at most 2 parents; SUPPLIES one
  tier down; cross-team calls under 10%;
- 100,000 nodes each in under 3 s;
- with history at 300 nodes, more than 250 commits, and `AT VERSION 10` works.

**Fixtures in tests** (`smaltcy/test/helpers/`):

- `SOCIAL` in `graphs.ts`: 7 nodes (five `Person`, one of them `Person:Admiral`, and two `City`) with a `langs` list
  property; 4 `LIVES_IN`; 5 `KNOWS {since}`. It is the graph of all read cases.
- `socialStores()`: the same graph in memory, in CSR, and as a past version.
- `randomGraph(n, m, seed)`: an LCG random graph with labels A and B, types X and Y, properties `i`, `g`, `w`.
- `read-cases.ts`: 59 read cases. `write-cases.ts`: 14 write cases (both counts as ADR 0004's Consequences give them).
- `history-cases.ts`: `randomSteps(seed)` (random creates, sets, deletes, failing transactions) and an `EVOLVING`
  history.

**Docs and playground loading:**

- Every ```` ```cypher ```` fence runs on a dataset named by `dataset=…` (default `social`): 221 fences
  (`docs/.vitepress/theme/cypher.ts`).
- Fences per dataset (counted): `ontology` 20, `empty` 16, `network` 4, `metro` 4, `family` 3, one each for the seven
  shapes; the rest default to `social`.
- The worker generates the dataset on request (`client.dataset({ name, size, history })`; `src/worker/handler.ts`) and
  reloads it when a write changed it.
- Docs sizes: network 2,000; shapes 300; ontology loaded with history (`cypher.ts`).
- The playground: social, family, metro, ontology, network 5,000 and network 20,000, all loaded with history
  (`docs/.vitepress/theme/components/Playground.vue`).
- The tech demo draws 50 to 100,000 nodes, with 8 datasets, each with queries and searches tested at 50 and 1,000
  (`docs/demo.md`, `docs/.vitepress/theme/demo-datasets.ts`).
- Printed results are tested (`test/docs-examples.test.ts`; `UPDATE_DOCS=1` rewrites them).

### 4.5 Benchmarks

- **`npm run bench`** (`bench/run.ts`): `bench/queries.ts`'s 19 queries on `MemoryStore` and `CsrStore` over
  `network(20000)` (20,008 nodes, 60,025 relationships). The queries: seek by name; 1, 2 and 3 hops, undirected and
  directed; 2 hops to a label; 2 hops with a relationship filter; variable length 1..3 distinct; four shortest paths
  (adjacent, 5 hops, none directed, none at all); label scan with a filter; small label with and without a filter;
  group by city; all relationships; bounded triangles. Both stores must give the same rows.
- **History benchmark:** `network(10000, 42, { history: true })`, 10,001 versions: open a version, diffs, `commits()`,
  `AT VERSION` (`docs/research/benchmarks.md`, "History").
- **`npm run bench:smaltdb`** (`bench/smaltdb.ts`; `BENCH_ENTRY=bench/writes.ts` for 9 write cases such as create,
  set, merge and delete of 1 or 1,000; `bench/vary.ts` for statements that differ each time, with the value as a
  literal and as a parameter): the same graph on smaltcy and on smaltdb. Rows and counts must agree. The ratio is
  smaltdb's time over smaltcy's.
- **Method:** engines take turns in rounds; an engine's time is its lowest round median; the ratio is the median of
  paired rounds (`docs/research/benchmarks.md`, "Method").
- **The bar for switching** (the owner, 2026-11-19 to 21): smaltdb at least as fast on every query and write at 20,000
  people, memory against memory, including statements that differ each time (ADR 0004, "The bar for switching").
- **Latest standing** (2026-11-24, `docs/research/benchmarks.md`, "A statement told from its text"):
  - with a varying literal, 19 of 23 are under the bar;
  - still over: create 1 node 1.53–1.57x, create 1,000 nodes 1.44–1.51x, set 1,000 properties 5.27–5.54x, delete
    1,000 nodes 1.44–1.50x;
  - every read with the same text is well under (0.09x–0.51x).
- **What this means for the dataset:**
  - the 20,000-person network must stay reproducible bit for bit, since it is the switching bar;
  - the benchmarks need lookup values that differ per statement: names that exist (`'Bo 1'`, `'Gus 6'`, `'Wen 1172'`,
    `'Ana 1500'`), pairs with a 5-hop path and with none, a small label (`City`, 8 nodes);
  - they need write targets: a scratch label (`Bench`).

### 4.6 Comparison oracles

- **Itself:**
  - the store conformance suite and the Cypher suites over every store (`test/store-conformance.test.ts`; "a
    differential test, which runs the same queries on random graphs in every store", `docs/reference/stores.md`);
  - smaltcy's engine against smaltdb (`test/smaltdb-differential.test.ts`: every read case on both; a case the
    compiler can't compile is refused, "never answered differently");
  - the history suites on both (`test/smaltdb-history.test.ts`).
- **No external oracle:** no Neo4j, Memgraph, Kùzu, NetworkX or openCypher TCK anywhere in the repository (grep).
- **Input format for all of them:** GraphJSON, or Cypher `CREATE` text (`SOCIAL`). smaltdb is loaded through
  `graphTablesFor(data)`, `schemaStatements` and `loadStatements` (`src/smaltdb/schema.ts`), which need relationship
  `id`s when `id(r)` must agree.

### 4.7 What smaltcy needs from the dataset

- **Graphs of every shape its datasets already cover:** a deep tree (org chart), a scale-free graph with hubs
  (referrals, package-like dependencies), hub and spoke (distribution lanes), a sparse mesh (geography or roads),
  chains that fork and merge (versions or lineage), tiers (supply chain), clusters with few bridges (co-purchase
  communities).
- **Skewed degree:** hubs over 100 at S and over 1,000 at L (**Assumption** for the second), and many leaves.
- **Cycles and triangles**, for the bounded triangles benchmark, and pairs with several equal shortest paths
  (`allShortestPaths`, and smaltdb returning another one than smaltcy).
- **No-path pairs**, both directed and undirected.
- **Self-loops, parallel relationships, and multi-label nodes:** **Assumption** that the dataset includes a few; the
  compiler has rules for each (a self-loop read once; uniqueness within a MATCH).
- **History:** a graph that grows with dated commits (author, message), including deletes, renames, label changes and
  property updates, like `ontology()`. At M, at least 10,000 versions (the history benchmark).
- **Temporal edges:** `valid_from`/`valid_to` as **plain properties**, as ISO text or epoch ms, since Cypher here has no
  temporal type. History covers "as known on"; the properties cover "valid when".
- **Unicode names** that exercise the UTF-8 against UTF-16 ordering difference: characters above U+FFFF (emoji) and in
  U+E000–U+FFFF.
- **Relationship properties used in filters** (`r.since >= 2013`) and in sums along paths (`[r IN rs | r.minutes]`).
  There is no `reduce`, so sums happen client-side or through `UNWIND` plus `sum`.

### 4.8 Concrete asks for smaltcy

- Each graph view as a **generator with the smaltcy signature** `(size, { seed, history }) => GraphJSON`, with no
  dependencies, so it can live in `@smaltworks/smaltcy/datasets` (or a family package the worker imports), be called by
  name in the worker, and appear in `DATASETS` and `DATASET_SIZE` (`docs/.vitepress/theme/cypher.ts`).
- **Properties restricted to the storable kinds:** no maps; lists only of scalars; dates as ISO text or numbers.
- **History as GraphJSON v2** with explicit commit times, plus a replay order for smaltdb, where times will be
  `Date.now()`.
- **Stable, documented lookup keys** per graph for the benchmarks and the docs (names that exist, pairs at known
  distances, pairs with no path).
- **An `id` on each relationship** in the GraphJSON, so `id(r)` agrees across engines (ADR 0004, Relationships).

### 4.9 Gaps a dataset should not depend on today

Weighted shortest paths; algorithms (PageRank, components, centrality, communities) other than through precomputed
"truth" properties; temporal and spatial Cypher types; map properties; `CALL`; `LOAD CSV` (data must arrive as
GraphJSON or `CREATE` text); `commits()`, `history()` and paths under `AT VERSION` once on smaltdb.

---

## 5. Engine facts that bind all four languages (smaltdb)

These come from smaltdb's records but decide what the dataset can express in every language.

| Fact | Consequence for the dataset | Source |
|---|---|---|
| Types: `int`, `real` (NaN), `num`, `text`, `blob`, `bool`, `date`, `datetime` (µs, no zone in the type), `time`, `duration`, `list<T>`, `struct<…>`, `map<text, V>`, `any` | One canonical schema in these types. SQL sees `date`/`list`/`struct`/`map` as text or JSON text, and `bool` as 0/1 | `smaltdb/docs/adr/0018-…`, `0019-dates-and-times.md`, `0020-…`, `0038-map-type.md`; `smaltts/docs/DESIGN.md` §5.1 |
| `datetime` is fast from 1685 to 2255; outside that range it becomes a bigint, "exact, slower" | **An open-ended `valid_to` of 9999-12-31 takes the slow path.** NULL as the canonical open end, with a sentinel variant as an edge case | `smaltdb/docs/adr/0019-dates-and-times.md` §1 table |
| A zone is a value (IANA name, `UTC`, or offset), resolved through `Intl`; the engine has no time zone database | Per-row zones are idiomatic. Results depend on the host's tz data (**Assumption:** pin the expected outputs to a tz-data version, or avoid zones whose rules changed recently) | ADR 0019 §2 |
| History is opt-in per table or graph, system time only, with methods `versions` and `log`; local row tables only (not columnar, materialized views or external tables); `forget` drops old versions | History scenarios need row-storage tables. Valid time must be modelled as columns | ADR 0033 §3; `smaltql/test/m8-history.test.ts` |
| Commit time is `max(Date.now(), previous)` and cannot be supplied | A generated history cannot be replayed with its historical times; only order and ids. `known_from`/`recorded_at` must be data | `smaltdb/src/engine/storage/pager.ts` (`nextCommit`); smaltcy ADR 0004 |
| Property graphs over tables: a node table (id plus `props map<text, any>`), a label index, an edge table per type, made on first use; the engine keeps the invariants for writes from any language; SQL sees the same tables | A dataset's graph could be loaded once and read by SQL and Cypher alike (**Assumption:** once smaltcy's switch lands) | ADR 0033 §2, ADR 0040–0042 |
| Columnar row groups of 8,192 rows with zone maps; morsel-parallel aggregates on parallel readers; spilling for sorts and hash aggregates | Fact tables need size and time clustering to show the benefit | `smaltql/docs/guide/analytics.md`; ADR 0010 |
| Target sizes "up to about 1 GB" | XL should approach but not exceed that (**Assumption**) | `smaltdb/docs/research/graph-on-plans.md` §3 |
| Plugins: CSV, TSV, JSON and NDJSON (`@smaltdb/io`); files, HTTP, S3, Azure, globs and Hive partitions (`@smaltdb/external`); Parquet (`@smaltdb/parquet`; maps stay lists of structs for now). Excel later (M8.4) | The raw file forms the languages can read | `smaltworks/CONTEXT.md`; `smaltdb/docs/ROADMAP.md`; ADR 0038 §5 |
| UDFs from plugins, `predict()` first | A churn-like target with feature columns pays off in all four languages | ADR 0036 |

---

## 6. Cross-cutting: what the unified dataset needs

### 6.1 Hard constraints

1. **TypeScript only, no outside code, and no outside data.** The family's goal is "small data in the browser … in a
   common language: TypeScript" and "ask before adding outside code" (`smaltworks/CONTEXT.md`;
   `smaltworks/context/session-rules.md`). smaltcy's datasets set the precedent of no outside data.
2. **Generators run in the browser.** Plain ES modules with no Node APIs: smaltcy generates in a Web Worker,
   smaltts and smaltdf test in three browsers, and the site kit loads "the engine … from the site's own copy and never a
   CDN" (`smaltworks/STANDARDS.md`, Documentation rule 7).
3. **Deterministic for a seed and size, bit for bit,** with a named PRNG (smaltcy uses xorshift32; its tests use LCGs).
   Printed docs results are checked in CI in all three playground repositories.
4. **No SQL in the smaltdf or smaltts paths** (their own rules). Loaders must be per language: SQL text for smaltql;
   frames and typed arrays for smaltdf; specs and rows for smaltts; GraphJSON or generators for smaltcy. All of them
   can also come through plan statements, as `smaltdf/test/helpers/db.ts` does.
5. **The same answer in every language and storage** where the semantics agree: SQL against smaltdf (the Plan tab's
   "One query, every language"), row against columnar, in process against the worker, MemoryStore against CsrStore
   against smaltdb. Where semantics differ (integer overflow, NULL ordering, `rank` default, asof ties), the dataset's
   expected results must say which language they belong to.

### 6.2 Shapes and who needs them

| Shape | SQL | df | ts | cy | Why (evidence) |
|---|---|---|---|---|---|
| Star schema: facts plus dimensions, including a date dimension | ✓ | ✓ | ✓ | | Joins, GROUP BY, windows, PIVOT, MVs, columnar (sections 1.6, 2.6) |
| Normalized OLTP with foreign keys | ✓ | | ✓ | | FKs enforced by default in SQL; FKs, CHECKs and keys in specs and diffs |
| Hierarchies: org, category, BOM, geography | ✓ (`WITH RECURSIVE`) | | ✓ (`iterate`) | ✓ (var-length) | ADR 0022, DESIGN §7, Cypher patterns |
| Scale-free graph with hubs | ✓ (recursive) | | | ✓ | smaltcy `packages`/`network` tests: a hub over 100 |
| Temporal edges and rows (`valid_from`/`valid_to`) | ✓ (range and ASOF joins) | ✓ (`joinAsof`) | ✓ (asof) | ✓ (properties) | No valid-time support anywhere (section 5) |
| As-known-on history (commits) | ✓ (`FOR SYSTEM_TIME AS OF`) | | not yet: smaltts's `src/` and `REFERENCE.md` have no `history` table option and no `asOf` scan, only asof joins (grep) | ✓ (`AT VERSION`/`AT TIME`) | ADR 0033 decision 14 ("every language" reads the past) |
| Nested columns: lists, structs, maps | read as JSON text | ✓✓ | ✓ | lists only | ADR 0020, 0031, 0038 |
| Wide tables (100–500 columns) | ✓ (UNPIVOT, PIVOT) | ✓ (unpivot) | ✓✓ (500-column checker) | | smaltts M2 |
| Time series at second or µs grain, many zones | ✓ | ✓ | ✓ | | dt and dates functions; DST cases |
| Text: names, reviews, messages | ✓✓ (regex, LIKE, printf) | ✓ (contains, case) | | ✓ (STARTS WITH, `=~`, split) | — |
| Files with quirks: CSV, NDJSON, JSON, Parquet, partitions | ✓ (`read_*`) | (via tables) | ✓ (external tables) | | smaltql docs examples; smaltdb-parquet fixtures |
| Schema versions over time | ✓ (ALTER TABLE) | | ✓✓ (diff, change-set files) | | smaltts M3–M4, ADR 0023 decision 19 |

### 6.3 Edge cases to plant on purpose

- **NULLs:**
  - nullable FKs (online orders with no store, guest orders with no customer, an employee with no department);
  - NULL group and sort keys;
  - NULL against empty lists (they differ in `unnest` and `explode`), NULL list elements, NULL structs and NULL
    struct fields;
  - many NULLs in a UNIQUE column.
- **Numbers:**
  - money in integer cents;
  - whole-number reals (smaltql's "integral REALs can become INTEGERs"; smaltdf's whole numbers inferred as `int`);
  - integers beyond 2^53, and one at 2^63−1 for overflow under strict arithmetic (smaltdf, and smaltcy on smaltdb);
  - NaN, `-0.0` (written and read back differently by the two Cypher engines), division by zero.
- **Text:**
  - accents and non-ASCII case (`É`, `Ä`: NOCASE folds ASCII only);
  - trailing spaces (RTRIM);
  - case-variant duplicates (NOCASE grouping shows the first spelling);
  - characters above U+FFFF and in U+E000–U+FFFF (ordering differs between the two Cypher engines);
  - commas, quotes, semicolons and newlines inside fields; a Latin-1 file; values longer than about 2 KB, which cannot
    be index keys in SQL.
- **Time:**
  - the leap day 2024-02-29; 1969-12-31 and other pre-epoch dates; year and DST boundaries;
  - an ambiguous local time (clocks back) and a nonexistent one (clocks forward) in the stores' zones;
  - µs fractions; per-row zones including a +05:30 zone;
  - dates outside 1685–2255 (the engine's slow path), for instance a sentinel 9999-12-31 and a founding date of 1048
    as in `fn-cities.parquet`.
- **Ties and order:**
  - equal sort keys; duplicate keys for `unique` first or last and DISTINCT ON;
  - equally near asof keys (the `nearest` tie differs from Polars);
  - several shortest paths of the same length;
  - groups whose first appearance differs from value order (pivot column order).
- **Graphs:** hubs, leaves, isolated nodes (and, in a separate variant, none), cycles, triangles, self-loops, parallel
  relationships, multi-label nodes, pairs with no path.
- **Bad data, only in the raw feeds and never in the clean truth:** FK orphans (SQL refuses them by default),
  duplicated keys, a renamed column on a known day, a type drift (a number column that starts receiving text), late
  rows, a cycle in a hierarchy feed.

### 6.4 Size tiers, mapped to what each language stresses

The numbers anchored to a source are facts; tier boundaries are **Proposals**.

| Tier | Proposal | Anchors in the repositories |
|---|---|---|
| **XS** (unit tests, ms) | ≤ 10 rows per table, ≤ 30 nodes per graph; a superset of the shared customer/product/sale | Comparison tables of 2–6 rows (`smaltdf/compare/cases.ts`); `SOCIAL`, 7 nodes (`smaltcy/test/helpers/graphs.ts`); smaltcy `social()`, 22 nodes / 39 relationships |
| **S** (docs, demos, CI) | Hundreds to a few thousand rows per table; 300–2,000 nodes per graph; a year of days | smaltcy docs at 300 (shapes) and 2,000 (network); smaltql's columnar example of 20,000 rows (`analytics.md`); smaltcy shape tests at 1,000 |
| **M** (benchmarks) | 20,000 customers; about 60,000 edges in the referral or knows graph; 10,000 history versions; about 1M order lines | The switching bar at `network(20000)`, 20,008 nodes / 60,025 relationships; history at 10,001 versions; smaltdb ADR 0010's 1M rows × 5 columns |
| **L** (stress) | 100,000 nodes per graph; about 10M event rows | smaltcy's tech demo and the "100,000 nodes each, quickly" test (< 3 s per generator) |
| **XL** (limits) | Approaching 1 GB per database | smaltdb's stated target of "up to about 1 GB" |

Where each language feels a tier:

- **SQL:** zone maps (needs several 8,192-row groups); spilling past `work_mem`; morsels on Chromium readers;
  recursive CTE depth on deep hierarchies; recursion that grows fast on dense or cyclic graphs (`UNION ALL` with no
  stop).
- **smaltdf:** typed-array transfer (millions of numbers); `groupBy` and `join` without order; pivot width.
- **smaltts:** a 500-column spec; rebuild copies on large tables; `swap` loads.
- **smaltcy:** 3 hops (13,076 rows at 20,000 people); shortest path with no path (searches everything);
  `allShortestPaths` on dense graphs; `OPTIONAL MATCH` doubling the plan on smaltdb; history of 10,000+ versions.

### 6.5 How a docs page or playground loads a tiny slice

| Language | Today's mechanism | What the dataset must ship |
|---|---|---|
| smaltql | SQL text in visible examples or `<!-- docs:setup … -->`, run into a fresh in-memory database each Run; file pages have playgrounds off; tests register `docs/examples/*` as `file:` | A per-tier SQL script, and XS slices small enough to paste or hide in `docs:setup` |
| smaltdf | `frame({…}).createTable(db, …)` as plain JS/TS statements; `docs:setup` supported | XS slices as `frame({…})` literals, with explicit real types |
| smaltts | No playground; REFERENCE examples run in tests | Specs and rows as code |
| smaltcy | A generator name resolved in the worker (`client.dataset({ name, size, history })`), or `dataset=empty` with `CREATE` text | Generators added to `DATASETS` with sizes; a `CREATE` script for XS |

### 6.6 Exports the oracles need

| Export | For | Notes |
|---|---|---|
| SQLite-dialect SQL scripts | sqllogictest-style checks, SQLite WASM and `node:sqlite` differentials | Dates as ISO text, lists as JSON text, booleans as 0/1, FK-ordered |
| CompareTable JSON (`{ columns: [name, type][], rows }`) | smaltdf's Polars harness | Types `int`, `real`, `text`, `date`, `datetime`; tagged big integers and non-finite reals |
| Parquet (all types, nested, maps, row groups, codecs, Hive partitions) | smaltql `read_parquet`, smaltts external tables, Polars, DuckDB | smaltdb-parquet writes its fixtures with pyarrow. **Assumption:** a TypeScript Parquet writer does not exist in the family; whether to build one, or keep pyarrow-made fixtures, is a decision |
| CSV, TSV, NDJSON, JSON arrays | `@smaltdb/io` readers | The quirks of `smaltql/docs/examples/` |
| GraphJSON v1 and v2 | smaltcy's stores, its smaltdb loader, the renderer and timeline | Relationship `id`s; history with times, authors and messages |
| Cypher `CREATE` text | `dataset=empty` pages and tests (`SOCIAL`) | — |
| Canonical result checksums | Cross-engine checks | smaltdb's `canon()`: numbers to 9 significant digits, rows sorted |

### 6.7 Concrete asks: tables, graphs and scenarios

**Proposal.** Names are suggestions.

**Clean truth tables (canonical engine types):**

- `dim_date(date, year, quarter, month, iso_week, weekday, is_holiday, country)`
- `geo_country`, `geo_region`, `geo_city(id, region_id, name, lat, lon, tz, currency)`
- `org_unit(id, parent_id, name)`; `employee(id, manager_id, org_unit_id, name, title, hired, left, salary_cents)`;
  `employee_role(employee_id, title, org_unit_id, valid_from, valid_to)`
- `category(id, parent_id, name)` with uneven depth
- `product(id, sku, name, category_id, launch_date, discontinue_date, lifecycle, list_price_cents, attrs struct<color text, size text, weight_g int>, tags list<text>)`;
  `product_price(product_id, valid_from, valid_to, price_cents)`
- `part(id, name)`; `bom(parent_id, child_id, qty, valid_from, valid_to)`, a DAG with shared parts
- `plant(id, city_id, opened, closed)`; `plant_capability(plant_id, product_id, valid_from, valid_to, capacity_per_day)`
- `supplier(id, tier, city_id)`; `supply_contract(supplier_id, part_id, plant_id, lead_days, price_cents, valid_from, valid_to)`
- `store(id, city_id, format, opened, closed, tz)`; `dc(id, city_id)`; `lane(dc_id, store_id, km, days)`
- `customer(id, name, city_id, signup, churned_on, referred_by, age, spend_cents, tenure_days)`, which matches ADR
  0036's `predict('churn', age, spend, tenure)` example
- `order(id, customer_id NULL, store_id NULL, channel, ordered_at datetime UTC, currency)`;
  `order_line(order_id, line_no, product_id, qty, unit_price_cents, discount_cents, promo_id NULL)`
- `return(order_id, line_no, returned_at, reason text)`; `shipment(order_id, dc_id, carrier, shipped_at, delivered_at)`
- `promotion(id, name, start_on, end_on, pct, products list<int>)`
- `fx_rate(currency, at, rate)`
- `inventory_snapshot(dc_id, product_id, day, on_hand)`
- `web_event(session_id, customer_id, ts, kind, page, props map<text, any>)`, time-clustered for columnar storage
- `review(product_id, customer_id, stars, text)`
- `product_features`: a wide table of 500 columns

**Truth that languages cannot compute yet:**

- PageRank, components and communities on the graphs, as columns or properties (for future `loop` work);
- precomputed GROUPING SETS rollups (for when SQL gets them);
- weighted shortest-lane answers.

**Graph views:**

- `(:Supplier)-[:SUPPLIES {part, leadDays, from, to}]->(:Plant)-[:SHIPS_TO]->(:DC)-[:STOCKS]->(:Store)`
- `(:Product)-[:CONTAINS {qty}]->(:Part)-[:CONTAINS {qty}]->(:Part)`, the bill of materials
- `(:Employee)-[:REPORTS_TO {from, to}]->(:Employee)`, `[:MENTORS]`
- `(:Category)-[:CHILD_OF]->(:Category)`, `(:Product)-[:IN]->(:Category)`
- `(:Customer)-[:REFERRED {at}]->(:Customer)`, with preferential attachment and hubs
- `(:Product)-[:BOUGHT_WITH {count, lift}]-(:Product)`, with communities and triangles
- `(:Store)-[:IN]->(:City)-[:IN]->(:Region)-[:IN]->(:Country)`, `(:DC)-[:LANE {km, days}]->(:Store)` (hub and spoke)
- A pipeline-lineage graph over months: systems, datasets, flows, teams, dashboards; `ontology()`'s pattern, as
  commits.

**History:**

- every graph with growth commits (GraphJSON v2);
- one relational table with a commit script;
- a schema series v1…vN with change-set files.

**Scenarios, keyed to features:**

| Scenario | SQL | smaltdf | smaltts | Cypher |
|---|---|---|---|---|
| Price in effect at order time | ASOF JOIN, or a range join on validity | `joinAsof` | asof join | — |
| Latest status per order | DISTINCT ON | `unique({ keep: 'last' })` | `distinct({ keep })` | — |
| Monthly revenue by region | PIVOT with constant months | `pivot` | `pivot` | — |
| Parts explosion with quantities | `WITH RECURSIVE` multiplying `qty` | — | `iterate` | `CONTAINS*`, quantities summed client-side |
| Chain of command | Recursive CTE | — | `iterate` | `REPORTS_TO*` to level 0 |
| Sessions and running totals | LAG and SUM OVER | `shift`, `cumSum().over` | `window` | — |
| Top-N per group | `rank()` in a subquery (no QUALIFY) | `rank().over` then `filter` | `window` then `filter` | `ORDER BY` + `collect` + slice |
| Basket analysis | `unnest(tags)`, self-join | `explode`, `implode` | `explode` | `BOUGHT_WITH` triangles |
| Local hour of sale | `to_zone(ordered_at, tz)` per row | `dt.toZone(col('tz'))` | `fn.to_zone` | — |
| The table as known last week | `FOR SYSTEM_TIME AS OF COMMIT n` | — | not yet (no `asOf` scan or `history` option in smaltts) | `AT VERSION n` |
| A feed's column renamed | `ALTER TABLE … RENAME` | — | `renamedFrom`, then diff, apply and a saved file | — |
| Churn score | `predict('churn', …)` when the UDF lands | (UDF) | (UDF) | — |
| Supplier reach in four hops; shortest lane; referral hubs | Recursive CTEs | — | `iterate` | `[:SUPPLIES*4]`, `shortestPath`, `degree()` |

### 6.8 What a list of "relational databases, graph database, B-tree and tree structures, notebooks, BI" misses for these repositories

1. **A dataframe language with Polars-checked semantics.** Order guarantees (`maintainOrder`), NULL against empty
   lists, nested types, strict overflow and per-row zones need data designed for them, and a CompareTable export.
2. **A typed schema language whose subject is change.** smaltts needs schema versions, declared renames, lossless
   against lossy conversions, view interfaces and saved change-set files: evolution of the schema, not only of rows.
3. **The difference between system time and valid time.** The engine has only system time, and its commit clock
   cannot be back-dated. Valid time must be modelled as data in every language.
4. **Time zones as values with DST traps**, and a reproducible tz database. **Assumption:** Intl data varies with the
   browser or Node version.
5. **Number semantics:** 64-bit integers against JS doubles (smaltcy), integral REALs, NaN, `-0`, money exactness.
6. **Unicode ordering and collations:** code points, UTF-8 bytes against UTF-16 units, ASCII-only NOCASE, no locale
   collations yet.
7. **Files as first-class inputs, with their quirks**, through plugins: CSV dialects, NDJSON, Parquet nested types,
   maps and partitions, and later Excel.
8. **Graph query semantics beyond storage:** path modes (trail), shortest-path ties, no-path pairs, weighted paths
   (unsupported), algorithms (none yet), history of a graph, and the switch from smaltcy's engine to smaltdb with its
   recorded differences.
9. **Statement-shape caching:** benchmarks with values that differ each time, which need key lists with known answers.
10. **Documentation as tests:** tiny, stable slices whose printed results are checked, in three playground runners
    with three loading mechanisms, and one (smaltql) without a rewrite mode.
11. **Cross-language parity checks:** the same question in SQL, smaltdf, smaltts and Cypher, with the plan each builds.
12. **Wide tables for editor and type-checker performance**, not only for query engines.

### 6.9 Questions only the owner can answer

These are not decided anywhere I read.

1. **Commit times:** should smaltdb accept a supplied commit time (for replaying generated history), or does "as known
   on" stay data-only? Either way it changes what `FOR SYSTEM_TIME AS OF TIMESTAMP` and `AT TIME` can test on the
   dataset. An engine change goes to smaltdb first (smaltfl `CLAUDE.md`, ADR 0001 §12).
2. **Where the generator lives:** a new family repository or package, or `@smaltworks/smaltcy/datasets` extended.
   smaltcy's datasets are a package entry point with no dependencies (`smaltcy/docs/guide/modules.md`; the
   dependency table in `test/modules.test.ts`).
3. **Parquet fixtures:** TypeScript-written, which needs a writer of our own, or pyarrow-written as today, an outside
   tool used at fixture time.
4. **Open-ended validity:** NULL or 9999-12-31 for `valid_to`, given the engine's slow path outside 1685–2255.
5. **Precomputed algorithm truths** in the dataset (PageRank, communities) before the engine has `loop`.
6. **Migrating the existing docs:** should the XS tier keep today's customer/product/sale exactly (no rewritten results
   in smaltql's about 638 fences), or replace it?

---

### Memory

None of this report comes from user memory. The memory server listed no notes for this session.
