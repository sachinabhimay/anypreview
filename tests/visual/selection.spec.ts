import { expect, test, type Page } from '@playwright/test';

/**
 * Copy and selection: spreadsheet ranges copy as TSV + HTML, and viewer chrome never ends up in
 * copied document text.
 */

async function open(page: Page, file: string) {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  // Renderers load lazily: wait until the spinner is gone and the content has settled.
  await page.waitForFunction(() => !document.querySelector('.dp-spinner') && !/Preparing viewer/.test(document.querySelector('.dp-body')?.textContent ?? ''), null, { timeout: 25_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
}

/** Fire a copy event at the focused element and return what the page put on the clipboard. */
async function copied(page: Page) {
  return page.evaluate(() => {
    const data = new DataTransfer();
    const ev = new ClipboardEvent('copy', { bubbles: true, cancelable: true });
    // Firefox ignores clipboardData in the event's init dictionary; attach it directly.
    Object.defineProperty(ev, 'clipboardData', { value: data });
    (document.activeElement ?? document.body).dispatchEvent(ev);
    return { text: data.getData('text/plain'), html: data.getData('text/html'), handled: ev.defaultPrevented };
  });
}

/** Text a user gets by selecting everything in the document area. */
async function selectAllText(page: Page) {
  return page.evaluate(() => {
    const sel = getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('.dp-body')!);
    sel.removeAllRanges();
    sel.addRange(range);
    const text = sel.toString();
    sel.removeAllRanges();
    return text;
  });
}

test('spreadsheet: drag selects a range and copies it as TSV and HTML', async ({ page }) => {
  await open(page, 'budget.xlsx');
  const a4 = page.locator('td[data-cell="3,0"]');
  const c5 = page.locator('td[data-cell="4,2"]');
  await a4.hover();
  await page.mouse.down();
  await c5.hover();
  await page.mouse.up();
  await expect(page.getByRole('combobox', { name: 'Name box' })).toHaveValue('A4');
  await expect(page.locator('.dp-xl__range')).toBeVisible();
  // A4:C5 is 6 cells; the active cell keeps its own outline.
  await expect(page.locator('td.dp-xl__inrange')).toHaveCount(5);

  const clip = await copied(page);
  expect(clip.handled).toBe(true);
  expect(clip.text).toBe('Jan 2026\t$48,200.00\t$31,750.50\r\nFeb 2026\t$51,900.00\t$33,120.00');
  expect(clip.html).toMatch(/^<table[^>]*><tr><td[^>]*>Jan 2026<\/td>/);
});

test('spreadsheet: keyboard moves and extends the selection', async ({ page }) => {
  await open(page, 'budget.xlsx');
  await page.locator('td[data-cell="3,0"]').click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(page.locator('td.dp-xl__inrange')).toHaveCount(3);
  expect((await copied(page)).text).toBe('Jan 2026\t$48,200.00\r\nFeb 2026\t$51,900.00');

  // Moving into the merged title lands on its top-left cell; moving right leaves the merge.
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('combobox', { name: 'Name box' })).toHaveValue('A1');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('combobox', { name: 'Name box' })).toHaveValue('F1');
});

test('spreadsheet: a column header selects the whole column, grown to the merges it crosses', async ({ page }) => {
  await open(page, 'budget.xlsx');
  await page.locator('.dp-xl__colhead').nth(1).click({ position: { x: 10, y: 8 } });
  await expect(page.getByRole('combobox', { name: 'Name box' })).toHaveValue('B1');
  // The title is merged across A1:E1, so column B's selection widens to A:E, as in Excel.
  await expect(page.locator('.dp-xl__colhead[data-active]')).toHaveCount(5);
  const rows = (await copied(page)).text.split('\r\n');
  expect(rows[0]).toBe('Quarterly budget\t\t\t\t');
  expect(rows[2]).toBe('Month\tRevenue\tCosts\tProfit\tMargin');
});

for (const [file, chrome] of [
  ['people.csv', ['rows ·', 'Delimiter', 'First row is header']],
  ['data.json', ['Expand all', '▾']],
  ['slides.pptx', ['Speaker notes', 'Present']],
  ['README.md', ['Preview\nSource']],
  ['app.ts', ['Wrap lines']],
] as const) {
  test(`copied text has no viewer chrome · ${file}`, async ({ page }) => {
    await open(page, file);
    const text = await selectAllText(page);
    expect(text.length).toBeGreaterThan(20);
    for (const c of chrome) expect(text).not.toContain(c);
  });
}

test('list markers copy with a tab, as from Word', async ({ page }) => {
  await open(page, 'report.docx');
  const text = await selectAllText(page);
  expect(text).toContain('•\tWord, Excel and PDF files now preview in the browser.');
});
