import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from './fixtures/test';
import { WorkbookBuilder } from './fixtures/xlsx';
import { biff, labelSst, number, R, rk, u16, xlsFile } from '../../packages/core/test/xls-builder';

/**
 * Excel 97–2003 (.xls, BIFF8) is read by our own parser into the workbook model and drawn by the
 * Excel renderer (XLS1): tabs, cells, formats, merges, frozen panes, links, notes, the formula bar,
 * selection figures, Go To, search and cell citations work as they do for .xlsx. The demo sample is
 * LibreOffice's conversion of budget.xlsx (see apps/demo/scripts/make-samples.mjs). DOM assertions.
 */

test.use({ viewport: { width: 1280, height: 900 } });

async function open(page: Page, url: string, query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(url)}&theme=light${query}`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp)).toMatchObject({ status: 'loaded', kind: 'xls' });
  await expect(page.locator('.dp-xl table')).toBeVisible();
}

/** The cell at row and column (0-based). */
const cell = (page: Page, row: number, col: number) => page.locator(`.dp-xl td[data-cell="${row},${col}"]`);
const tabs = (page: Page) => page.getByRole('tab');
const nameBox = (page: Page) => page.getByRole('combobox', { name: 'Name box' });
/** The formula bar's value (read-only when viewing). */
const bar = (page: Page) => page.locator('.dp-xl__formula .dp-xl__value');

test('the .xls sample shows its visible sheets with formatted values, merges, links and notes', async ({ page }) => {
  await open(page, '/samples/budget.xls');
  await expect(page.locator('.dp-message--error')).toHaveCount(0);
  // "Secret" is hidden: no tab.
  await expect(tabs(page)).toHaveText(['Summary', 'Data', 'Formats', 'Rules', 'Cost mix']);
  await expect(cell(page, 0, 0)).toHaveText('Quarterly budget');
  // A1:E1 is merged into one cell.
  await expect(cell(page, 0, 0)).toHaveAttribute('colspan', '5');
  await expect(cell(page, 0, 1)).toHaveCount(0);
  // Formulas show their cached results, formatted.
  await expect(cell(page, 3, 4)).toHaveText('34.1%');
  await expect(cell(page, 9, 0)).toHaveText('Total');
  await expect(cell(page, 13, 0).getByRole('link')).toHaveAttribute('href', 'https://example.com/');

  await tabs(page).filter({ hasText: 'Data' }).click();
  await expect(cell(page, 1, 1)).toHaveText('Widget A0');
  await expect(cell(page, 2, 5)).toHaveText('TRUE');
  await expect(cell(page, 1, 6)).toHaveText('2026-01-01');

  // Notes mark their cells and open on hover.
  await tabs(page).filter({ hasText: 'Rules' }).click();
  await expect(page.locator('td.dp-xl__hasnote')).toHaveCount(2);
  await cell(page, 0, 0).hover();
  await expect(page.locator('.dp-xl__comment')).toContainText('Regions repeat on purpose');
});

test('the formula bar shows a formula’s text; selection figures and Go To work (read-only Excel behaviour)', async ({ page }) => {
  await open(page, '/samples/budget.xls', '&toolbar=1');
  await cell(page, 3, 3).click();
  await expect(bar(page)).toHaveText('=B4-C4');
  await cell(page, 9, 1).click();
  await expect(bar(page)).toHaveText('=SUM(B4:B9)');

  // Data!C2:C4 = 0, 37, 74.
  await tabs(page).filter({ hasText: 'Data' }).click();
  await cell(page, 1, 2).click();
  await cell(page, 3, 2).click({ modifiers: ['Shift'] });
  await expect(page.locator('.dp-xl__status .dp-xl__stat')).toHaveText(['Average: 37', 'Count: 3', 'Sum: 111']);

  // Go To another sheet's cell from the name box.
  await nameBox(page).click();
  await nameBox(page).fill('Summary!G4');
  await nameBox(page).press('Enter');
  await expect(tabs(page).filter({ hasText: 'Summary' })).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 3, 6)).toHaveClass(/dp-xl__sel/);
});

test('search and cell citations find text in the .xls', async ({ page }) => {
  await open(page, '/samples/budget.xls', '&toolbar=1&cite=panel');
  await page.getByRole('button', { name: 'Find in document' }).click();
  // Search looks through the sheet on screen, as for .xlsx.
  await page.locator('.dp-search__input').fill('Spills');
  await expect(page.locator('.dp-search__status')).toHaveText(/^1 of \d+$/, { timeout: 15_000 });

  await expect.poll(() => page.evaluate(() => !!window.__cite.handle()), { timeout: 20_000 }).toBe(true);
  const list: Citation[] = [
    { id: 'cells', target: { type: 'cells', sheet: 'Data', range: 'B2:C3' } },
    { id: 'quote', target: { type: 'quote', quote: 'Quarterly budget' } },
  ];
  const before = await page.evaluate(() => window.__cite.resolved.length);
  await page.evaluate((l) => window.__cite.handle()!.citations.set(l as never), list);
  await page.waitForFunction((n) => window.__cite.resolved.length > n && window.__cite.resolved.at(-1)!.every((r) => r.status !== 'pending'), before, { timeout: 30_000 });
  const res = await page.evaluate(() => window.__cite.resolved.at(-1)!);
  expect(res.map((r) => [r.id, r.status, r.page])).toEqual([
    ['cells', 'found', 2],
    ['quote', 'found', 1],
  ]);
});

/** Serves `bytes` at a made-up URL, opens it, and returns the ms from the file's arrival to its first cell on screen. */
async function firstScreen(page: Page, bytes: Uint8Array, ext: 'xls' | 'xlsx'): Promise<number> {
  const url = `/__built__/big-${Date.now()}.${ext}`;
  const type = ext === 'xls' ? 'application/vnd.ms-excel' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  await page.route(`**${url}`, (route) => route.fulfill({ status: 200, body: Buffer.from(bytes), contentType: type }));
  await page.goto(`/harness.html?file=${encodeURIComponent(url)}&theme=light&toolbar=1`);
  return page.evaluate(async (path) => {
    while (!document.querySelector('.dp-xl td[data-cell="0,0"]')) await new Promise((r) => setTimeout(r, 10));
    const shown = performance.now();
    const entry = performance.getEntriesByType('resource').find((e) => e.name.includes(path)) as PerformanceResourceTiming | undefined;
    return shown - (entry?.responseEnd ?? 0);
  }, url);
}

test('a 65,536-row sheet shows its first screen as fast as the same .xlsx, under a second, and scrolls to the last row', async ({ page }) => {
  const labels = ['north', 'south', 'east'];
  const records: Uint8Array[] = [];
  for (let r = 0; r < 65536; r++) records.push(rk(r, 0, r + 1), labelSst(r, 1, r % 3), number(r, 2, (r + 1) / 4));
  const xls = xlsFile({ sheets: [{ name: 'Big', records: [biff(R.defColWidth, u16(10)), ...records] }], strings: labels });
  const book = new WorkbookBuilder();
  const sheet = book.sheet('Big');
  for (let r = 1; r <= 65536; r++) sheet.row(`A${r}`, [r, labels[(r - 1) % 3]!, r / 4]);

  const xlsx = book.build();
  // X-6: as fast as an .xlsx of the same size. N-3: under a second (here ~0.6 s); CI's shared
  // runners take about twice as long for both formats, so there it gets more room.
  const limit = process.env.CI ? 2500 : 1000;
  // Both go through the parse worker (over 512 KB). Always five runs of each, in turn: their medians
  // are compared, so a format that is slow most of the time fails and a busy machine slows both
  // alike. The time limit is on the best run: other work on the machine only ever adds time.
  const xlsxMs: number[] = [];
  const xlsMs: number[] = [];
  for (let run = 0; run < 5; run++) {
    xlsxMs.push(await firstScreen(page, xlsx, 'xlsx'));
    xlsMs.push(await firstScreen(page, xls, 'xls'));
  }
  const median = (ms: number[]) => ms.toSorted((a, b) => a - b)[Math.floor(ms.length / 2)]!;
  const list = (ms: number[]) => ms.map(Math.round).join(', ');
  test.info().annotations.push({ type: 'first screen', description: `xls ${list(xlsMs)} ms; xlsx ${list(xlsxMs)} ms` });
  expect(median(xlsMs), `xls ${list(xlsMs)} ms; xlsx ${list(xlsxMs)} ms`).toBeLessThan(median(xlsxMs) * 1.25 + 100);
  expect(Math.min(...xlsMs)).toBeLessThan(limit);
  await expect(cell(page, 0, 1)).toHaveText('north');

  await nameBox(page).click();
  await nameBox(page).fill('C65536');
  await nameBox(page).press('Enter');
  await expect(cell(page, 65535, 2)).toHaveText('16384');
  await expect(cell(page, 65535, 1)).toHaveText('north');
});

/** Apache POI's .xls test files, when the corpus has been fetched (npm run corpus:fetch). */
const root = join(import.meta.dirname, '../..');
/** Shown as messages instead of sheets: tests/visual/legacy-office.spec.ts covers them. */
const NOT_SHOWN = new Set(['poi/testEXCEL_95.xls', 'poi/password.xls', 'poi/xor-encryption-abc.xls']);
const corpus = (JSON.parse(readFileSync(join(root, 'corpus/manifest.json'), 'utf8')) as { files: Array<{ file: string; format: string; tier: string }> }).files.filter(
  (f) => f.format === 'xls' && f.tier === 'feature' && !NOT_SHOWN.has(f.file) && existsSync(join(root, 'corpus/files', f.file)),
);

test.describe('POI .xls files', () => {
  test.skip(corpus.length === 0, 'corpus not fetched');
  for (const f of corpus) {
    test(`${f.file} renders as a sheet`, async ({ page }) => {
      await open(page, `/corpus/${f.file}`);
      await expect(tabs(page).first()).toBeVisible();
      await expect(page.locator('.dp-message--error')).toHaveCount(0);
    });
  }

  test('a hidden sheet has no tab', async ({ page }) => {
    test.skip(!corpus.some((f) => f.file === 'poi/TwoSheetsOneHidden.xls'));
    await open(page, '/corpus/poi/TwoSheetsOneHidden.xls');
    await expect(tabs(page)).toHaveText(['Sheet2']);
    await expect(cell(page, 0, 0)).toHaveText('Sheet2A1');
  });

  test('frozen rows and columns stick', async ({ page }) => {
    test.skip(!corpus.some((f) => f.file === 'poi/ContinueRecordProblem.xls'));
    await open(page, '/corpus/poi/ContinueRecordProblem.xls');
    // Frozen at 3 rows and 8 columns: A1 sticks, a cell below and right of the pane doesn't.
    await expect.poll(() => cell(page, 0, 0).evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
    await expect.poll(() => cell(page, 2, 0).evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
  });

  test('dates, formulas, links and notes come through', async ({ page }) => {
    test.skip(!corpus.some((f) => f.file === 'poi/DateFormats.xls'));
    await open(page, '/corpus/poi/DateFormats.xls');
    await expect(cell(page, 1, 1)).toHaveText('8/10/07');
    await open(page, '/corpus/poi/SimpleWithFormula.xls', '&toolbar=1');
    await cell(page, 2, 0).click();
    await expect(bar(page)).toHaveText('=CONCATENATE(A1,A2)');
    await open(page, '/corpus/poi/WithHyperlink.xls');
    await expect(cell(page, 4, 0).getByRole('link')).toHaveAttribute('href', 'http://poi.apache.org/');
    await open(page, '/corpus/poi/SimpleWithComments.xls');
    await expect(page.locator('td.dp-xl__hasnote')).toHaveCount(3);
  });
});
