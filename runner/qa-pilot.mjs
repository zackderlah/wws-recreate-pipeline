#!/usr/bin/env node
// Local QA only: source (live) vs local build. Section bounds on both sides at 390/640/1024/1440 + every declared CSS breakpoint.
// Never submits a form, never writes outside --out, never touches the sheet/GitHub/WWS.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { runQa } from './lib/qa.mjs';
import { extractInPage, compareRegions, discoverBreakpoints, TOL } from './lib/sections.mjs';

const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return m ? [m[1], m[2]] : [x, true]; }));
const { site, source: sourceOrigin, pipeline, out, cache } = a; const routes = (a.routes ?? '/,/contact').split(',');
const req = createRequire(path.join(pipeline, 'package.json'));
const { chromium } = req('playwright'); const { PNG } = req('pngjs'); const pixelmatch = (await import(pathToFileURL(req.resolve('pixelmatch')).href)).default;
const { serve, } = await import(pathToFileURL(path.join(pipeline, 'scripts/lib/static-server.mjs')).href);
const { fileSlug, urlForRoute } = await import(pathToFileURL(path.join(pipeline, 'scripts/lib/routes.mjs')).href);
await fs.mkdir(out, { recursive: true }); await fs.mkdir(cache, { recursive: true });
const exists = f => fs.stat(f).then(() => true, () => false);

async function settle(page) {
  await page.evaluate(async () => { for (const i of document.images) i.loading = 'eager';
    for (let y = 0; y < document.documentElement.scrollHeight; y += 500) { scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); } scrollTo(0, 0);
    await Promise.race([Promise.all([...document.images].map(i => i.decode().catch(() => {}))), new Promise(r => setTimeout(r, 6000))]); await document.fonts.ready; });
  await page.waitForTimeout(400);
}
const pageFacts = () => ({ overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  brokenImages: [...document.images].filter(i => i.complete && i.naturalWidth === 0).map(i => i.getAttribute('src')),
  links: [...document.querySelectorAll('a[href]')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0; }).map(e => ({ text: e.textContent.trim().replace(/\s+/g, ' ').slice(0, 40), href: e.getAttribute('href') })),
  navLinks: [...document.querySelectorAll('nav a[href]')].map(e => e.textContent.trim()),
  forms: [...document.forms].map(f => ({ action: f.getAttribute('action'), method: f.method,
    submit: (f.querySelector('button[type=submit],input[type=submit],.ww_submit_button_content .ww_normal_text,button')?.textContent || f.querySelector('input[type=submit]')?.value || '').trim(),
    fields: [...f.querySelectorAll('input,select,textarea')].filter(e => !['hidden', 'submit', 'button'].includes(e.type)).map(e => ({ tag: e.tagName.toLowerCase(), type: e.type,
      label: (e.closest('td')?.getAttribute('label') || e.labels?.[0]?.textContent || e.getAttribute('aria-label') || e.placeholder || e.name || '').replace(/\s+/g, ' ').trim().slice(0, 40),
      required: e.required || e.closest('td')?.getAttribute('data-required') === 'true' || /\*$/.test(e.closest('td')?.getAttribute('label') || ''), options: e.tagName === 'SELECT' ? [...e.options].map(o => o.text) : undefined })) })) });

async function measure(browser, base, route, width, { live }) {
  const tab = await browser.newPage({ viewport: { width, height: 900 } });
  if (!live) await tab.route('**/*', r => (r.request().url().startsWith(base + '/') ? r.continue() : r.abort()));
  await tab.goto(base + (live ? route : urlForRoute(route)), { waitUntil: live ? 'networkidle' : 'load' });
  await settle(tab);
  const regions = await tab.evaluate(extractInPage, live ? 'source' : 'built'); const facts = await tab.evaluate(pageFacts);
  const png = await tab.screenshot({ fullPage: true }); await tab.close();
  return { regions, facts, png };
}

const server = await serve(site); const browser = await chromium.launch({ headless: true });
const live = new URL(sourceOrigin).origin;
const probe = await browser.newPage(); await probe.goto(live + '/', { waitUntil: 'networkidle' });
const bps = await discoverBreakpoints(probe); await probe.close();
const widths = [...new Set([390, 640, 1024, 1440, ...bps.flatMap(b => [b - 1, b])])].sort((x, y) => x - y);
const findings = [], matrix = [], extras = { navigation: [], forms: [], assets: [] };
const add = f => findings.push({ severity: 'fail', ...f });

try {
  for (const route of routes) {
    const slug = fileSlug(route); const srcFacts = {};
    for (const width of widths) {
      const key = path.join(cache, `${slug}-${width}`);
      let src;
      if (await exists(key + '.json')) src = { ...JSON.parse(await fs.readFile(key + '.json', 'utf8')), png: await fs.readFile(key + '.png') }; // cached: retries never recapture
      else { src = await measure(browser, live, route, width, { live: true }); await fs.writeFile(key + '.png', src.png); await fs.writeFile(key + '.json', JSON.stringify({ regions: src.regions, facts: src.facts })); }
      const mine = await measure(browser, server.origin, route, width, { live: false });
      const base = path.join(out, `${slug}-${width}`);
      await fs.writeFile(`${base}.source.png`, src.png); await fs.writeFile(`${base}.built.png`, mine.png);
      const A = PNG.sync.read(src.png), B = PNG.sync.read(mine.png), w = Math.min(A.width, B.width);
      const crop = (png, y, h) => { const o = new PNG({ width: w, height: h }); if (h > 0) PNG.bitblt(png, o, 0, y, w, h, 0, 0); return o; };
      const hh = Math.min(A.height, B.height), diffPng = new PNG({ width: w, height: hh });
      const pageDiff = pixelmatch(crop(A, 0, hh).data, crop(B, 0, hh).data, diffPng.data, w, hh, { threshold: 0.15 }) / (w * hh);
      await fs.writeFile(`${base}.diff.png`, PNG.sync.write(diffPng));
      const cmp = compareRegions({ src: src.regions.bands, built: mine.regions.bands, srcH: src.regions.pageH, builtH: mine.regions.pageH, width, tol: TOL });
      // pixel diff per aligned section, each cropped at ITS OWN bounds (so a shifted section is compared with its counterpart)
      for (const row of cmp.rows) {
        const sb = cmp.srcBands[row.i], bb = cmp.builtBands[row.j]; const h = Math.min(sb.h, bb.h, A.height - sb.y, B.height - bb.y);
        if (h < 8) continue;
        const sa = new PNG({ width: w, height: h }), sbp = new PNG({ width: w, height: h }); PNG.bitblt(A, sa, 0, sb.y, w, h, 0, 0); PNG.bitblt(B, sbp, 0, bb.y, w, h, 0, 0);
        row.pixelDiff = +(pixelmatch(sa.data, sbp.data, null, w, h, { threshold: 0.15 }) / (w * h)).toFixed(3);
        if (row.pixelDiff > TOL.pixel) cmp.findings.push({ kind: 'section-visual', section: row.section, detail: `${Math.round(row.pixelDiff * 100)}% of pixels differ within the aligned section` });
      }
      for (const f of cmp.findings) add({ page: route, width, section: f.section, check: f.kind, detail: f.detail });
      const heightDelta = B.height - A.height;
      if (Math.abs(heightDelta) > 0.1 * A.height) add({ page: route, width, section: '*', check: 'page-height', detail: `${A.height}→${B.height} (${heightDelta > 0 ? '+' : ''}${heightDelta}px)` });
      if (mine.facts.overflow > 1) add({ page: route, width, section: '*', check: 'overflow', detail: `horizontal overflow ${mine.facts.overflow}px` });
      for (const s of mine.facts.brokenImages) add({ page: route, width, section: '*', check: 'asset', detail: `image failed to load: ${s}` });
      matrix.push({ route, width, srcPage: `${A.width}x${A.height}`, builtPage: `${B.width}x${B.height}`, heightDelta, pageDiff: +pageDiff.toFixed(3), srcSections: src.regions.bands.length, builtSections: mine.regions.bands.length, findings: cmp.findings.length, rows: cmp.rows });
      if (width === 1440) srcFacts.facts = src.facts, srcFacts.mine = mine.facts;
    }
    // navigation + links (desktop): every visible source link must exist in the build with the same text and equivalent href
    const norm = h => (/^tel:/.test(h || '') ? 'tel:' + h.slice(4).replace(/[^\d+]/g, '') : (h || '').replace(live, '').replace(/\/$/, '') || '/');
    const sl = srcFacts.facts.links, bl = srcFacts.mine.links;
    for (const l of sl) if (!bl.some(b => b.text === l.text && norm(b.href) === norm(l.href))) add({ page: route, width: 1440, section: 'navigation', check: 'link', detail: `source link "${l.text}" → ${l.href} not found in build` });
    for (const l of bl) if (!sl.some(s => s.text === l.text && norm(s.href) === norm(l.href))) findings.push({ severity: 'warn', page: route, width: 1440, section: 'navigation', check: 'link', detail: `build link "${l.text}" → ${l.href} not in source` });
    extras.navigation.push({ route, sourceNav: srcFacts.facts.navLinks, builtNav: srcFacts.mine.navLinks });
    // enquiry form: structure only, never submitted
    const sf = srcFacts.facts.forms, bf = srcFacts.mine.forms;
    if (sf.length !== bf.length) add({ page: route, width: 1440, section: 'form', check: 'form', detail: `source has ${sf.length} form(s), build ${bf.length}` });
    sf.forEach((f, i) => { const g = bf[i]; if (!g) return;
      const names = x => x.fields.map(e => `${e.tag}:${e.label.toLowerCase()}:${e.required ? 'req' : 'opt'}`);
      const sn = names(f), bn = names(g);
      for (const n of sn) if (!bn.includes(n)) add({ page: route, width: 1440, section: 'form', check: 'form-field', detail: `source field ${n} missing/different in build` });
      if (f.submit && f.submit !== g.submit) add({ page: route, width: 1440, section: 'form', check: 'form-submit', detail: `submit label "${f.submit}" vs "${g.submit}"` });
      f.fields.forEach((sfld, k) => { const bfld = g.fields.find(x => x.label.toLowerCase() === sfld.label.toLowerCase()); if (bfld && bfld.type !== sfld.type) findings.push({ severity: 'warn', page: route, width: 1440, section: 'form', check: 'form-type', detail: `"${sfld.label}" input type ${sfld.type} (source) vs ${bfld.type} (build)` }); });
      if (g.action && !/^#?$/.test(g.action)) add({ page: route, width: 1440, section: 'form', check: 'form-action', detail: `build form posts to ${g.action}; endpoint unconfirmed` });
      extras.forms.push({ route, source: f, built: g }); });
  }
} finally { await browser.close(); await server.close(); }

// static route/link/asset checks reuse the existing QA module (responsive pass already done above)
const stat = await runQa({ siteDir: site, sourceDir: cache, routes, pipelineDir: pipeline, outDir: path.join(out, 'static'), responsive: false });
for (const f of stat.findings) if (f.severity !== 'info') findings.push({ ...f, section: f.section ?? '-' });

const counts = findings.reduce((c, f) => ({ ...c, [f.severity]: (c[f.severity] ?? 0) + 1 }), {});
const report = { label: 'Local QA only', generatedAt: new Date().toISOString(), tolerances: TOL, widths, breakpointsFromLiveCss: bps, routes, counts, pass: !counts.fail, findings, matrix, extras };
await fs.writeFile(path.join(out, 'qa-report.json'), JSON.stringify(report, null, 1));
const by = {}; for (const f of findings) (((by[f.page ?? '-'] ??= {})[f.width ?? 'all'] ??= {})[f.section ?? '-'] ??= []).push(f);
const md = ['# Academy Basketball — QA report (Local QA only)', '', `Result: **${report.pass ? 'PASS' : 'FAIL'}** · ${JSON.stringify(counts)}`, `Widths: ${widths.join(', ')} (CSS breakpoints found on live site: ${bps.join(', ')}; 640 = WWS tablet column)`, '', '## Findings by page → width → section'];
for (const [pg, ws] of Object.entries(by)) { md.push('', `### ${pg}`); for (const [w, secs] of Object.entries(ws)) { md.push(`- **${w}${w === 'all' ? '' : 'px'}**`); for (const [sec, fs_] of Object.entries(secs)) for (const f of fs_) md.push(`  - [${f.severity}] ${sec} · ${f.check}: ${f.detail}`); } }
md.push('', '## Page × width matrix', '', '| route | width | source px | built px | Δh | page diff | sections src/built | findings |', '|---|---|---|---|---|---|---|---|');
for (const m of matrix) md.push(`| ${m.route} | ${m.width} | ${m.srcPage} | ${m.builtPage} | ${m.heightDelta} | ${(m.pageDiff * 100).toFixed(1)}% | ${m.srcSections}/${m.builtSections} | ${m.findings} |`);
await fs.writeFile(path.join(out, 'qa-report.md'), md.join('\n') + '\n');
console.log(JSON.stringify({ pass: report.pass, counts, widths, report: path.join(out, 'qa-report.md') }));
