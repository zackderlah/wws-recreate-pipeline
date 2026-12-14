#!/usr/bin/env node
// usage: node runner/isolated/prepare-migrations.mjs --src=<ww migrations dir> --out=<scratch dir>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepare, checkScratch } from './lib/sql.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'isolated.config.json'), 'utf8'));
const a = Object.fromEntries(process.argv.slice(2).map(x => { const m = x.match(/^--([^=]+)=(.*)$/); return [m?.[1], m?.[2]]; }));
const srcDir = path.resolve(a.src ?? path.join(cfg.wwsDir, 'project/supabase/migrations')), outDir = path.resolve(a.out ?? '');
if (!a.out) { console.error('--out is required'); process.exit(2); }
if (outDir.startsWith(path.resolve(cfg.wwsDir))) { console.error('refusing to write inside the ww-studio tree'); process.exit(2); }
const manifest = prepare({ srcDir, outDir, cfg });
const check = checkScratch({ srcDir, outDir, cfg });
console.log(JSON.stringify({ files: manifest.files.length, neutralized: manifest.files.filter(f => f.neutralized).map(f => f.file), originalsDigest: manifest.originalsDigest, check }, null, 1));
process.exit(check.ok ? 0 : 1);
