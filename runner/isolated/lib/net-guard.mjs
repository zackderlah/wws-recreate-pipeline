// Browser-level guard (second line). It does NOT cover database jobs: the network-level lock (netlock) does that.
import fs from 'node:fs';
import path from 'node:path';

export function chromiumArgs({ allowHosts }) {
  const excl = ['127.0.0.1', 'localhost', ...allowHosts].map(h => `EXCLUDE ${h}`).join(', ');
  return [`--host-resolver-rules=MAP * ~NOTFOUND, ${excl}`, '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-pings'];
}

export async function installGuard(context, { allowOrigins, prodRefs, blockedHost = 'blocked.invalid', offlineAssets = null, record = [] }) {
  const violations = [], seen = { allowed: 0, rewritten: 0, offlineAssets: 0 };
  const origin = u => { try { return new URL(u).origin; } catch { return ''; } };
  await context.route('**/*', async route => {
    const req = route.request(), url = req.url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    // The published-form endpoint is compiled into the editor bundle; serve that module with the production host replaced.
    if (/\/src\/lib\/exportSite\/formEndpoint\.ts(\?|$)/.test(url) && allowOrigins.includes(origin(url))) {
      const res = await route.fetch(); let body = await res.text();
      for (const ref of prodRefs) body = body.split(`https://${ref}.supabase.co`).join(`https://${blockedHost}`);
      seen.rewritten++; return route.fulfill({ response: res, body });
    }
    if (offlineAssets && url.startsWith(offlineAssets.urlPrefix)) {
      const rest = decodeURIComponent(url.slice(offlineAssets.urlPrefix.length).split('?')[0]).replace(/^([^/]+)\/local\//, '$1/');
      const file = path.join(offlineAssets.dir, rest);
      if (file.startsWith(path.resolve(offlineAssets.dir) + path.sep) && fs.existsSync(file)) { seen.offlineAssets++; return route.fulfill({ status: 200, body: fs.readFileSync(file), headers: { 'access-control-allow-origin': '*' } }); }
    }
    if (allowOrigins.includes(origin(url))) {
      if (prodRefs.some(r => url.includes(r))) { violations.push({ url, why: 'production reference in an allowed origin' }); return route.abort('blockedbyclient'); }
      seen.allowed++; record.push(url); return route.continue();
    }
    violations.push({ url, why: 'origin not allowed' });
    return route.abort('blockedbyclient');
  });
  // WebSocket/EventSource do not all pass through route(): refuse them at construction unless the origin is allowed.
  await context.exposeBinding('__wwsViolation', (_src, v) => { violations.push(v); });
  await context.addInitScript(allowed => {
    const ok = u => { try { const x = new URL(u, location.href); return allowed.includes(x.origin.replace(/^ws/, 'http')); } catch { return false; } };
    for (const name of ['WebSocket', 'EventSource']) {
      const Native = window[name]; if (!Native) continue;
      window[name] = new Proxy(Native, { construct(t, args) { if (!ok(args[0])) { window.__wwsViolation({ url: String(args[0]), why: `${name} origin not allowed` }); throw new DOMException('blocked by isolation guard', 'SecurityError'); } return Reflect.construct(t, args); } });
    }
  }, allowOrigins);
  context.on('page', page => page.routeWebSocket(/.*/, ws => { const o = origin(ws.url()).replace(/^ws/, 'http'); if (allowOrigins.includes(o)) { ws.connectToServer(); return; } violations.push({ url: ws.url(), why: 'websocket origin not allowed (route)' }); ws.close(); }));
  return { violations, seen, assertClean() { if (violations.length) throw new Error(`network guard blocked ${violations.length} request(s): ${violations.slice(0, 5).map(v => v.url).join(', ')}`); } };
}
