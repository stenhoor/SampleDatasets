/**
 * The views: each project's own shape of the same company, derived from the core tables held in memory (the core is
 * the one source; a view never draws anything the core doesn't say, beyond what it documents as its own setting).
 * Views are built up to the medium tier, where the core fits in memory.
 */
import type { MemorySink } from '../sink.ts';
import type { Table } from '../schema.ts';
import type { World } from '../world.ts';
import { biView, BI_TABLES } from './bi.ts';
import type { ViewOut } from './common.ts';
import { answersView, ANSWERS_TABLES } from './answers.ts';
import { feedsView, FEEDS_TABLES } from './feeds.ts';
import { geoView, GEO_TABLES } from './geo.ts';
import { graphView, GRAPH_TABLES } from './graph.ts';
import { lpView, LP_TABLES } from './lp.ts';
import { mlView, ML_TABLES } from './ml.ts';
import { zooView, ZOO_TABLES } from './zoo.ts';

export { MemoryViewOut, type ViewContext, type ViewOut } from './common.ts';

export interface ViewDef {
  name: string;
  /** What it is, and for which projects. */
  about: string;
  tables: Table[];
  build(ctx: { world: World; core: MemorySink; out: ViewOut }): void;
}

export const VIEWS: ViewDef[] = [
  { name: 'bi', about: 'smaltbi, smaltui, smaltnb: a flat Superstore-style extract and a star schema (sales, a closing-balance inventory fact, a budget to drill across, a web funnel).', tables: BI_TABLES, build: biView },
  { name: 'graph', about: 'smaltcy, smaltdb’s graph index, smaltgl, smaltkit: the company as a property graph (tables, smaltcy GraphJSON, Cypher, smaltgl’s supply-chain set).', tables: GRAPH_TABLES, build: graphView },
  { name: 'lp', about: 'smaltlp: transportation, a multi-week network, staffing, facility location, blending and a knapsack from the company’s data, in MPS, LP and tables form, each answer worked out exactly.', tables: LP_TABLES, build: lpView },
  { name: 'ml', about: 'smaltml, smaltdf, smaltnb: churn, returns (with the true probabilities), segments (with the true clusters) and forecasting, as CSV and column-major float64 files with fixed splits and compare-safe variants.', tables: ML_TABLES, build: mlView },
  { name: 'feeds', about: 'smaltfl: the daily files ten sources send (tills in three dialects, web orders as NDJSON, wholesale, ERP, WMS, CRM, FX), late, twice, renamed, empty or wrong as planted, with deliveries, an answer key and a smaltfl data list.', tables: FEEDS_TABLES, build: feedsView },
  { name: 'geo', about: 'smaltgl, smaltkit maps: GeoJSON points, great-circle lanes, café catchments and hexagon cells to colour, delivery trips with small-magnitude times.', tables: GEO_TABLES, build: geoView },
  { name: 'answers', about: 'smaltdb, smaltql, smaltbi, smaltai: questions over the core, each with its SQL and the expected rows computed here.', tables: ANSWERS_TABLES, build: answersView },
  { name: 'zoo', about: 'Every reader: edge values (safe-integer limits, empty and NULL, leading zeros, Unicode, CSV traps, boundary dates and times), the same at every tier.', tables: ZOO_TABLES, build: zooView },
];

/** Tiers whose core fits in memory, so views can be built. */
export const VIEW_TIERS = ['xs', 's', 'm'];

/** The views a list of names means ('all' for every view). */
export function resolveViews(names: readonly string[] | 'all' = 'all'): ViewDef[] {
  if (names === 'all' || names.includes('all')) return VIEWS;
  return names.map((n) => {
    const v = VIEWS.find((x) => x.name === n);
    if (!v) throw new Error(`no view named ${n} (views: ${VIEWS.map((x) => x.name).join(', ')})`);
    return v;
  });
}

/** Builds views from a core held in memory. */
export function buildViews(world: World, core: MemorySink, views: readonly ViewDef[], out: ViewOut): void {
  if (!VIEW_TIERS.includes(world.tier.name)) throw new Error(`views are built up to the medium tier (the core in memory); ${world.tier.name} writes the core only`);
  for (const v of views) v.build({ world, core, out });
}
