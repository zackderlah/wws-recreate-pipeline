// Route / link / asset checks plus responsive Playwright comparison. Failures are reported by page, section, width.
// Reuses the pipeline's static server, route helpers and pixelmatch approach instead of reimplementing them.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const WIDTHS = { desktop: 1440, tablet: 1024, mobile: 390 };
const exists = p => fs.stat(p).then(s => s.isFile() && s.size > 0, () => false);

async function loadPipeline(pipelineDir) {
  const lib = f => import(pathToFileURL(path.join(pipelineDir, 'scripts/lib', f)).href);
  const req = createRequire(path.join(pipelineDir, 'package.json'));
  return { ...(await lib('static-server.mjs')), ...(await lib('routes.mjs')), playwright: req('playwright'), PNG: req('pngjs').PNG, pixelmatch: (await import(pathToFileURL(req.resolve('pixelmatch')).href)).default };
}
const htmlFor = (siteDir, route) => (route === '/' ? 'index.html' : /\.html$/.test(route) ? route.slice(1) : path.join(route.slice(1), 'index.html'));

export async function runQa({ siteDir, sourceDir, routes, pipelineDir, outDir, allowOrigin = [], responsive = true }) {
  const P = await loadPipeline(pipelineDir);
  await fs.mkdir(outDir, { recursive: true });
  const findings = [];
  const add = (f) => findings.push({ severity: 'fail', ...f });
  const routeSet = new Set(routes);

  // 1. routes: every expected route has a built, non-empty page
  const pages = {};
  for (const route of routes) {
    const file = path.join(siteDir, htmlFor(siteDir, route));
    if (!(await exists(file))) { add({ check: 'route', page: route, detail: 'no built page' }); continue; }
    pages[route] = await fs.readFile(file, 'utf8');
  }
  // 2. links + 3. assets (static scan of the built HTML)
  const attr = (html, re) => [...html.matchAll(re)].map(m => m[1]);
  for (const [route, html] of Object.entries(pages)) {
    const ids = id => new RegExp(`\\bid=["']${id}["']`).test(html);
    for (const href of new Set(attr(html, /<a\b[^>]*?\bhref=["']([^"']*)["']/gi))) {
      if (!href || href.startsWith('javascript:')) { add({ check: 'link', page: route, detail: `empty/javascript href "${href}"` }); continue; }
      if (/^tel:/.test(href)) { if (!/^tel:\+?[\d\s()-]{6,}$/.test(href)) add({ check: 'link', page: route, detail: `bad tel ${href}` }); continue; }
      if (/^mailto:/.test(href)) { if (!/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+/.test(href)) add({ check: 'link', page: route, detail: `bad mailto ${href}` }); continue; }
      if (/^https?:\/\//.test(href)) { findings.push({ severity: 'info', check: 'link', page: route, detail: `external not fetched: ${href}` }); continue; }
      const [p, hash] = href.split('#');
      const target = p === '' || p === '.' ? route : new URL(p, 'http://x' + (route === '/' || /\.html$/.test(route) ? route : route + '/')).pathname.replace(/(.)\/$/, '$1');
      if (!routeSet.has(target) && !(await exists(path.join(siteDir, target.replace(/^\//, ''))))) add({ check: 'link', page: route, detail: `broken internal link ${href}` });
      else if (hash && pages[target] && !new RegExp(`\\b(id|name)=["']${hash}["']`).test(pages[target])) add({ check: 'link', page: route, detail: `missing anchor ${href}` });
    }
    const srcs = [...attr(html, /<(?:img|source|script|video|audio)\b[^>]*?\b(?:src|poster)=["']([^"']+)["']/gi), ...[...html.matchAll(/<link\b([^>]*)>/gi)].filter(m => !/rel=["'](canonical|alternate|dns-prefetch|preconnect)/i.test(m[1])).map(m => (m[1].match(/\bhref=["']([^"']+)["']/i) || [])[1]).filter(Boolean),
      ...[...html.matchAll(/\bsrcset=["']([^"']+)["']/gi)].flatMap(m => m[1].split(',').map(s => s.trim().split(/\s+/)[0]))];
    for (const src of new Set(srcs)) {
      if (/^(data:|#)/.test(src)) continue;
      if (/^(https?:)?\/\//.test(src)) { if (!allowOrigin.some(o => src.startsWith(o))) add({ check: 'asset', page: route, detail: `hotlinked asset ${src.slice(0, 90)}` }); continue; }
      const file = path.join(siteDir, new URL(src, 'http://x' + route).pathname);
      if (!(await exists(file))) add({ check: 'asset', page: route, detail: `missing asset ${src}` });
    }
    for (const m of html.matchAll(/<img\b(?![^>]*\balt=)[^>]*>/gi)) add({ check: 'a11y', page: route, severity: 'warn', detail: 'img without alt' });
  }

  // 4. responsive Playwright comparison, per route x width, with section-level breakdown at the width the source captured
  const server = await P.serve(siteDir);
  const browser = await P.playwright.chromium.launch({ headless: true });
  const matrix = [];
  try {
    for (const route of (responsive ? routes : []).filter(r => pages[r])) {
      const slug = P.fileSlug(route);
      for (const [device, width] of Object.entries(WIDTHS)) {
        const tab = await browser.newPage({ viewport: { width, height: 900 } });
        await tab.route('**/*', r => (r.request().url().startsWith(server.origin + '/') ? r.continue() : r.abort()));
        await tab.goto(server.origin + P.urlForRoute(route), { waitUntil: 'load' });
        await tab.evaluate(async () => { for (const i of document.images) i.loading = 'eager'; await Promise.race([Promise.all([...document.images].map(i => i.decode().catch(() => {}))), new Promise(r => setTimeout(r, 6000))]); await document.fonts.ready; });
        const info = await tab.evaluate(() => ({ overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          sections: [...document.querySelectorAll('body > header, body > nav, main > *, body > footer, body > section')].map(e => { const r = e.getBoundingClientRect(); return { tag: e.tagName.toLowerCase(), label: (e.id || e.className?.toString().split(' ')[0] || '').slice(0, 30), x: Math.round(r.x), y: Math.round(r.y + scrollY), width: Math.round(r.width), height: Math.round(r.height) }; }) }));
        const mine = await tab.screenshot({ fullPage: true }); await tab.close();
        const base = path.join(outDir, `${slug}-${device}`);
        await fs.writeFile(`${base}.mine.png`, mine);
        const row = { route, device, width, overflowPx: info.overflow, sections: [] };
        if (info.overflow > 1) add({ check: 'responsive', page: route, width, detail: `horizontal overflow ${info.overflow}px` });
        const srcFile = path.join(sourceDir, 'pages', slug, `${device}.png`);
        if (!(await exists(srcFile))) { findings.push({ severity: 'warn', check: 'responsive', page: route, width, detail: 'no source screenshot' }); matrix.push(row); continue; }
        const a = P.PNG.sync.read(await fs.readFile(srcFile)), b = P.PNG.sync.read(mine);
        const crop = (png, x, y, w, h) => { const o = new P.PNG({ width: w, height: h }); P.PNG.bitblt(png, o, x, y, w, h, 0, 0); return o; };
        const w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
        const diffPng = new P.PNG({ width: w, height: h });
        const changed = P.pixelmatch(crop(a, 0, 0, w, h).data, crop(b, 0, 0, w, h).data, diffPng.data, w, h, { threshold: 0.15 });
        await fs.writeFile(`${base}.diff.png`, P.PNG.sync.write(diffPng));
        Object.assign(row, { source: `${a.width}x${a.height}`, built: `${b.width}x${b.height}`, heightDelta: b.height - a.height, diffRatio: +(changed / (w * h)).toFixed(4) });
        if (Math.abs(row.heightDelta) > 0.05 * a.height) add({ check: 'responsive', page: route, width, detail: `full-page height ${a.height}→${b.height} (${row.heightDelta > 0 ? '+' : ''}${row.heightDelta}px)` });
        if (row.diffRatio > 0.25) add({ check: 'responsive', page: route, width, detail: `pixel diff ${(row.diffRatio * 100).toFixed(1)}%` });
        // section-level: crop the SAME y-band from both screenshots for each built landmark. The capture only recorded a
        // nav rect, so built section bounds are the reference; bands are only trustworthy while full-page heights match.
        row.aligned = row.heightDelta === 0;
        for (const [i, s] of info.sections.filter(s => s.width >= 0.8 * width && s.height > 30 && s.y + s.height <= h).entries()) {
          const d = new P.PNG({ width: w, height: s.height });
          const n = P.pixelmatch(crop(a, 0, s.y, w, s.height).data, crop(b, 0, s.y, w, s.height).data, d.data, w, s.height, { threshold: 0.15 });
          const ratio = +(n / (w * s.height)).toFixed(4), name = `#${i} ${s.tag}${s.label ? '.' + s.label : ''}`;
          row.sections.push({ name, y: s.y, height: s.height, diffRatio: ratio });
          if (ratio > 0.25) add({ check: 'section', page: route, width, section: name, detail: `pixel diff ${(ratio * 100).toFixed(1)}%${row.aligned ? '' : ' (bands misaligned: page height differs)'}` });
        }
        matrix.push(row);
      }
    }
  } finally { await browser.close(); await server.close(); }
  const counts = findings.reduce((c, f) => ({ ...c, [f.severity]: (c[f.severity] ?? 0) + 1 }), {});
  const report = { generatedAt: new Date().toISOString(), siteDir, routes, counts, pass: !findings.some(f => f.severity === 'fail'), findings, matrix };
  await fs.writeFile(path.join(outDir, 'qa-report.json'), JSON.stringify(report, null, 1));
  await fs.writeFile(path.join(outDir, 'qa-report.md'), renderMd(report));
  return report;
}

export function renderMd(r) {
  const by = {};
  for (const f of r.findings.filter(f => f.severity !== 'info')) ((by[f.page] ??= {})[f.width ? `${f.width}px` : 'all widths'] ??= []).push(f);
  const out = [`# QA report`, '', `Result: **${r.pass ? 'PASS' : 'FAIL'}** · ${JSON.stringify(r.counts)} · routes ${r.routes.length}`, '', '## Failures by page → width → section'];
  for (const [page, widths] of Object.entries(by)) { out.push('', `### ${page}`); for (const [w, fs] of Object.entries(widths)) { out.push(`- **${w}**`); for (const f of fs) out.push(`  - [${f.severity}] ${f.check}${f.section ? ` · ${f.section}` : ''}: ${f.detail}`); } }
  out.push('', '## Page × width matrix', '', '| route | width | source | built | Δheight | diff | overflow |', '|---|---|---|---|---|---|---|');
  for (const m of r.matrix) out.push(`| ${m.route} | ${m.width} | ${m.source ?? '-'} | ${m.built ?? '-'} | ${m.heightDelta ?? '-'} | ${m.diffRatio != null ? (m.diffRatio * 100).toFixed(1) + '%' : '-'} | ${m.overflowPx} |`);
  return out.join('\n') + '\n';
}
