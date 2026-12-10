import { readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { waitForStable } from './fixtures/settle';

/**
 * Region citations (C2) and cited pages (C1D): boxes and polygons on PDF, picture, Word and
 * PowerPoint pages are drawn in a layer on the page, at the place the units say, at every zoom and
 * rotation. Checked through geometry (the drawn shape against the page's box), not screenshots.
 */

async function open(page: Page, file: string) {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp.status)).toBe('loaded');
  // Geometry is measured against the laid-out page: let late layout (web fonts) finish first.
  await waitForStable(page);
}

async function cite(page: Page, list: Citation[]): Promise<CitationResult[]> {
  const before = await page.evaluate(() => window.__cite.resolved.length);
  await page.evaluate((l) => window.__cite.handle()!.citations.set(l), list);
  await page.waitForFunction((n) => window.__cite.resolved.length > n, before, { timeout: 30_000 });
  return page.evaluate(() => window.__cite.resolved[window.__cite.resolved.length - 1]!);
}

type Box = { x: number; y: number; w: number; h: number };

/** The bounding box of a citation's first drawn shape, in client px. */
async function shapeBox(page: Page, id: string): Promise<Box | null> {
  return page.evaluate((cid) => {
    const el = [...document.querySelectorAll('.dp-citation-regions [data-citation]')].find((e) => e.getAttribute('data-citation') === cid);
    if (!el) return null;
    // From the shape's geometry in the page's layer (Firefox's client rect includes the stroke).
    const svg = (el as SVGGraphicsElement).ownerSVGElement!.getBoundingClientRect();
    const b = (el as SVGGraphicsElement).getBBox();
    return { x: svg.left + b.x * svg.width, y: svg.top + b.y * svg.height, w: b.width * svg.width, h: b.height * svg.height };
  }, id);
}

async function elementBox(page: Page, selector: string, index = 0): Promise<Box> {
  return page.evaluate(
    ([sel, i]) => {
      const r = document.querySelectorAll(sel)[i]!.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    },
    [selector, index] as const,
  );
}

/** The shape lies at fractions [x, y, w, h] of the page box, to within `tol` px. */
async function expectAt(page: Page, id: string, pageSelector: string, pageIndex: number, f: [number, number, number, number], tol = 1.5) {
  await expect.poll(() => shapeBox(page, id), { timeout: 10_000 }).not.toBeNull();
  const p = await elementBox(page, pageSelector, pageIndex);
  const s = (await shapeBox(page, id))!;
  const want = { x: p.x + f[0] * p.w, y: p.y + f[1] * p.h, w: f[2] * p.w, h: f[3] * p.h };
  expect(Math.abs(s.x - want.x), `left ${s.x} vs ${want.x}`).toBeLessThanOrEqual(tol);
  expect(Math.abs(s.y - want.y), `top ${s.y} vs ${want.y}`).toBeLessThanOrEqual(tol);
  expect(Math.abs(s.w - want.w), `width ${s.w} vs ${want.w}`).toBeLessThanOrEqual(tol);
  expect(Math.abs(s.h - want.h), `height ${s.h} vs ${want.h}`).toBeLessThanOrEqual(tol);
  return p;
}

async function zoomTo(page: Page, zoom: number) {
  await page.evaluate((z) => window.__cite.handle()!.setZoom(z), zoom);
  await expect.poll(() => page.evaluate(() => window.__cite.handle()!.getState().scale)).toBeCloseTo(zoom, 2);
}

/** Wait until the page box has a size for this scale (renderers resize pages after the scale changes). */
async function settle(page: Page) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/**
 * A one-page PDF with a black rectangle at a known place in user space, so the drawn bitmap can
 * be compared with the overlay (an independent check of rotation, CropBox and UserUnit).
 */
function makePdf({ media, crop, rotate = 0, userUnit, rect }: { media: number[]; crop?: number[]; rotate?: number; userUnit?: number; rect: [number, number, number, number] }) {
  const content = `0 0 0 rg ${rect.join(' ')} re f`;
  const pageDict = [`/Type /Page /Parent 2 0 R /MediaBox [${media.join(' ')}]`, crop ? `/CropBox [${crop.join(' ')}]` : '', rotate ? `/Rotate ${rotate}` : '', userUnit ? `/UserUnit ${userUnit}` : '', '/Contents 4 0 R /Resources << >>'].join(' ');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', `<< ${pageDict} >>`, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
  let out = '%PDF-1.7\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Is the PDF bitmap dark at fractions (x, y) of the page? */
async function inkAt(page: Page, x: number, y: number) {
  return page.evaluate(
    ([fx, fy]) => {
      const canvas = document.querySelector<HTMLCanvasElement>('.dp-pdf__page canvas')!;
      const px = canvas.getContext('2d')!.getImageData(Math.floor(fx * canvas.width), Math.floor(fy * canvas.height), 1, 1).data;
      return px[0]! < 80 && px[3]! > 200;
    },
    [x, y] as const,
  );
}

test.describe('PDF', () => {
  test('points with the bottom-left origin, at two zoom levels, and goTo scrolls the box into view', async ({ page }) => {
    await open(page, 'report.pdf');
    await expect(page.locator('.dp-pdf__page[data-state="drawn"]').first()).toBeAttached({ timeout: 20_000 });
    const size = await page.evaluate(async () => {
      const el = document.querySelector<HTMLElement>('.dp-pdf__page')!;
      return { w: el.offsetWidth, h: el.offsetHeight };
    });
    expect(size.w).toBeGreaterThan(0);
    // report.pdf is US letter (612 × 792 pt). A box 1 in from the left and 2 in from the bottom.
    const [r] = await cite(page, [{ id: 'pt', target: { type: 'region', page: 2, box: [72, 144, 216, 72], units: 'pt' } }]);
    expect(r).toMatchObject({ id: 'pt', status: 'found', page: 2 });
    const want: [number, number, number, number] = [72 / 612, (792 - 216) / 792, 216 / 612, 72 / 792];
    for (const zoom of [1, 2]) {
      await zoomTo(page, zoom);
      await settle(page);
      const p = await expectAt(page, 'pt', '.dp-pdf__page', 1, want);
      expect(p.w).toBeCloseTo(612 * (96 / 72) * zoom, 0);
    }
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('pt'));
    await expect.poll(async () => {
      const body = (await page.locator('.dp-body').boundingBox())!;
      const s = await shapeBox(page, 'pt');
      return !!s && s.y >= body.y && s.y + s.h <= body.y + body.height;
    }).toBe(true);
    await expect(page.locator('.dp-citation-region--active')).toHaveCount(1);
    expect((await page.evaluate(() => window.__cite.handle()!.getState().citations)).active).toBe('pt');
  });

  test('a page smaller than the page box\'s minimum size: the overlay covers the bitmap only (C2B)', async ({ page }) => {
    await open(page, 'report.pdf');
    await expect(page.locator('.dp-pdf__page[data-state="drawn"]').first()).toBeAttached({ timeout: 20_000 });
    await cite(page, [{ id: 'all', target: { type: 'region', page: 1, box: [0, 0, 1, 1], units: 'fraction' } }]);
    // At 20%, US letter is about 163 × 211 px, under the page box's 200 × 260 minimum.
    await zoomTo(page, 0.2);
    await expect.poll(() => page.locator('.dp-pdf__page').first().evaluate((el) => Number.parseFloat((el as HTMLElement).style.width))).toBeLessThan(200);
    await settle(page);
    const box = await elementBox(page, '.dp-pdf__page', 0);
    const canvas = await elementBox(page, '.dp-pdf__page canvas', 0);
    expect(box.h - canvas.h).toBeGreaterThan(20);
    await expect.poll(async () => {
      const s = await shapeBox(page, 'all');
      return s && [s.x - canvas.x, s.y - canvas.y, s.w - canvas.w, s.h - canvas.h].every((d) => Math.abs(d) <= 1.5);
    }).toBe(true);
  });

  test('a rotated page with a CropBox offset: the box lies over the drawn rectangle, at two zoom levels and turned by the viewer', async ({ page }) => {
    // Unrotated, the CropBox is 400 × 600 from (100, 100); /Rotate 90 shows it 600 × 400.
    const rect: [number, number, number, number] = [150, 600, 100, 50];
    await page.route('**/samples/region-rotated.pdf', (route) => route.fulfill({ body: makePdf({ media: [0, 0, 612, 792], crop: [100, 100, 500, 700], rotate: 90, rect }), contentType: 'application/pdf' }));
    await open(page, 'region-rotated.pdf');
    await expect(page.locator('.dp-pdf__page[data-state="drawn"]')).toBeAttached({ timeout: 20_000 });
    const [r] = await cite(page, [{ id: 'rot', target: { type: 'region', page: 1, box: rect, units: 'pt' } }]);
    expect(r!.status).toBe('found');
    // Before rotation: x 50/400, y (700 - 650)/600, w 100/400, h 50/600; turned clockwise.
    const want: [number, number, number, number] = [1 - 100 / 600, 50 / 400, 50 / 600, 100 / 400];
    for (const zoom of [1, 2]) {
      await zoomTo(page, zoom);
      await expect(page.locator('.dp-pdf__page[data-state="drawn"]')).toBeAttached();
      await settle(page);
      const p = await expectAt(page, 'rot', '.dp-pdf__page', 0, want);
      expect(p.w / p.h).toBeCloseTo(600 / 400, 2);
      // The bitmap has the rectangle where the overlay is, and nothing just outside it.
      expect(await inkAt(page, want[0] + want[2] / 2, want[1] + want[3] / 2)).toBe(true);
      expect(await inkAt(page, want[0] - 0.02, want[1] + want[3] / 2)).toBe(false);
    }
    // The viewer turns the page a quarter: the box turns with it.
    await page.evaluate(() => window.__cite.handle()!.rotate());
    await expect.poll(() => page.evaluate(() => window.__cite.handle()!.getState().rotation)).toBe(90);
    await expect(page.locator('.dp-pdf__page[data-state="drawn"]')).toBeAttached();
    await settle(page);
    const [x, y, w, h] = want;
    const turned: [number, number, number, number] = [1 - y - h, x, h, w];
    await expectAt(page, 'rot', '.dp-pdf__page', 0, turned);
    expect(await inkAt(page, turned[0] + turned[2] / 2, turned[1] + turned[3] / 2)).toBe(true);
  });

  test('UserUnit: inches are physical, points are user-space units', async ({ page }) => {
    const rect: [number, number, number, number] = [50, 100, 100, 50];
    await page.route('**/samples/region-userunit.pdf', (route) => route.fulfill({ body: makePdf({ media: [0, 0, 300, 400], userUnit: 2, rect }), contentType: 'application/pdf' }));
    await open(page, 'region-userunit.pdf');
    await expect(page.locator('.dp-pdf__page[data-state="drawn"]')).toBeAttached({ timeout: 20_000 });
    // The rectangle in inches from the top-left: x 50 × 2 / 72, y (400 - 150) × 2 / 72.
    await cite(page, [
      { id: 'pt', target: { type: 'region', page: 1, box: rect, units: 'pt' } },
      { id: 'in', target: { type: 'region', page: 1, box: [100 / 72, 500 / 72, 200 / 72, 100 / 72], units: 'in' } },
    ]);
    await zoomTo(page, 1);
    await settle(page);
    const want: [number, number, number, number] = [50 / 300, 250 / 400, 100 / 300, 50 / 400];
    const p = await expectAt(page, 'pt', '.dp-pdf__page', 0, want);
    await expectAt(page, 'in', '.dp-pdf__page', 0, want);
    // The page is drawn at its physical size: 600 × 800 pt.
    expect(p.w).toBeCloseTo(600 * (96 / 72), 0);
    expect(await inkAt(page, want[0] + want[2] / 2, want[1] + want[3] / 2)).toBe(true);
  });

  test('statuses: a page that does not exist, a region off the page, bad numbers, and a partly visible one', async ({ page }) => {
    await open(page, 'report.pdf');
    const results = await cite(page, [
      { id: 'nopage', target: { type: 'region', page: 99, box: [0, 0, 0.1, 0.1], units: 'fraction' } },
      { id: 'off', target: { type: 'region', page: 1, box: [1.2, 0.1, 0.1, 0.1], units: 'fraction' } },
      { id: 'nan', target: { type: 'region', page: 1, box: [Number.NaN, 0, 0.1, 0.1], units: 'fraction' } },
      { id: 'partly', target: { type: 'region', page: 1, box: [0.9, 0.9, 0.5, 0.5], units: 'fraction' } },
    ]);
    // NaN goes through structured cloning as NaN.
    expect(results.map((r) => [r.id, r.status, r.reason])).toEqual([
      ['nopage', 'not-found', 'out-of-range'],
      ['off', 'not-found', 'out-of-range'],
      ['nan', 'not-found', 'invalid'],
      ['partly', 'found', undefined],
    ]);
    await expectAt(page, 'partly', '.dp-pdf__page', 0, [0.9, 0.9, 0.1, 0.1]);
    await expect(page.locator('.dp-citation-regions [data-citation]')).toHaveCount(1);
  });

  test('clicking a region reports it (CIT-6)', async ({ page }) => {
    await open(page, 'report.pdf');
    await cite(page, [{ id: 'click', target: { type: 'region', page: 1, box: [0.2, 0.2, 0.3, 0.1], units: 'fraction' } }]);
    const s = (await (async () => {
      await expect.poll(() => shapeBox(page, 'click')).not.toBeNull();
      return shapeBox(page, 'click');
    })())!;
    await page.mouse.click(s.x + s.w / 2, s.y + s.h / 2);
    await expect.poll(() => page.evaluate(() => window.__cite.clicks)).toEqual(['click']);
  });

  test('pages citations outline each cited page, the active one stronger (C1D)', async ({ page }) => {
    await open(page, 'report.pdf');
    await cite(page, [
      { id: 'pp', target: { type: 'pages', from: 1, to: 2 } },
      { id: 'one', target: { type: 'pages', from: 2 } },
    ]);
    await expect(page.locator('.dp-citation-page')).toHaveCount(3);
    // report.pdf has two pages: 'pp' outlines both, 'one' the second again.
    await expectAt(page, 'pp', '.dp-pdf__page', 0, [0, 0, 1, 1]);
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('pp'));
    await expect(page.locator('.dp-citation-page--active')).toHaveCount(2);
  });
});

test.describe('pictures', () => {
  test('pixels and fractions on a picture, at two zoom levels and turned by the viewer', async ({ page }) => {
    await open(page, 'landscape.png');
    await expect(page.locator('.dp-image__box img')).toBeVisible();
    // landscape.png is 1200 × 750 px.
    const results = await cite(page, [
      { id: 'px', target: { type: 'region', page: 1, box: [120, 75, 360, 150], units: 'px' } },
      { id: 'poly', target: { type: 'region', page: 1, polygon: [0.5, 0.5, 0.9, 0.5, 0.9, 0.9], units: 'fraction' } },
    ]);
    expect(results.map((r) => r.status)).toEqual(['found', 'found']);
    const want: [number, number, number, number] = [0.1, 0.1, 0.3, 0.2];
    for (const zoom of [0.5, 1]) {
      await zoomTo(page, zoom);
      await settle(page);
      const p = await expectAt(page, 'px', '.dp-image__box', 0, want);
      expect(p.w).toBeCloseTo(1200 * zoom, 0);
      await expectAt(page, 'poly', '.dp-image__box', 0, [0.5, 0.5, 0.4, 0.4]);
    }
    await page.evaluate(() => window.__cite.handle()!.rotate());
    await settle(page);
    await expectAt(page, 'px', '.dp-image__box', 0, [1 - 0.1 - 0.2, 0.1, 0.2, 0.3]);
  });

  test('inches and points at the picture\'s own resolution (C2B)', async ({ page }) => {
    // landscape.png (1200 × 750 px) with a pHYs chunk saying 300 × 150 DPI.
    const png = readFileSync(new URL('../../apps/demo/public/samples/landscape.png', import.meta.url));
    const data = Buffer.alloc(9);
    data.writeUInt32BE(Math.round(300 / 0.0254), 0);
    data.writeUInt32BE(Math.round(150 / 0.0254), 4);
    data[8] = 1;
    const body = Buffer.concat([Buffer.from('pHYs', 'latin1'), data]);
    const chunk = Buffer.concat([Buffer.from([0, 0, 0, 9]), body, Buffer.alloc(4)]);
    chunk.writeUInt32BE(crc32(body), 17);
    // After the signature (8) and IHDR (25).
    const dpiPng = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
    await page.route('**/samples/dpi.png', (route) => route.fulfill({ body: dpiPng, contentType: 'image/png' }));
    await open(page, 'dpi.png');
    await expect(page.locator('.dp-image__box img')).toBeVisible();
    await cite(page, [
      { id: 'in', target: { type: 'region', page: 1, box: [1, 1, 1, 1], units: 'in' } },
      { id: 'pt', target: { type: 'region', page: 1, box: [72, 144, 72, 72], units: 'pt' } },
    ]);
    // One inch is 300 px across and 150 px down.
    await expectAt(page, 'in', '.dp-image__box', 0, [300 / 1200, 150 / 750, 300 / 1200, 150 / 750]);
    await expectAt(page, 'pt', '.dp-image__box', 0, [300 / 1200, 300 / 750, 300 / 1200, 150 / 750]);
  });

  test('a TIFF page in its own pixels', async ({ page }) => {
    await open(page, 'scan.tiff');
    await expect(page.locator('.dp-tiff__page img').first()).toBeVisible({ timeout: 20_000 });
    // scan.tiff is 480 × 300 px.
    await cite(page, [{ id: 't', target: { type: 'region', page: 1, box: [48, 30, 240, 150], units: 'px' } }]);
    await expectAt(page, 't', '.dp-tiff__page', 0, [0.1, 0.1, 0.5, 0.5]);
  });
});

test.describe('Word and PowerPoint', () => {
  test('a Word page: fractions and points of the laid-out page, at two zoom levels (acceptance 10)', async ({ page }) => {
    await open(page, 'report.docx');
    await expect(page.locator('.dp-docx__page').nth(1)).toBeAttached({ timeout: 20_000 });
    await cite(page, [
      { id: 'f', target: { type: 'region', page: 2, box: [0.25, 0.5, 0.5, 0.25], units: 'fraction' } },
      { id: 'in', target: { type: 'region', page: 1, box: [1, 1, 2, 0.5], units: 'in' } },
    ]);
    for (const zoom of [1, 1.5]) {
      await zoomTo(page, zoom);
      await settle(page);
      await expectAt(page, 'f', '.dp-docx__page', 1, [0.25, 0.5, 0.5, 0.25]);
      const p = await elementBox(page, '.dp-docx__page', 0);
      // Inches: 96 CSS px each at 100%, scaled with the page.
      const k = p.w / (await page.locator('.dp-docx__page').first().evaluate((el) => (el as HTMLElement).offsetWidth));
      expect(k).toBeCloseTo(zoom, 2);
      await expectAt(page, 'in', '.dp-docx__page', 0, [96 / (p.w / k), 96 / (p.h / k), 192 / (p.w / k), 48 / (p.h / k)]);
    }
  });

  test('a Word page that grows past its set height keeps its own coordinates (C2B)', async ({ page }) => {
    await open(page, 'report.docx');
    await expect(page.locator('.dp-docx__page').first()).toBeAttached({ timeout: 20_000 });
    const set = await page.locator('.dp-docx__page').first().evaluate((el) => Number.parseFloat((el as HTMLElement).style.minHeight));
    // Content that cannot break (a tall picture, a table row) makes the page taller than its paper.
    await page.locator('.dp-docx__page').first().evaluate((el) => {
      const tall = document.createElement('div');
      tall.style.height = '2000px';
      el.appendChild(tall);
    });
    const grown = await page.locator('.dp-docx__page').first().evaluate((el) => (el as HTMLElement).offsetHeight);
    expect(grown).toBeGreaterThan(set + 1000);
    await cite(page, [
      { id: 'in', target: { type: 'region', page: 1, box: [1, 1, 2, 0.5], units: 'in' } },
      { id: 'all', target: { type: 'region', page: 1, box: [0, 0, 1, 1], units: 'fraction' } },
    ]);
    const k = (await elementBox(page, '.dp-docx__page', 0)).h / grown;
    // An inch is 96 px from the page's top-left, not stretched over the grown page.
    await expectAt(page, 'in', '.dp-docx__page', 0, [96 / (((await elementBox(page, '.dp-docx__page', 0)).w) / k), 96 / grown, 192 / ((await elementBox(page, '.dp-docx__page', 0)).w / k), 48 / grown]);
    // The whole page is the paper, not the grown box.
    await expectAt(page, 'all', '.dp-docx__page', 0, [0, 0, 1, set / grown]);
  });

  test('a slide: fractions of the slide, at two zoom levels, and goTo brings a later slide into view', async ({ page }) => {
    await open(page, 'slides.pptx');
    await expect(page.locator('.dp-pptx__frame').first()).toBeVisible({ timeout: 20_000 });
    const count = await page.locator('.dp-pptx__frame').count();
    await cite(page, [
      { id: 's1', target: { type: 'region', page: 1, box: [0.1, 0.2, 0.3, 0.4], units: 'fraction' } },
      { id: 'last', target: { type: 'region', page: count, polygon: [0.6, 0.6, 0.9, 0.6, 0.9, 0.9, 0.6, 0.9], units: 'fraction' } },
    ]);
    for (const zoom of [0.75, 1.25]) {
      await zoomTo(page, zoom);
      await settle(page);
      await expectAt(page, 's1', '.dp-pptx__frame', 0, [0.1, 0.2, 0.3, 0.4]);
    }
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('last'));
    await expect.poll(async () => {
      const body = (await page.locator('.dp-body').boundingBox())!;
      const s = await shapeBox(page, 'last');
      return !!s && s.y >= body.y && s.y + s.h <= body.y + body.height;
    }).toBe(true);
    await expectAt(page, 'last', '.dp-pptx__frame', count - 1, [0.6, 0.6, 0.3, 0.3]);
  });
});

test('formats without pages report regions as unsupported', async ({ page }) => {
  await open(page, 'notes.txt');
  const [r] = await cite(page, [{ id: 'x', target: { type: 'region', page: 1, box: [0, 0, 0.5, 0.5], units: 'fraction' } }]);
  expect(r).toMatchObject({ status: 'unsupported', reason: 'target' });
});
