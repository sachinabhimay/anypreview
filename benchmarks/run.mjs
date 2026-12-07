// Benchmark suite: opens each benchmark file in the demo harness (production build) in Chromium
// and measures time to first content, time until the page goes idle, peak JS heap, and how
// smoothly it scrolls. Each file runs several times in a fresh browser context; medians are kept.
//
//   npm run bench                                   everything (builds the demo first)
//   npm run bench -- --only pdf,docx-large          some formats or cases
//   npm run bench -- --runs 3 --no-build            fewer runs, reuse the last build
//   npm run bench -- --out base.json                where to write the results
//   npm run bench -- --repo ../main --out base.json  benchmark another checkout (same files, same runner)
//
// Results go to benchmarks/results/<date>-<commit>.json and benchmarks/results/latest.json, and
// the table is printed. Compare two result files with `npm run bench:compare -- base.json head.json`.
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, release, totalmem, type } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { CASES } from './cases.mjs';
import { FILES_DIR, makeFiles } from './make-files.mjs';
import { markdown, quantile } from './report.mjs';
import { serve } from './serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));

const { values: args } = parseArgs({
  options: {
    only: { type: 'string' },
    runs: { type: 'string', default: '5' },
    warmup: { type: 'string', default: '1' },
    out: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    'scroll-ms': { type: 'string', default: '3000' },
    headed: { type: 'boolean', default: false },
    // Benchmark another checkout (for example main, next to a pull request) with these same
    // files and this same runner: its demo is built and served instead of this one's.
    repo: { type: 'string' },
  },
});
const repo = args.repo ? resolve(args.repo) : dirname(here);
const distDir = join(repo, 'apps/demo/dist');
const RUNS = Number(args.runs);
const WARMUP = Number(args.warmup);
const SCROLL_MS = Number(args['scroll-ms']);
const VIEWPORT = { width: 1280, height: 900 };
const LOAD_TIMEOUT = 120_000;
/** The page counts as idle once no animation frame has been longer than 50 ms for this long. */
const QUIET_MS = 1000;
const IDLE_CAP_MS = 30_000;
/** Scroll speed: fast enough to cross several pages a second, like a flick of the wheel. */
const SCROLL_PX_PER_S = 3000;

const filters = args.only?.split(',').map((s) => s.trim()).filter(Boolean);
const selected = CASES.filter((c) => !filters || filters.some((f) => c.id === f || c.format === f || c.size === f));
if (!selected.length) {
  console.error(`No case matches --only ${args.only}. Cases: ${CASES.map((c) => c.id).join(', ')}`);
  process.exit(1);
}

const git = (...a) => {
  try {
    return execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};

// ---------- the probe, installed in the page before any of its scripts ----------
// It checks the "first content" condition after every frame, samples the JS heap, and records
// long animation frames (Long Animation Frames API) for the idle and scroll measurements.
const PROBE = ({ ready }) => {
  const isReady = new Function(ready);
  const b = (window.__bench = { firstContent: null, heapPeak: 0, loafs: [], frames: null, error: null });
  const sampleHeap = () => {
    const m = performance.memory;
    if (m && m.usedJSHeapSize > b.heapPeak) b.heapPeak = m.usedJSHeapSize;
  };
  setInterval(sampleHeap, 25);
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) b.loafs.push({ start: e.startTime, duration: e.duration, blocking: e.blockingDuration });
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch {
    // Older Chromium: idle falls back to frame gaps only.
  }
  const tick = (t) => {
    sampleHeap();
    if (b.frames) b.frames.push(t);
    if (b.firstContent === null) {
      try {
        if (isReady()) b.firstContent = performance.now();
      } catch (e) {
        b.error = String(e);
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

/** In the page: wait until no long frame for QUIET_MS (or the cap); returns when that started. */
const WAIT_IDLE = async ({ quiet, cap }) => {
  const b = window.__bench;
  const t0 = performance.now();
  let lastFrame = performance.now();
  let lastBusy = Math.max(b.firstContent ?? 0, ...b.loafs.map((l) => l.start + l.duration));
  for (;;) {
    await new Promise((r) => requestAnimationFrame(r));
    const now = performance.now();
    if (now - lastFrame > 50) lastBusy = now;
    lastFrame = now;
    for (const l of b.loafs) lastBusy = Math.max(lastBusy, l.start + l.duration);
    if (now - lastBusy >= quiet) return { idle: lastBusy, capped: false };
    if (now - t0 > cap) return { idle: now, capped: true };
  }
};

/** In the page: scroll the main scroll area at a steady speed and record every frame. */
const SCROLL = async ({ ms, speed }) => {
  const root = document.querySelector('.dp-root') ?? document.body;
  const candidates = [...root.querySelectorAll('*')].filter((e) => {
    const s = getComputedStyle(e);
    return e.scrollHeight - e.clientHeight > 50 && /(auto|scroll)/.test(s.overflowY) && e.clientHeight > 200;
  });
  const el = candidates.sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
  if (!el) return { scrollable: false };
  const b = window.__bench;
  const max = el.scrollHeight - el.clientHeight;
  b.frames = [];
  const start = performance.now();
  let dir = 1;
  let pos = el.scrollTop;
  let last = start;
  while (performance.now() - start < ms) {
    await new Promise((r) => requestAnimationFrame(r));
    const now = performance.now();
    pos += dir * speed * ((now - last) / 1000);
    last = now;
    if (pos >= max) [pos, dir] = [max, -1];
    if (pos <= 0) [pos, dir] = [0, 1];
    el.scrollTop = pos;
  }
  const end = performance.now();
  const frames = b.frames;
  b.frames = null;
  const gaps = frames.slice(1).map((t, i) => t - frames[i]);
  const loafs = b.loafs.filter((l) => l.start >= start && l.start < end);
  return { scrollable: true, gaps, blocking: loafs.reduce((s, l) => s + (l.blocking ?? 0), 0), scrollHeight: el.scrollHeight, distance: max };
};

async function runOnce(browser, base, c) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, colorScheme: 'light', locale: 'en-US', timezoneId: 'UTC' });
  const page = await context.newPage();
  await page.addInitScript(PROBE, { ready: c.ready });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(`${base}/harness.html?file=${encodeURIComponent(`/bench/${c.file}`)}&theme=light&toolbar=1`);
    await page.waitForFunction(() => window.__bench?.firstContent !== null || window.__dp?.status === 'error' || window.__bench?.error, null, { timeout: LOAD_TIMEOUT, polling: 50 });
    const state = await page.evaluate(() => ({ dp: window.__dp, error: window.__bench.error }));
    if (state.dp?.status === 'error' || state.error) throw new Error(state.dp?.error ?? state.error);
    const { idle, capped } = await page.evaluate(WAIT_IDLE, { quiet: QUIET_MS, cap: IDLE_CAP_MS });
    const scroll = await page.evaluate(SCROLL, { ms: SCROLL_MS, speed: SCROLL_PX_PER_S });
    const b = await page.evaluate(() => ({ firstContent: window.__bench.firstContent, heapPeak: window.__bench.heapPeak, loadedAt: window.__dp.loadedAt ?? null }));
    return {
      firstContent: b.firstContent,
      loaded: b.loadedAt,
      idle,
      idleCapped: capped,
      heapPeak: b.heapPeak / 1024 / 1024,
      scrollP95: scroll.scrollable ? quantile(scroll.gaps, 0.95) : null,
      longFrames: scroll.scrollable ? scroll.gaps.filter((g) => g > 50).length : null,
      maxFrame: scroll.scrollable ? Math.max(...scroll.gaps) : null,
      // Frames missed against 60 Hz: a 50 ms gap is two missed frames.
      droppedFrames: scroll.scrollable ? scroll.gaps.reduce((s, g) => s + Math.max(0, Math.round(g / (1000 / 60)) - 1), 0) : null,
      scrollFrames: scroll.scrollable ? scroll.gaps.length : null,
      scrollBlocking: scroll.scrollable ? scroll.blocking : null,
      pageErrors: errors.length,
    };
  } finally {
    await context.close();
  }
}

const KEYS = ['firstContent', 'loaded', 'idle', 'heapPeak', 'scrollP95', 'longFrames', 'maxFrame', 'droppedFrames', 'scrollFrames', 'scrollBlocking'];
const summarise = (runs, q) => Object.fromEntries(KEYS.map((k) => [k, quantile(runs.map((r) => r[k]), q)]));

async function main() {
  makeFiles({ only: (c) => selected.includes(c) });
  if (!args['no-build']) {
    console.log('Building the demo (production)…');
    execFileSync('npm', ['run', 'build'], { cwd: repo, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  try {
    statSync(join(distDir, 'harness.html'));
  } catch {
    throw new Error('apps/demo/dist/harness.html is missing: run without --no-build.');
  }

  const server = await serve({ distDir, filesDir: FILES_DIR });
  const browser = await chromium.launch({ headless: !args.headed, args: ['--enable-precise-memory-info'] });
  const cpu = cpus();
  const meta = {
    date: new Date().toLocaleString('sv').replace(' ', 'T'),
    commit: git('rev-parse', 'HEAD'),
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    dirty: git('status', '--porcelain', '--', 'packages', 'apps/demo') !== '',
    runs: RUNS,
    warmup: WARMUP,
    scrollMs: SCROLL_MS,
    scrollSpeed: SCROLL_PX_PER_S,
    viewport: VIEWPORT,
    browser: browser.version(),
    node: process.version,
    machine: {
      cpu: cpu[0]?.model ?? 'unknown',
      cores: cpu.length,
      memoryGB: Math.round(totalmem() / 1024 ** 3),
      os: process.platform === 'darwin' ? `macOS ${execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()}` : `${type()} ${release()}`,
      loadavg: loadavg(),
    },
  };

  const cases = [];
  try {
    for (const c of selected) {
      const bytes = statSync(join(FILES_DIR, c.file)).size;
      process.stdout.write(`${c.id.padEnd(14)} `);
      const runs = [];
      let error;
      try {
        for (let i = 0; i < WARMUP + RUNS; i++) {
          const r = await runOnce(browser, server.url, c);
          if (i >= WARMUP) runs.push(r);
          process.stdout.write(i < WARMUP ? 'w' : '.');
        }
      } catch (e) {
        error = String(e.message ?? e).split('\n')[0];
        process.stdout.write(` error: ${error}`);
      }
      const { ready: _ready, builder: _builder, param: _param, ...info } = c;
      const median = summarise(runs, 0.5);
      cases.push({ ...info, bytes, error, median, p95: summarise(runs, 0.95), runs });
      console.log(error ? '' : `  first content ${Math.round(median.firstContent)} ms, heap ${median.heapPeak?.toFixed(0)} MB`);
    }
  } finally {
    await browser.close();
    await server.close();
  }

  const results = { meta, cases };
  const dir = join(here, 'results');
  mkdirSync(dir, { recursive: true });
  const out = args.out ? resolve(args.out) : join(dir, `${meta.date.slice(0, 10)}-${meta.commit.slice(0, 7)}.json`);
  writeFileSync(out, JSON.stringify(results, null, 2) + '\n');
  writeFileSync(join(dir, 'latest.json'), JSON.stringify(results, null, 2) + '\n');
  console.log(`\n${markdown(results)}\n\nResults: ${out}`);
}

await main();
