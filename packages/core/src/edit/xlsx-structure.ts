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
import { columnLetters, parseRange } from '../xlsx/address';
import { MAX_COLS, MAX_ROWS, scanFormulaRefs, shiftFormula, shiftIndex, shiftPosition, shiftRange, shiftSpan, shiftSqref, shiftTableRefs, translateFormula, type Axis, type SheetShift, type TableChange } from '../xlsx/refs';
import { scanCells, scanRows, splitSheetData } from './sheet-xml';
import type { BaseOp } from './session';
import { XlsxEditError, type PartOverlay } from './xlsx-parts';
import type { XlsxCellInput, XlsxModel } from './xlsx';
import { firstXmlElement, replaceXmlElements, xmlElements } from '../xml/elements';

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
  return replaceXmlElements(xml, local, (e, whole) => fn({ prefix: e.prefix, attrs: e.attrs, inner: e.inner }, whole));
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

/**
 * A cell's XML with its start tag's r attribute set to `ref`: replaced where there is one, added
 * after the tag name where there is none. Scanned with indexOf rather than lookahead regexes,
 * which backtrack polynomially on a long start tag.
 */
export function setCellRef(xml: string, ref: string): string {
  const tagEnd = xml.indexOf('>');
  const tag = tagEnd < 0 ? xml : xml.slice(0, tagEnd);
  const attr = /\sr="/.exec(tag);
  if (attr) {
    const value = attr.index + attr[0].length;
    const valueEnd = xml.indexOf('"', value);
    if (valueEnd >= 0) return `${xml.slice(0, value)}${ref}${xml.slice(valueEnd)}`;
  }
  let nameEnd = 1;
  while (nameEnd < tag.length && !/[\s/>]/.test(tag[nameEnd]!)) nameEnd++;
  return `${xml.slice(0, nameEnd)} r="${ref}"${xml.slice(nameEnd)}`;
}

/** A row or column change, with what it does to the changing sheet's tables. */
interface Shift extends SheetShift {
  /** Tables whose structured references change, by lower-case name. */
  tables: ReadonlyMap<string, TableChange>;
}

/** A formula on `host` shifted: cell references, and structured references to changed tables. */
function fx(formula: string, s: Shift, host: string | undefined, hostTable?: string): string {
  const shifted = shiftFormula(formula, s, host);
  return s.tables.size ? shiftTableRefs(shifted, s.tables, hostTable) : shifted;
}

// ---- the shift ----

/** The original row or column a shifted one came from (inverse of `shiftIndex`). */
function original(i: number, s: SheetShift): number {
  return i < s.at ? i : i - s.delta;
}

/**
 * Formulas of conditional formats and validations are written for the top-left cell of their first
 * range. When that cell is deleted, the formula is re-written for the new top-left cell first.
 */
function reanchor(formula: string, oldSqref: string, newSqref: string, s: Shift, host: string): string {
  const before = parseRange(oldSqref.trim().split(/\s+/)[0] ?? '');
  const after = parseRange(newSqref.trim().split(/\s+/)[0] ?? '');
  let f = formula;
  if (before && after) {
    const was = s.axis === 'row' ? before.r1 : before.c1;
    const from = original(s.axis === 'row' ? after.r1 : after.c1, s);
    // Only when the old top-left cell is gone does the formula need moving first.
    if (shiftIndex(was, s) === undefined && from !== was) f = s.axis === 'row' ? translateFormula(f, from - was, 0) : translateFormula(f, 0, from - was);
  }
  return fx(f, s, host);
}

/** Whether a formula refers to the changing sheet (from `host`). */
function refersTo(formula: string, s: SheetShift, host: string | undefined): boolean {
  const target = s.sheet.toLowerCase();
  return scanFormulaRefs(formula).some((r) => !r.external && (r.sheets ? r.sheets.length === 1 && r.sheets[0].toLowerCase() === target : host?.toLowerCase() === target));
}

const F = new RegExp(`<(${P})f(?=[\\s/>])([^<>]*?)(?:/>|>([^<]*)</\\1f>)`);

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
function shiftCellFormula(xml: string, s: Shift, host: string, target: boolean, hostTable?: string): string {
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
  const next = text === undefined ? undefined : shiftText(text, (formula) => fx(formula, s, host, hostTable));
  if (attrs === f[2] && next === text) return xml;
  let out = xml.slice(0, f.index) + (next === undefined ? `<${f[1]}f${attrs}/>` : `<${f[1]}f${attrs}>${next}</${f[1]}f>`) + xml.slice(f.index + f[0].length);
  if (next !== undefined && next.includes('#REF!') && !text!.includes('#REF!')) {
    // As Excel shows it: an error until the workbook recalculates.
    const open = /^<[^<>]*>/.exec(out)![0];
    out = open.replace(/\st="[^"]*"/, '').replace(/^(<\S+)/, '$1 t="e"') + out.slice(open.length);
    // The cached value, written open-and-closed or empty (`<v/>`); a second <v> would be invalid.
    const v = new RegExp(`<(${P})v(?=[\\s/>])[^<>]*?(?:/>|>[^<]*</\\1v>)`).exec(out);
    out = v ? out.slice(0, v.index) + `<${v[1]}v>#REF!</${v[1]}v>` + out.slice(v.index + v[0].length) : out.replace(new RegExp(`(</${P}f>)`), `$1<${f[1]}v>#REF!</${f[1]}v>`);
  }
  return out;
}

/** A table on the changing sheet, where it was before the change (for `[@Qty]` in its cells). */
interface HostTable {
  name: string;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

const tableAt = (tables: readonly HostTable[], row: number, col: number) => tables.find((t) => row >= t.r1 && row <= t.r2 && col >= t.c1 && col <= t.c2)?.name;

/** The cells of the changing sheet: moved, dropped when deleted, with their formulas shifted. */
function shiftSheetData(body: string, prefix: string, s: Shift, host: string, target: boolean, hosts: readonly HostTable[] = []): string {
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
      if (target) xml = setCellRef(xml, cellRef(r, c));
      inner += shiftCellFormula(xml, s, host, target, tableAt(hosts, row.row, cell.col));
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
  const cols = firstCols(xml);
  if (!cols) return undefined;
  const entries: ColEntry[] = [];
  for (const m of cols.inner!.matchAll(new RegExp(`<${P}col(?=[\\s/>])([^<>]*?)/?>`, 'g'))) {
    const min = Number(getAttr(m[1]!, 'min'));
    const max = Number(getAttr(m[1]!, 'max'));
    if (min >= 1 && max >= min) entries.push({ min, max, attrs: setAttr(setAttr(m[1]!, 'min', undefined), 'max', undefined) });
  }
  return { entries, prefix: cols.prefix };
}

/** The sheet's <cols> element with content (a linear scan, SEC3). */
const firstCols = (xml: string) => firstXmlElement(xml, 'cols', (e) => e.inner !== undefined);

function writeCols(xml: string, entries: ColEntry[], prefix: string): string {
  const inner = entries
    .sort((a, b) => a.min - b.min)
    .map((e) => `<${prefix}col min="${e.min}" max="${e.max}"${e.attrs.trimEnd()}/>`)
    .join('');
  const cols = firstCols(xml);
  if (cols) return xml.slice(0, cols.start) + (inner ? `<${prefix}cols>${inner}</${prefix}cols>` : '') + xml.slice(cols.end);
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
  const fmt = new RegExp(`<${P}sheetFormatPr(?=[\\s/>])([^<>]*)>`).exec(xml)?.[1] ?? '';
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

/** Rewrites the formulas held in `<formula>`, `<formula1>`, `<formula2>` and `<f>` (`<xm:f>`) elements. */
function formulas(inner: string, rewrite: (f: string) => string): string {
  return inner.replace(new RegExp(`<(${P})(formula|formula1|formula2|f)>([^<]*)</\\1\\2>`, 'g'), (_m, p: string, tag: string, text: string) => `<${p}${tag}>${shiftText(text, rewrite)}</${p}${tag}>`);
}

/** Things outside <sheetData> that hold cell ranges or formulas. */
function shiftSheetParts(xml: string, s: Shift, host: string, target: boolean): string {
  let out = xml;

  // Conditional formats and validations (and their x14 versions, whose ranges are child elements).
  for (const local of ['conditionalFormatting', 'dataValidation']) {
    out = mapElements(out, local, (m, whole) => {
      if (m.inner === undefined && local === 'conditionalFormatting') return whole;
      const sqrefEl = m.inner ? new RegExp(`<(${P})sqref>([^<]*)</\\1sqref>`).exec(m.inner) : null;
      const sqref = getAttr(m.attrs, 'sqref') ?? (sqrefEl ? decodeEntities(sqrefEl[2]!) : undefined);
      if (sqref === undefined) return whole;
      if (!target) return m.inner === undefined ? whole : element(local, { ...m, inner: formulas(m.inner, (f) => fx(f, s, host)) });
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
      const moved = fx(location, s, undefined);
      // A link into deleted cells would point at whatever moved there: it goes (a link to a file or
      // a web page keeps that part).
      if (moved.includes('#REF!')) {
        if (relIdOf(attrs) === undefined) return '';
        attrs = setAttr(attrs, 'location', undefined);
      } else if (moved !== location) attrs = setAttr(attrs, 'location', moved);
    }
    if (target) {
      const ref = getAttr(attrs, 'ref');
      const moved = ref && shiftRange(ref, s);
      if (ref && !moved) return '';
      if (moved) attrs = setAttr(attrs, 'ref', moved);
    }
    return element('hyperlink', { ...m, attrs });
  });
  out = shiftExtensions(out, s, host, target);
  out = shiftControls(out, s, host, target);
  out = recount(out, 'hyperlinks', 'hyperlink');
  if (!target) return out;

  out = shiftPanes(out, s);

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
      // The x14 versions hold their ranges in an <xm:sqref> child.
      const child = m.inner === undefined ? null : new RegExp(`<(${P})sqref>([^<]*)</\\1sqref>`).exec(m.inner);
      const sqref = getAttr(m.attrs, 'sqref') ?? (child ? decodeEntities(child[2]!) : undefined);
      if (sqref === undefined) return whole;
      const moved = shiftSqref(sqref, s);
      if (!moved) return '';
      if (child) return element(local, { ...m, inner: m.inner!.replace(child[0], `<${child[1]}sqref>${escapeXmlText(moved)}</${child[1]}sqref>`) });
      return element(local, { ...m, attrs: setAttr(m.attrs, 'sqref', moved) });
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
  out = recount(out, 'dataValidations', 'dataValidation');
  out = recount(out, 'conditionalFormattings', 'conditionalFormatting');
  out = recount(out, 'ignoredErrors', 'ignoredError');
  out = recount(out, 'protectedRanges', 'protectedRange');
  out = dropEmptyExtensions(out);
  out = recount(out, s.axis === 'row' ? 'rowBreaks' : 'colBreaks', 'brk', ['count', 'manualBreakCount']);
  return out;
}

/** Extensions whose ranges are moved elsewhere (by their own element), so the generic pass leaves them. */
const HANDLED_EXT = new RegExp(`<${P}(?:conditionalFormatting|dataValidation|sparklineGroup|ignoredError|protectedRange)(?=[\\s/>])`);
const XM_SQREF = new RegExp(`<(${P})sqref>([^<]*)</\\1sqref>`, 'g');

/**
 * Ranges in the sheet's `<extLst>` (CF and DV are done with their main versions):
 * - x14 sparkline groups: each sparkline's data (`<xm:f>`, a formula) shifts, and `#REF!` replaces
 *   data that is deleted; a sparkline whose cell (`<xm:sqref>`) is deleted goes, and so does a group
 *   left with none;
 * - any other extension: its formulas shift, and its ranges on this sheet move. One that loses a
 *   range whole is dropped: an application that doesn't know an extension ignores it, so dropping
 *   it never breaks the file, while a range left pointing at the wrong cells would.
 */
function shiftExtensions(xml: string, s: Shift, host: string, target: boolean): string {
  let out = mapElements(xml, 'sparklineGroup', (g) => {
    if (g.inner === undefined) return element('sparklineGroup', g);
    let inner = g.inner;
    if (target) {
      inner = mapElements(inner, 'sparkline', (sp, whole) => {
        const loc = new RegExp(`<(${P})sqref>([^<]*)</\\1sqref>`).exec(sp.inner ?? '');
        if (!loc) return whole;
        const moved = shiftSqref(decodeEntities(loc[2]!), s);
        if (!moved) return '';
        return element('sparkline', { ...sp, inner: sp.inner!.replace(loc[0], `<${loc[1]}sqref>${escapeXmlText(moved)}</${loc[1]}sqref>`) });
      });
      if (!new RegExp(`<${P}sparkline(?=[\\s/>])`).test(inner)) return '';
    }
    return element('sparklineGroup', { ...g, inner: formulas(inner, (f) => fx(f, s, host)) });
  });
  out = mapElements(out, 'sparklineGroups', (m, whole) => (m.inner !== undefined && !new RegExp(`<${P}sparklineGroup(?=[\\s/>])`).test(m.inner) ? '' : whole));
  out = mapElements(out, 'ext', (m, whole) => {
    if (m.inner === undefined || HANDLED_EXT.test(m.inner)) return whole;
    let inner = formulas(m.inner, (f) => fx(f, s, host));
    if (target) {
      let lost = false;
      inner = inner.replace(XM_SQREF, (_x, p: string, text: string) => {
        const moved = shiftSqref(decodeEntities(text), s);
        if (!moved) lost = true;
        return `<${p}sqref>${escapeXmlText(moved)}</${p}sqref>`;
      });
      if (lost) return '';
    }
    return element('ext', { ...m, inner });
  });
  return out;
}

/** Removes extensions left empty, and an `<extLst>` left with none. */
function dropEmptyExtensions(xml: string): string {
  const out = mapElements(xml, 'ext', (m, whole) => (m.inner !== undefined && !m.inner.trim() ? '' : whole));
  return mapElements(out, 'extLst', (m, whole) => (m.inner !== undefined && !m.inner.trim() ? '' : whole));
}

/** Linked-cell attributes of form controls (`<controlPr>` in the sheet, `<formControlPr>` parts). */
const CONTROL_LINKS = ['linkedCell', 'listFillRange', 'fmlaLink', 'fmlaRange', 'fmlaTxbx', 'fmlaGroup'];

/** A control's linked cells shifted; a link into deleted cells is removed (the control is then unlinked). */
function shiftControlLinks(attrs: string, s: Shift, host: string | undefined): string {
  let out = attrs;
  for (const k of CONTROL_LINKS) {
    const v = getAttr(out, k);
    if (v === undefined || !v) continue;
    const next = fx(v, s, host);
    if (next !== v) out = setAttr(out, k, next.includes('#REF!') ? undefined : next);
  }
  return out;
}

/**
 * Form controls and OLE objects in the sheet XML (`<controls>`, `<oleObjects>`): their anchors move
 * as drawing anchors do, and their linked cells as references.
 */
function shiftControls(xml: string, s: Shift, host: string, target: boolean): string {
  let out = mapElements(xml, 'controlPr', (m) => element('controlPr', { ...m, attrs: shiftControlLinks(m.attrs, s, host) }));
  if (!target) return out;
  for (const local of ['controls', 'oleObjects']) out = mapElements(out, local, (m) => (m.inner === undefined ? element(local, m) : element(local, { ...m, inner: shiftDrawing(m.inner, s) })));
  return out;
}

/** Form control properties (a `ctrlProp` part): linked cells, read on the sheet holding the control. */
function shiftCtrlProp(xml: string, s: Shift, host: string): string {
  return mapElements(xml, 'formControlPr', (m) => element('formControlPr', { ...m, attrs: shiftControlLinks(m.attrs, s, host) }));
}

type PaneName = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';

/** The pane a pane becomes when the frozen rows (`rows`) or columns (`cols`) are all gone. */
function mergePane(pane: string, rows: boolean, cols: boolean): PaneName {
  let top = pane === 'topLeft' || pane === 'topRight';
  let left = pane === 'topLeft' || pane === 'bottomLeft';
  if (!rows) top = true;
  if (!cols) left = true;
  return `${top ? 'top' : 'bottom'}${left ? 'Left' : 'Right'}` as PaneName;
}

/**
 * Frozen panes: rows or columns inserted inside the frozen area are frozen too, and deleted ones
 * leave it, as in Excel. When none stay frozen on an axis, the panes on that side merge; when none
 * stay on either, the pane goes. Split (unfrozen) panes are measured in points, not rows: untouched.
 */
function shiftPanes(xml: string, s: Shift): string {
  return mapElements(xml, 'sheetView', (view) => {
    if (view.inner === undefined) return element('sheetView', view);
    const paneRe = new RegExp(`<(${P})pane(?=[\\s/>])([^<>]*?)/>`);
    const pane = paneRe.exec(view.inner);
    if (!pane) return element('sheetView', view);
    let attrs = pane[2]!;
    const state = getAttr(attrs, 'state');
    if (state !== 'frozen' && state !== 'frozenSplit') return element('sheetView', view);
    const key = s.axis === 'row' ? 'ySplit' : 'xSplit';
    const max = s.axis === 'row' ? MAX_ROWS : MAX_COLS;
    const n = Math.max(0, Math.round(Number(getAttr(attrs, key) ?? 0)) || 0);
    let next = n;
    if (s.delta > 0 && s.at < n) next = Math.min(n + s.delta, max - 1);
    if (s.delta < 0) next = n - Math.max(0, Math.min(n, s.at - s.delta) - Math.min(n, s.at));
    const other = Math.max(0, Math.round(Number(getAttr(attrs, s.axis === 'row' ? 'xSplit' : 'ySplit') ?? 0)) || 0);
    const rows = s.axis === 'row' ? next : other;
    const cols = s.axis === 'row' ? other : next;
    // The first cell of the scrolling pane: moved, and never inside the frozen area.
    const top = parseRange(getAttr(attrs, 'topLeftCell') ?? '');
    if (top) {
      const r = s.axis === 'row' ? Math.max(shiftPosition(top.r1, s), rows) : Math.max(top.r1, rows);
      const c = s.axis === 'col' ? Math.max(shiftPosition(top.c1, s), cols) : Math.max(top.c1, cols);
      attrs = setAttr(attrs, 'topLeftCell', cellRef(r, c));
    }
    attrs = setAttr(attrs, key, next ? String(next) : undefined);
    if (next === n || next > 0) return element('sheetView', { ...view, inner: view.inner.replace(pane[0], `<${pane[1]}pane${attrs}/>`) });
    // An axis with nothing frozen any more: its panes merge.
    const active = getAttr(attrs, 'activePane') ?? 'topLeft';
    const merged = mergePane(active, rows > 0, cols > 0);
    let inner = view.inner;
    if (!rows && !cols) inner = inner.replace(pane[0], '');
    else inner = inner.replace(pane[0], `<${pane[1]}pane${setAttr(attrs, 'activePane', merged === 'topLeft' ? undefined : merged)}/>`);
    // One selection per pane: the active pane's selection wins.
    const selections: Array<{ pane: PaneName; from: string; xml: string }> = [];
    mapElements(inner, 'selection', (m, whole) => {
      const from = getAttr(m.attrs, 'pane') ?? 'topLeft';
      const to = mergePane(from, rows > 0, cols > 0);
      selections.push({ pane: to, from, xml: element('selection', { ...m, attrs: setAttr(m.attrs, 'pane', to === 'topLeft' ? undefined : to) }) });
      return whole;
    });
    const winner = new Map<PaneName, number>();
    selections.forEach((sel, k) => {
      const prev = winner.get(sel.pane);
      if (prev === undefined || (sel.from === active && selections[prev]!.from !== active)) winner.set(sel.pane, k);
    });
    let i = 0;
    inner = mapElements(inner, 'selection', () => {
      const k = i++;
      return winner.get(selections[k]!.pane) === k ? selections[k]!.xml : '';
    });
    return element('sheetView', { ...view, inner });
  });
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

/** What a row or column change does to one table on the changing sheet, worked out before any part changes. */
interface TablePlan {
  /** The table part, and its relationship from the sheet. */
  path: string;
  relId: string;
  name: string;
  /** Where it was. */
  range: { r1: number; c1: number; r2: number; c2: number };
  headerRows: number;
  columns: string[];
  /** Undefined: the whole table goes (Excel removes the table when all its rows or columns are deleted). */
  next?: { r1: number; c1: number; r2: number; c2: number };
  /** Its total row was deleted: totals are turned off. */
  totalsOff: boolean;
  /** Indexes of deleted columns. */
  deleted: Set<number>;
}

const TABLE_OPEN = new RegExp(`<(${P})table(?=[\\s>])([^<>]*)>`);

/**
 * The tables on the changing sheet and what the change does to each, as Excel does it:
 * - deleting all of a table's rows or columns removes the table;
 * - deleting its total row turns totals off;
 * - a table left without data rows keeps one: the row under its header (Excel never leaves a table
 *   with a header alone, which it would repair). When its total row is still there, that row would
 *   be the total row: refused.
 * - its header row can't be deleted on its own (Excel refuses too).
 */
function planTables(parts: PartOverlay, sheetPath: string, s: SheetShift): TablePlan[] {
  const plans: TablePlan[] = [];
  for (const rel of parts.pkg.rels(sheetPath).values()) {
    if (rel.external || !rel.type.endsWith('/table')) continue;
    const xml = parts.text(rel.target);
    const open = xml && TABLE_OPEN.exec(xml);
    if (!xml || !open) continue;
    const attrs = open[2]!;
    const name = getAttr(attrs, 'displayName') ?? getAttr(attrs, 'name') ?? 'Table';
    const range = parseRange(getAttr(attrs, 'ref') ?? '');
    if (!range) continue;
    const headerRows = Number(getAttr(attrs, 'headerRowCount') ?? 1) ? 1 : 0;
    const totalRows = Number(getAttr(attrs, 'totalsRowCount') ?? 0) ? 1 : 0;
    const columns = [...xmlElements(xml, 'tableColumn')].map((c) => getAttr(c.attrs, 'name') ?? '');
    const plan: TablePlan = { path: rel.target, relId: rel.id, name, range, headerRows, columns, totalsOff: false, deleted: new Set() };
    plans.push(plan);
    const moved = shiftRange(cellRef(range.r1, range.c1) + ':' + cellRef(range.r2, range.c2), s);
    if (!moved) continue;
    const next = parseRange(moved)!;
    plan.next = next;
    if (s.delta > 0) continue;
    if (s.axis === 'col') {
      columns.forEach((_, i) => {
        if (shiftIndex(range.c1 + i, s) === undefined) plan.deleted.add(i);
      });
      continue;
    }
    const gone = (r: number) => shiftIndex(r, s) === undefined;
    if (headerRows && gone(range.r1)) throw new XlsxEditError(`The header row of table ${name} can't be deleted on its own. Delete the whole table, or only its data rows.`);
    plan.totalsOff = totalRows === 1 && gone(range.r2);
    const totals = totalRows && !plan.totalsOff ? 1 : 0;
    if (next.r2 - next.r1 + 1 - headerRows - totals >= 1) continue;
    if (totals) throw new XlsxEditError(`Table ${name} needs at least one row of data. Turn off its total row first, or delete the whole table.`);
    if (next.r1 + headerRows >= MAX_ROWS) throw new XlsxEditError(`Table ${name} needs at least one row of data.`);
    next.r2 = next.r1 + headerRows;
  }
  // A table that keeps the row under it as its one data row must not take another table's cells.
  for (const p of plans) {
    if (!p.next) continue;
    for (const q of plans) {
      if (q === p || !q.next) continue;
      const a = p.next;
      const b = q.next;
      if (a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2) throw new XlsxEditError(`Table ${p.name} needs at least one row of data, and the row under it belongs to table ${q.name}.`);
    }
  }
  return plans;
}

const rangeText = (r: { r1: number; c1: number; r2: number; c2: number }) => (r.r1 === r.r2 && r.c1 === r.c2 ? cellRef(r.r1, r.c1) : `${cellRef(r.r1, r.c1)}:${cellRef(r.r2, r.c2)}`);

/** A table on the changing sheet, as planned. New columns inside it get names, written into its header row. */
function shiftTable(xml: string, plan: TablePlan & { next: NonNullable<TablePlan['next']> }, s: Shift, host: string, headers: Map<string, { kind: 'string'; value: string }>): string {
  const open = TABLE_OPEN.exec(xml)!;
  const { range, next, headerRows } = plan;
  let attrs = setAttr(open[2]!, 'ref', rangeText(next));
  // Totals off: the column labels and functions stay, for when they are turned on again (as in Excel).
  if (plan.totalsOff) attrs = setAttr(attrs, 'totalsRowCount', undefined);
  const totals = Number(getAttr(attrs, 'totalsRowCount') ?? 0) ? 1 : 0;
  let out = xml.slice(0, open.index) + `<${open[1]}table${attrs}>` + xml.slice(open.index + open[0].length);
  out = shiftAutoFilters(out, s);
  // The filter covers the header and data rows: written from the table, so it matches it.
  if (headerRows) out = mapElements(out, 'autoFilter', (m) => element('autoFilter', { ...m, attrs: setAttr(m.attrs, 'ref', rangeText({ ...next, r2: next.r2 - totals })) }));
  // Calculated and total formulas.
  out = out.replace(new RegExp(`<(${P})(calculatedColumnFormula|totalsRowFormula)(\\b[^<>]*)>([^<]*)</\\1\\2>`, 'g'), (_m, p: string, tag: string, a: string, text: string) => `<${p}${tag}${a}>${shiftText(text, (f) => fx(f, s, host, plan.name))}</${p}${tag}>`);
  if (s.axis !== 'col') return out;
  // Columns: deleted ones go, new ones inside the table get names ("Column1", ...).
  return mapElements(out, 'tableColumns', (m) => {
    const inner0 = m.inner ?? '';
    const cols = [...xmlElements(inner0, 'tableColumn')];
    const kept: string[] = [];
    const names = new Set(cols.map((c) => (getAttr(c.attrs, 'name') ?? '').toLowerCase()));
    let maxId = Math.max(0, ...cols.map((c) => Number(getAttr(c.attrs, 'id')) || 0));
    cols.forEach((c, i) => {
      const col = range.c1 + i;
      if (s.delta > 0 && col === s.at && s.at > range.c1) {
        for (let k = 0; k < s.delta; k++) {
          let n = 1;
          while (names.has(`column${n}`)) n++;
          names.add(`column${n}`);
          kept.push(`<${c.prefix}tableColumn id="${++maxId}" name="Column${n}"/>`);
          if (headerRows) headers.set(`${next.r1},${s.at + k}`, { kind: 'string', value: `Column${n}` });
        }
      }
      if (shiftIndex(col, s) !== undefined) kept.push(inner0.slice(c.start, c.end));
    });
    const inner = kept.join('');
    return element('tableColumns', { ...m, attrs: setAttr(m.attrs, 'count', String(kept.length)), inner });
  });
}

/** The relationships part of a part (`xl/tables/table1.xml` → `xl/tables/_rels/table1.xml.rels`). */
const relsPathOf = (path: string) => {
  const slash = path.lastIndexOf('/') + 1;
  return `${path.slice(0, slash)}_rels/${path.slice(slash)}.rels`;
};

/** Removes a part, its content type override and its relationships part (and the parts only it points at, such as a query table). */
function removePart(parts: PartOverlay, path: string, depth = 0): void {
  if (depth < 2) for (const rel of parts.pkg.rels(path).values()) if (!rel.external && parts.text(rel.target) !== undefined) removePart(parts, rel.target, depth + 1);
  parts.set(path, null);
  if (parts.text(relsPathOf(path)) !== undefined) parts.set(relsPathOf(path), null);
  const types = parts.text('[Content_Types].xml');
  if (types) parts.set('[Content_Types].xml', mapElements(types, 'Override', (m, whole) => ((getAttr(m.attrs, 'PartName') ?? '').toLowerCase() === `/${path}`.toLowerCase() ? '' : whole)));
}

/** Removes a relationship from a part's relationships. */
function removeRel(parts: PartOverlay, from: string, id: string): void {
  const relsPath = relsPathOf(from);
  const text = parts.text(relsPath);
  if (text) parts.set(relsPath, mapElements(text, 'Relationship', (m, whole) => (getAttr(m.attrs, 'Id') === id ? '' : whole)));
}

/** The relationship id of an element (`r:id`, whatever the prefix). */
const relIdOf = (attrs: string) => {
  const m = /\s[\w.-]+:id="([^"]*)"/.exec(attrs);
  return m ? decodeEntities(m[1]!) : undefined;
};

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

/**
 * A PivotTable on the changing sheet. Its layout (fields, items, row and column headers) is written
 * for its exact size, so, as Excel does ("Cannot change this part of a PivotTable report"), rows or
 * columns can't be inserted inside it or deleted from it, its page fields above it included; it moves
 * as a whole.
 */
function shiftPivotTable(xml: string, s: SheetShift): string {
  const name = getAttr(new RegExp(`<${P}pivotTableDefinition(?=[\\s>])([^<>]*)>`).exec(xml)?.[1] ?? '', 'name') ?? 'PivotTable';
  return mapElements(xml, 'location', (m, whole) => {
    const ref = getAttr(m.attrs, 'ref') ?? '';
    const loc = parseRange(ref);
    if (!loc) return whole;
    const rowPages = Number(getAttr(m.attrs, 'rowPageCount') ?? 0) || 0;
    const colPages = Number(getAttr(m.attrs, 'colPageCount') ?? 0) || 0;
    // Page fields sit above the table, with a blank row between.
    const [a, b] = s.axis === 'row' ? [Math.max(0, loc.r1 - (rowPages ? rowPages + 1 : 0)), loc.r2] : [loc.c1, Math.max(loc.c2, loc.c1 + (colPages ? 3 * colPages - 2 : 0))];
    const cut = s.delta > 0 ? s.at > a && s.at <= b : s.at <= b && s.at - s.delta - 1 >= a;
    if (cut) throw new XlsxEditError(`This would change part of PivotTable ${name}. Move it, or delete it first.`);
    return element('location', { ...m, attrs: setAttr(m.attrs, 'ref', shiftRange(ref, s) ?? ref) });
  });
}

/** VML form controls' linked cells (`<x:FmlaLink>`, …): shifted, and removed when they point at deleted cells. */
function shiftVmlLinks(xml: string, s: Shift, host: string): string {
  return xml.replace(/<x:(FmlaLink|FmlaRange|FmlaTxbx|FmlaGroup)>([^<]*)<\/x:\1>/g, (whole, tag: string, text: string) => {
    const f = decodeEntities(text);
    const next = fx(f, s, host);
    if (next === f) return whole;
    return next.includes('#REF!') ? '' : `<x:${tag}>${escapeXmlText(next)}</x:${tag}>`;
  });
}

/** What a row or column change did that edits kept in the model must follow too. */
export interface StructureResult {
  /** Tables whose structured references change, by lower-case name. */
  tables: ReadonlyMap<string, TableChange>;
  /** The changing sheet's tables, where they were (for `[@Qty]` in cells inside them). */
  hosts: readonly HostTable[];
}

// ---- the package ----

/** Applies one structure change to the parts, or throws `XlsxEditError` (the overlay may then be half-changed: use a copy). */
export function applyStructureOp(parts: PartOverlay, ctx: StructureContext, op: XlsxStructureOp): StructureResult {
  const info = ctx.sheets[op.sheet];
  const none: StructureResult = { tables: new Map(), hosts: [] };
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
    return none;
  }

  const base: SheetShift = { sheet: info.name, axis: op.axis, at: op.at, delta: op.type === 'xlsx.insert' ? op.count : -op.count };
  const host = info.name;
  const pkg = parts.pkg;

  // Tables first: what happens to each decides how structured references to them change.
  const plans = planTables(parts, info.path, base);
  const tables = new Map<string, TableChange>();
  for (const p of plans) if (!p.next || p.deleted.size) tables.set(p.name.toLowerCase(), { removed: !p.next, columns: p.columns, deleted: p.deleted });
  const hosts: HostTable[] = plans.map((p) => ({ name: p.name, ...p.range }));
  const s: Shift = { ...base, tables };

  // The sheet itself.
  {
    const { head, body, tail, prefix } = splitSheetData(sheetXml);
    if (s.delta > 0) {
      const last = lastCell(body, prefix);
      if ((s.axis === 'row' ? last.row : last.col) + s.delta >= max)
        throw new XlsxEditError(`To prevent possible loss of data, cells can't be shifted off the sheet. Delete the last ${s.axis === 'row' ? 'rows' : 'columns'} first.`);
    }
    const data = shiftSheetData(unshare(body, prefix, () => true), prefix, s, host, true, hosts);
    let xml = shiftSheetParts(head, s, host, true) + data + shiftSheetParts(tail, s, host, true);
    if (s.axis === 'col') xml = shiftCols(xml, s);
    const headers = new Map<string, { kind: 'string'; value: string }>();
    for (const rel of pkg.rels(info.path).values()) {
      if (rel.external) continue;
      const text = parts.text(rel.target);
      if (text === undefined) continue;
      const type = rel.type.slice(rel.type.lastIndexOf('/') + 1);
      if (type === 'table') {
        const plan = plans.find((p) => p.path === rel.target);
        if (!plan) continue;
        if (plan.next) parts.set(rel.target, shiftTable(text, { ...plan, next: plan.next }, s, host, headers));
        else {
          // The whole table was deleted: its part goes, with its place in the sheet.
          removePart(parts, rel.target);
          removeRel(parts, info.path, rel.id);
          xml = mapElements(xml, 'tablePart', (m, whole) => (relIdOf(m.attrs) === rel.id ? '' : whole));
          xml = recount(xml, 'tableParts', 'tablePart');
        }
      } else if (type === 'comments') parts.set(rel.target, shiftComments(text, s));
      else if (type === 'vmlDrawing') parts.set(rel.target, shiftVmlLinks(shiftVml(text, s), s, host));
      else if (type === 'threadedComment') parts.set(rel.target, shiftThreadedComments(text, s));
      else if (type === 'drawing') parts.set(rel.target, shiftDrawing(text, s));
      else if (type === 'pivotTable') parts.set(rel.target, shiftPivotTable(text, s));
      else if (type === 'ctrlProp') parts.set(rel.target, shiftCtrlProp(text, s, host));
    }
    if (headers.size) xml = ctx.patchCells(xml, headers);
    parts.set(info.path, xml);
  }

  // Formulas on the other sheets.
  const tableNames = [...tables.keys()];
  ctx.sheets.forEach((other, i) => {
    if (i === op.sheet || !other.path) return;
    const xml = parts.text(other.path);
    if (xml === undefined) return;
    // Only sheets that name the changing one, or a changed table, can change.
    const lower = xml.toLowerCase();
    const name = escapeXmlText(info.name.toLowerCase());
    const namesTable = tableNames.some((t) => lower.includes(escapeXmlText(t)));
    if (!namesTable && !lower.includes(name) && !lower.includes(name.replace(/'/g, "''")) && !lower.includes(name.replace(/'/g, '&apos;&apos;'))) return;
    const { head, body, tail, prefix } = splitSheetData(xml);
    const data = shiftSheetData(unshare(body, prefix, (f) => namesTable || refersTo(f, s, other.name)), prefix, s, other.name, false);
    parts.set(other.path, shiftSheetParts(head, s, other.name, false) + data + shiftSheetParts(tail, s, other.name, false));
    for (const rel of pkg.rels(other.path).values()) {
      if (rel.external) continue;
      const text = parts.text(rel.target);
      if (!text) continue;
      if (rel.type.endsWith('/table')) {
        const own = getAttr(TABLE_OPEN.exec(text)?.[2] ?? '', 'displayName');
        parts.set(rel.target, text.replace(new RegExp(`<(${P})(calculatedColumnFormula|totalsRowFormula)(\\b[^<>]*)>([^<]*)</\\1\\2>`, 'g'), (_m, p: string, tag: string, a: string, t: string) => `<${p}${tag}${a}>${shiftText(t, (f) => fx(f, s, other.name, own))}</${p}${tag}>`));
      } else if (rel.type.endsWith('/ctrlProp')) parts.set(rel.target, shiftCtrlProp(text, s, other.name));
      else if (rel.type.endsWith('/vmlDrawing')) parts.set(rel.target, shiftVmlLinks(text, s, other.name));
    }
  });

  // Defined names (print areas and titles among them), charts and pivot sources.
  const wb = parts.text(ctx.workbookPath);
  if (wb) parts.set(ctx.workbookPath, mapElements(wb, 'definedName', (m) => (m.inner === undefined ? element('definedName', m) : element('definedName', { ...m, inner: shiftText(m.inner, (f) => fx(f, s, undefined)) }))));
  for (const name of pkg.names()) {
    if (/(^|\/)charts\/chart(ex)?\d*\.xml$/i.test(name)) {
      const text = parts.text(name);
      if (text) parts.set(name, mapElements(text, 'f', (m) => (m.inner === undefined ? element('f', m) : element('f', { ...m, inner: shiftText(m.inner, (f) => fx(f, s, undefined)) }))));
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
        const moved = shiftRange(ref, s);
        // A PivotTable whose source is gone can't be refreshed, and a cache source of #REF! may not open.
        if (!moved) throw new XlsxEditError(`This would delete all the source data of a PivotTable (${sheet}!${ref}). Delete the PivotTable first.`);
        return element('worksheetSource', { ...m, attrs: setAttr(m.attrs, 'ref', moved) });
      }),
    );
  }
  return { tables, hosts };
}

/** Cell edits moved with inserted or deleted rows or columns; edited formulas shifted on every sheet. */
export function shiftEdits(edits: XlsxModel['edits'], target: number, shift: SheetShift, sheets: ReadonlyArray<{ name: string }>, result: StructureResult = { tables: new Map(), hosts: [] }): XlsxModel['edits'] {
  const s: Shift = { ...shift, tables: result.tables };
  const out = new Map<number, ReadonlyMap<string, XlsxCellInput>>();
  for (const [index, cells] of edits) {
    const next = new Map<string, XlsxCellInput>();
    for (const [k, input] of cells) {
      let [r, c] = k.split(',').map(Number) as [number, number];
      const hostTable = index === target ? tableAt(result.hosts, r, c) : undefined;
      if (index === target) {
        const moved = shiftIndex(shift.axis === 'row' ? r : c, shift);
        if (moved === undefined) continue;
        if (shift.axis === 'row') r = moved;
        else c = moved;
      }
      next.set(`${r},${c}`, input.kind === 'formula' ? { kind: 'formula', formula: fx(input.formula, s, sheets[index]?.name, hostTable) } : input);
    }
    if (next.size) out.set(index, next);
  }
  return out;
}
