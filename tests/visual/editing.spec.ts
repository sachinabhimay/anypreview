import { expect, test, type Page } from '@playwright/test';

/**
 * Editing (E0): mode, undo/redo, saving and its status, errors, autosave and the leave guard, through
 * the demo's line editor for plain-text files (apps/demo/src/LinesEditor.tsx).
 */

async function open(page: Page, query = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/notes.txt')}&theme=light&toolbar=1&edit=lines${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await expect(page.locator('.lines-editor')).toBeVisible();
}
const saved = (page: Page) => page.evaluate(() => window.__edit.saved);
const status = (page: Page) => page.locator('.dp-toolbar__status');
const line1 = (page: Page) => page.getByRole('textbox', { name: 'Line 1', exact: true });

test('opens in Viewing mode; Editing makes the document editable', async ({ page }) => {
  await open(page);
  const mode = page.getByRole('combobox', { name: 'Mode' });
  await expect(mode).toHaveValue('view');
  await expect(line1(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);

  await mode.selectOption('edit');
  await expect(line1(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('edits show as unsaved; undo returns to clean; redo and save', async ({ page }) => {
  await open(page, '&mode=edit');
  await line1(page).fill('Edited title');
  await expect(status(page)).toHaveText('Unsaved changes');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(line1(page)).toHaveValue('Plain text sample');
  await expect(status(page)).toHaveText('');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(line1(page)).toHaveValue('Edited title');

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(status(page)).toHaveText('Saved');
  expect((await saved(page))[0]).toMatch(/^Edited title\n=+\n/);
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
  const statuses = await page.evaluate(() => window.__edit.statuses);
  expect(statuses).toEqual(expect.arrayContaining(['unsaved', 'clean', 'saving', 'saved']));
  expect(await page.evaluate(() => window.__edit.changes)).toEqual(['edit:1', 'undo:1', 'redo:1']);
});

test('keyboard: undo, both redo shortcuts and save, only while editing', async ({ page }) => {
  await open(page, '&mode=edit');
  await line1(page).fill('One');
  // Shortcuts act on the document, not inside a text field (which keeps its own undo).
  await page.locator('.dp-body').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(line1(page)).toHaveValue('Plain text sample');
  await page.keyboard.press('ControlOrMeta+y');
  await expect(line1(page)).toHaveValue('One');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(line1(page)).toHaveValue('One');

  await page.keyboard.press('ControlOrMeta+s');
  await expect(status(page)).toHaveText('Saved');
  expect(await saved(page)).toHaveLength(1);

  // In Viewing mode the keys are left alone.
  await page.getByRole('combobox', { name: 'Mode' }).selectOption('view');
  await page.locator('.dp-body').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.lines-editor li').first()).toHaveText('One');
});

test('a failed save keeps the changes, shows a banner, and Retry saves', async ({ page }) => {
  await open(page, '&mode=edit&save=fail');
  await line1(page).fill('Offline edit');
  await page.getByRole('button', { name: 'Save' }).click();
  const banner = page.getByRole('alert');
  await expect(banner).toContainText("Couldn't save your changes. The server is not reachable.");
  await expect(status(page)).toHaveText("Couldn't save");

  await page.evaluate(() => (window.__edit.failSaves = 0));
  await banner.getByRole('button', { name: 'Retry' }).click();
  await expect(status(page)).toHaveText('Saved');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect((await saved(page))[0]).toMatch(/^Offline edit/);
});

test('the banner can be dismissed', async ({ page }) => {
  await open(page, '&mode=edit&save=fail');
  await line1(page).fill('x');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('alert').getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(status(page)).toHaveText("Couldn't save");
});

test('debounced autosave hands the file to onSave after a quiet spell', async ({ page }) => {
  await open(page, '&mode=edit&autosave=debounced');
  await line1(page).fill('Autosaved');
  await expect(status(page)).toHaveText('Unsaved changes');
  await expect(status(page)).toHaveText('Saved', { timeout: 5000 });
  expect((await saved(page)).length).toBe(1);
});

test('autosave retries a failed save after a pause', async ({ page }) => {
  await open(page, '&mode=edit&autosave=immediate&save=fail');
  await page.evaluate(() => (window.__edit.failSaves = 1));
  await line1(page).fill('Retry me');
  await expect(status(page)).toHaveText("Couldn't save");
  // The retry comes 2 s later and succeeds.
  await expect(status(page)).toHaveText('Saved', { timeout: 6000 });
  expect(await saved(page)).toEqual([expect.stringMatching(/^Retry me/)]);
});

test('without onSave, saving downloads the edited file', async ({ page }) => {
  await open(page, '&mode=edit&save=download');
  await line1(page).fill('Downloaded');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('notes.txt');
  await expect(status(page)).toHaveText('Saved');
});

test('the leave guard asks only while there are unsaved changes', async ({ page }) => {
  await open(page, '&mode=edit&leave=1');
  const dialogs: string[] = [];
  page.on('dialog', (d) => {
    dialogs.push(d.type());
    void d.dismiss();
  });
  await line1(page).fill('Unsaved');
  await page.locator('.dp-body').click({ position: { x: 5, y: 5 } }); // user activation for beforeunload
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => dialogs).toEqual(['beforeunload']);
});
