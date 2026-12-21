// Runner-side only (workers hold no GitHub credentials). Proves the repo is private and the remote branch
// head equals the commit the worker produced, before the runner may mark Recreation complete.
import { spawnSync } from 'node:child_process';
const sh = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 60000 }); return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }; };

export function verifyRemote({ repoDir, repoSlug, branch, publicApproval, exec = sh }) {
  const head = exec('git', ['rev-parse', 'HEAD'], repoDir);
  if (!head.ok) return { ok: false, reason: 'cannot read local HEAD' };
  const dirty = exec('git', ['status', '--porcelain'], repoDir);
  if (dirty.out) return { ok: false, reason: 'working tree has uncommitted changes' };
  const meta = exec('gh', ['repo', 'view', repoSlug, '--json', 'isPrivate,url'], repoDir);
  if (!meta.ok) return { ok: false, reason: `repo not visible: ${meta.err.slice(0, 120)}` };
  const { isPrivate, url } = JSON.parse(meta.out);
  const approvedPublicPilot = repoSlug === 'zackderlah/integratedbc-recreation-wws'
    && publicApproval?.repoSlug === repoSlug
    && publicApproval.commit === head.out
    && publicApproval.historyAuditPassed === true
    && publicApproval.anonymousAccessVerified === true
    && publicApproval.explicitlyAuthorizedBy === 'Zack via parent thread, 2026-12-15';
  if (!isPrivate && !approvedPublicPilot) return { ok: false, reason: 'repo is public without exact audited pilot approval' };
  const remote = exec('git', ['ls-remote', `https://github.com/${repoSlug}.git`, `refs/heads/${branch}`], repoDir);
  const remoteHead = remote.out.split(/\s+/)[0] || '';
  if (remoteHead !== head.out) return { ok: false, reason: `remote ${branch} is ${remoteHead || 'absent'}, local HEAD ${head.out}` };
  return { ok: true, evidence: { private: isPrivate, repoUrl: url, pushedCommit: head.out, remoteHead } };
}
