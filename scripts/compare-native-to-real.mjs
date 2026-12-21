// Compare WWS-renderer screenshots against the real-browser screenshots of the recreation.
// Usage: node scripts/compare-native-to-real.mjs --real=<manifest dir>/render --native=<native dir>/_screenshots
import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { parseArgs } from './lib/static-server.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.real || !args.native) throw new Error('Usage: node scripts/compare-native-to-real.mjs --real=<dir with *.real.png> --native=<dir with screenshots>');
const rows = [];
for (const file of (await fs.readdir(args.native)).filter(f => f.endsWith('.png') && !f.includes('.diff')).sort()) {
  const name = file.replace(/\.png$/, '');
  const real = PNG.sync.read(await fs.readFile(path.join(args.real, `${name}.real.png`)));
  const native = PNG.sync.read(await fs.readFile(path.join(args.native, file)));
  const width = Math.min(real.width, native.width), height = Math.min(real.height, native.height);
  const crop = png => { const out = new PNG({ width, height }); PNG.bitblt(png, out, 0, 0, width, height, 0, 0); return out; };
  const diff = new PNG({ width, height });
  const changed = pixelmatch(crop(real).data, crop(native).data, diff.data, width, height, { threshold: 0.1 });
  await fs.writeFile(path.join(args.native, `${name}.diff.png`), PNG.sync.write(diff));
  const row = { page: name, diffRatio: Number((changed / (width * height)).toFixed(4)), real: `${real.width}x${real.height}`, native: `${native.width}x${native.height}`, heightDelta: native.height - real.height };
  rows.push(row);
  console.log(`${name}: diff ${(row.diffRatio * 100).toFixed(1)}%  real ${row.real} native ${row.native} (Δh ${row.heightDelta})`);
}
const mean = rows.reduce((s, r) => s + r.diffRatio, 0) / rows.length;
console.log(`Mean diff ${(mean * 100).toFixed(1)}% over ${rows.length}`);
await fs.writeFile(path.join(args.native, 'compare-report.json'), JSON.stringify({ mean, rows }, null, 1));
