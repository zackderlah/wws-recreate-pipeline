// Run inside the signed-in WWS editor tab (127.0.0.1:5200) via the browser's javascript tool.
// Replace the three placeholders (or prepend `const CFG = {...}`) before running:
//   CFG = { id: 'w-<local id>', name: '<snapshot name>', menu: { desktop: bool, tablet: bool, mobile: bool } }
//   verticalMenus: [first item label of each vertical-list menu, e.g. 'Repairs'] (printed by site-run.sh build)
//   menu.<bp> = true when the ORIGINAL shows a hamburger at that breakpoint (dump menu.mobile at 1440 / 768 / 390)
// Applies the post-import draft settings (transparent page background, desktop scale-up x1.25,
// optional always-hamburger menu), waits for the save, then POSTs the draft snapshot to the
// local receiver (runner/tools/receiver.mjs on 127.0.0.1:5299) -> runner/state/wws-drafts/<name>.json
(async () => {
  const { id, name, menu, verticalMenus = [] } = CFG;
  const st = await import('/src/store/pageStylingStore.ts');
  const { syncWebsiteSettingsPatch } = await import('/src/lib/syncWebsiteSettings.ts');
  const store = await import('/src/store/websiteStore.ts');
  const sync = await import('/src/lib/syncWebsitePages.ts');
  const { supabase } = await import('/src/lib/supabaseClient.ts');
  const real = store.findWebsite(id).realWebsiteId;

  const next = { ...st.getStoredPageStyling(id), desktopScaleCap: 1.25, background: 'transparent' };
  st.setStoredPageStyling(id, next);
  const r1 = await syncWebsiteSettingsPatch(id, { pageStyling: next });

  const remote = await supabase.from('website_pages').select('page_data').eq('website_id', real).maybeSingle();
  const pages = remote.data.page_data;
  const { resolveObject, resolveSectionHeight } = await import('/src/utils/responsive.ts');
  const { FONT_CATALOG } = await import('/src/data/fonts.ts'); const fkey = f => (f ?? '').split(',')[0].replace(/["']/g, '').replace(/\s+Variable$/i, '').trim().toLowerCase();
  (0, eval)(await (await fetch(`http://127.0.0.1:5302/transform.js?${Date.now()}`)).text());
  const { menus, overlays, native, formButton } = window.__wwsTransform(pages, CFG, { resolveObject, resolveSectionHeight, fontStack: f => FONT_CATALOG.find(x => fkey(x.label) === fkey(f))?.stack ?? f, rawBase: CFG.repoUrl.replace('https://github.com/', 'https://raw.githubusercontent.com/') + '/main/public' });
  if (formButton) { const ss = await import('/src/store/stylingStore.ts'); const styling = ss.getStoredStyling(id); const nextStyling = { ...styling, buttons: { ...styling.buttons, primary: { ...styling.buttons.primary, ...formButton } } }; ss.setStoredStyling(id, nextStyling); await syncWebsiteSettingsPatch(id, { styling: nextStyling }); }
  store.setStoredWebsitePages(id, pages); await sync.syncWebsitePagesToSupabase(id, pages);
  const site = await supabase.from('websites').select('id, name, settings').eq('id', real).maybeSingle();
  const post = await fetch(`http://127.0.0.1:5299/?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    body: JSON.stringify({ website: { id: site.data.id, name: site.data.name, settings: site.data.settings ?? {} }, pages }),
  });
  return { settings: JSON.stringify(r1), menus, overlays, native, pageStyling: site.data.settings?.pageStyling, receiver: await post.text() };
})()
