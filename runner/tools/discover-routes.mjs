#!/usr/bin/env node
// Print a site's page paths (relative to its root), comma separated: sitemaps first (including WordPress and sitemap
// indexes), else the links on the home page.  usage: node discover-routes.mjs <site root url> [max]
const root = new URL(process.argv[2].replace(/\/?$/, '/')); const max = +(process.argv[3] || 200);
const UA = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36' };
const get = async u => { try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(30000) }); return r.ok ? await r.text() : ''; } catch { return ''; } };
const host = u => u.host.replace(/^www\./, '');
const paths = new Set(['/']);
const add = h => { let u; try { u = new URL(h.replace(/&amp;/g, '&'), root); } catch { return; }
  if (host(u) !== host(root) || !u.pathname.startsWith(root.pathname) || u.search) return;
  const p = '/' + u.pathname.slice(root.pathname.length);
  if (/^\/(index\.(html?|php))?$/.test(p) || /\.(?!html?$|php$)[a-z0-9]{2,5}$/i.test(p) || /^\/(wp-|feed|cdn-cgi)|\/feed\/?$/.test(p)) return;
  if (paths.size < max) paths.add(p); };
const seen = new Set();
async function sitemap(u) { if (seen.has(u) || seen.size > 40) return; seen.add(u); const x = await get(u); const locs = [...x.matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+)/g)].map(m => m[1].trim());
  if (/<sitemapindex/.test(x)) { for (const l of locs) await sitemap(l); } else if (/<urlset/.test(x)) locs.forEach(add); }
for (const name of ['sitemap.xml', 'wp-sitemap.xml', 'sitemap_index.xml']) { await sitemap(new URL(name, root).href); if (paths.size > 1) break; }
if (paths.size === 1) for (const m of (await get(root.href)).matchAll(/<a\s[^>]*href=["']([^"'#]+)/g)) add(m[1]);
console.log([...paths].join(','));
