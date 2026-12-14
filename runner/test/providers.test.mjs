import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adapters, schedule, workerEnv } from '../lib/providers.mjs';
const policy = JSON.parse(fs.readFileSync(new URL('../config/policy.json', import.meta.url)));

test('claude is disabled until usage + overage are attested', () => {
  const p = structuredClone(policy); p.providers.claude.attestations = { usageChecked: null, paidOverageDisabled: null };
  const r = adapters.claude.probe(p);
  assert.equal(r.enabled, false);
  assert.ok(r.reasons.some(x => /overage/.test(x)));
});
test('claude enabled once attested, with only Sonnet/Opus models', () => {
  const p = structuredClone(policy); p.providers.claude.attestations = { usageChecked: '2026-12-14', paidOverageDisabled: '2026-12-14' };
  assert.equal(adapters.claude.probe(p).enabled, true);
  p.providers.claude.allowedModels = ['claude-haiku-5-5'];
  assert.equal(adapters.claude.probe(p).enabled, false);
});
test('command builder rejects non-allowlisted models and aliases, never emits fallback/auto', () => {
  assert.throws(() => adapters.claude.build({ policy, model: 'sonnet', prompt: 'x', workspace: '/w' }));
  const c = adapters.claude.build({ policy, model: 'claude-sonnet-5-5', prompt: 'x', workspace: '/w' });
  const flat = c.args.join(' ');
  assert.match(flat, /--effort medium/); assert.doesNotMatch(flat, /fallback|permission-mode auto|dangerously/);
});
test('silent substitution is detected', () => {
  assert.equal(adapters.claude.checkResult([{ message: { model: 'claude-sonnet-5-5' } }], 'claude-sonnet-5-5').ok, true);
  assert.equal(adapters.claude.checkResult([{ message: { model: 'claude-haiku-5-5' } }], 'claude-sonnet-5-5').ok, false);
});
test('scheduler: max 2 total, 1 per provider', () => {
  const probes = { claude: { enabled: true }, codex: { enabled: true }, cursor: { enabled: true } };
  const plan = schedule(['a', 'b', 'c'], probes, policy);
  assert.deepEqual(plan.map(p => p.provider), ['claude', 'codex', null]);
});
test('worker env carries no GitHub/Google credentials', () => {
  const env = workerEnv({ PATH: '/bin', HOME: '/h', GITHUB_TOKEN: 'x', GH_TOKEN: 'y', GOOGLE_API_KEY: 'z' }, { scratch: '/s' });
  for (const k of ['GITHUB_TOKEN', 'GH_TOKEN', 'GOOGLE_API_KEY']) assert.equal(env[k], undefined);
});
