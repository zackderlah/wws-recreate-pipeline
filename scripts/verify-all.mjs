// Run the verifier on every site listed in sites/verify.json (regression suite for generator changes).
// Usage: node scripts/verify-all.mjs --wws-dir=/path/to/ww-studio [--only=<id>]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib/static-server.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args['wws-dir']) throw new Error('Usage: node scripts/verify-all.mjs --wws-dir=<ww-studio checkout> [--only=<id>]');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sites = JSON.parse(await fs.readFile(path.join(root, 'sites', 'verify.json'), 'utf8')).filter(site => !args.only || site.id === args.only);
const summary = [];
for (const site of sites) {
  console.log(`\n=== ${site.id} ===`);
  const out = path.join(root, 'recreation', 'layout', site.id);
  const extra = Object.entries(site.options ?? {}).map(([key, value]) => `--${key}=${value}`);
  const result = spawnSync('node', [path.join(root, 'scripts', 'verify-recreation.mjs'), `--site=${path.resolve(root, site.site)}`, `--wws-dir=${args['wws-dir']}`, `--out=${out}`, ...extra], { stdio: 'inherit' });
  const report = JSON.parse(await fs.readFile(path.join(out, 'verify-report.json'), 'utf8').catch(() => 'null'));
  summary.push({ id: site.id, status: report?.status ?? 'error', failed: report?.checks.filter(c => !c.ok).map(c => c.id) ?? ['did not run'], exit: result.status });
}
console.log('\n=== Summary ===');
for (const row of summary) console.log(`${row.status.toUpperCase().padEnd(5)} ${row.id}${row.failed.length ? `  (${row.failed.join(', ')})` : ''}`);
process.exitCode = summary.every(row => row.status === 'pass') ? 0 : 1;
