// Minimal static file server for built sites. Loopback only; never serves outside root.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const mime = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.ico': 'image/x-icon',
};

export async function serve(rootDir, overrides = {}) {
  const root = await fs.realpath(path.resolve(rootDir));
  const server = http.createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      if (overrides[pathname]) {
        response.setHeader('Content-Type', 'text/html');
        response.end(overrides[pathname]());
        return;
      }
      let target = path.resolve(root, '.' + pathname);
      if (target !== root && !target.startsWith(root + path.sep)) throw new Error('Invalid path');
      if ((await fs.stat(target)).isDirectory()) target = path.join(target, 'index.html');
      target = await fs.realpath(target);
      if (!target.startsWith(root + path.sep)) throw new Error('Invalid path');
      response.setHeader('Content-Type', mime[path.extname(target)] ?? 'application/octet-stream');
      response.end(await fs.readFile(target));
    } catch {
      response.statusCode = 404;
      response.end('Not found');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
}

export function parseArgs(argv) {
  return Object.fromEntries(argv.map(arg => {
    const match = arg.match(/^--([^=]+)(?:=(.*))?$/);
    return match ? [match[1], match[2] ?? 'true'] : [arg, 'true'];
  }));
}
