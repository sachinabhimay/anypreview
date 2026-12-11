/**
 * The document's text through the piece table (CLX, MS-DOC 2.9.38), so fast-saved files read in
 * their current order, and the character and paragraph property runs from the FKPs (2.9.62–65).
 */
import { ByteReader, LegacyReadError, StepLimit } from '../legacy/reader';
import { decodeCp1252, decodeUtf16le } from '../legacy/strings';
import { readPlc } from './fib';

export interface Piece {
  cpStart: number;
  cpEnd: number;
  /** Byte offset of the piece's first character in the WordDocument stream. */
  fc: number;
  /** 8-bit (Windows-1252) characters rather than UTF-16LE. */
  compressed: boolean;
  /** Piece-level property modifier (Prm). */
  prm: number;
}

export interface PieceTable {
  pieces: Piece[];
  /** Property modifier lists (Prc grpprls) that a Prm1 can name. */
  grpprls: Array<{ start: number; end: number }>;
  table: Uint8Array;
}

/** Read the CLX: Prc entries, then the Pcdt with the piece table. */
export function readClx(r: ByteReader): PieceTable {
  const grpprls: PieceTable['grpprls'] = [];
  const limit = new StepLimit(1 << 20, 'property lists');
  while (r.remaining > 0 && r.u8At(r.pos) === 0x01) {
    limit.step();
    r.skip(1);
    const cb = r.i16();
    if (cb < 0 || !r.has(cb)) throw new LegacyReadError('Piece table property list runs past its end');
    grpprls.push({ start: r.pos, end: r.pos + cb });
    r.skip(cb);
  }
  if (r.remaining === 0 || r.u8() !== 0x02) throw new LegacyReadError('The piece table (Pcdt) is missing');
  const lcb = r.u32();
  if (!r.has(lcb)) throw new LegacyReadError('The piece table runs past the table stream');
  const plc = readPlc(r.sub(r.pos, lcb), 8);
  const pieces: Piece[] = [];
  for (let i = 0; i + 1 < plc.cps.length; i++) {
    const d = plc.data(i);
    const fcRaw = d.u32At(d.start + 2);
    const compressed = (fcRaw & 0x40000000) !== 0;
    const fc = compressed ? (fcRaw & 0x3fffffff) / 2 : fcRaw & 0x3fffffff;
    const cpStart = plc.cps[i]!;
    const cpEnd = plc.cps[i + 1]!;
    if (cpEnd < cpStart || cpStart < 0) throw new LegacyReadError('The piece table is out of order');
    pieces.push({ cpStart, cpEnd, fc, compressed, prm: d.u16At(d.start + 6) });
  }
  return { pieces, grpprls, table: r.bytes };
}

/** Text of the CP range, in piece order; characters outside the stream are dropped. */
export function textOf(doc: Uint8Array, pt: PieceTable, cpStart: number, cpEnd: number): string {
  let out = '';
  for (const p of pt.pieces) {
    const a = Math.max(cpStart, p.cpStart);
    const b = Math.min(cpEnd, p.cpEnd);
    if (a >= b) continue;
    const width = p.compressed ? 1 : 2;
    const from = p.fc + (a - p.cpStart) * width;
    const to = Math.min(doc.length, p.fc + (b - p.cpStart) * width);
    if (from >= to) continue;
    const bytes = doc.subarray(from, to);
    out += p.compressed ? decodeCp1252(bytes) : decodeUtf16le(bytes);
  }
  return out;
}

/** A property run: the FC range it covers and its grpprl in the WordDocument stream. */
export interface Run {
  fcStart: number;
  fcEnd: number;
  start: number;
  end: number;
  /** Paragraph runs: the style the PAPX names. */
  istd?: number;
}

/**
 * The runs of the CHPX or PAPX FKPs listed by a PlcBteChpx / PlcBtePapx, sorted by FC. Each FKP
 * is a 512-byte page of the WordDocument stream.
 */
export function readFkpRuns(doc: Uint8Array, plcBte: ByteReader | undefined, kind: 'chpx' | 'papx'): Run[] {
  const runs: Run[] = [];
  if (!plcBte) return runs;
  const plc = readPlc(plcBte, 4);
  const docReader = new ByteReader(doc);
  const seen = new Set<number>();
  for (let i = 0; i + 1 < plc.cps.length; i++) {
    const pn = plc.data(i).u32At(plc.data(i).start) & 0x3fffff;
    if (seen.has(pn)) continue;
    seen.add(pn);
    const base = pn * 512;
    if (base + 512 > doc.length) continue;
    const crun = doc[base + 511]!;
    const entry = kind === 'chpx' ? 1 : 13;
    if (4 * (crun + 1) + entry * crun > 511) continue;
    for (let k = 0; k < crun; k++) {
      const fcStart = docReader.u32At(base + k * 4);
      const fcEnd = docReader.u32At(base + (k + 1) * 4);
      const off = doc[base + 4 * (crun + 1) + entry * k]! * 2;
      if (!off) {
        runs.push({ fcStart, fcEnd, start: 0, end: 0 });
        continue;
      }
      const at = base + off;
      if (kind === 'chpx') {
        const cb = doc[at]!;
        runs.push({ fcStart, fcEnd, start: at + 1, end: Math.min(at + 1 + cb, base + 511) });
      } else {
        // PapxInFkp: cb (words, minus one byte), or 0 then a second byte with the size in words.
        let cb = doc[at]!;
        let p = at + 1;
        let size: number;
        if (cb === 0) {
          cb = doc[p]!;
          p += 1;
          size = cb * 2;
        } else size = cb * 2 - 1;
        const end = Math.min(p + size, base + 511);
        const istd = p + 2 <= end ? doc[p]! | (doc[p + 1]! << 8) : 0;
        runs.push({ fcStart, fcEnd, start: p + 2, end, istd });
      }
    }
  }
  runs.sort((a, b) => a.fcStart - b.fcStart);
  return runs;
}

/** The run containing `fc`, by binary search. */
export function runAt(runs: Run[], fc: number): Run | undefined {
  let lo = 0;
  let hi = runs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = runs[mid]!;
    if (fc < r.fcStart) hi = mid - 1;
    else if (fc >= r.fcEnd) lo = mid + 1;
    else return r;
  }
  return undefined;
}

/** The piece holding `cp`, by binary search. */
export function pieceAt(pieces: Piece[], cp: number): Piece | undefined {
  let lo = 0;
  let hi = pieces.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const p = pieces[mid]!;
    if (cp < p.cpStart) hi = mid - 1;
    else if (cp >= p.cpEnd) lo = mid + 1;
    else return p;
  }
  return undefined;
}

/** The file offset of a CP's character. */
export const fcOf = (p: Piece, cp: number) => p.fc + (cp - p.cpStart) * (p.compressed ? 1 : 2);
