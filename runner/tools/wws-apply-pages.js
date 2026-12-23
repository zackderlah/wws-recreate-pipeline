// Put pages built by wws-offline-build.mjs into the signed-in site. Run from the WWS Websites LIST page (never with the site's editor open:
// its autosave would overwrite this). Set `window.SLUG = '<slug>'` first. The site must have been imported once (Migrate Website -> Import
// from GitHub). Replaces that draft's pages, as Refresh from GitHub does, edits made in the editor included: compare first when somebody has
// worked on it. It never publishes. Form recipients already typed in are kept.
(async () => {
  const d = await (await fetch(`http://127.0.0.1:5302/cfg/${window.SLUG}.pages.json?${Date.now()}`)).json();
  const store = await import('/src/store/websiteStore.ts'), sync = await import('/src/lib/syncWebsitePages.ts'), st = await import('/src/store/pageStylingStore.ts'), ss = await import('/src/store/stylingStore.ts');
  const { syncWebsiteSettingsPatch } = await import('/src/lib/syncWebsiteSettings.ts'); const { supabase } = await import('/src/lib/supabaseClient.ts');
  const norm = u => (u || '').replace(/\.git$/, '').replace(/\/$/, '').toLowerCase();
  const site = store.getStoredWebsites().filter(w => norm(w.githubImport?.repoUrl) === norm(d.repoUrl)).sort((a, b) => b.id.localeCompare(a.id))[0]; if (!site) return { needsWizard: d.repoUrl };
  const read = async () => (await supabase.from('website_pages').select('page_data').eq('website_id', site.realWebsiteId).maybeSingle()).data?.page_data ?? [];
  const forms = ps => ps.flatMap(p => { const n = {}; return p.sections.flatMap(s => s.objects.filter(o => o.type === 'form').map(o => { const k = p.slug + '|' + (o.formFields ?? []).map(f => f.type).join(); n[k] = (n[k] ?? 0) + 1; return [k + '|' + n[k], o]; })); });   // numbered: two alike on a page keep their own ids const old = new Map(forms(await read()));
  for (const [k, o] of forms(d.pages)) { const was = old.get(k); if (was) { o.formId = was.formId ?? o.formId; if (was.formRecipientEmail) o.formRecipientEmail = was.formRecipientEmail; } }
  const ps = { ...st.getStoredPageStyling(site.id), ...d.settings.pageStyling }; st.setStoredPageStyling(site.id, ps); const patch = { pageStyling: ps }; if (d.settings.styling) { const s = ss.getStoredStyling(site.id); patch.styling = { ...s, buttons: { ...s.buttons, primary: d.settings.styling.buttons.primary } }; ss.setStoredStyling(site.id, patch.styling); }
  const settings = await syncWebsiteSettingsPatch(site.id, patch); store.setStoredWebsitePages(site.id, d.pages); await sync.syncWebsitePagesToSupabase(site.id, d.pages);
  const ids = x => x.map(p => p.sections.map(s => s.objects.map(o => o.id).join()).join('|')).join('#'); let saved = false; for (let i = 0; i < 25 && !saved; i++) { saved = ids(await read()) === ids(d.pages); if (!saved) await new Promise(r => setTimeout(r, 1000)); }
  return { id: site.id, saved, settings, pages: d.pages.length };
})()
