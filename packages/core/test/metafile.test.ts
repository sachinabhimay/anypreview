import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { detect, metafileToSvg } from '../src';
import { decodeDib } from '../src/metafile/dib';
import { symbolToUnicode } from '../src/metafile/gdi';

/** A tiny placeable WMF: window 0,0–1000,500, a red rectangle, a blue ellipse, and some text. */
function buildWmf(): Uint8Array {
  const records: number[][] = [];
  const rec = (fn: number, ...params: number[]) => records.push([fn, ...params]);
  const color = (r: number, g: number, b: number) => [r | (g << 8), b];
  rec(0x020b, 0, 0); // SETWINDOWORG y, x
  rec(0x020c, 500, 1000); // SETWINDOWEXT y, x
  rec(0x02fc, 0, ...color(255, 0, 0), 0); // red brush -> slot 0
  rec(0x02fa, 0, 10, 0, ...color(0, 0, 0)); // black pen width 10 -> slot 1
  rec(0x012d, 0);
  rec(0x012d, 1);
  rec(0x041b, 400, 300, 100, 100); // RECTANGLE bottom, right, top, left
  rec(0x02fc, 0, ...color(0, 0, 255), 0); // blue brush -> slot 2
  rec(0x012d, 2);
  rec(0x0418, 400, 900, 100, 600); // ELLIPSE
  rec(0x0209, ...color(0, 128, 0)); // text colour
  const text = [...'Hi'].map((c) => c.charCodeAt(0));
  rec(0x0521, 2, text[0]! | (text[1]! << 8), 480, 50); // TEXTOUT count, "Hi", y, x
  rec(0x0000);
  const words: number[] = [];
  for (const [fn, ...params] of records) words.push(3 + params.length, 0, fn!, ...params);
  const header = [1, 9, 0x300, 0, 0, 0, 0, 0, 0];
  const placeable = [0xcdd7, 0x9ac6, 0, 0, 0, 1000, 500, 1000, 0, 0, 0];
  return new Uint8Array(Uint16Array.from([...placeable, ...header, ...words]).buffer);
}

describe('WMF', () => {
  const bytes = buildWmf();
  const out = metafileToSvg(bytes);

  it('is detected from its placeable header', () => {
    expect(detect({ bytes })).toMatchObject({ kind: 'image', mime: 'image/wmf' });
  });

  it('sizes the picture from the placeable header', () => {
    expect(out.width).toBeCloseTo(96);
    expect(out.height).toBeCloseTo(48);
    expect(out.svg).toContain('viewBox="0 0 1000 500"');
  });

  it('draws shapes with the selected pen and brush', () => {
    expect(out.svg).toMatch(/<path d="M100 100 L300 100 L300 400 L100 400 Z" fill="#ff0000"[^>]* stroke="#000000" stroke-width="10"/);
    expect(out.svg).toMatch(/fill="#0000ff"/);
    expect(out.svg).toMatch(/<text[^>]* x="50" y="[\d.]+"[^>]*fill="#008000"[^>]*>Hi<\/text>/);
  });
});

describe('bitmaps', () => {
  it('decodes a bottom-up 24-bit DIB in the right row order and colour', () => {
    // 2x2: bottom row blue, red; top row green, white. Rows padded to 4 bytes.
    const header = new Uint8Array(40);
    const v = new DataView(header.buffer);
    v.setUint32(0, 40, true);
    v.setInt32(4, 2, true);
    v.setInt32(8, 2, true);
    v.setUint16(12, 1, true);
    v.setUint16(14, 24, true);
    const bits = new Uint8Array([255, 0, 0, 0, 0, 255, 0, 0, 0, 255, 0, 255, 255, 255, 0, 0]);
    const img = decodeDib(header, bits)!;
    expect(img).toMatchObject({ width: 2, height: 2 });
    const png = Uint8Array.from(atob(img.url.split(',')[1]!), (c) => c.charCodeAt(0));
    // IDAT starts after the 8-byte signature and the 25-byte IHDR chunk.
    const idatLen = new DataView(png.buffer).getUint32(33);
    const raw = unzlibSync(png.subarray(41, 41 + idatLen));
    const row = (y: number) => [...raw.subarray(y * 9 + 1, y * 9 + 9)];
    expect(row(0)).toEqual([0, 255, 0, 255, 255, 255, 255, 255]);
    expect(row(1)).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
  });
});

describe('Symbol font text', () => {
  it('maps Symbol encoding to Unicode', () => {
    expect(symbolToUnicode('a+b=p')).toBe('α+β=π');
    expect(symbolToUnicode('òå¥')).toBe('∫∑∞');
    expect(symbolToUnicode('')).toBe('α');
  });
});

const dir = join(import.meta.dirname, '../../../corpus/files/poi/metafile');
describe.skipIf(!existsSync(dir))('real metafiles', () => {
  const load = (name: string) => new Uint8Array(readFileSync(join(dir, name)));

  it('detects EMF before an embedded PDF', () => {
    expect(detect({ bytes: load('SimpleEMF_mac.emf') }).mime).toBe('image/emf');
  });

  it('embeds bitmaps as PNG', () => {
    expect(metafileToSvg(load('SimpleEMF_windows.emf')).svg).toContain('href="data:image/png;base64,');
  });

  it('places update-current-position text and maps Symbol fonts', () => {
    const { svg } = metafileToSvg(load('64716_image3.wmf'));
    const xs = [...svg.matchAll(/<text[^>]* x="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(new Set(xs).size).toBeGreaterThan(20);
    expect(svg).toContain('⎧');
    expect(svg).toContain('法');
  });

  it('draws a WMF embedded in an EMF comment', () => {
    const { svg } = metafileToSvg(load('61294.emf'));
    expect(svg.match(/<(path|text)/g)?.length ?? 0).toBeGreaterThan(3);
  });

  it('fails cleanly on files that are not metafiles', () => {
    expect(() => metafileToSvg(load('VHZ2NYFUYUUJNGLABL26ORTQZA76FJEW.emf'))).toThrow();
  });

  it('keeps text from EMF files', () => {
    expect(metafileToSvg(load('vector_image.emf')).svg).toContain('All Company');
  });
});
