# Recreation verification: FAIL

Checked 2026-10-13T06:34:06.849Z - 8 pages x desktop 1024 / tablet 768 / phone 390 (WWS design widths), converted and rendered with the actual WWS renderer. Links, menus and images are also checked at 1280.

## Checks
- PASS **page-heights**: all 24 page/device renders match the real height
- FAIL **mean-pixel-diff**: mean 14.4% (limit 5%) (see docs/import-playbook.md#pixel-diff)
- FAIL **worst-page-diff**: 12 renders over 12%: about-will-campbell-desktop 15.3%, about-will-campbell-mobile 16.2%, about-will-campbell-tablet 29.6%, airlec-solar-installations-desktop 22.2%, airlec-solar-installations-mobile 22.3% (see docs/import-playbook.md#pixel-diff)
- PASS **recreation-fits-device**: the recreation fits every WWS device width
- PASS **links-preserved**: 42 page links preserved as click actions
- PASS **images-load**: all visible images load
- PASS **no-horizontal-overflow**: no page overflows horizontally
- PASS **navigation**: all 6 nav items work (links, dropdown, hamburger)

## Approximations (WWS canvas cannot express these)
- per-run font size (1): 18px
- object straddles the header and content (moved into the content section) (1): header>section>img#image
- form styling (WWS form object ignores source CSS) (2): main>section>section:2>article:1>form>label:1>span:2>input:1#control,main>section>section:2>article:1>form>label:1>span:2>input:2#control,main>section>section:2>article:1>form>label:2>input#control,main>section>section:2>article:1>form>label:3>input#control,main>section>section:2>article:1>form>label:4>select#control,main>section>section:2>article:1>form>label:5>textarea#control, main>section>section:2>article:2>form>label:1>span:2>input:1#control,main>section>section:2>article:2>form>label:1>span:2>input:2#control,main>section>section:2>article:2>form>label:2>input#control,main>section>section:2>article:2>form>label:3>input#control,main>section>section:2>article:2>form>label:4>select#control,main>section>section:2>article:2>form>label:5>textarea#control

## Not verified
- fonts: the preview applies the site's self-hosted fonts, so they must also be registered in WWS (licensed Typekit fonts are not self-hosted)
- form submission
- video playback (embedded in the live site only)
- registered custom fonts (must be added in WWS)
- hover/animation states
- deployed WWS importer (this uses the local renderer)
