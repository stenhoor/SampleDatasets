/**
 * Generating a world's core tables into a sink: the day-by-day pass first (it settles the plants' capacities), then
 * the tables that don't change day by day.
 */
import { runDays, type DayStats } from './days.ts';
import { writeDims } from './dims.ts';
import { TABLES } from './schema.ts';
import type { Sink } from './sink.ts';
import type { World } from './world.ts';

/** Named groups of tables, for choosing what to write. */
export const GROUPS: Record<string, string[]> = Object.fromEntries(
  ['reference', 'catalogue', 'network', 'people', 'sales', 'operations', 'market', 'truth'].map((g) => [g, TABLES.filter((t) => t.group === g).map((t) => t.name)]),
);

/** The tables a list of names and groups means ('all' for every table). */
export function resolveTables(names: readonly string[] | 'all' = 'all'): Set<string> {
  if (names === 'all') return new Set(TABLES.map((t) => t.name));
  const out = new Set<string>();
  for (const n of names) {
    if (n === 'all') TABLES.forEach((t) => out.add(t.name));
    else if (GROUPS[n]) GROUPS[n]!.forEach((t) => out.add(t));
    else if (TABLES.some((t) => t.name === n)) out.add(n);
    else throw new Error(`no table or group named ${n}`);
  }
  return out;
}

export function generate(w: World, sink: Sink, tables: Set<string> = resolveTables()): DayStats {
  const want = (t: string) => tables.has(t);
  const capacity = new Map<string, number>();
  const stats = runDays(w, sink, want, capacity);
  writeDims(w, sink, want, {
    capacity: (_plant, capability, share) => Math.round((capacity.get(capability) ?? 0) * share),
  });
  return stats;
}
