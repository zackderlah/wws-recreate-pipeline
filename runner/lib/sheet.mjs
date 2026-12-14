// Read-only: loads a snapshot of the Migration queue + Claude prompts rows. The runner never holds Sheets
// credentials; the snapshot is produced by a separate read-only fetch step (here, an operator-run MCP read).
import fs from 'node:fs';
import { canonicalSite } from './db.mjs';

export function loadApprovedRows(snapshotFile, policy) {
  const snap = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
  if (!snap.readOnly) throw new Error('snapshot must be marked readOnly');
  const rows = [];
  for (const name of policy.approvedSites) {
    const matches = snap.rows.filter(r => r.site === name); // exact name, never row number
    if (matches.length !== 1) throw new Error(`expected exactly one sheet row named "${name}", found ${matches.length}`);
    const r = matches[0];
    const hasRepo = /^https:\/\/github\.com\//.test(r.githubRepoUrl || '');
    const existingFixture = /already|rebuilt|existing|recreation-wws/i.test(r.repoEvidence) && /beyondbooks-recreation-wws|Reuse/i.test(r.repoEvidence + r.acceptance);
    rows.push({ ...r, canonical: canonicalSite(r.sourceUrl), mode: existingFixture || hasRepo ? 'reuse-existing' : 'new-build',
      approval: r.approvedScope ? `sheet: ${r.approvedScope}` : 'runner policy allowlist (sheet "Approved scope" is blank)' });
  }
  return rows;
}
