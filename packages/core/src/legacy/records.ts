/**
 * Record framing shared by the binary Office formats:
 * - MS-PPT and MS-ODRAW (OfficeArt): an 8-byte header of recVer (4 bits), recInstance (12 bits),
 *   recType (16 bits) and recLen (32 bits); recVer 0xF marks a container of further records.
 *   Word's OfficeArt drawings (MS-DOC) use the same records.
 * - MS-XLS (BIFF8): a 4-byte header of type and size, with CONTINUE records carrying the rest of a
 *   record longer than 8224 bytes.
 * Record lengths are checked against their window before anything is read or allocated.
 */
import { ByteReader, LegacyReadError, StepLimit } from './reader';
import { decodeLatin1, decodeUtf16le } from './strings';

/** Default upper bound on records walked in one stream; real files stay far below it. */
export const MAX_RECORDS = 1 << 21;
/** Default nesting limit for containers. */
export const MAX_DEPTH = 64;

export interface RecordHeader {
  recVer: number;
  recInstance: number;
  recType: number;
  recLen: number;
  /** Absolute offset of the header. */
  offset: number;
  /** Absolute offset of the record's data (after the header). */
  dataStart: number;
  /** Absolute end of the record's data (exclusive). */
  dataEnd: number;
}

export const isContainer = (h: RecordHeader) => h.recVer === 0xf;

/** Read an 8-byte MS-PPT/OfficeArt record header at the reader's position and step past it. */
export function readRecordHeader(r: ByteReader): RecordHeader {
  const offset = r.pos;
  const verInst = r.u16();
  const recType = r.u16();
  const recLen = r.u32();
  const dataStart = r.pos;
  if (recLen > r.end - dataStart) throw new LegacyReadError(`Record 0x${recType.toString(16)} at ${offset} claims ${recLen} bytes; only ${r.end - dataStart} remain`);
  return { recVer: verInst & 0xf, recInstance: verInst >> 4, recType, recLen, offset, dataStart, dataEnd: dataStart + recLen };
}

/** A reader over a record's data. */
export const recordData = (r: ByteReader, h: RecordHeader) => r.sub(h.dataStart, h.recLen);

/**
 * The records laid end to end in `r`'s window (from its current position), without descending
 * into containers. Stops at the end of the window; a record that overruns it throws.
 */
export function* records(r: ByteReader, limit = new StepLimit(MAX_RECORDS)): Generator<RecordHeader> {
  while (r.remaining >= 8) {
    limit.step();
    const h = readRecordHeader(r);
    r.seek(h.dataEnd);
    yield h;
  }
}

/** The child records of a container. */
export const children = (r: ByteReader, container: RecordHeader, limit?: StepLimit) => records(recordData(r, container), limit);

/** The first child of a container with this record type (and instance, if given). */
export function findChild(r: ByteReader, container: RecordHeader, recType: number, recInstance?: number): RecordHeader | undefined {
  for (const h of children(r, container)) if (h.recType === recType && (recInstance === undefined || h.recInstance === recInstance)) return h;
  return undefined;
}

/**
 * Every record under `r`'s window, depth first, with its depth. Containers are yielded before
 * their children. Nesting beyond `maxDepth` throws.
 */
export function* walkRecords(r: ByteReader, opts: { maxDepth?: number; limit?: StepLimit } = {}): Generator<{ header: RecordHeader; depth: number }> {
  const maxDepth = opts.maxDepth ?? MAX_DEPTH;
  const limit = opts.limit ?? new StepLimit(MAX_RECORDS);
  // An explicit stack so deep nesting can't exhaust the call stack.
  const stack: Array<{ reader: ByteReader; depth: number }> = [{ reader: r, depth: 0 }];
  while (stack.length) {
    const top = stack[stack.length - 1]!;
    if (top.reader.remaining < 8) {
      stack.pop();
      continue;
    }
    limit.step();
    const header = readRecordHeader(top.reader);
    top.reader.seek(header.dataEnd);
    yield { header, depth: top.depth };
    if (isContainer(header)) {
      if (top.depth + 1 > maxDepth) throw new LegacyReadError(`Records nest deeper than ${maxDepth}`);
      stack.push({ reader: r.sub(header.dataStart, header.recLen), depth: top.depth + 1 });
    }
  }
}

// ---- BIFF (MS-XLS) ----

export const BIFF_CONTINUE = 0x003c;

export interface BiffRecord {
  type: number;
  /** Absolute offset of the record header. */
  offset: number;
  /** The record's own data (not including any CONTINUE records). */
  data: Uint8Array;
  /**
   * The data of the CONTINUE records that follow it, when read with `continues: true`. Strings that
   * span a boundary restart their flags byte in each one (see `ContinuedReader`).
   */
  continues: Uint8Array[];
}

/**
 * BIFF records from `r`'s position to the end of its window. With `continues`, CONTINUE records
 * are attached to the record before them instead of being yielded. A record whose size runs past
 * the window throws.
 */
export function* biffRecords(r: ByteReader, opts: { continues?: boolean; limit?: StepLimit } = {}): Generator<BiffRecord> {
  const limit = opts.limit ?? new StepLimit(MAX_RECORDS);
  let pending: BiffRecord | undefined;
  while (r.remaining >= 4) {
    limit.step();
    const offset = r.pos;
    const type = r.u16();
    const size = r.u16();
    if (size > r.remaining) {
      // The record before a damaged one is still whole: hand it out first.
      if (pending) yield pending;
      pending = undefined;
      throw new LegacyReadError(`BIFF record 0x${type.toString(16)} at ${offset} claims ${size} bytes; only ${r.remaining} remain`);
    }
    const data = r.read(size);
    if (opts.continues && type === BIFF_CONTINUE && pending) {
      pending.continues.push(data);
      continue;
    }
    if (pending) yield pending;
    pending = { type, offset, data, continues: [] };
  }
  if (pending) yield pending;
}

/**
 * Reads across a BIFF record and its CONTINUE records as one stream. Fixed-size fields may not be
 * split across a boundary in valid files but are allowed to be here; strings use `string()`,
 * which handles the flags byte that each CONTINUE repeats (MS-XLS 2.5.293 XLUnicodeRichExtendedString).
 */
export class ContinuedReader {
  private part = 0;
  private reader: ByteReader;
  constructor(private readonly record: Pick<BiffRecord, 'data' | 'continues'>) {
    this.reader = new ByteReader(record.data);
  }
  private get parts(): Uint8Array[] {
    return [this.record.data, ...this.record.continues];
  }
  /** Move to the next CONTINUE when the current part is used up. */
  private ensure(): void {
    while (this.reader.remaining === 0 && this.part < this.record.continues.length) this.reader = new ByteReader(this.parts[++this.part]!);
  }
  get atEnd(): boolean {
    this.ensure();
    return this.reader.remaining === 0;
  }
  /** Read `n` bytes, joining parts if they straddle a boundary. */
  read(n: number): Uint8Array {
    this.ensure();
    if (this.reader.remaining >= n) return this.reader.read(n);
    const out = new Uint8Array(n);
    let at = 0;
    while (at < n) {
      this.ensure();
      const take = Math.min(n - at, this.reader.remaining);
      if (take === 0) throw new LegacyReadError(`BIFF record ends ${n - at} bytes short`);
      out.set(this.reader.read(take), at);
      at += take;
    }
    return out;
  }
  u8(): number {
    return this.read(1)[0]!;
  }
  u16(): number {
    const b = this.read(2);
    return b[0]! | (b[1]! << 8);
  }
  u32(): number {
    const b = this.read(4);
    return (b[0]! | (b[1]! << 8) | (b[2]! << 16) | (b[3]! << 24)) >>> 0;
  }
  skip(n: number): void {
    this.read(n);
  }
  /**
   * `cch` characters, starting compressed (8-bit, Latin-1 as BIFF8 stores it) or not per `highByte`.
   * At each CONTINUE boundary inside the characters a new flags byte says how the rest is stored.
   */
  string(cch: number, highByte: boolean): string {
    let out = '';
    let wide = highByte;
    let left = cch;
    while (left > 0) {
      this.ensure();
      if (this.reader.remaining === 0) throw new LegacyReadError(`BIFF string ends ${left} characters short`);
      const fit = Math.min(left, wide ? this.reader.remaining >> 1 : this.reader.remaining);
      if (fit === 0) throw new LegacyReadError('BIFF string splits a character across records');
      const chunk = this.reader.read(fit * (wide ? 2 : 1));
      out += wide ? decodeUtf16le(chunk) : decodeLatin1(chunk);
      left -= fit;
      if (left > 0) {
        // A boundary inside the characters: the next part starts with a fresh flags byte.
        if (this.reader.remaining > 0) throw new LegacyReadError('BIFF string splits a character across records');
        this.ensure();
        if (this.reader.remaining === 0 && this.part >= this.record.continues.length) throw new LegacyReadError(`BIFF string ends ${left} characters short`);
        wide = (this.u8() & 1) === 1;
      }
    }
    return out;
  }
}
