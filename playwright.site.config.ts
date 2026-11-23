import { defineConfig, devices } from '@playwright/test';

const PORT = 5301;
/** Set SITE_URL to test a deployed site instead, e.g. SITE_URL=https://openpreview.pages.dev */
const SITE_URL = process.env.SITE_URL;

/**
 * Smoke tests against the built docs site (apps/site/out). The site consumes the published build of
 * @openpreview/react through Next.js, so these catch problems only a real app would hit: worker
 * URLs, bundler rewrites, CSS imports.
 *   npm run build:site && npx playwright test -c playwright.site.config.ts
 *   SITE_URL=https://openpreview.pages.dev npx playwright test -c playwright.site.config.ts
 */
export default defineConfig({
  testDir: 'tests/site',
  outputDir: 'test-results/site',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: SITE_URL ?? `http://localhost:${PORT}`, viewport: { width: 1280, height: 900 }, colorScheme: 'light' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: SITE_URL ? undefined : { command: `npx serve apps/site/out -l ${PORT}`, port: PORT, reuseExistingServer: !process.env.CI },
});
