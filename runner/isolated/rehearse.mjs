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
import { taggedRule } from './lib/netplan.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'isolated.config.json'), 'utf8'));
const pins = JSON.parse(fs.readFileSync(path.join(here, 'versions.json'), 'utf8'));

export function buildStages({ home = os.homedir(), execPath = process.execPath, target = 'vm' } = {}) {
  const work = path.join(home, 'wws-isolated-local'), envDir = path.join(work, 'env'), scratch = path.join(work, 'supabase');
  const node = f => [execPath, path.join(here, f)];
  const mig = path.join(cfg.wwsDir, 'project/supabase/migrations');
  const confined = (...cmd) => [...node('confined-run.mjs'), `--api-port=${cfg.vm.apiPort}`, `--env-dir=${envDir}`, `--out=${path.join(work, 'report')}`, `--tester=${path.join(work, 'tester.json')}`, '--', ...cmd];
  const offline = [
    { id: 'pins', title: 'Check pinned tool versions', network: 'none', cmd: node('check-versions.mjs') },
    { id: 'prepare-sql', title: 'Hash originals, write neutralized scratch migrations (originals only read)', network: 'none', writes: scratch, cmd: [...node('prepare-migrations.mjs'), `--src=${mig}`, `--out=${scratch}`] },
    { id: 'check-sql', title: 'Fail before any SQL exists in a database if a production reference or unexpected outbound job remains', network: 'none', cmd: [...node('check-sql.mjs'), `--src=${mig}`, `--out=${scratch}`] },
  ];
  if (target === 'host-docker') return [...offline, { id: 'BLOCKED-host-docker', title: 'Host Docker would need a host firewall rule and the CLI network reuse is unproven. Not runnable.', network: 'host firewall', blocked: true,
    run: 'blocked', show: `rule (not applied): sudo ${taggedRule('<subnet>', cfg.firewallTag).join(' ')}\n    undo (only this tag): node runner/isolated/undo-netlock.mjs --apply` }];
  return [...offline,
    { id: 'vm-prereqs', title: 'VM prerequisites: qemu installed, /dev/kvm, a baked image whose sha256 matches the pin (install/bake need your approval; nothing is fetched)', network: 'none', run: 'vmPrereqs' },
    { id: 'vm-isolation-proof', title: 'PROOF BEFORE START: build the exact qemu argv and assert one NIC, restrict=on, loopback-only forwards (ssh + API), disposable snapshot disk', network: 'none', run: 'vmProof' },
    { id: 'vm-start', title: 'Boot the VM from that same argv (launcher accepts no extra arguments; re-asserts before exec)', network: 'guest has no route out', cmd: [...node('vm-start.mjs'), '--start'], writes: '~/wws-isolated-vm/qemu.pid' },
    { id: 'vm-wait', title: 'Wait for ssh on 127.0.0.1 (host -> guest only)', network: 'loopback', run: 'vmWait' },
    { id: 'vm-push', title: 'Copy the neutralized migrations into the guest', network: 'loopback', run: 'vmPush' },
    { id: 'vm-stack', title: 'INSIDE the guest: supabase start (images are baked in; the guest cannot pull)', network: 'none (isolated guest)', run: 'vmStack' },
    { id: 'vm-reset', title: 'INSIDE the guest: apply migrations to the empty database', network: 'none (isolated guest)', run: 'vmReset' },
    { id: 'vm-verify', title: 'INSIDE the guest: 27 capabilities, buckets, no outbound or active cron, functions present, nothing queued in pg_net', network: 'none', run: 'vmVerify' },
    { id: 'seed', title: 'Seed one local tester + agency + super_admin profile through the forwarded API (refuses non-loopback)', network: 'loopback', run: 'seed', writes: path.join(work, 'tester.json') },
    { id: 'env-file', title: 'Write the isolated env dir (local URL, guest demo anon key, empty Sentry/app env), mode 600', network: 'none', run: 'writeEnv', writes: envDir },
    { id: 'preflight', title: 'Fail if inherited env vars exist or the env file/wrapper is unsafe', network: 'none', run: 'preflight' },
    { id: 'sandbox-egress-probe', title: 'Unprivileged bubblewrap sandbox with NO network device: external IPs and the production host must fail, the relayed local API must work', network: 'probe (expected to fail)', cmd: confined(...node('egress-probe.mjs'), '--control=127.0.0.1:54321', `--prod-host=${cfg.prodRefs[0]}.supabase.co`) },
    { id: 'editor-test', title: 'Same sandbox, Chromium sandbox ON: Vite + guarded Playwright, harness ingestion, edit headline/image, save, reopen in a fresh session', network: 'single relayed port only', cmd: confined(...node('editor-test.mjs'), `--env-dir=${envDir}`, `--out=${path.join(work, 'report')}`), writes: path.join(work, 'report') },
    { id: 'vm-stop', title: 'Stop the VM; its disk used snapshot=on so every write is discarded', network: 'none', run: 'vmStop' },
  ];
}

export function planHash(stages) { return crypto.createHash('sha256').update(JSON.stringify({ pins, cfg, stages: stages.map(({ id, title, network, cmd, run, blocked }) => ({ id, title, network, cmd, run, blocked: !!blocked })) })).digest('hex').slice(0, 16); }

export function printPlan(stages) {
  const out = [`Isolated rehearsal plan (LOCAL ONLY) — hash ${planHash(stages)}`, ''];
  stages.forEach((s, i) => out.push(`${String(i + 1).padStart(2)}. [${s.id}] ${s.title}`, `    network: ${s.network}${s.blocked ? '   BLOCKED' : ''}${s.writes ? `   writes: ${s.writes}` : ''}`, `    ${s.cmd ? s.cmd.join(' ') : (s.show ?? `(internal step: ${s.run})`)}`));
  out.push('', 'No sudo, no firewall change, no Docker on the host in the VM plan. Teardown: the vm-stop stage (or kill the pid in ~/wws-isolated-vm/qemu.pid).');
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
  const target = a.target && a.target !== true ? a.target : 'vm';
  const stages = buildStages({ target });
  console.log(printPlan(stages));
  if (!a.execute) { console.log(`\nReview only. To run: node runner/isolated/rehearse.mjs --execute --plan-hash=${planHash(stages)}`); process.exit(0); }
  if (a['plan-hash'] !== planHash(stages)) { console.error('\n--plan-hash does not match the plan above; refusing to run.'); process.exit(2); }
  if (stages.some(s => s.blocked)) { console.error('\nThis target is BLOCKED and cannot be executed.'); process.exit(3); }
  const { makeVmRunStage } = await import('./lib/vm-steps.mjs');
  const work = path.join(os.homedir(), 'wws-isolated-local');
  const runStage = makeVmRunStage({ cfg, pins, here, work, envDir: path.join(work, 'env'), spawnStage });
  const result = await execute(stages, { runStage });
  console.log(JSON.stringify(result, null, 1)); process.exit(result.ok ? 0 : 1);
}
