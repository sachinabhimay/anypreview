import { expect, test, type Page } from '@playwright/test';
import { CITATION_EXAMPLES } from '../../apps/site/lib/citation-examples';

/**
 * The playground's Citations mode: the examples resolve on every sample, the JSON editor reports
 * mistakes inline, and a provider's example output runs through its adapter. Checked through roles,
 * the viewer's Citations panel and the URL, not screenshots.
 */

const entries = (page: Page) => page.getByRole('list', { name: 'Citations' }).getByRole('button');
const statuses = (page: Page) => entries(page).locator('.dp-cite__status').allTextContents();
const controls = (page: Page) => page.getByRole('complementary', { name: 'Playground controls' });
const summary = (page: Page) => controls(page).locator('[data-citations-summary]');
/** Opens one of the playground's settings tabs. */
const tab = (page: Page, name: string) => controls(page).getByRole('tab', { name }).click();

/** Text highlights (Custom Highlight API, or the overlay fallback) and region or page outlines. */
const marks = (page: Page) =>
  page.evaluate(() => {
    const ranges = typeof CSS !== 'undefined' && 'highlights' in CSS ? (CSS.highlights.get('dp-citation')?.size ?? 0) + (CSS.highlights.get('dp-citation-active')?.size ?? 0) : 0;
    return ranges + document.querySelectorAll('.dp-citation-region, .dp-citation-page, .dp-citation-box, .dp-citation-cell').length;
  });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

for (const [file, list] of Object.entries(CITATION_EXAMPLES)) {
  test(`citations examples resolve on ${file}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`/playground?sample=${file}&citations=examples`);
    await expect(entries(page)).toHaveCount(list.length, { timeout: 30_000 });
    await expect(summary(page)).not.toHaveText(/Looking/, { timeout: 30_000 });
    // Every example is shown: found, or found with small differences on purpose.
    for (const s of await statuses(page)) expect(['Found', 'Approximate match']).toContain(s);
    await expect.poll(() => marks(page)).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
}

test('turning citations on shows the examples, highlights them and keeps the mode in the URL', async ({ page }) => {
  await page.goto('/playground?sample=report.pdf');
  await expect(page.locator('.dp-root')).toContainText('Rendered in your browser', { timeout: 30_000 });
  await tab(page, 'Citations');
  await page.getByRole('switch', { name: 'Turn citations on' }).click();
  await expect(page).toHaveURL(/[?&]citations=examples/);
  await expect(page).toHaveURL(/[?&]sample=report\.pdf/);
  await expect(entries(page)).toHaveCount(CITATION_EXAMPLES['report.pdf']!.length, { timeout: 30_000 });
  await expect(summary(page)).toHaveText('4 found, 1 approximate');
  await expect(entries(page).filter({ hasText: 'This PDF is drawn with pdf.js' })).toContainText('Found');
  await expect.poll(() => marks(page)).toBeGreaterThan(0);
  // The panel's next / previous buttons step through them.
  await page.getByRole('button', { name: 'Next citation' }).click();
  await expect(entries(page).and(page.locator('[aria-current]'))).toHaveCount(1);
  // The snippet passes the citations to the viewer.
  await tab(page, 'Code');
  await expect(page).toHaveURL(/[?&]panel=code/);
  const code = controls(page).locator('pre');
  await expect(code).toContainText('citations={citations}');
  await expect(code).toContainText('showCitations');
  await expect(code).toContainText('type: "quote"');
  await tab(page, 'Citations');
  await expect(page).not.toHaveURL(/panel=/);
  // A shared link opens the same mode, on the Citations tab.
  await page.reload();
  await expect(page.getByRole('switch', { name: 'Turn citations on' })).toBeChecked();
  await expect(entries(page)).toHaveCount(CITATION_EXAMPLES['report.pdf']!.length, { timeout: 30_000 });
});

test('the JSON editor shows mistakes inline and applies valid citations', async ({ page }) => {
  await page.goto('/playground?sample=report.pdf&citations=json');
  await expect(page.getByRole('tab', { name: 'JSON' })).toHaveAttribute('aria-selected', 'true');
  const editor = page.getByLabel('Citations (JSON)');
  await expect(editor).toHaveValue(/This PDF is drawn/);

  await editor.fill('[{ "id": "1", ');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(controls(page).getByRole('alert')).toContainText('Not valid JSON');
  await expect(editor).toHaveAttribute('aria-invalid', 'true');

  await editor.fill('[{ "id": "1", "target": { "type": "box" } }]');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(controls(page).getByRole('alert')).toHaveText('Citation 1: target.type must be one of quote, chars, pages, region, cells, slide.');

  await editor.fill(JSON.stringify([{ id: 'mine', label: '[A]', target: { type: 'quote', quote: 'Use the toolbar to zoom from 25% to 500%' } }]));
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(controls(page).getByRole('alert')).toHaveCount(0);
  await expect(editor).not.toHaveAttribute('aria-invalid');
  await expect(entries(page)).toHaveCount(1);
  await expect(entries(page)).toContainText('[A]');
  await expect(entries(page)).toContainText('Found', { timeout: 30_000 });
  await tab(page, 'Code');
  await expect(controls(page).locator('pre')).toContainText('label: "[A]"');
});

test('a provider example runs through its adapter and lists what it skipped', async ({ page }) => {
  await page.goto('/playground?citations=openai');
  await expect(page).toHaveURL(/citations=openai/);
  await expect(page.locator('.dp-toolbar__name')).toHaveAttribute('title', 'report.docx');
  const result = controls(page).locator('[data-adapter-result]');
  await expect(result).toContainText('1 citation, 1 skipped', { timeout: 30_000 });
  await expect(result.getByRole('list', { name: 'Skipped items' })).toContainText('unsupported-type');
  await expect(entries(page)).toHaveCount(1);
  await expect(entries(page)).toContainText('Support tickets about previews fell by 60%.');
  await expect(entries(page)).toContainText('Found', { timeout: 30_000 });
  await tab(page, 'Code');
  await expect(controls(page).locator('pre')).toContainText('fromOpenAI(response)');
  await tab(page, 'Citations');

  // Another provider: its sample opens and its example runs.
  await page.getByRole('combobox', { name: 'Provider' }).click();
  await page.getByRole('option', { name: 'AWS Textract' }).click();
  await expect(page).toHaveURL(/citations=textract/);
  await expect(page).toHaveURL(/sample=scan\.tiff/);
  await expect(result).toContainText('3 citations, 1 skipped', { timeout: 30_000 });
  await expect(result).toContainText('bad-value');
  await expect(summary(page)).toHaveText('3 found', { timeout: 30_000 });

  // Pasted output that is not JSON.
  await page.getByLabel('AWS Textract output (JSON)').fill('{ Blocks: [');
  await page.getByRole('button', { name: 'Run adapter' }).click();
  await expect(controls(page).getByRole('alert')).toContainText('Not valid JSON');
});

test('home page links to citations', async ({ page }) => {
  await page.goto('/');
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Show where an answer came from' }) });
  await expect(section.getByRole('link', { name: 'Read about citations' })).toHaveAttribute('href', '/docs/guides/citations');
  await expect(section.getByRole('link', { name: 'Try citations in the playground' })).toHaveAttribute('href', /\/playground\?sample=report\.pdf&citations=examples/);
});
