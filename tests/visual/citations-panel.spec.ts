import axe, { type AxeResults } from 'axe-core';
import { expect, test, type Page } from '@playwright/test';

/**
 * Citations panel, keyboard and screen readers (C5): the side panel lists every citation with its
 * status in document order, clicking an entry goes there, the active one stays in sync both ways,
 * `]` and `[` step through them, Tab reaches each highlight and Enter reports it, and a polite
 * live region says "Citation 2 of 5". Checked through roles, names and the DOM, not screenshots.
 */

const LIST: Citation[] = [
  { id: 'none', label: '[1]', target: { type: 'quote', quote: 'This sentence does not appear anywhere in the file.' } },
  { id: 'xlsx', label: '[2]', target: { type: 'quote', quote: 'XLSX Own renderer Next', page: 2 } },
  { id: 'worker', label: '[3]', target: { type: 'quote', quote: 'This PDF is drawn with pdf.js running in a Web Worker.', page: 1 } },
  { id: 'typo', label: '[4]', target: { type: 'quote', quote: 'Pages are re-rendred at the new scale so txt stays sharp.' } },
  { id: 'box', label: '[5]', target: { type: 'region', page: 1, box: [56, 560, 500, 120], units: 'pt' } },
  { id: 'cells', label: '[6]', target: { type: 'cells', sheet: 'Summary', range: 'B2:D4' } },
  { id: 'page2', label: '[7]', target: { type: 'pages', from: 2 } },
];

/**
 * The shown citations in document order: page 1 from the top down (the "worker" sentence, the box
 * starting just below it, the text under that), then page 2 (the whole page, then text on it).
 */
const ORDER = ['worker', 'box', 'typo', 'page2', 'xlsx'];

async function open(page: Page, theme = 'light') {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/report.pdf')}&theme=${theme}&toolbar=1&cite=panel`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  await expect(page.locator('.dp-pdf__page .textLayer span').first()).toBeAttached({ timeout: 20_000 });
  const before = await page.evaluate(() => window.__cite.resolved.length);
  await page.evaluate((l) => window.__cite.handle()!.citations.set(l), LIST);
  await page.waitForFunction((n) => window.__cite.resolved.length > n, before, { timeout: 30_000 });
}

const panel = (page: Page) => page.getByRole('list', { name: 'Citations' });
const entries = (page: Page) => panel(page).getByRole('button');
const live = (page: Page) => page.locator('[data-citations-status]');
const active = (page: Page) => page.evaluate(() => window.__cite.handle()!.getState().citations.active);

test.describe('Citations panel', () => {
  test.beforeEach(async ({ page }) => open(page));

  test('opens on the Citations tab and lists every citation with its status, in document order (CIT-18)', async ({ page }) => {
    await expect(page.getByRole('tab', { name: 'Citations' })).toHaveAttribute('aria-selected', 'true');
    await expect(entries(page)).toHaveCount(LIST.length);
    // Shown ones in document order, then the others in list order.
    const labels = await entries(page).locator('.dp-cite__label').allTextContents();
    expect(labels).toEqual(['[3]', '[5]', '[4]', '[7]', '[2]', '[1]', '[6]']);
    const statuses = await entries(page).locator('.dp-cite__status').allTextContents();
    expect(statuses).toEqual(['Found', 'Found', 'Approximate match', 'Found', 'Found', 'Not found', 'Not supported in this format']);
    // The quote, or what the citation points at; the page it was found on.
    await expect(entries(page).nth(0)).toContainText('This PDF is drawn with pdf.js running in a Web Worker.');
    await expect(entries(page).nth(0)).toContainText('Page 1');
    await expect(entries(page).nth(1)).toContainText('Area on page 1');
    await expect(entries(page).nth(3)).toContainText('Page 2');
    await expect(entries(page).nth(6)).toContainText('B2:D4 on sheet Summary');
  });

  test('clicking an entry goes to its citation; the active one stays in sync both ways', async ({ page }) => {
    const xlsx = entries(page).filter({ hasText: 'XLSX Own renderer Next' });
    await xlsx.click();
    await expect.poll(() => active(page)).toBe('xlsx');
    await expect(xlsx).toHaveAttribute('aria-current', 'true');
    await expect(entries(page).and(page.locator('[aria-current]'))).toHaveCount(1);
    // Page 2 scrolled into view, with the cited text highlighted there.
    await expect.poll(() => page.evaluate(() => window.__cite.handle()!.getState().page)).toBe(2);
    await expect(live(page)).toHaveText('Citation 5 of 5: [2]. “XLSX Own renderer Next”');
    // From the app: the panel follows.
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('typo'));
    await expect(entries(page).filter({ hasText: 'Approximate match' })).toHaveAttribute('aria-current', 'true');
    await expect(xlsx).not.toHaveAttribute('aria-current', 'true');
    // The panel's own next / previous buttons.
    await page.getByRole('button', { name: 'Next citation' }).click();
    await expect.poll(() => active(page)).toBe('page2');
    await expect(page.locator('.dp-cites__where')).toHaveText('Citation 4 of 5');
    await page.getByRole('button', { name: 'Previous citation' }).click();
    await expect.poll(() => active(page)).toBe('typo');
  });

  test('a citation that is not found can be picked and says why', async ({ page }) => {
    await entries(page).filter({ hasText: 'Not found' }).click();
    await expect.poll(() => active(page)).toBe('none');
    await expect(live(page)).toHaveText('[1]. This sentence does not appear anywhere in the file.: Not found');
  });

  test('] and [ step through the citations in document order and announce each (CIT-5, CIT-21)', async ({ page }) => {
    await page.locator('.dp-body').focus();
    const seen: string[] = [];
    for (let i = 0; i < ORDER.length; i++) {
      await page.keyboard.press(']');
      await expect.poll(() => active(page)).toBe(ORDER[i]);
      // Cleared, then said on the next frame (C5B).
      await expect(live(page)).not.toHaveText('');
      seen.push((await live(page).textContent()) ?? '');
    }
    expect(seen[0]).toBe('Citation 1 of 5: [3]. “This PDF is drawn with pdf.js running in a Web Worker.”');
    expect(seen[1]).toBe('Citation 2 of 5: [5]. Area on page 1');
    // Focus moved to the citation's mark, so Tab and Enter carry on from there.
    await expect(page.locator(':focus')).toHaveAttribute('aria-label', 'Citation 5 of 5: [2]');
    // Wraps around, and back.
    await page.keyboard.press(']');
    await expect.poll(() => active(page)).toBe(ORDER[0]);
    await page.keyboard.press('[');
    await expect.poll(() => active(page)).toBe(ORDER[4]);
    await page.keyboard.press('[');
    await expect.poll(() => active(page)).toBe(ORDER[3]);
    // Typing in a text field is left alone.
    await page.getByRole('button', { name: 'Find in document' }).click();
    await page.getByRole('searchbox').or(page.locator('.dp-search__input')).first().fill('a[b]');
    expect(await active(page)).toBe(ORDER[3]);
  });

  test('Tab reaches each highlight in document order; Enter reports it (CIT-6, CIT-20, acceptance 7)', async ({ page }) => {
    const marks = page.locator('.dp-citation-mark');
    await expect(marks).toHaveCount(5);
    expect(await marks.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual([
      'Citation 1 of 5: [3]',
      'Citation 2 of 5: [5]',
      'Citation 3 of 5: [4]',
      'Citation 4 of 5: [7]',
      'Citation 5 of 5: [2]',
    ]);
    await marks.nth(0).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveAccessibleName('Citation 3 of 5: [4]');
    // Focusing it goes there: active, highlighted, in view.
    await expect.poll(() => active(page)).toBe('typo');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__cite.clicks)).toEqual(['typo']);
    // The mark lies over the citation's highlight.
    const [mark, text] = await page.evaluate(() => {
      const h = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get('dp-citation-active')!;
      return [document.activeElement!.getBoundingClientRect().toJSON(), [...h][0]!.getBoundingClientRect().toJSON()] as DOMRect[];
    });
    expect(Math.abs(mark!.top - text!.top)).toBeLessThan(2);
    expect(Math.abs(mark!.left - text!.left)).toBeLessThan(2);
  });
});

test('axe finds no violations in the Citations panel or the marks, in both themes', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'axe results do not depend on the engine; run once');
  for (const theme of ['light', 'dark']) {
    await open(page, theme);
    await page.getByRole('button', { name: 'Next citation' }).click();
    await page.evaluate(axe.source);
    const results = await page.evaluate(
      () => (window as unknown as { axe: typeof axe }).axe.run({ include: [['.dp-sidebar'], ['.dp-citation-marks'], ['[data-citations-status]']] }) as Promise<AxeResults>,
    );
    expect(results.violations.map((v) => `${theme} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  }
});
