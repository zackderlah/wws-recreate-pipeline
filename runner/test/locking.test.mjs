import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, canonicalSite, LeaseError } from '../lib/db.mjs';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'runner-lock-')), 'state.db');
const seed = (store, site = 'academybasketball.com.au') => store.upsertSite({ canonical: site, sheetName: 'Academy Basketball', sourceUrl: `https://www.${site}/`, mode: 'new-build' });
const args = { owner: 'w', leaseSeconds: 60, workspaceRoot: '/ws' };

test('canonical site strips www and case', () => {
  assert.equal(canonicalSite('https://WWW.Academybasketball.com.au/contact'), 'academybasketball.com.au');
});

test('second claim of a live site is refused', () => {
  const s = openDb(tmp()); seed(s);
  assert.ok(s.claim({ site: 'academybasketball.com.au', ...args }));
  assert.equal(s.claim({ site: 'academybasketball.com.au', ...args }), null);
});

test('two separate OS processes racing for one site: exactly one wins', async () => {
  const file = tmp(); const s = openDb(file); seed(s); s.close();
  const child = id => new Promise((resolve, reject) => {
    const c = fork(new URL('../lib/claim-child.mjs', import.meta.url), [file, id]);
    c.on('message', resolve); c.on('error', reject);
  });
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => child(`w${i}`)));
  assert.equal(results.filter(Boolean).length, 1);
});

test('expired claim is fenced: old token cannot heartbeat, save artifacts or complete', () => {
  let t = 1_000_000; const s = openDb(tmp(), { now: () => t }); seed(s);
  const site = 'academybasketball.com.au';
  const old = s.claim({ site, ...args, leaseSeconds: 10 });
  t += 11_000;
  assert.throws(() => s.heartbeat({ site, attemptId: old.attemptId, token: old.token, leaseSeconds: 10 }), LeaseError);
  const fresh = s.claim({ site, ...args, leaseSeconds: 10 });
  assert.ok(fresh && fresh.attemptId !== old.attemptId);
  const evidence = { private: true, repoUrl: 'https://github.com/x/y', pushedCommit: 'a'.repeat(40), remoteHead: 'a'.repeat(40) };
  assert.throws(() => s.markRecreationComplete({ site, attemptId: old.attemptId, token: old.token, evidence }), LeaseError);
  assert.throws(() => s.saveArtifact({ site, attemptId: old.attemptId, token: old.token, kind: 'x', inputHash: 'h', path: '/p' }), LeaseError);
  assert.equal(s.getSite(site).recreation_status, 'pending');
});

test('a lease that lapses without a new claimant still blocks completion', () => {
  let t = 5_000; const s = openDb(tmp(), { now: () => t }); seed(s);
  const site = 'academybasketball.com.au';
  const a = s.claim({ site, ...args, leaseSeconds: 5 });
  t += 6_000;
  const evidence = { private: true, repoUrl: 'u', pushedCommit: 'b'.repeat(40), remoteHead: 'b'.repeat(40) };
  assert.throws(() => s.markRecreationComplete({ site, attemptId: a.attemptId, token: a.token, evidence }), LeaseError);
});

test('completion needs verified private remote at the pushed commit; wrong token refused', () => {
  const s = openDb(tmp()); seed(s); const site = 'academybasketball.com.au';
  const a = s.claim({ site, ...args });
  const bad = { private: false, repoUrl: 'u', pushedCommit: 'c'.repeat(40), remoteHead: 'c'.repeat(40) };
  assert.throws(() => s.markRecreationComplete({ site, attemptId: a.attemptId, token: a.token, evidence: bad }), /verified private remote/);
  assert.throws(() => s.markRecreationComplete({ site, attemptId: a.attemptId, token: a.token, evidence: { ...bad, private: true, remoteHead: 'd'.repeat(40) } }), /verified private remote/);
  assert.throws(() => s.markRecreationComplete({ site, attemptId: a.attemptId, token: 'nope', evidence: { ...bad, private: true } }), LeaseError);
  s.markRecreationComplete({ site, attemptId: a.attemptId, token: a.token, evidence: { ...bad, private: true } });
  const row = s.getSite(site);
  assert.equal(row.recreation_status, 'complete');
  assert.equal(row.wws_import_status, 'pending'); // tracked separately
  assert.equal(row.cutover_status, 'pending');
});

test('artifacts are reused only for identical inputs; repair attempts are capped', () => {
  const s = openDb(tmp()); seed(s); const site = 'academybasketball.com.au';
  const a = s.claim({ site, ...args });
  s.saveArtifact({ site, attemptId: a.attemptId, token: a.token, kind: 'capture', inputHash: 'h1', path: '/cap' });
  assert.ok(s.findArtifact(site, 'capture', 'h1'));
  assert.equal(s.findArtifact(site, 'capture', 'h2'), null);
  assert.equal(s.bumpRepair({ site, attemptId: a.attemptId, token: a.token, max: 2 }), true);
  assert.equal(s.bumpRepair({ site, attemptId: a.attemptId, token: a.token, max: 2 }), true);
  assert.equal(s.bumpRepair({ site, attemptId: a.attemptId, token: a.token, max: 2 }), false);
});
