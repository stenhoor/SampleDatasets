# Survey: the compute kits (smaltlp, smaltml, smaltml-simd, smaltgl) and a unified generated dataset

Surveyed 2026-11-29 from shallow clones of each repository's `main`, read only (no build, test or bench script run).
All paths below are relative to
a folder of shallow clones of `github.com/stenhoor/<repository>` (each path starts with the repository's name).

| Repository | Commit surveyed | Commit date |
| --- | --- | --- |
| smaltlp | `1dbe10a` | 2026-11-24 |
| smaltml | `94015e8` | 2026-11-24 |
| smaltml-simd | `d4a6171` | 2026-11-18 |
| smaltgl | `1355cfc` | 2026-11-15 |
| smaltkit (checked for smaltgl's drawing code) | `4c92567` | 2026-11-23 |

Conventions: a plain statement is a fact, with the file it comes from. **Assumption:** marks anything not confirmed
in the files. **Recommendation:** marks a design suggestion for the dataset (not a fact about the repositories).

---

## 0. The findings that matter most for the dataset's design

1. **Both compute kits test by matching a Python reference, not by recovering planted truth.** smaltlp compares status
   and objective with scipy/HiGHS/PuLP within 1e-7 relative (`smaltlp/test/compare.test.ts:6-33`); smaltml compares
   fitted coefficients, trees, predictions and scores with scikit-learn 1.9.1 and XGBoost 3.4.1 within a per-case
   tolerance (`smaltml/compare/run.py:1-12`, `smaltml/compare/requirements.txt`). The Python side runs once, offline,
   and its answers are frozen into `fixtures/compare.json`; CI runs without Python. So the dataset's "ground truth"
   for these repos is mostly **reference-solver output recorded beside the data** (optimal objective at gap 0, status,
   uniqueness; reference model outputs), plus planted truth where a statistical test needs it.
2. **Generated data is shipped as files that both TypeScript and Python read; Python never regenerates it.** smaltlp's
   benchmark writes MPS files that HiGHS reads (`smaltlp/bench/data.mjs:1-3`); smaltml's writes raw little-endian
   float64 column files that scikit-learn reads (`smaltml/bench/data.mjs:1-2`); the compare harnesses embed their data
   in the fixture (`smaltml/compare/run.py:10-11`). A TypeScript generator for the family therefore has to **write
   Python-readable files with content hashes**, not expect a Python port.
3. **Bit-identical generation across JavaScript engines is not free.** smaltml measured that `Math.exp`, `Math.log`,
   `Math.log1p` differ by one bit between Node 26.13 and Chromium 157 on up to 9.6% of inputs, while `+ − × ÷` and
   `Math.sqrt` are exact (`smaltml/docs/reference/divergences.md:38-50`). Every existing generator uses those functions
   (Box–Muller in `smaltml/bench/data.mjs:11-21` and `smaltgl/src/datasets/random.ts:15-28`; `Math.exp`, `atan2`,
   `hypot`, `asin` across `smaltgl/src/datasets/*.ts`). **Assumption:** the same seed can give different bytes in a
   browser and in Node. A dataset whose files are hashed (smaltfl) or compared bit for bit needs either its own
   transcendental functions built from exact operations, or one generating runtime and shipped files.
4. **smaltlp's limits are about difficulty, not only size.** Its design target is up to about 10⁴–10⁵ variables and
   constraints (`smaltworks/adr/0039-smaltlp-scope-and-architecture.md`, section 1), but the largest LP benchmarked
   is 300 × 450 (`smaltlp/bench/data.mjs:8-12`), and branch-and-bound has no cuts, heuristics or MIP presolve
   (`smaltlp/docs/reference/divergences.md:15-16`): a 10 × 200 binary knapsack took 43.9 s and 58,583 nodes, while a
   140 × 4,040 facility-location MILP took 2.7 s (`smaltlp/bench/results/hard.json`). MILP tiers should be set by
   measured difficulty (nodes, time), recorded with each instance.
5. **smaltml's exact compare tests need specific value structure.** Single trees are matched node for node only on
   data whose splits don't tie (`smaltml/docs/adr/0039-trees-and-forests.md`, decision 3); boosted trees are matched
   split for split only where every column has at most `max_bin` (256) distinct values
   (`smaltml/compare/run.py:866-869`); otherwise the comparison is statistical (mean held-out score within 0.005–0.02).
   Realistic retail columns (prices like 9.99, small integer quantities) tie heavily. **Recommendation:** ship, per ML
   view, both "realistic" columns and "compare-safe" columns (tie-free continuous; ≤256 distinct), and fixed
   train/held-out splits.
6. **smaltml-simd is retired.** smaltworks records it "retired and archived", its kernels moved into smaltml's
   `@smaltworks/smaltml/simd` entry (`smaltworks/DECISIONS.md:382-401`; `smaltml/docs/adr/0040-simd-kernels-in-smaltml.md`).
   Its workloads are smaltml's benchmark matrices plus a wide 50,000 × 200 one (`smaltml-simd/bench/README.md`).
7. **smaltgl puts synthetic data on real geography on purpose,** because its basemap is real OpenStreetMap
   (`smaltgl/src/datasets/places.ts:1-4`: "the geography is real so it sits on the basemap"; the owner's ADR 0001
   decision: "a tech demo of generated real-world data", `smaltgl/docs/adr/0001-smaltgl.md:4-6`). It already has a
   supply-chain generator with 6 suppliers, 5 factories and 9 warehouses at real cities and stores in 26 real cities
   (`smaltgl/src/datasets/places.ts`, `SUPPLY_SITES`, `STORE_CITIES`; `smaltgl/src/datasets/supply-chain.ts`), close
   to the proposed manufacturer-retailer. Keeping points on land took hand-coded shorelines and sea-lane waypoints
   (`places.ts:31-34`, `ships.ts:9-29`, `districts.ts:7-15`); no land/water mask or boundary data is embedded.
8. **Choropleths need polygons the dataset must supply.** smaltgl's `regions` visual matches a location to "a GeoJSON
   file's property" (`smaltgl/docs/guide/embedding.md`, the catalogue table) and smaltkit's SVG maps bundle no shapes:
   "shapes come from the app (a file the author supplies), never bundled here" (`smaltkit/src/maps.ts:1-4`).
9. **Integers must stay within ±2⁵³ and columns must not mix types.** smaltdb returns integers beyond the safe range as
   `bigint` (`smaltdb/docs/SQL_DIALECT.md:27`); smaltml has no `bigint` handling at all (no match for "bigint" in
   `smaltml/src`), and fails a column that mixes numbers and text (`smaltml/src/core/table.ts`, `column()`).
10. **GPU columns are 32-bit.** smaltgl filters take `Float32Array` values (`smaltgl/docs/reference/api.md:65`) and
    positions are stored as 32-bit offsets from a nearby origin (`smaltgl/docs/architecture.md:38`). **Assumption:**
    an epoch timestamp as a filter or playback column would lose precision in float32; smaltgl's own generators use
    small-magnitude times (hour of day, seconds since midnight, fractional year).

---

## 1. smaltlp: linear and mixed-integer programming

### 1.1 What it is, and status

- A TypeScript LP/MILP library in the Kits layer, `@smaltworks/smaltlp` 0.14.0, no runtime dependencies
  (`smaltlp/package.json`; `smaltlp/CLAUDE.md`, "Rules"). Two front doors over one core: a PuLP-4.2-style modelling
  layer and scipy's `linprog()`/`milp()` (`smaltworks/adr/0039-smaltlp-scope-and-architecture.md`, section 3).
- ADR 0039 is **proposed**, waiting on the owner's acceptance (`smaltworks/DECISION-QUEUE.md:17`). Phase 1 is done and
  phase 2 begun: the modelling layer, `linprog()`, the bounded dual simplex with a sparse LU, presolve, MPS, `milp()`
  with branch-and-bound and warm starts, compare tests and the docs site (`smaltworks/WORK.md`, smaltlp row; ADR 0039,
  "Decided 2026-11-19", item 3). The README still says "phase 1, first slice, under way" (`smaltlp/README.md:9`), older
  than WORK.md.
- Algorithms: bounded dual simplex in 64-bit floats with dual steepest edge, bound-flipping ratio test and Harris's two
  passes, over a sparse LU with Markowitz pivoting and product-form updates (`smaltlp/src/lp/simplex.ts:1-21`;
  `smaltlp/docs/reference/linprog.md`, Notes). Branch-and-bound: depth first to a first integer solution, then best
  bound; branching on the most fractional variable; `INT_TOL` and `ABS_GAP` 1e-6, HiGHS's defaults
  (`smaltlp/src/mip/branch.ts:1-24`). Gomory cuts were built and measured slower on every benchmark problem, so cuts
  wait for a benchmark that shows a gain (ADR 0039, "Decided 2026-11-19", item 3).

### 1.2 Problem classes

| Class | Status | Source |
| --- | --- | --- |
| LP (continuous) | Built | `smaltlp/src/lp/` |
| MILP (integer, binary, mixed) | Built: branch-and-bound, warm starts; no cuts, heuristics or MIP presolve | `smaltlp/src/mip/`; `smaltlp/docs/reference/divergences.md:15-16` |
| Semi-continuous / semi-integer (`integrality` 2, 3) | Not yet: fails `LP_UNSUPPORTED` | `smaltlp/docs/reference/milp.md`, Errors |
| SOS, indicator constraints (LP files) | Not supported | `smaltlp/docs/reference/divergences.md:18-19` |
| QP, constraint programming | Left out; each needs a new ADR | ADR 0039, section 1, "Left out" |
| Interior point | Later, as the first test of a SIMD kernel (A·D·Aᵀ), after MIP is solid | ADR 0039, "Decided 2026-11-19", item 2 |
| PDLP on WebGPU (32-bit, 64-bit check, crossover) | Later, research spike first; kept only where ≥2× faster | ADR 0039, section 7 |

### 1.3 Input formats

- **Matrices (scipy):** `linprog(c, { AUb, bUb, AEq, bEq, bounds, maxIter, tol, presolve, integrality })` and
  `milp(c, { integrality, bounds: { lb, ub }, constraints: { A, lb, ub } | [...], nodeLimit, timeLimit, mipRelGap,
  presolve })`; a matrix is rows of numbers or sparse triplets `{ rows, cols, i, j, v }`
  (`smaltlp/docs/reference/linprog.md`, `milp.md`; `smaltlp/src/core/sparse.ts:19-29`). Status codes are scipy's:
  linprog 0 optimal, 1 iteration limit, 2 infeasible, 3 unbounded, 4 numerical; milp 0, 1 (node/time limit), 2, 4
  ("unbounded or infeasible") (`smaltlp/docs/reference/linprog.md`, `milp.md`, Returns). Not supported: `method`,
  `callback`, `x0` (`smaltlp/docs/reference/divergences.md:17`).
- **Modelling layer (PuLP 4.2):** `LpProblem`, `addVariable(name, low, up, cat)`, `lpSum`, `lpDot`, named
  constraints, `solve()` / `solveSync()`, `LpSolveStats`, PuLP status codes (`smaltlp/docs/guide/models.md`;
  `smaltlp/CLAUDE.md`, "Layout"). Spaces in names become underscores (`smaltlp/src/model/index.ts:295-305`).
- **Files:** MPS free and fixed, and CPLEX LP, read and written (`smaltlp/src/io/mps.ts`, `lp.ts`). Fixed MPS: names at
  most 8 characters and numbers at most 12 characters, else `LP_VALUE` (`smaltlp/src/io/mps.ts:316-338`). Not
  supported: MPS SC bounds, quadratic sections, more than one RHS/RANGES/BOUNDS set; LP quadratic terms, indicator
  constraints, semi-continuous and SOS sections; a constant on an LP constraint's left side fails where HiGHS ignores
  it (`smaltlp/docs/reference/divergences.md:18-19, 42-43`).
- **Tables:** `@smaltworks/smaltlp/tables` builds models from row objects (smaltdb `db.query()`, smaltdf
  `toObjects()`) or `{ columns, rows }` (smaltdf `collect()`), importing neither: `addVariables(prob, table, { name,
  lowBound, upBound, cat })` (bounds and category fixed or read from columns), `dotColumn(table, column, vars)` for an
  objective, `addConstraints(prob, limits: { rows, name, sense, rhs }, terms: { rows, constraint, variable,
  coefficient })` (a **long** terms table), and answers back as rows: `variableRows`, `constraintRows`, `withColumn`
  (`smaltlp/docs/guide/tables.md`; `smaltlp/docs/reference/tables/*.md`). A bigint that fits is read as a number
  (`smaltlp/src/tables/index.ts:49-56`).
- **Worker:** solves off the main thread (`smaltlp/src/worker/`; `smaltlp/test/worker.test.ts`).
- **Query route (later):** a plugin-registered scalar `solve_lp(model)` returning `{ status, objective, x }`, via
  smaltdb ADR 0036 (ADR 0039, section 5).

### 1.4 Presolve (and scaling)

- Presolve removes empty rows, fixed columns and singleton rows, repeated until none applies; postsolve restores values,
  duals and a basis (`smaltlp/src/lp/presolve.ts:1-18`). For MILP it simplifies the root LP only
  (`smaltlp/docs/reference/milp.md`, `presolve`). HiGHS's presolve does much more (doubleton equations, dominated
  columns, bound tightening) (`smaltlp/docs/reference/divergences.md:22-23`).
- ADR 0039 section 1 lists "presolve and scaling" for phase 1, but **no scaling routine is found in `smaltlp/src`**
  (a search for "scal" finds only a parameter named `scale` in `simplex.ts:214-221`). **Assumption:** scaling is not
  built yet. A dataset with costs and coefficients spanning many orders of magnitude would test this.

### 1.5 The compare harness: how cases are generated and stored

- `compare/run.py` runs every case through scipy 1.18.1 `linprog`/`milp` (HiGHS), PuLP 4.2.0 with HiGHS, and highspy
  1.16.0's MPS and LP readers, and writes `fixtures/compare.json`; `test/compare.test.ts` checks smaltlp against it
  without Python (`smaltlp/compare/run.py:1-8`; `smaltlp/compare/requirements.txt`; `smaltlp/CLAUDE.md`, "Compare
  tests"). Pinned packages: highspy 1.16.0, scipy 1.18.1, PuLP 4.2.0, numpy 2.5.5, orloge 1.0.0, approved by the owner
  2026-11-17 (`smaltlp/compare/requirements.txt`).
- "Every case is our own: hand-written, or generated here from a fixed seed. No outside test sets are stored."
  (`smaltlp/compare/run.py:7`).
- Cases in the fixture (counted from `smaltlp/fixtures/compare.json`, 320 KB):

| Section | Cases | How made |
| --- | --- | --- |
| `linprog` | 133: 13 hand-written + 120 random | `random.Random(seed)`, seeds 1–120; n 2–14, up to 10 inequality and 3 equality rows; ~10% made infeasible on purpose (`run.py:66-111`) |
| `milp` | 90: 10 hand-written + 80 random | `random.Random(1000 + seed)`, seeds 1–80; n 2–12, m 1–8; ~10% infeasible for integers (`run.py:135-178`) |
| `model` | 9 JSON specs | plan, mix, diet, infeasible, unbounded, knapsack, trucks, odd, integers_unbounded (`run.py:204-250`) |
| `mps` / `lp` / `lpRejected` / `lpDivergent` | 6 / 5 / 2 / 1 files | hand-written texts (`run.py:256-453`) |
| `written` | 11 | smaltlp's writers' output read back by HiGHS (`run.py:495-515`; `compare/write.ts`) |

- Outcomes in the fixture: linprog 89 optimal, 25 unbounded, 19 infeasible; milp 75 optimal, 13 infeasible, 2 status 4.
  Only 8 linprog cases are marked `unique` (a single optimal x and duals) (counted from the fixture).
- Hand-written models (`run.py:93-109, 160-176, 204-250`): scipy's documentation examples, a production plan, Beale's
  cycling example, presolve chains, knapsack, assignment (3 × 3), set cover, a diet (bread, milk, beans with calories,
  protein, fat), integer trucks with overtime.
- What is stored per case: the inputs; `status`; `fun`; and, only where `unique`, `x`, all marginals (and PuLP's
  `varValue`, `dj`, `pi`, `slack`). MILP is solved with `mip_rel_gap: 0`, "so its objective is the optimum, not one
  within 1e-4" (`run.py:115-131`). Infinities are written as the strings `"Infinity"`/`"-Infinity"` (`run.py:24-31`).
- Agreement rule: same status, objective within 1e-7 relative; x and duals only where unique; MILP x must be whole, in
  bounds and feasible (`smaltlp/test/compare.test.ts:1-33, 62-88`). ADR 0039 section 6: "Where a problem has several
  optimal solutions, the check is on the objective and on feasibility, not on x."

### 1.6 Other ways smaltlp's tests know the optimum today

- **KKT checks, no reference solver:** 200 small random LPs, 12 larger sparse ones (60 inequality + 15 equality rows ×
  90 columns, density 0.08), 150 "boxed" ones, 100 without presolve; primal and dual feasibility, stationarity,
  complementary slackness and zero duality gap at 1e-6 (`smaltlp/test/kkt.test.ts:1-162`).
- **Exhaustive enumeration:** 60 random integer programs (2–5 variables, 1–4 rows) solved by listing every integer
  point in the box (`smaltlp/test/milp.test.ts:31-66`).
- **Hand-computed results** in docs tables and unit tests (e.g. production plan 36, scipy example −22, trucks 2350)
  (`smaltlp/docs/guide/*.md`; `smaltlp/test/linprog.test.ts`; `smaltlp/test/model.test.ts`).
- **Benchmarks:** LP objectives must agree with HiGHS within 1e-7 or the report fails (`smaltlp/bench/report.mjs:1-3,
  17-22`); MILP warm and cold runs must reach the same objective (`smaltlp/bench/warm.mjs:42`); the hard MILPs record
  smaltlp's own objective with no outside check (`smaltlp/bench/hard.mjs:21-29`).
- **Feasible by construction:** the LP benchmark generator sets every b ≥ a·x₀ for a point x₀ in the boxes, so each
  instance is feasible and bounded (`smaltlp/bench/data.mjs:1-3, 20-49`).

### 1.7 Benchmark instances and sizes

| Benchmark | Instances | Generator | Results (Node 22, Xeon 2.1 GHz) |
| --- | --- | --- | --- |
| LP vs HiGHS | lp-50x75, lp-150x225, lp-300x450 (rows × cols), ~10% dense, all ≤ rows, boxes [0, 10] | seeded LCG, free MPS in `bench/data/` (git-ignored) (`smaltlp/bench/data.mjs:8-58`; `smaltlp/.gitignore`) | 1.91 / 4.17 / 12.5 ms vs HiGHS defaults 0.70 / 2.98 / 6.96 ms (`smaltlp/docs/research/benchmarks.md`) |
| MILP warm vs cold | knapsack 10×30 … 30×80; facility 40×310, 65×765, 80×1,220 | `bench/problems.mjs:77-85` (seeds encode sizes) | 10.6–146 ms warm (`smaltlp/bench/results/warm.json`) |
| MILP "hard" | knapsack 10×100, 10×150, 20×200, 10×200; facility 110×2,430, 140×4,040 | `bench/problems.mjs:92-99` | 0.8 s … 43.9 s; 974 … 58,583 nodes (`smaltlp/bench/results/hard.json`) |

- The facility-location generator is close to the proposed dataset's network: F facilities and K customers at random
  points in a 100 × 100 square, demands 5–34, capacities 15–40% of total demand, fixed costs 400–1,199, shipping cost a
  hundredth of the distance per unit (`smaltlp/bench/problems.mjs:5-10, 40-74`).
- **Netlib and MIPLIB:** planned, "downloaded in CI, by URL and checksum, and not committed until their terms are
  checked" (ADR 0039, section 6); "Next: … Netlib and MIPLIB when CI can download them" (`smaltworks/WORK.md`). No code
  for them exists in the repository (only a mention in `smaltlp/docs/research/benchmarks.md:16`). A speed target is set
  once there is a public benchmark set (ADR 0039, "Decided 2026-11-19", item 1).

### 1.8 What "large" is for smaltlp in the browser

- Design target: "small to medium, up to about 10⁴ to 10⁵ variables and constraints … Larger models aren't refused"
  (ADR 0039, section 1).
- Measured so far: LP to 300 × 450; MILP to 140 × 4,040 (facility, 40 binaries) in 2.7 s, and binary knapsacks of 200
  items in 38–44 s (`smaltlp/bench/results/hard.json`). The docs say smaltlp "solves fewer problems than HiGHS in the
  same time" and that problems with many integer variables "take far longer" (`smaltlp/docs/reference/milp.md`;
  `smaltlp/docs/guide/integers.md`, "What to know").
- **Assumption:** LPs of 10⁴–10⁵ rows/columns are untested territory today (no benchmark above 300 × 450); MILPs with
  more than a few hundred weakly-relaxed binaries will be "large" (tens of seconds or more) until cuts and heuristics
  land.

### 1.9 Roadmap a dataset should anticipate

- Phase 2 continuing: reliability branching, integer presolve, primal heuristics (ADR 0039, section 1).
- Phase 3: cutting planes (Gomory, MIR, cover) and heuristics, when a benchmark shows they gain (section 1; "Decided
  2026-11-19", item 3).
- Netlib LPs and MIPLIB 2017 "easy" in CI (section 6).
- Later: interior point (SIMD A·D·Aᵀ), WebGPU PDLP with 64-bit check and crossover, `device: 'auto'` only where ≥2×
  faster (sections 7, 8; "Decided", item 2). **Assumption:** GPU/PDLP spikes need large sparse LPs (10⁵+), since ADR
  0039 notes a CPU simplex beats GPU PDHG on small LPs (Context, "LP on the GPU").
- Query route `solve_lp(model)` through a smaltdb plugin (section 5).

### 1.10 Data-driven models that would be natural tests

Already present in some form: transportation (the linprog "working demo": two depots, three shops,
`smaltlp/docs/reference/linprog.md`), production planning (`compare/run.py:96, 206-211`; `docs/guide/models.md`), diet
(`run.py:217-222`; `docs/reference/tables/add-constraints.md`), knapsack, assignment, set cover, integer fleet sizing
(trucks), capacitated facility location (`bench/problems.mjs`).

**Recommendation** (from the proposed company, each with an LP/MILP flavour and a tables → model path):

| Model | Built from the dataset's tables | Kind |
| --- | --- | --- |
| Transportation / transshipment | plant and warehouse supplies, store or region demand per period, lane costs and capacities | LP (totally unimodular: integral optimum with integer data) |
| Multi-period production planning | plant × product hours and costs, capacities, demand forecast, holding and backorder costs, overtime | LP |
| Capacitated lot-sizing | the above plus setup costs/times and minimum lots | MILP |
| Facility location / network design | candidate plants or warehouses, fixed costs, capacities, open/close over the horizon | MILP (smaltlp's `facility` structure) |
| Blending / recipes | raw materials, specs, product formulas | LP |
| Assignment, set cover | customers to stores within a radius; stores covering regions | ILP |
| Workforce/shift scheduling | store staffing needs by hour | ILP (covering) |
| Promotion selection | candidate promotions, uplift, budget | knapsack ILP |
| Two-stage stochastic planning | true-demand scenarios | large LP (deterministic equivalent): a natural L/XL instance |

### 1.11 What smaltlp needs from the dataset

**Recommendation:**

- **Per instance, as files:** free MPS (always), fixed MPS where names ≤ 8 characters and numbers ≤ 12 characters
  (else provide a short-name map), and CPLEX LP; plus the **tables** form smaltlp's `/tables` API takes: a variables
  table (name, bounds, category, objective coefficient), a limits table (name, sense, rhs) and a long terms table
  (constraint, variable, coefficient).
- **Per instance, truth:** status; optimal objective from HiGHS (highspy) at `mip_rel_gap = 0`, with solver version;
  whether x and the duals are unique (only then can x, marginals, `pi`, `dj` be checked); x and duals when unique; for
  MILP a feasible optimal x, HiGHS's node count and time as difficulty metadata; tolerance (smaltlp uses 1e-7
  relative). Where cheap, a construction certificate (an instance built around a known primal/dual optimal pair) as a
  second source of truth.
- **Deliberate edge cases:** infeasible (demand above capacity), unbounded, "unbounded or infeasible" MILPs (status
  4), degenerate and multiple-optima instances (transportation problems are often degenerate), and badly scaled
  variants (cents vs millions), each with its expected status.
- **Tiers** (by size and, for MILP, by difficulty): XS ≤ ~50 variables (the compare fixture's range: n ≤ 14 today);
  S 10²–10³ (today's benchmarks); M ~10⁴ and L ~10⁵ (ADR 0039's design range); XL beyond (for the GPU/PDLP spike).
  MILP: XS with brute-force-checkable optima, S solving in under a second, M in seconds, L in minutes.
- **Sequences:** related instances (e.g. a daily re-plan of the same network) for benchmarking repeated solves.
  Warm starts are used inside branch-and-bound; the public `linprog` has no `x0`/basis option
  (`smaltlp/docs/reference/divergences.md:17`).

### 1.12 What "linear programming" alone would miss here

MILP (the current phase's work), duals and reduced costs on unique optima, exact status codes for infeasible and
unbounded cases, file-format details (fixed-MPS name and number widths, RANGES, bound types, OBJSENSE, integer
markers), the long-table shape of `/tables`, difficulty-controlled MILP tiers, recorded gap-0 optima, scaling stress,
and Netlib/MIPLIB comparability later.

---

## 2. smaltml: machine learning on tables

### 2.1 What it is, and status

- A TypeScript ML library in the Kits layer, `@smaltworks/smaltml` 0.1.0, following scikit-learn's models, parameters,
  defaults and results, CPU in 64-bit floats everywhere, threads where memory can be shared, WebGPU for heavy steps;
  models save as JSON (`smaltml/README.md`; `smaltml/docs/adr/0024-smaltml-scope-and-architecture.md`, sections 1-6).
- Phase 1 and phase 2 are built; phase 3 (boosted trees) has steps 1–4 of 8 built (`smaltml/README.md:15-20`;
  `smaltml/docs/adr/0039-trees-and-forests.md`; `smaltml/docs/adr/0044-phase-3-boosted-trees.md`, steps 1–4).
- Data in: a `Matrix` (column-major `Float64Array`), rows, or named columns; text categories allowed only for the
  encoders and `ColumnTransformer` (ADR 0024, section 4; `smaltml/src/core/table.ts`).

### 2.2 Estimators by phase

| Phase | Built | Planned | Source |
| --- | --- | --- | --- |
| 1 | Standard/MinMax/Robust scalers, `SimpleImputer`, `OneHotEncoder` and `OrdinalEncoder` (infrequent categories), `ColumnTransformer`, `pipeline`; Linear, Ridge, Lasso, ElasticNet, LogisticRegression (lbfgs, newton-cholesky, saga), `MultiOutputRegressor` and 2-D y; metrics (MSE, MAE, R², accuracy, precision, recall, F1, ROC AUC, log loss, confusion matrix); `trainTestSplit` (stratify), KFold, StratifiedKFold, GroupKFold, `crossValScore`, `crossValidate`, `GridSearchCV`; JSON models, registry (memory or smaltdb table), `predict()`, worker, threads, WebGPU predictions and logistic fits | – | `smaltml/README.md:15-20`; `smaltml/docs/reference/` |
| 2 | Decision trees (CART), random forests, extra trees, feature importances | Trees: missing values, `ccp_alpha`, criteria `absolute_error` and `poisson` (not yet) | `smaltml/docs/adr/0039-trees-and-forests.md`; `smaltml/docs/reference/divergences.md`, "Not yet supported" |
| 3 | `BoostedTreesRegressor` (squared error), `BoostedTreesClassifier` (binary:logistic, multi:softprob), missing values down a learned branch, exact weighted-quantile cuts above `maxBin` | Sampling (`subsample`, `colsample_*`), early stopping with an eval set, XGBoost JSON both ways, threads then WebGPU; open: more objectives (Poisson, Tweedie, gamma, absolute error, pseudo-Huber, `rank:*`, `survival:*`), native categorical columns, lossguide, dart, monotone constraints, SHAP | `smaltml/docs/adr/0044-phase-3-boosted-trees.md`, decisions 8, "Still to decide" |
| 4 | – | k-nearest neighbours, naive Bayes (Gaussian, multinomial), linear SVMs, k-means, DBSCAN, agglomerative, Gaussian mixtures, PCA, truncated SVD | ADR 0024, section 1; `smaltworks/WORK.md` (M5) |
| 5 | – | Isolation forest, local outlier factor | ADR 0024, section 1 (M6) |
| Open | – | Time series forecasting; importing models beyond XGBoost (ONNX) | ADR 0024, "Still to decide", 1-2 |
| Out | – | Neural networks; text and embeddings (tokenizing, TF-IDF, vector search); recommenders | ADR 0024, section 1, "Left out" |

### 2.3 Compare cases against scikit-learn and XGBoost

- **Data:** neither scikit-learn's `make_*` generators nor real datasets (no `sklearn.datasets` import in
  `smaltml/compare/run.py`). Each case's data is made in the script with NumPy's seeded generator and written into the
  fixture, "so smaltml reads exactly the numbers scikit-learn did" (`run.py:10-11`). The main stream is
  `np.random.default_rng(20261114)` (`run.py:28`); later blocks use their own seeds (7, 11, 12, 13, 14, 21,
  and 40+, 50+, 60+ per draw) (`run.py:757-763, 840, 875-935, 977-1000`). New cases are "appended, so the cases above keep their data"
  (e.g. `run.py:334, 348, 366`).
- **Generators:** `features(n, p, scale, shift)` normal columns at different scales (`run.py:39-44`);
  `classification(n, p, k, sep)` Gaussian blobs (`run.py:92-96`); `regression_data(n, p, informative)` sparse linear
  truth plus noise (`run.py:229-233`); `forest_data` with a nonlinear target `2x₀ − x₁ + sin(3x₂) + x₃x₄` and three
  labels cut from it (`run.py:757-763`); sparse binary columns (12% ones) for constant-in-node cases (`run.py:840-846`);
  `boost_data` with few distinct values per column for exact XGBoost matching (`run.py:879-880`); missing values at
  15% with informative missingness (`ym = 25` where column 0 is missing) (`run.py:929-935`); an imbalanced binary set
  (`run.py:392`); stratification with a rare class 90/7/3 (`run.py:418`).
- **Size:** 274 cases (scikit-learn 1.9.1, NumPy 2.5.4, XGBoost 3.4.1); training sets of 3 to 2,000 rows, held-out
  sets up to 4,000 rows, at most 12 columns; 43 cases with missing values in X, 22 with text in X; the fixture is
  11.1 MB, committed (counted from `smaltml/fixtures/compare.json`).
- **Tolerances:** per case, from 0 (encoders, folds) through 1e-12 (scalers, metrics), 1e-9 (linear), 1e-7–1e-5
  (iterative fits run to convergence, XGBoost's 32-bit arithmetic), 1e-3–2e-3 (fits stopped at their default
  iterations), to statistical margins: forests' mean held-out score over 5–50
  seeds within 0.005–0.02, set at three standard errors of scikit-learn's seed-to-seed spread
  (`run.py:730-797, 798-863`); boosted trees above `max_bin` within 0.02 over three draws (`run.py:969-1011`).
- **Value structure that the exact cases depend on:** no tied splits for single trees
  (`smaltml/docs/adr/0039-trees-and-forests.md`, decision 3; `run.py:702, 735-736`); at most 256 distinct values per
  column for exact boosted trees (`run.py:866-869`); randomness passed in where the algorithm draws (ADR 0024,
  section 7: "the first centres for k-means").

### 2.4 Benchmark data and sizes

- CPU against scikit-learn: **10,000 × 20** and **200,000 × 50**, column-major little-endian float64 files written by
  a seeded generator (mulberry32 + Box–Muller); columns of scale 0.5 + 20|N| and offset 10N; y linear plus N(0, 1);
  two- and three-class labels from the standardized score (thresholds 0 and ±0.6); `bench/data/` is regenerated, not
  committed (`smaltml/bench/data.mjs`; `smaltml/.gitignore`). Same rule for both sides: median of ≥7 runs (3 for the
  large data) until a second has passed (`smaltml/bench/smaltml.mjs`; `smaltml/bench/reference.py`).
- What it shows: e.g. at 200k × 50 on one thread, boosted trees 27.3 s (regressor) and 71.9 s (3-class classifier)
  against XGBoost's 7.1 s and 16.8 s; a 10-tree random forest 19.8 s against scikit-learn's 63.7 s
  (`smaltml/docs/research/benchmarks.md`, "200k × 50").
- WebGPU: `matMul` over n ∈ {1k, 4k, 16k, 64k, 256k} × p ∈ {16, 64} × k ∈ {1, 3, 8}; logistic fits over n from 10k
  to 1M, p ∈ {10, 50, 100}, 2/3/8 classes, capped at n·p ≤ 2·10⁷ (`smaltml/bench/gpu.mjs:78-81, 127-131`).
- Thresholds a tier should straddle: threads from `PARALLEL_MIN_VALUES` = 2²⁰ numbers in X
  (`smaltml/src/parallel/index.ts:22`; `smaltml/docs/guide/hardware.md`); GPU from `GPU_MIN_WORK` = 2²² multiply-adds
  (`smaltml/src/gpu/index.ts:28`). Threads in a browser need a cross-origin isolated page (`hardware.md:36`).

### 2.5 Input conventions the dataset must respect

- Missing values are `NaN`; in named columns `null` too; models that can't take them fail `ML_VALUE` naming the column;
  boosted trees take them as they are (`smaltml/docs/guide/preparing-data.md`; ADR 0024, section 5).
- A column is numbers or text, never both (`ML_VALUE`) (`smaltml/src/core/table.ts`, `column()`); labels are numbers
  or strings, not mixed (`smaltml/docs/reference/divergences.md`, "Labels").
- No `bigint` handling anywhere in `smaltml/src` (search for "bigint"); smaltdb surfaces integers outside the safe
  range as `bigint` (`smaltdb/docs/SQL_DIALECT.md:27`).
- Seeds are smaltml's own (xoshiro128**), so a seeded split matches itself, not scikit-learn's
  (`smaltml/src/core/random.ts:1-5`).

### 2.6 Data needs, item by item

| Need | Evidence in smaltml | Dataset source (**Recommendation**) |
| --- | --- | --- |
| Binary classification | logistic, trees, boosted (`run.py`) | churn; return of an order line; late shipment |
| Multiclass (3–8) | logistic to 5 classes, boosted to 4, GPU to 8 (`run.py`, `bench/gpu.mjs`) | return reason; customer segment; product category |
| Imbalanced | class weights, `balanced`, rare-class stratify (`run.py:388-437`) | returns (~5–10%), fraud (<1%) |
| Regression | linear family, trees, boosted | units sold; delivery lead time; basket value |
| Missing values (incl. informative) | imputers, scalers, boosted trees (`run.py:929-967`) | messy-feed gaps (MCAR), missingness tied to the label (MNAR) |
| Categoricals, infrequent categories | encoders' `min_frequency`, `max_categories` (`run.py:587-623`) | region, channel, store format; SKU and ZIP as high cardinality |
| Sample and class weights | across models (`run.py:366-412`) | revenue or exposure weights |
| Groups (leakage-free CV) | `GroupKFold` (`run.py:625-641`) | store, customer, product ids |
| Several targets | ADR 0037; `run.py:548-585` | units and revenue; several products |
| Clustering, PCA (phase 4) | planned | latent customer segments; store KPIs with a known low-rank structure |
| Anomalies with labels (phase 5) | planned | planted fraud, price errors, duplicate orders |
| Time series | open point | weekly store × product series with known components |
| Text | **out of scope** (ADR 0024) | not for smaltml |
| Drift | nothing specific yet | product lifecycles, price regimes, store openings |

### 2.7 What smaltml needs from the dataset

**Recommendation:**

- **ML-ready views** (fixed feature matrices with documented column order and encoding), not only raw tables, so
  the TypeScript side and the Python reference build identical X and y. Each view: train/held-out split ids, group ids,
  sample weights, and both realistic and compare-safe numeric columns (tie-free; ≤256 distinct values).
- **Truth per view:** generating formula and coefficients (true demand, elasticities, hazard), noise variance (an upper
  bound on achievable R² or accuracy, useful for setting statistical margins), true probabilities per row for
  classification (Bayes-optimal log loss/AUC), latent segment labels and their count, the true rank and loadings for
  PCA views, anomaly labels with type and contamination rate, change points for drift.
- **Tiers:** XS 100–2,000 rows × ≤12 columns (today's committed compare range; the fixture is already 11 MB); S
  10,000 × 20; M 200,000 × 50 (≈80 MB of float64; derived arithmetic) and a wide 50,000 × 200; L to n·p ≈ 2·10⁷
  (1M × 10, 200k × 100: the GPU bench's cap); XL beyond (Node only; **assumption:** browser memory is the limit).
  Straddle 2²⁰ values (threads) and 2²² multiply-adds (GPU).
- **Formats:** column-major little-endian float64 files (the bench convention) and CSV/Parquet tables for smaltdb;
  JSON with `NaN` as `null` where embedded in fixtures; integers within ±2⁵³.
- **Docs-sized slices:** smaltml's guides use hand-written toy tables (flats and rent, customers who renewed, delivery
  times, exam passes) (`smaltml/docs/guide/quick-start.md:23`, `preparing-data.md:17`, `training.md:16, 70`), and
  smaltdb ADR 0036's predict examples use `customers(id, age, spend, tenure)` with a `churn` model and a `segment`
  classifier (`smaltworks/adr/imported/smaltdb/0036-user-defined-functions.md:125-135`). An XS customers table with
  those columns would serve both.

### 2.8 What "forecasting" alone would miss here

Classification (binary, multiclass, imbalanced), clustering/PCA/anomaly detection with labels (phases 4–5), missing
values including informative missingness, categorical and high-cardinality columns, weights, groups, several targets,
tie and distinct-value structure for exact compare tests, fixed splits and seeds. And forecasting itself: time series
is an **open point** in smaltml (ADR 0024, "Still to decide", 1), not yet in scope; text is explicitly out.

---

## 3. smaltml-simd: SIMD kernels (retired)

### 3.1 What it is, and status

- Was `@smaltworks/smaltml-simd` 0.14.0, an optional plugin of WebAssembly SIMD kernels written by TypeScript at run
  time: `gramPart` (XᵀX), `matMul`, logistic row steps (`smaltml-simd/README.md`; `smaltml-simd/CLAUDE.md`).
- **Retired:** the owner moved the kernels into smaltml's own entry point `@smaltworks/smaltml/simd` on 2026-11-18;
  "smaltml-simd is retired and archived. Its last PR (stenhoor/smaltml-simd#8) was closed unmerged"
  (`smaltworks/DECISIONS.md:382-401`; `smaltml/docs/adr/0040-simd-kernels-in-smaltml.md`, decisions 1, 7). The clone's
  README still shows "work in progress" with no retirement notice (`smaltml-simd/README.md:17`). **Assumption:** the
  GitHub archive state was not checked (the API was not reachable from this session). smaltml's `src/simd/` now also
  has a `treeSplits` kernel (`smaltml/src/simd/splits.ts`).

### 3.2 Workloads and sizes

- Fits (LinearRegression, Ridge, Lasso, ElasticNet, LogisticRegression newton-cholesky and lbfgs with 2 and 3 classes)
  on **10,000 × 20, 200,000 × 50 and 50,000 × 200**, from smaltml's benchmark generator; one thread and four; plain
  SIMD and fused multiply-add (`smaltml-simd/bench/fits.ts:1-30`; `smaltml-simd/bench/README.md`).
- `matMul` shapes: 200k × 50 · 50 × 1, 200k × 50 · 50 × 3, 50k × 200 · 200 × 10, 1,000 × 500 · 500 × 500
  (`smaltml-simd/bench/README.md`, "The fits and the product, again").
- Kernel tests on odd sizes, against plain loops: `gramPart` on 1×1, 2×3, 7×4, 513×5, 1,300×11, 2,049×9, 600×33 and a
  300-column memory case; `matMul` on [n, p, k] from [1, 1, 1] to [1,000, 3, 17] (`smaltml-simd/test/gram.test.ts:30-71`;
  `smaltml-simd/test/matmul.test.ts:23`).
- Findings that matter for data: gains grow with the number of columns (XᵀX's work grows with their square): 1.9–2.4×
  at 200k × 50, 2.9–3.7× at 50k × 200 on one thread, plain SIMD and fused multiply-add together; `matMul` with one output column is slower than plain TypeScript
  (0.8×) (`smaltml-simd/bench/README.md`, 2026-11-18 tables).

### 3.3 What it needs from the dataset

**Recommendation:** dense float64, column-major matrices including wide ones (p ≥ 200) and odd sizes (not multiples of
2 or 4) for remainder paths, at the M tier's row counts. Nothing else: the kernels are data-agnostic.

---

## 4. smaltgl: maps on the GPU

### 4.1 What it is, and status

- `@smaltworks/smaltgl` 0.1.0, WebGPU only: points, heatmaps, hexagon and grid bins, arcs, paths/trips over time and
  polygons (seven layer kinds), 3D extrusion, GPU filters and playback, picking, a vector basemap from OpenFreeMap
  drawn by its own renderer, GeoJSON and CSV import, adapters for smaltdb and smaltcy, generated sample datasets, a
  tech demo (`smaltgl/README.md:9-15`; `smaltgl/docs/adr/0001-smaltgl.md`).
- The drawing code lives in smaltkit as `smaltkit/geo/<piece>`; smaltgl keeps the datasets, host plugins, docs, demo
  and browser tests (`smaltgl/docs/adr/0003-visuals-in-smaltkit.md`). smaltgl pins `smaltkit` to a fork commit
  (`github:apbeers/smaltkit#ba10e98…`) and smaltcy to `apbeers/smalt-graph-db` (`smaltgl/package.json`);
  stenhoor/smaltkit's `main` at `4c92567` has no `src/geo` and no `geo` exports (`smaltkit/src/`, `smaltkit/package.json`).
  smaltworks decided these dependencies move to family repositories (`smaltworks/DECISIONS.md:285-287`). Latest commit
  2026-11-15, the oldest of the four.

### 4.2 Every generated dataset

All generators are deterministic for a seed, write straight into typed arrays, and run in a worker via
`generate(name, size, seed?)` (`smaltgl/src/datasets/generators.ts:1-5`; `smaltgl/src/datasets/index.ts:28-35`;
`smaltgl/src/datasets/worker.ts`). Randomness: mulberry32, a Box–Muller Gaussian, a weighted picker, haversine
distances (`smaltgl/src/datasets/random.ts`).

| Generator (default seed) | Kind | Schema (types) | Sizes offered | How coordinates are produced | Source |
| --- | --- | --- | --- | --- | --- |
| `rides` (1) | points | `lng`, `lat`, `dropLng`, `dropLat` (Float64); `hour` 0–24, `fare` $, `distance` km, `passengers` (Float32) | 10k, 100k, 1M, 5M, 10M | Around 18 real NYC neighbourhoods and airports, weighted; a street grid tilted 29°; Manhattan pickups kept between hand-coded shorelines; rush-hour and nightlife timing; log-normal distances | `rides.ts`; `places.ts:9-37` |
| `flights` (2) | arcs | `sourceLng/Lat`, `targetLng/Lat` (Float64); `seats`, `distance`, `hour`, `airline` code (Float32); `places` (airport points and traffic) | 1k, 10k, 100k, 500k, 1M | 96 real airports, a gravity model (passenger weights over distance), ≥250 km | `flights.ts`; `places.ts:39-65` |
| `fleet` (3) | paths (trips) | per point `lng`, `lat`, `times` (Float64, seconds since midnight); per path `vehicle` code, `stops`, `distance` (Float32); `starts` (Uint32) | 50, 500, 2k, 10k vehicles | London centre and 5 depots; street-like legs in 0.18 km steps; stops clustered per round; 7–9 a.m. departures | `fleet.ts`; `places.ts:118-119` |
| `earthquakes` (4) | points | `lng`, `lat` (Float64); `magnitude`, `depth`, `year` 2000–2025 fractional (Float32) | 10k, 100k, 1M, 3M | Along 13 hand-drawn plate-boundary polylines; Gutenberg–Richter magnitudes; aftershocks | `earthquakes.ts`; `places.ts:101-116` |
| `ships` (5) | points | `lng`, `lat` (Float64); `speed` kn, `heading`, `type` code (Float32) | 10k, 100k, 1M, 5M | Shortest paths over 80 lanes between 36 real container ports and 31 sea waypoints (Malacca, Suez, Panama, capes); longitudes unwrapped across the antimeridian | `ships.ts`; `places.ts:67-99` |
| `districts` (6) | polygons | per polygon `population`, `density`, `income`, `commute` (Float32); quads as `starts` + `lng`, `lat` | 400, 2.5k, 10k, 40k | A jittered lattice over Chicago, cells in Lake Michigan (a hand-coded 8-point shore) dropped | `districts.ts` |
| `supplyChain(stores)` (7) | graph | nodes `{ id, label, name, lng, lat, capacity }`; edges `{ from, to, type, volume, days }`; labels Supplier, Factory, Warehouse, Store; types SUPPLIES, SHIPS_TO, DELIVERS_TO | demo: 200, 2k, 10k stores | 6 suppliers, 5 factories, 9 warehouses at real cities; stores jittered around 26 real cities (σ ≈ 0.12° lat, 0.15° lng); days from haversine distance | `supply-chain.ts`; `places.ts` (`SUPPLY_SITES`, `STORE_CITIES`) |

- Tested invariants: same seed same data, other seed other data; rides inside NYC's box with rush hours over 45%;
  flights ≥250 km; trips monotone in time and inside Greater London; Gutenberg–Richter ratio 6–14; Suez on the
  Shanghai–Rotterdam route; ships within lat −60…70; districts out of the lake; every store connected
  (`smaltgl/test/datasets.test.ts`).
- **Assumption:** stores jittered around coastal cities (e.g. Sydney, Miami, New York) can fall in water:
  `supplyChain` has no shore check (`supply-chain.ts:36`), unlike `rides` and `districts`. Not verified by running.

### 4.3 Embedded geographic data and its licence

- `places.ts` holds hand-entered real places "approximate coordinates, rounded to about a kilometre, and rough
  relative sizes": 18 NYC hotspots, Manhattan shore polylines, 96 airports, 36 ports, 17 sea waypoints (+14 in
  `ships.ts`), 13 fault polylines, London depots, Chicago's centre, 20 supply sites, 26 store cities
  (`smaltgl/src/datasets/places.ts:1-4` and counts from the file). No source is cited; the repository is MIT
  (`smaltgl/LICENSE`; `smaltgl/README.md:94`). **Assumption:** whether these coordinates carry third-party terms
  depends on where they came from, which the file doesn't say.
- The basemap is OpenStreetMap data (© OpenStreetMap contributors, ODbL) as OpenMapTiles-schema vector tiles from
  OpenFreeMap; the attribution line "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" must stay visible
  (`smaltgl/README.md:89-90`; `smaltgl/docs/guide/basemap.md`, "Attribution"). OpenFreeMap has no uptime guarantee;
  hosting own tiles is an open item before launch (`smaltgl/docs/adr/0001-smaltgl.md`, decision 4 and "Open").
- Browser tests use generated fixture tiles and never fetch real ones (`smaltgl/test/helpers/fixture-tiles.ts`;
  `smaltgl/CLAUDE.md`, "Commands").
- No boundary polygons (countries, states, postcodes) are embedded in smaltgl or smaltkit's SVG maps
  (`smaltkit/src/maps.ts:1-4`).

### 4.4 What each layer type needs

From `smaltgl/docs/reference/api.md`, `smaltgl/docs/guide/layers.md`, `smaltgl/docs/guide/filters.md`:

| Layer | Data | Typical extra columns |
| --- | --- | --- |
| `scatter` | `{ lng, lat }` columns (Float64 preferred) | colour by value or category code, size by value, `properties` for tooltips |
| `heatmap` | points | `weight` |
| `hexbin`, `grid` | points; `cellSize` in metres | `weight` with `measure: count/sum/mean`; `extrude` |
| `arcs` | `sourceLng/Lat`, `targetLng/Lat` | colour by value or code; `greatCircle`, `animate`; 32 segments per arc |
| `paths`, `trips` | `starts` (Uint32) + per-point `lng`, `lat`, `times?` | per-path columns; `setTime`, `play(speed)`, `trail` |
| `polygons` | `starts` + `lng`, `lat`; `rings` for holes | colour by value; `extrude: { values, scale }` |

- Filters: `{ values: Float32Array, range }`, at most two per layer (one for polygons); moving a range costs one frame
  (`api.md:65`; `filters.md`). Categorical colours expect codes 0, 1, 2… with names alongside (`layers.md`;
  `smaltgl/src/datasets/types.ts`, `categories`).
- Time playback: the demo marks columns `time: true` with a window (hour of day, 2 h; departure hour, 3 h; year, 3)
  (`smaltgl/docs/.vitepress/theme/demo-datasets.ts`); trips draw what has happened by `time`, fading over `trail`
  (`layers.md`, "Paths and trips").
- Hosts (smaltbi visuals): role names `latitude`, `longitude`, `category`, `values`, `size`, `weight`,
  `originLatitude`, `originLongitude`, `destinationLatitude`, `destinationLongitude`, `location`; row limits points
  1,000,000, heatmap and hexbin 2,000,000, arcs 200,000, regions 50,000 (`smaltgl/docs/integrations/smaltbi.md:23-29`).
  The catalogue is a contract: roles are added, never renamed (`smaltgl/docs/adr/0002-visuals-for-hosts.md`).

### 4.5 Formats and adapters

- **smaltdb:** `querySmaltdb(db, sql)` calls `db.query(sql, params, { rowMode: 'columnar' })`; numeric columns arrive
  as `Float64Array`; `numeric()` turns numeric text and nulls into numbers/NaN; `loadSmaltdb` writes columns through
  CSV import (`smaltgl/docs/guide/smaltdb.md`; `smaltgl/test/data.test.ts`).
- **CSV:** `importCsv(db, table, file)` through smaltdb, finding coordinates by name: `lng`, `lon`, `longitude`, `x`;
  `lat`, `latitude`, `y` (`smaltgl/docs/guide/smaltdb.md`, "Your own CSV").
- **GeoJSON:** `readGeoJSON` reads a FeatureCollection, Feature or bare geometry into points, lines and polygons with
  holes; properties become columns; multi-geometries become one row per part (`smaltgl/docs/guide/sample-data.md`).
- **smaltcy (graphs):** `graphLayers(graph, cypher)` turns nodes with numeric `lng`/`lat` properties into points and
  relationships into arcs when both ends are in the result (`smaltgl/docs/guide/smaltcy.md`). The demo's Cypher presets
  use the supply-chain labels and properties (`s.name STARTS WITH 'London'`, `d.days >= 5`,
  `{name: 'Monterrey plant'}`) (`smaltgl/docs/.vitepress/theme/demo-datasets.ts`, `CYPHER_PRESETS`).

### 4.6 Sizes it is benchmarked and demonstrated at

- `npm run bench`: scatter, heatmap, hexbin at 10k and 100k rows (100k, 1M, 10M with `--full`); arcs 1k, 5k (10k,
  100k, 500k); trips 50, 200 vehicles (100, 1k, 5k) (`smaltgl/test/browser/bench.mjs:10-16`). Headless numbers are for
  comparing changes, not quoting (`smaltgl/docs/guide/performance.md`, "Measuring").
- Demo sizes reach 10M rides, 1M flights, 10k vehicles, 3M earthquakes, 5M ships, 40k districts; smaltdb-backed rides
  10k–1M; graph 200–10k stores (`smaltgl/src/datasets/generators.ts:24-31`; `demo-datasets.ts`).
- **Derived arithmetic:** rides at 10M rows is about 480 MB of typed arrays (4 Float64 + 4 Float32 columns × 10M).

### 4.7 How a unified dataset's geography must look to sit on the OSM basemap

- Coordinates are WGS84 longitude/latitude in degrees, drawn in Web Mercator (`smaltgl/docs/reference/api.md`, the map
  options; `smaltgl/docs/architecture.md`). The basemap is the real world, so **a fictional region would be drawn over
  real seas and countries** unless one of these holds:
  1. **A fictional company on real geography** (what smaltgl does now): real cities, ports and airports as anchors,
     synthetic entities around them. Matches the owner's choice of "generated real-world data" (ADR 0001).
  2. **No basemap:** `createMap(el, { basemap: null })` draws data on a plain background
     (`smaltgl/docs/guide/basemap.md`, "Other tiles"), losing the map context.
  3. **Custom tiles of a fictional land:** `tiles` takes any OpenMapTiles-schema source
     (`basemap.md`, "Other tiles"). **Assumption:** making such tiles needs tile tooling (e.g. Planetiler, named in
     ADR 0001 decision 4), which is outside code.
- **Recommendation:** option 1, with:
  - a land/water rule for every generated point (a coarse land mask or per-city admissible areas), since smaltgl
    needed hand-coded shorelines to keep points on land;
  - territory and region **polygons shipped as GeoJSON** (MultiPolygon, holes allowed) with a join key matching the
    tables, for `polygons` and the `regions` visual;
  - global lanes that cross oceans and the antimeridian (great-circle arcs; sea routes by waypoints), and metro-scale
    last-mile trips (timestamped paths) in a few cities;
  - latitudes within Web Mercator's practical range (smaltgl's ships stay within −60…70);
  - time columns for GPU filters in small magnitudes (hour of day, day index, fractional year), with full timestamps
    kept in the tables;
  - categorical codes plus a names list for every coded column;
  - provenance and licence recorded for every embedded coordinate list (e.g. "hand-entered, rounded to ~1 km").
  - Keep the supply-chain graph's labels, relationship types and properties (`name`, `lng`, `lat`, `capacity`,
    `volume`, `days`) as a subset, so smaltgl's Cypher presets and smaltcy examples keep working.

### 4.8 Roadmap a dataset should anticipate

- Open in ADR 0001: a globe view; hosting own tiles before launch; the mark and a chart palette
  (`smaltgl/docs/adr/0001-smaltgl.md`, "Open").
- For smaltbi (ADR 0002; `smaltgl/docs/guide/embedding.md`): row-level (ungrouped) queries and limits up to millions,
  spatial selection for binned visuals (a box or a cell), a readiness signal for export, page settings for the tile
  source (offline reports), a shared GPU device, a teardown hook.
- Dependencies moving from forks to the family repositories (`smaltworks/DECISIONS.md:285-287`); smaltcy moving onto
  smaltdb (`smaltworks/adr/README.md`, Conflicts #5), so graph views may come from smaltdb's graph index later.

### 4.9 What smaltgl needs from the dataset

**Recommendation:**

| Layer need | Tables | XS | S | M | L |
| --- | --- | --- | --- | --- | --- |
| Weighted points, density, bins | stores; customers (home locations); orders' ship-to points with revenue | ≤10k | 100k | 1M | 10M |
| OD arcs | shipments and lanes (supplier→plant→warehouse→store; warehouse→online customer) with volume, cost, mode code, lead time | ≤1k | 5–10k | 100k | 500k (smaltbi cap 200k) |
| Trips | delivery-van and truck pings per route: lng, lat, time per point; vehicle code, stops, distance per path | ≤50 | 200 | 1k | 5k–10k |
| Polygons, regions | sales territories, store catchments, regions (GeoJSON) with KPIs | ≤400 | 2.5k | 10k | 40k |
| Time playback | hour of day, day index, fractional year | – | – | – | – |
| Graph view | supply network nodes with lng/lat; relationships with volume and days | ≤200 stores | 2k | 10k | – |

Sizes are taken from smaltgl's own bench and demo ladders (section 4.6). Truth for tests: the invariants smaltgl
already asserts (bounding boxes, on land, monotone times, distances above a floor, every store connected), recorded
per tier.

### 4.10 What "visualizations" alone would miss here

The specific geometry kinds (weighted points at 10⁴–10⁷, OD arcs, timestamped trips, polygons with holes), real-world
coordinates on land, boundary polygons the dataset must ship, categorical codes with names, Float32-safe time columns,
global lanes across the antimeridian, a graph with coordinates for smaltcy, smaltbi's role names and row limits, and
the basemap's attribution and tile-hosting question.

---

## 5. Cross-cutting: what the dataset needs

### 5.1 Delivery formats

**Recommendation**, each backed by how the kits work today:

| Artefact | Why | Evidence |
| --- | --- | --- |
| MPS (free; fixed where it fits) and LP files per optimization instance | smaltlp and HiGHS read the same bytes | `smaltlp/bench/data.mjs:1-3`; `smaltlp/bench/reference.py` |
| Column-major little-endian float64 files per ML view | smaltml and scikit-learn read the same bytes | `smaltml/bench/data.mjs:1-2`; `smaltml/bench/reference.py` |
| CSV (and Parquet, through `@smaltdb/parquet`) tables | smaltdb, smaltgl's `importCsv`, smaltlp's `/tables` | `smaltgl/docs/guide/smaltdb.md`; `smaltlp/docs/guide/tables.md`; `smaltworks/CONTEXT.md` (family table) |
| GeoJSON FeatureCollections | smaltgl `readGeoJSON`, regions visual; smaltkit SVG maps | `smaltgl/docs/guide/sample-data.md`; `smaltkit/src/maps.ts:1-4` |
| Graph JSON (nodes with lng/lat, typed relationships) | smaltcy / smaltgl `graphLayers` | `smaltgl/docs/guide/smaltcy.md` |
| A truth manifest per artefact | the kits' tests are reference-matching | sections 1.5, 2.3 |
| Content hash per file, generator version, seed | fixtures must stay stable; files are shared across languages | `smaltml/compare/run.py` ("appended, so the cases above keep their data") |

Python reads the files; it doesn't regenerate them. **Assumption:** any new Python package used to compute truth (for
example a Parquet reader, or a time-series reference) is outside code and needs the owner's yes, as highspy, scipy,
PuLP, scikit-learn, NumPy and xgboost-cpu each did (`smaltlp/compare/requirements.txt`;
`smaltml/compare/requirements.txt`; `smaltlp/CLAUDE.md`, "Ask before adding outside code").

### 5.2 Determinism

- **Engine math:** use only exact operations (`+ − × ÷`, `Math.sqrt`, integer ops) in the generator, with its own
  `exp`/`log`/`sin`/`cos` built from them, or generate once and ship hashed files (section 0, item 3;
  `smaltml/docs/reference/divergences.md:38-50`). **Assumption:** this matters wherever bytes are hashed or compared.
- **Stable streams:** derive each table's (or each entity's) random stream from the seed and its key, so adding a table,
  a column or a tier doesn't shift existing data. The kits already do this by hand: compare cases are appended to keep
  earlier data (`smaltml/compare/run.py:334, 348, 366`), and each forest tree draws from its own stream
  (`smaltml/docs/adr/0039-trees-and-forests.md`, "Forests on threads").
- **Seeded generators in the family differ:** an LCG in smaltlp (`smaltlp/bench/data.mjs:14-17`), mulberry32 in
  smaltml's bench and smaltgl (`smaltml/bench/data.mjs:11-21`; `smaltgl/src/datasets/random.ts:4-13`), xoshiro128**
  inside smaltml (`smaltml/src/core/random.ts`), Python's `random` and NumPy's PCG64 in the compare scripts. **Recommendation:**
  one documented generator for the dataset, with test vectors.

### 5.3 Numeric and naming conventions

- Integers within ±2⁵³ (smaltdb returns larger ones as `bigint`; smaltml can't read `bigint`) (section 0, item 9).
- Missing as `NaN` in numeric arrays, `null` in JSON and text columns; no column mixing numbers and text
  (`smaltml/docs/guide/preparing-data.md`; `smaltml/src/core/table.ts`).
- GPU-facing columns: Float32-safe magnitudes; coordinates in Float64 (`smaltgl/docs/guide/performance.md`, "Tips").
- Categorical codes 0…n−1 with a names list, plus the text label in the tables (`smaltgl/src/datasets/types.ts`).
- Optimization names: no spaces; ≤ 8 characters where fixed MPS is wanted; numbers ≤ 12 characters in fixed MPS
  (`smaltlp/src/io/mps.ts:316-338`).
- Coordinate column names that smaltgl recognises (`lng`/`lat`, `longitude`/`latitude`) (`smaltgl/docs/guide/smaltdb.md`).

### 5.4 Ground truth to record, by repository

| Repository | Truth to record beside the data |
| --- | --- |
| smaltlp | status; optimal objective at gap 0 with solver and version; uniqueness of x and duals; x and duals when unique; MILP node count and time (difficulty); tolerance; optional construction certificate |
| smaltml | the reference library's outputs for compare views (as today); generating formulas, coefficients, noise variance; true per-row probabilities; latent segment labels and k; PCA rank and loadings; anomaly labels, types and rate; drift change points; fixed splits, groups, weights |
| smaltml/simd | none beyond smaltml's (results are checked against smaltml's own kernels) |
| smaltgl | per-tier invariants (boxes, on land, inside its territory polygon, monotone times, distance floors, graph connectivity); provenance and licence of embedded coordinates |

### 5.5 Tiers across the kits (from what each repository measures today)

| Tier | smaltlp | smaltml | smaltgl |
| --- | --- | --- | --- |
| XS | ≤ ~50 variables; brute-force-checkable MILPs | 100–2,000 rows × ≤12 cols (committed fixtures) | ≤10k points, ≤1k arcs, ≤50 trips, ≤400 polygons |
| S | 10²–10³ variables (today's benchmarks) | 10,000 × 20 | 100k points, 5–10k arcs, 200 trips, 2.5k polygons |
| M | ~10⁴ variables | 200,000 × 50; 50,000 × 200 | 1M points, 100k arcs, 1k trips, 10k polygons |
| L | ~10⁵ variables (ADR 0039's upper design size) | n·p ≈ 2·10⁷ (1M × 10, 200k × 100) | 10M points, 500k arcs, 5k trips, 40k polygons |
| XL | > 10⁵ (GPU/PDLP spike) | > 2·10⁷ values (Node) | beyond the demo's 10M |

This table is a **recommendation** assembled from the facts in sections 1.7, 1.8, 2.3, 2.4 and 4.6.

### 5.6 What a request for "linear programming, forecasting, visualizations" would miss

- **Integer programming,** not only LP, and the edge cases and duals smaltlp's tests check; instance files and
  recorded gap-0 optima; difficulty-graded MILPs.
- **Most of machine learning:** classification (binary, multiclass, imbalanced), clustering, PCA, anomaly detection
  with labels, missing values, categoricals, weights, groups, several targets, and the value structure exact compare
  tests need. Forecasting is an open point in smaltml, and text is out of its scope.
- **Specific geometry and geography:** trips, OD flows, polygons the dataset must ship, real coordinates on land,
  antimeridian-crossing lanes, a graph with coordinates, Float32-safe time.
- **Engineering properties:** Python-readable files, cross-engine determinism, stable streams, content hashes,
  integer ranges, naming limits, provenance and licences.
- **Hardware thresholds:** tiers that straddle smaltml's thread (2²⁰ values) and GPU (2²² multiply-adds) switches, and
  wide matrices for the SIMD kernels.

### 5.7 Questions for the owner that this survey surfaced

1. Real-world anchoring (as smaltgl does) or a fictional region (no basemap, or custom tiles)?
2. Is time series forecasting in smaltml's scope (ADR 0024, "Still to decide", 1)? It decides whether the dataset's
   truth components are for smaltml or only for demos and other repositories.
3. Which Python packages may compute truth beyond those already approved?
4. Generate once and ship hashed files, or generate in the browser at every tier (which needs engine-independent math)?
5. Netlib/MIPLIB terms, and whether the dataset's own LP/MILP families should stand beside them as smaltlp's public
   benchmark set (ADR 0039 sets no speed target until one exists).
