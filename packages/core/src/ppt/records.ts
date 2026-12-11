/**
 * PowerPoint 97–2003 and OfficeArt records (MS-PPT 2.3.1, MS-ODRAW 2.1.1): an 8-byte header
 * (version, instance, type, length) and a body. Containers (version 0xF) hold more records.
 * Every read is bounds-checked. Structural atoms (edits, persist directories, the picture store)
 * are read with the shared `ByteReader` (packages/core/src/legacy), which throws on a short record
 * so that part ends with a reported problem. Records are walked leniently: one whose length runs
 * past its parent is cut to what is there, and text and shape property atoms read past their end
 * as zeros, because PowerPoint itself writes such atoms short (POI reads them the same way).
 */
import { ByteReader } from '../legacy/reader';
import { decodeLatin1, decodeUtf16le } from '../legacy/strings';

export interface Rec {
  type: number;
  instance: number;
  version: number;
  /** Absolute offset of the body in `data`. */
  start: number;
  /** End of the body (clamped to the parent). */
  end: number;
  data: Uint8Array;
}

/** Records nested deeper than this are ignored (hostile files). */
const MAX_DEPTH = 32;

export const isContainer = (r: Rec) => r.version === 0xf;

/** The record whose header starts at `offset`, or undefined if the header doesn't fit. */
export function recordAt(data: Uint8Array, offset: number, limit = data.length): Rec | undefined {
  if (offset < 0 || offset + 8 > limit) return undefined;
  const verInst = data[offset]! | (data[offset + 1]! << 8);
  const type = data[offset + 2]! | (data[offset + 3]! << 8);
  const len = (data[offset + 4]! | (data[offset + 5]! << 8) | (data[offset + 6]! << 16) | (data[offset + 7]! << 24)) >>> 0;
  const start = offset + 8;
  return { type, instance: verInst >> 4, version: verInst & 0xf, start, end: Math.min(limit, start + len), data };
}

/** The records directly inside `parent` (or in `data` between `start` and `end`). */
export function childrenOf(parent: Rec): Rec[] {
  const out: Rec[] = [];
  let off = parent.start;
  while (off + 8 <= parent.end) {
    const r = recordAt(parent.data, off, parent.end)!;
    out.push(r);
    // Always moves on by at least the 8-byte header.
    off = r.end;
  }
  return out;
}

export const child = (parent: Rec | undefined, type: number, instance?: number): Rec | undefined =>
  parent && isContainer(parent) ? childrenOf(parent).find((r) => r.type === type && (instance === undefined || r.instance === instance)) : undefined;

export const childrenOfType = (parent: Rec | undefined, type: number): Rec[] => (parent && isContainer(parent) ? childrenOf(parent).filter((r) => r.type === type) : []);

/** Every record of a type anywhere below `parent` (depth-first, bounded depth). */
export function descendants(parent: Rec | undefined, type: number, depth = 0): Rec[] {
  if (!parent || !isContainer(parent) || depth > MAX_DEPTH) return [];
  const out: Rec[] = [];
  for (const r of childrenOf(parent)) {
    if (r.type === type) out.push(r);
    if (isContainer(r)) out.push(...descendants(r, type, depth + 1));
  }
  return out;
}

/** A bounds-checked little-endian reader over one record's body. Reads past the end give 0. */
export class Cursor {
  pos: number;
  constructor(
    readonly data: Uint8Array,
    start: number,
    readonly end: number,
  ) {
    this.pos = start;
  }
  static of(r: Rec): Cursor {
    return new Cursor(r.data, r.start, r.end);
  }
  get left(): number {
    return Math.max(0, this.end - this.pos);
  }
  /** Whether `n` more bytes are there. */
  has(n: number): boolean {
    return this.pos + n <= this.end;
  }
  u8(): number {
    const v = this.pos < this.end ? this.data[this.pos]! : 0;
    this.pos++;
    return v;
  }
  u16(): number {
    const v = this.pos + 2 <= this.end ? this.data[this.pos]! | (this.data[this.pos + 1]! << 8) : 0;
    this.pos += 2;
    return v;
  }
  i16(): number {
    const v = this.u16();
    return v >= 0x8000 ? v - 0x10000 : v;
  }
  u32(): number {
    const d = this.data;
    const p = this.pos;
    const v = p + 4 <= this.end ? (d[p]! | (d[p + 1]! << 8) | (d[p + 2]! << 16) | (d[p + 3]! << 24)) >>> 0 : 0;
    this.pos += 4;
    return v;
  }
  i32(): number {
    return this.u32() | 0;
  }
  skip(n: number): void {
    this.pos += n;
  }
  bytes(n: number): Uint8Array {
    const from = Math.min(this.pos, this.end);
    const to = Math.min(this.end, this.pos + Math.max(0, n));
    this.pos += n;
    return this.data.subarray(from, to);
  }
}

/** A strict reader over a record's body: reads past its end throw `LegacyReadError`. */
export const strict = (r: Rec) => new ByteReader(r.data, r.start, r.end);

/** UTF-16LE text (TextCharsAtom, names). */
export const utf16 = decodeUtf16le;

/** TextBytesAtom: each byte is the low byte of a UTF-16 code unit whose high byte is 0. */
export const latin1 = decodeLatin1;
