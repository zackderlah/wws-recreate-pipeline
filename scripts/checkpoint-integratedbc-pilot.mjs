// Trusted runner-side checkpoint. No builds, providers, pushes, Sheet or WWS writes.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {execFileSync} from 'node:child_process';
import {openDb} from '/home/johnny/Documents/web/wws-migration-runner/runner/lib/db.mjs';
import {verifyRemote} from '/home/johnny/Documents/web/wws-migration-runner/runner/lib/remote.mjs';
const pipeline=path.resolve(import.meta.dirname,'..');const runner='/home/johnny/Documents/web/wws-migration-runner';const root=runner+'/runner/state/integratedbc';const repo='/home/johnny/Documents/web/integratedbc-recreation-wws';const site='integratedbc.com.au';
const policy=JSON.parse(fs.readFileSync(runner+'/runner/config/policy.json'));
const remote=verifyRemote({repoDir:repo,repoSlug:'zackderlah/integratedbc-recreation-wws',branch:'main',publicApproval:fs.existsSync(root+'/public-repo-approval.json')?JSON.parse(fs.readFileSync(root+'/public-repo-approval.json')):undefined});if(!remote.ok)throw new Error(remote.reason);
const ingestion=JSON.parse(fs.readFileSync(pipeline+'/recreation/ingestion/integratedbc/report.json'));
if(ingestion.sourceCommit!==remote.evidence.pushedCommit||ingestion.sourceDirty)throw new Error('Ingestion evidence does not match the clean pushed commit');
const qa=JSON.parse(fs.readFileSync(root+'/recreation/local-review/qa-report.json'));
const render=JSON.parse(fs.readFileSync(pipeline+'/recreation/ingestion/integratedbc/render-check.json'));
if(render.sourceHash!==ingestion.sourceHash)throw new Error('Native renderer evidence is stale');
const git=args=>execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim();
const appTreeHash=crypto.createHash('sha256').update(['src','public','package.json','package-lock.json','astro.config.mjs'].map(p=>git(['rev-parse','HEAD:'+p])).join('\n')).digest('hex');
const approval=JSON.parse(fs.readFileSync(root+'/local-approval.json'));if(approval.site!==site)throw new Error('Wrong local approval');
const snapshot=JSON.parse(fs.readFileSync(runner+'/runner/fixtures/sheet-snapshot.json'));
const status={schemaVersion:1,site:'Integrated Building Certification',canonicalSite:site,sourceUrl:'https://www.integratedbc.com.au/',updatedAt:new Date().toISOString(),approvals:{localBuild:true,newPrivateRepo:true,newUnpublishedWwsQaDraft:true,publicFallback:remote.evidence.private?'Not used':'Zack authorized this exact audited public pilot after WWS required PAT',publicOriginalAssets:'27 provenance-verified public assets, normal new-QA-draft import only'},
 runner:{checkout:runner,policy:runner+'/runner/config/policy.json',snapshot:runner+'/runner/fixtures/sheet-snapshot.json',snapshotFetchedAt:snapshot.fetchedAt,modelWorkersLaunched:0,modelFallbackUsed:false,paidOverageUsed:false,maxActivePilotJobs:1,legacyRecreationStatusMeans:'GitHub verified only; does not imply WWS import, visual approval or acceptance'},
 github:{verified:true,...remote.evidence,visibility:remote.evidence.private?'private':'public',branch:'main',historyAudit:{pass:true,commits:4,files:42,publicAssets:27}},
 localBuild:{passed:true,node:'24.24.0',astro:'7.5.1',tailwind:'4.3.5',routes:4,appTreeHash},localVisualReview:{status:'failed',pairs:qa.matrix.length,widths:qa.widths,counts:qa.counts,manualPolishLoops:0,sourceStructuralCorrectionPasses:1},
 ingestion:{status:ingestion.status,exitCode:2,sourceHash:ingestion.sourceHash,sourceCommit:ingestion.sourceCommit,importerCommit:ingestion.importerCommit,blockers:ingestion.report.blockingIssues.length,missingImages:ingestion.report.missingImages.length,nativeSmokeCaptures:render.rows.length,nativeSmokeFailures:render.rows.filter(r=>r.rawExpressions||r.horizontalOverflow||r.brokenImages.length).length,offlineOnly:true,visualFidelityApproved:false,interactionsVerified:false},
 checks:{runnerTests:{passed:47,failed:0},sourceCopyMissing:0,localBrokenImages:0,localHorizontalOverflows:0},wwsDraftImported:false,wwsDraftUrl:null,actualVisualReview:'pending',accepted:false,
 blocker:{stage:'WWS browser access before sign-in or import',origin:'https://staging.sitebuilder.net.au',reason:'Browser-origin permission was denied. No WWS draft was created. No alternate access route or visibility workaround attempted.'},
 artifacts:{source:root+'/recreation/source',localPairs:root+'/recreation/local-review/index.html',localQa:root+'/recreation/local-review/qa-report.json',nativeIngestion:pipeline+'/recreation/ingestion/integratedbc',reviewBrief:root+'/recreation/review/brief.md',importProcedure:root+'/WWS_IMPORT_AND_CAPTURE.md',clientReport:repo+'/RECREATION_REPORT.md'},
 remainingManualSteps:['Grant browser access to the exact WWS staging origin; sign in directly if required.','Inspect for an existing pilot draft before importing; reuse its saved URL if present.','Use the real GitHub import UI for this exact private repo/branch and one new unpublished QA draft; preserve its URL immediately.','Only consider public visibility if private GitHub access is explicitly the blocker; rerun the full history/provenance audit first.','Reopen the same draft and inspect routes, assets, native editability and fonts read-only.','Capture and review all 16 original-vs-actual-WWS route/width pairs at 390/768/1024/1440; record material failures, do not publish or run a polish loop.'],resumeCommand:'node scripts/resume-integratedbc-pilot.mjs'};
// Preserve the outcome of Zack's existing manual import when refreshing GitHub evidence.
if (fs.existsSync(root+'/status.json')) {
  const previous = JSON.parse(fs.readFileSync(root+'/status.json'));
  for (const key of ['wwsDraftImported', 'wwsDraftUrl', 'wwsDraftImportEvidence', 'actualVisualReview', 'actualDraftQa', 'accepted', 'blocker', 'remainingManualSteps']) {
    if (Object.hasOwn(previous, key)) status[key] = previous[key];
  }
  for (const key of ['actualWwsComparison', 'actualWwsPairs', 'actualWwsInteractions']) {
    if (Object.hasOwn(previous.artifacts ?? {}, key)) status.artifacts[key] = previous.artifacts[key];
  }
}
fs.writeFileSync(root+'/status.json',JSON.stringify(status,null,2)+'\n');
const db=openDb(runner+'/runner/state/runner.db');
try{if(db.activeAttempts().length)throw new Error('Release the pilot heartbeat before final checkpoint; another active queue lease exists');
 const old=db.getSite(site);
 if(old?.recreation_status==='complete'){if(old.pushed_commit!==remote.evidence.pushedCommit)throw new Error('Verified queue commit differs; review before updating');}
 else {const lease=db.claim({site,owner:'integratedbc-github-verification-checkpoint',leaseSeconds:policy.leaseSeconds,workspaceRoot:runner+'/runner/state/workspaces'});if(!lease)throw new Error('Cannot checkpoint site lease');
  const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  for(const [kind,inputHash,artifactPath] of [['capture',hash(root+'/recreation/source/detailed-evidence.json'),root+'/recreation/source'],['build',appTreeHash,repo+'/dist'],['qa',appTreeHash,root+'/recreation/local-review/qa-report.json'],['ingestion',ingestion.sourceHash,pipeline+'/recreation/ingestion/integratedbc/report.json'],['github-verified',remote.evidence.pushedCommit,remote.evidence.repoUrl]])db.saveArtifact({...lease,kind,inputHash,path:artifactPath,detail:{phase:'GitHub verified; actual WWS pending; not accepted'}});
  if (remote.evidence.private) db.markRecreationComplete({...lease,evidence:remote.evidence});
  else db.release({...lease,state:'github-verified-public-pilot'});
 }
}finally{db.close();}
console.log(JSON.stringify({githubVerified:true,commit:remote.evidence.pushedCommit,private:remote.evidence.private,wwsDraftImported:status.wwsDraftImported,actualVisualReview:status.actualVisualReview,accepted:status.accepted,status:root+'/status.json'},null,2));
