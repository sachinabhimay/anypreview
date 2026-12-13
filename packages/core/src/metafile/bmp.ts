/**
 * A device-independent bitmap with a BITMAPFILEHEADER in front, so browsers read it as a .bmp file.
 * Binary Office files (.doc, .ppt) store bitmaps without that header.
 */
export function bmpFromDib(dib: Uint8Array): Uint8Array {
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
