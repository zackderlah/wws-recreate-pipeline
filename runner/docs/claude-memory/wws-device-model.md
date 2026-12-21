---
name: wws-device-model
description: How WWS lays out and publishes responsive pages (640px tablet column stretched at publish); why recreations looked wrong at tablet
metadata:
  node_type: memory
  type: reference
  originSessionId: eea667d4-0596-422f-94f1-fb2f177952f2
  modified: 2026-10-13T06:21:17.612Z
---

WWS editor canvas = the content column wide: desktop 1024, tablet 640, mobile 390 (CONTENT_WIDTHS in project/src/data/editorData.ts; DEVICE_WIDTHS 1280/768/390).
Objects are stored as x/y/width in that column. Published HTML (lib/exportSite/renderPage.tsx) places them as `left: x/ref*100%` inside a wrapper as wide as the viewport (max 1024), so a published tablet at 768px is the 640 layout stretched 1.2x horizontally (fonts don't stretch). Sections are one wrapper per page; full-bleed backgrounds can sit outside the column (negative x).

Consequences: measure/verify tablet at 640px (editor-exact), design recreation tablet CSS for 640px (reflow multi-column layouts at <=820px, mobile <=600px). Other WWS facts: links are click actions (clickAction/actionUrl/actionPageId) on buttons/images or run links in text, not anchors; nav becomes a menu-widget (menuMobilePanelAnchor/Width needed or the panel clips); forms become a native form object (480px max, source CSS ignored); the offline preview blocks embeds and doesn't load fonts.

**Update 2026-10-13:** Tony's docs/35 (Fluid Live Page Plan, on develop) changes this for exporter 1.4.0: three layouts switching at 768 and 1024 (phone 320-767 designed at 390, tablet 768-1023 designed at 768, desktop 1024+ capped column, full-width page); phone/tablet scale uniformly with a zoom; tablet reference moves 640 -> 768 later ("Option R", per-field data conversion). The importer should then read desktop at 1024, tablet 768, phone 390. Tony's editor-change rules: new object types need the full checklist (docs reply 2026-10-13), embed object then form styling then overflow/background layers; stacks, accordion/tabs/carousel, shared styles, components are design-note-only until approved.

**Why:** Beyond Books looked broken at tablet because the pipeline measured 768 and the converter clamped content into 640. **How to apply:** use the pipeline's `npm run verify`; see docs/import-playbook.md in wws-recreation-pipeline.
