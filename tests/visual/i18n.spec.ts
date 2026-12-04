import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Translations and right-to-left UI. Under the accented pseudo-locale every piece of the viewer's
 * own text is marked ⟦…⟧, so any UI string that skipped the messages catalogue shows up here.
 */

const samples = readdirSync(join(import.meta.dirname, '../../apps/demo/public/samples')).filter((f) => !f.startsWith('.'));

async function open(page: Page, file: string, query: string) {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1${query}`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 25_000 });
  await page.waitForFunction(() => !document.querySelector('.dp-spinner'), null, { timeout: 25_000 });
  await page.waitForTimeout(800);
}

/** The viewer's own text: chrome text nodes plus labels, tooltips and placeholders. */
async function uiStrings(page: Page, fileName: string) {
  return page.evaluate((fileName) => {
    // Where the document itself (or data from it) is shown.
    const CONTENT = [
      '.dp-docx__page', '.dp-pdf__page', '.dp-pptx__frame', '.dp-pptx__notes', '.dp-xl__grid', '.dp-xl__value', '.dp-xl__ref', '.dp-xl__tab',
      '.dp-xl__drawing', '.dp-xl__comment-entry', '.dp-docx__comment-entry', '.dp-table', '.dp-code__body', '.dp-markdown', '.dp-markdown-source',
      '.dp-json__tree', '.dp-nb__cells', '.dp-email__subject', '.dp-email__fields dd', '.dp-email__chip-name', '.dp-email__body', '.dp-zip__name',
      '.dp-zip__path', '.dp-zip__size', '.dp-zip__item', '.dp-zip__viewer', '.dp-email__viewer', '.dp-outline', '.dp-toolbar__name', '.dp-badge', '.dp-facts dd',
      '.dp-image', '.dp-media', '.dp-chart', '.dp-message--error span', 'iframe', 'option', '.dp-search__toggle',
    ].join(',');
    const out: string[] = [];
    const root = document.querySelector('.dp-root')!;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!;
      if (el.closest(CONTENT) || !el.checkVisibility()) continue;
      const t = n.textContent!.trim();
      if (t) out.push(t);
    }
    for (const el of root.querySelectorAll('[aria-label], [title], [placeholder], img[alt]')) {
      if (el.closest(CONTENT) && !el.matches('.dp-pdf__page, .dp-docx__page')) continue;
      for (const a of ['aria-label', 'title', 'placeholder', 'alt']) {
        const v = el.getAttribute(a)?.trim();
        if (v && v !== fileName) out.push(`${a}=${v}`);
      }
    }
    // Strings with words in them must be translated (bare numbers, symbols and file names are fine).
    return out.filter((s) => /[A-Za-z]{3,}/.test(s) && !s.includes('⟦') && !s.includes(fileName));
  }, fileName);
}

for (const file of samples) {
  test(`pseudo-locale covers all UI text · ${file}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'chromium', 'text coverage does not depend on the engine');
    await open(page, file, '&lang=pseudo');
    // Open the side panel where there is one, so its text is checked too.
    const toggle = page.locator('.dp-toolbar button[aria-pressed]').first();
    if ((await toggle.count()) && (await toggle.getAttribute('aria-label'))?.includes('Ŝîðé')) await toggle.click();
    expect(await uiStrings(page, file)).toEqual([]);
  });
}

test('right-to-left UI mirrors the controls but not the document', async ({ page }) => {
  await open(page, 'report.pdf', '&lang=pseudo-rtl');
  await expect(page.locator('.dp-root')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('.dp-body')).toHaveAttribute('dir', 'ltr');
  // The file name sits at the right end of the toolbar, the actions at the left.
  const toolbar = await page.locator('.dp-toolbar').boundingBox();
  const name = await page.locator('.dp-toolbar__name').boundingBox();
  const actions = await page.locator('.dp-toolbar__actions').boundingBox();
  expect(name!.x).toBeGreaterThan(toolbar!.x + toolbar!.width / 2);
  expect(actions!.x + actions!.width).toBeLessThan(toolbar!.x + toolbar!.width / 2);
  // The side panel opens on the right.
  await page.locator('.dp-toolbar button[aria-pressed]').first().click();
  const side = await page.locator('.dp-sidebar').boundingBox();
  const body = await page.locator('.dp-body').boundingBox();
  expect(side!.x).toBeGreaterThan(body!.x);
});

test('a locale sets direction, language and number formatting', async ({ page }) => {
  await open(page, 'report.pdf', '&locale=ar-EG');
  await expect(page.locator('.dp-root')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('.dp-root')).toHaveAttribute('lang', 'ar-EG');
  // Page count and zoom use the locale's digits; the English messages are kept (none were given).
  await expect(page.locator('.dp-toolbar__meta')).toHaveText('of ٢');
  // Typing the locale's digits into the page box works.
  await page.locator('.dp-toolbar__page-input').fill('٢');
  await page.keyboard.press('Enter');
  await expect(page.locator('.dp-root > .dp-main > [role="status"]')).toHaveText('Page 2 of 2');
});

test('files inside an archive speak the outer viewer’s language', async ({ page }) => {
  await open(page, 'archive.zip', '&lang=pseudo-rtl');
  const nested = page.locator('.dp-zip__viewer');
  await expect(nested).toHaveAttribute('dir', 'rtl');
  await expect(nested.locator('.dp-toolbar').first()).toHaveAttribute('aria-label', /\u202E/);
});
