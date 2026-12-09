import { describe, expect, it } from 'vitest';
import { pictureDpi } from '../src/renderers/picture-dpi';

const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const u32 = (n: number) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

function pngWith(phys?: { x: number; y: number; unit: number }) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const ihdr = [...u32(13), ...'IHDR'.split('').map((c) => c.charCodeAt(0)), ...u32(1), ...u32(1), 8, 6, 0, 0, 0, 0, 0, 0, 0];
  const chunk = phys ? [...u32(9), ...'pHYs'.split('').map((c) => c.charCodeAt(0)), ...u32(phys.x), ...u32(phys.y), phys.unit, 0, 0, 0, 0] : [];
  const idat = [...u32(0), ...'IDAT'.split('').map((c) => c.charCodeAt(0)), 0, 0, 0, 0];
  return new Uint8Array([...sig, ...ihdr, ...chunk, ...idat]);
}

function jfif(units: number, x: number, y: number) {
  const app0 = [0xff, 0xe0, ...u16(16), 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, units, ...u16(x), ...u16(y), 0, 0];
  return new Uint8Array([0xff, 0xd8, ...app0, 0xff, 0xda, 0, 2]);
}

/** A JPEG with only an EXIF block (big-endian): XResolution, YResolution, ResolutionUnit. */
function exifJpeg(x: number, y: number, unit: number) {
  // TIFF header (8) + IFD with 3 entries (2 + 36 + 4) + two rationals (16).
  const ifdAt = 8;
  const dataAt = ifdAt + 2 + 3 * 12 + 4;
  const entry = (tag: number, type: number, value: number[]) => [...u16(tag), ...u16(type), ...u32(1), ...value];
  const tiff = [
    0x4d, 0x4d, 0, 42, ...u32(ifdAt),
    ...u16(3),
    ...entry(0x011a, 5, u32(dataAt)),
    ...entry(0x011b, 5, u32(dataAt + 8)),
    ...entry(0x0128, 3, [...u16(unit), 0, 0]),
    ...u32(0),
    ...u32(x), ...u32(1), ...u32(y), ...u32(1),
  ];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...u16(body.length + 2), ...body, 0xff, 0xda, 0, 2]);
}

describe('pictureDpi (C2B)', () => {
  it('reads PNG pHYs in pixels per metre', () => {
    const d = pictureDpi(pngWith({ x: 11811, y: 11811, unit: 1 }))!;
    expect(d.x).toBeCloseTo(300, 0);
    expect(d.y).toBeCloseTo(300, 0);
    // Unit 0 is an aspect ratio only; no pHYs at all is no resolution.
    expect(pictureDpi(pngWith({ x: 1, y: 2, unit: 0 }))).toBeUndefined();
    expect(pictureDpi(pngWith())).toBeUndefined();
  });
  it('reads JPEG JFIF density per inch or centimetre', () => {
    expect(pictureDpi(jfif(1, 200, 100))).toEqual({ x: 200, y: 100 });
    const cm = pictureDpi(jfif(2, 118, 118))!;
    expect(cm.x).toBeCloseTo(299.72, 2);
    expect(pictureDpi(jfif(0, 1, 1))).toBeUndefined();
  });
  it('reads EXIF resolution when JFIF has none', () => {
    expect(pictureDpi(exifJpeg(300, 600, 2))).toEqual({ x: 300, y: 600 });
    expect(pictureDpi(exifJpeg(100, 100, 3))!.x).toBeCloseTo(254, 5);
  });
  it('ignores implausible values, other formats and truncated files', () => {
    expect(pictureDpi(jfif(1, 1, 1))).toBeUndefined();
    expect(pictureDpi(new Uint8Array([0x47, 0x49, 0x46, 0x38]))).toBeUndefined();
    expect(pictureDpi(jfif(1, 300, 300).slice(0, 12))).toBeUndefined();
  });
});
