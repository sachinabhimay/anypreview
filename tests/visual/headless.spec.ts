import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from './fixtures/test';
import { waitForStable } from './fixtures/settle';

/**
 * The headless API: a complete viewer built only from useDocViewer and its building blocks (the
 * demo's CustomViewer), slots on the stock viewer, and the link event.
 */

async function open(page: Page, file: string, query = '') {
  const url = file.startsWith('/') ? file : `/samples/${file}`;
  await page.goto(`/harness.html?file=${encodeURIComponent(url)}&theme=light${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await waitForStable(page);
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

test('the toolbar can be laid out with built-in, separator and custom items', async ({ page }) => {
  await open(page, 'report.pdf', '&toolbar=custom');
  const bar = page.getByRole('toolbar');
  await expect(bar.locator('.dp-toolbar__name')).toHaveText('report.pdf');
  await expect(bar.getByRole('button', { name: 'Zoom in' })).toBeVisible();
  await expect(bar.getByRole('separator')).toHaveCount(1);
  await expect(bar.locator('.test-item')).toHaveText('Hi');
  // Left out: page box, search, print, full screen.
  await expect(bar.getByRole('button', { name: 'Print' })).toHaveCount(0);
  await expect(bar.locator('.dp-toolbar__pages')).toHaveCount(0);
  // Arrow keys move through custom items too.
  await bar.getByRole('button', { name: 'Zoom in' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(bar.locator('.test-item')).toBeFocused();
});

const linkPdf = 'pdf.js/annotation-link-text-popup.pdf';
test('links inside PDFs are clickable and reported through onLinkClick', async ({ page }) => {
  test.skip(!existsSync(join(import.meta.dirname, '../../corpus/files', linkPdf)), 'corpus not downloaded');
  await open(page, `/corpus/${linkPdf}`, '&links=intercept');
  const link = page.locator('.annotationLayer .linkAnnotation a[href^="http"]');
  await expect(link).toHaveAttribute('href', 'http://www.mozilla.org/');
  await expect(link).toHaveAttribute('rel', /noopener/);
  const popup = page.waitForEvent('popup', { timeout: 1500 }).catch(() => undefined);
  await link.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __link?: string }).__link)).toBe('http://www.mozilla.org/');
  expect(await popup).toBeUndefined();
  // The note's icon is drawn inline: nothing is fetched for it.
  const icon = page.locator('.annotationLayer .textAnnotation img');
  await expect(icon).toHaveAttribute('src', /^data:image\/svg\+xml,.*#annotation-/);
  expect(await icon.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
});

// Apps often write `useDocViewer({ source, pdf: { assetsUrl } })`, a new options object on every
// render. The viewer must settle anyway: an email with attachments used to re-register its
// attachments for citations on every render, an update loop that kept the page from navigating.
for (const file of ['message.eml', 'archive.zip', 'report.pdf', 'report.docx', 'budget.xlsx']) {
  test(`custom UI with options written inline settles: ${file}`, async ({ page }) => {
    await open(page, file, '&ui=custom&fresh=1');
    const before = await page.evaluate(() => window.__renders ?? 0);
    await page.waitForTimeout(1000);
    const after = await page.evaluate(() => window.__renders ?? 0);
    expect(after - before, 'renders while idle').toBeLessThan(5);
  });
}
