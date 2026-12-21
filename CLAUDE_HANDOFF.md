# Claude Code handoff: WWS site recreation and import fixes

This file records the current project map and work state so a new Claude Code
session can continue without mixing up the reusable recreation pipeline, the
Beyond Books site, and the WWS importer.

## Which folder to use

- **Reusable site recreation workflow:**
  `/home/johnny/Documents/web/wws-recreation-pipeline`
- **Beyond Books recreation (one client site):**
  `/home/johnny/Documents/web/beyondbooks-recreation-wws`
- **WWS Studio importer fix:**
  `/home/johnny/Documents/web/wws-github-import-fix`
  (the app repository is a Git worktree at this path; its source is in
  `project/`).

Create future client sites as separate sibling repositories next to the
pipeline. Use the pipeline config for that client and pass `--website-dir` to
point output/checks at the site repository. **Do not scaffold client sites in
the pipeline repository or in the WWS importer repository.**

## User goal and reported failure

The Beyond Books site looked acceptable in its own preview but imported badly
through WWS's GitHub importer. The user reported that the imported site showed
Astro expressions such as `{video ? (` as literal text, lost headings/body and
navigation, lost layout classes (including `class:list`), had incomplete CSS
layout fidelity, and rendered empty/broken image sources. The import report
claimed five navigation links had become zero while still marking pages as
successfully imported.

The goal is to fix the reusable GitHub-to-WWS conversion pipeline and to prevent
future recreations from being called import-ready without evidence from the
actual WWS importer and native layout.

## Repository state at handoff

### Recreation pipeline

- Path: `/home/johnny/Documents/web/wws-recreation-pipeline`
- Remote: `https://github.com/zackderlah/wws-recreate-pipeline`
- Branch: `codex/wws-ingestion-gate`
- Current commit: `97424d1 Require actual WWS ingestion evidence for recreations`
- PR: <https://github.com/zackderlah/wws-recreate-pipeline/pull/1>
- There is a pre-existing local change in `recreation/diff-report.json`.
  Preserve and inspect it before changing or cleaning anything.
- `AGENTS.md` contains repository instructions. In particular, read
  `.cursor/rules/wws-recreation.mdc`,
  `.cursor/rules/wws-github-import.mdc`, `prompts/recreate-site.md`, and
  `docs/pingfusi.md` before doing related work.
- The pipeline is tooling/configuration only. `npm run check:ingestion` is the
  explicit WWS ingestion gate; it must run against the real importer checkout.
  A `needs-review` result is not verified import readiness.

### Beyond Books site

- Path: `/home/johnny/Documents/web/beyondbooks-recreation-wws`
- Remote: `https://github.com/zackderlah/beyondbooks-recreation-wws`
- Branch: `codex/wws-ingestion-acceptance`
- Current commit: `a8fbf84 Withdraw unverified WWS import readiness and require ingestion review`
- PR: <https://github.com/zackderlah/beyondbooks-recreation-wws/pull/1>
- This is the specific site recreation, not the place to start unrelated client
  sites. Its latest change removes unsupported import-ready claims pending
  actual WWS ingestion review.

### WWS Studio importer

- Worktree path: `/home/johnny/Documents/web/wws-github-import-fix`
- Repository source directory: `/home/johnny/Documents/web/wws-github-import-fix/project`
- Remote: `https://github.com/working-websites/ww-studio`
- Branch: `codex/github-import-fidelity`
- Current commit: `bff733f Fix GitHub Astro ingestion and block lossy conversions`
- PR: <https://github.com/working-websites/ww-studio/pull/66>
- Root `CLAUDE.md` and `AGENTS.md` in this checkout govern the importer work.
- This is application/converter code. Do not use it as a client-site output
  folder.

All three PRs are drafts/unmerged at the time this handoff was written. Check
GitHub for their current status before assuming otherwise.

## Work already done

- Updated the pipeline's reusable ingestion check so site builds and source
  structure alone cannot claim successful WWS import. It requires evidence
  from the actual WWS conversion and reports unresolved review as
  `needs-review`.
- Updated the Beyond Books recreation's import-readiness reporting to avoid
  claiming verified success without native WWS ingestion evidence.
- Implemented WWS importer changes on `codex/github-import-fidelity` to better
  resolve supported Astro constructs and class handling, preserve visual CSS
  fidelity, identify lossy/unsupported conversions, and prevent false-success
  import reports. Read the PR diff and importer tests for the exact supported
  behavior; do not assume every Astro feature is now supported.
- Opened the three draft PRs listed above. No PR has been merged or deployed as
  part of this work.

## Suggested continuation

1. Read the applicable `AGENTS.md`, `CLAUDE.md`, and WWS rules in the repository
   being changed.
2. Check the current status and review comments on the three PRs.
3. In WWS Studio, validate converter behavior with representative fixtures for
   the user-reported cases: Astro conditional rendering/loops, `class:list`,
   CSS positioning and responsive rules, dynamic image expressions, and
   navigation-link counts. Confirm failed/lossy pages cannot be marked
   successful. Run the repository's relevant tests/build checks.
4. Run the pipeline's ingestion checker against the real WWS Studio checkout
   and Beyond Books site. Record actual converter output and visually inspect
   the WWS-native result at desktop and mobile sizes. Keep any unresolved
   fidelity issues explicitly unverified.
5. Update `RECREATION_REPORT.md` in the site repository with test results,
   page/viewport coverage, missing assets, broken links, behavior, and known
   import limitations. Keep fixes for general converter behavior in WWS Studio
   and reusable acceptance checks in the pipeline.

Do not overwrite user changes, run destructive cleanup, merge or deploy PRs,
or publish client content without the user's authorization.
