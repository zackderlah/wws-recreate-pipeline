// Run from the WWS Websites LIST page after wws-import-site.js. Set `window.SLUG = '<slug>'` first.
// WWS gives its "rebuild from the rendered source" step one 90 s budget for the whole site, so on larger sites the later pages
// keep the plain import layout. This calls the same WWS functions for just those pages, each with its own budget, then runs
// wws-post-import.js again. WWS's code is not changed. Returns { rebuilt, failed, post }.
(async () => {
  const T = 'http://127.0.0.1:5302'; const slug = window.SLUG;
  const cfg = await (await fetch(`${T}/cfg/${slug}.json?${Date.now()}`)).json();
  const store = await import('/src/store/websiteStore.ts');
  const sync = await import('/src/lib/syncWebsitePages.ts');
  const { supabase } = await import('/src/lib/supabaseClient.ts');
  const gh = await import('/src/utils/githubSiteImport.ts');
  const { parseGithubRepoUrl } = await import('/src/utils/githubRepoUrl.ts');
  const layout = await import('/src/lib/layoutOptimizer/planGithubLayout.ts');
  const { rebuildPage } = await import('/src/utils/measuredRebuild.ts');

  const norm = u => (u || '').replace(/\.git$/, '').replace(/\/$/, '').toLowerCase();
  const site = store.getStoredWebsites().filter(w => norm(w.githubImport?.repoUrl) === norm(cfg.repoUrl)).sort((a, b) => b.id.localeCompare(a.id))[0];
  if (!site) return { needsWizard: cfg.repoUrl };
  const pages = (await supabase.from('website_pages').select('page_data').eq('website_id', site.realWebsiteId).maybeSingle()).data.page_data;
  const snapshot = await gh.fetchGithubRepoSnapshot(parseGithubRepoUrl(cfg.repoUrl), 'main', undefined, site.realWebsiteId);
  const translated = gh.translateGithubSnapshot(snapshot);
  const source = layout.githubLayoutSource(snapshot);

  const isRebuilt = s => s.objects.some(o => o.id.includes('-m-'));
  const own = p => p.sections.filter(s => !s.globalId);
  const missed = pages.filter(p => !p.isSharedElements && translated.pages.some(t => t.slug === p.slug) && !own(p).some(isRebuilt));
  const rebuilt = [], failed = [];
  for (const page of missed) {
    const from = translated.pages.find(t => t.slug === page.slug);
    let error = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const result = rebuildPage(from, await layout.snapshotGithubPage(from, source, AbortSignal.timeout(90000)), layout.rebuildOptions);
        page.sections = result.page.sections; rebuilt.push(page.name); error = ''; break;
      } catch (e) { error = String(e?.message || e); }
    }
    if (error) failed.push({ page: page.name, error });
    window.__rebuild = { done: rebuilt.length, failed: failed.length, of: missed.length };
  }
  // every page takes the rebuilt shared header and footer, as WWS's own import does
  for (const id of ['shared-elements-header', 'shared-elements-footer']) {
    const donor = [...pages].sort((a, b) => Number(!!b.isHome) - Number(!!a.isHome)).map(p => p.sections.find(s => s.globalId === id)).find(s => s && isRebuilt(s));
    if (donor) for (const p of pages) p.sections = p.sections.map(s => (s.globalId === id ? { ...donor, id: s.id, label: s.label } : s));
  }
  store.setStoredWebsitePages(site.id, pages); await sync.syncWebsitePagesToSupabase(site.id, pages);
  window.CFG = { ...cfg, id: site.id };
  const post = await (0, eval)(await (await fetch(`${T}/wws-post-import.js?${Date.now()}`)).text());
  return { rebuilt, failed, post };
})()
