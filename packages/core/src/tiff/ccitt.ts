/**
 * CCITT fax decoding for TIFF (compression 2 = Modified Huffman, 3 = T.4 / Group 3, 4 = T.6 /
 * Group 4). Output is one byte per pixel: 1 = black, 0 = white. Code tables are from ITU-T T.4.
 */

// Terminating (0–63) and make-up (64–1728) codes, then the extended make-up codes shared by both.
const WHITE_TERM = [
  '00110101', '000111', '0111', '1000', '1011', '1100', '1110', '1111', '10011', '10100', '00111', '01000', '001000', '000011', '110100', '110101',
  '101010', '101011', '0100111', '0001100', '0001000', '0010111', '0000011', '0000100', '0101000', '0101011', '0010011', '0100100', '0011000', '00000010', '00000011', '00011010',
  '00011011', '00010010', '00010011', '00010100', '00010101', '00010110', '00010111', '00101000', '00101001', '00101010', '00101011', '00101100', '00101101', '00000100', '00000101', '00001010',
  '00001011', '01010010', '01010011', '01010100', '01010101', '00100100', '00100101', '01011000', '01011001', '01011010', '01011011', '01001010', '01001011', '00110010', '00110011', '00110100',
];
const WHITE_MAKEUP = [
  '11011', '10010', '010111', '0110111', '00110110', '00110111', '01100100', '01100101', '01101000', '01100111', '011001100', '011001101', '011010010', '011010011',
  '011010100', '011010101', '011010110', '011010111', '011011000', '011011001', '011011010', '011011011', '010011000', '010011001', '010011010', '011000', '010011011',
];
const BLACK_TERM = [
  '0000110111', '010', '11', '10', '011', '0011', '0010', '00011', '000101', '000100', '0000100', '0000101', '0000111', '00000100', '00000111', '000011000',
  '0000010111', '0000011000', '0000001000', '00001100111', '00001101000', '00001101100', '00000110111', '00000101000', '00000010111', '00000011000', '000011001010', '000011001011', '000011001100', '000011001101', '000001101000', '000001101001',
  '000001101010', '000001101011', '000011010010', '000011010011', '000011010100', '000011010101', '000011010110', '000011010111', '000001101100', '000001101101', '000011011010', '000011011011', '000001010100', '000001010101', '000001010110', '000001010111',
  '000001100100', '000001100101', '000001010010', '000001010011', '000000100100', '000000110111', '000000111000', '000000100111', '000000101000', '000001011000', '000001011001', '000000101011', '000000101100', '000001011010', '000001100110', '000001100111',
];
const BLACK_MAKEUP = [
  '0000001111', '000011001000', '000011001001', '000001011011', '000000110011', '000000110100', '000000110101', '0000001101100', '0000001101101', '0000001001010', '0000001001011', '0000001001100', '0000001001101', '0000001110010',
  '0000001110011', '0000001110100', '0000001110101', '0000001110110', '0000001110111', '0000001010010', '0000001010011', '0000001010100', '0000001010101', '0000001011010', '0000001011011', '0000001100100', '0000001100101',
];
const EXT_MAKEUP = ['00000001000', '00000001100', '00000001101', '000000010010', '000000010011', '000000010100', '000000010101', '000000010110', '000000010111', '000000011100', '000000011101', '000000011110', '000000011111'];

/** Code → run length, keyed by "length:value" for O(1) lookup while reading bit by bit. */
function table(term: string[], makeup: string[]): Map<number, number> {
  const m = new Map<number, number>();
  const add = (code: string, run: number) => m.set((code.length << 16) | Number.parseInt(code, 2), run);
  term.forEach((c, i) => add(c, i));
  makeup.forEach((c, i) => add(c, (i + 1) * 64));
  EXT_MAKEUP.forEach((c, i) => add(c, 1792 + i * 64));
  return m;
}
export const WHITE = table(WHITE_TERM, WHITE_MAKEUP);
export const BLACK = table(BLACK_TERM, BLACK_MAKEUP);

class Bits {
  pos = 0;
  constructor(
    private readonly data: Uint8Array,
    private readonly reverse: boolean,
  ) {}
  get done() {
    return this.pos >= this.data.length * 8;
  }
  bit(): number {
    const byte = this.data[this.pos >> 3] ?? 0;
    const i = this.pos++ & 7;
    return this.reverse ? (byte >> i) & 1 : (byte >> (7 - i)) & 1;
  }
  peek(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const p = this.pos + i;
      const byte = this.data[p >> 3] ?? 0;
      v = (v << 1) | (this.reverse ? (byte >> (p & 7)) & 1 : (byte >> (7 - (p & 7))) & 1);
    }
    return v;
  }
  align() {
    this.pos = (this.pos + 7) & ~7;
  }
}

/** One run length (make-up codes plus a terminating code). */
function readRun(bits: Bits, codes: Map<number, number>): number {
  let total = 0;
  for (;;) {
    let code = 0;
    let len = 0;
    let run: number | undefined;
    while (len < 14) {
      code = (code << 1) | bits.bit();
      len++;
      run = codes.get((len << 16) | code);
      if (run !== undefined) break;
    }
    if (run === undefined) throw new Error('Bad CCITT run code');
    total += run;
    if (run < 64) return total;
  }
}

/** Skip an EOL (000000000001), allowing extra fill zeros before it. Returns true if one was found. */
function skipEol(bits: Bits): boolean {
  const start = bits.pos;
  let zeros = 0;
  while (!bits.done && bits.peek(1) === 0 && zeros < 64) {
    bits.bit();
    zeros++;
  }
  if (zeros >= 11 && !bits.done && bits.peek(1) === 1) {
    bits.bit();
    return true;
  }
  bits.pos = start;
  return false;
}

/** Changing elements of a coded line: positions where colour flips, starting with white→black. */
function decode1D(bits: Bits, width: number, out: number[]) {
  let a = 0;
  let white = true;
  while (a < width) {
    const run = readRun(bits, white ? WHITE : BLACK);
    a = Math.min(width, a + run);
    out.push(a);
    white = !white;
  }
}

function decode2D(bits: Bits, width: number, ref: number[], out: number[]) {
  let a0 = -1;
  let white = true;
  // Reference changes with sentinels past the end.
  const r = [...ref, width, width];
  let i = 0;
  const findB1 = () => {
    // b1: first change on the reference line right of a0 whose colour is opposite to a0's,
    // i.e. a white→black change when coding white (even index), black→white otherwise.
    while (i > 0 && r[i - 1]! > a0) i--;
    while (r[i]! <= a0 || (i & 1) !== (white ? 0 : 1)) i++;
    return i;
  };
  // Valid lines always move a0 right; damaged ones might not, so cap the work per line.
  // Each `bits.bit()` in the else-if chain below reads the next bit of the mode code, so the
  // conditions only look alike.
  /* oxlint-disable no-dupe-else-if */
  for (let guard = 0; a0 < width; guard++) {
    if (guard > width * 2 + 16) throw new Error('CCITT line does not advance');
    const k = findB1();
    const b1 = r[k]!;
    const b2 = r[k + 1]!;
    if (bits.bit()) {
      // V0
      a0 = b1;
      out.push(a0);
      white = !white;
    } else if (bits.bit()) {
      if (bits.bit()) {
        // VR1 (011)
        a0 = b1 + 1;
      } else {
        // VL1 (010)
        a0 = b1 - 1;
      }
      out.push(Math.min(a0, width));
      white = !white;
    } else if (bits.bit()) {
      // Horizontal (001): two runs
      const start = Math.max(a0, 0);
      const r1 = readRun(bits, white ? WHITE : BLACK);
      const r2 = readRun(bits, white ? BLACK : WHITE);
      const a1 = Math.min(width, start + r1);
      const a2 = Math.min(width, a1 + r2);
      out.push(a1, a2);
      a0 = a2;
    } else if (bits.bit()) {
      // Pass (0001)
      a0 = b2;
    } else if (bits.bit()) {
      // 00001x: VR2 / VL2
      a0 = bits.bit() ? b1 + 2 : b1 - 2;
      out.push(Math.min(a0, width));
      white = !white;
    } else if (bits.bit()) {
      // 000001x: VR3 / VL3
      a0 = bits.bit() ? b1 + 3 : b1 - 3;
      out.push(Math.min(a0, width));
      white = !white;
    } else {
      throw new Error('Unsupported CCITT mode (EOL or uncompressed data inside a line)');
    }
    if (a0 < 0) a0 = 0;
  }
  /* oxlint-enable no-dupe-else-if */
}

export interface CcittOptions {
  /** 2 = Modified Huffman, 3 = T.4, 4 = T.6 */
  compression: 2 | 3 | 4;
  /** T4Options bit 0: 2-D coding allowed. */
  t4Options?: number;
  /** FillOrder 2: bits are stored least-significant first. */
  reverseBits?: boolean;
}

/** Decode a strip or tile to 1 byte per pixel (1 = black). Rows that fail to decode stay white. */
export function decodeCcitt(data: Uint8Array, width: number, rows: number, opts: CcittOptions): Uint8Array {
  const out = new Uint8Array(width * rows);
  const bits = new Bits(data, !!opts.reverseBits);
  let ref: number[] = [width];
  const twoD = opts.compression === 4 || (opts.compression === 3 && !!((opts.t4Options ?? 0) & 1));
  for (let y = 0; y < rows && !bits.done; y++) {
    const changes: number[] = [];
    try {
      if (opts.compression === 2) {
        decode1D(bits, width, changes);
        bits.align();
      } else if (opts.compression === 3) {
        skipEol(bits);
        const oneD = twoD ? bits.bit() === 1 : true;
        if (oneD) decode1D(bits, width, changes);
        else decode2D(bits, width, ref, changes);
      } else {
        // T.6 may end with EOFB (two EOLs).
        if (bits.peek(12) === 1) break;
        decode2D(bits, width, ref, changes);
      }
    } catch {
      break;
    }
    // Fill black runs: changes alternate white→black, black→white.
    let x = 0;
    let black = false;
    for (const c of changes) {
      if (black) out.fill(1, y * width + x, y * width + Math.min(c, width));
      x = c;
      black = !black;
    }
    ref = changes.length ? changes : [width];
  }
  return out;
}
