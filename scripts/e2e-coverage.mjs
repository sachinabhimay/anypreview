#!/usr/bin/env node
/**
 * Merges the per-test JS coverage that tests/visual/fixtures/test.ts writes with PW_COVERAGE=1
 * (Chromium) into one line per library module: how much of it the Playwright suite ran.
 *
 *   PW_COVERAGE=1 npx playwright test --project=chromium
 *   node scripts/e2e-coverage.mjs [--markdown] [--below 50]
 *
 * Percentages are of the module's code as the dev server serves it (after the TypeScript and JSX
 * transform), so they are close to, not equal to, source lines. Modules that only run in a worker
 * (parsing, matching, highlighting) show as never loaded: the page's coverage does not see workers.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dir = join(root, 'test-results', 'e2e-coverage');
const argv = process.argv.slice(2);
const below = argv.includes('--below') ? Number(argv[argv.indexOf('--below') + 1]) : 101;

/** Intersection of two sorted lists of [start, end) ranges. */
export function intersect(a, b) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i][0], b[j][0]);
    const end = Math.min(a[i][1], b[j][1]);
    if (start < end) out.push([start, end]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return out;
}

function main() {
  const merged = new Map();
  for (const name of readdirSync(dir)) {
    const data = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    for (const [file, { length, unrun }] of Object.entries(data)) {
      const prev = merged.get(file);
      // A module's served text can differ by a few bytes between server restarts; keep the first.
      if (!prev) merged.set(file, { length, unrun });
      else if (prev.length === length) prev.unrun = intersect(prev.unrun, unrun);
    }
  }

  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const sources = ['core', 'react'].flatMap((p) => walk(join(root, 'packages', p, 'src'))).map((f) => relative(root, f)).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.d.ts'));

  const rows = sources.map((file) => {
    const m = merged.get(file);
    if (!m) return { file, pct: 0, loaded: false };
    const unrun = m.unrun.reduce((n, [s, e]) => n + e - s, 0);
    return { file, pct: Math.round((1000 * (m.length - unrun)) / m.length) / 10, loaded: true };
  });
  const shown = rows.filter((r) => r.pct < below).sort((a, b) => a.pct - b.pct || a.file.localeCompare(b.file));
  const md = argv.includes('--markdown');
  if (md) console.log('| module | run by e2e |\n|---|---|');
  for (const r of shown) console.log(md ? `| \`${r.file}\` | ${r.loaded ? `${r.pct}%` : 'not loaded'} |` : `${r.loaded ? `${r.pct}%`.padStart(7) : ' unload'}  ${r.file}`);
  const loaded = rows.filter((r) => r.loaded);
  console.log(`\n${loaded.length} of ${rows.length} modules loaded in the page by ${readdirSync(dir).length} tests`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
