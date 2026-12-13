import { expect, test, type Page } from './fixtures/test';
import { WorkbookBuilder } from './fixtures/xlsx';
import { cell, openWorkbook } from './fixtures/xlsx-page';

/**
 * Excel's status bar and name box (X6), in workbooks built in the test: the figures Excel shows for
 * a selection (one range or several), and Go To from the name box (cells, ranges, other sheets,
 * defined names, mistakes).
 */

test.use({ viewport: { width: 1280, height: 900 } });

const nameBox = (page: Page) => page.getByRole('combobox', { name: 'Name box' });
/** The figures as shown, e.g. ["Average: 2", "Count: 4", "Sum: 6"]. */
const figures = (page: Page) => page.locator('.dp-xl__status .dp-xl__stat');
/** What screen readers hear, once the selection settles. */
const announced = (page: Page) => page.locator('.dp-xl__status').getByRole('status');
const grid = (page: Page) => page.getByRole('grid');

async function selectRange(page: Page, from: string, to: string) {
  await cell(page, from).click();
  await cell(page, to).click({ modifiers: ['Shift'] });
}

async function goTo(page: Page, text: string) {
  await nameBox(page).click();
  await nameBox(page).fill(text);
  await nameBox(page).press('Enter');
}

/** Sheet "Data": B2:B5 = 1, 2, 3, "x"; money in D2:D3; a date in F2:F3; an error in H3. */
function book() {
  const wb = new WorkbookBuilder();
  const s = wb.sheet('Data');
  s.set('B1', 'Values').set('B2', 1).set('B3', 2).set('B4', 3).set('B5', 'x');
  s.set('D2', 1.5, { numFmt: '"$"#,##0.00' }).set('D3', 2.25, { numFmt: '"$"#,##0.00' });
  s.set('F2', 45000, { numFmt: 14 }).set('F3', 45010, { numFmt: 14 });
  s.set('H2', 4).set('H3', { error: '#DIV/0!' });
  s.set('J2', true).set('J3', 5);
  const q = wb.sheet('Q1 data');
  q.set('A1', 'Q1');
  q.set('C30', 30);
  wb.name('Totals', 'Data!$B$2:$B$5');
  wb.name('Rate', '0.2');
  wb.name('Corner', "'Q1 data'!$C$30");
  wb.name('Here', 'Data!$H$2', { sheet: 'Data' });
  wb.name('_xlnm._FilterDatabase', 'Data!$A$1:$B$5', { sheet: 'Data', hidden: true });
  return wb.build();
}

test('shows Average, Count and Sum for B2:B5 = 1, 2, 3, "x" (acceptance 6), and nothing for one cell', async ({ page }) => {
  await openWorkbook(page, book());
  await expect(figures(page)).toHaveCount(0);
  await selectRange(page, 'B2', 'B5');
  await expect(figures(page)).toHaveText(['Average: 2', 'Count: 4', 'Sum: 6']);
  await expect(page.locator('.dp-xl__status')).toHaveText(/Average: 2\s*Count: 4\s*Sum: 6/);
  // Announced politely once the selection rests.
  await expect(announced(page)).toHaveAttribute('aria-live', 'polite');
  await expect(announced(page)).toHaveText('Average: 2, Count: 4, Sum: 6');

  await cell(page, 'B3').click();
  await expect(figures(page)).toHaveCount(0);
  await expect(announced(page)).toHaveText('');
});

test('follows the keyboard, and only announces once the selection rests', async ({ page }) => {
  await openWorkbook(page, book());
  await cell(page, 'B2').click();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(figures(page)).toHaveText(['Average: 1.5', 'Count: 2', 'Sum: 3']);
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  // Shown at once; the live region waits for the selection to rest, then says the last figures only.
  await expect(figures(page)).toHaveText(['Average: 2', 'Count: 4', 'Sum: 6']);
  await expect(announced(page)).toHaveText('Average: 2, Count: 4, Sum: 6');
});

test('uses the cells’ number formats, ignores text and booleans, and shows only Count with an error', async ({ page }) => {
  await openWorkbook(page, book());
  await selectRange(page, 'D2', 'D3');
  await expect(figures(page)).toHaveText(['Average: $1.88', 'Count: 2', 'Sum: $3.75']);
  await selectRange(page, 'F2', 'F3');
  await expect(figures(page)).toHaveText(['Average: 3/20/2023', 'Count: 2', 'Sum: 6/8/2146']);
  // TRUE counts but is not a number.
  await selectRange(page, 'J2', 'J3');
  await expect(figures(page)).toHaveText(['Average: 5', 'Count: 2', 'Sum: 5']);
  await selectRange(page, 'H2', 'H3');
  await expect(figures(page)).toHaveText(['Count: 2']);
  // A header and blanks: Count of filled cells only.
  await selectRange(page, 'A1', 'C3');
  await expect(figures(page)).toHaveText(['Average: 1.5', 'Count: 3', 'Sum: 3']);
});

test('the status bar menu picks Numerical Count, Min and Max, with the keyboard too', async ({ page }) => {
  await openWorkbook(page, book());
  await selectRange(page, 'B1', 'B5');
  const more = page.getByRole('button', { name: 'Status bar figures' });
  await more.click();
  const menu = page.getByRole('menu', { name: 'Status bar figures' });
  await expect(menu.getByRole('menuitemcheckbox')).toHaveText(['Average', 'Count', 'Numerical Count', 'Min', 'Max', 'Sum'].map((t) => new RegExp(`${t}$`)));
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Sum' })).toHaveAttribute('aria-checked', 'true');
  await menu.getByRole('menuitemcheckbox', { name: 'Numerical Count' }).click();
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Numerical Count' })).toHaveAttribute('aria-checked', 'true');
  // Keyboard: Min is next; Enter toggles it, Escape closes and returns to the button.
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Min' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  await expect(figures(page)).toHaveText(['Average: 2', 'Count: 5', 'Numerical Count: 3', 'Min: 1', 'Max: 3', 'Sum: 6']);
});

test('adds up every range of a multi-range selection (Ctrl/Cmd+click)', async ({ page }) => {
  await openWorkbook(page, book());
  await selectRange(page, 'B2', 'B4');
  await cell(page, 'H2').click({ modifiers: ['ControlOrMeta'] });
  await expect(figures(page)).toHaveText(['Average: 2.5', 'Count: 4', 'Sum: 10']);
  // Both ranges look selected; the new active cell is H2.
  await expect(cell(page, 'B3')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'H2')).toHaveAttribute('aria-selected', 'true');
  await expect(nameBox(page)).toHaveValue('H2');
  // A plain click starts over.
  await cell(page, 'B3').click();
  await expect(cell(page, 'H2')).toHaveAttribute('aria-selected', 'false');
  await expect(figures(page)).toHaveCount(0);
});

test('whole columns on a large sheet are summed from the cells that exist', async ({ page }) => {
  const wb = new WorkbookBuilder();
  const s = wb.sheet('Big');
  for (let r = 1; r <= 20_000; r++) s.set(`B${r}`, r);
  await openWorkbook(page, wb.build());
  await goTo(page, 'B:C');
  await expect(figures(page)).toHaveText(['Average: 10000.5', 'Count: 20000', 'Sum: 200010000']);
  await expect(nameBox(page)).toHaveValue('B1');
});

test('the name box goes to a cell, a range and several ranges, and returns to the grid', async ({ page }) => {
  await openWorkbook(page, book());
  await expect(nameBox(page)).toHaveValue('A1');
  await goTo(page, 'd3');
  await expect(nameBox(page)).toHaveValue('D3');
  await expect(cell(page, 'D3')).toHaveAttribute('aria-selected', 'true');
  await expect(grid(page)).toBeFocused();
  // Arrows carry on from there.
  await page.keyboard.press('ArrowDown');
  await expect(nameBox(page)).toHaveValue('D4');

  await goTo(page, '$B$2:$C$4');
  await expect(nameBox(page)).toHaveValue('B2');
  await expect(page.locator('.dp-xl td[aria-selected="true"]')).toHaveCount(6);

  await goTo(page, 'B2,D2:D3');
  await expect(figures(page)).toHaveText(['Average: 1.583333333', 'Count: 3', 'Sum: 4.75']);
  await expect(page.locator('.dp-xl td[aria-selected="true"]')).toHaveCount(3);

  // Escape leaves without going anywhere.
  await nameBox(page).click();
  await nameBox(page).fill('Z99');
  await nameBox(page).press('Escape');
  await expect(grid(page)).toBeFocused();
  await expect(nameBox(page)).toHaveValue('D2');
});

test('the name box goes to another sheet and to cells beyond the used range, scrolling there', async ({ page }) => {
  await openWorkbook(page, book());
  await goTo(page, "'q1 DATA'!C30");
  await expect(page.getByRole('tab', { name: 'Q1 data' })).toHaveAttribute('aria-selected', 'true');
  // C30 is the defined name "Corner", so the name box shows the name, as Excel does.
  await expect(nameBox(page)).toHaveValue('Corner');
  await expect(cell(page, 'C30')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'C30')).toBeInViewport();

  await goTo(page, 'Data!AZ500');
  await expect(page.getByRole('tab', { name: 'Data', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'AZ500')).toBeInViewport();
  await expect(cell(page, 'AZ500')).toHaveAttribute('aria-selected', 'true');
});

test('the name box goes to defined names, shows them for their range, and lists them', async ({ page }) => {
  await openWorkbook(page, book());
  await goTo(page, 'totals');
  await expect(nameBox(page)).toHaveValue('Totals');
  await expect(figures(page)).toHaveText(['Average: 2', 'Count: 4', 'Sum: 6']);
  // Selecting the same cells by hand shows the name too.
  await cell(page, 'A1').click();
  await expect(nameBox(page)).toHaveValue('A1');
  await selectRange(page, 'B2', 'B5');
  await expect(nameBox(page)).toHaveValue('Totals');

  // The list: names that refer to cells, workbook ones and this sheet's (not hidden, not constants).
  await page.getByRole('button', { name: 'Defined names' }).click();
  const list = page.getByRole('listbox', { name: 'Defined names' });
  await expect(list.getByRole('option')).toHaveText(['Corner', 'Here', 'Totals']);
  await expect(nameBox(page)).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(nameBox(page)).toHaveAttribute('aria-activedescendant', /.+/);
  await page.keyboard.press('Enter');
  await expect(list).toBeHidden();
  await expect(page.getByRole('tab', { name: 'Q1 data' })).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'C30')).toHaveAttribute('aria-selected', 'true');
  await expect(nameBox(page)).toHaveValue('Corner');

  // A sheet-scoped name is listed on its own sheet only.
  await page.getByRole('button', { name: 'Defined names' }).click();
  await expect(list.getByRole('option')).toHaveText(['Corner', 'Totals']);
  await list.getByRole('option', { name: 'Totals' }).click();
  await expect(page.getByRole('tab', { name: 'Data', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(nameBox(page)).toHaveValue('Totals');
});

test('the name box explains references it cannot go to and keeps the text', async ({ page }) => {
  await openWorkbook(page, book());
  await cell(page, 'B2').click();
  const cases: Array<[string, string]> = [
    ['A1:', 'Reference isn’t valid.'],
    ['B2+1', 'Reference isn’t valid.'],
    ['Nope', 'There is no name “Nope” in this workbook.'],
    ['Rate', '“Rate” doesn’t refer to cells.'],
    ['Missing!A1', 'There is no sheet with that name.'],
    ["Data!A1,'Q1 data'!A1", 'A selection can only be on one sheet.'],
  ];
  for (const [typed, message] of cases) {
    await goTo(page, typed);
    await expect(page.getByRole('alert')).toHaveText(message);
    await expect(nameBox(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(nameBox(page)).toBeFocused();
    await expect(nameBox(page)).toHaveValue(typed);
  }
  // Typing clears the message; leaving restores the active cell, which never moved.
  await nameBox(page).pressSequentially('x');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await nameBox(page).press('Escape');
  await expect(nameBox(page)).toHaveValue('B2');
  await expect(cell(page, 'B2')).toHaveAttribute('aria-selected', 'true');
});

test('links inside a workbook reach sheets with an apostrophe in the name and cells far outside the data', async ({ page }) => {
  const wb = new WorkbookBuilder();
  wb.sheet('Start').set('A1', 'To Bob').link('A1', "'Bob''s data'!B4").set('A2', 'Far down').link('A2', 'Start!AD500');
  wb.sheet("Bob's data").set('B4', 'here');
  await openWorkbook(page, wb.build());

  await cell(page, 'A2').getByRole('link').click();
  await expect(nameBox(page)).toHaveValue('AD500');
  await expect(cell(page, 'AD500')).toBeInViewport();

  await nameBox(page).fill('A1');
  await nameBox(page).press('Enter');
  await cell(page, 'A1').getByRole('link').click();
  await expect(page.getByRole('tab', { name: "Bob's data" })).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'B4')).toHaveText('here');
  await expect(nameBox(page)).toHaveValue('B4');
});
