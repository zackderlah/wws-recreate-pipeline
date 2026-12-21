// Resume at the current gate. Read-only: never creates/pushes a repo, rebuilds,
// imports, uploads media, or creates another draft after a failed import.
import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';
import { verifyRemote } from '/home/johnny/Documents/web/wws-migration-runner/runner/lib/remote.mjs';
const pipeline=path.resolve(import.meta.dirname,'..');
const state='/home/johnny/Documents/web/wws-migration-runner/runner/state/integratedbc';
const repo='/home/johnny/Documents/web/integratedbc-recreation-wws';
const statusFile=path.join(state,'status.json');
if(!fs.existsSync(statusFile))throw new Error('Pilot checkpoint missing; inspect local evidence before starting any job.');
const status=JSON.parse(fs.readFileSync(statusFile));
const approval=JSON.parse(fs.readFileSync(path.join(state,'local-approval.json')));
if(approval.site!=='integratedbc.com.au'||approval.repo!=='zackderlah/integratedbc-recreation-wws')throw new Error('Exact approved pilot mismatch');
const remote=verifyRemote({repoDir:repo,repoSlug:approval.repo,branch:'main',publicApproval:fs.existsSync(path.join(state,'public-repo-approval.json'))?JSON.parse(fs.readFileSync(path.join(state,'public-repo-approval.json'))):undefined});
const head=execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim();
const ingestion=JSON.parse(fs.readFileSync(path.join(pipeline,'recreation/ingestion/integratedbc/report.json')));
const qa=JSON.parse(fs.readFileSync(path.join(state,'recreation/local-review/qa-report.json')));
const result={site:approval.site,head,github:remote,checkpointCommitMatches:head===status.github.pushedCommit,ingestion:{status:ingestion.status,sourceCommit:ingestion.sourceCommit,sourceHash:ingestion.sourceHash,commitMatches:ingestion.sourceCommit===head,blockers:ingestion.report.blockingIssues,offlineOnly:true},localQa:{pairs:qa.matrix.length,findings:qa.counts,accepted:false},wwsDraftImported:status.wwsDraftImported,wwsDraftUrl:status.wwsDraftUrl,actualVisualReview:status.actualVisualReview,accepted:status.accepted,next:status.remainingManualSteps};
console.log(JSON.stringify(result,null,2));
if(!remote.ok||head!==status.github.pushedCommit||ingestion.sourceCommit!==head)process.exitCode=2;
