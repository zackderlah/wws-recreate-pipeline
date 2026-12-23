// usage: node make-cfg.mjs <site repo> <slug> <repo url>
// Writes cfg/<slug>.json (served with the tools on 127.0.0.1:5302) for wws-import-site.js / wws-post-import.js:
// hamburger per breakpoint, vertical menus and hover states, all read from the dump.
import fs from 'node:fs'; import path from 'node:path';
const [site, slug, repoUrl] = process.argv.slice(2); const dd = path.join(site, 'recreation/dump');
const home = JSON.parse(fs.readFileSync(path.join(dd, fs.existsSync(path.join(dd, 'home')) ? 'home' : fs.readdirSync(dd)[0], 'dump.json'), 'utf8'));
const m = bp => (home[bp]?.objects.find(o => o.menu) || {}).menu; const f = bp => !!(m(bp) && m(bp).mobile);
const verticalMenus = []; for (const o of home['1440'].objects) { const it = o.menu && o.menu.items.filter(i => i.level === 0 && i.vis); if (it && it.length > 1 && it[1].box[1] >= it[0].box[1] + it[0].box[3] - 2 && Math.abs(it[1].box[0] - it[0].box[0]) < 4) verticalMenus.push(it[0].label); }
const seen = new Set(), hovers = [];
for (const sl of fs.readdirSync(dd)) { const p = path.join(dd, sl, 'dump.json'); if (!fs.existsSync(p)) continue; for (const h of JSON.parse(fs.readFileSync(p, 'utf8')).hovers || []) { const k = h.before.text + '|' + h.after.text + '|' + h.after.bg; if (seen.has(k)) continue; seen.add(k); hovers.push({ text: h.before.text, rect: h.rect, href: h.after.href, sameText: h.before.text === h.after.text, after: { text: h.after.text, bg: h.after.bg, color: h.after.color } }); } }
const nf = path.join(site, 'recreation/native.json'); const native = fs.existsSync(nf) ? JSON.parse(fs.readFileSync(nf, 'utf8')) : undefined;
const cfg = { name: slug, repoUrl, native, menu: { desktop: f('1440'), tablet: f('768'), mobile: f('390') }, verticalMenus, hovers };
fs.mkdirSync(new URL('./cfg/', import.meta.url), { recursive: true }); fs.writeFileSync(new URL(`./cfg/${slug}.json`, import.meta.url), JSON.stringify(cfg, null, 1));
console.log(`cfg/${slug}.json: menu ${JSON.stringify(cfg.menu)}, ${verticalMenus.length} vertical menus, ${hovers.length} hovers`);
