# SampleDatasets

**Smalt Coffee & Tea: one generated dataset for every smalt project.** smaltset, the generator here (the package
`@smaltworks/sampledatasets`, its command `smaltset`), makes a fictional coffee and tea company (roasteries, a
glassworks, an equipment plant in Monterrey, cafés, an online shop, wholesale accounts, green coffee from real origins)
on real geography, from a seed, in five sizes, with time, a story, hidden truth and messy daily feeds, and each smalt
project's own view of it. Sample data only: the people, businesses and figures are generated.

## Quick start

The generator needs nothing but Node 22.18 or later.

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
import { makeWorld, generate, MemorySink } from '@smaltworks/sampledatasets';
const sink = new MemorySink();
generate(makeWorld({ tier: 'xs', seed: 1 }), sink);
sink.objects('orders');
```

The same seed and tier give the same bytes in Node and in a browser: no `Math.exp`, `Math.log`, `Math.pow`, `**`,
`Intl` or `Date` reaches an output (`src/dmath.ts` builds its own from exact operations), numbers are written only as
whole numbers or fixed-point strings, and `manifest.json` holds every file's SHA-256 and no time of making.

## Using it from another repository

A commit, a seed and a size always give the same bytes, so a repository pins a commit and generates what it needs.

**Files, from a checkout,** with nothing to install:

```bash
git clone https://github.com/stenhoor/SampleDatasets
```

```bash
node src/node/cli.ts --out ../data/s --tier s --views all
```

**A package, pinned like the other smalt packages.** In the repository's `packed.json`, beside its smaltdb pin (every
pin there is built with one):

```json
"@smaltworks/sampledatasets": {"repo": "stenhoor/SampleDatasets", "ref": "<the 40-character commit>"}
```

`npm run deps` builds and installs it, and it never reaches `package.json` or the lockfile. Then:

```ts
import { makeWorld, generate, MemorySink } from '@smaltworks/sampledatasets'; // in Node, a page or a worker
import { writeDataset } from '@smaltworks/sampledatasets/node'; // files, in Node
```

and `npx smaltset --out DIR --tier xs --views all` runs the CLI. To take a newer generator, move the pin: the commit
says what moved, and a change to the data is one the reference hashes made someone record.

**Changing it:** a branch and a pull request here, with CI passing. A change that moves the data rewrites the reference
hashes and says what moved and why in its commit message; a repository that pins an older commit keeps its data until
it moves the pin.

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

## Checks

`npm run check` runs the typecheck and the tests (`node --test test/*.test.ts`, about 15 s):

- **The stories the data tells,** day by day (`test/core.test.ts`): the frost, the viral kettle, the closures, the
  churn wave, daylight saving, a shorter window at the same rates.
- **Every view's answers:** each LP answer is worked out exactly here (min-cost flow, an exact rational simplex,
  enumeration, dynamic programming) and smaltlp must agree from all four of its inputs (`test/lp-smaltlp.test.ts`;
  integer programs at a gap of 0); the 14 SQL answers must come back from smaltdb and smaltql
  (`test/view-answers.test.ts`); the feeds' files must match their hashes and the core's rows.
- **The reference hashes** (`test/vectors/`): `xs` and `s` at seed 1 with every view, file for file. A change that moves
  a byte of either is made on purpose: rewrite them with `SMALTSET_WRITE_VECTORS=1 node --test test/vectors.test.ts`
  and say what moved in the commit message.

## Developing

```bash
npm ci
```

```bash
npm run deps
```

```bash
npm run check
```

`npm ci` installs TypeScript 7 (as `typescript7`), Node's types and smaltlp, pinned to a commit of
`stenhoor/smaltlp` in `package.json`, and builds `dist/`: the JavaScript and type declarations other repositories
install (`npm run build`, `scripts/build.mjs`; this repository runs `src/` itself, and `npm run check` builds first). smaltdb and smaltql aren't on npm yet: `packed.json` pins each to a commit, and
`npm run deps` (`scripts/fetch-packed.mjs`, as in the other smalt repositories) builds and installs them, again after
every `npm ci`. `npm run deps:latest` moves those pins to the latest commit of each repository's `main`; keep a move
only if `npm run check` passes. The generator itself depends on none of them.

- `src/`: the generator, plain ES2022 with no Node APIs. `world.ts` builds what doesn't change day by day, `days.ts` is
  the day-by-day pass, `dims.ts` the other tables, `schema.ts` describes every table, `tiers.ts` the sizes,
  `stories.ts` the events; `rng.ts`, `dmath.ts`, `calendar.ts` and `format.ts` keep the bytes the same everywhere.
- `src/views/`: each project's view (`index.ts` lists them); `src/views/lp/` the LP model, its writers and its exact
  solvers; `src/views/feeds/` the feeds' sources, planting and writing.
- `src/node/`: the CSV sink, the writer and the CLI.
- `test/package.test.ts`: the built package holds what it should, loads by its name, writes `xs` byte for byte as the
  reference hashes say, and its CLI runs.

CI (`.github/workflows/ci.yml`) runs `npm run check` on every push.
