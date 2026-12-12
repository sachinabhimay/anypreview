/**
 * Hand-made Excel 97–2003 workbooks (BIFF8) for the .xls parser's tests: records, a globals
 * substream with sheet offsets filled in, and the CFB writer from the .ppt tests.
 */
import { cfbFile, u16, u32 } from './ppt-builder';

export { u16, u32 };
export type Body = number[] | Uint8Array;

const cat = (parts: Body[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

export const f64 = (v: number) => [...new Uint8Array(new Float64Array([v]).buffer)];

/** A BIFF record: type, size, data. */
export const biff = (type: number, ...body: Body[]) => {
  const data = cat(body);
  return cat([[...u16(type), ...u16(data.length)], data]);
};

const isLatin1 = (s: string) => [...s].every((c) => c.charCodeAt(0) < 256);
/** Characters of an XLUnicodeString after its count: flags, then 8-bit or UTF-16 characters. */
export const chars = (s: string) => (isLatin1(s) ? [0, ...[...s].map((c) => c.charCodeAt(0))] : [1, ...[...s].flatMap((c) => u16(c.charCodeAt(0)))]);
/** XLUnicodeString (16-bit count). */
export const str16 = (s: string) => [...u16(s.length), ...chars(s)];
/** ShortXLUnicodeString (8-bit count). */
export const str8 = (s: string) => [s.length, ...chars(s)];

export const R = {
  bof: 0x0809,
  eof: 0x000a,
  font: 0x0031,
  format: 0x041e,
  xf: 0x00e0,
  palette: 0x0092,
  dateMode: 0x0022,
  codePage: 0x0042,
  boundSheet: 0x0085,
  sst: 0x00fc,
  continue: 0x003c,
  name: 0x0018,
  supBook: 0x01ae,
  externSheet: 0x0017,
  filePass: 0x002f,
  number: 0x0203,
  rk: 0x027e,
  mulRk: 0x00bd,
  labelSst: 0x00fd,
  label: 0x0204,
  boolErr: 0x0205,
  blank: 0x0201,
  mulBlank: 0x00be,
  formula: 0x0006,
  string: 0x0207,
  shrFmla: 0x04bc,
  row: 0x0208,
  colInfo: 0x007d,
  defColWidth: 0x0055,
  defaultRowHeight: 0x0225,
  mergedCells: 0x00e5,
  window2: 0x023e,
  pane: 0x0041,
  hlink: 0x01b8,
  note: 0x001c,
  obj: 0x005d,
  txo: 0x01b6,
  index: 0x020b,
} as const;

export const bof = (dt: number, vers = 0x0600) => biff(R.bof, u16(vers), u16(dt), u16(0x0dbb), u16(0x07cc), u32(0), u32(0x0006));
export const eof = () => biff(R.eof);

/** FONT: height in points, bold, italic, colour index, name. */
export const font = (name = 'Arial', pt = 10, opts: { bold?: boolean; italic?: boolean; icv?: number; underline?: number } = {}) =>
  biff(R.font, u16(pt * 20), u16(opts.italic ? 2 : 0), u16(opts.icv ?? 0x7fff), u16(opts.bold ? 700 : 400), u16(0), [opts.underline ?? 0, 0, 0, 0], str8(name));

export interface XfOptions {
  font?: number;
  fmt?: number;
  style?: boolean;
  /** Horizontal (0–7) and vertical (0–4) alignment, wrap. */
  h?: number;
  v?: number;
  wrap?: boolean;
  rotation?: number;
  indent?: number;
  /** Border styles (0–13) and colour indexes: left, right, top, bottom. */
  border?: { left?: number; right?: number; top?: number; bottom?: number; color?: number };
  /** Fill pattern (0 none, 1 solid …) and colours. */
  fill?: { pattern: number; fore?: number; back?: number };
}

export function xf(o: XfOptions = {}) {
  const b = o.border ?? {};
  const color = b.color ?? 8;
  const border1 = ((b.left ?? 0) | ((b.right ?? 0) << 4) | ((b.top ?? 0) << 8) | ((b.bottom ?? 0) << 12) | (color << 16) | (color << 23)) >>> 0;
  const border2 = (color | (color << 7) | ((o.fill?.pattern ?? 0) << 26)) >>> 0;
  const fill = (o.fill?.fore ?? 64) | ((o.fill?.back ?? 65) << 7);
  return biff(
    R.xf,
    u16(o.font ?? 0),
    u16(o.fmt ?? 0),
    u16(o.style ? 0xfff5 : 0x0001),
    [(o.h ?? 0) | (o.wrap ? 8 : 0) | ((o.v ?? 2) << 4), o.rotation ?? 0, o.indent ?? 0, o.style ? 0 : 0xf8],
    u32(border1),
    u32(border2),
    u16(fill),
  );
}

/** SST with the strings split into CONTINUE records every `chunk` bytes of string data (when given). */
export function sst(strings: string[], chunk?: number): Uint8Array {
  if (!chunk) return biff(R.sst, u32(strings.length), u32(strings.length), ...strings.map(str16));
  // Split inside the characters: each CONTINUE restarts with a flags byte (MS-XLS 2.5.293).
  const parts: number[][] = [[...u32(strings.length), ...u32(strings.length)]];
  for (const s of strings) {
    let cur = parts.at(-1)!;
    cur.push(...u16(s.length));
    const wide = !isLatin1(s);
    cur.push(wide ? 1 : 0);
    for (const ch of s) {
      if (cur.length >= chunk) {
        parts.push((cur = [wide ? 1 : 0]));
      }
      if (wide) cur.push(...u16(ch.charCodeAt(0)));
      else cur.push(ch.charCodeAt(0));
    }
  }
  return cat([biff(R.sst, parts[0]!), ...parts.slice(1).map((p) => biff(R.continue, p))]);
}

export const rkInt = (n: number) => ((n << 2) | 2) >>> 0;
export const number = (row: number, col: number, v: number, x = 15) => biff(R.number, u16(row), u16(col), u16(x), f64(v));
export const rk = (row: number, col: number, v: number, x = 15) => biff(R.rk, u16(row), u16(col), u16(x), u32(rkInt(v)));
export const labelSst = (row: number, col: number, i: number, x = 15) => biff(R.labelSst, u16(row), u16(col), u16(x), u32(i));
export const label = (row: number, col: number, s: string, x = 15) => biff(R.label, u16(row), u16(col), u16(x), str16(s));
export const boolErr = (row: number, col: number, v: number, isError: boolean, x = 15) => biff(R.boolErr, u16(row), u16(col), u16(x), [v, isError ? 1 : 0]);
export const blank = (row: number, col: number, x: number) => biff(R.blank, u16(row), u16(col), u16(x));

/** FORMULA with a cached number, or a cached string / boolean / error (`special`), and its tokens. */
export function formula(row: number, col: number, cached: number | { kind: 0 | 1 | 2 | 3; v?: number }, rgce: number[], x = 15) {
  const value = typeof cached === 'number' ? f64(cached) : [cached.kind, 0, cached.v ?? 0, 0, 0, 0, 0xff, 0xff];
  return biff(R.formula, u16(row), u16(col), u16(x), value, u16(0), u32(0), u16(rgce.length), rgce);
}

/** Tokens: PtgRef / PtgArea with relative flags, PtgAdd, PtgFuncVar(SUM). */
export const ptg = {
  ref: (row: number, col: number, rel = true) => [0x24, ...u16(row), ...u16(col | (rel ? 0xc000 : 0))],
  refN: (dr: number, dc: number) => [0x2c, ...u16(dr & 0xffff), ...u16((dc & 0xff) | 0xc000)],
  area: (r1: number, r2: number, c1: number, c2: number) => [0x25, ...u16(r1), ...u16(r2), ...u16(c1 | 0xc000), ...u16(c2 | 0xc000)],
  area3d: (ixti: number, r1: number, r2: number, c1: number, c2: number) => [0x3b, ...u16(ixti), ...u16(r1), ...u16(r2), ...u16(c1), ...u16(c2)],
  int: (n: number) => [0x1e, ...u16(n)],
  str: (s: string) => [0x17, ...str8(s)],
  add: [0x03],
  mul: [0x05],
  sum: (argc: number) => [0x22, argc, ...u16(4)],
  exp: (row: number, col: number) => [0x01, ...u16(row), ...u16(col)],
};

export interface SheetSpec {
  name: string;
  state?: 0 | 1 | 2;
  /** BOUNDSHEET dt: 0 worksheet, 2 chart. */
  type?: number;
  records: Uint8Array[];
  /** Write a broken offset for this sheet. */
  badOffset?: boolean;
}

export interface WorkbookSpec {
  /** Records after BOF (before fonts): CODEPAGE, DATEMODE, FILEPASS … */
  head?: Uint8Array[];
  fonts?: Uint8Array[];
  formats?: Array<[number, string]>;
  /** Cell XFs after the 16 defaults (the first is index 16). */
  xfs?: Uint8Array[];
  tail?: Uint8Array[];
  strings?: string[];
  sstChunk?: number;
  sheets: SheetSpec[];
  bofVersion?: number;
}

/** The Workbook stream: globals with BOUNDSHEET offsets, then each sheet's substream. */
export function workbookStream(spec: WorkbookSpec): Uint8Array {
  const fonts = spec.fonts ?? [font(), font(), font(), font()];
  const xfs = [...Array.from({ length: 15 }, () => xf({ style: true })), xf(), ...(spec.xfs ?? [])];
  const boundSheet = (offset: number, s: SheetSpec) => biff(R.boundSheet, u32(offset), [s.state ?? 0, s.type ?? 0], str8(s.name));
  const before = cat([bof(0x0005, spec.bofVersion), ...(spec.head ?? []), ...fonts, ...(spec.formats ?? []).map(([i, code]) => biff(R.format, u16(i), str16(code))), ...xfs]);
  const after = cat([...(spec.strings ? [sst(spec.strings, spec.sstChunk)] : []), ...(spec.tail ?? []), eof()]);
  const sheetsLen = spec.sheets.reduce((n, s) => n + boundSheet(0, s).length, 0);
  let offset = before.length + sheetsLen + after.length;
  const bodies = spec.sheets.map((s) => cat([bof(s.type === 2 ? 0x0020 : 0x0010), ...s.records, eof()]));
  const bounds = spec.sheets.map((s, i) => {
    const b = boundSheet(s.badOffset ? 0x7ffffff0 : offset, s);
    offset += bodies[i]!.length;
    return b;
  });
  return cat([before, ...bounds, after, ...bodies]);
}

export const xlsFile = (spec: WorkbookSpec) => cfbFile({ Workbook: workbookStream(spec) });
