#!/usr/bin/env node
// Run WWS's own import on a local site repo, without signing in and without touching the database, and save the pages it makes:
//   runner/state/wws-drafts/<slug>.json   what the exporter (and wws-proof.sh) reads
//   runner/tools/cfg/<slug>.pages.json    what wws-apply-pages.js puts into the signed-in site
// usage: node wws-offline-build.mjs <site repo> <slug> [--wws=http://localhost:5200] [--jobs=4] [--again] [--allow-gaps]
// Stops when wws-gaps.mjs found something that would stop working in WWS and nobody has built it yet.
// Uses the dev server only for its code. Each page gets its own time, so WWS's 90 s limit for a whole site does not apply.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url'; import http from 'node:http';
const { chromium } = createRequire(new URL('../../../wws-recreation-pipeline/package.json', import.meta.url))('playwright');
const T = path.dirname(fileURLToPath(import.meta.url)); const [site0, slug, ...rest] = process.argv.slice(2); const site = path.resolve(site0); const opt = Object.fromEntries(rest.map(x => x.replace(/^--/, '').split('=')));
{ const g = path.join(T, '../state/gaps', `${slug}.json`); if (!fs.existsSync(g)) console.error(`no gap check for ${slug}: run wws-gaps.mjs`); else { const r = JSON.parse(fs.readFileSync(g, 'utf8')); const now = r.build.length ? execFileSync('node', [path.join(T, 'wws-gaps.mjs'), r.site, slug, '--recheck', '--json']).toString() : '{"build":[]}'; const open = JSON.parse(now).build;
  if (open.length && !('allow-gaps' in opt)) { console.error(`WWS is missing: ${open.map(x => x.feature).join(', ')}. Build it first (runner/docs/ADD-WWS-ELEMENT.md), or pass --allow-gaps if the user decided to go without.`); process.exit(3); } } }
const WWS = opt.wws ?? 'http://localhost:5200', JOBS = +(opt.jobs ?? 3);
const cfg = JSON.parse(fs.readFileSync(path.join(T, 'cfg', `${slug}.json`), 'utf8')); const [owner, repo] = cfg.repoUrl.replace('https://github.com/', '').split('/');
const files = execFileSync('git', ['-C', site, 'ls-files', '--cached', '--others', '--exclude-standard']).toString().trim().split('\n');
const snap = { owner, repo, branch: 'main', name: repo, assetPaths: files, files: files.filter(f => /\.(astro|css|json|mjs|js|ts|html|md)$/.test(f) && !/package-lock/.test(f)).map(f => ({ path: f, content: fs.readFileSync(path.join(site, f), 'utf8') })) };
const raw = `https://raw.githubusercontent.com/${owner}/${repo}/main/`;

const b = await chromium.launch(); const ctx = await b.newContext();
// pictures come from the working copy, so a build can be checked before it is pushed
const type = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', woff2: 'font/woff2' };
const files$ = http.createServer((q, r) => { const f = path.join(site, decodeURIComponent(new URL(q.url, 'http://x').pathname)); r.setHeader('access-control-allow-origin', '*'); if (!f.startsWith(path.resolve(site)) || !fs.existsSync(f)) { r.statusCode = 404; return r.end(); } r.setHeader('content-type', type[path.extname(f).slice(1).toLowerCase()] ?? 'application/octet-stream'); r.end(fs.readFileSync(f)); });
await new Promise(r => files$.listen(0, '127.0.0.1', r)); const near = `http://127.0.0.1:${files$.address().port}/`;   // (a Playwright route would do, but it switches the browser cache off: 16 s a tab)
await ctx.addInitScript(([raw, near]) => { const real = window.fetch; window.fetch = (u, o) => { const s = String(u?.url ?? u); return real(s.startsWith(raw) ? near + s.slice(raw.length) : u, o); }; }, [raw, near]);
const open = async () => { const p = await ctx.newPage(); await p.goto(`${WWS}/login`, { waitUntil: 'load', timeout: 90000 }); await p.evaluate(async snap => { const L = await import('/src/lib/layoutOptimizer/planGithubLayout.ts'); window.__s = L.githubLayoutSource(snap); }, snap); return p; };
const memo = path.join(T, '../state/wws-drafts', `${slug}.measured.json`);   // --again reuses the measured pages and only re-runs transform.js
const first = await open(); const again = 'again' in opt && fs.existsSync(memo);
// the translation is slow on big sites (one pass over all the CSS), so it runs once and the tabs share it
const pages0 = again ? [] : await first.evaluate(async snap => (await import('/src/utils/githubSiteImport.ts')).translateGithubSnapshot(snap).pages, snap);
// each page is measured with its own rules only: layout.css has one rule per line, marked with the page's key
const keys = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(site, 'src/cms/content.json'), 'utf8')).pageContent).map(([r, p]) => [r, p.key])); const all = new Set(Object.values(keys));
const wantFor = slug => { const f = path.join(site, 'recreation/dump', slug === '/' ? 'home' : slug.slice(1), 'dump.json'); if (!fs.existsSync(f)) return null; const d = JSON.parse(fs.readFileSync(f, 'utf8')); return d['390'] && d['768'] ? { desktop: d['1440'].pageH * 0.8, tablet: d['768'].pageH, mobile: d['390'].pageH } : null; };
const cssFor = slug => snap.files.filter(f => f.path.endsWith('.css')).map(f => f.content.split('\n').filter(l => { const m = l.match(/^(?:body)?\.(?:site-footer\.)?(?:[obf]|page)-([a-z0-9]+)/i); return !m || !all.has(m[1]) || m[1] === keys[slug]; }).join('\n'));
const tabs = [first]; while (!again && tabs.length < Math.min(JOBS, pages0.length)) tabs.push(await open());   // one at a time: many at once stall the dev server
const built = again ? JSON.parse(fs.readFileSync(memo, 'utf8')) : Array(pages0.length); const n = built.length; const failed = []; let next = 0;
if (!again) await Promise.all(tabs.map(async p => { for (let i = next++; i < n; i = next++) { const r = await p.evaluate(async ({ page, css, want }) => { if (page.isSharedElements) return { page };
    const L = await import('/src/lib/layoutOptimizer/planGithubLayout.ts'), { rebuildPage } = await import('/src/utils/measuredRebuild.ts'); let error, best = null;
    // WWS can measure a page before its styles are in (when the machine is busy) and not notice: the heights must be the captured ones
    for (let k = 0; k < 7; k++) try { const shots = await L.snapshotGithubPage(page, { ...window.__s, stylesheets: css }, AbortSignal.timeout(90000)); const off = want ? Math.max(...['desktop', 'tablet', 'mobile'].map(d => Math.abs(shots[d].height / want[d] - 1))) : 0;
      if (!best || off < best.off) best = { off, shots }; if (off < 0.05) break; } catch (e) { error = String(e?.message ?? e); if (k > 2 && !best) break; }
    if (best) { const x = rebuildPage(page, best.shots, L.rebuildOptions); return { page: x.page, anchors: x.anchors, off: Math.round(best.off * 1000) / 10 }; }
    return { page, error }; }, { page: pages0[i], css: cssFor(pages0[i].slug), want: wantFor(pages0[i].slug) }); built[i] = r; if (r.error) failed.push(`${r.page.name}: ${r.error}`); if (r.off >= 5) failed.push(`${r.page.name}: height ${r.off}% off`); } }));

if (!again) { fs.mkdirSync(path.dirname(memo), { recursive: true }); fs.writeFileSync(memo, JSON.stringify(built)); }
const transform = fs.readFileSync(path.join(T, 'transform.js'), 'utf8');
const out = await first.evaluate(async ({ built, cfg, transform, rawBase }) => {
  const { linkMenusToSections } = await import('/src/utils/measuredRebuild.ts'), { resolveObject, resolveSectionHeight } = await import('/src/utils/responsive.ts'), { FONT_CATALOG } = await import('/src/data/fonts.ts'), { DEFAULT_STYLING } = await import('/src/data/styling.ts');
  let pages = built.map(b => b.page); const isRebuilt = s => s.objects.some(o => o.id.includes('-m-'));
  for (const id of ['shared-elements-header', 'shared-elements-footer']) { const donor = [...pages].sort((a, b) => Number(!!b.isHome) - Number(!!a.isHome)).map(p => p.sections.find(s => s.globalId === id)).find(s => s && isRebuilt(s)); if (donor) pages = pages.map(p => ({ ...p, sections: p.sections.map(s => (s.globalId === id ? { ...structuredClone(donor), id: s.id, label: s.label } : s)) })); }
  pages = linkMenusToSections(pages, new Map(built.filter(b => b.anchors).map(b => [b.page.slug.replace(/\/+$/, '').toLowerCase() || '/', b.anchors])));
  (0, eval)(transform); const key = f => (f ?? '').split(',')[0].replace(/["']/g, '').replace(/\s+Variable$/i, '').trim().toLowerCase();
  const info = window.__wwsTransform(pages, cfg, { resolveObject, resolveSectionHeight, rawBase, fontStack: f => FONT_CATALOG.find(x => key(x.label) === key(f))?.stack ?? f });
  const styling = info.formButton ? { ...DEFAULT_STYLING, buttons: { ...DEFAULT_STYLING.buttons, primary: { ...DEFAULT_STYLING.buttons.primary, ...info.formButton } } } : undefined;
  return { pages, info, settings: { pageStyling: { background: 'transparent', desktopScaleCap: 1.25 }, ...(styling ? { styling } : {}) } };
}, { built, cfg, transform, rawBase: raw + 'public' });
await b.close(); files$.close();
const drafts = path.join(T, '../state/wws-drafts'); fs.mkdirSync(drafts, { recursive: true });
fs.writeFileSync(path.join(drafts, `${slug}.json`), JSON.stringify({ website: { id: 'offline', name: repo, settings: out.settings }, pages: out.pages }));
fs.writeFileSync(path.join(T, 'cfg', `${slug}.pages.json`), JSON.stringify({ repoUrl: cfg.repoUrl, settings: out.settings, pages: out.pages }));
const types = {}; for (const p of out.pages) for (const s of p.sections) for (const o of s.objects) types[o.type] = (types[o.type] ?? 0) + 1;
console.log(JSON.stringify({ pages: n, notRebuilt: failed, ...out.info, elements: types }));
