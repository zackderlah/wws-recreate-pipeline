// Runs inside a browser page (via page.evaluate). Returns plain data only; must stay self-contained.
export function measurePage() {
  const out = [];
  const pageX = window.scrollX, pageY = window.scrollY;
  const px = value => Math.round(value * 100) / 100;
  const rectOf = el => {
    const r = el.getBoundingClientRect();
    return { x: px(r.left + pageX), y: px(r.top + pageY), w: px(r.width), h: px(r.height) };
  };
  const cs = el => getComputedStyle(el);
  const transparent = value => !value || value === 'transparent' || /rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(value);
  const isVisible = el => {
    const s = cs(el);
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const textStyle = s => ({
    fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight, fontStyle: s.fontStyle,
    lineHeight: s.lineHeight, letterSpacing: s.letterSpacing, color: s.color, textAlign: s.textAlign,
    textDecoration: s.textDecorationLine, textTransform: s.textTransform,
  });
  const rel = url => { try { const u = new URL(url, location.href); return u.origin === location.origin ? u.pathname + u.search : u.href; } catch { return url; } };
  const INLINE = new Set(['inline', 'inline-block', 'inline-flex', 'contents']);
  const isInlineEl = el => INLINE.has(cs(el).display) && !['IMG', 'IFRAME', 'VIDEO', 'SVG', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(el.tagName.toUpperCase());
  const hasBlockDescendant = el => [...el.querySelectorAll('*')].some(child => !isInlineEl(child) && child.tagName !== 'BR');
  const topSection = el => {
    let found = null;
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (['SECTION', 'HEADER', 'FOOTER', 'NAV'].includes(node.tagName)) found = node;
    }
    return found;
  };
  const sections = [];
  const sectionIndex = el => {
    const section = topSection(el);
    if (!section) return -1;
    let index = sections.indexOf(section);
    if (index < 0) { sections.push(section); index = sections.length - 1; }
    return index;
  };
  let order = 0;
  // Stacking order: the nearest ancestor-or-self with an explicit z-index decides paint order.
  const zOf = el => {
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const s = cs(node);
      if (s.zIndex !== 'auto' && s.position !== 'static') return Number(s.zIndex);
    }
    return undefined;
  };
  // Clip rectangle from ancestors with overflow clipping (absent when nothing clips the element).
  const clipOf = el => {
    let clip = null;
    for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      const s = cs(node);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const r = rectOf(node);
      clip = clip ? (() => { const x = Math.max(clip.x, r.x), y = Math.max(clip.y, r.y); return { x, y, w: Math.max(0, Math.min(clip.x + clip.w, r.x + r.w) - x), h: Math.max(0, Math.min(clip.y + clip.h, r.y + r.h) - y) }; })() : r;
    }
    return clip ?? undefined;
  };
  // Stable identity across devices: structural path from <body> (tag + nth-of-type), plus a suffix for sub-objects.
  const keyOf = el => {
    const parts = [];
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      const same = [...node.parentElement.children].filter(c => c.tagName === node.tagName);
      parts.push(`${node.tagName.toLowerCase()}${same.length > 1 ? `:${same.indexOf(node) + 1}` : ''}`);
    }
    return parts.reverse().join('>');
  };
  const forms = [...document.querySelectorAll('form')];
  const isNavPart = el => Boolean(el.closest('nav') || el.closest('button[aria-controls]'));
  const base = (kind, el, extra) => ({ id: `o${++order}`, key: `${keyOf(el)}#${kind}`, ...(el.closest('form') ? { inForm: forms.indexOf(el.closest('form')) } : {}), ...(isNavPart(el) ? { inNav: true } : {}), kind, section: sectionIndex(el), tag: el.tagName.toLowerCase(), ...(el.id ? { elementId: el.id } : {}), box: rectOf(el), zIndex: zOf(el), clip: clipOf(el), position: cs(el).position !== 'static' ? cs(el).position : undefined, ...extra });

  // Inline runs: walk child nodes and record style changes relative to the parent block.
  const runsOf = block => {
    const blockStyle = cs(block);
    const runs = [];
    const visit = (node, inherited) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent.replace(/\s+/g, ' ');
        if (text) runs.push({ text, ...inherited });
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.tagName === 'BR') { runs.push({ text: '\n' }); return; }
        if (!isVisible(node)) return;
        const s = cs(node);
        const diff = { ...inherited };
        if (s.color !== blockStyle.color) diff.color = s.color;
        if (s.fontWeight !== blockStyle.fontWeight) diff.fontWeight = s.fontWeight;
        if (s.fontFamily !== blockStyle.fontFamily) diff.fontFamily = s.fontFamily;
        if (s.fontSize !== blockStyle.fontSize) diff.fontSize = s.fontSize;
        if (s.fontStyle !== blockStyle.fontStyle) diff.fontStyle = s.fontStyle;
        if (s.textDecorationLine !== blockStyle.textDecorationLine) diff.textDecoration = s.textDecorationLine;
        if (node.tagName === 'A' && node.getAttribute('href')) diff.href = node.getAttribute('href');
        for (const child of node.childNodes) visit(child, diff);
      }
    };
    for (const child of block.childNodes) visit(child, {});
    // Trim the leading/trailing whitespace a browser collapses.
    if (runs.length) { runs[0].text = runs[0].text.replace(/^\s+/, ''); runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, ''); }
    return runs.filter(run => run.text !== '');
  };

  const walk = el => {
    if (!isVisible(el)) return;
    const tag = el.tagName.toLowerCase();
    const s = cs(el);
    if (['script', 'style', 'meta', 'link', 'title', 'head', 'noscript', 'template', 'source'].includes(tag)) return;

    // Decorated box (background, border, shadow).
    const borderW = ['Top', 'Right', 'Bottom', 'Left'].map(side => parseFloat(s[`border${side}Width`]) || 0);
    const hasBorder = borderW.some(w => w > 0) && !transparent(s.borderTopColor);
    const hasBg = !transparent(s.backgroundColor) || s.backgroundImage !== 'none';
    if (tag !== 'body' && tag !== 'html' && (hasBg || hasBorder || s.boxShadow !== 'none') && !['img', 'svg', 'input', 'select', 'textarea'].includes(tag)) {
      out.push(base('box', el, {
        style: {
          backgroundColor: s.backgroundColor, backgroundImage: s.backgroundImage === 'none' ? undefined : s.backgroundImage.replace(/url\("?([^")]+)"?\)/g, (m, u) => `url(${rel(u)})`),
          backgroundSize: s.backgroundSize, backgroundPosition: s.backgroundPosition,
          border: hasBorder ? `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}` : undefined,
          borderRadius: s.borderRadius !== '0px' ? s.borderRadius : undefined, boxShadow: s.boxShadow !== 'none' ? s.boxShadow : undefined,
        },
      }));
    }

    if (tag === 'img') {
      const image = el;
      out.push(base('image', el, {
        src: rel(image.currentSrc || image.src), alt: image.alt || '', natural: { w: image.naturalWidth, h: image.naturalHeight },
        objectFit: s.objectFit, objectPosition: s.objectPosition, borderRadius: s.borderRadius !== '0px' ? s.borderRadius : undefined,
        link: el.closest('a')?.getAttribute('href') ?? undefined,
      }));
      return;
    }
    if (tag === 'svg') { out.push(base('svg', el, { markup: el.outerHTML.slice(0, 20000), color: s.color, fill: s.fill })); return; }
    if (tag === 'iframe' || tag === 'video') { out.push(base('embed', el, { src: rel(el.currentSrc || el.getAttribute('src') || ''), title: el.getAttribute('title') || '' })); return; }
    if (['input', 'select', 'textarea'].includes(tag)) {
      if (el.type === 'hidden') return;
      const labelEl = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : el.closest('label');
      out.push(base('control', el, {
        control: tag === 'input' ? el.type : tag, name: el.name || undefined, placeholder: el.placeholder || undefined,
        required: el.required || undefined, label: labelEl ? labelEl.textContent.trim().replace(/\s+/g, ' ') : undefined,
        options: tag === 'select' ? [...el.options].map(o => o.textContent.trim()) : undefined,
        style: { ...textStyle(s), backgroundColor: s.backgroundColor, border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, borderRadius: s.borderRadius },
      }));
      return;
    }

    const textual = [...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim()) || [...el.children].some(c => isInlineEl(c) && c.textContent.trim());
    // An inline child with its own background/border (a button inside a paragraph) needs its own box: walk into it.
    const hasDecoratedInline = [...el.children].some(child => { const c = cs(child); return !transparent(c.backgroundColor) || c.backgroundImage !== 'none' || ((parseFloat(c.borderTopWidth) || 0) > 0 && !transparent(c.borderTopColor)); });
    if (textual && !hasBlockDescendant(el) && !hasDecoratedInline) {
      const runs = runsOf(el);
      if (runs.length) {
        // Use the browser's own line boxes: handles flex centring, fixed heights and shrink-wrapped text.
        const range = document.createRange();
        range.selectNodeContents(el);
        const rects = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
        if (!rects.length) return;
        const first = rects.reduce((a, r) => (r.top < a.top ? r : a), rects[0]);
        const lineTops = [...new Set(rects.map(r => Math.round(r.top)))];
        const lh = parseFloat(s.lineHeight) || first.height;
        const left = Math.min(...rects.map(r => r.left)), right = Math.max(...rects.map(r => r.right));
        const top = first.top - (lh - first.height) / 2;
        out.push(base('text', el, {
          box: { x: px(left + pageX), y: px(top + pageY), w: px(right - left), h: px(lineTops.length * lh) },
          lineCount: lineTops.length,
          style: textStyle(s), runs, link: tag === 'a' ? el.getAttribute('href') ?? undefined : undefined,
          heading: /^h[1-6]$/.test(tag) ? Number(tag[1]) : undefined,
        }));
      }
      return;
    }
    for (const child of el.children) walk(child);
  };
  walk(document.body);

  const fontFaces = [];
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) {
        if (rule instanceof CSSFontFaceRule) {
          const src = rule.style.getPropertyValue('src').match(/url\(["']?([^"')]+)/)?.[1];
          fontFaces.push({ family: rule.style.getPropertyValue('font-family').replace(/["']/g, ''), weight: rule.style.getPropertyValue('font-weight') || '400', style: rule.style.getPropertyValue('font-style') || 'normal', src: src ? rel(src) : undefined });
        }
      }
    } catch { /* cross-origin sheet */ }
  }
  // Navigation structure comes from the DOM, not from what is currently visible: dropdown items are hidden
  // until opened, and the whole nav is hidden behind a hamburger on small screens.
  const navItems = list => [...list.children].filter(li => li.tagName === 'LI').map(li => {
    const details = li.querySelector(':scope > details');
    const link = li.querySelector(':scope > a');
    if (details) {
      const sub = details.querySelector(':scope > ul');
      return { label: details.querySelector(':scope > summary')?.textContent.trim().replace(/\s+/g, ' '), href: null, children: sub ? navItems(sub) : [] };
    }
    const nested = li.querySelector(':scope > ul');
    return { label: link?.textContent.trim().replace(/\s+/g, ' '), href: link?.getAttribute('href') ?? null, current: link?.getAttribute('aria-current') === 'page' || undefined, children: nested ? navItems(nested) : [] };
  });
  const menus = [...document.querySelectorAll('nav')].filter(nav => nav.querySelector('ul')).map(nav => {
    const first = nav.querySelector('a');
    const toggle = document.querySelector(`button[aria-controls="${nav.id}"]`);
    const navStyle = first ? cs(first) : null;
    // Open the hamburger once to learn the real panel size, then close it again.
    let openPanel;
    if (toggle && isVisible(toggle)) {
      toggle.click();
      if (isVisible(nav)) openPanel = rectOf(nav);
      toggle.click();
    }
    return {
      openPanel,
      label: nav.getAttribute('aria-label') || undefined, items: navItems(nav.querySelector('ul')),
      navBox: isVisible(nav) ? rectOf(nav) : undefined, toggleBox: toggle && isVisible(toggle) ? rectOf(toggle) : undefined,
      style: navStyle ? { color: navStyle.color, fontFamily: navStyle.fontFamily, fontSize: navStyle.fontSize, fontWeight: navStyle.fontWeight } : undefined,
    };
  });
  // Content that exists but is collapsed (closed accordions / <details>) is not in the measured layout; record it so the
  // layout can declare what it omitted.
  const collapsed = [...document.querySelectorAll('details:not([open])')].map(d => ({ label: (d.querySelector('summary')?.textContent ?? '').trim().replace(/\s+/g, ' '), text: (d.textContent ?? '').replace(/\s+/g, ' ').trim() })).filter(c => c.text);
  const bodyStyle = cs(document.body);
  return {
    collapsed,
    pageHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
    pageWidth: document.documentElement.scrollWidth,
    pageBackground: !transparent(bodyStyle.backgroundColor) ? bodyStyle.backgroundColor : cs(document.documentElement).backgroundColor,
    title: document.title, fontFaces, menus,
    sections: sections.map(section => ({ tag: section.tagName.toLowerCase(), className: section.className || undefined, box: rectOf(section) })),
    objects: out,
  };
}

