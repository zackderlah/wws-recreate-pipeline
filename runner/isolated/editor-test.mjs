#!/usr/bin/env node
// Guarded real-editor test against the ISOLATED database + storage. Runs INSIDE the loopback-only scope (see rehearse.mjs).
// Labels in the report keep three things apart:
//   harnessIngestion  = the app's own import/save functions driven in-page with a locally built snapshot (NOT the GitHub import UI)
//   persistence       = headline + image survive save -> fresh session (database facts, then editor DOM)
//   visualQa          = 390px hero clipping on the fixed-hero fixture (separate from persistence)
// STATUS: drafted offline; the editor interactions are UNTESTED against the real editor (selectors need a first-run discovery pass: --discover).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inheritedEnvProblems, envFileProblems, wrapperProblems } from './lib/env-guard.mjs';
import { chromiumArgs, installGuard } from './lib/net-guard.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'isolated.config.json'), 'utf8'));
const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)(?:=(.*))?$/); return [m?.[1], m?.[2] ?? true]; }));
const envDir = path.resolve(a['env-dir'] ?? ''), out = path.resolve(a.out ?? path.join(os.tmpdir(), 'wws-isolated-report'));
const fixtures = path.resolve(a.fixtures ?? path.join(here, '../state/fixtures'));
const BASE = `http://127.0.0.1:${cfg.local.studioPort}`, API = cfg.local.apiOrigin;
const MARK = `Persist test ${Date.now()}`;

export function preflightProblems(env = process.env) {
  return [...inheritedEnvProblems(env, cfg), ...envFileProblems(path.join(envDir, '.env'), cfg), ...wrapperProblems(path.join(here, 'vite.config.mjs'), envDir),
    ...(cfg.mode !== 'local' ? ['first milestone is local-only; set mode=local'] : [])];
}

// Same file selection as the offline importer harness; snapshot is built from a local fixture git repo, never from GitHub.
export function snapshotFromFixture(dir) {
  const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: dir, encoding: 'utf8' }).split('\0').filter(Boolean).sort();
  const textual = paths.filter(p => /\.(astro|json|css|md|html|ts|js)$/.test(p) && !p.startsWith('node_modules') && fs.statSync(path.join(dir, p)).size < 1e6);
  return { owner: 'offline', repo: path.basename(dir), branch: 'local', name: path.basename(dir), files: textual.map(p => ({ path: p, content: fs.readFileSync(path.join(dir, p), 'utf8') })), assetPaths: paths };
}

const ingest = async (page, { snapshot, name }) => page.evaluate(async ({ snapshot, name }) => {
  const imp = await import('/src/utils/githubSiteImport.ts');
  const { createRealWebsiteRow } = await import('/src/lib/createWebsiteRecord.ts');
  const store = await import('/src/store/websiteStore.ts');
  const { githubImportSourceFromResult } = await import('/src/utils/githubSiteRefresh.ts');
  const { withDefaultBlogTemplate, siteStarterFit } = await import('/src/utils/defaultBlogTemplate.ts');
  const { getStoredTypography } = await import('/src/store/typographyStore.ts');
  const { getStoredStyling } = await import('/src/store/stylingStore.ts');
  const { syncWebsiteCatalogToSupabase } = await import('/src/lib/syncWebsiteCatalog.ts');
  const { persistImportedMedia } = await import('/src/store/mediaStore.ts');
  const { collectImportedMedia } = await import('/src/utils/collectImportedMedia.ts');
  const { copyImportedMediaFromUrls } = await import('/src/lib/websiteMedia.ts');
  const { syncWebsitePagesToSupabase } = await import('/src/lib/syncWebsitePages.ts');
  const result = imp.translateGithubSnapshot(snapshot);           // <- replaces importWebsiteFromGithub (the GitHub fetch)
  const id = `w-${Date.now()}`;
  const row = await createRealWebsiteRow(name); if (!row.ok) throw new Error(row.error);
  store.addStoredWebsite({ id, ...result.website, name, githubImport: githubImportSourceFromResult(result), realWebsiteId: row.id });
  const pages = withDefaultBlogTemplate(result.pages, siteStarterFit(getStoredTypography(id), getStoredStyling(id), true));
  store.setStoredWebsitePages(id, pages);
  const cat = await syncWebsiteCatalogToSupabase(id, result.catalog); if (!cat.ok) throw new Error(cat.error || 'catalog');
  persistImportedMedia(id, result.pages, result.catalog);
  const media = await copyImportedMediaFromUrls(row.id, collectImportedMedia(result.pages, result.catalog));
  const sync = await syncWebsitePagesToSupabase(id, pages);        // explicit page sync (the UI path syncs on first editor save)
  return { localId: id, realId: row.id, pages: pages.length, media: { copied: media.copied, failed: media.failed.length }, synced: sync.ok, report: result.report };
}, { snapshot, name });

const remotePages = (page, realId) => page.evaluate(async id => { const { supabase } = await import('/src/lib/supabaseClient.ts'); const { data, error } = await supabase.from('website_pages').select('page_data, updated_at').eq('website_id', id).maybeSingle(); return error ? { error: error.message } : data; }, realId);
const findObjects = (pageData, pred) => (pageData ?? []).flatMap(p => (p.sections ?? []).flatMap(s => (s.objects ?? []).map(o => ({ slug: p.slug, section: s.label, ...o })))).filter(pred);
const headlineOf = pd => findObjects(pd, o => o.type === 'text' && /Academy Basketball Highfields|Persist test/.test(o.text ?? o.content ?? ''))[0];
const heroImageOf = pd => findObjects(pd, o => o.type === 'image' && o.slug === '/' && /whistle|hero|Persist|edit-test/i.test(JSON.stringify(o)))[0];

// Proof the Chromium sandbox is really on: the renderer runs under a seccomp filter in its own user namespace.
export async function sandboxProof(browser) {
  const probeCtx = await browser.newContext(); const probePage = await probeCtx.newPage(); await probePage.setContent('<p>sandbox probe</p>'); // a renderer must exist to inspect it
  const cdp = await browser.newBrowserCDPSession(); const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  const rows = processInfo.map(i => { try { const st = fs.readFileSync(`/proc/${i.id}/status`, 'utf8'); return { type: i.type, seccomp: /Seccomp:\s*(\d)/.exec(st)?.[1], userns: fs.readlinkSync(`/proc/${i.id}/ns/user`) }; } catch { return { type: i.type }; } });
  const browserNs = rows.find(r => r.type === 'browser')?.userns, renderer = rows.find(r => r.type === 'renderer');
  await probeCtx.close();
  return { active: renderer?.seccomp === '2' && !!renderer.userns && renderer.userns !== browserNs, rows };
}

async function login(page, tester) {
  await page.goto(`${BASE}/login`); await page.waitForSelector('input[type=password]');
  await page.locator('input[type=email], input[name=email], input[type=text]').first().fill(tester.email);
  await page.locator('input[type=password]').fill(tester.password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL(u => !/\/login/.test(u.pathname), { timeout: 20000 });
}

// True when the element is cut off by an ancestor that clips (overflow != visible) — the 390px hero button problem.
export const clipProbe = sel => { const el = [...document.querySelectorAll(sel.tag)].find(e => e.textContent.trim().startsWith(sel.text)); if (!el) return { found: false };
  const r = el.getBoundingClientRect(); const clippedBy = []; for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.overflow !== 'visible' || s.overflowY !== 'visible') { const q = p.getBoundingClientRect(); if (r.bottom > q.bottom + 1 || r.top < q.top - 1) clippedBy.push(p.className?.toString().slice(0, 40) || p.tagName); } }
  return { found: true, rect: { y: Math.round(r.y), h: Math.round(r.height) }, clipped: clippedBy.length > 0, clippedBy }; };

async function main() {
  const problems = preflightProblems();
  if (problems.length) { console.error(JSON.stringify({ preflight: 'FAILED', problems }, null, 1)); process.exit(4); }
  const plan = { harnessIngestion: ['academy-baseline (persistence)', 'academy-heroflow3 (390px clipping)'], editor: BASE, api: API };
  if (a['dry-run']) { console.log(JSON.stringify({ dryRun: true, preflight: 'clean', plan }, null, 1)); return; }
  const tester = JSON.parse(fs.readFileSync(path.join(envDir, '..', 'tester.json'), 'utf8'));
  fs.mkdirSync(out, { recursive: true });
  const { chromium } = createRequire(path.join(cfg.pipelineDir, 'package.json'))('playwright');
  const vite = spawn(process.execPath, [path.join(cfg.wwsDir, 'project/node_modules/vite/bin/vite.js'), '--config', path.join(here, 'vite.config.mjs'), '--configLoader', 'runner', '--port', String(cfg.local.studioPort)],
    { cwd: path.join(cfg.wwsDir, 'project'), env: { PATH: process.env.PATH, HOME: process.env.HOME, WWS_ISOLATED_ENV_DIR: envDir, WWS_ISOLATED_WWS_DIR: cfg.wwsDir }, stdio: ['ignore', 'pipe', 'pipe'] });
  const viteLog = []; vite.stdout.on('data', d => viteLog.push(String(d))); vite.stderr.on('data', d => viteLog.push(String(d)));
  const report = { label: 'Isolated (local) editor test', mode: cfg.mode, marker: MARK, harnessIngestion: {}, persistence: {}, visualQa: {}, guard: {} };
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true, args: chromiumArgs({ allowHosts: [] }) }); // Chromium's own sandbox stays ON
  report.guard.chromiumSandbox = await sandboxProof(browser);
  if (!report.guard.chromiumSandbox.active) throw new Error('Chromium sandbox is not active; refusing to continue');
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise(r => setTimeout(r, 500)); }
    const newCtx = async () => { const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
      const g = await installGuard(ctx, { allowOrigins: [BASE, API], prodRefs: cfg.prodRefs, blockedHost: cfg.blockedHost, offlineAssets: { urlPrefix: 'https://raw.githubusercontent.com/offline/', dir: fixtures, map: true } }); return { ctx, g }; };

    // ---- Session A ----
    const A = await newCtx(); const pa = await A.ctx.newPage(); await login(pa, tester);
    const base = await ingest(pa, { snapshot: snapshotFromFixture(path.join(fixtures, 'academy-baseline')), name: 'Academy isolated persistence test' });
    const hero = await ingest(pa, { snapshot: snapshotFromFixture(path.join(fixtures, 'academy-heroflow3')), name: 'Academy hero 390 fixture' });
    report.harnessIngestion = { label: 'HARNESS INGESTION (not the GitHub import UI): translateGithubSnapshot + app row/store/catalog/media/page-sync functions', baseline: base, heroFixture: { ...hero, report: undefined } };
    const before = await remotePages(pa, base.realId);
    report.persistence.before = { headline: headlineOf(before.page_data)?.text, imageSrc: heroImageOf(before.page_data)?.src };

    await pa.goto(`${BASE}/website/${base.localId}/pages`); await pa.waitForLoadState('networkidle');
    if (a.discover) { fs.writeFileSync(path.join(out, 'editor-a11y.txt'), await pa.locator('body').ariaSnapshot()); console.log('discovery snapshot written'); return; }
    // headline edit (own save)
    await pa.getByText('Academy Basketball Highfields').first().dblclick(); await pa.keyboard.press('Control+A'); await pa.keyboard.type(MARK); await pa.keyboard.press('Escape');
    await pa.keyboard.press('Control+S'); await pa.waitForResponse(r => /website_pages|save_website_pages/.test(r.url()) && r.status() < 300, { timeout: 20000 });
    const afterHeadline = await remotePages(pa, base.realId);
    // image edit (separate save)
    const png = path.join(out, 'edit-test.png'); fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64'));
    await pa.locator('img[alt*="basketball"]').first().click();
    const [chooser] = await Promise.all([pa.waitForEvent('filechooser', { timeout: 15000 }), pa.getByRole('button', { name: /replace|change image|upload|choose/i }).first().click()]);
    await chooser.setFiles(png); await pa.keyboard.press('Control+S'); await pa.waitForResponse(r => /website_pages|save_website_pages/.test(r.url()) && r.status() < 300, { timeout: 20000 });
    const afterImage = await remotePages(pa, base.realId);
    report.persistence.afterEditsSameSession = { headline: headlineOf(afterImage.page_data)?.text, imageSrc: heroImageOf(afterImage.page_data)?.src,
      headlineEditLeftImageAlone: heroImageOf(afterHeadline.page_data)?.src === report.persistence.before.imageSrc };
    report.guard.sessionA = { violations: A.g.violations, seen: A.g.seen }; await A.ctx.close();

    // ---- Session B: fresh context, nothing carried over ----
    const B = await newCtx(); const pb = await B.ctx.newPage(); await login(pb, tester);
    const reopened = await remotePages(pb, base.realId);
    const h = headlineOf(reopened.page_data), im = heroImageOf(reopened.page_data);
    report.persistence.freshSession = { headlineIsEdited: (h?.text ?? '').includes(MARK), imageChangedFromOriginal: !!im?.src && im.src !== report.persistence.before.imageSrc, headline: h?.text, imageSrc: im?.src,
      otherObjectsUnchanged: findObjects(reopened.page_data, o => o.id !== h?.id && o.id !== im?.id).length === findObjects(before.page_data, o => o.id !== headlineOf(before.page_data)?.id && o.id !== heroImageOf(before.page_data)?.id).length };
    await pb.goto(`${BASE}/website/${base.realId}/pages`).catch(() => {}); await pb.waitForLoadState('networkidle').catch(() => {});
    report.persistence.freshSession.editorShowsHeadline = await pb.getByText(MARK).first().isVisible().catch(() => false);
    report.persistence.verdict = Object.values({ a: report.persistence.freshSession.headlineIsEdited, b: report.persistence.freshSession.imageChangedFromOriginal, c: report.persistence.afterEditsSameSession.headlineEditLeftImageAlone }).every(Boolean) ? 'PASS (database) — editor DOM check reported separately' : 'FAIL';

    // ---- Visual QA (separate): 390px hero clipping on the fixed-hero fixture ----
    await pb.setViewportSize({ width: 390, height: 844 }); await pb.goto(`${BASE}/website/${hero.realId}/pages`).catch(() => {}); await pb.waitForLoadState('networkidle').catch(() => {});
    report.visualQa = { label: 'VISUAL QA (editor canvas at a 390px viewport; the editor device switch may be needed)', clip: await pb.evaluate(clipProbe, { tag: 'a,button,div', text: '07 4642 1834' }), screenshot: path.join(out, 'hero-390.png') };
    await pb.screenshot({ path: report.visualQa.screenshot, fullPage: true });
    report.guard.sessionB = { violations: B.g.violations, seen: B.g.seen }; await B.ctx.close();
    report.guard.totalViolations = [...A.g.violations, ...B.g.violations].length;
    if (report.guard.totalViolations) report.persistence.verdict = 'INVALID: network guard violations';
  } finally { await browser.close(); vite.kill('SIGTERM'); fs.writeFileSync(path.join(out, 'vite.log'), viteLog.join('')); fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1)); }
  console.log(JSON.stringify({ persistence: report.persistence.verdict, guardViolations: report.guard.totalViolations, report: path.join(out, 'report.json') }, null, 1));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
