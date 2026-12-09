/**
 * A picture's resolution as its file records it (C2B), so region citations in inches or points map
 * to its pixels exactly: JPEG (JFIF density, else EXIF XResolution / YResolution) and PNG (pHYs).
 * Undefined when the file records none, only an aspect ratio, or an implausible value.
 */

export interface Dpi {
  x: number;
  y: number;
}

const plausible = (d: Dpi): Dpi | undefined => (d.x >= 20 && d.x <= 4800 && d.y >= 20 && d.y <= 4800 ? d : undefined);

/** Dots per inch from a density and its unit (1: per inch, 2: per centimetre). */
function perInch(x: number, y: number, unit: number): Dpi | undefined {
  if (unit === 1) return plausible({ x, y });
  if (unit === 2) return plausible({ x: x * 2.54, y: y * 2.54 });
  return undefined;
}

function png(b: Uint8Array): Dpi | undefined {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // Chunks after the 8-byte signature: length, type, data, CRC. pHYs comes before IDAT.
  for (let at = 8; at + 12 <= b.length; ) {
    const len = v.getUint32(at);
    const type = String.fromCharCode(b[at + 4]!, b[at + 5]!, b[at + 6]!, b[at + 7]!);
    if (type === 'pHYs' && len >= 9 && at + 17 <= b.length) {
      // Pixels per unit; unit 1 is the metre.
      if (b[at + 16] !== 1) return undefined;
      return plausible({ x: v.getUint32(at + 8) * 0.0254, y: v.getUint32(at + 12) * 0.0254 });
    }
    if (type === 'IDAT' || type === 'IEND') return undefined;
    at += 12 + len;
  }
  return undefined;
}

/** EXIF (a TIFF header and IFD0) inside a JPEG APP1 segment, from `start` to `end`. */
function exif(b: Uint8Array, start: number, end: number): Dpi | undefined {
  if (start + 8 > end) return undefined;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const le = b[start] === 0x49 && b[start + 1] === 0x49;
  if (!le && !(b[start] === 0x4d && b[start + 1] === 0x4d)) return undefined;
  const u16 = (o: number) => v.getUint16(o, le);
  const u32 = (o: number) => v.getUint32(o, le);
  const ifd = start + u32(start + 4);
  if (ifd + 2 > end) return undefined;
  const rational = (entry: number) => {
    const at = start + u32(entry + 8);
    if (at + 8 > end) return 0;
    const den = u32(at + 4);
    return den ? u32(at) / den : 0;
  };
  let x = 0;
  let y = 0;
  let unit = 2; // EXIF's default ResolutionUnit is the inch (2).
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > end) break;
    const tag = u16(e);
    if (tag === 0x011a) x = rational(e);
    else if (tag === 0x011b) y = rational(e);
    else if (tag === 0x0128) unit = u16(e + 8);
  }
  // EXIF units: 2 inch, 3 centimetre.
  return x && y ? perInch(x, y, unit === 3 ? 2 : unit === 2 ? 1 : 0) : undefined;
}

function jpeg(b: Uint8Array): Dpi | undefined {
  let fromExif: Dpi | undefined;
  for (let at = 2; at + 4 <= b.length; ) {
    if (b[at] !== 0xff) return fromExif;
    const marker = b[at + 1]!;
    // Start of scan or end of image: no more headers.
    if (marker === 0xda || marker === 0xd9) return fromExif;
    const len = (b[at + 2]! << 8) | b[at + 3]!;
    const data = at + 4;
    if (marker === 0xe0 && len >= 16 && b[data] === 0x4a && b[data + 1] === 0x46 && b[data + 2] === 0x49 && b[data + 3] === 0x46 && b[data + 4] === 0) {
      // JFIF: version (2), units (1), X density (2), Y density (2).
      const jfif = perInch((b[data + 8]! << 8) | b[data + 9]!, (b[data + 10]! << 8) | b[data + 11]!, b[data + 7]!);
      if (jfif) return jfif;
    } else if (marker === 0xe1 && !fromExif && len >= 14 && b[data] === 0x45 && b[data + 1] === 0x78 && b[data + 2] === 0x69 && b[data + 3] === 0x66) {
      fromExif = exif(b, data + 6, Math.min(b.length, at + 2 + len));
    }
    at += 2 + len;
  }
  return fromExif;
}

export function pictureDpi(bytes: Uint8Array): Dpi | undefined {
  try {
    if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return png(bytes);
    if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg(bytes);
  } catch {
    // A truncated or odd header: no resolution.
  }
  return undefined;
}
