import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeTiffPage, detect, hevcCodecString, parseHeif, readTiff } from '../src';
import { BLACK, WHITE } from '../src/tiff/ccitt';

describe('CCITT code tables', () => {
  // Each colour's codes must be prefix-free, or decoding is ambiguous.
  for (const [name, table] of [['white', WHITE], ['black', BLACK]] as const) {
    it(`${name} codes are prefix-free and cover every run`, () => {
      const codes = [...table.keys()].map((k) => (k & 0xffff).toString(2).padStart(k >> 16, '0'));
      for (const a of codes) for (const b of codes) if (a !== b) expect(b.startsWith(a), `${a} prefixes ${b}`).toBe(false);
      const runs = new Set(table.values());
      for (let r = 0; r < 64; r++) expect(runs.has(r)).toBe(true);
      for (let r = 64; r <= 2560; r += 64) expect(runs.has(r)).toBe(true);
    });
  }
});

/** A minimal uncompressed 2x2 RGB TIFF, little-endian, with an orientation tag. */
function tinyTiff(orientation = 1): Uint8Array {
  const pixels = [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255];
  const entries: Array<[number, number, number, number]> = [
    [256, 3, 1, 2], [257, 3, 1, 2], [258, 3, 1, 8], [259, 3, 1, 1], [262, 3, 1, 2],
    [273, 4, 1, 8], [274, 3, 1, orientation], [277, 3, 1, 3], [278, 3, 1, 2], [279, 4, 1, 12],
  ];
  const ifd = 8 + pixels.length;
  const out = new Uint8Array(ifd + 2 + entries.length * 12 + 4);
  const v = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  v.setUint32(4, ifd, true);
  out.set(pixels, 8);
  v.setUint16(ifd, entries.length, true);
  entries.forEach(([tag, type, n, value], i) => {
    const p = ifd + 2 + i * 12;
    v.setUint16(p, tag, true);
    v.setUint16(p + 2, type, true);
    v.setUint32(p + 4, n, true);
    if (type === 3) v.setUint16(p + 8, value, true);
    else v.setUint32(p + 8, value, true);
  });
  return out;
}

describe('TIFF', () => {
  it('detects and decodes a minimal RGB file', () => {
    const bytes = tinyTiff(6);
    expect(detect({ bytes }).mime).toBe('image/tiff');
    const { pages } = readTiff(bytes);
    expect(pages).toEqual([{ index: 0, width: 2, height: 2, orientation: 6, compression: 1 }]);
    const page = decodeTiffPage(bytes, pages[0]!);
    expect([...page.rgba!]).toEqual([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
  });

  it('rejects files that are not TIFF', () => {
    expect(() => readTiff(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow();
  });
});

const pillow = join(import.meta.dirname, '../../../corpus/files/pillow');
describe.skipIf(!existsSync(pillow))('TIFF corpus', () => {
  const load = (n: string) => new Uint8Array(readFileSync(join(pillow, n)));
  const first = (n: string) => {
    const b = load(n);
    const { pages } = readTiff(b);
    return { pages, page: decodeTiffPage(b, pages[0]!) };
  };

  it('decodes the same picture identically from raw, LZW and BigTIFF', () => {
    const raw = first('hopper.tif').page.rgba!;
    expect(first('hopper_lzw.tif').page.rgba).toEqual(raw);
    expect(first('hopper_bigtiff.tif').page.rgba).toEqual(raw);
  });

  it('decodes tiled planar LZW like the Deflate strips of the same image', () => {
    const a = first('tiff_tiled_planar_lzw.tiff').page.rgba!;
    const b = first('tiff_adobe_deflate.tif').page.rgba!;
    expect(a.length).toBe(b.length);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i]! - b[i]!);
    expect(diff / a.length).toBeLessThan(1);
  });

  it('decodes G4 fax pages, multi-page files and orientation', () => {
    const fax = first('pport_g4.tif').page;
    const black = fax.rgba!.filter((_, i) => i % 4 === 0 && fax.rgba![i] === 0).length;
    // A text page: some ink, mostly paper.
    expect(black / (fax.width * fax.height)).toBeGreaterThan(0.01);
    expect(black / (fax.width * fax.height)).toBeLessThan(0.3);
    expect(first('g4-multi.tiff').pages).toHaveLength(3);
    expect(first('g4_orientation_6.tif').page.orientation).toBe(6);
  });

  it('hands JPEG tiles to the browser as complete JPEG files', () => {
    const { page } = first('tiff_tiled_ycbcr_jpeg_2x2_sampling.tif');
    expect(page.jpegTiles!.length).toBeGreaterThan(1);
    for (const t of page.jpegTiles!) {
      expect([t.data[0], t.data[1]]).toEqual([0xff, 0xd8]);
      expect([t.data[t.data.length - 2], t.data[t.data.length - 1]]).toEqual([0xff, 0xd9]);
    }
  });

  it('refuses hostile layouts quickly', () => {
    const b = load('libtiff_segfault.tif');
    expect(() => decodeTiffPage(b, readTiff(b).pages[0]!)).toThrow(/implausible/);
  });
});

describe('HEIF', () => {
  it('builds WebCodecs codec strings from hvcC', () => {
    const hvcc = new Uint8Array(23);
    hvcc[1] = 0x01; // profile space 0, Main tier, profile 1
    hvcc.set([0x60, 0, 0, 0], 2); // compatibility flags (bit-reversed: 0x6)
    hvcc[6] = 0xb0; // constraint flags
    hvcc[12] = 93; // level 3.1
    expect(hevcCodecString(hvcc)).toBe('hvc1.1.6.L93.B0');
  });

  const sample = join(import.meta.dirname, '../../../apps/demo/public/samples/iphone.heic');
  it.skipIf(!existsSync(sample))('reads a gridded HEIC: size, tiles and decoder configuration', () => {
    const img = parseHeif(new Uint8Array(readFileSync(sample)));
    expect([img.width, img.height]).toEqual([1200, 750]);
    expect([img.tileWidth, img.tileHeight, img.tiles.length]).toEqual([512, 512, 6]);
    expect(img.tiles.map((t) => [t.x, t.y])).toEqual([[0, 0], [512, 0], [1024, 0], [0, 512], [512, 512], [1024, 512]]);
    expect(img.codec).toMatch(/^hvc1\./);
  });
});
