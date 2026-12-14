// Real section bounds on BOTH sides, aligned by content, compared by gap/height/width/text/pixels.
// A page is never passed because its full height matches: each section must line up.
export const TOL = { gapPx: 24, heightPx: 32, heightPct: 0.12, widthPct: 0.08, textRecall: 0.85, pixel: 0.25 };

// Runs in the browser. kind 'source' descends single-child wrappers (WebWave: body > #body > #container > .w-object*);
// kind 'built' takes header/nav/section/footer landmarks. Both are then clustered into vertical bands.
export function extractInPage(kind) {
  const vis = el => { const s = getComputedStyle(el), r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.height > 5 && r.width > 5 && !['SCRIPT', 'STYLE', 'LINK', 'NOSCRIPT', 'META'].includes(el.tagName); };
  const kids = el => [...el.children].filter(vis);
  const pageH = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
  let cands;
  if (kind === 'built') cands = [...document.querySelectorAll('body > header, body > nav, main > *, body > section, body > footer, body > div > section, body > div > header, body > div > footer')].filter(vis);
  else { let root = document.body; for (let i = 0; i < 6; i++) { const k = kids(root); if (k.length === 1) root = k[0]; else break; } cands = kids(root); }
  const items = cands.map(el => { const r = el.getBoundingClientRect(); return { el, y: r.y + scrollY, h: r.height, x: r.x, w: r.width }; })
    .filter(i => i.h < pageH * 0.8 || cands.length === 1).sort((a, b) => a.y - b.y);
  const bands = [];
  for (const it of items) {
    const last = bands[bands.length - 1];
    if (last && it.y < last.y1 - 4) { last.y1 = Math.max(last.y1, it.y + it.h); last.y0 = Math.min(last.y0, it.y); last.x0 = Math.min(last.x0, it.x); last.x1 = Math.max(last.x1, it.x + it.w); last.els.push(it.el); }
    else bands.push({ y0: Math.max(0, it.y), y1: it.y + it.h, x0: it.x, x1: it.x + it.w, els: [it.el] });
  }
  return { pageH, bands: bands.map(b => {
    const text = b.els.map(e => e.innerText || '').join(' ').replace(/\s+/g, ' ').trim();
    const head = b.els.map(e => e.querySelector?.('h1,h2,h3,h4')?.textContent || '').find(Boolean) || text.slice(0, 40);
    return { y: Math.round(b.y0), h: Math.round(b.y1 - b.y0), x: Math.round(b.x0), w: Math.round(b.x1 - b.x0), text, name: head.trim().slice(0, 48), images: b.els.flatMap(e => [...(e.tagName === 'IMG' ? [e] : []), ...e.querySelectorAll('img')]).length, tags: [...new Set(b.els.map(e => e.tagName.toLowerCase()))].join(',') };
  }) };
}

const words = t => (t.toLowerCase().match(/[a-z0-9$@.]{2,}/g) || []);
const jaccard = (a, b) => { const A = new Set(a), B = new Set(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / (A.size + B.size - n); };
const recall = (src, built) => { const B = new Set(built); const S = [...new Set(src)]; return S.length ? S.filter(w => B.has(w)).length / S.length : 1; };

// Monotone alignment of source bands to built bands.
export function align(src, built, srcH, builtH) {
  const sim = (a, b) => { const wa = words(a.text), wb = words(b.text);
    if (wa.length >= 3 || wb.length >= 3) return Math.max(jaccard(wa, wb), recall(wa, wb) * 0.8);
    return 0.3 - Math.abs(a.y / srcH - b.y / builtH); };
  const n = src.length, m = built.length, S = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0)), pick = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const s = sim(src[i - 1], built[j - 1]);
    const diag = s >= 0.25 ? S[i - 1][j - 1] + s : -1;
    S[i][j] = Math.max(diag, S[i - 1][j], S[i][j - 1]); pick[i][j] = S[i][j] === diag ? 1 : S[i][j] === S[i - 1][j] ? 2 : 3;
  }
  const pairs = []; let i = n, j = m;
  while (i > 0 && j > 0) { if (pick[i][j] === 1) { pairs.unshift([i - 1, j - 1]); i--; j--; } else if (pick[i][j] === 2) i--; else j--; }
  return pairs;
}

// The two sides split a page at different granularity (WebWave: one object per text box; build: one <section> per region).
// Merge ADJACENT bands on one side when their combined text equals a single band on the other side. Never merges on gap alone.
const mergeBands = (a, b) => { const y = Math.min(a.y, b.y), y1 = Math.max(a.y + a.h, b.y + b.h), x = Math.min(a.x, b.x), x1 = Math.max(a.x + a.w, b.x + b.w);
  return { y, h: y1 - y, x, w: x1 - x, text: `${a.text} ${b.text}`.trim(), name: a.name || b.name, images: a.images + b.images, tags: a.tags }; };
function coalesce(list, other) {
  const out = [...list];
  for (let again = true; again;) { again = false;
    for (let i = 0; i < out.length - 1 && !again; i++) {
      const wa = words(out[i].text), wb = words(out[i + 1].text); if (wa.length < 2 || wb.length < 2) continue;
      const u = words(`${out[i].text} ${out[i + 1].text}`);
      const hit = other.find(o => { const wo = words(o.text); return wo.length >= 3 && recall(u, wo) >= 0.9 && recall(wo, u) >= 0.9 && jaccard(wa, wo) < 0.8 && jaccard(wb, wo) < 0.8; });
      if (hit) { out.splice(i, 2, mergeBands(out[i], out[i + 1])); again = true; }
    } }
  return out;
}

// Pure comparison: returns findings keyed by section. No pixels here (so it is unit-testable); pixel ratios are merged by the caller.
export function compareRegions({ src, built, srcH, builtH, width, tol = TOL }) {
  src = coalesce(src, built); built = coalesce(built, src);
  const findings = [], pairs = align(src, built, srcH, builtH);
  const matchedS = new Set(pairs.map(p => p[0])), matchedB = new Set(pairs.map(p => p[1]));
  src.forEach((s, i) => { if (!matchedS.has(i) && words(s.text).length + s.images > 0) findings.push({ kind: 'missing-section', section: s.name || `source #${i}`, detail: `source section at y=${s.y} h=${s.h} has no match in the build` }); });
  built.forEach((b, j) => { if (!matchedB.has(j)) findings.push({ kind: 'extra-section', section: b.name || `built #${j}`, detail: `built section at y=${b.y} h=${b.h} has no source counterpart` }); });
  let prev = null; const rows = [];
  for (const [i, j] of pairs) {
    const adjacent = prev && i === prev.i + 1 && j === prev.j + 1;
    const s = src[i], b = built[j], name = s.name || b.name || `#${i}`;
    const gapS = prev ? s.y - prev.s.y - prev.s.h : s.y, gapB = prev ? b.y - prev.b.y - prev.b.h : b.y;
    const row = { section: name, srcY: s.y, builtY: b.y, srcH: s.h, builtH: b.h, gapDelta: gapB - gapS, heightDelta: b.h - s.h, widthDelta: b.w - s.w, textRecall: +recall(words(s.text), words(b.text)).toFixed(2) };
    if ((!prev || adjacent) && Math.abs(row.gapDelta) > tol.gapPx) findings.push({ kind: 'section-shift', section: name, detail: `gap before section ${gapS}→${gapB}px (${row.gapDelta > 0 ? '+' : ''}${row.gapDelta}); y ${s.y}→${b.y}` });
    if (Math.abs(row.heightDelta) > Math.max(tol.heightPx, tol.heightPct * s.h)) findings.push({ kind: 'section-height', section: name, detail: `height ${s.h}→${b.h} (${row.heightDelta > 0 ? '+' : ''}${row.heightDelta}px)` });
    if (Math.abs(row.widthDelta) > tol.widthPct * width && s.w > 0.5 * width && Math.abs(row.widthDelta) > 0.2 * width) findings.push({ kind: 'section-width', section: name, detail: `width ${s.w}→${b.w}` });
    if (row.textRecall < tol.textRecall && words(s.text).length >= 3) findings.push({ kind: 'section-text', section: name, detail: `only ${Math.round(row.textRecall * 100)}% of source words present` });
    rows.push({ ...row, i, j }); prev = { s, b, i, j };
  }
  const order = pairs.map(p => p[1]); if (order.some((v, k) => k && v < order[k - 1])) findings.push({ kind: 'section-order', section: '*', detail: 'section order differs' });
  return { findings, rows, pairs, srcBands: src, builtBands: built };
}

// Breakpoints actually declared by the live CSS (min/max-width media queries) -> widths to test just below/at each.
export async function discoverBreakpoints(page) {
  const bps = await page.evaluate(async () => {
    const out = new Set(); const scan = rules => { for (const r of rules) { if (r.media) for (const m of r.media) for (const x of String(m).matchAll(/(min|max)-width:\s*(\d+(?:\.\d+)?)px/g)) out.add(+x[2] + (x[1] === 'min' ? 0 : 1)); if (r.cssRules) scan(r.cssRules); } };
    for (const ss of document.styleSheets) { try { scan(ss.cssRules); } catch { try { const css = await (await fetch(ss.href)).text(); for (const x of css.matchAll(/(min|max)-width:\s*(\d+(?:\.\d+)?)px/g)) out.add(+x[2] + (x[1] === 'min' ? 0 : 1)); } catch {} } }
    return [...out];
  });
  return bps.filter(w => w >= 320 && w <= 1600).sort((a, b) => a - b);
}
