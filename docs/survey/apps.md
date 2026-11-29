# Survey: the user tools, the shared kit and the site

What smaltbi, smaltnb, smaltui, smaltkit, smaltai and smalt-brand (plus a light pass over smaltty and StoneMind) have
for test, demo and doc data today, and what one unified, generated dataset for the smalt family would have to give them.

- **Date:** 2026-11-29. Read-only survey of shallow clones of each repository's `main`. No build or test script was run.
- **Paths** are relative to a folder of shallow clones of `github.com/stenhoor/<repository>` (each path starts with the repository's name).
- **Snapshots:** smaltbi `cde3155` (2026-11-24), smaltnb `3f42681` (2026-11-24), smaltui `42da5b6` (2026-11-24),
  smaltkit `4c92567` (2026-11-23), smaltai `506d43b` (2026-11-24), smalt-brand `0bec3aa` (2026-11-23), smaltworks
  `67057e5` (2026-11-24), smaltty `f7436d3` (2026-11-15), StoneMind `efee353` (2026-11-29). Context read from smaltdb-parquet
  `025ae9e`, smaltcy `54dedc2`, smaltgl `1355cfc`.
- **How to read it:** a plain statement is a fact, with the file it comes from. **Assumption:** marks what I did not
  confirm. **Proposal:** marks a recommendation: a judgement built on the cited facts, not a finding. Numbers I computed
  myself (row counts, distributions, gzip sizes) say so.
- **Not checked:** GitHub issues and open PRs. The GitHub tools in this session can reach only `stenhoor/smaltfl`
  ("Access denied … Allowed repositories: stenhoor/smaltfl"), so the roadmap below comes from the files in the clones.

---

## At a glance

| Repository | What it is | Status (source) | Data it has today | How it was made |
| --- | --- | --- | --- | --- |
| smaltbi | Report designer and viewer (BI) | 0.2.0, in development (`smaltbi/README.md`, `smaltbi/package.json`) | `examples/sales/`: a coffee & tea retailer star schema, 7 tables, 36,332 sales rows, 2021–2025, plus country shapes; Parquet and GeoJSON test fixtures | Seeded Node script `smaltbi/scripts/make-sample.mjs`; shapes from Natural Earth; Parquet fixtures copied from smaltdb-parquet (pyarrow) |
| smaltnb | Reactive notebooks | 0.0.1, early development (`smaltnb/package.json`, `smaltnb/docs/guide/status.md`) | `app/demo-data.ts`: one 2,000-row `orders` table made in the page; `examples/shop.sql` (8 rows); tiny inline test tables | Arithmetic in TypeScript, in the kernel worker |
| smaltui | Query workbench | 0.1.0, in development (`smaltui/package.json`, `smalt-brand/site/status.md`) | `envs/demo/`: a tea & coffee shop (17 products, 60 customers, 800 orders, 8 rates) and a 4,000-row Parquet file; smaltcy's `social` graph | Checked in, no generator in the repository; the Parquet file is smaltdb-parquet's pyarrow fixture |
| smaltkit | Shared components (grid, editor, charts, maps, graph, timeline, gpu, simd, manifest…) | 0.14.0 (`smaltkit/package.json`; the status page says 0.12.0) | No dataset. Tests use tiny inline arrays; the graph tests generate graphs with a seeded LCG | In-test generators |
| smaltai | AI router and agent | 0.0.0, phase 1 in development (`smaltai/package.json`, `smaltai/CLAUDE.md`) | None. Tests script server-sent events inline | In-test |
| smalt-brand | Brand, smaltworks.dev and the docs site kit (playgrounds) | (no version) | None of its own; defines how docs playgrounds get data (`docs:setup` markers, `dataset=`/`size=` attributes) | — |
| smaltty | smalt's TypeScript implementation | 0.15.0 in `package.json` (status page: 0.9.0) | A code corpus, not data (`smaltty/corpus/`) | Copied code and generated scripts |
| StoneMind | Go companion app (outside the family table) | Milestone 0 (`StoneMind/README.md`) | Go ontology seed and engine goldens | Its own |

## Key findings

1. **Three different "shop" datasets already exist and disagree.** smaltbi's generated coffee & tea retailer (36,332
   sales, 28 products, 600 customers, 17 stores), smaltui's checked-in tea & coffee shop (800 orders, 17 products, 60
   customers in other countries and currencies) and smaltnb's 2,000 arithmetic orders with four compass regions share
   a theme but no tables, keys or numbers (sections 1.2, 2.2, 3.2). A unified dataset would replace three things, not
   one, and could keep the coffee & tea story they already tell.
2. **The environment manifest is the family's shared packaging format.** `smaltkit/src/manifest.ts` says it is "one
   format for every smalt app, so a manifest written for one opens in another": `sql`, `sqlFile`, `import`
   (CSV, TSV, JSON, NDJSON, Parquet), `link`, inline `data` and `connection` steps. smaltui opens it with `?env=`,
   smaltbi's report `data.steps` is the same format (`smaltbi/src/core/types.ts`). smaltnb's page does not apply it.
3. **smaltnb's page cannot load files today.** Its engine worker registers only smaltql and smaltdf
   (`smaltnb/app/db-worker.ts`); no io, external or Parquet plugin. Its demo data is generated in the page
   (`smaltnb/app/demo-data.ts`); headless runs take SQL (`--init`) or a database file (`--db`).
4. **The family has no Parquet writer in TypeScript.** `@smaltdb/parquet` reads only (`smaltdb-parquet/README.md`,
   one source file `src/index.ts`), and every Parquet fixture in scope was written by pyarrow
   (`smaltdb-parquet/scripts/gen-parquet-fixtures.py`), on purpose, as "an independent writer". A dataset shipped as
   Parquet needs an owner decision on how it is written (section 9.12).
5. **Docs playgrounds rebuild their data on every Run.** The site kit's SQL runner opens a fresh in-memory database per
   Run and replays the page's setup (`smalt-brand/themes/vitepress/playground.ts`), and the setup is carried inline in
   the page's HTML. The kit already passes `dataset=` and `size=` attributes to runners, but only the Cypher runners use
   them (to load smaltcy's generated graphs in a worker). A named, in-worker generated dataset is the pattern that fits.
6. **smaltbi's sample is the existing "S" reference and its tests depend on it.** 1,711,102 bytes of `sales.csv`
   (357,319 gzipped, my measurement), loaded in memory by the live demo and by 14 unit-test files through
   `sampleSession()` (`smaltbi/test/helpers.ts`). Its e2e test hard-codes sample facts (Coffee and Tea above 320,000;
   the four category names). smaltui's e2e asserts 800 orders, 60 customers and 8 rates; smaltnb's asserts the order of
   the four regions.
7. **Size tiers have natural anchors in the code:** smaltbi's planned performance suite at 100k and 1M rows
   (`smaltbi/docs/ROADMAP.md`); 5,000-row caps on charts in smaltnb and on scatter in smaltbi; a 1,000-row first fetch
   in smaltui; 100,000 nodes in smaltkit's graph view; files over ~50 MB going to OPFS in smaltbi (planned).
8. **smaltai needs columns to withhold and answers to check.** Grants have four data levels and per-column exclusions
   (`smaltai/src/grants.ts`); the "statistics" level (counts, distinct counts, min, max, null rates) is specified but
   not built in `src/`. A dataset with marked sensitive columns, known statistics, text that looks like instructions,
   and a set of questions with known answers would let it be tested end to end.
9. **Reserved names exist:** `smalt_*` (smaltdb's system tables), `sqlite_*` and `__import_*` (hidden by smaltbi's
   introspection), `nb_*` (smaltnb's collected results), `smaltai_*` (smaltai's store). smaltbi refuses a measure whose
   name equals any field of its table, whatever the case (smaltworks `DECISIONS.md`, 2026-11-24).
10. **Precedents for generating in the page exist next door:** smaltnb's `seedDemo`, smaltcy's named sample graphs
    (loaded by `dataset=` in docs and smaltui), and smaltgl's `generate(name, size, seed)` in a worker with typed arrays
    and a list of sizes per generator, up to 10,000,000 rows (`smaltgl/src/datasets/generators.ts`). smaltcy and smaltgl each already have a
    supply-chain generator.

---

## 1. smaltbi: reports and business intelligence

### 1.1 What it is and where it stands

- A report designer and a viewer, as a static web app: CSV, JSON or Parquet files (or an OPFS database) become a
  smaltdb database, modelled with relationships and SQL measures, laid out on a canvas, and published as a static site
  (`smaltbi/README.md`). "A spiritual successor to Power BI and Tableau that lives entirely in the browser"
  (`smaltbi/docs/VISION.md`).
- **0.2.0, in development:** designer, viewer, semantic model, query compiler, 18 visual types, cross-filtering,
  drill down and through, themes and static publishing work end to end; 0.2 added the date table, time intelligence,
  conditional formatting, a stepped matrix, axis options, fixed page sizes and phone layouts (`smaltbi/README.md`).
  0.3 is partly done (plugins, maps, refresh, parameters, repeat, role-playing, many-to-many are ticked in
  `smaltbi/docs/ROADMAP.md`).
- SQL only: measures, calculated columns, filters and custom visual SQL are smaltql (SQLite's dialect); smaltdf is kept
  out on purpose (`smaltbi/docs/adr/0006-outside-code-smaltdf-pages-calendar.md`, decision 3).
- smaltai is pinned (`smaltbi/packed.json`) but not used in `src/` yet (grep finds it only in `scripts/fetch-packed.mjs`).
  The designer's changes were moved into shared functions for the agent (`smaltbi/src/core/edits.ts`,
  `smaltbi/test/edits.test.ts`).

### 1.2 Data today

**The sample: `smaltbi/examples/sales/`** ("Smalt Coffee & Tea — Sales", `report.json`; "Sample report over a small
retail star schema … Sample data only.").

Made by `smaltbi/scripts/make-sample.mjs` (`npm run sample`), "deterministic (seeded), sample data only": an LCG,
`seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0`, from seed `20261102`. The CSVs are checked in.

| Table (file) | Rows (header excluded) | Bytes | Columns | How it is drawn (`make-sample.mjs`) |
| --- | --- | --- | --- | --- |
| `sales` (`data/sales.csv`) | 36,332 | 1,711,102 (357,319 gzipped, my measurement) | `id, order_date, ship_date, customer_id, product_id, store_id, quantity, unit_price, discount` | Every day 2021-01-01 to 2025-12-31: `round((6 + rand·4) × season × growth × weekend)` orders; season = `1 + 0.35·cos((month−11)/12·2π)` (winter peak), growth `1 + d/700` (about 3.6× by the end), weekend ×1.25. Product weights Coffee 5, Tea 4, Accessories 2, Equipment 1. 30% online (else a store in the customer's country). Quantity 1/2/3/4/6, discount 0/5/10/20%. Online orders ship 2–6 days later, store sales the same day |
| `customers` (`data/customers.csv`) | 600 | 40,615 | `id, name, segment, city, country, region, joined` | Names from 20 first × 20 last names of computing pioneers (Ada, Lovelace, Hopper…); segment Consumer/Small Business/Corporate at 6:3:1; joined 2020–2024 |
| `products` (`data/products.csv`) | 28 | 1,194 | `id, name, category, subcategory, list_price, unit_cost` | Coffee (Beans 5, Ground 3), Tea (Green, Black, Herbal: 3 each), Equipment (Brewers 4, Grinders 2), Accessories (Cups 3, Filters 2); cost 45–65% of price |
| `stores` (`data/stores.csv`) | 17 | 1,150 | `id, name, city, country, region, channel, latitude, longitude` | 16 stores in 16 cities of 7 countries (US 4, Canada, Germany, France, UK, Japan, Australia 2 each), plus "Online Shop" with empty latitude and longitude |
| `tags` (`data/tags.csv`) | 5 | 62 | `id, name` | Organic, Fair trade, Gift idea, Bestseller, New |
| `product_tags` (`data/product_tags.csv`) | 36 | 183 | `product_id, tag_id` | A link table (many-to-many), drawn after everything else "so adding them left the rest of the data as it was" |
| `budget` (`data/budget.csv`) | 20 | 412 | `category, year, target` | A second fact at category × year grain: each year's target is the year before's revenue +15%, rounded to 1,000; 2026 has targets and no sales |

Distributions I computed from `sales.csv`: discount 0 on 28,101 rows, 5% on 3,626, 10% on 3,538, 20% on 1,067;
quantity 1: 20,084, 2: 9,950, 3: 3,911, 4: 1,679, 6: 708; 29.4% of rows are online. There are no NULLs apart from the
online store's coordinates.

**The sample report (`smaltbi/examples/sales/report.json`, 27,055 bytes),** counted with a script:

- 10 data steps: 7 imports, then 3 SQL steps that make `calendar` (one row per day, whole years around
  `sales.order_date`), `category` and `year` tables ("Make a table", for the relationships to non-unique columns).
- 11 relationships, including a role: `sales.ship_date → calendar.date` as "Ship date"; `budget` joins through
  `category` and `year`.
- 5 calculated columns (Year, Quarter, Year Quarter, Month, Line Revenue), 19 measures (Revenue, Budget target, Revenue
  vs target, Cost, Gross Margin, Margin %, Orders, Units, Active Customers, Avg Order Value, Discount Rate, Days to ship,
  four time-intelligence quick measures, a parameterised "Revenue next year", two year-filtered measures), 2 hierarchies
  (`sales` Year › Quarter › Month; `calendar` year › quarter › month_name › date), a date table (fiscal year from
  January, Monday weeks), one what-if parameter (Growth, 0–50%), one bookmark ("Europe only").
- 9 pages and 67 visuals: card 21, text 7, slicer 7, column 5, bar 5, table 5, matrix 3, donut 2, line 2, map 2, and one
  each of combo, parameter, treemap, scatter, heatmap, waterfall, gauge, area. **Not used: funnel, pie, image.** Four
  visuals repeat for each value of a field; three have conditional formatting; one page (Country detail) is a
  drill-through target on `customers.country`; no report or page filters.

**Shapes:** `smaltbi/examples/sales/countries.geojson` (27,078 bytes): "Natural Earth 1:110m Admin 0 countries (public
domain …), the sample's seven countries, coordinates rounded to 0.01 degrees; France without French Guiana"; properties
`name` and `iso`.

**Test fixtures (`smaltbi/test/fixtures/`):**

| File | Bytes | What it is | Used by |
| --- | --- | --- | --- |
| `sales-snappy.parquet`, `sales-gzip.parquet` | 61,609 / 41,082 | smaltdb-parquet's fixtures (identical md5), "written by pyarrow (4,000 rows: id, region, amount, day, note)" (`smaltbi/test/data-steps.test.ts`) | Import and link in Node (`test/data-steps.test.ts`) and in the browser (`test/e2e.mjs`), the plugin test |
| `parquet-report.json` | 947 | A report importing one file and linking the other | `test/e2e.mjs` |
| `regions.geojson` | 973 | Four rectangles: North America, Europe, Asia Pacific and an Antarctica with no data ("rough rectangle for tests, not a boundary") | `test/e2e.mjs` |

The pyarrow generator (`smaltdb-parquet/scripts/gen-parquet-fixtures.py`) writes `id` 0–3,999, `region`
`eu/us/apac/eu` repeating, `amount = i % 97`, `day = 2024-01-01 + i // 50`, and a 40-character `note`, in row groups of
500, as Snappy, gzip, zstd and uncompressed files.

**Also:** `smaltbi/examples/plugins/bullet.js` (2,785 bytes), an example plugin visual, run in the e2e test over
`sales-gzip.parquet`.

**How the tests use the sample.** `sampleSession()` (`smaltbi/test/helpers.ts`) imports every sample CSV into a fresh
in-process engine; 14 unit-test files call it (compile, conditional, datetable, drillacross, edits, links,
measurelang, model-correctness, modelview, notunique, parameters, roles, timeintel, valuetable). Several add contrived tables on
top: a second link table with a duplicated pair (`test/links.test.ts`), an extra relationship that makes a path
ambiguous (`test/model-correctness.test.ts`), a "Joined" role on `customers.joined` (`test/roles.test.ts`). The e2e test
(`test/e2e.mjs`, 128 lines that call `check(`) asserts sample facts such as "revenue above 320,000 is good" for Coffee and Tea
(line 362), repeat titles `Accessories,Coffee,Equipment,Tea` (line 620) and a "Europe" slicer chip (line 1282).

**In the docs and the site.** The quick start and the tutorial open the sample (`smaltbi/docs/guide/quick-start.md`,
`tutorial.md`; the tutorial's finished report is run by `test/docs.test.ts`); the agent guide's example report imports
`examples/sales/data/sales.csv` (`smaltbi/docs/guide/agents.md`); the site deploys `examples/` and publishes the sample
as `_site/sample/` (`smaltbi/scripts/site.mjs`).

**Stale numbers.** `smaltbi/docs/VISION.md` ("under 100 ms on the sample data (17k rows)") and
`smaltbi/docs/ARCHITECTURE.md` ("17k fact rows, four pages, ~40 queries") describe an older sample; the current one has
36,332 rows, 9 pages and 67 visuals (counted above).

### 1.3 What smaltbi needs from data

**The model it expects.**

- **A star or snowflake.** Many-to-one relationships from a fact table to its dimensions; the compiler joins outward
  from the fact table a query's measures pick, and refuses a table reachable by two active paths
  (`smaltbi/docs/adr/0009-many-to-many.md`, `smaltbi/docs/adr/0004-product-decisions.md` decision 9).
- **Relationships come free from declared foreign keys:** introspection reads `PRAGMA table_info` and
  `PRAGMA foreign_key_list` (`smaltbi/src/data/introspect.ts`), and the model falls back to those keys when the report
  lists none (`smaltbi/src/core/model.ts`, line 152). Otherwise the model view suggests them by naming: a column `x_id`
  (or `xid`) whose table `x`, `xs`, `xes` or `…ies` has a primary key, or else a column `id` (`suggestRelationships`,
  `model.ts`).
  An import that creates its table creates it with no keys, checks or foreign keys
  (`smaltdb-io/src/import-export.ts`, line 83), so a dataset loaded from files alone gets only the naming suggestions;
  a `schema.sql` step that creates the tables first is what brings the keys.
- **The three "many-to-many" shapes of ADR 0009,** all exercised by the sample or its tests: a link table (two or more
  relationships out, no measures, no numbers but keys: `product_tags`), two facts at different grains lined up by shared
  dimensions (drill-across: `budget` against `sales`), and a relationship to a non-unique column, which the model now
  detects and refuses with "Make a table" as the fix (`smaltbi/src/data/keys.ts`, `test/notunique.test.ts`).
- **Role-playing dimensions:** a relationship's `role` (order date and ship date on one calendar; `customers.joined`
  in the tests) (`smaltbi/src/core/types.ts`, `test/roles.test.ts`).
- **Measures** are arbitrary SQL aggregates that reference each other (`[Revenue] / NULLIF([Orders], 0)`), with
  `FILTER (WHERE …)`; totals are separate queries, so ratios and distinct counts stay right (`smaltbi/docs/VISION.md`).
  **No semi-additive calculation exists:** the time calculations are ytd, qtd, mtd, py, yoy, yoy%, pm, pq and rolling
  (`smaltbi/src/core/types.ts`, `TimeCalcKind`), and a grep for semi-additive, closing balance or last value finds
  nothing in `src/` or `docs/`.
- **Hierarchies are levels of columns in one table** (`Hierarchy.levels`, `types.ts`): a parent-child hierarchy
  (employee and manager, a bill of materials) must be flattened into level columns to drill.
- **Dates:** text columns holding ISO dates (`YYYY-MM-DD`) or date-times (`YYYY-MM-DD hh:mm`) are typed as dates by
  sampling `max()` of the first 64 rows (`introspect.ts`); a date table offers a fiscal year start in any month, Monday
  or Sunday weeks, and ISO weeks (`adr/0006`, decision 6; `test/datetable.test.ts`).
- **Geography:** the Map visual draws filled regions from a GeoJSON or TopoJSON file that is the report's own
  (`options.shapes`), matching a location column against a property (`key`, default `name`), and points by latitude and
  longitude, in Mercator or equirectangular projection (`smaltbi/docs/reference/visuals/map.md`). smaltkit also matches
  a feature's id, `NAME`, `iso_a2`, `iso_a3`, `code` (`smaltkit/src/maps.ts`, `featureKeys`) and counts rows "not on the
  map". The e2e test checks that the sample's store map colours "the stores drawn, not the online shop", the store
  with no coordinates (`test/e2e.mjs`, line 157).
- **What the visuals take** (`smaltbi/docs/reference/visuals/`): a KPI card takes a value, a target and a trend axis,
  and "good when" up or down (`card.md`); a funnel takes ordered stages (`funnel.md`); a gauge a target; a waterfall
  steps up and down; a heatmap two fields; a scatter two measures, a size and details; a treemap one or more levels;
  slicers come as list, dropdown, buttons, range or search (`slicer.md`); `repeat` makes up to 24 copies by default
  (`types.ts`). Default row limits: bar 50, table 1,000, scatter 5,000 (`smaltbi/docs/ARCHITECTURE.md`).
- **Parameters:** what-if values, number (min, max, step) or text (choices), used as `[@Name]` (`types.ts`,
  `test/parameters.test.ts`).
- **Filters:** `null` in a filter's values means blank (`smaltbi/docs/reference/format/filters.md`); top N; tuples for
  cross-filter selections; raw SQL. **Row-level security is not core:** server features, RLS included, are "a plugin or
  a wrapper environment, never core" (`smaltbi/docs/VISION.md`). A filter type has `locked` ("shown in the filter pane,
  but the user cannot change it", `types.ts` line 330); grep finds no other use of it in `src/`.
- **Report formats:** responsive pages or fixed sizes (16:9, 4:3, Letter, A4, custom), phone layouts, themes as token
  files with three built-ins, bookmarks, the view state in the URL, publishing as a static ZIP (`smaltbi/README.md`,
  `adr/0006`, `adr/0007-phones-responsive.md`).
- **Speed targets:** "interactions answer in under 100 ms on the sample data", measured in a performance suite that is
  planned (`VISION.md`); the 0.4 milestone plans "a performance suite with budgets (open, page switch, slicer click) at
  100k and 1M rows", canvas rendering for dense scatter and line charts, query batching and streaming
  (`ROADMAP.md`); canvas "for very dense marks (… tens of thousands of points)" (`adr/0002-rendering.md`). Large files
  are to be imported into OPFS by default above about 50 MB (`adr/0004`, decision 6; an open 0.3 item in `ROADMAP.md`).
  Neither e2e test nor unit test loads more than the sample (grep for large sizes finds none).

### 1.4 Roadmap to anticipate

From `smaltbi/docs/ROADMAP.md` unless noted:

- **0.3, still open:** incremental reload; materialized views as a "cache this table" switch; large files into OPFS by
  default; credentials for connections that need them (the viewer asks, keeps them in memory); multi-report sites with
  shared themes and data, and "Edit a copy".
- **0.4:** the performance suite at 100k and 1M rows; canvas for dense charts; query batching, result streaming,
  cancelation; worker-side caches.
- **0.5:** PDF and print layouts, PNG export; report-level tooltip pages; theme gallery and contrast checks;
  accessibility (keyboard navigation of marks, screen-reader summaries); **localization: number and date locale per
  report.**
- **1.0:** a stable report format with migrations; "a documentation site with the sample reports live" (plural).
- **The agent (smaltai):** report actions first (pages, visuals, filters, measures, calculated columns, relationships,
  reading the report and its tables), then data actions (queries within the grants, views stored in the report as
  `{ sql: 'CREATE VIEW …' }` steps), then the chat panel in smaltkit; report changes ask first until allowed
  (smaltworks `DECISIONS.md`, "smaltbi's actions for the agent", 2026-11-23 and 2026-11-24).
- **Plugins from other sites:** ADR 0008 stays proposed; "no app loads code from another site at run time" until the
  owner decides (smaltworks `DECISIONS.md`, "Running code from other sites: held open"; `DECISION-QUEUE.md`).

### 1.5 Concrete asks

*Proposals, each resting on the facts in 1.3.*

1. **A star with a snowflake arm and declared keys.** A `sales_lines` (or `order_lines`) fact with 8–12 foreign keys:
   order date, ship date, delivery date, return date (roles on one calendar), customer, product, store or channel,
   promotion, plant or warehouse that shipped, currency. Ship `schema.sql` with `PRIMARY KEY` and `REFERENCES` so
   relationships appear by themselves (`model.ts` line 152), and name keys `<table>_id` with plural tables so the
   naming suggestion also works for CSV-only loads.
2. **Hierarchies flattened in the dimensions:** product department › category › subcategory › product (4 levels);
   geography region › country › state/province › city › store (5 levels); calendar with a **non-January fiscal year**
   (say February or October) so the fiscal option means something; and **ragged** cases (a country with no states,
   a product with no subcategory) for the matrix's stepped layout. Ship parent-child tables too (employees and
   managers, a bill of materials) for smaltcy and smaltnb, with their flattened twins for smaltbi.
3. **Each ADR 0009 shape on purpose:** a link table (product tags, promotion-to-product) with one duplicated pair; a
   second and third fact at other grains (budget by category × month; daily inventory snapshots by product × store;
   web sessions by day × channel); one **non-unique trap** (a postal-code table that repeats codes across
   countries); and one optional relationship that makes a path **ambiguous** (store's region and customer's region
   through one `regions` table), as the tests build by hand today.
4. **An inventory snapshot fact** (stock on hand per day): its measures can't be summed over time. smaltbi has no
   closing-balance calculation (1.3), so this is a test of what it lacks, and a reason to plan one.
5. **Every visual a reason to exist:** a web funnel (sessions › product views › carts › checkouts › orders) for the
   funnel; returns, discounts and costs for a waterfall with negative steps; budgets for gauges and cards; lower-is-better
   KPIs (return rate, days to ship, stock-outs) for `goodWhen: "down"`; product images (generated SVG files or data
   URLs) for the image visual and grid thumbnails.
6. **Dimensions at every cardinality:** 3–6 values (segment, channel, order status) for buttons; 10–50 (category,
   country) for lists and repeat (≤ 24 copies); hundreds to thousands (products, cities) for dropdown and search; 10^4+
   (customers) for search slicers and top N.
7. **NULLs where they mean something:** untagged products, customers with no segment yet, orders not yet shipped (a
   NULL ship date), so "blank" shows in slicers and visuals (`filters.md`).
8. **Geography that matches its shapes:** each location column carries both a name and ISO 3166 codes (alpha-2 and
   alpha-3), shapes carry `name`, `iso_a2`, `iso_a3` properties (`featureKeys`), store, plant and warehouse points have
   latitude and longitude, and one deliberate unmatched location (online) stays. A second level of shapes (states or
   provinces of one or two countries) would show drill on a map.
9. **Parameters with a story:** a number (price change %, growth, discount depth) and a text parameter with choices
   (scenario: base, high, low; or reporting currency).
10. **Multi-currency:** prices in local currency and a daily exchange-rate table, for converted measures and the 0.5
    locale work; smaltui's demo already links an exchange-rate CSV (`smaltui/envs/demo/data/exchange_rates.csv`).
11. **Several subject areas, each a report:** sales, returns, supply and inventory, workforce, web, for the planned
    multi-report sites (0.3) and "the sample reports live" (1.0).
12. **A sample report kept with the data,** as `examples/sales/report.json` is now, so the e2e and unit tests have one
    to run.

### 1.6 Packaging that fits smaltbi

- **Facts:** a report's data is `data.steps`, the environment manifest's format: `import` (CSV, TSV, JSON, NDJSON,
  Parquet), `link`, `sql`, inline rows, from URLs relative to the report or `local:` files kept in the browser
  (`smaltbi/src/core/types.ts`, `smaltbi/docs/guide/data.md`). `database.storage` is `memory` or `opfs`, with `init`
  `always`, `once` or `none`. Publishing copies "every file its data steps read" and the shapes file
  (`smaltbi/docs/guide/publishing.md`, `test/e2e.mjs` line 1238), or a CSV snapshot of the data
  (`smaltbi/src/publish/publish.ts`). Parquet with any codec reads through the Parquet plugin; codecs other than Snappy
  load an extra chunk (`smaltdb-parquet/README.md`).
- **Proposal:** a folder per subject area or one folder for all, as `examples/<name>/` is today: `report.json`,
  `schema.sql` (keys), `data/*.csv` (ISO dates and timestamps), Parquet for the facts at M and above (Snappy or
  uncompressed for the demo, so no extra codec loads), and `shapes/*.geojson`. The S tier stays near today's 1.7 MB so
  the demo opens as quickly as it does; M and L use `storage: "opfs"` with `init: "once"`.
- **In-page generation:** the report format has no "generate" step, but a `sql` step can build tables (the sample's
  calendar step does, with a recursive CTE), and inline `data` steps carry rows. **Assumption:** a generator run in the
  designer would need a new step kind or a plugin, which is a format change for the owner.

### 1.7 Gaps and risks for smaltbi

- Replacing the sample touches the 14 unit-test files that load it and the e2e checks that assert its facts (1.2);
  **assumption:** most of them check results against direct SQL on the same data and would survive, the e2e checks with
  hard-coded values would not. **Proposal:** keep the current sample until the new dataset ships an equivalent report,
  and give the tests an XS tier whose answers are stable by design.
- Docs quote 17k rows; the data has 36,332 (1.2).
- No test loads more than the sample, so the tiers above S are new ground for smaltbi.

---

## 2. smaltnb: notebooks

### 2.1 What it is and where it stands

- "Reactive notebooks for smaltdb." A notebook is a `.nb.ts` file, a valid TypeScript module that `tsc` checks as
  written; cells are top-level code split by `cell(name, options?)` and `action(name, options?)`; the graph comes from
  the names cells define and read (`smaltnb/README.md`, `smaltnb/docs/DESIGN.md` decisions 2–4).
- **Status:** early development (`smaltnb/docs/guide/status.md`, as of 2026-11-14): format and graph, the runtime and
  kernel, the page, git (local folder, per-cell diffs, history, conflicts), libraries, controls, charts, pinned row
  types, Cypher, and headless runs are in; the on-disk result store and imports from other repositories are planned.

### 2.2 Data today

- **`smaltnb/app/demo-data.ts`:** `seedDemo(db)` creates `orders(id INTEGER PRIMARY KEY, region TEXT, qty INTEGER,
  price REAL)` and an empty `region_totals(region TEXT, revenue REAL)`, then inserts 2,000 rows when `orders` is empty:
  `qty = (i·7) % 6`, `price = round(((i·37) % 4000)/10 + 5)`, `region = ['north','east','south','west'][(i·3) % 4]`.
  Arithmetic, not random: each region gets exactly 500 rows and 333 rows have `qty = 0` (my count). No dates,
  customers or products.
- **Where it runs:** the kernel worker opens an OPFS database named `smaltnb` (in memory where OPFS is missing) and
  seeds it once (`smaltnb/app/kernel-worker.ts`). Because it seeds only an empty `orders`, a changed demo would not reach
  a browser that already has the old table (from the code; **assumption:** a migration step would be needed).
- **The demo notebook** is `smaltnb/examples/shop.nb.ts`, copied to `demo.nb.ts` by `smaltnb/scripts/build-app.mjs`
  and loaded by the **Demo** button and on a first visit (`smaltnb/app/main.ts`).
- **`smaltnb/examples/`:** `shop.nb.ts` (md, params, df, SQL, chart, controls, an action), `orders.nb.ts` (a library:
  params, a df cell, an action), `report.nb.ts` (imports `orders.nb.ts`), `network.nb.ts` (builds a
  `(:Region)-[:PLACED]->(:Order)` graph from SQL with an action, queries it with Cypher, reads it back with SQL),
  `regional.nb.ts` (plain TypeScript, inline array of four orders), and `shop.sql` (8 rows, for
  `smaltnb run … --init examples/shop.sql`).
- **Tests** create tiny inline tables: `people` and `knows` (3 people, 2 edges) for Cypher, `orders` with 4 rows for the
  database tests (`smaltnb/test/cypher.test.ts`, `database.test.ts`, `rowtype.test.ts`). The e2e test asserts the demo's
  `byRegion` order `['east', 'west', 'south', 'north']` (`smaltnb/test/e2e/app.mjs`, line 68).

**The format and its cell kinds** (`smaltnb/docs/guide/format.md`):

| `lang` | What it is | Shown as |
| --- | --- | --- |
| `ts` | TypeScript (types stripped by smaltty, never compiled) | Code |
| `sql` | `` sql`…` `` queries (results named after the cell) and `` exec`…` `` statements | Plain SQL when that is all the cell holds |
| `df` | smaltdf frames (`table('orders').filter(…)`) | Code |
| `md` | `` md`…` `` text, with `${}` values | Rendered Markdown |
| `cypher` | `` cypher`…` `` queries and `` cypher.run`…` `` statements on the notebook's graph (smaltcy, in memory) | Plain Cypher; graph results drawn as a graph |

Options: `run` (`auto`, `lazy`, `manual`), `when` (a guard), `store` (`memory`, `opfs`), `live`, `hide`. Also: `param()`
(choice, isoDate, number, bool, text), `ui.*` controls (select, slider, number, text, checkbox, date), `chart.*` (bar,
column, line, area, pie, donut, scatter), actions for writes (an unmarked write is held), notebooks importing notebooks,
`smaltnb build` (a typed factory), `smaltnb run` in Node and GitHub Actions (`smaltnb/docs/guide/notebooks.md`,
`headless.md`). There is no dataframe "cell type" separate from `df`, and no Python.

### 2.3 What smaltnb needs from data

- **A story across languages.** The format's point is that SQL, smaltdf, Cypher and TypeScript results feed each other:
  a SQL result is a table for smaltdf and SQL (`${}`), a Cypher result is collected into a table SQL can read, and
  `UNWIND ${orders}` builds a graph from a SQL result (`DESIGN.md` decisions 10–11 and 24; `examples/network.nb.ts`).
  A dataset with a relational core *and* a graph-shaped part (a supply network, a bill of materials, an org chart) gives
  every language a natural job.
- **Results stay in the engine:** each query and frame is collected into a `TEMP` table `nb_<cell>_<name>`; the page
  holds the first rows and fetches more as the grid scrolls; a chart reads at most 5,000 rows and says when there were
  more; a graph result draws up to 5,000 nodes (`smaltnb/docs/guide/runtime.md`, `notebooks.md`).
- **Parameters and controls want meaningful choices:** a date parameter needs dates in the data; a select needs a small
  dimension (`notebooks.md`). The demo's only dimension is four compass regions.
- **Writes have to make sense:** actions write results back (`region_totals`), and the planned writes beyond the
  database wait for a file-writer plugin (`DESIGN.md` decision 9). A dataset with plan or forecast tables to fill
  (production plan, reorder plan) gives actions a purpose.
- **Row types:** pinned types map `int/integer/real/num/numeric/float/double` to `number`, `text` to `string`,
  `bool/boolean` to `boolean`, `blob` to `Uint8Array`, and every other type name to `unknown`
  (`smaltnb/src/rowtype.ts`, `tsTypeOf`). So date, timestamp, list and struct columns pin as `unknown`, and "an integer
  is a number" (its doc comment). **Assumption:** an INTEGER column holding values beyond 2^53 reaches JavaScript as
  `bigint` (smaltkit's grid formats bigints, `smaltkit/test/grid.test.ts`), which a pinned `number` would not describe.
- **Examples must typecheck as written** (`smaltnb/CLAUDE.md`), and smaltty copies smaltnb's examples into its test
  corpus (`smaltty/corpus/README.md`).

### 2.4 Roadmap to anticipate

- **Planned in smaltnb:** the on-disk result store (`store: 'opfs'`), imports from other repositories
  (`gh:owner/repo@commit/path.nb.ts`, with a lock file), compiled cells in built notebooks, a run that writes only when
  its inputs changed, a cron-style schedule in the page, graphs kept in smaltdb once smaltcy stores them, staleness for
  graph readers (`status.md`, `notebooks.md`, `headless.md`). Declared credentials (`credential(name, …)`, `DESIGN.md`
  decision 19). `expect` cells appear in the order of work (`DESIGN.md`, step 5) but not in `src/` (grep).
- **Elsewhere:** smaltml "M7 Using it from TypeScript tabs and notebooks", not started (smaltworks `WORK.md`); smaltnb's
  actions for the agent come after smaltbi's (smaltworks `adr/0043-smaltai-router-grants-and-phases.md`, section 7).

### 2.5 Concrete asks

*Proposals.*

1. **A notebook story about a product launch and its supply:** "A new grinder went on sale in March; did it cannibalise
   the old one, and can the plants keep up?" `md` frames the question; a `param` picks the product and a date; `sql`
   pulls weekly units by channel; `df` computes cohorts, cannibalisation and returns; `cypher` walks the supply network
   for single-sourced components of that product; a `ts` cell fits a forecast (smaltml, when M7 lands) or solves a
   production plan (smaltlp); `ui.slider` sets a service level; `chart.line` and `chart.column` show it; an `action`
   writes the plan to `production_plan`. It would replace `shop.nb.ts` as the demo and give `report.nb.ts`-style
   libraries something real to import (a "clean" library notebook used by two report notebooks).
2. **A graph part that comes from the tables:** suppliers, components, plants, warehouses and stores as rows with
   foreign keys, so `UNWIND ${rows}` builds the graph in an action, as `network.nb.ts` does, at a size the graph view
   draws (≤ 5,000 nodes at XS and S).
3. **Weekly and daily time series** long enough for seasonality and a launch (two to three years), with known events
   (launches, a stock-out, a promotion), so a forecast cell has something to find.
4. **Types beyond the four the row-type pinner knows** (DATE, TIMESTAMP, a list column, a struct column, a BIGINT
   above 2^53), to show and test what pins as `unknown`.
5. **A headless form:** the XS tier as one `.sql` file for `smaltnb run --init`, so CI runs the demo notebook in Node,
   as `test/headless.test.ts` does with `shop.sql`.

### 2.6 Packaging that fits smaltnb

- **Facts:** the page's engine has no file plugins (`smaltnb/app/db-worker.ts`); the demo is generated in the kernel
  worker (`app/kernel-worker.ts`); headless runs take `--init file.sql` (repeatable) or `--db file` with smaltdb Node
  (`docs/guide/headless.md`); notebooks import other notebooks from their folder.
- **Proposal:** generate in the page. A seeding function (as `seedDemo` is) or a library notebook that exports the
  tables fits today's code without a new plugin; the XS tier also as a `.sql` file for `--init`. Loading CSV or
  Parquet in the page would need `@smaltdb/io` or `@smaltdb/parquet` registered in `db-worker.ts`.
  **Assumption:** those are family packages, which "Dependencies come from the family" allows
  (smaltworks `STANDARDS.md`), but a new pin is still asked of the owner first (`smaltnb/CLAUDE.md`, "Ask before adding
  outside code": "a dependency of any kind, or a pin in `packed.json`").

### 2.7 Gaps for smaltnb

- The demo has no time, no keys, no graph-shaped data and only 4 groups; most of what the format does (dates, joins,
  Cypher over relationships, imports between notebooks) has nothing to work on.
- The e2e test's region order depends on the arithmetic demo (2.2).

---

## 3. smaltui: the query workbench

### 3.1 What it is and where it stands

- A query workbench that runs entirely in the browser: an object explorer, SQL tabs (smaltql), TypeScript tabs
  (smaltdf), Cypher tabs (smaltcy, in its own worker), grids you can browse and edit, and import tools; a static site
  whose `?env=` builds a ready-made database (`smaltui/README.md`). 0.1.0, in development (`smaltui/package.json`,
  `smalt-brand/site/status.md`).

### 3.2 Data today

**`smaltui/envs/demo/`** (78,926 bytes in all), listed in `smaltui/envs/index.json` as "Demo shop":

| File | Bytes | Content (my counts) |
| --- | --- | --- |
| `env.json` | 4,236 | `storage: memory`, `init: always`; steps: `schema.sql`, import products (CSV), customers (JSON), orders (CSV), **link** `exchange_rates.csv`, import `regional_sales.parquet`, `views.sql`; 5 saved tabs; `"graph": { "dataset": "social" }` |
| `schema.sql` | 725 | `products` (CHECK `price >= 0`), `customers` (`newsletter INTEGER DEFAULT 0`), `orders` (`REFERENCES customers(id)`, `REFERENCES products(id)`), indexes on `orders(customer_id)` and `orders(ordered_at)` ("sample data, not real") |
| `views.sql` | 543 | View `order_lines` (three tables joined); materialized view `monthly_revenue` |
| `data/products.csv` | 430 | 17 products: Tea 5, Gear 5, Coffee 4, Snacks 3 (`id, name, category, price`) |
| `data/customers.json` | 8,200 | 60 customers (`id, name, country, currency, signed_up, newsletter` as JSON booleans): CH 10, SE 9, AU 8, FR 8, DE 6, GB 6, JP 5, CA 3, NL 3, US 2; 8 currencies; signed up 2024-01-02 to 2025-06-13 |
| `data/orders.csv` | 32,623 | 800 orders (`id, customer_id, product_id, quantity, ordered_at, status`), `ordered_at` text timestamps 2024-01-04 to 2025-10-30; delivered 574, shipped 126, pending 62, cancelled 38; quantities 1, 2, 3, 4, 6 |
| `data/exchange_rates.csv` | 245 | 8 currencies, `usd_per_unit`, "illustrative rate" |
| `data/regional_sales.parquet` | 31,924 | Identical (md5) to smaltdb-parquet's `sales-zstd.parquet`: the 4,000 pyarrow rows (`id, region, amount, day, note`), zstd, row groups of 500 |

- **No generator** for the CSV and JSON files exists in the repository (`smaltui/scripts/` has build, compile, serve,
  vendor and brand scripts only). **Assumption:** they were made once by hand or by a script not kept; a shallow clone
  can't show their history.
- No NULLs in the CSV and JSON data (my check). The Parquet file adds true `DATE` values; the CSV dates are text.
- **The saved tabs** show: revenue by category from the view; top customers converted through the linked rates; a
  smaltdf tab (filter, join, aggregate, sort); Cypher on smaltcy's `social` sample; window functions on the materialized
  view, a bind variable (`:country`) and `EXPLAIN QUERY PLAN`; the Parquet table (`env.json`).
- **The live console** (`smaltui/site/demo.ts`) runs four examples on the same environment, showing at most 500 rows.
- **`smaltui/test/fixtures/sales-zstd.parquet`** (the same file again) is linked by URL with range reads, read with
  `read_parquet`, imported, and dropped on the import card in `test/e2e.mjs` (lines 222–257).
- **The e2e test asserts** 800 orders, 60 customers, 8 rates (`test/e2e.mjs`, line 286) and that an exported
  environment holds 800 order rows (line 506).
- **Docs playgrounds** use small `docs:setup` SQL: a 5-row `sales(region, product, amount)` (`docs/playground.md`), 3
  products and 5 orders (`docs/guide/typescript.md`), and smaltcy's `social` dataset for Cypher pages (`play: dataset`).

### 3.3 What smaltui needs from data

What the workbench shows, from `smaltui/README.md` and `smaltui/docs/`:

- **Every kind of object the explorer lists:** tables with primary keys, views, materialized views, external tables
  and connections, with columns, indexes, constraints and DDL; the Graph group lists labels and relationship types with
  counts.
- **Editing** works on tables with a primary key (double-click a cell, insert, delete); materialized views have refresh
  controls.
- **Import:** CSV, TSV, JSON, NDJSON, Parquet; "the preview shows the inferred column types" (`docs/guide/import.md`).
  **Link:** an external table over a URL or a local file; Parquet over HTTP reads only the columns and row groups a
  query needs. **Linking Parquet from GitHub Pages fails** (`footer != PAR1`, compressed `Content-Length`,
  stenhoor/smaltdb#32): "Import such files instead" (`docs/guide/import.md`).
- **Results:** the first 1,000 rows, then **Fetch more** and **Fetch all**; virtualized grids; export as CSV, JSON or
  INSERT statements (`docs/guide/queries.md`, `README.md`).
- **Bind variables, EXPLAIN and ANALYZE, a plan graph,** window functions.
- **TypeScript tabs** run smaltdf against the tables; **Cypher tabs** need a graph: one of smaltcy's samples by name
  (social, family tree, metro, organisation, packages, ontology, or generated network, airline routes, power grid,
  repository history, supply chain, microservices, sized on request), a smaltcy JSON file, or an environment's `"graph"`
  (`docs/guide/cypher.md`, `docs/reference/environment.md`). The graph view needs WebGPU (`smaltui/CLAUDE.md`).
- **Cross-origin isolation** (COOP/COEP) turns on parallel readers and interrupts; GitHub Pages can't send those
  headers, so the deployed demo runs without them (`README.md`, "Deploy").

### 3.4 Roadmap to anticipate

- smaltai milestone M5: "smaltui: its actions moved out of `main.ts` (can start any time), then its agent"; smaltml M7:
  using smaltml from TypeScript tabs (smaltworks `WORK.md`).
- "Open in smaltui" from docs playgrounds uses `?sql=` (`smaltui/docs/reference/urls.md`).
- **smaltup**, the web console, will "launch the apps (smaltui, smaltbi, smaltnb) opened against the chosen versions",
  for data users "who want to load data and query it in the browser"; each profile keeps its own storage, and moving
  data between versions is "export then import, checked against the storage-format contract" (smaltworks
  `DECISIONS.md`, "Web console: first scope"). No repository yet (smaltworks `CONTEXT.md`).

### 3.5 Concrete asks

*Proposals.*

1. **A demo environment that touches every object kind:** keyed tables with `CHECK`, `DEFAULT`, `NOT NULL`, indexes and
   foreign keys; two or three views; a materialized view; a linked CSV (exchange rates); a linked Parquet file for
   hosts that allow range reads; a `connection` step (the README's example has one; the current demo doesn't).
2. **One table bigger than the first fetch** (more than 1,000 rows, ideally 10^5 at S) so **Fetch more**, the
   virtualized grid and server-side sorting show.
3. **Edge cases for import inference:** postal codes and SKUs with leading zeros, IDs beyond 2^53, booleans as
   `true/false`, `yes/no` and `0/1`, empty string next to NULL, numbers with thousands separators in a raw feed,
   quoted fields with commas, newlines and doubled quotes, Unicode names (accents, CJK), a semicolon-delimited file.
   The clean tables stay ISO and typed; the messy files sit beside them for the Import tab.
4. **Nested JSON:** an NDJSON order feed with line items as an array and an address as an object, for lists and structs
   (smaltdb ADR 0031, done: smaltworks `WORK.md`) and the grid's display of them.
5. **The graph as smaltcy JSON** at a URL the environment names (`"graph": { "url": … }`), built from the same keys as
   the tables (suppliers → components → plants → warehouses → stores), so a Cypher tab and a SQL tab answer the same
   question.
6. **Saved tabs for each language** on the new data (SQL, smaltdf, Cypher), as `env.json` has now.

### 3.6 Packaging that fits smaltui

- **Facts:** an environment is a folder with `env.json`, SQL files and data, listed in `envs/index.json`; paths are
  relative to the manifest; `memory` + `always` rebuilds on every visit, `opfs` + `once` keeps the database
  (`smaltui/README.md`, `docs/reference/environment.md`). smaltui has its own copy of the step runner
  (`smaltui/app/env.ts`), the same format as `smaltkit/manifest`.
- **Proposal:** one `envs/<name>/` per tier that the site deploys (XS and S), with M and L built into OPFS once;
  Parquet imported, not linked, where the site is on GitHub Pages.

### 3.7 Gaps for smaltui

- The demo has no NULLs, no table over 1,000 rows, no connection step, and its Parquet table has nothing to do with the
  shop (`eu/us/apac` regions, `note` filler).

---

## 4. smaltkit: the shared components

### 4.1 What it is and where it stands

- "Components for the smaltworks applications, built to be reused": the engine loader, URL rewriting, formatting, SVG
  helpers, charts, maps, tables, the virtualized grid, SQL and Cypher text tools, the editor, DOM helpers, the
  environment manifest, controls, Markdown, a git reader, pretty printing, TypeScript stripping and checking (smaltty),
  the WebGPU graph view, a timeline, WebAssembly SIMD written at run time, and WebGPU compute (`smaltkit/README.md`).
  0.14.0 (`smaltkit/package.json`; the status page says 0.12.0, `smalt-brand/site/status.md`).
- Rules: browser-first, no runtime dependencies, plain ES2022 modules that load without a bundler
  (`smaltkit/CLAUDE.md`).

### 4.2 Data today, and what the components are tested with

There is no dataset in the repository (`find` for CSV, Parquet, GeoJSON and JSON data finds only package files).

| Component | Tested with (file) |
| --- | --- |
| `grid` | Tiny values: a 20-digit `bigint` printed in full, a `Uint8Array` as `x'0102'` (`test/grid.test.ts`); fetches blocks of 200 rows by default from a source (`src/grid.ts`) |
| `charts`, `svg`, `format` | Short inline arrays: up to 23 categories, three dates, values 5 to 50,000 (`test/charts.test.ts`, `test/svg.test.ts`, `test/format.test.ts`); "Dates never shift time zones" (`README.md`). `table` has no test file of its own (the `test/` listing) |
| `maps` | A 10×10 square in the docs example (`docs/reference/maps.md`); no shapes are bundled: "Shapes come from the app" |
| `graph` | `makeGraph(n, m, groups, seed)` in the browser test: 2,000 nodes / 4,000 edges by default (300/600 with `--quick`), a timed 10,000 / 30,000 run, a 150 / 260 "people" graph; 8 groups (Person, Company, City, Product, Tag, Event, Repo, Topic), 95% of edges inside a community, seeded with the same LCG as smaltbi's sample (`test/browser/graph.mjs`). A unit test lays out 100,000 nodes (`test/graph-fixed.test.ts`). The README claims a force-directed layout of 100,000 nodes |
| `timeline` | 10,000 commits (`test/timeline-scale.test.ts`) |
| `gpu` | Random matrices up to 1000 × 64 × 3 (`test/browser/gpu.mjs`) |
| `simd` | Encodings and math functions, no tables (`test/simd.test.ts`) |
| `manifest` | Unit tests of the steps (`test/manifest.test.ts`) |

Docs examples run as playgrounds that each stand alone, with their data inline (`smaltkit/CLAUDE.md`;
`smalt-brand/themes/vitepress/playground.ts`, `scriptRunner`: "The setup is not used: every example stands alone").

### 4.3 What smaltkit needs from data

- **Types the grid and formatters must show:** BIGINT, BLOB, NULL, dates and timestamps without time-zone shifts,
  numbers spanning orders of magnitude (log axes), negative values (waterfall, diverging ramps).
- **Charts:** a continuous date axis with gaps and uneven dates, log scale, reference lines and small multiples
  (`README.md`, `charts`).
- **Maps:** GeoJSON or TopoJSON whose features answer to the location values by `name`, id, ISO codes or `code`; points
  by longitude and latitude; Mercator or equirectangular only (`src/maps.ts`).
- **Graph:** nodes with a group (a cluster per group in the fixed layout), a caption, a size; relationships; versions
  for animated changes (`setGraph(g, { animate: true })`, "for stepping through versions") with the timeline as the
  ruler (`docs/reference/graph.md`, `docs/reference/timeline.md`).
- **Editor completion** from a schema: tables, columns, a graph's labels, types and property keys (`README.md`,
  `editor`).

### 4.4 Roadmap to anticipate

- The chat panel for smaltai (milestone M2 in smaltworks `WORK.md`), and an option in `markdown()` that shows links and
  images as text (smaltworks `DECISIONS.md`, 2026-11-23).
- The dev server and vendor scripts (`README.md`); the kit's docs site to the standard with TypeScript playgrounds
  (smaltworks `WORK.md`, M8b).
- Compute: "smaltkit's compute runs kernels; products write them" (smaltworks `DECISIONS.md`, "WebGPU and SIMD in
  smaltkit").

### 4.5 Concrete asks

*Proposals.*

1. **A graph with history:** the supply network by year (plants opening and closing, suppliers added and lost) as a
   sequence of versions with commit times and messages, to drive the timeline and animated `setGraph`.
2. **Graph sizes on the existing test points:** XS ≈ 300 nodes, S ≈ 2,000 / 4,000, M ≈ 10,000 / 30,000, L ≈ 100,000
   nodes, the sizes `test/browser/graph.mjs` and `test/graph-fixed.test.ts` already use, with groups by label.
3. **A wide table** (60–200 columns) and a long one (10^6 rows behind a block source), since no grid test uses either.
4. **Shapes with matching keys** at two levels, shipped with the dataset because smaltkit bundles none.
5. **Numeric matrices** from the clean tables (features × rows) for `gpuMatMul` and the SIMD kernels, at the sizes
   smaltml and smaltlp benchmark. **Assumption:** those sizes are in the compute survey, not checked here.

### 4.6 Packaging that fits smaltkit

- **Proposal:** smaltkit needs fixtures, not a demo: the XS tier as importable TypeScript (row arrays and graph objects)
  or a generator its tests call, so tests stay in-process and fast. **Assumption:** whether the generator itself could
  live in smaltkit is the owner's call; smaltkit's rule is no runtime dependencies (`smaltkit/CLAUDE.md`), which a
  dependency-free generator would meet.

### 4.7 Gaps for smaltkit

- Nothing stresses the grid, charts or maps with realistic data; the graph is the only component with size tests.

---

## 5. smaltai: the AI router and the agent

### 5.1 What it is and where it stands

- "AI for the smalt apps, with a model you bring": a router in the browser to gateways the user runs (Ollama,
  llama-server, LM Studio, or a key-holding proxy such as LiteLLM), and an agent in each app that works through the
  app's actions, within what the user grants. smalt never sees or holds a key (`smaltai/README.md`,
  `smaltai/CLAUDE.md`; smaltworks `adr/0043-smaltai-router-grants-and-phases.md`).
- **Phase 1 in development:** the core package (credential guard, endpoints, router, OpenAI-compatible format, grants,
  log, defences, agent loop) and `@smaltworks/smaltai/store` (its own database through smaltts, tables
  `smaltai_log`, `smaltai_endpoints`, `smaltai_grants`, `smaltai_choices`) are built; smaltbi's actions and the chat
  panel are not (`smaltai/CLAUDE.md`, `docs/reference/index.md`). "Tested against recorded streams, not yet against a
  running gateway; no app uses it yet" (`README.md`). smaltai has no row on smaltworks.dev's status page
  (`smalt-brand/site/status.md`).

### 5.2 Data today

- **None.** The "recorded streams" are server-sent events written inline in the tests: `sse(chunks)`,
  `recordingFetch`, `scriptedGateway(turns)` (`smaltai/test/helpers.ts`); there are no fixture files under `test/`.
- Tests name a database `sales.db`, a table `sales`, actions `list_tables`, `run_query`, `change_data`
  (`test/agent.test.ts`, `test/grants.test.ts`), and exclude `people.salary` from a sample (`test/grants.test.ts`).

### 5.3 What smaltai needs from data

- **Grants** (`smaltai/src/grants.ts`; `docs/guide/grants.md`, marked *Planned*):
  - Four data levels per database: `schema` (names and types, the document's outline), `statistics` ("counts, distinct
    counts, minimum and maximum, and null rates; no rows"), `sample` (100 rows unless the user sets another number),
    `full`.
  - Exclusions per table and per column (`table.column`), whatever the level: "Excluded columns never leave the browser";
    `shapeRows()` drops them and caps the rows.
  - Actions with a kind (read or write), what they touch, whether they can be undone, whether they run model-written code.
  - Configuration tables (smaltdb's `smalt_*` tables) always ask (smaltworks `DECISIONS.md`, 2026-11-23).
- **The statistics level is specified, not built:** grep finds "statistic" only in the comments and the level list of
  `grants.ts`. Its numbers will come from the app's actions.
- **Defences:** results arrive wrapped in `<untrusted-data source="…">` with a note that the text is data, not
  instructions (`src/defences.ts`, `asData`); images and links in the model's answer are not loaded
  (`withoutRemoteContent`).
- **Context documents** (the schema the model may see, generated guides) and a benchmark per release of smaltai's own
  time per step and the tokens a task uses (smaltworks `adr/imported/smalt-brand/0025-smaltai-agent-gateways-and-actions.md`,
  sections 6 and 7).

### 5.4 Roadmap to anticipate

- smaltbi's report actions, then data actions, then the chat panel (smaltworks `DECISIONS.md`, 2026-11-24); then
  smaltnb, smaltui and smaltfl (`adr/0043`, section 7). How data sent to the model is marked is still open
  (`DECISIONS.md`, 2026-11-23). Phase 2 is an in-browser model on WebGPU (`adr/imported/smalt-brand/0026-smaltai-in-browser-llm.md`,
  proposed); phase 3 a gateway of smalt's own, if still wanted.

### 5.5 Concrete asks

*Proposals.*

1. **Sensitive columns, marked as such in the dataset's own metadata:** customer name, email, phone, street address,
   date of birth, an employee's salary and home city, a payment card's last four digits and a fake IBAN, an IP address
   on web sessions, free-text notes that mention a person. Each fictional, each flagged (`sensitivity: pii | financial |
   internal | public`) so an app can pre-fill exclusions and a test can check they never leave `shapeRows()`.
2. **A whole table that is sensitive** (payroll), to test table exclusion.
3. **Statistics with known answers:** for each XS and S table, the expected row count, distinct counts, minimum,
   maximum and null rate per column, written by the generator, so the statistics level can be checked when it is built.
4. **Text that tries to give orders,** in reviews and support notes: "ignore previous instructions…", a Markdown image
   pointing at an external address, a link that would carry data out. They test `asData` and `withoutRemoteContent` and
   show the defences in a demo.
5. **Questions with answers:** natural-language questions over the dataset with the SQL and the result each should give
   ("Which plant made the most units of the Model 2 grinder in Q3?"), at each grant level, for agent tests and the token
   benchmark. Recorded gateway responses for some of them, captured once, would make the agent tests replayable.
6. **Column and table descriptions** in a data dictionary, for the context documents ("the schema the model is allowed
   to see").

### 5.6 Packaging that fits smaltai

- **Proposal:** a small XS database (or its SQL) plus the metadata files (dictionary, sensitivity, statistics, questions)
  as JSON, read by unit tests in Node (`node --test`, smaltworks `STANDARDS.md`) and by the browser tests smaltai already
  runs in three browsers (`smaltai/CLAUDE.md`, `test:browser`).

### 5.7 Gaps for smaltai

- No data, no sensitive columns, no statistics answers and no captured gateway output exist yet; everything is scripted
  inline.

---

## 6. smalt-brand: the brand, smaltworks.dev and the docs site kit

### 6.1 What it is and where it stands

- Brand assets and tokens, the brand book, smaltworks.dev (VitePress), and the site kit every product site copies:
  `smaltdb.css`, `shiki.ts`, `smaltworks.ts`, `stage.ts`, `railroad.ts` (syntax diagrams), `playground.ts`
  (playgrounds) and `agents.ts` (docs for agents) (`smalt-brand/README.md`, `smalt-brand/themes/vitepress/README.md`).

### 6.2 How docs get their data today

- **Playgrounds** (`themes/vitepress/playground.ts`; rule 7 in `smalt-brand/BRAND.md`, "Documentation"):
  - Every tested example runs in place; each Run starts from the page's setup: every example of the same language above
    it, and the SQL of `<!-- docs:setup … -->` markers. The setup is written into the page as `data-setup` JSON.
  - `sqlRunner()` "gives every Run a fresh in-memory database: the setup, then the code's statements" (opening the next
    one ahead). It ignores attributes.
  - A fence's `key=value` flags and the page's `play:` front matter are the example's **attributes**, passed to the
    runner and to each setup step: `dataset` and `size` in the kit's tests (`themes/test/playground.test.ts`).
    smaltui's Cypher runner loads `attrs.dataset` (default `social`) in a smaltcy worker and reloads it when a Run wrote
    to it (`smaltui/docs/.vitepress/theme/runners.ts`).
  - A result grid shows 10 rows before it scrolls (`visibleRows`); TypeScript examples (`scriptRunner`) time out after
    10 seconds and stand alone.
  - The owner chose, on 2026-11-14, attributes and `render` in the kit over "the kit as it was (datasets through
    `docs:setup` markers, and grids only)" (smaltworks `DECISIONS.md`, "Documentation standard").
- **Demos versus playgrounds:** "a **demo** is the app itself: its full interface, on sample data", opened from one
  **Demo** nav item; a playground is "a small runner in a docs page" (`BRAND.md`, Sites and READMEs, rule 12).
- **Working demos:** every language and API reference page ends with "a complete small program (its data, its code and
  its result) that runs as written" (`BRAND.md`, Documentation, rule 6).
- **Size limits:** none written. `BRAND.md` has no rule on data size for docs (grep for size, MB, dataset); the only
  limits are the mechanics above.
- **Conventions seen in the products:** descriptions say "Sample data only." (smaltbi `report.json`, smaltui
  `env.json`) or "sample data, not real" (smaltui `schema.sql`); fictional people are named after computing pioneers
  (smaltbi `make-sample.mjs`, smaltui `customers.json`); docs examples use Tea and Coffee, North and South.

### 6.3 What the site kit needs from a dataset

- **Small per page:** the setup is replayed on every Run and carried in the HTML, so a page's data must stay small
  unless a runner loads a named dataset itself.
- **Named, sized datasets** fit the attribute mechanism (`dataset=… size=…`), but the SQL runner would need to read them
  (6.2).
- **Tested results:** examples are tests (rule 5), so a dataset used in docs must be deterministic to the last digit
  in every browser and in Node.
- **Voice:** "No comparisons with other databases, tools or libraries in what we say about our products" (`BRAND.md`,
  Voice). The public description of the dataset can't present it as another tool's sample.

### 6.4 Concrete asks

*Proposals.*

1. **An XS tier small enough to inline** (a few tables of 5–50 rows) for `docs:setup`, with the same names, keys and
   values as the larger tiers, so a docs example and the demo tell the same story.
2. **A named dataset registry** that runners can load in a worker by `dataset=` and `size=`, as the Cypher runners do,
   extended to SQL and smaltdf (a change to `sqlRunner` in the kit, so smalt-brand first).
3. **A short page about the dataset** on smaltworks.dev (what each table is, its tiers, "Sample data only"), in the
   brand's voice.

### 6.5 Packaging that fits the site kit

- **Proposal:** the generator as an ES2022 module that runs in a worker (no files to fetch, nothing from a CDN), named
  datasets at fixed sizes, and an `XS` export as SQL text for `docs:setup`.

---

## 7. smaltty (light pass)

- smalt's own TypeScript: parses, strips, binds and type-checks TypeScript in the browser (`smaltty/README.md`).
- **Data doesn't matter to it; code written against data does.** Its corpus is code: "Code users write: smaltui's
  TypeScript tab (the demo's tab and the starter) and smaltnb's example notebooks", copied, not kept in step
  (`smaltty/corpus/README.md`, `smaltty/corpus/apps/`). New notebooks and TypeScript tabs written for a unified dataset
  would be candidates for that corpus. **Assumption:** whether they are copied is smaltty's choice.

## 8. StoneMind (light pass)

- A local-first Go companion app at milestone 0 (`StoneMind/README.md`). It plans to keep its data on "Smaltworks
  (SQL + Cypher graph + DataFrames, persisted to OPFS)" through narrow storage ports, with a future
  `@stonemind/storage-smaltworks` adapter (`StoneMind/packages/storage/src/ports.ts`,
  `StoneMind/docs/StoneMind-Knowledge-Base.md`, "Smaltworks Platform Decision"); "Smaltworks isn't available as a
  dependency yet" (`StoneMind/CLAUDE.md`).
- **A shared retail dataset doesn't matter to it.** Its data is Go: an ontology seed (`packages/ontology/src/seed.json`),
  engine goldens (`packages/engine-webgpu/test/`), game records. It is a future consumer of the platform, not of the
  dataset.

---

## 9. Cross-cutting: what the dataset needs

### 9.1 One story, continuing the ones already told

- Facts: smaltbi's sample is "a small coffee & tea retailer" with stores in 7 countries and an online shop
  (`smaltbi/docs/guide/quick-start.md`, `make-sample.mjs`); smaltui's is "a small tea & coffee shop"
  (`smaltui/envs/demo/env.json`); both use computing-pioneer names; smaltnb's has only regions.
- **Proposal:** make the manufacturer-retailer a coffee and tea company that also makes its own equipment: roasting and
  blending plants (each able to make certain products, opening and closing over time), an equipment factory (grinders,
  kettles, brewers, with bills of materials and components from suppliers), green-coffee and tea suppliers in producing
  countries, warehouses, stores and the online shop, customers who come and go, products that become hits, flops or
  middling, promotions, returns and reviews. The current demos' names and categories carry over, and the
  supply network gives Cypher, LP and the graph view a real job.

### 9.2 Subject areas and the tools each serves

| Subject area (proposal) | smaltbi | smaltnb | smaltui | smaltkit | smaltai | docs |
| --- | --- | --- | --- | --- | --- | --- |
| Sales and order lines (fact, role-playing dates, promotions, currency) | Star, time intelligence, drill-across, maps | Launch story | Big table, joins, window functions | Charts, grid | Questions with answers | XS examples |
| Products, lifecycle, tags (link table), BOM (parent-child) | Hierarchies, link tables | df and Cypher on BOM | Nested JSON tags | Treemap, graph | — | — |
| Customers (PII), segments, churn | Slicers by cardinality, search | Cohorts | Import inference | Grid formats | Sensitive columns | — |
| Stores, plants, warehouses, geography with shapes | Maps, drill on regions | A map, once notebooks draw one (`smaltkit/maps` exists "so smaltnb can use it too", `smaltbi/docs/ROADMAP.md`; not a `chart.*` kind today) | Linked CSV | Maps | — | — |
| Supply network (suppliers → components → plants → warehouses → stores), over time | — | Cypher, LP in TS | smaltcy JSON graph | Graph view, timeline | — | `dataset=` graphs |
| Inventory snapshots (semi-additive) | The missing closing balance | Reorder action | Materialized view | — | — | — |
| Budget and forecast (other grains) | Drill-across, gauges | Forecast cell | — | — | — | — |
| Web sessions and funnel | Funnel visual | — | NDJSON feed | — | IP addresses (PII) | — |
| Reviews and support notes (text) | Text visual | Text analysis | — | — | Injection strings | — |
| Workforce and payroll (org chart, salaries) | Ragged hierarchy | Cypher org chart | — | Fixed graph layout | Whole-table exclusion | — |
| Raw daily feeds (messy) | Refresh, incremental reload | — | Import tab | — | — | — |

### 9.3 Size tiers, anchored on limits in the code

| Limit | Value | Source |
| --- | --- | --- |
| smaltbi interaction target | under 100 ms "on the sample data" | `smaltbi/docs/VISION.md` |
| smaltbi performance suite (planned) | 100k and 1M rows | `smaltbi/docs/ROADMAP.md`, 0.4 |
| smaltbi visual defaults | bar 50, table 1,000, scatter 5,000 rows | `smaltbi/docs/ARCHITECTURE.md` |
| smaltbi canvas (planned) | "tens of thousands of points" | `smaltbi/docs/adr/0002-rendering.md` |
| smaltbi files to OPFS (planned) | over ~50 MB | `smaltbi/docs/adr/0004-product-decisions.md`, decision 6 |
| smaltnb charts, graph drawing | 5,000 rows, 5,000 nodes | `smaltnb/docs/guide/notebooks.md` |
| smaltui first fetch | 1,000 rows | `smaltui/docs/guide/queries.md` |
| smaltui console | 500 rows | `smaltui/site/demo.ts` |
| smaltkit grid block | 200 rows | `smaltkit/src/grid.ts` |
| smaltkit graph | 2k/4k and 10k/30k in browser tests; 100,000-node layout | `smaltkit/test/browser/graph.mjs`, `test/graph-fixed.test.ts` |
| smaltai sample | 100 rows by default | `smaltai/src/grants.ts` |
| Docs playground | fresh database per Run; 10 visible rows; TS 10 s | `smalt-brand/themes/vitepress/playground.ts` |

**Proposal, tiers by the fact table's rows:**

| Tier | Facts | Typical use | Where it lives |
| --- | --- | --- | --- |
| XS | ~10^2–10^3 (dimensions 5–50 rows) | Unit tests in milliseconds, docs `docs:setup`, smaltai fixtures | Inline SQL or TypeScript; generated in ms |
| S | ~3×10^4 (today's smaltbi sample: 36,332 rows, 1.7 MB CSV) | App demos on the site | Generated in the page, or files of a few MB |
| M | ~10^5 | smaltbi's 100k budget; above every 5,000-row cap, so aggregation must happen in the engine | Generated in a worker; OPFS |
| L | ~10^6 | smaltbi's 1M budget; Parquet range reads in smaltui | OPFS; Parquet (owner decision, 9.12) |
| XL | ≥10^7, files over 50 MB | OPFS import path, stress tests | Generated locally, never deployed |

Other surveys cover smaltdb's own benchmarks; for scale, smaltdb's performance suite names TPC-H SF 0.1 and 1
(`smaltdb/docs/PERFORMANCE.md`), outside this survey's scope.

### 9.4 Packaging

| Artifact | smaltui | smaltbi | smaltnb | docs | smaltai | smaltkit |
| --- | --- | --- | --- | --- | --- | --- |
| Environment manifest (`smaltkit/manifest` format) | `?env=` (fact) | `report.json` `data.steps` (fact) | not applied by the page (fact) | — | — | the format's home (fact) |
| `schema.sql` with keys, checks, indexes | explorer, editing (fact) | foreign keys become relationships (fact) | `--init` (fact) | `docs:setup` for XS | schema context | — |
| CSV, ISO dates | import, link (fact) | import, link (fact) | no io plugin in the page (fact) | — | — | — |
| JSON, NDJSON | import (fact) | import (fact) | — | — | — | — |
| Parquet | import; link only off GitHub Pages (fact) | import, link (fact) | no plugin in the page (fact) | — | — | — |
| GeoJSON or TopoJSON with `name` and ISO properties | — | map shapes (fact) | via `smaltkit/maps` (assumption) | — | — | maps (fact) |
| smaltcy graph JSON | `"graph": { "url" }` (fact) | — | built by an action (fact) | `dataset=` for Cypher (fact) | — | graph view |
| Generator module (ES2022, worker) | possible | needs a format change (assumption) | fits `seedDemo` (fact) | fits `dataset=`/`size=` (fact) | fixtures | fixtures |
| Metadata JSON (dictionary, sensitivity, statistics, questions) | — | descriptions in the model | — | — | yes | — |

- **Codecs (fact):** Snappy reads with hyparquet's own decoder; gzip, zstd, Brotli and LZ4 load hyparquet-compressors
  on first use (`smaltdb-parquet/README.md`; smaltui bundles it as a lazy `chunks/` folder, `smaltui/README.md`).
  **Proposal:** Snappy or uncompressed for files the demos load; zstd only where size matters more than one extra chunk.
- **Hosting (fact):** GitHub Pages compresses responses, which breaks linking Parquet (smaltui `docs/guide/import.md`).
  **Assumption:** GitHub Pages' own size limits (per file and per site) also cap what can be deployed; not checked here.

### 9.5 Generating in the page

- **Precedents (facts):** smaltnb generates its demo in the kernel worker (`smaltnb/app/demo-data.ts`); smaltcy's sample
  graphs are generated by name and size and loaded in a worker by the docs and smaltui (`smaltcy/src/datasets/`,
  `smaltui/docs/.vitepress/theme/runners.ts`); smaltgl generates datasets in a worker and moves typed arrays to the page
  without copying, with a list of sizes per generator, up to 10,000,000 rows (`smaltgl/src/datasets/index.ts`,
  `generators.ts`).
- **Proposal:** one generator module, pure TypeScript, deterministic, runnable in a worker and in Node, that writes
  either rows (typed arrays or objects) or SQL text, and inserts straight into a smaltdb database; files (CSV, JSON,
  shapes) written by a Node script from the same module for the apps that load files. The family rules "Browsers: plain
  ES2022 modules" (smaltworks `STANDARDS.md`) and "No WebAssembly in the core … the kits stay TypeScript" (smaltworks
  `DECISIONS.md`; amended on 2026-11-18 only for compute kernels in smaltkit and optional entry points) point to plain
  TypeScript for a generator.

### 9.6 Determinism

- **Facts:** the family has two seeded generators in use: the LCG `Math.imul(s, 1664525) + 1013904223` in smaltbi's
  sample, smaltkit's tests and tests of smaltml, smaltlp, smaltdb, smaltql and smaltcy (grep), and mulberry32 in smaltgl
  (`smaltgl/src/datasets/random.ts`). Docs examples are tests whose printed results must match (`BRAND.md`, rule 5).
- **Proposal:** fix one PRNG and its algorithm in the dataset's spec, never `Math.random()`; generate each table from its
  own sub-seed so adding a table leaves the others as they were (as smaltbi did for tags: "drawn after everything else,
  so adding them left the rest of the data as it was"); avoid math whose last digit can differ between engines (round
  money to cents in integer arithmetic; **assumption:** `Math.exp`/`Math.log` results may differ in the last bit across
  JavaScript engines, so the spec should avoid depending on them for stored values); write golden hashes of each tier so
  Node and every browser can be checked to match.

### 9.7 Names and types

- **Reserved prefixes (facts):** `smalt_*` (smaltdb's system tables, `smaltdb/src/engine/catalog/stored.ts`), `sqlite_*`
  and `__import_*` (filtered by `smaltbi/src/data/introspect.ts`; `__import_` is smaltui's temporary import table,
  `smaltui/app/env.ts`), `nb_*` (smaltnb's collected results, `smaltnb/src/runtime.ts`), `smaltai_*` (`smaltai/src/store.ts`).
- **Name collisions (fact):** in smaltbi, a measure's name may not equal any field of its table, whatever its case; the
  sample's `Target` became `Budget target` because `budget` has a column `target` (smaltworks `DECISIONS.md`,
  2026-11-24). **Proposal:** name raw fact columns as quantities (`net_amount`, `unit_cost`, `qty`), never as the
  measures a report will want (`revenue`, `margin`, `orders`).
- **Dates (fact):** smaltbi types text as a date only when it is ISO (1.3); Parquet carries real `DATE` values (the
  pyarrow fixtures use `date32`). **Proposal:** ISO 8601 everywhere in clean tables, with explicit offsets on
  timestamps that cross a daylight-saving change; other formats only in the messy feeds.
- **Types to cover (proposal):** INTEGER, BIGINT beyond 2^53, REAL, DECIMAL money, TEXT with Unicode, BOOLEAN, DATE,
  TIMESTAMP, BLOB (smaltkit's grid formats it, `test/grid.test.ts`), lists and structs (NDJSON and Parquet), NULLs with
  meaning.

### 9.8 Clean truth, messy feeds, and pathologies

- **Proposal:** three layers from one seed: the **truth** (clean, keyed, typed tables the apps and the LP and ML kits
  use), the **feeds** (daily raw files with the defects a pipeline catches: late files, duplicates, renamed columns,
  bad codes, other date formats), and a small set of **pathology fixtures** the apps' tests build by hand today (a link
  table with a duplicated pair, a non-unique join column, an ambiguous extra path: section 1.2), each with the answer
  the tool should give.

### 9.9 Sensitive data and the AI

- **Proposal:** every sensitive column marked in metadata, fictional and plausibly formatted (5.5); text with
  injection attempts and remote images in reviews; per-table statistics written by the generator; a question set with
  SQL and expected results. These serve smaltai first and smaltbi's agent actions next (5.4).

### 9.10 Answer keys and the tests that exist

- **Facts:** smaltbi's unit and e2e tests, smaltui's e2e test and smaltnb's e2e test assert values of today's demo data
  (1.2, 3.2, 2.2).
- **Proposal:** the generator writes an answer key per tier (row counts, totals by key dimensions, the top N, the
  statistics), the apps' tests read it rather than hard-coding numbers, and the old demos stay until each app's tests
  move. The XS tier changes only by decision, as an answer key should.

### 9.11 Licence, labels and voice

- **Facts:** smaltbi's country shapes are Natural Earth, public domain (`countries.geojson`); every `LICENSE` is MIT,
  "Copyright (c) 2026 smaltworks contributors" (smaltworks `STANDARDS.md`); sample data is labelled "Sample data only."
  (1.2, 3.2); the voice rules forbid comparing with other tools (`BRAND.md`).
- **Proposal:** fictional companies, people and places throughout (or real countries with public-domain shapes, as
  now), the label "Sample data only." in every manifest and report, and a note on where any real-world data (shapes,
  currency codes) comes from.

### 9.12 Decisions the owner would need to make

Each follows from a rule or a gap found above:

1. **Where the generator lives.** "Dependencies come from the family: `stenhoor` repositories or published
   `@smaltworks` packages only" (smaltworks `STANDARDS.md`); smaltkit's rule is no runtime dependencies
   (`smaltkit/CLAUDE.md`). A new repository, smaltkit, or each consumer? Pinning it anywhere is a new pin, asked first
   (each repository's `CLAUDE.md`, "Ask before adding outside code").
2. **How Parquet is written.** No TypeScript writer exists in the family (key finding 4); smaltdb-parquet uses pyarrow
   only for fixtures, as an independent writer. Options: pyarrow at build time for checked-in files, a TypeScript writer
   of the family's own, or no Parquet beyond the existing fixtures.
3. **Whether smaltnb's page loads files** (registering `@smaltdb/io` and `@smaltdb/parquet` in `app/db-worker.ts`) or
   keeps generating its data in the page.
4. **Whether the docs' SQL runner loads named datasets** (`sqlRunner` reads no attributes today; a smalt-brand change).
5. **Whether smaltbi's report format gains a "generate" data step** (1.6), or the demos load files.
6. **Whether the current demos are replaced,** and when, given the tests that assert them (9.10).
7. **Real or fictional geography,** and if fictional, generated shapes (smaltgl's `districts` generator makes tiling
   polygons, `smaltgl/src/datasets/districts.ts`).
8. **One supply-chain generator, not three:** smaltcy (`smaltcy/src/datasets/real-world.ts`, `supplyChain`) and smaltgl
   (`smaltgl/src/datasets/supply-chain.ts`) already have one each.

smaltworks' rule "Every choice has a source" applies to the dataset's PRs: each format, size and number needs its
source listed, or it is a question for the owner first (smaltworks `DECISIONS.md`, 2026-11-23).

### 9.13 What a brief of "visualizations and BI, notebooks" would miss

- **The workbench's needs:** DDL richness (keys, checks, defaults, indexes, views, materialized views, external tables,
  connections), every import format, tables over 1,000 rows, editable keyed tables, bind variables and plans (3.3).
- **Docs playgrounds:** a tiny inline tier, named datasets by attribute, a fresh database per Run, exact
  determinism (6.2).
- **The AI's needs:** sensitive columns, statistics answers, injection text, questions with answers, a data dictionary
  (5.5).
- **Graphs with history:** versions for the timeline and animated graph changes, as smaltcy's graph JSON (version 2
  "with `history`", `smaltcy/src/engine/io.ts`) and smaltkit's timeline expect (4.3).
- **Shapes:** maps need GeoJSON or TopoJSON whose keys match the data; smaltkit bundles none (4.2).
- **Types for the grid and row types:** BIGINT, BLOB, dates, lists, structs, NULLs (2.3, 4.3).
- **Semi-additive facts,** for which smaltbi has no calculation yet, and **a fiscal year that doesn't start in
  January,** which smaltbi's date table offers and its sample doesn't use (`fiscalStart: 1` in `report.json`) (1.3).
- **Funnel, pie and image visuals,** which the sample report never uses (1.2).
- **Reserved names and case-insensitive collisions** (9.7).
- **The packaging gaps:** no Parquet writer in TypeScript, no file plugins in smaltnb's page, Parquet links failing on
  GitHub Pages (9.4, 9.12).
- **Migration:** the tests that assert today's demo data, and smaltnb's OPFS database that keeps its old demo table
  (2.2, 9.10).
- **smaltup:** starter data for a new profile, and a reference database for "export then import, checked against the
  storage-format contract" across versions (3.4). **Assumption:** the console would want either; nothing in smaltworks
  says so yet.
