import path from 'node:path';
import fs from 'node:fs';
import { runQa } from './lib/qa.mjs';
const a = Object.fromEntries(process.argv.slice(2).map(x => x.replace(/^--/, '').split('=')));
const sitemap = JSON.parse(fs.readFileSync(path.join(a.source, 'sitemap.json'), 'utf8'));
const routes = sitemap.map(p => new URL(p.url).pathname).map(p => (p.length > 1 ? p.replace(/\/$/, '') : p));
const r = await runQa({ siteDir: a.site, sourceDir: a.source, routes, pipelineDir: a.pipeline, outDir: a.out });
console.log(JSON.stringify({ pass: r.pass, counts: r.counts, report: path.join(a.out, 'qa-report.md') }));
