/**
 * Single Property Modifiers (MS-DOC 2.6): the opcode's spra bits give the operand size, except
 * for the variable-length ones, whose size comes first.
 */

export interface Sprm {
  op: number;
  /** Absolute offset of the operand in `bytes`. */
  at: number;
  len: number;
  /** sprmPChgTabs in its long form: each deleted tab also has a close range. */
  long?: boolean;
}

const u16 = (b: Uint8Array, p: number) => b[p]! | (b[p + 1]! << 8);

/** The sprms in `bytes[start, end)`. Stops quietly at a sprm that runs past the end. */
export function* sprms(bytes: Uint8Array, start = 0, end = bytes.length): Generator<Sprm> {
  let p = start;
  end = Math.min(end, bytes.length);
  while (p + 2 <= end) {
    const op = u16(bytes, p);
    p += 2;
    let len: number;
    let long = false;
    switch (op >> 13) {
      case 0:
      case 1:
        len = 1;
        break;
      case 2:
      case 4:
      case 5:
        len = 2;
        break;
      case 3:
        len = 4;
        break;
      case 7:
        len = 3;
        break;
      default:
        if (op === 0xd608 || op === 0xd606) {
          // sprmTDefTable(10): a 16-bit size that counts one byte more than follows.
          if (p + 2 > end) return;
          len = u16(bytes, p) - 1;
          p += 2;
        } else if (op === 0xc615 && bytes[p] === 255) {
          // sprmPChgTabs with a long operand: deletions with close ranges, then additions.
          const q = p + 1;
          if (q >= end) return;
          const del = bytes[q]!;
          const addAt = q + 1 + del * 4;
          if (addAt >= end) return;
          // The operand then starts after the 255, like a short one (close ranges skipped by the reader).
          len = 1 + del * 4 + 1 + bytes[addAt]! * 3;
          p += 1;
          long = true;
        } else {
          if (p >= end) return;
          len = bytes[p]!;
          p += 1;
        }
    }
    if (len < 0 || p + len > end) return;
    yield long ? { op, at: p, len, long } : { op, at: p, len };
    p += len;
  }
}

/** Operand readers. */
export const op8 = (b: Uint8Array, s: Sprm) => b[s.at]!;
export const op16 = (b: Uint8Array, s: Sprm) => (s.len >= 2 ? u16(b, s.at) : b[s.at]!);
export const opI16 = (b: Uint8Array, s: Sprm) => {
  const v = op16(b, s);
  return v >= 0x8000 ? v - 0x10000 : v;
};
export const op32 = (b: Uint8Array, s: Sprm) => (s.len >= 4 ? (u16(b, s.at) | (u16(b, s.at + 2) << 16)) >>> 0 : op16(b, s));
