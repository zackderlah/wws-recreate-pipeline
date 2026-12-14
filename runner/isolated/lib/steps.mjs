// Internal rehearsal steps. Pure helpers are unit-tested offline; the docker/iptables callers are drafted, UNTESTED against a real daemon.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { inheritedEnvProblems, envFileProblems, wrapperProblems } from './env-guard.mjs';
import { assertLocalApi, seed } from '../seed-local.mjs';

export const CONFIG_TOML = projectId => `project_id = "${projectId}"

[api]
enabled = true
port = 54321

[db]
port = 54322
major_version = 15

[studio]
enabled = false

[auth]
enabled = true
site_url = "http://127.0.0.1:5173"
enable_signup = false
[auth.email]
enable_confirmations = false

[storage]
enabled = true

[realtime]
enabled = true

[analytics]
enabled = false

[edge_runtime]
enabled = false

[inbucket]
enabled = false
`;

export const VERIFY_QUERIES = {
  capabilities: 'select count(*) from capabilities',
  buckets: "select coalesce(string_agg(id, ',' order by id), '') from storage.buckets",
  tablesWithoutRls: "select coalesce(string_agg(tablename, ',' order by tablename), '') from pg_tables where schemaname='public' and not rowsecurity",
  outboundCronJobs: "select count(*) from cron.job where command ~* '(net\\.http|https?://)'",
  activeNeutralizedJobs: "select count(*) from cron.job where active and jobname in ('reconcile-subdomain-changes','reconcile-custom-domain-jobs','reconcile-unpublish-jobs','reconcile-publish-jobs','run-scheduled-blog-posts')",
  functions: "select count(*) from pg_proc where proname in ('save_website_pages_if_unchanged','has_capability','is_super_admin')",
  queuedHttp: "select case when to_regclass('net.http_request_queue') is null then 0 else (select count(*) from net.http_request_queue) end",
};

// rows: { name -> string }. Returns problems[] and warnings[].
export function evaluateVerify(rows) {
  const problems = [], warnings = [];
  if (Number(rows.capabilities) !== 27) problems.push(`capabilities: expected 27, got ${rows.capabilities}`);
  for (const b of ['avatars', 'media-documents', 'media-images', 'media-videos']) if (!String(rows.buckets).split(',').includes(b)) problems.push(`storage bucket missing: ${b}`);
  if (rows.tablesWithoutRls) warnings.push(`public tables without RLS: ${rows.tablesWithoutRls}`);
  if (Number(rows.outboundCronJobs) !== 0) problems.push(`${rows.outboundCronJobs} cron job(s) still contain a URL or net.http call`);
  if (Number(rows.activeNeutralizedJobs) !== 0) problems.push(`${rows.activeNeutralizedJobs} neutralized cron job(s) are active`);
  if (Number(rows.functions) !== 3) problems.push(`expected 3 core functions, got ${rows.functions}`);
  if (Number(rows.queuedHttp) !== 0) problems.push(`${rows.queuedHttp} outbound HTTP request(s) queued in pg_net`);
  return { problems, warnings };
}

export function envFileText({ apiOrigin, anonKey }) {
  return `VITE_SUPABASE_URL=${apiOrigin}\nVITE_SUPABASE_ANON_KEY=${anonKey}\nVITE_SENTRY_DSN=\nVITE_APP_ENV=\n`;
}

export const netlockRule = subnet => ['iptables', '-I', 'DOCKER-USER', '-s', subnet, '!', '-d', subnet, '-j', 'DROP'];

const sh = (cmd, args, opts = {}) => { const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts }); return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim(), status: r.status }; };
const dbc = cfg => `supabase_db_${cfg.local.projectId}`;

export function makeRunStage({ cfg, pins, here, work, envDir, spawnStage }) {
  const psql = q => sh('docker', ['exec', dbc(cfg), 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-c', q]);
  const internal = {
    writeConfig() { fs.mkdirSync(path.join(work, 'supabase'), { recursive: true }); fs.writeFileSync(path.join(work, 'supabase', 'config.toml'), CONFIG_TOML(cfg.local.projectId)); return { ok: true, detail: 'config.toml written' }; },
    netlockContainers() {
      const net = `supabase_network_${cfg.local.projectId}`;
      const subnet = sh('docker', ['network', 'inspect', net, '-f', '{{(index .IPAM.Config 0).Subnet}}']);
      if (!subnet.ok || !/^\d+\.\d+\.\d+\.\d+\/\d+$/.test(subnet.out)) return { ok: false, detail: `cannot read subnet of ${net}: ${subnet.err}` };
      const rule = netlockRule(subnet.out); console.log(`firewall rule: sudo ${rule.join(' ')}`);
      const r = sh('sudo', rule, { stdio: ['inherit', 'pipe', 'pipe'] });
      return { ok: r.ok, detail: r.ok ? `DROP egress from ${subnet.out}` : r.err };
    },
    verifyContainerEgress() {
      const blocked = sh('docker', ['exec', dbc(cfg), 'bash', '-c', 'timeout 4 bash -c "echo > /dev/tcp/1.1.1.1/443"']);
      if (blocked.ok) return { ok: false, detail: 'DB container CAN reach 1.1.1.1:443; confinement failed' };
      const control = sh('docker', ['exec', dbc(cfg), 'pg_isready', '-U', 'postgres']);
      return { ok: control.ok, detail: control.ok ? 'external blocked, DB ready' : `control failed: ${control.err}` };
    },
    verifySql() {
      const rows = {}; for (const [k, q] of Object.entries(VERIFY_QUERIES)) { const r = psql(q); if (!r.ok) return { ok: false, detail: `${k}: ${r.err}` }; rows[k] = r.out; }
      const { problems, warnings } = evaluateVerify(rows); fs.mkdirSync(path.join(work, 'report'), { recursive: true });
      fs.writeFileSync(path.join(work, 'report', 'verify-sql.json'), JSON.stringify({ rows, problems, warnings }, null, 1));
      return { ok: problems.length === 0, detail: problems.join('; ') || `ok (${warnings.length} warning(s))` };
    },
    async seed() {
      const env = sh(pins.npx ?? 'npx', ['--yes', `supabase@${pins.supabaseCli}`, 'status', '-o', 'env'], { cwd: work });
      const key = /SERVICE_ROLE_KEY="?([^"\n]+)"?/.exec(env.out)?.[1]; if (!key) return { ok: false, detail: 'no local service key in supabase status' };
      assertLocalApi(cfg.local.apiOrigin);
      const t = await seed({ api: cfg.local.apiOrigin, serviceKey: key });
      fs.mkdirSync(path.join(work, 'report'), { recursive: true }); fs.writeFileSync(path.join(work, 'tester.json'), JSON.stringify(t), { mode: 0o600 });
      return { ok: true, detail: `tester ${t.email}` };
    },
    writeEnv() {
      const env = sh('npx', ['--yes', `supabase@${pins.supabaseCli}`, 'status', '-o', 'env'], { cwd: work });
      const anon = /ANON_KEY="?([^"\n]+)"?/.exec(env.out)?.[1]; if (!anon) return { ok: false, detail: 'no local anon key' };
      fs.mkdirSync(envDir, { recursive: true }); fs.writeFileSync(path.join(envDir, '.env'), envFileText({ apiOrigin: cfg.local.apiOrigin, anonKey: anon }), { mode: 0o600 });
      return { ok: true, detail: 'env written' };
    },
    preflight() {
      const problems = [...inheritedEnvProblems(process.env, cfg), ...envFileProblems(path.join(envDir, '.env'), cfg), ...wrapperProblems(path.join(here, 'vite.config.mjs'), envDir)];
      return { ok: problems.length === 0, detail: problems.join('; ') || 'clean' };
    },
  };
  return async stage => (stage.run ? internal[stage.run]() : spawnStage(stage));
}
