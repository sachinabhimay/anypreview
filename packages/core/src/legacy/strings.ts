/**
 * String decoding shared by the binary Office formats: 8-bit text in a Windows code page
 * (Windows-1252 unless the file says otherwise), "compressed" 8-bit text, and UTF-16LE.
 */
import { ByteReader, LegacyReadError } from './reader';

/** Windows-1252's 0x80–0x9F, where it differs from Latin-1 (0 = unassigned, kept as the C1 control). */
const CP1252_HIGH = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0, 0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161,
  0x203a, 0x0153, 0, 0x017e, 0x0178,
];

const CHUNK = 8192;

/** Bytes as Latin-1 (each byte is the code point): BIFF8's compressed strings. */
export function decodeLatin1(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return s;
}

/** Bytes as Windows-1252. Word's compressed text (MS-DOC 2.4.1, fCompressed) is this. */
export function decodeCp1252(bytes: Uint8Array): string {
  let s = '';
  const codes: number[] = [];
  for (const b of bytes) {
    codes.push(b >= 0x80 && b <= 0x9f ? CP1252_HIGH[b - 0x80] || b : b);
    if (codes.length === CHUNK) {
      s += String.fromCharCode(...codes);
      codes.length = 0;
    }
  }
  return s + String.fromCharCode(...codes);
}

/** UTF-16LE code units; an odd trailing byte is dropped. Unpaired surrogates are kept as they are. */
export function decodeUtf16le(bytes: Uint8Array): string {
  let s = '';
  const codes: number[] = [];
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    codes.push(bytes[i]! | (bytes[i + 1]! << 8));
    if (codes.length === CHUNK) {
      s += String.fromCharCode(...codes);
      codes.length = 0;
    }
  }
  return s + String.fromCharCode(...codes);
}

/** WHATWG encoding labels for Windows code page numbers (those TextDecoder knows). */
const CODE_PAGE_LABELS: Record<number, string> = {
  708: 'iso-8859-6',
  720: 'iso-8859-6',
  866: 'ibm866',
  874: 'windows-874',
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
  1200: 'utf-16le',
  1201: 'utf-16be',
  1250: 'windows-1250',
  1251: 'windows-1251',
  1252: 'windows-1252',
  1253: 'windows-1253',
  1254: 'windows-1254',
  1255: 'windows-1255',
  1256: 'windows-1256',
  1257: 'windows-1257',
  1258: 'windows-1258',
  10000: 'macintosh',
  10007: 'x-mac-cyrillic',
  20866: 'koi8-r',
  21866: 'koi8-u',
  20127: 'windows-1252',
  28591: 'windows-1252',
  28592: 'iso-8859-2',
  28595: 'iso-8859-5',
  28597: 'iso-8859-7',
  28599: 'windows-1254',
  51932: 'euc-jp',
  54936: 'gb18030',
  65001: 'utf-8',
};

const decoders = new Map<string, TextDecoder | null>();
function decoderFor(label: string): TextDecoder | null {
  let d = decoders.get(label);
  if (d === undefined) {
    try {
      d = new TextDecoder(label);
    } catch {
      d = null;
    }
    decoders.set(label, d);
  }
  return d;
}

/**
 * Bytes in a Windows code page. Windows-1252 when the code page is missing, unknown or not
 * supported by the platform's TextDecoder; never throws.
 */
export function decodeCodePage(bytes: Uint8Array, codePage = 1252): string {
  if (codePage === 1252 || codePage === 0) return decodeCp1252(bytes);
  const label = CODE_PAGE_LABELS[codePage];
  const d = label ? decoderFor(label) : null;
  return d ? d.decode(bytes) : decodeCp1252(bytes);
}

/** Whether `decodeCodePage` decodes this code page itself rather than falling back to Windows-1252. */
export const knowsCodePage = (codePage: number) => codePage === 1252 || (CODE_PAGE_LABELS[codePage] !== undefined && decoderFor(CODE_PAGE_LABELS[codePage]) !== null);

/** ANSI code pages by primary language id (the low 10 bits of a Windows LCID). */
const CODE_PAGE_BY_LANGUAGE: Record<number, number> = {
  0x01: 1256, // Arabic
  0x02: 1251, // Bulgarian
  0x04: 936, // Chinese (refined by sublanguage below)
  0x05: 1250, // Czech
  0x08: 1253, // Greek
  0x0d: 1255, // Hebrew
  0x0e: 1250, // Hungarian
  0x11: 932, // Japanese
  0x12: 949, // Korean
  0x15: 1250, // Polish
  0x18: 1250, // Romanian
  0x19: 1251, // Russian
  0x1a: 1250, // Croatian (Serbian Cyrillic below)
  0x1b: 1250, // Slovak
  0x1c: 1250, // Albanian
  0x1e: 874, // Thai
  0x1f: 1254, // Turkish
  0x20: 1256, // Urdu
  0x22: 1251, // Ukrainian
  0x23: 1251, // Belarusian
  0x24: 1250, // Slovenian
  0x25: 1257, // Estonian
  0x26: 1257, // Latvian
  0x27: 1257, // Lithuanian
  0x29: 1256, // Persian
  0x2a: 1258, // Vietnamese
  0x2c: 1254, // Azerbaijani (Latin)
  0x2f: 1251, // Macedonian
  0x3f: 1251, // Kazakh
  0x44: 1251, // Tatar
  0x50: 1251, // Mongolian
};

/**
 * The ANSI code page for a Windows language id (LCID), e.g. from Word's FIB `lid`. Windows-1252
 * for Western languages and anything unknown.
 */
export function codePageForLcid(lcid: number): number {
  const primary = lcid & 0x3ff;
  if (primary === 0x04) return lcid === 0x0404 || lcid === 0x0c04 || lcid === 0x1404 ? 950 : 936;
  if (primary === 0x1a && (lcid === 0x0c1a || lcid === 0x1c1a || lcid === 0x201a)) return 1251;
  return CODE_PAGE_BY_LANGUAGE[primary] ?? 1252;
}

/**
 * `cch` characters at the reader's position, 8-bit in `codePage` or UTF-16LE when `wide`. The
 * byte length is checked before anything is read.
 */
export function readChars(r: ByteReader, cch: number, wide: boolean, codePage = 1252): string {
  const n = cch * (wide ? 2 : 1);
  if (!r.has(n)) throw new LegacyReadError(`String of ${cch} characters at ${r.pos} runs past the end`);
  const b = r.read(n);
  return wide ? decodeUtf16le(b) : decodeCodePage(b, codePage);
}

/**
 * MS-XLS ShortXLUnicodeString (`cchBytes` 1: an 8-bit count) or XLUnicodeString (2: a 16-bit
 * count): the count, a flags byte whose bit 0 says UTF-16, then the characters. Compressed
 * characters are Latin-1, as BIFF8 stores them.
 */
export function readXLUnicodeString(r: ByteReader, cchBytes: 1 | 2): string {
  const cch = cchBytes === 1 ? r.u8() : r.u16();
  const wide = (r.u8() & 1) === 1;
  const n = cch * (wide ? 2 : 1);
  if (!r.has(n)) throw new LegacyReadError(`String of ${cch} characters at ${r.pos} runs past the end`);
  const b = r.read(n);
  return wide ? decodeUtf16le(b) : decodeLatin1(b);
}

/** Text up to the first NUL. */
export const trimNul = (s: string) => {
  const i = s.indexOf('\0');
  return i < 0 ? s : s.slice(0, i);
};
