import { expect, test, type Page } from './fixtures/test';
// @ts-expect-error -- plain JS module without types
import { buildMergedTableDocx, buildTallRowDocx } from '../../apps/demo/scripts/docx-sample.mjs';

/**
 * Word tables split across pages: a vertically merged cell that spans the page break is drawn on
 * both pages, and every other cell stays in its own column. Geometry, not screenshots.
 */

async function open(page: Page, file: string, bytes: Uint8Array | string, kind: 'docx' | 'rtf') {
  await page.route(`**/samples/${file}`, (route) => route.fulfill({ body: Buffer.from(bytes), contentType: 'application/octet-stream' }));
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp)).toMatchObject({ status: 'loaded', kind });
  await expect(page.locator('.dp-docx__page').first()).toBeVisible();
}

interface Cell {
  text: string;
  col: number;
  continued: boolean;
  left: number;
  right: number;
  top: number;
  bottom: number;
}
interface Piece {
  rows: Array<{ row: number; top: number; bottom: number; cells: Cell[] }>;
  top: number;
  bottom: number;
}

/** The table piece drawn on each page: rows (by table row index) and their cells' boxes. */
async function pieces(page: Page): Promise<Piece[]> {
  return page.locator('.dp-docx__page').evaluateAll((pages) =>
    pages.flatMap((pg) => {
      const table = pg.querySelector<HTMLTableElement>('table.dp-docx__table');
      if (!table) return [];
      const box = table.getBoundingClientRect();
      return [
        {
          top: box.top,
          bottom: box.bottom,
          rows: [...table.rows].map((tr) => {
            const r = tr.getBoundingClientRect();
            return {
              row: Number(tr.dataset.row),
              top: r.top,
              bottom: r.bottom,
              cells: [...tr.cells].map((td) => {
                const b = td.getBoundingClientRect();
                return { text: td.textContent!.replace(/​/g, '').trim(), col: Number(td.dataset.col), continued: td.dataset.continued === 'true', left: b.left, right: b.right, top: b.top, bottom: b.bottom };
              }),
            };
          }),
        },
      ];
    }),
  );
}

/** Every row's cells sit under the header cell of their own column. */
function expectColumnsKept(piece: Piece) {
  const head = piece.rows[0]!.cells;
  expect(head.map((c) => c.text)).toEqual(['Left head', 'Middle head', 'Right head']);
  for (const row of piece.rows.slice(1)) {
    for (const c of row.cells) {
      const h = head[c.col]!;
      expect(Math.abs(c.left - h.left), `row ${row.row} "${c.text}" left edge`).toBeLessThanOrEqual(1);
      expect(Math.abs(c.right - h.right), `row ${row.row} "${c.text}" right edge`).toBeLessThanOrEqual(1);
    }
    const left = row.cells.find((c) => c.text.startsWith('Left'));
    const right = row.cells.find((c) => c.text.startsWith('Right'));
    expect(left?.col, `row ${row.row}`).toBe(0);
    expect(right?.col, `row ${row.row}`).toBe(2);
  }
}

/** The merged cell spans the given rows of the piece exactly, top to bottom, in the middle column. */
function expectMergeSpans(piece: Piece, cell: Cell, fromRow: number) {
  const first = piece.rows.find((r) => r.row === fromRow)!;
  const last = piece.rows[piece.rows.length - 1]!;
  expect(cell.col).toBe(1);
  expect(Math.abs(cell.top - first.top)).toBeLessThanOrEqual(1);
  // Down to the piece's last row: the border closes at the page edge.
  expect(Math.abs(cell.bottom - last.bottom)).toBeLessThanOrEqual(1);
  expect(Math.abs(cell.bottom - piece.bottom)).toBeLessThanOrEqual(1);
}

async function checkSplitMerge(page: Page, mergeFrom: number) {
  const [one, two] = await pieces(page);
  expect(two, 'the table continues on page 2').toBeTruthy();

  // Page 1: the merge starts at its own row, holds the content and is cut at the page edge.
  const merged = one!.rows.flatMap((r) => r.cells).filter((c) => c.text === 'Merged');
  expect(merged).toHaveLength(1);
  expect(merged[0]!.continued).toBe(false);
  expectMergeSpans(one!, merged[0]!, mergeFrom);
  expectColumnsKept(one!);

  // Page 2: the header row repeats, and the merge continues (empty) below it in the middle column.
  expect(two!.rows[0]!.row).toBe(0);
  const firstBody = two!.rows[1]!;
  expect(firstBody.row).toBe(one!.rows[one!.rows.length - 1]!.row + 1);
  const continued = firstBody.cells.find((c) => c.continued)!;
  expect(continued).toBeTruthy();
  expect(continued.text).toBe('');
  expectMergeSpans(two!, continued, firstBody.row);
  expectColumnsKept(two!);
  // Each continued row draws its own left and right cells.
  for (const row of two!.rows.slice(1)) expect(row.cells.map((c) => c.text)).toEqual(row === firstBody ? [`Left ${row.row}`, '', `Right ${row.row}`] : [`Left ${row.row}`, `Right ${row.row}`]);
}

test('DOCX: a vMerge cell split by a page break keeps the other cells in their columns on both pages', async ({ page }) => {
  await open(page, 'merged-break.docx', buildMergedTableDocx({ rows: 30, mergeFrom: 5 }) as Uint8Array, 'docx');
  await checkSplitMerge(page, 5);
});

test('DOCX: a merge that ends inside the next page', async ({ page }) => {
  // The merge covers rows 12–24, ending before the table does.
  await open(page, 'merged-short.docx', buildMergedTableDocx({ rows: 30, mergeFrom: 12, mergeRows: 13 }) as Uint8Array, 'docx');
  const [, two] = await pieces(page);
  const continued = two!.rows[1]!.cells.find((c) => c.continued)!;
  const end = two!.rows.find((r) => r.row === 24)!;
  expect(continued.col).toBe(1);
  expect(Math.abs(continued.bottom - end.bottom)).toBeLessThanOrEqual(1);
  // After the merge the middle column has its own cells again.
  const after = two!.rows.find((r) => r.row === 25)!;
  expect(after.cells.map((c) => [c.text, c.col])).toEqual([
    ['Left 25', 0],
    ['Middle 25', 1],
    ['Right 25', 2],
  ]);
  expectColumnsKept(two!);
});

/** The same table in RTF: a header row, then rows 40 px tall with the middle column merged from `mergeFrom`. */
function mergedRtf(rows: number, mergeFrom: number) {
  const borders = ['t', 'b', 'l', 'r', 'h', 'v'].map((s) => `\\trbrdr${s}\\brdrs\\brdrw15`).join('');
  const defs = (merge: '' | 'first' | 'cont') => `\\cellx3120${merge === 'first' ? '\\clvmgf' : merge === 'cont' ? '\\clvmrg' : ''}\\cellx6240\\cellx9360`;
  const row = (head: boolean, merge: '' | 'first' | 'cont', cells: string[]) =>
    `\\trowd${head ? '\\trhdr' : ''}\\trrh-600${borders}${defs(merge)}${cells.map((c) => `\\pard\\intbl ${c}\\cell`).join('')}\\row\n`;
  let body = row(true, '', ['Left head', 'Middle head', 'Right head']);
  for (let r = 1; r <= rows; r++) {
    const merge = r < mergeFrom ? '' : r === mergeFrom ? 'first' : 'cont';
    body += row(false, merge, [`Left ${r}`, merge === 'first' ? 'Merged' : merge === 'cont' ? '' : `Middle ${r}`, `Right ${r}`]);
  }
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Calibri;}}\\paperw12240\\paperh15840\\margl1440\\margr1440\\margt1440\\margb1440\n\\pard A table with a merged cell across a page break.\\par\n${body}\\pard After the table.\\par}`;
}

test('RTF: a \\clvmrg cell split by a page break keeps the other cells in their columns on both pages', async ({ page }) => {
  await open(page, 'merged-break.rtf', mergedRtf(30, 5), 'rtf');
  await checkSplitMerge(page, 5);
});

/*
 * W1B: a merged cell's content taller than the rows it spans on a page. Word cuts the content
 * between lines at the page edge and carries the rest into the merge's continuation on the next
 * page; the rows on the first page keep their own heights, and if the rest needs more room than
 * the merge's rows there, the merge's last row grows and pushes the rows after it down.
 */

/** "Word1 Word2 …", so every word can be found on the page that shows it. */
const words = (n: number) => Array.from({ length: n }, (_, i) => `Word${i + 1}`).join(' ');

interface MergedView {
  /** Words of the merged cell visible on this page (not clipped away), in order. */
  words: string[];
  /** Every visible word lies inside the cell's box. */
  inside: boolean;
  cell: { top: number; bottom: number };
  table: { bottom: number };
  /** Bottom of the page's text area (the bottom margin starts there). */
  areaBottom: number;
  /** Top of each row by table row index. */
  rowTops: Record<number, number>;
}

/** The merged cell (middle column, holding "Word…" text) as drawn on each page. */
async function mergedViews(page: Page): Promise<MergedView[]> {
  return page.locator('.dp-docx__page').evaluateAll((pages) =>
    pages.flatMap((pg) => {
      const table = pg.querySelector<HTMLTableElement>('table.dp-docx__table');
      const td = [...(table?.querySelectorAll<HTMLTableCellElement>('td[data-col="1"]') ?? [])].find((c) => (c.rowSpan > 1 || c.dataset.continued) && /Word\d/.test(c.textContent ?? ''));
      if (!table || !td) return [];
      const box = td.getBoundingClientRect();
      const slice = td.querySelector('.dp-docx__slice')?.getBoundingClientRect() ?? box;
      const shown: string[] = [];
      let inside = true;
      const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        for (const m of n.textContent!.matchAll(/Word\d+/g)) {
          const range = document.createRange();
          range.setStart(n, m.index!);
          range.setEnd(n, m.index! + m[0].length);
          const r = range.getBoundingClientRect();
          const mid = (r.top + r.bottom) / 2;
          if (mid < slice.top || mid > slice.bottom) continue;
          shown.push(m[0]);
          if (r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5 || r.left < box.left - 0.5 || r.right > box.right + 0.5) inside = false;
        }
      }
      const p = pg.getBoundingClientRect();
      const scale = p.height / (pg as HTMLElement).offsetHeight;
      const rowTops: Record<number, number> = {};
      for (const tr of table.rows) rowTops[Number(tr.dataset.row)] = tr.getBoundingClientRect().top;
      return [{ words: shown, inside, cell: { top: box.top, bottom: box.bottom }, table: { bottom: table.getBoundingClientRect().bottom }, areaBottom: p.bottom - 96 * scale, rowTops }];
    }),
  );
}

/** The merged text shows once, in order, split over the pages, inside the cell and above the page margin. */
function expectCarried(views: MergedView[], n: number) {
  expect(views.length, 'the merged cell is drawn on two pages').toBe(2);
  const [one, two] = views as [MergedView, MergedView];
  expect(one.words.length, 'some text stays on page 1').toBeGreaterThan(0);
  expect(two.words.length, 'the rest carries on to page 2').toBeGreaterThan(0);
  expect([...one.words, ...two.words]).toEqual(words(n).split(' '));
  for (const v of views) {
    expect(v.inside, 'every visible word is inside the cell').toBe(true);
    expect(v.table.bottom, 'the table piece ends above the bottom margin').toBeLessThanOrEqual(v.areaBottom + 1);
  }
}

test('DOCX: a merged cell taller than its rows on page 1 carries its text on to page 2', async ({ page }) => {
  const docx = buildMergedTableDocx({ rows: 30, rule: 'atLeast', mergeFrom: 15, mergeRows: 16, mergedText: words(120) }) as Uint8Array;
  await open(page, 'merged-long.docx', docx, 'docx');
  const views = await mergedViews(page);
  expectCarried(views, 120);
  // Page 2 continues the merge below the repeated header, and every row keeps its columns.
  const [one, two] = await pieces(page);
  // On page 1 the merge's rows keep their own height (the content is cut, not the rows stretched).
  for (const r of one!.rows.filter((r) => r.row >= 15)) expect(Math.abs(r.bottom - r.top - 40), `row ${r.row}`).toBeLessThanOrEqual(1.5);
  expect(two!.rows[0]!.row).toBe(0);
  expectColumnsKept(two!);
});

test('DOCX: the rest of a merged cell grows its last row on the next page and pushes the rows after it down', async ({ page }) => {
  // The merge covers rows 15–22; most of it falls on page 2, where only two of its rows are.
  const docx = buildMergedTableDocx({ rows: 30, rule: 'atLeast', mergeFrom: 15, mergeRows: 8, mergedText: words(120) }) as Uint8Array;
  await open(page, 'merged-grow.docx', docx, 'docx');
  const views = await mergedViews(page);
  expectCarried(views, 120);
  const two = views[1]!;
  // Row 23 starts below the end of the merge, which is taller than its two 40 px rows.
  expect(two.rowTops[23]!).toBeGreaterThanOrEqual(two.cell.bottom - 1);
  expect(two.cell.bottom - two.cell.top).toBeGreaterThan(100);
});

test('RTF: a \\clvmrg cell taller than its rows on page 1 carries its text on to page 2', async ({ page }) => {
  const rtf = mergedRtf(30, 15).replace('Merged', words(120)).replaceAll('\\trrh-600', '\\trrh600');
  await open(page, 'merged-long.rtf', rtf, 'rtf');
  expectCarried(await mergedViews(page), 120);
});

/** Lines ("Line N") of the tall cell that show on each page: inside both the cell and the page's content box. */
async function shownLines(page: Page): Promise<number[][]> {
  return page.locator('.dp-docx__page').evaluateAll((pages) =>
    pages.map((pg) => {
      const pageBox = pg.getBoundingClientRect();
      const out: number[] = [];
      for (const p of pg.querySelectorAll<HTMLElement>('td .dp-docx__p')) {
        const m = /^Line (\d+)$/.exec(p.textContent!.trim());
        if (!m) continue;
        const r = p.getBoundingClientRect();
        // Inside the slice that clips the cell (overflow hidden) and inside the page.
        const slice = p.closest<HTMLElement>('.dp-docx__slice') ?? p.closest('td')!;
        const s = slice.getBoundingClientRect();
        if (r.height > 0 && r.top >= s.top - 0.5 && r.bottom <= s.bottom + 0.5 && r.bottom <= pageBox.bottom) out.push(Number(m[1]));
      }
      return out;
    }),
  );
}

test('DOCX: a row taller than a page breaks across pages between lines (W1C)', async ({ page }) => {
  await open(page, 'tall-row.docx', buildTallRowDocx({ lines: 80 }) as Uint8Array, 'docx');
  const perPage = await shownLines(page);
  const all = perPage.flat();
  // Every line shows exactly once, in order, over more than one page.
  expect(all).toEqual(Array.from({ length: 80 }, (_, i) => i + 1));
  expect(perPage.filter((l) => l.length).length).toBeGreaterThan(1);
  // No cell runs past the bottom of its page.
  const overflow = await page.locator('.dp-docx__page').evaluateAll((pages) =>
    pages.flatMap((pg) => {
      const bottom = pg.getBoundingClientRect().bottom;
      return [...pg.querySelectorAll('td')].filter((td) => td.getBoundingClientRect().bottom > bottom + 0.5).map((td) => td.textContent!.slice(0, 20));
    }),
  );
  expect(overflow).toEqual([]);
  // The row after it, and the text after the table, still come after.
  await expect(page.locator('.dp-docx__page', { hasText: 'After left' })).toHaveCount(1);
});

test('DOCX: a tall row whose lines are inside nested tables breaks between those lines (W1C)', async ({ page }) => {
  await open(page, 'tall-row-nested.docx', buildTallRowDocx({ lines: 80, nested: 3 }) as Uint8Array, 'docx');
  const perPage = await shownLines(page);
  expect(perPage.flat()).toEqual(Array.from({ length: 80 }, (_, i) => i + 1));
  // The first page with the row is filled, not cut after the first line.
  const first = perPage.find((l) => l.length)!;
  expect(first.length).toBeGreaterThan(20);
});

test('DOCX: a row marked cantSplit stays whole, even taller than a page (W1C)', async ({ page }) => {
  await open(page, 'tall-row-cantsplit.docx', buildTallRowDocx({ lines: 80, cantSplit: true }) as Uint8Array, 'docx');
  // The whole row is drawn on one page (as before W1C: what is below the page edge is cut off).
  const pagesWith = (text: string) => page.locator('.dp-docx__page').filter({ has: page.locator('td .dp-docx__p', { hasText: new RegExp(`^${text}$`) }) });
  await expect(pagesWith('Line 1')).toHaveCount(1);
  await expect(pagesWith('Line 80')).toHaveCount(1);
  expect(await pagesWith('Line 1').getAttribute('aria-label')).toBe(await pagesWith('Line 80').getAttribute('aria-label'));
  await expect(page.locator('.dp-docx__slice')).toHaveCount(0);
});
