#!/usr/bin/env node
// Generate a WWS-importable Astro repo from webwave-dump.mjs output.
// Content (text runs, images, links, menu, form fields, SEO) -> src/cms/content.json (route-keyed, CMS-editable).
// Layout (per-breakpoint geometry + typography, measured from the live site) -> src/styles/layout.css. Images -> public/assets.
// usage: node webwave-to-astro.mjs --site=<repo dir> --origin=https://example.com.au
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import crypto from 'node:crypto';
const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return [m[1], m[2]]; }));
const SITE = path.resolve(a.site), ORIGIN = a.origin.replace(/\/$/, '');
const BPS = [{ k: 'd', w: 1440, mq: null }, { k: 'l', w: 1024, mq: '(max-width: 1199px)' }, { k: 't', w: 768, mq: '(max-width: 1023px)' }, { k: 'm', w: 390, mq: '(max-width: 767px)' }];
const dumpDir = path.join(SITE, 'recreation/dump');
const slugs = fs.readdirSync(dumpDir).filter(s => fs.existsSync(path.join(dumpDir, s, 'dump.json')));
const dumps = Object.fromEntries(slugs.map(s => [s, JSON.parse(fs.readFileSync(path.join(dumpDir, s, 'dump.json'), 'utf8'))]));
const route = s => (s === 'home' ? '/' : '/' + s);
const assets = path.join(SITE, 'public/assets'); fs.mkdirSync(assets, { recursive: true });

// ---------- assets ----------
const assetFor = (slug, url) => {
  if (!url) return null;
  if (url.startsWith('data:image/svg+xml')) { const svg = decodeURIComponent(url.replace(/^data:image\/svg\+xml(;charset=[^,]*)?,/, '')); const name = 'icon-' + crypto.createHash('sha1').update(svg).digest('hex').slice(0, 10) + '.svg'; fs.writeFileSync(path.join(assets, name), svg); return '/assets/' + name; }
  for (const s of Object.keys(dumps)) { const n = dumps[s].images?.[url]; if (n) { fs.copyFileSync(path.join(dumpDir, s, 'img', n), path.join(assets, n)); return '/assets/' + n; } }
  // same file name downloaded at another breakpoint size, or by the initial capture
  const base = decodeURIComponent(url.split('?')[0].split('/').pop());
  for (const s of Object.keys(dumps)) for (const n of Object.values(dumps[s].images ?? {})) if (n.endsWith('-' + base.replace(/[^A-Za-z0-9._-]/g, '-'))) { fs.copyFileSync(path.join(dumpDir, s, 'img', n), path.join(assets, n)); return '/assets/' + n; }
  const cap = path.join(SITE, 'recreation/source/assets', base); if (fs.existsSync(cap)) { fs.copyFileSync(cap, path.join(assets, base)); return '/assets/' + base; }
  return null;
};
const svgAsset = svg => { const name = 'svg-' + crypto.createHash('sha1').update(svg).digest('hex').slice(0, 10) + '.svg'; const s = svg.includes('xmlns=') ? svg : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'); fs.writeFileSync(path.join(assets, name), s); return '/assets/' + name; };

// links that open a WebWave CDN file (e.g. a logo lightbox) point at the local copy instead
const localHref = (slug, h) => { if (!h) return h; if (/kxcdn\.com\/(lib|files)\//.test(h)) { const base = decodeURIComponent(h.split('?')[0].split('/').pop()); const hit = fs.readdirSync(assets).find(n => n === base || n.endsWith('-' + base)); if (hit) return '/assets/' + hit; try { const cap = path.join(SITE, 'recreation/source/assets', base); if (fs.existsSync(cap)) { fs.copyFileSync(cap, path.join(assets, base)); return '/assets/' + base; } } catch {} } return h; };
// ---------- fonts ----------
const FAKE = /^"?(MS Sans Serif\d*|Sans Serif\d+|ww-[^,]*)"?$/i;
const WEBSAFE = /^(arial|helvetica|geneva|verdana|tahoma|georgia|times new roman|times|courier new|courier|sans-serif|serif|monospace|system-ui|trebuchet ms)$/i;
// Vertical link lists (footer menus): WWS's importer drops a nav outside the header, so keep them as text objects with link runs.
{ const isVert = it => it.length > 1 && it[1].box[1] >= it[0].box[1] + it[0].box[3] - 2 && Math.abs(it[1].box[0] - it[0].box[0]) < 4;
  const vertIds = new Set(); for (const d of Object.values(dumps)) for (const o of d[1440].objects) if (o.menu) { const it = o.menu.items.filter(i => i.level === 0 && i.vis); if (isVert(it)) vertIds.add(o.id); }
  for (const d of Object.values(dumps)) for (const bp of Object.keys(d).filter(k => /^\d+$/.test(k))) for (const o of d[bp].objects) if (vertIds.has(o.id) && o.menu) {
    const it = o.menu.items.filter(i => i.level === 0 && i.vis);
    o.blocks = it.map((i, k) => ({ tag: 'p', runs: [{ t: i.label, href: i.href }], st: { ...i.st, mt: 0, mb: k < it.length - 1 ? Math.max(0, it[k + 1].box[1] - (i.box[1] + i.box[3]) + (i.box[3] - (typeof i.st.lh === 'number' ? i.st.lh : i.box[3]))) : 0, pl: Math.max(0, Math.round((i.tbox?.[0] ?? i.box[0]) - i.box[0])), td: 'none' } }));
    o.pad = [0, 0, 0, 0]; o.vcenter = false; delete o.menu; delete o.bgImage; } }
// Bordered buttons (outline or filled): WWS's Button has no border (and an unfilled one gets its default blue), so keep them as a
// bordered box object (the frame) with the label as linked text on top.
{ const clear = c => !c || c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c);
  for (const d of Object.values(dumps)) for (const bp of Object.keys(d).filter(k => /^\d+$/.test(k))) { const add = [];
    for (const o of d[bp].objects) if (o.blocks && o.links?.length === 1 && o.border && o.r[3] <= 110 && !o.isGroup && !o.isSection && !o.menu && !o.form) {
      const href = o.links[0]; add.push({ id: `${o.id}__frame`, cls: 'w-object ww_element', r: o.r, parent: o.parent, z: String((+o.z || 0) - 1), isGroup: false, isSection: false, isFooter: o.isFooter, border: o.border, radius: o.radius, bg: clear(o.bg) ? 'rgba(0, 0, 0, 0)' : o.bg, shadow: o.shadow });
      for (const b of o.blocks) { for (const r of b.runs ?? []) if (!r.href) r.href = href;
        const c = (b.runs ?? []).find(r => r.c)?.c; if (c && b.st) { b.st.c = c; if (b.inner) b.inner.c = c; } } // WWS reads the label colour from the block, not the run
      delete o.border; delete o.radius; delete o.shadow; o.bg = null; o.links = []; o.vcenter = true; }
    d[bp].objects.push(...add); } }
// Bottom-aligned labels on a filled tile (text at the foot of a coloured box): WWS text objects have no vertical alignment, so the box becomes its
// own frame object and the text object is only as tall as the text, placed where the text is.
{ const clear = c => !c || c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c);
  for (const d of Object.values(dumps)) for (const bp of Object.keys(d).filter(k => /^\d+$/.test(k))) { const add = [];
    for (const o of d[bp].objects) if (o.vend && o.textRect && o.blocks && !clear(o.bg) && !o.isGroup && !o.isSection) {
      add.push({ id: `${o.id}__bg`, cls: 'w-object ww_element', r: o.r, parent: o.parent, z: String((+o.z || 0) - 1), isGroup: false, isSection: false, isFooter: o.isFooter, bg: o.bg });
      o.bg = null; o.r = [o.r[0], o.textRect[1], o.r[2], o.textRect[3]]; o.vend = false; o.vcenter = false; o.pad = [0, 0, 0, 0]; }
    d[bp].objects.push(...add); } }
// A text object that is one link as a whole (a WebWave button/tile whose anchor wraps all its text) must stay a link: give its runs the href.
for (const d of Object.values(dumps)) for (const bp of Object.keys(d).filter(k => /^\d+$/.test(k))) for (const o of d[bp].objects)
  if (o.wholeLink && o.blocks && !o.menu && !o.form && o.links?.length === 1) for (const b of o.blocks) for (const r of b.runs ?? []) if (!r.href && r.t) r.href = o.links[0];
const usedFaces = new Map(); // family -> Set(weight/style)
// Uploaded custom fonts (WebWave serves them as /files/userFonts/<site>/<alias>, family = the alias): identify the real family
// with fc-scan and rewrite their styles to the "<Family> <weight> <style>" form so they load from Google Fonts like the others.
{ const imgUrl = Object.values(dumps).flatMap(d => Object.keys(d.images ?? {})).find(u => /\/files\/dynamicContent\/sites\/[a-z0-9]+\//.test(u));
  const aliases = new Set(); const scan = x => { if (Array.isArray(x)) x.forEach(scan); else if (x && typeof x === 'object') { if (typeof x.ff === 'string') { const f0 = x.ff.split(',')[0].trim().replace(/^"|"$/g, ''); if (/^[a-z0-9]{10,16}$/.test(f0)) aliases.add(f0); } Object.values(x).forEach(scan); } };
  Object.values(dumps).forEach(scan);
  if (imgUrl && aliases.size) { const m = imgUrl.match(/^(https?:\/\/[^/]+)\/files\/dynamicContent\/sites\/([a-z0-9]+)\//); const map = {};
    for (const al of aliases) { try { const r = await fetch(`${m[1]}/files/userFonts/${m[2]}/${al}`, { headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130 Safari/537.36' } }); if (!r.ok) continue; const tmp = path.join(SITE, 'recreation', `font-${al}.bin`); fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
        const fam = execFileSync('fc-scan', ['--format', '%{family}', tmp]).toString().split(',')[0].trim(); if (fam) map[al] = fam.match(/^(.+?)\1*$/)[1]; } catch {} }
    const rewrite = x => { if (Array.isArray(x)) x.forEach(rewrite); else if (x && typeof x === 'object') { if (typeof x.ff === 'string') { const f0 = x.ff.split(',')[0].trim().replace(/^"|"$/g, ''); if (map[f0]) x.ff = `"${map[f0]} ${/^\d{3}$/.test(x.fw) ? x.fw : (+x.fw >= 600 ? 700 : 400)} ${x.fst === 'italic' ? 'italic' : 'normal'}"`; } Object.values(x).forEach(rewrite); } };
    Object.values(dumps).forEach(rewrite); console.error('custom fonts ->', JSON.stringify(map)); } }
const faceOf = ff => { const first = ff.split(',')[0].trim().replace(/^"|"$/g, ''); const m = first.match(/^(.*?) (\d{3}) (normal|italic)$/); return m ? { family: m[1], weight: m[2], style: m[3] } : { family: first }; };
const fontStack = ff => { const f = faceOf(ff); if (f.weight) { if (!usedFaces.has(f.family)) usedFaces.set(f.family, new Set()); usedFaces.get(f.family).add(`${f.style === 'italic' ? 1 : 0},${f.weight}`); return `"${f.family}", sans-serif`; }
  const parts = ff.split(',').map(s => s.trim()).filter(p => !FAKE.test(p)); return parts.length ? parts.join(', ') : 'Arial, Helvetica, sans-serif'; };

// ---------- shared header/footer detection ----------
const leaves = (d, w) => d[w].objects;
const sig = (o, d, w) => `${o.r[0]},${o.r[2]},${o.r[3]}`;
const ids0 = new Set(leaves(dumps.home ?? dumps[slugs[0]], 1440).map(o => o.id));
const sharedIds = [...ids0].filter(id => slugs.every(s => leaves(dumps[s], 1440).some(o => o.id === id && sig(o) === sig(leaves(dumps[slugs[0]], 1440).find(x => x.id === id)))));
const home = dumps.home ?? dumps[slugs[0]];
const isTop = (o, d) => o.r[1] < 0.5 * Math.min(...slugs.map(s => dumps[s][1440].pageH)) ;
// Weebly dumps mark their header and footer in the id (h-/f-), which also works for a one-page site; WebWave pages are compared instead.
const marked = slugs.every(s => dumps[s].platform === 'dom');
const headerIds = new Set(marked ? [...ids0].filter(id => id.startsWith('h-')) : sharedIds.filter(id => isTop(home[1440].objects.find(o => o.id === id))));
const footerIds = new Set(marked ? [...ids0].filter(id => id.startsWith('f-')) : sharedIds.filter(id => !headerIds.has(id)));

// ---------- geometry ----------
const css = [];
const rule = (sel, bp, decl) => { const body = Object.entries(decl).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}:${v}`).join(';'); if (body) css.push({ bp: bp.k, text: `${sel}{${body}}` }); };
const horiz = (x, w, W) => { if (w >= W - 2 && x <= 1) return { left: '0', width: '100%' }; const lg = x, rg = W - (x + w);
  if (lg <= 60 && lg < rg * 0.3) return { left: `${x}px`, width: `${w}px` }; if (rg <= 60 && rg < lg * 0.3) return { right: `${rg}px`, left: 'auto', width: `${w}px` }; return { left: `calc(50% + ${x - W / 2}px)`, width: `${w}px` }; };
const decoCss = o => (o.blocks?.some(b => b.st?.bt || b.st?.bb) ? { ...decoBase(o), 'border-width': undefined, 'border-style': undefined, 'border-color': undefined } : decoBase(o));
const decoBase = o => ({ 'background-color': o.bg, border: o.border ? undefined : undefined, 'border-width': o.border ? o.border.w.map(v => v + 'px').join(' ') : undefined, 'border-style': o.border?.st, 'border-color': o.border?.c, 'border-radius': o.radius, 'box-shadow': o.shadow, 'background-image': o.bgGrad });
const tcss = st => st && ({ 'font-family': fontStack(st.ff), 'font-size': st.fs + 'px', 'line-height': st.lh === 'normal' ? 'normal' : st.lh + 'px', 'font-weight': faceOf(st.ff).weight ?? st.fw, 'font-style': (faceOf(st.ff).style ?? st.fst) !== 'normal' ? (faceOf(st.ff).style ?? st.fst) : undefined, color: st.c, 'text-align': st.ta === 'start' ? 'left' : st.ta, 'text-transform': st.tt !== 'none' ? st.tt : undefined, 'letter-spacing': st.ls !== 'normal' ? st.ls : undefined, 'margin-top': st.mt + 'px', 'margin-bottom': st.mb + 'px', 'border-top': st.bt || undefined, 'border-bottom': st.bb || undefined, 'padding-top': st.pt ? st.pt + 'px' : undefined, 'padding-bottom': st.pb ? st.pb + 'px' : undefined });

function runsToData(runs) { if (!runs.some(r => !r.br && r.t.trim())) return [{ text: '\u00a0' }]; return runs.map(r => r.br ? { br: true } : { text: r.t, href: r.href ? localHref(null, r.href.replace(ORIGIN, '') || '/') : undefined, target: r.target || '_self', style: [r.b && 'font-weight:700', r.i && 'font-style:italic', r.u && 'text-decoration:underline', r.href && !r.u && 'text-decoration:none', r.c && `color:${r.c}`].filter(Boolean).join(';') || '' }); }
const plain = runs => runs.map(r => r.br ? ' ' : r.t).join('').replace(/\s+/g, ' ').trim();

// Widgets WWS has an element for travel beside the page: the page holds a picture in their place (native-<id>.*), and transform.js
// swaps it for the real element after the import. Their pictures and text keep the measured place inside each panel or slide.
const native = { widgets: {}, forms: {}, menu: null };
const embedKind = u => (/youtube|youtu\.be|vimeo/i.test(u) ? 'video' : /google\.[a-z.]+\/maps|maps\.google/i.test(u) ? 'map' : /^https:/.test(u) ? 'embed' : null);
const partOf = (slug, x) => { const c = { id: x.id, r: x.r, z: x.z }; if (x.menu || x.form || x.native) return null;
  if (x.blocks) { const btn = x.links?.length === 1 && (x.bg || x.border) && x.r[3] <= 110; return { ...c, type: btn ? 'button' : 'text', bg: x.bg, radius: x.radius, border: x.border, pad: x.pad, href: btn ? localHref(null, x.links[0]) : undefined,
    blocks: x.blocks.flatMap(b => (b.items ? b.items.map((i, k) => ({ tag: 'p', st: i.st, runs: [{ t: b.tag === 'ol' ? `${k + 1}. ` : '\u2022 ', c: i.st.c }, ...i.runs] })) : b.runs ? [{ tag: b.tag, st: b.st, runs: b.runs }] : [])) }; }
  if (x.img) return { ...c, type: 'image', src: assetFor(slug, x.img.src), alt: x.img.alt, fit: x.img.fit, href: x.links?.[0] && localHref(null, x.links[0]) };
  if (x.svg) return { ...c, type: 'image', src: svgAsset(x.svg), alt: '', fit: 'contain', href: x.links?.[0] && localHref(null, x.links[0]) };
  if (x.bgImage?.url) return { ...c, type: 'image', src: assetFor(slug, x.bgImage.url), alt: '', fit: x.bgImage.size === 'contain' ? 'contain' : 'cover', back: true };
  if (x.bg || x.border) return { ...c, type: 'box', bg: x.bg, border: x.border, radius: x.radius }; return null; };
function nativeFor(slug, o, byBp) { // -> picture path, and the element's data in native.widgets
  const name = `native-${slug.replace(/[^a-z0-9]/gi, '')}-${o.id}`.replace(/[^\w-]/g, '-').slice(0, 90); const per = {};
  for (const bp of BPS) { const n = byBp[bp.k].get(o.id)?.native; if (n) per[bp.k] = { ...n, r: byBp[bp.k].get(o.id).r, panels: undefined, slides: undefined, parts: (n.panels || n.slides).map(p => ({ label: p.label, w: p.w, h: p.h, objects: p.objects.map(x => partOf(slug, x)).filter(Boolean) })) }; }
  native.widgets[name] = { kind: o.native.kind, per }; const [, , w, h] = o.r;
  fs.writeFileSync(path.join(assets, name + '.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#f3f4f6"/><text x="16" y="28" font-family="Arial" font-size="14" fill="#6b7280">${o.native.kind}: ${o.native.panels ? o.native.panels.map(p => p.label).join(' | ').replace(/[<&>]/g, ' ').slice(0, 200) : o.native.slides.length + ' slides'}</text></svg>`);
  return '/assets/' + name + '.svg'; }
function classify(o) {
  if (o.native) return 'native';
  if (o.menu) return 'menu'; if (o.form) return 'form'; if (o.iframe) return 'embed';
  if (o.blocks && o.links?.length === 1 && (o.bg || o.border) && o.r[3] <= 110 && plain(o.blocks.flatMap(b => b.runs ?? b.items?.flatMap(i => i.runs) ?? [])).length < 60) return 'button';
  if (o.blocks) return 'text'; if (o.img) return 'image'; if (o.svg) return 'svg';
  if (o.bgImage?.url && !o.isSection && !o.isGroup) return 'bgimage';
  if (o.bg || o.border || o.shadow || o.bgImage || o.bgGrad) return 'box';
  return null;
}

// Build one "scope" (header, footer or page) of objects into bands.
function buildScope(scopeKey, slug, filter, bandMode, frame = null) {
  const d = dumps[slug]; const byBp = {}; for (const bp of BPS) byBp[bp.k] = new Map(d[bp.w].objects.filter(filter).map(o => [o.id, o]));
  const desk = [...byBp.d.values()].map(o => ({ o, type: classify(o) })).filter(x => x.type);
  // z-order: containers (groups/sections/large boxes) behind, then document order
  desk.sort((x, y) => (x.type === 'box' && y.type !== 'box' ? -1 : 0));
  // bands from desktop vertical overlap (page scope); header/footer are one band
  let bands;
  if (bandMode === 'single') bands = [desk];
  else { const sorted = [...desk].sort((p, q) => p.o.r[1] - q.o.r[1]); bands = []; let cur = null, end = -1;
    for (const x of sorted) { const top = x.o.r[1], bot = top + x.o.r[3]; if (cur && top < end - 1) { cur.push(x); end = Math.max(end, bot); } else { cur = [x]; bands.push(cur); end = bot; } } }
  if (bandMode !== 'single') {
    // Objects that interleave vertically at ANY breakpoint (e.g. an image that sits beside one text box on desktop but below it on tablet)
    // must share one band, otherwise its tablet/phone position falls outside its own band and WWS clips it.
    const ext = (members, bp) => { const ys = members.map(x => byBp[bp.k].get(x.o.id)).filter(Boolean); return ys.length ? [Math.min(...ys.map(o => o.r[1])), Math.max(...ys.map(o => o.r[1] + o.r[3]))] : null; };
    for (let merged = true; merged;) { merged = false;
      outer: for (let i = 0; i < bands.length; i++) for (let j = i + 1; j < bands.length; j++) for (const bp of BPS) {
        const a = ext(bands[i], bp), b = ext(bands[j], bp);
        if (a && b && a[0] < b[1] - 1 && b[0] < a[1] - 1) { bands[i] = [...bands[i], ...bands[j]].sort((p, q) => p.o.r[1] - q.o.r[1]); bands.splice(j, 1); merged = true; break outer; } } }
  }
  const out = { bands: [] };
  const topsOf = members => Object.fromEntries(BPS.map(bp => { const ys = members.map(x => byBp[bp.k].get(x.o.id)).filter(Boolean).map(o => o.r[1]); return [bp.k, ys.length ? Math.min(...ys) : null]; }));
  const allTops = bands.map(topsOf);
  const startOf = (bi, bp) => { const t = allTops[bi][bp.k]; if (t === null) return null; if (!frame) return bandMode === 'single' && scopeKey === 'h' ? 0 : t;
    const vis = allTops.map((x, i) => ({ i, t: x[bp.k] })).filter(x => x.t !== null).sort((p, q) => p.t - q.t);
    return vis[0].i === bi ? Math.min(t, frame.hdr[bp.k]) : t; };
  if (frame) for (const bp of BPS) { const vis = allTops.map((x, i) => ({ i, t: x[bp.k] })).filter(x => x.t !== null).sort((p, q) => p.t - q.t);
    vis.forEach((x, k) => { const st = startOf(x.i, bp), next = k + 1 < vis.length ? vis[k + 1].t : frame.foot[bp.k]; rule(`.b-${scopeKey}-${x.i}`, bp, { display: 'block', position: 'relative', height: `${Math.max(0, next - st)}px` }); });
    allTops.forEach((x, i) => { if (x[bp.k] === null) rule(`.b-${scopeKey}-${i}`, bp, { display: 'none' }); }); }
  const endOf = (bi, bp) => { const st = startOf(bi, bp); if (st === null) return null;
    if (!frame) { const ys = bands[bi].map(x => byBp[bp.k].get(x.o.id)).filter(Boolean).map(o => o.r[1] + o.r[3]); return ys.length ? Math.max(...ys) : st; }
    const vis = allTops.map((x, i) => ({ i, t: x[bp.k] })).filter(x => x.t !== null).sort((p, q) => p.t - q.t); const k = vis.findIndex(x => x.i === bi);
    return k + 1 < vis.length ? vis[k + 1].t : frame.foot[bp.k]; };
  // A full-width box/image that exactly covers its band becomes the band's own (WWS section) background.
  const bandBg = bands.map((members, bi) => { const d = BPS[0]; const st = startOf(bi, d), en = endOf(bi, d); if (st === null) return null;
    const cands = members.filter(x => ['box', 'image', 'bgimage'].includes(x.type)).map(x => ({ x, ob: byBp.d.get(x.o.id) })).filter(({ ob }) => ob && ob.r[0] <= 1 && ob.r[2] >= d.w - 2 && Math.abs(ob.r[1] - st) <= 3 && Math.abs(ob.r[1] + ob.r[3] - en) <= 3);
    cands.sort((p, q) => (+p.ob.z || 0) - (+q.ob.z || 0)); if (!marked) return cands[0] ?? null;
    const pic = cands.findLast(c => c.x.type !== 'box' || c.ob.bgImage?.url); const pick = pic ?? cands.at(-1) ?? null; if (pick) pick.under = cands.filter(c => c !== pick && (+c.ob.z || 0) <= (+pick.ob.z || 0)).map(c => c.x); return pick; });   // a photo covers the colour under it
  bands.forEach((members, bi) => {
    const bandCls = bandMode === 'single' ? (scopeKey === 'h' ? 'band-header' : 'band-footer') : `b-${scopeKey}-${bi}`; const objs = [];
    const bgPick = bandBg[bi];
    if (bgPick) { const o = bgPick.x.o; const ob = bgPick.ob; const css0 = { 'background-color': ob.bg, 'background-image': ob.bgGrad };
      const url = bgPick.x.type === 'image' ? assetFor(slug, [...BPS].map(bp => byBp[bp.k].get(o.id)?.img).filter(Boolean).sort((p, q) => q.natural[0] - p.natural[0])[0]?.src) : ob.bgImage?.url ? assetFor(slug, ob.bgImage.url) : null;
      if (url) Object.assign(css0, { 'background-image': `url('${url}')`, 'background-size': 'cover', 'background-position': bgPick.x.type === 'image' ? (imgFit(ob, 'image')['object-position'] || 'center') : (ob.bgImage.pos || 'center'), 'background-repeat': 'no-repeat' });
      for (const bp of BPS) rule(`.${bandCls}`, bp, css0); }
    // WWS keeps the page background transparent (an opaque page/section background hides the negative-z full-width backdrops), and its
    // editor shows a dark stage through that. Bands WITHOUT such a backdrop get the page colour as their own (native section) background;
    // bands with one keep it transparent (a page-coloured object there made the editor paint over the section's content).
    if (bandMode !== 'single' && !bgPick) { const own = dumps[slug][1440].bodyBg; const pageBg = own && own !== 'rgba(0, 0, 0, 0)' ? own : '#ffffff';
      const hasBackdrop = members.some(x => BPS.some(bp => { const ob = byBp[bp.k].get(x.o.id); if (!ob || !(ob.r[2] >= bp.w - 2 && ob.r[0] <= 1)) return false;
        const filled = (ob.bg && !/rgba\([^)]*,\s*0\)$/.test(ob.bg)) || ob.bgGrad || ob.bgImage; // a full-width filled object is the band's own backdrop: its colour must not be overridden
        return filled || (['box', 'image', 'bgimage'].includes(x.type) && overlapsOthers(x.o.id, ob, bp)); }));
      if (!hasBackdrop) for (const bp of BPS) rule(`.${bandCls}`, bp, { 'background-color': pageBg }); }
    const allMembersFor = members;
    overlapsOthers = (id, ob, bp) => allMembersFor.some(x => { if (x.o.id === id) return false; const r = byBp[bp.k].get(x.o.id)?.r; return r && r[0] < ob.r[0] + ob.r[2] && r[0] + r[2] > ob.r[0] && r[1] < ob.r[1] + ob.r[3] - 1 && r[1] + r[3] > ob.r[1] + 1; });
    const allMembers = members; members = members.filter(x => x !== bgPick?.x && !bgPick?.under?.includes(x));
    const tops = {}; for (const bp of BPS) { const ys = members.map(x => byBp[bp.k].get(x.o.id)).filter(Boolean).map(o => o.r[1]); tops[bp.k] = ys.length ? Math.min(...ys) : null; }
    out.bands.push({ cls: bandCls, members: allMembers, tops, starts: {} });
    // WWS's mobile snapshot crashes when text hidden at that width follows anything but text (it re-aligns "the last text").
    // So: boxes, then other visible content, then visible text (left-aligned last, as WWS may re-align that one to left), then
    // whatever hides at some width. Positions and stacking are all CSS, so order does not change the look. Captured pages only.
    if (marked) { const left = x => !/center|right|justify/.test(byBp.d.get(x.o.id)?.blocks?.[0]?.st?.ta ?? '');
      const rank = x => (BPS.some(bp => !byBp[bp.k].get(x.o.id)) ? 4 : x.type === 'box' ? 0 : x.type !== 'text' ? 1 : left(x) ? 3 : 2); members = [...members].sort((p, q) => rank(p) - rank(q)); }
    for (const { o, type } of members) {
      const oc = `o-${scopeKey}-${o.id}`; const item = { type, cls: `o ${oc}${type === 'button' ? ' btn' : ''}` };
      if (type === 'text' || type === 'button') {
        item.blocks = o.blocks.map(b => b.tag === 'img' ? { tag: 'img', src: b.svg ? svgAsset(b.svg.includes(' fill=') ? b.svg : b.svg.replace('<svg', `<svg fill="${b.fill && b.fill !== 'rgb(0, 0, 0)' ? b.fill : b.color}"`)) : assetFor(slug, b.src) } : b.items ? { tag: b.tag, items: b.items.map(i => ({ runs: runsToData(i.runs) })) } : { tag: /^h[1-6]$/.test(b.tag) ? b.tag : 'p', runs: runsToData(b.runs) });
        if (type === 'button') { item.label = plain(o.blocks.flatMap(b => b.runs ?? [])); item.href = (o.links[0] || '').replace(ORIGIN, '') || '/'; item.target = o.target; delete item.blocks; }
      }
      if (type === 'image') { const variants = BPS.map(bp => byBp[bp.k].get(o.id)?.img).filter(Boolean).sort((p, q) => q.natural[0] - p.natural[0]);
        item.src = variants.map(v => assetFor(slug, v.src)).find(Boolean) ?? null; item.alt = o.img.alt || ''; if (o.links?.length) item.href = localHref(slug, o.links[0].replace(ORIGIN, '') || '/'); }
      if (type === 'bgimage') { item.src = assetFor(slug, o.bgImage.url); item.alt = ''; if (o.links?.length) item.href = o.links[0].replace(ORIGIN, '') || '/'; }
      if (type === 'box' && o.bgImage?.url) { item.src = assetFor(slug, o.bgImage.url); item.alt = ''; }
      if (type === 'svg') { item.src = svgAsset(o.svg); item.alt = ''; if (o.links?.length) item.href = o.links[0].replace(ORIGIN, '') || '/'; }
      if (type === 'menu') { if (o.menu.items.some(i => i.kids)) native.menu = o.menu.items.filter(i => i.level === 0).map(i => ({ label: i.label, href: i.own ? i.href.replace(ORIGIN, '') || '/' : null, kids: i.kids || [] })); item.items = o.menu.items.filter(i => i.level === 0).map(i => ({ label: i.label, href: i.href.replace(ORIGIN, '') || '/' })); const icon = [...BPS].map(bp => byBp[bp.k].get(o.id)?.menu?.icon).find(Boolean); item.icon = icon ? assetFor(slug, icon) : hamburger(); }
      if (type === 'form') { item.fields = o.form.fields.map((f, i) => ({ lcls: `fl-${i}`, fcls: `ff-${i}`, tag: f.tag === 'textarea' || f.tag === 'select' ? f.tag : 'input', type: f.type === 'text' && /mail/i.test(f.label || '') ? 'email' : f.type === 'text' && /phone/i.test(f.label || '') ? 'tel' : f.type, label: f.label || '', name: (f.label || f.type).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, ''), required: f.req, options: f.options })); item.submit = o.form.submit;
        (native.forms[route(slug)] ??= []).push({ y: o.r[1], submit: o.form.submit, button: o.form.submitBox && { bg: o.form.submitBox.bg, c: o.form.submitBox.st.c, br: o.form.submitBox.br }, fields: o.form.fields.map(f => ({ label: f.label, hint: f.hint || '', required: !!f.req })) }); }
      if (type === 'native') { item.src = nativeFor(slug, o, byBp); item.alt = o.native.kind; }
      if (type === 'embed') { item.src = posterFor(slug, o); { const kind = embedKind(o.iframe.src); if (kind) native.widgets[path.basename(item.src).replace(/\.\w+$/, '')] = { kind, src: o.iframe.src }; } item.alt = o.iframe.src.includes('google.com/maps') ? 'Map' : 'Embedded content'; item.href = o.iframe.src.includes('google.com/maps') ? o.iframe.src.replace('/embed?', '?').replace('output=embed', '') : o.iframe.src; }
      objs.push(item);
      const icon = (type === 'text' || type === 'button') && BPS.map(bp => byBp[bp.k].get(o.id)).find(x => x?.bgImage?.url);
      if (icon) { const ic = `o-${scopeKey}-${o.id}-icon`; objs.push({ type: 'bgimage', cls: `o ${ic}`, src: assetFor(slug, icon.bgImage.url), alt: '' });
        for (const bp of BPS) { const ob = byBp[bp.k].get(o.id); const st = startOf(bi, bp); if (!ob?.bgImage?.url || st === null) { rule(`.${ic}`, bp, { display: 'none' }); continue; }
          let [x, y, w, h] = ob.bgImage.box; const bgi = ob.bgImage;
          // contain-fit SVG icons: place the drawn rectangle explicitly (WWS ignores object-position on the layer)
          let vb = bgi.size === 'contain' && decodeURIComponent(bgi.url).match(/viewBox='?"?0 0 ([\d.]+) ([\d.]+)/);
          if (!vb && bgi.size === 'contain' && !/^data:/.test(bgi.url) && bgi.pos && !/^50% 50%$|^center( center)?$/.test(bgi.pos)) { // raster: natural size from the saved file
            try { const f = path.join(SITE, 'public', assetFor(slug, bgi.url)); const o2 = execFileSync('python3', ['-c', 'import sys;from PIL import Image;print(*Image.open(sys.argv[1]).size)', f]).toString().trim().split(' '); vb = [null, o2[0], o2[1]]; } catch {} }
          if (vb) { const k = Math.min(w / +vb[1], h / +vb[2]), dw = +vb[1] * k, dh = +vb[2] * k; const [px, py] = (bgi.pos || '50% 50%').split(' ');
            const off = (t, space) => /%$/.test(t) ? parseFloat(t) / 100 * space : parseFloat(t) || 0; x += off(px, w - dw); y += off(py ?? '50%', h - dh); w = dw; h = dh; }
          rule(`.${ic}`, bp, { display: 'block', position: 'absolute', top: `${y - st}px`, height: `${h}px`, ...horiz(x, w, bp.w), 'z-index': /^-?\d+$/.test(ob.z ?? '') ? ob.z : 5 });
          rule(`.${ic} img`, bp, { width: '100%', height: '100%', 'object-fit': vb ? 'fill' : bgi.size === 'cover' ? 'cover' : 'contain', 'object-position': vb ? undefined : bgi.pos }); } }
      // per-breakpoint geometry + style
      for (const bp of BPS) {
        const ob = byBp[bp.k].get(o.id); const sel = `.${oc}`;
        if (!ob || tops[bp.k] === null) { rule(sel, bp, { display: 'none' }); continue; }
        const [x, y, w, h] = ob.r; const W = bp.w;
        rule(sel, bp, { display: type === 'button' ? 'flex' : 'block', position: 'absolute', top: `${y - startOf(bi, bp)}px`, height: `${h}px`, ...horiz(x, w, W), 'z-index': zFor(o, ob, type, bp), ...decoCss(ob) });
        if (type === 'text' || type === 'button') {
          if (ob.pad) rule(sel, bp, { padding: ob.pad.map(v => v + 'px').join(' '), 'box-sizing': 'border-box' });
          if (ob.vcenter && type === 'text') rule(sel, bp, { display: 'flex', 'flex-direction': 'column', 'justify-content': 'center' });
          else if (ob.vend && type === 'text') rule(sel, bp, { display: 'flex', 'flex-direction': 'column', 'justify-content': 'flex-end' });
          if (type === 'button') { const st = ob.blocks?.[0]?.inner || ob.blocks?.[0]?.st; rule(sel, bp, { ...tcss(st), 'margin-top': undefined, 'margin-bottom': undefined, 'align-items': 'center', 'justify-content': 'center', 'text-decoration': 'none' }); }
          else ob.blocks?.forEach((b, i) => { const s = `${sel} > :nth-child(${i + 1})`;
            if (b.tag === 'img') { rule(s, bp, { 'margin-top': b.st.mt + 'px', 'margin-bottom': b.st.mb + 'px', 'padding-top': b.st.pt ? b.st.pt + 'px' : undefined, 'padding-bottom': b.st.pb ? b.st.pb + 'px' : undefined, 'border-bottom': b.st.bb || undefined, 'text-align': b.st.ta === 'start' ? 'left' : b.st.ta, 'line-height': '0' }); rule(`${s} img`, bp, { display: 'inline-block', width: b.box[2] + 'px', height: b.box[3] + 'px' }); return; }
            rule(s, bp, { ...tcss(b.st), 'padding-left': b.items || b.st.pl ? b.st.pl + 'px' : undefined, 'list-style-type': b.items ? b.st.lst : undefined });
            if (b.inner && (b.inner.fs !== b.st.fs || b.inner.ff !== b.st.ff)) rule(`${s} span, ${s} a`, bp, { 'font-size': b.inner.fs + 'px', 'line-height': b.inner.lh === 'normal' ? 'normal' : b.inner.lh + 'px', ...(b.inner.ff !== b.st.ff ? { 'font-family': fontStack(b.inner.ff), 'font-weight': faceOf(b.inner.ff).weight ?? b.inner.fw } : {}) });
            b.items?.forEach((it, j) => j === 0 && rule(`${s} > li`, bp, { ...tcss(it.st) })); });
          // image blocks laid out several per row (WebWave icon grids): flex-wrap rows with exact horizontal/vertical gaps
          const bl = ob.blocks ?? [];
          if (type === 'text' && bl.length > 1 && bl.every(b => b.tag === 'img' && b.box) && bl.some((b, i) => i && Math.abs(b.box[1] - bl[i - 1].box[1]) <= 2)) {
            rule(sel, bp, { display: 'flex', 'flex-direction': 'row', 'flex-wrap': 'wrap', 'align-content': 'center', 'justify-content': 'flex-start', 'align-items': 'flex-start' });
            bl.forEach((b, i) => { const prev = bl[i - 1], same = prev && Math.abs(b.box[1] - prev.box[1]) <= 2;
              const nextRow = bl.slice(i + 1).find(n => Math.abs(n.box[1] - b.box[1]) > 2); const lastInRow = !bl[i + 1] || Math.abs(bl[i + 1].box[1] - b.box[1]) > 2;
              rule(`${sel} > :nth-child(${i + 1})`, bp, { flex: 'none', width: b.box[2] + 'px', 'margin-left': `${b.box[0] - (same ? prev.box[0] + prev.box[2] : ob.r[0])}px`, 'margin-top': '0px', 'margin-bottom': `${nextRow && lastInRow ? nextRow.box[1] - (b.box[1] + b.box[3]) : 0}px` }); });
          }
        }
        if (type === 'image' || type === 'bgimage' || (type === 'box' && ob.bgImage?.url) || type === 'svg' || type === 'embed' || type === 'native') rule(`${sel} img`, bp, imgFit(ob, type));
        if (type === 'menu') menuCss(sel, bp, ob);
        if (type === 'form') formCss(sel, bp, ob);
      }
    }
    out.bands[bi].objects = objs;
  });
  return out;
}

function hamburger() { const f = path.join(assets, 'menu-bars.svg'); fs.writeFileSync(f, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#444"><rect x="3" y="5" width="18" height="2.5" rx="1"/><rect x="3" y="10.75" width="18" height="2.5" rx="1"/><rect x="3" y="16.5" width="18" height="2.5" rx="1"/></svg>'); return '/assets/menu-bars.svg'; }
// Full-width boxes and images are backgrounds: WWS draws full-width objects in their own layer above the 1024px column,
// so a positive z would cover the column's text. Negative z (same relative order) keeps them behind, as on the source.
// A full-width box/image is a backdrop (drawn behind: WWS paints full-width objects in a layer above the column) only when something
// else sits on it; a lone full-width content image keeps its z.
let overlapsOthers = () => true;
function zFor(o, ob, type, bp) {
  const z = /^-?\d+$/.test(ob.z ?? '') ? +ob.z : (type === 'box' ? 0 : 1);
  const full = ob.r[2] >= bp.w - 2 && ob.r[0] <= 1;
  return full && (type === 'box' || type === 'image' || type === 'bgimage') && overlapsOthers(o.id, ob, bp) ? z - 100000 : z;
}
function imgFit(o, type) {
  const box = o.r;
  if (type === 'svg' || type === 'embed' || type === 'native') return { width: '100%', height: '100%', 'object-fit': 'contain' };
  if (type === 'bgimage' || type === 'box') { const sz = o.bgImage.size; const fit = sz === 'cover' ? 'cover' : sz === 'contain' ? 'contain' : sz.includes('100%') ? 'fill' : 'none';
    return { width: '100%', height: '100%', 'object-fit': fit === 'none' ? 'contain' : fit, 'object-position': o.bgImage.pos, ...(type === 'box' ? { position: 'absolute', inset: '0' } : {}) }; }
  const [ix, iy, iw, ih] = o.img.box, [nw, nh] = o.img.natural;
  if (!nw || !nh) return { width: '100%', height: '100%', 'object-fit': 'cover' };
  const sx = iw / nw, sy = ih / nh;
  if (Math.abs(sx - sy) / Math.max(sx, sy) > 0.03) return { width: '100%', height: '100%', 'object-fit': 'fill' };
  const covers = iw >= box[2] - 1 && ih >= box[3] - 1;
  const pos = (off, extra) => (extra > 0.5 ? `${Math.round(Math.min(100, Math.max(0, (-off / extra) * 100)) * 10) / 10}%` : '50%');
  if (covers) return { width: '100%', height: '100%', 'object-fit': 'cover', 'object-position': `${pos(ix - box[0], iw - box[2])} ${pos(iy - box[1], ih - box[3])}` };
  return { width: '100%', height: '100%', 'object-fit': 'contain', 'object-position': `${Math.round(((ix - box[0]) / Math.max(1, box[2] - iw)) * 100) || 50}% ${Math.round(((iy - box[1]) / Math.max(1, box[3] - ih)) * 100) || 50}%` };
}
function menuCss(sel, bp, o) {
  const its = o.menu.items.filter(i => i.level === 0); const vis = its.filter(i => i.vis);
  if (!vis.length || o.menu.mobile) { rule(`${sel} .menu-links`, bp, { display: 'none' }); rule(`${sel} .menu-icon`, bp, { display: 'block', width: '100%', height: '100%' }); return; }
  rule(`${sel} .menu-icon`, bp, { display: 'none' });
  const count = {}; vis.forEach(i => count[i.st.c] = (count[i.st.c] || 0) + 1); const base = Object.entries(count).sort((p, q) => q[1] - p[1])[0][0];
  const odd = vis.find(i => i.st.c !== base); const st = vis.find(i => i.st.c === base).st;
  if (vis.length > 1 && vis[1].box[1] >= vis[0].box[1] + vis[0].box[3] - 2 && Math.abs(vis[1].box[0] - vis[0].box[0]) < 4) { // vertical list (e.g. footer links)
    const vgap = Math.max(0, vis[1].box[1] - (vis[0].box[1] + vis[0].box[3])); const lpad = Math.max(0, Math.round((vis[0].tbox?.[0] ?? vis[0].box[0]) - vis[0].box[0]));
    rule(`${sel} .menu-links`, bp, { display: 'flex', 'flex-direction': 'column', height: '100%', 'align-items': 'flex-start', 'justify-content': 'flex-start', gap: `${vgap}px` });
    rule(`${sel} .menu-links a`, bp, { ...tcss(st), 'margin-top': '0', 'margin-bottom': '0', 'text-decoration': 'none', padding: `0 0 0 ${lpad}px`, 'white-space': 'nowrap', 'background-color': vis[0].bg !== 'rgba(0, 0, 0, 0)' ? vis[0].bg : undefined });
    if (odd) rule(`${sel} .menu-links a[aria-current=page]`, bp, { color: odd.st.c }); return; }
  // captured pages: space the items by their glyphs (link boxes often touch and carry the spacing as padding)
  const gb = i => (marked ? i.tbox : i.box); const gap = vis.length > 1 ? gb(vis[1])[0] - (gb(vis[0])[0] + gb(vis[0])[2]) : 0; const padX = marked ? 0 : Math.max(0, Math.round((vis[0].box[2] - (vis[0].tbox?.[2] ?? vis[0].box[2])) / 2));
  const just = Math.abs((vis.at(-1).box[0] + vis.at(-1).box[2]) - (o.r[0] + o.r[2])) < 4 ? 'flex-end' : Math.abs(vis[0].box[0] - o.r[0]) < 4 ? 'flex-start' : 'center';
  rule(`${sel} .menu-links`, bp, { display: 'flex', height: '100%', 'align-items': 'center', 'justify-content': just, gap: `${Math.max(0, gap)}px` });
  rule(`${sel} .menu-links a`, bp, { ...tcss(st), 'margin-top': '0', 'margin-bottom': '0', 'text-decoration': 'none', padding: `0 ${padX}px`, 'white-space': 'nowrap', 'background-color': vis[0].bg !== 'rgba(0, 0, 0, 0)' ? vis[0].bg : undefined });
  if (odd) rule(`${sel} .menu-links a[aria-current=page]`, bp, { color: odd.st.c });
}
const textWidthGuess = i => Math.min(i.box[2], Math.round(i.label.length * i.st.fs * 0.5));
function formCss(sel, bp, o) {
  const at = (b, extra = {}) => ({ position: 'absolute', left: `${b.box[0] - o.r[0]}px`, top: `${b.box[1] - o.r[1]}px`, width: `${b.box[2]}px`, height: `${b.box[3]}px`, margin: '0', 'box-sizing': 'border-box', ...extra });
  const look = b => ({ 'background-color': b.bg, 'border-width': b.bw, 'border-style': b.bs, 'border-color': b.bc, 'border-radius': b.br, padding: b.pad.map(v => v + 'px').join(' '), ...tcss(b.st), 'margin-top': '0', 'margin-bottom': '0' });
  rule(sel, bp, { 'background-color': 'transparent', 'border-width': '0', 'box-shadow': 'none' });
  o.form.fields.forEach((f, i) => { rule(`${sel} .ff-${i}`, bp, at(f.field, look(f.field))); if (f.labelBox) rule(`${sel} .fl-${i}`, bp, at(f.labelBox, { ...tcss(f.labelBox.st), 'margin-top': '0', 'margin-bottom': '0', display: 'block' })); else rule(`${sel} .fl-${i}`, bp, { display: 'none' }); });
  if (o.form.submitBox) rule(`${sel} .fs`, bp, at(o.form.submitBox, { ...look(o.form.submitBox), display: 'flex', 'align-items': 'center', 'justify-content': 'center', cursor: 'pointer' }));
}
function posterFor(slug, o) {
  // screenshot of the live embed taken by the dump (desktop width), else the pipeline's page capture, else a neutral placeholder
  // crop of the cached source screenshot (compare.mjs --sourceOnly): shows the map the way a visitor sees it
  const shot = path.join(SITE, 'recreation/shots', `${slug === 'home' ? 'home' : slug}-1440.png`); const bx = dumps[slug][1440].objects.find(x => x.id === o.id)?.iframe?.box;
  if (bx && fs.existsSync(shot)) { try { const { PNG } = createRequire(new URL('../../../wws-recreation-pipeline/package.json', import.meta.url))('pngjs'); const A = PNG.sync.read(fs.readFileSync(shot)); const [x, y, w, h] = bx; const W = Math.min(w, A.width - x), H = Math.min(h, A.height - y);
    const B = new PNG({ width: W, height: H }); PNG.bitblt(A, B, x, y, W, H, 0, 0); const n = `map-${slug}-${o.id}.png`; fs.writeFileSync(path.join(assets, n), PNG.sync.write(B)); return '/assets/' + n; } catch {} }
  const ds = path.join(dumpDir, slug, 'img'); const hit = (dumps[slug][1440].objects.find(x => x.id === o.id)?.iframe?.poster);
  if (hit && fs.existsSync(path.join(ds, hit))) { const n = `map-${slug}-${o.id}.png`; fs.copyFileSync(path.join(ds, hit), path.join(assets, n)); return '/assets/' + n; }
  const src = path.join(SITE, 'recreation/source/pages', slug, 'desktop.png'); if (fs.existsSync(src)) return `/assets/map-${slug}.png`;
  const n = `map-${slug}-${o.id}.svg`; fs.writeFileSync(path.join(assets, n), '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400"><rect width="600" height="400" fill="#e5e3df"/><text x="300" y="205" font-family="Arial" font-size="22" fill="#666" text-anchor="middle">Map</text></svg>'); return '/assets/' + n;
}

// ---------- assemble ----------
const homeSlug = dumps.home ? 'home' : slugs[0];
const header = buildScope('h', homeSlug, o => headerIds.has(o.id), 'single');
const footer = buildScope('f', homeSlug, o => footerIds.has(o.id), 'single');
const content = { site: { name: home[1440].title.split('|').pop().trim(), header: [...(header.bands[0]?.objects ?? [])].sort((a, b) => (a.type === 'menu') - (b.type === 'menu')), // menu last in DOM order: WWS's mobile snapshot throws when the first node is only hidden menu text (collectSnapshot flush())
     footer: footer.bands[0]?.objects ?? [], fonts: home[1440].fonts }, pageContent: {} };
const scopeH = (scope, slug) => Object.fromEntries(BPS.map(bp => { const objs = scope.bands[0]?.members.map(x => dumps[slug][bp.w].objects.find(o => o.id === x.o.id)).filter(Boolean) ?? []; return [bp.k, objs.length ? [Math.min(...objs.map(o => o.r[1])), Math.max(...objs.map(o => o.r[1] + o.r[3]))] : [0, 0]]; }));
const hdrRange = scopeH(header, homeSlug);
for (const bp of BPS) rule('.site-header', bp, { position: 'relative', height: `${hdrRange[bp.k][1]}px` });
for (const slug of slugs) {
  const d = dumps[slug];
  const ftr = scopeH(footer, slug);
  const frame = { hdr: Object.fromEntries(BPS.map(bp => [bp.k, hdrRange[bp.k][1]])), foot: Object.fromEntries(BPS.map(bp => [bp.k, ftr[bp.k][0] || d[bp.w].pageH])) };
  const key = slug.replace(/[^a-z0-9]/gi, '');
  if (d[1440].bodyBg !== home[1440].bodyBg) for (const bp of BPS) rule(`body.page-${key}`, bp, { 'background-color': d[1440].bodyBg === 'rgba(0, 0, 0, 0)' ? '#fff' : d[1440].bodyBg });
  const page = buildScope(key, slug, o => !headerIds.has(o.id) && !footerIds.has(o.id) && !(marked && /^[hf]-/.test(o.id)), 'bands', frame);
  for (const bp of BPS) rule(`.site-footer.f-${key}`, bp, { height: `${d[bp.w].pageH - frame.foot[bp.k]}px` });
  content.pageContent[route(slug)] = { key, bodyClass: `page-${key}`, footerClass: `site-footer f-${key}`, seo: { title: d[1440].title, description: d[1440].description, canonical: ORIGIN + route(slug) }, sections: page.bands.map(b => ({ cls: `band ${b.cls}`, objects: b.objects })) };
}
for (const bp of BPS) rule('.site-footer', bp, { position: 'relative' });
// first band's padding-top must not double count: bands are positioned relative to their own top
const gf = [...usedFaces].map(([fam, set]) => `family=${fam.replace(/ /g, '+')}:ital,wght@${[...set].sort().join(';')}`);
if (gf.length) content.site.fonts = [...new Set([...(content.site.fonts || []), `https://fonts.googleapis.com/css2?${gf.join('&')}&display=swap`])];
fs.writeFileSync(path.join(SITE, 'src/cms/content.json'), JSON.stringify(content, null, 2));
fs.writeFileSync(path.join(SITE, 'recreation/native.json'), JSON.stringify(native));
const bodyBg = home[1440].bodyBg;
let out = `/* Generated from the live WebWave site's measured layout (webwave-to-astro.mjs). Layout only; copy lives in src/cms/content.json. */\n`;
out += `*{box-sizing:border-box}body{margin:0;background:${bodyBg === 'rgba(0, 0, 0, 0)' ? '#fff' : bodyBg};font-family:Arial,Helvetica,sans-serif;overflow-x:hidden}.o p,.o h1,.o h2,.o h3,.o h4,.o h5,.o h6,.o ul,.o ol{margin:0}.o a{color:inherit}.o img{display:block}.band,.site-header,.site-footer{width:100%;overflow:visible}.band-header,.band-footer{height:100%}.menu-icon{display:none;background:none;border:0;padding:0;cursor:pointer}\n`;
// --scale-desktop=1.25: WWS draws its 1024px desktop column scaled up to the window (pageStyling.desktopScaleCap 1.25).
// The source's ~1200px desktop is therefore emitted at 1/scale so that WWS's ×1.25 brings it back to the source size.
const DS = a['scale-desktop'] ? 1 / +a['scale-desktop'] : 1;
const scalePx = t => t.replace(/(-?\d+(?:\.\d+)?)px/g, (_, n) => `${Math.round(+n * DS * 100) / 100}px`);
for (const bp of BPS) { const lines = css.filter(c => c.bp === bp.k).map(c => (bp.k === 'd' && DS !== 1 ? scalePx(c.text) : c.text)).join('\n'); out += bp.mq ? `@media ${bp.mq}{\n${lines}\n}\n` : lines + '\n'; }
fs.mkdirSync(path.join(SITE, 'src/styles'), { recursive: true }); fs.writeFileSync(path.join(SITE, 'src/styles/layout.css'), out);
fs.mkdirSync(path.join(SITE, 'src/cms'), { recursive: true }); fs.writeFileSync(path.join(SITE, 'src/cms/content.json'), JSON.stringify(content, null, 2));
console.log(JSON.stringify({ pages: Object.keys(content.pageContent), header: content.site.header.length, footer: content.site.footer.length, bands: Object.fromEntries(Object.entries(content.pageContent).map(([k, v]) => [k, v.sections.length])), cssRules: css.length }));
