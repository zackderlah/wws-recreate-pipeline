// Scratch-copy migrations: originals are only READ and hashed; the five outbound cron jobs are neutralized in the copy.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
export const stripComments = sql => sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');

const SCHEDULE_CALL = /cron\.schedule\(\s*'([^']+)'\s*,\s*'([^']+)'/g;

// Deterministic transform. check-sql re-derives it from the originals, so a hand-edited scratch file cannot pass.
export function neutralize(sql, file, cfg) {
  let out = sql;
  for (const ref of cfg.prodRefs) out = out.split(`https://${ref}.supabase.co`).join(`https://${cfg.blockedHost}`);
  const names = [];
  out = out.replace(SCHEDULE_CALL, (_m, name) => { names.push(name); return `cron.schedule('${name}', '${cfg.neverFireSchedule}'`; });
  if (/raise exception 'Vault secret/.test(out)) out = out.replace(/raise exception 'Vault secret/g, "raise notice 'Vault secret");
  const disable = names.map(n => `\nselect cron.alter_job(job_id := (select jobid from cron.job where jobname = '${n}'), active := false);`).join('');
  const header = `-- NEUTRALIZED SCRATCH COPY of ${file}: host -> ${cfg.blockedHost}, schedule never fires, job inactive. Original is untouched.\n`;
  return header + out.replace(/\s*$/, '\n') + disable + (disable ? '\n' : '');
}

export function plannedScratch(file, original, cfg) { return cfg.neutralizeCron.includes(file) ? neutralize(original, file, cfg) : original; }

export function listMigrations(dir) { return fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort(); }

const OUTBOUND = [
  ['net.http', /\bnet\.http_(post|get|delete|request)\b/i], ['pg_net', /\bpg_net\b/i], ['dblink', /\bdblink\b/i], ['postgres_fdw', /postgres_fdw/i],
  ['copy-program', /\bcopy\b[^;]*\bprogram\b/i], ['http_request', /\bhttp_request\b/i], ['http extension', /create\s+extension[^;]*\bhttp\b/i],
  ['supabase_functions hook', /supabase_functions\b/i], ['url literal', /https?:\/\/[^\s'"$)]+/i], ['cron.schedule', /\bcron\.schedule\s*\(/i], ['vault', /\bvault\./i],
];
export const scanOutbound = sql => { const body = stripComments(sql); return OUTBOUND.filter(([, re]) => re.test(body)).map(([name]) => name); };

export function prepare({ srcDir, outDir, cfg }) {
  const files = listMigrations(srcDir);
  fs.mkdirSync(path.join(outDir, 'migrations'), { recursive: true });
  const manifest = { generatedBy: 'prepare-migrations.mjs', files: [] };
  for (const f of files) {
    const original = fs.readFileSync(path.join(srcDir, f), 'utf8');
    const scratch = plannedScratch(f, original, cfg);
    fs.writeFileSync(path.join(outDir, 'migrations', f), scratch);
    manifest.files.push({ file: f, originalSha256: sha256(original), scratchSha256: sha256(scratch), neutralized: cfg.neutralizeCron.includes(f), outboundBefore: scanOutbound(original), outboundAfter: scanOutbound(scratch) });
  }
  manifest.originalsDigest = sha256(manifest.files.map(x => `${x.file}:${x.originalSha256}`).join('\n'));
  fs.writeFileSync(path.join(outDir, 'MANIFEST.json'), JSON.stringify(manifest, null, 1));
  return manifest;
}

// Pre-apply gate. Returns { ok, problems[] }. Run BEFORE any SQL reaches a database.
export function checkScratch({ srcDir, outDir, cfg }) {
  const problems = [];
  const manifestPath = path.join(outDir, 'MANIFEST.json');
  if (!fs.existsSync(manifestPath)) return { ok: false, problems: ['MANIFEST.json missing; run prepare-migrations first'] };
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const srcFiles = listMigrations(srcDir), outFiles = listMigrations(path.join(outDir, 'migrations'));
  if (JSON.stringify(srcFiles) !== JSON.stringify(outFiles)) problems.push(`file set differs: originals ${srcFiles.length}, scratch ${outFiles.length}`);
  const prodNeedles = cfg.prodRefs.flatMap(r => [r, `${r}.supabase.co`]);
  for (const f of srcFiles) {
    const original = fs.readFileSync(path.join(srcDir, f), 'utf8');
    const m = manifest.files.find(x => x.file === f);
    if (!m) { problems.push(`${f}: not in manifest`); continue; }
    if (sha256(original) !== m.originalSha256) problems.push(`${f}: ORIGINAL changed since the manifest was made`);
    const scratchPath = path.join(outDir, 'migrations', f);
    if (!fs.existsSync(scratchPath)) { problems.push(`${f}: missing from scratch`); continue; }
    const scratch = fs.readFileSync(scratchPath, 'utf8');
    if (scratch !== plannedScratch(f, original, cfg)) problems.push(`${f}: scratch differs from the deterministic transform (hand-edited?)`);
    for (const n of prodNeedles) if (scratch.includes(n)) problems.push(`${f}: production reference "${n}" remains`);
    const outbound = scanOutbound(scratch);
    const sched = [...stripComments(scratch).matchAll(SCHEDULE_CALL)];
    const internal = cfg.internalCron?.some(x => x.file === f);
    if (sched.length && !internal) {
      for (const [, name, expr] of sched) {
        if (expr !== cfg.neverFireSchedule) problems.push(`${f}: job ${name} can fire (${expr})`);
        if (!new RegExp(`alter_job\\(job_id := \\(select jobid from cron\\.job where jobname = '${name}'\\), active := false\\)`).test(scratch)) problems.push(`${f}: job ${name} is not set inactive`);
      }
      if (/https?:\/\/(?!blocked\.invalid)[^\s'"$)]+/i.test(stripComments(scratch))) problems.push(`${f}: a job still names a non-blocked URL`);
    }
    for (const kind of outbound) {
      if (internal && kind === 'cron.schedule') continue;
      if (kind === 'vault' || kind === 'cron.schedule' || kind === 'pg_net' || kind === 'net.http') { if (!cfg.neutralizeCron.includes(f) && !(kind === 'cron.schedule' && !/net\.http/.test(stripComments(scratch)))) problems.push(`${f}: unexpected outbound construct "${kind}" outside the neutralized set`); continue; }
      if (kind === 'url literal' && (cfg.neutralizeCron.includes(f) || cfg.urlLiteralAllowlist.some(a => a.file === f))) continue;
      problems.push(`${f}: unexpected outbound construct "${kind}"`);
    }
    if (cfg.neutralizeCron.includes(f) && !sched.length) problems.push(`${f}: expected a cron.schedule call to neutralize`);
  }
  return { ok: problems.length === 0, problems, files: srcFiles.length };
}
