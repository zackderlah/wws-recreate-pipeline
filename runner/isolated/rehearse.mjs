#!/usr/bin/env node
// One reviewable command. Default = PLAN ONLY (prints every stage, what it touches and a plan hash, runs nothing).
//   node runner/isolated/rehearse.mjs                                  # review
//   node runner/isolated/rehearse.mjs --execute --plan-hash=<hash>     # run after reading the plan
// First milestone is LOCAL ONLY: local Supabase in Docker, 127.0.0.1 only. No hosted project, no production, no credentials.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'isolated.config.json'), 'utf8'));
const pins = JSON.parse(fs.readFileSync(path.join(here, 'versions.json'), 'utf8'));

export function buildStages({ home = os.homedir(), execPath = process.execPath } = {}) {
  const work = path.join(home, 'wws-isolated-local'), envDir = path.join(work, 'env'), scratch = path.join(work, 'supabase');
  const sb = (...a) => ['npx', '--yes', `supabase@${pins.supabaseCli}`, ...a];
  const node = f => [execPath, path.join(here, f)];
  const mig = path.join(cfg.wwsDir, 'project/supabase/migrations');
  const scope = (...cmd) => ['sudo', 'systemd-run', '--scope', '--quiet', `--uid=${process.getuid?.() ?? 1000}`, `--gid=${process.getgid?.() ?? 1000}`, '-p', 'IPAddressDeny=any', '-p', 'IPAddressAllow=127.0.0.0/8', '-p', 'IPAddressAllow=::1', '--', 'env', '-i',
    `PATH=${process.env.PATH}`, `HOME=${home}`, 'LANG=C.UTF-8', `WWS_ISOLATED_ENV_DIR=${envDir}`, `WWS_ISOLATED_WWS_DIR=${cfg.wwsDir}`, ...cmd];
  const apiHostPort = cfg.local.apiOrigin.replace('http://', '');
  return [
    { id: 'pins', title: 'Check pinned tool versions', network: 'none', cmd: node('check-versions.mjs') },
    { id: 'prepare-sql', title: 'Hash originals, write neutralized scratch migrations (originals only read)', network: 'none', cmd: [...node('prepare-migrations.mjs'), `--src=${mig}`, `--out=${scratch}`] },
    { id: 'check-sql', title: 'Fail before applying SQL if a production reference or unexpected outbound job remains', network: 'none', cmd: [...node('check-sql.mjs'), `--src=${mig}`, `--out=${scratch}`] },
    { id: 'docker', title: 'Docker daemon must be running (not installed by this script)', network: 'none', cmd: ['docker', 'info', '--format', '{{.ServerVersion}}'] },
    { id: 'supabase-config', title: 'Write minimal local config: API/DB/Auth/Storage only, analytics + edge runtime + studio off, signups off', network: 'none', run: 'writeConfig' },
    { id: 'supabase-start', title: 'Start local stack (Docker daemon pulls images; containers get no migrations yet)', network: 'docker image pull only', cmd: sb('start', '-x', 'studio,imgproxy,edge-runtime,logflare,vector,mailpit,postgres-meta,supavisor'), cwd: work },
    { id: 'netlock-containers', title: 'Block ALL container egress from the stack subnet (host firewall, DOCKER-USER chain); SUDO', network: 'adds a DROP rule', sudo: true, run: 'netlockContainers' },
    { id: 'verify-container-egress', title: 'Prove the DB container cannot reach the internet; abort if it can', network: 'probe (expected to fail)', run: 'verifyContainerEgress' },
    { id: 'db-reset', title: 'Apply scratch migrations to the EMPTY local database (never --linked)', network: 'local only', cmd: sb('db', 'reset'), cwd: work },
    { id: 'verify-sql', title: 'Query: 27 capabilities, buckets, RLS, zero active/outbound cron jobs, functions present', network: 'local only', run: 'verifySql' },
    { id: 'seed', title: 'Seed one local tester + agency + super_admin profile (refuses non-loopback)', network: 'loopback', run: 'seed' },
    { id: 'env-file', title: 'Write isolated env dir (local URL + local demo anon key, empty Sentry/app env), mode 600', network: 'none', run: 'writeEnv' },
    { id: 'preflight', title: 'Fail if inherited env vars exist or the env file/wrapper is unsafe', network: 'none', run: 'preflight' },
    { id: 'confined-egress-probe', title: 'Inside the loopback-only scope: external targets + production host must fail, local API must work; SUDO', network: 'probe (expected to fail)', sudo: true, cmd: scope(...node('egress-probe.mjs'), `--control=${apiHostPort}`, `--prod-host=${cfg.prodRefs[0]}.supabase.co`) },
    { id: 'editor-test', title: 'Vite + guarded Playwright inside the loopback-only scope: harness ingestion, edit headline/image, save, reopen in fresh session; SUDO', network: 'loopback only', sudo: true, cmd: scope(...node('editor-test.mjs'), `--env-dir=${envDir}`, `--out=${path.join(work, 'report')}`) },
  ];
}

export function planHash(stages) { return crypto.createHash('sha256').update(JSON.stringify({ pins, cfg, stages: stages.map(({ id, title, network, cmd, sudo, run }) => ({ id, title, network, cmd, sudo: !!sudo, run })) })).digest('hex').slice(0, 16); }

export function printPlan(stages) {
  const out = [`Isolated rehearsal plan (LOCAL ONLY) — hash ${planHash(stages)}`, ''];
  stages.forEach((s, i) => out.push(`${String(i + 1).padStart(2)}. [${s.id}] ${s.title}`, `    network: ${s.network}${s.sudo ? '   (uses sudo)' : ''}`, `    ${s.cmd ? s.cmd.join(' ') : `(internal step: ${s.run})`}`));
  out.push('', 'Teardown (not automatic): sudo iptables -D DOCKER-USER <the rule printed by netlock-containers>; npx supabase@' + pins.supabaseCli + ' stop');
  return out.join('\n');
}

export async function execute(stages, { runStage }) {
  const results = [];
  for (const s of stages) {
    const r = await runStage(s);
    results.push({ id: s.id, ok: r.ok, detail: r.detail });
    if (!r.ok) return { ok: false, failedAt: s.id, results };
  }
  return { ok: true, results };
}

const spawnStage = s => { const [c, ...a] = s.cmd; const r = spawnSync(c, a, { cwd: s.cwd, stdio: 'inherit' }); return { ok: r.status === 0, detail: `exit ${r.status}` }; };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)(?:=(.*))?$/); return [m?.[1], m?.[2] ?? true]; }));
  const stages = buildStages();
  console.log(printPlan(stages));
  if (!a.execute) { console.log(`\nReview only. To run: node runner/isolated/rehearse.mjs --execute --plan-hash=${planHash(stages)}`); process.exit(0); }
  if (a['plan-hash'] !== planHash(stages)) { console.error('\n--plan-hash does not match the plan above; refusing to run.'); process.exit(2); }
  const { makeRunStage } = await import('./lib/steps.mjs');
  const work = path.join(os.homedir(), 'wws-isolated-local');
  const runStage = makeRunStage({ cfg, pins, here, work, envDir: path.join(work, 'env'), spawnStage });
  const result = await execute(stages, { runStage });
  console.log(JSON.stringify(result, null, 1)); process.exit(result.ok ? 0 : 1);
}
