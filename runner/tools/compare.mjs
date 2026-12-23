#!/usr/bin/env node
// Side-by-side proof: ORIGINAL (live, cached) vs TARGET (local dist, or any base URL e.g. a WWS preview) at 1440/1280/1024/768/390.
// usage: node compare.mjs --site=<repo> --origin=<live origin> --out=<dir> [--target=<base url>] [--routes=/,/contact] [--widths=...]
import fs from 'node:fs'; import { installCdn } from './replay.mjs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { pathToFileURL, fileURLToPath } from 'node:url';
const P = fileURLToPath(new URL('../../../wws-recreation-pipeline', import.meta.url));   // sibling checkout of this repo's pipeline branch
const req = createRequire(P + '/package.json');
const { chromium } = req('playwright'); const { PNG } = req('pngjs'); const pixelmatch = (await import(pathToFileURL(req.resolve('pixelmatch')).href)).default;
const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return [m[1], m[2]]; }));
const SITE = path.resolve(a.site), OUT = path.resolve(a.out); fs.mkdirSync(OUT, { recursive: true });
const cache = path.join(SITE, 'recreation/shots'); fs.mkdirSync(cache, { recursive: true });
const widths = (a.widths ?? '1440,1280,1024,768,390').split(',').map(Number);
const content = JSON.parse(fs.readFileSync(path.join(SITE, 'src/cms/content.json'), 'utf8'));
const routes = a.routes ? a.routes.split(',') : Object.keys(content.pageContent);
let server = null, base = a.target;
if (a.targetDir) { const http = await import('node:http'); const root = path.resolve(a.targetDir); const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };
  const srv = http.createServer((q, r) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); let f = path.join(root, u); if (!f.startsWith(root)) { r.statusCode = 403; return r.end(); }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); else if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html';
    if (!fs.existsSync(f)) { r.statusCode = 404; return r.end(); } r.setHeader('content-type', mime[path.extname(f)] || 'application/octet-stream'); r.end(fs.readFileSync(f)); });
  await new Promise(x => srv.listen(0, '127.0.0.1', x)); base = `http://127.0.0.1:${srv.address().port}`; server = { close: () => new Promise(x => srv.close(x)) }; a.target = base; }
if (!base && !a.sourceOnly) { const { serve } = await import(pathToFileURL(P + '/scripts/lib/static-server.mjs').href); server = await serve(path.join(SITE, 'dist')); base = server.origin; }
const b = await chromium.launch(); const rows = [];
const settle = async p => { await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 300) { scrollTo(0, y); await new Promise(r => setTimeout(r, 40)); } scrollTo(0, 0); }); await p.evaluate(() => Promise.race([Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))), new Promise(r => setTimeout(r, 5000))])); await p.waitForTimeout(800); };
const hideOverlays = p => p.addStyleTag({ content: '[class*=cookie],[id*=cookie],[class*=Cookie],[id*=Cookie],#ww_cookie_bar,.ww_cookie_info,[class*=consent],[id*=consent]{display:none!important}' }).catch(() => {});
for (const r of routes) for (const w of widths) {
  const slug = r === '/' ? 'home' : r.slice(1).replace(/\//g, '_');
  const src = path.join(cache, `${slug}-${w}.png`);
  // pages captured by site-dump.mjs can live at URLs that differ from the flat route: take the captured URL, and skip the WebWave CDN rewrite
  const df = path.join(SITE, 'recreation/dump', r === '/' ? 'home' : r.slice(1), 'dump.json'); const meta = fs.existsSync(df) ? JSON.parse(fs.readFileSync(df, 'utf8')) : null; const dumped = meta?.platform === 'dom' ? meta.url : null;
  if (!fs.existsSync(src)) { const p = await b.newPage({ viewport: { width: w, height: 900 } });
    if (!dumped) await installCdn(p, { origin: a.origin, cdn: a.cdn || 'https://yourbrand-18274.kxcdn.com' }); if (!dumped) await new Promise(x => setTimeout(x, 4000));
    for (let t = 0; ; t++) { try { await p.goto(dumped || a.origin + r, { waitUntil: 'domcontentloaded', timeout: 60000 }); break; } catch (e) { if (t > 4) throw e; await new Promise(x => setTimeout(x, 30000)); } }
    await p.waitForLoadState('load', { timeout: 20000 }).catch(() => {}); await hideOverlays(p); await settle(p); if (dumped) await p.waitForTimeout(6000); fs.writeFileSync(src, await p.screenshot({ fullPage: true })); await p.close(); }
  if (a.sourceOnly) continue;
  const p = await b.newPage({ viewport: { width: w, height: 900 } }); await p.goto(base + (r === '/' ? '/' : r + (a.target ? '' : '/')), { waitUntil: 'load' }); await settle(p);
  const mineBuf = await p.screenshot({ fullPage: true }); const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); await p.close();
  const A = PNG.sync.read(fs.readFileSync(src)), B = PNG.sync.read(mineBuf); const W = Math.min(A.width, B.width), H = Math.min(A.height, B.height);
  const crop = x => { const o = new PNG({ width: W, height: H }); PNG.bitblt(x, o, 0, 0, W, H, 0, 0); return o; }; const diff = new PNG({ width: W, height: H });
  const n = pixelmatch(crop(A).data, crop(B).data, diff.data, W, H, { threshold: 0.2 });
  // side-by-side: original | target | diff
  const gap = 16, sbs = new PNG({ width: A.width + B.width + W + gap * 2, height: Math.max(A.height, B.height) }); sbs.data.fill(255);
  PNG.bitblt(A, sbs, 0, 0, A.width, A.height, 0, 0); PNG.bitblt(B, sbs, 0, 0, B.width, B.height, A.width + gap, 0); PNG.bitblt(diff, sbs, 0, 0, W, H, A.width + B.width + gap * 2, 0);
  const f = path.join(OUT, `${slug}-${w}.png`); fs.writeFileSync(f, PNG.sync.write(sbs));
  rows.push({ route: r, width: w, srcH: A.height, tgtH: B.height, dH: +((B.height - A.height) / A.height * 100).toFixed(1), diff: +(n / (W * H) * 100).toFixed(1), overflow, file: f });
}
await b.close(); server && await server.close();
fs.writeFileSync(path.join(OUT, 'compare.json'), JSON.stringify(rows, null, 1));
console.table(rows.map(({ file, ...x }) => x));
