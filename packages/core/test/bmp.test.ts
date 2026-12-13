import { describe, expect, it } from 'vitest';
import { bmpFromDib } from '../src/metafile/bmp';

/** Where the file header says the pixels start. */
const pixelsAt = (bmp: Uint8Array) => new DataView(bmp.buffer).getUint32(10, true);

/** A DIB of `length` bytes filled with 0xFF, with little-endian fields set as [offset, size, value]. */
function dib(length: number, fields: Array<[number, 2 | 4, number]>): Uint8Array {
  const out = new Uint8Array(length).fill(0xff);
  const v = new DataView(out.buffer);
  for (const [at, size, value] of fields) {
    if (size === 2) v.setUint16(at, value, true);
    else v.setUint32(at, value, true);
  }
  return out;
}

describe('bmpFromDib', () => {
  const info = (bits: number, compression = 0, colors = 0): Array<[number, 2 | 4, number]> => [[0, 4, 40], [4, 4, 2], [8, 4, 2], [12, 2, 1], [14, 2, bits], [16, 4, compression], [32, 4, colors]];
  const core = (bits: number): Array<[number, 2 | 4, number]> => [[0, 4, 12], [4, 2, 2], [6, 2, 2], [8, 2, 1], [10, 2, bits]];

  it('puts a file header in front and finds the pixels after the palette and masks', () => {
    const src = dib(2000, info(24));
    const bmp = bmpFromDib(src);
    expect([bmp[0], bmp[1], new DataView(bmp.buffer).getUint32(2, true)]).toEqual([0x42, 0x4d, 2014]);
    expect(bmp.subarray(14)).toEqual(src);
    expect(pixelsAt(bmp)).toBe(54);
    expect(pixelsAt(bmpFromDib(dib(2000, info(8))))).toBe(54 + 256 * 4);
    expect(pixelsAt(bmpFromDib(dib(2000, info(8, 0, 10))))).toBe(54 + 10 * 4);
    expect(pixelsAt(bmpFromDib(dib(2000, info(16, 3))))).toBe(54 + 12);
  });

  it('reads the oldest, 12-byte header: 3-byte colours and no colour count', () => {
    expect(pixelsAt(bmpFromDib(dib(2000, core(24))))).toBe(26);
    expect(pixelsAt(bmpFromDib(dib(2000, core(8))))).toBe(26 + 256 * 3);
    expect(pixelsAt(bmpFromDib(dib(2000, core(1))))).toBe(26 + 2 * 3);
  });
});
