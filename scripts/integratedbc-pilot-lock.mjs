// One explicitly approved local pilot. Reuses the existing runner DB and fencing.
// No model process, credentials, GitHub, WWS, or Sheet writes.
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '/home/johnny/Documents/web/wws-migration-runner/runner/lib/db.mjs';
const runner = '/home/johnny/Documents/web/wws-migration-runner';
const state = path.join(runner, 'runner/state');
const policy = JSON.parse(fs.readFileSync(path.join(runner, 'runner/config/policy.json')));
const site = 'integratedbc.com.au';
const store = openDb(path.join(state, 'runner.db'));
if (store.activeAttempts().length) throw new Error('Another queue job is active; single-job pilot refused');
store.upsertSite({canonical:site,sheetName:'Integrated Building Certification',sourceUrl:'https://www.integratedbc.com.au/',mode:'new-build'});
const lease = store.claim({site,owner:'explicitly-approved-integratedbc-local-pilot',leaseSeconds:policy.leaseSeconds,workspaceRoot:path.join(state,'workspaces')});
if (!lease) throw new Error('Site already claimed or complete');
const out = path.join(state,'integratedbc');
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'local-approval.json'),JSON.stringify({site,sourceUrl:'https://www.integratedbc.com.au/',scope:'One local capture, rebuild and QA; no changes to Academy; no automatic model worker',approvedBy:'Zack via parent thread delegation',date:'2026-12-15',attempt:lease.attemptId,repo:'zackderlah/integratedbc-recreation-wws',queueConcurrency:1},null,2));
console.log(JSON.stringify({locked:true,site,attempt:lease.attemptId,workspace:lease.workspace}));
const heartbeat=setInterval(()=>store.heartbeat({...lease,leaseSeconds:policy.leaseSeconds,state:'local-pilot'}),30000);
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{clearInterval(heartbeat);store.release({...lease,state:'local-review-pending'});store.close();process.exit(0);});
