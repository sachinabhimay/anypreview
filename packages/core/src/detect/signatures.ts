import type { DocKind } from '../types';

export interface MagicHit {
  kind: DocKind;
  mime: string;
  ext: string;
  /** The format is a container whose contents decide the real type. */
  container?: 'zip' | 'cfb';
}

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

export function startsWith(bytes: Uint8Array, sig: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (bytes[offset + i] !== sig[i]) return false;
  return true;
}

export function readAscii(bytes: Uint8Array, start: number, length: number): string {
  let s = '';
  const end = Math.min(bytes.length, start + length);
  for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP_LOCAL = [0x50, 0x4b, 0x03, 0x04];
const ZIP_EMPTY = [0x50, 0x4b, 0x05, 0x06];
const ZIP_SPANNED = [0x50, 0x4b, 0x07, 0x08];
const JXL_CODESTREAM = [0xff, 0x0a];
const JXL_CONTAINER = [0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a];
const EBML = [0x1a, 0x45, 0xdf, 0xa3];

/** Matches ISO base media files (HEIC, AVIF, MP4, MOV, M4A) by their `ftyp` brands. */
function matchIsoBmff(bytes: Uint8Array): MagicHit | undefined {
  if (readAscii(bytes, 4, 4) !== 'ftyp') return undefined;
  const boxSize = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
  const major = readAscii(bytes, 8, 4);
  const brands = new Set([major]);
  const end = Math.min(bytes.length, boxSize || 64);
  for (let i = 16; i + 4 <= end; i += 4) brands.add(readAscii(bytes, i, 4));

  if (brands.has('avif') || brands.has('avis')) return { kind: 'image', mime: 'image/avif', ext: 'avif' };
  for (const b of ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis']) {
    if (brands.has(b)) return { kind: 'image', mime: 'image/heic', ext: 'heic' };
  }
  if (brands.has('mif1') || brands.has('msf1')) return { kind: 'image', mime: 'image/heif', ext: 'heif' };
  if (major === 'qt  ') return { kind: 'video', mime: 'video/quicktime', ext: 'mov' };
  if (major === 'M4A ' || major === 'M4B ') return { kind: 'audio', mime: 'audio/mp4', ext: 'm4a' };
  return { kind: 'video', mime: 'video/mp4', ext: 'mp4' };
}

function isBmp(bytes: Uint8Array): boolean {
  if (!startsWith(bytes, ascii('BM')) || bytes.length < 18) return false;
  const dibSize = bytes[14]! | (bytes[15]! << 8) | (bytes[16]! << 16) | (bytes[17]! << 24);
  return [12, 16, 40, 52, 56, 64, 108, 124].includes(dibSize);
}

function isMp3(bytes: Uint8Array): boolean {
  if (startsWith(bytes, ascii('ID3'))) return true;
  // MPEG audio frame sync: 11 set bits, layer III.
  return bytes.length > 2 && bytes[0] === 0xff && (bytes[1]! & 0xe6) === 0xe2;
}

/** `%PDF-` may legally be preceded by junk, so search the first 1 KB. */
function findPdfHeader(bytes: Uint8Array): boolean {
  const sig = ascii('%PDF-');
  const limit = Math.min(bytes.length - sig.length, 1024);
  for (let i = 0; i <= limit; i++) if (startsWith(bytes, sig, i)) return true;
  return false;
}

/** Identify a file from its leading bytes. Returns undefined for text and unknown data. */
export function matchMagic(bytes: Uint8Array): MagicHit | undefined {
  // Windows metafiles (checked before PDF: Mac EMFs carry a PDF copy in a comment record): placeable WMF key, or an EMF header record with its " EMF" signature.
  if (startsWith(bytes, [0xd7, 0xcd, 0xc6, 0x9a])) return { kind: 'image', mime: 'image/wmf', ext: 'wmf' };
  if (startsWith(bytes, [1, 0, 0, 0]) && startsWith(bytes, ascii(' EMF'), 40)) return { kind: 'image', mime: 'image/emf', ext: 'emf' };
  if (findPdfHeader(bytes)) return { kind: 'pdf', mime: 'application/pdf', ext: 'pdf' };
  if (startsWith(bytes, PNG)) return { kind: 'image', mime: 'image/png', ext: 'png' };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' };
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) {
    return { kind: 'image', mime: 'image/gif', ext: 'gif' };
  }
  if (startsWith(bytes, ascii('RIFF'))) {
    const form = readAscii(bytes, 8, 4);
    if (form === 'WEBP') return { kind: 'image', mime: 'image/webp', ext: 'webp' };
    if (form === 'WAVE') return { kind: 'audio', mime: 'audio/wav', ext: 'wav' };
    if (form === 'AVI ') return { kind: 'video', mime: 'video/x-msvideo', ext: 'avi' };
  }
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a]) ||
      startsWith(bytes, [0x49, 0x49, 0x2b, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2b])) {
    return { kind: 'image', mime: 'image/tiff', ext: 'tiff' };
  }
  if (startsWith(bytes, JXL_CODESTREAM) || startsWith(bytes, JXL_CONTAINER)) {
    return { kind: 'image', mime: 'image/jxl', ext: 'jxl' };
  }
  const iso = matchIsoBmff(bytes);
  if (iso) return iso;
  if (isBmp(bytes)) return { kind: 'image', mime: 'image/bmp', ext: 'bmp' };
  if (startsWith(bytes, [0x00, 0x00, 0x01, 0x00]) && bytes.length > 6 && bytes[4]! + bytes[5]! > 0) {
    return { kind: 'image', mime: 'image/x-icon', ext: 'ico' };
  }
  if (startsWith(bytes, ZIP_LOCAL) || startsWith(bytes, ZIP_EMPTY) || startsWith(bytes, ZIP_SPANNED)) {
    return { kind: 'zip', mime: 'application/zip', ext: 'zip', container: 'zip' };
  }
  if (startsWith(bytes, CFB)) {
    return { kind: 'unknown', mime: 'application/x-cfb', ext: 'cfb', container: 'cfb' };
  }
  if (startsWith(bytes, ascii('{\\rtf'))) return { kind: 'rtf', mime: 'application/rtf', ext: 'rtf' };
  if (startsWith(bytes, EBML)) {
    // Matroska and WebM share EBML; the DocType string says which.
    const head = readAscii(bytes, 0, 64);
    return head.includes('webm')
      ? { kind: 'video', mime: 'video/webm', ext: 'webm' }
      : { kind: 'video', mime: 'video/x-matroska', ext: 'mkv' };
  }
  if (startsWith(bytes, ascii('OggS'))) return { kind: 'audio', mime: 'audio/ogg', ext: 'ogg' };
  if (startsWith(bytes, ascii('fLaC'))) return { kind: 'audio', mime: 'audio/flac', ext: 'flac' };
  if (isMp3(bytes)) return { kind: 'audio', mime: 'audio/mpeg', ext: 'mp3' };
  return undefined;
}
