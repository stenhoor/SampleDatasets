# ADR NNNN (draft): smaltset, one generated dataset for the smalt family

- **Status:** proposed, a draft for the owner (the number is the next in the shared sequence when it is filed in
  smaltworks `adr/`; 0045 was next on 2026-11-23)
- **Date:** 2026-11-29
- **Tier:** 1 (project-wide): it gives every repository the same test and demo data, and proposes a new repository
- **Repositories:** every repository that tests or demonstrates with data: smaltdb and its plugins, smaltql, smaltdf,
  smaltts, smaltcy, smaltlp, smaltml, smaltgl, smaltbi, smaltnb, smaltui, smaltkit, smaltai, smaltfl, smalt-brand's site
  kit; built in `stenhoor/SampleDatasets` (moved from smaltfl's `tools/smaltset/` on 2026-12-02)
- **Builds on:** smaltgl ADR 0001 (generated data on real geography); smaltdb ADR 0033 (system-time history only);
  smaltworks STANDARDS.md (TypeScript only, no outside code without the owner's yes, every choice has a source)

## Context

The family has no shared dataset. Each repository made its own, and they disagree: smaltbi's coffee and tea retailer
(36,332 sales, 2021–2025), smaltui's checked-in tea and coffee shop (800 orders, 60 customers), smaltnb's 2,000
arithmetic orders, smaltql's and smaltdf's 3-, 3- and 6-row sample behind about 638 printed examples, smaltcy's twelve
graph generators, smaltgl's supply chain and ships, and smaltlp's and smaltml's compare fixtures
([survey/apps.md](docs/survey/apps.md) "Key findings" 1; [survey/languages.md](docs/survey/languages.md) §0;
[survey/compute.md](docs/survey/compute.md) §0). None is big enough to stress the engine at the sizes its own targets
name (10M rows, a 1 GB file, TPC-H SF 0.1 and 1), and none carries time, ground truth and messy sources together.

The surveys of 2026-11-29 read every repository's `main` and list what each needs. The forces that shaped this
proposal, each from those surveys:

- **Sizes have anchors in the code:** smaltdb's exact statistics end at 4,096 rows, its row groups are 8,192 rows,
  morsel parallelism starts at 200k rows, the graph index holds about 5M relationships with ids below 2³¹, and the
  design ceiling is about 10M rows and 1 GB ([survey/engine.md](docs/survey/engine.md) §0 items 1–2); smaltlp's design
  range is 10⁴–10⁵ variables, its largest benchmark 300 × 450 (compute §1.8); smaltml's compare cases go to 2,000
  training rows (compute §2.3); smaltgl draws 10k to 10M points (compute §0 item 7); smaltbi plans suites at 100k and
  1M rows (apps "Key findings" 7).
- **Bytes must be the same in every engine,** for hashes (smaltfl) and bit-for-bit compares: `Math.exp`, `Math.log`
  and `Math.log1p` differ by one bit between Node and Chromium on up to 9.6% of inputs, while `+ − × ÷` and
  `Math.sqrt` are exact (compute §0 item 3, from smaltml's `docs/reference/divergences.md`).
- **The engine has no decimal type** (money as integer minor units is exact everywhere), **keeps system time only**
  (valid time must be data columns; commits can't be back-dated), and its **CSV reader is strict** (one ragged row
  fails the read; `007` reads as 7) (engine §0 items 3, 4, 7).
- **No TypeScript Parquet writer exists in the family;** every Parquet fixture was written by pyarrow on purpose
  (apps "Key findings" 4).
- **Compute kits test against a Python reference recorded beside the data,** not by regenerating it in Python
  (compute §0 items 1–2), and smaltlp's MILP compare is at a relative gap of 0 (compute §1.5).
- **Names are reserved:** `smalt_*`, `sqlite_*`, `__import_*`, `nb_*`, `smaltai_*` (apps "Key findings" 9).
- **smaltai needs sensitive columns to withhold, text that tries to instruct a model, and questions with known
  answers** (apps "Key findings" 8).
- **smaltfl needs daily files that arrive late, twice, renamed, empty or wrong,** with an answer key, as its own
  examples plant them (smaltfl ADR 0020, ADR 0022).

## Decision

### 1. One company: Smalt Coffee & Tea

A fictional coffee and tea company, grown up from the stories the family already tells: smaltbi's sample company
("Smalt Coffee & Tea — Sales"), smaltui's tea and coffee shop, and smaltgl's "Monterrey plant". It roasts and blends in
its own plants, makes brewing equipment and drinkware (a Leipzig glassworks blows the cobalt "smalt blue" glass), sells
through cafés (menu and shelf), an online shop with subscriptions, and wholesale accounts, and buys green coffee and
tea from real origins with real harvest windows. Its geography is real (122 cities in 16 countries, on purpose, as
smaltgl's ADR 0001 decided for its own data); its people, businesses and figures are generated. The manifest and the
README say "sample data only".

What was asked for on 2026-11-29, and where it is:

| Asked for | Where |
| --- | --- |
| Orders, stores, customers, products | `orders`, `order_lines`, `cafes`, `customers`, `accounts`, `products`, `skus` |
| Plants that can make certain things | `plants`, `plant_capabilities` (capabilities over time, with capacities), `routings`, `bom` |
| Plants, stores, customers, products that come and go | every entity has its days; cafés close (and say where regulars went), plants open and close, customers join and leave, products launch and end |
| Hits, flops, middling products | ten lifecycle profiles (evergreen, middling, decline, slow burn, hit, flop, fad, harvest, limited, successor), with the hidden truth in `truth_products` |
| Forecasting | `truth_demand` and `truth_daily`: what the model expected, what sold and what stock-outs lost; the ML view's forecast task |
| Several sources, some messy, late or missing | the feeds view: daily files per source with planted incidents and an answer key |
| Clean data for LP and forecasting | the core is clean; only the feeds view is messy |
| Sizes from very small to extra large | five tiers, `xs` to `xl` (section 3) |
| A generator for every use case | the `smaltset` library and CLI: one seed and a tier give the whole dataset; options choose tables, views, window and scale |

### 2. One core, many views

The **core** is a normalized, clean, relational model of the company: 47 tables in eight groups (reference, catalogue,
network, people, sales, operations, market, truth), with keys, foreign keys, valid-time spans as data
(`valid_from`/`valid_to`) and hidden truth in `truth_*` tables. Every **view** is derived from the core and documents
any setting of its own: nothing in a view contradicts the core.

| View | For | What it is |
| --- | --- | --- |
| `bi` | smaltbi, smaltui, smaltnb | a flat Superstore-style extract and a star schema: sales, a closing-balance (semi-additive) inventory fact, a budget to drill across, a web funnel |
| `graph` | smaltcy, smaltdb's graph index, smaltgl, smaltkit | the company as a property graph: node and relationship tables with valid time, smaltcy GraphJSON, Cypher `CREATE` text, smaltgl's supply-chain labels and properties |
| `lp` | smaltlp | transportation, a multi-week network with lead times and stock, café staffing, facility location, coffee blending (with an infeasible and an unbounded case) and a knapsack, in free and fixed MPS, CPLEX LP and the long tables smaltlp's `/tables` reads, each answer worked out exactly |
| `ml` | smaltml, smaltdf, smaltnb | churn, returns, segments and forecasting tasks, CSV and column-major float64 files with fixed splits and compare-safe columns |
| `feeds` | smaltfl | daily source files (POS, web, wholesale, ERP, WMS, CRM, FX) with planted incidents, deliveries and an answer key |
| `geo` | smaltgl, smaltkit maps | GeoJSON points, great-circle lanes, polygons to colour, delivery trips with small-magnitude times |
| `answers` | smaltdb, smaltql, smaltbi, smaltai | fourteen questions over the core with SQL and the expected rows |
| `zoo` | every reader | edge values: the integers at ±(2⁵³−1), empty and NULL, leading zeros, Unicode, CSV traps, boundary dates and times |

Views are built from the core held in memory, up to the medium tier. The large tiers write the core only for now
(section 9).

### 3. Five tiers, set by the thresholds in the code

| Tier | Window | Cafés | Plants | Centres | Products | Customers | Accounts | Café tickets | Online | Wholesale |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `xs` | 2024–2025 | 10 | 4 | 3 | 32 | 420 | 6 | 1,500 | 500 | 60 |
| `s` | 2022–2025 | 40 | 7 | 6 | 220 | 12k | 60 | 60k | 18k | 2k |
| `m` | 2020–2025 | 150 | 10 | 10 | 900 | 250k | 600 | 2M | 500k | 40k |
| `l` | 2018–2025 | 600 | 16 | 20 | 4,000 | 600k | 1.5k | 5M | 1.25M | 80k |
| `xl` | 2016–2025 | 2,000 | 30 | 40 | 12,000 | 6M | 8k | 50M | 12.5M | 600k |

Order targets are what the tier aims at; the story's events and the customers' behaviour move the actual counts. `xs`
keeps every table at or below 4,096 rows (smaltdb's exact statistics) and fits a unit test; `s` straddles 8,192-row row
groups and is about smaltbi's current sample; `m` (about 4M order lines) passes the 200k rows where parallelism starts;
`l` reaches about 10M order lines, smaltdb's design ceiling; `xl`, about 100M, goes ten times past it, for stress.
Customers and accounts keep about the medium tier's orders each (about ten orders a customer). Each tier is a smaller
company, not a sample of a bigger one: an `xs` café sells a few tickets a day. Another window (`--from`, `--to`) runs
the same business at the same rates: a tier's rates are set over its own window.

### 4. Time

- **Valid time is data.** Every span has `valid_from` and `valid_to` (NULL while it holds), since the engine keeps
  system time only.
- **Lifecycles.** Cafés, plants, centres, suppliers, accounts, products and customers each have their days; a
  closing café's regulars follow it to its heir, go online or leave (`truth_customers.fate`); the category tree is
  re-parented once (Latte Mixes move from Chai & Latte Mixes to Matcha on 2024-03-01); a reorganisation gives Canada its own region and director
  on 2024-01-01; blends are revised every one to two years; prices change in rounds; VAT and GST rates follow their
  real histories (Germany's 16% in the second half of 2020, Ireland's 21%, Japan's 8% to 10%, Switzerland's 8.1%).
- **The story.** Twenty-four events (`events`, each with where to see it): the 2020 café closures, the matcha fad, the
  Brazil frost and the 2022 coffee price round, a European heat wave, the Monterrey plant opening, the Nimbus pod
  launch (with returns above three times the mean), the cobalt kettle's launch, viral moment and stock-outs, the
  cobalt outage, a recall, the loyalty change and its churn wave, referrals, the yen's fall, Toronto and Chicago
  closing, Ginza opening.
- **Wall clocks.** Each order has a UTC instant and a local wall clock in its IANA zone; at daylight-saving changes an
  hour is skipped or repeated, and Mexico stops changing its clocks after 2022. Zones and holidays are rules, checked
  against Node's ICU for 2015–2025.

### 5. The same bytes everywhere

- Keyed random streams (mulberry32 seeded through a splitmix32 mix of the seed and a key), so each part of the world
  draws independently and a change in one doesn't move another.
- Transcendental functions built from exact operations (`dmath.ts`: exp, log, sin, cos, atan, asin, atan2, pow,
  haversine, log-factorial), never `Math.exp`, `Math.log`, `Math.pow`, `**` or `Math.cos` in anything that reaches an
  output. No `localeCompare`, `Intl` or `Date` either.
- Numbers reach an output only as whole numbers or as fixed-point strings built from whole numbers; money is whole
  minor units (yen are their own), so integer sums agree across engines.
- The manifest holds every file's SHA-256 and no time of making: the same seed and tier give a byte-identical folder.

### 6. Truth beside the data

- **Hidden truth tables** hold what a model should recover: each product's lifecycle profile and parameters, each
  customer's behaviour cluster and the day they stop buying, what demand was expected and what stock-outs lost, which
  reviews try to instruct a model.
- **LP answers are worked out exactly** without a solver library: networks and staffing by min-cost flow on whole grams
  and cents (staffing's shifts cover consecutive hours, an interval matrix, so its relaxation is already whole),
  facility location by solving every subset of candidates, blending by an exact rational simplex, the knapsack by
  dynamic programming. Each optimum was also matched by smaltlp itself, from every one of its four inputs (free MPS,
  fixed MPS, LP, tables), on every instance of `xs`, `s` and `m` (status, and objective within 1e-7 relative, with
  `gapRel: 0` for the MILPs, as smaltlp's compare solves at a gap of 0).
- **ML labels come from the truth tables:** churn from the day each customer stops buying (customers come in less for
  the six months before, so it can be learned: a held-out logistic AUC of about 0.72 at `s`), segments from each
  customer's behaviour cluster, returns with each line's true probability recomputed from the generator's own draw
  (AUC 0.80 at `s`), and forecasts scored against the expected demand itself.
- **The SQL answers** are computed in JavaScript from the core and were matched, all fourteen, on the in-process smaltdb
  engine with smaltql at `xs` and `s`.
- **smaltfl's answer key** says, for every planted incident, which file, which rows and how the clean rows relate to the
  core.

### 7. Sensitive data, on purpose and safe

Names come from lists by culture (Japanese in kanji with romaji), emails are at example domains, phones are in ranges
reserved for fiction (555-01xx, 07700 900xxx, 0491 570 xxx), and columns are marked `pii` or `sensitive` (salaries)
in the schema, so smaltai's grants can withhold them. About 0.3% of reviews carry text that tries to instruct a model
reading it, flagged in `truth_reviews`.

### 8. Where it runs, and its shape

- `src/` is plain ES2022 with no Node APIs: the core generates in a page or a worker into a `MemorySink`, as smaltgl's
  and smaltcy's generators do. `src/node/` writes files: `core/*.csv` (RFC 4180, UTF-8, LF; monthly files for the big
  tables from `m` up), `schema.json`, `schema.sql` (SQLite dialect with foreign keys, which smaltbi turns into
  relationships), `manifest.json`, and `views/<view>/…`.
- The CLI: `node src/node/cli.ts --out DIR --tier s --views all`.
- Standards: Node ≥ 22.18, `node --test`, ES2022 modules, no dependencies at all.

### 9. Not built yet

- **Views at the large tiers.** `l` and `xl` write the core only: views are built from the core in memory. Streaming
  views (each view fed as the core is written) are the next step.
- **Parquet.** Not written (question 2).
- **Golden vectors.** The manifests' hashes for `xs` and `s` at seed 1 are not yet committed as test vectors (question
  11).
- **Smaller pieces:** an anomalies task in the ML view; lag features in the forecast task; country and region boundary
  polygons for choropleths (the geo view colours its own hexagon cells and catchments instead); erasure requests in the
  CRM feed.

## Questions for the owner

1. **Where it lives.** Decided on 2026-12-02: its own repository, `stenhoor/SampleDatasets`, where the generator keeps
   the name smaltset. Still open: whether it is published, and as what (`@smaltworks/smaltset` is proposed, like the
   kits), and whether its tests pin smaltdb, smaltql and smaltlp so that CI checks the SQL and LP answers on them, as
   was done by hand (a new pin is the maintainers' to approve).
2. **Parquet.** No TypeScript writer exists, and the Parquet fixtures were written by pyarrow on purpose, as an
   independent writer. Options: CSV only (today); write Parquet with pyarrow offline from the CSV files, as the fixtures
   are; or a TypeScript writer (new code, and not independent of the reader it would test).
3. **Supplied commit times.** smaltdb can't back-date a commit (a commit's time is the later of now and the previous
   one), so an "as known on" history set in 2019–2024 can be replayed as commits but not stamped with those dates. Is an
   engine option to supply commit times wanted (a smaltdb change, so stenhoor's), or should the dataset keep its own
   "known on" columns, as it does now?
4. **Open-ended spans.** `valid_to` is NULL while a span holds. The alternative, `9999-12-31`, takes smaltdb's slow
   path in a `datetime` column (outside 1685–2255). NULL is proposed.
5. **Python-computed reference answers.** smaltlp and smaltml already pin highspy, scipy, scikit-learn and XGBoost for
   their compare harnesses. May those compute reference answers recorded beside the data where no exact method here
   reaches (an LP beyond enumeration, ML reference scores)?
6. **Real geography.** Real cities and coordinates, as smaltgl decided for its own data. Proposed to keep.
7. **The existing samples.** Keep them: smaltql's and smaltdf's 3/3/6-row sample sits behind about 638 printed examples,
   and smaltcy's `network(20000)` is a benchmark bar. smaltset is added beside them, not in their place.
8. **Who moves first.** smaltbi's sample, smaltui's demo environment and smaltnb's demo are the natural first users;
   each has e2e tests that assert on its current sample's facts, which would move.
9. **The large tiers' delivery.** `l` takes 4 minutes and 3.1 GB (measured); `xl` about an hour and 30 GB (estimated
   from one month of it). Generated where they're used (the default), or built once and published as release files
   with their hashes?
10. **The generator's own settings.** A few numbers have no outside source and are the generator's own: pay by country
    for staffing, the co-packer's premium, holding costs, promotions' depth and response. Acceptable as documented
    settings, or should each be sourced?
11. **Golden vectors.** Commit the `xs` and `s` manifests at seed 1 as vectors, so a change that moves them is a
    recorded decision (as smaltfl does for its hashes)?

## Consequences

- Every repository can test and demonstrate on the same company, at the size it needs, with the same keys and facts,
  and check results against truth recorded beside the data.
- The three disagreeing shop samples can be retired one by one (question 8), each with its e2e facts moved.
- smaltset's version is part of every manifest: a change that moves generated bytes is a new version.
- The engine's gaps the dataset meets (no decimal, system time only, the strict CSV reader) stay documented in the
  data rather than worked around in the engine.

## Considered

- **TPC-H, TPC-DS, the Superstore sample or other outside datasets:** outside data needs its terms checked and can't
  carry the family's story, time, truth or messy feeds; TPC-H stays a benchmark the engine may run beside it.
- **One generator per repository (today):** five datasets that disagree, none at scale, none with shared truth.
- **Generating in Python:** the family is TypeScript only, and the data must generate in a page; Python stays a
  reference that reads the files, as in the compare harnesses.
- **A synthetic map:** smaltgl's basemap is real, and real time zones, holidays and tax rates are what make the time
  columns worth testing.
