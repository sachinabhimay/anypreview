/**
 * MS-DOC File Information Block (2.5.1): where everything else is. Read from the start of the
 * WordDocument stream; offsets and lengths point into the table stream (0Table or 1Table).
 */
import { ByteReader, LegacyReadError } from '../legacy/reader';

/** Indexes of FibRgFcLcb97's fc/lcb pairs this parser reads (MS-DOC 2.5.6). */
export const FC = {
  stshf: 1,
  plcffndRef: 2,
  plcffndTxt: 3,
  plcfandRef: 4,
  plcfandTxt: 5,
  plcfSed: 6,
  plcfHdd: 11,
  plcfBteChpx: 12,
  plcfBtePapx: 13,
  sttbfFfn: 15,
  sttbfBkmk: 21,
  plcfBkf: 22,
  plcfBkl: 23,
  dop: 31,
  clx: 33,
  grpXstAtnOwners: 36,
  plcSpaMom: 40,
  plcSpaHdr: 41,
  plcfendRef: 46,
  plcfendTxt: 47,
  dggInfo: 50,
  plfLst: 73,
  plfLfo: 74,
} as const;

export interface Fib {
  nFib: number;
  lid: number;
  fComplex: boolean;
  fEncrypted: boolean;
  /** 1Table rather than 0Table. */
  fWhichTblStm: boolean;
  /** Character counts of the main document and each subdocument, in CP order. */
  ccpText: number;
  ccpFtn: number;
  ccpHdd: number;
  ccpMcr: number;
  ccpAtn: number;
  ccpEdn: number;
  ccpTxbx: number;
  ccpHdrTxbx: number;
  /** fc and lcb of the pair at `index` (0/0 when the FIB has fewer pairs). */
  pair: (index: number) => { fc: number; lcb: number };
}

export function readFib(wordDocument: Uint8Array): Fib {
  const r = new ByteReader(wordDocument);
  if (r.u16At(0) !== 0xa5ec) throw new LegacyReadError('Not a Word 97 or later document (wIdent)');
  const nFib = r.u16At(2);
  const lid = r.u16At(6);
  const flags = r.u16At(0x0a);
  r.seek(32);
  const csw = r.u16();
  r.skip(csw * 2);
  const cslw = r.u16();
  const lwStart = r.pos;
  r.skip(cslw * 4);
  const lw = (i: number) => (i < cslw ? r.i32At(lwStart + i * 4) : 0);
  const cbRgFcLcb = r.u16();
  const pairsStart = r.pos;
  const pairs = Math.min(cbRgFcLcb, Math.floor((r.end - pairsStart) / 8));
  const count = (n: number) => Math.max(0, n);
  return {
    nFib,
    lid,
    fComplex: (flags & 0x0004) !== 0,
    fEncrypted: (flags & 0x0100) !== 0,
    fWhichTblStm: (flags & 0x0200) !== 0,
    ccpText: count(lw(3)),
    ccpFtn: count(lw(4)),
    ccpHdd: count(lw(5)),
    ccpMcr: count(lw(6)),
    ccpAtn: count(lw(7)),
    ccpEdn: count(lw(8)),
    ccpTxbx: count(lw(9)),
    ccpHdrTxbx: count(lw(10)),
    pair: (index) => (index < pairs ? { fc: r.u32At(pairsStart + index * 8), lcb: r.u32At(pairsStart + index * 8 + 4) } : { fc: 0, lcb: 0 }),
  };
}

/** The bytes of a structure the FIB points to in the table stream, or undefined if absent or out of range. */
export function tablePart(table: Uint8Array, fib: Fib, index: number): ByteReader | undefined {
  const { fc, lcb } = fib.pair(index);
  if (!lcb) return undefined;
  if (fc + lcb > table.length) throw new LegacyReadError(`Table stream part ${index} (${fc}+${lcb}) is beyond the ${table.length}-byte stream`);
  return new ByteReader(table, fc, fc + lcb);
}

/**
 * A PLC (MS-DOC 2.2.2): n+1 CPs followed by n data elements of `cbData` bytes. Returns the CPs and
 * a reader for each element.
 */
export function readPlc(r: ByteReader, cbData: number): { cps: number[]; data: (i: number) => ByteReader } {
  const size = r.end - r.start;
  const n = cbData ? Math.floor((size - 4) / (4 + cbData)) : Math.floor(size / 4) - 1;
  if (n < 0) return { cps: [], data: () => r.sub(r.start, 0) };
  const cps: number[] = [];
  for (let i = 0; i <= n; i++) cps.push(r.i32At(r.start + i * 4));
  const dataStart = r.start + (n + 1) * 4;
  return { cps, data: (i) => r.sub(dataStart + i * cbData, cbData) };
}
