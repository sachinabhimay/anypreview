/**
 * Excel 97–2003 workbooks (.xls, MS-XLS BIFF8) → our Workbook model, so the Excel renderer shows
 * them as it shows .xlsx: windowed grid, selection stats, Go To, search, `extractText` and cell
 * citations. Viewing only.
 *
 * The Workbook stream starts with the globals substream (fonts, formats, XFs, the palette, the
 * shared string table, the sheet list, names). Each sheet is its own substream, found from its
 * BOUNDSHEET's offset, and is read only when it is asked for (`openXls().readSheet`). Formulas
 * show their cached results; their text is decompiled for the formula bar.
 */
import { readCfb } from '../cfb/reader';
import { ByteReader, checkLength, LegacyReadError, Problems, StepLimit } from '../legacy/reader';
import { biffRecords, ContinuedReader, MAX_RECORDS, type BiffRecord } from '../legacy/records';
import { decodeLatin1, decodeUtf16le } from '../legacy/strings';
import { safeHref } from '../links';
import { packCells } from '../xlsx/cells';
import { INDEXED_COLORS } from '../xlsx/colors';
import { definedNameAreas } from '../xlsx/names';
import { builtinFormat, formatValue, isDateFormat } from '../xlsx/numfmt';
import type { BorderEdge, BorderStyle, Cell, CellStyle, ColInfo, DefinedName, Fill, FontStyle, MergeRange, RowInfo, Sheet, SheetComment, TextRun, Workbook } from '../xlsx/types';
import { decompile, errorText, expAnchor, type FormulaContext } from './formula';

/** Why an .xls can't be shown: an older version (Excel 5/95 and before) or a password. */
export class XlsUnsupportedError extends Error {
  override name = 'XlsUnsupportedError';
  constructor(
    readonly reason: 'old-version' | 'encrypted',
    message: string,
  ) {
    super(message);
  }
}

/** Record types (MS-XLS 2.3). */
const T = {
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

const BIFF8 = 0x0600;
/** BIFF8's grid: 65,536 rows and 256 columns (A … IV). */
const MAX_COL = 255;

// ---- Little-endian field reads over one record's data, with bounds checks ----

const need = (d: Uint8Array, n: number) => {
  if (d.length < n) throw new LegacyReadError(`Record is ${d.length} bytes; ${n} needed`);
};
const u16 = (d: Uint8Array, o: number) => d[o]! | (d[o + 1]! << 8);
const u32 = (d: Uint8Array, o: number) => (d[o]! | (d[o + 1]! << 8) | (d[o + 2]! << 16) | (d[o + 3]! << 24)) >>> 0;
const scratch = new DataView(new ArrayBuffer(8));
function f64(d: Uint8Array, o: number): number {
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
function readString(d: Uint8Array, o: number, wideCount: boolean): { text: string; end: number } {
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
const recordBytes = (rec: Pick<BiffRecord, 'data' | 'continues'>) => rec.continues.reduce((n, c) => n + c.length, rec.data.length);

// ---- Units ----

const ptToPx = (pt: number) => Math.round((pt * 4) / 3);
const twipsToPx = (twips: number) => ptToPx(twips / 20);
/** Approximate maximum digit width (px) of the workbook's default font (as the XLSX reader does). */
const maxDigitWidth = (font: FontStyle) => Math.max(5, Math.round(font.size * 0.64));
/** Column width in characters → CSS pixels (ECMA-376 §18.3.1.13; BIFF8 widths are the same unit). */
const widthToPx = (chars: number, mdw: number) => Math.trunc(((256 * chars + Math.trunc(128 / mdw)) / 256) * mdw);
const baseWidthToPx = (chars: number, mdw: number) => chars * mdw + 2 * Math.ceil(mdw / 4) + 1 + 4;

// ---- Styles ----

const FALLBACK_FONT: FontStyle = { name: 'Arial', size: 10, bold: false, italic: false, underline: 'none', strike: false };

const BORDERS: Array<BorderStyle | undefined> = [
  undefined,
  'thin',
  'medium',
  'dashed',
  'dotted',
  'thick',
  'double',
  'hair',
  'mediumDashed',
  'dashDot',
  'mediumDashDot',
  'dashDotDot',
  'mediumDashDotDot',
  'slantDashDot',
];
const PATTERNS = [
  'none',
  'solid',
  'mediumGray',
  'darkGray',
  'lightGray',
  'darkHorizontal',
  'darkVertical',
  'darkDown',
  'darkUp',
  'darkGrid',
  'darkTrellis',
  'lightHorizontal',
  'lightVertical',
  'lightDown',
  'lightUp',
  'lightGrid',
  'lightTrellis',
  'gray125',
  'gray0625',
];
const H_ALIGN: Array<CellStyle['align']['horizontal']> = [undefined, 'left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'];
const V_ALIGN: Array<CellStyle['align']['vertical']> = ['top', 'center', undefined, 'justify', 'distributed'];
const BUILTIN_NAMES = [
  'Consolidate_Area',
  'Auto_Open',
  'Auto_Close',
  'Extract',
  'Database',
  'Criteria',
  'Print_Area',
  'Print_Titles',
  'Recorder',
  'Data_Form',
  'Auto_Activate',
  'Auto_Deactivate',
  'Sheet_Title',
  '_FilterDatabase',
];

interface SharedString {
  text: string;
  runs?: TextRun[];
}

interface BoundSheet {
  name: string;
  state: Sheet['state'];
  /** Offset of the sheet's BOF in the Workbook stream. */
  offset: number;
  /** BOUNDSHEET's dt: 0 worksheet, 1 macro sheet, 2 chart sheet, 6 VBA module. */
  type: number;
}

/** Everything in the globals substream that sheets need. */
interface Globals {
  fonts: FontStyle[];
  formats: Map<number, string>;
  /** Raw XF records, resolved into styles once the palette is known (PALETTE may follow XF). */
  xfs: Uint8Array[];
  palette: string[];
  sst: SharedString[];
  sheets: BoundSheet[];
  names: Array<{ name: string; hidden: boolean; itab: number; rgce: Uint8Array; extra: Uint8Array }>;
  date1904: boolean;
  codePage: number;
  formula: FormulaContext;
}

/** BIFF8 font index: index 4 is never written, so indexes above it are one off. */
const fontAt = (g: Pick<Globals, 'fonts'>, ifnt: number) => g.fonts[ifnt >= 4 ? ifnt - 1 : ifnt];

/** An indexed colour as #rrggbb; system and automatic colours (64 and up) are undefined. */
function icvColor(palette: string[], icv: number): string | undefined {
  const hex = icv < 64 ? palette[icv] : undefined;
  return hex ? `#${hex.toLowerCase()}` : undefined;
}

function readFont(d: Uint8Array, palette: string[]): FontStyle {
  need(d, 16);
  const grbit = u16(d, 2);
  const uls = d[10]!;
  const sss = u16(d, 8);
  const font: FontStyle = {
    name: readString(d, 14, false).text || FALLBACK_FONT.name,
    size: u16(d, 0) / 20 || FALLBACK_FONT.size,
    bold: u16(d, 6) >= 600,
    italic: (grbit & 0x02) !== 0,
    underline: uls === 0 ? 'none' : uls === 2 || uls === 0x22 ? 'double' : 'single',
    strike: (grbit & 0x08) !== 0,
  };
  const color = icvColor(palette, u16(d, 4));
  if (color) font.color = color;
  if (sss === 1) font.vertAlign = 'superscript';
  else if (sss === 2) font.vertAlign = 'subscript';
  return font;
}

/** An XF record (MS-XLS 2.4.353) → a resolved cell style. Cell XFs carry their full formatting. */
function readXf(d: Uint8Array, g: Globals, fonts: FontStyle[]): CellStyle {
  need(d, 20);
  const ifmt = u16(d, 2);
  const align = d[6]!;
  const indent = d[8]!;
  const b1 = u32(d, 10);
  const b2 = u32(d, 14);
  const fill = u16(d, 18);
  const edge = (style: number, icv: number): BorderEdge | undefined => {
    const s = BORDERS[style];
    return s ? { style: s, color: icvColor(g.palette, icv) ?? '#000000' } : undefined;
  };
  const style: CellStyle = {
    font: fonts[u16(d, 0) >= 4 ? u16(d, 0) - 1 : u16(d, 0)] ?? fonts[0] ?? FALLBACK_FONT,
    border: {
      left: edge(b1 & 0xf, (b1 >>> 16) & 0x7f),
      right: edge((b1 >>> 4) & 0xf, (b1 >>> 23) & 0x7f),
      top: edge((b1 >>> 8) & 0xf, b2 & 0x7f),
      bottom: edge((b1 >>> 12) & 0xf, (b2 >>> 7) & 0x7f),
    },
    numFmt: g.formats.get(ifmt) ?? builtinFormat(ifmt),
    align: {
      horizontal: H_ALIGN[align & 7],
      vertical: V_ALIGN[(align >>> 4) & 7],
      wrap: (align & 0x08) !== 0,
      indent: indent & 0x0f,
      rotation: d[7]!,
      shrink: (indent & 0x10) !== 0,
    },
  };
  const pattern = (b2 >>> 26) & 0x3f;
  if (pattern > 0) {
    const fore = icvColor(g.palette, fill & 0x7f);
    const back = icvColor(g.palette, (fill >>> 7) & 0x7f);
    const f: Fill | undefined = pattern === 1 ? (fore ? { color: fore } : undefined) : (fore ?? back) ? { color: (fore ?? back)!, pattern: PATTERNS[pattern] ?? 'solid' } : undefined;
    if (f) style.fill = f;
  }
  return style;
}

/** Shows something in an empty cell: a fill or a border (a blank cell with only a font shows nothing). */
const visible = (s: CellStyle | undefined) => !!s && !!(s.fill || s.border.top || s.border.right || s.border.bottom || s.border.left);

// ---- Globals ----

function readSst(rec: BiffRecord, g: Globals, problems: Problems): SharedString[] {
  const r = new ContinuedReader(rec);
  const total = recordBytes(rec);
  r.skip(4);
  const unique = r.u32();
  const out: SharedString[] = [];
  try {
    for (let i = 0; i < unique && !r.atEnd; i++) {
      const cch = r.u16();
      const flags = r.u8();
      const cRun = flags & 0x08 ? r.u16() : 0;
      const cbExt = flags & 0x04 ? checkLength(r.u32(), total, 'Phonetic block') : 0;
      const text = r.string(cch, (flags & 1) === 1);
      const s: SharedString = { text };
      if (cRun) {
        const raw = r.read(cRun * 4);
        const runs: TextRun[] = [];
        let at = 0;
        let font: FontStyle | undefined;
        for (let k = 0; k <= cRun; k++) {
          const ich = k < cRun ? Math.min(u16(raw, k * 4), text.length) : text.length;
          if (ich > at) runs.push(font ? { text: text.slice(at, ich), font } : { text: text.slice(at, ich) });
          if (k < cRun) {
            at = Math.max(at, ich);
            font = fontAt(g, u16(raw, k * 4 + 2));
          }
        }
        if (runs.length > 1 || runs[0]?.font) s.runs = runs;
      }
      if (cbExt) r.skip(cbExt);
      out.push(s);
    }
  } catch (err) {
    // A damaged table keeps the strings before the damage.
    problems.add('shared strings', err instanceof Error ? err.message : String(err));
  }
  return out;
}

function readGlobals(stream: Uint8Array, problems: Problems): Globals {
  const g: Globals = {
    fonts: [],
    formats: new Map(),
    xfs: [],
    palette: [...INDEXED_COLORS],
    sst: [],
    sheets: [],
    names: [],
    date1904: false,
    codePage: 1252,
    formula: { sheetNames: [], names: [], xti: [], books: [] },
  };
  const fontRecords: Uint8Array[] = [];
  let sstRecord: BiffRecord | undefined;
  let first = true;
  try {
    for (const rec of biffRecords(new ByteReader(stream), { continues: true })) {
      const d = rec.data;
      if (first) {
        first = false;
        if (rec.type !== T.bof || d.length < 4) throw new Error('This is not an Excel workbook (no BOF record).');
        if (u16(d, 0) !== BIFF8) throw new XlsUnsupportedError('old-version', 'This is an Excel 5/95 workbook; only Excel 97 and later are supported.');
        continue;
      }
      if (rec.type === T.eof) break;
      if (rec.type === T.filePass) throw new XlsUnsupportedError('encrypted', 'This workbook is password-protected; opening protected .xls files isn’t supported yet.');
      try {
        switch (rec.type) {
          case T.codePage:
            need(d, 2);
            g.codePage = u16(d, 0);
            break;
          case T.dateMode:
            need(d, 2);
            g.date1904 = u16(d, 0) === 1;
            break;
          case T.font:
            fontRecords.push(d);
            break;
          case T.format: {
            need(d, 5);
            g.formats.set(u16(d, 0), new ContinuedReader({ data: d.subarray(5), continues: rec.continues }).string(u16(d, 2), (d[4]! & 1) === 1));
            break;
          }
          case T.xf:
            g.xfs.push(d);
            break;
          case T.palette: {
            need(d, 2);
            const n = Math.min(u16(d, 0), (d.length - 2) >> 2, 56);
            for (let i = 0; i < n; i++) g.palette[8 + i] = [d[2 + i * 4]!, d[3 + i * 4]!, d[4 + i * 4]!].map((v) => v.toString(16).padStart(2, '0')).join('');
            break;
          }
          case T.boundSheet: {
            need(d, 8);
            const hs = d[4]! & 3;
            const r = new ContinuedReader({ data: d.subarray(6), continues: [] });
            const cch = r.u8();
            const name = r.string(cch, (r.u8() & 1) === 1);
            g.sheets.push({ name: name || `Sheet${g.sheets.length + 1}`, state: hs === 1 ? 'hidden' : hs === 2 ? 'veryHidden' : 'visible', offset: u32(d, 0), type: d[5]! });
            break;
          }
          case T.sst:
            // Read once the fonts are known: rich-text runs name them.
            sstRecord = rec;
            break;
          case T.name:
            readName(rec, g);
            break;
          case T.supBook: {
            need(d, 4);
            const ctab = u16(d, 0);
            const cch = u16(d, 2);
            if (cch === 0x0401) g.formula.books.push({ kind: 'self', sheets: [], names: [] });
            else if (cch === 0x3a01) g.formula.books.push({ kind: 'addin', sheets: [], names: [] });
            else {
              const r = new ContinuedReader({ data: d.subarray(2), continues: rec.continues });
              const read = () => r.string(r.u16(), (r.u8() & 1) === 1);
              const path = read();
              const sheets: string[] = [];
              for (let i = 0; i < ctab && !r.atEnd; i++) sheets.push(read());
              g.formula.books.push({ kind: 'external', path: externalBookName(path), sheets, names: [] });
            }
            break;
          }
          case T.externName: {
            const book = g.formula.books.at(-1);
            need(d, 8);
            if (book) book.names.push(readString(d, 6, false).text);
            break;
          }
          case T.externSheet: {
            need(d, 2);
            const n = Math.min(u16(d, 0), Math.floor((d.length - 2) / 6));
            for (let i = 0; i < n; i++) g.formula.xti.push({ book: u16(d, 2 + i * 6), first: u16(d, 4 + i * 6), last: u16(d, 6 + i * 6) });
            break;
          }
        }
      } catch (err) {
        if (err instanceof XlsUnsupportedError) throw err;
        problems.add(`record 0x${rec.type.toString(16)}`, err instanceof Error ? err.message : String(err));
      }
    }
  } catch (err) {
    if (err instanceof XlsUnsupportedError || first) throw err;
    // The globals end early: what was read still opens.
    problems.add('workbook globals', err instanceof Error ? err.message : String(err));
  }
  if (first) throw new Error('This workbook stream is empty.');
  g.fonts = fontRecords.flatMap((d) => problems.guard('font', () => [readFont(d, g.palette)], []));
  if (sstRecord) g.sst = problems.guard('shared strings', () => readSst(sstRecord!, g, problems), []);
  g.formula.sheetNames = g.sheets.map((s) => s.name);
  g.formula.names = g.names.map((n) => n.name.replace(/^_xlnm\./, ''));
  return g;
}

/** The file name of an external workbook path (VirtualPath, with its control characters). */
function externalBookName(path: string): string {
  // Characters 1–8 encode the path's drive, directory and volume separators.
  const clean = Array.from(path, (ch) => (ch.charCodeAt(0) <= 8 ? '/' : ch)).join('');
  return clean.slice(clean.lastIndexOf('/') + 1) || clean;
}

/** NAME (Lbl, MS-XLS 2.4.150): a defined name and its formula. */
function readName(rec: BiffRecord, g: Globals) {
  const d = rec.data;
  need(d, 15);
  const grbit = u16(d, 0);
  const cch = d[3]!;
  const cce = u16(d, 4);
  const itab = u16(d, 8);
  const r = new ContinuedReader({ data: d.subarray(14), continues: rec.continues });
  const builtin = (grbit & 0x20) !== 0;
  let name = r.string(cch, (r.u8() & 1) === 1);
  if (builtin) name = `_xlnm.${BUILTIN_NAMES[name.charCodeAt(0)] ?? name}`;
  const rgce = r.read(checkLength(cce, recordBytes(rec), 'Name formula'));
  const rest: number[] = [];
  while (!r.atEnd && rest.length < 0x10000) rest.push(r.u8());
  g.names.push({ name, hidden: (grbit & 1) !== 0, itab, rgce, extra: Uint8Array.from(rest) });
}

// ---- Sheets ----

interface SheetState {
  sheet: Sheet;
  cells: Map<number, Map<number, Cell>>;
  rowCount: number;
  colCount: number;
}

/** A workbook opened for reading one sheet at a time (the same shape as `openXlsx`'s reader). */
export interface XlsReader {
  workbook: Workbook;
  readSheet(index: number): { sheet: Sheet; media: Workbook['media'] };
}

export interface ParseXlsOptions {
  /** Skip cells beyond this many rows per sheet. */
  maxRows?: number;
}

function emptySheet(name: string, state: Sheet['state'], font: FontStyle, unsupported: string[] = []): Sheet {
  const mdw = maxDigitWidth(font);
  return {
    name,
    state,
    cells: packCells(new Map()),
    rowCount: 0,
    colCount: 0,
    rows: new Map(),
    cols: new Map(),
    merges: [],
    frozenRows: 0,
    frozenCols: 0,
    showGridLines: true,
    defaultColWidth: baseWidthToPx(8, mdw),
    defaultRowHeight: ptToPx(12.75),
    rightToLeft: false,
    unsupported,
    drawings: [],
    isChartSheet: false,
    comments: [],
    conditionalFormats: [],
    conditional: new Map(),
    tables: [],
  };
}

/**
 * Open an .xls without reading its sheets yet: the globals (styles, shared strings, the sheet list,
 * names) are read now, each sheet's records when `readSheet` asks for it.
 */
export function openXls(bytes: Uint8Array, options: ParseXlsOptions = {}): XlsReader {
  const cfb = readCfb(bytes);
  const stream = cfb.streamAt('Workbook') ?? cfb.stream('Workbook');
  if (!stream) {
    if (cfb.streamAt('Book') ?? cfb.stream('Book')) throw new XlsUnsupportedError('old-version', 'This is an Excel 5/95 workbook; only Excel 97 and later are supported.');
    throw new Error('This file has no Workbook stream; it may not be an Excel file.');
  }
  const globalProblems = new Problems();
  const g = readGlobals(stream, globalProblems);
  const fonts = g.fonts.length ? g.fonts : [FALLBACK_FONT];
  const defaultFont = fonts[0]!;
  const styles = g.xfs.map((d) => globalProblems.guard('cell format', () => readXf(d, g, fonts), undefined) ?? plainStyle(defaultFont));
  if (!styles.length) styles.push(plainStyle(defaultFont));

  // VBA module sheets (an Excel 5 leftover) have no tab.
  const sources = g.sheets.map((s, i) => ({ ...s, itab: i })).filter((s) => s.type !== 6);
  const sheetOfItab = new Map(sources.map((s, i) => [s.itab, i]));
  const workbook: Workbook = {
    sheets: sources.map((s) => Object.assign(emptySheet(s.name, s.state, defaultFont), { pending: true, isChartSheet: s.type === 2 })),
    media: new Map(),
    styles,
    date1904: g.date1904,
    defaultFont,
    dxfs: [],
    tableStyles: new Map(),
    definedNames: [],
  };
  for (const n of g.names) {
    const formula = globalProblems.guard('defined name', () => decompile(n.rgce, g.formula, { extra: n.extra }), undefined);
    if (formula === undefined) continue;
    const scope = n.itab ? sheetOfItab.get(n.itab - 1) : undefined;
    if (n.itab && scope === undefined) continue;
    const name: DefinedName = { name: n.name, formula, hidden: n.hidden, areas: definedNameAreas(formula, workbook.sheets, scope) };
    if (scope !== undefined) name.scope = scope;
    workbook.definedNames.push(name);
  }

  const done = new Map<number, { sheet: Sheet; media: Workbook['media'] }>();
  const readSheet = (index: number) => {
    const hit = done.get(index);
    if (hit) return hit;
    const src = sources[index];
    if (!src) throw new RangeError(`This workbook has no sheet ${index}.`);
    let sheet: Sheet;
    if (src.type === 2) {
      sheet = emptySheet(src.name, src.state, defaultFont, ['charts']);
    } else if (src.type !== 0) {
      sheet = emptySheet(src.name, src.state, defaultFont, ['non-worksheet sheet']);
    } else {
      const problems = new Problems();
      sheet = problems.guard('sheet', () => readWorksheet(stream, src, g, styles, defaultFont, problems, options.maxRows ?? Infinity), undefined) ?? emptySheet(src.name, src.state, defaultFont);
      if (problems.list.length || globalProblems.list.length) sheet.unsupported.push('parts of this file couldn’t be read');
    }
    workbook.sheets[index] = sheet;
    const result = { sheet, media: new Map() as Workbook['media'] };
    done.set(index, result);
    return result;
  };
  return { workbook, readSheet };
}

/** Read an .xls workbook, every sheet included. */
export function parseXls(bytes: Uint8Array, options: ParseXlsOptions = {}): Workbook {
  const reader = openXls(bytes, options);
  reader.workbook.sheets.forEach((_, i) => reader.readSheet(i));
  return reader.workbook;
}

function plainStyle(font: FontStyle): CellStyle {
  return { font, border: {}, numFmt: 'General', align: { wrap: false, indent: 0, rotation: 0, shrink: false } };
}

/** A worksheet substream: cells, layout, merges, panes, links and notes. */
function readWorksheet(stream: Uint8Array, src: BoundSheet, g: Globals, styles: CellStyle[], font: FontStyle, problems: Problems, maxRows: number): Sheet {
  const sheet = emptySheet(src.name, src.state, font);
  const mdw = maxDigitWidth(font);
  const st: SheetState = { sheet, cells: new Map(), rowCount: 0, colCount: 0 };
  const unsupported = new Set<string>();
  const comments: Array<{ row: number; col: number; obj: number; author: string }> = [];
  const noteText = new Map<number, string>();
  const links: Array<{ range: MergeRange; href: string }> = [];
  /** Formula cells waiting for their shared or array formula's text, by anchor. */
  const waiting = new Map<string, Array<{ row: number; col: number }>>();
  const shared = new Map<string, { rgce: Uint8Array; extra?: Uint8Array; relative: boolean }>();
  let stringFor: Cell | undefined;
  let lastObj = -1;
  let frozen = false;
  let pane: { x: number; y: number } | undefined;

  const put = (row: number, col: number, cell: Cell) => {
    if (row >= maxRows || col > MAX_COL) return;
    let r = st.cells.get(row);
    if (!r) st.cells.set(row, (r = new Map()));
    r.set(col, cell);
    if (row + 1 > st.rowCount) st.rowCount = row + 1;
    if (col + 1 > st.colCount) st.colCount = col + 1;
  };
  const styleOf = (xf: number) => styles[xf];
  const numberCell = (xf: number, value: number, formula?: string): Cell => {
    const fmt = styleOf(xf)?.numFmt ?? 'General';
    const r = formatValue(value, fmt, { date1904: g.date1904 });
    const cell: Cell = { type: isDateFormat(fmt) ? 'date' : 'number', value, text: r.text, style: xf };
    if (r.color) cell.formatColor = r.color;
    if (formula) cell.formula = formula;
    return cell;
  };
  const stringCell = (xf: number, s: SharedString, formula?: string): Cell => {
    const r = formatValue(s.text, styleOf(xf)?.numFmt ?? 'General');
    const cell: Cell = { type: 'string', value: s.text, text: r.text, style: xf };
    if (r.color) cell.formatColor = r.color;
    if (s.runs && r.text === s.text) cell.runs = s.runs;
    if (formula) cell.formula = formula;
    return cell;
  };
  const boolErrCell = (xf: number, value: number, isError: boolean, formula?: string): Cell => {
    const cell: Cell = isError ? { type: 'error', value: errorText(value), text: errorText(value), style: xf } : { type: 'boolean', value: value !== 0, text: value ? 'TRUE' : 'FALSE', style: xf };
    if (formula) cell.formula = formula;
    return cell;
  };
  const blank = (row: number, col: number, xf: number) => {
    if (visible(styleOf(xf))) put(row, col, { type: 'string', value: '', text: '', style: xf });
  };
  const formulaText = (rgce: Uint8Array, row: number, col: number, extra?: Uint8Array) => problems.guard('formula', () => decompile(rgce, g.formula, { row, col, extra }), undefined);

  const r = new ByteReader(stream);
  if (!r.has(4, src.offset)) throw new LegacyReadError(`Sheet “${src.name}” starts outside the workbook stream`);
  r.seek(src.offset);
  let depth = 0;
  try {
    for (const rec of biffRecords(r, { continues: true, limit: new StepLimit(MAX_RECORDS) })) {
      const d = rec.data;
      if (rec.type === T.bof) {
        depth++;
        // An embedded chart (or other substream) inside the sheet.
        if (depth > 1) unsupported.add('charts');
        continue;
      }
      if (rec.type === T.eof) {
        if (--depth <= 0) break;
        continue;
      }
      if (depth !== 1) {
        if (depth === 0) throw new LegacyReadError(`Sheet “${src.name}” does not start with a BOF record`);
        continue;
      }
      try {
        switch (rec.type) {
          case T.number:
            need(d, 14);
            put(u16(d, 0), u16(d, 2), numberCell(u16(d, 4), f64(d, 6)));
            break;
          case T.rk:
            need(d, 10);
            put(u16(d, 0), u16(d, 2), numberCell(u16(d, 4), rkValue(u32(d, 6))));
            break;
          case T.mulRk: {
            need(d, 6);
            const row = u16(d, 0);
            const first = u16(d, 2);
            const n = Math.floor((d.length - 6) / 6);
            for (let i = 0; i < n; i++) put(row, first + i, numberCell(u16(d, 4 + i * 6), rkValue(u32(d, 6 + i * 6))));
            break;
          }
          case T.labelSst: {
            need(d, 10);
            const s = g.sst[u32(d, 6)];
            if (s) put(u16(d, 0), u16(d, 2), stringCell(u16(d, 4), s));
            break;
          }
          case T.label:
          case T.rString: {
            const s = readLabel(rec);
            put(u16(d, 0), u16(d, 2), stringCell(u16(d, 4), { text: s }));
            break;
          }
          case T.boolErr:
            need(d, 8);
            put(u16(d, 0), u16(d, 2), boolErrCell(u16(d, 4), d[6]!, d[7] === 1));
            break;
          case T.blank:
            need(d, 6);
            blank(u16(d, 0), u16(d, 2), u16(d, 4));
            break;
          case T.mulBlank: {
            need(d, 6);
            const row = u16(d, 0);
            const first = u16(d, 2);
            const n = Math.floor((d.length - 6) / 2);
            for (let i = 0; i < n; i++) blank(row, first + i, u16(d, 4 + i * 2));
            break;
          }
          case T.formula: {
            need(d, 22);
            const row = u16(d, 0);
            const col = u16(d, 2);
            const xf = u16(d, 4);
            const cce = u16(d, 20);
            checkLength(cce, d.length - 22, 'Formula');
            const rgce = d.subarray(22, 22 + cce);
            const extra = d.subarray(22 + cce);
            const anchor = expAnchor(rgce);
            let text: string | undefined;
            if (anchor) {
              const key = `${anchor.row},${anchor.col}`;
              const list = waiting.get(key);
              if (list) list.push({ row, col });
              else waiting.set(key, [{ row, col }]);
            } else text = formulaText(rgce, row, col, extra);
            let cell: Cell;
            if (u16(d, 12) === 0xffff) {
              const kind = d[6]!;
              if (kind === 0) {
                cell = stringCell(xf, { text: '' }, text);
                stringFor = cell;
              } else if (kind === 1 || kind === 2) cell = boolErrCell(xf, d[8]!, kind === 2, text);
              else cell = stringCell(xf, { text: '' }, text);
            } else cell = numberCell(xf, f64(d, 6), text);
            put(row, col, cell);
            break;
          }
          case T.string: {
            if (!stringFor) break;
            need(d, 3);
            const text = new ContinuedReader({ data: d.subarray(3), continues: rec.continues }).string(u16(d, 0), (d[2]! & 1) === 1);
            const xf = stringFor.style;
            const fresh = stringCell(xf, { text }, stringFor.formula);
            Object.assign(stringFor, fresh);
            stringFor = undefined;
            break;
          }
          case T.shrFmla:
          case T.array: {
            // RefU (6 bytes) then: SHRFMLA reserved + cUse; ARRAY flags + chn. cce follows.
            const at = rec.type === T.shrFmla ? 8 : 12;
            need(d, at + 2);
            const cce = u16(d, at);
            checkLength(cce, d.length - at - 2, 'Shared formula');
            shared.set(`${u16(d, 0)},${d[4]!}`, { rgce: d.subarray(at + 2, at + 2 + cce), extra: d.subarray(at + 2 + cce), relative: rec.type === T.shrFmla });
            break;
          }
          case T.table:
            // A data table's cells keep their values; they have no formula text of their own.
            break;
          case T.row: {
            need(d, 16);
            const row = u16(d, 0);
            if (row >= maxRows) break;
            const height = u16(d, 6) & 0x7fff;
            const flags = u16(d, 12);
            const info: RowInfo = {};
            if (flags & 0x40 || twipsToPx(height) !== sheet.defaultRowHeight) info.height = twipsToPx(height);
            if (flags & 0x20) info.hidden = true;
            if (flags & 0x80) info.style = u16(d, 14) & 0x0fff;
            if (info.height !== undefined || info.hidden || info.style !== undefined) sheet.rows.set(row, info);
            break;
          }
          case T.colInfo: {
            need(d, 10);
            const first = u16(d, 0);
            const last = Math.min(u16(d, 2), MAX_COL);
            const width = u16(d, 4);
            const xf = u16(d, 6);
            const grbit = u16(d, 8);
            const info: ColInfo = { width: widthToPx(width / 256, mdw), hidden: (grbit & 1) !== 0 || width === 0 };
            if (xf !== 15 && styles[xf]) info.style = xf;
            for (let c = first; c <= last; c++) sheet.cols.set(c, info);
            break;
          }
          case T.defColWidth:
            need(d, 2);
            if (!sheet.cols.size) sheet.defaultColWidth = baseWidthToPx(u16(d, 0), mdw);
            break;
          case T.standardWidth:
            need(d, 2);
            sheet.defaultColWidth = widthToPx(u16(d, 0) / 256, mdw);
            break;
          case T.defaultRowHeight: {
            need(d, 4);
            const h = u16(d, 2);
            if (h > 0 && h < 0x8000) sheet.defaultRowHeight = twipsToPx(h);
            break;
          }
          case T.mergedCells: {
            need(d, 2);
            const n = Math.min(u16(d, 0), Math.floor((d.length - 2) / 8));
            for (let i = 0; i < n; i++) {
              const o = 2 + i * 8;
              const range = { r1: u16(d, o), r2: u16(d, o + 2), c1: u16(d, o + 4), c2: Math.min(u16(d, o + 6), MAX_COL) };
              if (range.r2 < range.r1 || range.c2 < range.c1) continue;
              sheet.merges.push(range);
            }
            break;
          }
          case T.window2:
            need(d, 2);
            sheet.showGridLines = (u16(d, 0) & 0x02) !== 0;
            frozen = (u16(d, 0) & 0x08) !== 0;
            sheet.rightToLeft = (u16(d, 0) & 0x40) !== 0;
            break;
          case T.pane:
            need(d, 4);
            pane = { x: u16(d, 0), y: u16(d, 2) };
            break;
          case T.sheetExt:
            // SheetExt (Excel 2002+): the tab colour, an indexed colour.
            if (d.length >= 20) {
              const color = icvColor(g.palette, u32(d, 16) & 0x7f);
              if (color) sheet.tabColor = color;
            }
            break;
          case T.hlink: {
            const link = readHyperlink(d);
            if (link) links.push(link);
            break;
          }
          case T.obj: {
            // FtCmo, the first sub-record: object type and id.
            need(d, 8);
            if (u16(d, 0) === 0x15) {
              const ot = u16(d, 4);
              lastObj = u16(d, 6);
              if (ot === 5) unsupported.add('charts');
              else if (ot === 8) unsupported.add('pictures');
            }
            break;
          }
          case T.txo: {
            // The text of the object before it (a note's text box): characters in the first CONTINUE.
            need(d, 14);
            const cch = u16(d, 10);
            if (cch && rec.continues.length && lastObj >= 0) {
              const tr = new ContinuedReader({ data: rec.continues[0]!, continues: rec.continues.slice(1) });
              const wide = (tr.u8() & 1) === 1;
              noteText.set(lastObj, tr.string(cch, wide));
            }
            break;
          }
          case T.note: {
            need(d, 8);
            const author = d.length > 8 ? problems.guard('note author', () => readString(d, 8, true).text, '') : '';
            comments.push({ row: u16(d, 0), col: u16(d, 2), obj: u16(d, 6), author: author.replace(/\0+$/, '') });
            break;
          }
          case T.condFmt:
            unsupported.add('conditional formatting');
            break;
          case T.dval:
            unsupported.add('data validation');
            break;
        }
      } catch (err) {
        problems.add(`record 0x${rec.type.toString(16)}`, err instanceof Error ? err.message : String(err));
      }
    }
  } catch (err) {
    // The sheet's records end early: show what was read.
    problems.add(`sheet ${src.name}`, err instanceof Error ? err.message : String(err));
  }

  // Shared and array formulas: each waiting cell gets the text, with relative references moved to it.
  for (const [key, cells] of waiting) {
    const f = shared.get(key);
    if (!f) continue;
    for (const { row, col } of cells) {
      const cell = st.cells.get(row)?.get(col);
      if (!cell) continue;
      const text = f.relative ? formulaText(f.rgce, row, col, f.extra) : (formulaText(f.rgce, 0, 0, f.extra) ?? undefined);
      if (text) cell.formula = text;
    }
  }

  if (frozen && pane) {
    sheet.frozenCols = pane.x;
    sheet.frozenRows = pane.y;
  }
  for (const { range, href } of links) {
    for (let row = range.r1; row <= Math.min(range.r2, range.r1 + 10_000); row++) {
      const cells = st.cells.get(row);
      if (!cells) continue;
      for (let col = range.c1; col <= range.c2; col++) {
        const cell = cells.get(col);
        if (cell) cell.link = href;
      }
    }
  }
  sheet.comments = comments
    .map((c): SheetComment => ({ row: c.row, col: c.col, threaded: false, thread: [c.author ? { author: c.author, text: noteText.get(c.obj) ?? '' } : { text: noteText.get(c.obj) ?? '' }] }))
    .sort((a, b) => a.row - b.row || a.col - b.col);

  let { rowCount, colCount } = st;
  for (const m of sheet.merges) {
    rowCount = Math.max(rowCount, m.r2 + 1);
    colCount = Math.max(colCount, m.c2 + 1);
  }
  for (const c of sheet.comments) {
    rowCount = Math.max(rowCount, c.row + 1);
    colCount = Math.max(colCount, c.col + 1);
  }
  sheet.rowCount = Math.min(rowCount, maxRows);
  sheet.colCount = colCount;
  sheet.cells = packCells(st.cells);
  sheet.unsupported = [...unsupported];
  return sheet;
}

/** LABEL / RSTRING: row, column, XF, then an XLUnicodeString (which may run into CONTINUE records). */
function readLabel(rec: BiffRecord): string {
  const d = rec.data;
  need(d, 9);
  return new ContinuedReader({ data: d.subarray(9), continues: rec.continues }).string(u16(d, 6), (d[8]! & 1) === 1);
}

const URL_MONIKER = 'e0c9ea79f9bace118c8200aa004ba90b';
const FILE_MONIKER = '0303000000000000c000000000000046';
const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');

/** HLINK (MS-XLS 2.4.140 with MS-OSHARED 2.3.7 Hyperlink Object): the cells and where they link to. */
export function readHyperlink(d: Uint8Array): { range: MergeRange; href: string } | undefined {
  const r = new ByteReader(d);
  const range = { r1: r.u16(), r2: r.u16(), c1: r.u16(), c2: Math.min(r.u16(), MAX_COL) };
  r.skip(16); // hlinkClsid
  r.skip(4); // streamVersion
  const flags = r.u32();
  /** HyperlinkString: a character count (including the NUL) and UTF-16 characters. */
  const hstr = () => {
    const n = r.u32();
    checkLength(n * 2, r.remaining, 'Hyperlink string');
    return decodeUtf16le(r.read(n * 2)).replace(/\0.*$/s, '');
  };
  if (flags & 0x10) hstr(); // display name
  if (flags & 0x80) hstr(); // target frame
  let target: string | undefined;
  if (flags & 0x01) {
    if (flags & 0x100) target = hstr();
    else {
      const clsid = hex(r.read(16));
      if (clsid === URL_MONIKER) {
        const n = r.u32();
        checkLength(n, r.remaining, 'URL moniker');
        target = decodeUtf16le(r.read(n)).replace(/\0.*$/s, '');
      } else if (clsid === FILE_MONIKER) {
        const up = r.u16();
        const ansiLength = r.u32();
        checkLength(ansiLength, r.remaining, 'File moniker');
        let path = decodeLatin1(r.read(ansiLength)).replace(/\0.*$/s, '');
        r.skip(24);
        const unicodeSize = r.u32();
        if (unicodeSize > 0) {
          const bytes = checkLength(r.u32(), r.remaining, 'File moniker path');
          r.skip(2);
          path = decodeUtf16le(r.read(bytes));
        }
        target = '../'.repeat(up) + path.replace(/\\/g, '/');
      } else return undefined;
    }
  }
  const location = flags & 0x08 ? hstr() : undefined;
  const href = safeHref(target ? target + (location ? `#${location}` : '') : location ? `#${location}` : undefined);
  return href && range.r2 >= range.r1 && range.c2 >= range.c1 ? { range, href } : undefined;
}
