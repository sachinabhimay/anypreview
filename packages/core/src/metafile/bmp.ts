/**
 * A device-independent bitmap with a BITMAPFILEHEADER in front, so browsers read it as a .bmp file.
 * Binary Office files (.doc, .ppt) store bitmaps without that header.
 */
export function bmpFromDib(dib: Uint8Array): Uint8Array {
  const view = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const headerSize = dib.length >= 4 ? view.getUint32(0, true) : 40;
  // The oldest header (BITMAPCOREHEADER) has its bit count elsewhere, no colour count, and 3-byte colours.
  if (headerSize === 12) return withFileHeader(dib, headerSize + paletteSize(dib.length >= 12 ? view.getUint16(10, true) : 24) * 3);
  const bitCount = dib.length >= 16 ? view.getUint16(14, true) : 24;
  const clrUsed = dib.length >= 36 ? view.getUint32(32, true) : 0;
  const colors = clrUsed || paletteSize(bitCount);
  const compression = dib.length >= 20 ? view.getUint32(16, true) : 0;
  const masks = compression === 3 && headerSize === 40 ? 12 : 0;
  return withFileHeader(dib, headerSize + masks + colors * 4);
}

/** Colours in the palette of a picture that does not say. */
const paletteSize = (bitCount: number) => (bitCount <= 8 ? 1 << bitCount : 0);

/** `pixels`: where the pixels start in `dib`. */
function withFileHeader(dib: Uint8Array, pixels: number): Uint8Array {
  const out = new Uint8Array(14 + dib.length);
  const o = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  o.setUint32(2, out.length, true);
  o.setUint32(10, 14 + pixels, true);
  out.set(dib, 14);
  return out;
}
