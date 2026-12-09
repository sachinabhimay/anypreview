import { expect, test, type Page } from '@playwright/test';

/**
 * Rotating a picture (IMG-ROT): every quarter turn, several times round, at each zoom mode and a
 * fixed scale, logs nothing to the console, and the picture's box and the drawn picture have the
 * turned size at the scale the viewer reports. Checked through geometry, not screenshots.
 */

/** landscape.png is 1200 × 750 (apps/demo/scripts/make-samples.mjs). */
const NATURAL = { w: 1200, h: 750 };
/** The image renderer's own padding around the picture (ImageRenderer.tsx). */
const PAD = 32;

async function open(page: Page, file: string, extra = '') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light${extra}`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp.status)).toBe('loaded');
  await expect(page.locator('.dp-image__box img')).toBeVisible();
}

type Geometry = { rotation: number; scale: number; box: { w: number; h: number }; img: { w: number; h: number }; avail: { w: number; h: number } };

async function geometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const state = window.__cite.handle()!.getState();
    const box = document.querySelector<HTMLElement>('.dp-image__box')!;
    const img = box.querySelector('img')!.getBoundingClientRect();
    const body = box.closest<HTMLElement>('.dp-body')!;
    return {
      rotation: state.rotation,
      scale: state.scale ?? NaN,
      box: { w: box.offsetWidth, h: box.offsetHeight },
      img: { w: img.width, h: img.height },
      avail: { w: body.clientWidth, h: body.clientHeight },
    };
  });
}

/** The picture is drawn turned, at the reported scale, filling its box, and the zoom mode holds. */
async function expectGeometry(page: Page, zoom: string | number, rotation: number) {
  await expect.poll(async () => (await geometry(page)).rotation).toBe(rotation);
  const sideways = rotation % 180 !== 0;
  const turned = sideways ? { w: NATURAL.h, h: NATURAL.w } : NATURAL;
  // The layout settles (fit modes depend on the scroll bars), then stays put.
  await expect
    .poll(async () => {
      const g = await geometry(page);
      return Math.abs(g.box.w - turned.w * g.scale) <= 1 && Math.abs(g.box.h - turned.h * g.scale) <= 1;
    })
    .toBe(true);
  const g = await geometry(page);
  const tag = `zoom ${zoom}, rotation ${rotation}: ${JSON.stringify(g)}`;
  // The drawn (rotated) picture covers the box exactly.
  expect(Math.abs(g.img.w - g.box.w), tag).toBeLessThanOrEqual(1);
  expect(Math.abs(g.img.h - g.box.h), tag).toBeLessThanOrEqual(1);

  const fitW = (g.avail.w - PAD) / turned.w;
  const fitH = (g.avail.h - PAD) / turned.h;
  const want = typeof zoom === 'number' ? zoom : zoom === 'actual' ? 1 : zoom === 'fit-width' ? fitW : zoom === 'fit-page' ? Math.min(fitW, fitH) : Math.min(1, fitW, fitH);
  // Fit modes depend on whether scroll bars show; allow the width of one.
  const tol = typeof zoom === 'number' || zoom === 'actual' ? 0.001 : 20 / Math.min(turned.w, turned.h);
  expect(Math.abs(g.scale - want), tag).toBeLessThanOrEqual(tol);
}

const ZOOMS: Array<string | number> = ['auto', 'fit-page', 'fit-width', 'actual', 0.5, 2];

test.describe('rotating a picture (IMG-ROT)', () => {
  // Every console error or warning and uncaught error fails the test: React logs an update loop
  // ("Maximum update depth exceeded") rather than throwing it.
  let logged: string[] = [];
  test.beforeEach(({ page }) => {
    logged = [];
    page.on('console', (msg) => {
      // Firefox's own engine notices (bounce tracking, microtask reordering…), not the page's console calls.
      if (msg.text().startsWith('[JavaScript Warning:')) return;
      if (msg.type() === 'error' || msg.type() === 'warning') logged.push(`${msg.type()}: ${msg.text().split('\n')[0]}`);
    });
    page.on('pageerror', (e) => logged.push(`pageerror: ${e.message}`));
  });
  test.afterEach(async ({ page }) => {
    // Let any late effects run before the last look at the console.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});
    expect(logged, 'console errors and warnings').toEqual([]);
  });

  test('every quarter turn at every zoom: no console errors or warnings, the turned size at the reported scale', async ({ page }) => {
    await open(page, 'landscape.png');
    let rotation = 0;
    for (const zoom of ZOOMS) {
      await page.evaluate((z) => window.__cite.handle()!.setZoom(z), zoom);
      // Twice round: 90, 180, 270, 0, 90, …
      for (let i = 0; i < 8; i++) {
        await page.evaluate(() => window.__cite.handle()!.rotate());
        rotation = (rotation + 90) % 360;
        await expectGeometry(page, zoom, rotation);
      }
    }
    // Quick turns without waiting in between, then a zoom change while sideways.
    await page.evaluate(() => {
      const h = window.__cite.handle()!;
      h.setZoom('fit-page');
      for (let i = 0; i < 5; i++) h.rotate();
      h.setZoom('fit-width');
    });
    rotation = (rotation + 450) % 360;
    await expectGeometry(page, 'fit-width', rotation);
    // Let any late effects run before the last look at the console.
  });

  test('the toolbar button turns the picture without console errors', async ({ page }) => {
    await open(page, 'landscape.png', '&toolbar=1');
    const button = page.getByRole('button', { name: 'Rotate' });
    for (let i = 1; i <= 4; i++) {
      await button.click();
      await expectGeometry(page, 'auto', (i * 90) % 360);
    }
  });

  // useFitScale is shared: the same turns and zooms on the other renderers that use it.
  for (const file of ['report.pdf', 'slides.pptx', 'report.docx']) {
    test(`${file}: every zoom and quarter turn settles without console errors`, async ({ page }) => {
      test.slow();
      await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light`);
      await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
      expect(await page.evaluate(() => window.__dp.status)).toBe('loaded');
      for (const zoom of ['fit-page', 'fit-width', 2]) {
        await page.evaluate((z) => window.__cite.handle()!.setZoom(z), zoom);
        for (let i = 0; i < 4; i++) await page.evaluate(() => window.__cite.handle()!.rotate());
        // Rotation only applies where the renderer supports it; the scale settles to a number either way.
        await expect.poll(() => page.evaluate(() => window.__cite.handle()!.getState().scale)).toEqual(expect.any(Number));
        if (typeof zoom === 'number') await expect.poll(() => page.evaluate(() => window.__cite.handle()!.getState().scale)).toBe(zoom);
      }
    });
  }
});
