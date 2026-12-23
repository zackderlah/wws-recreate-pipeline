#!/usr/bin/env node
// What does a site use that WWS cannot do yet? Run for every migration, before the import.
//   node wws-gaps.mjs <origin> <slug> [--pages=20] [--tabs=4] [--recheck] [--json]      env WWS_DIR = the ww-studio checkout
// Writes runner/state/gaps/<slug>.json and prints what to do. --recheck judges the last reading again (after building something).
//   build    would stop working in WWS: build the element first (docs/ADD-WWS-ELEMENT.md). The import refuses until it is done.
//   decide   too big to be one element (shop, login area): ask the user.
//   convert  WWS has it, the runner loses it: teach transform.js.
//   looks    works or reads the same, looks different.
//   unknown  drawn by something widgets.mjs does not know: look at the page, then add it to detectFeatures and SUPPORT.
// Exit code: 3 when something must be built, 0 otherwise.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { SUPPORT, ELEMENT } from './widgets.mjs';

const DECIDE = ['store', 'login-area'];
// words that name a feature in a ww-studio branch
const BRANCH = { 'scroll-animation': /scroll-anim/, 'parallax': /scroll-linked|parallax/, 'marquee': /marquee/, 'form': /form-styl/, 'inline-form': /form-styl/, 'form-advanced-fields': /form-(field|upload|styl)/, 'custom-font': /font/, 'sticky-header': /sticky|scroll-linked/, 'gallery': /gallery/ };

/** The element types WWS's own code lists. */
export const wwsElements = src => new Set([...(src.match(/NATIVE_ELEMENT_TYPES[^=]*=\s*\[([\s\S]*?)\]\s*as const/)?.[1] ?? '').matchAll(/^\s*'([\w-]+)'/gm)].map(m => m[1]));

/** Sort a site's features into what to do about each. */
export function judge(features, elements, branches = [], unknown = []) {
  const out = { build: [], decide: [], convert: [], looks: [], unknown: [...unknown] };
  for (const [feature, seen] of Object.entries(features)) {
    const s = SUPPORT[feature]; if (!s) { out.unknown.push(feature); continue; }
    const [wws, runner, weight, note] = s; const element = ELEMENT[feature]; const absent = element && !elements.has(element);
    const re = BRANCH[feature] ?? (element ? new RegExp(`(^|[/-])${element}(-|$)`) : new RegExp(feature)); const item = { feature, pages: seen.pages, element, note, branches: branches.filter(b => re.test(b)) };
    if (DECIDE.includes(feature)) out.decide.push(item);
    else if (absent) out.build.push({ ...item, note: `WWS has no "${element}" element` });
    else if (wws === 'yes') { if (runner !== 'converts') out.convert.push(item); }
    else if (runner !== 'converts' && (weight === 3 || (weight === 2 && runner === 'drops'))) out.build.push(item);
    else out.looks.push(item);
  }
  return out;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const T = path.dirname(fileURLToPath(import.meta.url)); const [site, slug, ...rest] = process.argv.slice(2); const opt = Object.fromEntries(rest.map(x => { const [k, v] = x.replace(/^--/, '').split('='); return [k, v ?? true]; }));
  if (!site || !slug) { console.error('usage: node wws-gaps.mjs <origin> <slug>'); process.exit(2); }
  const WWS = process.env.WWS_DIR ?? path.join(os.homedir(), 'wws-combined'); const file = path.join(T, '../state/gaps', `${slug}.json`); fs.mkdirSync(path.dirname(file), { recursive: true });
  let read; if (opt.recheck) read = JSON.parse(fs.readFileSync(file, 'utf8')); else {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gaps-')); fs.writeFileSync(path.join(tmp, 'list'), site + '\n');
    execFileSync('node', [path.join(T, 'site-audit.mjs'), `--list=${tmp}/list`, `--out=${tmp}/out`, `--pages=${opt.pages ?? 20}`, `--tabs=${opt.tabs ?? 4}`], { stdio: ['ignore', 'ignore', 'inherit'] });
    const r = JSON.parse(fs.readFileSync(path.join(tmp, 'out', fs.readdirSync(path.join(tmp, 'out')).find(f => f.endsWith('.json'))), 'utf8')); fs.rmSync(tmp, { recursive: true });
    if (!r.ok) { console.error(`${site} could not be read: ${r.error}`); process.exit(2); } read = { site, features: r.features, unknownSeen: r.unknown ?? [], pagesRead: r.pagesRead, notRead: r.errors, readAt: new Date().toISOString() }; }
  const elements = wwsElements(fs.readFileSync(path.join(WWS, 'project/src/data/elementType.ts'), 'utf8')); if (!elements.size) throw new Error('could not read the element list in elementType.ts');
  const branches = execFileSync('git', ['-C', WWS, 'branch', '-r', '--no-merged', 'HEAD', '--format=%(refname:short)']).toString().trim().split('\n').filter(b => b && !/\/(backup|wip)\//.test(b));
  const res = { ...read, ...judge(read.features, elements, branches, read.unknownSeen) }; fs.writeFileSync(file, JSON.stringify(res, null, 1));
  if (opt.json) console.log(JSON.stringify(res)); else {
    const line = x => `  ${x.feature} (${x.pages} page${x.pages === 1 ? '' : 's'})${x.note ? ': ' + x.note : ''}${x.branches.length ? `\n      already started in ww-studio: ${x.branches.join(', ')}` : ''}`;
    console.log(`${read.site}: ${read.pagesRead} pages read${read.notRead?.length ? `, ${read.notRead.length} could not be` : ''}`);
    for (const [k, t] of [['build', 'BUILD IN WWS BEFORE IMPORTING (would stop working)'], ['decide', 'ASK THE USER'], ['convert', 'WWS has it; the runner loses it'], ['looks', 'Will look different']]) if (res[k].length) console.log(`\n${t}\n${res[k].map(line).join('\n')}`);
    if (res.unknown.length) console.log(`\nNot recognised, look at the page: ${res.unknown.join(', ')}`); if (!res.build.length) console.log('\nNothing has to be built first.'); }
  if (res.build.length && !opt.json) process.exit(3);
}
