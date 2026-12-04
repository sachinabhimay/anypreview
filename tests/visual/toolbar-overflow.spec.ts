import { expect, test, type Page } from '@playwright/test';

/** The toolbar stays on one line; what does not fit moves into the More menu (UX S6). */

async function open(page: Page, width: number, query = '&edit=1&mode=edit') {
  await page.setViewportSize({ width, height: 700 });
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/report.pdf')}&theme=light&toolbar=1${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await page.waitForFunction(() => document.querySelector('.dp-pdf__page')?.getAttribute('data-state') === 'drawn', null, { timeout: 25_000 });
}
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Document controls' });
const more = (page: Page) => bar(page).getByRole('button', { name: 'More' });

/** Every control in the toolbar sits on its first line and inside it. */
async function oneLine(page: Page) {
  return bar(page).evaluate((el) => {
    const box = el.getBoundingClientRect();
    return el.scrollWidth <= el.clientWidth + 1 && [...el.querySelectorAll<HTMLElement>('button, select, input')].every((c) => c.getBoundingClientRect().bottom <= box.bottom + 1);
  });
}

test('wide: everything fits, no More menu', async ({ page }) => {
  await open(page, 1500);
  await expect(more(page)).toHaveCount(0);
  expect(await oneLine(page)).toBe(true);
});

test('medium: one line, mode and Save stay, the rest moves into More', async ({ page }) => {
  await open(page, 800);
  expect(await oneLine(page)).toBe(true);
  await expect(bar(page).getByRole('combobox', { name: 'Mode' })).toBeVisible();
  await expect(bar(page).getByRole('button', { name: 'Save' })).toBeVisible();
  await expect(more(page)).toBeVisible();
  await more(page).click();
  const menu = page.getByRole('menu', { name: 'More' });
  await expect(menu.getByRole('menuitem', { name: 'Print' })).toBeVisible();
  // A menu item does what its button does: Rotate turns the page (portrait to landscape).
  const size = () => page.locator('.dp-pdf__page').first().evaluate((el) => el.getBoundingClientRect().width > el.getBoundingClientRect().height);
  expect(await size()).toBe(false);
  await menu.getByRole('menuitem', { name: 'Rotate' }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(size).toBe(true);
});

test('the menu works from the keyboard', async ({ page }) => {
  await open(page, 800);
  await more(page).focus();
  await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'More' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem').nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(more(page)).toBeFocused();
});

test('narrow: the tools are in the menu as a choice', async ({ page }) => {
  await open(page, 420);
  expect(await oneLine(page)).toBe(true);
  await expect(bar(page).getByRole('radiogroup', { name: 'Editing tools' })).toHaveCount(0);
  await more(page).click();
  const draw = page.getByRole('menuitemradio', { name: 'Draw' });
  await expect(page.getByRole('menuitemradio', { name: 'Select' })).toHaveAttribute('aria-checked', 'true');
  await draw.click();
  await expect(page.locator('.dp-pdf')).toHaveAttribute('data-tool', 'ink');
  await more(page).click();
  await expect(draw).toHaveAttribute('aria-checked', 'true');
});

test('growing the window brings items back out of the menu', async ({ page }) => {
  await open(page, 700);
  await expect(more(page)).toBeVisible();
  await page.setViewportSize({ width: 1500, height: 700 });
  await expect(more(page)).toHaveCount(0);
  await expect(bar(page).getByRole('button', { name: 'Print' })).toBeVisible();
});

test('a viewer without editing also keeps to one line', async ({ page }) => {
  await open(page, 480, '');
  expect(await oneLine(page)).toBe(true);
  await expect(more(page)).toBeVisible();
});
