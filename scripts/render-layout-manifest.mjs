// Rebuild each page purely from layout-manifest.json (absolutely-positioned objects, no source CSS)
// and pixel-compare it with the real page in the same browser. This is the upper bound on fidelity for
// an importer that builds canvas objects from measured boxes.
//
// Usage:
//   node scripts/render-layout-manifest.mjs --dist=../client-recreation-wws/dist --manifest=recreation/layout/client
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { serve, parseArgs } from './lib/static-server.mjs';
import { urlForRoute, fileSlug } from './lib/routes.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.dist || !args.manifest) throw new Error('Usage: node scripts/render-layout-manifest.mjs --dist=<built dir> --manifest=<dir with layout-manifest.json>');
const manifestDir = path.resolve(args.manifest);
const manifest = JSON.parse(await fs.readFile(path.join(manifestDir, 'layout-manifest.json'), 'utf8'));
const outDir = path.join(manifestDir, 'render');
await fs.mkdir(outDir, { recursive: true });

const esc = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const css = obj => Object.entries(obj).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k.replace(/[A-Z]/g, m => '-' + m.toLowerCase())}:${v}`).join(';');
const abs = (box, z) => ({ position: 'absolute', zIndex: z, left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px`, boxSizing: 'border-box' });

function runHtml(run) {
  if (run.text === '\n') return '<br>';
  const style = css({ color: run.color, fontWeight: run.fontWeight, fontFamily: run.fontFamily, fontSize: run.fontSize, fontStyle: run.fontStyle, textDecoration: run.textDecoration });
  const text = esc(run.text);
  return style ? `<span style="${esc(style)}">${text}</span>` : text;
}

function objectHtml(o) {
  if (o.clip) {
    // Re-express the object relative to its clip container so ancestor overflow clipping is reproduced.
    const inner = objectHtmlRaw({ ...o, clip: undefined, box: { ...o.box, x: o.box.x - o.clip.x, y: o.box.y - o.clip.y } });
    return `<div style="${esc(css({ ...abs(o.clip, o.zIndex), overflow: 'hidden' }))}">${inner}</div>`;
  }
  return objectHtmlRaw(o);
}

function objectHtmlRaw(o) {
  switch (o.kind) {
    case 'box':
      return `<div style="${esc(css({ ...abs(o.box, o.zIndex), backgroundColor: o.style.backgroundColor, backgroundImage: o.style.backgroundImage, backgroundSize: o.style.backgroundSize, backgroundPosition: o.style.backgroundPosition, border: o.style.border, borderRadius: o.style.borderRadius, boxShadow: o.style.boxShadow }))}"></div>`;
    case 'image':
      return `<img src="${esc(o.src)}" alt="${esc(o.alt)}" style="${esc(css({ ...abs(o.box, o.zIndex), objectFit: o.objectFit, objectPosition: o.objectPosition, borderRadius: o.borderRadius }))}">`;
    case 'svg':
      return `<div style="${esc(css({ ...abs(o.box, o.zIndex), color: o.color, fill: o.fill }))}">${o.markup.replace(/^<svg/, '<svg width="100%" height="100%"')}</div>`;
    case 'embed':
      return `<div data-embed="${esc(o.src)}" style="${esc(css(abs(o.box, o.zIndex)))}"></div>`;
    case 'control': {
      const label = o.control === 'select' ? (o.options?.[0] ?? '') : o.placeholder ?? '';
      return `<div style="${esc(css({ ...abs(o.box, o.zIndex), ...o.style, display: 'flex', alignItems: o.control === 'textarea' ? 'flex-start' : 'center', padding: '0 11px', overflow: 'hidden', color: label ? 'inherit' : undefined }))}">${esc(label)}</div>`;
    }
    case 'text': {
      const body = o.runs.map(runHtml).join('');
      const inner = o.link ? `<a href="${esc(o.link)}" style="color:inherit;text-decoration:inherit">${body}</a>` : body;
      // +1px of slack so sub-pixel rounding cannot add a wrap the browser did not have.
      const box = { ...o.box, w: Math.ceil(o.box.w) + 1 };
      return `<div data-lines="${o.lineCount}" style="${esc(css({ ...abs(box, o.zIndex), height: undefined, ...o.style, margin: 0, whiteSpace: 'normal' }))}">${inner}</div>`;
    }
    default:
      return '';
  }
}

function pageHtml(device) {
  const fonts = device.fontFaces.filter(f => f.src).map(f => `@font-face{font-family:'${f.family}';src:url('${f.src}');font-weight:${f.weight};font-style:${f.style};font-display:block}`).join('\n');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fonts}
html,body{margin:0;padding:0}body{position:relative;isolation:isolate;width:${device.viewport}px;height:${device.pageHeight}px;background:${device.pageBackground};overflow-x:hidden}
img{display:block}a{color:inherit}</style><body><div style="position:relative;width:${device.viewport}px;height:${device.pageHeight}px;overflow:hidden">${device.objects.map(objectHtml).join('\n')}</div></body>`;
}

async function settle(page) {
  await page.evaluate(async () => {
    for (const image of document.images) image.loading = 'eager';
    await Promise.race([Promise.all([...document.images].map(image => image.decode().catch(() => {}))), new Promise(resolve => setTimeout(resolve, 10000))]);
    await document.fonts.ready;
  });
}

function compare(aBuffer, bBuffer, diffPath) {
  const a = PNG.sync.read(aBuffer), b = PNG.sync.read(bBuffer);
  const width = Math.min(a.width, b.width), height = Math.min(a.height, b.height);
  const crop = (png) => { const out = new PNG({ width, height }); PNG.bitblt(png, out, 0, 0, width, height, 0, 0); return out; };
  const diff = new PNG({ width, height });
  const changed = pixelmatch(crop(a).data, crop(b).data, diff.data, width, height, { threshold: 0.1 });
  return { diff: PNG.sync.write(diff), ratio: changed / (width * height), sizeMatch: a.width === b.width && a.height === b.height, real: { w: a.width, h: a.height }, rebuilt: { w: b.width, h: b.height } };
}

const slugOf = fileSlug;
const state = { html: '' };
const server = await serve(args.dist, { '/__manifest__.html': () => state.html });
let browser;
const rows = [];
try {
  browser = await chromium.launch({ headless: true });
  for (const [route, devices] of Object.entries(manifest.pages)) {
    for (const [name, device] of Object.entries(devices)) {
      const page = await browser.newPage({ viewport: { width: device.viewport, height: 900 } });
      await page.route('**/*', request => request.request().url().startsWith(server.origin + '/') ? request.continue() : request.abort());
      await page.goto(server.origin + urlForRoute(route), { waitUntil: 'load' });
      await settle(page);
      const real = await page.screenshot({ fullPage: true });
      state.html = pageHtml(device);
      await page.goto(server.origin + '/__manifest__.html', { waitUntil: 'load' });
      await settle(page);
      const lineMismatches = await page.evaluate(() => [...document.querySelectorAll('[data-lines]')].filter(el => {
        const range = document.createRange(); range.selectNodeContents(el);
        const tops = new Set([...range.getClientRects()].filter(r => r.width > 0).map(r => Math.round(r.top)));
        return tops.size !== Number(el.dataset.lines);
      }).map(el => el.textContent.slice(0, 40)));
      const rebuilt = await page.screenshot({ fullPage: true });
      await page.close();
      const result = compare(real, rebuilt);
      const base = path.join(outDir, `${slugOf(route)}-${name}`);
      await fs.writeFile(`${base}.real.png`, real);
      await fs.writeFile(`${base}.rebuilt.png`, rebuilt);
      await fs.writeFile(`${base}.diff.png`, result.diff);
      rows.push({ route, device: name, diffRatio: Number(result.ratio.toFixed(5)), sizeMatch: result.sizeMatch, real: result.real, rebuilt: result.rebuilt, objects: device.objects.length, lineWrapMismatches: lineMismatches });
      console.log(`${route} ${name}: diff ${(result.ratio * 100).toFixed(2)}% size ${result.real.w}x${result.real.h} vs ${result.rebuilt.w}x${result.rebuilt.h}${lineMismatches.length ? ` wrap-mismatches ${lineMismatches.length}` : ''}`);
    }
  }
  await fs.writeFile(path.join(outDir, 'render-report.json'), JSON.stringify({ measuredAt: manifest.measuredAt, rows }, null, 1));
  const mean = rows.reduce((sum, row) => sum + row.diffRatio, 0) / rows.length;
  console.log(`Mean diff ${(mean * 100).toFixed(2)}% across ${rows.length} page/device renders. Report: ${path.join(outDir, 'render-report.json')}`);
} finally {
  await browser?.close();
  await server.close();
}
