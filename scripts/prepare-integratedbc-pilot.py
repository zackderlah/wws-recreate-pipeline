"""Site adapter: source evidence -> editable content + clean Astro components.
No network, model calls, credentials, GitHub or WWS writes. Output is a sibling or /tmp site.
"""
import json, re, shutil, hashlib, sys
from pathlib import Path
from urllib.parse import unquote
from bs4 import BeautifulSoup

root = Path(sys.argv[2] if len(sys.argv) > 2 else '/home/johnny/Documents/web/wws-migration-runner/runner/state/integratedbc/recreation/source')
site = Path(sys.argv[1] if len(sys.argv) > 1 else '/home/johnny/Documents/web/integratedbc-recreation-wws')
evidence = json.loads((root/'detailed-evidence.json').read_text())
media = json.loads((root/'public-media.json').read_text())
by_url = {m['url']:m for m in media}
assets = site/'public/assets'
assets.mkdir(parents=True,exist_ok=True)
provenance=[]
def write(file, text):
 p=site/file;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(text)
def paragraphs(route, element):
 slug='home' if route=='/' else route[1:]
 soup=BeautifulSoup((root/'pages'/slug/'dom.html').read_text(),'html.parser')
 return [e.get_text(' ',strip=True) for e in soup.select('#'+element+' p, #'+element+' li, #'+element+' h1, #'+element+' h2, #'+element+' h3') if e.get_text(' ',strip=True)]
def asset(route, element):
 block=next(e for e in evidence[route]['blocks'] if e['id']==element)
 img=block['images'][0]
 if img['bg'].startswith('url("data:image/svg+xml,'):
  url=img['bg'][5:-2]; data=unquote(url.split(',',1)[1]).encode(); filename=hashlib.sha256(data).hexdigest()[:12]+'.svg'
  (assets/filename).write_bytes(data)
  provenance.append({'file':'/assets/'+filename,'sourcePage':route,'sourceElement':element,'origin':'Inline SVG rendered publicly on the original','sha256':hashlib.sha256(data).hexdigest()})
 else:
  m=by_url.get(img['src'])
  if m is None: raise ValueError('Unverified public image '+img['src'])
  filename=m['file'];shutil.copy2(root/'verified-public-media'/filename,assets/filename)
  provenance.append({**m,'file':'/assets/'+filename})
 return {'src':'/assets/'+filename,'alt':img['alt']}

home={'title':paragraphs('/','element_134')[0],'tagline':paragraphs('/','element_135')[0], 'hero':asset('/','element_137'), 'contactLabel':'Contact','contactHref':'/contact',
 'introTitle':paragraphs('/','element_139')[0],'introParagraphs':paragraphs('/','element_140'),'plans':asset('/','element_148'),'mark':asset('/','element_147'),
 'benefits':[{'text':paragraphs('/',text)[0],'icon':asset('/',icon)} for text,icon in [('element_144','element_143'),('element_145','element_142'),('element_146','element_141')]],
 'partnersTitle':paragraphs('/','element_235')[0],'partnersParagraphs':paragraphs('/','element_235')[1:],'partnersImage':asset('/','element_236')}
cards=[]
for text,img,icon in [('element_234','element_233','element_232'),('element_228','element_227','element_226'),('element_231','element_230','element_229')]:
 ps=paragraphs('/services',text);cards.append({'title':ps[0],'intro':ps[1],'items':ps[2:],'image':asset('/services',img),'icon':asset('/services',icon)})
about={'title':'About us','profileTitle':paragraphs('/about-us','element_190')[0],'profileParagraphs':paragraphs('/about-us','element_191'),'profileImage':asset('/about-us','element_214'),'profileIcon':asset('/about-us','element_189'),
 'promiseTitle':paragraphs('/about-us','element_217')[0],'promiseImage':asset('/about-us','element_215'),'promiseIcon':asset('/about-us','element_216'),
 'promises':[{'title':paragraphs('/about-us','element_218')[i],'paragraph':paragraphs('/about-us','element_218')[i+1]} for i in [0,2]],
 'aheadTitle':paragraphs('/about-us','element_238')[0],'aheadParagraph':paragraphs('/about-us','element_238')[1],'aheadIcon':asset('/about-us','element_237'),
 'grantTitle':paragraphs('/about-us','element_221')[0],'grantIcon':asset('/about-us','element_220'),'grantParagraphs':paragraphs('/about-us','element_222')[:3],
 'qualificationsTitle':paragraphs('/about-us','element_222')[3],'qualifications':paragraphs('/about-us','element_222')[4:]}
contact={'title':'Contact Us','fields':[{'label':f['label'],'type':'email' if f['label']=='Email' else 'tel' if f['label']=='Contact Phone' else f['type'],'placeholder':f['placeholder'],'required':f['required']} for f in evidence['/contact']['forms'][0]['fields']],
 'sendLabel':'Send','details':[{'text':paragraphs('/contact',t)[0],'href':h,'icon':asset('/contact',i)} for t,i,h in [('element_184','element_186','tel:07 3177 8640'),('element_180','element_181','mailto:admin@integratedbc.com.au'),('element_182','element_183','https://maps.google.com/?q=37+Godsall+Street+Toowoomba')]],
 'map':{'src':'/assets/contact-map-poster.png','alt':'Map showing 37 Godsall Street, Toowoomba','href':'https://maps.google.com/?q=37+Godsall+Street+Toowoomba'}}
# Preserve the visible original map as a poster with its Google attribution; no iframe/API requests.
from PIL import Image
mapblock=next(e for e in evidence['/contact']['blocks'] if e['type']=='googleMaps')
im=Image.open(root/'pages/contact/source-1440.png');x,y,w,h=[mapblock[k] for k in ['x','y','w','h']];im.crop((x,y,x+w,y+h)).save(assets/'contact-map-poster.png')
provenance.append({'file':'/assets/contact-map-poster.png','sourcePage':'https://www.integratedbc.com.au/contact','origin':'Visible publicly rendered map captured as poster, attribution retained','sha256':hashlib.sha256((assets/'contact-map-poster.png').read_bytes()).hexdigest()})
shared={'logo':asset('/','element_130'),'footerLogo':asset('/','element_128'),'phone':'07 3177 8640','phoneHref':'tel:07 3177 8640','email':'admin@integratedbc.com.au','emailHref':'mailto:admin@integratedbc.com.au','mailing':['PO Box 1117 Toowoomba','QLD 4350'],
 'nav':[{'label':'Home','href':'/'},{'label':'Services','href':'/services'},{'label':'About','href':'/about-us?anchorElement=wSection_12&scrollMargin=100'},{'label':'Contact','href':'/contact'}],
 'aboutNav':[{'label':label,'href':'/about-us?anchorElement='+anchor+'&scrollMargin=100'} for label,anchor in [('Company Profile','wSection_9'),('Our Promise','wSection_8'),('About Grant Forde','wSection_7')]],'menuLabel':'Menu','credits':{'prefix':'Designed by','agency':'Working Websites','agencyHref':'https://www.workingwebsites.net.au/','platformPrefix':'Powered By','platform':'WebWave','platformHref':'https://webwave.me/'}}
pages={'/':home,'/services':{'title':'Services','cards':cards},'/about-us':about,'/contact':contact}
for route,page in pages.items():
 slug='home' if route=='/' else route[1:];meta=json.loads((root/'pages'/slug/'structure.json').read_text())['metadata'];page['seo']=meta;page['shared']=shared
write('src/cms/content.json',json.dumps({'pageContent':pages},indent=2,ensure_ascii=False)+'\n')
font_css=[]
for family,weight,urlpart in [('Montserrat',400,'/montserrat/'),('Ubuntu',400,'4iCs6KVjbNBYlgoKfw72'),('Ubuntu',500,'4iCv6KVjbNBYlgoCxCv'),('Ubuntu',700,'4iCv6KVjbNBYlgoCjC3')]:
 m=next(m for m in media if urlpart in m['url'] and 'font' in m['type']);shutil.copy2(root/'verified-public-media'/m['file'],assets/m['file']);provenance.append({**m,'file':'/assets/'+m['file']});font_css.append(f"@font-face{{font-family:'{family}';font-style:normal;font-weight:{weight};font-display:swap;src:url('/assets/{m['file']}') format('woff2')}}")
write('src/styles/fonts.css','\n'.join(font_css)+'\n')
write('PUBLIC_ASSET_PROVENANCE.json',json.dumps(list({p['file']:p for p in provenance}.values()),indent=2)+'\n')
write('src/components/Layout.astro','''---
import '../styles/site.css';
const { page } = Astro.props;
---
<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>{page.seo.title}</title><meta name="description" content={page.seo.description || ''}/><link rel="canonical" href={page.seo.canonical}/></head><body>
<header><section class="site-header"><div class="container header-row"><a href="/" aria-label="Home"><img class="logo" src={page.shared.logo.src} alt={page.shared.logo.alt} width="87" height="90"/></a><nav aria-label="Main navigation">{page.shared.nav.map((item) => item.label === 'About' ? <details class="about-menu"><summary>{item.label}</summary><div class="about-links"><a href={item.href}>{item.label}</a>{page.shared.aboutNav.map((sub) => <a href={sub.href}>{sub.label}</a>)}</div></details> : <a href={item.href}>{item.label}</a>)}</nav><a class="phone-button" href={page.shared.phoneHref}>{page.shared.phone}</a></div></section></header>
<main><slot/></main>
<footer><section class="site-footer"><div class="container"><img class="footer-logo" src={page.shared.footerLogo.src} alt={page.shared.footerLogo.alt} width="78" height="80"/><div class="footer-contact"><a href={page.shared.emailHref}>{page.shared.email}</a><a href={page.shared.phoneHref}>{page.shared.phone}</a>{page.shared.mailing.map((line) => <p>{line}</p>)}</div><p class="credits">{page.shared.credits.prefix} <a href={page.shared.credits.agencyHref}>{page.shared.credits.agency}</a> {page.shared.credits.platformPrefix} <a href={page.shared.credits.platformHref}>{page.shared.credits.platform}</a></p></div></section></footer>
<script>
// Compatible legacy WebWave query anchors; no network or form submission.
const id = new URLSearchParams(location.search).get('anchorElement');
if (id && /^wSection_\\d+$/.test(id)) document.getElementById(id)?.scrollIntoView();
</script>
</body></html>
''')
write('src/pages/index.astro','''---
import cms from '../cms/content.json';
import Layout from '../components/Layout.astro';
const page = cms.pageContent['/'];
---
<Layout page={page}>
<section class="home-hero"><div class="container hero-row"><div class="hero-copy"><h1>{page.title}</h1><p>{page.tagline}</p><a class="contact-button" href={page.contactHref}>{page.contactLabel}</a></div><img class="hero-image" src={page.hero.src} alt={page.hero.alt} height="479"/></div></section>
<section class="home-intro"><div class="container split"><img class="plans-image" src={page.plans.src} alt={page.plans.alt} height="530"/><div><h2>{page.introTitle}</h2>{page.introParagraphs.map((text) => <p>{text}</p>)}<ul class="benefits">{page.benefits.map((item) => <li><img src={item.icon.src} alt={item.icon.alt} width="48" height="48"/><strong>{item.text}</strong></li>)}</ul><img class="brand-mark" src={page.mark.src} alt={page.mark.alt} width="116" height="114"/></div></div></section>
<section class="partners"><div class="container partner-row"><div class="partner-copy"><h2>{page.partnersTitle}</h2>{page.partnersParagraphs.map((text) => <p>{text}</p>)}</div><img src={page.partnersImage.src} alt={page.partnersImage.alt} height="522"/></div></section>
</Layout>
''')
write('src/pages/services.astro','''---
import cms from '../cms/content.json';
import Layout from '../components/Layout.astro';
const page = cms.pageContent['/services'];
---
<Layout page={page}><section class="page-title"><h1>{page.title}</h1></section><section class="services-section"><div class="container service-cards">{page.cards.map((card) => <article class="service-card"><img class="service-photo" src={card.image.src} alt={card.image.alt} height="250"/><div class="service-copy"><img class="service-icon" src={card.icon.src} alt={card.icon.alt} width="92" height="74"/><h2>{card.title}</h2><p>{card.intro}</p><ul>{card.items.map((text) => <li>{text}</li>)}</ul></div></article>)}</div></section></Layout>
''')
write('src/pages/about-us.astro','''---
import cms from '../cms/content.json';
import Layout from '../components/Layout.astro';
const page = cms.pageContent['/about-us'];
---
<Layout page={page}><section class="page-title" id="wSection_12"><h1>{page.title}</h1></section>
<section class="about-section" id="wSection_9"><div class="container split"><img class="profile-image" src={page.profileImage.src} alt={page.profileImage.alt} height="450"/><div><h2 class="icon-title"><img src={page.profileIcon.src} alt={page.profileIcon.alt} width="50" height="50"/>{page.profileTitle}</h2>{page.profileParagraphs.map((text) => <p>{text}</p>)}</div></div></section>
<section class="about-section" id="wSection_8"><div class="container split"><img class="promise-image" src={page.promiseImage.src} alt={page.promiseImage.alt} height="531"/><div><h2 class="icon-title"><img src={page.promiseIcon.src} alt={page.promiseIcon.alt} width="50" height="50"/>{page.promiseTitle}</h2>{page.promises.map((item) => <div><h3>{item.title}</h3><p>{item.paragraph}</p></div>)}</div></div></section>
<section class="ahead-section"><div class="container split"><img class="footsteps" src={page.aheadIcon.src} alt={page.aheadIcon.alt} width="205" height="205"/><div><h2>{page.aheadTitle}</h2><p>{page.aheadParagraph}</p></div></div></section>
<section class="about-section grant-section" id="wSection_7"><div class="container"><h2 class="icon-title"><img src={page.grantIcon.src} alt={page.grantIcon.alt} width="50" height="50"/>{page.grantTitle}</h2>{page.grantParagraphs.map((text) => <p>{text}</p>)}<h3>{page.qualificationsTitle}</h3><ul>{page.qualifications.map((text) => <li>{text}</li>)}</ul></div></section></Layout>
''')
write('src/pages/contact.astro','''---
import cms from '../cms/content.json';
import Layout from '../components/Layout.astro';
const page = cms.pageContent['/contact'];
---
<Layout page={page}><section class="page-title"><h1>{page.title}</h1></section><section class="contact-section"><div class="container contact-columns"><form action="#" class="enquiry-form" onsubmit="return false">{page.fields.map((field,index) => <label class:list={['field',(index === 0 || index === 1) && 'half-field']}>{field.label}{field.type === 'textarea' ? <textarea required placeholder={field.placeholder}></textarea> : <input type={field.type} required placeholder={field.placeholder}/>}</label>)}<button type="button">{page.sendLabel}</button></form><div class="contact-right"><div class="contact-details">{page.details.map((item) => <div class="detail"><img src={item.icon.src} alt={item.icon.alt} width="41" height="44"/><a href={item.href}>{item.text}</a></div>)}</div><a class="map-poster" href={page.map.href}><img src={page.map.src} alt={page.map.alt} height="354"/></a></div></div></section></Layout>
''')
print('Prepared 4 clean Astro routes; public assets',len(set(p['file'] for p in provenance)))
