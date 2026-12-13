/** BIFF8 records (MS-XLS 2.3): their types, and reading the fields and strings inside one. */
import { LegacyReadError } from '../legacy/reader';
import { ContinuedReader, type BiffRecord } from '../legacy/records';
import { decodeLatin1, decodeUtf16le } from '../legacy/strings';
import { ptToPx } from '../xlsx/units';

/** Record types (MS-XLS 2.3). */
export const T = {
  formula: 0x0006,
  eof: 0x000a,
  note: 0x001c,
  name: 0x0018,
  externSheet: 0x0017,
  dateMode: 0x0022,
  externName: 0x0023,
  filePass: 0x002f,
  font: 0x0031,
  continue: 0x003c,
  pane: 0x0041,
  codePage: 0x0042,
  defColWidth: 0x0055,
  obj: 0x005d,
  colInfo: 0x007d,
  boundSheet: 0x0085,
  palette: 0x0092,
  standardWidth: 0x0099,
  scl: 0x00a0,
  mulRk: 0x00bd,
  mulBlank: 0x00be,
  rString: 0x00d6,
  xf: 0x00e0,
  mergedCells: 0x00e5,
  sst: 0x00fc,
  labelSst: 0x00fd,
  condFmt: 0x01b0,
  dval: 0x01b2,
  txo: 0x01b6,
  hlink: 0x01b8,
  supBook: 0x01ae,
  blank: 0x0201,
  number: 0x0203,
  label: 0x0204,
  boolErr: 0x0205,
  string: 0x0207,
  row: 0x0208,
  index: 0x020b,
  array: 0x0221,
  defaultRowHeight: 0x0225,
  table: 0x0236,
  window2: 0x023e,
  rk: 0x027e,
  format: 0x041e,
  shrFmla: 0x04bc,
  bof: 0x0809,
  sheetExt: 0x0862,
} as const;

export const BIFF8 = 0x0600;
/** BIFF8's grid: 65,536 rows and 256 columns (A … IV). */
export const MAX_COL = 255;

// ---- Little-endian field reads over one record's data, with bounds checks ----

export const need = (d: Uint8Array, n: number) => {
  if (d.length < n) throw new LegacyReadError(`Record is ${d.length} bytes; ${n} needed`);
};
export const u16 = (d: Uint8Array, o: number) => d[o]! | (d[o + 1]! << 8);
export const u32 = (d: Uint8Array, o: number) => (d[o]! | (d[o + 1]! << 8) | (d[o + 2]! << 16) | (d[o + 3]! << 24)) >>> 0;
const scratch = new DataView(new ArrayBuffer(8));
export function f64(d: Uint8Array, o: number): number {
  for (let i = 0; i < 8; i++) scratch.setUint8(i, d[o + i]!);
  return scratch.getFloat64(0, true);
}

/** An RK number (MS-XLS 2.5.217): a 30-bit integer or the top of a double, optionally ÷ 100. */
export function rkValue(rk: number): number {
  let v: number;
  if (rk & 2) v = (rk | 0) >> 2;
  else {
    scratch.setUint32(0, 0, true);
    scratch.setUint32(4, rk & 0xfffffffc, true);
    v = scratch.getFloat64(0, true);
  }
  return rk & 1 ? v / 100 : v;
}

/** An XLUnicodeString read straight from record data at `o`: returns the text and where it ends. */
export function readString(d: Uint8Array, o: number, wideCount: boolean): { text: string; end: number } {
  need(d, o + (wideCount ? 3 : 2));
  const cch = wideCount ? u16(d, o) : d[o]!;
  o += wideCount ? 2 : 1;
  const flags = d[o++]!;
  const wide = (flags & 1) === 1;
  const n = wide ? cch * 2 : cch;
  need(d, o + n);
  const bytes = d.subarray(o, o + n);
  return { text: wide ? decodeUtf16le(bytes) : decodeLatin1(bytes), end: o + n };
}

/** Total bytes of a record and its CONTINUE records (an upper bound for lengths claimed inside it). */
export const recordBytes = (rec: Pick<BiffRecord, 'data' | 'continues'>) => rec.continues.reduce((n, c) => n + c.length, rec.data.length);

/** LABEL / RSTRING: row, column, XF, then an XLUnicodeString (which may run into CONTINUE records). */
export function readLabel(rec: BiffRecord): string {
  const d = rec.data;
  need(d, 9);
  return new ContinuedReader({ data: d.subarray(9), continues: rec.continues }).string(u16(d, 6), (d[8]! & 1) === 1);
}

export const twipsToPx = (twips: number) => ptToPx(twips / 20);
