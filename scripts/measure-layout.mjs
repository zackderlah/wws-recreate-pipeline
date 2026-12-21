// Measure a built recreation in a real browser and write a layout manifest.
//
// The manifest records the exact box and computed style of every visible text block, image, embed, form
// control and decorated box at each WWS device width. A WWS importer can build canvas objects from these
// measured boxes instead of estimating layout from CSS. Nothing here is executed by WWS: the measuring
// happens in this pipeline, against the built client site, and the result is committed as data.
//
// Usage:
//   node scripts/measure-layout.mjs --dist=../client-recreation-wws/dist --out=recreation/layout/client
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { serve, parseArgs } from './lib/static-server.mjs';
import { measurePage } from './lib/measure-page.mjs';
import { urlForRoute } from './lib/routes.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.dist || !args.out) throw new Error('Usage: node scripts/measure-layout.mjs --dist=<built dir> --out=<output dir>');

// WWS design widths (ww-studio docs/35, fluid live page plan): desktop 1024, tablet 768, phone 390. Each layout looks
// exactly as designed at these widths and the live site scales phone/tablet uniformly in between, so the recreation is
// measured at them. `reference` is the width WWS stores x/width against (CONTENT_WIDTHS): tablet objects are stored in
// a 640 reference and stretched to the 768 column (x and width x1.2, nothing else), until docs/35 "Option R" moves the
// stored tablet reference to 768. The converter does that division; nothing else changes. `bleed`: full-width bands are
// stored reaching the edge of the editor's 1280px desktop page, 128px past each side of the 1024 column.
const DEVICES = [
  { name: 'desktop', viewport: 1024, column: 1024, reference: 1024, bleed: 128 },
  { name: 'tablet', viewport: 768, column: 768, reference: 640 },
  { name: 'mobile', viewport: 390, column: 390, reference: 390 },
];

async function discoverRoutes(dist) {
  const routes = [];
  async function walk(dir, rel) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (['assets', 'fonts', 'styles'].includes(entry.name) || entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
        await walk(path.join(dir, entry.name), `${rel}${entry.name}/`);
      } else if (entry.name === 'index.html') {
        routes.push(rel === '' ? '/' : `/${rel.replace(/\/$/, '')}`);
      } else if (entry.name.endsWith('.html')) {
        routes.push(`/${rel}${entry.name}`); // pages that keep their .html URL
      }
    }
  }
  await walk(dist, '');
  return routes.sort();
}

const dist = path.resolve(args.dist);
const outDir = path.resolve(args.out);
await fs.mkdir(outDir, { recursive: true });
const routes = await discoverRoutes(dist);
const server = await serve(dist);
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const manifest = { schemaVersion: 1, tool: 'measure-layout', measuredAt: new Date().toISOString(), dist: path.basename(path.dirname(dist)) + '/' + path.basename(dist), devices: DEVICES, pages: {} };
  for (const route of routes) {
    manifest.pages[route] = {};
    for (const device of DEVICES) {
      const page = await browser.newPage({ viewport: { width: device.viewport, height: 900 } });
      await page.route('**/*', request => request.request().url().startsWith(server.origin + '/') ? request.continue() : request.abort());
      await page.goto(server.origin + urlForRoute(route), { waitUntil: 'load' });
      await page.evaluate(async () => {
        for (const image of document.images) image.loading = 'eager';
        await Promise.race([Promise.all([...document.images].map(image => image.decode().catch(() => {}))), new Promise(resolve => setTimeout(resolve, 10000))]);
        await document.fonts.ready;
      });
      const measured = await page.evaluate(measurePage);
      manifest.pages[route][device.name] = { viewport: device.viewport, column: device.column, reference: device.reference, bleed: device.bleed ?? 0, ...measured };
      await page.close();
      console.log(`${route} ${device.name}: ${measured.objects.length} objects, height ${measured.pageHeight}`);
    }
  }
  await fs.writeFile(path.join(outDir, 'layout-manifest.json'), JSON.stringify(manifest, null, 1));
  console.log(`Wrote ${path.join(outDir, 'layout-manifest.json')}`);
} finally {
  await browser?.close();
  await server.close();
}
