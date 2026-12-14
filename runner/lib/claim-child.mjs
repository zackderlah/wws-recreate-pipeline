import { openDb } from './db.mjs';
const [file, id] = process.argv.slice(2);
const s = openDb(file);
const got = s.claim({ site: 'academybasketball.com.au', owner: id, leaseSeconds: 60, workspaceRoot: '/ws' });
process.send(got ? got.attemptId : null, () => process.exit(0));
