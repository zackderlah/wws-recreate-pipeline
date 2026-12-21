// One-command verification that a recreation survives conversion into the WWS canvas.
//
//   measure (real browser) -> manifest -> WWS canvas -> actual WWS renderer -> compare + interaction tests
//
// Pass/fail is objective, so any agent or WWS worker can loop on it without a human judging screenshots:
//   - every page/device renders with the same full-page height as the real site
//   - pixel difference stays under the thresholds
//   - every image loads, nothing overflows horizontally
//   - every nav link navigates; the hamburger opens and lists every item at tablet/mobile; dropdowns reach children
//   - every internal/external link in the source still exists in the converted page
// Things the WWS canvas cannot express are listed as approximations, never hidden.
//
// Usage:
//   node scripts/verify-recreation.mjs --site=<built or static site dir> [--assets=<dir served at /, default --site>] \
//        --wws-dir=/path/to/ww-studio --out=recreation/layout/<client> [--max-mean=0.05 --max-page=0.12]
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, parseArgs } from './lib/static-server.mjs';
import { canvasSlug } from './lib/routes.mjs';

const args = parseArgs(process.argv.slice(2));
for (const required of ['site', 'wws-dir', 'out']) if (!args[required]) throw new Error('Usage: node scripts/verify-recreation.mjs --site=<dir> --wws-dir=<ww-studio> --out=<dir> [--assets=<dir>] [--max-mean=0.05] [--max-page=0.12]');
const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(args.site);
const assets = path.resolve(args.assets ?? args.site);
const wwsDir = path.resolve(args['wws-dir']);
const out = path.resolve(args.out);
const limits = { meanDiff: Number(args['max-mean'] ?? 0.05), pageDiff: Number(args['max-page'] ?? 0.12), heightTolerancePx: Number(args['height-tolerance'] ?? 2) };
const run = (script, scriptArgs) => execFileSync('node', [path.join(here, script), ...scriptArgs], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const log = message => console.log(message);
await fs.mkdir(out, { recursive: true });

// 1. Measure, rebuild in browser (upper bound), convert, render with the real WWS renderer, compare.
log('1/5 Measuring the recreation in a real browser at the WWS design widths (1024 / 768 / 390)...');
run('measure-layout.mjs', [`--dist=${site}`, `--out=${out}`]);
log('2/5 Rebuilding from the manifest alone (browser upper bound)...');
run('render-layout-manifest.mjs', [`--dist=${site}`, `--manifest=${out}`]);
log('3/5 Converting the manifest to WWS canvas objects...');
run('manifest-to-canvas.mjs', [`--manifest=${out}`]);

// Real WWS island bundles (menu, form scripts) so interactions can be exercised. Built outside the WWS checkout.
const islands = path.join(out, '.islands');
try { await fs.access(path.join(islands, '.vite', 'manifest.json')); } catch {
  log('    building WWS island bundles (once)...');
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.islands.config.ts', '--outDir', islands, '--emptyOutDir'], { cwd: path.join(wwsDir, 'project'), stdio: 'ignore' });
}
log('4/5 Rendering with the actual WWS renderer...');
const nativeDir = path.join(out, 'native');
run('render-canvas-native.mjs', [`--wws-dir=${wwsDir}`, `--canvas=${path.join(out, 'manifest-canvas.json')}`, `--assets=${assets}`, `--islands=${islands}`, `--fonts=${path.join(out, 'layout-manifest.json')}`, `--out=${nativeDir}`]);
run('compare-native-to-real.mjs', [`--real=${path.join(out, 'render')}`, `--native=${path.join(nativeDir, '_screenshots')}`]);

// 2. Evaluate.
log('5/5 Checking links, navigation and images in the converted pages...');
const manifest = JSON.parse(await fs.readFile(path.join(out, 'layout-manifest.json'), 'utf8'));
const compare = JSON.parse(await fs.readFile(path.join(nativeDir, '_screenshots', 'compare-report.json'), 'utf8'));
const canvasReport = JSON.parse(await fs.readFile(path.join(out, 'manifest-canvas-report.json'), 'utf8'));
const checks = [];
const add = (id, ok, detail, playbook) => checks.push({ id, ok, detail, ...(playbook && !ok ? { playbook } : {}) });

// Heights and pixel diffs.
const heightBad = compare.rows.filter(row => Math.abs(row.heightDelta) > limits.heightTolerancePx);
add('page-heights', heightBad.length === 0, heightBad.length ? `${heightBad.length} page/device renders differ in height: ${heightBad.slice(0, 5).map(r => `${r.page} (${r.heightDelta}px)`).join(', ')}` : `all ${compare.rows.length} page/device renders match the real height`, 'heights');
add('mean-pixel-diff', compare.mean <= limits.meanDiff, `mean ${(compare.mean * 100).toFixed(1)}% (limit ${(limits.meanDiff * 100).toFixed(0)}%)`, 'pixel-diff');
const worst = compare.rows.filter(row => row.diffRatio > limits.pageDiff);
add('worst-page-diff', worst.length === 0, worst.length ? `${worst.length} renders over ${(limits.pageDiff * 100).toFixed(0)}%: ${worst.slice(0, 5).map(r => `${r.page} ${(r.diffRatio * 100).toFixed(1)}%`).join(', ')}` : `no render over ${(limits.pageDiff * 100).toFixed(0)}%`, 'pixel-diff');

// The recreation itself must not overflow at a WWS device width (a layout bug in the source, not the conversion).
const sourceOverflow = [];
for (const [route, devices] of Object.entries(manifest.pages)) for (const [name, device] of Object.entries(devices)) if (device.pageWidth && device.pageWidth > device.viewport + 1) sourceOverflow.push(`${route} ${name} (${device.pageWidth}px in ${device.viewport}px)`);
add('recreation-fits-device', sourceOverflow.length === 0, sourceOverflow.length ? `the recreation overflows horizontally at: ${sourceOverflow.slice(0, 5).join(', ')}` : 'the recreation fits every WWS device width', 'overflow');

// Interaction + link tests against the converted pages.
const server = await serve(nativeDir);
const browser = await chromium.launch({ headless: true });
const norm = href => { if (!href) return ''; if (/^(tel|mailto):/i.test(href)) return href.toLowerCase().replace(/\s+/g, ''); try { const u = new URL(href, 'http://x.invalid'); return (u.host === 'x.invalid' ? '' : u.origin) + canvasSlug(u.pathname.replace(/\/$/, '') || '/').replace(/^\/$/, '') + u.search; } catch { return href; } };
const routes = Object.keys(manifest.pages);
// Menu items live inside the WWS menu widget; a label may also appear in the page body (a card heading, a button).
const inMenu = (tab, label) => tab.locator('[class*="wws-menu"]:visible').getByText(label, { exact: true }).first();
const newTab = async (width, route) => {
  const tab = await browser.newPage({ viewport: { width, height: 900 } });
  await tab.route('**/*', request => { const url = request.request().url(); return url.startsWith(server.origin + '/') ? request.continue() : request.abort(); });
  const slug = canvasSlug(route);
  await tab.goto(server.origin + (slug === '/' ? '/' : slug + '/'), { waitUntil: 'load' });
  await tab.waitForTimeout(1200);
  return tab;
};
try {
  // Link coverage: every href in the measured source must survive as a WWS click action, inline run link or
  // menu item. (WWS runs click actions in the editor, preview and published site; static HTML has no anchors.)
  const canvas = JSON.parse(await fs.readFile(path.join(out, 'manifest-canvas.json'), 'utf8'));
  const routeOfPageId = new Map(canvas.map(page => [page.id, page.slug]));
  const missingLinks = [];
  let totalLinks = 0;
  for (const page of canvas) {
    const have = new Set();
    for (const section of page.sections) for (const o of section.objects) {
      if (o.actionUrl) have.add(norm(o.actionUrl));
      if (o.actionPhone) have.add(norm(`tel:${o.actionPhone}`));
      if (o.actionEmail) have.add(norm(`mailto:${o.actionEmail}`));
      if (o.actionPageId && routeOfPageId.has(o.actionPageId)) have.add(norm(routeOfPageId.get(o.actionPageId)));
      for (const run of o.runs ?? []) if (run.link) have.add(norm(run.link));
      for (const item of o.menuItems ?? []) if (item.url) have.add(norm(item.url));
    }
    const wanted = new Set();
    for (const o of manifest.pages[page.sourceRoute ?? page.slug].desktop.objects.filter(o => !o.inNav)) {
      if (o.link) wanted.add(norm(o.link));
      for (const run of o.runs ?? []) if (run.href) wanted.add(norm(run.href));
    }
    wanted.delete('');
    for (const href of wanted) { totalLinks++; if (!have.has(href)) missingLinks.push(`${page.slug}: ${href}`); }
  }
  add('links-preserved', missingLinks.length === 0, missingLinks.length ? `${missingLinks.length}/${totalLinks} source links have no click action after conversion: ${missingLinks.slice(0, 5).join('; ')}` : `${totalLinks} page links preserved as click actions`, 'links');

  // Images load and nothing overflows horizontally. Interaction checks run against today's published layout switches
  // (desktop from 1280); pixel comparison above uses the design widths.
  const brokenImages = [], overflow = [];
  for (const route of routes) for (const [label, width] of [['desktop', 1280], ['tablet', 768], ['mobile', 390]]) {
    const tab = await newTab(width, route);
    await tab.evaluate(async () => { for (const image of document.images) image.loading = 'eager'; await Promise.race([Promise.all([...document.images].map(i => i.decode().catch(() => {}))), new Promise(r => setTimeout(r, 8000))]); });
    const result = await tab.evaluate(() => ({ broken: [...document.images].filter(i => i.getBoundingClientRect().width > 0 && (!i.complete || !i.naturalWidth)).map(i => i.getAttribute('src')), overflow: document.documentElement.scrollWidth > innerWidth + 1 }));
    brokenImages.push(...result.broken.map(src => `${route} ${label}: ${src}`));
    if (result.overflow) overflow.push(`${route} ${label}`);
    await tab.close();
  }
  add('images-load', brokenImages.length === 0, brokenImages.length ? `${brokenImages.length} broken: ${brokenImages.slice(0, 4).join('; ')}` : 'all visible images load', 'images');
  add('no-horizontal-overflow', overflow.length === 0, overflow.length ? `overflow at: ${overflow.slice(0, 6).join(', ')}` : 'no page overflows horizontally', 'overflow');

  // Navigation.
  const menu = manifest.pages[routes[0]].desktop.menus?.[0];
  if (!menu?.items?.length) {
    add('navigation', true, 'no <nav> with a link list was found (nothing to verify)');
  } else {
    const failures = [];
    const home = routes.includes('/') ? '/' : routes[0];
    for (const item of menu.items) {
      if (item.children?.length) {
        const tab = await newTab(1280, home);
        await inMenu(tab, item.label).click().catch(() => failures.push(`desktop: cannot open "${item.label}" dropdown`));
        for (const child of item.children) {
          const visible = await inMenu(tab, child.label).isVisible().catch(() => false);
          if (!visible) failures.push(`desktop: dropdown child "${child.label}" not reachable`);
        }
        const first = item.children[0];
        if (first?.href) {
          await inMenu(tab, first.label).click().catch(() => {});
          await tab.waitForTimeout(600);
          if (norm(new URL(tab.url()).pathname) !== norm(first.href)) failures.push(`desktop: "${first.label}" went to ${new URL(tab.url()).pathname}, expected ${first.href}`);
        }
        await tab.close();
      } else if (item.href && !/^https?:|^mailto:|^tel:/.test(item.href)) {
        const tab = await newTab(1280, home);
        await inMenu(tab, item.label).click().catch(() => failures.push(`desktop: cannot click "${item.label}"`));
        await tab.waitForTimeout(600);
        if (norm(new URL(tab.url()).pathname) !== norm(item.href)) failures.push(`desktop: "${item.label}" went to ${new URL(tab.url()).pathname}, expected ${item.href}`);
        await tab.close();
      }
    }
    for (const [label, width] of [['tablet', 768], ['mobile', 390]]) {
      const hasToggle = manifest.pages[home][label].menus?.[0]?.toggleBox;
      if (!hasToggle) continue;
      const tab = await newTab(width, home);
      const opened = await tab.getByRole('button', { name: /open menu/i }).click().then(() => true).catch(() => false);
      if (!opened) failures.push(`${label}: no hamburger button`);
      else {
        await tab.waitForTimeout(500);
        for (const item of menu.items) {
          const visible = await inMenu(tab, item.label).isVisible().catch(() => false);
          if (!visible) failures.push(`${label}: "${item.label}" missing from the opened menu`);
        }
        const panel = await tab.evaluate(() => { const r = [...document.querySelectorAll('[class*="wws-menu"]')].map(e => e.getBoundingClientRect()).filter(r => r.width > 0); return { left: Math.min(...r.map(x => x.left)), right: Math.max(...r.map(x => x.right)), vw: innerWidth }; });
        if (panel.left < -1 || panel.right > panel.vw + 1) failures.push(`${label}: opened menu is cut off (${Math.round(panel.left)}..${Math.round(panel.right)} of ${panel.vw})`);
      }
      await tab.close();
    }
    add('navigation', failures.length === 0, failures.length ? failures.slice(0, 6).join('; ') : `all ${menu.items.length} nav items work (links, dropdown, hamburger)`, 'navigation');
  }
} finally {
  await browser.close();
  await server.close();
}

// Approximations: not failures, but the client should know.
const approximations = Object.entries(canvasReport.unsupported).map(([kind, examples]) => ({ kind, count: examples.length, examples: examples.slice(0, 3) }));
const passed = checks.every(check => check.ok);
const report = {
  schemaVersion: 1, verifiedAt: new Date().toISOString(), site, status: passed ? 'pass' : 'fail', limits,
  pages: routes.length, devices: ['desktop 1024', 'tablet 768', 'mobile 390'], liveChecksAt: ['desktop 1280', 'tablet 768', 'mobile 390'], checks, approximations,
  notVerified: ['fonts: the preview applies the site\'s self-hosted fonts, so they must also be registered in WWS (licensed Typekit fonts are not self-hosted)', 'form submission', 'video playback (embedded in the live site only)', 'registered custom fonts (must be added in WWS)', 'hover/animation states', 'deployed WWS importer (this uses the local renderer)'],
};
await fs.writeFile(path.join(out, 'verify-report.json'), JSON.stringify(report, null, 1));
const md = [
  `# Recreation verification: ${passed ? 'PASS' : 'FAIL'}`, '', `Checked ${new Date().toISOString()} - ${routes.length} pages x desktop 1024 / tablet 768 / phone 390 (WWS design widths), converted and rendered with the actual WWS renderer. Links, menus and images are also checked at 1280.`, '',
  '## Checks', ...checks.map(check => `- ${check.ok ? 'PASS' : 'FAIL'} **${check.id}**: ${check.detail}${check.playbook ? ` (see docs/import-playbook.md#${check.playbook})` : ''}`), '',
  '## Approximations (WWS canvas cannot express these)', ...(approximations.length ? approximations.map(a => `- ${a.kind} (${a.count}): ${a.examples.join(', ')}`) : ['- none']), '',
  '## Not verified', ...report.notVerified.map(item => `- ${item}`), '',
].join('\n');
await fs.writeFile(path.join(out, 'verify-report.md'), md);
console.log('\n' + md);
process.exitCode = passed ? 0 : 1;
