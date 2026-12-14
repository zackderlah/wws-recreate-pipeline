// Inherited environment must not be able to override or supplement the isolated config.
import fs from 'node:fs';
import path from 'node:path';

export function inheritedEnvProblems(env, cfg) {
  const res = cfg.forbiddenEnv.map(p => new RegExp(p));
  return Object.keys(env).filter(k => res.some(r => r.test(k))).map(k => `inherited env var ${k} is set (would override or leak into the isolated config)`);
}
// Exactly these keys, nothing else, may exist in the isolated env file.
export const ALLOWED_ENV_KEYS = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_SENTRY_DSN', 'VITE_APP_ENV', 'VITE_EDITOR_LAYOUT_ZOOM', 'VITE_BREAKPOINT_DROPDOWN'];

export function parseEnvFile(text) {
  return Object.fromEntries(text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; }));
}

export function envFileProblems(file, cfg) {
  const problems = [];
  if (!fs.existsSync(file)) return [`env file missing: ${file}`];
  const mode = fs.statSync(file).mode & 0o077;
  if (mode) problems.push(`env file ${file} is readable by others; chmod 600`);
  const env = parseEnvFile(fs.readFileSync(file, 'utf8'));
  for (const k of Object.keys(env)) if (!ALLOWED_ENV_KEYS.includes(k)) problems.push(`env file has unexpected key ${k}`);
  const url = env.VITE_SUPABASE_URL;
  if (!url) problems.push('VITE_SUPABASE_URL missing');
  else {
    let u; try { u = new URL(url); } catch { problems.push('VITE_SUPABASE_URL is not a URL'); }
    if (u) {
      if (cfg.prodRefs.some(r => u.hostname.includes(r))) problems.push('VITE_SUPABASE_URL is the production project');
      if (cfg.mode === 'local' && url.replace(/\/$/, '') !== cfg.local.apiOrigin) problems.push(`local mode requires VITE_SUPABASE_URL=${cfg.local.apiOrigin}`);
      if (cfg.mode === 'hosted' && !/^[a-z0-9]{20}\.supabase\.co$/.test(u.hostname)) problems.push('hosted mode requires a <ref>.supabase.co host');
    }
  }
  if (!env.VITE_SUPABASE_ANON_KEY) problems.push('VITE_SUPABASE_ANON_KEY missing');
  if (env.VITE_SENTRY_DSN) problems.push('VITE_SENTRY_DSN must be empty (error reports would leave the machine)');
  if (env.VITE_APP_ENV) problems.push('VITE_APP_ENV must be empty');
  return problems;
}

// The ww-studio .env.local always loads in Vite; the wrapper config must replace envDir so it never does.
export function wrapperProblems(wrapperFile, envDir) {
  const text = fs.existsSync(wrapperFile) ? fs.readFileSync(wrapperFile, 'utf8') : '';
  const problems = [];
  if (!/\benvDir\b\s*[:,}]/.test(text)) problems.push('wrapper vite config does not set envDir');
  if (envDir.includes('ww-studio')) problems.push('envDir must be outside the ww-studio tree');
  return problems;
}

export function preflight({ env, cfg, envDir, wrapperFile }) {
  return [...inheritedEnvProblems(env, cfg), ...envFileProblems(path.join(envDir, '.env'), cfg), ...wrapperProblems(wrapperFile, envDir)];
}
