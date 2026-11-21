export type TextEncodingName = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';

export interface BomInfo {
  encoding: TextEncodingName;
  length: number;
}

export function readBom(bytes: Uint8Array): BomInfo | undefined {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { encoding: 'utf-8', length: 3 };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: 'utf-16le', length: 2 };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: 'utf-16be', length: 2 };
  return undefined;
}

/**
 * UTF-16 without a BOM is mostly ASCII with a NUL in every other byte. WHATWG sniffing would
 * call that binary, so check for the pattern first.
 */
function guessBomlessUtf16(bytes: Uint8Array): TextEncodingName | undefined {
  const n = Math.min(bytes.length, 1024) & ~1;
  if (n < 8) return undefined;
  let evenNul = 0;
  let oddNul = 0;
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) evenNul++;
    if (bytes[i + 1] === 0) oddNul++;
  }
  const pairs = n / 2;
  if (oddNul / pairs > 0.7 && evenNul / pairs < 0.05) return 'utf-16le';
  if (evenNul / pairs > 0.7 && oddNul / pairs < 0.05) return 'utf-16be';
  return undefined;
}

/** WHATWG MIME Sniffing "binary data byte" test over the first 1445 bytes. */
export function looksBinary(bytes: Uint8Array): boolean {
  if (readBom(bytes) || guessBomlessUtf16(bytes)) return false;
  const n = Math.min(bytes.length, 1445);
  for (let i = 0; i < n; i++) {
    const b = bytes[i]!;
    if (b <= 0x08 || b === 0x0b || (b >= 0x0e && b <= 0x1a) || (b >= 0x1c && b <= 0x1f)) return true;
  }
  return false;
}

export function detectEncoding(bytes: Uint8Array): TextEncodingName {
  const bom = readBom(bytes);
  if (bom) return bom.encoding;
  const utf16 = guessBomlessUtf16(bytes);
  if (utf16) return utf16;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, Math.min(bytes.length, 64 * 1024)));
    return 'utf-8';
  } catch {
    // Invalid UTF-8 is usually a legacy Western encoding.
    return 'windows-1252';
  }
}

export interface DecodedText {
  text: string;
  encoding: TextEncodingName;
}

/** Decode bytes to a string, honouring a BOM and stripping it. */
export function decodeText(bytes: Uint8Array, encoding?: string): DecodedText {
  const enc = (encoding as TextEncodingName | undefined) ?? detectEncoding(bytes);
  const bom = readBom(bytes);
  const body = bom && bom.encoding === enc ? bytes.subarray(bom.length) : bytes;
  return { text: new TextDecoder(enc).decode(body), encoding: enc };
}
