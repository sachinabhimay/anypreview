import { expect, test, type Page } from '@playwright/test';

/**
 * The playground's layout: the sample gallery, the settings tabs (kept in the URL), the settings
 * sheet on phones, the drop hint and overlay, and the column that can be hidden on wide screens.
 * Checked through roles, the URL and positions, not screenshots.
 */

const controls = (page: Page) => page.getByRole('complementary', { name: 'Playground controls' });
const gallery = (page: Page) => controls(page).getByRole('group', { name: 'Samples' });
const viewer = (page: Page) => page.locator('.dp-root');

test.describe('wide screens', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('the gallery shows every format group, marks the open sample and keeps the pick in the URL', async ({ page }) => {
    await page.goto('/playground?sample=report.pdf');
    await expect(controls(page).getByRole('tab', { name: 'Document' })).toHaveAttribute('aria-selected', 'true');
    for (const group of ['Word', 'Excel', 'PowerPoint', 'Office 97–2003', 'PDF', 'Images']) await expect(gallery(page).getByRole('heading', { name: group, exact: true })).toBeVisible();
    await expect(gallery(page).getByRole('button', { pressed: true })).toHaveAttribute('data-sample', 'report.pdf');
    // The Office 97–2003 samples are there, with their notes.
    const legacy = gallery(page).getByRole('region', { name: 'Office 97–2003' });
    await expect(legacy.getByRole('button')).toHaveCount(3);
    await expect(legacy.getByRole('button', { name: /Excel 97 \(XLS\)/ })).toContainText('saved by LibreOffice');
    await legacy.getByRole('button', { name: /Word 97 \(DOC\)/ }).click();
    await expect(page).toHaveURL(/[?&]sample=report\.doc(&|$)/);
    await expect(gallery(page).getByRole('button', { pressed: true })).toHaveAttribute('data-sample', 'report.doc');
    await expect(viewer(page)).toContainText('Project Phoenix', { timeout: 30_000 });
  });

  test('each settings tab is one click away, and the open tab is in the URL', async ({ page }) => {
    await page.goto('/playground?sample=report.pdf&panel=options');
    const tabs = controls(page).getByRole('tablist', { name: 'Settings' });
    await expect(tabs.getByRole('tab')).toHaveText(['Document', 'Options', 'Editing', 'Citations', 'Code']);
    await expect(tabs.getByRole('tab', { name: 'Options' })).toHaveAttribute('aria-selected', 'true');
    await expect(controls(page).getByRole('switch', { name: 'Toolbar' })).toBeVisible();
    await tabs.getByRole('tab', { name: 'Code' }).click();
    await expect(page).toHaveURL(/[?&]panel=code/);
    await expect(controls(page).locator('pre')).toContainText('source="/files/report.pdf"');
    await page.reload();
    await expect(tabs.getByRole('tab', { name: 'Code' })).toHaveAttribute('aria-selected', 'true');
    // Back to the first tab: the URL drops the parameter.
    await tabs.getByRole('tab', { name: 'Document' }).click();
    await expect(page).not.toHaveURL(/panel=/);
    await expect(page).toHaveURL(/sample=report\.pdf/);
  });

  test('a hint says files can be dropped, and dropping one shows the overlay and opens it', async ({ page }) => {
    await page.goto('/playground?sample=report.pdf');
    await expect(viewer(page)).toContainText('Rendered in your browser', { timeout: 30_000 });
    await expect(page.locator('[data-drop-hint]')).toContainText('Drop a file to preview it');
    // Drag events built in the page (Playwright's dispatchEvent with a DataTransfer handle crashes Firefox).
    const drag = (type: 'dragover' | 'drop') =>
      page.evaluate((type) => {
        const dt = new DataTransfer();
        dt.items.add(new File(['name,city\nAda,London\n'], 'dropped-people.csv', { type: 'text/csv' }));
        document.querySelector('section[aria-label="Viewer"]')!.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
      }, type);
    await drag('dragover');
    const overlay = page.locator('[data-drop-overlay]');
    await expect(overlay).toContainText('Drop to preview');
    // The overlay covers the viewer.
    const o = (await overlay.boundingBox())!;
    const v = (await viewer(page).boundingBox())!;
    expect(o.width).toBeGreaterThanOrEqual(v.width - 2);
    expect(o.height).toBeGreaterThanOrEqual(v.height - 2);
    await drag('drop');
    await expect(overlay).toHaveCount(0);
    await expect(page.locator('.dp-toolbar__name')).toHaveAttribute('title', 'dropped-people.csv');
    await expect(viewer(page)).toContainText('London', { timeout: 30_000 });
  });

  test('the settings column can be hidden, and stays hidden on the next visit', async ({ page }) => {
    await page.goto('/playground?sample=report.pdf');
    const before = (await page.getByRole('region', { name: 'Viewer', exact: true }).boundingBox())!;
    await controls(page).getByRole('button', { name: 'Hide settings' }).click();
    await expect(controls(page)).toBeHidden();
    const show = page.getByRole('button', { name: 'Show settings' });
    await expect(show).toBeFocused();
    const after = (await page.getByRole('region', { name: 'Viewer', exact: true }).boundingBox())!;
    expect(after.width).toBeGreaterThan(before.width + 250);
    await page.reload();
    await expect(show).toBeVisible();
    await expect(controls(page)).toBeHidden();
    // A tab's button in the rail opens the column on that tab.
    await page.getByRole('button', { name: 'Show Citations' }).click();
    await expect(controls(page).getByRole('tab', { name: 'Citations' })).toHaveAttribute('aria-selected', 'true');
    await expect(controls(page).getByRole('button', { name: 'Hide settings' })).toBeFocused();
    await page.reload();
    await expect(controls(page)).toBeVisible();
  });
});

test.describe('phones', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
  });

  test('the document comes first, and the settings open in a sheet', async ({ page }) => {
    await page.goto('/playground?sample=report.pdf');
    await expect(viewer(page)).toContainText('Rendered in your browser', { timeout: 30_000 });
    // The viewer fills the first screen; the controls are not on the page until asked for.
    const box = (await viewer(page).boundingBox())!;
    expect(box.y).toBeLessThan(200);
    expect(box.height).toBeGreaterThan(450);
    await expect(controls(page)).toBeHidden();
    await expect(page.locator('[data-drop-hint]')).toBeHidden();

    const settings = page.getByRole('button', { name: 'Settings' });
    await settings.click();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('tab', { name: 'Document' })).toHaveAttribute('aria-selected', 'true');
    // Escape closes it and focus goes back to the button.
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(settings).toBeFocused();

    // Picking a sample closes the sheet and opens it.
    await settings.click();
    await sheet.getByRole('button', { name: /Excel 97 \(XLS\)/ }).click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/[?&]sample=budget\.xls/);
    await expect(page.locator('[data-playground-bar]')).toContainText('Excel 97 (XLS)');
  });
});
