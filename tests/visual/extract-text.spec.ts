import { expect, test, type Page } from './fixtures/test';
import { WorkbookBuilder } from './fixtures/xlsx';

/**
 * extractText (C0) must give exactly the text search reads from the drawn document, unit by unit,
 * so character offsets over it can be mapped back to the page. Each test opens a demo sample,
 * reads the DOM with search's own collectText, and compares.
 */

async function open(page: Page, file: string) {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp.status)).toBe('loaded');
}

const extract = (page: Page) => page.evaluate(() => window.__text.extract());
const unitTexts = (r: { text: string; units: Array<{ start: number; end: number }> }) => r.units.map((u) => r.text.slice(u.start, u.end));

test.describe('PDF: page by page, as the text layer draws it', () => {
  for (const file of ['report.pdf', 'long.pdf', 'form.pdf']) {
    test(file, async ({ page }) => {
      await open(page, file);
      await expect(page.locator('.dp-pdf__page .textLayer span').first()).toBeAttached({ timeout: 20_000 });
      const pages = await page.locator('.dp-pdf__page').count();
      // The first two pages are drawn at load.
      const drawn = Math.min(2, pages);
      await expect(page.locator(`.dp-pdf__page[data-page-number="${drawn}"] .textLayer span`).first()).toBeAttached({ timeout: 20_000 });
      const result = await extract(page);
      expect(result.units.every((u, i) => u.kind === 'page' && u.index === i)).toBe(true);
      expect(result.units).toHaveLength(pages);
      const collectDrawn = () =>
        page.evaluate((n) => Array.from({ length: n }, (_, i) => window.__text.collect(document.querySelector(`.dp-pdf__page[data-page-number="${i + 1}"] .textLayer`)!)), drawn);
      // A page's text layer is redrawn when its scale settles (fit width after load), and is empty for a
      // moment while it is. Read the DOM until the drawn pages show the extracted text, rather than once.
      await expect.poll(collectDrawn, { timeout: 10_000 }).toEqual(unitTexts(result).slice(0, drawn));
      expect((await collectDrawn())[0]!.length).toBeGreaterThan(20);
    });
  }
});

test.describe('Word, ODT, RTF: the body as one flow, then footnotes and endnotes', () => {
  for (const file of ['report.docx', 'review.docx', 'textutil.docx', 'open.odt', 'rich.rtf', 'textutil.rtf']) {
    test(file, async ({ page }) => {
      await open(page, file);
      await expect(page.locator('.dp-docx__page [data-key]').first()).toBeAttached({ timeout: 20_000 });
      const result = await extract(page);
      expect(result.units).toEqual([{ kind: 'document', index: 0, start: 0, end: result.text.length }]);
      // Rebuild the flow from the pages: each block once (a paragraph split over two pages is drawn
      // whole in both slices), table rows once (header rows repeat), headers and footers left out.
      const dom = await page.evaluate(() => {
        const collect = window.__text.collect;
        const order: string[] = [];
        const blocks = new Map<string, string | Map<number, string>>();
        for (const el of document.querySelectorAll<HTMLElement>('.dp-docx__page [data-key]')) {
          const key = el.dataset.key!;
          const table = el.querySelector(':scope > table');
          if (!blocks.has(key)) {
            order.push(key);
            blocks.set(key, table ? new Map() : collect(el));
          }
          const rows = blocks.get(key);
          if (table && rows instanceof Map)
            for (const tr of table.querySelectorAll<HTMLElement>(':scope > tbody > tr[data-row]')) {
              const ri = Number(tr.dataset.row);
              if (!rows.has(ri)) rows.set(ri, collect(tr));
            }
        }
        const parts = order.map((k) => {
          const b = blocks.get(k)!;
          return typeof b === 'string' ? b : [...b.entries()].sort((x, y) => x[0] - y[0]).map(([, t]) => t).filter(Boolean).join('\n');
        });
        const seen = new Set<string>();
        for (const note of document.querySelectorAll<HTMLElement>('.dp-docx__footnotes--page > [id]')) {
          if (seen.has(note.id)) continue;
          seen.add(note.id);
          parts.push(collect(note));
        }
        for (const note of document.querySelectorAll('.dp-docx__notes .dp-docx__note')) parts.push(collect(note));
        return parts.filter(Boolean).join('\n');
      });
      expect(result.text).toBe(dom);
      expect(result.text.length).toBeGreaterThan(100);
    });
  }

  test('long.docx: the flow holds every page of the long-document search', async ({ page }) => {
    await open(page, 'long.docx');
    const result = await extract(page);
    expect(result.units).toHaveLength(1);
    // The first page is drawn: its blocks appear in the flow, in order.
    await expect(page.locator('.dp-docx__page [data-key]').first()).toBeAttached({ timeout: 30_000 });
    const firstPage = await page.evaluate(() => [...document.querySelector('.dp-docx__page')!.querySelectorAll('[data-key]')].map((el) => window.__text.collect(el)).filter(Boolean));
    let at = 0;
    for (const block of firstPage.slice(0, -1)) {
      const found = result.text.indexOf(block, at);
      expect(found, block).toBeGreaterThanOrEqual(at);
      at = found + block.length;
    }
  });
});

test.describe('PowerPoint, ODP: slide by slide', () => {
  for (const file of ['slides.pptx', 'media.pptx', 'deck.odp', 'long.pptx']) {
    test(file, async ({ page }) => {
      await open(page, file);
      await expect(page.locator('.dp-pptx__frame .dp-slide').first()).toBeAttached({ timeout: 20_000 });
      const result = await extract(page);
      expect(result.units.every((u, i) => u.kind === 'slide' && u.index === i)).toBe(true);
      expect(result.units).toHaveLength(await page.locator('[data-slide]').count());
      // Slides drawn now (long decks draw only those near the view): the frame, without number or notes.
      const dom = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-slide]')].map((fig) => {
          const frame = fig.querySelector('.dp-pptx__frame');
          return frame?.querySelector('.dp-slide') ? window.__text.collect(frame) : null;
        }),
      );
      const texts = unitTexts(result);
      const drawn = dom.flatMap((t, i) => (t === null ? [] : [i]));
      expect(drawn.length).toBeGreaterThan(0);
      for (const i of drawn) expect(texts[i], `slide ${i + 1}`).toBe(dom[i]);
    });
  }
});

test('PowerPoint chart: title and data labels, in order, in search and extractText (C0C)', async ({ page }) => {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/slides.pptx')}&theme=light&toolbar=1`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
  const chart = page.locator('.dp-chart').first();
  await expect(chart).toBeAttached({ timeout: 20_000 });
  // The labels search reads, in reading order: the title, then the data labels.
  const labels = await chart.evaluate((svg) => [...svg.querySelectorAll('text:not([data-search-skip])')].map((t) => t.textContent));
  expect(labels[0]).toBe('Documents opened vs. median open time');
  expect(labels.length).toBeGreaterThan(3);
  const slide = Number(await chart.evaluate((svg) => svg.closest('[data-slide]')!.getAttribute('data-slide')));
  const result = await extract(page);
  expect(unitTexts(result)[slide - 1]).toContain(labels.join('\n'));
  // Axis numbers and the legend stay out.
  const skipped = await chart.evaluate((svg) => svg.querySelectorAll('text[data-search-skip]').length);
  expect(skipped).toBeGreaterThan(0);
  // Search finds the chart title.
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('median open time');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
  if (await page.evaluate(() => 'highlights' in CSS))
    expect(await page.evaluate(() => [...(CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get('dp-search-current')!].map((r) => r.startContainer.parentElement!.closest('svg')?.classList.contains('dp-chart')))).toEqual([true]);
});

test.describe('Excel, ODS: sheet by sheet', () => {
  for (const file of ['budget.xlsx', 'sheets.xlsx', 'budget.ods']) {
    test(file, async ({ page }) => {
      await open(page, file);
      const result = await extract(page);
      expect(result.units.every((u) => u.kind === 'sheet' && typeof u.name === 'string')).toBe(true);
      const texts = unitTexts(result);
      const tabs = page.getByRole('tablist', { name: 'Sheets' }).getByRole('tab');
      await expect(tabs).toHaveCount(result.units.length, { timeout: 20_000 });
      for (const [i, unit] of result.units.entries()) {
        await tabs.nth(i).click();
        await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true');
        const grid = page.getByRole('grid');
        await expect(grid.or(page.locator('.dp-xl__chartsheet'))).toBeVisible();
        await expect(page.locator('.dp-spinner')).toHaveCount(0);
        if (!(await grid.count())) {
          // A chart sheet: its chart's title, axis titles and data labels (C0G), or nothing.
          const chart = page.locator('.dp-xl__chartsheet svg.dp-chart');
          const dom = (await chart.count()) ? await chart.evaluate((el) => window.__text.collect(el)) : '';
          expect(texts[i], unit.name).toBe(dom);
          continue;
        }
        // Numbers too wide for their column are drawn shortened; their full text is on the cell.
        const dom = await grid.evaluate((el) => {
          const copy = el.cloneNode(true) as Element;
          for (const td of copy.querySelectorAll<HTMLElement>('td[data-full]')) td.textContent = td.dataset.full!;
          return window.__text.collect(copy);
        });
        // Then the floating charts, drawn after the grid (C0G).
        const charts = await page.locator('.dp-xl__drawing svg.dp-chart').evaluateAll((els) => els.map((el) => window.__text.collect(el)).filter(Boolean));
        // Long sheets draw only the rows near the view (the first ones here): those come first.
        if (await grid.locator('tbody[aria-hidden]').count()) expect(texts[i]!.startsWith(dom), unit.name).toBe(true);
        else expect(texts[i], unit.name).toBe([dom, ...charts].join('\n'));
        if (charts.length) expect(texts[i]!.endsWith(charts.join('\n')), unit.name).toBe(true);
        expect(dom.length, unit.name).toBeGreaterThan(0);
      }
    });
  }
});

test.describe('Excel charts in search (C0G)', () => {
  let served = 0;
  /** A sheet with a chart beside its cells; `rows` past 2,000 make the grid windowed (a search index). */
  async function openChartSheet(page: Page, rows: number) {
    const wb = new WorkbookBuilder();
    const s = wb.sheet('Sales').row('A1', ['Region', 'Units']);
    for (let r = 2; r <= rows; r++) s.row(`A${r}`, [`Region ${r - 1}`, r]);
    s.chart('D2:J16', { title: 'Units by quarter', categories: ['Q1', 'Q2'], series: { name: 'Units', values: [1200, 3400] }, labels: true, axisTitles: ['Quarter', 'Units sold'] });
    const url = `/__built__/c0g-${++served}-${Date.now()}.xlsx`;
    await page.route(`**${url}`, (route) => route.fulfill({ status: 200, body: Buffer.from(wb.build()), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    await page.goto(`/harness.html?file=${encodeURIComponent(url)}&theme=light&toolbar=1`);
    await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
    await expect(page.locator('.dp-xl__drawing svg.dp-chart')).toBeAttached({ timeout: 20_000 });
  }
  const search = async (page: Page, query: string) => {
    if (!(await page.locator('.dp-search__input').isVisible())) await page.getByRole('button', { name: 'Find in document' }).click();
    await page.locator('.dp-search__input').fill(query);
  };
  /** Whether the current search match is in a chart's SVG. */
  const currentInChart = (page: Page) =>
    page.evaluate(() => {
      const hl = (CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights?.get('dp-search-current');
      const r = hl && [...hl][0];
      return r ? !!r.startContainer.parentElement!.closest('svg.dp-chart') : null;
    });
  const hasHighlights = (page: Page) => page.evaluate(() => 'highlights' in CSS);

  for (const [what, rows] of [
    ['drawn whole (search reads the DOM)', 6],
    ['windowed (search reads its index)', 2500],
  ] as const) {
    test(`a sheet ${what}: chart title, axis titles and data labels are found after the cells`, async ({ page }) => {
      await openChartSheet(page, rows);
      // The text: cells, then the chart's lines.
      const result = await extract(page);
      expect(unitTexts(result)[0]!.endsWith('\nUnits by quarter\nQuarter\nUnits sold\n1200\n3400')).toBe(true);
      // The title: only in the chart.
      await search(page, 'by quarter');
      await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
      if (await hasHighlights(page)) await expect.poll(() => currentInChart(page)).toBe(true);
      // "Units": the header cell first, then the chart's title and value axis title.
      await search(page, 'Units');
      await expect(page.locator('.dp-search__status')).toHaveText('1 of 3', { timeout: 15_000 });
      if (await hasHighlights(page)) {
        await expect.poll(() => currentInChart(page)).toBe(false);
        await page.locator('.dp-search__input').press('Enter');
        await expect(page.locator('.dp-search__status')).toHaveText('2 of 3');
        await expect.poll(() => currentInChart(page)).toBe(true);
      }
      // A data label.
      await search(page, '3400');
      await expect(page.locator('.dp-search__status')).toHaveText('1 of 1');
    });
  }
});

test.describe('CSV, TSV: every cell, header first', () => {
  for (const file of ['people.csv', 'prices-semicolon.csv', 'inventory.tsv']) {
    test(file, async ({ page }) => {
      await open(page, file);
      const result = await extract(page);
      expect(result.units).toEqual([{ kind: 'sheet', index: 0, start: 0, end: result.text.length }]);
      const dom = await page.locator('table.dp-table').evaluate((el) => window.__text.collect(el));
      expect(result.text).toBe(dom);
    });
  }
});

test.describe('Large files: read in the parse worker; the drawn rows come first', () => {
  for (const [file, body] of [
    ['large.csv', 'table.dp-table'],
    ['large.log', '.dp-code__body'],
    ['large.json', '.dp-json__tree'],
  ] as const) {
    test(file, async ({ page }) => {
      await open(page, file);
      await expect(page.locator(body)).toBeVisible({ timeout: 20_000 });
      const result = await extract(page);
      const dom = await page.locator(body).evaluate((el) => window.__text.collect(el));
      expect(dom.length).toBeGreaterThan(1000);
      if (file === 'large.json') {
        // The tree starts with its second level open; the first rows match the expanded text.
        const lines = dom.split('\n');
        expect(result.text.split('\n').slice(0, 3)).toEqual(lines.slice(0, 3));
      } else expect(result.text.startsWith(dom.replace(/\n+$/, ''))).toBe(true);
    });
  }
});

test('JSON: the tree fully expanded, one row per line', async ({ page }) => {
  await open(page, 'data.json');
  await page.getByRole('button', { name: 'Expand all' }).click();
  const result = await extract(page);
  const dom = await page.locator('.dp-json__tree').evaluate((el) => window.__text.collect(el));
  expect(result.text).toBe(dom);
});

test.describe('Text and code: the decoded text', () => {
  for (const file of ['notes.txt', 'app.ts', 'script.py', 'feed.xml']) {
    test(file, async ({ page }) => {
      await open(page, file);
      const result = await extract(page);
      const dom = await page.locator('.dp-code__body').evaluate((el) => window.__text.collect(el));
      // Lines end with "\n" in the view; the text has the file's own final newlines.
      expect(result.text.replace(/\n+$/, '')).toBe(dom.replace(/\n+$/, ''));
    });
  }
});

test('Markdown: the rendered view', async ({ page }) => {
  await open(page, 'README.md');
  const result = await extract(page);
  const dom = await page.locator('article.dp-markdown').evaluate((el) => window.__text.collect(el));
  expect(result.text).toBe(dom);
});

test('Notebook: cells and saved outputs, without prompts', async ({ page }) => {
  await open(page, 'analysis.ipynb');
  const result = await extract(page);
  const dom = await page.locator('.dp-nb__cells').evaluate((el) => window.__text.collect(el));
  expect(result.text).toBe(dom);
});

test.describe('HTML pages: the page body, as the script-less frame shows it (C0E)', () => {
  /** The frame's body text, read with search's collectText once the frame has loaded. */
  const frameText = (page: Page) =>
    page.locator('iframe.dp-html__frame').evaluate(async (f: HTMLIFrameElement) => {
      if (f.contentDocument?.URL !== 'about:srcdoc' || f.contentDocument.readyState !== 'complete') await new Promise((r) => f.addEventListener('load', r, { once: true }));
      return window.__text.collect(f.contentDocument!.body);
    });

  test('page.html', async ({ page }) => {
    await open(page, 'page.html');
    const result = await extract(page);
    expect(result.units).toEqual([{ kind: 'document', index: 0, start: 0, end: result.text.length }]);
    const dom = await frameText(page);
    expect(dom).toContain('Sandboxed HTML');
    expect(result.text).toBe(dom);
  });

  test('scripts, styles and templates left out; noscript, shown with scripts off, kept', async ({ page }) => {
    const html =
      '<!doctype html><html><head><title>Not text</title><style>p{color:red}</style></head><body>' +
      '<h1>Heading</h1><p>First <b>bold</b> paragraph.</p><script>document.write("never")</script>' +
      '<template><p>Template text</p></template><noscript><p>Shown without scripts.</p></noscript>' +
      '<ul><li>One</li><li>Two</li></ul><table><tr><td>Cell A</td><td>Cell B</td></tr></table></body></html>';
    await page.route('**/samples/parity.html', (route) => route.fulfill({ contentType: 'text/html', body: html }));
    await open(page, 'parity.html');
    const result = await extract(page);
    const dom = await frameText(page);
    expect(dom).toContain('Shown without scripts.');
    expect(dom).not.toContain('Template text');
    expect(result.text).toBe(dom);
  });
});

test('Email: subject, then the body', async ({ page }) => {
  await open(page, 'message.eml');
  const result = await extract(page);
  const subject = await page.locator('.dp-email__subject').evaluate((el) => window.__text.collect(el));
  const frame = page.locator('iframe.dp-email__frame');
  const body = (await frame.count())
    ? await frame.evaluate(async (f: HTMLIFrameElement) => {
        if (f.contentDocument?.readyState !== 'complete') await new Promise((r) => f.addEventListener('load', r, { once: true }));
        return window.__text.collect(f.contentDocument!.body);
      })
    : await page.locator('.dp-email__text').evaluate((el) => window.__text.collect(el));
  expect(result.text).toBe([subject, body].filter(Boolean).join('\n'));
  // Search reads the HTML body through its frame (C0B): the viewer's search text ends with the
  // same body text extractText gives (header fields, which extractText leaves out, come before).
  const view = await page.locator('.dp-body').evaluate((el) => window.__text.collect(el));
  expect(body.length).toBeGreaterThan(20);
  expect(view.endsWith(`\n${body}`)).toBe(true);
});

test.describe('Email HTML body: search and citations inside the body frame (C0B)', () => {
  /** A highlight's ranges in the body frame's own registry. */
  const frameHighlight = (page: Page, name: string) =>
    page.locator('iframe.dp-email__frame').evaluate((f: HTMLIFrameElement, n) => {
      const reg = (f.contentWindow as unknown as { CSS: { highlights: Map<string, Set<Range>> } }).CSS.highlights;
      return [...(reg.get(n) ?? [])].map((r) => r.toString());
    }, name);

  test('a match in the body is counted and highlighted in the frame', async ({ page }) => {
    await page.goto(`/harness.html?file=${encodeURIComponent('/samples/message.eml')}&theme=light&toolbar=1`);
    await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 30_000 });
    const frame = page.locator('iframe.dp-email__frame');
    await expect(frame).toBeAttached();
    await expect.poll(() => frame.evaluate((f: HTMLIFrameElement) => !!f.contentDocument?.body?.textContent?.includes('Q2 numbers'))).toBe(true);
    await page.getByRole('button', { name: 'Find in document' }).click();
    await page.locator('.dp-search__input').fill('Q2 numbers');
    await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
    const supported = await page.evaluate(() => 'highlights' in CSS);
    if (supported) {
      await expect.poll(() => frameHighlight(page, 'dp-search-current')).toEqual(['Q2 numbers']);
      // The frame gets the highlight colours.
      expect(await frame.evaluate((f: HTMLIFrameElement) => [...f.contentDocument!.querySelectorAll('style')].some((s) => s.textContent!.includes('::highlight(dp-search)')))).toBe(true);
    }
    await page.locator('.dp-search__input').fill('see the attached CSV');
    await expect(page.locator('.dp-search__status')).toHaveText('1 of 1');
  });

  test('a citation quoting the body is found and highlighted in the frame', async ({ page }) => {
    await open(page, 'message.eml');
    await expect.poll(() => page.locator('iframe.dp-email__frame').evaluate((f: HTMLIFrameElement) => !!f.contentDocument?.body?.textContent?.includes('Q2 numbers'))).toBe(true);
    await expect
      .poll(async () => {
        const before = await page.evaluate(() => window.__cite.resolved.length);
        await page.evaluate(() => window.__cite.handle()!.citations.set([{ id: 'b', target: { type: 'quote', quote: 'revenue is up 12%' } }]));
        await page.waitForFunction((n) => window.__cite.resolved.length > n, before);
        return page.evaluate(() => window.__cite.resolved[window.__cite.resolved.length - 1]![0]!.status);
      })
      .toBe('found');
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('b'));
    if (await page.evaluate(() => 'highlights' in CSS)) await expect.poll(() => frameHighlight(page, 'dp-citation-active')).toEqual(['revenue is up 12%']);
    // Its keyboard mark sits over the text in the frame, not at the top of the viewer.
    const mark = await page.locator('.dp-citation-mark[data-citation="b"]').boundingBox();
    const frameBox = await page.locator('iframe.dp-email__frame').boundingBox();
    expect(mark && frameBox && mark.y >= frameBox.y && mark.y <= frameBox.y + frameBox.height).toBe(true);
  });
});
