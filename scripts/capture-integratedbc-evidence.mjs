import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright';
const root=path.resolve(process.argv.find(a=>a.startsWith('--root='))?.slice(7)??'/home/johnny/Documents/web/wws-migration-runner/runner/state/integratedbc/recreation/source');
const origin='https://www.integratedbc.com.au';
const routes=['/','/services','/about-us','/contact'];
const b=await chromium.launch(); const context=await b.newContext();
const media=new Map(); const pages={};
for(const route of routes){
 const slug=route==='/'?'home':route.slice(1); const p=await context.newPage();
 p.on('response',async r=>{const type=r.headers()['content-type']??''; if(!/image|font|woff/.test(type))return; try{const bytes=await r.body();media.set(r.url(),{bytes,type,page:route});}catch{}});
 await p.setViewportSize({width:1440,height:900});await p.goto(origin+route,{waitUntil:'domcontentloaded'});
 await p.waitForLoadState('networkidle',{timeout:10000}).catch(()=>{});
 await p.evaluate(async()=>{for(let y=0;y<document.documentElement.scrollHeight;y+=600){scrollTo(0,y);await new Promise(r=>setTimeout(r,90));}scrollTo(0,0);await document.fonts.ready;});
 await p.waitForTimeout(600);
 pages[route]=await p.evaluate(()=>({
  blocks:[...document.querySelectorAll('.w-object[data-element-type]')].map(e=>{const r=e.getBoundingClientRect();const t=e.querySelector('h1,h2,h3,p,span')??e;const s=getComputedStyle(t);return{id:e.id,type:e.getAttribute('data-element-type'),group:e.getAttribute('groupid'),x:Math.round(r.x),y:Math.round(r.y+scrollY),w:Math.round(r.width),h:Math.round(r.height),text:e.innerText,paragraphs:[...e.querySelectorAll('p,li,h1,h2,h3')].map(t=>t.innerText),font:s.fontFamily,size:s.fontSize,weight:s.fontWeight,color:s.color,background:getComputedStyle(e.querySelector('.content')??e).backgroundColor,images:[...e.querySelectorAll('img')].map(i=>({src:i.currentSrc||i.src,alt:i.alt,bg:getComputedStyle(i).backgroundImage})),visible:r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'};}).filter(e=>e.visible),
  forms:[...document.forms].map(f=>({fields:[...f.querySelectorAll('input,textarea,select')].map(i=>({type:i.type,placeholder:i.placeholder,label:i.labels?.[0]?.textContent||i.closest('td')?.getAttribute('label')||i.name,required:i.required||i.closest('td')?.getAttribute('data-required')==='true'}))})),
  styles:[...document.styleSheets].flatMap(s=>{try{return [...s.cssRules].filter(r=>r.cssText.startsWith('@font-face')).map(r=>r.cssText);}catch{return[];}})
 }));
 for(const width of [390,640,768,1024,1440]){await p.setViewportSize({width,height:900});await p.goto(origin+route,{waitUntil:'domcontentloaded'});await p.waitForLoadState('networkidle',{timeout:8000}).catch(()=>{});await p.evaluate(async()=>{for(let y=0;y<document.documentElement.scrollHeight;y+=600){scrollTo(0,y);await new Promise(r=>setTimeout(r,60));}scrollTo(0,0);await document.fonts.ready;});await p.waitForTimeout(400);await p.screenshot({path:path.join(root,'pages',slug,`source-${width}.png`),fullPage:true});}
 await p.close();console.log('evidence',route);
}
await fs.mkdir(path.join(root,'verified-public-media'),{recursive:true});
const manifest=[];
for(const [url,m] of media){if(!/^https:\/\//.test(url))continue;const hash=crypto.createHash('sha256').update(m.bytes).digest('hex');const ext=/woff2/.test(m.type)?'.woff2':/woff/.test(m.type)?'.woff':/svg/.test(m.type)?'.svg':/webp/.test(m.type)?'.webp':/png/.test(m.type)?'.png':/jpeg/.test(m.type)?'.jpg':/gif/.test(m.type)?'.gif':path.extname(new URL(url).pathname)||'.bin';const file=hash.slice(0,12)+ext;await fs.writeFile(path.join(root,'verified-public-media',file),m.bytes);manifest.push({url,page:m.page,file,type:m.type,sha256:hash,bytes:m.bytes.length,verification:'Received without authentication while rendering the original public site; local reuse only until upload approval'});}
await fs.writeFile(path.join(root,'public-media.json'),JSON.stringify(manifest,null,2));
await fs.writeFile(path.join(root,'detailed-evidence.json'),JSON.stringify(pages,null,2));
await b.close();console.log('public media',manifest.length);
