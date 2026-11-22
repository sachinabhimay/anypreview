/**
 * Device-independent bitmaps (the BITMAPINFO + pixel data embedded in EMF/WMF records) to PNG
 * data: URLs, so they can be placed in SVG. Handles 1/4/8/16/24/32-bit, bitfields, RLE4/RLE8, and
 * passes embedded JPEG/PNG through. Our own small PNG encoder (fflate for zlib).
 */
import { zlibSync } from 'fflate';

const MAX_PIXELS = 40_000_000;

let crcTable: Uint32Array | undefined;
function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = ~0;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

/** RGBA pixels (row-major, top-down) → PNG bytes. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw, { level: 6 })), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

export interface DecodedDib {
  url: string;
  width: number;
  height: number;
}

/**
 * Decode a DIB. `info` is the BITMAPINFO (header + colour table), `bits` the pixel data (may be the
 * bytes right after the colour table when packed). `monoColors` recolours 1-bit bitmaps (pattern
 * brushes take the text and background colours).
 */
export function decodeDib(info: Uint8Array, bits?: Uint8Array, opts: { monoColors?: [number[], number[]] } = {}): DecodedDib | undefined {
  if (info.length < 12) return undefined;
  const v = new DataView(info.buffer, info.byteOffset, info.byteLength);
  const headerSize = v.getUint32(0, true);
  let width: number;
  let height: number;
  let bpp: number;
  let compression = 0;
  let colorsUsed = 0;
  let paletteEntry = 4;
  if (headerSize === 12) {
    width = v.getUint16(4, true);
    height = v.getInt16(6, true);
    bpp = v.getUint16(10, true);
    paletteEntry = 3;
  } else {
    if (info.length < 40) return undefined;
    width = v.getInt32(4, true);
    height = v.getInt32(8, true);
    bpp = v.getUint16(14, true);
    compression = v.getUint32(16, true);
    colorsUsed = v.getUint32(32, true);
  }
  const topDown = height < 0;
  height = Math.abs(height);
  if (width <= 0 || height <= 0 || width * height > MAX_PIXELS) return undefined;

  // Embedded JPEG / PNG.
  if (compression === 4 || compression === 5) {
    const data = bits ?? info.subarray(headerSize);
    return { url: `data:${compression === 4 ? 'image/jpeg' : 'image/png'};base64,${base64(data)}`, width, height };
  }

  let offset = headerSize;
  let masks: [number, number, number, number] | undefined;
  if (compression === 3 || compression === 6) {
    if (headerSize >= 52) masks = [v.getUint32(40, true), v.getUint32(44, true), v.getUint32(48, true), headerSize >= 56 ? v.getUint32(52, true) : 0];
    else if (info.length >= offset + 12) {
      masks = [v.getUint32(offset, true), v.getUint32(offset + 4, true), v.getUint32(offset + 8, true), 0];
      offset += 12;
    }
  }
  const paletteSize = bpp <= 8 ? colorsUsed || 1 << bpp : colorsUsed;
  const palette: number[][] = [];
  for (let i = 0; i < paletteSize && offset + paletteEntry <= info.length; i++, offset += paletteEntry) {
    palette.push([info[offset + 2]!, info[offset + 1]!, info[offset]!]);
  }
  if (bpp === 1 && opts.monoColors) {
    palette[0] = opts.monoColors[0];
    palette[1] = opts.monoColors[1];
  }
  const data = bits ?? info.subarray(offset);
  const rgba = new Uint8Array(width * height * 4);
  const put = (x: number, y: number, r: number, g: number, b: number, a = 255) => {
    const row = topDown ? y : height - 1 - y;
    const i = (row * width + x) * 4;
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = a;
  };
  const pal = (i: number) => palette[i] ?? [i, i, i];

  if (compression === 1 || compression === 2) {
    // RLE8 / RLE4: runs and escapes (end of line 0, end of bitmap 1, delta 2, absolute mode).
    const four = compression === 2;
    let x = 0;
    let y = 0;
    let p = 0;
    while (p + 1 < data.length && y < height) {
      const n = data[p++]!;
      const c = data[p++]!;
      if (n > 0) {
        for (let k = 0; k < n && x < width; k++, x++) {
          const idx = four ? (k % 2 ? c & 15 : c >> 4) : c;
          const [r, g, b] = pal(idx);
          put(x, y, r!, g!, b!);
        }
      } else if (c === 0) {
        x = 0;
        y++;
      } else if (c === 1) break;
      else if (c === 2) {
        x += data[p++] ?? 0;
        y += data[p++] ?? 0;
      } else {
        const bytes = four ? Math.ceil(c / 2) : c;
        for (let k = 0; k < c && x < width; k++, x++) {
          const byte = data[p + (four ? k >> 1 : k)] ?? 0;
          const idx = four ? (k % 2 ? byte & 15 : byte >> 4) : byte;
          const [r, g, b] = pal(idx);
          put(x, y, r!, g!, b!);
        }
        p += bytes + (bytes % 2);
      }
    }
    return { url: `data:image/png;base64,${base64(encodePng(width, height, rgba))}`, width, height };
  }

  const stride = Math.ceil((width * bpp) / 32) * 4;
  if (data.length < stride * (height - 1) + Math.ceil((width * bpp) / 8)) return undefined;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const fromMask = (px: number, mask: number) => {
    if (!mask) return 0;
    // Lowest set bit and width of the mask, then scale the channel to 8 bits.
    const lo = 31 - Math.clz32(mask & -mask);
    const bitsN = 32 - Math.clz32(mask >>> lo);
    const val = (px & mask) >>> lo;
    return bitsN >= 8 ? val >>> (bitsN - 8) : Math.round((val * 255) / ((1 << bitsN) - 1));
  };
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    for (let x = 0; x < width; x++) {
      if (bpp <= 8) {
        const bit = x * bpp;
        const byte = data[row + (bit >> 3)]!;
        const idx = (byte >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
        const [r, g, b] = pal(idx);
        put(x, y, r!, g!, b!);
      } else if (bpp === 16) {
        const px = dv.getUint16(row + x * 2, true);
        const [rm, gm, bm] = masks ?? [0x7c00, 0x03e0, 0x001f, 0];
        put(x, y, fromMask(px, rm), fromMask(px, gm), fromMask(px, bm));
      } else if (bpp === 24) {
        const i = row + x * 3;
        put(x, y, data[i + 2]!, data[i + 1]!, data[i]!);
      } else if (bpp === 32) {
        const i = row + x * 4;
        if (masks) {
          const px = dv.getUint32(i, true);
          put(x, y, fromMask(px, masks[0]), fromMask(px, masks[1]), fromMask(px, masks[2]), masks[3] ? fromMask(px, masks[3]) : 255);
        } else {
          const a = data[i + 3]!;
          if (a) anyAlpha = true;
          put(x, y, data[i + 2]!, data[i + 1]!, data[i]!, a);
        }
      } else return undefined;
    }
  }
  // 32-bit DIBs usually leave alpha at 0 meaning "opaque".
  if (bpp === 32 && !masks && !anyAlpha) for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  return { url: `data:image/png;base64,${base64(encodePng(width, height, rgba))}`, width, height };
}
