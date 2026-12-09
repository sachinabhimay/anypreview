import { expect, test, type Page } from '@playwright/test';

/**
 * Citations in the formats without pages (C6): JSON trees, code, XML, notebooks. For each, a quote
 * and the same text's character offsets resolve, the highlight is painted and scrolled into view,
 * and the Citations panel shows the status and where the citation is (lines, a JSON path, a cell).
 * Checked through the DOM and geometry, not screenshots.
 */

async function open(page: Page, file: string, extra = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light${extra}`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp.status)).toBe('loaded');
}

/** Show citations and wait until none is pending. */
async function cite(page: Page, list: Citation[]): Promise<CitationResult[]> {
  await expect.poll(() => page.evaluate(() => !!window.__cite.handle()), { timeout: 20_000 }).toBe(true);
  const before = await page.evaluate(() => window.__cite.resolved.length);
  await page.evaluate((l) => window.__cite.handle()!.citations.set(l), list);
  await page.waitForFunction((n) => window.__cite.resolved.length > n && window.__cite.resolved[window.__cite.resolved.length - 1]!.every((r) => r.status !== 'pending'), before, { timeout: 30_000 });
  return page.evaluate(() => window.__cite.resolved[window.__cite.resolved.length - 1]!);
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The active highlight's ranges: their text and boxes. */
function active(page: Page) {
  return page.evaluate(() => {
    const h = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get('dp-citation-active');
    return h ? [...h].map((r) => ({ text: r.toString(), rect: r.getBoundingClientRect().toJSON() as DOMRect })) : [];
  });
}

/** The active highlight's text, once painted (a block of code drawn again when its highlighting arrives is painted again). */
async function activeText(page: Page) {
  const text = async () => flat((await active(page)).map((r) => r.text).join(' '));
  await expect.poll(text, { timeout: 10_000 }).not.toBe('');
  return text();
}

/** Is the active highlight within the visible part of the viewer body? */
async function activeInView(page: Page) {
  const body = await page.locator('.dp-body').boundingBox();
  const r = (await active(page))[0]?.rect;
  return !!body && !!r && r.height > 0 && r.top >= body.y - 1 && r.bottom <= body.y + body.height + 1;
}

const goTo = (page: Page, id: string) => page.evaluate((i) => window.__cite.handle()!.citations.goTo(i), id);
const entry = (page: Page, id: string) => page.getByRole('list', { name: 'Citations' }).locator(`[data-citation-entry="${id}"]`);

/** A quote and the same text as offsets from extractText. */
async function quoteAndChars(page: Page, quote: string): Promise<Citation[]> {
  const { text } = await page.evaluate(() => window.__text.extract());
  const start = text.indexOf(quote);
  expect(start, `"${quote}" in extractText`).toBeGreaterThanOrEqual(0);
  return [
    { id: 'q', label: '[1]', target: { type: 'quote', quote } },
    { id: 'c', label: '[2]', target: { type: 'chars', start, end: start + quote.length } },
  ];
}

test.describe('JSON', () => {
  // `features[2]` is collapsed when the file opens (the tree opens two levels).
  const value = '"description": "Render only visible pages"';

  test('a value inside a collapsed node resolves, and going to it opens the node and highlights it', async ({ page }) => {
    await open(page, 'data.json', '&toolbar=1&cite=panel');
    await expect(page.getByRole('treeitem').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.dp-json__tree')).not.toContainText('Render only visible pages');
    const results = await cite(page, await quoteAndChars(page, value));
    expect(results.map((r) => r.status)).toEqual(['found', 'found']);
    expect(results[0]!.location).toEqual({ kind: 'path', path: '$.features[2].description' });
    expect(results[1]!.start).toBe(results[0]!.start);

    await goTo(page, 'q');
    expect(await activeText(page)).toBe(value);
    await expect.poll(() => activeInView(page)).toBe(true);
    // The node around it is open now: the value's row is drawn.
    await expect(page.getByRole('treeitem').filter({ hasText: 'Render only visible pages' })).toBeVisible();

    // The panel says where it is.
    await expect(entry(page, 'q')).toContainText('$.features[2].description');
    await expect(entry(page, 'q')).toContainText('Found');
  });

  test('the raw view highlights the same citation', async ({ page }) => {
    await open(page, 'data.json');
    await expect(page.getByRole('treeitem').first()).toBeVisible({ timeout: 20_000 });
    // By keyboard: WebKit on macOS reports the page as covering the tab under load.
    await page.getByRole('tab', { name: 'Raw' }).press('Enter');
    await expect(page.getByRole('tab', { name: 'Raw' })).toHaveAttribute('aria-selected', 'true');
    await cite(page, await quoteAndChars(page, value));
    await goTo(page, 'c');
    expect(await activeText(page)).toBe(value);
    await expect.poll(() => activeInView(page)).toBe(true);
  });
});

test.describe('code and XML', () => {
  test('code: a quote is highlighted and the panel gives its line', async ({ page }) => {
    await open(page, 'app.ts', '&toolbar=1&cite=panel');
    await expect(page.locator('.dp-code__body')).toContainText('largest', { timeout: 20_000 });
    const quote = "{ name: 'photo.jpg', kind: 'image', size: 88_000 },";
    const results = await cite(page, await quoteAndChars(page, quote));
    expect(results.map((r) => r.status)).toEqual(['found', 'found']);
    expect(results[0]!.location).toEqual({ kind: 'lines', from: 16, to: 16 });
    await goTo(page, 'c');
    expect(await activeText(page)).toBe(quote);
    await expect.poll(() => activeInView(page)).toBe(true);
    await expect(entry(page, 'q')).toContainText('Line 16');
  });

  test('a long, windowed code file: a quote far down is drawn, highlighted and scrolled to', async ({ page }) => {
    await open(page, 'large.ts');
    await expect(page.locator('.dp-code__body [data-block]').first()).toBeAttached({ timeout: 20_000 });
    const [r] = await cite(page, [{ id: 'far', target: { type: 'quote', quote: 'export function item800(value: number): string {' } }]);
    expect(r).toMatchObject({ status: 'found', location: { kind: 'lines', from: 4003, to: 4003 } });
    await goTo(page, 'far');
    expect(await activeText(page)).toBe('export function item800(value: number): string {');
    await expect.poll(() => activeInView(page)).toBe(true);
  });

  test('XML: the panel gives the element and line', async ({ page }) => {
    await open(page, 'feed.xml', '&toolbar=1&cite=panel');
    await expect(page.locator('.dp-code__body')).toContainText('AnyPreview releases', { timeout: 20_000 });
    const [r] = await cite(page, [{ id: 'd', target: { type: 'quote', quote: 'PDF, images, CSV, Markdown, HTML, JSON and code.' } }]);
    expect(r).toMatchObject({ status: 'found', location: { kind: 'lines', from: 8, to: 8, path: '/rss/channel/item/description' } });
    await goTo(page, 'd');
    expect(await activeText(page)).toBe('PDF, images, CSV, Markdown, HTML, JSON and code.');
    await expect(entry(page, 'd')).toContainText('/rss/channel/item/description (line 8)');
  });
});

test.describe('notebooks', () => {
  test('cells and outputs: highlighted, scrolled to, and the panel names the cell', async ({ page }) => {
    await open(page, 'analysis.ipynb', '&toolbar=1&cite=panel');
    await expect(page.locator('.dp-nb__cells')).toContainText('Sales analysis', { timeout: 20_000 });
    const [q, c] = await quoteAndChars(page, 'Outputs are shown as saved; nothing runs.');
    const results = await cite(page, [q!, c!, { id: 'out', label: '[3]', target: { type: 'quote', quote: '6 rows loaded' } }, { id: 'raw', label: '[4]', target: { type: 'quote', quote: 'Raw cells are shown as plain text.' } }]);
    expect(results.map((r) => r.status)).toEqual(['found', 'found', 'found', 'found']);
    expect(results[0]!.location).toEqual({ kind: 'cell', cell: 1 });
    expect(results[2]!.location).toEqual({ kind: 'cell', cell: 2, output: true });
    expect(results[3]!.location).toMatchObject({ kind: 'cell' });

    await goTo(page, 'raw');
    expect(await activeText(page)).toBe('Raw cells are shown as plain text.');
    await expect.poll(() => activeInView(page)).toBe(true);
    await expect(entry(page, 'out')).toContainText('Cell 2, output');
    await expect(entry(page, 'q')).toContainText('Cell 1');
  });
});
