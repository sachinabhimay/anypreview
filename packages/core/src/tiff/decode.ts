/**
 * TIFF decoder (TIFF 6.0 + BigTIFF). Pages are listed cheaply; each page decodes to RGBA, except
 * JPEG-compressed pages, which are returned as ready-to-decode JPEG files per strip/tile for the
 * browser's own JPEG decoder.
 *
 * Compression: none, CCITT MH/G3/G4, LZW, Deflate, PackBits, JPEG (new style).
 * Photometric: white/black-is-zero, RGB(A), palette, CMYK, CIE L*a*b*, YCbCr (with JPEG).
 * Bits per sample 1/2/4/8/16 (and 32-bit integers), contiguous or planar, predictor 2.
 */
import { unzlibSync } from 'fflate';
import { decodeCcitt } from './ccitt';

const MAX_PIXELS = 150_000_000;
const MAX_PAGES = 2000;

type Tags = Map<number, { values: number[]; raw: Uint8Array }>;

export interface TiffPageInfo {
  index: number;
  width: number;
  height: number;
  /** EXIF-style orientation 1–8. */
  orientation: number;
  compression: number;
  /** Pixels per inch (XResolution / YResolution with ResolutionUnit), when the file states it. */
  dpi?: { x: number; y: number };
}

export interface TiffJpegTile {
  x: number;
  y: number;
  data: Uint8Array;
}

export interface DecodedTiffPage {
  width: number;
  height: number;
  orientation: number;
  /** Pixels, row-major top-down, when decoded here. */
  rgba?: Uint8ClampedArray;
  /** JPEG-compressed pages: complete JPEG files to decode and draw at (x, y). */
  jpegTiles?: TiffJpegTile[];
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8 };

class Reader {
  readonly v: DataView;
  readonly le: boolean;
  readonly big: boolean;
  readonly first: number;
  constructor(readonly bytes: Uint8Array) {
    if (bytes.length < 8) throw new Error('Not a TIFF file.');
    this.v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const order = String.fromCharCode(bytes[0]!, bytes[1]!);
    if (order !== 'II' && order !== 'MM') throw new Error('Not a TIFF file.');
    this.le = order === 'II';
    const magic = this.u16(2);
    if (magic === 42) {
      this.big = false;
      this.first = this.u32(4);
    } else if (magic === 43) {
      this.big = true;
      this.first = this.u64(8);
    } else throw new Error('Not a TIFF file.');
  }
  u16(o: number) {
    return this.v.getUint16(o, this.le);
  }
  u32(o: number) {
    return this.v.getUint32(o, this.le);
  }
  u64(o: number) {
    return Number(this.v.getBigUint64(o, this.le));
  }
  value(type: number, o: number): number {
    switch (type) {
      case 1:
      case 2:
      case 7:
        return this.bytes[o]!;
      case 6:
        return this.v.getInt8(o);
      case 3:
        return this.u16(o);
      case 8:
        return this.v.getInt16(o, this.le);
      case 4:
      case 13:
        return this.u32(o);
      case 9:
        return this.v.getInt32(o, this.le);
      case 5:
        return this.u32(o) / (this.u32(o + 4) || 1);
      case 10:
        return this.v.getInt32(o, this.le) / (this.v.getInt32(o + 4, this.le) || 1);
      case 11:
        return this.v.getFloat32(o, this.le);
      case 12:
        return this.v.getFloat64(o, this.le);
      case 16:
      case 18:
        return this.u64(o);
      case 17:
        return Number(this.v.getBigInt64(o, this.le));
      default:
        return 0;
    }
  }
  /** IFD at `offset`: its tags and the next IFD's offset. */
  ifd(offset: number): { tags: Tags; next: number } {
    const tags: Tags = new Map();
    const entrySize = this.big ? 20 : 12;
    const count = this.big ? this.u64(offset) : this.u16(offset);
    let p = offset + (this.big ? 8 : 2);
    if (count > 4096 || p + count * entrySize > this.bytes.length) throw new Error('Damaged TIFF directory.');
    for (let i = 0; i < count; i++, p += entrySize) {
      const tag = this.u16(p);
      const type = this.u16(p + 2);
      const n = this.big ? this.u64(p + 4) : this.u32(p + 4);
      const size = TYPE_SIZE[type] ?? 1;
      const inline = this.big ? 8 : 4;
      const valueAt = n * size <= inline ? p + (this.big ? 12 : 8) : this.big ? this.u64(p + 12) : this.u32(p + 8);
      if (valueAt + n * size > this.bytes.length || n > 50_000_000) continue;
      const raw = this.bytes.subarray(valueAt, valueAt + n * size);
      // Large arrays (strip offsets of huge images) are read lazily below; cap eager reads.
      const values: number[] = [];
      if (type !== 7 && type !== 2) for (let k = 0; k < Math.min(n, 1_000_000); k++) values.push(this.value(type, valueAt + k * size));
      tags.set(tag, { values, raw });
    }
    const next = p + (this.big ? 8 : 4) <= this.bytes.length ? (this.big ? this.u64(p) : this.u32(p)) : 0;
    return { tags, next };
  }
}

function readIfds(r: Reader): Tags[] {
  const out: Tags[] = [];
  const seen = new Set<number>();
  for (let off = r.first; off && !seen.has(off) && out.length < MAX_PAGES && off < r.bytes.length; ) {
    seen.add(off);
    const { tags, next } = r.ifd(off);
    out.push(tags);
    off = next;
  }
  return out;
}

const num = (tags: Tags, tag: number, fallback = 0) => tags.get(tag)?.values[0] ?? fallback;

/** The pages of the file, skipping reduced-resolution copies (NewSubfileType bit 0). */
export function readTiff(bytes: Uint8Array): { pages: TiffPageInfo[] } {
  const r = new Reader(bytes);
  const pages: TiffPageInfo[] = [];
  readIfds(r).forEach((tags, index) => {
    if (num(tags, 254) & 1) return;
    const width = num(tags, 256);
    const height = num(tags, 257);
    if (!width || !height) return;
    // Resolution is only meaningful with a unit (2 = inch, 3 = cm); 1 means "aspect ratio only".
    const unit = num(tags, 296, 2);
    const perInch = unit === 3 ? 2.54 : unit === 2 ? 1 : 0;
    const dx = num(tags, 282) * perInch;
    const dy = num(tags, 283, num(tags, 282)) * perInch;
    const dpi = dx >= 20 && dx <= 4800 && dy >= 20 && dy <= 4800 ? { x: dx, y: dy } : undefined;
    pages.push({ index, width, height, orientation: num(tags, 274, 1), compression: num(tags, 259, 1), dpi });
  });
  if (!pages.length) throw new Error('This TIFF file has no readable pages.');
  return { pages };
}

// ---------- decompression ----------

function packBits(src: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  let o = 0;
  for (let i = 0; i < src.length && o < expected; ) {
    const n = (src[i++]! << 24) >> 24;
    if (n >= 0) {
      for (let k = 0; k <= n && o < expected; k++) out[o++] = src[i++] ?? 0;
    } else if (n !== -128) {
      const b = src[i++] ?? 0;
      for (let k = 0; k < 1 - n && o < expected; k++) out[o++] = b;
    }
  }
  return out;
}

/** TIFF LZW: MSB-first codes, 9–12 bits, with the "early change" width switch. */
function lzw(src: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  let o = 0;
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const length = new Uint16Array(4096);
  for (let i = 0; i < 256; i++) {
    suffix[i] = i;
    length[i] = 1;
    prefix[i] = -1;
  }
  let next = 258;
  let width = 9;
  let old = -1;
  let bitPos = 0;
  const totalBits = src.length * 8;
  const emit = (code: number) => {
    const len = length[code]!;
    if (o + len > expected) {
      // Truncate gracefully.
      let c = code;
      const tmp = new Uint8Array(len);
      for (let k = len - 1; k >= 0; k--) {
        tmp[k] = suffix[c]!;
        c = prefix[c]!;
      }
      out.set(tmp.subarray(0, expected - o), o);
      o = expected;
      return;
    }
    let c = code;
    for (let k = len - 1; k >= 0; k--) {
      out[o + k] = suffix[c]!;
      c = prefix[c]!;
    }
    o += len;
  };
  const firstByte = (code: number) => {
    let c = code;
    while (prefix[c]! >= 0) c = prefix[c]!;
    return suffix[c]!;
  };
  while (bitPos + width <= totalBits && o < expected) {
    let code = 0;
    for (let k = 0; k < width; k++, bitPos++) code = (code << 1) | ((src[bitPos >> 3]! >> (7 - (bitPos & 7))) & 1);
    if (code === 256) {
      next = 258;
      width = 9;
      old = -1;
      continue;
    }
    if (code === 257) break;
    if (old < 0) {
      if (code > 255) break;
      emit(code);
      old = code;
      continue;
    }
    if (code < next) {
      emit(code);
      if (next < 4096) {
        prefix[next] = old;
        suffix[next] = firstByte(code);
        length[next] = length[old]! + 1;
        next++;
      }
    } else if (code === next && next < 4096) {
      prefix[next] = old;
      suffix[next] = firstByte(old);
      length[next] = length[old]! + 1;
      next++;
      emit(code);
    } else break;
    old = code;
    if (next + 1 >= 1 << width && width < 12) width++;
  }
  return out;
}

// ---------- JPEG (compression 7) ----------

const ADOBE_APP14 = (transform: number) => new Uint8Array([0xff, 0xee, 0x00, 0x0e, 0x41, 0x64, 0x6f, 0x62, 0x65, 0x00, 0x64, 0x00, 0x00, 0x00, 0x00, transform]);

/** A strip/tile's abbreviated JPEG plus the shared tables → a standalone JPEG file. */
function jpegFile(segment: Uint8Array, tables: Uint8Array | undefined, photometric: number): Uint8Array {
  const soi = segment[0] === 0xff && segment[1] === 0xd8;
  const body = soi ? segment.subarray(2) : segment;
  const tablesBody = tables && tables.length > 4 ? tables.subarray(2, tables[tables.length - 2] === 0xff && tables[tables.length - 1] === 0xd9 ? tables.length - 2 : tables.length) : new Uint8Array(0);
  // RGB-coded JPEG must not be colour-converted as YCbCr: say so with an Adobe marker.
  const adobe = photometric === 2 ? ADOBE_APP14(0) : new Uint8Array(0);
  const out = new Uint8Array(2 + adobe.length + tablesBody.length + body.length);
  out.set([0xff, 0xd8]);
  out.set(adobe, 2);
  out.set(tablesBody, 2 + adobe.length);
  out.set(body, 2 + adobe.length + tablesBody.length);
  return out;
}

// ---------- page decoding ----------

export function decodeTiffPage(bytes: Uint8Array, info: TiffPageInfo): DecodedTiffPage {
  const r = new Reader(bytes);
  const tags = readIfds(r)[info.index];
  if (!tags) throw new Error('Missing TIFF page.');
  const { width, height } = info;
  if (width * height > MAX_PIXELS) throw new Error('This TIFF page is too large to show.');
  const spp = num(tags, 277, 1);
  const bpsList = tags.get(258)?.values ?? [1];
  const bps = bpsList[0] ?? 1;
  const compression = num(tags, 259, 1);
  const photometric = num(tags, 262, spp >= 3 ? 2 : 1);
  const planar = num(tags, 284, 1) === 2 && spp > 1;
  const predictor = num(tags, 317, 1);
  const sampleFormat = num(tags, 339, 1);
  const tiled = tags.has(322);
  const tw = tiled ? num(tags, 322) : width;
  const th = tiled ? num(tags, 323) : Math.min(num(tags, 278, height) || height, height);
  const offsets = tags.get(tiled ? 324 : 273)?.values ?? [];
  const counts = tags.get(tiled ? 325 : 279)?.values ?? [];
  if (!tw || !th) throw new Error('Damaged TIFF layout.');
  const across = Math.ceil(width / tw);
  const down = Math.ceil(height / th);
  const perPlane = across * down;
  const segmentData = (i: number) => {
    const off = offsets[i];
    if (off === undefined || off >= bytes.length) return new Uint8Array(0);
    const len = counts[i] ?? bytes.length - off;
    return bytes.subarray(off, Math.min(bytes.length, off + len));
  };
  const segRect = (i: number) => {
    const col = i % across;
    const row = Math.floor(i / across);
    return { x: col * tw, y: row * th, w: tiled ? tw : width, h: tiled ? th : Math.min(th, height - row * th) };
  };

  if (compression === 7) {
    const tables = tags.get(347)?.raw;
    const jpegTiles: TiffJpegTile[] = [];
    for (let i = 0; i < perPlane; i++) {
      const data = segmentData(i);
      if (data.length) jpegTiles.push({ ...segRect(i), data: jpegFile(data, tables, photometric) });
    }
    return { width, height, orientation: info.orientation, jpegTiles };
  }
  if (compression === 6) throw new Error('Old-style JPEG compression (TIFF 6.0 "OJPEG") is not supported.');
  if (![1, 2, 3, 4, 5, 8, 32946, 32773].includes(compression)) throw new Error(`TIFF compression ${compression} is not supported.`);
  if (sampleFormat === 3) throw new Error('Floating-point TIFF images are not supported.');
  if (predictor === 3) throw new Error('Floating-point predictor is not supported.');
  if (![1, 2, 4, 8, 16, 32].includes(bps)) throw new Error(`${bps}-bit TIFF samples are not supported.`);
  // Damaged or hostile headers (thousands of samples per pixel) would allocate gigabytes.
  if (spp < 1 || spp > 16 || width * height * spp > MAX_PIXELS * 2) throw new Error('This TIFF page has an implausible layout.');

  // Raw sample values per channel, filled segment by segment.
  const planes = Array.from({ length: spp }, () => (bps > 8 ? new Uint16Array(width * height) : new Uint8Array(width * height)));
  const fillOrder = num(tags, 266, 1);
  const segSpp = planar ? 1 : spp;
  for (let plane = 0; plane < (planar ? spp : 1); plane++) {
    for (let i = 0; i < perPlane; i++) {
      const rect = segRect(i);
      const src = segmentData(plane * perPlane + i);
      if (!src.length) continue;
      const rowBytes = Math.ceil((rect.w * bps * segSpp) / 8);
      const expected = rowBytes * rect.h;
      let data: Uint8Array;
      if (compression === 2 || compression === 3 || compression === 4) {
        const black = decodeCcitt(src, rect.w, rect.h, { compression, t4Options: num(tags, 292), reverseBits: fillOrder === 2 });
        // Decoded as 1 = black; store raw samples for the photometric step.
        const target = planes[0]!;
        const blackValue = photometric === 0 ? 1 : 0;
        for (let y = 0; y < rect.h && rect.y + y < height; y++) {
          for (let x = 0; x < rect.w && rect.x + x < width; x++) target[(rect.y + y) * width + rect.x + x] = black[y * rect.w + x] ? blackValue : 1 - blackValue;
        }
        continue;
      }
      if (compression === 1) data = src;
      else if (compression === 5) data = lzw(src, expected);
      else if (compression === 32773) data = packBits(src, expected);
      else data = unzlibSync(src);
      if (fillOrder === 2 && compression === 1) data = data.map((b) => reverseByte(b));

      if (predictor === 2) {
        if (bps === 8) {
          data = data.slice();
          for (let y = 0; y < rect.h; y++) for (let k = segSpp; k < rect.w * segSpp; k++) data[y * rowBytes + k] = (data[y * rowBytes + k]! + data[y * rowBytes + k - segSpp]!) & 0xff;
        } else if (bps === 16) {
          data = data.slice();
          const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
          for (let y = 0; y < rect.h; y++) {
            for (let k = segSpp; k < rect.w * segSpp; k++) {
              const at = y * rowBytes + k * 2;
              if (at + 2 > data.length) break;
              dv.setUint16(at, (dv.getUint16(at, r.le) + dv.getUint16(at - segSpp * 2, r.le)) & 0xffff, r.le);
            }
          }
        }
      }

      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      for (let y = 0; y < rect.h; y++) {
        const py = rect.y + y;
        if (py >= height) break;
        const rowStart = y * rowBytes;
        for (let x = 0; x < rect.w; x++) {
          const px = rect.x + x;
          if (px >= width) break;
          for (let s = 0; s < segSpp; s++) {
            const sampleIndex = x * segSpp + s;
            let value: number;
            if (bps === 8) value = data[rowStart + sampleIndex] ?? 0;
            else if (bps === 16) value = rowStart + sampleIndex * 2 + 2 <= data.length ? dv.getUint16(rowStart + sampleIndex * 2, r.le) : 0;
            else if (bps === 32) value = rowStart + sampleIndex * 4 + 4 <= data.length ? dv.getUint32(rowStart + sampleIndex * 4, r.le) >>> 16 : 0;
            else {
              const bit = sampleIndex * bps;
              const byte = data[rowStart + (bit >> 3)] ?? 0;
              value = (byte >> (8 - bps - (bit & 7))) & ((1 << bps) - 1);
            }
            planes[planar ? plane : s]![py * width + px] = value;
          }
        }
      }
    }
  }

  return { width, height, orientation: info.orientation, rgba: toRgba(planes, width, height, bps, photometric, tags) };
}

function reverseByte(b: number): number {
  b = ((b & 0xf0) >> 4) | ((b & 0x0f) << 4);
  b = ((b & 0xcc) >> 2) | ((b & 0x33) << 2);
  return ((b & 0xaa) >> 1) | ((b & 0x55) << 1);
}

function toRgba(planes: Array<Uint8Array | Uint16Array>, width: number, height: number, bps: number, photometric: number, tags: Tags): Uint8ClampedArray {
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);
  const maxv = bps >= 16 ? 65535 : (1 << bps) - 1;
  const norm = (v: number) => (bps === 8 ? v : Math.round((v * 255) / maxv));
  const extra = tags.get(338)?.values ?? [];
  const alphaPlane = planes.length > (photometric === 5 ? 4 : photometric === 2 || photometric === 8 ? 3 : 1) ? planes[photometric === 5 ? 4 : photometric === 2 || photometric === 8 ? 3 : 1] : undefined;
  const premultiplied = extra[0] === 1;
  const [p0, p1, p2, p3] = planes;
  const colorMap = tags.get(320)?.values;
  for (let i = 0; i < n; i++) {
    let r: number;
    let g: number;
    let b: number;
    switch (photometric) {
      case 0: // WhiteIsZero
        r = g = b = 255 - norm(p0![i]!);
        break;
      case 1:
        r = g = b = norm(p0![i]!);
        break;
      case 3: {
        const idx = p0![i]!;
        const size = colorMap ? colorMap.length / 3 : 0;
        r = colorMap ? (colorMap[idx] ?? 0) >> 8 : idx;
        g = colorMap ? (colorMap[size + idx] ?? 0) >> 8 : idx;
        b = colorMap ? (colorMap[2 * size + idx] ?? 0) >> 8 : idx;
        break;
      }
      case 5: {
        const c = norm(p0![i]!);
        const m = norm(p1?.[i] ?? 0);
        const y = norm(p2?.[i] ?? 0);
        const k = norm(p3?.[i] ?? 0);
        r = ((255 - c) * (255 - k)) / 255;
        g = ((255 - m) * (255 - k)) / 255;
        b = ((255 - y) * (255 - k)) / 255;
        break;
      }
      case 8: {
        // CIE L*a*b* (L 0–255 → 0–100, a and b signed 8-bit), D50 white → sRGB.
        const L = (norm(p0![i]!) * 100) / 255;
        const A = ((p1?.[i] ?? 0) << 24) >> 24;
        const B = ((p2?.[i] ?? 0) << 24) >> 24;
        [r, g, b] = labToRgb(L, A, B);
        break;
      }
      default:
        r = norm(p0![i]!);
        g = norm(p1?.[i] ?? 0);
        b = norm(p2?.[i] ?? 0);
    }
    let a = alphaPlane ? norm(alphaPlane[i]!) : 255;
    if (premultiplied && a > 0 && a < 255) {
      r = (r * 255) / a;
      g = (g * 255) / a;
      b = (b * 255) / a;
    }
    if (!alphaPlane) a = 255;
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = a;
  }
  return out;
}

function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const f = (t: number) => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));
  // D50 reference white
  const X = 0.9642 * f(fx);
  const Y = 1.0 * f(fy);
  const Z = 0.8249 * f(fz);
  // Bradford-adapted D50 XYZ → linear sRGB
  const rl = 3.1338561 * X - 1.6168667 * Y - 0.4906146 * Z;
  const gl = -0.9787684 * X + 1.9161415 * Y + 0.033454 * Z;
  const bl = 0.0719453 * X - 0.2289914 * Y + 1.4052427 * Z;
  const gamma = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  return [gamma(rl), gamma(gl), gamma(bl)];
}
