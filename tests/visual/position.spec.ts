import { expect, test, type Page } from '@playwright/test';

/** Remember position: reopening a document (a reload, same storage) returns to where the reader was. */

async function open(page: Page, file: string, extra = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&remember=1${extra}`);
  await ready(page);
}

/** Reopen the same document: a reload, so storage is kept. */
async function reopen(page: Page) {
  await page.reload();
  await ready(page);
}

async function ready(page: Page) {
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await page.waitForFunction(() => !document.querySelector('.dp-spinner') && !/Preparing viewer/.test(document.querySelector('.dp-body')?.textContent ?? ''), null, { timeout: 25_000 });
  // Let late content (syntax highlighting, fonts) settle before the test scrolls.
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
}

/** Wait until the body's scroll position stops changing (a restore has run). */
async function settledScroll(page: Page) {
  let last = -1;
  for (let i = 0; i < 40; i++) {
    const now = await page.evaluate(() => document.querySelector('.dp-body')!.scrollTop);
    if (now === last && now > 0) return now;
    last = now;
    await page.waitForTimeout(250);
  }
  return last;
}

test('PDF: page, position on the page and zoom come back', async ({ page }) => {
  await open(page, 'report.pdf', '&toolbar=1');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.waitForTimeout(800);
  const zoomBefore = await page.locator('.dp-toolbar select').inputValue();
  // Scroll 40% of the way into page 2.
  const target = await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>('.dp-body')!;
    const p2 = document.querySelectorAll<HTMLElement>('.dp-pdf__page')[1]!;
    const r = p2.getBoundingClientRect();
    body.scrollTop += r.top - body.getBoundingClientRect().top + r.height * 0.4;
    return body.scrollTop;
  });
  await page.waitForTimeout(700);

  await reopen(page);
  const restored = await settledScroll(page);
  expect(Math.abs(restored - target)).toBeLessThan(6);
  await expect(page.locator('.dp-toolbar select')).toHaveValue(zoomBefore);
  await expect(page.getByRole('textbox', { name: /page/i }).or(page.locator('.dp-toolbar input')).first()).toHaveValue('2');
});

test('Markdown: scroll position comes back', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 320 });
  await open(page, 'README.md');
  const target = await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>('.dp-body')!;
    body.scrollTop = Math.round((body.scrollHeight - body.clientHeight) * 0.6);
    return body.scrollTop;
  });
  expect(target).toBeGreaterThan(50);
  await page.waitForTimeout(700);
  await reopen(page);
  expect(Math.abs((await settledScroll(page)) - target)).toBeLessThan(3);
});

test('Spreadsheet: the sheet comes back', async ({ page }) => {
  await open(page, 'budget.xlsx');
  await page.getByRole('tab', { name: 'Data' }).click();
  await page.waitForTimeout(700);
  await reopen(page);
  await expect(page.getByRole('tab', { name: 'Data' })).toHaveAttribute('aria-selected', 'true');
});

test('nothing is restored when remembering is off', async ({ page }) => {
  await open(page, 'report.pdf');
  await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>('.dp-body')!;
    body.scrollTop = 600;
  });
  await page.waitForTimeout(700);
  // Same storage, but the viewer is not asked to remember: starts at the top.
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/report.pdf')}&theme=light`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded');
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => document.querySelector('.dp-body')!.scrollTop)).toBe(0);
});

test('corrupt or hostile stored data is ignored', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/harness.html');
  // A fingerprint-shaped key with nonsense values, plus junk entries, under the key used before
  // the rename (it is moved to the new key on first read).
  await page.evaluate(() =>
    localStorage.setItem(
      'doc-preview:positions',
      JSON.stringify({ x: 'junk', y: null, z: { page: -4, scroll: 7, zoom: 'huge', rotation: 45, t: 'now' } }),
    ),
  );
  await open(page, 'report.pdf');
  await page.waitForTimeout(1200);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => document.querySelector('.dp-body')!.scrollTop)).toBe(0);
  // Saving afterwards still works and keeps the store a plain object.
  await page.evaluate(() => (document.querySelector('.dp-body')!.scrollTop = 400));
  await page.waitForTimeout(800);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('anypreview:positions') ?? '{}') as Record<string, unknown>);
  // Junk entries are dropped on save; the malformed-but-object entry has no valid time either.
  expect(Object.keys(stored)).toHaveLength(1);
  expect(Object.values(stored)[0]).toMatchObject({ page: 1, zoom: 'auto', rotation: 0 });
});
