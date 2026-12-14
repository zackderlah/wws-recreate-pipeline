// Offline run of the REAL WWS importer + static renderer (read-only use of a ww-studio checkout).
// Adapted from scripts/check-github-import.mjs (codex/github-import-fidelity), which the pipeline's checkout lacks.
// Guarantees: fetch is disabled, vite cache + env live in a temp dir (nothing written under the ww-studio tree), no database, no network.
import { lstat, readFile, writeFile, mkdir, cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

export async function wwsOfflineImport({ wwsDir, websiteDir, out, desktopStart = null, renderWidths = null }) {
  const ROOT = path.resolve(wwsDir, 'project'), root = path.resolve(websiteDir), outDir = path.resolve(out);
  process.env.NODE_ENV = 'production';
  const realFetch = globalThis.fetch; globalThis.fetch = async () => { throw new Error('Network access is disabled in the offline import check.'); };
  const tmp = await mkdtemp(path.join(tmpdir(), 'wws-offline-'));
  const { createServer } = await import(pathToFileURL(createRequire(path.join(ROOT, 'package.json')).resolve('vite')).href);
  const vite = await createServer({ root: ROOT, configFile: path.join(ROOT, 'vite.config.ts'), envDir: tmp, cacheDir: path.join(tmp, 'vite-cache'), server: { middlewareMode: true, hmr: false }, logLevel: 'error' });
  try {
    const m = await vite.ssrLoadModule('/src/utils/githubSiteImport.ts');
    const assetPaths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean).sort();
    const selected = m.pickSourcePaths(assetPaths.filter(m.shouldKeepPath));
    const stats = await Promise.all(selected.map(f => lstat(path.join(root, f))));
    const eligible = selected.filter((f, i) => stats[i].isFile() && stats[i].size <= (m.MAX_FILE_BYTES ?? 1e6)).slice(0, m.MAX_TEXT_FILES ?? 400);
    const files = await Promise.all(eligible.map(async f => ({ path: f, content: await readFile(path.join(root, f), 'utf8') })));
    const result = m.translateGithubSnapshot({ owner: 'offline', repo: path.basename(root), branch: 'local', name: path.basename(root), files, assetPaths, omittedSourceFiles: selected.length - files.length });
    const importerCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    await mkdir(outDir, { recursive: true });
    await cp(path.join(root, 'public'), outDir, { recursive: true }).catch(e => { if (e.code !== 'ENOENT') throw e; });
    await writeFile(path.join(outDir, 'canvas.json'), JSON.stringify(result.pages, null, 2));
    await writeFile(path.join(outDir, 'report.json'), JSON.stringify({ importerCommit, schemaVersion: 1, databaseAccess: false, network: false, desktopStartUsedForRender: desktopStart, report: result.report, warnings: result.warnings }, null, 2));
    // static published-page render using the real exporter, with the site's breakpoints set the way the editor's Page settings would
    const { renderPageToHtml } = await vite.ssrLoadModule('/src/lib/exportSite/renderPage.tsx');
    const ld = n => vite.ssrLoadModule(n);
    const { DEFAULT_STYLING } = await ld('/src/data/styling.ts'), { DEFAULT_TYPOGRAPHY } = await ld('/src/data/typography.ts'), { DEFAULT_WEBSITE_COLOURS } = await ld('/src/data/websiteColours.ts'), { DEFAULT_PAGE_STYLING } = await ld('/src/data/pageStyling.ts');
    const localAsset = v => typeof v === 'string' && v.startsWith('https://raw.githubusercontent.com/offline/') ? v.split('/local/')[1]?.replace(/^public/, '') ?? v : v;
    const localise = v => Array.isArray(v) ? v.map(localise) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, c]) => [k, localise(c)])) : localAsset(v);
    const pages = localise(result.pages);
    const pageStyling = desktopStart ? { ...DEFAULT_PAGE_STYLING, breakpoints: { phoneMin: 320, tabletStart: 768, desktopStart } } : DEFAULT_PAGE_STYLING;
    const site = { websiteId: 'offline-import-check', siteName: path.basename(root), pages, styling: DEFAULT_STYLING, typography: DEFAULT_TYPOGRAPHY, websiteColours: DEFAULT_WEBSITE_COLOURS, pageStyling, exportSettings: { lazyLoadBelowFold: false, imageQualityPreset: 'balanced' }, searchIndexingAllowed: false };
    const pageUrlMap = Object.fromEntries(pages.map(p => [p.id, p.slug === '/' ? '/' : `${p.slug}/`]));
    await writeFile(path.join(outDir, 'offline-preview.js'), '// static preview\n');
    for (const page of pages.filter(p => !p.isSharedElements)) {
      const html = await renderPageToHtml({ site, page, pageUrlMap, assets: { bootstrap: '/offline-preview.js', form: '', 'nav-menu': '', gallery: '' } });
      const slug = page.slug.replace(/^\/+|\/+$/g, ''); const dest = path.join(outDir, slug); await mkdir(dest, { recursive: true }); await writeFile(path.join(dest, 'index.html'), html);
    }
    return { importerCommit, pages: result.pages, report: result.report, warnings: result.warnings, out: outDir };
  } finally { await vite.close(); await rm(tmp, { recursive: true, force: true }); globalThis.fetch = realFetch; }
}
