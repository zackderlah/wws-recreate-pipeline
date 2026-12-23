// What a page is made of, beyond text and pictures. Shared by site-dump.mjs (turns widgets into real WWS elements) and
// site-audit.mjs (counts them). findWidgets and detectFeatures run inside the page, so they must not use anything outside themselves.

// Containers whose parts can be read out: Map(element -> { kind, items })
export function findWidgets() {
  const out = new Map();
  const common = els => { let p = els[0].parentElement; while (p && !els.every(e => p.contains(e))) p = p.parentElement; return p; };
  const inside = el => { for (let e = el.parentElement; e; e = e.parentElement) if (out.has(e)) return true; return false; };
  const text = e => (e?.textContent || '').replace(/\s+/g, ' ').trim();
  const add = (el, kind, items) => { if (el && el !== document.body && items.length >= 2 && !out.has(el) && !inside(el)) out.set(el, { kind, items }); };

  // sliders: the real slides, without the clones made for looping
  const TRACKS = [
    ['.swiper, .swiper-container', '.swiper-slide:not(.swiper-slide-duplicate)'], ['.slick-slider', '.slick-slide:not(.slick-cloned)'],
    ['.splide', '.splide__slide:not(.splide__slide--clone)'], ['.owl-carousel', '.owl-item:not(.cloned)'], ['.flexslider', '.slides > li:not(.clone)'],
    ['.carousel', '.carousel-item'], ['.glide', '.glide__slide:not(.glide__slide--clone)'], ['.et_pb_slider', '.et_pb_slide'],
    ['.user-items-list-carousel', '.user-items-list-carousel__slide'], ['.sqs-gallery-design-slideshow, .sqs-gallery-block-slideshow', '.slide, .sqs-gallery-design-slideshow-slide'],
    ['.gallery-fullscreen-slideshow, .gallery-reel, .gallery-slideshow', '.gallery-fullscreen-slideshow-item, .gallery-reel-item, .gallery-slideshow-item'],
    ['.wixui-slideshow, [data-testid=slidesWrapper]', '[data-testid=slide], .wixui-slideshow__slide'], ['.keen-slider', '.keen-slider__slide'],
    ['[aria-roledescription=carousel]', '[aria-roledescription=slide]'],
  ];
  for (const [box, slide] of TRACKS) for (const el of document.querySelectorAll(box)) add(el, 'slider', [...el.querySelectorAll(slide)].filter(s => s.querySelector('img, video') || text(s) || getComputedStyle(s).backgroundImage !== 'none').map(body => ({ body })));

  // tabs
  for (const list of document.querySelectorAll('[role=tablist]')) { const items = [...list.querySelectorAll('[role=tab]')].map(head => ({ head, body: document.getElementById(head.getAttribute('aria-controls') || '-') })).filter(i => i.body && text(i.head));
    if (items.length >= 2) add(common([list, ...items.map(i => i.body)]), 'tabs', items); }

  // accordions: known markup first, then any button that opens the block it controls
  const PAIRS = [
    ['details', ':scope > summary', null], ['.accordion__item', '.accordion__title', '.accordion__content'],
    ['.elementor-accordion-item, .elementor-toggle-item', '.elementor-tab-title', '.elementor-tab-content'], ['.et_pb_toggle', '.et_pb_toggle_title', '.et_pb_toggle_content'],
    ['.accordion-item', '.accordion-item__title-wrapper, .accordion-header, .accordion-button', '.accordion-item__dropdown, .accordion-collapse, .accordion-body'],
    ['.wp-block-accordion-item', '.wp-block-accordion-heading', '.wp-block-accordion-panel'], ['.vc_tta-panel', '.vc_tta-panel-heading', '.vc_tta-panel-body'],
    ['.fl-accordion-item', '.fl-accordion-button', '.fl-accordion-content'], ['.wixui-accordion__item', '[aria-expanded]', '[role=region]'],
  ];
  for (const [item, headSel, bodySel] of PAIRS) { const groups = new Map();
    for (const it of document.querySelectorAll(item)) { if (it.closest('nav, header')) continue; const head = it.querySelector(headSel); const body = bodySel ? it.querySelector(bodySel) : it; if (!head || !body || !text(head)) continue;
      const p = it.parentElement; if (!groups.has(p)) groups.set(p, []); groups.get(p).push({ head, body, item: it }); }
    for (const [p, items] of groups) add(p, 'accordion', items); }
  { const items = [...document.querySelectorAll('[aria-expanded][aria-controls]')].filter(h => !h.closest('nav, header, footer, [role=navigation], [role=tablist]') && text(h)).map(head => ({ head, body: document.getElementById(head.getAttribute('aria-controls')) })).filter(i => i.body && !i.body.contains(i.head) && !i.body.matches('nav, [role=menu], [role=dialog], [role=listbox]'));
    const left = new Set(items); for (const i of items) { if (!left.has(i)) continue; let p = i.head.parentElement, hop = 0; while (p && hop++ < 6 && items.filter(x => p.contains(x.head)).length < 2) p = p.parentElement; if (!p || p === document.body) continue; const g = items.filter(x => p.contains(x.head) && p.contains(x.body)); if (g.length < 2) continue; g.forEach(x => left.delete(x)); add(p, 'accordion', g); } }
  return out;
}

// Everything the audit counts on one page: { feature: count }, plus a few facts. Selectors cover Wix, WordPress (block editor,
// Elementor, Divi, WPBakery, common plugins), Weebly, Squarespace and Duda, with plain-HTML signals first.
export function detectFeatures() {
  const seen = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 4 && r.height > 4 && s.display !== 'none' && s.visibility !== 'hidden'; };
  const top = els => els.filter(e => !els.some(o => o !== e && o.contains(e)));
  const n = (sel, vis = true) => { try { return top([...document.querySelectorAll(sel)].filter(e => !vis || seen(e))).length; } catch { return 0; } };
  const W = [...window.__widgets.values()]; const f = {}; const set = (k, v) => { if (v) f[k] = v; };
  const src = [...document.querySelectorAll('script[src], iframe[src], link[href]')].map(e => e.src || e.href).join(' ');
  const frames = [...document.querySelectorAll('iframe')].filter(seen).map(e => e.src || e.dataset.src || '');
  const count = re => frames.filter(u => re.test(u)).length;

  set('accordion', W.filter(w => w.kind === 'accordion').length); set('tabs', W.filter(w => w.kind === 'tabs').length); set('slider', W.filter(w => w.kind === 'slider').length);
  const forms = [...document.querySelectorAll('form')].filter(x => seen(x) && x.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=search]), textarea, select').length && !/search/i.test(x.className + x.id + (x.getAttribute('role') || '') + (x.action || '')));
  const inline = forms.filter(x => { const i = [...x.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=checkbox])')].filter(seen), b = [...x.querySelectorAll('button, input[type=submit]')].filter(seen); return i.length === 1 && b.some(e => Math.abs(e.getBoundingClientRect().top - i[0].getBoundingClientRect().top) < 14); });
  set('form', forms.length - inline.length); set('inline-form', inline.length);
  set('form-advanced-fields', forms.filter(x => x.querySelector('input[type=file], input[type=date], input[type=time], input[type=range], [class*=signature], [class*=datepicker]')).length);
  set('video-embed', count(/youtube|youtu\.be|vimeo|wistia/i)); set('video-file', [...document.querySelectorAll('video')].filter(v => seen(v) && !(v.autoplay && v.muted)).length);
  set('video-background', [...document.querySelectorAll('video')].filter(v => seen(v) && v.autoplay && v.muted).length);
  set('map', count(/google\.[a-z.]+\/maps|maps\.google|openstreetmap|mapbox/i)); set('map-script', n('.gm-style, .leaflet-container, .mapboxgl-map, .sqs-block-map, .wsite-map, .dmGeoLocation') && !count(/google\.[a-z.]+\/maps|maps\.google/i) ? 1 : 0);
  const BOOK = /calendly|acuityscheduling|squareup\.com\/appointments|setmore|simplybook|bookeo|opentable|quandoo|resdiary|sevenrooms|nowbookit|fresha|timely|cliniko|hotdoc|healthengine|mindbody|rezdy|fareharbor/i;
  const REV = /elfsight|trustindex|birdeye|podium|sociablekit|trustpilot|reviewsonmywebsite|widg\.io|embedsocial|commoninja/i;
  const CHAT = /tawk\.to|intercom|crisp\.chat|livechat|tidio|drift\.com|zendesk|hs-scripts|messenger|smartsupp|podium/i;
  set('booking-widget', count(BOOK)); set('booking-script', !count(BOOK) && BOOK.test(src) ? 1 : 0); set('reviews-widget', count(REV)); set('reviews-script', !count(REV) && REV.test(src) ? 1 : 0); set('chat-widget', CHAT.test(src) ? 1 : 0);
  set('social-feed', count(/instagram\.com|facebook\.com\/(plugins|v)/i) + n('.sbi, #sb_instagram, .instagram-gallery, .sqs-block-instagram, [class*=instafeed]'));
  set('form-embed', count(/jotform|typeform|google\.com\/forms|forms\.gle|hsforms|wufoo|cognitoforms|tradehq|tradify|servicem8|gohighlevel|leadconnector|formstack|paperform/i));
  set('other-embed', frames.filter(u => /^https?:/.test(u) && !/youtube|youtu\.be|vimeo|wistia|maps|googletagmanager|doubleclick|recaptcha|jotform|typeform|google\.com\/forms|hsforms|tradehq|tradify|instagram|facebook|consent|about:blank/i.test(u) && !BOOK.test(u) && !REV.test(u) && !CHAT.test(u)).length);
  set('gallery', n('.gallery:has(img + *, img), .wp-block-gallery, .elementor-image-gallery, .elementor-widget-gallery, .et_pb_gallery, .sqs-block-gallery, .gallery-grid, .gallery-masonry, .gallery-strips, .wixui-gallery, [data-hook=gallery-app-container], .pro-gallery, .wsite-galleryPhotos, .imageGallery, .dmPhotoGallery, .photoGallery, .ngg-galleryoverview, .envira-gallery-wrap'));
  set('lightbox', n('a[data-lightbox], a[data-fancybox], a[data-elementor-open-lightbox=yes], a.fancybox, a[rel^=lightbox], [data-lightbox=true], .w-lightbox') ? 1 : 0);
  set('store', /cdn\.shopify|woocommerce|ecwid|snipcart|bigcommerce/i.test(src + document.body.className) || n('.woocommerce, .products .product, .sqs-block-product, .wsite-com-product, [data-hook=product-list], .ProductList', false) ? 1 : 0);
  set('blog-feed', n('.blog-basic-grid, .blog-alternating-side-by-side, .blog-side-by-side, .blog-masonry, .wp-block-latest-posts, .wp-block-query, .elementor-posts, .et_pb_posts, .et_pb_blog_grid, .sqs-block-summary-v2, .blog-post, [data-hook=post-list], .dmBlog') ? 1 : 0);
  set('site-search', n('form[role=search], input[type=search], .search-form, .sqs-block-search, .elementor-search-form') ? 1 : 0);
  set('login-area', n('a[href*="/my-account"], a[href*="/account/login"], a[href*="wp-login"], [data-hook*=login], .user-accounts-link, .wsite-nav-login') ? 1 : 0);
  set('popup', n('.pum, .elementor-popup-modal, .sqs-popup-overlay, .popmake, [class*=popup-overlay], .et_pb_section_popup', false) ? 1 : 0);
  set('dropdown-menu', [...document.querySelectorAll('header li, nav li, [role=navigation] li')].some(li => li.querySelector(':scope ul a, :scope [class*=sub] a')) || n('.header-nav-folder-content, .wsite-menu-wrap', false) ? 1 : 0);
  set('mega-menu', n('.mega-menu, .mega-menu-wrap, .elementskit-megamenu, .mega-sub-menu, [class*=megamenu]', false) ? 1 : 0);
  set('counter', n('.elementor-counter, .et_pb_number_counter, .counter, [data-to-value], [data-count], .odometer')); set('progress-bar', n('.elementor-progress-wrapper, .et_pb_counters, main .progress-bar')); set('countdown', n('.elementor-countdown-wrapper, .et_pb_countdown_timer, [class*=countdown]'));
  set('testimonials', n('.elementor-testimonial, .elementor-widget-testimonial-carousel, .et_pb_testimonial, .sqs-block-quote, .testimonial, [class*=testimonial]') ? 1 : 0);
  set('pricing-table', n('.elementor-price-table, .et_pb_pricing, .pricing-table, [class*=price-table]')); set('data-table', [...document.querySelectorAll('table')].filter(t => seen(t) && t.rows.length > 2 && t.rows[0].cells.length > 1 && !t.matches('.wsite-multicol-table') && !t.querySelector('table, img, iframe')).length);
  set('before-after', n('.twentytwenty-container, [class*=before-after], [class*=beforeafter], .cocoen')); set('marquee', n('marquee, [class*=marquee], [class*=ticker]')); set('audio', n('audio, .sqs-block-audio, iframe[src*=spotify], iframe[src*=soundcloud]')); set('lottie', n('lottie-player, dotlottie-player, [class*=lottie]'));
  set('scroll-animation', n('[data-aos], .wow, .elementor-invisible, [data-settings*="_animation"], .et_animated, .et-waypoint, [data-animation-role], .sqs-animation, [data-motion-enter], .wsite-section-effect-reveal, [data-anim-type], .preFade', false) ? 1 : 0);
  set('parallax', n('[data-parallax], .parallax, .et_parallax_bg, .elementor-motion-effects-element, .wsite-section-effect-parallax, [data-controller*=Parallax], [class*=parallax]', false) || [...document.querySelectorAll('section, div')].some(e => getComputedStyle(e).backgroundAttachment === 'fixed' && getComputedStyle(e).backgroundImage !== 'none') ? 1 : 0);
  set('sticky-header', [...document.querySelectorAll('header, header *, .nav-wrap, [class*=header]')].slice(0, 200).some(e => ['sticky', 'fixed'].includes(getComputedStyle(e).position) && e.getBoundingClientRect().width > innerWidth * 0.8 && e.getBoundingClientRect().top < 60) ? 1 : 0);
  set('language-switcher', n('.wpml-ls, .gtranslate_wrapper, #google_translate_element, .trp-language-switcher, .weglot-container', false) ? 1 : 0);
  set('gradient-or-shape-divider', n('.elementor-shape, .et_pb_top_inside_divider, .et_pb_bottom_inside_divider, .section-divider-display, [class*=shape-divider]') ? 1 : 0);
  set('linked-image', [...document.querySelectorAll('a[href] img, a[href] svg')].filter(seen).length);
  set('icon', [...document.querySelectorAll('svg, i[class*=fa-], [class*=icon-]')].filter(seen).length);
  // fonts actually used for visible text, by characters
  const fonts = {}; const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let t = tw.nextNode(), i = 0; t && i < 6000; t = tw.nextNode(), i++) { const s = t.textContent.trim(); if (!s || !t.parentElement || !seen(t.parentElement)) continue; const k = getComputedStyle(t.parentElement).fontFamily.split(',')[0].replace(/["']/g, '').trim(); fonts[k] = (fonts[k] || 0) + s.length; }
  // drawn by something this file does not know: worth a look by hand
  const unknown = [...new Set([...document.querySelectorAll('canvas, object, embed, *')].filter(e => (/^(CANVAS|OBJECT|EMBED)$/.test(e.tagName) || (e.shadowRoot && e.tagName.includes('-'))) && seen(e) && e.getBoundingClientRect().width > 100 && e.getBoundingClientRect().height > 60).map(e => e.tagName.toLowerCase()))];
  return { features: f, fonts, unknown, text: document.body.innerText.length, height: document.documentElement.scrollHeight, frames: frames.filter(u => /^https?:/.test(u)).map(u => { try { return new URL(u).host; } catch { return ''; } }) };
}

// Where a site was built. Order matters: the more specific marks first.
export function platformOf(html, headers = {}) {
  const h = html.slice(0, 400000); const has = re => re.test(h);
  if (has(/static\.parastorage\.com|wixstatic\.com|content="Wix\.com/i) || headers['x-wix-request-id']) return 'wix';
  if (has(/squarespace\.com|squarespace-cdn|Static\.SQUARESPACE_CONTEXT/i)) return 'squarespace';
  if (has(/irp\.cdn-website\.com|cdn-website\.com|multiscreensite\.com|dudaone|dmAlias/i)) return 'duda';
  if (has(/editmysite\.com|weebly\.com|wsite-/i)) return 'weebly';
  if (has(/kxcdn\.com[^"']*\/(files|lib)\/|class="[^"]*w-object/i)) return 'webwave';
  if (has(/cdn\.shopify\.com/i)) return 'shopify';
  if (has(/wp-content|wp-includes|content="WordPress/i)) return 'wordpress';
  if (has(/webflow\.(com|io)|data-wf-(page|site)/i)) return 'webflow';
  if (has(/godaddy|wsimg\.com/i)) return 'godaddy';
  return 'other';
}
export function builderOf(html) { return /elementor/i.test(html) ? 'Elementor' : /et_pb_|Divi/.test(html) ? 'Divi' : /js_composer|vc_row/.test(html) ? 'WPBakery' : /fl-builder/.test(html) ? 'Beaver Builder' : /bricks-|brxe-/.test(html) ? 'Bricks' : /oxygen|ct-section/.test(html) ? 'Oxygen' : /wp-block-/.test(html) ? 'Block editor' : 'theme/other'; }

// What WWS can do with each feature today (checked against ww-studio, 2026-12-23) and what the runner does with it.
//   wws: yes | partly | no        runner: converts | flattens (a picture or plain text) | drops
//   weight: what losing it costs the business: 3 stops enquiries or sales, 2 visitors notice, 1 polish
export const SUPPORT = {
  'accordion': ['yes', 'converts', 2], 'tabs': ['yes', 'converts', 2], 'slider': ['yes', 'converts', 2], 'gallery': ['yes', 'flattens', 2], 'lightbox': ['yes', 'drops', 1],
  'form': ['partly', 'converts', 3, 'fixed look: stacked fields, own colours'], 'inline-form': ['partly', 'converts', 2, 'no one-line layout'], 'form-advanced-fields': ['no', 'drops', 3, 'no file, date or time fields'],
  'video-embed': ['yes', 'converts', 2], 'video-file': ['yes', 'flattens', 2], 'video-background': ['no', 'flattens', 2], 'map': ['yes', 'converts', 2], 'map-script': ['yes', 'drops', 2, 'drawn by the site\'s own script; retype the address'],
  'booking-widget': ['yes', 'converts', 3], 'booking-script': ['no', 'drops', 3, 'loaded by a script; use the service\'s iframe link in an Embed'], 'reviews-widget': ['yes', 'converts', 2], 'reviews-script': ['no', 'flattens', 2, 'loaded by a script; use the service\'s iframe link in an Embed'], 'chat-widget': ['no', 'drops', 2, 'needs custom code'],
  'social-feed': ['partly', 'converts', 1, 'iframe feeds only'], 'form-embed': ['yes', 'converts', 3], 'other-embed': ['yes', 'converts', 2],
  'store': ['no', 'drops', 3], 'blog-feed': ['yes', 'flattens', 2, 'posts become plain pages'], 'site-search': ['no', 'drops', 1], 'login-area': ['no', 'drops', 3],
  'popup': ['yes', 'drops', 1], 'dropdown-menu': ['yes', 'converts', 3], 'mega-menu': ['no', 'flattens', 2], 'counter': ['no', 'flattens', 1], 'progress-bar': ['no', 'flattens', 1], 'countdown': ['no', 'flattens', 1],
  'testimonials': ['yes', 'converts', 2], 'pricing-table': ['yes', 'converts', 2], 'data-table': ['no', 'flattens', 2], 'before-after': ['no', 'flattens', 1], 'marquee': ['no', 'flattens', 1], 'audio': ['no', 'drops', 1], 'lottie': ['no', 'drops', 1],
  'scroll-animation': ['yes', 'drops', 1], 'parallax': ['no', 'flattens', 1], 'sticky-header': ['no', 'flattens', 1], 'language-switcher': ['no', 'drops', 2], 'gradient-or-shape-divider': ['yes', 'flattens', 1],
  'linked-image': ['partly', 'converts', 3, 'published images cannot be links; the runner lays a link over them', 0.15], 'icon': ['yes', 'converts', 1], 'custom-font': ['no', 'flattens', 2, '16 fonts, no way to add one'],
};
// The WWS element a feature needs. wws-gaps.mjs looks for it in the ww-studio checkout's own element list, so this table cannot claim more than WWS has.
export const ELEMENT = { 'accordion': 'tabs', 'tabs': 'tabs', 'slider': 'slider', 'gallery': 'gallery', 'form': 'form', 'inline-form': 'form', 'video-embed': 'video', 'video-file': 'video', 'map': 'map', 'blog-feed': 'blog-feed', 'popup': 'popup',
  'booking-widget': 'embed', 'reviews-widget': 'embed', 'social-feed': 'embed', 'form-embed': 'embed', 'other-embed': 'embed' };
export const WWS_FONTS = ['System UI', 'Georgia', 'Inter', 'Roboto', 'Open Sans', 'Montserrat', 'Poppins', 'Lato', 'Playfair Display', 'Merriweather', 'Nunito', 'Raleway', 'Work Sans', 'Lora', 'Oswald', 'DM Sans'];
