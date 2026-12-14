// The ONLY path from the unprivileged sandbox to the outside: one unix socket relayed to one fixed host:port (the local stack's API).
import net from 'node:net';
import fs from 'node:fs';

const pipe = (a, b) => { a.pipe(b); b.pipe(a); a.on('error', () => b.destroy()); b.on('error', () => a.destroy()); a.on('close', () => b.destroy()); b.on('close', () => a.destroy()); };

// Host side. Target is fixed at construction; clients cannot choose a destination.
export function hostRelay({ socketPath, targetHost = '127.0.0.1', targetPort }) {
  if (!['127.0.0.1', 'localhost'].includes(targetHost)) throw new Error('relay target must be loopback');
  try { fs.rmSync(socketPath, { force: true }); } catch {}
  const server = net.createServer(c => pipe(c, net.connect({ host: targetHost, port: targetPort })));
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(socketPath, () => { fs.chmodSync(socketPath, 0o600); resolve({ close: () => new Promise(r => server.close(r)) }); }); });
}

// Sandbox side: listen on the sandbox's own loopback and forward to the unix socket.
export function sandboxRelay({ listenPort, socketPath }) {
  const server = net.createServer(c => pipe(c, net.connect(socketPath)));
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(listenPort, '127.0.0.1', () => resolve({ close: () => new Promise(r => server.close(r)) })); });
}
