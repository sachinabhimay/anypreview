import type { TextEncodingName } from './decode';

/** A character that the file's encoding cannot hold. */
export class EncodingError extends Error {
  override name = 'EncodingError';
}

let cp1252: Map<number, number> | undefined;
/** Code point → byte for windows-1252, from the browser's own decoder (so the two always agree). */
function cp1252Table(): Map<number, number> {
  if (!cp1252) {
    cp1252 = new Map();
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const text = new TextDecoder('windows-1252').decode(bytes);
    for (let i = 0; i < 256; i++) cp1252.set(text.charCodeAt(i), i);
  }
  return cp1252;
}

/** Encode text in one of the encodings `decodeText` reads, the opposite of decoding. */
export function encodeText(text: string, encoding: TextEncodingName): Uint8Array {
  switch (encoding) {
    case 'utf-8':
      return new TextEncoder().encode(text);
    case 'utf-16le':
    case 'utf-16be': {
      const out = new Uint8Array(text.length * 2);
      const v = new DataView(out.buffer);
      for (let i = 0; i < text.length; i++) v.setUint16(i * 2, text.charCodeAt(i), encoding === 'utf-16le');
      return out;
    }
    case 'windows-1252': {
      const table = cp1252Table();
      const out = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) {
        const b = table.get(text.charCodeAt(i));
        if (b === undefined) throw new EncodingError(`“${String.fromCodePoint(text.codePointAt(i)!)}” cannot be saved in this file's encoding (Windows-1252).`);
        out[i] = b;
      }
      return out;
    }
  }
}
