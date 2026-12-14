#!/usr/bin/env node
// Host-Docker path ONLY (blocked by default). Removes ONLY firewall rules carrying our tag. Default = show, never apply.
//   node undo-netlock.mjs                      # prints how to list and the delete commands it WOULD run (needs the -S text)
//   node undo-netlock.mjs --from-file=rules.txt # use saved `sudo iptables -S DOCKER-USER` output
//   node undo-netlock.mjs --apply               # runs `sudo iptables -S DOCKER-USER`, then `sudo iptables -D ...` for tagged rules only
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { undoPlan } from './lib/netplan.mjs';
const cfg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'isolated.config.json'), 'utf8'));
const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)(?:=(.*))?$/); return [m?.[1], m?.[2] ?? true]; }));
const text = a['from-file'] ? fs.readFileSync(a['from-file'], 'utf8') : a.apply ? spawnSync('sudo', ['iptables', '-S', 'DOCKER-USER'], { encoding: 'utf8' }).stdout : '';
if (!text) { console.log(`List first:  sudo iptables -S DOCKER-USER | grep -- '--comment ${cfg.firewallTag}'\nThen re-run with --from-file=<that output> or --apply.`); process.exit(0); }
const cmds = undoPlan(text, cfg.firewallTag);
if (!cmds.length) { console.log(`No rule tagged ${cfg.firewallTag}; nothing to undo.`); process.exit(0); }
for (const c of cmds) { console.log(`${a.apply ? 'RUN' : 'WOULD RUN'}: sudo ${c.join(' ')}`); if (a.apply) { const r = spawnSync('sudo', c, { stdio: 'inherit' }); if (r.status !== 0) process.exit(1); } }
