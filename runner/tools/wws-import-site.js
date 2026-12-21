// Import phase, step 1 of 2. Run from the WWS Websites LIST page (127.0.0.1:5200/websites), never with the site's editor open
// (editor autosave would overwrite the result). Set `window.SLUG = '<slug>'` first. Reads cfg/<slug>.json (make-cfg.mjs), finds the
// draft imported from that repo, re-imports it from GitHub (public repo, no token), applies wws-post-import.js and posts the
// draft snapshot to the receiver. A site never imported yet returns { needsWizard } (first import goes through the wizard form).
// Step 2: open the returned editor URL and run editor-check.js (it posts its result as <slug>-editor).
(async () => {
  const T = 'http://127.0.0.1:5302'; const slug = window.SLUG;
  const cfg = await (await fetch(`${T}/cfg/${slug}.json?${Date.now()}`)).json();
  const store = await import('/src/store/websiteStore.ts');
  const norm = u => (u || '').replace(/\.git$/, '').replace(/\/$/, '').toLowerCase();
  const site = store.getStoredWebsites().filter(w => norm(w.githubImport?.repoUrl) === norm(cfg.repoUrl)).sort((a, b) => b.id.localeCompare(a.id))[0];
  if (!site) return { needsWizard: cfg.repoUrl };
  const { persistGithubRefresh } = await import('/src/utils/githubSiteRefresh.ts');
  await persistGithubRefresh(site.id, { repoUrl: cfg.repoUrl, branch: 'main' });
  // the refresh does not await its database write: wait until the saved pages are the refreshed ones, or post-import would read
  // (and write back) the previous pages. jsonb reorders keys, so compare the object ids, not the JSON.
  const { supabase } = await import('/src/lib/supabaseClient.ts'); const sig = ps => (ps || []).map(p => p.sections.map(s => s.objects.map(o => o.id).join()).join('|')).join('#'); const local = sig(store.getStoredWebsitePages(site.id));
  let synced = false;
  for (let i = 0; i < 60 && !synced; i++) { await new Promise(r => setTimeout(r, 1000)); const remote = (await supabase.from('website_pages').select('page_data').eq('website_id', site.realWebsiteId).maybeSingle()).data?.page_data; synced = sig(remote) === local; }
  if (!synced) return { id: site.id, error: 'refreshed pages did not reach the database within 60 s; post-import not run' };
  window.CFG = { ...cfg, id: site.id };
  const post = await (0, eval)(await (await fetch(`${T}/wws-post-import.js?${Date.now()}`)).text());
  return { id: site.id, editor: `/website/${site.id}/pages`, post };
})()
