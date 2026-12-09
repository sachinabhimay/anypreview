import { expect, test, type Page } from '@playwright/test';

/**
 * Citation colours (C1C): text under both highlights keeps WCAG 2.2 AA text contrast (4.5:1), and
 * region and page outlines keep 3:1 against the page (1.4.11), in the light and dark themes and in
 * forced-colors mode. Measured from the computed colours of the drawn highlight and the element
 * under it, not screenshots.
 */

async function open(page: Page, file: string, theme: 'light' | 'dark') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=${theme}`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp.status)).toBe('loaded');
}

async function cite(page: Page, list: Citation[]): Promise<CitationResult[]> {
  const before = await page.evaluate(() => window.__cite.resolved.length);
  await page.evaluate((l) => window.__cite.handle()!.citations.set(l), list);
  await page.waitForFunction((n) => window.__cite.resolved.length > n, before, { timeout: 30_000 });
  return page.evaluate(() => window.__cite.resolved[window.__cite.resolved.length - 1]!);
}

type Rgba = [number, number, number, number];

function parse(c: string): Rgba {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) throw new Error(`colour ${c}`);
  const [r = 0, g = 0, b = 0, a = 1] = m[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
  return [r, g, b, a];
}

/** `top` drawn over `bottom` (opaque). */
const over = ([r, g, b, a]: Rgba, [R, G, B]: Rgba): Rgba => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];

function luminance([r, g, b]: Rgba) {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function ratio(a: Rgba, b: Rgba) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The colours under a highlight: its fill, the text's colour, and the opaque background under it. */
function highlightColours(page: Page, name: string) {
  return page.evaluate((n) => {
    const h = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get(n);
    const range = h && [...h][0];
    if (!range) return null;
    const el = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement) as Element;
    let backdrop = 'rgb(255, 255, 255)';
    for (let e: Element | null = el; e; e = e.parentElement) {
      const bg = getComputedStyle(e).backgroundColor;
      if (bg && bg !== 'transparent' && !/,\s*0\)$/.test(bg)) {
        backdrop = bg;
        break;
      }
    }
    const pseudo = getComputedStyle(el, `::highlight(${n})`);
    return { fill: pseudo.backgroundColor, ink: pseudo.color, text: getComputedStyle(el).color, backdrop };
  }, name);
}

/** Text contrast on a highlight (its own text colour where it sets one, as forced colours do). */
async function textContrast(page: Page, name: string) {
  const c = await highlightColours(page, name);
  expect(c, `${name} is drawn`).not.toBeNull();
  const back = over(parse(c!.fill), parse(c!.backdrop));
  return { ratio: ratio(parse(c!.ink || c!.text), back), fill: c!.fill };
}

test.describe('text highlights', () => {
  // Reading a highlight's computed colours (getComputedStyle with ::highlight) is Chromium's.
  test.skip(({ browserName }) => browserName !== 'chromium', 'computed ::highlight styles');

  for (const theme of ['light', 'dark'] as const) {
    for (const file of ['notes.txt', 'report.pdf']) {
      test(`${file}, ${theme} theme: text on both highlights is 4.5:1 or more, and the active one is stronger`, async ({ page }) => {
        await open(page, file, theme);
        const list: Citation[] =
          file === 'report.pdf'
            ? [
                { id: 'a', target: { type: 'quote', quote: 'XLSX Own renderer Next', page: 2 } },
                { id: 'b', target: { type: 'quote', quote: 'Pages are re-rendered at the new scale' } },
              ]
            : [
                { id: 'a', target: { type: 'chars', start: 0, end: 12 } },
                { id: 'b', target: { type: 'chars', start: 20, end: 40 } },
              ];
        const results = await cite(page, list);
        expect(results.every((r) => r.status === 'found')).toBe(true);
        await page.evaluate(() => window.__cite.handle()!.citations.goTo('a'));
        await expect.poll(() => highlightColours(page, 'dp-citation-active')).not.toBeNull();
        const active = await textContrast(page, 'dp-citation-active');
        const other = await textContrast(page, 'dp-citation');
        expect(active.ratio).toBeGreaterThanOrEqual(4.5);
        expect(other.ratio).toBeGreaterThanOrEqual(4.5);
        // The active fill is more opaque than the others.
        expect(parse(active.fill)[3]).toBeGreaterThan(parse(other.fill)[3]);
      });
    }
  }

  test('forced colors: both highlights use system colour pairs', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await open(page, 'notes.txt', 'dark');
    await cite(page, [
      { id: 'a', target: { type: 'chars', start: 0, end: 12 } },
      { id: 'b', target: { type: 'chars', start: 20, end: 40 } },
    ]);
    await page.evaluate(() => window.__cite.handle()!.citations.goTo('a'));
    await expect.poll(() => highlightColours(page, 'dp-citation-active')).not.toBeNull();
    for (const name of ['dp-citation', 'dp-citation-active']) {
      const c = (await highlightColours(page, name))!;
      // System colours (Mark / Highlight), not the theme's blue, with their own text colour.
      expect(c.fill).not.toMatch(/^rgba\((56, 132|110, 160), 255/);
      expect(ratio(parse(c.ink), over(parse(c.fill), parse(c.backdrop)))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

test.describe('region and page outlines', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`${theme} theme: every outline is 3:1 or more against the page`, async ({ page }) => {
      await open(page, 'report.pdf', theme);
      await expect(page.locator('.dp-pdf__page canvas').first()).toBeAttached({ timeout: 20_000 });
      await cite(page, [
        { id: 'r1', target: { type: 'region', page: 1, box: [0.1, 0.1, 0.3, 0.1], units: 'fraction' } },
        { id: 'r2', target: { type: 'region', page: 1, box: [0.1, 0.4, 0.3, 0.1], units: 'fraction' } },
        { id: 'p', target: { type: 'pages', from: 1 } },
        { id: 'p2', target: { type: 'pages', from: 1 } },
      ]);
      await page.evaluate(() => window.__cite.handle()!.citations.goTo('r1'));
      await expect(page.locator('.dp-citation-regions polygon')).toHaveCount(4);
      const shapes = await page.evaluate(() =>
        [...document.querySelectorAll('.dp-citation-regions polygon')].map((p) => ({
          cls: p.getAttribute('class')!,
          stroke: getComputedStyle(p).stroke,
          opacity: getComputedStyle(p).strokeOpacity,
          page: getComputedStyle(p.closest('.dp-pdf__page')!).backgroundColor,
        })),
      );
      for (const s of shapes) {
        const stroke = parse(s.stroke);
        stroke[3] *= Number(s.opacity);
        const pageBg = parse(s.page);
        expect(ratio(over(stroke, pageBg), pageBg), s.cls).toBeGreaterThanOrEqual(3);
      }
    });
  }
});
