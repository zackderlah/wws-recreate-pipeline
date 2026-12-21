// Compare a recreation (static site dir) with the ORIGINAL site's captured screenshots.
// This is the "does it match the source" gate; verify-recreation.mjs is the "does it survive WWS import" gate.
// Usage: node scripts/compare-to-source.mjs --site=<dir> --source=recreation/source/pages --out=<dir> [--routes=/,/contact.html]
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { serve, parseArgs } from './lib/static-server.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.site || !args.source || !args.out) throw new Error('Usage: node scripts/compare-to-source.mjs --site=<dir> --source=<captured pages dir> --out=<dir> [--routes=/,/a.html]');
const VIEWPORTS = { desktop: 1440, tablet: 1024, mobile: 390 }; // the capture widths
const slugOf = route => (route === '/' ? 'home' : route.replace(/^\//, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/-$/, ''));
const routes = args.routes ? args.routes.split(',') : null;
async function discover(dir, rel = '') {
  const found = [];
  for (const entry of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!['assets', 'fonts', 'styles'].includes(entry.name)) found.push(...await discover(dir, rel + entry.name + '/')); }
    else if (entry.name.endsWith('.html')) found.push(entry.name === 'index.html' ? '/' + rel.replace(/\/$/, '') : '/' + rel + entry.name);
  }
  return found.map(r => (r === '' ? '/' : r));
}
const site = path.resolve(args.site);
const list = routes ?? (await discover(site)).sort();
const out = path.resolve(args.out);
await fs.mkdir(out, { recursive: true });
const server = await serve(site);
const browser = await chromium.launch({ headless: true });
const rows = [];
try {
  for (const route of list) {
    for (const [name, width] of Object.entries(VIEWPORTS)) {
      const sourceFile = path.join(path.resolve(args.source), slugOf(route), `${name}.png`);
      // Captured pages that had a .html URL are stored as <slug>-html.
      const source = await fs.readFile(sourceFile).catch(() => fs.readFile(sourceFile.replace(`${path.sep}${name}.png`, `-html${path.sep}${name}.png`)).catch(() => null));
      const tab = await browser.newPage({ viewport: { width, height: 900 } });
      await tab.route('**/*', r => (r.request().url().startsWith(server.origin + '/') ? r.continue() : r.abort()));
      await tab.goto(server.origin + route, { waitUntil: 'load' });
      await tab.evaluate(async () => { for (const image of document.images) image.loading = 'eager'; await Promise.race([Promise.all([...document.images].map(i => i.decode().catch(() => {}))), new Promise(r => setTimeout(r, 8000))]); await document.fonts.ready; });
      const mine = await tab.screenshot({ fullPage: true });
      await tab.close();
      const base = path.join(out, `${slugOf(route)}-${name}`);
      await fs.writeFile(`${base}.mine.png`, mine);
      if (!source) { rows.push({ route, device: name, note: 'no source screenshot' }); continue; }
      const a = PNG.sync.read(source), b = PNG.sync.read(mine);
      const w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
      const crop = png => { const o = new PNG({ width: w, height: h }); PNG.bitblt(png, o, 0, 0, w, h, 0, 0); return o; };
      const diff = new PNG({ width: w, height: h });
      const changed = pixelmatch(crop(a).data, crop(b).data, diff.data, w, h, { threshold: 0.15 });
      await fs.writeFile(`${base}.diff.png`, PNG.sync.write(diff));
      const row = { route, device: name, diff: Number((changed / (w * h)).toFixed(4)), source: `${a.width}x${a.height}`, mine: `${b.width}x${b.height}`, heightDelta: b.height - a.height };
      rows.push(row);
      console.log(`${route} ${name}: diff ${(row.diff * 100).toFixed(1)}%  source ${row.source}  mine ${row.mine}  (Δh ${row.heightDelta})`);
    }
  }
  await fs.writeFile(path.join(out, 'compare-source-report.json'), JSON.stringify(rows, null, 1));
} finally {
  await browser.close();
  await server.close();
}
