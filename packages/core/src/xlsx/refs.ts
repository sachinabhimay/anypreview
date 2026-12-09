/**
 * Cell references in Excel formulas, found without parsing the whole formula: the reference shifter
 * behind inserting and deleting rows and columns (XE1), and the translator that expands shared
 * formulas. Everything that is not a reference (strings, numbers, function and defined names,
 * structured references, array constants) is kept exactly as written.
 *
 * Coordinates are 0-based throughout, as in the rest of the model.
 */

export const MAX_ROWS = 1_048_576;
export const MAX_COLS = 16_384;

export type Axis = 'row' | 'col';

/** Rows or columns inserted (`delta > 0`, before `at`) or deleted (`delta < 0`, from `at`). */
export interface AxisShift {
  axis: Axis;
  at: number;
  delta: number;
}

const maxOf = (axis: Axis) => (axis === 'row' ? MAX_ROWS : MAX_COLS);

/** Where row or column `i` goes; undefined when it is deleted or pushed off the sheet. */
export function shiftIndex(i: number, s: AxisShift): number | undefined {
  if (s.delta > 0) {
    if (i < s.at) return i;
    return i + s.delta < maxOf(s.axis) ? i + s.delta : undefined;
  }
  const n = -s.delta;
  if (i < s.at) return i;
  return i < s.at + n ? undefined : i - n;
}

/**
 * Where the span `a..b` goes, as Excel moves ranges: a span grows when rows are inserted inside it
 * (after its first row) and shrinks when some of its rows are deleted; it is gone (undefined) when
 * all of them are, or when it is pushed off the sheet.
 */
export function shiftSpan(a: number, b: number, s: AxisShift): [number, number] | undefined {
  const max = maxOf(s.axis);
  if (s.delta > 0) {
    const a2 = a >= s.at ? a + s.delta : a;
    const b2 = b >= s.at ? b + s.delta : b;
    return a2 >= max ? undefined : [a2, Math.min(b2, max - 1)];
  }
  const n = -s.delta;
  const end = s.at + n - 1;
  if (a >= s.at && b <= end) return undefined;
  const a2 = a < s.at ? a : a > end ? a - n : s.at;
  const b2 = b < s.at ? b : b > end ? b - n : s.at - 1;
  return [a2, b2];
}

/** Where a position (a drawing anchor) goes: one inside deleted rows moves to where they were. */
export function shiftPosition(i: number, s: AxisShift): number {
  if (s.delta > 0) return i < s.at ? i : Math.min(i + s.delta, maxOf(s.axis) - 1);
  const n = -s.delta;
  return i < s.at ? i : i < s.at + n ? s.at : i - n;
}

// ---- reference text ----

interface Part {
  abs: boolean;
  /** 0-based. */
  n: number;
}

export type ParsedRef =
  | { kind: 'area'; c1: Part; r1: Part; c2?: Part; r2?: Part }
  | { kind: 'cols'; c1: Part; c2: Part }
  | { kind: 'rows'; r1: Part; r2: Part };

const REF = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?::(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7}))?|(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})|(\$?)(\d{1,7}):(\$?)(\d{1,7})/y;

const colNumber = (letters: string) => {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};
const colText = (index: number) => {
  let s = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** A reference at `src[at]`, with its length; undefined when there is none (or it is out of the sheet). */
function matchRef(src: string, at: number): { ref: ParsedRef; length: number } | undefined {
  REF.lastIndex = at;
  const m = REF.exec(src);
  if (!m) return undefined;
  const end = at + m[0].length;
  // Not part of a longer name or a function (LOG10(, A1B), nor a sheet prefix.
  if (/[\w.([!\\?¡-￿]/.test(src[end] ?? '')) return undefined;
  const col = (abs: string, l: string): Part => ({ abs: abs === '$', n: colNumber(l) });
  const row = (abs: string, d: string): Part => ({ abs: abs === '$', n: Number(d) - 1 });
  let ref: ParsedRef;
  if (m[2]) ref = { kind: 'area', c1: col(m[1]!, m[2]), r1: row(m[3]!, m[4]!), ...(m[6] ? { c2: col(m[5]!, m[6]), r2: row(m[7]!, m[8]!) } : {}) };
  else if (m[10]) ref = { kind: 'cols', c1: col(m[9]!, m[10]), c2: col(m[11]!, m[12]!) };
  else ref = { kind: 'rows', r1: row(m[13]!, m[14]!), r2: row(m[15]!, m[16]!) };
  const cols = ref.kind === 'rows' ? [] : [ref.c1, ref.c2].filter((p): p is Part => !!p);
  const rows = ref.kind === 'cols' ? [] : [ref.r1, ref.r2].filter((p): p is Part => !!p);
  if (cols.some((p) => p.n >= MAX_COLS) || rows.some((p) => p.n < 0 || p.n >= MAX_ROWS)) return undefined;
  return { ref, length: m[0].length };
}

const partText = (p: Part, axis: Axis) => `${p.abs ? '$' : ''}${axis === 'col' ? colText(p.n) : p.n + 1}`;

/** A reference written back ("$A$1", "B2:C9", "A:C", "3:5"). */
export function formatRef(ref: ParsedRef): string {
  if (ref.kind === 'cols') return `${partText(ref.c1, 'col')}:${partText(ref.c2, 'col')}`;
  if (ref.kind === 'rows') return `${partText(ref.r1, 'row')}:${partText(ref.r2, 'row')}`;
  const a = `${partText(ref.c1, 'col')}${partText(ref.r1, 'row')}`;
  return ref.c2 && ref.r2 ? `${a}:${partText(ref.c2, 'col')}${partText(ref.r2, 'row')}` : a;
}

/** "B2", "$A$1:C9", "A:A" or "3:5" on its own; undefined when it is not one. */
export function parseRef(text: string): ParsedRef | undefined {
  const m = matchRef(text, 0);
  return m && m.length === text.length ? m.ref : undefined;
}

/** A reference moved by a row or column shift; undefined when it is deleted. */
export function shiftRef(ref: ParsedRef, s: AxisShift): ParsedRef | undefined {
  const span = (p1: Part, p2: Part): [Part, Part] | undefined => {
    const lo = Math.min(p1.n, p2.n);
    const hi = Math.max(p1.n, p2.n);
    const r = shiftSpan(lo, hi, s);
    if (!r) return undefined;
    // Keep each end's $ where it was (ends written high-to-low are written back low-to-high).
    const [first, second] = p1.n <= p2.n ? [p1, p2] : [p2, p1];
    return [{ abs: first.abs, n: r[0] }, { abs: second.abs, n: r[1] }];
  };
  if (s.axis === 'row') {
    if (ref.kind === 'cols') return ref;
    if (ref.kind === 'rows') {
      const r = span(ref.r1, ref.r2);
      return r && { kind: 'rows', r1: r[0], r2: r[1] };
    }
    if (!ref.r2) {
      const n = shiftIndex(ref.r1.n, s);
      return n === undefined ? undefined : { ...ref, r1: { ...ref.r1, n } };
    }
    const r = span(ref.r1, ref.r2);
    if (!r) return undefined;
    const [c1, c2] = ref.r1.n <= ref.r2.n ? [ref.c1, ref.c2!] : [ref.c2!, ref.c1];
    return { kind: 'area', c1, r1: r[0], c2, r2: r[1] };
  }
  if (ref.kind === 'rows') return ref;
  if (ref.kind === 'cols') {
    const c = span(ref.c1, ref.c2);
    return c && { kind: 'cols', c1: c[0], c2: c[1] };
  }
  if (!ref.c2) {
    const n = shiftIndex(ref.c1.n, s);
    return n === undefined ? undefined : { ...ref, c1: { ...ref.c1, n } };
  }
  const c = span(ref.c1, ref.c2);
  if (!c) return undefined;
  const [r1, r2] = ref.c1.n <= ref.c2.n ? [ref.r1, ref.r2!] : [ref.r2!, ref.r1];
  return { kind: 'area', c1: c[0], r1, c2: c[1], r2 };
}

/** A reference copied `dr` rows and `dc` columns away: its relative parts move. Undefined off the sheet. */
export function translateRef(ref: ParsedRef, dr: number, dc: number): ParsedRef | undefined {
  const move = (p: Part | undefined, d: number, max: number): Part | undefined | null => {
    if (!p) return undefined;
    if (p.abs) return p;
    const n = p.n + d;
    return n < 0 || n >= max ? null : { abs: false, n };
  };
  const c1 = ref.kind === 'rows' ? undefined : move(ref.c1, dc, MAX_COLS);
  const c2 = ref.kind === 'rows' ? undefined : move(ref.c2, dc, MAX_COLS);
  const r1 = ref.kind === 'cols' ? undefined : move(ref.r1, dr, MAX_ROWS);
  const r2 = ref.kind === 'cols' ? undefined : move(ref.r2, dr, MAX_ROWS);
  if (c1 === null || c2 === null || r1 === null || r2 === null) return undefined;
  if (ref.kind === 'cols') return { kind: 'cols', c1: c1!, c2: c2! };
  if (ref.kind === 'rows') return { kind: 'rows', r1: r1!, r2: r2! };
  return { kind: 'area', c1: c1!, r1: r1!, ...(c2 && r2 ? { c2, r2 } : {}) };
}

// ---- references in formulas ----

/** A reference found in a formula. */
export interface FormulaRef {
  /** Where it starts (its sheet prefix included) and ends in the formula. */
  start: number;
  end: number;
  /** The sheet or sheets (a 3-D reference) it names; undefined: the formula's own sheet. */
  sheets?: [string] | [string, string];
  /** It points into another workbook (`[1]Sheet1!A1`): never changed. */
  external: boolean;
  ref: ParsedRef;
}

const IDENT_START = /[A-Za-z_\\¡-￿]/;
const IDENT = /[\w.\\?¡-￿]+/y;
/** Characters of an unquoted name after its first (letters, digits, _ and ., and non-ASCII). */
const isNameChar = (ch: string | undefined) => ch !== undefined && /[\w.\u00A1-\uFFFF]/.test(ch);

/**
 * An unquoted sheet prefix at `at` ("Sheet1!" or "Jan:Mar!"): the names and where the reference
 * after the "!" starts. Scanned by hand, in one pass, so long names cannot make it slow.
 */
function sheetPrefix(src: string, at: number): { names: [string] | [string, string]; end: number } | undefined {
  const name = (from: number) => {
    if (!IDENT_START.test(src[from] ?? '')) return undefined;
    let j = from + 1;
    while (isNameChar(src[j])) j++;
    return j;
  };
  const a = name(at);
  if (a === undefined) return undefined;
  if (src[a] === '!') return { names: [src.slice(at, a)], end: a + 1 };
  if (src[a] !== ':') return undefined;
  const b = name(a + 1);
  if (b === undefined || src[b] !== '!') return undefined;
  return { names: [src.slice(at, a), src.slice(a + 1, b)], end: b + 1 };
}
const NUMBER = /\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?/y;
const ERROR = /#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!|FIELD!|BLOCKED!|CONNECT!|BUSY!|UNKNOWN!)/iy;

const sticky = (re: RegExp, src: string, at: number) => {
  re.lastIndex = at;
  return re.exec(src);
};

/** Every reference in a formula (written without the leading "="), in order. */
export function scanFormulaRefs(formula: string): FormulaRef[] {
  const out: FormulaRef[] = [];
  const src = formula;
  let i = 0;
  let external = false;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '"') {
      // A string; "" inside is a quote.
      i++;
      while (i < src.length) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') i += 2;
          else break;
        } else i++;
      }
      i++;
      continue;
    }
    if (ch === '{') {
      // An array constant: only literals inside.
      i++;
      while (i < src.length && src[i] !== '}') {
        if (src[i] === '"') {
          i++;
          while (i < src.length && !(src[i] === '"' && src[i + 1] !== '"')) i += src[i] === '"' ? 2 : 1;
        }
        i++;
      }
      i++;
      continue;
    }
    if (ch === '[') {
      const ext = sticky(/\[\d+\]/y, src, i);
      if (ext) {
        external = true;
        i += ext[0].length;
        continue;
      }
      // A structured reference (Table1[[#This Row],[Amount]]): skip it whole.
      let depth = 0;
      do {
        if (src[i] === "'") i++; // an escaped character in a column name
        else if (src[i] === '[') depth++;
        else if (src[i] === ']') depth--;
        i++;
      } while (i < src.length && depth > 0);
      continue;
    }
    if (ch === '#') {
      const err = sticky(ERROR, src, i);
      i += err ? err[0].length : 1;
      external = false;
      continue;
    }
    if (ch === "'") {
      // A quoted sheet name: 'My sheet'!A1, 'Jan:Mar'!B2, '[1]Data'!C3.
      let j = i + 1;
      let name = '';
      while (j < src.length) {
        if (src[j] === "'") {
          if (src[j + 1] === "'") {
            name += "'";
            j += 2;
            continue;
          }
          break;
        }
        name += src[j++];
      }
      j++;
      if (src[j] !== '!') {
        i = j;
        continue;
      }
      const isExternal = external || /^\[[^\]]*\]/.test(name);
      const sheetNames = name.replace(/^\[[^\]]*\]/, '').split(':');
      const m = matchRef(src, j + 1);
      if (m) {
        out.push({ start: i, end: j + 1 + m.length, sheets: sheetNames.length > 1 ? [sheetNames[0]!, sheetNames[1]!] : [sheetNames[0]!], external: isExternal, ref: m.ref });
        i = j + 1 + m.length;
      } else i = j + 1;
      external = false;
      continue;
    }
    if (ch === '$' || IDENT_START.test(ch) || /\d/.test(ch)) {
      const start = i;
      if (!/\d/.test(ch) && ch !== '$') {
        const sheet = sheetPrefix(src, i);
        if (sheet) {
          const after = sheet.end;
          const m = matchRef(src, after);
          if (m) {
            out.push({ start, end: after + m.length, sheets: sheet.names, external, ref: m.ref });
            i = after + m.length;
          } else i = after;
          external = false;
          continue;
        }
      }
      const m = matchRef(src, i);
      if (m) {
        out.push({ start: i, end: i + m.length, external, ref: m.ref });
        i += m.length;
        external = false;
        continue;
      }
      if (/[\d.]/.test(ch)) {
        const num = sticky(NUMBER, src, i);
        i += num ? num[0].length : 1;
        continue;
      }
      const id = sticky(IDENT, src, i);
      i += id ? id[0].length : 1;
      external = false;
      continue;
    }
    i++;
  }
  return out;
}

/** What a row or column change does, and to which sheet. */
export interface SheetShift extends AxisShift {
  /** The sheet whose rows or columns change. */
  sheet: string;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Whether `r` points at the changing sheet, read in a formula on `host` (undefined: no own sheet). */
function targets(r: FormulaRef, shift: SheetShift, host: string | undefined): boolean {
  if (r.external) return false;
  if (!r.sheets) return host !== undefined && same(host, shift.sheet);
  if (r.sheets.length === 1) return same(r.sheets[0], shift.sheet);
  // A 3-D reference (Sheet1:Sheet3!A1) is left as it is, as in Excel: inserting or deleting rows on
  // one sheet of the span does not move it.
  return false;
}

/**
 * A formula with its references to `shift.sheet` moved, as Excel does when rows or columns are
 * inserted or deleted there. A reference to deleted cells becomes `#REF!`. The formula is on sheet
 * `host` (undefined for defined names and charts, whose references always name their sheet).
 */
export function shiftFormula(formula: string, shift: SheetShift, host: string | undefined): string {
  return rewriteRefs(formula, (r) => {
    if (!targets(r, shift, host)) return undefined;
    const moved = shiftRef(r.ref, shift);
    return moved ? { ref: moved } : null;
  });
}

/** A formula copied `dr` rows and `dc` columns away (expanding a shared formula): relative references move. */
export function translateFormula(formula: string, dr: number, dc: number): string {
  if (!dr && !dc) return formula;
  return rewriteRefs(formula, (r) => {
    if (r.external) return undefined;
    const moved = translateRef(r.ref, dr, dc);
    return moved ? { ref: moved } : null;
  });
}

/**
 * Rewrites references: `fn` returns undefined to keep one, null to make it `#REF!` (with its sheet
 * prefix: Excel writes a lost reference as a bare `#REF!`), or the new reference.
 */
function rewriteRefs(formula: string, fn: (r: FormulaRef) => { ref: ParsedRef } | null | undefined): string {
  const refs = scanFormulaRefs(formula);
  if (!refs.length) return formula;
  let out = '';
  let at = 0;
  for (const r of refs) {
    const next = fn(r);
    if (next === undefined) continue;
    const text = formula.slice(r.start, r.end);
    let replacement: string;
    if (next === null) replacement = '#REF!';
    else {
      const prefixEnd = r.end - formatRefLength(formula, r);
      replacement = `${text.slice(0, prefixEnd - r.start)}${formatRef(next.ref)}`;
    }
    out += formula.slice(at, r.start) + replacement;
    at = r.end;
  }
  return out + formula.slice(at);
}

/** Length of the reference itself (without its sheet prefix). */
function formatRefLength(formula: string, r: FormulaRef): number {
  if (!r.sheets) return r.end - r.start;
  const bang = formula.lastIndexOf('!', r.end - 1);
  return r.end - bang - 1;
}

// ---- ranges in XML attributes ----

/** A range attribute ("A1:C9", "B2") moved; undefined when deleted. Whole rows or columns are kept as written. */
export function shiftRange(text: string, s: AxisShift): string | undefined {
  const ref = parseRef(text.trim());
  if (!ref) return text;
  const moved = shiftRef(ref, s);
  if (!moved) return undefined;
  // A range of one cell is written as that cell ("A2", not "A2:A2").
  if (moved.kind === 'area' && moved.c2 && moved.r2 && moved.c1.n === moved.c2.n && moved.r1.n === moved.r2.n) return formatRef({ kind: 'area', c1: moved.c1, r1: moved.r1 });
  return formatRef(moved);
}

/** A space-separated list of ranges (`sqref`) moved; deleted ones are dropped ('' when all are). */
export function shiftSqref(text: string, s: AxisShift): string {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((r) => shiftRange(r, s))
    .filter((r): r is string => !!r)
    .join(' ');
}

// ---- structured references (tables) ----

/** What a row or column change does to a table, for the structured references that name it. */
export interface TableChange {
  /** The whole table is gone: every reference to it becomes `#REF!`. */
  removed: boolean;
  /** Its column names, in order, before the change. */
  columns: readonly string[];
  /** Indexes (into `columns`) of the columns deleted. */
  deleted: ReadonlySet<number>;
}

/** A column named in a structured reference: where its text is in the reference, and its name. */
interface StructColumn {
  start: number;
  end: number;
  /** Written in brackets (`[Qty]`), so it can be rewritten as `[name]`. */
  bracketed: boolean;
  name: string;
}

/** A structured reference or a bare name found in a formula. */
type TableToken =
  | { kind: 'struct'; start: number; end: number; table: string | undefined; body: string; bodyStart: number }
  | { kind: 'name'; start: number; end: number; name: string };

const isIdentStart = (ch: string | undefined) => ch !== undefined && IDENT_START.test(ch);
const isDigit = (ch: string | undefined) => ch !== undefined && ch >= '0' && ch <= '9';

/** The end of a bracketed run starting at `src[at] === '['` (nested brackets, `'` escapes the next character). */
function bracketEnd(src: string, at: number): number {
  let depth = 0;
  let i = at;
  do {
    if (src[i] === "'") i++;
    else if (src[i] === '[') depth++;
    else if (src[i] === ']') depth--;
    i++;
  } while (i < src.length && depth > 0);
  return i;
}

/**
 * Structured references (`Table1[Qty]`, `Table1[[#Headers],[Qty]]`, `[@Qty]`) and bare names
 * (`Table1` on its own) in a formula. Strings, quoted sheet names, array constants and references into
 * other workbooks (`[1]!Table1[Qty]`) are skipped. Scanned by hand, one character at a time.
 */
function scanTableTokens(src: string): TableToken[] {
  const out: TableToken[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '"' || ch === "'") {
      // A string, or a quoted sheet name; a doubled quote is a quote.
      i++;
      while (i < src.length) {
        if (src[i] === ch) {
          if (src[i + 1] === ch) i += 2;
          else break;
        } else i++;
      }
      i++;
      continue;
    }
    if (ch === '{') {
      i++;
      while (i < src.length && src[i] !== '}') {
        if (src[i] === '"') {
          i++;
          while (i < src.length && !(src[i] === '"' && src[i + 1] !== '"')) i += src[i] === '"' ? 2 : 1;
        }
        i++;
      }
      i++;
      continue;
    }
    if (isDigit(ch) || (ch === '.' && isDigit(src[i + 1]))) {
      // A number (1.5E3 is not a name).
      while (i < src.length && (isNameChar(src[i]) || ((src[i] === '+' || src[i] === '-') && /[eE]/.test(src[i - 1] ?? '')))) i++;
      continue;
    }
    if (ch === '[') {
      const end = bracketEnd(src, i);
      // "[1]" before a sheet name or "!" is another workbook; otherwise a reference to the formula's own table.
      let j = i + 1;
      while (isDigit(src[j])) j++;
      const external = j > i + 1 && src[j] === ']' && src[j + 1] !== undefined && (src[j + 1] === '!' || isIdentStart(src[j + 1]));
      if (!external) out.push({ kind: 'struct', start: i, end, table: undefined, body: src.slice(i + 1, end - 1), bodyStart: i + 1 });
      i = external ? j + 1 : end;
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (isNameChar(src[i]) || src[i] === '\\' || src[i] === '?') i++;
      // A name after "!" is on a sheet or in another workbook: not a table.
      const qualified = src[start - 1] === '!';
      if (src[i] === '[') {
        const end = bracketEnd(src, i);
        if (!qualified) out.push({ kind: 'struct', start, end, table: src.slice(start, i), body: src.slice(i + 1, end - 1), bodyStart: i + 1 });
        i = end;
      } else if (!qualified && src[i] !== '(' && src[i] !== '!' && src[i] !== ':') out.push({ kind: 'name', start, end: i, name: src.slice(start, i) });
      continue;
    }
    i++;
  }
  return out;
}

const unescapeColumn = (s: string) => {
  let out = '';
  for (let i = 0; i < s.length; i++) out += s[i] === "'" && i + 1 < s.length ? s[++i] : s[i];
  return out;
};
const escapeColumn = (s: string) => {
  let out = '';
  for (const ch of s) out += ch === '[' || ch === ']' || ch === '#' || ch === "'" ? `'${ch}` : ch;
  return out;
};

/**
 * The columns a structured reference's body names, as single columns or `[A]:[B]` ranges. Special
 * items (`[#Headers]`, `[#This Row]`) are not columns. Offsets are into the body.
 */
function structColumns(body: string): Array<[StructColumn] | [StructColumn, StructColumn]> {
  let at = 0;
  if (body[0] === '@') at = 1;
  if (at >= body.length) return [];
  if (body[at] !== '[') {
    if (body[at] === '#') return [];
    return [[{ start: at, end: body.length, bracketed: false, name: unescapeColumn(body.slice(at).trim()) }]];
  }
  const out: Array<[StructColumn] | [StructColumn, StructColumn]> = [];
  let range = false;
  while (at < body.length) {
    while (body[at] === ' ') at++;
    if (body[at] !== '[') break;
    let j = at + 1;
    while (j < body.length && body[j] !== ']') j += body[j] === "'" ? 2 : 1;
    const text = body.slice(at + 1, j);
    const item: StructColumn | undefined = text.startsWith('#') ? undefined : { start: at, end: j + 1, bracketed: true, name: unescapeColumn(text) };
    if (item) {
      const prev = out[out.length - 1];
      if (range && prev?.length === 1) out[out.length - 1] = [prev[0], item];
      else out.push([item]);
    }
    at = j + 1;
    while (body[at] === ' ') at++;
    range = body[at] === ':';
    if (body[at] === ',' || body[at] === ':') at++;
  }
  return out;
}

/**
 * A formula with its structured references to changed tables rewritten, as Excel does: a reference
 * to a deleted column, or to a deleted table, becomes `#REF!`; a column range (`[[A]:[C]]`) shrinks
 * to the columns left. `tables` is keyed by lower-case table name; `hostTable` is the table holding
 * the formula, for references without a table name (`[@Qty]`).
 */
export function shiftTableRefs(formula: string, tables: ReadonlyMap<string, TableChange>, hostTable?: string): string {
  if (!tables.size) return formula;
  let out = '';
  let at = 0;
  for (const t of scanTableTokens(formula)) {
    const name = t.kind === 'name' ? t.name : (t.table ?? hostTable);
    const change = name === undefined ? undefined : tables.get(name.toLowerCase());
    if (!change) continue;
    let replacement: string | undefined;
    if (change.removed) replacement = '#REF!';
    else if (t.kind === 'struct' && change.deleted.size) {
      const index = (c: StructColumn) => change.columns.findIndex((n) => n.toLowerCase() === c.name.toLowerCase());
      let body = t.body;
      let lost = false;
      // Right to left, so earlier offsets stay valid.
      for (const spec of structColumns(t.body).reverse()) {
        if (spec.length === 1) {
          if (change.deleted.has(index(spec[0]))) lost = true;
          continue;
        }
        const [a, b] = spec;
        const ia = index(a);
        const ib = index(b);
        if (ia < 0 || ib < 0) continue;
        const kept: number[] = [];
        for (let k = Math.min(ia, ib); k <= Math.max(ia, ib); k++) if (!change.deleted.has(k)) kept.push(k);
        if (!kept.length) {
          lost = true;
          continue;
        }
        const [lo, hi] = ia <= ib ? [kept[0]!, kept[kept.length - 1]!] : [kept[kept.length - 1]!, kept[0]!];
        body = body.slice(0, b.start) + `[${escapeColumn(change.columns[hi]!)}]` + body.slice(b.end);
        body = body.slice(0, a.start) + `[${escapeColumn(change.columns[lo]!)}]` + body.slice(a.end);
      }
      if (lost) replacement = '#REF!';
      else if (body !== t.body) replacement = formula.slice(t.start, t.bodyStart) + body + ']';
    }
    if (replacement === undefined) continue;
    out += formula.slice(at, t.start) + replacement;
    at = t.end;
  }
  return at ? out + formula.slice(at) : formula;
}
