// Render canvas pages (e.g. manifest-canvas.json) with the actual WWS static renderer and screenshot them.
// Offline: no network, no credentials, no database. Output is a static preview directory.
//
// Usage: node scripts/render-canvas-native.mjs --wws-dir=/path/to/ww-studio --canvas=<canvas.json> \
//          --assets=<site>/public [--islands=<built islands dir>] --out=<dir>
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mkdtemp, rm, mkdir, cp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serve, parseArgs } from './lib/static-server.mjs';
import { fileSlug } from './lib/routes.mjs';

const args = parseArgs(process.argv.slice(2));
for (const required of ['wws-dir', 'canvas', 'out']) if (!args[required]) throw new Error('Usage: node scripts/render-canvas-native.mjs --wws-dir=<ww-studio> --canvas=<canvas.json> [--assets=<public dir>] --out=<dir>');
process.env.NODE_ENV = 'production';
const wwsRoot = path.join(path.resolve(args['wws-dir']), 'project');
const requireFromWws = createRequire(path.join(wwsRoot, 'package.json'));
const { createServer } = await import(pathToFileURL(requireFromWws.resolve('vite')).href);
const out = path.resolve(args.out);
await mkdir(out, { recursive: true });
if (args.assets) await cp(path.resolve(args.assets), out, { recursive: true });
// Optional: the site's self-hosted fonts, injected as @font-face. This models "fonts registered in WWS";
// without it the preview falls back to a system font and every text pixel differs.
let fontCss = '';
if (args.fonts) {
  const manifest = JSON.parse(await readFile(path.resolve(args.fonts), 'utf8'));
  const faces = new Map();
  for (const devices of Object.values(manifest.pages)) for (const device of Object.values(devices)) for (const face of device.fontFaces ?? []) if (face.src?.startsWith('/')) faces.set(`${face.family}|${face.weight}|${face.style}`, face);
  fontCss = [...faces.values()].map(f => `@font-face{font-family:'${f.family}';src:url('${f.src}');font-weight:${f.weight};font-style:${f.style};font-display:block}`).join('');
}
// Optional: the real WWS island bundles (built from vite.islands.config.ts) so menus open and links navigate.
let islandAssets = { bootstrap: '/offline-preview.js', form: '', 'nav-menu': '', gallery: '' };
if (args.islands) {
  const built = path.resolve(args.islands);
  const islandManifest = JSON.parse(await readFile(path.join(built, '.vite', 'manifest.json'), 'utf8'));
  await cp(path.join(built, 'assets'), path.join(out, 'assets'), { recursive: true });
  islandAssets = {
    bootstrap: '/' + islandManifest['src/islandEntries/bootstrap.ts'].file, form: '/' + islandManifest['src/islandEntries/formIsland.tsx'].file,
    'nav-menu': '/' + islandManifest['src/islandEntries/navMenuIsland.tsx'].file, gallery: '/' + islandManifest['src/islandEntries/galleryIsland.tsx'].file,
  };
}
// Importer output (check-github-import canvas.json) carries preview-only GitHub URLs for local assets and a shared header/footer page.
const rawCanvas = (await readFile(path.resolve(args.canvas), 'utf8')).replace(/https:\/\/raw\.githubusercontent\.com\/offline\/[^/]+\/local\/public/g, '');
const allPages = JSON.parse(rawCanvas);
const pages = allPages.filter(page => !page.isSharedElements);
const envDir = await mkdtemp(path.join(tmpdir(), 'wws-native-render-'));
globalThis.fetch = async () => { throw new Error('Network access is disabled in the offline renderer.'); };
const vite = await createServer({ root: wwsRoot, configFile: path.join(wwsRoot, 'vite.config.ts'), envDir, server: { middlewareMode: true, hmr: false }, logLevel: 'error' });
try {
  const { renderPageToHtml } = await vite.ssrLoadModule('/src/lib/exportSite/renderPage.tsx');
  const { DEFAULT_STYLING } = await vite.ssrLoadModule('/src/data/styling.ts');
  const { DEFAULT_TYPOGRAPHY } = await vite.ssrLoadModule('/src/data/typography.ts');
  const { DEFAULT_WEBSITE_COLOURS } = await vite.ssrLoadModule('/src/data/websiteColours.ts');
  const { DEFAULT_PAGE_STYLING } = await vite.ssrLoadModule('/src/data/pageStyling.ts');
  const site = { websiteId: 'offline-manifest-render', siteName: 'manifest', pages: allPages, styling: DEFAULT_STYLING, typography: DEFAULT_TYPOGRAPHY, websiteColours: DEFAULT_WEBSITE_COLOURS, pageStyling: DEFAULT_PAGE_STYLING, exportSettings: { lazyLoadBelowFold: false, imageQualityPreset: 'balanced' }, searchIndexingAllowed: false };
  const pageUrlMap = Object.fromEntries(allPages.map(page => [page.id, page.slug === '/' ? '/' : `${page.slug}/`]));
  if (!args.islands) await writeFile(path.join(out, 'offline-preview.js'), '// Static preview; actions are disabled.\n');
  for (const page of pages) {
    let html = await renderPageToHtml({ site, page, pageUrlMap, assets: islandAssets });
    if (fontCss) html = html.replace('</head>', `<style>${fontCss}</style></head>`);
    const slug = page.slug.replace(/^\/+|\/+$/g, '');
    await mkdir(path.join(out, slug), { recursive: true });
    await writeFile(path.join(out, slug, 'index.html'), html);
  }
} finally {
  await vite.close();
  await rm(envDir, { recursive: true, force: true });
}

const server = await serve(out);
const browser = await chromium.launch({ headless: true });
try {
  const shots = path.join(out, '_screenshots');
  await mkdir(shots, { recursive: true });
  for (const page of pages) {
    // Each layout at its design width (ww-studio docs/35): desktop 1024, tablet 768, phone 390. Today's exporter only shows
    // desktop from 1280 with a fixed 1280 root; docs/35 stage 1 makes it show from 1024 with a full-width root, so desktop
    // is forced on and its root fitted to the window, which is what the editor and the fluid exporter draw at 1024.
    for (const [label, width] of [['desktop', 1024], ['tablet', 768], ['mobile', 390]]) {
      const tab = await browser.newPage({ viewport: { width, height: 900 } });
      await tab.route('**/*', request => request.request().url().startsWith(server.origin + '/') ? request.continue() : request.abort());
      await tab.goto(server.origin + (page.slug === '/' ? '/' : page.slug + '/'), { waitUntil: 'load' });
      if (label === 'desktop') await tab.addStyleTag({ content: '.wws-bp{display:none!important}.wws-bp-desktop{display:block!important}#wws-page-root--desktop{width:100%!important}' });
      await tab.evaluate(async () => { for (const image of document.images) image.loading = 'eager'; await Promise.race([Promise.all([...document.images].map(i => i.decode().catch(() => {}))), new Promise(r => setTimeout(r, 10000))]); await document.fonts.ready; });
      await tab.locator(`#wws-page-root--${label}`).screenshot({ path: path.join(shots, `${fileSlug(page.slug)}-${label}.png`) });
      await tab.close();
    }
  }
  console.log(`Rendered ${pages.length} pages with the WWS renderer. Screenshots: ${shots}`);
} finally {
  await browser.close();
  await server.close();
}
