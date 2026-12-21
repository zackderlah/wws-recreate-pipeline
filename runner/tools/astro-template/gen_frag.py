R='(r.br ? <br /> : (r.href ? <a href={r.href} target={r.target} style={r.style}>{r.text}</a> : <span style={r.style}>{r.text}</span>))'
def runs(v): return '{'+v+'.runs.map((r) => '+R+')}'
blocks=[('img','<p><img src={b.src} alt="" /></p>'),('ul','<ul>{b.items.map((i) => (<li>'+runs('i')+'</li>))}</ul>'),('ol','<ol>{b.items.map((i) => (<li>'+runs('i')+'</li>))}</ol>')]+[('h%d'%n,'<h%d>'%n+runs('b')+'</h%d>'%n) for n in range(1,5)]
def chain(cases, var, default):
    s=default
    for tag,jsx in reversed(cases): s='(%s === "%s" ? (%s) : %s)'%(var,tag,jsx,s)
    return s
blockexpr=chain(blocks,'b.tag','(<p>'+runs('b')+'</p>)')
text='(<div class={o.cls}>{o.blocks.map((b) => '+blockexpr+')}</div>)'
menu='(<nav class={o.cls} aria-label="Main"><button class="menu-icon" type="button" aria-label="Menu"><img src={o.icon} alt="" /></button><div class="menu-links">{o.items.map((i) => (<a href={i.href} aria-current={i.href === __PATH__ ? "page" : undefined}>{i.label}</a>))}</div></nav>)'
field='f.tag === "textarea" && <textarea class={f.fcls} id={f.name} name={f.name}></textarea>}{f.tag === "select" && <select class={f.fcls} id={f.name} name={f.name}>{f.options.map((x) => (<option>{x}</option>))}</select>}{f.tag === "input" && <input class={f.fcls} id={f.name} type={f.type} name={f.name} />'
form='(<form class={o.cls} action="#" method="post">{o.fields.map((f) => (<div class="form-row"><label class={f.lcls} for={f.name}>{f.label}</label>{'+field+'}</div>))}<button class="fs" type="button">{o.submit}</button></form>)'
img='(o.href ? (<div class="ow"><a class={o.cls} href={o.href} target={o.target}><img src={o.src} alt={o.alt} /></a></div>) : (<div class={o.cls}><img src={o.src} alt={o.alt} /></div>))'
objs=[('text',text),('button','(<div class="ow"><a class={o.cls} href={o.href} target={o.target}>{o.label}</a></div>)'),('box','(<div class={o.cls}>{o.src && <img src={o.src} alt="" />}</div>)'),('menu',menu),('form',form)]
frag='{__LIST__.map((o) => '+chain(objs,'o.type',img)+')}\n'
open('objects.frag','w').write(frag)
# every header object sits in its own block wrapper: WWS's mobile snapshot throws when the page's first node is only hidden text
hdr='{__LIST__.map((o) => (<div class="ow">{'+chain(objs,'o.type',img)+'}</div>))}\n'
open('src/components/Header.astro','w').write('---\nconst { site, path } = Astro.props;\n---\n<header class="site-header">\n  <section class="band band-header">\n'+hdr.replace('__LIST__','site.header').replace('__PATH__','path')+'  </section>\n</header>\n')
open('src/components/Footer.astro','w').write('---\nconst { site, page, path } = Astro.props;\n---\n<footer class={page.footerClass}>\n  <section class="band band-footer">\n'+frag.replace('__LIST__','site.footer').replace('__PATH__','path')+'  </section>\n</footer>\n')
page='---\nimport cms from "../cms/content.json";\nimport Layout from "../layouts/Layout.astro";\n\nconst page = cms.pageContent["__ROUTE__"];\n---\n<Layout site={cms.site} page={page} path="__ROUTE__">\n  {page.sections.map((s) => (\n    <section class={s.cls}>\n'+frag.replace('__LIST__','s.objects').replace('__PATH__','"__ROUTE__"')+'    </section>\n  ))}\n</Layout>\n'
open('page.astro.tpl','w').write(page)
