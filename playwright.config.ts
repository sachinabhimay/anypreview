import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

/**
 * Each checkout (the main one and every worktree) gets its own dev-server port, derived from its
 * path, so parallel checkouts on one machine never share a server. CI uses 5199. PW_PORT overrides.
 * The web server is checked at /__checkout/<id>.txt, which only this checkout's dev server answers
 * (apps/demo/vite.config.ts): a server left on the port by another checkout is never reused.
 */
const CHECKOUT = createHash('sha1').update(realpathSync(import.meta.dirname)).digest('hex').slice(0, 12);
const PORT = Number(process.env.PW_PORT) || (process.env.CI ? 5199 : 5200 + (parseInt(CHECKOUT.slice(0, 8), 16) % 700));

/**
 * Visual regression and robustness tests over the real-file corpus and the demo samples.
 *   npm run test:visual            compare against baselines
 *   npm run test:visual:update     accept the current rendering as the new baseline
 * Baselines are stored per browser and per OS (fonts render differently on each), so a macOS
 * baseline never fails a Linux CI run and vice versa.
 */
export default defineConfig({
  testDir: 'tests/visual',
  outputDir: 'test-results',
  snapshotPathTemplate: '{testDir}/__screenshots__/{projectName}/{platform}/{arg}{ext}',
  timeout: 60_000,
  expect: {
    // threshold: per-pixel colour tolerance. Playwright's default (0.2) ignores light greys such as
    // gridlines and notice bars, which let a missing chart pass; 0.05 still absorbs anti-aliasing.
    toHaveScreenshot: { threshold: 0.05, maxDiffPixelRatio: 0.01, animations: 'disabled', caret: 'hide' },
  },
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    locale: 'en-US',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 } },
  ],
  webServer: {
    command: `npm run dev -w @anypreview/demo -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/__checkout/${CHECKOUT}.txt`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
