# Recreation verification: PASS

Checked 2026-10-12T07:07:04.693Z - 7 pages x desktop/tablet/mobile, converted and rendered with the actual WWS renderer.

## Checks
- PASS **page-heights**: all 21 page/device renders match the real height
- PASS **mean-pixel-diff**: mean 1.4% (limit 5%)
- PASS **worst-page-diff**: no render over 12%
- PASS **links-preserved**: 29 page links preserved as click actions
- PASS **images-load**: all visible images load
- PASS **no-horizontal-overflow**: no page overflows horizontally
- PASS **navigation**: all 5 nav items work (links, dropdown, hamburger)

## Approximations (WWS canvas cannot express these)
- position:fixed element (1): a#box
- per-run font family (1): "Roboto 400 normal"
- ancestor overflow clip on image (WWS has no clip box) (5): main>section>picture>img#image, main>section>section>div:5>article:1>div:2>picture>img#image, main>section>section>div:5>article:2>div:2>picture>img#image
- form styling (WWS form object ignores source CSS) (1): main>section>section:1>form>input:1#control,main>section>section:1>form>input:2#control,main>section>section:1>form>input:3#control,main>section>section:1>form>select#control,main>section>section:1>form>textarea#control
- per-run font size (1): 18px

## Not verified
- fonts: the preview applies the site's self-hosted fonts, so they must also be registered in WWS (licensed Typekit fonts are not self-hosted)
- form submission
- video playback (embedded in the live site only)
- registered custom fonts (must be added in WWS)
- hover/animation states
- deployed WWS importer (this uses the local renderer)
