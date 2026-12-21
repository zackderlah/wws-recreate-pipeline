#!/usr/bin/env node
// Measures a published-render preview produced by wws-offline: overlay + which layout is active per width.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return [m[1], m[2]]; }));
const pipeline = new URL('../../wws-recreation-pipeline', import.meta.url).pathname;
const { chromium } = createRequire(pipeline + '/package.json')('playwright');
const { serve } = await import(pathToFileURL(pipeline + '/scripts/lib/static-server.mjs').href);
const server = await serve(a.dir); const b = await chromium.launch(); const rows = [];
const widths = (a.widths ?? '390,768,1000,1100,1199,1200,1280,1440').split(',').map(Number);
await fs.mkdir(a.out, { recursive: true });
for (const width of widths) {
  const p = await b.newPage({ viewport: { width, height: 900 } });
  await p.route('**/*', r => (r.request().url().startsWith(server.origin + '/') ? r.continue() : r.abort()));
  await p.goto(server.origin + '/', { waitUntil: 'load' }); await p.waitForTimeout(300);
  const m = await p.evaluate(() => {
    const find = t => [...document.querySelectorAll('h1,h2,h3,p,a,div,span')].filter(e => e.children.length === 0 || e.tagName.match(/^H|A$/)).find(e => e.textContent.trim().startsWith(t) && e.getBoundingClientRect().height > 0);
    const rect = e => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y + scrollY), w: Math.round(r.width), h: Math.round(r.height) }; };
    const imgs = [...document.images].filter(i => /basketball_whistle/.test(i.src)).map(rect).filter(r => r.w > 0);
    return { title: rect(find('Academy Basketball Highfields')), phone: rect(find('07 4642 1834')), hero: imgs[0] ?? null, hoops: rect(find('Junior Hoops')), basketball: rect(find('Junior Basketball')), overflow: document.documentElement.scrollWidth - innerWidth, pageH: document.documentElement.scrollHeight };
  });
  const sideBySide = m.hoops && m.basketball ? Math.abs(m.hoops.y - m.basketball.y) < 40 : null;
  const overlaid = m.hero && m.title ? m.title.y >= m.hero.y && m.title.y + m.title.h <= m.hero.y + m.hero.h : null;
  const phoneOverlaid = m.hero && m.phone ? m.phone.y >= m.hero.y && m.phone.y + m.phone.h <= m.hero.y + m.hero.h : null;
  rows.push({ width, cardsSideBySide: sideBySide, titleOverImage: overlaid, phoneOverImage: phoneOverlaid, overflow: m.overflow, pageH: m.pageH, ...m });
  await p.screenshot({ path: path.join(a.out, `home-${width}.png`), fullPage: true }); await p.close();
}
await b.close(); await server.close();
await fs.writeFile(path.join(a.out, 'probe.json'), JSON.stringify(rows, null, 1));
console.table(rows.map(r => ({ width: r.width, sideBySide: r.cardsSideBySide, titleOnImage: r.titleOverImage, phoneOnImage: r.phoneOverImage, overflow: r.overflow, pageH: r.pageH })));
