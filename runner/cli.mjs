#!/usr/bin/env node
// Local migration runner. First pass supports ONLY --dry-run: no capture, no agent, no push, no sheet write.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDb } from './lib/db.mjs';
import { loadApprovedRows } from './lib/sheet.mjs';
import { adapters, schedule, workerEnv } from './lib/providers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => { const m = a.match(/^--([^=]+)(?:=(.*))?$/); return m ? [m[1], m[2] ?? true] : [a, true]; }));
if (!args['dry-run']) { console.error('Only --dry-run is enabled in this first pass (no capture, agents, pushes or sheet writes).'); process.exit(2); }

const pipelineDir = path.resolve(args.pipeline ?? path.join(here, '../../wws-recreation-pipeline'));
const policy = JSON.parse(fs.readFileSync(args.policy ?? path.join(here, 'config/policy.json'), 'utf8'));
const rows = loadApprovedRows(args.snapshot ?? path.join(here, 'fixtures/sheet-snapshot.json'), policy);
const stateDir = path.resolve(args.state ?? path.join(here, 'state'));
const siblings = path.resolve(pipelineDir, '..');
const h = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 12);

const probes = Object.fromEntries(Object.keys(adapters).map(k => [k, adapters[k].probe(policy)]));
const plan = schedule(rows.map(r => r.canonical), probes, policy);
const store = openDb(':memory:'); // dry run never touches durable state
const out = { dryRun: true, policy: { maxConcurrentJobs: policy.maxConcurrentJobs, maxPerProvider: policy.maxPerProvider, maxRepairAttempts: policy.maxRepairAttempts, effort: policy.requiredEffort }, providers: probes, sites: [] };

for (const r of rows) {
  store.upsertSite({ canonical: r.canonical, sheetName: r.site, sourceUrl: r.sourceUrl, mode: r.mode });
  const claim = store.claim({ site: r.canonical, owner: 'dry-run', leaseSeconds: policy.leaseSeconds, workspaceRoot: path.join(stateDir, 'workspaces') });
  const routes = r.observedRoutes.split(';').map(s => s.trim()).filter(s => s.startsWith('/'));
  const existingRepo = r.mode === 'reuse-existing' ? path.join(siblings, 'beyondbooks-recreation-wws') : null;
  const cachedCapture = r.mode === 'reuse-existing' ? path.join(pipelineDir, 'recreation/source-beyondbooks') : null;
  const captureKey = h({ url: r.sourceUrl, routes });
  const job = plan.find(p => p.site === r.canonical);
  out.sites.push({
    sheetRow: r.site, canonicalSite: r.canonical, mode: r.mode, approval: r.approval, routeSeeds: routes,
    claim: { acquired: !!claim, workspace: claim?.workspace, leaseSeconds: policy.leaseSeconds, heartbeatSeconds: policy.heartbeatSeconds },
    provider: job?.provider ?? null, providerNote: job?.reason,
    stages: [
      { stage: 'capture', action: cachedCapture && fs.existsSync(cachedCapture) ? `REUSE cached capture ${cachedCapture}` : `RUN tsx ${pipelineDir}/src/capture.ts ${r.sourceUrl} (cwd=attempt workspace; read-only public fetch)`, artifactKey: `capture:${captureKey}`, skippedOnRetry: true },
      { stage: 'build', action: existingRepo ? `git worktree add ${'<workspace>'}/repo from ${existingRepo} (existing rebuild; no duplicate repo)` : 'worker builds new Astro repo in <workspace>/repo using sheet prompt + pipeline rules', reusableRepo: existingRepo && fs.existsSync(existingRepo) },
      { stage: 'qa', action: 'runner: route/link/asset checks + 1440/1024/390 Playwright vs source capture', maxRepairs: policy.maxRepairAttempts },
      { stage: 'native-wws', action: 'ISOLATED STAGING ONLY: headline+image edit/save/reopen; not run in dry run (needs staging WWS instance — blocker)' },
      { stage: 'push', action: 'HUMAN/RUNNER ONLY, disabled this pass. Worker never receives GitHub credentials.' },
      { stage: 'verify-remote', action: 'runner: gh repo view isPrivate + git ls-remote branch head == local HEAD, then markRecreationComplete', skippedOnRetry: 'when verified artifact matches HEAD' },
    ],
    statusTracks: { recreation: 'pending', wwsImport: 'pending (separate)', liveCutover: 'pending (separate)' },
    workerCommand: job?.provider === 'claude' ? adapters.claude.build({ policy, model: policy.providers.claude.allowedModels[0], prompt: '<sheet prompt + runner constraints>', workspace: claim?.workspace ?? '<workspace>' }) : 'no enabled adapter — command not built',
    workerEnvKeys: Object.keys(workerEnv(process.env, { scratch: '<scratch>' })),
    sheetWrites: 'none (runner holds no Sheets credentials; results go to local SQLite)',
  });
}
console.log(JSON.stringify(out, null, 2));
