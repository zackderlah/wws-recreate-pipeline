// Provider adapters. Each adapter must PROVE it can enforce the policy; otherwise it is disabled.
// Policy: explicit allowed model, effort=medium, no Auto/Max Mode/silent substitution, no paid overage.
import { spawnSync } from 'node:child_process';

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 20000 });
  return r.error ? { missing: true, out: '' } : { missing: false, out: `${r.stdout}${r.stderr}`, status: r.status };
};
// Secrets a worker must never see. Workers get an allowlist env, not the runner's env.
export function workerEnv(base = process.env, { home = base.HOME, scratch }) {
  const keep = ['PATH', 'LANG', 'LC_ALL', 'TERM', 'TZ'];
  const env = Object.fromEntries(keep.filter(k => base[k] != null).map(k => [k, base[k]]));
  return { ...env, HOME: home, GH_CONFIG_DIR: `${scratch}/empty-gh`, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false', SSH_AUTH_SOCK: '', GOOGLE_APPLICATION_CREDENTIALS: '' };
}
const attested = (cfg, key) => cfg.attestations?.[key] && /^\d{4}-\d\d-\d\d$/.test(cfg.attestations[key]);

function common(cfg, policy, reasons) {
  if (!cfg.allowedModels?.length) reasons.push('no explicit allowed model configured');
  if (policy.requiredEffort !== 'medium') reasons.push('policy effort must be medium');
  if (!attested(cfg, 'usageChecked')) reasons.push('subscription usage not verified (set attestations.usageChecked=YYYY-MM-DD after checking the account)');
  if (!attested(cfg, 'paidOverageDisabled')) reasons.push('paid overage cannot be read or disabled from the CLI (set attestations.paidOverageDisabled after turning it off in the account)');
}

export const adapters = {
  claude: {
    probe(policy) {
      const cfg = policy.providers.claude, reasons = [], facts = {};
      const v = run('claude', ['--version']);
      if (v.missing) return { enabled: false, reasons: ['claude CLI not installed'], facts };
      facts.version = v.out.trim();
      const help = run('claude', ['--help']).out;
      for (const flag of ['--model', '--effort', '--output-format', '--disallowedTools', '--permission-mode', '--no-session-persistence', '--max-budget-usd'])
        if (!help.includes(flag)) reasons.push(`CLI lacks ${flag}`);
      facts.effortLevels = (help.match(/--effort <level>[\s\S]*?\((.*?)\)/) || [])[1];
      const auth = run('claude', ['auth', 'status']).out;
      try { facts.auth = JSON.parse(auth).authMethod; } catch { reasons.push('cannot read claude auth status'); }
      for (const m of cfg.allowedModels) if (!/^claude-(sonnet|opus)-/.test(m)) reasons.push(`model ${m} is not Sonnet/Opus`);
      common(cfg, policy, reasons);
      return { enabled: reasons.length === 0, reasons, facts };
    },
    // Never passes --fallback-model, never uses an alias (aliases float), never uses permission-mode auto.
    build({ policy, model, prompt, workspace }) {
      const cfg = policy.providers.claude;
      if (!cfg.allowedModels.includes(model)) throw new Error(`model "${model}" not in allowlist`);
      return { cmd: 'claude', args: ['-p', '--model', model, '--effort', policy.requiredEffort, '--output-format', 'stream-json', '--verbose',
        '--permission-mode', 'acceptEdits', '--no-session-persistence', '--max-budget-usd', String(policy.maxBudgetUsd ?? 5),
        '--disallowedTools', 'Bash(git push:*)', 'Bash(gh:*)', 'Bash(curl:*)', 'Bash(rm -rf:*)', '--add-dir', workspace, prompt], cwd: workspace };
    },
    // Stream-json carries the model that actually answered; any other model = silent substitution = fail.
    checkResult(events, model) {
      const used = new Set();
      for (const e of events) { if (e.message?.model) used.add(e.message.model); if (e.modelUsage) Object.keys(e.modelUsage).forEach(k => used.add(k)); }
      const bad = [...used].filter(m => !m.startsWith(model));
      return bad.length ? { ok: false, reason: `model substitution: asked ${model}, saw ${bad.join(', ')}` } : { ok: true };
    },
  },
  codex: {
    probe(policy) {
      const cfg = policy.providers.codex, reasons = [], facts = {};
      const v = run('codex', ['--version']);
      if (v.missing) return { enabled: false, reasons: ['codex CLI not installed on PATH (only the desktop app config exists)'], facts };
      facts.version = v.out.trim();
      const help = run('codex', ['exec', '--help']).out;
      if (!/-m, --model/.test(help)) reasons.push('codex exec lacks --model');
      common(cfg, policy, reasons);
      return { enabled: reasons.length === 0, reasons, facts };
    },
    build: () => { throw new Error('codex adapter disabled until probe passes and a command is validated'); },
  },
  cursor: {
    probe(policy) {
      const cfg = policy.providers.cursor, reasons = [], facts = {};
      const bin = ['cursor-agent', 'agent'].find(b => !run(b, ['--version']).missing);
      if (!bin) return { enabled: false, reasons: ['cursor-agent / Grok Build CLI not installed'], facts };
      facts.bin = bin;
      const help = run(bin, ['--help']).out;
      if (!/--model/.test(help)) reasons.push('CLI lacks --model');
      // Auto and Max Mode are Cursor account/UI settings; a flag to disable them is required to enforce policy.
      reasons.push('cannot prove Auto / Max Mode are disabled from the CLI');
      common(cfg, policy, reasons);
      return { enabled: false, reasons, facts };
    },
    build: () => { throw new Error('cursor adapter disabled'); },
  },
};

// Total <= maxConcurrentJobs, <= maxPerProvider each, only enabled providers.
export function schedule(sites, probes, policy) {
  const enabled = Object.keys(probes).filter(p => probes[p].enabled);
  const plan = [], load = {};
  for (const s of sites) {
    const p = enabled.find(x => (load[x] ?? 0) < policy.maxPerProvider);
    if (!p || plan.length >= policy.maxConcurrentJobs) { plan.push({ site: s, provider: null, reason: enabled.length ? 'no free provider slot' : 'no enabled provider' }); continue; }
    load[p] = (load[p] ?? 0) + 1; plan.push({ site: s, provider: p });
  }
  return plan;
}
