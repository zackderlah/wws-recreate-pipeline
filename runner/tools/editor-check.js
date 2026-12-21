// Run in the WWS editor tab (127.0.0.1:5200/website/<id>/pages) for the page + breakpoint currently shown. Read-only.
// Reports what the published export cannot show: objects the editor hides (another layer painted over their content),
// "Out of bounds" objects, and sections where the dark editor stage shows through.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const checkView = async (model) => {
  const objs = [...document.querySelectorAll('[data-canvas-object]')];
  const hidden = [], seen = new Set();
  const isOverlay = el => { const o = el && el.closest('[data-canvas-object]'); return o && /-(hover|link)$/.test(o.getAttribute('data-canvas-object')); };
  for (const el of objs) {
    const id = el.getAttribute('data-canvas-object'); if (seen.has(id) || /-(hover|link)$/.test(id)) continue; seen.add(id); if (model.get(id)?.type === 'menu-widget') continue;
    const r0 = el.getBoundingClientRect(); if (r0.width < 4 || r0.height < 4 || getComputedStyle(el).visibility === 'hidden') continue;
    // content: the text glyphs must be on top; an image counts as hidden only when all five sample points are covered
    const rg = document.createRange(); rg.selectNodeContents(el); const hasText = [...rg.getClientRects()].some(x => x.width > 3 && x.height > 3);
    const img = el.querySelector('img'); if (!hasText && !img) continue;
    el.scrollIntoView({ block: 'center', inline: 'center' }); await sleep(30);
    let pts;
    if (hasText) { const tr = [...rg.getClientRects()].filter(x => x.width > 3 && x.height > 3).slice(0, 3); pts = tr.map(q => [q.left + q.width / 2, q.top + q.height / 2]); }
    else { const q = img.getBoundingClientRect(); pts = [[.5, .5], [.2, .2], [.8, .2], [.2, .8], [.8, .8]].map(([a, c]) => [q.left + q.width * a, q.top + q.height * c]); }
    // the editor lifts an out-of-bounds object into a fixed top layer (z 100000) drawn over its own box: that copy is the object itself
    const r1 = el.getBoundingClientRect(); const lifted = t => { for (let e = t; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.position === 'fixed' && +cs.zIndex >= 100000) { const q = e.getBoundingClientRect(); return Math.abs(q.left - r1.left) < 4 && Math.abs(q.top - r1.top) < 4 && Math.abs(q.width - r1.width) < 6; } } return false; };
    const hits = pts.map(([x, y]) => document.elementFromPoint(x, y)).filter(t => t && !el.contains(t) && !isOverlay(t) && !lifted(t));
    if (hasText ? !hits.length : hits.length < pts.length) continue;
    const t = hits[0]; const by = t.closest('[data-canvas-object]'); const label = (el.textContent || '').replace(/Out of bounds/g, '').replace(/\.wws-menu[\s\S]*$/, '').trim().slice(0, 40) || 'image';
    const what = []; for (let e = t; e && what.length < 3; e = e.parentElement) what.push(e.tagName + '.' + String(e.className).slice(0, 40) + (e.getAttribute('data-canvas-chrome') ? '[chrome]' : '') + (e.getAttribute('data-canvas-section') || e.getAttribute('data-section-id') ? '[section]' : ''));
    const mc = model.get(id), mb = by && model.get(by.getAttribute('data-canvas-object'));
    // only a real editor defect: the covering object is BELOW in the model (same section), or belongs to another section
    if (mc && mb && mb.sec === mc.sec && mb.z > mc.z) continue;
    hidden.push({ id, label, coveredBy: by ? by.getAttribute('data-canvas-object') : what.join(' < ') });
  }
  const oob = [...document.querySelectorAll('*')].filter(e => e.childElementCount === 0 && /^Out of bounds$/.test(e.textContent.trim())).map(e => { const o = e.closest('[data-canvas-object],[data-canvas-chrome]'); const id = o && (o.getAttribute('data-canvas-object') || o.getAttribute('data-canvas-chrome')); const m = id && document.querySelector(`[data-canvas-object="${id}"]`); return ((m && m.textContent) || id || '?').replace(/Out of bounds/g, '').trim().slice(0, 40) || id; });
  return { objects: seen.size, hidden, outOfBounds: oob };
  };
  // the model: zIndex and section of every object (from the saved draft)
  const store = await import('/src/store/websiteStore.ts'); const { supabase } = await import('/src/lib/supabaseClient.ts');
  const real = store.findWebsite(location.pathname.split('/')[2]).realWebsiteId;
  const pages = (await supabase.from('website_pages').select('page_data').eq('website_id', real).maybeSingle()).data.page_data;
  const model = new Map(); for (const p of pages) for (const s of p.sections) for (const o of s.objects) model.set(o.id, { z: o.zIndex ?? 0, sec: s.id, type: o.type });
  const views = [];
  for (const pg of pages.filter(pg => !String(pg.slug || '').startsWith('__'))) {   // not the Shared Elements template page
    const items = () => [...document.querySelectorAll('button')].filter(b => b.className.startsWith('w-full flex items-center gap-2.5') && b.querySelector('span.truncate[title]'));
    const selBtn = () => [...document.querySelectorAll('button')].find(b => b.className.startsWith('flex items-center gap-1.5 h-8 px-3'));
    if (selBtn().textContent.trim() !== pg.name) {
    if (!items().length) { [...document.querySelectorAll('button')].find(b => b.className.startsWith('flex items-center gap-1.5 h-8 px-3')).click(); await sleep(300); }
    const item = items().find(b => b.querySelector('span.truncate')?.title === pg.name); if (!item) { document.body.click(); continue; } item.click(); await sleep(1200); }
    const shown = pg.sections.some(sec => sec.objects.some(o => document.querySelector(`[data-canvas-object="${o.id}"]`) && !o.id.startsWith('shared-')));
    if (!shown) { views.push({ page: pg.name, device: '-', hidden: [{ label: 'could not open this page in the editor' }], outOfBounds: [] }); continue; }
    for (const dev of ['Desktop', 'Tablet', 'Mobile']) {
      [...document.querySelectorAll('button')].find(b => b.title === dev).click(); await sleep(1200);
      const r = await checkView(model); views.push({ page: pg.name, device: dev, ...r });
    }
  }
  [...document.querySelectorAll('button')].find(b => b.title === 'Desktop').click();
  // a transparent section on a transparent page shows the editor's dark stage (Preview/published show the browser's white)
  const site = (await supabase.from('websites').select('settings').eq('id', real).maybeSingle()).data;
  const pageBg = site?.settings?.pageStyling?.background ?? '#ffffff'; const clear = c => !c || c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c);
  const stage = clear(pageBg) ? pages.flatMap(p => p.sections.filter(s => clear(s.background)).map(s => p.name + ': ' + (s.label || s.id))) : [];
  const result = { views: views.filter(v => v.hidden.length || v.outOfBounds.length), checked: views.length, stage };
  if (window.SLUG) await fetch(`http://127.0.0.1:5299/?name=${encodeURIComponent(window.SLUG + '-editor')}`, { method: 'POST', body: JSON.stringify(result) });
  return result;
})()
