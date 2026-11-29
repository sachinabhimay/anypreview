import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import axe, { type AxeResults, type RunOptions } from 'axe-core';
import { expect, test, type Page } from '@playwright/test';

/**
 * Accessibility: axe finds no violations in the viewer's own UI for any demo sample, in both themes,
 * and the main keyboard paths work.
 *
 * Out of scope for axe here: the host page's structure (one <main>, an <h1>: the app's job, not a
 * component's), and what the document itself contains (its colours, its tables), which we show as
 * authored.
 */

const samples = readdirSync(join(import.meta.dirname, '../../apps/demo/public/samples')).filter((f) => !f.startsWith('.'));

const DOCUMENT_CONTENT = ['.dp-docx__page', '.dp-pdf__page', '.dp-pptx__frame', '.dp-xl__grid td', '.dp-nb__html', '.dp-nb__text', '.dp-email__frame', '.dp-html__frame', 'iframe'];

async function open(page: Page, file: string, theme = 'light') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=${theme}&toolbar=1`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 25_000 });
  await page.waitForFunction(() => !document.querySelector('.dp-spinner'), null, { timeout: 25_000 });
  await page.waitForTimeout(1200);
}

/**
 * Run axe in the page's main frame only. Sandboxed frames (HTML pages, email bodies) hold document
 * content and can't be scripted, which stalls frame-walking runners.
 */
async function runAxe(page: Page, context: unknown, options: RunOptions): Promise<AxeResults> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe.source);
  return page.evaluate(
    ([ctx, opts]) => (window as unknown as { axe: typeof axe }).axe.run((ctx ?? document) as never, { ...(opts as RunOptions), iframes: false }),
    [context, options] as const,
  );
}

for (const theme of ['light', 'dark']) {
  for (const file of samples) {
    test(`axe · ${theme} · ${file}`, async ({ page }, info) => {
      test.skip(info.project.name !== 'chromium', 'axe results do not depend on the engine; run once');
      await open(page, file, theme);
      const all = await runAxe(page, null, {
        rules: { 'landmark-one-main': { enabled: false }, 'page-has-heading-one': { enabled: false }, 'color-contrast': { enabled: false }, 'empty-table-header': { enabled: false } },
      });
      // Contrast and table headers are checked on our UI only.
      const ui = await runAxe(page, { include: [['body']], exclude: DOCUMENT_CONTENT.map((sel) => [sel]) }, { runOnly: { type: 'rule', values: ['color-contrast', 'empty-table-header'] } });
      const found = [...all.violations, ...ui.violations].map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
      expect(found).toEqual([]);
    });
  }
}

test('keyboard: Tab reaches the toolbar and the document, which scrolls with the keyboard', async ({ page }) => {
  await open(page, 'report.pdf');
  await page.keyboard.press('Tab');
  // WebKit on macOS only tabs to buttons when "Keyboard navigation" is on; it lands on the page box.
  expect(await page.evaluate(() => !!document.activeElement?.closest('.dp-toolbar'))).toBe(true);
  // Arrow keys move along the toolbar's buttons.
  await page.locator('.dp-toolbar button:not([disabled])').first().focus();
  const first = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
  await page.keyboard.press('ArrowRight');
  expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).not.toBe(first);
  // The document area is a tab stop and scrolls with the arrow keys.
  await page.locator('.dp-body').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => page.evaluate(() => document.querySelector('.dp-body')!.scrollTop)).toBeGreaterThan(0);
});

test('keyboard: page jumps are announced', async ({ page }) => {
  await open(page, 'report.pdf');
  await page.locator('.dp-body').focus();
  await page.keyboard.press('PageDown');
  await expect(page.locator('.dp-root > .dp-main > [role="status"]')).toHaveText('Page 2 of 2');
});

test('keyboard: sheet tabs follow the tabs pattern; the grid exposes the active cell', async ({ page }) => {
  await open(page, 'budget.xlsx');
  const tabs = page.getByRole('tab');
  await tabs.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(1)).toBeFocused();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.nth(0)).toHaveAttribute('tabindex', '-1');
  await page.keyboard.press('Home');
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');

  const grid = page.getByRole('grid');
  await grid.focus();
  await page.keyboard.press('ArrowDown');
  const active = await grid.getAttribute('aria-activedescendant');
  expect(active).toBeTruthy();
  await expect(page.locator(`[id="${active}"]`)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator(`[id="${active}"]`)).toHaveAttribute('data-cell', '1,0');
});

test('keyboard: a spreadsheet comment opens when the active cell moves onto it', async ({ page }) => {
  await open(page, 'budget.xlsx');
  // Find the first sheet with a comment.
  const tabs = page.getByRole('tab');
  const marked = page.locator('td.dp-xl__hasnote, td.dp-xl__hasthread');
  for (let i = 0; i < (await tabs.count()) && !(await marked.count()); i++) await tabs.nth(i).click();
  const cells = await marked.evaluateAll((els) => els.map((e) => e.getAttribute('data-cell')!));
  // Arriving in the grid shows the comment on the active cell (A1 here has one).
  await page.getByRole('grid').focus();
  if (cells.includes('0,0')) await expect(page.locator('.dp-xl__comment')).toBeVisible();
  // Moving onto another commented cell shows that one.
  const target = cells.find((k) => k !== '0,0')!;
  expect(target).toBeTruthy();
  const [r, c] = target.split(',').map(Number) as [number, number];
  for (let i = 0; i < r; i++) await page.keyboard.press('ArrowDown');
  for (let i = 0; i < c; i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('.dp-xl__comment')).toBeVisible();
});
