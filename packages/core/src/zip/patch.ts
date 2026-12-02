/**
 * Rewrite a ZIP archive with some entries replaced, added or removed, copying every other entry
 * exactly as it was: its local header, compressed data and data descriptor are copied byte for
 * byte, without decompressing or recompressing. Used by the editing writers so that saving an
 * Office file changes only the parts that were edited.
 */
import { deflateSync } from 'fflate';
import { crc32 } from '../util/crc32';
import { readZip, type ZipArchive } from './archive';

/** New content for an entry, or `null` to remove it. */
export type ZipChange = Uint8Array | null;

export interface PatchZipOptions {
  /** Store new entries without compression (default false: deflate). */
  store?: boolean;
  /** An archive already read from the same bytes, to avoid reading it twice. */
  archive?: ZipArchive;
  /** Modification time for added entries (default: now). Replaced entries keep theirs. */
  modified?: Date;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const EOCD = 0x06054b50;
const MAX32 = 0xffffffff;

function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Whether a path needs the UTF-8 flag (anything outside printable ASCII). */
const needsUtf8 = (path: string) => /[^\x20-\x7e]/.test(path);

/**
 * Apply `changes` (path → new bytes, or `null` to delete) to `bytes`. With no effective changes the
 * original `bytes` object is returned. Entries keep their order; added entries go at the end.
 * Archives that need ZIP64 (over 4 GiB or 65,535 entries) are refused.
 */
export function patchZip(bytes: Uint8Array, changes: ReadonlyMap<string, ZipChange>, options: PatchZipOptions = {}): Uint8Array {
  const archive = options.archive ?? readZip(bytes);
  const byPath = new Map(archive.entries.map((e) => [e.path, e]));
  const effective = [...changes].filter(([path, data]) => data !== null || byPath.has(path));
  if (!effective.length) return bytes;
  if (archive.entries.some((e) => e.zip64)) throw new Error('ZIP64 archives cannot be edited.');

  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Each entry's local record runs from its offset to the next record (or the central directory),
  // which covers the header, the data and any data descriptor.
  const starts = [...new Set(archive.entries.map((e) => e.offset))].sort((a, b) => a - b);
  const recordEnd = new Map<number, number>();
  starts.forEach((s, i) => recordEnd.set(s, starts[i + 1] ?? archive.centralDirectoryOffset));

  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let at = 0;
  const now = dosTime(options.modified ?? new Date());

  const writeNew = (path: string, data: Uint8Array, base?: { centralOffset: number }) => {
    const store = options.store || data.length === 0;
    const body = store ? data : deflateSync(data, { level: 6 });
    const name = new TextEncoder().encode(path);
    const crc = crc32(data);
    const flags = needsUtf8(path) ? 0x800 : 0;
    // Keep the replaced entry's time, "made by" and attributes; drop its extra fields.
    let time = now.time;
    let date = now.date;
    let madeBy = 20;
    let internal = 0;
    let external = 0;
    if (base) {
      time = v.getUint16(base.centralOffset + 12, true);
      date = v.getUint16(base.centralOffset + 14, true);
      madeBy = v.getUint16(base.centralOffset + 4, true);
      internal = v.getUint16(base.centralOffset + 36, true);
      external = v.getUint32(base.centralOffset + 38, true);
    }
    const local = new Uint8Array(30 + name.length + body.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, LOCAL, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, flags, true);
    l.setUint16(8, store ? 0 : 8, true);
    l.setUint16(10, time, true);
    l.setUint16(12, date, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, body.length, true);
    l.setUint32(22, data.length, true);
    l.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(body, 30 + name.length);

    const central = new Uint8Array(46 + name.length);
    const c = new DataView(central.buffer);
    c.setUint32(0, CENTRAL, true);
    c.setUint16(4, madeBy, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, flags, true);
    c.setUint16(10, store ? 0 : 8, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, body.length, true);
    c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint16(36, internal, true);
    c.setUint32(38, external, true);
    c.setUint32(42, at, true);
    central.set(name, 46);

    locals.push(local);
    centrals.push(central);
    at += local.length;
  };

  for (const entry of archive.entries) {
    const change = changes.get(entry.path);
    if (change === null) continue;
    if (change) {
      writeNew(entry.path, change, entry);
      continue;
    }
    // Unchanged: copy the local record and the central record, with the new offset.
    const record = bytes.subarray(entry.offset, recordEnd.get(entry.offset));
    const p = entry.centralOffset;
    const centralLength = 46 + v.getUint16(p + 28, true) + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    const central = bytes.slice(p, p + centralLength);
    new DataView(central.buffer).setUint32(42, at, true);
    locals.push(record);
    centrals.push(central);
    at += record.length;
  }
  for (const [path, data] of effective) if (data && !byPath.has(path)) writeNew(path, data);

  const cdOffset = at;
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  if (centrals.length > 0xffff || cdOffset + cdSize >= MAX32) throw new Error('The edited archive would need ZIP64.');
  // The end record keeps the original comment.
  const commentLength = v.getUint16(archive.endOffset + 20, true);
  const end = new Uint8Array(22 + commentLength);
  const e = new DataView(end.buffer);
  e.setUint32(0, EOCD, true);
  e.setUint16(8, centrals.length, true);
  e.setUint16(10, centrals.length, true);
  e.setUint32(12, cdSize, true);
  e.setUint32(16, cdOffset, true);
  e.setUint16(20, commentLength, true);
  end.set(bytes.subarray(archive.endOffset + 22, archive.endOffset + 22 + commentLength), 22);

  const out = new Uint8Array(cdOffset + cdSize + end.length);
  let o = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}
