#!/usr/bin/env node
/**
 *   node src/node/cli.ts --tier s --out ./data/s [--seed 1] [--tables sales,catalogue] [--from YYYY-MM-DD] [--to YYYY-MM-DD]
 *                        [--volume 1] [--entities 1] [--views all|bi,graph,lp,...]
 *
 * Writes a tier of Smalt Coffee & Tea as CSV files with schema.json, schema.sql and manifest.json, and with --views
 * each project's view under views/ (up to the medium tier). Sample data only.
 */
import { writeDataset } from './index.ts';
import type { TierName } from '../tiers.ts';

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
if (args.includes('--help') || !opt('out')) {
  console.log('usage: smaltset --out DIR [--tier xs|s|m|l|xl] [--seed N] [--tables a,b] [--views all|a,b] [--from DAY] [--to DAY] [--volume X] [--entities X]');
  process.exit(args.includes('--help') ? 0 : 1);
}
const started = Date.now();
const tier = (opt('tier') ?? 'xs') as TierName;
const manifest = writeDataset(opt('out')!, {
  tier,
  seed: Number(opt('seed') ?? 1),
  ...(opt('from') ? { from: opt('from')! } : {}),
  ...(opt('to') ? { to: opt('to')! } : {}),
  ...(opt('volume') ? { volume: Number(opt('volume')) } : {}),
  ...(opt('entities') ? { entities: Number(opt('entities')) } : {}),
  ...(opt('tables') ? { tables: opt('tables')!.split(',') } : {}),
  ...(opt('views') ? { views: opt('views')!.split(',') } : {}),
});
const viewFiles = manifest.views.flatMap((v) => v.files);
const bytes = manifest.files.reduce((s, f) => s + f.bytes, 0) + viewFiles.reduce((s, f) => s + f.bytes, 0);
const rows = Object.values(manifest.rows).reduce((s, n) => s + n, 0);
const views = manifest.views.length ? `, views ${manifest.views.map((v) => v.name).join(' ')} (${viewFiles.length} files)` : '';
console.log(`smaltset: ${manifest.tier} (seed ${manifest.seed}, ${manifest.from} to ${manifest.to}): ${manifest.files.length} core files, ${rows.toLocaleString('en-US')} rows${views}, ${(bytes / 1e6).toFixed(1)} MB in ${((Date.now() - started) / 1000).toFixed(1)} s → ${opt('out')}`);
