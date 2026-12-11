import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures/test';
import { waitForStable } from './fixtures/settle';

/**
 * Renders every corpus file and demo sample in the bare harness and checks that:
 *   1. the page throws no uncaught errors (all tiers, including fuzzed files),
 *   2. supported files render without the viewer's error panel (feature / realworld tiers),
 *   3. the first screen matches the reviewed baseline screenshot.
 * A JSON report with detection results and timings is written to test-results/.
 */

interface Entry {
  file: string;
  format: string;
  /** For password-protected files: opened with this password. */
  password?: string;
  tier: 'feature' | 'realworld' | 'robustness' | 'sample';
  url: string;
}

const root = join(import.meta.dirname, '../..');
const manifest = JSON.parse(readFileSync(join(root, 'corpus/manifest.json'), 'utf8')) as { files: Array<{ file: string; format: string; tier: Entry['tier']; password?: string }> };
const corpus: Entry[] = manifest.files
  .filter((f) => existsSync(join(root, 'corpus/files', f.file)))
  .map((f) => ({ ...f, url: `/corpus/${f.file}` }));

const samplesDir = join(root, 'apps/demo/public/samples');
const samples: Entry[] = existsSync(samplesDir)
  ? readdirSync(samplesDir)
      .filter((f) => !f.startsWith('.'))
      .map((f) => ({ file: `samples/${f}`, format: f.split('.').pop()!, tier: 'sample', url: `/samples/${f}` }))
  : [];

const report: Array<Record<string, unknown>> = [];

/**
 * Known gaps (see docs/ROADMAP.md): the viewer must show its friendly "can't display" message
 * instead of an image. Remove an entry when the gap is closed.
 */
const KNOWN_UNSUPPORTED: Record<string, { projects: string[]; message: RegExp }> = {
  'samples/iphone.heic': { projects: ['chromium', 'firefox'], message: /can't display HEIC/ }, // roadmap 1.6
  // macOS writes AVIF variants Firefox can't decode (Chromium and WebKit can); a browser limitation.
  'samples/modern.avif': { projects: ['firefox'], message: /couldn't decode this AVIF/ },
};

/**
 * Files whose first screen can't be captured in time in some browsers, each with the plan item that
 * fixes it: the test still opens them and checks for errors, and the DOM instead of a screenshot.
 */
const SLOW_SCREENSHOT: Record<string, { projects: string[]; item: string }> = {
  // 5,000 nested levels: each page piece of the cut cell draws all of it (W1F); WebKit takes over a minute.
  'poi/deep-table-cell.docx': { projects: ['webkit'], item: 'W1F' },
};

for (const entry of [...corpus, ...samples]) {
  test(`${entry.tier} · ${entry.file}`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const started = Date.now();

    const pw = entry.password ? `&password=${encodeURIComponent(entry.password)}` : '';
    await page.goto(`/harness.html?file=${encodeURIComponent(entry.url)}&theme=light${pw}`);
    await waitForStable(page);

    const state = await page.evaluate(() => ({
      ...window.__dp,
      viewerError: document.querySelector('.dp-message--error')?.textContent?.trim(),
      notShown: document.querySelector('.dp-docx__notice, .dp-xl__notice, .dp-pptx .dp-subbar')?.textContent?.trim(),
      pages: document.querySelectorAll('.dp-docx__page, .dp-pdf__page, .dp-pptx__item').length,
    }));
    report.push({ project: info.project.name, file: entry.file, tier: entry.tier, ms: Date.now() - started, ...state, pageErrors: errors });

    // 1. Never crash, whatever the input.
    expect(errors, 'uncaught page errors').toEqual([]);

    if (entry.tier === 'robustness') return;

    // 2. Supported, well-formed files must render without the error panel.
    expect(state.status, 'viewer status').toBe('loaded');
    const known = KNOWN_UNSUPPORTED[entry.file];
    if (known?.projects.includes(info.project.name)) {
      expect(state.viewerError ?? '', 'known limitation message').toMatch(known.message);
      return;
    }
    expect(state.viewerError ?? null, 'viewer error panel').toBeNull();

    // 3. The first screen matches the reviewed baseline.
    if (SLOW_SCREENSHOT[entry.file]?.projects.includes(info.project.name)) {
      expect(state.pages, `pages drawn (screenshot skipped: ${SLOW_SCREENSHOT[entry.file]!.item})`).toBeGreaterThan(0);
      return;
    }
    await expect(page).toHaveScreenshot(`${entry.file.replace(/[^\w.-]+/g, '_')}.png`, { fullPage: false, timeout: 15_000 });
  });
}

// Playwright reads fixtures from the first parameter, which must be a destructuring pattern.
// oxlint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  const dir = join(root, 'test-results');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `corpus-report-${info.project.name}-${info.workerIndex}.json`), JSON.stringify(report, null, 2));
});
