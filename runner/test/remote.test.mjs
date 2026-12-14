import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyRemote } from '../lib/remote.mjs';
const C = 'e'.repeat(40);
const mk = ({ priv = true, remote = C, dirty = '' } = {}) => (cmd, args) => {
  if (args[0] === 'rev-parse') return { ok: true, out: C };
  if (args[0] === 'status') return { ok: true, out: dirty };
  if (cmd === 'gh') return { ok: true, out: JSON.stringify({ isPrivate: priv, url: 'https://github.com/o/r' }) };
  return { ok: true, out: remote ? `${remote}\trefs/heads/main` : '' };
};
const run = o => verifyRemote({ repoDir: '.', repoSlug: 'o/r', branch: 'main', exec: mk(o) });
test('accepts private repo whose remote head equals local HEAD', () => assert.equal(run().ok, true));
test('rejects public repo', () => assert.equal(run({ priv: false }).ok, false));
test('rejects unpushed / mismatched commit', () => { assert.equal(run({ remote: '' }).ok, false); assert.equal(run({ remote: 'f'.repeat(40) }).ok, false); });
test('rejects dirty tree', () => assert.equal(run({ dirty: ' M a' }).ok, false));
