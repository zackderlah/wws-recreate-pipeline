// Measure a LIVE page (not a built site) to get an exact content/geometry outline for a recreation.
// Usage: node scripts/outline-live.mjs --url=https://example.com/page --out=recreation/source/outline [--width=1440]
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from './lib/static-server.mjs';
import { measurePage } from './lib/measure-page.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.url || !args.out) throw new Error('Usage: node scripts/outline-live.mjs --url=<page> --out=<dir> [--width=1440]');
const width = Number(args.width ?? 1440);
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.goto(args.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.evaluate(async () => { // Scroll slowly: many sites reveal content with scroll-triggered animations.
    for (let y = 0; y < document.body.scrollHeight; y += 300) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 350)); } await new Promise(r => setTimeout(r, 1200)); window.scrollTo(0, 0); await document.fonts.ready; });
  // Some builders keep content visibility:hidden until a script reveals it. Reveal it (never menus/dropdowns) so it is measured.
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('body *')) {
      if (getComputedStyle(el).visibility !== 'hidden' || el.closest('nav') || el.closest('[class*="menu"]')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) el.style.visibility = 'visible';
    }
  });
  await page.waitForTimeout(800);
  const measured = await page.evaluate(measurePage);
  const slug = new URL(args.url).pathname.replace(/^\/|\/$/g, '').replace(/[^\w]+/g, '-') || 'home';
  await fs.mkdir(args.out, { recursive: true });
  await fs.writeFile(path.join(args.out, `${slug}.${width}.json`), JSON.stringify({ url: args.url, width, ...measured }, null, 1));
  // Compact reading-order summary for authoring.
  const lines = measured.objects.map(o => {
    const b = o.box;
    const base = `${String(Math.round(b.y)).padStart(5)} x${String(Math.round(b.x)).padStart(5)} ${String(Math.round(b.w)).padStart(5)}x${String(Math.round(b.h)).padEnd(5)}`;
    if (o.kind === 'text') return `${base} TEXT ${o.tag}${o.heading ? ' h' + o.heading : ''} [${o.style.fontSize} ${o.style.fontWeight} ${o.style.color} ${o.style.textAlign}] ${o.runs.map(r => r.text + (r.href ? `<${r.href}>` : '')).join('').slice(0, 140)}${o.link ? ` <${o.link}>` : ''}`;
    if (o.kind === 'image') return `${base} IMG ${o.src}${o.link ? ` <${o.link}>` : ''}`;
    if (o.kind === 'box') return `${base} BOX ${o.style.backgroundColor}${o.style.backgroundImage ? ' ' + o.style.backgroundImage.slice(0, 80) : ''}${o.style.borderRadius ? ' r' + o.style.borderRadius : ''}`;
    if (o.kind === 'embed') return `${base} EMBED ${o.src}`;
    if (o.kind === 'control') return `${base} CONTROL ${o.control} ${o.label ?? ''}`;
    return `${base} ${o.kind}`;
  });
  await fs.writeFile(path.join(args.out, `${slug}.${width}.txt`), lines.join('\n') + `\n\nPAGE HEIGHT ${measured.pageHeight}  BG ${measured.pageBackground}\nFONTS ${JSON.stringify(measured.fontFaces)}\nMENUS ${JSON.stringify(measured.menus)}\n`);
  console.log(`${slug}: ${measured.objects.length} objects, height ${measured.pageHeight}`);
} finally {
  await browser.close();
}
