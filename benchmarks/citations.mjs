// Citations benchmark (spec §4, plan item C1B): resolving 100 quote citations in a 500-page PDF and
// in the 181-page Word sample must finish within 2 s, with no main-thread task over 50 ms
// (PerformanceObserver `longtask`). The PDF's text is over 1 MB, so it is matched in the worker;
// the Word text is under, so it is matched on the main thread in slices.
//
//   npm run bench:citations                     builds the demo first, then runs every case
//   npm run bench:citations -- --no-build       reuse the last build
//   npm run bench:citations -- --runs 5 --only pdf
//
// Exits 1 when a case is over budget. Like the other benchmarks it is run by hand (or from the
// manual Benchmarks workflow), not in CI: hosted runners are too noisy for a timing gate.
//
// Each run opens the file in the demo harness (production build) in Chromium, waits for the
// document's text (a `pages` citation resolves only once all of it is read, and needs no
// matching), takes 100 quotes from `extractText` (90 exact, 10 with two typos; half with a page
// hint), and times `citations.set()` to `onCitationsResolved`, normalising included.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { buildPdf, FILES_DIR } from './make-files.mjs';
import { quantile } from './report.mjs';
import { serve } from './serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = dirname(here);
const distDir = join(repo, 'apps/demo/dist');

const { values: args } = parseArgs({
  options: {
    runs: { type: 'string', default: '3' },
    only: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    headed: { type: 'boolean', default: false },
  },
});
const RUNS = Number(args.runs);
const BUDGET_MS = 2000;
const LONG_TASK_MS = 50;
const QUOTES = 100;

const CASES = [
  { id: 'pdf', label: '500-page PDF', url: '/bench/citations-500.pdf' },
  { id: 'docx', label: '181-page Word (long.docx)', url: '/samples/long.docx' },
].filter((c) => !args.only || args.only.split(',').includes(c.id));

/** In the page: pick quotes from the document's text and time resolving them. */
const MEASURE = async ({ count }) => {
  const handle = window.__cite.handle();
  const waitResolved = (n) =>
    new Promise((resolve, reject) => {
      const t0 = performance.now();
      const poll = () => {
        if (window.__cite.resolved.length > n) resolve(window.__cite.resolved[window.__cite.resolved.length - 1]);
        else if (performance.now() - t0 > 120_000) reject(new Error('citations did not resolve'));
        else setTimeout(poll, 5);
      };
      poll();
    });
  // Wait for the whole text: a page citation resolves once every page's text is read.
  let n = window.__cite.resolved.length;
  handle.citations.set([{ id: 'warm', target: { type: 'pages', from: 1 } }]);
  await waitResolved(n);

  const { text, units } = await window.__text.extract();
  // Deterministic picks spread through the text: about 120 characters, cut at word boundaries.
  const list = [];
  for (let i = 0; i < count; i++) {
    let start = Math.floor(((i + 0.5) / count) * (text.length - 400));
    start = text.indexOf(' ', start) + 1;
    let end = text.lastIndexOf(' ', start + 120);
    if (end <= start + 40) end = start + 120;
    let quote = text.slice(start, end).trim();
    // Ten with two typos (a changed and a dropped character), resolved approximately.
    if (i % 10 === 5 && quote.length > 60) quote = quote.slice(0, 20) + (quote[20] === 'x' ? 'y' : 'x') + quote.slice(21, 40) + quote.slice(41);
    const unit = units.findIndex((u) => start >= u.start && start < u.end);
    const page = units[unit]?.kind === 'page' && i % 2 === 0 ? unit + 1 : undefined;
    list.push({ id: `q${i}`, target: page ? { type: 'quote', quote, page } : { type: 'quote', quote } });
  }

  const longTasks = [];
  const observer = new PerformanceObserver((l) => {
    for (const e of l.getEntries()) longTasks.push({ start: e.startTime, duration: e.duration });
  });
  observer.observe({ type: 'longtask' });
  n = window.__cite.resolved.length;
  const t0 = performance.now();
  handle.citations.set(list);
  const results = await waitResolved(n);
  const t1 = performance.now();
  // Painting the highlights that follow: reported, not part of the budget.
  await new Promise((r) => setTimeout(r, 500));
  observer.disconnect();
  const during = longTasks.filter((t) => t.start + t.duration > t0 && t.start < t1);
  const after = longTasks.filter((t) => t.start >= t1);
  const statuses = {};
  for (const r of results) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
  return {
    ms: t1 - t0,
    chars: text.length,
    longTasks: during.length,
    worstTask: Math.max(0, ...during.map((t) => t.duration)),
    longTasksAfter: after.length,
    statuses,
    worker: performance.getEntriesByType('resource').some((e) => /matcher\.worker/.test(e.name)),
  };
};

async function main() {
  mkdirSync(FILES_DIR, { recursive: true });
  const pdfPath = join(FILES_DIR, 'citations-500.pdf');
  if (!existsSync(pdfPath)) writeFileSync(pdfPath, buildPdf(500));
  if (!args['no-build']) {
    console.log('Building the demo (production)…');
    execFileSync('npm', ['run', 'build'], { cwd: repo, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  if (!existsSync(join(distDir, 'harness.html'))) throw new Error('apps/demo/dist/harness.html is missing: run without --no-build.');

  const server = await serve({ distDir, filesDir: FILES_DIR });
  const browser = await chromium.launch({ headless: !args.headed });
  let failed = false;
  try {
    for (const c of CASES) {
      const runs = [];
      process.stdout.write(`${c.label.padEnd(28)} `);
      for (let i = 0; i < RUNS; i++) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
        const page = await context.newPage();
        try {
          await page.goto(`${server.url}/harness.html?file=${encodeURIComponent(c.url)}&theme=light`);
          await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 120_000 });
          const status = await page.evaluate(() => window.__dp);
          if (status.status !== 'loaded') throw new Error(status.error ?? 'did not load');
          runs.push(await page.evaluate(MEASURE, { count: QUOTES }));
          process.stdout.write('.');
        } finally {
          await context.close();
        }
      }
      const ms = quantile(runs.map((r) => r.ms), 0.5);
      const worst = Math.max(...runs.map((r) => r.worstTask));
      const longTasks = Math.max(...runs.map((r) => r.longTasks));
      const ok = ms <= BUDGET_MS && longTasks === 0;
      failed ||= !ok;
      const r = runs[0];
      console.log(
        ` ${ok ? 'ok  ' : 'OVER'} median ${Math.round(ms)} ms (budget ${BUDGET_MS}), long tasks while resolving ${longTasks}${worst ? ` (worst ${Math.round(worst)} ms)` : ''}, ` +
          `after ${Math.max(...runs.map((x) => x.longTasksAfter))}; ${(r.chars / 1e6).toFixed(2)} M chars, ${r.worker ? 'worker' : 'main thread'}; ${JSON.stringify(r.statuses)}`,
      );
    }
  } finally {
    await browser.close();
    await server.close();
  }
  if (failed) {
    console.error(`\nOver budget: resolving must take at most ${BUDGET_MS} ms with no task over ${LONG_TASK_MS} ms.`);
    process.exit(1);
  }
}

await main();
