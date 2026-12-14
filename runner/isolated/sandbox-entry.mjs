// Runs INSIDE the sandbox: bring up the single-port relay on the sandbox loopback, then run the command.
import { spawn } from 'node:child_process';
import { sandboxRelay } from './lib/relay.mjs';
const cmd = process.argv.slice(2);
if (!cmd.length) { console.error('no command'); process.exit(2); }
await sandboxRelay({ listenPort: Number(process.env.WWS_SANDBOX_API_PORT), socketPath: process.env.WWS_RELAY_SOCKET });
const child = spawn(cmd[0], cmd.slice(1), { stdio: 'inherit' });
child.on('close', code => process.exit(code ?? 1));
