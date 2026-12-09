import { describe, expect, it } from 'vitest';
import { clipToPage, quarterTurns, regionToFractions, resolveRegion, turn, turnPoints, type RegionGeometry, type RegionPages } from '../src/citations/region';
import { resolveCitations } from '../src/citations/matcher';
import type { RegionTarget } from '../src/citations/types';

const letter: RegionGeometry = { width: 612, height: 792, unit: 'pt' };
const picture: RegionGeometry = { width: 1000, height: 500, unit: 'px' };
const pdf = (view: [number, number, number, number], rotate = 0, userUnit = 1): RegionGeometry => {
  const w = view[2] - view[0];
  const h = view[3] - view[1];
  return { width: rotate % 180 ? h : w, height: rotate % 180 ? w : h, unit: 'pt', pdf: { view, rotate, userUnit } };
};
const box = (b: [number, number, number, number], units: RegionTarget['units'], origin?: RegionTarget['origin']): RegionTarget => ({ type: 'region', page: 1, box: b, units, ...(origin ? { origin } : {}) });

/** The bounding box [x, y, w, h] of a flat point list. */
function bounds(p: number[] | undefined): number[] {
  expect(p).toBeDefined();
  const xs = p!.filter((_, i) => i % 2 === 0);
  const ys = p!.filter((_, i) => i % 2 === 1);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
}
const close = (a: number[], b: number[]) => {
  expect(a).toHaveLength(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));
};

describe('turning (rotation)', () => {
  it('rounds to quarter turns', () => {
    expect([0, 90, 180, 270, 360, -90, 450, 89, NaN].map(quarterTurns)).toEqual([0, 90, 180, 270, 0, 270, 90, 90, 0]);
  });
  it('turns a point clockwise with the page', () => {
    // The top-left corner goes to the top-right after a quarter turn clockwise, and so on.
    expect(turn(0, 0, 90)).toEqual([1, 0]);
    expect(turn(0, 1, 90)).toEqual([0, 0]);
    expect(turn(0, 0, 180)).toEqual([1, 1]);
    expect(turn(0, 0, 270)).toEqual([0, 1]);
    close(turn(0.25, 0.1, 90), [0.9, 0.25]);
    close(turn(0.25, 0.1, 270), [0.1, 0.75]);
    close(turnPoints([0.1, 0.2, 0.3, 0.4], 180), [0.9, 0.8, 0.7, 0.6]);
  });
});

describe('units (CIT-12)', () => {
  it('fractions are fractions of the page as shown', () => {
    close(bounds(regionToFractions(box([0.1, 0.2, 0.3, 0.4], 'fraction'), letter)), [0.1, 0.2, 0.3, 0.4]);
    close(bounds(regionToFractions(box([0.1, 0.2, 0.3, 0.4], 'fraction', 'bottom-left'), letter)), [0.1, 0.4, 0.3, 0.4]);
  });
  it('points, inches and pixels on a page measured in points', () => {
    close(bounds(regionToFractions(box([61.2, 79.2, 306, 396], 'pt'), letter)), [0.1, 0.1, 0.5, 0.5]);
    close(bounds(regionToFractions(box([1, 1, 4.25, 5.5], 'in'), letter)), [72 / 612, 72 / 792, 0.5, 0.5]);
    close(bounds(regionToFractions(box([96, 96, 408, 528], 'px'), letter)), [72 / 612, 72 / 792, 0.5, 0.5]);
    close(bounds(regionToFractions(box([0, 0, 72, 72], 'pt', 'bottom-left'), letter)), [0, 720 / 792, 72 / 612, 72 / 792]);
  });
  it('pixels, inches and points on a picture', () => {
    close(bounds(regionToFractions(box([100, 50, 200, 100], 'px'), picture)), [0.1, 0.1, 0.2, 0.2]);
    close(bounds(regionToFractions(box([1, 1, 2, 1], 'in'), picture)), [0.096, 0.192, 0.192, 0.192]);
    close(bounds(regionToFractions(box([72, 0, 72, 72], 'pt'), picture)), [0.096, 0, 0.096, 0.192]);
  });
  it('polygons keep every point', () => {
    const p = regionToFractions({ type: 'region', page: 1, polygon: [0, 0, 612, 0, 306, 792], units: 'pt', origin: 'top-left' }, letter);
    close(p!, [0, 0, 1, 0, 0.5, 1]);
  });
  it('rejects bad numbers', () => {
    expect(regionToFractions(box([NaN, 0, 1, 1], 'fraction'), letter)).toBeUndefined();
    expect(regionToFractions(box([0, 0, Infinity, 1], 'fraction'), letter)).toBeUndefined();
    expect(regionToFractions(box([0, 0, 0, 0.5], 'fraction'), letter)).toBeUndefined();
    expect(regionToFractions(box([0, 0, -1, 0.5], 'fraction'), letter)).toBeUndefined();
    expect(regionToFractions({ type: 'region', page: 1, polygon: [0, 0, 1, 1], units: 'fraction' }, letter)).toBeUndefined();
    expect(regionToFractions({ type: 'region', page: 1, units: 'fraction' }, letter)).toBeUndefined();
    expect(regionToFractions(box([0, 0, 1, 1], 'cm' as never), letter)).toBeUndefined();
  });
});

describe('PDF coordinates', () => {
  // A 1 in square, 1 in from the left and 1 in from the bottom of a US letter page, in PDF user space.
  const square = box([72, 72, 72, 72], 'pt');

  it('uses the bottom-left origin for points by default', () => {
    close(bounds(regionToFractions(square, pdf([0, 0, 612, 792]))), [72 / 612, (792 - 144) / 792, 72 / 612, 72 / 792]);
    // Top-left on request: measured from the top-left of the page as shown.
    close(bounds(regionToFractions(box([72, 72, 72, 72], 'pt', 'top-left'), pdf([0, 0, 612, 792]))), [72 / 612, 72 / 792, 72 / 612, 72 / 792]);
  });

  it('follows the page rotation (0, 90, 180, 270)', () => {
    const fx = 72 / 612;
    const fw = 72 / 612;
    const fy = (792 - 144) / 792;
    const fh = 72 / 792;
    // Unrotated fractions [fx, fy, fw, fh], then turned with the page.
    close(bounds(regionToFractions(square, pdf([0, 0, 612, 792], 0))), [fx, fy, fw, fh]);
    close(bounds(regionToFractions(square, pdf([0, 0, 612, 792], 90))), [1 - fy - fh, fx, fh, fw]);
    close(bounds(regionToFractions(square, pdf([0, 0, 612, 792], 180))), [1 - fx - fw, 1 - fy - fh, fw, fh]);
    close(bounds(regionToFractions(square, pdf([0, 0, 612, 792], 270))), [fy, 1 - fx - fw, fh, fw]);
  });

  it('a page turned 90°: the user-space origin is the top-left corner as shown', () => {
    // (0,0) in user space is the bottom-left of the unrotated page; turned clockwise it is the top-left.
    const p = regionToFractions({ type: 'region', page: 1, polygon: [0, 0, 10, 0, 0, 10], units: 'pt' }, pdf([0, 0, 612, 792], 90));
    close(p!.slice(0, 2), [0, 0]);
  });

  it('top-left lengths on a rotated page are on the page as shown', () => {
    // Shown landscape: 792 × 612.
    close(bounds(regionToFractions(box([0, 0, 396, 306], 'pt', 'top-left'), pdf([0, 0, 612, 792], 90))), [0, 0, 0.5, 0.5]);
  });

  it('allows for a CropBox that does not start at the origin', () => {
    // CropBox [100, 200, 400, 600]: user point (100, 600) is the top-left corner.
    const g = pdf([100, 200, 400, 600]);
    close(bounds(regionToFractions(box([100, 500, 150, 100], 'pt'), g)), [0, 0, 0.5, 0.25]);
    // Fractions and top-left lengths are relative to the visible (cropped) page.
    close(bounds(regionToFractions(box([0, 0, 150, 100], 'pt', 'top-left'), g)), [0, 0, 0.5, 0.25]);
    close(bounds(regionToFractions(box([0.5, 0.5, 0.5, 0.5], 'fraction'), g)), [0.5, 0.5, 0.5, 0.5]);
  });

  it('a CropBox offset with rotation', () => {
    const g = pdf([100, 200, 400, 600], 180);
    // The top-left quarter before rotation is the bottom-right quarter after it.
    close(bounds(regionToFractions(box([100, 400, 150, 200], 'pt'), g)), [0.5, 0.5, 0.5, 0.5]);
  });

  it('UserUnit: points are user-space units, inches and pixels are physical', () => {
    // UserUnit 2: the page is 612 × 792 user units, 1224 × 1584 pt physically.
    const g = pdf([0, 0, 612, 792], 0, 2);
    close(bounds(regionToFractions(box([0, 0, 306, 396], 'pt', 'top-left'), g)), [0, 0, 0.5, 0.5]);
    close(bounds(regionToFractions(box([0, 0, 8.5, 11], 'in', 'top-left'), g)), [0, 0, 0.5, 0.5]);
    close(bounds(regionToFractions(box([0, 0, 816, 1056], 'px', 'top-left'), g)), [0, 0, 0.5, 0.5]);
    // Inches default to the top-left origin (as Azure Document Intelligence reports them).
    close(bounds(regionToFractions(box([0, 0, 8.5, 11], 'in'), g)), [0, 0, 0.5, 0.5]);
    // Bottom-left inches are PDF user space too.
    close(bounds(regionToFractions(box([0, 0, 8.5, 11], 'in', 'bottom-left'), g)), [0, 0.5, 0.5, 0.5]);
  });
});

describe('clipping to the page', () => {
  it('keeps a shape inside the page', () => {
    close(clipToPage([0.1, 0.1, 0.5, 0.1, 0.5, 0.5, 0.1, 0.5]), [0.1, 0.1, 0.5, 0.1, 0.5, 0.5, 0.1, 0.5]);
  });
  it('clamps a shape partly off the page', () => {
    close(bounds(clipToPage([0.5, 0.5, 1.5, 0.5, 1.5, 1.5, 0.5, 1.5])), [0.5, 0.5, 0.5, 0.5]);
    close(bounds(clipToPage([-1, -1, 2, -1, 2, 2, -1, 2])), [0, 0, 1, 1]);
  });
  it('drops a shape off the page', () => {
    expect(clipToPage([1.1, 0, 2, 0, 2, 1, 1.1, 1])).toEqual([]);
    expect(clipToPage([0, 0.5, 1, 0.5, 0.5, 0.5])).toEqual([]);
  });
});

describe('resolving (§6)', () => {
  const pages: RegionPages = { count: 2, geometry: async (u) => (u === 0 ? letter : pdf([0, 0, 612, 792], 90)), element: () => null, reveal: () => {} };
  it('found, with the shape in fractions', async () => {
    const r = await resolveRegion('a', box([0.1, 0.1, 0.2, 0.2], 'fraction'), pages);
    expect(r).toMatchObject({ id: 'a', status: 'found', page: 1 });
    close(bounds(r.region), [0.1, 0.1, 0.2, 0.2]);
  });
  it('a page that does not exist', async () => {
    expect(await resolveRegion('a', { ...box([0, 0, 0.1, 0.1], 'fraction'), page: 3 }, pages)).toMatchObject({ status: 'not-found', reason: 'out-of-range' });
    expect(await resolveRegion('a', { ...box([0, 0, 0.1, 0.1], 'fraction'), page: 0 }, pages)).toMatchObject({ status: 'not-found', reason: 'out-of-range' });
    expect(await resolveRegion('a', { ...box([0, 0, 0.1, 0.1], 'fraction'), page: 1.5 }, pages)).toMatchObject({ status: 'not-found', reason: 'out-of-range' });
  });
  it('a region off the page, and one partly off it', async () => {
    expect(await resolveRegion('a', box([1.2, 0, 0.1, 0.1], 'fraction'), pages)).toMatchObject({ status: 'not-found', reason: 'out-of-range' });
    const partly = await resolveRegion('a', box([0.9, 0.9, 0.5, 0.5], 'fraction'), pages);
    expect(partly.status).toBe('found');
    close(bounds(partly.region), [0.9, 0.9, 0.1, 0.1]);
  });
  it('bad numbers', async () => {
    expect(await resolveRegion('a', box([NaN, 0, 0.1, 0.1], 'fraction'), pages)).toMatchObject({ status: 'not-found', reason: 'invalid' });
  });
  it('a format without pages', async () => {
    expect(await resolveRegion('a', box([0, 0, 0.1, 0.1], 'fraction'), undefined)).toMatchObject({ status: 'unsupported', reason: 'target' });
  });
  it('through resolveCitations, with and without text', async () => {
    const list = [{ id: 'r', target: box([0.1, 0.1, 0.2, 0.2], 'fraction') }];
    expect((await resolveCitations(list, undefined, { pageCount: 2, regions: pages }))[0]).toMatchObject({ status: 'found', page: 1 });
    expect((await resolveCitations(list, { text: 'x', spans: [{ page: 0, start: 0, end: 1 }] }, { pageCount: 1 }))[0]).toMatchObject({ status: 'unsupported' });
  });
});

describe('picture resolution (C2B)', () => {
  it('maps inches and points through the picture\'s own DPI, per axis', () => {
    const scan: RegionGeometry = { width: 2550, height: 3300, unit: 'px', dpi: { x: 300, y: 300 } };
    // One inch in from the top-left, half an inch square: 300 px at 300 DPI.
    close(bounds(regionToFractions(box([1, 1, 0.5, 0.5], 'in'), scan)), [300 / 2550, 300 / 3300, 150 / 2550, 150 / 3300]);
    // 72 pt is an inch.
    close(bounds(regionToFractions(box([72, 72, 36, 36], 'pt'), scan)), [300 / 2550, 300 / 3300, 150 / 2550, 150 / 3300]);
    // Pixels are the picture's pixels whatever the DPI.
    close(bounds(regionToFractions(box([255, 330, 255, 330], 'px'), scan)), [0.1, 0.1, 0.1, 0.1]);
    // A fax-like 204 × 98 DPI picture.
    const fax: RegionGeometry = { width: 1728, height: 1100, unit: 'px', dpi: { x: 204, y: 98 } };
    close(bounds(regionToFractions(box([1, 1, 1, 1], 'in'), fax)), [204 / 1728, 98 / 1100, 204 / 1728, 98 / 1100]);
  });
  it('uses 96 px per inch without a usable DPI', () => {
    close(bounds(regionToFractions(box([1, 1, 1, 1], 'in'), picture)), [0.096, 0.192, 0.096, 0.192]);
    close(bounds(regionToFractions(box([1, 1, 1, 1], 'in'), { ...picture, dpi: { x: 0, y: NaN } })), [0.096, 0.192, 0.096, 0.192]);
  });
});
