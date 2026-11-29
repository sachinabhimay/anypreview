import { expect, test, type Page } from '@playwright/test';

/** Long decks draw only the slides near the view; navigation, search and thumbnails reach every slide. */

async function open(page: Page) {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/long.pptx')}&theme=light&toolbar=1`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
  await expect(page.locator('[data-slide="1"] .dp-slide')).toBeVisible({ timeout: 20_000 });
}

const drawn = (page: Page) => page.locator('.dp-pptx__item .dp-slide');

test('a 200-slide deck keeps every slide frame but draws only those near the view', async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-slide]')).toHaveCount(200);
  expect(await drawn(page).count()).toBeLessThan(30);
  // Going to a far slide draws it; the first ones are released.
  await page.getByRole('textbox', { name: 'Slide number' }).fill('150');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-slide="150"] .dp-slide')).toBeInViewport({ timeout: 10_000 });
  await expect(page.locator('[data-slide="1"] .dp-slide')).toHaveCount(0);
  expect(await drawn(page).count()).toBeLessThan(30);
});

test('search finds text on slides that are not drawn and brings them into view', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('needle-capybara');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
  await expect(page.locator('[data-slide="150"] .dp-slide', { hasText: 'needle-capybara' })).toBeInViewport({ timeout: 10_000 });
});

test('thumbnails are drawn for slides that are not mounted', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Toggle side panel' }).click();
  const list = page.getByRole('list', { name: 'Slides' });
  await expect(list.locator('.dp-thumb').first().locator('.dp-slide')).toBeVisible({ timeout: 10_000 });
  // Scroll the thumbnail list far down: slide 180's thumbnail is drawn although the slide is not.
  const thumb = list.locator('.dp-thumb').nth(179);
  await thumb.scrollIntoViewIfNeeded();
  await expect(thumb.locator('.dp-slide')).toBeVisible({ timeout: 10_000 });
  await expect(thumb).toContainText('slide 180');
  await expect(page.locator('[data-slide="180"] .dp-pptx__frame .dp-slide')).toHaveCount(0);
});
