/**
 * Bounds-checked little-endian reading for the 97–2003 binary Office formats (MS-DOC, MS-PPT,
 * MS-XLS, MS-ODRAW). Every read is checked against the reader's window, and a read past it throws
 * `LegacyReadError` instead of returning garbage or a RangeError from a DataView. Parsers catch it
 * per part (see `Problems`), so a bad offset ends that part of the parse with a reported problem.
 */

/** A read outside its stream or window, a length beyond the file, or a step limit hit. */
export class LegacyReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LegacyReadError';
  }
}

export class ByteReader {
  readonly bytes: Uint8Array;
  /** Start of the window, as an offset into `bytes`. */
  readonly start: number;
  /** End of the window (exclusive), as an offset into `bytes`. */
  readonly end: number;
  /** Current position, as an offset into `bytes` (not relative to `start`). */
  pos: number;
  private readonly view: DataView;

  constructor(bytes: Uint8Array, start = 0, end = bytes.length) {
    if (!(start >= 0 && start <= end && end <= bytes.length)) throw new LegacyReadError(`Window ${start}..${end} is outside the ${bytes.length}-byte stream`);
    this.bytes = bytes;
    this.start = start;
    this.end = end;
    this.pos = start;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /** Bytes left from the current position to the end of the window. */
  get remaining(): number {
    return this.end - this.pos;
  }

  /** Whether `n` bytes can be read at `offset` (default: the current position). */
  has(n: number, offset = this.pos): boolean {
    return Number.isInteger(n) && n >= 0 && offset >= this.start && offset + n <= this.end;
  }

  private check(offset: number, n: number): number {
    if (!this.has(n, offset)) throw new LegacyReadError(`Read of ${n} bytes at ${offset} is outside ${this.start}..${this.end}`);
    return offset;
  }

  /** Move to an absolute offset in `bytes`; the end of the window is allowed. */
  seek(offset: number): this {
    this.pos = this.check(offset, 0);
    return this;
  }

  skip(n: number): this {
    this.pos = this.check(this.pos, n) + n;
    return this;
  }

  u8At(offset: number): number {
    return this.bytes[this.check(offset, 1)]!;
  }
  u16At(offset: number): number {
    return this.view.getUint16(this.check(offset, 2), true);
  }
  i16At(offset: number): number {
    return this.view.getInt16(this.check(offset, 2), true);
  }
  u32At(offset: number): number {
    return this.view.getUint32(this.check(offset, 4), true);
  }
  i32At(offset: number): number {
    return this.view.getInt32(this.check(offset, 4), true);
  }
  f64At(offset: number): number {
    return this.view.getFloat64(this.check(offset, 8), true);
  }
  /** A view (not a copy) of `n` bytes at `offset`. */
  bytesAt(offset: number, n: number): Uint8Array {
    this.check(offset, n);
    return this.bytes.subarray(offset, offset + n);
  }

  u8(): number {
    const v = this.u8At(this.pos);
    this.pos += 1;
    return v;
  }
  u16(): number {
    const v = this.u16At(this.pos);
    this.pos += 2;
    return v;
  }
  i16(): number {
    const v = this.i16At(this.pos);
    this.pos += 2;
    return v;
  }
  u32(): number {
    const v = this.u32At(this.pos);
    this.pos += 4;
    return v;
  }
  i32(): number {
    const v = this.i32At(this.pos);
    this.pos += 4;
    return v;
  }
  f64(): number {
    const v = this.f64At(this.pos);
    this.pos += 8;
    return v;
  }
  read(n: number): Uint8Array {
    const v = this.bytesAt(this.pos, n);
    this.pos += n;
    return v;
  }

  /** A reader over `length` bytes at `offset` (absolute); throws if that leaves this window. */
  sub(offset: number, length: number): ByteReader {
    this.check(offset, length);
    return new ByteReader(this.bytes, offset, offset + length);
  }
}

/** Counts loop iterations and throws `LegacyReadError` past a limit, so no record walk can spin forever. */
export class StepLimit {
  private count = 0;
  constructor(
    readonly max: number,
    readonly what = 'records',
  ) {}
  step(): void {
    if (++this.count > this.max) throw new LegacyReadError(`More than ${this.max} ${this.what}`);
  }
  get steps(): number {
    return this.count;
  }
}

/** Throws unless `n` bytes may be allocated for something read from a stream of `available` bytes. */
export function checkLength(n: number, available: number, what = 'length'): number {
  if (!Number.isInteger(n) || n < 0 || n > available) throw new LegacyReadError(`${what} ${n} is beyond the ${available} bytes available`);
  return n;
}

export interface LegacyProblem {
  /** The part of the file that could not be read, e.g. "piece table" or "slide 3". */
  part: string;
  message: string;
}

/**
 * Problems met while parsing. `guard` runs one part of the parse and, if it throws, records the
 * problem and returns the fallback, so the rest of the file still shows.
 */
export class Problems {
  readonly list: LegacyProblem[] = [];
  add(part: string, message: string): void {
    if (this.list.length < 100) this.list.push({ part, message });
  }
  guard<T>(part: string, run: () => T, fallback: T): T {
    try {
      return run();
    } catch (err) {
      this.add(part, err instanceof Error ? err.message : String(err));
      return fallback;
    }
  }
}
