import { expect, test, type Page } from './fixtures/test';
import { waitForStable } from './fixtures/settle';

/** Large workbooks: rows are windowed; frozen rows, keyboard, search and copy still cover the sheet. */

async function open(page: Page, file: string) {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
  await page.waitForFunction(() => !!document.querySelector('.dp-xl__grid td'), null, { timeout: 30_000 });
  await waitForStable(page);
}

const rowsInDom = (page: Page) => page.evaluate(() => document.querySelectorAll('.dp-xl__grid tbody tr[data-row]').length);

test('100,000-row sheet: only nearby rows are in the DOM, the frozen header stays', async ({ page }) => {
  await open(page, 'large.xlsx');
  expect(await rowsInDom(page)).toBeLessThanOrEqual(500);
  await expect(page.locator('.dp-xl__truncated')).toHaveCount(0);

  // Scroll deep: rows there mount, the header row (frozen) is still at the top.
  await page.evaluate(() => {
    const s = document.querySelector('.dp-xl__scroll')!;
    s.scrollTop = s.scrollHeight / 2;
  });
  await expect.poll(() => page.evaluate(() => {
    const s = document.querySelector('.dp-xl__scroll')!.getBoundingClientRect();
    const cell = document.elementFromPoint(s.left + 120, s.top + s.height / 2)?.closest('td');
    return cell?.getAttribute('data-cell')?.split(',')[0] ?? null;
  })).not.toBeNull();
  const headerCell = page.locator('td[data-cell="0,1"]');
  await expect(headerCell).toHaveText('Customer');
  const hb = await headerCell.boundingBox();
  const sb = await page.locator('.dp-xl__scroll').boundingBox();
  expect(hb!.y - sb!.y).toBeLessThan(30);
  expect(await rowsInDom(page)).toBeLessThanOrEqual(600);
});

test('keyboard reaches the last row; search finds a cell far down', async ({ page }) => {
  await open(page, 'large.xlsx');
  await page.locator('td[data-cell="1,0"]').click();
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await expect(page.getByRole('combobox', { name: 'Name box' })).toHaveValue('A100001');
  await expect(page.locator('td[data-cell="100000,0"]')).toBeVisible();

  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('Wilhelmina Wombat');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 20_000 });
  await expect(page.locator('td', { hasText: 'Wilhelmina Wombat' })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('td', { hasText: 'Wilhelmina Wombat' })).toHaveAttribute('data-cell', '87654,1');
});

test('copying a range copies rows that are not mounted', async ({ page }) => {
  await open(page, 'large.xlsx');
  await page.locator('.dp-xl__colhead').first().click({ position: { x: 10, y: 8 } });
  const text = await page.evaluate(() => {
    const data = new DataTransfer();
    const ev = new ClipboardEvent('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'clipboardData', { value: data });
    (document.activeElement ?? document.body).dispatchEvent(ev);
    return data.getData('text/plain');
  });
  const lines = text.split('\r\n');
  expect(lines[0]).toBe('Order');
  expect(lines[100000]).toBe('100000');
});
