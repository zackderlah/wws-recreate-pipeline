// Replay a captured WebWave page without touching the (rate-limiting) site host: the document comes from the captured dom.html,
// /files/* and /lib/* come from the site's CDN (same paths), everything else on the site host is aborted.
import fs from 'node:fs';
export async function installReplay(page, { origin, domFile }) {
  const html = fs.readFileSync(domFile, 'utf8');
  const cdn = (html.match(/https:\/\/[a-z0-9-]+\.kxcdn\.com/) || [])[0];
  const host = new URL(origin).host;
  await page.route(u => new URL(u).host === host || new URL(u).host === 'www.' + host || 'www.' + new URL(u).host === host, async route => {
    const req = route.request(), u = new URL(req.url());
    if (req.resourceType() === 'document') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    if (cdn && /^\/(files|lib)\//.test(u.pathname)) { try { const r = await route.fetch({ url: cdn + u.pathname + u.search, timeout: 30000 }); return route.fulfill({ response: r }); } catch { return route.abort(); } }
    return route.abort();
  });
}
// Live document, but every /files and /lib asset from the CDN and statistics beacons dropped: one request per page to the site host.
export async function installCdn(page, { origin, cdn }) {
  const host = new URL(origin).host.replace(/^www\./, '');
  await page.route(u => new URL(u).host.replace(/^www\./, '') === host, async route => {
    const req = route.request(), u = new URL(req.url());
    if (req.resourceType() === 'document') return route.continue();
    if (cdn && /^\/(files|lib)\//.test(u.pathname)) { try { const r = await route.fetch({ url: cdn + u.pathname + u.search, timeout: 30000 }); return route.fulfill({ response: r }); } catch { return route.abort(); } }
    return route.abort();
  });
}
