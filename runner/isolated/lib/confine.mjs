// Unprivileged confinement for Vite + Chromium + the test: bubblewrap with NO network device. The Chromium sandbox stays ON
// (chromiumSandbox:true; nested user namespaces work here). No sudo. Production .env files are masked with /dev/null.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expand } from './netplan.mjs';

export const SANDBOX_API_PORT = 54321;

export function bwrapArgs({ cfg, envDir, outDir, relayDir, testerFile, extraRoBinds = {}, runnerDir }) {
  const home = os.homedir(), project = path.join(cfg.wwsDir, 'project'), pw = path.join(home, '.cache/ms-playwright');
  const a = ['--unshare-user', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try', '--unshare-net', '--die-with-parent', '--new-session', '--clearenv',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib', '/lib64', '--symlink', 'usr/bin', '/sbin',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--tmpfs', home,
    '--ro-bind', project, project,
    '--ro-bind', path.join(cfg.pipelineDir, 'node_modules'), path.join(cfg.pipelineDir, 'node_modules'), '--ro-bind', path.join(cfg.pipelineDir, 'package.json'), path.join(cfg.pipelineDir, 'package.json'),
    '--ro-bind', pw, pw, '--ro-bind', path.join(runnerDir, 'isolated'), path.join(runnerDir, 'isolated'), '--ro-bind', path.join(runnerDir, 'state/fixtures'), path.join(runnerDir, 'state/fixtures'),
    '--ro-bind', envDir, envDir, '--bind', outDir, outDir, '--bind', relayDir, '/relay'];
  if (testerFile) a.push('--ro-bind', testerFile, testerFile);
  // The app checkout holds production settings in .env.local etc.: mask each with an empty file so nothing inside can read them.
  for (const f of ['.env', '.env.local', '.env.production', '.env.staging', '.env.example']) if (fs.existsSync(path.join(project, f))) a.push('--ro-bind', '/dev/null', path.join(project, f));
  for (const [h, i] of Object.entries(extraRoBinds)) a.push('--ro-bind', h, i);
  a.push('--setenv', 'HOME', home, '--setenv', 'PATH', '/usr/bin', '--setenv', 'LANG', 'C.UTF-8', '--setenv', 'PLAYWRIGHT_BROWSERS_PATH', pw,
    '--setenv', 'WWS_ISOLATED_ENV_DIR', envDir, '--setenv', 'WWS_ISOLATED_WWS_DIR', cfg.wwsDir, '--setenv', 'WWS_RELAY_SOCKET', '/relay/api.sock', '--setenv', 'WWS_SANDBOX_API_PORT', String(SANDBOX_API_PORT));
  return a;
}
export const defaultDirs = () => ({ work: path.join(os.homedir(), 'wws-isolated-local') });
void expand;
