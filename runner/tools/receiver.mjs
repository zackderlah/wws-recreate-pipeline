// Loopback-only receiver: the signed-in editor tab POSTs a draft's saved data here (never leaves this machine).
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const dir = process.argv[2]; fs.mkdirSync(dir, { recursive: true });
http.createServer((q, r) => { r.setHeader('access-control-allow-origin', '*'); r.setHeader('access-control-allow-headers', '*'); if (q.method !== 'POST') return r.end('ok');
  let b = ''; q.on('data', d => b += d); q.on('end', () => { const name = (new URL(q.url, 'http://x').searchParams.get('name') || 'draft').replace(/[^a-z0-9-]/gi, ''); fs.writeFileSync(path.join(dir, name + '.json'), b); r.end('saved ' + b.length); console.log('saved', name, b.length); }); })
  .listen(5299, '127.0.0.1', () => console.log('receiver on 127.0.0.1:5299'));
