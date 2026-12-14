#!/usr/bin/env node
// Run INSIDE the network-confined environment. Passes only if every external target is unreachable and the local control works.
// usage: node egress-probe.mjs --control=127.0.0.1:54321 [--prod-host=<ref>.supabase.co]
import net from 'node:net';
import dns from 'node:dns/promises';
import { fileURLToPath } from 'node:url';

export const TARGETS = [['1.1.1.1', 443], ['8.8.8.8', 53], ['9.9.9.9', 443], ['104.18.0.1', 443]];
const tryConnect = (host, port, ms = 2500) => new Promise(resolve => { const s = net.connect({ host, port }); const done = ok => { s.destroy(); resolve(ok); }; s.setTimeout(ms, () => done(false)); s.on('connect', () => done(true)); s.on('error', () => done(false)); });

export function evaluate({ external, controlOk, dnsResolved }) {
  const problems = [];
  for (const [t, ok] of Object.entries(external)) if (ok) problems.push(`external target ${t} is REACHABLE`);
  if (dnsResolved) problems.push('production host resolves');
  if (!controlOk) problems.push('local control is unreachable (the confinement may be too tight, or the stack is not up)');
  return { ok: problems.length === 0, problems };
}

export async function probe({ control, prodHost }) {
  const external = {};
  for (const [h, p] of TARGETS) external[`${h}:${p}`] = await tryConnect(h, p);
  const [ch, cp] = control.split(':');
  const controlOk = await tryConnect(ch, Number(cp));
  let dnsResolved = false;
  if (prodHost) { try { await dns.lookup(prodHost); dnsResolved = true; } catch { dnsResolved = false; } }
  return { external, controlOk, dnsResolved, ...evaluate({ external, controlOk, dnsResolved }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return [m?.[1], m?.[2]]; }));
  const r = await probe({ control: a.control, prodHost: a['prod-host'] });
  console.log(JSON.stringify(r)); process.exit(r.ok ? 0 : 1);
}
