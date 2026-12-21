---
name: wws-recreation-workflow-state
description: "State of the measured-layout/verify pipeline work, repo locations, branches, and what is intentionally uncommitted"
metadata:
  node_type: memory
  type: project
  originSessionId: eea667d4-0596-422f-94f1-fb2f177952f2
  modified: 2026-10-12T07:08:05.348Z
---

As of 2026-10-12: prototype branch `prototype/measured-layout-manifest` in /home/johnny/Documents/web/wws-recreation-pipeline (uncommitted work). `npm run verify` (scripts/verify-recreation.mjs) measures a built site in a browser, converts to WWS canvas objects, renders with the real WWS renderer from /home/johnny/Documents/web/wws-github-import-fix (branch codex/github-import-fidelity), and checks heights, pixel diff, links, images, overflow and nav. Beyond Books (../beyondbooks-recreation-wws) and Airlec (../airlec-recreation-wws, 8 of ~37 pages, plain HTML) both pass all checks. The WWS importer itself is NOT changed: the manifest approach needs Tony's agreement (importer must consume a committed manifest; repo contract bans a wws/ folder).

Node on this machine is 20, so Astro 7 can't build; use plain HTML for new recreations. Do not use `pkill -f` patterns that match the command line (kills the shell). User wants client site Airlec (Tony's, to be hosted in WWS) recreated as close as possible; no publish/import/push without authorization.

**Why:** records where the work lives so a new session can continue. **How to apply:** read docs/import-playbook.md first; next steps are recreating the remaining Airlec pages and proposing the manifest + importer change to Tony.
