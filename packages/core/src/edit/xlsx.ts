/**
 * Excel (XLSX) cell editing (E3): values and formulas, saved by patching the original package
 * (ADR-0004). Only the edited sheets' <sheetData> changes, and in it only the edited cells (and the
 * rows they are in): new text is written as inline strings, so the shared strings part is untouched;
 * every edited cell keeps its style. Because any edit can change formula results, the workbook is
 * marked to recalculate when it opens (fullCalcOnLoad) and its calculation chain is dropped (Excel
 * rebuilds it). Every other part of the package is copied byte for byte.
 *
 * Cells that hold a shared formula used by other cells, and cells inside an array or data-table
 * formula, are refused with a message: rewriting them alone would damage the formulas.
 *
 * Rows and columns (XE1) are inserted, deleted, hidden and shown by rewriting every part they
 * touch (`xlsx-structure.ts`). Cell edits are kept in the sheet's current coordinates: each
 * structure change moves them, and the save writes them over the restructured parts.
 */
import { OpcPackage } from '../ooxml/package';
import { attr, decodeEntities, elements, element, relId } from '../xml/parse';
import { escapeXmlText } from '../xml/escape';
import { readZip } from '../zip/archive';
import { patchZip } from '../zip/patch';
import { columnLetters, parseCellRef, parseRange } from '../xlsx/address';
import { isDateFormat } from '../xlsx/numfmt';
import { scanCells, scanRows } from './sheet-xml';
import { PartOverlay, XlsxEditError } from './xlsx-parts';
import type { XlsxStructureOp } from './xlsx-structure';
import type { SheetShift } from '../xlsx/refs';
import type { BaseOp, FormatDriver } from './session';
import { firstXmlElement, xmlElements } from '../xml/elements';

export { XlsxEditError };
export type { XlsxStructureOp };

/** What a cell holds after an edit. */
export type XlsxCellInput =
  | { kind: 'blank' }
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'boolean'; value: boolean }
  /** Without the leading "="; English function names and commas, as stored in the file. */
  | { kind: 'formula'; formula: string };

/** Edited cells by sheet index, then by `row,col` (0-based). Absent: as in the file. */
export interface XlsxModel {
  readonly edits: ReadonlyMap<number, ReadonlyMap<string, XlsxCellInput>>;
  /** Row and column changes, oldest first (absent: none). */
  readonly structure?: readonly XlsxStructureOp[];
}

export type XlsxSetCellsOp = BaseOp & {
  type: 'xlsx.setCells';
  sheet: number;
  /** `null` restores the cell as it is in the file (used by undo). */
  cells: Array<[row: number, col: number, input: XlsxCellInput | null]>;
};

/** Puts back a whole earlier model: the undo of a row or column change. Never exported as a change. */
export type XlsxRestoreOp = BaseOp & { type: 'xlsx.restore'; model: XlsxModel };

export type XlsxOp = XlsxSetCellsOp | XlsxStructureOp | XlsxRestoreOp;

export interface XlsxFile {
  model: XlsxModel;
  driver: FormatDriver<XlsxModel, XlsxOp>;
  /** Package path of each sheet, by the viewer's sheet index (undefined for chart sheets). */
  sheetPaths: Array<string | undefined>;
  /**
   * The file as the viewer should read it for `model`: the original until rows or columns change,
   * then the restructured package (without cell edits, which the viewer lays over it).
   */
  viewBytes(model: XlsxModel): Uint8Array;
  /**
   * Resolves once the row and column engine has loaded (a chunk of its own, requested when the file
   * is opened). Row and column operations applied before then throw.
   */
  ready(): Promise<void>;
}

const key = (r: number, c: number) => `${r},${c}`;

// ---- reading what the user typed ----

export interface ParseInputOptions {
  /** The cell's number format: dates are recognised only in cells formatted as dates. */
  numFmt?: string;
  /** The cell is formatted as Text (format "@"): everything stays text. */
  date1904?: boolean;
}

/** Excel serial for a date (1900 system, with its 1900 leap-year quirk; or 1904). */
function serial(y: number, m: number, d: number, date1904: boolean): number {
  const utc = Date.UTC(y, m - 1, d);
  if (date1904) return (utc - Date.UTC(1904, 0, 1)) / 86_400_000;
  const days = (utc - Date.UTC(1899, 11, 31)) / 86_400_000;
  return days >= 60 ? days + 1 : days;
}

/**
 * What a typed entry means, as in Excel: a leading `'` keeps it as text, a leading `=` is a formula,
 * TRUE / FALSE are booleans, numbers (with %, thousands separators and exponents) are numbers, and in
 * a date-formatted cell, ISO and m/d/y dates are dates. Everything else is text.
 */
export function parseCellInput(text: string, options: ParseInputOptions = {}): XlsxCellInput {
  if (text === '') return { kind: 'blank' };
  if (options.numFmt === '@') return { kind: 'string', value: text };
  if (text.startsWith("'")) return { kind: 'string', value: text.slice(1) };
  if (text.startsWith('=') && text.length > 1) return { kind: 'formula', formula: text.slice(1) };
  const t = text.trim();
  if (/^(true|false)$/i.test(t)) return { kind: 'boolean', value: t.toLowerCase() === 'true' };
  const num = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d*)(\.\d+)?(e[+-]?\d+)?(%?)$/i.exec(t);
  if (num && (num[2] || num[3])) {
    const value = Number(`${num[1]}${(num[2] || '0').replaceAll(',', '')}${num[3] ?? ''}${num[4] ?? ''}`);
    if (Number.isFinite(value)) return { kind: 'number', value: num[5] ? value / 100 : value };
  }
  if (options.numFmt && isDateFormat(options.numFmt)) {
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t);
    const [y, m, d] = iso ? [+iso[1]!, +iso[2]!, +iso[3]!] : us ? [us[3]!.length === 2 ? 2000 + +us[3]! : +us[3]!, +us[1]!, +us[2]!] : [];
    // A real calendar date only (2/31 stays text, as in Excel).
    if (y && m && d && m <= 12 && d <= 31 && new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d) return { kind: 'number', value: serial(y, m, d, !!options.date1904) };
  }
  return { kind: 'string', value: text };
}

// ---- writing cells ----


function cellXml(prefix: string, ref: string, style: string | undefined, input: XlsxCellInput): string | undefined {
  const s = style ? ` s="${style}"` : '';
  const c = `${prefix}c`;
  switch (input.kind) {
    case 'blank':
      // A blank cell is kept only to keep its formatting.
      return style ? `<${c} r="${ref}"${s}/>` : undefined;
    case 'number':
      return `<${c} r="${ref}"${s}><${prefix}v>${input.value}</${prefix}v></${c}>`;
    case 'boolean':
      return `<${c} r="${ref}"${s} t="b"><${prefix}v>${input.value ? 1 : 0}</${prefix}v></${c}>`;
    case 'string':
      return `<${c} r="${ref}"${s} t="inlineStr"><${prefix}is><${prefix}t xml:space="preserve">${escapeXmlText(input.value)}</${prefix}t></${prefix}is></${c}>`;
    case 'formula':
      // No cached value: the workbook recalculates when it opens.
      return `<${c} r="${ref}"${s}><${prefix}f>${escapeXmlText(input.formula)}</${prefix}f></${c}>`;
  }
}

/** Ranges of shared / array / data-table formulas in a <sheetData> body, by their anchor cell. */
function formulaBlocks(body: string, prefix: string) {
  const blocks: Array<{ type: string; anchor: string; ref?: string }> = [];
  // A linear scan (SEC3): each cell with content, then its formula element. Self-closing cells
  // have no formula.
  for (const c of xmlElements(body, 'c')) {
    if (c.inner === undefined || c.prefix !== prefix) continue;
    const f = firstXmlElement(c.inner, 'f', (e) => e.prefix === prefix);
    const type = f && /\bt="(shared|array|dataTable)"/.exec(f.attrs)?.[1];
    if (!type) continue;
    const anchor = /\br="([A-Z]+\d+)"/.exec(c.attrs)?.[1];
    const ref = /\bref="([^"]+)"/.exec(f.attrs)?.[1];
    if (anchor && (ref || type !== 'shared')) blocks.push({ type, anchor, ref });
  }
  return blocks;
}

/** Apply cell edits to a worksheet's XML. */
export function patchSheetXml(xml: string, edits: ReadonlyMap<string, XlsxCellInput>): string {
  if (!edits.size) return xml;
  const open = /<((?:[\w.-]+:)?)sheetData(?=[\s/>])[^<>]*?(\/?)>/.exec(xml);
  if (!open) throw new Error('Damaged worksheet: no <sheetData>.');
  const prefix = open[1]!;
  let body = '';
  let bodyStart = open.index + open[0].length;
  let bodyEnd = bodyStart;
  let head = xml.slice(0, bodyStart);
  let tail = xml.slice(bodyStart);
  if (open[2] === '/') {
    head = `${xml.slice(0, open.index)}${open[0].replace(/\/>$/, '>')}`;
    tail = `</${prefix}sheetData>${xml.slice(bodyStart)}`;
    bodyStart = bodyEnd = head.length;
  } else {
    bodyEnd = xml.indexOf(`</${prefix}sheetData>`, bodyStart);
    if (bodyEnd < 0) throw new Error('Damaged worksheet: <sheetData> is not closed.');
    body = xml.slice(bodyStart, bodyEnd);
    tail = xml.slice(bodyEnd);
  }

  // Cells that must not be rewritten on their own.
  for (const block of formulaBlocks(body, prefix)) {
    const range = block.ref ? parseRange(block.ref) : undefined;
    const anchor = parseCellRef(block.anchor)!;
    for (const k of edits.keys()) {
      const [r, c] = k.split(',').map(Number) as [number, number];
      const inRange = range && r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2;
      const single = range && range.r1 === range.r2 && range.c1 === range.c2;
      const ref = `${columnLetters(c)}${r + 1}`;
      if (block.type === 'shared' && r === anchor.row && c === anchor.col && !single)
        throw new XlsxEditError(`${ref} holds a shared formula that other cells use, so it cannot be changed here.`);
      if (block.type !== 'shared' && inRange && !single) throw new XlsxEditError(`${ref} is part of an ${block.type === 'array' ? 'array' : 'data table'} formula (${block.ref}), so it cannot be changed on its own.`);
    }
  }

  // Edits grouped by row, in row order.
  const byRow = new Map<number, Array<[number, XlsxCellInput]>>();
  for (const [k, input] of edits) {
    const [r, c] = k.split(',').map(Number) as [number, number];
    let list = byRow.get(r);
    if (!list) byRow.set(r, (list = []));
    list.push([c, input]);
  }
  const rows = scanRows(body, prefix);
  const out: string[] = [];
  let at = 0;
  let ri = 0;
  for (const r of [...byRow.keys()].sort((a, b) => a - b)) {
    const cells = byRow.get(r)!.sort((a, b) => a[0] - b[0]);
    while (ri < rows.length && rows[ri]!.row < r) ri++;
    const existing = rows[ri]?.row === r ? rows[ri] : undefined;
    if (!existing) {
      // A new row, before the first row after it.
      const insertAt = rows[ri]?.start ?? body.length;
      out.push(body.slice(at, insertAt));
      const inner = cells.map(([c, input]) => cellXml(prefix, `${columnLetters(c)}${r + 1}`, undefined, input) ?? '').join('');
      if (inner) out.push(`<${prefix}row r="${r + 1}">${inner}</${prefix}row>`);
      at = insertAt;
      continue;
    }
    out.push(body.slice(at, existing.start));
    const content = body.slice(existing.inner.start, existing.inner.end);
    const spans = scanCells(content, prefix);
    const parts: string[] = [];
    let ci = 0;
    let pos = 0;
    for (const [c, input] of cells) {
      while (ci < spans.length && spans[ci]!.col < c) ci++;
      const span = spans[ci]?.col === c ? spans[ci] : undefined;
      const ref = `${columnLetters(c)}${r + 1}`;
      const xmlCell = cellXml(prefix, ref, span?.style, input) ?? '';
      if (span) {
        parts.push(content.slice(pos, span.start), xmlCell);
        pos = span.end;
        ci++;
      } else {
        const insertAt = spans[ci]?.start ?? content.length;
        parts.push(content.slice(pos, insertAt), xmlCell);
        pos = insertAt;
      }
    }
    parts.push(content.slice(pos));
    const newContent = parts.join('');
    // The row's own attributes stay; the `spans` hint is dropped when cells were added outside it.
    const openTag = existing.selfClosing ? `${existing.open.slice(0, -2).trimEnd()}>` : existing.open;
    out.push(newContent || !existing.selfClosing ? `${openTag.replace(/\sspans="[^"]*"/, '')}${newContent}</${prefix}row>` : existing.open);
    at = existing.end;
    ri++;
  }
  out.push(body.slice(at));
  return head + out.join('') + tail;
}

// ---- table headers ----

interface HeaderTable {
  path: string;
  xml: string;
  name: string;
  /** The header row and its columns (0-based). */
  row: number;
  c1: number;
  c2: number;
}

const TABLE_COLUMN = /<((?:[\w.-]+:)?)tableColumn(?=[\s/>])([^<>]*?)(\/?)>/g;
const NAME_ATTR = /(\sname=)"([^"]*)"/;

/** The tables with a header row on a sheet, as `text` (the current parts) holds them. */
function headerTables(pkg: OpcPackage, sheetPath: string, text: (path: string) => string | undefined): HeaderTable[] {
  const out: HeaderTable[] = [];
  for (const rel of pkg.rels(sheetPath).values()) {
    if (!rel.type.endsWith('/table')) continue;
    const xml = text(rel.target);
    const open = xml && /<(?:[\w.-]+:)?table(?=[\s/>])([^<>]*)>/.exec(xml);
    if (!xml || !open) continue;
    const get = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(open[1]!)?.[1];
    const range = parseRange(get('ref') ?? '');
    if (!range || get('headerRowCount') === '0') continue;
    out.push({ path: rel.target, xml, name: decodeEntities(get('displayName') ?? get('name') ?? ''), row: range.r1, c1: range.c1, c2: range.c2 });
  }
  return out;
}

/** The header cell of a table that (row, col) is, if any. */
const headerAt = (tables: HeaderTable[], r: number, c: number) => tables.find((t) => t.row === r && c >= t.c1 && c <= t.c2);

/**
 * Edits of table header cells, as Excel makes them: the header becomes text, and the table column
 * takes it as its name (a blank header becomes "ColumnN", and a name another column has gets a
 * number, as in Excel). Returns the edits to write, and sets the changed table parts.
 */
function renameHeaderColumns(tables: HeaderTable[], edits: ReadonlyMap<string, XlsxCellInput>, setPart: (path: string, text: string) => void): ReadonlyMap<string, XlsxCellInput> {
  let out: Map<string, XlsxCellInput> | undefined;
  for (const t of tables) {
    const cols = [...t.xml.matchAll(TABLE_COLUMN)];
    if (cols.length !== t.c2 - t.c1 + 1) continue;
    const names = cols.map((m) => decodeEntities(NAME_ATTR.exec(m[2]!)?.[2] ?? ''));
    let changed = false;
    for (let c = t.c1; c <= t.c2; c++) {
      const input = edits.get(key(t.row, c));
      if (!input) continue;
      const i = c - t.c1;
      let text = input.kind === 'string' ? input.value : input.kind === 'number' ? String(input.value) : input.kind === 'boolean' ? (input.value ? 'TRUE' : 'FALSE') : input.kind === 'formula' ? `=${input.formula}` : '';
      if (!text) text = `Column${i + 1}`;
      const taken = (name: string) => names.some((n, j) => j !== i && n.toLowerCase() === name.toLowerCase());
      if (taken(text)) {
        let n = 2;
        while (taken(`${text}${n}`)) n++;
        text = `${text}${n}`;
      }
      names[i] = text;
      changed = true;
      out ??= new Map(edits);
      out.set(key(t.row, c), { kind: 'string', value: text });
    }
    if (!changed) continue;
    let i = 0;
    // Line breaks in a column name are written as _x000a_, as Excel does.
    const xml = t.xml.replace(TABLE_COLUMN, (_whole: string, prefix: string, attrs: string, close: string) => {
      const name = escapeXmlText(names[i++]!.replace(/\r?\n/g, '_x000a_')).replace(/"/g, '&quot;');
      const next = NAME_ATTR.test(attrs) ? attrs.replace(NAME_ATTR, `$1"${name}"`) : `${attrs} name="${name}"`;
      return `<${prefix}tableColumn${next}${close}>`;
    });
    setPart(t.path, xml);
  }
  return out ?? edits;
}

// ---- the package ----

/** Mark the workbook to recalculate when it opens. */
export function setFullCalcOnLoad(xml: string): string {
  const calcPr = /<((?:[\w.-]+:)?)calcPr\b([^<>]*?)(\/?)>/.exec(xml);
  if (calcPr) {
    const attrs = /\bfullCalcOnLoad="[^"]*"/.test(calcPr[2]!) ? calcPr[2]!.replace(/\bfullCalcOnLoad="[^"]*"/, 'fullCalcOnLoad="1"') : `${calcPr[2]} fullCalcOnLoad="1"`;
    return xml.slice(0, calcPr.index) + `<${calcPr[1]}calcPr${attrs}${calcPr[3]}>` + xml.slice(calcPr.index + calcPr[0].length);
  }
  // <calcPr> goes after the last of <sheets>, <functionGroups>, <externalReferences> and
  // <definedNames> (CT_Workbook's order); each may be written open-and-closed or self-closing.
  for (const name of ['definedNames', 'externalReferences', 'functionGroups', 'sheets']) {
    const end = new RegExp(`<\\/((?:[\\w.-]+:)?)${name}>|<((?:[\\w.-]+:)?)${name}\\b[^<>]*\\/>`).exec(xml);
    if (!end) continue;
    const prefix = end[1] ?? end[2] ?? '';
    const at = end.index + end[0].length;
    return `${xml.slice(0, at)}<${prefix}calcPr fullCalcOnLoad="1"/>${xml.slice(at)}`;
  }
  return xml;
}

/** Open an XLSX package for editing. */
export function openXlsxForEditing(bytes: Uint8Array): XlsxFile {
  const pkg = new OpcPackage(bytes);
  const workbookPath = pkg.mainPart() ?? 'xl/workbook.xml';
  const workbookXml = pkg.xml(workbookPath);
  if (!workbookXml) throw new Error('This file has no workbook part; it may not be an Excel file.');
  const rels = pkg.rels(workbookPath);
  // The same sheets, in the same order, as the viewer reads them.
  const sheetPaths: Array<string | undefined> = [];
  const sheets: Array<{ name: string; path?: string }> = [];
  for (const s of elements(element(workbookXml, 'sheets'), 'sheet')) {
    const rel = rels.get(relId(s) ?? '');
    if (rel?.type.endsWith('/worksheet') && !pkg.has(rel.target)) continue;
    const path = rel?.type.endsWith('/worksheet') ? rel.target : undefined;
    sheetPaths.push(path);
    sheets.push({ name: attr(s, 'name') ?? '', path });
  }
  const calcChainRel = [...rels.values()].find((r) => r.type.endsWith('/calcChain'));
  const archive = readZip(bytes);
  const entryName = (path: string) => archive.entries.find((e) => e.path.toLowerCase() === path.toLowerCase())?.path ?? path;
  const ctx = { workbookPath, sheets, patchCells: patchSheetXml };
  // The row and column engine is loaded on its own (it is most of XE1's code).
  let engine: typeof import('./xlsx-structure') | undefined;
  const loading = import('./xlsx-structure').then((m) => {
    engine = m;
  });
  loading.catch(() => undefined);
  const need = () => {
    if (!engine) throw new XlsxEditError('Row and column editing is still loading. Try again in a moment.');
    return engine;
  };

  // The restructured parts for each list of structure changes (shared by models after undo/redo).
  const NONE: readonly XlsxStructureOp[] = [];
  const overlays = new WeakMap<readonly XlsxStructureOp[], PartOverlay>([[NONE, new PartOverlay(pkg)]]);
  const overlayFor = (structure: readonly XlsxStructureOp[] = NONE): PartOverlay => {
    let parts = overlays.get(structure);
    if (!parts) {
      parts = new PartOverlay(pkg);
      for (const op of structure) need().applyStructureOp(parts, ctx, op);
      overlays.set(structure, parts);
    }
    return parts;
  };
  const enc = new TextEncoder();
  const zipOf = (parts: PartOverlay) => {
    const changes = new Map<string, Uint8Array | null>();
    for (const { path, text } of parts.changes()) changes.set(entryName(path), text === null ? null : enc.encode(text));
    return patchZip(bytes, changes, { archive });
  };
  const views = new WeakMap<readonly XlsxStructureOp[], Uint8Array>();

  const driver: FormatDriver<XlsxModel, XlsxOp> = {
    format: 'xlsx',
    apply(model, op) {
      if (op.type === 'xlsx.restore') return { model: op.model, inverse: { type: 'xlsx.restore', model } };
      if (!sheetPaths[op.sheet]) throw new XlsxEditError('This sheet cannot be edited.');
      if (op.type !== 'xlsx.setCells') {
        const structure = [...(model.structure ?? NONE), op];
        const parts = overlayFor(model.structure).clone();
        const { applyStructureOp, shiftEdits } = need();
        const result = applyStructureOp(parts, ctx, op);
        overlays.set(structure, parts);
        let edits = model.edits;
        if (op.type === 'xlsx.insert' || op.type === 'xlsx.delete') {
          const shift: SheetShift = { sheet: sheets[op.sheet]!.name, axis: op.axis, at: op.at, delta: op.type === 'xlsx.insert' ? op.count : -op.count };
          edits = shiftEdits(model.edits, op.sheet, shift, sheets, result);
        }
        return { model: { edits, structure }, inverse: { type: 'xlsx.restore', model } };
      }
      if (op.cells.some(([, , input]) => input?.kind === 'formula')) {
        const parts = overlayFor(model.structure);
        const tables = headerTables(pkg, sheetPaths[op.sheet]!, (path) => parts.text(path));
        for (const [r, c, input] of op.cells) {
          const t = input?.kind === 'formula' ? headerAt(tables, r, c) : undefined;
          if (t) throw new XlsxEditError(`${columnLetters(c)}${r + 1} is a header of table ${t.name}. A header holds text, not a formula.`);
        }
      }
      const edits = new Map(model.edits);
      const sheet = new Map(edits.get(op.sheet));
      const inverse: XlsxSetCellsOp['cells'] = [];
      for (const [r, c, input] of op.cells) {
        if (r < 0 || c < 0 || r > 1_048_575 || c > 16_383) throw new RangeError(`No cell at row ${r + 1}, column ${c + 1}.`);
        const k = key(r, c);
        inverse.unshift([r, c, sheet.get(k) ?? null]);
        if (input) sheet.set(k, input);
        else sheet.delete(k);
      }
      if (sheet.size) edits.set(op.sheet, sheet);
      else edits.delete(op.sheet);
      return { model: { edits, structure: model.structure }, inverse: { type: 'xlsx.setCells', sheet: op.sheet, cells: inverse } };
    },
    async serialize(original, model) {
      if (!model.edits.size && !model.structure?.length) return original;
      if (model.structure?.length) await loading;
      const parts = overlayFor(model.structure).clone();
      for (const [index, edits] of model.edits) {
        const path = sheetPaths[index]!;
        const tables = headerTables(pkg, path, (p) => parts.text(p));
        const written = renameHeaderColumns(tables, edits, (p, text) => parts.set(p, text));
        parts.set(path, patchSheetXml(parts.text(path) ?? '', written));
      }
      // Recalculate on open; the calculation chain is rebuilt by Excel.
      const wbText = parts.text(workbookPath);
      if (wbText) parts.set(workbookPath, setFullCalcOnLoad(wbText));
      if (calcChainRel) {
        parts.set(calcChainRel.target, null);
        const slash = workbookPath.lastIndexOf('/') + 1;
        const relsPath = `${workbookPath.slice(0, slash)}_rels/${workbookPath.slice(slash)}.rels`;
        const relsText = parts.text(relsPath);
        if (relsText) parts.set(relsPath, relsText.replace(new RegExp(`<Relationship\\b[^<>]*\\bId="${calcChainRel.id}"[^<>]*/>`), ''));
        const types = parts.text('[Content_Types].xml');
        if (types) parts.set('[Content_Types].xml', types.replace(new RegExp(`<Override\\b[^<>]*PartName="/${calcChainRel.target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^<>]*/>`, 'i'), ''));
      }
      return zipOf(parts);
    },
    groupKey: (op) => (op.type === 'xlsx.setCells' && op.cells.length === 1 ? `cell:${op.sheet}:${op.cells[0]![0]}:${op.cells[0]![1]}` : undefined),
  };
  const viewBytes = (model: XlsxModel) => {
    const structure = model.structure;
    if (!structure?.length) return bytes;
    let view = views.get(structure);
    if (!view) views.set(structure, (view = zipOf(overlayFor(structure))));
    return view;
  };
  return { model: { edits: new Map() }, driver, sheetPaths, viewBytes, ready: () => loading };
}
