// usage: node site-check.mjs <site repo> <WWS export dir> <out dir>
// Checks the WWS export (what Publish builds) against the original's dump, beyond pixels:
//   interaction  every embed takes clicks; every link/button: box centre and text centre land on the same link, with the pointer cursor
//   links        every link on the original exists in WWS (same target, internal pages exist in the export)
//   content      every text block on the original is present in WWS at the same width
//   hover        every recorded hover state: WWS shows the original's hover fill and text colour
// Writes <out>/checks.json and prints a summary; exit 1 when any check fails.
import { createRequire } from 'node:module'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const req = createRequire(new URL('../../../wws-recreation-pipeline/package.json', import.meta.url)); const { chromium } = req('playwright');
const [site, dir, out] = process.argv.slice(2);
const dumpDir = path.join(site, 'recreation/dump'); const only = process.env.ONLY?.split(','); const slugs = fs.readdirSync(dumpDir).filter(s => !only || only.includes(s)).filter(s => fs.existsSync(path.join(dumpDir, s, 'dump.json')));
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };
const srv = http.createServer((q, r) => { let f = path.join(dir, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); else if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html'; if (!fs.existsSync(f)) { r.statusCode = 404; return r.end(); } r.setHeader('content-type', mime[path.extname(f)] || 'application/octet-stream'); r.end(fs.readFileSync(f)); });
await new Promise(x => srv.listen(0, '127.0.0.1', x)); const base = `http://127.0.0.1:${srv.address().port}`;

const norm = s => (s || '').toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z0-9@'.]+/g, ' ').trim();
const normHref = h => { if (!h) return ''; h = h.trim(); if (/^tel:/i.test(h)) return 'tel:' + h.slice(4).replace(/\D/g, ''); if (/^mailto:/i.test(h)) return h.toLowerCase();
  try { const u = new URL(h, 'http://self'); if (u.host !== 'self' && !/^https?:/.test(u.protocol)) return h; const p = u.pathname.replace(/\.html$/, '').replace(/\/index$/, '/').replace(/(.)\/$/, '$1'); return (u.host === 'self' ? '' : u.host) + p; } catch { return h; } };
const rgb = s => { const m = (s || '').match(/[\d.]+/g); if (!m) return null; const [r, g, b, a = 1] = m.map(Number); return a < 0.05 ? null : [r, g, b]; };
const near = (a, b) => (!a && !b) || (a && b && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 30);
const textOf = o => (o.blocks || []).map(b => (b.runs || []).map(r => (r.br ? ' ' : r.t)).join('')).join(' ');

const objs0 = d => Object.keys(d).filter(k => /^\d+$/.test(k)).flatMap(k => d[k].objects);
const b0 = await chromium.launch(); const ctx = await b0.newContext(); await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname) && /^https?:$/.test(new URL(u).protocol), (r, q) => (q.resourceType() === 'document' ? r.abort() : r.continue()));   // embedded services are slow and not under test
const b = { newPage: o => ctx.newPage().then(async p => { if (o?.viewport) await p.setViewportSize(o.viewport); return p; }), close: () => b0.close() };
const results = []; const fail = [];
for (const slug of slugs) {
  const d = JSON.parse(fs.readFileSync(path.join(dumpDir, slug, 'dump.json'), 'utf8')); const route = slug === 'home' ? '/' : '/' + slug;
  for (const w of [1440, 390]) {
    const p = await b.newPage({ viewport: { width: w, height: 900 } }); const r404 = await p.goto(base + route, { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(700);
    if (!r404 || r404.status() !== 200) { fail.push({ check: 'page', route, w, msg: 'missing in export' }); await p.close(); continue; }
    const res = await p.evaluate(() => {
      const bad = []; const links = new Set();
      for (const a of document.querySelectorAll('a[href]')) { const cs = getComputedStyle(a); if (cs.display === 'none' || cs.visibility === 'hidden') continue; const r = a.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue; links.add(a.getAttribute('href'));
        a.scrollIntoView({ block: 'center' }); const r2 = a.getBoundingClientRect(); const rg = document.createRange(); rg.selectNodeContents(a); const tr = [...rg.getClientRects()].find(x => x.width > 2 && x.height > 2);
        const r3 = [...a.getClientRects()].find(q => q.width > 2 && q.height > 2) ?? r2; const pts = [['box', r3.left + r3.width / 2, r3.top + r3.height / 2]];   // a link that wraps has one box per line if (tr) pts.push(['text', tr.left + tr.width / 2, tr.top + tr.height / 2]);
        for (const [k, x, y] of pts) { if (y < 0 || y > innerHeight || x < 0 || x > innerWidth) continue; const t = document.elementFromPoint(x, y); const ta = t && t.closest('a'); const cur = t && getComputedStyle(t).cursor;
          if (!ta || ta.getAttribute('href') !== a.getAttribute('href')) bad.push({ kind: k, issue: 'not clickable', text: (a.textContent || '').trim().slice(0, 40), href: a.getAttribute('href'), hit: t ? t.tagName : null });
          else if (!['pointer', 'zoom-in'].includes(cur)) bad.push({ kind: k, issue: 'no pointer cursor', text: (a.textContent || '').trim().slice(0, 40), href: a.getAttribute('href') }); } }
      // an embed or video must take the visitor's clicks, not just show (maps are pictures in WWS on purpose)
      for (const e of document.querySelectorAll('iframe')) { if (/google\.[a-z.]+\/maps|maps\.google/i.test(e.src)) continue; const r0 = e.getBoundingClientRect(); if (r0.width < 2 || r0.height < 2) continue; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const t = document.elementFromPoint(Math.min(innerWidth - 2, Math.max(1, r.left + r.width / 2)), Math.min(innerHeight - 2, Math.max(1, r.top + r.height / 2)));
        if (t !== e) bad.push({ kind: 'embed', issue: 'embed ignores clicks', text: e.title, href: e.src.slice(0, 80), hit: t ? t.tagName : null }); }
      return { bad, links: [...links], text: document.body.innerText };
    });
    // interaction
    const seen = new Set(); for (const x of res.bad) { const k = x.issue + x.href + x.text; if (seen.has(k)) continue; seen.add(k); fail.push({ check: 'interaction', route, w, ...x }); }
    // menu items are JS buttons (role=button), not <a>: click each (opening the hamburger first) and record where it goes
    const menuTargets = [];
    const openMenu = async q => { const visible = () => q.evaluate(() => [...document.querySelectorAll('[data-menu-item-id]')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1; }).length);
      if (!(await visible())) for (const hb of await q.$$('button:has(svg.lucide-menu)')) if (await hb.isVisible()) { await hb.click(); await q.waitForTimeout(400); }
      return visible(); };
    const menuHere = !only || slug === 'home';   // the header is one shared element: with ONLY (one page per process) its menu is clicked through on the home page
    if (!menuHere) for (const o of d[String(w)]?.objects ?? []) for (const m of o.menu?.items ?? []) menuTargets.push({ label: m.label, href: m.href });
    for (let i = 0; menuHere; i++) {
      const q = await b.newPage({ viewport: { width: w, height: 900 } }); await q.goto(base + route, { waitUntil: 'domcontentloaded' }); await q.waitForTimeout(500);
      const n = await openMenu(q); if (i >= n) { await q.close(); break; }
      const h = await q.evaluateHandle(k => [...document.querySelectorAll('[data-menu-item-id]')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1; })[k], i);
      const label = await h.evaluate(e => e.textContent.trim()); const cur = await h.evaluate(e => { const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return t ? getComputedStyle(t).cursor : null; });
      if (cur !== 'pointer') fail.push({ check: 'interaction', route, w, issue: 'no pointer cursor', text: label, href: 'menu' });
      const before = q.url(); await h.asElement().click({ timeout: 3000 }).catch(() => {}); await q.waitForTimeout(800);
      const after = q.url(); menuTargets.push({ label, href: after === before ? ((/^home$/i.test(label) && route === '/') || label.toLowerCase().replace(/ /g, '-') === route.slice(1) ? route : null) : new URL(after).pathname }); await q.close();
    }
    const parents = new Set(objs0(d).flatMap(o => (o.menu?.items || []).filter(i => i.own === false).map(i => i.label.toLowerCase())));   // opens its drop-down only, as on the original
    for (const m of menuTargets) if (!m.href && !parents.has(m.label.toLowerCase())) fail.push({ check: 'interaction', route, w, issue: 'menu item does not navigate', text: m.label });
    // links: original links visible at this width
    const ow = String(w === 390 ? 390 : 1440); const objs = d[ow]?.objects || [];
    const wwsLinks = new Set(res.links.concat(menuTargets.map(m => m.href).filter(Boolean)).map(normHref)); const origLinks = new Set(objs.flatMap(o => o.links || []).concat(objs.flatMap(o => (o.menu?.items || []).map(i => i.href).filter(Boolean))).map(normHref).filter(h => h && !h.startsWith('#')));
    const larger = res.text !== undefined && await p.evaluate(() => document.querySelectorAll('[data-wws-lb]').length);
    for (const h of origLinks) if (!wwsLinks.has(h) && !(larger && /\.(jpe?g|png|webp|gif|avif)$/i.test(h))) fail.push({ check: 'links', route, w, href: h, msg: 'link on the original, missing in WWS' });
    for (const h of res.links) { if (/^(https?:|tel:|mailto:|#)/.test(h)) continue; const f = h.split(/[?#]/)[0]; if (f && f !== '/' && !fs.existsSync(path.join(dir, f)) && !fs.existsSync(path.join(dir, f + '.html'))) fail.push({ check: 'links', route, w, href: h, msg: 'internal link to a page not in the export' }); }
    // content
    const body = norm(res.text); const missing = [];
    for (const o of objs) { if (o.menu) continue; const t = norm(textOf(o)); if (t.length < 3) continue; if (!body.includes(t)) { const words = t.split(' '); const hit = words.filter(x => body.includes(x)).length / words.length; if (hit < 0.95) missing.push({ text: t.slice(0, 60), found: Math.round(hit * 100) + '%' }); } }
    for (const m of missing) fail.push({ check: 'content', route, w, ...m, msg: 'text on the original not found in WWS' });
    results.push({ route, w, links: res.links.length, interactionIssues: res.bad.length, missingText: missing.length });
    // hover (desktop only: the dump records hovers at 1440)
    if (w === 1440) for (const h of d.hovers || []) {
      const [x, y, hw, hh] = h.rect; const cx = x + hw / 2, cy = y + hh / 2;
      await p.evaluate(yy => window.scrollTo(0, Math.max(0, yy - 400)), cy); await p.waitForTimeout(150); const sy = await p.evaluate(() => scrollY);
      await p.mouse.move(5, 5); await p.waitForTimeout(150); await p.mouse.move(cx, cy - sy, { steps: 3 }); await p.waitForTimeout(500);
      const got = await p.evaluate(([px, py]) => { const t = document.elementFromPoint(px, py); if (!t) return null; let bg = null; const stop = t.closest('a'); for (let e = t; e && e !== document.body; e = e.parentElement) { if (stop && !stop.contains(e)) break; const c = getComputedStyle(e).backgroundColor; if (!/rgba\(0, 0, 0, 0\)|transparent/.test(c)) { bg = c; break; } }
        const lab = [...(t.closest('a,div') || t).querySelectorAll('*')].concat([t]).find(e => e.childNodes && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())); return { bg, color: lab ? getComputedStyle(lab).color : getComputedStyle(t).color }; }, [cx, cy - sy]);
      const ok = got && near(rgb(got.bg), rgb(h.after.bg)) && (!h.after.text.trim() || near(rgb(got.color), rgb(h.after.color)));
      if (!ok) fail.push({ check: 'hover', route, w, text: h.before.text.slice(0, 40), want: { bg: h.after.bg, color: h.after.color }, got });
    }
    await p.close();
  }
}
await b.close(); srv.close();
fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'checks.json'), JSON.stringify({ results, fail }, null, 1));
const by = {}; for (const f of fail) by[f.check] = (by[f.check] || 0) + 1;
console.log('checks:', ['interaction', 'links', 'content', 'hover', 'page'].map(k => `${k} ${by[k] ? by[k] + ' FAIL' : 'ok'}`).join(' · '));
for (const f of fail.slice(0, 40)) console.log(' ', JSON.stringify(f).slice(0, 260));
process.exit(fail.length ? 1 : 0);
