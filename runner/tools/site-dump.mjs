#!/usr/bin/env node
// Dump a page from any site (Weebly, WordPress, hand-built ...) in the same shape as webwave-dump.mjs, so webwave-to-astro.mjs,
// site-check and compare can use it unchanged. WebWave keeps its own dumper.
// usage: node site-dump.mjs --url=<page> --out=<dir> [--base=<site root url>] [--widths=1440,1024,768,390] [--pause=ms]
// Objects are found by walking the DOM: backgrounds become boxes; text, images, icons, buttons, embeds and forms become leaf
// objects. Ids come from the DOM path, so they match across widths (and across pages for the header and footer).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { findWidgets } from './widgets.mjs';
const req = createRequire(new URL('../../../wws-recreation-pipeline/package.json', import.meta.url));
const { chromium } = req('playwright');
const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return [m[1], m[2]]; }));
const widths = (a.widths ?? '1440,1024,768,390').split(',').map(Number);
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
await fs.mkdir(path.join(a.out, 'img'), { recursive: true });

// The source HTML holds the whole menu, including items Weebly's script later folds into "more..." or a dropdown.
const rawHtml = await (await fetch(a.url, { headers: { 'user-agent': UA } })).text();

function collect({ rawHtml, siteRoot }) {
  const px = v => Math.round(parseFloat(v) || 0);
  const vis = el => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0.01 && r.width > 1 && r.height > 1; };
  const clear = c => !c || c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c);
  const R = el => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y + scrollY), Math.round(r.width), Math.round(r.height)]; };
  const srOnly = el => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.position === 'absolute' && (r.width <= 1 || r.height <= 1 || s.clip !== 'auto' || s.clipPath === 'inset(50%)'); };
  const bgUrl = s => (s.backgroundImage.match(/url\("?([^")]+)"?\)/) || [])[1];
  const clean = t => t.replace(/[​﻿]/g, '').replace(/\s+/g, ' ');
  // one route per page: /contact.html -> /contact, /index.html -> /, /a/b -> /a-b (the generator's routes are flat)
  const local = h => { if (!h || /^(#|tel:|mailto:|javascript:)/i.test(h)) return h || null; let u; try { u = new URL(h, location.href); } catch { return h; }
    if (u.host.replace(/^www\./, '') !== location.host.replace(/^www\./, '') || /^\/(uploads|files)\//.test(u.pathname)) return u.href;
    const root = new URL(siteRoot || '/', location.href).pathname.replace(/\/$/, ''); if (root && u.pathname !== root && !u.pathname.startsWith(root + '/')) return u.href;
    const p = u.pathname.slice(root.length).replace(/\.(html?|php)$/, '').replace(/\/index$/, '').replace(/^\/index$/, '').replace(/^\/|\/$/g, ''); return '/' + p.split('/').join('-') + u.hash; };
  // Adobe Fonts (brandon-grotesque) is licensed to the source site only; Montserrat is the closest of the site's own fonts.
  const font = ff => (/brandon-grotesque/i.test(ff) ? 'Montserrat, sans-serif' : ff);
  const tstyle = e => { const t = getComputedStyle(e); return { ff: font(t.fontFamily), fs: px(t.fontSize), lh: t.lineHeight === 'normal' ? 'normal' : px(t.lineHeight), fw: t.fontWeight, fst: t.fontStyle, c: t.color, ta: t.textAlign, td: t.textDecorationLine, tt: t.textTransform, ls: t.letterSpacing, mt: 0, mb: 0, pl: 0, ml: 0, lst: t.listStyleType, pt: 0, pb: 0, bt: null, bb: null }; };
  const firstText = el => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (clean(n.textContent).trim()) return n.parentElement; return el; };
  // font from the element that actually holds the first text (Weebly wraps it in <font>/<span>), alignment from the block
  const blockStyle = el => ({ ...tstyle(firstText(el)), ta: getComputedStyle(el).textAlign });
  const runs = (node, fmt = {}) => { const out = []; for (const n of node.childNodes) {
      if (n.nodeType === 3) { const t = clean(n.textContent); if (t) out.push({ t, c: getComputedStyle(node).color, ...fmt, el: node }); continue; }
      if (n.nodeType !== 1) continue;
      if (n.tagName === 'BR') { out.push({ br: true }); continue; }
      if (n.tagName === 'svg') continue;
      const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden' || srOnly(n)) continue;
      const f = { ...fmt }; if (n.tagName === 'A' && n.getAttribute('href')) { f.href = local(n.getAttribute('href')); f.target = n.getAttribute('target') || undefined; }
      if (+s.fontWeight >= 600) f.b = true; if (s.fontStyle === 'italic') f.i = true; if (s.textDecorationLine.includes('underline') && n.tagName !== 'A') f.u = true;
      if (s.display === 'block' && out.length && !out.at(-1).br) out.push({ br: true });
      out.push(...runs(n, f)); }
    return out; };
  const trimRuns = r => { while (r.length && (r[0].br || !r[0].t.trim())) r.shift(); while (r.length && (r.at(-1).br || !r.at(-1).t.trim())) r.pop(); return r; };

  // the generator styles a block as a whole: start a new block wherever a line break changes the type size or family
  const splitLines = (all, ta, tag) => { const lines = [[]]; for (const r of all) { if (r.br) lines.push([]); else lines.at(-1).push(r); }
    const key = l => { const r = l.find(x => x.t.trim()); if (!r) return null; const t = getComputedStyle(r.el); return t.fontSize + t.fontFamily; };
    const groups = []; for (const l of lines) { const k = key(l); const g = groups.at(-1); if (g && (k === null || g.k === k)) g.lines.push(l); else groups.push({ k, lines: [l] }); }
    return groups.map(g => { const rs = trimRuns(g.lines.flatMap((l, i) => (i ? [{ br: true }, ...l] : l))); const first = rs.find(r => r.el && r.t.trim()); if (!first) return null;
      return { tag, st: { ...tstyle(first.el), ta }, inner: null, runs: rs.map(({ el, ...r }) => r) }; }).filter(Boolean); };

  const pageH = document.documentElement.scrollHeight;
  const bodyColour = [document.body, document.documentElement].map(e => getComputedStyle(e).backgroundColor).find(c => !clear(c)) || 'rgb(255, 255, 255)';
  const outer = sel => [...document.querySelectorAll(sel)].filter(e => !e.closest('article, main, aside') && vis(e));
  const header = document.querySelector('.nav-wrap') || outer('#masthead, .site-header, header, [role=banner]')[0] || null;
  const footer = document.querySelector('.footer-wrap') || outer('#colophon, .site-footer, footer, [role=contentinfo]').at(-1) || null;
  const idOf = el => { const root = header?.contains(el) ? header : footer?.contains(el) ? footer : document.body; const pre = root === header ? 'h' : root === footer ? 'f' : 'c';
    const p = []; for (let e = el; e && e !== root; e = e.parentElement) p.unshift([...e.parentElement.children].indexOf(e)); return pre + '-' + p.join('-'); };
  const objs = [];
  const base = (el, over = {}) => ({ id: idOf(el), cls: 'w-object ww_element', r: R(el), parent: null, z: '50', isGroup: false, isSection: false, isFooter: !!footer?.contains(el), ...over });
  const border = s => { const w = [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth].map(px); return w.some(Boolean) && !clear(s.borderTopColor) ? { w, c: s.borderTopColor, st: s.borderTopStyle } : undefined; };
  const textBox = el => { const g = document.createRange(); g.selectNodeContents(el); const r = g.getBoundingClientRect(); return r.width > 1 ? [Math.round(r.x), Math.round(r.y + scrollY), Math.round(r.width), Math.round(r.height)] : R(el); };
  const clipOf = el => { let [x, y, w, h] = R(el), x2 = x + w, y2 = y + h; for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) { const s = getComputedStyle(e); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue; const [a, b, c, d] = R(e); if (c < 4 || d < 4) continue; x = Math.max(x, a); y = Math.max(y, b); x2 = Math.min(x2, a + c); y2 = Math.min(y2, b + d); } return x2 - x > 3 && y2 - y > 3 ? [x, y, x2 - x, y2 - y] : null; };
  const linkOf = el => el.closest('a[href]')?.getAttribute('href') || null;

  // ---- menu ----
  // Weebly's script folds items away, so read them from the source HTML; elsewhere use the header nav with the most links.
  const weebly = !!document.querySelector('.desktop-nav ul.wsite-menu-default');
  const linkCount = n => n.querySelectorAll('a[href]').length;
  const seenLinks = n => [...n.querySelectorAll('a[href]')].filter(x => vis(x) && (x.checkVisibility?.({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) ?? true)).length;
  const nav = weebly ? null : [...(header || document).querySelectorAll('nav, [role=navigation]')].filter(n => linkCount(n) > 1).sort((a, b) => seenLinks(b) - seenLinks(a) || linkCount(b) - linkCount(a))[0];
  const list = weebly ? new DOMParser().parseFromString(rawHtml, 'text/html').querySelector('.desktop-nav ul.wsite-menu-default') : nav?.querySelector('ul');
  const anchors = list ? [...list.querySelectorAll(':scope > li')].map(li => li.querySelector(':scope > a, :scope > button, :scope > * > a')).filter(Boolean) : nav ? [...nav.querySelectorAll('a[href]')].filter(x => clear(getComputedStyle(x).backgroundColor)) : [];
  const kidsOf = link => { const li = link.closest('li'); if (!li) return []; const seen = new Set(); return [...li.querySelectorAll('ul a[href], [class*=sub] a[href], .wsite-menu-wrap a[href]')].filter(x => x !== link).map(x => ({ label: clean(x.textContent).replace(/>$/, '').trim(), href: local(x.getAttribute('href')) })).filter(x => x.label && !seen.has(x.label + x.href) && seen.add(x.label + x.href)); };
  const menuItems = anchors.map(link => { // a parent with only a dropdown has no page of its own: point it at its first child (WWS menus are kept flat)
    const h = link.getAttribute('href') || link.closest('li')?.querySelector('ul a[href]')?.getAttribute('href'); return { el: weebly ? null : link, label: clean(link.textContent).trim(), href: local(h) || '#', own: !!link.getAttribute('href'), kids: kidsOf(link) }; }).filter(m => m.label);
  const bar = weebly ? document.querySelector('.desktop-nav ul.wsite-menu-default') : (list || nav);
  const burger = [...(header || document).querySelectorAll('.hamburger, .menu-toggle, .navbar-toggler, [class*=burger], [class*=responsive-container-open], [class*=menu-toggle], [class*=nav-toggle], [class*=menu-trigger], [class*=menu-button], button[aria-label*="menu" i], [role=button][aria-label*="menu" i], button[aria-controls], button[aria-expanded]')].filter(vis).find(e => !e.closest('li'));
  const barOn = !!bar && vis(bar) && [...bar.querySelectorAll('a')].some(vis); const burgerOn = !!burger;
  const menuParts = new Set();
  if (menuItems.length && (barOn || burgerOn)) {
    const live = barOn ? [...bar.querySelectorAll('a, button')].filter(vis) : [];
    const items = menuItems.map(({ el: own, ...m }) => { const el = own ? (vis(own) ? own : null) : live.find(x => clean(x.textContent).trim().toLowerCase() === m.label.toLowerCase());
      return { ...m, level: 0, vis: !!el, st: tstyle(el || live[0] || document.body), box: el ? R(el) : [0, 0, 0, 0], tbox: el ? textBox(el) : [0, 0, 0, 0], bg: 'rgba(0, 0, 0, 0)' }; });
    if (nav) for (const m of nav.querySelectorAll('a, button')) if (menuItems.some(i => i.el === m)) menuParts.add(m.closest('li') || m);
    if (nav) for (const u of nav.querySelectorAll('li ul, li > div')) if (menuParts.has(u.closest('li'))) menuParts.add(u);
    objs.push({ id: 'h-menu', cls: 'w-object ww_element menu', r: barOn ? R(bar) : R(burger), parent: null, z: '60', isGroup: false, isSection: false, isFooter: false, menu: { items, mobile: !barOn, iconColor: null } });
  }

  // ---- widgets that WWS has an element for: read their parts out, each measured from its own panel or slide ----
  let inWidget = 0;
  const forced = (els, css, fn) => { const old = els.map(e => e.getAttribute('style')); for (const e of els) for (const [k, v] of Object.entries(css)) e.style.setProperty(k, v, 'important'); try { return fn(); } finally { els.forEach((e, i) => (old[i] === null ? e.removeAttribute('style') : e.setAttribute('style', old[i]))); } };
  const partsOf = body => { const keep = objs.splice(0); inWidget++; const [bx, by, bw, bh] = R(body); walk({ children: [body] }, 1); inWidget--; const got = objs.splice(0); objs.push(...keep);
    return { w: bw, h: bh, objects: got.map(o => ({ ...o, r: [o.r[0] - bx, o.r[1] - by, o.r[2], o.r[3]] })) }; };
  const readWidget = (el, { kind, items }) => {
    const chain = body => { const l = []; for (let e = body; e && e !== el; e = e.parentElement) l.push(e); return l; };
    if (kind === 'slider') { const box = R(el); const s0 = items.map(i => R(i.body)); const shown = new Set(s0.filter(r => r[2] > 10 && r[0] >= box[0] - 5 && r[0] + r[2] <= box[0] + box[2] + 5).map(r => Math.round(r[0] / 20))).size;
      const slides = items.map(({ body }) => forced([body], { opacity: '1', visibility: 'visible', display: getComputedStyle(body).display === 'none' ? 'block' : getComputedStyle(body).display }, () => partsOf(body)));
      return { kind, perView: Math.max(1, shown), gap: shown > 1 ? Math.max(0, s0[1][0] - s0[0][0] - s0[0][2]) : 0, arrows: !!el.querySelector('[class*=arrow], [class*=next], [class*=prev], [aria-label*=ext]'), dots: !!el.querySelector('[class*=pagination], [class*=dots], [class*=indicator], [class*=bullet]'), slides }; }
    const open = items.map(({ body, item }) => (item?.tagName === 'DETAILS' ? item.open : vis(body) && R(body)[3] > 4));
    const hs = getComputedStyle(items[0].head); const label = firstText(items[0].head); let bgEl = items[0].head; while (bgEl && bgEl !== el.parentElement && clear(getComputedStyle(bgEl).backgroundColor)) bgEl = bgEl.parentElement;
    const panels = items.map(({ head, body, item }) => { if (item?.tagName === 'DETAILS') { const was = item.open; item.open = true; const p = partsOf(body); const hh = R(head)[3]; if (!was) item.open = false; p.objects = p.objects.filter(o => !(o.r[1] < hh - 2)).map(o => ({ ...o, r: [o.r[0], o.r[1] - hh, o.r[2], o.r[3]] })); return { label: clean(head.textContent).trim(), ...p, h: p.h - hh }; }
      return { label: clean(head.textContent).trim(), ...forced(chain(body), { display: 'block', height: 'auto', 'max-height': 'none', opacity: '1', visibility: 'visible', overflow: 'visible', transition: 'none', transform: 'none' }, () => partsOf(body)) }; });
    return { kind, open: open.indexOf(true), headH: Math.round(R(items[0].head)[3] || 48), style: { ...tstyle(label), headBg: bgEl && bgEl !== el.parentElement ? getComputedStyle(bgEl).backgroundColor : null }, plus: /\+|plus/i.test(items[0].head.innerHTML + getComputedStyle(items[0].head, '::after').content), panels }; };

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'BR', 'TEMPLATE', 'LABEL']);
  const walk = (el, depth) => { for (const c of el.children) {
    const repeat = c.tagName === 'NAV' && !!header?.contains(c) && menuItems.length > 0 && !c.querySelector('img') && [...c.querySelectorAll('a')].filter(x => menuItems.some(m => m.label === clean(x.textContent).trim())).length >= Math.ceil(menuItems.length / 2) && ![...menuParts].some(m => c.contains(m));
    if (repeat || SKIP.has(c.tagName) || menuParts.has(c) || c === burger || c.matches('#wsite-menus, .wsite-spacer, .mobile-nav, .hamburger, .screen-reader-text, .skip-link') || weebly && c.matches('.nav')) continue;
    const s = getComputedStyle(c); if (s.display === 'none' || srOnly(c)) continue;
    if (s.position === 'fixed' && !header?.contains(c)) continue;   // cookie bars, chat bubbles, back-to-top
    if (!inWidget && R(c)[2] > 0 && (R(c)[0] + R(c)[2] <= 0 || R(c)[0] >= innerWidth)) continue;   // parked off screen (zero-size wrappers are walked)
    if (header?.contains(c) && s.opacity === '0') continue;   // a phone menu waiting to be opened (elsewhere, 0 is usually an entrance animation)
    if (!vis(c)) { walk(c, depth + 1); continue; }   // zero-size wrappers can still hold floated or absolute content
    const widget = !inWidget && window.__widgets?.get(c);
    if (widget) { let n = null; try { n = readWidget(c, widget); } catch (e) { console.warn('widget', widget.kind, String(e)); } if (n && (n.panels || n.slides).some(p => p.objects.length)) { objs.push(base(c, { native: n })); continue; } }
    const href = linkOf(c);
    const boxed = !clear(s.backgroundColor) || !!border(s);
    if (c.tagName === 'A' && (c.classList.contains('wsite-button') || boxed && s.display !== 'inline' && R(c)[3] <= 90 && clean(c.textContent).trim().length > 0 && !c.querySelector('img,svg,div,p,h1,h2,h3,h4'))) { const inner = c.querySelector('.wsite-button-inner') || c; const h = local(c.getAttribute('href'));
      const st = { ...tstyle(inner), ta: 'center' }; const o = base(c, { bg: s.backgroundColor, radius: px(s.borderTopLeftRadius) ? s.borderTopLeftRadius : undefined, pad: [0, 0, 0, 0], vcenter: true,
        blocks: [{ tag: 'p', runs: [{ t: clean(inner.textContent).trim(), ...(h ? { href: h } : {}), c: st.c }], st, inner: null }] });
      const b = border(s); if (b) o.border = b; if (h) { o.links = [h]; o.wholeLink = true; } const t = c.getAttribute('target'); if (t) o.target = t; objs.push(o); continue; }
    if (c.tagName === 'IMG') { if (c.naturalWidth < 2) continue; const cut = inWidget ? R(c) : clipOf(c); if (!cut) continue; const o = base(c, { r: cut, img: { src: c.currentSrc || c.src, alt: c.alt, box: R(c), natural: [c.naturalWidth, c.naturalHeight], fit: s.objectFit, pos: s.objectPosition } });
      for (let e = c; e; e = e.parentElement) if (getComputedStyle(e).filter !== 'none') { o.img.filtered = true; c.setAttribute('data-shot', o.id); break; }
      if (href) o.links = [local(href)]; objs.push(o); continue; }
    if (c.tagName === 'svg') { const [, , w, h] = R(c); if (w > 4 && h > 4) { const svg = c.cloneNode(true); const from = [c, ...c.querySelectorAll('*')], to = [svg, ...svg.querySelectorAll('*')];
      from.forEach((e, i) => { const t = getComputedStyle(e); to[i].setAttribute('style', `fill:${t.fill};stroke:${t.stroke};stroke-width:${t.strokeWidth};opacity:${t.opacity}`); });
      for (const use of svg.querySelectorAll('use')) { const ref = document.querySelector(use.getAttribute('href') || use.getAttribute('xlink:href') || '#none'); if (ref) { const sym = ref.tagName.toLowerCase() === 'symbol' && ref.getAttribute('viewBox') && svg.getAttribute('viewBox'); const g = document.createElementNS('http://www.w3.org/2000/svg', sym ? 'svg' : 'g'); g.innerHTML = ref.innerHTML; if (sym) { g.setAttribute('viewBox', ref.getAttribute('viewBox')); for (const k of ['x', 'y', 'width', 'height']) if (use.getAttribute(k)) g.setAttribute(k, use.getAttribute(k)); } if (ref.getAttribute('viewBox') && !svg.getAttribute('viewBox')) svg.setAttribute('viewBox', ref.getAttribute('viewBox')); use.replaceWith(g); } }
      svg.setAttribute('width', w); svg.setAttribute('height', h); objs.push(base(c, { svg: svg.outerHTML, svgColor: s.fill, svgBox: R(c), ...(href ? { links: [local(href)] } : {}) })); } continue; }
    if (c.tagName === 'IFRAME') { if (R(c)[2] > 40 && R(c)[3] > 40) objs.push(base(c, { iframe: { src: c.src, box: R(c) } })); continue; }
    if (c.tagName === 'FORM' && c.querySelector('input:not([type=hidden]),textarea,select')) {
      const box = e => { const t = getComputedStyle(e); return { box: R(e), bg: t.backgroundColor, bw: t.borderTopWidth, bc: t.borderTopColor, bs: t.borderTopStyle, br: t.borderTopLeftRadius, st: tstyle(e), pad: [t.paddingTop, t.paddingRight, t.paddingBottom, t.paddingLeft].map(px) }; };
      const fields = [...c.querySelectorAll('input,textarea,select')].filter(f => !['hidden', 'submit'].includes(f.type) && vis(f)).map(f => { const lab = f.closest('.wsite-form-field')?.querySelector('label') || (f.id && c.querySelector(`label[for="${CSS.escape(f.id)}"]`)) || f.closest('label'); const seenLab = lab && vis(lab) && !srOnly(lab);
        return { tag: f.tagName.toLowerCase(), type: f.type, label: clean(lab?.textContent || f.getAttribute('aria-label') || f.placeholder || f.name).replace(/\s*\*\s*$/, '').trim(), hint: f.placeholder || '', req: f.required || f.getAttribute('aria-required') === 'true' || /\*/.test(lab?.textContent || ''), options: f.tagName === 'SELECT' ? [...f.options].map(x => x.text) : undefined, field: box(f), labelBox: seenLab ? box(lab) : null }; });
      const sub = [...c.querySelectorAll('.wsite-button')].find(vis) || [...c.querySelectorAll('button[type=submit], input[type=submit], button:not([type=button]), button')].find(vis);
      objs.push(base(c, { form: { fields, submitBox: sub ? box(sub) : null, submit: clean(sub?.textContent || sub?.value || '').trim() || 'Send', st: tstyle(c) } })); continue; }

    const img = bgUrl(s); const b = border(s);
    // fills in the page's own colour are the page itself; keeping them would merge every row of the page into one section
    const filled = !clear(s.backgroundColor) && (s.backgroundColor !== bodyColour || !!header?.contains(c) || !!footer?.contains(c));   // header/footer are shared across pages whose page colour may differ
    if (filled || img || b) { const o = base(c, { id: idOf(c) + '-bg', z: String(Math.min(depth, 40)) }); if (!clear(s.backgroundColor)) o.bg = s.backgroundColor; if (b) o.border = b;
      if (px(s.borderTopLeftRadius)) o.radius = s.borderTopLeftRadius; if (img) o.bgImage = { url: img, size: s.backgroundSize, pos: s.backgroundPosition, rep: s.backgroundRepeat, att: s.backgroundAttachment, box: R(c) }; objs.push(o); }

    const text = clean(c.textContent).trim();
    const mixed = [...c.childNodes].some(n => n.nodeType === 3 && clean(n.textContent).trim());
    const hasBlocks = c.querySelector('div,table,img,iframe,form,h1,h2,h3,h4,h5,h6,p,ul,ol,a.wsite-button,input');
    const layoutList = /^(UL|OL)$/.test(c.tagName) && !!c.querySelector(':scope > li :is(div,h1,h2,h3,h4,h5,h6,p,ul)');
    const isText = !layoutList && text && !c.querySelector('img,iframe,form,table,input,a.wsite-button') && (/^(H[1-6]|P|UL|OL)$/.test(c.tagName) || c.matches('.paragraph') || !hasBlocks || mixed);
    if (isText && (!c.querySelector('svg') || runs(c).some(r => r.t?.trim()))) {
      let blocks;
      if (/^(UL|OL)$/.test(c.tagName)) blocks = [{ tag: c.tagName.toLowerCase(), st: blockStyle(c), items: [...c.children].filter(vis).map(li => ({ runs: trimRuns(runs(li)).map(({ el, ...r }) => r), st: blockStyle(li) })) }];
      else blocks = splitLines(runs(c), getComputedStyle(c).textAlign, /^H[1-6]$/.test(c.tagName) ? c.tagName.toLowerCase() : 'p');
      if (!blocks.some(x => (x.runs || x.items || []).length)) { walk(c, depth + 1); continue; }
      const o = base(c, { blocks, pad: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(px), vcenter: false, textBox: R(c) });
      const links = [...new Set([...c.querySelectorAll('a[href]'), ...(href ? [c.closest('a')] : [])].map(x => local(x.getAttribute('href'))))];
      if (links.length) { o.links = links; const one = c.querySelector('a[href]'); o.wholeLink = links.length === 1 && (!!href || clean(one?.textContent || '').trim() === text); }
      objs.push(o); continue; }
    walk(c, depth + 1);
  } };
  walk(document.body, 1);
  // A badge hanging below the header bar would push the whole page down (the header is its own block in WWS): fit it inside the bar.
  const barEnd = header ? R(header)[1] + R(header)[3] : 0;
  for (const o of objs) if (o.id.startsWith('h-') && o.img && barEnd && o.r[1] + o.r[3] > barEnd) {
    const [x, , w, h] = o.r; const nh = Math.min(h, barEnd - 8), nw = Math.round(w * nh / h); o.r = [Math.round(x + (w - nw) / 2), Math.round((barEnd - nh) / 2), nw, nh]; o.img.box = o.r; }

  const families = new Set(); for (const o of objs) for (const st of [...(o.blocks || []).flatMap(x => [x.st, ...(x.items || []).map(i => i.st)]), ...(o.menu?.items || []).map(x => x.st)]) { const f = st?.ff.split(',')[0].replace(/["']/g, '').trim(); if (f) families.add(f); }
  return { W: innerWidth, pageH, title: document.title, description: document.querySelector('meta[name=description]')?.content || document.querySelector('meta[property="og:description"]')?.content || '', families: [...families], bodyBg: getComputedStyle(document.body).backgroundColor, objects: objs };
}

const b = await chromium.launch(); const urls = new Set(); const shots = {}; const result = { url: a.url, platform: 'dom', hovers: [] };
for (const w of widths) {
  const p = await b.newPage({ viewport: { width: w, height: 900 } });
  if (a.pause) await new Promise(r => setTimeout(r, +a.pause));
  for (let t = 0; ; t++) { try { await p.goto(a.url, { waitUntil: 'domcontentloaded', timeout: 60000 }); break; } catch (e) { if (t >= 3) throw e; await new Promise(r => setTimeout(r, 15000)); } }
  await p.waitForLoadState('load', { timeout: 30000 }).catch(() => {});
  await p.evaluate(() => { for (const i of document.querySelectorAll('img')) { i.loading = 'eager'; const d = i.dataset.src || i.dataset.lazySrc || i.dataset.lazy || i.dataset.image; if (d && (!i.getAttribute('src') || i.src.startsWith('data:') || i.naturalWidth < 2)) i.src = /squarespace-cdn/.test(d) && !/format=/.test(d) ? d + '?format=1500w' : d; } });
  // slow scroll: scroll-reveal sections and third-party embeds only render once they have been in view
  for (let y = 0; y < await p.evaluate(() => document.body.scrollHeight); y += 300) { await p.evaluate(y => scrollTo(0, y), y); await p.waitForTimeout(120); }
  await p.evaluate(() => scrollTo(0, 0)); await p.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {}); await p.waitForTimeout(3000);
  // on a busy machine styles and fonts can arrive late: wait until they are in and the page has stopped changing height
  await p.evaluate(async () => { const css = () => [...document.querySelectorAll('link[rel=stylesheet]')].every(l => l.sheet || l.disabled || (l.media && !matchMedia(l.media).matches)); let last = -1, same = 0; for (let i = 0; i < 40 && same < 3; i++) { const h = document.documentElement.scrollHeight; same = css() && h === last ? same + 1 : 0; last = h; await new Promise(r => setTimeout(r, 300)); } await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 4000))]); });
  await p.evaluate(`window.__widgets = (${findWidgets})()`);
  result[w] = await p.evaluate(collect, { rawHtml, siteRoot: a.base });
  for (const o of result[w].objects) if (o.iframe) { try { const f = `poster-${o.id}-${w}.png`; const h = await p.evaluateHandle(src => [...document.querySelectorAll('iframe')].find(x => x.src === src), o.iframe.src);
    await h.asElement().scrollIntoViewIfNeeded(); await p.waitForTimeout(3000); await h.asElement().screenshot({ path: path.join(a.out, 'img', f), timeout: 15000 }); o.iframe.poster = f; } catch {} }
  // images restyled by a CSS filter (black and white, tint ...) are saved the way they look
  for (const o of result[w].objects) if (o.img?.filtered) { try { const loc = p.locator(`[data-shot="${o.id}"]`); await loc.scrollIntoViewIfNeeded(); const name = `look-${o.id}-${w}.png`; await loc.screenshot({ path: path.join(a.out, 'img', name), timeout: 15000 });
      const key = new URL(`/__look/${name}`, a.url).href; shots[key] = name; o.img.src = key; o.img.natural = [o.img.box[2], o.img.box[3]]; } catch {} }
  for (const o of result[w].objects.flatMap(o => [o, ...(o.native?.panels || o.native?.slides || []).flatMap(p => p.objects)])) for (const u of [o.img?.src, o.bgImage?.url]) if (u && !u.startsWith('data:') && !shots[u]) urls.add(u);
  await p.close();
}
// Load whichever of the site's families Google Fonts also offers (self-hosted copies can't be carried into WWS).
const google = new Map();
const fontUrl = async f => { if (!google.has(f)) { const u = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(f).replace(/%20/g, '+')}`;
    const ok = async x => { try { return (await fetch(x, { headers: { 'user-agent': UA } })).ok; } catch { return false; } };
    google.set(f, (await ok(u + ':ital,wght@0,400;0,700;1,400')) ? u + ':ital,wght@0,400;0,700;1,400&display=swap' : (await ok(u)) ? u + '&display=swap' : null); } return google.get(f); };
for (const w of widths) { result[w].fonts = (await Promise.all(result[w].families.map(fontUrl))).filter(Boolean); delete result[w].families; }
const images = {};
for (const u of urls) {
  try { const r = await fetch(u, { headers: { 'user-agent': UA } }); if (!r.ok) continue;
    const base = decodeURIComponent(new URL(u).pathname.split('/').pop()).replace(/[^A-Za-z0-9._-]/g, '-');
    const name = `${crypto.createHash('sha1').update(u).digest('hex').slice(0, 6)}-${base}`;
    await fs.writeFile(path.join(a.out, 'img', name), Buffer.from(await r.arrayBuffer())); images[u] = name; } catch {}
}
result.images = Object.assign(images, shots);
await fs.writeFile(path.join(a.out, 'dump.json'), JSON.stringify(result));
await b.close();
console.log(`${a.url}: ${widths.map(w => `${w}:${result[w].objects.length}o/${result[w].pageH}px`).join(' ')} img=${Object.keys(images).length}`);
