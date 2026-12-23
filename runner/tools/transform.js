// Everything done to the imported pages before they are saved, as one pure function: used by wws-post-import.js in the signed-in tab and by
// wws-offline-build.mjs. window.__wwsTransform(pages, cfg, H) changes pages in place and returns { menus, overlays, native, formButton }.
// H: WWS's own helpers { resolveObject, resolveSectionHeight, fontStack(family) } and rawBase (where the repo's files are served from).
window.__wwsTransform = (pages, CFG, H) => {
  const { menu, verticalMenus = [] } = CFG; const { resolveObject, resolveSectionHeight } = H;
  // ---- widgets captured by site-dump.mjs become WWS's own elements ----
  const NAT = CFG.native; let nativeCount = 0, formButton = null; const DEVS = ['desktop', 'tablet', 'mobile'];
  const K = { desktop: { bp: 'd', x: 0.8, y: 0.8 }, tablet: { bp: 't', x: 1 / 1.2, y: 1 }, mobile: { bp: 'm', x: 1, y: 1 } }; // captured px -> stored px
  const hex = c => { const m = String(c ?? '').match(/rgba?\(([^)]+)\)/); if (!m) return c || undefined; const [r, g, b, a = 1] = m[1].split(',').map(Number); return a < 0.02 ? 'transparent' : a < 1 ? `rgba(${r}, ${g}, ${b}, ${a})` : '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join(''); };
  const src = u => (u?.startsWith('/assets/') ? H.rawBase + u : u);
  // an object's box in stored px on a device, whatever units the importer chose
  const boxOf = (o, d) => { const r = resolveObject(o, d); const vw = v => (v / 100) * 1280; let w = r.widthUnit === 'vw' ? vw(r.width) : r.width, x = r.xUnit === 'vw' ? vw(r.x) - 128 : r.xAnchorEnabled ? (r.xAnchorSide === 'right' ? 1152 - r.x - w : r.x - 128) : r.x;
    return { x: Math.round(x), y: Math.round(r.y), width: Math.round(w), height: Math.round(r.heightUnit === 'vw' ? vw(r.height) : r.height), hidden: !!r.hidden }; };
  const fixed = { rotation: 0, locked: false, groupId: null, xUnit: 'px', widthUnit: 'px', heightUnit: 'px', xAnchorEnabled: false };
  const make = (id, type, zIndex, per, more = {}) => { const { desktop, tablet, mobile } = per; return { ...fixed, id, type, zIndex, ...more, ...desktop, breakpointOverrides: { tablet: { ...tablet, xUnit: 'px', widthUnit: 'px', heightUnit: 'px', xAnchorEnabled: false }, mobile: { ...mobile, xUnit: 'px', widthUnit: 'px', heightUnit: 'px', xAnchorEnabled: false } } }; };
  const runsOf = (blocks, base) => { const out = []; blocks.forEach((b, i) => { if (i) out.push({ text: '\n' }); for (const r of b.runs) { if (r.br) { out.push({ text: '\n' }); continue; } const t = { text: r.t }; const w = r.b ? 700 : +b.st.fw || 400; if (w !== base.fw) t.fontWeight = w; if (r.i) t.fontStyle = 'italic'; if (r.u) t.textDecoration = 'underline';
      if (r.c && (r.href || hex(r.c) !== base.c)) t.color = hex(r.c); if (r.href) { t.link = r.href; t.textDecoration ??= 'none'; } out.push(t); } });
    const m = []; for (const r of out) { if (r.text === '\n' && m.length) m.at(-1).text += '\n'; else m.push(r); } return m; };
  // the parts of one panel or slide -> WWS objects; at(d, part) gives the stored place of the panel's top-left corner
  const partObjects = (id, z, per, i, origin, tag) => { const get = (d, pid) => per[K[d].bp]?.parts[i]?.objects.find(x => x.id === pid); const ids = [...new Set(DEVS.flatMap(d => (per[K[d].bp]?.parts[i]?.objects ?? []).map(x => x.id)))];
    return ids.flatMap((pid, n) => { const ref = get('desktop', pid) ?? get('tablet', pid) ?? get('mobile', pid); const geo = {}, look = {};
      for (const d of DEVS) { const q = get(d, pid); const k = K[d], o0 = origin(d); if (!q) { geo[d] = { ...(geo.desktop ?? { x: 0, y: 0, width: 10, height: 10 }), hidden: true }; continue; }
        const [pt = 0, pr = 0, pb = 0, pl = 0] = q.type === 'text' ? q.pad ?? [] : []; const extra = q.type === 'text' ? 6 : 0;
        geo[d] = { x: Math.round(o0.x + (q.r[0] + pl) * k.x), y: Math.round(o0.y + (q.r[1] + pt) * k.y), width: Math.ceil((q.r[2] - pl - pr) * k.x) + 2, height: Math.ceil((q.r[3] - pt - pb) * k.y) + extra, hidden: false };
        const st = q.blocks?.[0]?.st; if (st) { const fs = Math.round(st.fs * k.y * 100) / 100, lh = typeof st.lh === 'number' ? Math.round((st.lh / st.fs) * 1000) / 1000 : 1.2; Object.assign(geo[d], q.type === 'button' ? { fontSize: fs, lineHeight: lh } : { fontSizeOverride: fs, lineHeightOverride: lh }); } look[d] = q; }
      const oid = `${id}-p${i}-${n}`; const st = ref.blocks?.[0]?.st; const ta = ['center', 'right', 'justify'].includes(st?.ta) ? st.ta : 'left';
      if (ref.type === 'text') { const base = { fw: +st.fw || 400, c: hex(st.c) }; const runs = runsOf(ref.blocks, base); const text = runs.map(r => r.text).join(''); if (!text.trim()) return [];
        return [make(oid, 'text', z + n + 1, geo, { ...tag, tag: /^h[1-4]$/.test(ref.blocks[0].tag) ? ref.blocks[0].tag : 'paragraph', text, ...(runs.length > 1 || runs[0]?.link || runs[0]?.color ? { runs } : {}), fontFamilyOverride: H.fontStack(st.ff), fontWeightOverride: base.fw, colorOverride: base.c, textAlign: ta, textTransform: ['uppercase', 'lowercase', 'capitalize'].includes(st.tt) ? st.tt : 'none', fontStyle: st.fst === 'italic' ? 'italic' : 'normal', textDecoration: 'none', letterSpacingOverride: st.ls && st.ls !== 'normal' ? st.ls : '0px', paddingEnabled: false })]; }
      if (ref.type === 'button') return [make(oid, 'button', z + n + 1, geo, { ...tag, text: ref.blocks.flatMap(b => b.runs).map(r => r.t ?? '').join('').trim(), link: ref.href, background: hex(ref.bg) ?? 'transparent', hoverBackgroundColor: hex(ref.bg) ?? 'transparent', color: hex(st.c), hoverColor: hex(st.c), fontFamily: H.fontStack(st.ff), fontWeight: +st.fw || 400, textAlign: 'center', borderRadius: parseInt(ref.radius) || 0, paddingEnabled: false })];
      if (ref.type === 'image') return [make(oid, 'image', z + (ref.back ? 0 : n + 1), geo, { ...tag, imageSrc: src(ref.src), altText: ref.alt || '', imageFit: ref.fit === 'contain' || ref.fit === 'scale-down' ? 'contain' : 'crop', borderRadius: 0, ...(ref.href ? { link: ref.href } : {}) })];
      return [make(oid, 'shape', z, geo, { ...tag, background: hex(ref.bg) ?? 'transparent', borderRadius: parseInt(ref.radius) || 0, borderEnabled: !!ref.border, ...(ref.border ? { borderWidth: Math.max(...ref.border.w), borderColor: hex(ref.border.c), borderStyle: 'solid', borderTopEnabled: !!ref.border.w[0], borderRightEnabled: !!ref.border.w[1], borderBottomEnabled: !!ref.border.w[2], borderLeftEnabled: !!ref.border.w[3] } : {}) })]; }); };
  if (NAT) for (const p of pages) for (const s of p.sections) s.objects = s.objects.flatMap(o => {
    if (o.type !== 'image') return [o]; const name = (String(o.imageSrc || '').split('?')[0].split('/').pop() || '').replace(/\.\w+$/, ''); const w = NAT.widgets[name]; if (!w) return [o];
    const box = Object.fromEntries(DEVS.map(d => [d, boxOf(o, d)])); const z = o.zIndex ?? 1, id = o.id + '-n'; nativeCount++;
    if (w.kind === 'map') return [make(id, 'map', z, box, { embedUrl: w.src })];
    if (w.kind === 'video') return [make(id, 'video', z, box, { videoSourceType: 'embed', videoEmbedUrl: w.src, borderRadius: 0 })];
    if (w.kind === 'embed') return [make(id, 'embed', z, box, { embedSrc: w.src, label: `${new URL(w.src).hostname.replace(/^www\./, '')} embed`, borderRadius: 0, paddingEnabled: false })];
    if (!['accordion', 'tabs', 'slider'].includes(w.kind)) throw new Error(`no WWS element for a "${w.kind}" widget: build one (docs/ADD-WWS-ELEMENT.md), never put it in another element`);
    const ref = w.per.d ?? w.per.t ?? w.per.m; const count = ref.parts.length; box.desktop.width = Math.min(box.desktop.width, 1024 - Math.max(0, box.desktop.x)); box.desktop.x = Math.max(0, box.desktop.x);
    if (w.kind === 'slider') { for (const d of DEVS) { const g = w.per[K[d].bp] ?? ref; const n = Math.min(6, g.perView || 1); const ih = Math.min(2000, Math.max(40, Math.round(Math.max(...g.parts.map(q => q.h)) * K[d].y)));
        Object.assign(box[d], { sliderLayout: n > 1 ? 'several' : 'one', sliderPerView: Math.max(2, n), sliderGap: Math.min(120, Math.round((g.gap || 0) * K[d].x)), sliderItemHeight: ih, sliderItemHeightMode: 'fixed', height: ih + (ref.dots ? 34 : 0) }); }
      const items = ref.parts.map((_, i) => ({ id: `item-${i + 1}` }));
      const widget = make(id, 'slider', z, box, { sliderItems: items, slider: { arrows: ref.arrows || !ref.dots, dots: !!ref.dots, dotPlace: 'below', loop: true } });
      return [widget, ...items.flatMap((it, i) => partObjects(id, z, w.per, i, () => ({ x: 0, y: 0 }), { sliderItemOf: { widgetId: id, itemId: it.id } }))]; }
    const head = Math.max(28, Math.round((ref.headH || 48) * 0.8)); const panels = ref.parts.map((q, i) => ({ id: `panel-${i + 1}`, label: q.label }));
    if (w.kind === 'accordion') for (const d of DEVS) box[d].height = Math.max(box[d].height, head * count);
    const st = ref.style; const widget = make(id, 'tabs', z, box, { tabsPanels: panels, tabsLayout: w.kind === 'accordion' ? 'accordion' : 'tabs', tabsHeaderHeight: head, tabsIcon: ref.plus ? 'plus' : 'chevron', tabsAccordionStart: ref.open >= 0 ? panels[ref.open].id : null, tabsStartTab: panels[Math.max(0, ref.open)].id, tabsAccent: hex(st.c), tabsHeaderBackground: hex(st.headBg) ?? 'transparent', color: hex(st.c), fontSize: Math.round(st.fs * 0.8 * 10) / 10, fontFamily: H.fontStack(st.ff) });
    if (w.kind === 'tabs') widget.breakpointOverrides.mobile.tabsLayout = 'accordion';
    return [widget, ...panels.flatMap((q, i) => partObjects(id, z, w.per, i, d => ({ x: box[d].x, y: box[d].y + head }), { tabsPanelOf: { widgetId: id, panelId: q.id } }))]; });
  let menus = 0;
  // the importer nests every menu item under the first one (Home > ...); the originals are flat bars
  for (const p of pages) for (const s of p.sections) for (const o of s.objects) if (o.type === 'menu-widget') for (const i of o.menuItems ?? []) i.parentId = null;
  // menus that are vertical lists in the original (first item label listed in CFG.verticalMenus)
  for (const p of pages) for (const s of p.sections) for (const o of s.objects) if (o.type === 'menu-widget' && verticalMenus.includes(o.menuItems?.[0]?.label)) o.menuType = 'vertical';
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
  }
  if (NAT) {
    const nrm = t => (t ?? '').replace(/\s+/g, ' ').trim().toLowerCase(); const put = (o, d, k, v) => { if (d === 'desktop') o[k] = v; else ((o.breakpointOverrides ??= {})[d] ??= {})[k] = v; };
    // menu: the original's drop-downs, with links to WWS pages where the page came along
    if (NAT.menu?.length) for (const p of pages) for (const s of p.sections) for (const o of s.objects) if (o.type === 'menu-widget' && (o.menuItems ?? []).filter(i => NAT.menu.some(m => nrm(m.label) === nrm(i.label))).length * 2 >= NAT.menu.length) {
      const link = h => { if (!h || h === '#') return { linkType: 'none' }; const to = h.startsWith('/') && pages.find(q => (q.slug.replace(/\/+$/, '') || '/') === (h.split('#')[0].replace(/\/+$/, '') || '/')); return to ? { linkType: 'page', pageId: to.id } : /^mailto:/.test(h) ? { linkType: 'email', email: h.slice(7) } : /^tel:/.test(h) ? { linkType: 'phone', phone: h.slice(4) } : { linkType: 'url', url: h }; };
      o.menuItems = NAT.menu.flatMap((m, i) => [{ id: `m${i}`, label: m.label, parentId: null, ...link(m.href) }, ...m.kids.map((c, j) => ({ id: `m${i}-${j}`, label: c.label, parentId: `m${i}`, ...link(c.href) }))]); }
    // forms: hints and required marks, and room for WWS's own stacked layout (it cuts off what does not fit); what is below moves down
    for (const p of pages) { const want = [...(NAT.forms[p.slug] ?? [])].sort((a, b) => a.y - b.y); if (!want.length) continue; const got = p.sections.flatMap(s => s.objects.filter(o => o.type === 'form').map(o => ({ o, s }))).sort((a, b) => p.sections.indexOf(a.s) - p.sections.indexOf(b.s) || a.o.y - b.o.y);
      got.forEach(({ o, s }, i) => { const f = want.find(w => !w.used && w.fields.length === (o.formFields ?? []).length) ?? want[i]; if (!f) return; f.used = true; (o.formFields ?? []).forEach((x, k) => { const q = f.fields[k]; if (!q) return; x.label = q.label || q.hint || x.label; if (q.hint && !/checkbox|radio|select/.test(x.type)) x.placeholder = q.hint; x.required = q.required; }); if (f.submit) o.formSubmitButtonText = f.submit;
        if (f.button && !/, 0\)$/.test(f.button.bg)) formButton ??= { backgroundColor: hex(f.button.bg), hoverBackgroundColor: hex(f.button.bg), textColor: hex(f.button.c), hoverTextColor: hex(f.button.c), borderRadius: parseInt(f.button.br) || 0 };
        const need = (o.formFields ?? []).reduce((h, x) => h + 16 + (x.type === 'textarea' ? 112 : /checkbox|radio/.test(x.type) ? 24 + 24 * Math.max(1, x.options?.length ?? 1) : 58), 0) + 46;
        for (const d of DEVS) { const r = resolveObject(o, d); if (r.hidden) continue; const grow = Math.ceil(need - r.height); if (grow <= 0) continue; const bottom = r.y + r.height; put(o, d, 'height', need);
          for (const q of s.objects) { if (q === o) continue; const b = resolveObject(q, d); if (b.y >= bottom - 2) put(q, d, 'y', b.y + grow); else if (b.y <= r.y + 2 && b.y + b.height >= bottom - 2 && q.type === 'shape' && (b.heightUnit ?? 'px') === 'px') put(q, d, 'height', b.height + grow); }
          const h = resolveSectionHeight(s, d) + grow; if (d === 'desktop') s.height = h; else { s.sectionOverrides ??= {}; s.sectionOverrides[d] = { ...(s.sectionOverrides[d] ?? {}), height: h }; } } }); for (const w of want) delete w.used; }
    // text: WWS cuts a paragraph off at its box, and its fonts can wrap one line later than the original: give it a spare line where nothing is below
    for (const p of pages) for (const s of p.sections) for (const o of s.objects) if (o.type === 'text' && !o.tabsPanelOf && !o.sliderItemOf) for (const d of DEVS) { const r = resolveObject(o, d); if (r.hidden || (r.heightUnit ?? 'px') !== 'px') continue; const lh = (r.fontSizeOverride ?? 16) * (r.lineHeightOverride ?? 1.2); const bottom = r.y + r.height; if (bottom + lh > resolveSectionHeight(s, d)) continue;
      const busy = s.objects.some(q => { if (q === o || q.type === 'shape') return false; const b = resolveObject(q, d); return !b.hidden && b.x < r.x + r.width && b.x + b.width > r.x && b.y < bottom + lh && b.y + b.height > bottom - 1; }); if (!busy) put(o, d, 'height', Math.ceil(r.height + lh)); }
    // an outline with nothing inside is drawn in a layer above the text and would block the links under it: draw its sides as thin lines
    const seeThrough = c => !c || c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c);
    for (const p of pages) for (const s of p.sections) s.objects = s.objects.flatMap(o => { if (o.type !== 'shape' || !o.borderEnabled || !seeThrough(o.background) || o.shadowEnabled || (o.borderRadius ?? 0) > 4 || o.tabsPanelOf || o.sliderItemOf || DEVS.some(d => (resolveObject(o, d).heightUnit ?? 'px') !== 'px')) return [o];
      const t = Math.max(1, Math.round(o.borderWidth ?? 1)); const line = side => { const q = structuredClone(o); q.id = `${o.id}-${side}`; q.borderEnabled = false; q.background = o.borderColor; q.borderRadius = 0; for (const d of ['tablet', 'mobile']) if (q.breakpointOverrides?.[d]) { delete q.breakpointOverrides[d].borderEnabled; delete q.breakpointOverrides[d].background; }
        for (const d of DEVS) { const r = resolveObject(o, d); if (side === 'top' || side === 'bottom') { put(q, d, 'height', t); if (side === 'bottom') put(q, d, 'y', r.y + r.height - t); } else { const u = r.widthUnit === 'vw' ? (t / 1280) * 100 : t; put(q, d, 'width', u); if (side === 'right') { if (r.xAnchorEnabled && r.xAnchorSide === 'right') continue; put(q, d, 'x', r.xUnit === 'vw' && r.widthUnit !== 'vw' ? r.x : r.x + r.width - u); } else if (r.xAnchorEnabled && r.xAnchorSide === 'right') put(q, d, 'x', r.x + r.width - u); } } return q; };
      return [['top', o.borderTopEnabled], ['right', o.borderRightEnabled], ['bottom', o.borderBottomEnabled], ['left', o.borderLeftEnabled]].filter(x => x[1]).map(x => line(x[0])); });
    // a box that stretches with the window is drawn above the column's text: put it behind (or, on a coloured section, keep it in the column)
    const white = c => seeThrough(c) || /^#?f{3}(f{3})?$|^white$|rgb\(255, 255, 255\)/i.test(c);
    for (const p of pages) for (const s of p.sections) for (const o of s.objects) { if (o.type !== 'shape' || o.hidden || (o.zIndex ?? 0) < 0 || !(o.xAnchorEnabled || o.widthUnit === 'vw' || o.xUnit === 'vw')) continue; const a = boxOf(o, 'desktop');
      const over = s.objects.some(q => { if (q === o || q.type === 'shape' || (q.zIndex ?? 0) < (o.zIndex ?? 0)) return false; const b = boxOf(q, 'desktop'); return !b.hidden && b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y; }); if (!over) continue;
      if (white(s.background) && !s.backgroundImage) { o.zIndex = (o.zIndex ?? 0) - 100000; s.background = 'transparent'; } else Object.assign(o, { x: a.x, y: a.y, width: a.width, height: a.height, xUnit: 'px', widthUnit: 'px', heightUnit: 'px', xAnchorEnabled: false }); }
    // a picture that linked to its own large copy opens larger the WWS way (the old file address goes away with the old site)
    for (const p of pages) for (const s of p.sections) for (const o of s.objects) if (o.type === 'image' && /\.(jpe?g|png|webp|gif|avif)([?#].*)?$/i.test(o.link ?? '')) { delete o.link; if (!o.sliderItemOf) { o.imageOnClick = 'lightbox'; o.lightboxGroup = 'Gallery'; } }
    // linked pictures: WWS publishes links on Buttons only, so a clear Button carries the link
    for (const p of pages) for (const s of p.sections) for (const o of s.objects.filter(x => x.type === 'image' && x.link && !s.objects.some(q => q.id === x.id + '-link'))) { const btn = { type: 'button', id: o.id + '-link', text: '', link: o.link, altText: undefined, rotation: 0, locked: false, groupId: null, zIndex: (o.zIndex ?? 0) + 1, background: 'rgba(0,0,0,0)', color: 'rgba(0,0,0,0)', hoverBackgroundColor: 'rgba(0,0,0,0)', hoverColor: 'rgba(0,0,0,0)', hoverEffect: 'none', borderRadius: 0, paddingEnabled: true, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 };
      const geo = ['x', 'y', 'width', 'height', 'widthUnit', 'heightUnit', 'xUnit', 'xAnchorEnabled', 'xAnchorSide', 'hidden']; for (const k of geo) if (o[k] !== undefined) btn[k] = o[k]; if (o.tabsPanelOf) btn.tabsPanelOf = o.tabsPanelOf; if (o.sliderItemOf) btn.sliderItemOf = o.sliderItemOf;
      btn.breakpointOverrides = Object.fromEntries(['tablet', 'mobile'].filter(d => o.breakpointOverrides?.[d]).map(d => [d, Object.fromEntries(geo.filter(k => o.breakpointOverrides[d][k] !== undefined).map(k => [k, o.breakpointOverrides[d][k]]))])); s.objects.push(btn); overlays++; }
  }
  // objects that overhang their section by a pixel or two (rounding of the 0.8 scale-up design): the WWS editor paints any out-of-bounds
  // object above the section's content, hiding it (it looks right in Preview and when published), so clamp them into the section
  // ...per breakpoint: tablet/mobile keep their own y/height/x/width in breakpointOverrides, and the editor also flags an x overhang
  // (left < 0 or right past the content column: 1024 / 640 / 390, as in WWS's CONTENT_WIDTHS)
  // geometry as WWS resolves it (mobile inherits the tablet overrides, then the desktop values), so the clamp sees what the editor draws
  const COL = { desktop: 1024, tablet: 640, mobile: 390 };
  for (const p of pages) for (const s of p.sections) for (const o of s.objects) for (const bp of ['desktop', 'tablet', 'mobile']) {
    if (o.tabsPanelOf || o.sliderItemOf || o.type === 'tabs') continue;   // placed inside their widget, which grows when opened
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
  return { menus, overlays, native: nativeCount, formButton };
};
