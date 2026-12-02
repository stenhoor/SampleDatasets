# SampleDatasets

**Smalt Coffee & Tea: one generated dataset for every smalt project,** made by smaltset, the generator in this
repository. A fictional coffee and tea company (roasteries, a glassworks, an equipment plant in Monterrey, cafés, an
online shop, wholesale accounts, green coffee from real origins) on real geography, generated from a seed in five
sizes, with time, a story, hidden truth and messy daily feeds. Sample data only: the people, businesses and figures
are generated.

It is the "Superstore" the family didn't have: the same company, keys and facts for the engine and its languages
(smaltdb, smaltql, smaltdf, smaltts, smaltcy), the compute kits (smaltlp, smaltml, smaltgl) and the apps (smaltbi,
smaltnb, smaltui, smaltkit, smaltai, smaltfl). [DESIGN.md](DESIGN.md) is the proposal and its sources;
[docs/survey/](docs/survey/) holds the four surveys of every repository it was designed from.

> Status: moved here from smaltfl's `tools/smaltset` on 2026-12-02, with its history. DESIGN.md is a draft ADR; its
> questions are open except where it says decided.

## Quick start

The generator needs nothing but Node 22.18 or later; `npm ci` adds only what the checks use (TypeScript 7 and Node's
types).

```bash
node src/node/cli.ts --out ./data/xs --tier xs --views all
```

```bash
node src/node/cli.ts --out ./data/m --tier m --views lp,graph
```

```bash
node src/node/cli.ts --out ./data/l --tier l
```

Options: `--seed N` (default 1), `--tables sales,catalogue,...` (tables or groups), `--views all|bi,graph,lp,ml,feeds,geo,answers,zoo`,
`--from`/`--to` (another window, the same business at the same rates), `--volume X` and `--entities X` (scale orders
and entity counts).

In a page or a worker (no Node APIs in `src/`):

```ts
import { makeWorld, generate, MemorySink } from 'smaltset';
const sink = new MemorySink();
generate(makeWorld({ tier: 'xs', seed: 1 }), sink);
sink.objects('orders');
```

The same seed and tier give the same bytes in Node and in a browser: no `Math.exp`, `Math.log`, `Math.pow`, `**`,
`Intl` or `Date` reaches an output (`src/dmath.ts` builds its own from exact operations), numbers are written only as
whole numbers or fixed-point strings, and `manifest.json` holds every file's SHA-256 and no time of making.

## Sizes

| Tier | Window | Cafés | Plants | Centres | Products | Customers | Café tickets | Online | Wholesale | For |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `xs` | 2024–2025 | 10 | 4 | 3 | 32 | 420 | 1,500 | 500 | 60 | unit tests: every table ≤ 4,096 rows (smaltdb's exact statistics) |
| `s` | 2022–2025 | 40 | 7 | 6 | 220 | 12k | 60k | 18k | 2k | apps and docs: about smaltbi's current sample, past 8,192-row row groups |
| `m` | 2020–2025 | 150 | 10 | 10 | 900 | 250k | 2M | 500k | 40k | integration: about 4M order lines, past the 200k rows where parallelism starts |
| `l` | 2018–2025 | 600 | 16 | 20 | 4,000 | 600k | 5M | 1.25M | 80k | about 10M order lines: smaltdb's design ceiling |
| `xl` | 2016–2025 | 2,000 | 30 | 40 | 12,000 | 6M | 50M | 12.5M | 600k | stress: about 100M order lines |

Order counts are targets; the story moves the actual numbers. Each tier is a smaller company, not a sample of a bigger
one: an `xs` café sells a few tickets a day.

Measured here (Node 22, one process):

| Tier | What | Time | Size |
| --- | --- | ---: | ---: |
| `xs` | core and all eight views | 1.7 s | 13 MB, 676 files |
| `s` | core and all eight views | 10.5 s | 170 MB, 1,002 files |
| `m` | core | about 60 s | |
| `m` | views: LP 2.7 s, ML 22 s, feeds 14 s | | |
| `l` | core: 6.2M orders, 10.2M order lines, 62.7M rows in all | 4 min | 3.1 GB, 712 files |
| `xl` | one month of core (`--from 2025-12-01`): 1.06M orders, 1.66M lines, its 6M customers | 3 min | 2.0 GB |
| `xl` | core, whole (estimated from `l`'s rate and that month; not run whole here) | about an hour | about 30 GB |

At `l` the biggest tables aren't the sales: `truth_demand` (16.8M rows, weekly) and `inventory` (10.9M, weekly) are
larger than `order_lines`; `--tables` leaves out what a run doesn't need.

## What's in it

**The core** (`core/`, 47 tables in eight groups, `schema.json` and `schema.sql` with every column described and every
foreign key): regions, countries, currencies, cities, tax rates, a 4-5-4 fiscal calendar, holidays, weather, exchange
rates and coffee market prices; the catalogue (departments, categories and leaves with history, products, SKUs with
GTINs, prices, promotions, items, bills of materials, routings, standard costs); the network (plants and their
capabilities over time, distribution centres, cafés and their regions, suppliers, lanes); people (customers,
accounts, employees and their roles over time, subscriptions); sales (orders, lines, returns, reviews); operations
(work orders, purchase orders, shipments, inventory); the story's events; and the hidden truth (`truth_products`,
`truth_customers`, `truth_demand`, `truth_daily`, `truth_reviews`).

**The story** (`events`): the 2020 café closures, a matcha fad, a Brazil frost and coffee price rounds, a European heat
wave, the Monterrey plant opening, the Nimbus pod launch (and its returns), the cobalt kettle's launch, viral moment,
stock-outs and recall, a glass supplier's outage, a loyalty change and its churn wave (customers fade for months before
they leave, so churn can be learned), referrals, the yen's fall, a reorganisation, cafés closing and opening, and
Mexico's last daylight-saving change.

**The views** (`--views`, built from the core in memory up to `m`; each under `views/<view>/`):

| View | For | What's in it |
| --- | --- | --- |
| `bi` | smaltbi, smaltui, smaltnb | `flat_sales` (Superstore-style), `dim_*`, `fact_sales`, `fact_inventory` (closing balance), `fact_budget`, `fact_funnel` |
| `graph` | smaltcy, smaltdb, smaltgl, smaltkit | `nodes`, `relationships` (with valid time), `graph.json` (smaltcy GraphJSON, `xs`/`s`), `create.cypher` (`xs`), `supply_chain.json` (smaltgl's labels) |
| `lp` | smaltlp | per instance `.mps`, `.fixed.mps`, `.lp`, `.json` (its answer); `lp_instances`, `lp_variables`, `lp_constraints`, `lp_terms` (smaltlp/tables), `lp_solutions` |
| `ml` | smaltml, smaltdf, smaltnb | `churn`, `returns`, `segments`, `forecast`: CSV and column-major float64 `X`/`y` files with fixed splits, `.tiefree` and `.binned` (≤ 256 values) compare-safe variants, true probabilities, true clusters, the forecast's oracle |
| `feeds` | smaltfl | `days/` (ten sources' daily files: tills in three dialects, web orders as NDJSON, wholesale in cases and pounds, ERP, WMS, CRM, FX), `answer_key.json`, `deliveries.json`, `loads.json` (a smaltfl data list), `story.json` |
| `geo` | smaltgl, smaltkit | GeoJSON (network, customers, lanes as great circles, café catchments, 1.5 km hexagon cells), delivery `trips` with small-magnitude times |
| `answers` | smaltdb, smaltql, smaltbi, smaltai | 14 questions with SQL and expected rows (recursive CTEs, windows, valid-time joins, semi-additive stock, `NOT IN` with NULLs) |
| `zoo` | every reader | 118 edge values: safe-integer limits, empty and NULL, leading zeros, Unicode, CSV traps, boundary dates and times |

What each view's truth was checked against:

- **LP:** every answer is worked out exactly without a solver (min-cost flow, an exact rational simplex, enumeration,
  dynamic programming), and every one was matched by smaltlp itself from all four inputs (free MPS, fixed MPS, LP and
  tables) at `xs`, `s` and `m`. MILP answers are at a relative gap of 0: smaltlp's default `gapRel` of 1e-4 may stop a
  little short. `node scripts/check-lp.ts --smaltlp ../smaltlp xs s` runs that check again against a checkout of
  smaltlp.
- **Answers:** all 14 match on the in-process smaltdb engine with smaltql at `xs` and `s` (checked from smaltfl, which
  pins both). The answers test runs that check where smaltdb and smaltql are installed, and skips it here, where they
  aren't (DESIGN.md, question 1).
- **Feeds:** smaltfl's own readers check the data list, the deliveries, the versions and the story.
- **ML:** churn reaches a held-out AUC of about 0.72 at `s`, and the true return probabilities score 0.80.

## Layout

- `src/`: the generator, plain ES2022. `world.ts` (everything that doesn't change day by day), `days.ts` (the
  day-by-day pass), `dims.ts` (the other tables), `schema.ts`, `generate.ts`; foundations `rng.ts`, `dmath.ts`,
  `calendar.ts`, `format.ts`, `geo.ts`, `names.ts`; the model `catalog.ts`, `materials.ts`, `products.ts`,
  `network.ts`, `people.ts`, `prices.ts`, `bom.ts`, `weather.ts`, `stories.ts`, `text.ts`, `tiers.ts`.
- `src/views/`: the views (`index.ts` lists them); `src/views/lp/` the LP model, its writers and its exact solvers;
  `src/views/feeds/` the feeds' sources, planting and writing.
- `src/node/`: the CSV sink, the writer and the CLI.
- `test/`: `node --test test/*.test.ts` (foundations, the core's facts and story, every view).
- `scripts/check-lp.ts`: every LP answer against smaltlp.
- `docs/survey/`: the four surveys of every smalt repository the design is sourced from.

```bash
npm ci
```

```bash
npm run check
```

CI (`.github/workflows/ci.yml`) runs the typecheck and the tests, and writes the small tier with every view twice to
check that the bytes are the same.
