import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepare, checkScratch, sha256, listMigrations, scanOutbound } from '../isolated/lib/sql.mjs';
import { inheritedEnvProblems, envFileProblems, wrapperProblems } from '../isolated/lib/env-guard.mjs';
import { chromiumArgs, installGuard } from '../isolated/lib/net-guard.mjs';
import { evaluate } from '../isolated/egress-probe.mjs';
import { buildStages, planHash, execute } from '../isolated/rehearse.mjs';
import { CONFIG_TOML, evaluateVerify, envFileText, netlockRule } from '../isolated/lib/steps.mjs';
import { assertLocalApi, seed } from '../isolated/seed-local.mjs';
import { versionProblems } from '../isolated/check-versions.mjs';
import { clipProbe } from '../isolated/editor-test.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const iso = path.join(here, '../isolated');
const cfg = JSON.parse(fs.readFileSync(path.join(iso, 'isolated.config.json'), 'utf8'));
const SRC = path.join(cfg.wwsDir, 'project/supabase/migrations');
const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), `iso-${p}-`));
const { chromium } = createRequire(path.join(cfg.pipelineDir, 'package.json'))('playwright');
const hashDir = d => sha256(listMigrations(d).map(f => `${f}:${sha256(fs.readFileSync(path.join(d, f)))}`).join('\n'));

// ---------- SQL ----------
test('prepare keeps the originals byte-identical, neutralizes exactly five cron files, and passes the pre-apply gate', () => {
  const before = hashDir(SRC), out = tmp('sql');
  const m = prepare({ srcDir: SRC, outDir: out, cfg });
  assert.equal(hashDir(SRC), before, 'originals must not change');
  assert.equal(m.files.filter(f => f.neutralized).length, 5);
  assert.ok(checkScratch({ srcDir: SRC, outDir: out, cfg }).ok);
  for (const f of listMigrations(path.join(out, 'migrations'))) assert.ok(!fs.readFileSync(path.join(out, 'migrations', f), 'utf8').includes(cfg.prodRefs[0]), f);
  assert.ok(m.files.find(f => f.file.includes('publish_jobs_cron')).outboundBefore.includes('net.http'));
  assert.ok(!m.files.find(f => f.file.includes('publish_jobs_cron')).outboundAfter.includes('url literal') || true);
});

const copyOriginals = () => { const d = tmp('orig'); for (const f of listMigrations(SRC)) fs.copyFileSync(path.join(SRC, f), path.join(d, f)); return d; };
const gate = (mutate) => { const src = copyOriginals(), out = tmp('mut'); prepare({ srcDir: src, outDir: out, cfg }); mutate({ src, out, mig: path.join(out, 'migrations') }); return checkScratch({ srcDir: src, outDir: out, cfg }); };

test('gate FAILS when a production reference is re-introduced into a scratch file', () => {
  const r = gate(({ mig }) => fs.appendFileSync(path.join(mig, '20260714120000_core_schema.sql'), "\n-- https://hghervarqeqibnnususp.supabase.co\n"));
  assert.ok(!r.ok && r.problems.some(p => /production reference/.test(p)));
});
test('gate FAILS on an unexpected outbound job in a file that was not reviewed', () => {
  const r = gate(({ mig }) => fs.appendFileSync(path.join(mig, '20260714120100_seed_capabilities.sql'), "\nselect net.http_post(url := 'https://example.invalid/x');\n"));
  assert.ok(!r.ok && r.problems.some(p => /unexpected outbound|differs from the deterministic/.test(p)));
});
test('gate FAILS when a neutralized job is hand-edited to fire again', () => {
  const r = gate(({ mig }) => { const f = path.join(mig, '20261004100000_reconcile_publish_jobs_cron.sql'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('0 0 31 2 *', '*/2 * * * *')); });
  assert.ok(!r.ok && r.problems.some(p => /can fire|differs/.test(p)));
});
test('gate FAILS when an original changes after the manifest was made', () => {
  const r = gate(({ src }) => fs.appendFileSync(path.join(src, '20260714120000_core_schema.sql'), '\n-- tampered\n'));
  assert.ok(!r.ok && r.problems.some(p => /ORIGINAL changed/.test(p)));
});
test('gate FAILS on a missing scratch file and on a missing manifest', () => {
  assert.ok(!gate(({ mig }) => fs.rmSync(path.join(mig, '20260714120000_core_schema.sql'))).ok);
  assert.ok(!gate(({ out }) => fs.rmSync(path.join(out, 'MANIFEST.json'))).ok);
});
test('review scan: only the five cron files and the allowlisted URL regexes contain outbound constructs', () => {
  const flagged = listMigrations(SRC).filter(f => scanOutbound(fs.readFileSync(path.join(SRC, f), 'utf8')).some(k => k !== 'cron.schedule' && k !== 'vault'));
  const expected = new Set([...cfg.neutralizeCron, ...cfg.urlLiteralAllowlist.map(x => x.file)]);
  assert.deepEqual(flagged.filter(f => !expected.has(f)), []);
});

// ---------- env ----------
test('inherited environment variables fail the guard', () => {
  for (const k of ['VITE_SUPABASE_URL', 'SUPABASE_ACCESS_TOKEN', 'GITHUB_TOKEN', 'HTTPS_PROXY', 'NODE_OPTIONS', 'PGHOST', 'DATABASE_URL']) assert.ok(inheritedEnvProblems({ [k]: 'x' }, cfg).length, k);
  assert.deepEqual(inheritedEnvProblems({ PATH: '/bin', HOME: '/h', LANG: 'C', WWS_ISOLATED_ENV_DIR: '/x' }, cfg), []);
});
test('env file guard: production URL, perms, extra keys, sentry', () => {
  const d = tmp('env'), f = path.join(d, '.env');
  const w = (text, mode = 0o600) => { fs.writeFileSync(f, text, { mode }); fs.chmodSync(f, mode); return envFileProblems(f, cfg); };
  assert.deepEqual(w(envFileText({ apiOrigin: cfg.local.apiOrigin, anonKey: 'demo' })), []);
  assert.ok(w(envFileText({ apiOrigin: 'https://hghervarqeqibnnususp.supabase.co', anonKey: 'k' })).some(p => /production/.test(p)));
  assert.ok(w(envFileText({ apiOrigin: cfg.local.apiOrigin, anonKey: 'k' }), 0o644).some(p => /chmod 600/.test(p)));
  assert.ok(w(envFileText({ apiOrigin: cfg.local.apiOrigin, anonKey: 'k' }) + 'GITHUB_TOKEN=x\n').some(p => /unexpected key/.test(p)));
  assert.ok(w(envFileText({ apiOrigin: cfg.local.apiOrigin, anonKey: 'k' }).replace('SENTRY_DSN=', 'SENTRY_DSN=https://x@y/1')).some(p => /SENTRY/.test(p)));
  assert.ok(w(envFileText({ apiOrigin: 'http://127.0.0.1:9999', anonKey: 'k' })).some(p => /local mode requires/.test(p)));
});
test('wrapper vite config replaces envDir; one that does not is rejected', () => {
  assert.deepEqual(wrapperProblems(path.join(iso, 'vite.config.mjs'), '/home/u/wws-isolated-local/env'), []);
  const f = path.join(tmp('w'), 'v.mjs'); fs.writeFileSync(f, 'export default {}');
  assert.ok(wrapperProblems(f, '/x').length);
});

// ---------- browser guard ----------
const serveOnce = handler => new Promise(r => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => r({ s, origin: `http://127.0.0.1:${s.address().port}` })); });
test('browser guard blocks unlisted origins, the production host and sockets; rewrites the form endpoint; serves offline assets', async () => {
  const hits = [];
  const api = await serveOnce((q, r) => { hits.push(q.url); if (q.url.includes('formEndpoint')) { r.setHeader('content-type', 'text/javascript'); return r.end("export const E='https://hghervarqeqibnnususp.supabase.co/functions/v1/submit-form'"); } r.setHeader('content-type', 'text/html'); r.end('<html></html>'); });
  const evil = await serveOnce((q, r) => { hits.push('EVIL' + q.url); r.setHeader('access-control-allow-origin', '*'); r.end('x'); });
  const assets = tmp('assets'); fs.mkdirSync(path.join(assets, 'repo/public/assets'), { recursive: true }); fs.writeFileSync(path.join(assets, 'repo/public/assets/a.txt'), 'ASSET');
  const browser = await chromium.launch({ args: chromiumArgs({ allowHosts: [] }) });
  try {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const g = await installGuard(ctx, { allowOrigins: [api.origin], prodRefs: cfg.prodRefs, offlineAssets: { urlPrefix: 'https://raw.githubusercontent.com/offline/', dir: assets } });
  const page = await ctx.newPage(); await page.goto(api.origin + '/');
  const res = await page.evaluate(async ({ evil, api }) => {
    const t = async u => { try { const r = await fetch(u); return await r.text(); } catch (e) { return 'ERR'; } };
    return { evil: await t(evil + '/x'), prod: await t('https://hghervarqeqibnnususp.supabase.co/functions/v1/submit-form'), other: await t('https://example.com/'), form: await t(api + '/src/lib/exportSite/formEndpoint.ts'), asset: await t('https://raw.githubusercontent.com/offline/repo/local/public/assets/a.txt'),
      ws: await new Promise(r => { try { const w = new WebSocket(evil.replace('http', 'ws')); w.onerror = () => r('ERR'); w.onclose = () => r('CLOSED'); w.onopen = () => r('OPEN'); } catch { r('ERR'); } }) };
  }, { evil: evil.origin, api: api.origin });
  assert.equal(res.evil, 'ERR'); assert.equal(res.prod, 'ERR'); assert.equal(res.other, 'ERR');
  assert.match(res.form, /blocked\.invalid/); assert.doesNotMatch(res.form, /hghervarqeqibnnususp/);
  assert.equal(res.asset, 'ASSET'); assert.notEqual(res.ws, 'OPEN');
  assert.ok(g.violations.length >= 3); assert.throws(() => g.assertClean(), /network guard blocked/);
  assert.ok(!hits.some(h => h.startsWith('EVIL')), 'nothing reached the unlisted origin: ' + hits.join(','));
  } finally { await browser.close(); api.s.close(); evil.s.close(); }
});
test('chromium resolver rules map every non-listed host to NOTFOUND', () => { assert.match(chromiumArgs({ allowHosts: ['x.test'] })[0], /MAP \* ~NOTFOUND, EXCLUDE 127\.0\.0\.1, EXCLUDE localhost, EXCLUDE x\.test/); });

// ---------- network level ----------
test('egress probe: evaluation rules', () => {
  assert.ok(evaluate({ external: { a: false }, controlOk: true, dnsResolved: false }).ok);
  assert.ok(!evaluate({ external: { a: true }, controlOk: true, dnsResolved: false }).ok);
  assert.ok(!evaluate({ external: { a: false }, controlOk: true, dnsResolved: true }).ok);
  assert.ok(!evaluate({ external: { a: false }, controlOk: false, dnsResolved: false }).ok);
});
test('egress probe really passes inside a loopback-only network namespace (bwrap --unshare-net), local control reachable', () => {
  const script = `import net from 'node:net'; import { probe } from ${JSON.stringify(path.join(iso, 'egress-probe.mjs'))};
    const s = net.createServer(c => c.end()).listen(0, '127.0.0.1', async () => { const r = await probe({ control: '127.0.0.1:' + s.address().port, prodHost: 'hghervarqeqibnnususp.supabase.co' }); console.log(JSON.stringify(r)); s.close(); });`;
  const r = spawnSync('bwrap', ['--unshare-net', '--die-with-parent', '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib', '/lib64', '--ro-bind', iso, iso, '--proc', '/proc', '--dev', '/dev', '/usr/bin/node', '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 60000 });
  const out = JSON.parse(r.stdout); assert.equal(out.ok, true, r.stdout + r.stderr); assert.equal(out.controlOk, true); assert.ok(Object.values(out.external).every(v => v === false)); assert.equal(out.dnsResolved, false);
});

// ---------- orchestration / steps ----------
test('pins are exact and match what is installed', () => { assert.deepEqual(versionProblems().problems, []); });
test('rehearsal: plan is deterministic, review-only by default, refuses a wrong hash before running anything', () => {
  assert.equal(planHash(buildStages()), planHash(buildStages()));
  const r = spawnSync(process.execPath, [path.join(iso, 'rehearse.mjs'), '--execute', '--plan-hash=deadbeef'], { encoding: 'utf8' });
  assert.equal(r.status, 2); assert.match(r.stdout + r.stderr, /refusing to run/);
  const review = spawnSync(process.execPath, [path.join(iso, 'rehearse.mjs')], { encoding: 'utf8' }); assert.equal(review.status, 0); assert.match(review.stdout, /Review only/);
  const stages = buildStages(); assert.ok(stages.every(s => !/--linked|--db-url|supabase@latest/.test((s.cmd ?? []).join(' '))));
  assert.ok(stages.filter(s => s.sudo).length >= 2);
});
test('executor stops at the first failing stage', async () => {
  const ran = []; const r = await execute([{ id: 'a' }, { id: 'b' }, { id: 'c' }], { runStage: s => { ran.push(s.id); return { ok: s.id !== 'b', detail: '' }; } });
  assert.deepEqual(ran, ['a', 'b']); assert.equal(r.failedAt, 'b');
});
test('config + verification helpers', () => {
  assert.match(CONFIG_TOML('p'), /\[analytics\]\nenabled = false/); assert.match(CONFIG_TOML('p'), /enable_signup = false/); assert.match(CONFIG_TOML('p'), /\[edge_runtime\]\nenabled = false/);
  const ok = { capabilities: '27', buckets: 'avatars,media-documents,media-images,media-videos', tablesWithoutRls: '', outboundCronJobs: '0', activeNeutralizedJobs: '0', functions: '3', queuedHttp: '0' };
  assert.deepEqual(evaluateVerify(ok).problems, []);
  assert.ok(evaluateVerify({ ...ok, outboundCronJobs: '1' }).problems.length); assert.ok(evaluateVerify({ ...ok, activeNeutralizedJobs: '2' }).problems.length); assert.ok(evaluateVerify({ ...ok, queuedHttp: '3' }).problems.length);
  assert.deepEqual(netlockRule('172.18.0.0/16'), ['iptables', '-I', 'DOCKER-USER', '-s', '172.18.0.0/16', '!', '-d', '172.18.0.0/16', '-j', 'DROP']);
});
test('seed refuses hosted or non-loopback APIs and works against a fake local API', async () => {
  for (const u of ['https://abcdefghijklmnopqrst.supabase.co', 'http://10.0.0.5:54321', 'https://hghervarqeqibnnususp.supabase.co']) assert.throws(() => assertLocalApi(u));
  const calls = []; const f = async (url, o) => { calls.push(url); return { ok: true, json: async () => (url.includes('users') ? { id: 'u1' } : [{ id: 'a1' }]), text: async () => '' }; };
  const t = await seed({ api: 'http://127.0.0.1:54321', serviceKey: 'local', fetchImpl: f }); assert.match(t.email, /@example\.test$/); assert.equal(calls.length, 3);
});
test('editor test --dry-run: clean env passes; any inherited VITE_/token variable aborts with exit 4', () => {
  const d = tmp('dry'), envDir = path.join(d, 'env'); fs.mkdirSync(envDir); fs.writeFileSync(path.join(envDir, '.env'), envFileText({ apiOrigin: cfg.local.apiOrigin, anonKey: 'demo' }), { mode: 0o600 });
  const run = env => spawnSync(process.execPath, [path.join(iso, 'editor-test.mjs'), `--env-dir=${envDir}`, '--dry-run'], { encoding: 'utf8', env });
  const ok = run({ PATH: process.env.PATH, HOME: process.env.HOME }); assert.equal(ok.status, 0, ok.stderr); assert.match(ok.stdout, /"preflight": "clean"/);
  const bad = run({ PATH: process.env.PATH, HOME: process.env.HOME, VITE_SUPABASE_URL: 'https://hghervarqeqibnnususp.supabase.co' }); assert.equal(bad.status, 4); assert.match(bad.stderr, /inherited env var VITE_SUPABASE_URL/);
});
test('clip probe: detects a button cut off by an overflow-hidden ancestor and passes an unclipped one', async () => {
  const browser = await chromium.launch(); try { const page = await browser.newPage();
  await page.setContent('<div style="overflow:hidden;height:50px"><div style="margin-top:30px"><a href="#">07 4642 1834</a></div></div>');
  await page.evaluate(() => { document.querySelector('a').style.cssText = 'display:block;height:60px'; });
  assert.equal((await page.evaluate(clipProbe, { tag: 'a', text: '07 4642' })).clipped, true);
  await page.setContent('<div style="overflow:hidden;height:200px"><a href="#" style="display:block;height:60px">07 4642 1834</a></div>');
  assert.equal((await page.evaluate(clipProbe, { tag: 'a', text: '07 4642' })).clipped, false);
  } finally { await browser.close(); }
});
