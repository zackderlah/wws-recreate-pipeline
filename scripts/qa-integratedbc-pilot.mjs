// Interim source-vs-local evidence. Never calls WWS, submits a form, or changes a site.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { serve } from './lib/static-server.mjs';
import { runQa } from '/home/johnny/Documents/web/wws-migration-runner/runner/lib/qa.mjs';
const a=Object.fromEntries(process.argv.slice(2).map(s=>{const i=s.indexOf('=');return[s.slice(2,i),s.slice(i+1)];}));
const root=a.root??'/home/johnny/Documents/web/wws-migration-runner/runner/state/integratedbc';const site=a.site??'/home/johnny/Documents/web/integratedbc-recreation-wws';
const out=path.join(root,'recreation/local-review');await fs.mkdir(out,{recursive:true});
const routes=['/','/services','/about-us','/contact'];const widths=[390,640,768,1024,1440];
const stat=await runQa({siteDir:path.join(site,'dist'),sourceDir:path.join(root,'recreation/source'),routes,pipelineDir:'/home/johnny/Documents/web/wws-recreation-pipeline',outDir:path.join(out,'static'),responsive:false});
const server=await serve(path.join(site,'dist'));const b=await chromium.launch();const matrix=[];const findings=[...stat.findings];
const sourceData=JSON.parse(await fs.readFile(path.join(root,'blocks.json'),'utf8'));
const norm=s=>s.normalize('NFKC').replace(/\s+/g,' ').trim();
try{for(const route of routes){const slug=route==='/'?'home':route.slice(1);
 for(const width of widths){const p=await b.newPage({viewport:{width,height:900}});const requested=[];
  await p.route('**/*',r=>{if(!r.request().url().startsWith(server.origin+'/')){requested.push(r.request().url());return r.abort();}return r.continue();});
  await p.goto(server.origin+route,{waitUntil:'load'});await p.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})));});
  const facts=await p.evaluate(()=>({height:document.documentElement.scrollHeight,overflow:document.documentElement.scrollWidth-innerWidth,text:document.body.innerText,brokenImages:[...document.images].filter(i=>i.naturalWidth===0).map(i=>i.getAttribute('src')),forms:[...document.forms].map(f=>({action:f.getAttribute('action'),method:f.method,fields:[...f.querySelectorAll('input,textarea,select')].map(i=>({label:i.labels?.[0]?.textContent?.trim(),type:i.type,required:i.required})),activeSubmitButtons:f.querySelectorAll('button[type="submit"],input[type="submit"]').length})),links:[...document.querySelectorAll('a[href]')].map(a=>({text:a.textContent.trim(),href:a.getAttribute('href')}))}));
  const local=await p.screenshot({fullPage:true});const source=await fs.readFile(path.join(root,'recreation/source/pages',slug,`source-${width}.png`));
  const A=PNG.sync.read(source),B=PNG.sync.read(local),w=Math.min(A.width,B.width),h=Math.min(A.height,B.height);const crop=x=>{const r=new PNG({width:w,height:h});PNG.bitblt(x,r,0,0,w,h,0,0);return r;};const diff=new PNG({width:w,height:h});const n=pixelmatch(crop(A).data,crop(B).data,diff.data,w,h,{threshold:.15});
  const paired=new PNG({width:A.width+B.width+16,height:Math.max(A.height,B.height)+40});paired.data.fill(255);PNG.bitblt(A,paired,0,0,A.width,A.height,0,40);PNG.bitblt(B,paired,0,0,B.width,B.height,A.width+16,40);
  // Raster pair and a labelled HTML index make left/right provenance explicit without rescaling.
  for(const [suffix,bytes] of [['source',source],['local',local],['diff',PNG.sync.write(diff)],['interim-pair',PNG.sync.write(paired)]])await fs.writeFile(path.join(out,`${slug}-${width}.${suffix}.png`),bytes);
  const heightPercent=100*(B.height-A.height)/A.height;const missingCopy=sourceData[slug].filter(e=>e.type==='text'&&e.group!=='footerGroup_en').flatMap(e=>e.paragraphs).filter(Boolean).filter(text=>!norm(facts.text).includes(norm(text)));
  if(Math.abs(heightPercent)>10)findings.push({severity:'fail',page:route,width,check:'page-height',detail:`${A.height} -> ${B.height} (${heightPercent.toFixed(1)}%)`});
  if(n/(w*h)>.25)findings.push({severity:'fail',page:route,width,check:'visual',detail:`${(100*n/(w*h)).toFixed(1)}% pixels differ in common area; full height checked separately`});
  if(facts.overflow>1)findings.push({severity:'fail',page:route,width,check:'overflow',detail:`${facts.overflow}px`});
  for(const text of missingCopy)findings.push({severity:'fail',page:route,width,check:'copy',detail:text});
  for(const image of facts.brokenImages)findings.push({severity:'fail',page:route,width,check:'image',detail:image});
  matrix.push({route,width,source:`${A.width}x${A.height}`,local:`${B.width}x${B.height}`,heightDelta:B.height-A.height,heightPercent:+heightPercent.toFixed(1),commonAreaDiff:+(n/(w*h)).toFixed(4),...facts,text:undefined,missingCopy,remoteRequestsBlocked:requested});
  await p.close();
 }
} }finally{await b.close();await server.close();}
const counts=findings.reduce((c,f)=>(c[f.severity]=(c[f.severity]??0)+1,c),{});
const report={label:'INTERIM ONLY — Original WebWave vs local Astro; actual WWS draft absent',generatedAt:new Date().toISOString(),routes,widths,counts,localBuildPass:true,visualPass:!counts.fail,githubVerified:false,wwsDraftImported:false,actualWwsVisualReview:'pending',accepted:false,matrix,findings};
await fs.writeFile(path.join(out,'qa-report.json'),JSON.stringify(report,null,2));
const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
await fs.writeFile(path.join(out,'index.html'),`<!doctype html><meta charset="utf-8"><title>Integrated BC interim local comparison</title><style>body{font-family:Arial;margin:24px}img{max-width:100%;height:auto}article{margin:40px 0}strong{color:#a20}</style><h1>Integrated BC: interim local comparisons</h1><p><strong>Not completion. Original WebWave is LEFT; local Astro is RIGHT. No actual WWS draft has been captured.</strong></p><p>All images retain original pixel width and full page height; white space exposes height differences. Build passed; visual failures remain.</p>${matrix.map(m=>{const slug=m.route==='/'?'home':m.route.slice(1);return `<article><h2>${esc(m.route)} — ${m.width}px</h2><p>Source ${m.source}; local ${m.local}; Δheight ${m.heightDelta}px (${m.heightPercent}%). Common-area pixel difference ${(100*m.commonAreaDiff).toFixed(1)}%.</p><a href="${slug}-${m.width}.interim-pair.png"><img loading="lazy" src="${slug}-${m.width}.interim-pair.png"></a></article>`;}).join('')}`);
await fs.writeFile(path.join(out,'qa-report.md'),`# INTERIM original vs local QA\n\nActual WWS draft review remains pending. Not accepted.\n\n${JSON.stringify(counts)}\n\n|Route|Width|Source|Local|Height delta|Pixel difference (common area)|\n|---|---:|---|---|---:|---:|\n${matrix.map(m=>`|${m.route}|${m.width}|${m.source}|${m.local}|${m.heightDelta} (${m.heightPercent}%)|${(100*m.commonAreaDiff).toFixed(1)}%|`).join('\n')}\n\n## Findings\n${findings.map(f=>`- ${f.severity}: ${f.page??''} ${f.width??''} ${f.check}: ${f.detail}`).join('\n')}\n`);
console.log(JSON.stringify({out,counts,pairs:matrix.length,accepted:false}));
