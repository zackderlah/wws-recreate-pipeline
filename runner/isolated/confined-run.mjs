#!/usr/bin/env node
// usage: node confined-run.mjs --api-port=54321 --env-dir=<dir> --out=<dir> [--tester=<file>] -- <command run inside the sandbox>
// Unprivileged. Starts the host-side single-target relay, then bubblewrap with no network device.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hostRelay } from './lib/relay.mjs';
import { bwrapArgs } from './lib/confine.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), runnerDir = path.dirname(here);
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'isolated.config.json'), 'utf8'));
const sep = process.argv.indexOf('--'), flags = process.argv.slice(2, sep < 0 ? undefined : sep), cmd = sep < 0 ? [] : process.argv.slice(sep + 1);
const a = Object.fromEntries(flags.map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return [m?.[1], m?.[2]]; }));
if (!cmd.length || !a['env-dir'] || !a.out) { console.error('usage: confined-run.mjs --api-port= --env-dir= --out= [--tester=] -- command...'); process.exit(2); }
const relayDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wws-relay-'));
fs.mkdirSync(a.out, { recursive: true });
const relay = await hostRelay({ socketPath: path.join(relayDir, 'api.sock'), targetPort: Number(a['api-port'] ?? cfg.vm.apiPort) });
const args = [...bwrapArgs({ cfg, envDir: path.resolve(a['env-dir']), outDir: path.resolve(a.out), relayDir, testerFile: a.tester && path.resolve(a.tester), runnerDir }), '--', '/usr/bin/node', path.join(here, 'sandbox-entry.mjs'), ...cmd];
const child = spawn('bwrap', args, { stdio: 'inherit', env: { PATH: process.env.PATH } });
child.on('close', async code => { await relay.close(); fs.rmSync(relayDir, { recursive: true, force: true }); process.exit(code ?? 1); });
