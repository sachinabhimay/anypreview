// Efficiency baseline: opens one big file per format in the demo harness (production build) in
// Chromium and records what loading it costs: first paint, first content, total load (idle), peak
// JS heap, long tasks, and the bytes the page downloaded (our code, by kind, and the file itself).
//
//   npm run bench:efficiency                         all cases (builds the demo first)
//   npm run bench:efficiency -- --only pdf-500,csv   some cases
//   npm run bench:efficiency -- --runs 5 --no-build  more runs, reuse the last build
//   npm run bench:efficiency -- --update docs/benchmarks.md
//       also write the table between <!-- efficiency:start --> and <!-- efficiency:end -->
//
// Results go to benchmarks/results/efficiency-latest.json. Every run uses a fresh browser context.
// Tables show the median and, under it, the spread (lowest–highest) of the measured runs, because
// the machine is often busy with other work; the load average at the start is recorded.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { EFFICIENCY_CASES } from './cases.mjs';
import { FILES_DIR, makeFiles } from './make-files.mjs';
import { PROBE, WAIT_IDLE } from './probe.mjs';
import { quantile } from './report.mjs';
import { serve } from './serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = dirname(here);
const { values: args } = parseArgs({
  options: {
    only: { type: 'string' },
    runs: { type: 'string', default: '3' },
    warmup: { type: 'string', default: '1' },
    out: { type: 'string' },
    update: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
const RUNS = Number(args.runs);
const WARMUP = Number(args.warmup);
const VIEWPORT = { width: 1280, height: 900 };
const LOAD_TIMEOUT = 180_000;

const filters = args.only?.split(',').map((s) => s.trim()).filter(Boolean);
const selected = EFFICIENCY_CASES.filter((c) => !filters || filters.some((f) => c.id === f || c.id.startsWith(`${f}-`) || c.format === f));
if (!selected.length) {
  console.error(`No case matches --only ${args.only}. Cases: ${EFFICIENCY_CASES.map((c) => c.id).join(', ')}`);
  process.exit(1);
}

/** What a downloaded URL is: the benchmark file, a worker, other script, CSS, a font, or other. */
function kindOf(url, type) {
  const path = new URL(url).pathname;
  if (path.startsWith('/bench/')) return 'file';
  if (/\.worker[-.][^/]*\.m?js$/.test(path)) return 'worker';
  if (type === 'script' || /\.m?js$/.test(path)) return 'script';
  if (type === 'stylesheet' || path.endsWith('.css')) return 'css';
  if (type === 'font' || /\.(woff2?|ttf)$/.test(path)) return 'font';
  return 'other';
}

async function runOnce(browser, base, c, distDir) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, colorScheme: 'light', locale: 'en-US', timezoneId: 'UTC' });
  const page = await context.newPage();
  await page.addInitScript(PROBE, { ready: c.ready });
  // Requests from the page and its dedicated workers.
  const bytes = { script: 0, worker: 0, css: 0, font: 0, file: 0, other: 0 };
  const pending = [];
  context.on('requestfinished', (req) => {
    pending.push(req.sizes().then((s) => {
      bytes[kindOf(req.url(), req.resourceType())] += s.responseBodySize;
    }, () => {}));
  });
  // Dedicated workers' requests are not reported to the page: count each worker's script from the
  // build on disk (the server sends files as they are), and what it fetched itself from its own
  // resource timing.
  const workers = [];
  page.on('worker', (w) => workers.push(w));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(`${base}/harness.html?file=${encodeURIComponent(`/bench/${c.file}`)}&theme=light&toolbar=1`);
    await page.waitForFunction(() => window.__bench?.firstContent !== null || window.__dp?.status === 'error' || window.__bench?.error, null, { timeout: LOAD_TIMEOUT, polling: 50 });
    const state = await page.evaluate(() => ({ dp: window.__dp, error: window.__bench.error }));
    if (state.dp?.status === 'error' || state.error) throw new Error(state.dp?.error ?? state.error);
    const { idle, capped } = await page.evaluate(WAIT_IDLE, { quiet: 1000, cap: 60_000 });
    const m = await page.evaluate((until) => {
      const b = window.__bench;
      const paint = Object.fromEntries(performance.getEntriesByType('paint').map((e) => [e.name, e.startTime]));
      const tasks = b.longTasks.filter((t) => t.start <= until);
      return {
        firstPaint: paint['first-paint'] ?? null,
        firstContentfulPaint: paint['first-contentful-paint'] ?? null,
        firstContent: b.firstContent,
        loaded: window.__dp?.loadedAt ?? null,
        heapPeak: b.heapPeak / 1024 / 1024,
        longTasks: tasks.length,
        longestTask: tasks.reduce((x, t) => Math.max(x, t.duration), 0),
        // Total blocking time from navigation to idle: the part of each long task over 50 ms.
        blocking: tasks.reduce((s, t) => s + Math.max(0, t.duration - 50), 0),
      };
    }, idle);
    await Promise.all(pending);
    for (const w of workers) {
      const path = new URL(w.url()).pathname;
      try {
        bytes.worker += statSync(join(distDir, path)).size;
      } catch {
        // A blob: or data: worker (none in the demo): nothing on disk to count.
      }
      const fetched = await w.evaluate(() => performance.getEntriesByType('resource').reduce((s, e) => s + e.encodedBodySize, 0)).catch(() => 0);
      bytes.worker += fetched;
    }
    const kb = (n) => n / 1024;
    return {
      ...m,
      idle,
      idleCapped: capped,
      codeKB: kb(bytes.script + bytes.worker + bytes.css),
      scriptKB: kb(bytes.script),
      workerKB: kb(bytes.worker),
      cssKB: kb(bytes.css),
      fontKB: kb(bytes.font),
      fileKB: kb(bytes.file),
      pageErrors: errors.length,
    };
  } finally {
    await context.close();
  }
}

const KEYS = ['firstPaint', 'firstContentfulPaint', 'firstContent', 'loaded', 'idle', 'heapPeak', 'longTasks', 'longestTask', 'blocking', 'codeKB', 'scriptKB', 'workerKB', 'cssKB', 'fontKB', 'fileKB'];
const stat = (runs, f) => Object.fromEntries(KEYS.map((k) => [k, f(runs.map((r) => r[k]))]));

const ms = (v) => (v === null || v === undefined ? '—' : v >= 10_000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const mb = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(0)} MB`);
const kbFmt = (v) => (v === null || v === undefined ? '—' : v >= 1024 ? `${(v / 1024).toFixed(1)} MB` : `${Math.round(v)} KB`);
const n = (v) => (v === null || v === undefined ? '—' : String(Math.round(v)));
const COLUMNS = [
  ['First paint', 'firstPaint', ms],
  ['First content', 'firstContent', ms],
  ['Total load (idle)', 'idle', ms],
  ['Peak JS heap', 'heapPeak', mb],
  ['Long tasks', 'longTasks', n],
  ['Longest task', 'longestTask', ms],
  ['Blocking time', 'blocking', ms],
  ['Code loaded', 'codeKB', kbFmt],
  ['of it workers', 'workerKB', kbFmt],
];

export function markdown({ meta, cases }) {
  const head = [
    `- **Machine**: ${meta.machine.cpu} (${meta.machine.cores} cores), ${meta.machine.memoryGB} GB RAM; load average at start ${meta.machine.loadavg.map((l) => l.toFixed(1)).join(', ')}`,
    `- **Browser**: Chromium ${meta.browser} (headless, ${meta.viewport.width}×${meta.viewport.height}); **build**: demo production build, commit \`${meta.commit.slice(0, 7)}\``,
    `- **Runs**: ${meta.runs} per file after ${meta.warmup} warm-up; median, with lowest–highest below it. ${meta.note ?? ''}`.trimEnd(),
    '',
    `| File | ${COLUMNS.map(([l]) => l).join(' | ')} |`,
    `| --- | ${COLUMNS.map(() => '---:').join(' | ')} |`,
  ];
  const rows = cases.flatMap((c) => {
    if (c.error) return [`| ${c.label}: ${c.description} | error: ${c.error} |`];
    const name = `${c.label}: ${c.description} (${kbFmt(c.bytes / 1024)})`;
    return [
      `| ${name} | ${COLUMNS.map(([, k, f]) => f(c.median[k])).join(' | ')} |`,
      `| | ${COLUMNS.map(([, k, f]) => `<sub>${f(c.min[k])}–${f(c.max[k])}</sub>`).join(' | ')} |`,
    ];
  });
  return [...head, ...rows].join('\n');
}

async function main() {
  makeFiles({ cases: selected });
  if (!args['no-build']) {
    console.log('Building the demo (production)…');
    execFileSync('npm', ['run', 'build'], { cwd: repo, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  const distDir = join(repo, 'apps/demo/dist');
  statSync(join(distDir, 'harness.html'));
  const server = await serve({ distDir, filesDir: FILES_DIR });
  const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
  const cpu = cpus();
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
  const meta = {
    date: new Date().toLocaleString('sv').replace(' ', 'T'),
    commit: git('rev-parse', 'HEAD'),
    runs: RUNS,
    warmup: WARMUP,
    viewport: VIEWPORT,
    browser: browser.version(),
    node: process.version,
    machine: { cpu: cpu[0]?.model ?? 'unknown', cores: cpu.length, memoryGB: Math.round(totalmem() / 1024 ** 3), loadavg: loadavg() },
  };
  const cases = [];
  try {
    for (const c of selected) {
      process.stdout.write(`${c.id.padEnd(12)} `);
      const runs = [];
      let error;
      try {
        for (let i = 0; i < WARMUP + RUNS; i++) {
          const r = await runOnce(browser, server.url, c, distDir);
          if (i >= WARMUP) runs.push(r);
          process.stdout.write(i < WARMUP ? 'w' : '.');
        }
      } catch (e) {
        error = String(e.message ?? e).split('\n')[0];
      }
      const { ready: _r, builder: _b, param: _p, ...info } = c;
      const median = stat(runs, (v) => quantile(v, 0.5));
      cases.push({ ...info, bytes: statSync(join(FILES_DIR, c.file)).size, error, median, min: stat(runs, (v) => quantile(v, 0)), max: stat(runs, (v) => quantile(v, 1)), runs });
      console.log(error ? ` error: ${error}` : `  first content ${ms(median.firstContent)}, idle ${ms(median.idle)}, heap ${mb(median.heapPeak)}`);
    }
  } finally {
    await browser.close();
    await server.close();
  }
  meta.loadavgEnd = loadavg();
  const results = { meta, cases };
  const dir = join(here, 'results');
  mkdirSync(dir, { recursive: true });
  const out = args.out ? resolve(args.out) : join(dir, 'efficiency-latest.json');
  writeFileSync(out, JSON.stringify(results, null, 2) + '\n');
  const md = markdown(results);
  console.log(`\n${md}\n\nResults: ${out}`);
  if (args.update) {
    const doc = readFileSync(args.update, 'utf8');
    const re = /(<!-- efficiency:start -->\n)[\s\S]*?(<!-- efficiency:end -->)/;
    if (!re.test(doc)) throw new Error(`${args.update} has no <!-- efficiency:start --> … <!-- efficiency:end --> markers`);
    writeFileSync(args.update, doc.replace(re, `$1${md}\n$2`));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
