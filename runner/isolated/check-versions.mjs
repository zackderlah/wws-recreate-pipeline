#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'isolated.config.json'), 'utf8'));
const pins = JSON.parse(fs.readFileSync(path.join(here, 'versions.json'), 'utf8'));
const pkg = p => JSON.parse(fs.readFileSync(p, 'utf8')).version;
export function versionProblems() {
  const got = {
    node: process.versions.node,
    playwright: pkg(path.join(cfg.pipelineDir, 'node_modules/playwright/package.json')),
    vite: pkg(path.join(cfg.wwsDir, 'project/node_modules/vite/package.json')),
    wwStudioCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: cfg.wwsDir, encoding: 'utf8' }).trim(),
  };
  const want = { node: pins.node, playwright: pins.playwright, vite: pins.vite, wwStudioCommit: pins.wwStudioCommit };
  const problems = Object.keys(want).filter(k => got[k] !== want[k]).map(k => `${k}: pinned ${want[k]}, found ${got[k]}`);
  if (/latest|next|\^|~|\*/.test(pins.supabaseCli) || !/^\d+\.\d+\.\d+$/.test(pins.supabaseCli)) problems.push('supabaseCli must be an exact version');
  return { problems, got };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const r = versionProblems(); console.log(JSON.stringify(r, null, 1)); process.exit(r.problems.length ? 1 : 0); }
