import { expect, test, type Page } from '@playwright/test';
// @ts-expect-error -- plain JS module without types
import { buildMergedTableDocx } from '../../apps/demo/scripts/docx-sample.mjs';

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
