import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { judge, wwsElements } from '../tools/wws-gaps.mjs'; import { SUPPORT, ELEMENT } from '../tools/widgets.mjs';
const one = { pages: 1 };
test('reads the element list out of WWS code', () => { assert.deepEqual([...wwsElements("export const NATIVE_ELEMENT_TYPES: readonly X[] = [\n  'text',\n  // 'old'\n  'menu-widget',\n] as const")], ['text', 'menu-widget']); });
test('an element WWS does not have must be built, whatever the table says, and a started branch is named', () => {
  const r = judge({ 'form-embed': one }, new Set(['text', 'video']), ['origin/codex/embed-object', 'origin/codex/marquee-component']);
  assert.equal(r.build[0].element, 'embed'); assert.deepEqual(r.build[0].branches, ['origin/codex/embed-object']); });
test('once WWS has it, nothing is left to build', () => { assert.deepEqual(judge({ 'form-embed': one }, new Set(['embed'])).build, []); });
test('what stops working is built; what only looks different is listed; a shop is a decision; anything new is flagged', () => {
  const r = judge({ 'form-advanced-fields': one, 'sticky-header': one, store: one, gallery: one, 'brand-new': one }, new Set(Object.values(ELEMENT)), [], ['canvas']);
  assert.deepEqual([r.build, r.looks, r.decide, r.convert].map(l => l.map(x => x.feature)), [['form-advanced-fields'], ['sticky-header'], ['store'], ['gallery']]); assert.deepEqual(r.unknown, ['canvas', 'brand-new']); });
test('every feature with an element is in SUPPORT', () => { for (const k of Object.keys(ELEMENT)) assert.ok(SUPPORT[k], k); });
const load = () => { const g = {}; new Function('window', fs.readFileSync(new URL('../tools/transform.js', import.meta.url), 'utf8'))(g); return g.__wwsTransform; };
const run = w => { const pages = [{ slug: '/', sections: [{ id: 's', objects: [{ id: 'o', type: 'image', imageSrc: '/assets/poster-x.png', x: 10, y: 20, width: 300, height: 400, zIndex: 2 }] }] }];
  load()(pages, { native: { widgets: { 'poster-x': w }, forms: {}, menu: null } }, { resolveObject: o => o, resolveSectionHeight: () => 500, fontStack: f => f, rawBase: '' }); return pages[0].sections[0].objects[0]; };
test('an outside service becomes an Embed, a YouTube link a Video', () => {
  const e = run({ kind: 'embed', src: 'https://www.tradehq.com/x' }); assert.equal(e.type, 'embed'); assert.equal(e.embedSrc, 'https://www.tradehq.com/x'); assert.equal(e.label, 'tradehq.com embed'); assert.equal(e.videoEmbedUrl, undefined);
  assert.equal(run({ kind: 'video', src: 'https://www.youtube.com/embed/x' }).type, 'video'); });
test('a widget with no WWS element stops the import instead of becoming something else', () => { assert.throws(() => run({ kind: 'countdown' }), /no WWS element/); });
