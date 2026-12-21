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
  let menus = 0;
  // the importer nests every menu item under the first one (Home > ...); the originals are flat bars
  for (const p of pages) for (const s of p.sections) for (const o of s.objects) if (o.type === 'menu-widget') for (const i of o.menuItems ?? []) i.parentId = null;
  // menus that are vertical lists in the original (first item label listed in CFG.verticalMenus)
  for (const p of pages) for (const s of p.sections) for (const o of s.objects) if (o.type === 'menu-widget' && verticalMenus.includes(o.menuItems?.[0]?.label)) o.menuType = 'vertical';
  store.setStoredWebsitePages(id, pages); await sync.syncWebsitePagesToSupabase(id, pages);
  if (menu && (menu.desktop || menu.tablet || menu.mobile)) {
    for (const p of pages) for (const s of p.sections) for (const o of s.objects) if (o.type === 'menu-widget') {
      if (menu.desktop) o.menuType = 'mobile';
      for (const bp of ['tablet', 'mobile']) if (menu[bp]) { o.breakpointOverrides = { ...(o.breakpointOverrides ?? {}), [bp]: { ...(o.breakpointOverrides?.[bp] ?? {}), menuType: 'mobile' } }; }
      menus++;
    }
    // hamburger look: WWS draws its own icon (small, grey, top-aligned); match the original's dark 3-bar icon and centre it in the bar
    // (CFG.hamburger = { size, color, style }; default 48 / '#444444' / 'menu')
    const hb = CFG.hamburger ?? { size: 48, color: '#444444', style: 'menu' };
    for (const p of pages) for (const s of p.sections) for (const o of s.objects) if (o.type === 'menu-widget' && !verticalMenus.includes(o.menuItems?.[0]?.label)) {
      o.menuHamburgerSize = hb.size; o.menuHamburgerClosedColor = hb.color; o.menuHamburgerIconStyle = hb.style;
      const fit = (t, H) => { t.height = hb.size; t.y = Math.round((H - hb.size) / 2) - 6; };
      if (menu.desktop) fit(o, o.height ?? 100);
      for (const bp of ['tablet', 'mobile']) if (menu[bp] && o.breakpointOverrides?.[bp]) fit(o.breakpointOverrides[bp], o.breakpointOverrides[bp].height ?? o.height ?? 80);
    }
    store.setStoredWebsitePages(id, pages);
    await sync.syncWebsitePagesToSupabase(id, pages);
  }
  // Hover states (CFG.hovers = [{ text, rect:[x,y,w,h] (1440 page px), href, after:{ text, bg, color } }], from the dump's `hovers`).
  // WebWave buttons swap fill/text on hover; WWS can only recolour a Button. So: a transparent Button laid over the element (its own shape,
  // or the tile's) whose text is the hover text, invisible until hover (hover fill + colour), carries the effect.
  const hovers = CFG.hovers ?? []; let overlays = 0;
  { // (always runs: the link overlays below don't need any hover data)
    const tpl = pages.flatMap(p => p.sections.flatMap(s => s.objects)).find(o => o.type === 'button') ?? { type: 'button', background: '#ffffff', borderRadius: 0, color: '#000000', fontFamily: 'Arial, Helvetica, sans-serif', fontSize: 16, fontWeight: 400, groupId: null, height: 46, hidden: false, hoverBackgroundColor: '#ffffff', hoverColor: '#000000', letterSpacing: '0px', lineHeight: 1.2, link: '/', locked: false, paddingBottom: 0, paddingEnabled: true, paddingLeft: 0, paddingRight: 0, paddingTop: 0, rotation: 0, text: 'Button', textAlign: 'center', textTransform: 'none', width: 156, x: 0, y: 0, zIndex: 1 };
    const norm = t => (t ?? '').replace(/\s+/g, ' ').trim();
    const rgb = c => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return c; const [r, g, b, a] = m[1].split(',').map(Number); const h = v => Math.round(v).toString(16).padStart(2, '0'); return '#' + h(r) + h(g) + h(b) + (a !== undefined && a < 1 ? h(a * 255) : ''); };
    for (const p of pages) for (const s of p.sections) {
      for (const h of hovers) {
        if (h.sameText) for (const b of s.objects.filter(o => o.type === 'button' && norm(o.text) === norm(h.text) && !o.__hov)) { b.hoverBackgroundColor = rgb(h.after.bg); b.hoverColor = rgb(h.after.color); }
        for (const t of s.objects.filter(o => (o.type === 'text' || (o.type === 'button' && !h.sameText)) && norm(o.text) === norm(h.text) && !o.__hov)) {
          // the element's own box: a shape in this section that contains the label and is about 0.8 of the 1440 width (scale-up design)
          const shape = t.type === 'button' ? t : s.objects.filter(o => o.type === 'shape' && o.width > 0 && o.x <= t.x + 2 && o.x + o.width >= t.x + t.width - 2 && o.y <= t.y + 2 && o.y + o.height >= t.y + t.height - 2 && Math.abs(o.width / h.rect[2] - 0.8) < 0.06 && Math.abs(o.height / h.rect[3] - 0.8) < 0.06)
            .sort((a, b) => a.width * a.height - b.width * b.height)[0];
          if (!shape || !tpl || s.objects.some(o => o.id === shape.id + '-hover')) continue;
          const maxZ = Math.max(...s.objects.map(o => o.zIndex ?? 0));
          const btn = JSON.parse(JSON.stringify(tpl)); const geo = ['x', 'y', 'width', 'height', 'widthUnit', 'heightUnit', 'xUnit', 'xAnchorEnabled', 'xAnchorSide'];
          for (const k of geo) if (shape[k] !== undefined) btn[k] = shape[k];
          btn.id = shape.id + '-hover'; btn.groupId = null; btn.zIndex = maxZ + 1; btn.text = h.after.text; btn.link = (t.type === 'button' ? t.link : null) ?? h.href ?? tpl.link; // the overlay links where the element it covers links (several buttons can share a label) btn.__hov = true;
          btn.background = 'rgba(0,0,0,0)'; btn.color = 'rgba(0,0,0,0)'; btn.hoverBackgroundColor = rgb(h.after.bg); btn.hoverColor = rgb(h.after.color); btn.hoverEffect = 'none'; btn.borderRadius = 0;
          btn.fontFamily = t.fontFamilyOverride ?? t.fontFamily ?? btn.fontFamily; btn.fontSize = t.fontSizeOverride ?? t.fontSize ?? btn.fontSize; btn.fontWeight = t.fontWeightOverride ?? t.fontWeight ?? btn.fontWeight; btn.lineHeight = t.lineHeightOverride ?? t.lineHeight ?? btn.lineHeight;
          btn.breakpointOverrides = {};
          for (const bp of ['tablet', 'mobile']) { const so = shape.breakpointOverrides?.[bp], to = t.breakpointOverrides?.[bp]; if (!so) continue; btn.breakpointOverrides[bp] = Object.fromEntries(geo.filter(k => so[k] !== undefined).map(k => [k, so[k]])); { const fs = to?.fontSizeOverride ?? to?.fontSize, lh = to?.lineHeightOverride ?? to?.lineHeight; if (fs) btn.breakpointOverrides[bp].fontSize = fs; if (lh) btn.breakpointOverrides[bp].lineHeight = lh; } }
          t.__hov = true; s.objects.push(btn); overlays++;
        }
      }
    }
    // Bordered buttons rebuilt as frame box + linked text: only the glyphs are links, so lay a transparent link Button over each frame
    // (the whole button, text included, is then detected and clickable as one button).
    const rgba0 = 'rgba(0,0,0,0)';
    for (const p of pages) for (const s of p.sections) for (const t of s.objects.filter(o => o.type === 'text' && o.runs?.length === 1 && o.runs[0].link && !o.__hov)) {
      const frame = s.objects.filter(o => o.type === 'shape' && o.width >= t.width * 0.9 && o.x <= t.x + 2 && o.x + o.width >= t.x + t.width - 2 && o.y <= t.y + 2 && o.y + o.height >= t.y + t.height - 2 && o.height <= Math.max(t.height * 3.4, 90) && o.width <= t.width * 1.6 + 40)
        .sort((a, b) => a.width * a.height - b.width * b.height)[0];
      if (!frame || !tpl || s.objects.some(o => o.id === frame.id + '-hover')) continue;
      const maxZ = Math.max(...s.objects.map(o => o.zIndex ?? 0)); const btn = JSON.parse(JSON.stringify(tpl)); const geo = ['x', 'y', 'width', 'height', 'widthUnit', 'heightUnit', 'xUnit', 'xAnchorEnabled', 'xAnchorSide'];
      for (const k of geo) if (frame[k] !== undefined) btn[k] = frame[k];
      btn.id = frame.id + '-hover'; btn.groupId = null; btn.zIndex = maxZ + 1; btn.text = ''; btn.link = t.runs[0].link; btn.background = rgba0; btn.color = rgba0; btn.hoverBackgroundColor = rgba0; btn.hoverColor = rgba0; btn.hoverEffect = 'none'; btn.borderRadius = 0;
      btn.fontFamily = t.fontFamilyOverride ?? t.fontFamily ?? btn.fontFamily; btn.fontSize = t.fontSizeOverride ?? t.fontSize ?? btn.fontSize; btn.breakpointOverrides = {};
      for (const bp of ['tablet', 'mobile']) { const so = frame.breakpointOverrides?.[bp]; if (so) btn.breakpointOverrides[bp] = Object.fromEntries(geo.filter(k => so[k] !== undefined).map(k => [k, so[k]])); }
      s.objects.push(btn); overlays++;
    }
    // WWS's Button label is hard-coded cursor:default, so the pointer cursor is lost exactly over a button's text. A label-less transparent
    // link Button on top gives the whole button (text included) the pointer. Only for buttons without a hover change (a top layer would block it).
    for (const p of pages) for (const s of p.sections) for (const b of s.objects.filter(o => o.type === 'button' && o.link && !o.id.endsWith('-hover') && !o.id.endsWith('-link') && (!o.hoverBackgroundColor || o.hoverBackgroundColor === o.background) && (!o.hoverColor || o.hoverColor === o.color))) {
      if (s.objects.some(o => o.id === b.id + '-link' || o.id === b.id + '-hover')) continue;
      const maxZ = Math.max(...s.objects.map(o => o.zIndex ?? 0)); const btn = JSON.parse(JSON.stringify(b));
      btn.id = b.id + '-link'; btn.groupId = null; btn.zIndex = maxZ + 1; btn.text = ''; btn.runs = undefined; btn.background = rgba0; btn.color = rgba0; btn.hoverBackgroundColor = rgba0; btn.hoverColor = rgba0; btn.hoverEffect = 'none'; btn.borderRadius = 0;
      s.objects.push(btn); overlays++;
    }
    for (const p of pages) for (const s of p.sections) for (const o of s.objects) delete o.__hov;
    if (overlays) { store.setStoredWebsitePages(id, pages); await sync.syncWebsitePagesToSupabase(id, pages); }
  }
  // objects that overhang their section by a pixel or two (rounding of the 0.8 scale-up design): the WWS editor paints any out-of-bounds
  // object above the section's content, hiding it (it looks right in Preview and when published), so clamp them into the section
  // ...per breakpoint: tablet/mobile keep their own y/height/x/width in breakpointOverrides, and the editor also flags an x overhang
  // (left < 0 or right past the content column: 1024 / 640 / 390, as in WWS's CONTENT_WIDTHS)
  // geometry as WWS resolves it (mobile inherits the tablet overrides, then the desktop values), so the clamp sees what the editor draws
  const { resolveObject, resolveSectionHeight } = await import('/src/utils/responsive.ts');
  const COL = { desktop: 1024, tablet: 640, mobile: 390 };
  for (const p of pages) for (const s of p.sections) for (const o of s.objects) for (const bp of ['desktop', 'tablet', 'mobile']) {
    const r = resolveObject(o, bp); const sh = resolveSectionHeight(s, bp); const big = o.type === 'shape' || o.type === 'image';
    const set = (k, v) => { if (bp === 'desktop') o[k] = v; else ((o.breakpointOverrides ??= {})[bp] ??= {})[k] = v; };
    let { y, height: h, x, width: w } = r;
    if (y !== undefined && h !== undefined && (r.heightUnit ?? 'px') === 'px') {
      if (y < 0 && (y >= -3 || big)) { h += y; y = 0; }
      const over = y + h - sh; if (over > 0 && (over <= 3 || big) && sh - y > 4) h = Math.floor(sh - y);
      if (y !== r.y) set('y', y); if (h !== r.height) set('height', h);
    }
    if (x !== undefined && w !== undefined && (r.xUnit ?? 'px') === 'px' && (r.widthUnit ?? 'px') === 'px' && !r.xAnchorEnabled) {
      if (x < 0 && (x >= -6 || big)) { w += x; x = 0; }
      const over = x + w - COL[bp]; if (over > 0 && (over <= 6 || big) && COL[bp] - x > 4) w = Math.floor(COL[bp] - x);
      if (x !== r.x) set('x', x); if (w !== r.width) set('width', w);
    }
  }
  store.setStoredWebsitePages(id, pages); await sync.syncWebsitePagesToSupabase(id, pages);
  const site = await supabase.from('websites').select('id, name, settings').eq('id', real).maybeSingle();
  const post = await fetch(`http://127.0.0.1:5299/?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    body: JSON.stringify({ website: { id: site.data.id, name: site.data.name, settings: site.data.settings ?? {} }, pages }),
  });
  return { settings: JSON.stringify(r1), menus, overlays, pageStyling: site.data.settings?.pageStyling, receiver: await post.text() };
})()
