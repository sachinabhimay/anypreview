/**
 * Pictures: inline ones (a PICF in the Data stream, MS-DOC 2.9.192, holding OfficeArt records) and
 * floating ones (SPA anchors, 2.9.253, pointing at shapes in the OfficeArt drawing, MS-ODRAW). Blips
 * are PNG, JPEG, DIB (given a BMP header), TIFF, EMF and WMF (drawn as SVG by `metafileToSvgBytes`).
 */
import { unzlibSync } from 'fflate';
import { metafileToSvgBytes } from '../metafile';
import { ByteReader, StepLimit } from '../legacy/reader';
import { readRecordHeader, recordData, walkRecords, type RecordHeader } from '../legacy/records';

export interface Blip {
  bytes: Uint8Array;
  mime: string;
}

const BLIP_TYPES: Record<number, { mime: string; metafile?: boolean }> = {
  0xf01a: { mime: 'image/emf', metafile: true },
  0xf01b: { mime: 'image/wmf', metafile: true },
  0xf01c: { mime: 'image/pict', metafile: true },
  0xf01d: { mime: 'image/jpeg' },
  0xf02a: { mime: 'image/jpeg' },
  0xf01e: { mime: 'image/png' },
  0xf01f: { mime: 'image/bmp' },
  0xf029: { mime: 'image/tiff' },
};
/** recInstance values that mean a second 16-byte UID follows the first. */
const TWO_UIDS = new Set([0x3d5, 0x217, 0x543, 0x46b, 0x6e3, 0x6e1, 0x7a9, 0x6e5]);

/** Read one blip record (OfficeArtBlip*) at the reader's position. */
export function readBlip(r: ByteReader, h: RecordHeader): Blip | undefined {
  const type = BLIP_TYPES[h.recType];
  if (!type) return undefined;
  const d = recordData(r, h);
  d.skip(TWO_UIDS.has(h.recInstance) ? 32 : 16);
  if (type.metafile) {
    // OfficeArtMetafileHeader: cbSize, rcBounds, ptSize, cbSave, compression (0 = deflate), filter.
    const cbSize = d.u32();
    d.skip(24);
    const cbSave = d.u32();
    const compression = d.u8();
    d.skip(1);
    const data = d.read(Math.min(cbSave, d.remaining));
    let bytes = data;
    if (compression === 0) {
      try {
        bytes = unzlibSync(data, { out: new Uint8Array(Math.min(cbSize, 64 << 20)) });
      } catch {
        return undefined;
      }
    }
    return { bytes, mime: type.mime };
  }
  d.skip(1); // tag
  const data = d.read(d.remaining);
  if (h.recType === 0xf01f) return { bytes: bmpFromDib(data), mime: 'image/bmp' };
  return { bytes: data, mime: type.mime };
}

/** A DIB with a BITMAPFILEHEADER in front, so browsers read it as a BMP. */
function bmpFromDib(dib: Uint8Array): Uint8Array {
  const view = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const headerSize = dib.length >= 4 ? view.getUint32(0, true) : 40;
  const bitCount = dib.length >= 16 ? view.getUint16(14, true) : 24;
  const clrUsed = dib.length >= 36 ? view.getUint32(32, true) : 0;
  const colors = clrUsed || (bitCount <= 8 ? 1 << bitCount : 0);
  const compression = dib.length >= 20 ? view.getUint32(16, true) : 0;
  const masks = compression === 3 && headerSize === 40 ? 12 : 0;
  const out = new Uint8Array(14 + dib.length);
  const o = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  o.setUint32(2, out.length, true);
  o.setUint32(10, 14 + headerSize + masks + colors * 4, true);
  out.set(dib, 14);
  return out;
}

/** Browsers show these as they are; metafiles become SVG. */
export function displayable(blip: Blip): Blip | undefined {
  if (blip.mime === 'image/emf' || blip.mime === 'image/wmf') {
    const svg = metafileToSvgBytes(blip.bytes);
    return svg ? { bytes: svg, mime: 'image/svg+xml' } : undefined;
  }
  return blip.mime === 'image/pict' || blip.mime === 'image/tiff' ? undefined : blip;
}

/** An FBSE (blip store entry): its blip is inside it or, for Word, in the WordDocument stream at foDelay. */
function bseBlip(r: ByteReader, h: RecordHeader, delay: Uint8Array): Blip | undefined {
  const d = recordData(r, h);
  if (d.remaining < 36) return undefined;
  const size = d.u32At(d.start + 20);
  const foDelay = d.u32At(d.start + 28);
  const cbName = d.u8At(d.start + 33);
  const inside = d.start + 36 + cbName;
  if (inside + 8 <= d.end) {
    const inner = new ByteReader(d.bytes, inside, d.end);
    return readBlip(inner, readRecordHeader(inner));
  }
  if (size && foDelay + 8 <= delay.length) {
    const outer = new ByteReader(delay, foDelay, Math.min(delay.length, foDelay + size));
    return readBlip(outer, readRecordHeader(outer));
  }
  return undefined;
}

/** OfficeArt property: the 1-based blip store index of a picture shape (pib), from an OPT record. */
function shapeProps(r: ByteReader, opt: RecordHeader): Map<number, number> {
  const props = new Map<number, number>();
  const d = recordData(r, opt);
  for (let i = 0; i < opt.recInstance && d.remaining >= 6; i++) {
    const id = d.u16();
    props.set(id & 0x3fff, d.u32());
  }
  return props;
}

export interface Drawing {
  /** The blip store (1-based pib → blip). */
  blip: (pib: number) => Blip | undefined;
  /** Picture of a shape by its id, if it is a picture. */
  shapePicture: (spid: number) => Blip | undefined;
}

/**
 * The OfficeArt content of the table stream (OfficeArtContent at fcDggInfo): the drawing group's
 * blip store and each drawing's shapes.
 */
export function readDrawing(r: ByteReader | undefined, delay: Uint8Array): Drawing {
  const store: RecordHeader[] = [];
  const shapePib = new Map<number, number>();
  if (r) {
    const limit = new StepLimit(1 << 18);
    const first = readRecordHeader(r);
    if (first.recType === 0xf000) {
      for (const { header } of walkRecords(recordData(r, first), { limit })) if (header.recType === 0xf007) store.push(header);
      r.seek(first.dataEnd);
    }
    // Then a dgglbl byte before each drawing (0 main document, 1 headers).
    while (r.remaining > 9) {
      r.skip(1);
      const dg = readRecordHeader(r);
      r.seek(dg.dataEnd);
      if (dg.recType !== 0xf002) continue;
      let spid = -1;
      for (const { header } of walkRecords(recordData(r, dg), { limit })) {
        if (header.recType === 0xf00a && header.recLen >= 4) spid = r.u32At(header.dataStart);
        else if (header.recType === 0xf00b && spid >= 0) {
          const pib = shapeProps(r, header).get(0x0104);
          if (pib) shapePib.set(spid, pib);
        }
      }
    }
  }
  const cache = new Map<number, Blip | undefined>();
  const blip = (pib: number) => {
    if (!cache.has(pib)) {
      const h = store[pib - 1];
      let b: Blip | undefined;
      try {
        b = h ? bseBlip(r!, h, delay) : undefined;
      } catch {
        b = undefined;
      }
      cache.set(pib, b);
    }
    return cache.get(pib);
  };
  return { blip, shapePicture: (spid) => (shapePib.has(spid) ? blip(shapePib.get(spid)!) : undefined) };
}

export interface InlinePicture {
  blip?: Blip;
  /** Size in twips. */
  width: number;
  height: number;
}

/** The PICF at `fc` in the Data stream, with the picture its OfficeArt records hold. */
export function readInlinePicture(data: Uint8Array, fc: number, drawing: Drawing, delay: Uint8Array): InlinePicture | undefined {
  if (fc + 68 > data.length) return undefined;
  const r = new ByteReader(data, fc, data.length);
  const lcb = r.u32();
  const cbHeader = r.u16();
  if (lcb < cbHeader || fc + lcb > data.length) return undefined;
  const mm = r.i16();
  r.seek(fc + 28);
  const dxaGoal = r.i16();
  const dyaGoal = r.i16();
  const mx = r.u16() || 1000;
  const my = r.u16() || 1000;
  const pic: InlinePicture = { width: (dxaGoal * mx) / 1000, height: (dyaGoal * my) / 1000 };
  let p = fc + cbHeader;
  if (mm === 0x66) p += 1 + data[p]!; // picture name
  const body = new ByteReader(data, Math.min(p, fc + lcb), fc + lcb);
  let pib: number | undefined;
  for (const { header } of walkRecords(body, { limit: new StepLimit(10_000) })) {
    if (header.recType === 0xf00b) pib = shapeProps(body, header).get(0x0104) ?? pib;
    else if (header.recType === 0xf007 && !pic.blip) pic.blip = bseBlip(body, header, delay);
    else if (BLIP_TYPES[header.recType] && !pic.blip) pic.blip = readBlip(body, header);
  }
  if (!pic.blip && pib) pic.blip = drawing.blip(pib);
  return pic;
}
