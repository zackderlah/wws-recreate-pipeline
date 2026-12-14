// Steps that talk to the disposable VM over the two allowlisted loopback forwards (ssh, API). Host side stays unprivileged.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { expand, buildVmArgv, assertIsolatedVmArgv } from './netplan.mjs';
import { launchProblems } from '../vm-start.mjs';
import { VERIFY_QUERIES, evaluateVerify, envFileText } from './steps.mjs';
import { inheritedEnvProblems, envFileProblems, wrapperProblems } from './env-guard.mjs';
import { seed, assertLocalApi } from '../seed-local.mjs';

export const sshArgs = cfg => ['-p', String(cfg.vm.sshPort), '-i', expand(cfg.vm.sshKey), '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'ConnectTimeout=5', `${cfg.vm.guestUser}@127.0.0.1`];
const ssh = (cfg, cmd, opts = {}) => { const r = spawnSync('ssh', [...sshArgs(cfg), cmd], { encoding: 'utf8', ...opts }); return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }; };

export function makeVmRunStage({ cfg, pins, here, work, envDir, spawnStage }) {
  const sb = `supabase`; // pinned and baked into the image; never fetched at run time
  const steps = {
    vmPrereqs() { const { problems } = launchProblems(cfg); return { ok: problems.length === 0, detail: problems.join('; ') || 'qemu, kvm and a pinned image are present' }; },
    vmProof() { const argv = buildVmArgv(cfg), problems = assertIsolatedVmArgv(argv, cfg); console.log(argv.join(' ')); return { ok: problems.length === 0, detail: problems.join('; ') || 'argv gives the guest no route out (restrict=on, one NIC, loopback forwards only)' }; },
    vmWait() { for (let i = 0; i < 60; i++) { if (ssh(cfg, 'true').ok) return { ok: true, detail: 'ssh up' }; spawnSync('sleep', ['2']); } return { ok: false, detail: 'ssh never came up' }; },
    vmPush() { const mig = path.join(work, 'supabase'); const r = spawnSync('bash', ['-c', `tar -C ${JSON.stringify(mig)} -cf - . | ssh ${sshArgs(cfg).map(x => JSON.stringify(x)).join(' ')} 'rm -rf ~/wws/supabase && mkdir -p ~/wws/supabase && tar -C ~/wws/supabase -xf -'`], { stdio: 'inherit' }); return { ok: r.status === 0, detail: 'scratch migrations copied to the guest' }; },
    vmStack() { const r = ssh(cfg, `cd ~/wws && ${sb} start -x studio,imgproxy,edge-runtime,logflare,vector,mailpit,postgres-meta,supavisor`, { stdio: ['ignore', 'inherit', 'inherit'] }); return { ok: r.ok, detail: 'stack started INSIDE the isolated guest' }; },
    vmReset() { const r = ssh(cfg, `cd ~/wws && ${sb} db reset`, { stdio: ['ignore', 'inherit', 'inherit'] }); return { ok: r.ok, detail: 'migrations applied inside the guest' }; },
    vmVerify() { const rows = {}; for (const [k, q] of Object.entries(VERIFY_QUERIES)) { const r = ssh(cfg, `docker exec supabase_db_wws psql -U postgres -d postgres -At -c ${JSON.stringify(q)}`); if (!r.ok) return { ok: false, detail: `${k}: ${r.err}` }; rows[k] = r.out; }
      const { problems, warnings } = evaluateVerify(rows); fs.mkdirSync(path.join(work, 'report'), { recursive: true }); fs.writeFileSync(path.join(work, 'report', 'verify-sql.json'), JSON.stringify({ rows, problems, warnings }, null, 1)); return { ok: !problems.length, detail: problems.join('; ') || 'ok' }; },
    async seed() { const env = ssh(cfg, `cd ~/wws && ${sb} status -o env`); const key = /SERVICE_ROLE_KEY="?([^"\n]+)"?/.exec(env.out)?.[1]; if (!key) return { ok: false, detail: 'no service key' };
      const origin = `http://127.0.0.1:${cfg.vm.apiPort}`; assertLocalApi(origin); const t = await seed({ api: origin, serviceKey: key }); fs.writeFileSync(path.join(work, 'tester.json'), JSON.stringify(t), { mode: 0o600 }); return { ok: true, detail: `tester ${t.email}` }; },
    writeEnv() { const env = ssh(cfg, `cd ~/wws && ${sb} status -o env`); const anon = /ANON_KEY="?([^"\n]+)"?/.exec(env.out)?.[1]; if (!anon) return { ok: false, detail: 'no anon key' };
      fs.mkdirSync(envDir, { recursive: true }); fs.writeFileSync(path.join(envDir, '.env'), envFileText({ apiOrigin: cfg.local.apiOrigin, anonKey: anon }), { mode: 0o600 }); return { ok: true, detail: 'env written' }; },
    preflight() { const p = [...inheritedEnvProblems(process.env, cfg), ...envFileProblems(path.join(envDir, '.env'), cfg), ...wrapperProblems(path.join(here, 'vite.config.mjs'), envDir)]; return { ok: !p.length, detail: p.join('; ') || 'clean' }; },
    vmStop() { const f = path.join(expand('~/wws-isolated-vm'), 'qemu.pid'); if (!fs.existsSync(f)) return { ok: true, detail: 'no pid file' }; try { process.kill(Number(fs.readFileSync(f, 'utf8')), 'SIGTERM'); } catch {} return { ok: true, detail: 'VM stopped (snapshot discarded)' }; },
  };
  return async stage => (stage.run ? steps[stage.run]() : spawnStage(stage));
}
