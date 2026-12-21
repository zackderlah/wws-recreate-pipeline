#!/usr/bin/env node
// Dump a WebWave page: every visible .w-object (geometry, computed style, structured content) at each width, and download its images.
// usage: node webwave-dump.mjs --url=<page> --out=<dir> [--widths=1440,1024,768,390]
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import fs0 from 'node:fs';
import { createRequire } from 'node:module';
const req = createRequire(new URL('../../../wws-recreation-pipeline/package.json', import.meta.url));
const { chromium } = req('playwright');
const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return [m[1], m[2]]; }));
const widths = (a.widths ?? '1440,1024,768,390').split(',').map(Number);
await fs.mkdir(path.join(a.out, 'img'), { recursive: true });
import { installReplay, installCdn } from './replay.mjs';
const b = await chromium.launch(); const urls = new Set(); const result = { url: a.url };

function collect() {
  const px = v => Math.round(parseFloat(v) || 0);
  const vis = el => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0.01 && r.width > 1 && r.height > 1; };
  const bgUrl = s => (s.backgroundImage.match(/url\("?([^")]+)"?\)/) || [])[1];
  const clear = c => !c || c === 'rgba(0, 0, 0, 0)' || c === 'transparent';
  const R = el => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y + scrollY), Math.round(r.width), Math.round(r.height)]; };
  const tstyle = e => { const t = getComputedStyle(e); return { ff: t.fontFamily, fs: px(t.fontSize), lh: t.lineHeight === 'normal' ? 'normal' : px(t.lineHeight), fw: t.fontWeight, fst: t.fontStyle, c: t.color, ta: t.textAlign, td: t.textDecorationLine, tt: t.textTransform, ls: t.letterSpacing, mt: px(t.marginTop), mb: px(t.marginBottom), pl: px(t.paddingLeft), ml: px(t.marginLeft), lst: t.listStyleType, pt: px(t.paddingTop), pb: px(t.paddingBottom), bt: px(t.borderTopWidth) ? `${t.borderTopWidth} ${t.borderTopStyle} ${t.borderTopColor}` : null, bb: px(t.borderBottomWidth) ? `${t.borderBottomWidth} ${t.borderBottomStyle} ${t.borderBottomColor}` : null }; };
  // structured rich text: blocks of runs
  const runs = (node, fmt = {}) => { const out = []; for (const n of node.childNodes) {
      if (n.nodeType === 3) { const t = n.textContent.replace(/[​]/g, '').replace(/\s+/g, ' '); if (t) out.push({ t, ...fmt }); continue; }
      if (n.nodeType !== 1 || !vis(n) && n.tagName !== 'BR') continue;
      if (n.tagName === 'BR') { out.push({ br: true }); continue; }
      const f = { ...fmt }; if (n.tagName === 'A') { f.href = n.getAttribute('href'); f.target = n.getAttribute('target') || undefined; if (getComputedStyle(n).textDecorationLine.includes('underline')) f.u = true; }
      const s = getComputedStyle(n); if (+s.fontWeight >= 600) f.b = true; if (s.fontStyle === 'italic') f.i = true; if (s.textDecorationLine.includes('underline') && n.tagName !== 'A') f.u = true;
      if (n !== node && getComputedStyle(n.parentElement).color !== s.color) f.c = s.color;
      out.push(...runs(n, f)); } return out; };
  const blocks = root => { const out = []; const walk = el => { for (const c of el.children) { if (!vis(c)) continue;
        if (c.tagName === 'svg' || c.tagName === 'IMG' || (c.querySelector('svg,img') && !c.innerText.trim())) { const g = c.tagName === 'svg' || c.tagName === 'IMG' ? c : c.querySelector('svg,img'); out.push({ tag: 'img', svg: g.tagName === 'svg' ? g.outerHTML : null, src: g.tagName === 'IMG' ? g.currentSrc || g.src : null, fill: getComputedStyle(g).fill, color: getComputedStyle(g).color, box: R(g), st: tstyle(c) }); continue; }
        if (/^(H[1-6]|P)$/.test(c.tagName)) out.push({ tag: c.tagName.toLowerCase(), runs: runs(c), st: tstyle(c), inner: c.querySelector('span,a,strong,b') ? tstyle(c.querySelector('span,a,strong,b')) : null });
        else if (/^(UL|OL)$/.test(c.tagName)) out.push({ tag: c.tagName.toLowerCase(), st: tstyle(c), items: [...c.children].filter(vis).map(li => ({ runs: runs(li), st: tstyle(li) })) });
        else if (c.tagName === 'DIV' || c.tagName === 'SPAN' && c.querySelector('p,h1,h2,h3,ul')) walk(c);
        else out.push({ tag: 'p', runs: runs(c), st: tstyle(c) }); } }; walk(root);
    if (!out.length && root.innerText.trim()) out.push({ tag: 'p', runs: runs(root), st: tstyle(root) }); return out; };
  const objs = [];
  for (const el of document.querySelectorAll('.w-object')) {
    if (!vis(el)) continue;
    const cls = [...el.classList]; const o = { id: el.id, cls: cls.join(' '), r: R(el), parent: el.parentElement.closest('.w-object')?.id || null, z: getComputedStyle(el).zIndex };
    o.isGroup = cls.includes('group'); o.isSection = cls.includes('WSection'); o.isFooter = cls.includes('ww_footer') || !!el.closest('.ww_footer');
    const all = [el, ...el.querySelectorAll('*')];
    // decoration: first non-transparent bg / border / shadow inside the object (not inside nested w-objects)
    const own = all.filter(e => e === el || e.closest('.w-object') === el);
    const deco = own.find(e => !clear(getComputedStyle(e).backgroundColor) && R(e)[2] >= R(el)[2] - 2);
    if (deco) o.bg = getComputedStyle(deco).backgroundColor;
    const bd = own.find(e => px(getComputedStyle(e).borderTopWidth) > 0 || px(getComputedStyle(e).borderLeftWidth) > 0);
    if (bd) { const s = getComputedStyle(bd); o.border = { w: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth].map(px), c: s.borderTopColor !== 'rgba(0, 0, 0, 0)' ? s.borderTopColor : s.borderLeftColor, st: s.borderTopStyle !== 'none' ? s.borderTopStyle : s.borderLeftStyle }; }
    const rad = own.map(e => getComputedStyle(e).borderTopLeftRadius).find(v => px(v) > 0); if (rad) o.radius = rad;
    const sh = own.map(e => getComputedStyle(e).boxShadow).find(v => v && v !== 'none'); if (sh) o.shadow = sh;
    const gEl = own.find(e => getComputedStyle(e).backgroundImage.includes('gradient')); if (gEl) o.bgGrad = getComputedStyle(gEl).backgroundImage;
    const bgEl = own.find(e => bgUrl(getComputedStyle(e))); if (bgEl) { const s = getComputedStyle(bgEl); o.bgImage = { url: bgUrl(s), size: s.backgroundSize, pos: s.backgroundPosition, rep: s.backgroundRepeat, att: s.backgroundAttachment, box: R(bgEl) }; }
    if (o.isGroup || o.isSection) { objs.push(o); continue; }
    const img = own.find(e => e.tagName === 'IMG' && vis(e) && !e.src.startsWith('data:image/gif'));
    if (img) { o.img = { src: img.currentSrc || img.src, alt: img.alt, box: R(img), natural: [img.naturalWidth, img.naturalHeight], fit: getComputedStyle(img).objectFit, pos: getComputedStyle(img).objectPosition }; }
    const svg = own.find(e => e.tagName === 'svg' && vis(e)); if (svg && !img) { o.svg = svg.outerHTML; o.svgColor = getComputedStyle(svg).fill; o.svgBox = R(svg); }
    const ifr = el.querySelector('iframe'); if (ifr) o.iframe = { src: ifr.src, box: R(ifr) };
    const menu = el.querySelector('nav, .menu, ul.menuList') || (el.querySelectorAll('a').length >= 3 && !el.querySelector('.wwTextContent') ? el : null);
    if ([...el.querySelectorAll('a')].filter(x => x.textContent.trim()).length >= 2 && (menu && cls.some(c => /menu/i.test(c)) || (menu && el.querySelectorAll('a').length >= 3 && !el.querySelector('.wwTextContent')))) {
      const deep = x => { let e = x; while (e.children.length === 1 && e.firstElementChild.textContent.trim() === x.textContent.trim()) e = e.firstElementChild; return e; };
      const items = [...el.querySelectorAll('a')].filter(x => x.textContent.trim()).map(x => ({ label: x.textContent.trim(), href: x.getAttribute('href'), level: x.closest('ul ul') ? 1 : 0, vis: vis(x), st: tstyle(deep(x)), box: R(x), tbox: R(deep(x)), bg: getComputedStyle(x).backgroundColor }));
      o.menu = { items, mobile: cls.includes('mobileMenu') || !items.some(i => i.vis), iconColor: o.img ? null : null };
      const icon = own.find(e => bgUrl(getComputedStyle(e))?.startsWith('data:image/svg')) || own.find(e => e.tagName === 'IMG' && e.src.startsWith('data:image/svg'));
      if (icon) o.menu.icon = icon.tagName === 'IMG' ? icon.src : bgUrl(getComputedStyle(icon));
      const bar = own.find(e => e.tagName === 'A' && vis(e)); if (bar) { o.menu.itemBg = getComputedStyle(bar).backgroundColor; o.menu.pad = getComputedStyle(bar).padding; }
      const act = [...el.querySelectorAll('a')].find(x => x.closest('.active,.ww_menu_active,.selected') || x.getAttribute('href') === location.pathname); if (act) o.menu.activeColor = getComputedStyle(act).color;
      objs.push(o); continue;
    }
    const form = el.querySelector('form, .ww_form_frame'); if (form) { const styled = e => [e, ...e.querySelectorAll('*')].find(x => !clear(getComputedStyle(x).backgroundColor) || px(getComputedStyle(x).borderTopWidth) > 0) || e;
      const box = (e0) => { const e = styled(e0); const s = getComputedStyle(e); const tx = [...e0.querySelectorAll('*')].find(x => x.children.length === 0 && x.textContent.trim()) || e0; return { box: R(e)[2] > 4 && R(e)[3] > 4 ? R(e) : R(e0), bg: s.backgroundColor, bw: s.borderTopWidth, bc: s.borderTopColor, bs: s.borderTopStyle, br: s.borderTopLeftRadius, st: tstyle(tx), pad: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(px) }; };
      o.form = { fields: [...form.querySelectorAll('input,textarea,select')].filter(f => f.type !== 'hidden' && vis(f)).map(f => { const row = f.closest('tr,.ww_form_item') || f.parentElement; const lab = row?.querySelector('.text_content, label:not(:has(input,textarea,select))'); const vf = f.closest('.ww_form_input_wrapper') || f;
        return { tag: f.tagName.toLowerCase(), type: f.type, label: f.closest('[label]')?.getAttribute('label') || lab?.textContent.trim() || f.placeholder || f.name, req: f.closest('[data-required]')?.dataset.required === 'true', options: f.tagName === 'SELECT' ? [...f.options].map(x => x.text) : undefined, field: box(vf), labelBox: lab && vis(lab) ? box(lab) : null }; }),
        submitBox: (() => { const sb = form.querySelector('.ww_submit_button_wrapper, button, input[type=submit]'); return sb && vis(sb) ? box(sb) : null; })(), submit: form.querySelector('.ww_submit_button_content .ww_normal_text, button, input[type=submit]')?.textContent?.trim() || 'Send', st: tstyle(form) }; objs.push(o); continue; }
    // lightbox galleries: every item is an image plus a caption; emit them as separate image/text objects (ids <id>__iN / <id>__tN)
    if (el.dataset.elementType === 'lightbox') {
      el.querySelectorAll('.lightbox_wrapper').forEach((w, n) => { const im = w.querySelector('img'); const cap = w.querySelector('.lightbox_title'); if (!im || !vis(im)) return;
        const ib = R(im); objs.push({ id: `${el.id}__i${n}`, cls: 'w-object ww_element', r: ib, parent: o.parent, z: o.z, isGroup: false, isSection: false, isFooter: o.isFooter, img: { src: im.currentSrc || im.src, alt: im.title || '', box: ib, natural: [im.naturalWidth, im.naturalHeight], fit: 'fill', pos: '50% 50%' } });
        if (cap && cap.innerText.trim() && vis(cap)) { const cb = R(cap), cs = getComputedStyle(cap); objs.push({ id: `${el.id}__t${n}`, cls: 'w-object ww_element', r: cb, parent: o.parent, z: o.z, isGroup: false, isSection: false, isFooter: o.isFooter, blocks: [{ tag: 'p', runs: runs(cap), st: tstyle(cap) }], pad: [0, 0, 0, 0], vcenter: false, textBox: cb }); } });
      continue; }
    const txt = own.find(e => e.classList.contains('wwTextContent') || e.classList.contains('text_content')) || (el.innerText.trim() ? el : null);
    if (txt && txt.innerText.trim()) {
      o.blocks = blocks(txt.querySelector('.ww_inner_element_content') || txt);
      const box = own.find(e => e.classList.contains('ww_inner_element_content')) || txt; const s = getComputedStyle(box);
      o.pad = [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(px);
      const flexParent = own.find(e => getComputedStyle(e).display.includes('flex') && getComputedStyle(e).alignItems === 'center' || getComputedStyle(e).display === 'table-cell' && getComputedStyle(e).verticalAlign === 'middle');
      o.vcenter = !!flexParent; o.textBox = R(txt);
      // text sitting at the bottom of its object (table-cell vertical-align:bottom etc.): measured from the rendered text, not the CSS
      if (!o.vcenter) { try { const rg = document.createRange(); rg.selectNodeContents(txt.querySelector('.ww_inner_element_content') || txt); const rr = rg.getBoundingClientRect(), er = el.getBoundingClientRect(); const gapTop = rr.top - er.top, gapBot = er.bottom - rr.bottom; if (rr.height > 0 && gapTop > gapBot + 10 && gapBot >= -1 && gapBot < 26 && rr.top >= er.top - 1 && rr.height <= er.height * 0.6) { o.vend = true; o.textRect = [Math.round(er.left), Math.round(rr.top + scrollY), Math.round(er.width), Math.round(rr.height)]; } } catch {} }
    }
    const links = [...new Set(all.filter(e => e.tagName === 'A' && e.getAttribute('href')).map(e => e.getAttribute('href')))]; if (links.length) { o.links = links; const aEl = all.find(e => e.tagName === 'A' && e.getAttribute('href')); const norm = t => (t || '').replace(/\s+/g, ' ').trim(); o.wholeLink = links.length === 1 && !!aEl && norm(aEl.textContent) !== '' && norm(aEl.textContent) === norm(el.innerText); }
    const lt = all.find(e => e.tagName === 'A' && e.getAttribute('target')); if (lt) o.target = lt.getAttribute('target');
    objs.push(o);
  }
  const fonts = [...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.href).filter(h => /fonts\.googleapis|fonts\.bunny|typekit/.test(h));
  return { W: innerWidth, pageH: document.documentElement.scrollHeight, title: document.title, description: document.querySelector('meta[name=description]')?.content || '', fonts, bodyBg: getComputedStyle(document.body).backgroundColor, objects: objs };
}

async function hoverPass(p) {
  // WebWave button hover states (bg / text swap): record what changes so the importer step can rebuild it as a hover button
  result.hovers = [];
    const ids = await p.evaluate(() => [...document.querySelectorAll('.w-object[data-element-type="button"]')].map(e => e.id));
    const read = id => p.evaluate(id => { const e = document.getElementById(id); const c = e.querySelector('.ww_button_content'); const cs = getComputedStyle(c); const pe = e.querySelector('p'); return { text: e.innerText.replace(/\s+/g, ' ').trim(), bg: cs.backgroundColor, bgImage: cs.backgroundImage !== 'none', color: pe ? getComputedStyle(pe).color : cs.color, href: e.querySelector('a')?.getAttribute('href') || null }; }, id);
    for (const id of ids) { try { const loc = p.locator(`[id="${id}"]`); if (!(await loc.isVisible())) continue; await p.evaluate(id => document.getElementById(id).scrollIntoView({ block: 'center' }), id); await p.mouse.move(2, 2); await p.waitForTimeout(700); const before = await read(id); const bb = await loc.boundingBox();
        await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await p.waitForTimeout(400);
        await p.evaluate(id => { const e = document.getElementById(id); for (const t of ['mouseover', 'mouseenter', 'pointerover', 'pointerenter']) { e.dispatchEvent(new MouseEvent(t, { bubbles: t.endsWith('over') })); e.firstElementChild.dispatchEvent(new MouseEvent(t, { bubbles: t.endsWith('over') })); } }, id); await p.waitForTimeout(600); const after = await read(id); await p.mouse.move(2, 2); await p.waitForTimeout(200);
        if (process.env.DBG) console.error('HOVER', id, JSON.stringify([before.text.slice(0,16), after.text.slice(0,16), before.bg, after.bg])); if (after.text !== before.text || after.bg !== before.bg || after.bgImage !== before.bgImage) result.hovers.push({ id, before, after, rect: await p.evaluate(id => { const r = document.getElementById(id).getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y + scrollY), Math.round(r.width), Math.round(r.height)]; }, id) }); } catch (e) { if (process.env.DBG) console.error('HERR', id, String(e).slice(0, 160)); } }
}

for (const w of widths) {
  const p = await b.newPage({ viewport: { width: w, height: 900 } });
  if (a.replay) await installReplay(p, { origin: new URL(a.url).origin, domFile: a.replay });
  else if (a.cdn) await installCdn(p, { origin: new URL(a.url).origin, cdn: a.cdn });
  if (a.pause) await new Promise(r => setTimeout(r, +a.pause));
  for (let t = 0; ; t++) { try { await p.goto(a.url, { waitUntil: 'domcontentloaded', timeout: 60000 }); break; } catch (e) { if (t >= 5) throw e; await new Promise(r => setTimeout(r, 30000)); } } await p.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
  await p.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 300) { scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); } scrollTo(0, 0); });
  // scroll-reveal elements (class ww_animated) start hidden and show once scrolled into view: treat them as shown
  await p.waitForTimeout(1200);
  await p.evaluate(() => document.querySelectorAll('.ww_animated').forEach(e => { e.style.visibility = 'visible'; }));
  result[w] = await p.evaluate(collect);
  // embedded maps/iframes can't be re-created offline: keep a screenshot of each as its poster image
  for (const o of result[w].objects) if (o.iframe) { try { const f = `poster-${o.id}-${w}.png`; const loc = p.locator(`[id="${o.id}"]`); await loc.scrollIntoViewIfNeeded(); await p.waitForTimeout(2500); await loc.screenshot({ path: path.join(a.out, 'img', f), timeout: 15000 }); o.iframe.poster = f; } catch {} }
  for (const o of result[w].objects) for (const u of [o.img?.src, o.bgImage?.url]) if (u && !u.startsWith('data:')) urls.add(u);
  if (w === widths[0]) { // hover states on a fresh page: the forced scroll-reveal visibility above stops the page's hover script reacting
    const p2 = await b.newPage({ viewport: { width: w, height: 900 } });
    if (a.replay) await installReplay(p2, { origin: new URL(a.url).origin, domFile: a.replay }); else if (a.cdn) await installCdn(p2, { origin: new URL(a.url).origin, cdn: a.cdn });
    try { await p2.goto(a.url, { waitUntil: 'domcontentloaded', timeout: 60000 }); await p2.waitForLoadState('load', { timeout: 20000 }).catch(() => {}); await p2.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {}); await p2.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 300) { scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); } scrollTo(0, 0); }); await p2.waitForTimeout(1200); await hoverPass(p2); } catch (e) { if (process.env.DBG) console.error('P2ERR', String(e).slice(0, 200)); }
    await p2.close(); }
  await p.close();
}
const images = {};
for (const u of urls) {
  try { let fu = u; if (a.replay || a.cdn) { const cdn = a.cdn || (fs0.readFileSync(a.replay, 'utf8').match(/https:\/\/[a-z0-9-]+\.kxcdn\.com/) || [])[0]; const x = new URL(u); if (cdn && x.origin === new URL(a.url).origin) fu = cdn + x.pathname; }
    const r = await fetch(fu); if (!r.ok) continue; const buf = Buffer.from(await r.arrayBuffer());
    const base = decodeURIComponent(new URL(u).pathname.split('/').pop()).replace(/[^A-Za-z0-9._-]/g, '-');
    const name = `${crypto.createHash('sha1').update(u).digest('hex').slice(0, 6)}-${base}`;
    await fs.writeFile(path.join(a.out, 'img', name), buf); images[u] = name; } catch {}
}
result.images = images;
await fs.writeFile(path.join(a.out, 'dump.json'), JSON.stringify(result));
await b.close();
console.log(`${a.url}: ${widths.map(w => `${w}:${result[w].objects.length}o/${result[w].pageH}px`).join(' ')} img=${Object.keys(images).length}`);
