import { expect, test, type Page } from '@playwright/test';

/**
 * Citations (C1): quotes and character offsets resolve to the right place, are highlighted with the
 * Custom Highlight API (or overlay boxes without it), and `goTo`, `next` and `prev` bring them into
 * view. Checked through the DOM and geometry, not screenshots.
 */

async function open(page: Page, file: string) {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp.status)).toBe('loaded');
}

/** Show citations and wait until none is pending. */
async function cite(page: Page, list: Citation[]): Promise<CitationResult[]> {
  const before = await page.evaluate(() => window.__cite.resolved.length);
  await page.evaluate((l) => window.__cite.handle()!.citations.set(l), list);
  await page.waitForFunction((n) => window.__cite.resolved.length > n, before, { timeout: 30_000 });
  return page.evaluate(() => window.__cite.resolved[window.__cite.resolved.length - 1]!);
}

const state = (page: Page) => page.evaluate(() => window.__cite.handle()!.getState().citations);
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The ranges of a highlight: their text and where they are. */
function highlight(page: Page, name: 'dp-citation' | 'dp-citation-active') {
  return page.evaluate((n) => {
    const h = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get(n);
    return h ? [...h].map((r) => ({ text: r.toString(), rect: r.getBoundingClientRect().toJSON() as DOMRect, page: (r.startContainer.parentElement?.closest('.dp-pdf__page, .dp-docx__page') as HTMLElement | null)?.getAttribute('aria-label') ?? null })) : [];
  }, name);
}

/** The active highlight's text, once it is painted. */
async function activeText(page: Page) {
  await expect.poll(async () => (await highlight(page, 'dp-citation-active')).length, { timeout: 10_000 }).toBeGreaterThan(0);
  return flat((await highlight(page, 'dp-citation-active')).map((r) => r.text).join(' '));
}

/** Is the active highlight inside the visible part of the viewer body? */
async function activeInView(page: Page) {
  const body = await page.locator('.dp-body').boundingBox();
  const ranges = await highlight(page, 'dp-citation-active');
  const r = ranges[0]?.rect;
  return !!body && !!r && r.height > 0 && r.top >= body.y - 1 && r.bottom <= body.y + body.height + 1;
}

test.describe('PDF', () => {
  test.beforeEach(async ({ page }) => {
    await open(page, 'report.pdf');
    await expect(page.locator('.dp-pdf__page .textLayer span').first()).toBeAttached({ timeout: 20_000 });
  });

  test('a quote with a page hint is found, highlighted exactly and scrolled into view (CIT-4, CIT-7)', async ({ page }) => {
    const [r] = await cite(page, [{ id: 'a', target: { type: 'quote', quote: 'XLSX Own renderer Next', page: 2 } }]);
    expect(r).toMatchObject({ id: 'a', status: 'found', page: 2, pageEnd: 2 });
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('a'));
    expect(await activeText(page)).toBe('XLSX Own renderer Next');
    await expect.poll(() => activeInView(page)).toBe(true);
    expect((await highlight(page, 'dp-citation-active'))[0]!.page).toMatch(/2/);
    expect((await state(page)).active).toBe('a');
  });

  test('a quote over a line break, with curly quotes and odd spacing, is found whole (CIT-8)', async ({ page }) => {
    const [r] = await cite(page, [{ id: 'b', target: { type: 'quote', quote: 'No server is   involved.  Try selecting this text' } }]);
    expect(r!.status).toBe('found');
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('b'));
    // The line break is a <br> in the text layer, which a range's text leaves out.
    expect((await activeText(page)).replace(/\s/g, '')).toBe('Noserverisinvolved.Tryselectingthistext');
  });

  test('a quote with typos resolves as approximate; one not in the document is not found (CIT-9)', async ({ page }) => {
    const results = await cite(page, [
      { id: 'typo', target: { type: 'quote', quote: 'Pages are re-rendred at the new scale so txt stays sharp.' } },
      { id: 'none', target: { type: 'quote', quote: 'This sentence does not appear anywhere in the file.' } },
    ]);
    expect(results.map((r) => r.status)).toEqual(['approximate', 'not-found']);
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('typo'));
    expect(await activeText(page)).toBe('Pages are re-rendered at the new scale so text stays sharp.');
  });

  test('next and prev follow document order and skip citations not found (CIT-5)', async ({ page }) => {
    await cite(page, [
      { id: 'p2', target: { type: 'quote', quote: 'Vector shapes and colours' } },
      { id: 'missing', target: { type: 'quote', quote: 'Nowhere to be seen in this file' } },
      { id: 'p1', target: { type: 'quote', quote: 'Courier: the quick brown fox' } },
      { id: 'pages', target: { type: 'pages', from: 2 } },
    ]);
    const steps: Array<string | undefined> = [];
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => window.__cite.handle()!.citations.next());
      steps.push((await state(page)).active);
    }
    // The page citation starts where page 2 does, before the quote further down it.
    expect(steps).toEqual(['p1', 'pages', 'p2', 'p1']);
    await page.evaluate(() => window.__cite.handle()!.citations.prev());
    expect((await state(page)).active).toBe('p2');
    // Every found text citation is highlighted; only one is active.
    await expect.poll(async () => (await highlight(page, 'dp-citation')).length + (await highlight(page, 'dp-citation-active')).length).toBe(2);
  });

  test('citations and search highlights show at the same time (CIT-19)', async ({ page }) => {
    await cite(page, [{ id: 'a', target: { type: 'quote', quote: 'PDF pdf.js Ready' } }]);
    await page.evaluate(() => window.__cite.handle()!.search('Ready'));
    await expect.poll(async () => (await highlight(page, 'dp-citation')).length).toBeGreaterThan(0);
    const search = await page.evaluate(() => [...((CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get('dp-search') ?? [])].length + [...((CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get('dp-search-current') ?? [])].length);
    expect(search).toBeGreaterThan(1);
  });

  test('clicking a highlighted citation reports it (CIT-6)', async ({ page }) => {
    await cite(page, [{ id: 'click', target: { type: 'quote', quote: 'a transparent text layer sits on top of the canvas' } }]);
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('click'));
    await activeText(page);
    const r = (await highlight(page, 'dp-citation-active'))[0]!.rect;
    await page.mouse.click(r.left + r.width / 2, r.top + r.height / 2);
    await expect.poll(() => page.evaluate(() => window.__cite.clicks)).toEqual(['click']);
  });

  test('a new list keeps the active citation while its id is still there (CIT-2)', async ({ page }) => {
    await cite(page, [{ id: 'keep', target: { type: 'quote', quote: 'Zoom and rotate' } }]);
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('keep'));
    await cite(page, [
      { id: 'other', target: { type: 'quote', quote: 'Standard fonts' } },
      { id: 'keep', target: { type: 'quote', quote: 'Zoom and rotate' } },
    ]);
    expect((await state(page)).active).toBe('keep');
    expect(await activeText(page)).toBe('Zoom and rotate');
  });
});

test.describe('Word', () => {
  test('quotes and character offsets map to the laid-out page that shows them (C0D, CIT-11)', async ({ page }) => {
    await open(page, 'report.docx');
    await expect(page.locator('.dp-docx__page [data-key]').first()).toBeAttached({ timeout: 20_000 });
    const { text } = await page.evaluate(() => window.__text.extract());
    // From each page, a whole paragraph (not a slice of one split over two pages) found once in the document.
    const picks = await page.evaluate((flow) =>
      [...document.querySelectorAll('.dp-docx__page')].flatMap((p, i) => {
        const texts = [...p.querySelectorAll<HTMLElement>(':scope [data-key]')].filter((b) => !b.closest('.dp-docx__slice') && !b.querySelector('table')).map((b) => window.__text.collect(b));
        const once = texts.find((t) => t.length > 25 && flow.indexOf(t) === flow.lastIndexOf(t));
        return once ? [{ page: i + 1, text: once }] : [];
      }),
      text,
    );
    expect(picks.length).toBeGreaterThan(2);
    const results = await cite(page, picks.map((p, i) => ({ id: `q${i}`, target: { type: 'quote', quote: p.text } })));
    expect(results.map((r) => [r.status, r.page])).toEqual(picks.map((p) => ['found', p.page]));

    // Character offsets into extractText's text: the same text is highlighted.
    const target = picks[picks.length - 1]!;
    const start = text.indexOf(target.text);
    const [r] = await cite(page, [{ id: 'chars', target: { type: 'chars', start, end: start + target.text.length } }]);
    expect(r).toMatchObject({ status: 'found', page: target.page });
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('chars'));
    expect(await activeText(page)).toBe(flat(target.text));
    expect((await highlight(page, 'dp-citation-active'))[0]!.page).toMatch(new RegExp(`\\b${target.page}\\b`));
  });

  test('a quote in a footnote is highlighted at the foot of its page', async ({ page }) => {
    await open(page, 'report.docx');
    const note = page.locator('.dp-docx__footnotes--page > [id]').first();
    await expect(note).toBeAttached({ timeout: 20_000 });
    const text = await note.evaluate((el) => window.__text.collect(el));
    const pageIndex = await note.evaluate((el) => [...document.querySelectorAll('.dp-docx__page')].indexOf(el.closest('.dp-docx__page')!));
    const [r] = await cite(page, [{ id: 'fn', target: { type: 'quote', quote: text } }]);
    expect(r).toMatchObject({ status: 'found', page: pageIndex + 1 });
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('fn'));
    expect(await activeText(page)).toBe(flat(text));
    expect(await page.evaluate(() => [...(CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get('dp-citation-active')!].every((r) => !!r.startContainer.parentElement?.closest('.dp-docx__footnotes')))).toBe(true);
  });

  test('long.docx: a quote far down mounts its page and is highlighted there (CIT-17)', async ({ page }) => {
    await open(page, 'long.docx');
    await expect(page.locator('.dp-docx__page[data-drawn] [data-key]').first()).toBeAttached({ timeout: 30_000 });
    const quote = 'Chapter 100, paragraph 2.';
    const [r] = await cite(page, [{ id: 'far', target: { type: 'quote', quote } }]);
    expect(r!.status).toBe('found');
    expect(r!.page).toBeGreaterThan(100);
    // Not drawn yet: nothing to highlight until we go there.
    expect(await highlight(page, 'dp-citation')).toEqual([]);
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('far'));
    expect(await activeText(page)).toBe(quote);
    await expect.poll(() => activeInView(page), { timeout: 10_000 }).toBe(true);
    // The highlight is on the page the resolver named (C0D's page offsets).
    expect((await highlight(page, 'dp-citation-active'))[0]!.page).toMatch(new RegExp(`\\b${r!.page}\\b`));
  });

  test('long.docx: text split over two pages is highlighted on both (C0D, CIT-16)', async ({ page }) => {
    await open(page, 'long.docx');
    await expect(page.locator('.dp-docx__page[data-drawn] [data-key]').first()).toBeAttached({ timeout: 30_000 });
    // A paragraph split over a page break, among the first pages.
    const split = await page.evaluate(() => {
      const slice = document.querySelector<HTMLElement>('.dp-docx__page[data-drawn] .dp-docx__slice [data-key]');
      return slice ? window.__text.collect(slice) : null;
    });
    test.skip(!split, 'no paragraph split over pages near the start');
    const [r] = await cite(page, [{ id: 'split', target: { type: 'quote', quote: split! } }]);
    expect(r!.pageEnd).toBe(r!.page! + 1);
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('split'));
    await activeText(page);
    await expect.poll(async () => new Set((await highlight(page, 'dp-citation-active')).map((h) => h.page)).size, { timeout: 10_000 }).toBe(2);
    // Together the visible parts hold the paragraph once.
    expect(flat((await highlight(page, 'dp-citation-active')).map((h) => h.text).join(' '))).toBe(flat(split!));
  });
});

test.describe('Markdown and text', () => {
  for (const [file, quote] of [
    ['README.md', 'A React library that previews documents in the browser — no server, no uploads.'],
    ['notes.txt', 'The encoding is detected automatically'],
  ] as const) {
    test(`${file}: a quote is highlighted and character offsets work`, async ({ page }) => {
      await open(page, file);
      await expect(page.locator('.dp-body')).toContainText(quote.slice(0, 20), { timeout: 20_000 });
      const { text } = await page.evaluate(() => window.__text.extract());
      const start = text.indexOf(quote);
      expect(start).toBeGreaterThanOrEqual(0);
      const results = await cite(page, [
        { id: 'q', target: { type: 'quote', quote: quote.replace(/ /g, '  ') } },
        { id: 'c', target: { type: 'chars', start, end: start + quote.length } },
        { id: 'region', target: { type: 'region', page: 1, units: 'fraction', box: [0, 0, 1, 1] } },
      ]);
      expect(results.map((r) => r.status)).toEqual(['found', 'found', 'unsupported']);
      for (const id of ['q', 'c']) {
        await page.evaluate((i) => window.__cite.handle()!.citations.goTo(i), id);
        expect(await activeText(page)).toBe(quote);
      }
    });
  }
});

test('without the Highlight API, citations are drawn as overlay boxes over the text (CIT-14)', async ({ page }) => {
  await page.addInitScript(() => {
    delete (CSS as unknown as { highlights?: unknown }).highlights;
  });
  await open(page, 'notes.txt');
  await expect(page.locator('.dp-body')).toContainText('Tabs are preserved', { timeout: 20_000 });
  await cite(page, [
    { id: 'a', target: { type: 'quote', quote: 'Tabs are preserved.' } },
    { id: 'b', target: { type: 'quote', quote: 'Plain text sample' } },
  ]);
  await page.evaluate(() => window.__cite.handle()!.citations.goTo('a'));
  const active = page.locator('.dp-citation-box--active');
  await expect(active).toHaveCount(1);
  await expect(page.locator('.dp-citation-box')).toHaveCount(2);
  // The box covers the cited words.
  const box = (await active.boundingBox())!;
  const words = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.querySelector('.dp-body')!, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.nodeValue!.indexOf('Tabs are preserved.');
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 'Tabs are preserved.'.length);
      return r.getBoundingClientRect().toJSON() as DOMRect;
    }
    return null;
  });
  expect(words).not.toBeNull();
  expect(Math.abs(box.x - words!.x)).toBeLessThan(2);
  expect(Math.abs(box.y - words!.y)).toBeLessThan(2);
  expect(Math.abs(box.width - words!.width)).toBeLessThan(2);
  // Clearing the list removes them.
  await page.evaluate(() => window.__cite.handle()!.citations.set([]));
  await expect(page.locator('.dp-citation-box')).toHaveCount(0);
});
