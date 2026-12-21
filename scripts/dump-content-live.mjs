// Dump a live page's content as simplified HTML (text, headings, links, images, lists, tables; hidden accordion
// panels included). For authoring a recreation: no styles, scripts or builder markup.
// Usage: node scripts/dump-content-live.mjs --url=<page> --out=<file.html> [--select=<css selector>]
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from './lib/static-server.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.url || !args.out) throw new Error('Usage: node scripts/dump-content-live.mjs --url=<page> --out=<file> [--select=<css>]');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(args.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  const html = await page.evaluate(selector => {
    const KEEP = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'P', 'UL', 'OL', 'LI', 'A', 'STRONG', 'B', 'EM', 'I', 'BR', 'IMG', 'TABLE', 'TBODY', 'TR', 'TD', 'TH', 'BLOCKQUOTE', 'HR', 'FORM', 'INPUT', 'SELECT', 'OPTION', 'TEXTAREA', 'LABEL', 'BUTTON', 'IFRAME']);
    const roots = [...document.querySelectorAll(selector)];
    if (!roots.length) roots.push(document.body);
    const clean = (node, depth) => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent.replace(/[​\s]+/g, ' ');
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName;
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'SVG', 'PATH'].includes(tag)) return '';
      const kids = [...node.childNodes].map(child => clean(child, depth + 1)).join('');
      if (!KEEP.has(tag)) {
        // Weebly accordion titles/panels: mark them so structure survives.
        const cls = String(node.className || '');
        if (/accordion__title/.test(cls)) return `<h3 data-accordion-title>${kids.trim()}</h3>`;
        if (/accordion__content/.test(cls)) return `<div data-accordion-panel>${kids}</div>`;
        return kids;
      }
      const attrs = [];
      for (const name of ['href', 'src', 'alt', 'title', 'type', 'name', 'placeholder', 'value']) {
        const value = node.getAttribute(name);
        if (value) attrs.push(`${name}="${value.replace(/"/g, '&quot;')}"`);
      }
      if (node.tagName === 'A' && node.getAttribute('target') === '_blank') attrs.push('target="_blank"');
      if (tag === 'IMG') return `<img ${attrs.join(' ')}>`;
      if (tag === 'IFRAME') return `<iframe ${attrs.join(' ')}></iframe>`;
      if (tag === 'BR') return '<br>';
      return `<${tag.toLowerCase()}${attrs.length ? ' ' + attrs.join(' ') : ''}>${kids}</${tag.toLowerCase()}>`;
    };
    return roots.map(root => clean(root, 0)).join('\n<!-- section -->\n');
  }, args.select ?? 'body');
  const tidy = html.replace(/<(\w+)[^>]*>\s*<\/\1>/g, '').replace(/>\s+</g, '>\n<').replace(/\n{2,}/g, '\n');
  await fs.mkdir(path.dirname(args.out), { recursive: true });
  await fs.writeFile(args.out, tidy);
  console.log(`${args.out}: ${tidy.length} chars`);
} finally {
  await browser.close();
}
