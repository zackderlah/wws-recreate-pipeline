#!/usr/bin/env node
// One local-only Academy Basketball pilot. Local QA only: no push, no Sheets write, no WWS import, no publish.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from './lib/db.mjs';
import { loadApprovedRows } from './lib/sheet.mjs';
import { adapters } from './lib/providers.mjs';
import { verifyIsolation, sandboxed } from './lib/sandbox.mjs';
import { runWorker } from './lib/worker.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => { const m = a.match(/^--([^=]+)(?:=(.*))?$/); return m ? [m[1], m[2] ?? true] : [a, true]; }));
const pipelineDir = path.resolve(args.pipeline ?? path.join(here, '../../wws-recreation-pipeline'));
const stateDir = path.join(here, 'state');
const policy = JSON.parse(fs.readFileSync(path.join(here, 'config/policy.json'), 'utf8'));
const SITE = 'academybasketball.com.au', MODEL = policy.providers.claude.allowedModels[0]; // claude-sonnet-5-5
const stage = args.stage ?? 'all';

const row = loadApprovedRows(path.join(here, 'fixtures/sheet-snapshot.json'), policy).find(r => r.canonical === SITE);
const probe = adapters.claude.probe(policy);
if (!probe.enabled) { console.error('claude adapter disabled:', probe.reasons); process.exit(3); }

const store = openDb(path.join(stateDir, 'runner.db'));
store.upsertSite({ canonical: SITE, sheetName: row.site, sourceUrl: row.sourceUrl, mode: row.mode });
const lease = store.claim({ site: SITE, owner: `pilot-${process.pid}`, provider: 'claude', leaseSeconds: policy.leaseSeconds, workspaceRoot: path.join(stateDir, 'workspaces') });
if (!lease) { console.error('site is claimed by another live attempt (or already complete)'); process.exit(4); }
const hb = () => store.heartbeat({ site: SITE, attemptId: lease.attemptId, token: lease.token, leaseSeconds: policy.leaseSeconds });
const ws = lease.workspace; const repo = path.join(ws, 'repo'); const inputs = path.join(ws, 'inputs');
fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(path.join(inputs, 'source'), { recursive: true });
const capture = path.join(stateDir, 'artifacts', SITE, 'capture/recreation/source');
const finish = (state, code = 0) => { try { store.release({ site: SITE, attemptId: lease.attemptId, token: lease.token, state }); } catch {} process.exit(code); };

// 1. isolation proof BEFORE any worker launches
const iso = verifyIsolation({ stateDir, workspace: ws, readOnly: { [inputs]: '/input', [capture]: '/input/source', ...(args['qa-dir'] ? { [path.resolve(args['qa-dir'])]: '/qa' } : {}) }, pipelineDir, siblingDirs: [path.resolve(pipelineDir, '../beyondbooks-recreation-wws'), path.resolve(here, '..')] });
fs.writeFileSync(path.join(ws, 'isolation-report.json'), JSON.stringify(iso, null, 1));
if (!iso.verified) { console.error('ISOLATION NOT VERIFIED — worker not launched:', iso.problems ?? iso.reason); finish('blocked-isolation', 5); }
console.log('isolation verified');

// 2. inputs: pipeline rules + sheet prompt (copies; the worker never sees the pipeline checkout)
for (const f of ['.cursor/rules/wws-recreation.mdc', '.cursor/rules/wws-github-import.mdc', 'prompts/recreate-site.md']) fs.copyFileSync(path.join(pipelineDir, f), path.join(inputs, path.basename(f)));
fs.writeFileSync(path.join(inputs, 'sheet-prompt.txt'), row.claudePrompt);
// 3. trusted dependency install on the host (no worker, no secrets): same Astro/Tailwind versions the Beyond Books fixture builds with
if (args['seed-repo']) { // repair pass: start from the previous attempt's repo (artifact reuse; no reinstall)
  fs.cpSync(path.resolve(args['seed-repo']), repo, { recursive: true });
  if (args['qa-feedback']) fs.copyFileSync(path.resolve(args['qa-feedback']), path.join(inputs, 'qa-feedback.txt'));
}
if (!fs.existsSync(path.join(repo, 'node_modules/astro'))) {
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'academy-basketball-recreation-wws', private: true, type: 'module', scripts: { build: 'astro build', dev: 'astro dev', astro: 'astro' },
    dependencies: { astro: '^7.3.8', tailwindcss: '^4.0.0', '@tailwindcss/vite': '^4.0.0' } }, null, 2));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME };
  const r = spawnSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: repo, env, encoding: 'utf8' }); // PATH-resolved npm wrapper; no tokens in env
  if (r.status !== 0) { console.error(r.stderr); finish('install-failed', 6); }
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo }); fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\ndist\n.astro\n');
}
if (stage === 'prep') finish('prepared');

const promptFor = extra => `You are building a local-only recreation of Academy Basketball for the WWS GitHub import.

Read first: /input/wws-github-import.mdc, /input/wws-recreation.mdc, /input/recreate-site.md, /input/sheet-prompt.txt.
Source evidence (read-only): /input/source/ — pages/home and pages/contact each have desktop.png (1440), tablet.png (1024), mobile.png (390), dom.html and structure.json; assets/ holds the downloaded images; site-data.json lists asset origins.
Write only inside /work/repo (Astro 7 + Tailwind 4 already installed in /work/repo/node_modules; do NOT run npm). Build with: node node_modules/astro/astro.mjs build

Deliver:
- src/pages/index.astro and src/pages/contact.astro (or one catch-all that is ONLY for (const [path, page] of Object.entries(cms.pageContent)) ), src/cms/content.json keyed by path ("/" and "/contact"), shared Layout/nav/footer components, real <nav>, every visible region wrapped in <section>, hero as a real <img>.
- Copy every needed image from /input/source/assets into /work/repo/public/assets and reference as /assets/... (no hotlinks, no CSS background heroes). Use ALL text exactly as the source shows (fees, ages, schedules, venue, committee, phone 07 4642 1834, Blue Card link, enquiry form fields + labels).
- The enquiry form: a real <form> with labelled fields matching the source; no action URL that submits anywhere (action="#" with no script); record in RECREATION_REPORT.md that the third-party endpoint is unconfirmed.
- Canvas-safe layout contract: no CSS grid, no fixed/sticky, containers <= 1024px, breakpoints only 1024/820/600. Match the source screenshots at 1440, 1024 and 390 (tablet is judged at 640 too). Do not redesign or invent content.
- Write /work/repo/RECREATION_REPORT.md: route map, assets used, missing assets, unsupported features, anything you could not match. Do not commit; do not touch git remotes.
Do not claim pixel-perfect or import-ready. This is a Local QA pass only.
${extra ?? ''}`;

// 4. worker (sandboxed, Sonnet, medium) + bounded repair loop
let repairs = 0; let extra = args['qa-feedback'] ? '\nREPAIR PASS: the repo already exists in /work/repo. Fix ONLY the findings in /input/qa-feedback.txt; keep everything else. Paired screenshots are in /qa/<page>-<width>.{source,built,diff}.png (source = live site). Images are already in /work/repo/public/assets. Spacing/height/section-order findings are real geometry differences: adjust section margins, paddings and widths until source and build sections line up at 1440, 1024, 640 and 390; the hero card/title overlay may stay stacked if the layout contract requires it, but say so in RECREATION_REPORT.md.' : '';
for (;;) {
  const label = repairs === 0 ? 'build' : `repair-${repairs}`;
  console.log(`launching worker (${label}) model=${MODEL} effort=${policy.requiredEffort}`);
  const res = await runWorker({ policy, model: MODEL, prompt: promptFor(extra), workspace: ws, readOnly: { [inputs]: '/input', [capture]: '/input/source', ...(args['qa-dir'] ? { [path.resolve(args['qa-dir'])]: '/qa' } : {}) }, logFile: path.join(ws, `worker-${label}.jsonl`), onHeartbeat: hb });
  fs.writeFileSync(path.join(ws, `worker-${label}.summary.json`), JSON.stringify({ ...res, result: String(res.result).slice(0, 4000) }, null, 1));
  console.log(JSON.stringify({ label, ok: res.ok, stopped: res.stopped, models: res.modelsSeen, foreign: res.foreignModels, cost: res.costUsd, turns: res.turns }));
  if (!res.ok) { console.error('worker stopped:', res.stopped ?? res.foreignModels ?? res.result); finish(res.stopped ? 'stopped' : 'failed', 7); }
  fs.copyFileSync(path.join(here, 'lib/astro-build.mjs'), path.join(ws, 'astro-build.mjs'));
  const b = sandboxed({ workspace: ws, readOnly: {} }, '/usr/bin/node', ['/work/astro-build.mjs']);
  fs.writeFileSync(path.join(ws, `build-${label}.log`), `${b.stdout}\n${b.stderr}`);
  console.log(`build exit ${b.status}`);
  break;
}
finish('built');
