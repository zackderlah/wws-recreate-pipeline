// SQLite state: one row per canonical site, one row per attempt. All claim/fence decisions are
// made inside BEGIN IMMEDIATE transactions so two workers (processes) cannot both win.
import Database from 'better-sqlite3';
import crypto from 'node:crypto';

export const canonicalSite = value => {
  const url = new URL(/^https?:/.test(value) ? value : `https://${value}`);
  return url.hostname.toLowerCase().replace(/^www\./, '');
};
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
export class LeaseError extends Error {}

export function openDb(file, { now = () => Date.now() } = {}) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS sites (
      canonical_site TEXT PRIMARY KEY, sheet_name TEXT NOT NULL, source_url TEXT NOT NULL, mode TEXT NOT NULL,
      current_attempt INTEGER, recreation_status TEXT NOT NULL DEFAULT 'pending',
      wws_import_status TEXT NOT NULL DEFAULT 'pending', cutover_status TEXT NOT NULL DEFAULT 'pending',
      repo_url TEXT, pushed_commit TEXT
    );
    CREATE TABLE IF NOT EXISTS attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, canonical_site TEXT NOT NULL REFERENCES sites, token_hash TEXT NOT NULL,
      owner TEXT NOT NULL, provider TEXT, state TEXT NOT NULL, workspace TEXT NOT NULL, repairs INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL, heartbeat_at INTEGER NOT NULL, lease_expires_at INTEGER NOT NULL, ended_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS artifacts (
      canonical_site TEXT NOT NULL, kind TEXT NOT NULL, input_hash TEXT NOT NULL, path TEXT NOT NULL, detail TEXT,
      attempt_id INTEGER, created_at INTEGER NOT NULL, PRIMARY KEY (canonical_site, kind)
    );
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, canonical_site TEXT, attempt_id INTEGER, at INTEGER, message TEXT);
  `);
  const log = (site, attempt, message) => db.prepare('INSERT INTO events(canonical_site,attempt_id,at,message) VALUES (?,?,?,?)').run(site, attempt, now(), message);
  const tx = fn => db.transaction(fn).immediate;

  const upsertSite = ({ canonical, sheetName, sourceUrl, mode }) =>
    db.prepare(`INSERT INTO sites(canonical_site,sheet_name,source_url,mode) VALUES (?,?,?,?)
      ON CONFLICT(canonical_site) DO UPDATE SET sheet_name=excluded.sheet_name, source_url=excluded.source_url, mode=excluded.mode`)
      .run(canonical, sheetName, sourceUrl, mode);

  // Returns { attemptId, token, workspaceId } or null when another live attempt holds the site.
  const claim = tx(({ site, owner, provider = null, leaseSeconds, workspaceRoot }) => {
    const row = db.prepare('SELECT * FROM sites WHERE canonical_site=?').get(site);
    if (!row) throw new Error(`unknown site ${site}`);
    if (row.recreation_status === 'complete') return null;
    const t = now();
    if (row.current_attempt) {
      const current = db.prepare('SELECT * FROM attempts WHERE id=?').get(row.current_attempt);
      if (current && current.ended_at == null) {
        if (current.lease_expires_at > t) return null;
        db.prepare("UPDATE attempts SET state='expired', ended_at=? WHERE id=?").run(t, current.id);
        log(site, current.id, 'lease expired; attempt fenced');
      }
    }
    const token = crypto.randomBytes(24).toString('hex');
    const next = (db.prepare('SELECT COUNT(*) n FROM attempts WHERE canonical_site=?').get(site).n) + 1;
    const workspace = `${workspaceRoot}/${site}/attempt-${next}`;
    const info = db.prepare(`INSERT INTO attempts(canonical_site,token_hash,owner,provider,state,workspace,started_at,heartbeat_at,lease_expires_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(site, sha(token), owner, provider, 'claimed', workspace, t, t, t + leaseSeconds * 1000);
    db.prepare('UPDATE sites SET current_attempt=? WHERE canonical_site=?').run(info.lastInsertRowid, site);
    log(site, info.lastInsertRowid, `claimed by ${owner}`);
    return { attemptId: Number(info.lastInsertRowid), token, workspace, site };
  });

  // Throws LeaseError unless this exact token still owns the site's current, unexpired attempt.
  const assertLease = ({ site, attemptId, token }) => {
    const a = db.prepare('SELECT a.*, s.current_attempt cur FROM attempts a JOIN sites s USING (canonical_site) WHERE a.id=? AND a.canonical_site=?').get(attemptId, site);
    if (!a || a.token_hash !== sha(String(token))) throw new LeaseError('bad lease token');
    if (a.cur !== a.id || a.ended_at != null) throw new LeaseError('attempt is no longer current');
    if (a.lease_expires_at <= now()) throw new LeaseError('lease expired');
    return a;
  };
  const heartbeat = tx(({ site, attemptId, token, leaseSeconds, state }) => {
    assertLease({ site, attemptId, token });
    const t = now();
    db.prepare('UPDATE attempts SET heartbeat_at=?, lease_expires_at=?, state=COALESCE(?,state) WHERE id=?').run(t, t + leaseSeconds * 1000, state ?? null, attemptId);
  });
  const release = tx(({ site, attemptId, token, state }) => {
    assertLease({ site, attemptId, token });
    db.prepare('UPDATE attempts SET state=?, ended_at=? WHERE id=?').run(state, now(), attemptId);
    log(site, attemptId, `released as ${state}`);
  });
  const bumpRepair = tx(({ site, attemptId, token, max }) => {
    assertLease({ site, attemptId, token });
    const { repairs } = db.prepare('SELECT repairs FROM attempts WHERE id=?').get(attemptId);
    if (repairs >= max) return false;
    db.prepare('UPDATE attempts SET repairs=repairs+1 WHERE id=?').run(attemptId);
    return true;
  });
  const saveArtifact = tx(({ site, attemptId, token, kind, inputHash, path, detail }) => {
    assertLease({ site, attemptId, token });
    db.prepare(`INSERT INTO artifacts VALUES (?,?,?,?,?,?,?) ON CONFLICT(canonical_site,kind) DO UPDATE SET
      input_hash=excluded.input_hash, path=excluded.path, detail=excluded.detail, attempt_id=excluded.attempt_id, created_at=excluded.created_at`)
      .run(site, kind, inputHash, path, detail ? JSON.stringify(detail) : null, attemptId, now());
  });
  // A retry reuses an artifact only when it was produced from identical inputs.
  const findArtifact = (site, kind, inputHash) => {
    const row = db.prepare('SELECT * FROM artifacts WHERE canonical_site=? AND kind=?').get(site, kind);
    return row && row.input_hash === inputHash ? row : null;
  };
  // Recreation is complete only when the runner (not a worker) verified the private remote at a pushed commit.
  const markRecreationComplete = tx(({ site, attemptId, token, evidence }) => {
    assertLease({ site, attemptId, token });
    if (!evidence || evidence.private !== true || !evidence.repoUrl || !/^[0-9a-f]{40}$/.test(evidence.pushedCommit ?? '') || evidence.remoteHead !== evidence.pushedCommit)
      throw new Error('recreation cannot complete without verified private remote + pushed commit');
    db.prepare("UPDATE sites SET recreation_status='complete', repo_url=?, pushed_commit=? WHERE canonical_site=?").run(evidence.repoUrl, evidence.pushedCommit, site);
    db.prepare("UPDATE attempts SET state='complete', ended_at=? WHERE id=?").run(now(), attemptId);
    log(site, attemptId, `recreation complete @ ${evidence.pushedCommit}`);
  });
  const getSite = site => db.prepare('SELECT * FROM sites WHERE canonical_site=?').get(site);
  const activeAttempts = () => db.prepare('SELECT * FROM attempts WHERE ended_at IS NULL AND lease_expires_at>?').all(now());
  return { db, upsertSite, claim, assertLease, heartbeat, release, bumpRepair, saveArtifact, findArtifact, markRecreationComplete, getSite, activeAttempts, close: () => db.close() };
}
