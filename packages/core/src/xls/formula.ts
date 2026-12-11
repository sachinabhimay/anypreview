/**
 * BIFF8 parsed formulas (MS-XLS 2.2.2, Rgce) → formula text as Excel shows it in the formula bar,
 * without the leading `=`. Used for cells (the cached result is what the cell shows; this is only
 * the text) and for defined names. A token this reader does not know ends the decompile with
 * `undefined`: the cell still shows its value.
 */
import { LegacyReadError } from '../legacy/reader';
import { decodeLatin1, decodeUtf16le } from '../legacy/strings';
import { quoteSheetName } from '../xlsx/names';

/**
 * Built-in functions by Ftab index (MS-XLS 2.5.198.17). `NAME/n` takes exactly n arguments (PtgFunc);
 * a bare NAME takes a variable count (PtgFuncVar carries it). Empty slots are unused indexes.
 */
const FTAB = (
  'COUNT IF ISNA/1 ISERROR/1 SUM AVERAGE MIN MAX ROW COLUMN NA/0 NPV STDEV DOLLAR FIXED SIN/1 COS/1 TAN/1 ATAN/1 PI/0 SQRT/1 EXP/1 LN/1 LOG10/1 ABS/1 INT/1 SIGN/1 ROUND/2 LOOKUP ' +
  'INDEX REPT/2 MID/3 LEN/1 VALUE/1 TRUE/0 FALSE/0 AND OR NOT/1 MOD/2 DCOUNT/3 DSUM/3 DAVERAGE/3 DMIN/3 DMAX/3 DSTDEV/3 VAR DVAR/3 TEXT/2 LINEST TREND LOGEST GROWTH GOTO HALT RETURN PV FV NPER ' +
  'PMT RATE MIRR/3 IRR RAND/0 MATCH DATE/3 TIME/3 DAY/1 MONTH/1 YEAR/1 WEEKDAY HOUR/1 MINUTE/1 SECOND/1 NOW/0 AREAS/1 ROWS/1 COLUMNS/1 OFFSET ABSREF RELREF ARGUMENT SEARCH TRANSPOSE/1 ERROR STEP ' +
  'TYPE/1 ECHO SET.NAME CALLER DEREF WINDOWS SERIES DOCUMENTS ACTIVE.CELL SELECTION RESULT ATAN2/2 ASIN/1 ACOS/1 CHOOSE HLOOKUP VLOOKUP LINKS INPUT ISREF/1 GET.FORMULA GET.NAME SET.VALUE LOG ' +
  'EXEC CHAR/1 LOWER/1 UPPER/1 PROPER/1 LEFT RIGHT EXACT/2 TRIM/1 REPLACE/4 SUBSTITUTE CODE/1 NAMES DIRECTORY FIND CELL ISERR/1 ISTEXT/1 ISNUMBER/1 ISBLANK/1 T/1 N/1 FOPEN FCLOSE FSIZE FREADLN ' +
  'FREAD FWRITELN FWRITE FPOS DATEVALUE/1 TIMEVALUE/1 SLN/3 SYD/4 DDB GET.DEF REFTEXT TEXTREF INDIRECT REGISTER CALL ADD.BAR ADD.MENU ADD.COMMAND ENABLE.COMMAND CHECK.COMMAND RENAME.COMMAND ' +
  'SHOW.BAR DELETE.MENU DELETE.COMMAND GET.CHART.ITEM DIALOG.BOX CLEAN/1 MDETERM/1 MINVERSE/1 MMULT/2 FILES IPMT PPMT COUNTA CANCEL.KEY FOR WHILE BREAK NEXT INITIATE REQUEST POKE EXECUTE ' +
  'TERMINATE RESTART HELP GET.BAR PRODUCT FACT/1 GET.CELL GET.WORKSPACE GET.WINDOW GET.DOCUMENT DPRODUCT/3 ISNONTEXT/1 GET.NOTE NOTE STDEVP VARP DSTDEVP/3 DVARP/3 TRUNC ISLOGICAL/1 DCOUNTA/3 ' +
  'DELETE.BAR UNREGISTER - - USDOLLAR FINDB SEARCHB REPLACEB/4 LEFTB RIGHTB MIDB/3 LENB/1 ROUNDUP/2 ROUNDDOWN/2 ASC/1 DBCS/1 RANK - - ADDRESS DAYS360 TODAY/0 VDB - - - - MEDIAN SUMPRODUCT ' +
  'SINH/1 COSH/1 TANH/1 ASINH/1 ACOSH/1 ATANH/1 DGET/3 CREATE.OBJECT VOLATILE LAST.ERROR CUSTOM.UNDO CUSTOM.REPEAT FORMULA.CONVERT GET.LINK.INFO TEXT.BOX INFO/1 GROUP GET.OBJECT DB PAUSE - - ' +
  'RESUME FREQUENCY/2 ADD.TOOLBAR DELETE.TOOLBAR - RESET.TOOLBAR EVALUATE GET.TOOLBAR GET.TOOL SPELLING.CHECK ERROR.TYPE/1 APP.TITLE WINDOW.TITLE SAVE.TOOLBAR ENABLE.TOOL PRESS.TOOL ' +
  'REGISTER.ID GET.WORKBOOK AVEDEV BETADIST GAMMALN/1 BETAINV BINOMDIST/4 CHIDIST/2 CHIINV/2 COMBIN/2 CONFIDENCE/3 CRITBINOM/3 EVEN/1 EXPONDIST/3 FDIST/3 FINV/3 FISHER/1 FISHERINV/1 FLOOR/2 ' +
  'GAMMADIST/4 GAMMAINV/3 CEILING/2 HYPGEOMDIST/4 LOGNORMDIST/3 LOGINV/3 NEGBINOMDIST/3 NORMDIST/4 NORMSDIST/1 NORMINV/3 NORMSINV/1 STANDARDIZE/3 ODD/1 PERMUT/2 POISSON/3 TDIST/3 WEIBULL/4 ' +
  'SUMXMY2/2 SUMX2MY2/2 SUMX2PY2/2 CHITEST/2 CORREL/2 COVAR/2 FORECAST/3 FTEST/2 INTERCEPT/2 PEARSON/2 RSQ/2 STEYX/2 SLOPE/2 TTEST/4 PROB DEVSQ GEOMEAN HARMEAN SUMSQ KURT SKEW ZTEST LARGE/2 ' +
  'SMALL/2 QUARTILE/2 PERCENTILE/2 PERCENTRANK MODE TRIMMEAN/2 TINV/2 - MOVIE.COMMAND GET.MOVIE CONCATENATE POWER/2 PIVOT.ADD.DATA GET.PIVOT.TABLE GET.PIVOT.FIELD GET.PIVOT.ITEM RADIANS/1 ' +
  'DEGREES/1 SUBTOTAL SUMIF COUNTIF/2 COUNTBLANK/1 SCENARIO.GET OPTIONS.LISTS.GET ISPMT/4 DATEDIF/3 DATESTRING/1 NUMBERSTRING/2 ROMAN OPEN.DIALOG SAVE.DIALOG VIEW.GET GETPIVOTDATA HYPERLINK ' +
  'PHONETIC/1 AVERAGEA MAXA MINA STDEVPA VARPA STDEVA VARA BAHTTEXT/1'
).split(' ');

/** Index 255 calls a function named by its first argument (add-ins and Excel 2007+ functions). */
const FTAB_USER = 255;

const ERRORS: Record<number, string> = { 0x00: '#NULL!', 0x07: '#DIV/0!', 0x0f: '#VALUE!', 0x17: '#REF!', 0x1d: '#NAME?', 0x24: '#NUM!', 0x2a: '#N/A' };
export const errorText = (code: number) => ERRORS[code] ?? '#N/A';

const BINARY: Record<number, string> = {
  0x03: '+',
  0x04: '-',
  0x05: '*',
  0x06: '/',
  0x07: '^',
  0x08: '&',
  0x09: '<',
  0x0a: '<=',
  0x0b: '=',
  0x0c: '>=',
  0x0d: '>',
  0x0e: '<>',
  0x0f: ' ',
  0x10: ',',
  0x11: ':',
};

/** What a formula's names and 3-D references point at, from the workbook globals. */
export interface FormulaContext {
  /** Sheet names in BOUNDSHEET order (the `itab` of 3-D references). */
  sheetNames: string[];
  /** Names from the NAME records, 1-based in the file (`names[0]` is the first). */
  names: string[];
  /** EXTERNSHEET entries: supporting link, first and last sheet. */
  xti: Array<{ book: number; first: number; last: number }>;
  /** SUPBOOK records: this workbook (`self`), an add-in, or another workbook with its sheets. */
  books: Array<{ kind: 'self' | 'addin' | 'external'; path?: string; sheets: string[]; names: string[] }>;
}

const col = (c: number) => {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** A cell end: `$A$1` with $ where the reference is absolute. */
function cellRef(row: number, column: number, rowRel: boolean, colRel: boolean): string {
  return `${colRel ? '' : '$'}${col(column)}${rowRel ? '' : '$'}${row + 1}`;
}

class Bytes {
  pos = 0;
  constructor(
    readonly d: Uint8Array,
    readonly end = d.length,
  ) {}
  need(n: number) {
    if (this.pos + n > this.end) throw new LegacyReadError('Formula ends early');
  }
  u8() {
    this.need(1);
    return this.d[this.pos++]!;
  }
  u16() {
    this.need(2);
    const v = this.d[this.pos]! | (this.d[this.pos + 1]! << 8);
    this.pos += 2;
    return v;
  }
  i16() {
    const v = this.u16();
    return v >= 0x8000 ? v - 0x10000 : v;
  }
  u32() {
    const v = this.u16();
    return v + this.u16() * 0x10000;
  }
  f64() {
    this.need(8);
    const v = new DataView(this.d.buffer, this.d.byteOffset + this.pos, 8).getFloat64(0, true);
    this.pos += 8;
    return v;
  }
  skip(n: number) {
    this.need(n);
    this.pos += n;
  }
  /** XLUnicodeString with an 8-bit (`ShortXLUnicodeString`) or 16-bit length. */
  string(wideCount: boolean) {
    const cch = wideCount ? this.u16() : this.u8();
    const wide = (this.u8() & 1) === 1;
    const n = wide ? cch * 2 : cch;
    this.need(n);
    const bytes = this.d.subarray(this.pos, this.pos + n);
    this.pos += n;
    return wide ? decodeUtf16le(bytes) : decodeLatin1(bytes);
  }
}

const formatNumber = (n: number) => (Number.isInteger(n) ? String(n) : String(n).replace('e+', 'E+').replace('e-', 'E-'));
const quoteString = (s: string) => `"${s.replace(/"/g, '""')}"`;

export interface DecompileOptions {
  /** The cell the formula belongs to: relative references in shared formulas (PtgRefN) are counted from it. */
  row?: number;
  col?: number;
  /** Bytes after the tokens (RgbExtra): array constants. */
  extra?: Uint8Array;
}

/**
 * Formula text for the tokens `rgce`. Returns undefined for a token it doesn't know (macro sheets'
 * extended tokens) rather than guessing; throws `LegacyReadError` for tokens that run off the end.
 */
export function decompile(rgce: Uint8Array, ctx: FormulaContext, opts: DecompileOptions = {}): string | undefined {
  const r = new Bytes(rgce);
  const extra = opts.extra ? new Bytes(opts.extra) : undefined;
  const stack: string[] = [];
  const pop = () => {
    const v = stack.pop();
    if (v === undefined) throw new LegacyReadError('Formula stack underflow');
    return v;
  };
  const popArgs = (n: number) => {
    if (n > stack.length) throw new LegacyReadError('Formula stack underflow');
    return stack.splice(stack.length - n, n);
  };
  const baseRow = opts.row ?? 0;
  const baseCol = opts.col ?? 0;
  /** RgceLoc: row (16 bits) and column (14 bits) with relative flags in the column's top bits. */
  const loc = (relative: boolean) => {
    let row = r.u16();
    const c = r.u16();
    const rowRel = (c & 0x8000) !== 0;
    const colRel = (c & 0x4000) !== 0;
    let column = c & 0x3fff;
    if (relative) {
      // RgceLocRel: offsets from the cell, the row's 16 bits and the column's low 8 bits signed.
      if (rowRel) row = (baseRow + (row >= 0x8000 ? row - 0x10000 : row) + 0x10000) % 0x10000;
      if (colRel) column = (baseCol + ((column & 0xff) >= 0x80 ? (column & 0xff) - 0x100 : column & 0xff) + 0x100) % 0x100;
    }
    return { row, column, rowRel, colRel };
  };
  const area = (relative: boolean) => {
    let r1 = r.u16();
    let r2 = r.u16();
    const c1 = r.u16();
    const c2 = r.u16();
    let col1 = c1 & 0x3fff;
    let col2 = c2 & 0x3fff;
    const rel = (c: number) => ({ row: (c & 0x8000) !== 0, col: (c & 0x4000) !== 0 });
    const a = rel(c1);
    const b = rel(c2);
    if (relative) {
      const sr = (v: number) => (v >= 0x8000 ? v - 0x10000 : v);
      const sc = (v: number) => ((v & 0xff) >= 0x80 ? (v & 0xff) - 0x100 : v & 0xff);
      if (a.row) r1 = (baseRow + sr(r1) + 0x10000) % 0x10000;
      if (b.row) r2 = (baseRow + sr(r2) + 0x10000) % 0x10000;
      if (a.col) col1 = (baseCol + sc(col1) + 0x100) % 0x100;
      if (b.col) col2 = (baseCol + sc(col2) + 0x100) % 0x100;
    }
    // Whole columns and whole rows are written as A:B and 1:3.
    if (r1 === 0 && r2 === 0xffff) return `${a.col ? '' : '$'}${col(col1)}:${b.col ? '' : '$'}${col(col2)}`;
    if (col1 === 0 && col2 === 0xff) return `${a.row ? '' : '$'}${r1 + 1}:${b.row ? '' : '$'}${r2 + 1}`;
    const first = cellRef(r1, col1, a.row, a.col);
    const last = cellRef(r2, col2, b.row, b.col);
    return first === last ? first : `${first}:${last}`;
  };
  /** The sheet prefix of a 3-D reference (`Sheet1!`, `'Sheet 1:Sheet 3'!`, `[1]Data!`). */
  const sheetPrefix = (ixti: number): string | undefined => {
    const x = ctx.xti[ixti];
    const book = x && ctx.books[x.book];
    if (!x || !book) return undefined;
    if (book.kind === 'addin') return '';
    const names = book.kind === 'self' ? ctx.sheetNames : book.sheets;
    if (x.first === 0xfffe) return book.kind === 'self' ? '' : `[${book.path ?? ''}]`;
    const first = names[x.first];
    const last = names[x.last];
    if (first === undefined) return undefined;
    let sheets = last !== undefined && x.last !== x.first ? `${first}:${last}` : first;
    if (book.kind === 'external') sheets = `[${book.path ?? ''}]${sheets}`;
    return `${quoteSheetName(sheets)}!`;
  };
  const nameX = (ixti: number, index: number): string => {
    const x = ctx.xti[ixti];
    const book = x && ctx.books[x.book];
    if (book?.kind === 'self') return ctx.names[index - 1] ?? '#NAME?';
    return book?.names[index - 1]?.replace(/^_xlfn\./, '') ?? '#NAME?';
  };
  const arrayConstant = (): string => {
    if (!extra) throw new LegacyReadError('Array constant without its values');
    const cols = extra.u8() + 1;
    const rows = extra.u16() + 1;
    const out: string[] = [];
    for (let i = 0; i < rows; i++) {
      const row: string[] = [];
      for (let j = 0; j < cols; j++) {
        const type = extra.u8();
        if (type === 0x01) row.push(formatNumber(extra.f64()));
        else if (type === 0x02) row.push(quoteString(extra.string(true)));
        else if (type === 0x04) {
          row.push(extra.u8() ? 'TRUE' : 'FALSE');
          extra.skip(7);
        } else if (type === 0x10) {
          row.push(errorText(extra.u8()));
          extra.skip(7);
        } else {
          extra.skip(8);
          row.push('');
        }
      }
      out.push(row.join(','));
    }
    return `{${out.join(';')}}`;
  };
  const call = (index: number, argc: number) => {
    if (index === FTAB_USER) {
      const args = popArgs(argc);
      const name = args.shift() ?? '';
      return `${name}(${args.join(',')})`;
    }
    const entry = FTAB[index];
    if (!entry || entry === '-') return undefined;
    const name = entry.split('/')[0]!;
    return `${name}(${popArgs(argc).join(',')})`;
  };

  while (r.pos < r.end) {
    const ptg = r.u8();
    if (BINARY[ptg] !== undefined) {
      const b = pop();
      const a = pop();
      stack.push(`${a}${BINARY[ptg]}${b}`);
      continue;
    }
    switch (ptg) {
      case 0x01: // PtgExp: the shared or array formula's anchor; resolved by the caller.
      case 0x02: // PtgTbl: a data table
        return undefined;
      case 0x12:
        stack.push(`+${pop()}`);
        continue;
      case 0x13:
        stack.push(`-${pop()}`);
        continue;
      case 0x14:
        stack.push(`${pop()}%`);
        continue;
      case 0x15:
        stack.push(`(${pop()})`);
        continue;
      case 0x16:
        stack.push('');
        continue;
      case 0x17:
        stack.push(quoteString(r.string(false)));
        continue;
      case 0x19: {
        // PtgAttr: SUM of one argument is written as an attribute; the others only steer evaluation.
        const flags = r.u8();
        const w = r.u16();
        if (flags & 0x04) r.skip((w + 1) * 2);
        if (flags & 0x10) stack.push(`SUM(${pop()})`);
        continue;
      }
      case 0x1c:
        stack.push(errorText(r.u8()));
        continue;
      case 0x1d:
        stack.push(r.u8() ? 'TRUE' : 'FALSE');
        continue;
      case 0x1e:
        stack.push(String(r.u16()));
        continue;
      case 0x1f:
        stack.push(formatNumber(r.f64()));
        continue;
    }
    if (ptg < 0x20 || ptg >= 0x80) return undefined;
    // Operand classes (reference, value, array) share one token: 0x20 | low five bits.
    switch ((ptg & 0x1f) | 0x20) {
      case 0x20:
        r.skip(7);
        stack.push(arrayConstant());
        break;
      case 0x21: {
        const index = r.u16();
        const entry = FTAB[index];
        const fixed = entry?.includes('/') ? Number(entry.split('/')[1]) : undefined;
        if (fixed === undefined) return undefined;
        const text = call(index, fixed);
        if (text === undefined) return undefined;
        stack.push(text);
        break;
      }
      case 0x22: {
        const argc = r.u8() & 0x7f;
        const index = r.u16() & 0x7fff;
        const text = call(index, argc);
        if (text === undefined) return undefined;
        stack.push(text);
        break;
      }
      case 0x23:
        stack.push(ctx.names[r.u32() - 1] ?? '#NAME?');
        break;
      case 0x24:
      case 0x2c: {
        const l = loc(ptg % 0x20 === 0x0c);
        stack.push(cellRef(l.row, l.column, l.rowRel, l.colRel));
        break;
      }
      case 0x25:
      case 0x2d:
        stack.push(area((ptg & 0x1f) === 0x0d));
        break;
      case 0x26: // PtgMemArea and friends: the sub-expression's tokens follow and draw the text.
      case 0x27:
      case 0x28:
        r.skip(6);
        break;
      case 0x29:
        r.skip(2);
        break;
      case 0x2a:
        r.skip(4);
        stack.push('#REF!');
        break;
      case 0x2b:
        r.skip(8);
        stack.push('#REF!');
        break;
      case 0x39: {
        const ixti = r.u16();
        const index = r.u16();
        r.skip(2);
        stack.push(nameX(ixti, index));
        break;
      }
      case 0x3a: {
        const prefix = sheetPrefix(r.u16());
        const l = loc(false);
        stack.push(prefix === undefined ? '#REF!' : `${prefix}${cellRef(l.row, l.column, l.rowRel, l.colRel)}`);
        break;
      }
      case 0x3b: {
        const prefix = sheetPrefix(r.u16());
        const a = area(false);
        stack.push(prefix === undefined ? '#REF!' : `${prefix}${a}`);
        break;
      }
      case 0x3c:
      case 0x3d: {
        const prefix = sheetPrefix(r.u16());
        r.skip((ptg & 0x1f) === 0x1c ? 4 : 8);
        stack.push(`${prefix ?? ''}#REF!`);
        break;
      }
      default:
        return undefined;
    }
  }
  if (stack.length !== 1) return stack.length === 0 ? undefined : stack.join(',');
  return stack[0];
}

/** The rows and column a PtgExp points at (the shared or array formula's first cell). */
export function expAnchor(rgce: Uint8Array): { row: number; col: number } | undefined {
  if (rgce.length < 5 || rgce[0] !== 0x01) return undefined;
  return { row: rgce[1]! | (rgce[2]! << 8), col: rgce[3]! | (rgce[4]! << 8) };
}
