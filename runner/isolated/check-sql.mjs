#!/usr/bin/env node
// Fails (exit 1) BEFORE any SQL is applied if a production reference or an unexpected outbound construct remains.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkScratch } from './lib/sql.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'isolated.config.json'), 'utf8'));
const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return [m?.[1], m?.[2]]; }));
const r = checkScratch({ srcDir: path.resolve(a.src ?? path.join(cfg.wwsDir, 'project/supabase/migrations')), outDir: path.resolve(a.out), cfg });
console.log(JSON.stringify(r, null, 1)); process.exit(r.ok ? 0 : 1);
