// Audit staged/committed trees and every historical blob before a pilot push/visibility change.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {execFileSync} from 'node:child_process';
const repo=process.argv[2];if(!repo)throw new Error('Pass the exact pilot repo directory');
const git=args=>execFileSync('git',args,{cwd:repo,encoding:'utf8'});
const names=git(['ls-files','-z']).split('\0').filter(Boolean);const findings=[];
const allowed=p=>['.gitignore','package.json','package-lock.json','astro.config.mjs','README.md','RECREATION_REPORT.md','PUBLIC_ASSET_PROVENANCE.json'].includes(p)||/^src\/(pages|components|styles|cms)\/[a-zA-Z0-9_.\/-]+$/.test(p)||/^public\/assets\/[a-zA-Z0-9_.-]+$/.test(p);
const prohibited=/((^|\/)(\.env[^/]*|\.ssh|\.aws|\.claude|\.codex|node_modules|recreation|runner|logs?)(\/|$)|\.(pem|key|p12|log|jsonl)$)/i;
const secretPatterns=[/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9_-]{24,}|AKIA[A-Z0-9]{16})\b/,/(?:access_token|refresh_token|client_secret|password)\s*[=:]\s*["'][^"']{8,}/i,/https?:\/\/[^\s/@]+:[^\s/@]+@/];
function inspect(p,bytes){if(!allowed(p)||prohibited.test(p))findings.push({path:p,check:'unexpected-file'});if(bytes.includes(0))return;const s=bytes.toString();if(secretPatterns.some(re=>re.test(s)))findings.push({path:p,check:'potential-secret'});if(/\/home\/johnny\//.test(s))findings.push({path:p,check:'personal-local-path'});}
for(const p of names)inspect(p,execFileSync('git',['show',':'+p],{cwd:repo}));
let revisions=[];try{revisions=git(['rev-list','--all']).trim().split('\n').filter(Boolean);}catch{}
const checked=new Set();for(const rev of revisions){for(const line of git(['ls-tree','-r',rev]).trim().split('\n').filter(Boolean)){const m=line.match(/^\d+ blob ([a-f0-9]+)\t(.+)$/);if(!m)continue;if(checked.has(m[1]))continue;checked.add(m[1]);inspect(m[2],execFileSync('git',['cat-file','blob',m[1]],{cwd:repo}));}}
const manifest=JSON.parse(fs.readFileSync(path.join(repo,'PUBLIC_ASSET_PROVENANCE.json')));const assets=names.filter(p=>p.startsWith('public/assets/'));
for(const p of assets){const item=manifest.find(m=>m.file===p.slice('public'.length));const hash=crypto.createHash('sha256').update(fs.readFileSync(path.join(repo,p))).digest('hex');if(!item||item.sha256!==hash)findings.push({path:p,check:'missing-or-mismatched-public-provenance'});}
console.log(JSON.stringify({repo:'zackderlah/integratedbc-recreation-wws',files:names.length,publicAssets:assets.length,revisions:revisions.length,historicalBlobs:checked.size,pass:findings.length===0,findings},null,2));if(findings.length)process.exitCode=1;
