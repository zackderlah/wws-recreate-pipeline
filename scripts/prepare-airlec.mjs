// Adapter: assemble the Airlec recreation's src/cms/content.json from extracted blocks + captured page metadata.
// Idempotent: keeps the hand-authored "site" and home entries, (re)writes the block-based pages.
// Usage: node scripts/prepare-airlec.mjs --website-dir=../airlec-recreation-wws
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from './lib/static-server.mjs';

const args = parseArgs(process.argv.slice(2));
const siteDir = path.resolve(args['website-dir'] ?? '../airlec-recreation-wws');
const blocksDir = path.resolve('recreation/source-airlec-outline/blocks');
const capture = path.resolve('recreation/source/pages');
const contentPath = path.join(siteDir, 'src/cms/content.json');
const content = JSON.parse(await fs.readFile(contentPath, 'utf8'));
const have = new Set(await fs.readdir(path.join(siteDir, 'public/assets')));
const missing = new Set();

// /uploads/1/1/5/6/115632835/editor/foo.png?123  ->  /assets/foo.png (files were captured flat by basename)
const asset = value => {
  if (!value?.startsWith('/uploads/')) return value;
  const base = decodeURIComponent(path.basename(value.split('?')[0]));
  if (have.has(base)) return `/assets/${base}`;
  missing.add(base);
  return `/assets/${base}`;
};
const mapBlocks = list => list.map(block => {
  const out = { ...block };
  if (out.runs) out.runs = out.runs.map(run => (run.href ? { ...run, href: asset(run.href) } : run));
  if (out.items && out.type === 'images') out.items = out.items.map(item => ({ ...item, src: asset(item.src), ...(item.href ? { href: asset(item.href) } : {}) }));
  if (out.type === 'list') out.items = out.items.map(runs => runs.map(run => (run.href ? { ...run, href: asset(run.href) } : run)));
  if (out.type === 'columns') out.rows = out.rows.map(row => row.map(mapBlocks));
  if (out.type === 'accordion' || out.type === 'panel') out.blocks = mapBlocks(out.blocks);
  if (out.type === 'embed' && /tradehq\.com/.test(out.src)) out.height = 1050; // the live page sets this height on the iframe
  return out;
});
const social = block => block.type === 'embed' && /facebook\.com|twitter\.com|platform\.twitter/.test(block.src);
const dropSocial = list => list.filter(block => !social(block)).map(block => (block.type === 'columns' ? { ...block, rows: block.rows.map(row => row.map(dropSocial)) } : block));
const meta = async slug => { try { return JSON.parse(await fs.readFile(path.join(capture, slug, 'structure.json'), 'utf8')).metadata; } catch { return {}; } };
const readBlocks = async name => JSON.parse(await fs.readFile(path.join(blocksDir, `${name}.json`), 'utf8'));
const text = runs => runs.map(r => r.text).join('');
// The banner region can arrive wrapped in a background panel.
const bannerHeading = block => (block.type === 'panel' ? block.blocks[0] : block);

// Contact forms are native (not extracted): their fields come from the captured form markup.
const contactForms = [
  { icon: { src: '/assets/email-open-envelope-in-a-rounded-square_1.png', alt: 'email airlec australia' }, heading: 'Ask a Question', fields: [
    { label: 'Name', type: 'name', required: true, name: 'name' }, { label: 'Email', type: 'email', required: true, name: 'email' }, { label: 'Phone', type: 'tel', required: true, name: 'phone' },
    { label: "I'd like to know more about", type: 'select', required: true, name: 'topic', options: ['Select an option', 'Solar Systems', 'Air Conditioning', 'Electrical', 'Interest Free Finance', 'Other (please comment)'] },
    { label: 'Comments', type: 'textarea', required: true, name: 'comments' }] },
  { icon: { src: '/assets/dollar-coin-money_1_orig.png', alt: 'Finance enquiry' }, heading: 'Finance Enquiry', fields: [
    { label: 'Name', type: 'name', required: true, name: 'name' }, { label: 'Email', type: 'email', required: true, name: 'email' }, { label: 'Phone', type: 'tel', required: true, name: 'phone' },
    { label: "I'm thinking of financing:", type: 'select', required: true, name: 'financing', options: ['Select an option', 'Solar System', 'Air Conditioning System'] },
    { label: 'Enquiry Details', type: 'textarea', required: true, name: 'details' }] },
];
// WWS page slugs have no ".html": routes and internal links are written extensionless (the live .html URLs need redirects in WWS).
const stripHtml = value => (typeof value === 'string' && /^\/[^\s]*\.html(?:[?#].*)?$/.test(value) ? value.replace(/\.html(?=$|[?#])/, '') : value);
const deepStrip = value => Array.isArray(value) ? value.map(deepStrip) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [/^\/.*\.html$/.test(k) ? stripHtml(k) : k, deepStrip(v)])) : stripHtml(value);
const pages = [
  { route: '/solar-power-products.html', slug: 'solar-power-products-html', blocks: 'products', type: 'service' },
  { route: '/contact.html', slug: 'contact-html', blocks: 'contact', type: 'contact' },
  { route: '/about-will-campbell.html', slug: 'about-will-campbell-html', blocks: 'about', type: 'about' },
  { route: '/airlec-solar-installations.html', slug: 'airlec-solar-installations-html', blocks: 'installations', type: 'listing', sidebar: 'Project Type', basePath: '/airlec-solar-installations' },
  { route: '/solar-system-news.html', slug: 'solar-system-news-html', blocks: 'news', type: 'listing', sidebar: 'Topics', basePath: '/solar-system-news' },
  { route: '/solar-system-news/which-solar-system-is-right-for-you', slug: 'solar-system-news-which-solar-system-is-right-for-you', blocks: 'news-post', type: 'post', sidebar: 'Topics', basePath: '/solar-system-news' },
  { route: '/airlec-solar-installations/on-grid-solar-system-for-commercial-turf-farm', slug: 'airlec-solar-installations-on-grid-solar-system-for-commercial-turf-farm', blocks: 'installation-post', type: 'post', sidebar: 'Project Type', basePath: '/airlec-solar-installations' },
];
for (const page of pages) {
  const raw = await readBlocks(page.blocks);
  const regions = Array.isArray(raw[0]) ? raw : [raw];
  const m = await meta(page.slug);
  const entry = { type: page.type, seo: { title: m.title ?? '', description: m.description ?? '' } };
  if (page.type === 'service') {
    const bannerColumns = regions[0][0].type === 'panel' ? regions[0][0].blocks[0] : regions[0][0];
    const [icon, , logo] = bannerColumns.rows[0].map(cell => cell[0]?.items?.[0] ?? null);
    const title = text(bannerColumns.rows[0][1][0].runs);
    entry.banner = { title, icon: icon && { ...icon, src: asset(icon.src) }, logo: logo && { ...logo, src: asset(logo.src) } };
    entry.blocks = mapBlocks(regions[1]);
  } else if (page.type === 'contact') {
    const blocks = regions[0];
    entry.banner = { title: text(bannerHeading(blocks[0]).runs) };
    entry.blocks = mapBlocks(blocks.slice(1).filter(b => b.type !== 'columns'));
    entry.forms = contactForms;
  } else if (page.type === 'about') {
    entry.banner = { title: text(bannerHeading(regions[0][0]).runs) };
    const body = regions[1].length === 1 && regions[1][0].type === 'panel' ? regions[1][0].blocks : regions[1];
    entry.blocks = mapBlocks(body);
  } else {
    entry.banner = { title: text(bannerHeading(regions[0][0]).runs) };
    const body = dropSocial(regions[1]);
    // The last list is the sidebar category list; categories link under basePath/category/<slug>.
    const last = body[body.length - 1];
    entry.sidebar = { heading: page.sidebar, items: last?.type === 'list' ? last.items.map(item => ({ label: text(item), href: item[0]?.href ?? '#' })) : [] };
    entry.blocks = mapBlocks(last?.type === 'list' ? body.slice(0, -1) : body);
  }
  content.pageContent[page.route.replace(/\.html$/, '')] = entry;
}
// Drop any earlier .html-keyed entries, then normalise every internal link.
for (const key of Object.keys(content.pageContent)) if (/\.html$/.test(key)) delete content.pageContent[key];
await fs.writeFile(contentPath, JSON.stringify(deepStrip(content), null, 2) + '\n');
console.log(`Updated ${contentPath} (${pages.length} block-based pages).${missing.size ? ' Missing assets: ' + [...missing].join(', ') : ''}`);
