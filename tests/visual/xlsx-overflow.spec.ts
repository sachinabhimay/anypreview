import { expect, test, type Page } from './fixtures/test';
import { colName, titlesWorkbook, WorkbookBuilder, type Align, type CellStyleSpec, type CellValue, type SheetBuilder } from './fixtures/xlsx';
import { cell, edges, mustSpill, openWorkbook, scrollGridTo, spill, spillGeometry } from './fixtures/xlsx-page';

/**
 * Excel text overflow (X1, docs/specs/excel.spec.md XL-1…XL-6): behaviour and geometry, measured
 * against column edges, not screenshots. Workbooks are built in each test.
 */

test.use({ viewport: { width: 1280, height: 900 } });

const LONG = 'A long report title that needs several columns';
/** Tolerance in screen px (sub-pixel layout, borders). */
const TOL = 2;

/** One sheet, built by `fn`, opened in the harness. */
async function open(page: Page, fn: (s: SheetBuilder) => void, zoom?: number) {
  const wb = new WorkbookBuilder();
  fn(wb.sheet('Sheet1'));
  await openWorkbook(page, wb.build(), { zoom });
}

const near = (actual: number, expected: number, tol = TOL) => expect(Math.abs(actual - expected), `${actual} ≈ ${expected}`).toBeLessThanOrEqual(tol);
const centre = (r: { left: number; right: number }) => (r.left + r.right) / 2;
const align = (horizontal: Align['horizontal']): CellStyleSpec => ({ align: { horizontal } });

test.describe('direction', () => {
  test('left-aligned text spills right, fully shown', async ({ page }) => {
    await open(page, (s) => s.set('B2', LONG, align('left')));
    const g = await mustSpill(page, 'B2');
    const b2 = await edges(page, 'B2');
    near(g.text.left, b2.left + 3);
    expect(g.text.right).toBeGreaterThan(b2.right + 64);
    expect(g.shown.width).toBeCloseTo(g.text.width, 0);
  });

  test('general text (no alignment) spills right', async ({ page }) => {
    await open(page, (s) => s.set('B2', LONG));
    const g = await mustSpill(page, 'B2');
    near(g.text.left, (await edges(page, 'B2')).left + 3);
    expect(g.mode).toBe('left');
  });

  test('right-aligned text spills left, fully shown', async ({ page }) => {
    await open(page, (s) => s.set('H2', LONG, align('right')));
    const g = await mustSpill(page, 'H2');
    const h2 = await edges(page, 'H2');
    near(g.text.right, h2.right - 4);
    expect(g.text.left).toBeLessThan(h2.left - 64);
    expect(g.shown.width).toBeCloseTo(g.text.width, 0);
  });

  test('centred text spills both ways, centred on its own cell', async ({ page }) => {
    await open(page, (s) => s.set('E2', LONG, align('center')));
    const g = await mustSpill(page, 'E2');
    const e2 = await edges(page, 'E2');
    near(centre(g.text), centre(e2));
    expect(g.text.left).toBeLessThan(e2.left);
    expect(g.text.right).toBeGreaterThan(e2.right);
    expect(g.shown.width).toBeCloseTo(g.text.width, 0);
  });

  test('Center Across Selection centres across its run of empty cells', async ({ page }) => {
    await open(page, (s) => {
      s.set('A2', 'Across A:H', align('centerContinuous'));
      for (const c of 'BCDEFGH') s.set(`${c}2`, null, align('centerContinuous'));
    });
    const g = await mustSpill(page, 'A2');
    near(centre(g.text), (await edges(page, 'A2')).left / 2 + (await edges(page, 'H2')).right / 2);
    near(g.box.right, (await edges(page, 'H2')).right, 3);
  });

  test('Center Across Selection stops its run at a cell with a value', async ({ page }) => {
    await open(page, (s) => {
      s.set('A2', 'Run', align('centerContinuous'));
      for (const c of 'BCDEFGH') s.set(`${c}2`, null, align('centerContinuous'));
      s.set('E2', 'x', align('centerContinuous'));
    });
    const g = await mustSpill(page, 'A2');
    near(centre(g.text), ((await edges(page, 'A2')).left + (await edges(page, 'D2')).right) / 2);
  });

  test('Center Across Selection runs only over centerContinuous cells', async ({ page }) => {
    await open(page, (s) => {
      s.set('A2', 'Run', align('centerContinuous'));
      s.set('B2', null, align('centerContinuous'));
      s.set('C2', null, align('center'));
    });
    const g = await mustSpill(page, 'A2');
    near(centre(g.text), ((await edges(page, 'A2')).left + (await edges(page, 'B2')).right) / 2);
  });

  test('a lone Center Across Selection cell is centred in itself', async ({ page }) => {
    await open(page, (s) => s.set('B2', 'Hi', align('centerContinuous')));
    await expect(spill(page, 'B2')).toHaveCount(0);
    await expect(cell(page, 'B2')).toHaveCSS('text-align', 'center');
  });

  test('long Center Across Selection text overflows both ways from its run', async ({ page }) => {
    await open(page, (s) => {
      s.set('D2', `${LONG} ${LONG}`, align('centerContinuous'));
      s.set('E2', null, align('centerContinuous'));
    });
    const g = await mustSpill(page, 'D2');
    const run = { left: (await edges(page, 'D2')).left, right: (await edges(page, 'E2')).right };
    near(centre(g.text), centre(run));
    expect(g.text.left).toBeLessThan(run.left);
  });

  test('text that fits stays in its cell, with no overflow box', async ({ page }) => {
    await open(page, (s) => s.set('B2', 'Short').set('C2', 'Ok', align('right')).set('D2', 'Mid', align('center')));
    await expect(page.locator('.dp-xl [data-spill]')).toHaveCount(0);
    await expect(cell(page, 'B2')).toHaveText('Short');
  });

  test('the overflow follows the column widths', async ({ page }) => {
    await open(page, (s) => s.set('B2', LONG).width('C:D', 3));
    const g = await mustSpill(page, 'B2');
    expect(g.box.right).toBeGreaterThan((await edges(page, 'E2')).left);
    expect(g.shown.width).toBeCloseTo(g.text.width, 0);
  });

  test('overflow skips hidden columns', async ({ page }) => {
    await open(page, (s) => s.set('B2', LONG).set('C2', 'blocker').hideCols('C'));
    const g = await mustSpill(page, 'B2');
    near(g.text.left, (await edges(page, 'B2')).left + 3);
    expect(g.box.left).toBeLessThanOrEqual((await edges(page, 'B2')).left + 1);
    // Hidden C is not drawn, so its value doesn't block; D is next.
    await expect(cell(page, 'C2')).toHaveCount(0);
    expect(g.box.right).toBeGreaterThan((await edges(page, 'D2')).right - 1);
  });

  test('indented left text starts after its indent', async ({ page }) => {
    await open(page, (s) => s.set('B2', LONG, { align: { horizontal: 'left', indent: 2 } }));
    const g = await mustSpill(page, 'B2');
    near(g.text.left, (await edges(page, 'B2')).left + 20);
  });

  test('vertical alignment: top-aligned overflow sits at the top of the row', async ({ page }) => {
    await open(page, (s) => s.set('B2', LONG, { align: { horizontal: 'left', vertical: 'top' } }).height(2, 40));
    const g = await mustSpill(page, 'B2');
    near(g.text.top, (await edges(page, 'B2')).top, 3);
  });

  test('overflowing text still sizes its row, as text that fits does', async ({ page }) => {
    // B2 overflows (narrow column); B4 is the same text in a column wide enough to hold it.
    await open(page, (s) => s.set('B2', LONG, { size: 24 }).set('E4', LONG, { size: 24 }).width('E', 140));
    await mustSpill(page, 'B2');
    await expect(spill(page, 'E4')).toHaveCount(0);
    const spilled = await edges(page, 'B2');
    const fits = await edges(page, 'E4');
    near(spilled.bottom - spilled.top, fits.bottom - fits.top, 1);
    expect(spilled.bottom - spilled.top).toBeGreaterThan(30);
  });

  test('bottom-aligned overflow (the default) sits at the bottom of the row', async ({ page }) => {
    await open(page, (s) => s.set('B2', LONG).height(2, 40));
    const g = await mustSpill(page, 'B2');
    near(g.text.bottom, (await edges(page, 'B2')).bottom, 4);
  });
});

test.describe('what never overflows', () => {
  const cases: Array<[string, CellValue, CellStyleSpec | undefined]> = [
    ['a number (####)', 123456789012345, { numFmt: '#,##0' }],
    ['a General number (shortened)', 123456789.123456, undefined],
    ['a date', 45000, { numFmt: 'dddd, mmmm d, yyyy' }],
    ['a boolean', true, { size: 40 }],
    ['an error', { error: '#DIV/0!' }, { size: 40 }],
    ['a numeric formula result', { formula: '10^14', result: 100000000000000 }, { numFmt: '#,##0' }],
    ['wrapped text', LONG, { align: { wrap: true } }],
    ['shrink-to-fit text', LONG, { align: { shrink: true } }],
    ['rotated text', LONG, { align: { rotation: 45 } }],
    ['fill alignment', LONG, align('fill')],
    ['justify alignment', LONG, align('justify')],
    ['distributed alignment', LONG, align('distributed')],
  ];
  for (const [name, value, style] of cases) {
    test(name, async ({ page }) => {
      await open(page, (s) => s.set('B2', value, style).height(2, 40));
      await expect(cell(page, 'B2')).not.toBeEmpty();
      await expect(spill(page, 'B2')).toHaveCount(0);
    });
  }

  test('a formula with a text result spills', async ({ page }) => {
    await open(page, (s) => s.set('B2', { formula: '"Total for "&"the whole year, all regions"', result: 'Total for the whole year, all regions' }));
    const g = await mustSpill(page, 'B2');
    expect(g.shown.width).toBeCloseTo(g.text.width, 0);
  });

  test('a merged cell centres in its merge and does not overflow it', async ({ page }) => {
    await open(page, (s) => s.set('B2', LONG, align('center')).merge('B2:C2'));
    await expect(spill(page, 'B2')).toHaveCount(0);
    const td = await edges(page, 'B2');
    near(td.right - td.left, 2 * ((await edges(page, 'D2')).right - (await edges(page, 'D2')).left), 3);
  });
});

test.describe('where overflow stops (XL-2)', () => {
  type Blocker = [string, (s: SheetBuilder, ref: string) => void];
  const blockers: Blocker[] = [
    ['text', (s, ref) => s.set(ref, 'x')],
    ['a number', (s, ref) => s.set(ref, 42)],
    ['a formula returning ""', (s, ref) => s.set(ref, { formula: '""', result: '' })],
    ['a merge', (s, ref) => s.merge(`${ref}:${ref.replace(/\d+/, (n) => String(Number(n) + 1))}`)],
  ];
  // Owner, blocker, and the edge the text is clipped at.
  const layouts: Array<[string, string, string, 'left' | 'right' | 'center', 'right' | 'left']> = [
    ['left', 'B2', 'D2', 'left', 'right'],
    ['right', 'G2', 'E2', 'right', 'left'],
    ['center (right side)', 'D2', 'E2', 'center', 'right'],
  ];
  for (const [aName, owner, blocker, h, side] of layouts) {
    for (const [bName, put] of blockers) {
      test(`${aName} text stops at ${bName}`, async ({ page }) => {
        await open(page, (s) => {
          s.set(owner, LONG, align(h));
          put(s, blocker);
        });
        const g = await mustSpill(page, owner);
        const b = await edges(page, blocker);
        if (side === 'right') near(g.box.right, b.left);
        else near(g.box.left, b.right);
        expect(g.text.width).toBeGreaterThan(g.shown.width + 10);
      });
    }
  }

  const passable: Array<[string, CellStyleSpec]> = [
    ['an empty cell with a fill', { fill: 'FFF2CC' }],
    ['an empty cell with borders', { border: '000000' }],
  ];
  for (const [aName, owner, blocker, h] of layouts) {
    for (const [pName, style] of passable) {
      test(`${aName} text spills over ${pName}`, async ({ page }) => {
        await open(page, (s) => s.set(owner, LONG, align(h)).set(blocker, null, style));
        const g = await mustSpill(page, owner);
        expect(g.shown.width).toBeCloseTo(g.text.width, 0);
      });
    }
  }

  test('a value right next to it clips the text at its own cell', async ({ page }) => {
    await open(page, (s) => s.set('B2', LONG).set('C2', 'x'));
    const g = await mustSpill(page, 'B2');
    near(g.box.right, (await edges(page, 'C2')).left);
    near(g.box.left, (await edges(page, 'B2')).left);
  });

  test('a cell with a value covers the text it stops (acceptance 1: A11 clipped at D11, 42 shown)', async ({ page }) => {
    await openWorkbook(page, titlesWorkbook());
    const g = await mustSpill(page, 'A11');
    const d11 = await edges(page, 'D11');
    near(g.box.right, d11.left);
    await expect(cell(page, 'D11')).toHaveText('42');
    // 42 is drawn right-aligned in D11 and nothing of the title is drawn over it.
    expect(g.shown.right).toBeLessThanOrEqual(d11.left + 1);
  });

  test('centred text blocked on one side still overflows the other', async ({ page }) => {
    await open(page, (s) => s.set('D2', LONG, align('center')).set('C2', 'x'));
    const g = await mustSpill(page, 'D2');
    near(g.box.left, (await edges(page, 'D2')).left);
    expect(g.box.right).toBeGreaterThan((await edges(page, 'E2')).right - 1);
    near(centre(g.text), centre(await edges(page, 'D2')));
  });

  test('right-aligned text stops at the first column', async ({ page }) => {
    await open(page, (s) => s.set('B2', LONG, align('right')));
    const g = await mustSpill(page, 'B2');
    near(g.box.left, (await edges(page, 'A2')).left);
    expect(g.text.left).toBeLessThan(g.box.left);
  });
});

test.describe('the titles sample (acceptance 1)', () => {
  test.beforeEach(async ({ page }) => openWorkbook(page, titlesWorkbook(), { name: 'titles.xlsx' }));

  test('the centred title in D3 shows in full across C3:E3', async ({ page }) => {
    const g = await mustSpill(page, 'D3');
    expect(g.shown.width).toBeCloseTo(g.text.width, 0);
    expect(g.text.left).toBeGreaterThanOrEqual((await edges(page, 'C3')).left - 64);
    near(centre(g.text), centre(await edges(page, 'D3')));
  });

  test('the right-aligned title in F5 extends to the left', async ({ page }) => {
    const g = await mustSpill(page, 'F5');
    expect(g.text.left).toBeLessThan((await edges(page, 'E5')).left);
    near(g.text.right, (await edges(page, 'F5')).right - 4);
  });

  test('the Center Across Selection title is centred across A7:H7', async ({ page }) => {
    const g = await mustSpill(page, 'A7');
    near(centre(g.text), ((await edges(page, 'A7')).left + (await edges(page, 'H7')).right) / 2);
  });

  test('the merged title is centred across A9:H9', async ({ page }) => {
    await expect(spill(page, 'A9')).toHaveCount(0);
    await expect(cell(page, 'A9')).toHaveAttribute('colspan', '8');
  });

  test('copy, search and screen readers read the text from its own cell', async ({ page }) => {
    await expect(cell(page, 'D3')).toHaveText('Centred title spills both ways');
    await expect(cell(page, 'C3')).toHaveText('');
    await expect(cell(page, 'E3')).toHaveText('');
  });

  test('a click on a cell under overflowing text selects that cell', async ({ page }) => {
    const e3 = await edges(page, 'E3');
    await page.mouse.click(e3.left + 10, (e3.top + e3.bottom) / 2);
    await expect(page.getByRole('combobox', { name: 'Name box' })).toHaveValue('E3');
    await expect(cell(page, 'E3')).toHaveClass(/dp-xl__sel/);
  });
});

test.describe('frozen panes', () => {
  test('text in a frozen column stops at the frozen edge', async ({ page }) => {
    await open(page, (s) => s.freeze(0, 2).set('A2', LONG));
    const g = await mustSpill(page, 'A2');
    near(g.box.right, (await edges(page, 'C2')).left);
  });

  test('right-aligned text right of the frozen edge stops at it', async ({ page }) => {
    await open(page, (s) => s.freeze(0, 2).set('D2', LONG, align('right')));
    const g = await mustSpill(page, 'D2');
    near(g.box.left, (await edges(page, 'B2')).right);
  });

  test('centred text next to the frozen edge spills only to the right', async ({ page }) => {
    await open(page, (s) => s.freeze(0, 2).set('C2', LONG, align('center')));
    const g = await mustSpill(page, 'C2');
    near(g.box.left, (await edges(page, 'C2')).left);
    near(centre(g.text), centre(await edges(page, 'C2')));
  });

  test('text in a frozen row spills as usual', async ({ page }) => {
    await open(page, (s) => s.freeze(2, 0).set('B1', LONG).set('B5', LONG));
    // One measurement for both sides (X1D): two could straddle a relayout.
    const b1 = await mustSpill(page, 'B1');
    expect(b1.shown.width).toBeCloseTo(b1.text.width, 0);
    expect((await mustSpill(page, 'B5')).box.right).toBeGreaterThan((await edges(page, 'C5')).right);
  });

  test('overflow in the scrolling part passes under the frozen columns', async ({ page }) => {
    await open(page, (s) => {
      s.freeze(0, 2).set('E2', LONG, align('right'));
      for (let c = 0; c < 30; c++) s.set(`${colName(c)}40`, c);
    });
    await scrollGridTo(page, 64 * 2);
    const g = await mustSpill(page, 'E2');
    const frozenEdge = (await edges(page, 'B2')).right;
    // The overflow box starts at C (scrolled under the frozen columns); the frozen cells sit above it.
    const z = await page.evaluate(() => {
      const td = document.querySelector<HTMLElement>('.dp-xl td[data-cell="1,1"]')!;
      return Number(getComputedStyle(td).zIndex);
    });
    expect(z).toBeGreaterThan(1);
    expect(g.box.left).toBeLessThan(frozenEdge);
  });
});

test.describe('windowed columns (XL-4, acceptance 2)', () => {
  /** A wide sheet: `cols` columns, used up to the last one. */
  const wide = (cols: number, fn: (s: SheetBuilder) => void) => (s: SheetBuilder) => {
    s.set(`${colName(cols - 1)}1`, 'end');
    fn(s);
  };
  const longer = Array.from({ length: 16 }, () => LONG).join(' · ');
  /** Default columns are 65 px wide. */
  const colX = (c: number) => c * 65;

  test('a mounted owner in a wide sheet spills as usual', async ({ page }) => {
    await open(page, wide(200, (s) => s.set('B3', LONG)));
    const g = await mustSpill(page, 'B3');
    expect(g.copy).toBe(false);
    expect(g.shown.width).toBeCloseTo(g.text.width, 0);
  });

  test('text from a column that is not drawn still shows where it spills (left owner)', async ({ page }) => {
    // AO (col 40) spills right across ~50 columns; scroll so AO is outside the column window
    // (which reaches one view back, in steps of 16 columns).
    await open(page, wide(200, (s) => s.set('AO3', longer)));
    await scrollGridTo(page, colX(90));
    await expect(cell(page, 'AO3')).toHaveCount(0);
    const g = await mustSpill(page, 'AO3');
    expect(g.copy).toBe(true);
    const cw = await edges(page, `${colName(90)}3`);
    near(g.text.left, cw.left - 50 * (cw.right - cw.left) + 3, 4);
    await expect(spill(page, 'AO3')).toHaveAttribute('aria-hidden', 'true');
  });

  test('text from a column that is not drawn still shows where it spills (right owner)', async ({ page }) => {
    await open(page, wide(200, (s) => s.set(`${colName(190)}3`, longer, align('right'))));
    await scrollGridTo(page, colX(120));
    await expect(cell(page, `${colName(190)}3`)).toHaveCount(0);
    const g = await mustSpill(page, `${colName(190)}3`);
    expect(g.copy).toBe(true);
    const cw = await edges(page, `${colName(130)}3`);
    near(g.text.right, cw.right + 60 * (cw.right - cw.left) - 4, 4);
  });

  test('3,000 columns: the spilled part of a title shows when its cell is not drawn', async ({ page }) => {
    await open(page, wide(3000, (s) => s.set(`${colName(1500)}3`, longer)));
    await scrollGridTo(page, colX(1545));
    await expect(cell(page, `${colName(1500)}3`)).toHaveCount(0);
    const g = await mustSpill(page, `${colName(1500)}3`);
    const view = await page.locator('.dp-xl__scroll').boundingBox();
    expect(g.shown.width).toBeGreaterThan(100);
    expect(g.shown.left).toBeLessThan(view!.x + view!.width);
  });

  test('a value between the hidden owner and the window stops the copy', async ({ page }) => {
    await open(page, wide(200, (s) => s.set('AO3', longer).set(`${colName(60)}3`, 'stop')));
    await scrollGridTo(page, colX(90));
    await expect(cell(page, 'AO3')).toHaveCount(0);
    await expect(cell(page, `${colName(90)}3`)).toBeVisible();
    await expect(spill(page, 'AO3')).toHaveCount(0);
  });

  test('the copy carries the owner\'s font', async ({ page }) => {
    await open(page, wide(200, (s) => s.set('AO3', longer, { bold: true, color: 'C00000' })));
    await scrollGridTo(page, colX(90));
    await expect(cell(page, 'AO3')).toHaveCount(0);
    const box = spill(page, 'AO3');
    await expect(box).toHaveCSS('font-weight', '700');
    await expect(box).toHaveCSS('color', 'rgb(192, 0, 0)');
  });

  test('a windowed sheet with frozen columns keeps overflow out of the frozen pane', async ({ page }) => {
    await open(page, wide(200, (s) => s.freeze(0, 1).set(`${colName(40)}3`, longer, align('right'))));
    const g = await mustSpill(page, `${colName(40)}3`);
    near(g.box.left, (await edges(page, 'A3')).right);
  });
});

test.describe('right-to-left sheets', () => {
  test('left-aligned text overflows to the right, towards column A', async ({ page }) => {
    await open(page, (s) => s.rightToLeft().set('D2', LONG, align('left')).set('A2', 'x'));
    const g = await mustSpill(page, 'D2');
    const d2 = await edges(page, 'D2');
    near(g.text.left, d2.left + 3);
    near(g.box.right, (await edges(page, 'A2')).left);
    expect(g.text.right).toBeGreaterThan(d2.right);
  });

  test('right-aligned text overflows to the left, towards later columns', async ({ page }) => {
    await open(page, (s) => s.rightToLeft().set('B2', LONG, align('right')));
    const g = await mustSpill(page, 'B2');
    const b2 = await edges(page, 'B2');
    near(g.text.right, b2.right - 4);
    expect(g.text.left).toBeLessThan(b2.left);
    expect(g.shown.width).toBeCloseTo(g.text.width, 0);
  });

  test('centred text stays centred on its cell', async ({ page }) => {
    await open(page, (s) => s.rightToLeft().set('E2', LONG, align('center')));
    const g = await mustSpill(page, 'E2');
    near(centre(g.text), centre(await edges(page, 'E2')));
  });
});

test.describe('zoom (XL-4)', () => {
  for (const zoom of [0.5, 1.5, 2]) {
    test(`${zoom * 100}%: left text overflows by the same columns`, async ({ page }) => {
      await open(page, (s) => s.set('B2', LONG).set('F2', 'x'), zoom);
      const g = await mustSpill(page, 'B2');
      near(g.box.right, (await edges(page, 'F2')).left, TOL * zoom);
      near(g.text.left, (await edges(page, 'B2')).left + 3 * zoom, TOL * zoom);
    });

    test(`${zoom * 100}%: right-aligned text overflows left`, async ({ page }) => {
      await open(page, (s) => s.set('G2', LONG, align('right')), zoom);
      const g = await mustSpill(page, 'G2');
      near(g.text.right, (await edges(page, 'G2')).right - 4 * zoom, TOL * zoom);
      expect(g.shown.width).toBeCloseTo(g.text.width, 0);
    });

    test(`${zoom * 100}%: centred text stays centred`, async ({ page }) => {
      await open(page, (s) => s.set('E2', LONG, align('center')), zoom);
      const g = await mustSpill(page, 'E2');
      near(centre(g.text), centre(await edges(page, 'E2')), TOL * zoom);
    });

    test(`${zoom * 100}%: Center Across Selection stays centred across its run`, async ({ page }) => {
      await open(page, (s) => {
        s.set('A2', 'Across', align('centerContinuous'));
        for (const c of 'BCDE') s.set(`${c}2`, null, align('centerContinuous'));
      }, zoom);
      const g = await mustSpill(page, 'A2');
      near(centre(g.text), ((await edges(page, 'A2')).left + (await edges(page, 'E2')).right) / 2, TOL * zoom);
    });
  }

  test('200% windowed: the copy is placed in zoomed px', async ({ page }) => {
    const longer = Array.from({ length: 12 }, () => LONG).join(' · ');
    await open(page, (s) => s.set(`${colName(199)}1`, 'end').set('BS3', longer), 2);
    await scrollGridTo(page, 100 * 65);
    await expect(cell(page, 'BS3')).toHaveCount(0);
    const g = await mustSpill(page, 'BS3');
    const cw = await edges(page, `${colName(100)}3`);
    near(g.text.left, cw.left - 30 * (cw.right - cw.left) + 6, 6);
  });

  test('the overflow is unchanged after zooming in and back', async ({ page }) => {
    await open(page, (s) => s.set('B2', LONG).set('E2', 'x'), 1);
    const before = (await spillGeometry(page, 'B2'))!;
    await page.locator('.dp-toolbar__zoom').selectOption('2');
    await page.locator('.dp-toolbar__zoom').selectOption('1');
    await expect.poll(async () => (await spillGeometry(page, 'B2'))?.box.width).toBeCloseTo(before.box.width, 0);
  });
});
