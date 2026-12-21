---
name: isolated-env-fail-closed
description: "User's rules for the isolated WWS test environment — prove isolation BEFORE anything starts, no desktop firewall changes, unprivileged editor/browser"
metadata:
  node_type: memory
  type: feedback
  originSessionId: a79e6473-7147-4027-85d8-1271f7ae1540
  modified: 2026-12-14T06:03:36.499Z
---

For the isolated WWS test environment (real editor against a non-production database), the user requires isolation to be provable **before** the database starts, never via a post-start check; if it can't be proven, stop. Prefer a disposable VM over changing the desktop firewall. Editor and browser run unprivileged with Chromium's sandbox enabled. Any host firewall change must be tagged, shown first, and undoable by tag only, never applied without approval.

**Why:** ww-studio local runs and staging use the live production database, and five migrations hardcode the production host in pg_net cron jobs, so a late check is too late.

**How to apply:** design = QEMU user-mode `restrict=on` VM (argv asserted before exec) + bubblewrap (no network device) with a single unix-socket relay to the API port. Scripts live in `runner/isolated/` in the `wws-migration-runner` worktree (branch `feature/migration-runner`). Nothing has been run against a VM/Docker yet; qemu and the baked image need the user's approval. See [[wws-recreation-workflow-state]].
