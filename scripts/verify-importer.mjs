// Run the REAL WWS GitHub importer (offline) on a recreation repo, render its canvas with the WWS renderer and compare it with
// the recreation in a browser. This measures what an actual import produces today; verify-recreation.mjs measures what a
// measured-layout import could produce. Run verify-recreation.mjs first (it writes the real-browser screenshots).
// Usage: node scripts/verify-importer.mjs --repo=<site git repo> --wws-dir=<ww-studio> --layout=recreation/layout/<client>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib/static-server.mjs';

const args = parseArgs(process.argv.slice(2));
for (const required of ['repo', 'wws-dir', 'layout']) if (!args[required]) throw new Error('Usage: node scripts/verify-importer.mjs --repo=<site repo> --wws-dir=<ww-studio> --layout=<recreation/layout/client>');
const here = path.dirname(fileURLToPath(import.meta.url));
const layout = path.resolve(args.layout), repo = path.resolve(args.repo), wws = path.resolve(args['wws-dir']);
const ingest = path.join(layout, 'importer');
const run = (cmd, argv, options = {}) => { try { return execFileSync(cmd, argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...options }); } catch (error) { return (error.stdout ?? '') + (error.stderr ?? ''); } };
console.log('1/3 Running the real importer offline (check-github-import)...');
const result = run('node', ['scripts/check-github-import.mjs', '--website-dir', repo, '--out', ingest, '--allow-review', 'true'], { cwd: path.join(wws, 'project') });
const summary = result.match(/\{[\s\S]*?"preview"[^}]*\}/)?.[0];
const parsed = summary ? JSON.parse(summary) : { status: 'unknown', blockers: [result.slice(-300)] };
console.log(`    importer status: ${parsed.status}, ${parsed.pages} pages, ${parsed.blockers?.length ?? 0} blockers`);
console.log('2/3 Rendering the importer canvas with the WWS renderer...');
const out = path.join(layout, 'importer-native');
run('node', [path.join(here, 'render-canvas-native.mjs'), `--wws-dir=${wws}`, `--canvas=${path.join(ingest, 'canvas.json')}`, `--assets=${path.join(repo, 'dist')}`, `--islands=${path.join(layout, '.islands')}`, `--fonts=${path.join(layout, 'layout-manifest.json')}`, `--out=${out}`]);
console.log('3/3 Comparing with the recreation in a browser...');
const table = run('node', [path.join(here, 'compare-native-to-real.mjs'), `--real=${path.join(layout, 'render')}`, `--native=${path.join(out, '_screenshots')}`]);
console.log(table);
const report = JSON.parse(await fs.readFile(path.join(out, '_screenshots', 'compare-report.json'), 'utf8'));
await fs.writeFile(path.join(layout, 'importer-report.json'), JSON.stringify({ importer: parsed, mean: report.mean, rows: report.rows }, null, 1));
console.log(`Importer mean pixel diff ${(report.mean * 100).toFixed(1)}% (manifest approach: see verify-report.md).`);
