/**
 * The style sheet (STSH, MS-DOC 2.9.271) with style inheritance, and the font table (SttbfFfn).
 */
import { ByteReader } from '../legacy/reader';
import { decodeUtf16le, trimNul } from '../legacy/strings';
import { applyChp, applyPap, clonePap, defaultChp, defaultPap, type ChpState, type PapState } from './props';

interface Std {
  sti: number;
  /** 1 paragraph, 2 character, 3 table, 4 numbering. */
  stk: number;
  istdBase: number;
  name: string;
  papx?: { start: number; end: number };
  chpx?: { start: number; end: number };
}

export interface StyleSheet {
  /** Paragraph properties of a paragraph style, with its base styles applied. */
  pap: (istd: number) => PapState;
  /** Character properties of a style (paragraph or character), with its base styles applied. */
  chp: (istd: number) => ChpState;
  /** Character properties of a character style on top of a paragraph style's. */
  charOn: (paraIstd: number, charIstd: number) => ChpState | undefined;
  /** Built-in style identifier (1–9 are Heading 1–9). */
  sti: (istd: number) => number | undefined;
  name: (istd: number) => string | undefined;
}

const MAX_BASE_DEPTH = 16;

export function readStyleSheet(r: ByteReader | undefined, defaultFtc: (ftcs: number[]) => number): StyleSheet {
  const stds: Array<Std | undefined> = [];
  let ftcDefault = 0;
  if (r) {
    const cbStshi = r.u16();
    const stshiStart = r.pos;
    const cstd = r.u16();
    const cbStdBase = r.u16();
    r.skip(2); // fStdStylenamesWritten
    r.skip(6); // stiMaxWhenSaved, istdMaxFixedWhenSaved, nVerBuiltInNamesWhenSaved
    const ftcs = r.has(6) ? [r.u16(), r.u16(), r.u16()] : [0];
    ftcDefault = defaultFtc(ftcs);
    r.seek(stshiStart + cbStshi);
    for (let istd = 0; istd < cstd && r.remaining >= 2; istd++) {
      const cbStd = r.u16();
      const start = r.pos;
      if (!cbStd) {
        stds.push(undefined);
        continue;
      }
      if (!r.has(cbStd)) break;
      const end = start + cbStd;
      const w0 = r.u16At(start);
      const w1 = r.u16At(start + 2);
      const w2 = r.u16At(start + 4);
      const std: Std = { sti: w0 & 0xfff, stk: w1 & 0xf, istdBase: w1 >> 4, name: '' };
      const cupx = w2 & 0xf;
      let p = start + cbStdBase;
      if (p + 2 <= end) {
        const cch = r.u16At(p);
        p += 2;
        if (p + cch * 2 <= end) std.name = trimNul(decodeUtf16le(r.bytesAt(p, cch * 2)));
        p += (cch + 1) * 2;
      }
      // UPXs: each a 16-bit size, its bytes, then padding to an even offset (from the STD's start).
      const upx: Array<{ start: number; end: number }> = [];
      for (let i = 0; i < cupx; i++) {
        if ((p - start) & 1) p++;
        if (p + 2 > end) break;
        const cb = r.u16At(p);
        p += 2;
        if (p + cb > end) break;
        upx.push({ start: p, end: p + cb });
        p += cb;
      }
      if (std.stk === 1) {
        // UpxPapx starts with the istd; then UpxChpx.
        if (upx[0]) std.papx = { start: upx[0].start + 2, end: upx[0].end };
        std.chpx = upx[1];
      } else if (std.stk === 2) std.chpx = upx[0];
      else if (std.stk === 3) {
        std.papx = upx[1];
        std.chpx = upx[2];
      } else if (std.stk === 4) std.papx = upx[0] && { start: upx[0].start + 2, end: upx[0].end };
      stds.push(std);
      r.seek(end);
    }
  }
  const bytes = r?.bytes ?? new Uint8Array(0);

  const papCache = new Map<number, PapState>();
  const chpCache = new Map<number, ChpState>();
  const chain = (istd: number): Std[] => {
    const out: Std[] = [];
    for (let i = istd, depth = 0; depth < MAX_BASE_DEPTH; depth++) {
      const s = stds[i];
      if (!s || out.includes(s)) break;
      out.unshift(s);
      if (s.istdBase === 0xfff) break;
      i = s.istdBase;
    }
    return out;
  };
  const pap = (istd: number): PapState => {
    let v = papCache.get(istd);
    if (!v) {
      v = defaultPap();
      for (const s of chain(istd)) if (s.papx) applyPap(v, bytes, s.papx.start, s.papx.end);
      v.istd = istd;
      v.tap = undefined;
      papCache.set(istd, v);
    }
    return clonePap(v);
  };
  const resolveChp = (istd: number, base: ChpState): ChpState => {
    const c = { ...base };
    for (const s of chain(istd)) if (s.chpx) applyChp(c, bytes, s.chpx.start, s.chpx.end, { ...c });
    return c;
  };
  const chp = (istd: number): ChpState => {
    let v = chpCache.get(istd);
    if (!v) {
      v = resolveChp(istd, defaultChp(ftcDefault));
      v.istd = 10;
      chpCache.set(istd, v);
    }
    return { ...v };
  };
  return {
    pap,
    chp,
    charOn: (paraIstd, charIstd) => (stds[charIstd]?.stk === 2 ? { ...resolveChp(charIstd, chp(paraIstd)), istd: charIstd } : undefined),
    sti: (istd) => stds[istd]?.sti,
    name: (istd) => stds[istd]?.name,
  };
}

/** Font names by index (SttbfFfn, MS-DOC 2.9.271 and FFN 2.9.83). */
export function readFonts(r: ByteReader | undefined): string[] {
  const names: string[] = [];
  if (!r || r.remaining < 4) return names;
  let cData = r.u16();
  if (cData === 0xffff) cData = r.u16(); // extended: 16-bit counts (not used by SttbfFfn, but harmless)
  r.skip(2); // cbExtra
  for (let i = 0; i < cData && r.remaining >= 1; i++) {
    const cch = r.u8();
    if (!r.has(cch)) break;
    const start = r.pos;
    // FFN: 1 flags byte, wWeight (2), chs, ixchSzAlt, panose (10), fs (24) = 39 bytes, then the name.
    names.push(cch > 39 ? trimNul(decodeUtf16le(r.bytesAt(start + 39, cch - 39))) : '');
    r.seek(start + cch);
  }
  return names;
}
