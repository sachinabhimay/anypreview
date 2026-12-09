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

test.describe('an app-supplied matching worker under a strict CSP (C1E)', () => {
  /** Serve the harness with a CSP that allows only blob: workers: the bundled worker URLs are blocked. */
  async function strictCsp(page: Page) {
    await page.route('**/harness.html*', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': 'worker-src blob:' } });
    });
    // Worker URLs the policy blocked.
    await page.addInitScript(() => {
      const w = window as unknown as { __blocked: string[] };
      w.__blocked = [];
      document.addEventListener('securitypolicyviolation', (e) => w.__blocked.push(e.blockedURI));
    });
  }
  const blocked = (page: Page) => page.evaluate(() => (window as unknown as { __blocked: string[] }).__blocked.filter((u) => /matcher\.worker/.test(u)).length);
  const list: Citation[] = [
    { id: 'far', target: { type: 'quote', quote: 'request 90000 served in' } },
    { id: 'typo', target: { type: 'quote', quote: 'request 45000 servd in' } },
  ];

  test('without it, the bundled worker is blocked and matching falls back to the main thread', async ({ page }) => {
    await strictCsp(page);
    await open(page, 'large.log');
    const results = await cite(page, list);
    expect(results.map((r) => r.status)).toEqual(['found', 'approximate']);
    await expect.poll(() => blocked(page)).toBeGreaterThan(0);
  });

  test('createMatchWorker starts the app\'s worker, which matches the large text', async ({ page }) => {
    await strictCsp(page);
    const workers: string[] = [];
    page.on('worker', (w) => workers.push(w.url()));
    await open(page, 'large.log', '&matchworker=blob');
    const results = await cite(page, list);
    expect(results.map((r) => r.status)).toEqual(['found', 'approximate']);
    expect(await page.evaluate(() => window.__matchWorkers)).toBe(1);
    expect(workers.some((u) => u.startsWith('blob:'))).toBe(true);
    expect(await blocked(page)).toBe(0);
  });
});

test.describe('order on the page and repeated announcements (C5B)', () => {
  test.beforeEach(async ({ page }) => {
    await open(page, 'report.pdf', '&toolbar=1&cite=panel');
    await expect(page.locator('.dp-pdf__page .textLayer span').first()).toBeAttached({ timeout: 20_000 });
  });

  test('regions and pages sit among the text of their page by how far down they start: panel, next and Tab', async ({ page }) => {
    await cite(page, [
      { id: 'low', label: 'low box', target: { type: 'region', page: 1, box: [0.1, 0.7, 0.8, 0.1], units: 'fraction' } },
      { id: 'text', label: 'text', target: { type: 'quote', quote: 'This PDF is drawn with pdf.js running in a Web Worker.', page: 1 } },
      { id: 'high', label: 'high box', target: { type: 'region', page: 1, box: [0.1, 0.02, 0.8, 0.05], units: 'fraction' } },
      { id: 'page2', label: 'page 2', target: { type: 'pages', from: 2 } },
      { id: 'p2text', label: 'page 2 text', target: { type: 'quote', quote: 'XLSX Own renderer Next', page: 2 } },
    ]);
    const order = ['high box', 'text', 'low box', 'page 2', 'page 2 text'];
    // The panel.
    const panel = page.getByRole('list', { name: 'Citations' });
    await expect(panel.locator('.dp-cite__label')).toHaveText(order);
    // Next.
    const seen: string[] = [];
    for (let i = 0; i < order.length; i++) {
      await page.evaluate(() => window.__cite.handle()!.citations.next());
      seen.push((await page.evaluate(() => window.__cite.handle()!.getState().citations.active))!);
    }
    expect(seen).toEqual(['high', 'text', 'low', 'page2', 'p2text']);
    // Tab order of the keyboard marks.
    const marks = page.locator('.dp-citation-mark');
    await expect(marks).toHaveCount(5);
    expect(await marks.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(order.map((l, i) => `Citation ${i + 1} of 5: ${l}`));
  });

  test('going to the same citation twice in a row is announced twice', async ({ page }) => {
    await cite(page, [{ id: 'a', label: '[1]', target: { type: 'quote', quote: 'XLSX Own renderer Next', page: 2 } }]);
    // Every text the polite live region shows, in turn.
    await page.evaluate(() => {
      const el = document.querySelector('[data-citations-status]')!;
      const said: string[] = ((window as unknown as { __said: string[] }).__said = []);
      new MutationObserver(() => {
        const t = el.textContent ?? '';
        if (t) said.push(t);
      }).observe(el, { subtree: true, childList: true, characterData: true });
    });
    const said = () => page.evaluate(() => (window as unknown as { __said: string[] }).__said);
    const speech = 'Citation 1 of 1: [1]. “XLSX Own renderer Next”';
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('a'));
    await expect.poll(said).toEqual([speech]);
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('a'));
    await expect.poll(said).toEqual([speech, speech]);
    // Next with one citation is the same citation again: announced again too.
    await page.evaluate(() => window.__cite.handle()!.citations.next());
    await expect.poll(said).toEqual([speech, speech, speech]);
  });
});
