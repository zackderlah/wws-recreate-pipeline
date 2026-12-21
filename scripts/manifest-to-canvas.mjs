// Convert layout-manifest.json (measured in a real browser) into WWS canvas pages.
//
// Each page becomes one content section whose objects sit at the browser-measured positions, with
// tablet/mobile geometry as breakpointOverrides. The conversion keeps a list of everything the WWS
// canvas model cannot express so the result is never claimed to be lossless.
//
// Usage: node scripts/manifest-to-canvas.mjs --manifest=recreation/layout/client [--out=<dir>]
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from './lib/static-server.mjs';
import { canvasSlug } from './lib/routes.mjs';
import { cyrb53 } from './lib/hash.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.manifest) throw new Error('Usage: node scripts/manifest-to-canvas.mjs --manifest=<dir with layout-manifest.json> [--out=<dir>]');
const dir = path.resolve(args.manifest);
const outDir = path.resolve(args.out ?? dir);
const manifest = JSON.parse(await fs.readFile(path.join(dir, 'layout-manifest.json'), 'utf8'));

const round = value => Math.round(value * 100) / 100;
const num = value => { const n = parseFloat(value); return Number.isFinite(n) ? n : undefined; };
const cssColor = value => (!value || /rgba\(\s*0,\s*0,\s*0,\s*0\s*\)|transparent/.test(value) ? undefined : value);
// WWS addresses fonts by family name (the importer emits "'Open Sans'"), not a CSS fallback stack.
const familyOf = stack => { const first = (stack ?? '').split(',')[0].trim().replace(/^["']|["']$/g, ''); return first ? `'${first}'` : undefined; };
const NO_PADDING = { paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 };
// How WWS stores "what happens on click" (CanvasObject.clickAction + action*). `routeIds` maps route -> canvas page id.
function clickActionOf(href, routeIds) {
  if (!href) return {};
  if (href.startsWith('tel:')) return { clickAction: 'phone', actionPhone: href.slice(4) };
  if (href.startsWith('mailto:')) return { clickAction: 'email', actionEmail: href.slice(7) };
  if (href.startsWith('#')) return {};
  if (/^https?:\/\//.test(href)) return { clickAction: 'url', actionUrl: href, openInNewTab: true };
  const route = canvasSlug(href === '/' ? '/' : href.replace(/\/$/, '').replace(/[?#].*$/, ''));
  const page = routeIds.get(route);
  return page ? { clickAction: 'page', actionPageId: page } : { clickAction: 'url', actionUrl: href };
}
const routeIds = new Map(Object.keys(manifest.pages).map((route, index) => [canvasSlug(route), `manifest-page-${index + 1}`]));
// Run links are plain hrefs; "/page.html" becomes "/page" to match the WWS page slugs.
const clickLink = href => (/^(https?:|mailto:|tel:|#)/.test(href) ? href : canvasSlug(href === '/' ? '/' : href.replace(/\/$/, '').replace(/[?#].*$/, '')) || '/');
const unsupported = {};
const note = (kind, detail) => { (unsupported[kind] ??= new Set()).add(detail); };

function textObject(o, offset) {
  const style = o.style;
  const fontSize = num(style.fontSize);
  const lineHeight = num(style.lineHeight);
  const runs = o.runs.map(run => {
    const out = { text: run.text };
    const weight = run.fontWeight ? Number(run.fontWeight) : undefined;
    if (weight && weight !== Number(style.fontWeight)) out.fontWeight = weight;
    if (run.fontStyle && run.fontStyle !== style.fontStyle) out.fontStyle = run.fontStyle;
    if (run.textDecoration) out.textDecoration = /underline/.test(run.textDecoration) ? 'underline' : /line-through/.test(run.textDecoration) ? 'line-through' : 'none';
    if (run.color && run.color !== style.color) out.color = run.color;
    if (run.href) { out.link = run.href; if (!/underline/.test(run.textDecoration ?? '')) out.textDecoration = 'none'; }
    if (run.fontFamily && familyOf(run.fontFamily) !== familyOf(style.fontFamily)) note('per-run font family', run.fontFamily);
    if (run.fontSize && run.fontSize !== style.fontSize) note('per-run font size', run.fontSize);
    return out;
  });
  // WWS text blocks link through inline runs: an <a> that is the whole text block links every run.
  if (o.link && !runs.some(run => run.link)) for (const run of runs) run.link = clickLink(o.link);
  const text = runs.map(run => run.text).join('');
  const styled = runs.some(run => Object.keys(run).length > 1);
  return {
    type: 'text',
    x: round(o.box.x - offset), y: round(o.box.y), width: round(o.box.w) + 2, height: round(o.box.h),
    text, ...(styled ? { runs } : {}),
    tag: o.heading ? `h${Math.min(o.heading, 4)}` : 'paragraph',
    fontSizeOverride: fontSize, fontWeightOverride: Number(style.fontWeight) || 400, fontFamilyOverride: familyOf(style.fontFamily),
    lineHeightOverride: fontSize && lineHeight ? round(lineHeight / fontSize) : undefined,
    letterSpacingOverride: style.letterSpacing && style.letterSpacing !== 'normal' ? style.letterSpacing : undefined,
    colorOverride: style.color, textAlign: ['left', 'center', 'right', 'justify'].includes(style.textAlign) ? style.textAlign : 'left',
    paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
    ...(o.link ? { link: o.link } : {}),
  };
}

function imageObject(o, offset, routeIds) {
  const fit = { cover: 'crop', contain: 'contain', fill: 'stretch', none: 'original', 'scale-down': 'contain' }[o.objectFit] ?? 'stretch';
  const [px = 50, py = 50] = (o.objectPosition ?? '50% 50%').split(/\s+/).map(v => (v.endsWith('%') ? parseFloat(v) : 50));
  if (o.clip) note('ancestor overflow clip on image (WWS has no clip box)', o.key);
  return {
    type: 'image', x: round(o.box.x - offset), y: round(o.box.y), width: round(o.box.w), height: round(o.box.h),
    ...NO_PADDING, imageSrc: o.src, altText: o.alt, imageFit: fit, imagePositionX: px, imagePositionY: py,
    ...clickActionOf(o.link, routeIds), ...(o.borderRadius ? { borderRadius: num(o.borderRadius) } : {}),
  };
}

function buttonObject(box, text, offset, routeIds) {
  const t = textObject(text, offset);
  const b = shapeObject(box, offset);
  return {
    type: 'button', x: b.x, y: b.y, width: b.width, height: b.height, text: t.text,
    background: b.background, color: t.colorOverride, borderRadius: b.borderRadius ?? 0,
    fontSizeOverride: t.fontSizeOverride, fontWeightOverride: t.fontWeightOverride, fontFamilyOverride: t.fontFamilyOverride,
    paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
    ...(b.borderWidth ? { borderWidth: b.borderWidth, borderStyle: b.borderStyle, borderColor: b.borderColor, borderEnabled: true } : {}),
    ...clickActionOf(text.link, routeIds),
  };
}

function shapeObject(o, offset) {
  const style = o.style;
  const border = style.border && !/^0px/.test(style.border) ? style.border.match(/^([\d.]+)px (\w+) (.+)$/) : null;
  const image = style.backgroundImage?.match(/^url\((.+)\)$/)?.[1];
  if (style.boxShadow) note('box-shadow', style.boxShadow);
  if (style.backgroundImage && !image) note('gradient background', style.backgroundImage);
  return {
    type: 'shape', ...NO_PADDING, x: round(o.box.x - offset), y: round(o.box.y), width: round(o.box.w), height: round(o.box.h),
    background: cssColor(style.backgroundColor) ?? 'transparent',
    ...(image ? { backgroundImage: image, backgroundSize: style.backgroundSize === 'contain' ? 'contain' : 'cover', backgroundPosition: style.backgroundPosition } : {}),
    ...(style.borderRadius ? { borderRadius: num(style.borderRadius) ?? 0 } : {}),
    ...(border ? { borderWidth: Number(border[1]), borderStyle: border[2], borderColor: border[3], borderEnabled: true } : {}),
  };
}

function embedObject(o, offset) {
  return { type: 'video', x: round(o.box.x - offset), y: round(o.box.y), width: round(o.box.w), height: round(o.box.h), videoSourceType: 'embed', videoEmbedUrl: o.src };
}

function formObject(controls, offset) {
  const left = Math.min(...controls.map(c => c.box.x)), top = Math.min(...controls.map(c => c.box.y));
  const right = Math.max(...controls.map(c => c.box.x + c.box.w)), bottom = Math.max(...controls.map(c => c.box.y + c.box.h));
  const typeOf = c => (c.control === 'select' ? 'select' : c.control === 'textarea' ? 'textarea' : c.control === 'email' ? 'email' : c.control === 'tel' ? 'phone' : 'text');
  note('form styling (WWS form object ignores source CSS)', controls.map(c => c.key).join(','));
  return {
    type: 'form', x: round(left - offset), y: round(top), width: Math.min(round(right - left), 480), height: round(bottom - top + 60),
    formFields: controls.filter(c => !['submit', 'button'].includes(c.control)).map((c, i) => ({
      id: `field-${i + 1}`, type: typeOf(c), label: c.label ?? c.name ?? `Field ${i + 1}`, required: Boolean(c.required),
      ...(c.placeholder ? { placeholder: c.placeholder } : {}), ...(c.options ? { options: c.options.filter(option => option && option !== 'Select...') } : {}),
    })),
    formId: 'form-1', formRecipientEmail: '', formSubmitButtonText: 'Submit', submitBehavior: { mode: 'message', successMessage: 'Thanks!' },
  };
}

// WWS stores x/width against a reference width (CONTENT_WIDTHS) and stretches them to the live column: tablet is measured
// at its 768 design width and stored in the 640 reference (x and width / 1.2; y, height and type are unchanged).
const scaleOf = device => (device.reference ?? device.column) / device.column;
const FULL_WIDTH_TYPES = new Set(['shape', 'image', 'video']);
// Background bands and full-width images: at the design width they span the window. They stay content-column objects
// (window-anchored objects paint above the whole content column in WWS, so a 100vw band would cover the page) and bleed
// `device.bleed` px past each side of the column, to the edge of the editor's desktop page (1280). The section clips them
// at narrower windows.
function place(converted, box, device, key) {
  const offset = Math.round((device.viewport - device.column) / 2);
  if (FULL_WIDTH_TYPES.has(converted.type) && box.x <= 1 && box.x + box.w >= device.viewport - 1) {
    const bleed = device.bleed ?? 0;
    return { ...converted, x: round((-offset - bleed) * scaleOf(device)), width: round((device.viewport + 2 * bleed) * scaleOf(device)) };
  }
  if (box.x - offset < -1 || box.x - offset + box.w > device.column + 1) note(`content outside the ${device.column}px column at its design width`, key);
  const scale = scaleOf(device);
  return scale === 1 ? converted : { ...converted, x: round(converted.x * scale), width: round(converted.width * scale) };
}

// Convert one device's objects. Returns Map(key -> canvas object without id).
function convertDevice(device, routeIds) {
  const offset = Math.round((device.viewport - device.column) / 2);
  const result = new Map();
  const formControls = new Map();
  // An <a> with its own background and text is a button: pair its box with its text.
  const baseKey = key => key.replace(/#[a-z]+$/, '');
  const linkedText = new Map(device.objects.filter(o => o.kind === 'text' && o.link && o.tag === 'a').map(o => [baseKey(o.key), o]));
  const buttonBoxes = new Map(device.objects.filter(o => o.kind === 'box' && linkedText.has(baseKey(o.key))).map(o => [baseKey(o.key), o]));
  for (const o of device.objects) {
    if (o.inNav) continue; // replaced by the native WWS menu widget below
    if (o.inForm !== undefined) {
      if (o.kind === 'control') (formControls.get(o.inForm) ?? formControls.set(o.inForm, []).get(o.inForm)).push(o);
      continue; // labels, wrappers and the submit button are part of the WWS form object
    }
    let converted;
    const pairKey = baseKey(o.key);
    if (o.kind === 'box' && buttonBoxes.has(pairKey)) {
      converted = buttonObject(o, linkedText.get(pairKey), offset, routeIds);
    } else if (o.kind === 'text' && o.link && buttonBoxes.has(pairKey)) {
      continue; // folded into the button above
    } else if (o.kind === 'text') {
      converted = textObject(o, offset);
    }
    else if (o.kind === 'image') converted = imageObject(o, offset, routeIds);
    else if (o.kind === 'box') converted = shapeObject(o, offset);
    else if (o.kind === 'embed') converted = embedObject(o, offset);
    else if (o.kind === 'svg') { note('inline svg (no equivalent canvas object)', o.key); continue; }
    else continue;
    if (o.position === 'fixed' || o.position === 'sticky') note(`position:${o.position} element`, o.key);
    result.set(o.key, { ...place(converted, o.box, device, o.key), _z: o.zIndex ?? 0, _order: Number(o.id.slice(1)) });
  }
  for (const [index, controls] of formControls) {
    const form = formObject(controls, offset);
    result.set(`form:${index}`, { ...form, x: round(form.x * scaleOf(device)), width: round(form.width * scaleOf(device)), _z: 0, _order: 9999 + index });
  }
  // Header / content / footer regions of this device, from the measured <header> and <footer> boxes.
  const header = (device.sections ?? []).find(section => section.tag === 'header');
  const footer = [...(device.sections ?? [])].reverse().find(section => section.tag === 'footer');
  const headerBottom = header ? Math.round(header.box.y + header.box.h) : 0;
  const footerTop = footer ? Math.round(footer.box.y) : Math.round(device.pageHeight);
  const total = Math.round(device.pageHeight);
  const regions = { header: { top: 0, h: headerBottom }, content: { top: headerBottom, h: Math.max(0, footerTop - headerBottom) }, footer: { top: footerTop, h: Math.max(0, total - footerTop) } };
  return { offset, objects: result, regions };
}

// Native WWS menu widget: real links, dropdown, and a hamburger below the tablet breakpoint.
function menuObject(devices, routeIds) {
  const desktop = devices.desktop;
  const menu = desktop.menus?.[0];
  if (!menu || !menu.navBox) return null;
  let n = 0;
  const items = [];
  const walk = (list, parentId) => {
    for (const item of list) {
      const id = `m-mi-${++n}`;
      const route = item.href && canvasSlug(item.href === '/' ? '/' : item.href.replace(/\/$/, '').replace(/[?#].*$/, ''));
      const page = route && routeIds.get(route);
      items.push({ id, label: item.label, parentId, linkType: page ? 'page' : 'url', url: item.href ?? '#', openIn: 'same', ...(page ? { pageId: page } : {}) });
      if (item.children?.length) walk(item.children, id);
    }
  };
  walk(menu.items, null);
  const offset = Math.round((desktop.viewport - desktop.column) / 2);
  const color = menu.style?.color;
  const base = { type: 'menu-widget', x: round(menu.navBox.x - offset), y: round(menu.navBox.y), width: round(menu.navBox.w), height: round(menu.navBox.h),
    hamburgerBreakpoint: 'tablet', menuType: 'horizontal', menuPosition: 'left', menuItems: items,
    ...(color ? { topLevelStyle: { states: { normal: { textColor: color }, hover: { textColor: color }, current: { textColor: color } } } } : {}) };
  const overrides = {};
  const liveX = {};
  const panelWidths = [];
  for (const name of ['tablet', 'mobile']) {
    const box = devices[name]?.menus?.[0]?.toggleBox;
    const off = Math.round((devices[name].viewport - devices[name].column) / 2);
    const panel = devices[name]?.menus?.[0]?.openPanel;
    if (panel) panelWidths.push(panel.w);
    if (box) liveX[name] = Math.max(0, round(box.x - off));
    if (box) overrides[name] = { x: round(liveX[name] * scaleOf(devices[name])), y: round(box.y), width: round(box.w * scaleOf(devices[name])), height: round(box.h), menuType: 'mobile' };
  }
  // The WWS mobile panel anchors to the widget's right edge by default; the source opens from the left.
  // The panel (plain px, not stretched) must fit inside the live column from where the hamburger sits.
  const fit = ['tablet', 'mobile'].map(name => (devices[name] ? devices[name].column - (liveX[name] ?? 0) - 12 : Infinity)); // 12px: the WWS menu container's own inset
  const panelWidth = panelWidths.length ? Math.round(Math.min(...panelWidths, ...fit)) : undefined;
  return { ...base, menuMobilePanelAnchor: 'left', ...(panelWidth ? { menuMobilePanelWidth: panelWidth } : {}), breakpointOverrides: overrides };
}

const GEOMETRY = ['x', 'y', 'width', 'height', 'fontSizeOverride', 'fontWeightOverride', 'fontFamilyOverride', 'lineHeightOverride', 'letterSpacingOverride', 'colorOverride', 'background', 'text', 'imageSrc', 'textAlign'];
const BP_KEYS = ['x', 'y', 'width', 'height', 'fontSizeOverride', 'fontWeightOverride', 'fontFamilyOverride', 'lineHeightOverride', 'letterSpacingOverride', 'colorOverride', 'background', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];

const pages = [];
const fonts = new Map();
let idCounter = 0;
const groupOfKey = key => (key.startsWith('header') ? 'header' : key.startsWith('footer') ? 'footer' : 'content');
const DEVICE_NAMES = ['desktop', 'tablet', 'mobile'];
for (const [route, devices] of Object.entries(manifest.pages)) {
  const converted = Object.fromEntries(Object.entries(devices).map(([name, device]) => [name, convertDevice(device, routeIds)]));
  for (const device of Object.values(devices)) for (const face of device.fontFaces) if (face.src) fonts.set(`${face.family}|${face.weight}`, face);
  const baseName = converted.desktop ? 'desktop' : Object.keys(converted)[0];
  const hasHeader = converted[baseName].regions.header.h > 0;
  const keys = new Set(Object.values(converted).flatMap(d => [...d.objects.keys()]));
  const objects = [];
  for (const key of keys) {
    const present = Object.entries(converted).filter(([, d]) => d.objects.has(key));
    const [firstName, first] = present.find(([name]) => name === baseName) ?? present[0];
    const baseAbs = first.objects.get(key);
    // Region ownership. Sections clip their content, so an object that straddles the header/content boundary (a badge overlapping
    // the hero) moves into the content section; it is placed at the top of it.
    let group = hasHeader || groupOfKey(key) !== 'header' ? groupOfKey(key) : 'content';
    let moved = false;
    const regionsOf = name => converted[name].regions;
    if (group === 'header' && baseAbs.y + baseAbs.height > regionsOf(firstName).header.h + 1) { group = 'content'; moved = true; note('object straddles the header and content (moved into the content section)', key); }
    const rel = (obj, name) => { const top = regionsOf(name)[group].top; const y = round(obj.y - top); return { ...obj, y: moved ? Math.max(0, y) : y }; };
    const base = rel(baseAbs, firstName);
    const overrides = {};
    for (const name of DEVICE_NAMES) {
      if (name === 'desktop' || !converted[name]) continue;
      const device = converted[name];
      const abs = device.objects.get(key);
      if (!abs) { overrides[name] = { hidden: true }; continue; }
      const obj = rel(abs, name);
      const ov = {};
      for (const prop of GEOMETRY) if (obj[prop] !== undefined && obj[prop] !== base[prop]) ov[prop] = obj[prop];
      if (firstName !== 'desktop' && present.length) ov.hidden = false;
      if (obj.runs && JSON.stringify(obj.runs) !== JSON.stringify(base.runs)) note('per-device text runs differ', key);
      if (Object.keys(ov).length) overrides[name] = Object.fromEntries(Object.entries(ov).filter(([k]) => BP_KEYS.includes(k) || k === 'hidden'));
      if (ov.text !== undefined && ov.text !== base.text) note('per-device text differs', key);
    }
    if (!converted.desktop?.objects.has(key)) base.hidden = true;
    objects.push({ ...base, overrides, _group: group });
  }
  // The native menu widget belongs to the header.
  const menuWidget = menuObject(devices, routeIds);
  if (menuWidget) {
    const menuGroup = hasHeader ? 'header' : 'content';
    const adjust = (obj, name) => ({ ...obj, y: round(obj.y - converted[name].regions[menuGroup].top) });
    const baseMenu = adjust(menuWidget, baseName);
    const menuOverrides = {};
    for (const [name, ov] of Object.entries(menuWidget.breakpointOverrides ?? {})) if (ov.y !== undefined) menuOverrides[name] = { ...ov, y: round(ov.y - converted[name].regions[menuGroup].top) }; else menuOverrides[name] = ov;
    objects.push({ ...baseMenu, breakpointOverrides: undefined, overrides: menuOverrides, _group: menuGroup, _z: 9999, _order: 9999 });
  }
  const d = devices;
  const regionH = (group, name) => Math.round(converted[name].regions[group].h);
  const sections = [];
  for (const group of ['header', 'content', 'footer']) {
    if (group !== 'content' && regionH(group, baseName) <= 0) continue;
    let groupObjects = objects.filter(o => o._group === group);
    // A shape that fills the whole region is the region's background, not an object.
    let background = group === 'content' ? d.desktop.pageBackground : 'transparent';
    const fills = o => o.type === 'shape' && !o.backgroundImage && o.width >= d.desktop.viewport - 2 && o.height >= regionH(group, baseName) - 2 && o.y <= 1;
    const bg = groupObjects.find(fills);
    if (bg) { background = bg.background ?? background; groupObjects = groupObjects.filter(o => o !== bg); }
    groupObjects.sort((a, b2) => ((a._z ?? 0) - (b2._z ?? 0)) || ((a._order ?? 0) - (b2._order ?? 0)));
    const canvasObjects = groupObjects.map((o, index) => {
      const { _z, _order, _group, overrides, ...rest } = o;
      return { id: `m-${++idCounter}`, rotation: 0, zIndex: index + 1, locked: false, hidden: false, groupId: null, ...rest, ...(overrides && Object.keys(overrides).length ? { breakpointOverrides: overrides } : {}) };
    });
    sections.push({
      id: `manifest-${group}-${pages.length + 1}`, label: group === 'header' ? 'Header' : group === 'footer' ? 'Footer' : (d.desktop.title || route),
      height: regionH(group, baseName), background,
      sectionOverrides: { tablet: { height: regionH(group, 'tablet') }, mobile: { height: regionH(group, 'mobile') } },
      objects: canvasObjects,
    });
  }
  pages.push({
    id: `manifest-page-${pages.length + 1}`, name: d.desktop.title || route, slug: canvasSlug(route), sourceRoute: route, isHome: route === '/', showInNav: true,
    sections,
    ...(d.desktop.collapsed?.length ? { omitted: d.desktop.collapsed.map(item => ({ kind: 'collapsed', label: item.label, text: item.text })) } : {}),
  });
}

await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(path.join(outDir, 'manifest-canvas.json'), JSON.stringify(pages, null, 1));
const report = {
  schemaVersion: 1, source: path.relative(process.cwd(), path.join(dir, 'layout-manifest.json')), pages: pages.length,
  objects: pages.reduce((n, p) => n + p.sections.reduce((m, section) => m + section.objects.length, 0), 0),
  fontFaces: [...fonts.values()],
  unsupported: Object.fromEntries(Object.entries(unsupported).map(([k, v]) => [k, [...v].slice(0, 10)])),
};
await fs.writeFile(path.join(outDir, 'manifest-canvas-report.json'), JSON.stringify(report, null, 1));
// Optional: write the repo-side layout file the WWS importer reads (src/cms/layout.json).
if (args['emit-layout']) {
  const repo = path.resolve(args['emit-layout']);
  const idToSlug = new Map(pages.map(page => [page.id, page.slug]));
  const placeholder = value => JSON.parse(JSON.stringify(value), (key, v) => ((key === 'actionPageId' || key === 'pageId') && idToSlug.has(v) ? `slug:${idToSlug.get(v)}` : v));
  const pageFile = route => (route === '/' ? 'index.html' : `${route.replace(/^\//, '')}/index.html`);
  const layoutPages = [];
  for (const page of pages) {
    const file = pageFile(page.sourceRoute.replace(/\.html$/, ''));
    let html = null;
    try { html = await fs.readFile(path.join(repo, file), 'utf8'); } catch { /* page file not found: unhashed */ }
    const { sourceRoute, id, ...rest } = placeholder(page);
    if (rest.omitted?.length) note('collapsed content (accordions) is not part of the measured layout', page.sourceRoute);
    layoutPages.push({ ...rest, route: page.sourceRoute, source: { path: file, hash: html === null ? null : cyrb53(html) } });
  }
  const layout = {
    schemaVersion: 1, generator: 'wws-recreation-pipeline', generatedAt: new Date().toISOString(),
    // Design widths and the stored x/width reference per layout. The importer refuses a file whose reference differs from
    // its own CONTENT_WIDTHS (e.g. after docs/35 Option R moves tablet to 768), so data is never converted twice.
    devices: Object.fromEntries(manifest.devices.map(device => [device.name, { viewport: device.viewport, column: device.column, reference: device.reference ?? device.column }])),
    pages: layoutPages,
    unsupported: Object.fromEntries(Object.entries(unsupported).map(([k, v]) => [k, [...v].slice(0, 20)])),
  };
  await fs.mkdir(path.join(repo, 'src/cms'), { recursive: true });
  await fs.writeFile(path.join(repo, 'src/cms/layout.json'), JSON.stringify(layout));
  console.log(`Wrote ${path.join(repo, 'src/cms/layout.json')} (${(JSON.stringify(layout).length / 1024).toFixed(0)} KB, ${layoutPages.length} pages)`);
}
console.log(`Wrote ${pages.length} pages, ${report.objects} objects. Unsupported: ${Object.keys(report.unsupported).join('; ') || 'none'}`);
