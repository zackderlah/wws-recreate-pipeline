#!/usr/bin/env node
// Launches the disposable VM. The argv is built HERE from config, asserted BEFORE exec, and cannot be extended from the command line.
// There is no fallback: any failed precondition exits without starting anything.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildVmArgv, assertIsolatedVmArgv, expand } from './lib/netplan.mjs';

export function launchProblems(cfg, { exists = fs.existsSync, hashFile = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') } = {}) {
  const problems = [], argv = buildVmArgv(cfg);
  problems.push(...assertIsolatedVmArgv(argv, cfg));
  const img = expand(cfg.vm.image);
  if (!exists(img)) problems.push(`VM image missing: ${img}`);
  else if (!cfg.vm.imageSha256) problems.push('vm.imageSha256 is not pinned; refusing to boot an unverified image');
  else if (hashFile(img) !== cfg.vm.imageSha256) problems.push('VM image hash differs from the pinned sha256');
  if (!exists('/dev/kvm')) problems.push('/dev/kvm missing');
  const onPath = bin => (process.env.PATH ?? '').split(':').some(d => exists(path.join(d, bin)));
  if (!onPath(path.basename(argv[0]))) problems.push(`${path.basename(argv[0])} is not installed (install needs your approval)`);
  return { argv, problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cfg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'isolated.config.json'), 'utf8'));
  if (process.argv.length > 2 && !(process.argv.length === 3 && process.argv[2] === '--start')) { console.error('this launcher accepts no extra arguments'); process.exit(2); }
  const { argv, problems } = launchProblems(cfg);
  if (problems.length) { console.error(JSON.stringify({ started: false, problems }, null, 1)); process.exit(1); }
  if (process.argv[2] !== '--start') { console.log(JSON.stringify({ started: false, note: 'proof passed; pass --start to boot', argv }, null, 1)); process.exit(0); }
  const child = spawn(argv[0], argv.slice(1), { detached: true, stdio: 'ignore', env: { PATH: process.env.PATH } }); child.unref();
  fs.writeFileSync(path.join(expand('~/wws-isolated-vm'), 'qemu.pid'), String(child.pid)); console.log(JSON.stringify({ started: true, pid: child.pid }));
}
