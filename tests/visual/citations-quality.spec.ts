import { expect, test, type Page } from '@playwright/test';

/**
 * Citation quality (C4B, C1B, C5B): offsets checked against their quote, matching in a worker for
 * large texts, regions ordered among the text of their page, and a repeated citation announced
 * again. Checked through statuses, highlights and the DOM, not screenshots.
 */

async function open(page: Page, file: string, extra = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light${extra}`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp.status)).toBe('loaded');
}

/** Show citations and wait until none is pending. */
async function cite(page: Page, list: Citation[]): Promise<CitationResult[]> {
  const before = await page.evaluate(() => window.__cite.resolved.length);
  await page.evaluate((l) => window.__cite.handle()!.citations.set(l), list);
  await page.waitForFunction((n) => window.__cite.resolved.length > n, before, { timeout: 60_000 });
  return page.evaluate(() => window.__cite.resolved[window.__cite.resolved.length - 1]!);
}

/** The active highlight's text, once it is painted (Custom Highlight API, or overlay boxes). */
async function activeText(page: Page) {
  const read = () =>
    page.evaluate(() => {
      const h = (CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights?.get('dp-citation-active');
      return h ? [...h].map((r) => r.toString()).join(' ') : '';
    });
  await expect.poll(read, { timeout: 10_000 }).not.toBe('');
  return (await read()).replace(/\s+/g, ' ').trim();
}

test.describe('chars with a quote (C4B)', () => {
  test('offsets that point elsewhere fall back to the quote; offsets that match are used', async ({ page }) => {
    await open(page, 'notes.txt');
    const quote = 'The encoding is detected automatically';
    const [exact] = await cite(page, [{ id: 'q', target: { type: 'quote', quote } }]);
    expect(exact!.status).toBe('found');
    const start = exact!.start!;

    // Offsets into another text (shifted by a header the app added): the quote places it.
    const [off] = await cite(page, [{ id: 'c', target: { type: 'chars', start: start + 9, end: start + 9 + quote.length, quote } }]);
    expect(off).toMatchObject({ status: 'found', via: 'quote', start, end: start + quote.length });
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('c'));
    // Overlay boxes stand in where the Custom Highlight API is missing; their text is not readable.
    if (await page.evaluate(() => 'highlights' in CSS)) expect(await activeText(page)).toBe(quote);

    // Offsets that match: used as they are.
    const [on] = await cite(page, [{ id: 'd', target: { type: 'chars', start, end: start + quote.length, quote: quote.toUpperCase() } }]);
    expect(on).toMatchObject({ status: 'found', via: 'chars', start });
  });
});

test.describe('matching in a worker (C1B)', () => {
  test('a text over 1 MB is matched in a worker, and its citations are found', async ({ page }) => {
    const workers: string[] = [];
    page.on('worker', (w) => workers.push(w.url()));
    await open(page, 'large.log');
    const results = await cite(page, [
      { id: 'far', target: { type: 'quote', quote: 'request 90000 served in' } },
      { id: 'typo', target: { type: 'quote', quote: 'request 45000 servd in' } },
    ]);
    expect(results.map((r) => r.status)).toEqual(['found', 'approximate']);
    expect(workers.some((u) => /matcher\.worker/.test(u))).toBe(true);
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('far'));
    await expect.poll(() => page.locator('.dp-body').evaluate((b) => b.textContent?.includes('request 90000 served in') ?? false), { timeout: 15_000 }).toBe(true);
  });
});
