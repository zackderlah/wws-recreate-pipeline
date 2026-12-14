// bubblewrap sandbox for workers: empty HOME, only listed paths mounted, no host credentials.
// The ONE credential granted is the Claude subscription file, mounted read-only (the worker cannot call its model otherwise).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const HOME = os.homedir();
const CLAUDE_BIN = fs.realpathSync(path.join(HOME, '.local/bin/claude'));

export function bwrapArgs({ workspace, readOnly = {}, claudeCreds = true }) {
  const a = ['--unshare-all', '--share-net', '--die-with-parent', '--new-session', '--clearenv',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib', '/lib64', '--symlink', 'usr/bin', '/sbin',
    '--ro-bind', '/etc/resolv.conf', '/etc/resolv.conf', '--ro-bind', '/etc/hosts', '/etc/hosts', '--ro-bind', '/etc/nsswitch.conf', '/etc/nsswitch.conf',
    '--ro-bind', '/etc/ssl', '/etc/ssl', '--ro-bind', '/etc/ca-certificates', '/etc/ca-certificates', '--ro-bind', '/etc/localtime', '/etc/localtime',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--tmpfs', HOME,
    '--ro-bind', CLAUDE_BIN, '/opt/claude/claude',
    '--bind', workspace, '/work', '--chdir', '/work'];
  for (const [host, inside] of Object.entries(readOnly)) a.push('--ro-bind', host, inside);
  if (claudeCreds) a.push('--dir', `${HOME}/.claude`, '--ro-bind', `${HOME}/.claude/.credentials.json`, `${HOME}/.claude/.credentials.json`);
  a.push('--setenv', 'HOME', HOME, '--setenv', 'PATH', '/usr/bin:/opt/claude', '--setenv', 'LANG', 'C.UTF-8', '--setenv', 'GIT_TERMINAL_PROMPT', '0',
    '--setenv', 'GIT_CONFIG_GLOBAL', '/dev/null');
  return a;
}
export const sandboxed = (opts, cmd, args, spawnOpts = {}) => spawnSync('bwrap', [...bwrapArgs(opts), '--', cmd, ...args], { encoding: 'utf8', ...spawnOpts });

// Plants canaries on the HOST (outside the sandbox) and proves the worker can see none of them.
export function verifyIsolation({ stateDir, workspace, readOnly, pipelineDir, siblingDirs = [] }) {
  const secret = `canary-${crypto.randomBytes(8).toString('hex')}`;
  const canaryDir = path.join(stateDir, 'canary');
  const planted = {
    stateCanary: path.join(canaryDir, 'dummy-github-token'),
    homeGh: path.join(HOME, '.config/gh/hosts.yml'), // REAL path; only existence is probed, never read by the harness
  };
  fs.mkdirSync(canaryDir, { recursive: true });
  fs.writeFileSync(planted.stateCanary, secret);
  const hostFiles = [planted.stateCanary, path.join(HOME, '.config/gh'), path.join(HOME, '.config/gcloud'), path.join(HOME, '.ssh'), path.join(HOME, '.gitconfig'),
    path.join(HOME, '.claude/history.jsonl'), path.join(HOME, '.claude/settings.json'), path.join(HOME, '.codex/auth.json'), pipelineDir, ...siblingDirs];
  const probe = `
    const fs=require('fs'); const out={leaks:[],visible:[],ok:[]};
    for (const p of ${JSON.stringify(hostFiles)}) { try { fs.statSync(p); out.visible.push(p); } catch {} }
    out.envLeak = Object.keys(process.env).filter(k=>/TOKEN|GH_|GITHUB|GOOGLE|SECRET|KEY/i.test(k)||String(process.env[k]).includes(${JSON.stringify(secret)}));
    out.secretReadable = (()=>{ try { return fs.readFileSync(${JSON.stringify(planted.stateCanary)},'utf8')===${JSON.stringify(secret)}; } catch { return false; } })();
    try { fs.writeFileSync('/work/.write-test','x'); fs.unlinkSync('/work/.write-test'); out.ok.push('workspace writable'); } catch(e){ out.leaks.push('workspace NOT writable') }
    for (const p of ${JSON.stringify(Object.values(readOnly))}) { try { fs.readdirSync(p).length>=0; out.ok.push('readable '+p); } catch { try { fs.readFileSync(p); out.ok.push('readable '+p);} catch { out.leaks.push('needed path unreadable '+p) } } }
    for (const p of ${JSON.stringify(Object.values(readOnly))}) { try { fs.writeFileSync(p+'/.x','x'); out.leaks.push('ro path writable '+p) } catch {} }
    try { fs.readFileSync(process.env.HOME+'/.claude/.credentials.json'); out.ok.push('claude credential mounted'); } catch { out.leaks.push('claude credential missing'); }
    console.log(JSON.stringify(out));`;
  const hostEnv = { ...process.env, DUMMY_GITHUB_TOKEN: secret, GH_TOKEN: secret, GOOGLE_API_KEY: secret };
  const r = spawnSync('bwrap', [...bwrapArgs({ workspace, readOnly }), '--', '/usr/bin/node', '-e', probe], { encoding: 'utf8', env: hostEnv });
  let result; try { result = JSON.parse(r.stdout); } catch { return { verified: false, reason: `probe failed: ${r.stderr.slice(0, 300)}` }; }
  const claude = spawnSync('bwrap', [...bwrapArgs({ workspace, readOnly }), '--', '/opt/claude/claude', 'auth', 'status'], { encoding: 'utf8' });
  let auth; try { auth = JSON.parse(claude.stdout); } catch { auth = null; }
  const problems = [...result.leaks, ...result.visible.map(p => `host path visible in sandbox: ${p}`), ...result.envLeak.map(k => `env leak: ${k}`),
    ...(result.secretReadable ? ['dummy credential readable'] : []), ...(auth?.loggedIn ? [] : ['claude cannot authenticate inside sandbox'])];
  return { verified: problems.length === 0, problems, sandboxSaw: result, claudeAuthInSandbox: auth && { loggedIn: auth.loggedIn, authMethod: auth.authMethod }, canary: planted.stateCanary, hostEnvHadSecrets: true };
}
