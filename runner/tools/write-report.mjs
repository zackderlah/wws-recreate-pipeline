// usage: node write-report.mjs <site repo> <origin> <proof dir> <display name>
// Writes RECREATION_REPORT.md from the WWS proof run (original vs the imported draft rendered by WWS's own exporter).
import fs from 'node:fs'; import path from 'node:path';
const [site, origin, proof, name] = process.argv.slice(2);
const rows = JSON.parse(fs.readFileSync(path.join(proof, 'compare.json'), 'utf8'));
const routes = [...new Set(rows.map(r => r.route))];
const widths = [...new Set(rows.map(r => r.width))];
const worst = [...rows].sort((a, b) => b.diff - a.diff)[0];
const maxH = Math.max(...rows.map(r => Math.abs(r.dH)));
const table = ['| Route | ' + widths.map(w => `${w}px`).join(' | ') + ' |', '|---|' + widths.map(() => '---').join('|') + '|',
  ...routes.map(rt => `| ${rt} | ` + widths.map(w => { const r = rows.find(x => x.route === rt && x.width === w); return r ? `${r.diff}% (h ${r.dH >= 0 ? '+' : ''}${r.dH}%)` : '-'; }).join(' | ') + ' |')].join('\n');
// interaction / links / content / hover on the export (site-check.mjs) and the editor view (editor-check.js)
const cj = path.join(proof, 'checks.json'); const ej = path.join(path.dirname(path.dirname(proof)), 'wws-drafts', name + '-editor.json');
const C = fs.existsSync(cj) ? JSON.parse(fs.readFileSync(cj, 'utf8')) : null; const E = fs.existsSync(ej) ? JSON.parse(fs.readFileSync(ej, 'utf8')) : null;
const line = (k, d) => { const f = C ? C.fail.filter(x => x.check === k) : null; return `- ${d}: ${!C ? 'not run' : f.length ? `**${f.length} failing** (${[...new Set(f.map(x => (x.text || x.href || '') + (x.issue ? ' ' + x.issue : '') + ' ' + x.route + '@' + x.w))].slice(0, 6).join('; ')})` : 'pass'}`; };
const checks = [line('interaction', 'Every link and button clickable over its box and its text, with the pointer cursor; menu items navigate'),
  line('links', 'Every link on the original exists in WWS'), line('content', 'Every text block on the original is present in WWS'), line('hover', 'Hover states match the original'),
  `- Editor view (${E ? E.checked + ' page/breakpoint views' : 'not run'}): ${!E ? 'not run' : E.views.length ? `**${E.views.reduce((n, v) => n + v.hidden.length, 0)} hidden, ${E.views.reduce((n, v) => n + v.outOfBounds.length, 0)} out of bounds** (${E.views.slice(0, 5).map(v => v.page + ' ' + v.device).join('; ')})` : 'pass'}` +
  (E && E.stage.length ? `; ${E.stage.length} sections show the editor's dark stage (transparent section on a transparent page)` : '')].join('\n');
fs.writeFileSync(path.join(site, 'RECREATION_REPORT.md'), `# Recreation report — ${name}

Source: ${origin} · Routes: ${routes.join(', ')}

## Proof: original vs the site imported into WWS
The repo was imported into WWS (Import from GitHub, public repo, no token), the draft's saved pages were rendered with WWS's own exporter
(the same build Publish runs) and compared with the live original at ${widths.join(', ')} px. Cells are the share of differing pixels
(and the full-page height difference). Side-by-side images (original | WWS | difference) are kept with the migration runner under
\`runner/state/proof/\`.

${table}

Largest height difference: ${maxH}%. Worst pixel difference: ${worst.diff}% (${worst.route} at ${worst.width}px).

## Checks beyond pixels
${checks}

## Settings applied to the imported draft (not yet set by the importer)
- Page background: transparent (full-width backdrops sit at negative z and an opaque page background hides them). The editor shows its dark stage through a transparent page, so the generator also paints the page colour as the lowest backdrop object of every section.
- Desktop scale-up: 1.25 (the generator emits the 1440 design at 0.8x so WWS's 1024-px column scales back to the original size).
- Menu: hamburger set per breakpoint where the original shows one.
- Hover states (button fill/text swaps) are rebuilt as a transparent hover button laid over the element, taken from the hover capture in the dump.

## Known differences (WWS limitations, not content problems)
- Buttons with a border are rebuilt as a bordered box with the label as linked text (WWS's Button has no border), so they are no longer WWS Button objects.
- The hamburger icon is WWS's own: set to a dark 3-bar icon at about the original size and position, but the bars are thinner.
- Between 1024 and 1199 px WWS shows the desktop design where the original has its own layout.
- Form submission is not wired (no endpoint).
`);
console.log('wrote RECREATION_REPORT.md');
