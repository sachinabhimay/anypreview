/**
 * Defined names (`<definedNames>` in workbook.xml) and the references a reader types into the name
 * box: `B3`, `A1:C4`, `C:E`, `2:5`, `Sheet2!A1`, `'My sheet'!B2:B9`, `A1,C3:D4` or a defined name.
 * The parser is a small hand-written scanner (no backtracking regular expressions on user input).
 */
import { attr, boolAttr, elements, element, textContent, type XmlElement } from '../xml/parse';
import type { DefinedName, MergeRange, Sheet, SheetArea } from './types';

/** Excel's grid: 1,048,576 rows and 16,384 columns (A … XFD). */
export const MAX_ROWS = 1_048_576;
export const MAX_COLS = 16_384;

/** A reference as written: an optional sheet name (unquoted) and the range it names. */
export interface ParsedArea {
  sheet?: string;
  range: MergeRange;
}

/** Name shown to readers: built-in names lose their `_xlnm.` prefix (`Print_Area`). */
export function definedNameLabel(n: Pick<DefinedName, 'name'>): string {
  return n.name.startsWith('_xlnm.') ? n.name.slice(6) : n.name;
}

const isLetter = (ch: number) => (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122);
const isDigit = (ch: number) => ch >= 48 && ch <= 57;

/** One end of an area: a cell, a whole column (`C`) or a whole row (`5`). */
type End = { kind: 'cell'; row: number; col: number } | { kind: 'col'; col: number } | { kind: 'row'; row: number };

/** `$A$1`, `B3`, `$C`, `12` → an end, or undefined. Rows and columns must lie inside Excel's grid. */
function parseEnd(s: string): End | undefined {
  let i = 0;
  if (s.charCodeAt(i) === 36) i++; // $
  let col = 0;
  const colStart = i;
  // At most 4 letters are read, so an over-long run is caught below without scanning it all.
  while (i < s.length && isLetter(s.charCodeAt(i)) && i - colStart < 4) col = col * 26 + ((s.charCodeAt(i++) | 32) - 96);
  const letters = i - colStart;
  if (letters && s.charCodeAt(i) === 36) i++;
  let row = 0;
  const rowStart = i;
  while (i < s.length && isDigit(s.charCodeAt(i)) && i - rowStart < 8) row = row * 10 + (s.charCodeAt(i++) - 48);
  const digits = i - rowStart;
  if (i !== s.length || (!letters && !digits) || letters > 3 || digits > 7) return undefined;
  if (letters && col > MAX_COLS) return undefined;
  if (digits && (row < 1 || row > MAX_ROWS)) return undefined;
  if (letters && digits) return { kind: 'cell', row: row - 1, col: col - 1 };
  if (letters) return { kind: 'col', col: col - 1 };
  return { kind: 'row', row: row - 1 };
}

/** `A1`, `A1:C4`, `C:E` or `2:5` (no sheet) → a range, or undefined. */
export function parseAreaRef(text: string): MergeRange | undefined {
  const s = text.trim();
  const colon = s.indexOf(':');
  const a = parseEnd(colon < 0 ? s : s.slice(0, colon));
  if (!a) return undefined;
  if (colon < 0) return a.kind === 'cell' ? { r1: a.row, c1: a.col, r2: a.row, c2: a.col } : undefined;
  const b = parseEnd(s.slice(colon + 1));
  if (!b || b.kind !== a.kind) return undefined;
  if (a.kind === 'cell' && b.kind === 'cell') return { r1: Math.min(a.row, b.row), c1: Math.min(a.col, b.col), r2: Math.max(a.row, b.row), c2: Math.max(a.col, b.col) };
  if (a.kind === 'col' && b.kind === 'col') return { r1: 0, r2: MAX_ROWS - 1, c1: Math.min(a.col, b.col), c2: Math.max(a.col, b.col) };
  if (a.kind === 'row' && b.kind === 'row') return { r1: Math.min(a.row, b.row), r2: Math.max(a.row, b.row), c1: 0, c2: MAX_COLS - 1 };
  return undefined;
}

/**
 * Split `text` at top-level commas, outside quoted sheet names. Returns undefined for an unclosed
 * quote.
 */
function splitAreas(text: string): string[] | undefined {
  const parts: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'") {
      // '' inside a quoted name is an escaped quote: the two toggles cancel out.
      quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  if (quoted) return undefined;
  parts.push(text.slice(start));
  return parts;
}

/**
 * Split an optional sheet prefix from a reference: `'My sheet'!A1` → { sheet: "My sheet", rest: "A1" }.
 * Returns undefined when the prefix is malformed (an unclosed quote, an empty name, a 3-D
 * `Sheet1:Sheet3!` span or a reference to another workbook).
 */
export function splitSheetPrefix(text: string): { sheet?: string; rest: string } | undefined {
  const s = text.trim();
  if (s.startsWith("'")) {
    let name = '';
    let i = 1;
    for (; i < s.length; i++) {
      if (s[i] === "'") {
        if (s[i + 1] === "'") {
          name += "'";
          i++;
        } else break;
      } else name += s[i];
    }
    if (i >= s.length || s[i + 1] !== '!' || !name || name.startsWith('[')) return undefined;
    return { sheet: name, rest: s.slice(i + 2) };
  }
  const bang = s.lastIndexOf('!');
  if (bang < 0) return { rest: s };
  const name = s.slice(0, bang);
  if (!name || name.includes(':') || name.includes('[') || name.includes("'")) return undefined;
  return { sheet: name, rest: s.slice(bang + 1) };
}

/**
 * Parse one or more comma-separated references, each with an optional sheet prefix. Dollar signs
 * are allowed and ignored; an outer pair of parentheses (Excel writes multi-area names that way)
 * is removed. Returns undefined unless every part is a reference.
 */
export function parseReference(text: string): ParsedArea[] | undefined {
  let s = text.trim();
  if (s.startsWith('=')) s = s.slice(1).trim();
  if (s.startsWith('(') && s.endsWith(')')) s = s.slice(1, -1);
  const parts = splitAreas(s);
  if (!parts?.length) return undefined;
  const out: ParsedArea[] = [];
  for (const part of parts) {
    const split = splitSheetPrefix(part);
    if (!split) return undefined;
    const range = parseAreaRef(split.rest);
    if (!range) return undefined;
    out.push(split.sheet === undefined ? { range } : { sheet: split.sheet, range });
  }
  return out;
}

/** Index of the sheet called `name` (case-insensitive, as Excel compares sheet names), or -1. */
export function sheetIndexByName(sheets: Pick<Sheet, 'name'>[], name: string): number {
  const want = name.toLowerCase();
  return sheets.findIndex((s) => s.name.toLowerCase() === want);
}

/**
 * Read `<definedNames>` from workbook.xml. `localSheetId` counts the `<sheet>` elements in file
 * order; `sheetIndex` maps that position to the index in `Workbook.sheets` (sheets whose part is
 * missing are left out of the workbook), or undefined when the sheet is gone.
 */
export function readDefinedNames(workbookXml: XmlElement | undefined, sheets: Pick<Sheet, 'name'>[], sheetIndex: (localSheetId: number) => number | undefined): DefinedName[] {
  const out: DefinedName[] = [];
  for (const el of elements(element(workbookXml, 'definedNames'), 'definedName')) {
    const name = attr(el, 'name');
    if (!name) continue;
    const formula = textContent(el).trim().replace(/^=/, '');
    const local = attr(el, 'localSheetId');
    let scope: number | undefined;
    if (local !== undefined) {
      scope = sheetIndex(Number(local));
      // A name scoped to a sheet that is not in the workbook can't be used.
      if (scope === undefined) continue;
    }
    const comment = attr(el, 'comment');
    const n: DefinedName = { name, formula, hidden: boolAttr(el, 'hidden'), areas: definedNameAreas(formula, sheets, scope) };
    if (scope !== undefined) n.scope = scope;
    if (comment) n.comment = comment;
    out.push(n);
  }
  return out;
}

/** The cells a definition refers to; references without a sheet use the name's own sheet. */
export function definedNameAreas(formula: string, sheets: Pick<Sheet, 'name'>[], scope?: number): SheetArea[] {
  const parsed = parseReference(formula);
  if (!parsed) return [];
  const areas: SheetArea[] = [];
  for (const p of parsed) {
    const sheet = p.sheet === undefined ? scope : sheetIndexByName(sheets, p.sheet);
    if (sheet === undefined || sheet < 0) return [];
    areas.push({ sheet, range: p.range });
  }
  return areas;
}

/**
 * Look a name up as Excel does from a sheet: a name scoped to that sheet wins over a workbook name
 * with the same spelling. Case-insensitive; `Print_Area` also finds `_xlnm.Print_Area`.
 */
export function findDefinedName(names: readonly DefinedName[], name: string, sheet: number): DefinedName | undefined {
  const want = name.trim().toLowerCase();
  if (!want) return undefined;
  const matches = (n: DefinedName) => n.name.toLowerCase() === want || definedNameLabel(n).toLowerCase() === want;
  return names.find((n) => n.scope === sheet && matches(n)) ?? names.find((n) => n.scope === undefined && matches(n));
}

/** Why the name box could not go somewhere. */
export type GoToError = 'invalid' | 'unknownSheet' | 'unknownName' | 'notAReference' | 'manySheets';

/**
 * Where a reference or name goes: `sheet` and its `ranges`. `areas` is there only for a name whose
 * ranges are on several sheets, when `manySheets` allows it: every visible sheet's ranges, in
 * workbook order (`sheet` is the first of them).
 */
export type GoToResult = { ok: true; sheet: number; ranges: MergeRange[]; name?: DefinedName; areas?: SheetArea[] } | { ok: false; error: GoToError };

/**
 * Resolve what a reader typed into the name box: a reference (`B3`, `A1:C4`, `C:E`, `2:5`,
 * `A1,C3`), a sheet-qualified reference (`Sheet2!A1`, `'Q1 data'!B2:B9`) or a defined name
 * (`Totals`, `Sheet2!LocalName`). `current` is the sheet on screen. Hidden sheets can't be gone to.
 * A name with ranges on several sheets is `manySheets` unless `opts.manySheets` (citations, C3D):
 * then its ranges on hidden sheets are left out and the rest come back in `areas`.
 */
export function resolveGoTo(input: string, sheets: Pick<Sheet, 'name' | 'state'>[], names: readonly DefinedName[], current: number, opts: { manySheets?: boolean } = {}): GoToResult {
  const text = input.trim();
  if (!text) return { ok: false, error: 'invalid' };
  const visible = (i: number) => sheets[i]?.state === 'visible';
  const refs = parseReference(text);
  if (refs) {
    // Parts without a sheet go to the sheet the first qualified part names, else the current one.
    const first = refs.find((r) => r.sheet !== undefined)?.sheet;
    const sheet = first === undefined ? current : sheetIndexByName(sheets, first);
    if (sheet < 0 || !visible(sheet)) return { ok: false, error: 'unknownSheet' };
    for (const r of refs) {
      if (r.sheet === undefined) continue;
      const other = sheetIndexByName(sheets, r.sheet);
      if (other < 0) return { ok: false, error: 'unknownSheet' };
      if (other !== sheet) return { ok: false, error: 'manySheets' };
    }
    return { ok: true, sheet, ranges: refs.map((r) => r.range) };
  }
  const split = splitSheetPrefix(text);
  if (!split || !isNameLike(split.rest)) return { ok: false, error: 'invalid' };
  let scopeSheet = current;
  if (split.sheet !== undefined) {
    scopeSheet = sheetIndexByName(sheets, split.sheet);
    if (scopeSheet < 0) return { ok: false, error: 'unknownSheet' };
  }
  const found =
    split.sheet === undefined
      ? findDefinedName(names, split.rest, current)
      : names.find((n) => n.scope === scopeSheet && (n.name.toLowerCase() === split.rest.toLowerCase() || definedNameLabel(n).toLowerCase() === split.rest.toLowerCase()));
  if (!found) return { ok: false, error: 'unknownName' };
  if (!found.areas.length) return { ok: false, error: 'notAReference' };
  const sheet = found.areas[0]!.sheet;
  if (found.areas.some((a) => a.sheet !== sheet)) {
    if (!opts.manySheets) return { ok: false, error: 'manySheets' };
    // Stable: a sheet's ranges keep the name's order.
    const areas = found.areas.filter((a) => visible(a.sheet)).sort((a, b) => a.sheet - b.sheet);
    if (!areas.length) return { ok: false, error: 'unknownSheet' };
    const first = areas[0]!.sheet;
    const ranges = areas.filter((a) => a.sheet === first).map((a) => a.range);
    return areas.some((a) => a.sheet !== first) ? { ok: true, sheet: first, ranges, name: found, areas } : { ok: true, sheet: first, ranges, name: found };
  }
  if (!visible(sheet)) return { ok: false, error: 'unknownSheet' };
  return { ok: true, sheet, ranges: found.areas.map((a) => a.range), name: found };
}

/** Could this be a defined name? Letters, digits, `_`, `.`, `\` and `?`, starting with a letter, `_` or `\`. */
function isNameLike(s: string): boolean {
  if (!s || s.length > 255) return false;
  const first = s.charCodeAt(0);
  if (!(isLetter(first) || first === 95 || first === 92 || first > 127)) return false;
  for (let i = 1; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (!(isLetter(ch) || isDigit(ch) || ch === 95 || ch === 46 || ch === 92 || ch === 63 || ch > 127)) return false;
  }
  return true;
}

/** `B3`, `A1:C4`, `C:E` (whole columns) or `2:5` (whole rows), with an optional sheet. */
export function formatReference(range: MergeRange, letters: (c: number) => string, sheet?: string): string {
  let ref: string;
  if (range.r1 === 0 && range.r2 === MAX_ROWS - 1) ref = `${letters(range.c1)}:${letters(range.c2)}`;
  else if (range.c1 === 0 && range.c2 === MAX_COLS - 1) ref = `${range.r1 + 1}:${range.r2 + 1}`;
  else {
    const a = `${letters(range.c1)}${range.r1 + 1}`;
    ref = range.r1 === range.r2 && range.c1 === range.c2 ? a : `${a}:${letters(range.c2)}${range.r2 + 1}`;
  }
  if (sheet === undefined) return ref;
  return `${quoteSheetName(sheet)}!${ref}`;
}

/** A sheet name as a reference prefix: quoted when it is not a plain word. */
export function quoteSheetName(name: string): string {
  let plain = name.length > 0 && !isDigit(name.charCodeAt(0));
  for (let i = 0; plain && i < name.length; i++) {
    const ch = name.charCodeAt(i);
    plain = isLetter(ch) || isDigit(ch) || ch === 95 || ch === 46 || ch > 127;
  }
  // A name that reads as a cell reference (e.g. "A1") must be quoted too.
  if (plain && parseAreaRef(name)) plain = false;
  return plain ? name : `'${name.replace(/'/g, "''")}'`;
}
