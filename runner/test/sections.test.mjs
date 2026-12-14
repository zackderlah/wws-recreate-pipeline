import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { compareRegions, extractInPage } from '../lib/sections.mjs';
const { chromium } = createRequire('/home/johnny/Documents/web/wws-recreation-pipeline/package.json')('playwright');

const page = (shift = 0) => `<!doctype html><meta charset=utf-8><style>body{margin:0;font:16px sans-serif} section{padding:20px} .a{height:200px;background:#cde}
.b{height:300px;background:#edc;margin-top:${shift}px} .c{height:250px;background:#dec}</style>
<section class=a><h2>Programs</h2><p>Junior hoops fees and schedule for term one</p></section>
<section class=b><h2>Volunteers</h2><p>Blue card holders welcome to coach teams</p></section>
<section class=c><h2>Contact</h2><p>Call the committee for enquiries about registration</p></section>`;
async function regions(html) {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1000, height: 800 } });
  await p.setContent(html); const r = await p.evaluate(extractInPage, 'built'); await b.close(); return r;
}

test('identical pages: no section findings', async () => {
  const a = await regions(page(0)), b = await regions(page(0));
  const r = compareRegions({ src: a.bands, built: b.bands, srcH: a.pageH, builtH: b.pageH, width: 1000 });
  assert.deepEqual(r.findings, []);
});

test('REGRESSION: shifting one section fails QA even when total page height matches', async () => {
  const a = await regions(page(0));
  // shift Volunteers down 120px and remove the same 120px from the final section so full-page heights are IDENTICAL
  const shifted = page(120).replace('.c{height:250px', '.c{height:130px');
  const b = await regions(shifted);
  assert.equal(a.pageH, b.pageH, 'precondition: page heights match');
  const r = compareRegions({ src: a.bands, built: b.bands, srcH: a.pageH, builtH: b.pageH, width: 1000 });
  assert.ok(r.findings.some(f => f.kind === 'section-shift' && /Volunteers/.test(f.section)), JSON.stringify(r.findings));
  assert.ok(r.findings.some(f => f.kind === 'section-height' && /Contact/.test(f.section)));
});

test('missing text and missing section are reported', async () => {
  const a = await regions(page(0));
  const b = await regions(page(0).replace('Blue card holders welcome to coach teams', 'x').replace(/<section class=c>.*<\/section>/s, ''));
  const r = compareRegions({ src: a.bands, built: b.bands, srcH: a.pageH, builtH: b.pageH, width: 1000 });
  assert.ok(r.findings.some(f => f.kind === 'section-text' || f.kind === 'missing-section'));
  assert.ok(r.findings.some(f => f.kind === 'missing-section'));
});

test('finer-grained source boxes that add up to one built section are not reported as missing', () => {
  const B = (y, h, text) => ({ y, h, x: 0, w: 390, text, name: text.slice(0, 20), images: 0, tags: 'div' });
  const src = [B(0, 100, 'Contact us today for details'), B(100, 60, '07 4642 1834 call'), B(300, 200, 'Volunteers needed for coaching teams every Saturday')];
  const built = [B(0, 160, 'Contact us today for details 07 4642 1834 call'), B(300, 200, 'Volunteers needed for coaching teams every Saturday')];
  const r = compareRegions({ src, built, srcH: 600, builtH: 600, width: 390 });
  assert.deepEqual(r.findings, []);
});
