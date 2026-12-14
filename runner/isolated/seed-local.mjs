#!/usr/bin/env node
// Seeds ONLY a local Supabase stack: one auth user + agency + super_admin profile. Refuses any non-loopback API.
// usage (env SEED_SERVICE_ROLE_KEY from `supabase status -o env`, local demo key): node seed-local.mjs --api=http://127.0.0.1:54321 --out=<tester.json>
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export function assertLocalApi(api) {
  const u = new URL(api);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new Error(`refusing to seed non-local API ${u.hostname}`);
  if (/supabase\.(co|com)$/.test(u.hostname)) throw new Error('refusing to seed a hosted project');
}

export async function seed({ api, serviceKey, fetchImpl = fetch }) {
  assertLocalApi(api);
  const email = `tester-${crypto.randomBytes(4).toString('hex')}@example.test`, password = crypto.randomBytes(18).toString('base64url');
  const h = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
  const post = async (p, body, extra = {}) => { const r = await fetchImpl(`${api}${p}`, { method: 'POST', headers: { ...h, ...extra }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`); return r.json(); };
  const user = await post('/auth/v1/admin/users', { email, password, email_confirm: true });
  const [agency] = await post('/rest/v1/agencies', { name: 'Isolated test agency' }, { Prefer: 'return=representation' });
  await post('/rest/v1/profiles', { id: user.id, full_name: 'Isolated Tester', user_type: 'team', role: 'super_admin', agency_id: agency.id, email });
  return { email, password, userId: user.id, agencyId: agency.id };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return [m?.[1], m?.[2]]; }));
  const t = await seed({ api: a.api, serviceKey: process.env.SEED_SERVICE_ROLE_KEY });
  fs.writeFileSync(a.out, JSON.stringify(t), { mode: 0o600 });
  console.log(`seeded local tester ${t.email}; credentials in ${a.out} (mode 600)`);
}
