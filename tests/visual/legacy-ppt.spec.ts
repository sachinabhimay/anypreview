import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Citation } from '@anypreview/react';
import { expect, test, type Page } from './fixtures/test';

/**
 * PowerPoint 97–2003 (.ppt) is read by our own parser into the slide model and drawn by the
 * PowerPoint renderer (PPT1): slides, slideshow, search and citations as for .pptx.
 * The demo sample is LibreOffice's conversion of slides.pptx (see apps/demo/scripts/make-samples.mjs).
 */

async function open(page: Page, url: string, query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(url)}&theme=light${query}`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp)).toMatchObject({ status: 'loaded', kind: 'ppt' });
}

const slides = (page: Page) => page.locator('[data-slide]');
const slide = (page: Page, n: number) => page.locator(`[data-slide="${n}"]`);

test('the .ppt sample shows its slides with text, shapes, a picture, a table, notes and a hidden slide', async ({ page }) => {
  await open(page, '/samples/slides.ppt');
  await expect(slides(page)).toHaveCount(6);
  await expect(page.locator('.dp-message--error')).toHaveCount(0);

  await expect(slide(page, 1).getByText('Project Phoenix')).toBeVisible();
  await expect(slide(page, 1).getByText('Quarterly review · Q2 2026')).toBeVisible();
  // Bullets from the master's body style.
  await expect(slide(page, 2).getByText('Rendered fully in the browser')).toBeVisible();
  // Shapes are drawn as SVG paths, with their text.
  await expect(slide(page, 3).getByText('Gradient')).toBeVisible();
  expect(await slide(page, 3).locator('.dp-slide__svg path').count()).toBeGreaterThan(10);
  await expect(slide(page, 3).getByRole('link', { name: 'a link' })).toHaveAttribute('href', /^https:\/\//);

  // The picture is decoded from the Pictures stream; the table is rebuilt from its cell shapes.
  const img = slide(page, 4).locator('img').first();
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  const table = slide(page, 4).locator('table');
  await expect(table.locator('tr')).toHaveCount(5);
  await expect(table.locator('td', { hasText: 'PowerPoint' })).toHaveCount(1);

  // The EMF chart picture on slide 5 is converted to SVG.
  await expect(slide(page, 5).locator('img')).toHaveCount(1);
  await expect(slide(page, 6)).toHaveAttribute('data-hidden', 'true');

  await page.getByLabel('Speaker notes').check();
  await expect(slide(page, 5).locator('.dp-pptx__notes')).toContainText('Speaker notes');
});

test('the slideshow plays the .ppt and skips its hidden slide', async ({ page }) => {
  await open(page, '/samples/slides.ppt');
  await page.getByRole('button', { name: 'Present' }).click();
  const show = page.getByRole('dialog');
  await expect(show.locator('.dp-presenter__count')).toHaveText('1 / 5');
  await page.keyboard.press('ArrowRight');
  await expect(show.locator('.dp-presenter__count')).toHaveText('2 / 5');
  await expect(show.getByText('What we shipped')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(show).toHaveCount(0);
});

test('search and citations find text on the .ppt’s slides', async ({ page }) => {
  await open(page, '/samples/slides.ppt', '&toolbar=1&cite=panel');
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('Phoenix');
  await expect(page.locator('.dp-search__status')).toHaveText(/^1 of \d+$/, { timeout: 15_000 });

  await expect.poll(() => page.evaluate(() => !!window.__cite.handle()), { timeout: 20_000 }).toBe(true);
  const list: Citation[] = [
    { id: 'q', target: { type: 'quote', quote: 'In progress' } },
    { id: 's', target: { type: 'slide', slide: 3 } },
  ];
  const before = await page.evaluate(() => window.__cite.resolved.length);
  await page.evaluate((l) => window.__cite.handle()!.citations.set(l as never), list);
  await page.waitForFunction((n) => window.__cite.resolved.length > n && window.__cite.resolved.at(-1)!.every((r) => r.status !== 'pending'), before, { timeout: 30_000 });
  const res = await page.evaluate(() => window.__cite.resolved.at(-1)!);
  expect(res.map((r) => [r.id, r.status, r.page])).toEqual([
    ['q', 'found', 4],
    ['s', 'found', 3],
  ]);
});

/** Apache POI's .ppt test files, when the corpus has been fetched (npm run corpus:fetch). */
const root = join(import.meta.dirname, '../..');
/** Shown as messages instead of slides: tests/visual/legacy-office.spec.ts covers them. */
const NOT_SHOWN = new Set(['poi/pp40only.ppt', 'poi/Password_Protected-hello.ppt']);
const corpus = (JSON.parse(readFileSync(join(root, 'corpus/manifest.json'), 'utf8')) as { files: Array<{ file: string; format: string; tier: string }> }).files.filter(
  (f) => f.format === 'ppt' && f.tier === 'feature' && !NOT_SHOWN.has(f.file) && existsSync(join(root, 'corpus/files', f.file)),
);

test.describe('POI .ppt files', () => {
  test.skip(corpus.length === 0, 'corpus not fetched');
  for (const f of corpus) {
    test(`${f.file} renders as slides`, async ({ page }) => {
      await open(page, `/corpus/${f.file}`);
      await expect(slides(page).first().locator('.dp-pptx__frame')).toBeVisible();
      await expect(page.locator('.dp-message--error')).toHaveCount(0);
    });
  }

  test('a slide master’s look and title text reach the slides', async ({ page }) => {
    test.skip(!corpus.some((f) => f.file === 'poi/slide_master.ppt'));
    await open(page, '/corpus/poi/slide_master.ppt');
    await expect(slides(page)).toHaveCount(3);
    await expect(slide(page, 3).getByText('I’m a slide with a Title layout')).toBeVisible();
  });

  test('a file whose newest edit record is damaged still shows its slides', async ({ page }) => {
    test.skip(!existsSync(join(root, 'corpus/files/poi/57272_corrupted_usereditatom.ppt')));
    await open(page, '/corpus/poi/57272_corrupted_usereditatom.ppt');
    await expect(slides(page)).toHaveCount(6);
  });
});
