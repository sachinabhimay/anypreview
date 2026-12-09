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
/**
 * The active highlight's text becomes `want`. Polled as a whole: windowed views (code, JSON) mount
 * rows again while a scroll settles, so a highlight seen once can be gone for a moment.
 */
async function expectActiveText(page: Page, want: string) {
  await expect.poll(async () => flat((await active(page)).map((r) => r.text).join(' ')), { timeout: 10_000 }).toBe(want);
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
    await expectActiveText(page, value);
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
    await expectActiveText(page, value);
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
    await expectActiveText(page, quote);
    await expect.poll(() => activeInView(page)).toBe(true);
    await expect(entry(page, 'q')).toContainText('Line 16');
  });

  test('a long, windowed code file: a quote far down is drawn, highlighted and scrolled to', async ({ page }) => {
    await open(page, 'large.ts');
    await expect(page.locator('.dp-code__body [data-block]').first()).toBeAttached({ timeout: 20_000 });
    const [r] = await cite(page, [{ id: 'far', target: { type: 'quote', quote: 'export function item800(value: number): string {' } }]);
    expect(r).toMatchObject({ status: 'found', location: { kind: 'lines', from: 4003, to: 4003 } });
    await goTo(page, 'far');
    await expectActiveText(page, 'export function item800(value: number): string {');
    await expect.poll(() => activeInView(page)).toBe(true);
  });

  test('XML: the panel gives the element and line', async ({ page }) => {
    await open(page, 'feed.xml', '&toolbar=1&cite=panel');
    await expect(page.locator('.dp-code__body')).toContainText('AnyPreview releases', { timeout: 20_000 });
    const [r] = await cite(page, [{ id: 'd', target: { type: 'quote', quote: 'PDF, images, CSV, Markdown, HTML, JSON and code.' } }]);
    expect(r).toMatchObject({ status: 'found', location: { kind: 'lines', from: 8, to: 8, path: '/rss/channel/item/description' } });
    await goTo(page, 'd');
    await expectActiveText(page, 'PDF, images, CSV, Markdown, HTML, JSON and code.');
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
    await expectActiveText(page, 'Raw cells are shown as plain text.');
    await expect.poll(() => activeInView(page)).toBe(true);
    await expect(entry(page, 'out')).toContainText('Cell 2, output');
    await expect(entry(page, 'q')).toContainText('Cell 1');
  });
});

/** A highlight's ranges in a frame's own registry (email bodies, HTML pages). */
const frameHighlight = (page: Page, frame: string, name: string) =>
  page.locator(frame).evaluate((f: HTMLIFrameElement, n) => {
    const reg = (f.contentWindow as unknown as { CSS: { highlights?: Map<string, Set<Range>> } }).CSS.highlights;
    return [...(reg?.get(n) ?? [])].map((r) => r.toString());
  }, name);

/** Is the frame's active highlight within the visible part of the viewer body? */
const frameActiveInView = (page: Page, frame: string) =>
  page.locator(frame).evaluate((f: HTMLIFrameElement) => {
    const reg = (f.contentWindow as unknown as { CSS: { highlights: Map<string, Set<Range>> } }).CSS.highlights;
    const r = [...(reg.get('dp-citation-active') ?? [])][0];
    if (!r) return false;
    const box = r.getBoundingClientRect();
    const fr = f.getBoundingClientRect();
    const body = document.querySelector('.dp-body')!.getBoundingClientRect();
    const top = fr.top + box.top;
    return box.height > 0 && top >= body.top - 1 && top + box.height <= body.bottom + 1;
  });

const frameLoaded = (page: Page, frame: string, text: string) =>
  expect.poll(() => page.locator(frame).evaluate((f: HTMLIFrameElement, t) => !!f.contentDocument?.body?.textContent?.includes(t), text), { timeout: 20_000 }).toBe(true);

test.describe('email', () => {
  const FRAME = 'iframe.dp-email__frame';

  test('the subject and the HTML body: found, highlighted, and the panel names the part', async ({ page }) => {
    await open(page, 'message.eml', '&toolbar=1&cite=panel');
    await frameLoaded(page, FRAME, 'Q2 numbers');
    const [q, c] = await quoteAndChars(page, 'revenue is up 12%');
    const results = await cite(page, [q!, c!, { id: 's', label: '[3]', target: { type: 'quote', quote: 'Q2 results ✓ ready for review' } }]);
    expect(results.map((r) => r.status)).toEqual(['found', 'found', 'found']);
    // The offsets from extractText (subject, then body) land on the same text.
    expect(results[1]!.start).toBe(results[0]!.start);
    expect(results[0]!.location).toEqual({ kind: 'email', part: 'body' });
    expect(results[2]!.location).toEqual({ kind: 'email', part: 'subject' });

    await goTo(page, 'c');
    if (await page.evaluate(() => 'highlights' in CSS)) {
      await expect.poll(() => frameHighlight(page, FRAME, 'dp-citation-active')).toEqual(['revenue is up 12%']);
      await expect.poll(() => frameActiveInView(page, FRAME)).toBe(true);
    }
    await goTo(page, 's');
    await expectActiveText(page, 'Q2 results ✓ ready for review');
    await expect(entry(page, 'q')).toContainText('Message body');
    await expect(entry(page, 's')).toContainText('Subject');
  });

  test('a citation inside an attachment opens it in the nested viewer, highlighted', async ({ page }) => {
    await open(page, 'message.eml', '&toolbar=1&cite=panel');
    await frameLoaded(page, FRAME, 'Q2 numbers');
    const quote = 'Plain-text attachment without transfer encoding.';
    const results = await cite(page, [
      { id: 'a', label: '[1]', target: { type: 'attachment', attachment: 'NOTES.TXT', target: { type: 'quote', quote } } },
      // CSV text is one cell per line.
      { id: 'csv', label: '[2]', target: { type: 'attachment', attachment: 0, target: { type: 'quote', quote: '15000' } } },
      { id: 'missing', label: '[3]', target: { type: 'attachment', attachment: 'other.pdf', target: { type: 'quote', quote } } },
      { id: 'cells', label: '[4]', target: { type: 'attachment', attachment: 0, target: { type: 'cells', sheet: 1, range: 'A1' } } },
    ]);
    expect(results.map((r) => r.status)).toEqual(['found', 'found', 'not-found', 'unsupported']);
    expect(results[0]!.location).toEqual({ kind: 'attachment', name: 'notes.txt' });
    expect(results[0]).not.toHaveProperty('start');

    await goTo(page, 'a');
    const preview = page.getByRole('region', { name: 'Attachment notes.txt' });
    await expect(preview).toBeVisible();
    await expectActiveText(page, quote);
    await expect(entry(page, 'a')).toContainText('notes.txt');
    await expect(entry(page, 'missing')).toContainText('Not found');
  });

  test('a click on a highlight inside the HTML body reports the citation (C0F)', async ({ page, browserName }) => {
    await open(page, 'message.eml');
    await frameLoaded(page, FRAME, 'Q2 numbers');
    test.skip(!(await page.evaluate(() => 'highlights' in CSS)), 'needs the Highlight API to draw in the frame');
    // WebKit runs no event listener on the document of a frame sandboxed without allow-scripts,
    // not even the viewer's (plan item C0I).
    test.skip(browserName === 'webkit', 'WebKit: no listeners in a script-less sandboxed frame (C0I)');
    await cite(page, [{ id: 'b', target: { type: 'quote', quote: 'revenue is up 12%' } }]);
    await goTo(page, 'b');
    await expect.poll(() => frameHighlight(page, FRAME, 'dp-citation-active')).toEqual(['revenue is up 12%']);
    const point = await page.locator(FRAME).evaluate((f: HTMLIFrameElement) => {
      const r = [...(f.contentWindow as unknown as { CSS: { highlights: Map<string, Set<Range>> } }).CSS.highlights.get('dp-citation-active')!][0]!.getBoundingClientRect();
      const fr = f.getBoundingClientRect();
      return { x: fr.left + f.clientLeft + r.left + r.width / 2, y: fr.top + f.clientTop + r.top + r.height / 2 };
    });
    const click = (x: number, y: number) => page.mouse.click(x, y);
    await click(point.x, point.y);
    await expect.poll(() => page.evaluate(() => window.__cite.clicks)).toEqual(['b']);
    // A click elsewhere in the body reports nothing.
    await click(point.x, point.y + 200);
    expect(await page.evaluate(() => window.__cite.clicks)).toEqual(['b']);
  });
});

test.describe('HTML pages', () => {
  const FRAME = 'iframe.dp-html__frame';

  test('without scripts: a same-origin frame, searched and cited, with highlights in it', async ({ page }) => {
    await open(page, 'page.html', '&toolbar=1&cite=panel');
    await frameLoaded(page, FRAME, 'Links');
    const sandbox = (await page.locator(FRAME).getAttribute('sandbox'))!.split(' ');
    expect(sandbox).toContain('allow-same-origin');
    expect(sandbox).not.toContain('allow-scripts');
    // Scripts did not run.
    await expect.poll(() => page.locator(FRAME).evaluate((f: HTMLIFrameElement) => f.contentDocument!.getElementById('status')!.textContent)).toContain('Scripts are blocked');

    const [q, c] = await quoteAndChars(page, 'Links open in a new tab.');
    const results = await cite(page, [q!, c!]);
    expect(results.map((r) => r.status)).toEqual(['found', 'found']);
    expect(results[1]!.start).toBe(results[0]!.start);
    await goTo(page, 'q');
    if (await page.evaluate(() => 'highlights' in CSS)) {
      await expect.poll(() => frameHighlight(page, FRAME, 'dp-citation-active')).toEqual(['Links open in a new tab.']);
      await expect.poll(() => frameActiveInView(page, FRAME)).toBe(true);
    }
    await expect(entry(page, 'q')).toContainText('Found');
    // Search reads the page too.
    expect(await page.evaluate(() => window.__cite.handle()!.search('new tab'))).toBe(1);
  });

  test('with scripts: an opaque-origin frame; text citations are unsupported and search is off', async ({ page }) => {
    await open(page, 'page.html', '&toolbar=1&cite=panel&scripts=1');
    const sandbox = (await page.locator(FRAME).getAttribute('sandbox'))!.split(' ');
    expect(sandbox).toContain('allow-scripts');
    expect(sandbox).not.toContain('allow-same-origin');
    await expect(page.locator(FRAME)).not.toHaveAttribute('data-search-frame');
    const results = await cite(page, [{ id: 'q', target: { type: 'quote', quote: 'Links open in a new tab.' } }]);
    expect(results[0]).toMatchObject({ status: 'unsupported', reason: 'no-text' });
    expect(await page.evaluate(() => window.__cite.handle()!.search('new tab'))).toBe(0);
    await expect(page.getByRole('button', { name: 'Find in document' })).toHaveCount(0);
  });

  test('a page that navigates itself away is no longer read', async ({ page }) => {
    // Sandboxed frames never follow <meta http-equiv="refresh">; a link aimed at the frame itself does navigate it.
    await page.route('**/samples/away.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><p><a id="go" href="/samples/notes.txt" target="_self">Leave</a> this page.</p>' }));
    await open(page, 'away.html');
    await frameLoaded(page, FRAME, 'Leave');
    await expect(page.locator(FRAME)).toHaveAttribute('data-search-frame', '');
    // Followed as a reader's click would be (Playwright's clicks into frames are unreliable in WebKit).
    await page.locator(FRAME).evaluate((f: HTMLIFrameElement) => f.contentDocument!.getElementById('go')!.click());
    await expect(page.locator(FRAME)).not.toHaveAttribute('data-search-frame', { timeout: 10_000 });
  });
});
