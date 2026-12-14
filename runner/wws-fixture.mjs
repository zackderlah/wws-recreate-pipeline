#!/usr/bin/env node
// usage: node runner/wws-fixture.mjs --wws-dir=... --website-dir=<git repo> --out=<dir> [--desktop-start=1200]
import { wwsOfflineImport } from './lib/wws-offline.mjs';
const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return [m[1], m[2]]; }));
const r = await wwsOfflineImport({ wwsDir: a['wws-dir'], websiteDir: a['website-dir'], out: a.out, desktopStart: a['desktop-start'] ? +a['desktop-start'] : null });
console.log(JSON.stringify({ importerCommit: r.importerCommit, pages: r.pages.map(p => `${p.slug} (${p.sections?.length} sections)`), report: r.report, warnings: r.warnings.slice(0, 12), out: r.out }, null, 1));
