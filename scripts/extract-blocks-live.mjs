// Extract a live page region into typed content blocks (heading, paragraph with inline runs, list, images, columns,
// accordion, embed, rule). Blocks are CMS-friendly data: a recreation template renders them, so content is not
// hand-copied into HTML. Hidden accordion panels are included.
// Usage: node scripts/extract-blocks-live.mjs --url=<page> --select=<css> --out=<file.json> [--wait=2000]
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from './lib/static-server.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.url || !args.select || !args.out) throw new Error('Usage: node scripts/extract-blocks-live.mjs --url=<page> --select=<css> --out=<file.json>');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(args.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(Number(args.wait ?? 1500));
  const data = await page.evaluate(selector => {
    const clean = text => text.replace(/[​ ]/g, match => (match === ' ' ? ' ' : '')).replace(/\s+/g, ' ');
    const INLINE = new Set(['A', 'STRONG', 'B', 'EM', 'I', 'SPAN', 'U', 'FONT', 'SUP', 'SUB', 'SMALL', 'LABEL']);
    const hidden = el => { const s = getComputedStyle(el); return s.display === 'none' && !el.closest('.accordion__content'); };
    const rel = url => { try { const u = new URL(url, location.href); return u.origin === location.origin ? u.pathname + u.search + u.hash : u.href; } catch { return url; } };
    const hasBlockChild = el => [...el.querySelectorAll('*')].some(c => !INLINE.has(c.tagName) && c.tagName !== 'BR' && c.tagName !== 'IMG');

    function runsOf(node, base = {}) {
      const runs = [];
      const visit = (n, style) => {
        if (n.nodeType === Node.TEXT_NODE) { const text = clean(n.textContent); if (text) runs.push({ text, ...style }); return; }
        if (n.nodeType !== Node.ELEMENT_NODE || hidden(n)) return;
        if (n.tagName === 'BR') { runs.push({ text: '\n' }); return; }
        if (n.tagName === 'IMG' || n.tagName === 'IFRAME') return;
        const s = getComputedStyle(n);
        const next = { ...style };
        if (['STRONG', 'B'].includes(n.tagName) || Number(s.fontWeight) >= 600) next.strong = true;
        if (['EM', 'I'].includes(n.tagName) || s.fontStyle === 'italic') next.em = true;
        if (n.tagName === 'A' && n.getAttribute('href')) { next.href = rel(n.getAttribute('href')); if (n.getAttribute('target') === '_blank') next.newTab = true; }
        for (const child of n.childNodes) visit(child, next);
      };
      for (const child of node.childNodes) visit(child, base);
      // Trim collapsed edge whitespace.
      while (runs.length && runs[0].text.trim() === '' && runs[0].text !== '\n') runs.shift();
      if (runs.length) runs[0].text = runs[0].text.replace(/^ +/, '');
      if (runs.length) runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/ +$/, '');
      return runs.filter(run => run.text !== '');
    }
    const plain = runs => runs.map(r => r.text).join('').trim();

    function blocksOf(root) {
      const out = [];
      let runs = [];
      let align;
      let paraEl = null;
      const textStyleOf = el => {
        if (!el) return {};
        const s = getComputedStyle(el);
        return { ...(s.color !== 'rgb(42, 42, 42)' ? { color: s.color } : {}), ...(s.fontSize !== '14px' ? { fontSize: s.fontSize } : {}) };
      };
      const flush = () => {
        const merged = runs.filter(r => r.text !== '');
        if (plain(merged)) { while (merged.length && merged[0].text === '\n') merged.shift(); while (merged.length && merged[merged.length - 1].text === '\n') merged.pop(); out.push({ type: 'paragraph', runs: merged, ...(align && align !== 'start' && align !== 'left' ? { align } : {}), ...textStyleOf(paraEl) }); }
        runs = []; align = undefined; paraEl = null;
      };
      const pushImage = (img, href) => {
        const item = { src: rel(img.currentSrc || img.src), alt: img.alt || '', ...(href ? { href: rel(href) } : {}), width: Math.round(img.getBoundingClientRect().width) || undefined };
        const last = out[out.length - 1];
        if (last && last.type === 'images' && runs.length === 0) last.items.push(item); else { flush(); out.push({ type: 'images', items: [item] }); }
      };
      const walk = node => {
        for (const child of node.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) { const text = clean(child.textContent); if (text.trim()) { runs.push({ text }); } continue; }
          if (child.nodeType !== Node.ELEMENT_NODE || hidden(child)) continue;
          const tag = child.tagName;
          if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'FORM', 'SVG'].includes(tag)) continue;
          if (/accordion__item/.test(child.className)) {
            flush();
            const title = child.querySelector('.accordion__title'), content = child.querySelector('.accordion__content');
            out.push({ type: 'accordion', title: runsOf(title), blocks: content ? blocksOf(content) : [] });
            continue;
          }
          if (tag === 'IMG') { pushImage(child, child.closest('a')?.getAttribute('href')); continue; }
          if (tag === 'A' && child.querySelector('img') && !plain(runsOf(child))) { for (const img of child.querySelectorAll('img')) pushImage(img, child.getAttribute('href')); continue; }
          if (tag === 'BR') { runs.push({ text: '\n' }); continue; }
          if (tag === 'IFRAME') { flush(); out.push({ type: 'embed', src: child.getAttribute('src') || '', title: child.getAttribute('title') || '', height: Math.round(child.getBoundingClientRect().height) || undefined }); continue; }
          if (tag === 'HR') { flush(); out.push({ type: 'rule' }); continue; }
          if (/^H[1-6]$/.test(tag)) { flush(); const r = runsOf(child); if (plain(r)) out.push({ type: 'heading', level: Number(tag[1]), runs: r, ...(getComputedStyle(child).textAlign !== 'start' && getComputedStyle(child).textAlign !== 'left' ? { align: getComputedStyle(child).textAlign } : {}) }); continue; }
          if (tag === 'UL' || tag === 'OL') { flush(); out.push({ type: 'list', ordered: tag === 'OL', items: [...child.children].filter(li => li.tagName === 'LI').map(li => runsOf(li)) }); continue; }
          if (tag === 'TABLE') {
            flush();
            const rows = [...child.rows].map(row => [...row.cells].map(cell => blocksOf(cell)));
            out.push({ type: 'columns', rows });
            continue;
          }
          if (INLINE.has(tag) && !hasBlockChild(child)) {
            if (!runs.length) { align = getComputedStyle(child.parentElement).textAlign; paraEl = child.parentElement; }
            runs.push(...runsOf({ childNodes: [child] })); continue;
          }
          // Generic container: a block boundary. A container with its own background becomes a panel.
          flush();
          const bg = getComputedStyle(child).backgroundColor;
          if (bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(bg) && bg !== 'rgb(255, 255, 255)' && plain(runsOf(child))) {
            out.push({ type: 'panel', background: bg, blocks: blocksOf(child) });
            continue;
          }
          paraEl = child;
          walk(child);
          if (runs.length && !align) align = getComputedStyle(child).textAlign;
          flush();
        }
      };
      walk(root);
      flush();
      return out;
    }
    const roots = [...document.querySelectorAll(selector)];
    return roots.map(root => blocksOf(root));
  }, args.select);
  await fs.mkdir(path.dirname(args.out), { recursive: true });
  await fs.writeFile(args.out, JSON.stringify(data.length === 1 ? data[0] : data, null, 1));
  const count = data.flat().length;
  console.log(`${args.out}: ${count} top-level blocks from ${data.length} region(s)`);
} finally {
  await browser.close();
}
