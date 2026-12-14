// Launches ONE Claude worker inside the bubblewrap sandbox. Kills it on model mismatch, usage limit or timeout.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { bwrapArgs } from './sandbox.mjs';

const LIMIT = /usage limit|rate.?limit|overage|extra usage|credit balance|quota/i;

export function runWorker({ policy, model, prompt, workspace, readOnly, logFile, onHeartbeat, timeoutMs = 45 * 60_000, budgetUsd = 8 }) {
  if (!policy.providers.claude.allowedModels.includes(model)) throw new Error(`model ${model} not allowed`);
  const claudeArgs = ['-p', '--model', model, '--effort', policy.requiredEffort, '--output-format', 'stream-json', '--verbose',
    '--permission-mode', 'acceptEdits', '--no-session-persistence', '--max-budget-usd', String(budgetUsd),
    '--allowedTools', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash(node:*)', 'Bash(ls:*)', 'Bash(cp:*)', 'Bash(mkdir:*)', 'Bash(cat:*)', 'Bash(find:*)', 'Bash(git:*)', 'Bash(mv:*)', 'Bash(wc:*)',
    '--disallowedTools', 'Bash(git push:*)', 'Bash(gh:*)', 'Bash(curl:*)', 'Bash(rm:*)', 'WebFetch', 'WebSearch', '--', prompt];
  const args = [...bwrapArgs({ workspace, readOnly }), '--setenv', 'DISABLE_NON_ESSENTIAL_MODEL_CALLS', '1', '--setenv', 'DISABLE_TELEMETRY', '1', '--setenv', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', '1',
    '--', '/opt/claude/claude', ...claudeArgs];
  return new Promise(resolve => {
    const out = fs.createWriteStream(logFile);
    const child = spawn('bwrap', args, { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH } }); // runner env is NOT forwarded
    const models = new Set(); let stop = null, buf = '', result = null, lastText = '';
    const kill = reason => { if (!stop) { stop = reason; child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 5000); } };
    const timer = setTimeout(() => kill('timeout'), timeoutMs);
    const beat = setInterval(() => { try { onHeartbeat?.(); } catch (e) { kill(`lease lost: ${e.message}`); } }, (policy.heartbeatSeconds ?? 60) * 1000);
    child.stdout.on('data', d => {
      out.write(d); buf += d;
      let i; while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let e; try { e = JSON.parse(line); } catch { continue; }
        const m = e.message?.model; if (m && m !== '<synthetic>') { models.add(m); if (!m.startsWith(model)) kill(`model mismatch: asked ${model}, got ${m}`); }
        if (e.type === 'rate_limit_event' && e.rate_limit_info && e.rate_limit_info.status && e.rate_limit_info.status !== 'allowed' && e.rate_limit_info.status !== 'allowed_warning') kill(`usage limit: ${JSON.stringify(e.rate_limit_info)}`);
        if (e.type === 'rate_limit_event' && e.rate_limit_info?.isUsingOverage) kill('paid overage in use');
        if (e.type === 'result') { result = e; if (e.is_error && LIMIT.test(String(e.result))) kill(`usage limit: ${String(e.result).slice(0, 160)}`); }
        if (e.type === 'assistant' && Array.isArray(e.message?.content)) { const t = e.message.content.find(c => c.type === 'text'); if (t) lastText = t.text; }
        if (e.type === 'assistant' && e.error) kill(`api error: ${e.error}`);
      }
    });
    child.stderr.on('data', d => out.write(`[stderr] ${d}`));
    child.on('close', code => {
      clearTimeout(timer); clearInterval(beat); out.end();
      const usedModels = result?.modelUsage ? Object.keys(result.modelUsage) : [...models];
      const foreign = usedModels.filter(m => !m.startsWith(model));
      resolve({ code, stopped: stop, ok: !stop && code === 0 && !result?.is_error && foreign.length === 0, modelsSeen: [...models], modelUsage: result?.modelUsage, foreignModels: foreign,
        costUsd: result?.total_cost_usd, turns: result?.num_turns, result: result?.result ?? lastText });
    });
  });
}
