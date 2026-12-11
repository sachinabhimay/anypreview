/**
 * Playwright helpers for Excel behaviour tests: serve a workbook built in the test to the harness
 * with `page.route`, find cells, and measure overflowing text against column edges.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { parseRef } from './xlsx';

export interface OpenOptions {
  /** Extra harness query, e.g. "&edit=1&mode=edit". */
  query?: string;
  /** Toolbar zoom (a preset: 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4). */
  zoom?: number;
  name?: string;
}

let served = 0;

/** Opens `bytes` in the harness, served from a made-up URL, and waits for the grid. */
export async function openWorkbook(page: Page, bytes: Uint8Array, opts: OpenOptions = {}): Promise<void> {
  const name = opts.name ?? `t${++served}-${Date.now()}.xlsx`;
  const url = `/__built__/${name}`;
  await page.route(`**${url}`, (route) =>
    route.fulfill({ status: 200, body: Buffer.from(bytes), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
  );
  const toolbar = opts.zoom !== undefined || opts.query?.includes('edit=') ? '&toolbar=1' : '';
  await page.goto(`/harness.html?file=${encodeURIComponent(url)}&theme=light${toolbar}${opts.query ?? ''}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await expect(page.locator('.dp-xl table')).toBeVisible();
  // The grid measures text again when web fonts finish loading (useFontsVersion), which can move
  // column edges. On a busy machine that lands after the grid shows, under a test's first click.
  // fonts.ready resolves at once when no load has started yet, so wait until no font is loading
  // across two frames in a row (X1D: a late font load narrowed spilled text between two reads).
  await page.evaluate(async () => {
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    for (let quiet = 0; quiet < 2; ) {
      await document.fonts.ready;
      await frames();
      quiet = document.fonts.status === 'loaded' ? quiet + 1 : 0;
    }
  });
  if (opts.zoom !== undefined && opts.zoom !== 1) {
    await page.locator('.dp-toolbar__zoom').selectOption(String(opts.zoom));
    await expect
      .poll(() => page.locator('.dp-xl__canvas').evaluate((el) => Number(getComputedStyle(el).zoom)))
      .toBeCloseTo(opts.zoom, 3);
  }
}

/** The cell at an A1 reference. */
export const cell = (page: Page, ref: string): Locator => {
  const { row, col } = parseRef(ref);
  return page.locator(`.dp-xl td[data-cell="${row},${col}"]`);
};

/** The overflow box drawn for the text of `ref` (by the cell itself, or a copy by a mounted neighbour). */
export const spill = (page: Page, ref: string): Locator => {
  const { row, col } = parseRef(ref);
  return page.locator(`.dp-xl [data-spill="${row},${col}"]`);
};

export interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
}

export interface SpillGeometry {
  /** The box the text may be drawn in (clipped at its edges). */
  box: Rect;
  /** The text itself. */
  text: Rect;
  /** The part of the text that shows: the text clipped to the box. */
  shown: Rect;
  mode: string;
  /** The text was drawn by another cell (the owner is not mounted). */
  copy: boolean;
}

export async function rect(loc: Locator): Promise<Rect> {
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
  });
}

/** Geometry of the overflowing text of `ref`, or undefined when it doesn't overflow. */
export async function spillGeometry(page: Page, ref: string): Promise<SpillGeometry | undefined> {
  const { row, col } = parseRef(ref);
  return page.evaluate((key) => {
    const box = document.querySelector<HTMLElement>(`.dp-xl [data-spill="${key}"]`);
    if (!box) return undefined;
    const text = box.querySelector<HTMLElement>('.dp-xl__spilltext')!;
    // The text's own extent: a range over its contents, not the flex box around it.
    const range = document.createRange();
    range.selectNodeContents(text);
    const t = range.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const r = (x: { left: number; right: number; top: number; bottom: number }) => ({ left: x.left, right: x.right, top: x.top, bottom: x.bottom, width: x.right - x.left });
    const shown = { left: Math.max(t.left, b.left), right: Math.min(t.right, b.right), top: Math.max(t.top, b.top), bottom: Math.min(t.bottom, b.bottom) };
    return { box: r(b), text: r(t), shown: r(shown), mode: box.dataset.spillMode ?? '', copy: box.getAttribute('aria-hidden') === 'true' };
  }, `${row},${col}`);
}

/** Like spillGeometry, but fails the test when there is no overflow box. */
export async function mustSpill(page: Page, ref: string): Promise<SpillGeometry> {
  await expect(spill(page, ref)).toHaveCount(1);
  const g = await spillGeometry(page, ref);
  expect(g, `${ref} overflows`).toBeDefined();
  return g!;
}

/** Edges of a mounted cell, in viewport px. */
export const edges = (page: Page, ref: string): Promise<Rect> => rect(cell(page, ref));

/** Screen px per sheet px. */
export const zoomOf = (page: Page): Promise<number> =>
  page.locator('.dp-xl__canvas').evaluate((el) => (el as HTMLElement).getBoundingClientRect().width / (el as HTMLElement).offsetWidth);

/** Scrolls the grid so sheet x (CSS px from the left of the grid, before zoom) is at the left. */
export async function scrollGridTo(page: Page, x: number): Promise<void> {
  await page.locator('.dp-xl__scroll').evaluate((el, x) => {
    const canvas = el.querySelector<HTMLElement>('.dp-xl__canvas')!;
    const scale = canvas.getBoundingClientRect().width / canvas.offsetWidth;
    el.scrollLeft = x * scale;
  }, x);
}
