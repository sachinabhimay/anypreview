/**
 * ZIP archives for browsing: the file list comes from the central directory (nothing is
 * decompressed up front), and single entries are inflated on demand into a buffer of their declared
 * size, so a "zip bomb" entry can never grow past what it claims.
 */
import { Inflate, inflateSync } from 'fflate';

export interface ZipEntry {
  /** Full path inside the archive, "/"-separated. */
  path: string;
  isDirectory: boolean;
  size: number;
  compressedSize: number;
  /** Last modified, as an ISO string (local time as stored by the archiver), if valid. */
  modified?: string;
  /** Encrypted entries can be listed but not opened. */
  encrypted: boolean;
  method: number;
  /** Offset of the local file header. */
  offset: number;
  /** General-purpose flags (bit 0 encrypted, bit 3 data descriptor, bit 11 UTF-8 name). */
  flags: number;
  /** CRC-32 of the uncompressed data, as stored. */
  crc32: number;
  /** Offset of this entry's central directory record. */
  centralOffset: number;
  /** Sizes or the offset are stored in a ZIP64 extra field. */
  zip64: boolean;
}

export interface ZipArchive {
  entries: ZipEntry[];
  comment?: string;
  /** Where the central directory starts (the end of the last entry's data). */
  centralDirectoryOffset: number;
  /** Where the end-of-central-directory record starts. */
  endOffset: number;
}

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

function dosDate(date: number, time: number): string | undefined {
  const y = (date >> 9) + 1980;
  const m = (date >> 5) & 15;
  const d = date & 31;
  if (!m || !d || m > 12) return undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${y}-${pad(m)}-${pad(d)}T${pad(time >> 11)}:${pad((time >> 5) & 63)}:${pad((time & 31) * 2)}`;
}

const latin1 = (b: Uint8Array) => String.fromCharCode(...b);

export function readZip(bytes: Uint8Array): ZipArchive {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-central-directory record sits in the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (v.getUint32(i, true) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('This ZIP file has no central directory (it may be truncated).');
  let count = v.getUint16(eocd + 10, true);
  let cdSize = v.getUint32(eocd + 12, true);
  let cdOffset = v.getUint32(eocd + 16, true);
  const commentLength = v.getUint16(eocd + 20, true);
  const comment = commentLength ? new TextDecoder().decode(bytes.subarray(eocd + 22, eocd + 22 + commentLength)) : undefined;

  // ZIP64: the real counts and offsets are in the ZIP64 end record.
  if (eocd >= 20 && v.getUint32(eocd - 20, true) === ZIP64_LOCATOR) {
    const at = Number(v.getBigUint64(eocd - 12, true));
    if (at + 56 <= bytes.length && v.getUint32(at, true) === ZIP64_EOCD) {
      count = Number(v.getBigUint64(at + 32, true));
      cdSize = Number(v.getBigUint64(at + 40, true));
      cdOffset = Number(v.getBigUint64(at + 48, true));
    }
  }
  if (cdOffset + cdSize > bytes.length) throw new Error('The ZIP central directory points outside the file.');

  const entries: ZipEntry[] = [];
  let p = cdOffset;
  for (let n = 0; n < count && p + 46 <= bytes.length; n++) {
    if (v.getUint32(p, true) !== CENTRAL) break;
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const time = v.getUint16(p + 12, true);
    const date = v.getUint16(p + 14, true);
    let compressedSize = v.getUint32(p + 20, true);
    let size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    let offset = v.getUint32(p + 42, true);
    const crc = v.getUint32(p + 16, true);
    const zip64 = size === 0xffffffff || compressedSize === 0xffffffff || offset === 0xffffffff;
    const nameBytes = bytes.subarray(p + 46, p + 46 + nameLen);
    // Bit 11: UTF-8 names. Older archivers used the DOS code page; ASCII is the common case.
    const path = (flags & 0x800 ? new TextDecoder().decode(nameBytes) : latin1(nameBytes)).replace(/\\/g, '/');
    // ZIP64 extra field: 64-bit values for the fields saturated at 0xFFFFFFFF, in this order.
    let e = p + 46 + nameLen;
    const extraEnd = e + extraLen;
    while (e + 4 <= extraEnd) {
      const id = v.getUint16(e, true);
      const len = v.getUint16(e + 2, true);
      if (id === 0x0001) {
        let q = e + 4;
        const big = () => {
          const value = Number(v.getBigUint64(q, true));
          q += 8;
          return value;
        };
        if (size === 0xffffffff) size = big();
        if (compressedSize === 0xffffffff) compressedSize = big();
        if (offset === 0xffffffff) offset = big();
      }
      e += 4 + len;
    }
    entries.push({ path, isDirectory: path.endsWith('/'), size, compressedSize, modified: dosDate(date, time), encrypted: !!(flags & 1), method, offset, flags, crc32: crc, centralOffset: p, zip64 });
    p = extraEnd + commentLen;
  }
  return { entries, comment, centralDirectoryOffset: cdOffset, endOffset: eocd };
}

/**
 * Real files compress at most about 75:1 (the most in our corpus is 74:1); deflate allows about
 * 1,000:1. Entries larger than ZIP_BOMB_MIN_SIZE that claim more than ZIP_BOMB_RATIO are refused:
 * they would take far more memory than the file suggests.
 */
export const ZIP_BOMB_RATIO = 200;
const ZIP_BOMB_MIN_SIZE = 16 * 1024 * 1024;

/** An archive that would unpack to far more than its size suggests (a "zip bomb"). */
export class ZipBombError extends Error {
  override name = 'ZipBombError';
}

/** Decompress one entry. `maxBytes` refuses entries that claim to be larger. */
export function readZipEntry(bytes: Uint8Array, entry: ZipEntry, maxBytes = 512 * 1024 * 1024): Uint8Array {
  if (entry.isDirectory) return new Uint8Array(0);
  if (entry.encrypted) throw new Error('This file inside the archive is encrypted.');
  if (entry.size > maxBytes) throw new Error(`This file is too large to preview (${entry.size} bytes).`);
  if (entry.method !== 0 && entry.size > ZIP_BOMB_MIN_SIZE && entry.size > Math.max(1, entry.compressedSize) * ZIP_BOMB_RATIO) {
    throw new ZipBombError(`${entry.path} would unpack to ${entry.size} bytes from ${entry.compressedSize}, far more than real files do, so it is not opened.`);
  }
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.offset + 30 > bytes.length || v.getUint32(entry.offset, true) !== LOCAL) throw new Error('Damaged ZIP entry.');
  const start = entry.offset + 30 + v.getUint16(entry.offset + 26, true) + v.getUint16(entry.offset + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data.slice(0, entry.size);
  if (entry.method === 8) return inflateSync(data, { out: new Uint8Array(entry.size) });
  throw new Error(`Compression method ${entry.method} is not supported.`);
}

/** The first `n` bytes (or a few more) of an entry, decompressing only as much as that needs. */
export function readZipEntryHead(bytes: Uint8Array, entry: ZipEntry, n: number): Uint8Array {
  if (entry.isDirectory || entry.encrypted) return new Uint8Array(0);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.offset + 30 > bytes.length || v.getUint32(entry.offset, true) !== LOCAL) throw new Error('Damaged ZIP entry.');
  const start = entry.offset + 30 + v.getUint16(entry.offset + 26, true) + v.getUint16(entry.offset + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data.slice(0, Math.min(n, entry.size));
  if (entry.method !== 8) throw new Error(`Compression method ${entry.method} is not supported.`);
  const chunks: Uint8Array[] = [];
  let got = 0;
  const inflate = new Inflate((chunk) => {
    chunks.push(chunk);
    got += chunk.length;
  });
  for (let at = 0; at < data.length && got < n; at += 4096) inflate.push(data.subarray(at, Math.min(at + 4096, data.length)), at + 4096 >= data.length);
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}
