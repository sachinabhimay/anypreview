import { expect, test, type Page } from '@playwright/test';
import { colName, parseRef, WorkbookBuilder } from './fixtures/xlsx';
import { DeckBuilder, SLIDE_H, SLIDE_W } from './fixtures/pptx';

/**
 * Cell and slide citations (C3), in workbooks, CSV files and decks built in the test: which cells
 * are marked, the sheet switch, scrolling to rows and columns that are not drawn yet, statuses for
 * what can't be shown, and the box drawn over a shape. Checked through the DOM and geometry, not
 * screenshots.
 */

test.use({ viewport: { width: 1280, height: 900 } });

type Citation = { id: string; label?: string; target: Record<string, unknown> };

let served = 0;
const TYPES: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv',
};

/** Opens bytes built in the test in the harness. */
async function openBuilt(page: Page, bytes: Uint8Array | string, ext: 'xlsx' | 'pptx' | 'csv', query = '') {
  const url = `/__built__/c3-${++served}-${Date.now()}.${ext}`;
  await page.route(`**${url}`, (route) => route.fulfill({ status: 200, body: typeof bytes === 'string' ? bytes : Buffer.from(bytes), contentType: TYPES[ext] }));
  await page.goto(`/harness.html?file=${encodeURIComponent(url)}&theme=light${query}`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 25_000 });
  expect(await page.evaluate(() => window.__dp.status)).toBe('loaded');
}

async function cite(page: Page, list: Citation[]) {
  const before = await page.evaluate(() => window.__cite.resolved.length);
  await page.evaluate((l) => window.__cite.handle()!.citations.set(l as never), list);
  await page.waitForFunction((n) => window.__cite.resolved.length > n, before, { timeout: 20_000 });
  return page.evaluate(() => window.__cite.resolved[window.__cite.resolved.length - 1]!);
}

/** The active entry of the Citations panel. */
const activeEntry = (page: Page) => page.locator('[data-citation-entry]:has(> [aria-current="true"])');

const goTo = (page: Page, id: string) => page.evaluate((cid) => window.__cite.handle()!.citations.goTo(cid), id);

/** The cells (A1) a citation marks in the Excel grid, sorted. */
async function markedCells(page: Page, id: string): Promise<string[]> {
  const keys = await page.evaluate((cid) => {
    const enc = encodeURIComponent(cid);
    return [...document.querySelectorAll<HTMLElement>('.dp-xl td[data-citation-cells]')].filter((td) => td.dataset.citationCells!.split(' ').includes(enc)).map((td) => td.dataset.cell!);
  }, id);
  return keys.map((k) => {
    const [r, c] = k.split(',').map(Number);
    return `${colName(c!)}${r! + 1}`;
  }).sort();
}

const xlCell = (page: Page, ref: string) => {
  const { row, col } = parseRef(ref);
  return page.locator(`.dp-xl td[data-cell="${row},${col}"]`);
};

/** "Intro" first, then "Summary" (B3:C4 merged), with a workbook name and a name scoped to Summary. */
function budget() {
  const wb = new WorkbookBuilder();
  wb.sheet('Intro').set('A1', 'Budget 2026');
  const s = wb.sheet('Summary');
  s.row('A1', ['Item', 'Q1', 'Q2', 'Q3', 'Q4']);
  for (let r = 2; r <= 8; r++) s.row(`A${r}`, [`Line ${r - 1}`, r, r * 2, r * 3, r * 4]);
  s.set('B3', 'Merged').merge('B3:C4');
  wb.name('Totals', 'Summary!$E$2:$E$8');
  wb.name('Corner', 'Summary!$A$1', { sheet: 'Summary' });
  return wb.build();
}

test.describe('Excel cells', () => {
  test('goTo opens the cited sheet and marks the range, widened to the merged cells it touches (acceptance 5)', async ({ page }) => {
    await openBuilt(page, budget(), 'xlsx');
    await expect(page.getByRole('tab', { name: 'Intro' })).toHaveAttribute('aria-selected', 'true');
    const [r] = await cite(page, [{ id: 'sum', label: '[1]', target: { type: 'cells', sheet: 'Summary', range: 'C2:D3' } }]);
    // C2:D3 touches the merged B3:C4: B2:D4.
    expect(r).toMatchObject({ id: 'sum', status: 'found', page: 2, pageEnd: 2, cells: [{ r1: 1, c1: 1, r2: 3, c2: 3 }] });
    await goTo(page, 'sum');
    await expect(page.getByRole('tab', { name: 'Summary' })).toHaveAttribute('aria-selected', 'true');
    // The merged cell is one <td> (B3); the cells it covers are not drawn.
    await expect.poll(() => markedCells(page, 'sum')).toEqual(['B2', 'B3', 'C2', 'D2', 'D3', 'D4']);
    await expect(xlCell(page, 'B3')).toHaveClass(/dp-citation-cell--active/);
    // Edges on the outside of the range only.
    const shadow = (ref: string) => xlCell(page, ref).evaluate((el) => getComputedStyle(el).boxShadow);
    expect(await shadow('B2')).toMatch(/inset/);
    expect(await shadow('A2')).toBe('none');
  });

  test('marks whole columns and rows, defined names, and several areas', async ({ page }) => {
    await openBuilt(page, budget(), 'xlsx');
    await cite(page, [
      { id: 'col', target: { type: 'cells', sheet: 'Summary', range: 'E:E' } },
      { id: 'row', target: { type: 'cells', sheet: 2, range: '7:7' } },
      { id: 'name', target: { type: 'cells', sheet: 'Intro', range: 'Totals' } },
      { id: 'local', target: { type: 'cells', sheet: 'Summary', range: 'Corner' } },
      { id: 'two', target: { type: 'cells', sheet: 'Summary', range: "'Summary'!A6,A8" } },
    ]);
    await goTo(page, 'col');
    await expect.poll(() => markedCells(page, 'col')).toEqual(['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8']);
    await expect.poll(() => markedCells(page, 'row')).toEqual(['A7', 'B7', 'C7', 'D7', 'E7']);
    await expect.poll(() => markedCells(page, 'name')).toEqual(['E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8']);
    await expect.poll(() => markedCells(page, 'local')).toEqual(['A1']);
    await expect.poll(() => markedCells(page, 'two')).toEqual(['A6', 'A8']);
    // Nothing is marked on the other sheet.
    await page.getByRole('tab', { name: 'Intro' }).click();
    await expect(page.locator('.dp-xl td[data-citation-cells]')).toHaveCount(0);
  });

  test('reports an unknown sheet or name, cells out of bounds and bad references, and shows nothing for them', async ({ page }) => {
    await openBuilt(page, budget(), 'xlsx');
    const res = await cite(page, [
      { id: 'sheet', target: { type: 'cells', sheet: 'Nope', range: 'A1' } },
      { id: 'name', target: { type: 'cells', sheet: 'Summary', range: 'NoSuchName' } },
      { id: 'far', target: { type: 'cells', sheet: 'Summary', range: 'Z100:Z200' } },
      { id: 'num', target: { type: 'cells', sheet: 3, range: 'A1' } },
      { id: 'bad', target: { type: 'cells', sheet: 'Summary', range: 'A1:' } },
    ]);
    expect(res.map((r) => [r.id, r.status, r.reason])).toEqual([
      ['sheet', 'not-found', 'no-match'],
      ['name', 'not-found', 'no-match'],
      ['far', 'not-found', 'out-of-range'],
      ['num', 'not-found', 'out-of-range'],
      ['bad', 'not-found', 'invalid'],
    ]);
    await page.getByRole('tab', { name: 'Summary' }).click();
    await expect(page.locator('.dp-xl td[data-citation-cells]')).toHaveCount(0);
  });

  test('scrolls to rows and columns that are not drawn yet (windowing) and marks them as they mount', async ({ page }) => {
    const wb = new WorkbookBuilder();
    const s = wb.sheet('Big');
    // 3,000 rows (windowed above 2,000) and 120 columns (windowed above 64).
    for (let r = 1; r <= 3000; r += 1) s.set(`A${r}`, r);
    for (let c = 0; c < 120; c++) s.set(`${colName(c)}1`, colName(c));
    s.set('DA2950', 'far');
    await openBuilt(page, wb.build(), 'xlsx');
    await cite(page, [{ id: 'far', target: { type: 'cells', sheet: 'Big', range: 'CZ2948:DB2952' } }]);
    // Not drawn yet.
    await expect(xlCell(page, 'DA2950')).toHaveCount(0);
    // C3I: the first change to the grid's rows or columns after goTo (one per React commit) already
    // has both corners. It used to take a re-render per step (the scroll event's column window, then
    // the IntersectionObserver's row blocks), which ran past 5 s on slow CI runners.
    const corners = [parseRef('CZ2948'), parseRef('DB2952')];
    await page.evaluate(([a, z]) => {
      const table = document.querySelector('.dp-xl table')!;
      const has = (p: { row: number; col: number }) => !!table.querySelector(`td[data-cell="${p.row},${p.col}"]`);
      const commits: boolean[] = ((window as unknown as { __commits: boolean[] }).__commits = []);
      new MutationObserver(() => commits.push(has(a!) && has(z!))).observe(table, { childList: true, subtree: true });
    }, corners);
    await goTo(page, 'far');
    // The whole range is brought into view.
    await expect(xlCell(page, 'CZ2948')).toBeInViewport({ ratio: 1 });
    await expect(xlCell(page, 'DB2952')).toBeInViewport({ ratio: 1 });
    expect((await page.evaluate(() => (window as unknown as { __commits: boolean[] }).__commits))[0]).toBe(true);
    await expect.poll(async () => (await markedCells(page, 'far')).length).toBe(15);
    await expect(xlCell(page, 'CZ2948')).toHaveAttribute('data-citation-cells', 'far');
    // The marked cells' box lines up with the range's corner cells.
    const box = await page.evaluate(() => {
      const tds = [...document.querySelectorAll<HTMLElement>('.dp-xl td[data-citation-cells]')].map((td) => td.getBoundingClientRect());
      return { l: Math.min(...tds.map((r) => r.left)), t: Math.min(...tds.map((r) => r.top)), r: Math.max(...tds.map((r) => r.right)), b: Math.max(...tds.map((r) => r.bottom)) };
    });
    const a = (await xlCell(page, 'CZ2948').boundingBox())!;
    const z = (await xlCell(page, 'DB2952').boundingBox())!;
    expect(box.l).toBeCloseTo(a.x, 0);
    expect(box.t).toBeCloseTo(a.y, 0);
    expect(box.r).toBeCloseTo(z.x + z.width, 0);
    expect(box.b).toBeCloseTo(z.y + z.height, 0);
  });

  test('a defined name over several sheets marks each sheet’s cells; next and prev step through its sheets (C3D)', async ({ page }) => {
    const wb = new WorkbookBuilder();
    wb.sheet('Intro').set('A1', 'Budget 2026');
    const sum = wb.sheet('Summary');
    for (let r = 1; r <= 6; r++) sum.row(`A${r}`, [`Line ${r}`, r * 10]);
    const det = wb.sheet('Detail');
    for (let r = 1; r <= 6; r++) det.row(`A${r}`, [`Item ${r}`, r, r * 2]);
    // Listed Detail first: parts still come in workbook order.
    wb.name('Totals', '(Detail!$C$2:$C$3,Summary!$B$5:$B$6)');
    await openBuilt(page, wb.build(), 'xlsx', '&cite=panel');
    const [r] = await cite(page, [
      { id: 'tot', label: '[1]', target: { type: 'cells', sheet: 'Intro', range: 'Totals' } },
      { id: 'one', label: '[2]', target: { type: 'cells', sheet: 'Detail', range: 'A1' } },
    ]);
    expect(r).toMatchObject({
      status: 'found',
      page: 2,
      pageEnd: 3,
      cells: [{ r1: 4, c1: 1, r2: 5, c2: 1 }],
      sheets: [
        { page: 2, name: 'Summary', cells: [{ r1: 4, c1: 1, r2: 5, c2: 1 }] },
        { page: 3, name: 'Detail', cells: [{ r1: 1, c1: 2, r2: 2, c2: 2 }] },
      ],
    });
    // The panel names both sheets.
    await expect(page.getByRole('list', { name: 'Citations' }).getByRole('button').first()).toContainText('Totals (Summary, Detail)');
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    // goTo: the first sheet.
    await goTo(page, 'tot');
    await expect(tab('Summary')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => markedCells(page, 'tot')).toEqual(['B5', 'B6']);
    // next: the same citation's other sheet, then the next citation.
    const next = () => page.evaluate(() => window.__cite.handle()!.citations.next());
    const prev = () => page.evaluate(() => window.__cite.handle()!.citations.prev());
    await next();
    await expect(tab('Detail')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => markedCells(page, 'tot')).toEqual(['C2', 'C3']);
    await expect(activeEntry(page)).toHaveAttribute('data-citation-entry', 'tot');
    await next();
    await expect(activeEntry(page)).toHaveAttribute('data-citation-entry', 'one');
    await expect.poll(() => markedCells(page, 'one')).toEqual(['A1']);
    // prev comes back to its last sheet, then its first.
    await prev();
    await expect(activeEntry(page)).toHaveAttribute('data-citation-entry', 'tot');
    await expect(tab('Detail')).toHaveAttribute('aria-selected', 'true');
    await prev();
    await expect(tab('Summary')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => markedCells(page, 'tot')).toEqual(['B5', 'B6']);
    // Nothing on the sheet the name does not touch.
    await tab('Intro').click();
    await expect(page.locator('.dp-xl td[data-citation-cells]')).toHaveCount(0);
  });

  test('clicking a marked cell reports the citation (CIT-6)', async ({ page }) => {
    await openBuilt(page, budget(), 'xlsx');
    await cite(page, [{ id: 'q', target: { type: 'cells', sheet: 'Summary', range: 'E5' } }]);
    await goTo(page, 'q');
    await xlCell(page, 'E5').click();
    await expect.poll(() => page.evaluate(() => window.__cite.clicks)).toContain('q');
  });
});

test.describe('CSV cells', () => {
  const CSV = 'name,amount,city\nAda,10,London\nGrace,20,New York\nLinus,30,Helsinki\n';
  const marked = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.dp-table [data-citation-cells]')].map((el) => (el.closest('thead') ? `h${[...el.parentElement!.children].indexOf(el)}` : `${el.parentElement!.dataset.row}:${[...el.parentElement!.children].indexOf(el)}`)),
    );

  test('rows count the file’s lines: with a header, row 1 is the header', async ({ page }) => {
    await openBuilt(page, CSV, 'csv');
    const res = await cite(page, [
      { id: 'body', target: { type: 'cells', sheet: 'data.csv', range: 'B2:C3' } },
      { id: 'head', target: { type: 'cells', sheet: 1, range: 'A1' } },
      { id: 'far', target: { type: 'cells', sheet: 1, range: 'D9' } },
    ]);
    expect(res.map((r) => r.status)).toEqual(['found', 'found', 'not-found']);
    // Body rows 0 and 1, columns B and C (child 0 is the row number); the header's first name.
    await expect.poll(() => marked(page).then((m) => m.sort())).toEqual(['0:2', '0:3', '1:2', '1:3', 'h1']);
  });

  test('an empty file has no cells to show', async ({ page }) => {
    await openBuilt(page, '', 'csv');
    const [r] = await cite(page, [{ id: 'x', target: { type: 'cells', sheet: 1, range: 'A1' } }]);
    expect(r).toMatchObject({ status: 'not-found', reason: 'out-of-range' });
  });
});

test.describe('PowerPoint slides and shapes', () => {
  function deck() {
    return new DeckBuilder()
      .slide([{ id: 2, name: 'Title 1', x: 96, y: 54, w: 768, h: 108, text: 'First slide' }])
      .slide([
        { id: 2, name: 'Title 1', x: 96, y: 27, w: 768, h: 81, text: 'Second slide' },
        { id: 3, name: 'Chart area', x: 96, y: 162, w: 384, h: 270 },
        { id: 4, name: 'Pair', group: [
          { id: 5, name: 'Left box', x: 528, y: 162, w: 144, h: 108 },
          { id: 6, name: 'Right box', x: 720, y: 162, w: 144, h: 108 },
        ] },
        { id: 7, name: 'Turned', x: 576, y: 324, w: 192, h: 96, rot: 90 },
      ])
      .build();
  }

  /** The bounding box of a citation's drawn shape as fractions of its slide element. */
  const shapeFractions = (page: Page, id: string, host = '.dp-pptx__frame') =>
    page.evaluate(
      ([cid, sel]) => {
        const el = [...document.querySelectorAll(`${sel} .dp-citation-regions [data-citation]`)].find((e) => e.getAttribute('data-citation') === cid) as SVGGraphicsElement | undefined;
        if (!el) return null;
        const b = el.getBBox();
        return [b.x, b.y, b.width, b.height].map((n) => Math.round(n * 1000) / 1000);
      },
      [id, host] as const,
    );
  const frac = (x: number, y: number, w: number, h: number) => [x / SLIDE_W, y / SLIDE_H, w / SLIDE_W, h / SLIDE_H].map((n) => Math.round(n * 1000) / 1000);

  test('a shape by name, id or place is outlined at its box; master decorations are not counted', async ({ page }) => {
    await openBuilt(page, deck(), 'pptx');
    const res = await cite(page, [
      { id: 'name', target: { type: 'slide', slide: 2, shape: 'chart AREA' } },
      { id: 'id', target: { type: 'slide', slide: 2, shape: '6' } },
      { id: 'place', target: { type: 'slide', slide: 2, shape: 0 } },
      { id: 'turned', target: { type: 'slide', slide: 2, shape: 'Turned' } },
      { id: 'band', target: { type: 'slide', slide: 2, shape: 'Master band' } },
      { id: 'gone', target: { type: 'slide', slide: 9 } },
    ]);
    expect(res.map((r) => [r.id, r.status, r.page])).toEqual([
      ['name', 'found', 2],
      ['id', 'found', 2],
      ['place', 'found', 2],
      ['turned', 'found', 2],
      ['band', 'not-found', 2],
      ['gone', 'not-found', undefined],
    ]);
    await goTo(page, 'name');
    await expect.poll(() => shapeFractions(page, 'name')).toEqual(frac(96, 162, 384, 270));
    expect(await shapeFractions(page, 'id')).toEqual(frac(720, 162, 144, 108));
    expect(await shapeFractions(page, 'place')).toEqual(frac(96, 27, 768, 81));
    // 192 × 96 turned a quarter: 96 wide and 192 tall about the same centre (672, 372).
    expect(await shapeFractions(page, 'turned')).toEqual(frac(624, 276, 96, 192));
    // Drawn on slide 2, in its frame.
    const inSlide2 = await page.locator('[data-slide="2"] .dp-citation-regions [data-citation]').count();
    expect(inSlide2).toBe(4);
    // The box on screen matches the shape's place on the slide.
    const frame = (await page.locator('[data-slide="2"] .dp-pptx__frame').boundingBox())!;
    // From the shape's geometry in the layer (a client rect would include the stroke).
    const poly = await page.locator('[data-slide="2"] .dp-citation-regions [data-citation="name"]').evaluate((el) => {
      const svg = (el as SVGGraphicsElement).ownerSVGElement!.getBoundingClientRect();
      const b = (el as SVGGraphicsElement).getBBox();
      return { x: svg.left + b.x * svg.width, y: svg.top + b.y * svg.height };
    });
    expect(Math.abs(poly.x - (frame.x + (96 / SLIDE_W) * frame.width))).toBeLessThan(3);
    expect(Math.abs(poly.y - (frame.y + (162 / SLIDE_H) * frame.height))).toBeLessThan(3);
  });

  test('a whole slide is outlined, and goTo scrolls to it', async ({ page }) => {
    await openBuilt(page, deck(), 'pptx');
    await page.setViewportSize({ width: 1280, height: 500 });
    await cite(page, [{ id: 's2', target: { type: 'slide', slide: 2 } }]);
    await goTo(page, 's2');
    await expect(page.locator('[data-slide="2"] .dp-citation-page')).toHaveCount(1);
    await expect(page.locator('[data-slide="2"] .dp-pptx__frame')).toBeInViewport();
  });

  test('quotes and character offsets report the slide they are on (C7B)', async ({ page }) => {
    await openBuilt(page, deck(), 'pptx');
    const res = await cite(page, [
      { id: 'q1', target: { type: 'quote', quote: 'First slide' } },
      { id: 'q2', target: { type: 'quote', quote: 'Second slide' } },
    ]);
    expect(res.map((r) => [r.id, r.status, r.page, r.pageEnd])).toEqual([
      ['q1', 'found', 1, 1],
      ['q2', 'found', 2, 2],
    ]);
    const { start, end } = res[1]!;
    const chars = await cite(page, [{ id: 'c2', target: { type: 'chars', start: start!, end: end! } }]);
    expect(chars.map((r) => [r.status, r.page])).toEqual([['found', 2]]);
    await goTo(page, 'c2');
    await expect(page.locator('[data-slide="2"] .dp-pptx__frame')).toBeInViewport();
  });

  test('goTo shows the slide in the slideshow, with the shape outlined on the stage', async ({ page }) => {
    await openBuilt(page, deck(), 'pptx');
    await cite(page, [
      { id: 'title', target: { type: 'slide', slide: 2, shape: 'Title 1' } },
      { id: 's1', target: { type: 'slide', slide: 1 } },
    ]);
    await page.getByRole('button', { name: 'Present' }).click();
    const show = page.getByRole('dialog');
    await expect(show.locator('.dp-presenter__count')).toHaveText('1 / 2');
    await goTo(page, 'title');
    await expect(show.locator('.dp-presenter__count')).toHaveText('2 / 2');
    await expect.poll(() => shapeFractions(page, 'title', '.dp-presenter__stage')).toEqual(frac(96, 27, 768, 81));
    await goTo(page, 's1');
    await expect(show.locator('.dp-presenter__count')).toHaveText('1 / 2');
    await expect(show.locator('.dp-citation-page')).toHaveCount(1);
  });

  test('a shape in a rotated group is outlined turned with its group (C3B)', async ({ page }) => {
    const turned = new DeckBuilder()
      .slide([
        { id: 4, name: 'Pair', rot: 90, group: [
          { id: 5, name: 'Left box', x: 528, y: 162, w: 144, h: 108 },
          { id: 6, name: 'Right box', x: 720, y: 162, w: 144, h: 108 },
        ] },
      ])
      .build();
    await openBuilt(page, turned, 'pptx');
    await cite(page, [
      { id: 'left', target: { type: 'slide', slide: 1, shape: 'Left box' } },
      { id: 'pair', target: { type: 'slide', slide: 1, shape: 'Pair' } },
    ]);
    // The group (528,162 336×108) turns a quarter about (696,216): the left box's centre moves from
    // (600,216) to (696,120), and the box stands upright, 108 wide and 144 high.
    const r2 = (v: number[] | null) => v?.map((n) => Math.round(n * 100) / 100);
    await expect.poll(async () => r2(await shapeFractions(page, 'left'))).toEqual(r2(frac(642, 48, 108, 144)));
    await expect.poll(async () => r2(await shapeFractions(page, 'pair'))).toEqual(r2(frac(528 + 168 - 54, 216 - 168, 108, 336)));
    // The outline sits where the slide draws the member: the group's first child, turned with it.
    const drawn = await page.evaluate(() => {
      const frame = document.querySelector('.dp-pptx__frame')!.getBoundingClientRect();
      const group = [...document.querySelectorAll<HTMLElement>('.dp-pptx__frame .dp-slide__el')].find((e) => e.querySelector('.dp-slide__el'))!;
      const box = group.querySelector('.dp-slide__el')!.getBoundingClientRect();
      return [(box.x - frame.x) / frame.width, (box.y - frame.y) / frame.height, box.width / frame.width, box.height / frame.height].map((n) => Math.round(n * 100) / 100);
    });
    expect(drawn).toEqual(r2(frac(642, 48, 108, 144)));
  });

  test('SmartArt shapes are cited by their modelId and outlined where the diagram draws them (C3E)', async ({ page }) => {
    const bytes = new DeckBuilder()
      .slide([
        { id: 2, name: 'Title 1', x: 96, y: 27, w: 768, h: 81, text: 'Process' },
        {
          id: 3,
          name: 'Diagram 2',
          x: 96,
          y: 162,
          w: 768,
          h: 270,
          smartArt: [
            { modelId: '{6A0C1E2B-0000-4000-8000-000000000001}', x: 120, y: 220, w: 200, h: 120, text: 'Gather' },
            { modelId: '{6A0C1E2B-0000-4000-8000-000000000002}', x: 380, y: 220, w: 200, h: 120, text: 'Build' },
          ],
        },
      ])
      .build();
    await openBuilt(page, bytes, 'pptx');
    const res = await cite(page, [
      { id: 'build', target: { type: 'slide', slide: 1, shape: '6a0c1e2b-0000-4000-8000-000000000002' } },
      { id: 'gather', target: { type: 'slide', slide: 1, shape: '{6A0C1E2B-0000-4000-8000-000000000001}' } },
      { id: 'diagram', target: { type: 'slide', slide: 1, shape: 'Diagram 2' } },
      // The drawing's own cNvPr ids (0) are not used.
      { id: 'zero', target: { type: 'slide', slide: 1, shape: '0' } },
    ]);
    expect(res.map((r) => [r.id, r.status])).toEqual([
      ['build', 'found'],
      ['gather', 'found'],
      ['diagram', 'found'],
      ['zero', 'not-found'],
    ]);
    await goTo(page, 'build');
    await expect.poll(() => shapeFractions(page, 'build')).toEqual(frac(380, 220, 200, 120));
    expect(await shapeFractions(page, 'gather')).toEqual(frac(120, 220, 200, 120));
    expect(await shapeFractions(page, 'diagram')).toEqual(frac(96, 162, 768, 270));
    // The outline sits on the drawn diagram shape: the element holding "Build".
    const drawn = await page.evaluate(() => {
      const frame = document.querySelector('.dp-pptx__frame')!.getBoundingClientRect();
      const el = [...document.querySelectorAll<HTMLElement>('.dp-pptx__frame .dp-slide__el')].filter((e) => e.textContent?.trim() === 'Build').pop()!;
      const box = el.getBoundingClientRect();
      return [(box.x - frame.x) / frame.width, (box.y - frame.y) / frame.height, box.width / frame.width, box.height / frame.height].map((n) => Math.round(n * 100) / 100);
    });
    expect(drawn).toEqual(frac(380, 220, 200, 120).map((n) => Math.round(n * 100) / 100));
  });

  test('goTo a hidden slide while presenting shows it, and stepping goes on to the next shown slide (C3B)', async ({ page }) => {
    const bytes = new DeckBuilder()
      .slide([{ id: 2, name: 'Title 1', x: 96, y: 54, w: 768, h: 108, text: 'First slide' }])
      .slide([{ id: 2, name: 'Title 1', x: 96, y: 27, w: 768, h: 81, text: 'Backup slide' }], { hidden: true })
      .slide([{ id: 2, name: 'Title 1', x: 96, y: 54, w: 768, h: 108, text: 'Last slide' }])
      .build();
    await openBuilt(page, bytes, 'pptx');
    const [r] = await cite(page, [{ id: 'backup', target: { type: 'slide', slide: 2, shape: 'Title 1' } }]);
    expect(r).toMatchObject({ status: 'found', page: 2 });
    await page.getByRole('button', { name: 'Present' }).click();
    const show = page.getByRole('dialog');
    await expect(show.locator('.dp-presenter__count')).toHaveText('1 / 2');
    await goTo(page, 'backup');
    await expect(show.locator('.dp-presenter__count')).toHaveText('Hidden');
    await expect(show).toContainText('Backup slide');
    await expect.poll(() => shapeFractions(page, 'backup', '.dp-presenter__stage')).toEqual(frac(96, 27, 768, 81));
    await show.press('ArrowRight');
    await expect(show.locator('.dp-presenter__count')).toHaveText('2 / 2');
    await expect(show).toContainText('Last slide');
    await goTo(page, 'backup');
    await show.press('ArrowLeft');
    await expect(show.locator('.dp-presenter__count')).toHaveText('1 / 2');
  });
});
