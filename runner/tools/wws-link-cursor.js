// Run from the Websites LIST page (never with that site's editor open: autosave would overwrite). CFG = { id: 'w-<local id>', name: '<snapshot name>' }
// WWS's Button label is hard-coded cursor:default: over a button's text the pointer cursor is lost. Fix: link overlays get no label, and every
// linked Button without a hover change gets a label-less transparent link Button on top. Idempotent.
(async () => {
  const { id, name } = CFG;
  const store = await import('/src/store/websiteStore.ts'); const sync = await import('/src/lib/syncWebsitePages.ts'); const { supabase } = await import('/src/lib/supabaseClient.ts');
  const real = store.findWebsite(id).realWebsiteId;
  const pages = (await supabase.from('website_pages').select('page_data').eq('website_id', real).maybeSingle()).data.page_data;
  const rgba0 = 'rgba(0,0,0,0)'; let emptied = 0, added = 0;
  const transparent = o => o.background === rgba0 && o.color === rgba0 && (o.hoverBackgroundColor ?? rgba0) === rgba0 && (o.hoverColor ?? rgba0) === rgba0;
  for (const p of pages) for (const s of p.sections) {
    for (const o of s.objects) if (o.type === 'button' && o.id.endsWith('-hover') && o.text && transparent(o)) { o.text = ''; emptied++; }
    s.objects = s.objects.filter(o => !(o.id.endsWith('-link') && s.objects.some(h => h.id === o.id.slice(0, -5) + '-hover')));
    for (const b of s.objects.filter(o => o.type === 'button' && o.link && !o.id.endsWith('-hover') && !o.id.endsWith('-link') && (!o.hoverBackgroundColor || o.hoverBackgroundColor === o.background) && (!o.hoverColor || o.hoverColor === o.color))) {
      if (s.objects.some(o => o.id === b.id + '-link' || o.id === b.id + '-hover')) continue;
      const maxZ = Math.max(...s.objects.map(o => o.zIndex ?? 0)); const btn = JSON.parse(JSON.stringify(b));
      btn.id = b.id + '-link'; btn.groupId = null; btn.zIndex = maxZ + 1; btn.text = ''; btn.runs = undefined; btn.background = rgba0; btn.color = rgba0; btn.hoverBackgroundColor = rgba0; btn.hoverColor = rgba0; btn.hoverEffect = 'none'; btn.borderRadius = 0;
      s.objects.push(btn); added++;
    }
  }
  store.setStoredWebsitePages(id, pages); await sync.syncWebsitePagesToSupabase(id, pages);
  const site = await supabase.from('websites').select('id, name, settings').eq('id', real).maybeSingle();
  const post = await fetch(`http://127.0.0.1:5299/?name=${encodeURIComponent(name)}`, { method: 'POST', body: JSON.stringify({ website: { id: site.data.id, name: site.data.name, settings: site.data.settings ?? {} }, pages }) });
  return { emptied, added, receiver: await post.text() };
})()
