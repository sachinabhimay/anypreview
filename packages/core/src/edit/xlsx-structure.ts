/**
 * Inserting, deleting, hiding and unhiding rows and columns in an XLSX package (XE1). Each change is
 * applied to the XML of the parts it touches, as Excel would write them:
 *
 * - the sheet's cells move, and every reference to them moves too: formulas on every sheet, defined
 *   names (print areas and titles among them), merges, conditional formatting and data validation,
 *   hyperlinks, tables, AutoFilter and sort state, comments and notes, drawing anchors, chart series
 *   and pivot sources;
 * - references into deleted cells become `#REF!`;
 * - shared formulas that a change could split are written out cell by cell first.
 *
 * Changes the file could not hold, or that Excel refuses, throw `XlsxEditError` and change nothing.
 */
import { decodeEntities } from '../xml/parse';
import { escapeXmlText } from '../xml/escape';
import { columnLetters, parseRange } from '../xlsx/parse';
import { MAX_COLS, MAX_ROWS, scanFormulaRefs, shiftFormula, shiftIndex, shiftPosition, shiftRange, shiftSpan, shiftSqref, translateFormula, type Axis, type SheetShift } from '../xlsx/refs';
import { scanCells, scanRows, splitSheetData } from './sheet-xml';
import type { BaseOp } from './session';
import { XlsxEditError, type PartOverlay } from './xlsx-parts';
import type { XlsxCellInput, XlsxModel } from './xlsx';

/** Insert or delete rows or columns, or hide or show them. Coordinates are 0-based. */
export type XlsxStructureOp = BaseOp & {
  type: 'xlsx.insert' | 'xlsx.delete' | 'xlsx.hide' | 'xlsx.unhide';
  sheet: number;
  axis: Axis;
  /** First row or column. For an insert, the new ones go before it. */
  at: number;
  count: number;
};

export interface StructureContext {
  workbookPath: string;
  /** By the viewer's sheet index: the sheet's name, and its part (undefined for a chart sheet). */
  sheets: ReadonlyArray<{ name: string; path?: string }>;
  /** Writes cells into a worksheet (new table header names). */
  patchCells(xml: string, cells: ReadonlyMap<string, { kind: 'string'; value: string }>): string;
}

// ---- XML helpers ----

const P = '(?:[\\w.-]+:)?';

interface Match {
  prefix: string;
  attrs: string;
  /** Undefined for a self-closing element. */
  inner: string | undefined;
}

/** Rewrites every `local` element (not nested in one of its own kind); return '' to remove one. */
function mapElements(xml: string, local: string, fn: (m: Match, whole: string) => string): string {
  const re = new RegExp(`<(${P})${local}(?=[\\s/>])([^>]*?)(?:/>|>([\\s\\S]*?)</\\1${local}>)`, 'g');
  return xml.replace(re, (whole, prefix: string, attrs: string, inner: string | undefined) => fn({ prefix, attrs, inner }, whole));
}

const element = (local: string, m: Match) => `<${m.prefix}${local}${m.attrs}${m.inner === undefined ? '/>' : `>${m.inner}</${m.prefix}${local}>`}`;

const escAttr = (s: string) => escapeXmlText(s).replace(/"/g, '&quot;');

function getAttr(attrs: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  return m ? decodeEntities(m[1]!) : undefined;
}

function setAttr(attrs: string, name: string, value: string | undefined): string {
  const re = new RegExp(`(\\s)${name}="[^"]*"`);
  if (value === undefined) return attrs.replace(re, '');
  const text = `${name}="${escAttr(value)}"`;
  return re.test(attrs) ? attrs.replace(re, `$1${text}`) : `${attrs.trimEnd()} ${text}`;
}

/** Shifts a formula held as XML text; the text is kept byte for byte when no reference changes. */
function shiftText(text: string, fn: (formula: string) => string): string {
  const formula = decodeEntities(text);
  const next = fn(formula);
  return next === formula ? text : escapeXmlText(next);
}

/** Sets a container's count attributes to the number of its items, or removes it when it has none. */
function recount(xml: string, container: string, item: string, counts: string[] = ['count']): string {
  return mapElements(xml, container, (m) => {
    const n = (m.inner ?? '').match(new RegExp(`<${P}${item}(?=[\\s/>])`, 'g'))?.length ?? 0;
    if (!n) return '';
    let attrs = m.attrs;
    for (const c of counts) if (getAttr(attrs, c) !== undefined) attrs = setAttr(attrs, c, String(n));
    return element(container, { ...m, attrs });
  });
}

const cellRef = (row: number, col: number) => `${columnLetters(col)}${row + 1}`;

// ---- the shift ----

/** The original row or column a shifted one came from (inverse of `shiftIndex`). */
function original(i: number, s: SheetShift): number {
  return i < s.at ? i : i - s.delta;
}

/**
 * Formulas of conditional formats and validations are written for the top-left cell of their first
 * range. When that cell is deleted, the formula is re-written for the new top-left cell first.
 */
function reanchor(formula: string, oldSqref: string, newSqref: string, s: SheetShift, host: string): string {
  const before = parseRange(oldSqref.trim().split(/\s+/)[0] ?? '');
  const after = parseRange(newSqref.trim().split(/\s+/)[0] ?? '');
  let f = formula;
  if (before && after) {
    const was = s.axis === 'row' ? before.r1 : before.c1;
    const from = original(s.axis === 'row' ? after.r1 : after.c1, s);
    // Only when the old top-left cell is gone does the formula need moving first.
    if (shiftIndex(was, s) === undefined && from !== was) f = s.axis === 'row' ? translateFormula(f, from - was, 0) : translateFormula(f, 0, from - was);
  }
  return shiftFormula(f, s, host);
}

/** Whether a formula refers to the changing sheet (from `host`). */
function refersTo(formula: string, s: SheetShift, host: string | undefined): boolean {
  const target = s.sheet.toLowerCase();
  return scanFormulaRefs(formula).some((r) => !r.external && (r.sheets ? r.sheets.length === 1 && r.sheets[0].toLowerCase() === target : host?.toLowerCase() === target));
}

const F = new RegExp(`<(${P})f(?=[\\s/>])([^>]*?)(?:/>|>([^<]*)</\\1f>)`);

/** Writes out shared formulas a change could break, as one plain formula per cell. */
function unshare(body: string, prefix: string, expand: (formula: string) => boolean): string {
  if (!/\bt="shared"/.test(body)) return body;
  const masters = new Map<string, { row: number; col: number; formula: string }>();
  const rows = scanRows(body, prefix);
  for (const row of rows) {
    const content = body.slice(row.inner.start, row.inner.end);
    for (const cell of scanCells(content, prefix)) {
      const f = F.exec(content.slice(cell.start, cell.end));
      if (!f || getAttr(f[2]!, 't') !== 'shared' || getAttr(f[2]!, 'ref') === undefined) continue;
      const formula = decodeEntities(f[3] ?? '');
      if (expand(formula)) masters.set(getAttr(f[2]!, 'si') ?? '', { row: row.row, col: cell.col, formula });
    }
  }
  if (!masters.size) return body;
  return mapCells(body, prefix, (xml, row, col) => {
    const f = F.exec(xml);
    if (!f || getAttr(f[2]!, 't') !== 'shared') return xml;
    const master = masters.get(getAttr(f[2]!, 'si') ?? '');
    if (!master) return xml;
    const formula = translateFormula(master.formula, row - master.row, col - master.col);
    return xml.slice(0, f.index) + `<${f[1]}f>${escapeXmlText(formula)}</${f[1]}f>` + xml.slice(f.index + f[0].length);
  });
}

/** Rewrites each cell of a <sheetData> body in place. */
function mapCells(body: string, prefix: string, fn: (xml: string, row: number, col: number) => string): string {
  let out = '';
  let at = 0;
  for (const row of scanRows(body, prefix)) {
    const content = body.slice(row.inner.start, row.inner.end);
    let inner = '';
    let pos = 0;
    for (const cell of scanCells(content, prefix)) {
      inner += content.slice(pos, cell.start) + fn(content.slice(cell.start, cell.end), row.row, cell.col);
      pos = cell.end;
    }
    inner += content.slice(pos);
    out += body.slice(at, row.inner.start) + inner;
    at = row.inner.end;
  }
  return out + body.slice(at);
}

/** A cell's formula shifted; a formula that loses a reference shows `#REF!` until it is recalculated. */
function shiftCellFormula(xml: string, s: SheetShift, host: string, target: boolean): string {
  const f = F.exec(xml);
  if (!f) return xml;
  let attrs = f[2]!;
  if (target) {
    const ref = getAttr(attrs, 'ref');
    const type = getAttr(attrs, 't');
    if (ref) {
      const moved = shiftRange(ref, s);
      const a = parseRange(ref);
      const b = moved ? parseRange(moved) : undefined;
      if (type === 'array' && a && b && (a.r2 - a.r1 !== b.r2 - b.r1 || a.c2 - a.c1 !== b.c2 - b.c1)) throw new XlsxEditError(`You can't change part of an array (${ref}).`);
      if (moved) attrs = setAttr(attrs, 'ref', moved);
    }
    for (const k of ['r1', 'r2']) {
      const r = getAttr(attrs, k);
      if (r) attrs = setAttr(attrs, k, shiftRange(r, s) ?? '#REF!');
    }
  }
  const text = f[3];
  const next = text === undefined ? undefined : shiftText(text, (formula) => shiftFormula(formula, s, host));
  if (attrs === f[2] && next === text) return xml;
  let out = xml.slice(0, f.index) + (next === undefined ? `<${f[1]}f${attrs}/>` : `<${f[1]}f${attrs}>${next}</${f[1]}f>`) + xml.slice(f.index + f[0].length);
  if (next !== undefined && next.includes('#REF!') && !text!.includes('#REF!')) {
    // As Excel shows it: an error until the workbook recalculates.
    const open = /^<[^>]*>/.exec(out)![0];
    out = open.replace(/\st="[^"]*"/, '').replace(/^(<\S+)/, '$1 t="e"') + out.slice(open.length);
    // The cached value, written open-and-closed or empty (`<v/>`); a second <v> would be invalid.
    const v = new RegExp(`<(${P})v(?=[\\s/>])[^>]*?(?:/>|>[^<]*</\\1v>)`).exec(out);
    out = v ? out.slice(0, v.index) + `<${v[1]}v>#REF!</${v[1]}v>` + out.slice(v.index + v[0].length) : out.replace(new RegExp(`(</${P}f>)`), `$1<${f[1]}v>#REF!</${f[1]}v>`);
  }
  return out;
}

/** The cells of the changing sheet: moved, dropped when deleted, with their formulas shifted. */
function shiftSheetData(body: string, prefix: string, s: SheetShift, host: string, target: boolean): string {
  if (!target && !/<(?:[\w.-]+:)?f[\s>]/.test(body)) return body;
  let out = '';
  let at = 0;
  for (const row of scanRows(body, prefix)) {
    out += body.slice(at, row.start);
    at = row.end;
    let r = row.row;
    if (target && s.axis === 'row') {
      const n = shiftIndex(r, s);
      if (n === undefined) continue;
      r = n;
    }
    const content = body.slice(row.inner.start, row.inner.end);
    let inner = '';
    let pos = 0;
    for (const cell of scanCells(content, prefix)) {
      inner += content.slice(pos, cell.start);
      pos = cell.end;
      let c = cell.col;
      if (target && s.axis === 'col') {
        const n = shiftIndex(c, s);
        if (n === undefined) continue;
        c = n;
      }
      let xml = content.slice(cell.start, cell.end);
      if (target) xml = xml.replace(/^(<[^>]*?)(\s)r="[^"]*"/, `$1$2r="${cellRef(r, c)}"`).replace(/^(<\S+)(?![^>]*\sr=")/, `$1 r="${cellRef(r, c)}"`);
      inner += shiftCellFormula(xml, s, host, target);
    }
    inner += content.slice(pos);
    if (!target) {
      out += body.slice(row.start, row.inner.start) + inner + body.slice(row.inner.end, row.end);
      continue;
    }
    let attrs = row.open.replace(new RegExp(`^<${prefix}row`), '').replace(/\/?>$/, '');
    attrs = setAttr(attrs, 'r', String(r + 1));
    if (s.axis === 'col') attrs = setAttr(attrs, 'spans', undefined);
    out += row.selfClosing ? `<${prefix}row${attrs}/>` : `<${prefix}row${attrs}>${inner}</${prefix}row>`;
  }
  return out + body.slice(at);
}

interface ColEntry {
  min: number;
  max: number;
  attrs: string;
}

/** The sheet's <col> entries (1-based min and max), or undefined when it has no <cols>. */
function readCols(xml: string): { entries: ColEntry[]; prefix: string } | undefined {
  const cols = new RegExp(`<(${P})cols(?=[\\s>])[^>]*>([\\s\\S]*?)</\\1cols>`).exec(xml);
  if (!cols) return undefined;
  const entries: ColEntry[] = [];
  for (const m of cols[2]!.matchAll(new RegExp(`<${P}col(?=[\\s/>])([^>]*?)/?>`, 'g'))) {
    const min = Number(getAttr(m[1]!, 'min'));
    const max = Number(getAttr(m[1]!, 'max'));
    if (min >= 1 && max >= min) entries.push({ min, max, attrs: setAttr(setAttr(m[1]!, 'min', undefined), 'max', undefined) });
  }
  return { entries, prefix: cols[1]! };
}

function writeCols(xml: string, entries: ColEntry[], prefix: string): string {
  const inner = entries
    .sort((a, b) => a.min - b.min)
    .map((e) => `<${prefix}col min="${e.min}" max="${e.max}"${e.attrs.trimEnd()}/>`)
    .join('');
  const re = new RegExp(`<(${P})cols(?=[\\s>])[^>]*>[\\s\\S]*?</\\1cols>`);
  if (re.test(xml)) return xml.replace(re, inner ? `<${prefix}cols>${inner}</${prefix}cols>` : '');
  // A new <cols> goes just before <sheetData>.
  return inner ? xml.replace(new RegExp(`<(${P})sheetData(?=[\\s/>])`), (m, p: string) => `<${p}cols>${inner}</${p}cols>${m}`) : xml;
}

/** Column entries moved by a column insert or delete. */
function shiftCols(xml: string, s: SheetShift): string {
  const cols = readCols(xml);
  if (!cols) return xml;
  const entries: ColEntry[] = [];
  for (const e of cols.entries) {
    const span = shiftSpan(e.min - 1, Math.min(e.max, MAX_COLS) - 1, s);
    if (span) entries.push({ ...e, min: span[0] + 1, max: span[1] + 1 });
  }
  return writeCols(xml, entries, cols.prefix);
}

/** Splits column entries at `a` and `b` (0-based, inclusive) and sets or clears `hidden` on them. */
function hideCols(xml: string, a: number, b: number, hide: boolean): string {
  const cols = readCols(xml) ?? { entries: [], prefix: /<([\w.-]+:)?sheetData/.exec(xml)?.[1] ?? '' };
  const lo = a + 1;
  const hi = b + 1;
  const pieces: ColEntry[] = [];
  for (const e of cols.entries) {
    if (e.max < lo || e.min > hi) {
      pieces.push(e);
      continue;
    }
    if (e.min < lo) pieces.push({ ...e, max: lo - 1 });
    if (e.max > hi) pieces.push({ ...e, min: hi + 1 });
    pieces.push({ ...e, min: Math.max(e.min, lo), max: Math.min(e.max, hi), attrs: setHidden(e.attrs, hide, xml) });
  }
  if (hide) {
    // Columns without an entry get one.
    const covered = pieces.filter((e) => e.max >= lo && e.min <= hi).sort((x, y) => x.min - y.min);
    let next = lo;
    for (const e of covered) {
      if (e.min > next) pieces.push({ min: next, max: e.min - 1, attrs: setHidden(` width="${defaultColWidth(xml)}"`, true, xml) });
      next = Math.max(next, e.max + 1);
    }
    if (next <= hi) pieces.push({ min: next, max: hi, attrs: setHidden(` width="${defaultColWidth(xml)}"`, true, xml) });
  }
  return writeCols(xml, pieces, cols.prefix);
}

function setHidden(attrs: string, hide: boolean, xml: string): string {
  if (hide) return setAttr(attrs, 'hidden', '1');
  let out = setAttr(attrs, 'hidden', undefined);
  // A column hidden by a zero width comes back at the default width.
  if (Number(getAttr(out, 'width')) === 0) out = setAttr(out, 'width', String(defaultColWidth(xml)));
  return out;
}

/** The sheet's default column width, as written in <col> entries (characters plus padding). */
function defaultColWidth(xml: string): number {
  const fmt = new RegExp(`<${P}sheetFormatPr(?=[\\s/>])([^>]*)>`).exec(xml)?.[1] ?? '';
  const width = Number(getAttr(fmt, 'defaultColWidth'));
  if (width > 0) return width;
  const base = Number(getAttr(fmt, 'baseColWidth') ?? 8);
  return base + 1.140625;
}

/** Sets or clears `hidden` on rows `a..b`, adding empty rows where there are none. */
function hideRows(body: string, prefix: string, a: number, b: number, hide: boolean): string {
  let out = '';
  let at = 0;
  let next = a;
  /** Empty hidden rows for the missing ones up to `upTo`. */
  const fill = (upTo: number) => {
    let s = '';
    if (hide) for (; next <= upTo; next++) s += `<${prefix}row r="${next + 1}" hidden="1"/>`;
    next = Math.max(next, upTo + 1);
    return s;
  };
  for (const row of scanRows(body, prefix)) {
    if (row.row < a) continue;
    if (row.row > b) {
      out += body.slice(at, row.start) + fill(b);
      at = row.start;
      break;
    }
    out += body.slice(at, row.start) + fill(row.row - 1);
    let attrs = row.open.replace(new RegExp(`^<${prefix}row`), '').replace(/\/?>$/, '');
    attrs = setAttr(setAttr(attrs, 'r', String(row.row + 1)), 'hidden', hide ? '1' : undefined);
    out += row.selfClosing ? `<${prefix}row${attrs}/>` : `<${prefix}row${attrs}>${body.slice(row.inner.start, row.inner.end)}</${prefix}row>`;
    at = row.end;
    next = row.row + 1;
  }
  return next <= b ? out + body.slice(at) + fill(b) : out + body.slice(at);
}

/** Things outside <sheetData> that hold cell ranges or formulas. */
function shiftSheetParts(xml: string, s: SheetShift, host: string, target: boolean): string {
  let out = xml;
  const formulas = (inner: string, rewrite: (f: string) => string) =>
    inner.replace(new RegExp(`<(${P})(formula|formula1|formula2|f)>([^<]*)</\\1\\2>`, 'g'), (_m, p: string, tag: string, text: string) => `<${p}${tag}>${shiftText(text, rewrite)}</${p}${tag}>`);

  // Conditional formats and validations (and their x14 versions, whose ranges are child elements).
  for (const local of ['conditionalFormatting', 'dataValidation']) {
    out = mapElements(out, local, (m, whole) => {
      if (m.inner === undefined && local === 'conditionalFormatting') return whole;
      const sqrefEl = m.inner ? new RegExp(`<(${P})sqref>([^<]*)</\\1sqref>`).exec(m.inner) : null;
      const sqref = getAttr(m.attrs, 'sqref') ?? (sqrefEl ? decodeEntities(sqrefEl[2]!) : undefined);
      if (sqref === undefined) return whole;
      if (!target) return m.inner === undefined ? whole : element(local, { ...m, inner: formulas(m.inner, (f) => shiftFormula(f, s, host)) });
      const moved = shiftSqref(sqref, s);
      if (!moved) return '';
      let inner = m.inner === undefined ? undefined : formulas(m.inner, (f) => reanchor(f, sqref, moved, s, host));
      let attrs = m.attrs;
      if (sqrefEl && inner !== undefined) inner = inner.replace(new RegExp(`<(${P})sqref>[^<]*</\\1sqref>`), `<${sqrefEl[1]}sqref>${escapeXmlText(moved)}</${sqrefEl[1]}sqref>`);
      else attrs = setAttr(attrs, 'sqref', moved);
      return element(local, { ...m, attrs, inner });
    });
  }

  // Hyperlinks: the linked cells, and internal locations ("Sheet2!A1").
  out = mapElements(out, 'hyperlink', (m) => {
    let attrs = m.attrs;
    const location = getAttr(attrs, 'location');
    if (location) {
      const moved = shiftFormula(location, s, undefined);
      if (moved !== location && moved !== '#REF!') attrs = setAttr(attrs, 'location', moved);
    }
    if (target) {
      const ref = getAttr(attrs, 'ref');
      const moved = ref && shiftRange(ref, s);
      if (ref && !moved) return '';
      if (moved) attrs = setAttr(attrs, 'ref', moved);
    }
    return element('hyperlink', { ...m, attrs });
  });
  if (!target) return out;

  out = mapElements(out, 'dimension', (m) => element('dimension', { ...m, attrs: setAttr(m.attrs, 'ref', shiftRange(getAttr(m.attrs, 'ref') ?? 'A1', s) ?? 'A1') }));
  out = mapElements(out, 'selection', (m) => {
    const active = getAttr(m.attrs, 'activeCell');
    const sqref = getAttr(m.attrs, 'sqref');
    const cell = active === undefined ? undefined : (shiftRange(active, s) ?? 'A1');
    let attrs = m.attrs;
    if (cell) attrs = setAttr(attrs, 'activeCell', cell);
    if (sqref !== undefined) attrs = setAttr(attrs, 'sqref', shiftSqref(sqref, s) || (cell ?? 'A1'));
    return element('selection', { ...m, attrs });
  });
  out = mapElements(out, 'mergeCell', (m) => {
    const moved = shiftRange(getAttr(m.attrs, 'ref') ?? '', s);
    const r = moved && parseRange(moved);
    // A merge of one cell is no merge (and Excel would repair it).
    if (!r || (r.r1 === r.r2 && r.c1 === r.c2)) return '';
    return element('mergeCell', { ...m, attrs: setAttr(m.attrs, 'ref', moved) });
  });
  out = shiftAutoFilters(out, s);
  for (const local of ['ignoredError', 'protectedRange']) {
    out = mapElements(out, local, (m, whole) => {
      const sqref = getAttr(m.attrs, 'sqref');
      if (sqref === undefined) return whole;
      const moved = shiftSqref(sqref, s);
      return moved ? element(local, { ...m, attrs: setAttr(m.attrs, 'sqref', moved) }) : '';
    });
  }
  // Page breaks: a break's id is the row or column it follows.
  out = mapElements(out, s.axis === 'row' ? 'rowBreaks' : 'colBreaks', (m) => {
    const inner = mapElements(m.inner ?? '', 'brk', (b) => {
      const id = Number(getAttr(b.attrs, 'id'));
      const moved = Number.isFinite(id) ? shiftIndex(id, s) : undefined;
      return moved === undefined ? '' : element('brk', { ...b, attrs: setAttr(b.attrs, 'id', String(moved)) });
    });
    return element(s.axis === 'row' ? 'rowBreaks' : 'colBreaks', { ...m, inner });
  });

  out = recount(out, 'mergeCells', 'mergeCell');
  out = recount(out, 'hyperlinks', 'hyperlink');
  out = recount(out, 'dataValidations', 'dataValidation');
  out = recount(out, 'conditionalFormattings', 'conditionalFormatting');
  out = recount(out, 'ignoredErrors', 'ignoredError');
  out = recount(out, 'protectedRanges', 'protectedRange');
  out = recount(out, s.axis === 'row' ? 'rowBreaks' : 'colBreaks', 'brk', ['count', 'manualBreakCount']);
  return out;
}

/** <autoFilter> and <sortState> ranges, and filter columns (numbered from the filter's first column). */
function shiftAutoFilters(xml: string, s: SheetShift): string {
  let out = mapElements(xml, 'autoFilter', (m) => {
    const ref = getAttr(m.attrs, 'ref');
    const moved = ref && shiftRange(ref, s);
    if (!ref || !moved) return '';
    let inner = m.inner;
    if (s.axis === 'col' && inner !== undefined) {
      const was = parseRange(ref)!.c1;
      const now = parseRange(moved)!.c1;
      inner = mapElements(inner, 'filterColumn', (fc, whole) => {
        const id = Number(getAttr(fc.attrs, 'colId'));
        if (!Number.isFinite(id)) return whole;
        const col = shiftIndex(was + id, s);
        return col === undefined ? '' : element('filterColumn', { ...fc, attrs: setAttr(fc.attrs, 'colId', String(col - now)) });
      });
    }
    return element('autoFilter', { ...m, attrs: setAttr(m.attrs, 'ref', moved), inner });
  });
  out = mapElements(out, 'sortState', (m) => {
    const moved = shiftRange(getAttr(m.attrs, 'ref') ?? '', s);
    if (!moved) return '';
    const inner = m.inner && mapElements(m.inner, 'sortCondition', (c) => {
      const r = shiftRange(getAttr(c.attrs, 'ref') ?? '', s);
      return r ? element('sortCondition', { ...c, attrs: setAttr(c.attrs, 'ref', r) }) : '';
    });
    // A sort state needs at least one condition.
    if (inner !== undefined && !new RegExp(`<${P}sortCondition(?=[\\s/>])`).test(inner)) return '';
    return element('sortState', { ...m, attrs: setAttr(m.attrs, 'ref', moved), inner });
  });
  return out;
}

/** The last row and column holding a cell, to refuse pushing cells off the sheet. */
function lastCell(body: string, prefix: string): { row: number; col: number } {
  let row = -1;
  let col = -1;
  for (const r of scanRows(body, prefix)) {
    const cells = scanCells(body.slice(r.inner.start, r.inner.end), prefix);
    if (!cells.length) continue;
    row = Math.max(row, r.row);
    col = Math.max(col, cells[cells.length - 1]!.col);
  }
  return { row, col };
}

// ---- other parts ----

/** A table on the changing sheet. New columns inside it get names, written into its header row. */
function shiftTable(xml: string, s: SheetShift, host: string, headers: Map<string, { kind: 'string'; value: string }>): string {
  const open = new RegExp(`<(${P})table(?=[\\s>])([^>]*)>`).exec(xml);
  if (!open) return xml;
  const attrs = open[2]!;
  const name = getAttr(attrs, 'displayName') ?? getAttr(attrs, 'name') ?? 'Table';
  const ref = getAttr(attrs, 'ref') ?? '';
  const range = parseRange(ref);
  if (!range) return xml;
  const headerRows = Number(getAttr(attrs, 'headerRowCount') ?? 1);
  const totalRows = Number(getAttr(attrs, 'totalsRowCount') ?? 0);
  const moved = shiftRange(ref, s);
  if (!moved) throw new XlsxEditError(`This would delete all of table ${name}. Delete the table first.`);
  const next = parseRange(moved)!;
  if (s.delta < 0 && s.axis === 'row') {
    const gone = (r: number) => shiftIndex(r, s) === undefined;
    if (headerRows && gone(range.r1)) throw new XlsxEditError(`The header row of table ${name} can't be deleted.`);
    if (totalRows && gone(range.r2)) throw new XlsxEditError(`The total row of table ${name} can't be deleted this way. Turn off its total row first.`);
    if (next.r2 - next.r1 + 1 - headerRows - totalRows < 1) throw new XlsxEditError(`Table ${name} needs at least one row of data.`);
  }
  let out = xml.slice(0, open.index) + `<${open[1]}table${setAttr(attrs, 'ref', moved)}>` + xml.slice(open.index + open[0].length);
  out = shiftAutoFilters(out, s);
  // Calculated and total formulas.
  out = out.replace(new RegExp(`<(${P})(calculatedColumnFormula|totalsRowFormula)(\\b[^>]*)>([^<]*)</\\1\\2>`, 'g'), (_m, p: string, tag: string, a: string, text: string) => `<${p}${tag}${a}>${shiftText(text, (f) => shiftFormula(f, s, host))}</${p}${tag}>`);
  if (s.axis !== 'col') return out;
  // Columns: deleted ones go, new ones inside the table get names ("Column1", ...).
  return mapElements(out, 'tableColumns', (m) => {
    const cols = [...(m.inner ?? '').matchAll(new RegExp(`<(${P})tableColumn(?=[\\s/>])([^>]*?)(?:/>|>[\\s\\S]*?</\\1tableColumn>)`, 'g'))];
    const kept: string[] = [];
    const names = new Set(cols.map((c) => (getAttr(c[2]!, 'name') ?? '').toLowerCase()));
    let maxId = Math.max(0, ...cols.map((c) => Number(getAttr(c[2]!, 'id')) || 0));
    cols.forEach((c, i) => {
      const col = range.c1 + i;
      if (s.delta > 0 && col === s.at && s.at > range.c1) {
        for (let k = 0; k < s.delta; k++) {
          let n = 1;
          while (names.has(`column${n}`)) n++;
          names.add(`column${n}`);
          kept.push(`<${c[1]}tableColumn id="${++maxId}" name="Column${n}"/>`);
          if (headerRows) headers.set(`${next.r1},${s.at + k}`, { kind: 'string', value: `Column${n}` });
        }
      }
      if (shiftIndex(col, s) !== undefined) kept.push(c[0]);
    });
    const inner = kept.join('');
    return element('tableColumns', { ...m, attrs: setAttr(m.attrs, 'count', String(kept.length)), inner });
  });
}

/** Legacy notes (comments part) and their VML shapes. */
function shiftComments(xml: string, s: SheetShift): string {
  return mapElements(xml, 'comment', (m) => {
    const moved = shiftRange(getAttr(m.attrs, 'ref') ?? '', s);
    return moved ? element('comment', { ...m, attrs: setAttr(m.attrs, 'ref', moved) }) : '';
  });
}

function shiftVml(xml: string, s: SheetShift): string {
  const axisTag = s.axis === 'row' ? 'Row' : 'Column';
  return xml.replace(/<v:shape\b[\s\S]*?<\/v:shape>/g, (shape) => {
    const at = new RegExp(`<x:${axisTag}>(\\d+)</x:${axisTag}>`).exec(shape);
    if (at && shiftIndex(Number(at[1]), s) === undefined) return '';
    let out = at ? shape.replace(at[0], `<x:${axisTag}>${shiftIndex(Number(at[1]), s)}</x:${axisTag}>`) : shape;
    out = out.replace(/<x:Anchor>([^<]*)<\/x:Anchor>/, (_m, list: string) => {
      const n = list.split(',').map((v) => Number(v.trim()));
      if (n.length !== 8 || n.some((v) => !Number.isFinite(v))) return _m;
      const idx = s.axis === 'row' ? [2, 6] : [0, 4];
      for (const i of idx) n[i] = shiftPosition(n[i]!, s);
      return `<x:Anchor>\n    ${n.join(', ')}</x:Anchor>`;
    });
    return out;
  });
}

function shiftThreadedComments(xml: string, s: SheetShift): string {
  return mapElements(xml, 'threadedComment', (m) => {
    const moved = shiftRange(getAttr(m.attrs, 'ref') ?? '', s);
    return moved ? element('threadedComment', { ...m, attrs: setAttr(m.attrs, 'ref', moved) }) : '';
  });
}

/** Drawing anchors: a corner inside deleted rows moves to where they were. */
function shiftDrawing(xml: string, s: SheetShift): string {
  const tag = s.axis === 'row' ? 'row' : 'col';
  return xml.replace(new RegExp(`<(${P})(from|to)>([\\s\\S]*?)</\\1\\2>`, 'g'), (whole, p: string, which: string, inner: string) => {
    const m = new RegExp(`<(${P})${tag}>(\\d+)</\\1${tag}>`).exec(inner);
    if (!m) return whole;
    const i = Number(m[2]);
    const next = shiftPosition(i, s);
    const gone = shiftIndex(i, s) === undefined;
    let out = inner.replace(m[0], `<${m[1]}${tag}>${next}</${m[1]}${tag}>`);
    if (gone) out = out.replace(new RegExp(`<(${P})${tag}Off>-?\\d+</\\1${tag}Off>`), (_o, q: string) => `<${q}${tag}Off>0</${q}${tag}Off>`);
    return `<${p}${which}>${out}</${p}${which}>`;
  });
}

// ---- the package ----

/** Applies one structure change to the parts, or throws `XlsxEditError` (the overlay may then be half-changed: use a copy). */
export function applyStructureOp(parts: PartOverlay, ctx: StructureContext, op: XlsxStructureOp): void {
  const info = ctx.sheets[op.sheet];
  if (!info?.path) throw new XlsxEditError('This sheet cannot be edited.');
  const max = op.axis === 'row' ? MAX_ROWS : MAX_COLS;
  if (!(op.count >= 1) || op.at < 0 || op.at + op.count > max) throw new RangeError(`No ${op.axis === 'row' ? 'rows' : 'columns'} ${op.at + 1}–${op.at + op.count}.`);
  const sheetXml = parts.text(info.path);
  if (sheetXml === undefined) throw new XlsxEditError('This sheet cannot be edited.');

  if (op.type === 'xlsx.hide' || op.type === 'xlsx.unhide') {
    const hide = op.type === 'xlsx.hide';
    if (op.axis === 'col') parts.set(info.path, hideCols(sheetXml, op.at, op.at + op.count - 1, hide));
    else {
      const { head, body, tail, prefix } = splitSheetData(sheetXml);
      parts.set(info.path, head + hideRows(body, prefix, op.at, op.at + op.count - 1, hide) + tail);
    }
    return;
  }

  const s: SheetShift = { sheet: info.name, axis: op.axis, at: op.at, delta: op.type === 'xlsx.insert' ? op.count : -op.count };
  const host = info.name;
  const pkg = parts.pkg;

  // The sheet itself.
  {
    const { head, body, tail, prefix } = splitSheetData(sheetXml);
    if (s.delta > 0) {
      const last = lastCell(body, prefix);
      if ((s.axis === 'row' ? last.row : last.col) + s.delta >= max)
        throw new XlsxEditError(`To prevent possible loss of data, cells can't be shifted off the sheet. Delete the last ${s.axis === 'row' ? 'rows' : 'columns'} first.`);
    }
    const data = shiftSheetData(unshare(body, prefix, () => true), prefix, s, host, true);
    let xml = shiftSheetParts(head, s, host, true) + data + shiftSheetParts(tail, s, host, true);
    if (s.axis === 'col') xml = shiftCols(xml, s);
    const headers = new Map<string, { kind: 'string'; value: string }>();
    for (const rel of pkg.rels(info.path).values()) {
      if (rel.external) continue;
      const text = parts.text(rel.target);
      if (text === undefined) continue;
      const type = rel.type.slice(rel.type.lastIndexOf('/') + 1);
      if (type === 'table') parts.set(rel.target, shiftTable(text, s, host, headers));
      else if (type === 'comments') parts.set(rel.target, shiftComments(text, s));
      else if (type === 'vmlDrawing') parts.set(rel.target, shiftVml(text, s));
      else if (type === 'threadedComment') parts.set(rel.target, shiftThreadedComments(text, s));
      else if (type === 'drawing') parts.set(rel.target, shiftDrawing(text, s));
      else if (type === 'pivotTable') parts.set(rel.target, mapElements(text, 'location', (m) => element('location', { ...m, attrs: setAttr(m.attrs, 'ref', shiftRange(getAttr(m.attrs, 'ref') ?? '', s) ?? getAttr(m.attrs, 'ref') ?? '') })));
    }
    if (headers.size) xml = ctx.patchCells(xml, headers);
    parts.set(info.path, xml);
  }

  // Formulas on the other sheets.
  ctx.sheets.forEach((other, i) => {
    if (i === op.sheet || !other.path) return;
    const xml = parts.text(other.path);
    if (xml === undefined) return;
    // Only sheets that name the changing one can change.
    const lower = xml.toLowerCase();
    const name = escapeXmlText(info.name.toLowerCase());
    if (!lower.includes(name) && !lower.includes(name.replace(/'/g, "''")) && !lower.includes(name.replace(/'/g, '&apos;&apos;'))) return;
    const { head, body, tail, prefix } = splitSheetData(xml);
    const data = shiftSheetData(unshare(body, prefix, (f) => refersTo(f, s, other.name)), prefix, s, other.name, false);
    parts.set(other.path, shiftSheetParts(head, s, other.name, false) + data + shiftSheetParts(tail, s, other.name, false));
    for (const rel of pkg.rels(other.path).values()) {
      if (rel.external || !rel.type.endsWith('/table')) continue;
      const text = parts.text(rel.target);
      if (text) parts.set(rel.target, text.replace(new RegExp(`<(${P})(calculatedColumnFormula|totalsRowFormula)(\\b[^>]*)>([^<]*)</\\1\\2>`, 'g'), (_m, p: string, tag: string, a: string, t: string) => `<${p}${tag}${a}>${shiftText(t, (f) => shiftFormula(f, s, other.name))}</${p}${tag}>`));
    }
  });

  // Defined names (print areas and titles among them), charts and pivot sources.
  const wb = parts.text(ctx.workbookPath);
  if (wb) parts.set(ctx.workbookPath, mapElements(wb, 'definedName', (m) => (m.inner === undefined ? element('definedName', m) : element('definedName', { ...m, inner: shiftText(m.inner, (f) => shiftFormula(f, s, undefined)) }))));
  for (const name of pkg.names()) {
    if (/(^|\/)charts\/chart(ex)?\d*\.xml$/i.test(name)) {
      const text = parts.text(name);
      if (text) parts.set(name, mapElements(text, 'f', (m) => (m.inner === undefined ? element('f', m) : element('f', { ...m, inner: shiftText(m.inner, (f) => shiftFormula(f, s, undefined)) }))));
    }
  }
  for (const rel of pkg.rels(ctx.workbookPath).values()) {
    if (!rel.type.endsWith('/pivotCacheDefinition')) continue;
    const text = parts.text(rel.target);
    if (!text) continue;
    parts.set(
      rel.target,
      mapElements(text, 'worksheetSource', (m) => {
        const sheet = getAttr(m.attrs, 'sheet');
        const ref = getAttr(m.attrs, 'ref');
        if (!ref || sheet?.toLowerCase() !== info.name.toLowerCase()) return element('worksheetSource', m);
        return element('worksheetSource', { ...m, attrs: setAttr(m.attrs, 'ref', shiftRange(ref, s) ?? ref) });
      }),
    );
  }
}

/** Cell edits moved with inserted or deleted rows or columns; edited formulas shifted on every sheet. */
export function shiftEdits(edits: XlsxModel['edits'], target: number, shift: SheetShift, sheets: ReadonlyArray<{ name: string }>): XlsxModel['edits'] {
  const out = new Map<number, ReadonlyMap<string, XlsxCellInput>>();
  for (const [index, cells] of edits) {
    const next = new Map<string, XlsxCellInput>();
    for (const [k, input] of cells) {
      let [r, c] = k.split(',').map(Number) as [number, number];
      if (index === target) {
        const moved = shiftIndex(shift.axis === 'row' ? r : c, shift);
        if (moved === undefined) continue;
        if (shift.axis === 'row') r = moved;
        else c = moved;
      }
      next.set(`${r},${c}`, input.kind === 'formula' ? { kind: 'formula', formula: shiftFormula(input.formula, shift, sheets[index]?.name) } : input);
    }
    if (next.size) out.set(index, next);
  }
  return out;
}
