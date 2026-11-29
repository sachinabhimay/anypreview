import { expect, test, type Page } from '@playwright/test';

/**
 * The headless API: a complete viewer built only from useDocViewer and its building blocks (the
 * demo's CustomViewer), slots on the stock viewer, and the link event.
 */

async function open(page: Page, file: string, query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await page.waitForFunction(() => !document.querySelector('.dp-spinner'), null, { timeout: 25_000 });
  await page.waitForTimeout(800);
}

test('custom UI: paging, zoom, thumbnails and search all come from the controller', async ({ page }) => {
  await open(page, 'report.pdf', '&ui=custom');
  const bar = page.getByRole('toolbar', { name: 'Custom controls' });
  await expect(bar).toContainText('report.pdf');
  await expect(bar).toContainText('page 1 / 2');

  await bar.getByRole('button', { name: '▶' }).click();
  await expect(bar).toContainText('page 2 / 2');

  const zoom = bar.locator('.custom__zoom');
  const before = await zoom.textContent();
  await bar.getByRole('button', { name: 'Zoom in' }).click();
  await expect(zoom).not.toHaveText(before!);

  // Thumbnails drawn through <Thumbnail> from the controller's provider.
  await expect(page.locator('.custom__thumbs li')).toHaveCount(2);
  await expect(page.locator('.custom__thumbs canvas').first()).toBeVisible();
  await page.locator('.custom__thumbs button').first().click();
  await expect(bar).toContainText('page 1 / 2');

  // useDocumentSearch drives the document's highlights from a plain input.
  await bar.getByRole('searchbox', { name: 'Search' }).fill('browser');
  await expect(bar.locator('.custom__count')).toHaveText(/^1\/\d+$/);
  expect(await page.evaluate(() => CSS.highlights.get?.('dp-search')?.size ?? [...CSS.highlights.values()].reduce((n, h) => n + h.size, 0))).toBeGreaterThan(0);
});

test('custom UI: outline and keyboard shortcuts work inside the document surface', async ({ page }) => {
  await open(page, 'report.docx', '&ui=custom');
  await page.getByRole('button', { name: 'Outline' }).click();
  await page.locator('.custom__outline button', { hasText: 'Details' }).click();
  await expect(page.getByRole('toolbar', { name: 'Custom controls' })).toContainText('page 3 / 5');
  // Page keys are the surface's own shortcuts.
  await page.locator('.dp-body').focus();
  await page.keyboard.press('End');
  await expect(page.getByRole('toolbar', { name: 'Custom controls' })).toContainText('page 5 / 5');
});

test('custom UI: spreadsheets and slides render through the same surface', async ({ page }) => {
  await open(page, 'budget.xlsx', '&ui=custom');
  await expect(page.locator('.custom__surface .dp-xl__grid')).toBeVisible();
  await expect(page.getByRole('toolbar', { name: 'Custom controls' })).toContainText('sheet 1 / 5');
  await open(page, 'slides.pptx', '&ui=custom');
  await expect(page.locator('.custom__surface [data-slide]').first()).toBeVisible();
});

test('slots replace a part of the stock viewer and receive the controller', async ({ page }) => {
  await open(page, 'report.pdf', '&toolbar=1&slot=toolbar');
  await expect(page.locator('.dp-toolbar')).toHaveCount(0);
  await expect(page.locator('.test-slot')).toHaveText('report.pdf · 2 · ready');
});

test('onLinkClick reports outbound links and can take them over', async ({ page }) => {
  await open(page, 'report.docx', '&links=intercept');
  const popup = page.waitForEvent('popup', { timeout: 1500 }).catch(() => undefined);
  await page.locator('.dp-docx__page a[href^="http"]').first().click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __link?: string }).__link)).toMatch(/^https?:\/\/example\.com/);
  expect(await popup).toBeUndefined();
});
