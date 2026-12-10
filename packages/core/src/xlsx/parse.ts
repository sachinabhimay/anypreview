import { OpcPackage, type Relationship } from '../ooxml/package';
import { attr, boolAttr, element, elements, localName, numAttr, parseXml, path, textContent, relId, type XmlElement } from '../xml/parse';
import { safeHref } from '../links';
import { scanSheetData, splitSheetData, type RawCell } from './sheetData';
import { emptyCells, packCells } from './cells';
import { readIndexedPalette, readThemeColors, type ColorContext } from './colors';
import { parseChartPart } from '../chart/parse';
import { DEFAULT_CLR_MAP, readColorScheme, type ColorContext as DrawingColorContext } from '../drawingml/color';
import { emuPx } from '../drawingml/fill';
import { formatValue, isDateFormat, isoToSerial } from './numfmt';
import { readFont, readStyles } from './styles';
import { metafileToSvgBytes } from '../metafile';
import { readShapeTree } from '../pptx/parse';
import { evaluateConditionalFormats, readConditionalFormats } from './conditional';
import { readTable } from './tables';
import { readDefinedNames } from './names';
import type { Cell, CellAnchor, ColInfo, DiffStyle, FontStyle, MergeRange, RowInfo, Sheet, SheetComment, SheetDrawing, SheetTable, TableStyleElements, TextRun, Workbook } from './types';

/** Column letters → 0-based index ("A" → 0, "AA" → 26). */
export function columnIndex(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}

/** 0-based index → column letters. */
export function columnLetters(index: number): string {
  let s = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** "B3" → { row: 2, col: 1 }. Absolute markers ($) are ignored. */
export function parseCellRef(ref: string): { row: number; col: number } | undefined {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (!m) return undefined;
  return { col: columnIndex(m[1]!.toUpperCase()), row: Number(m[2]) - 1 };
}

export function parseRange(ref: string): MergeRange | undefined {
  const [a, b = a] = ref.split(':') as [string, string?];
  const s = parseCellRef(a);
  const e = parseCellRef(b!);
  if (!s || !e) return undefined;
  return { r1: Math.min(s.row, e.row), c1: Math.min(s.col, e.col), r2: Math.max(s.row, e.row), c2: Math.max(s.col, e.col) };
}

/** Excel escapes control characters in strings as _xHHHH_. */
function unescapeOoxml(s: string): string {
  return s.indexOf('_x') === -1 ? s : s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

interface SharedString {
  text: string;
  runs?: TextRun[];
}

/** Text of an <si> or <is>: either a single <t>, or <r> runs. Phonetic runs (<rPh>) are skipped. */
function readStringItem(si: XmlElement, ctx: ColorContext): SharedString {
  const runEls = elements(si, 'r');
  if (!runEls.length) return { text: unescapeOoxml(textContent(element(si, 't'))) };
  const runs: TextRun[] = runEls.map((r) => {
    const font = readFont(element(r, 'rPr'), ctx);
    return { text: unescapeOoxml(textContent(element(r, 't'))), font: Object.keys(font).length ? font : undefined };
  });
  return { text: runs.map((r) => r.text).join(''), runs };
}

/** Excel column width (characters) → CSS pixels, per ECMA-376 §18.3.1.13. */
function widthToPx(chars: number, mdw: number): number {
  return Math.trunc(((256 * chars + Math.trunc(128 / mdw)) / 256) * mdw);
}

const ptToPx = (pt: number) => Math.round((pt * 4) / 3);

/** Approximate maximum digit width (px) of the workbook's default font. */
function maxDigitWidth(font: FontStyle): number {
  return Math.max(5, Math.round(font.size * 0.64));
}

export interface ParseXlsxOptions {
  /** Skip cells beyond this many rows per sheet (protects the main thread on huge files). */
  maxRows?: number;
}

/** Parse an XLSX / XLSM / XLTX file into a renderable workbook model, every sheet included. */
export function parseXlsx(bytes: Uint8Array, options: ParseXlsxOptions = {}): Workbook {
  const reader = openXlsx(bytes, options);
  reader.workbook.sheets.forEach((_, i) => reader.readSheet(i));
  return reader.workbook;
}

/** A workbook opened for reading one sheet at a time. */
export interface XlsxReader {
  /**
   * Styles and every sheet's name and state. Sheets not read yet are placeholders with
   * `pending: true`; `readSheet` replaces them.
   */
  workbook: Workbook;
  /**
   * Read sheet `index` (cells, drawings, comments, conditional formatting), put it in
   * `workbook.sheets` and return it with the images its drawings use. Reading it again returns the
   * same sheet.
   */
  readSheet(index: number): { sheet: Sheet; media: Workbook['media'] };
}

/**
 * Open an XLSX file without reading its sheets yet. The shared parts (styles, shared strings,
 * theme) are read now; each worksheet's XML is decompressed and parsed only when it is asked for.
 */
export function openXlsx(bytes: Uint8Array, options: ParseXlsxOptions = {}): XlsxReader {
  const pkg = new OpcPackage(bytes);
  const workbookPath = pkg.mainPart() ?? 'xl/workbook.xml';
  const workbookXml = pkg.xml(workbookPath);
  if (!workbookXml) throw new Error('This file has no workbook part; it may not be an Excel file.');

  const themeRel = pkg.relOfType(workbookPath, 'theme');
  const stylesRel = pkg.relOfType(workbookPath, 'styles');
  const stringsRel = pkg.relOfType(workbookPath, 'sharedStrings');
  const stylesDoc = stylesRel ? pkg.xml(stylesRel.target) : undefined;
  const ctx: ColorContext = {
    theme: readThemeColors(themeRel ? pkg.xml(themeRel.target) : undefined),
    indexed: readIndexedPalette(stylesDoc),
  };
  const { styles, dxfs, defaultFont, tableStyles } = readStyles(stylesDoc, ctx);
  const date1904 = boolAttr(element(workbookXml, 'workbookPr'), 'date1904');

  const rels = pkg.rels(workbookPath);
  const media = new Map<string, { bytes: Uint8Array; mime: string }>();
  const workbook: Workbook = { sheets: [], styles, dxfs, date1904, defaultFont, media, tableStyles, definedNames: [] };
  // Position of each <sheet> in the file → its index in workbook.sheets (for localSheetId).
  const sheetAt = new Map<number, number>();
  let position = -1;
  const sources: Array<{ name: string; state: Sheet['state']; rel?: Relationship }> = [];
  for (const s of elements(element(workbookXml, 'sheets'), 'sheet')) {
    position++;
    const rel = rels.get(relId(s) ?? '');
    const name = attr(s, 'name') ?? `Sheet${sources.length + 1}`;
    const state = (attr(s, 'state') ?? 'visible') as Sheet['state'];
    // A worksheet part that is missing from the package is left out, as Excel does.
    if (rel?.type.endsWith('/worksheet') && !pkg.has(rel.target)) continue;
    sheetAt.set(position, sources.length);
    sources.push({ name, state, rel });
    const placeholder = emptySheet(name, state, defaultFont);
    placeholder.pending = true;
    placeholder.isChartSheet = !!rel?.type.endsWith('/chartsheet');
    // The tab colour is in <sheetPr>, at the start of the part: read just that much.
    if (rel?.type.endsWith('/worksheet')) {
      const head = pkg.head(rel.target, 8192) ?? '';
      const pr = /<(?:[\w.-]+:)?sheetPr[\s>][\s\S]*?(?:<\/(?:[\w.-]+:)?sheetPr>|(?=<(?:[\w.-]+:)?(?:dimension|sheetViews|sheetFormatPr|cols|sheetData)[\s/>]))/.exec(head);
      const tab = pr && /<(?:[\w.-]+:)?tabColor\b[^<>]*\/?>/.exec(pr[0]);
      if (tab) placeholder.tabColor = resolveTab(parseXml(tab[0].replace(/<[\w.-]+:/, '<')), ctx) ?? undefined;
    }
    workbook.sheets.push(placeholder);
  }
  workbook.definedNames = readDefinedNames(workbookXml, workbook.sheets, (i) => sheetAt.get(i));

  // Shared strings and comment authors are read with the first sheet that needs them.
  let shared: SharedString[] | undefined;
  let persons: Map<string, string> | undefined;
  const sheetContext = (sheetPath: string): SheetContext => {
    shared ??= stringsRel ? elements(pkg.xml(stringsRel.target), 'si').map((si) => readStringItem(si, ctx)) : [];
    if (!persons) {
      persons = new Map();
      const personRel = [...rels.values()].find((r) => r.type.endsWith('/person'));
      for (const p of elements(personRel ? pkg.xml(personRel.target) : undefined, 'person')) {
        const id = attr(p, 'id');
        if (id) persons.set(id, attr(p, 'displayName') ?? '');
      }
    }
    return { pkg, sheetPath, shared, styles, dxfs, tableStyles, persons, defaultFont, ctx, date1904, maxRows: options.maxRows ?? Infinity };
  };
  const drawingCtx = (sheetMedia: Workbook['media']): DrawingContext => ({
    pkg,
    media: sheetMedia,
    color: { scheme: readColorScheme(themeRel ? pkg.xml(themeRel.target) : undefined), clrMap: DEFAULT_CLR_MAP },
    themePath: themeRel?.target,
  });

  const done = new Map<number, { sheet: Sheet; media: Workbook['media'] }>();
  const readSheet = (index: number) => {
    const hit = done.get(index);
    if (hit) return hit;
    const src = sources[index];
    if (!src) throw new RangeError(`This workbook has no sheet ${index}.`);
    const { name, state, rel } = src;
    const sheetMedia: Workbook['media'] = new Map();
    let sheet: Sheet;
    if (rel?.type.endsWith('/chartsheet')) {
      sheet = emptySheet(name, state, defaultFont);
      sheet.isChartSheet = true;
      sheet.drawings = readDrawings(element(pkg.xml(rel.target), 'drawing'), rel.target, drawingCtx(sheetMedia), sheet.unsupported);
    } else if (!rel || !rel.type.endsWith('/worksheet')) {
      // Dialog and macro sheets: listed so the tab exists, rendered as unsupported.
      sheet = emptySheet(name, state, defaultFont, ['non-worksheet sheet']);
    } else {
      // Rows and cells are streamed from the text; only the rest of the sheet becomes an XML tree.
      // The worksheet's bytes are not kept: each sheet is read once.
      const { rest, sheetData } = splitSheetData(pkg.text(rel.target, false) ?? '');
      const doc = parseXml(rest);
      sheet = readSheetXml(doc, sheetData, name, state, sheetContext(rel.target));
      sheet.drawings = readDrawings(element(doc, 'drawing'), rel.target, drawingCtx(sheetMedia), sheet.unsupported);
    }
    for (const [p, m] of sheetMedia) media.set(p, m);
    workbook.sheets[index] = sheet;
    const result = { sheet, media: sheetMedia };
    done.set(index, result);
    return result;
  };
  return { workbook, readSheet };
}

export function emptySheet(name: string, state: Sheet['state'], font: FontStyle, unsupported: string[] = []): Sheet {
  const mdw = maxDigitWidth(font);
  return {
    name,
    state,
    cells: emptyCells(),
    rowCount: 0,
    colCount: 0,
    rows: new Map(),
    cols: new Map(),
    merges: [],
    frozenRows: 0,
    frozenCols: 0,
    showGridLines: true,
    defaultColWidth: widthToPx(8.43, mdw),
    defaultRowHeight: ptToPx(15),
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

interface DrawingContext {
  pkg: OpcPackage;
  media: Map<string, { bytes: Uint8Array; mime: string }>;
  color: DrawingColorContext;
  themePath?: string;
}

const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };

function readAnchor(el: XmlElement | undefined): CellAnchor | undefined {
  if (!el) return undefined;
  const n = (name: string) => Number(textContent(element(el, name)) || 0);
  return { col: n('col'), row: n('row'), colOff: emuPx(n('colOff')), rowOff: emuPx(n('rowOff')) };
}

/** Charts, pictures, shapes and text boxes in a sheet's drawing part (xdr:wsDr). */
function readDrawings(drawingEl: XmlElement | undefined, sheetPath: string, c: DrawingContext, unsupported: string[]): SheetDrawing[] {
  const rel = drawingEl ? c.pkg.rels(sheetPath).get(relId(drawingEl) ?? '') : undefined;
  const doc = rel ? c.pkg.xml(rel.target) : undefined;
  if (!rel || !doc) return [];
  const drawingRels = c.pkg.rels(rel.target);
  const out: SheetDrawing[] = [];
  const note = (u: string) => {
    if (!unsupported.includes(u)) unsupported.push(u);
  };
  for (const anchor of elements(doc)) {
    const tag = localName(anchor.name);
    if (!tag.endsWith('Anchor')) continue;
    const ext = element(anchor, 'ext');
    const pos = element(anchor, 'pos');
    const base: Omit<SheetDrawing, 'kind'> = {
      from: readAnchor(element(anchor, 'from')),
      to: tag === 'twoCellAnchor' ? readAnchor(element(anchor, 'to')) : undefined,
      size: ext ? { w: emuPx(numAttr(ext, 'cx')), h: emuPx(numAttr(ext, 'cy')) } : undefined,
      pos: pos ? { x: emuPx(numAttr(pos, 'x')), y: emuPx(numAttr(pos, 'y')) } : undefined,
    };
    let content = elements(anchor).find((e) => ['graphicFrame', 'pic', 'sp', 'grpSp', 'cxnSp', 'AlternateContent'].includes(localName(e.name)));
    // Newer shape features come wrapped with a fallback for older readers; take the fallback.
    if (content && localName(content.name) === 'AlternateContent') content = elements(element(content, 'Fallback') ?? element(content, 'Choice'))[0];
    if (!content) continue;
    const kind = localName(content.name);
    const name = attr(findDescendant(content, 'cNvPr'), 'name');
    if (kind === 'graphicFrame') {
      const data = findDescendant(content, 'graphicData');
      const uri = attr(data, 'uri') ?? '';
      const chartRel = drawingRels.get(relId(findDescendant(data, 'chart')) ?? '');
      if (uri.endsWith('/chart') && chartRel) {
        try {
          const chart = parseChartPart(c.pkg, chartRel.target, c.color);
          for (const u of chart.unsupported) note(u);
          out.push({ ...base, kind: 'chart', chart, name });
          continue;
        } catch {
          // fall through
        }
      }
      note(uri.includes('chartex') ? 'Office 2016 chart types (waterfall, treemap, ...)' : 'some charts');
      out.push({ ...base, kind: 'placeholder', name: name ?? 'Chart' });
    } else if (kind === 'pic') {
      const imgRel = drawingRels.get(attr(findDescendant(content, 'blip'), 'embed') ?? '');
      if (imgRel && !imgRel.external) {
        const ext2 = imgRel.target.split('.').pop()?.toLowerCase() ?? '';
        const mime = IMAGE_MIME[ext2];
        const bytes = c.pkg.bytes(imgRel.target);
        if (mime && bytes) {
          c.media.set(imgRel.target, { bytes, mime });
          out.push({ ...base, kind: 'image', src: imgRel.target, name });
          continue;
        }
        // EMF / WMF: converted to SVG.
        const svg = (ext2 === 'emf' || ext2 === 'wmf') && bytes ? metafileToSvgBytes(bytes) : undefined;
        if (svg) {
          const svgPath = `${imgRel.target}#svg`;
          c.media.set(svgPath, { bytes: svg, mime: 'image/svg+xml' });
          out.push({ ...base, kind: 'image', src: svgPath, name });
          continue;
        }
        note(ext2 === 'emf' || ext2 === 'wmf' ? 'some EMF/WMF images (EMF+ only)' : 'some images');
      }
      out.push({ ...base, kind: 'placeholder', name: name ?? 'Picture' });
    } else {
      // Shapes, text boxes and groups: the PowerPoint shape reader, on a one-shape tree.
      try {
        const tree: XmlElement = { name: 'spTree', attrs: {}, children: [content] };
        const shapes = readShapeTree(c.pkg, tree, rel.target, c.themePath);
        for (const [p, m] of shapes.media) c.media.set(p, m);
        for (const u of shapes.unsupported) note(u);
        if (shapes.elements.length) {
          const xs = shapes.elements.flatMap((e) => [e.x, e.x + e.w]);
          const ys = shapes.elements.flatMap((e) => [e.y, e.y + e.h]);
          const frame = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
          out.push({ ...base, kind: 'shapes', elements: shapes.elements, frame, name });
          continue;
        }
      } catch {
        // fall through to the note
      }
      note('some shapes');
    }
  }
  return out;
}

function findDescendant(el: XmlElement | undefined, local: string): XmlElement | undefined {
  if (!el) return undefined;
  for (const ch of el.children) {
    if (typeof ch === 'string') continue;
    if (localName(ch.name) === local) return ch;
    const hit = findDescendant(ch, local);
    if (hit) return hit;
  }
  return undefined;
}

interface SheetContext {
  pkg: OpcPackage;
  sheetPath: string;
  shared: SharedString[];
  styles: Workbook['styles'];
  dxfs: DiffStyle[];
  tableStyles: Map<string, TableStyleElements>;
  persons: Map<string, string>;
  defaultFont: FontStyle;
  ctx: ColorContext;
  date1904: boolean;
  maxRows: number;
}

function readSheetXml(doc: XmlElement, sheetData: string | undefined, name: string, state: Sheet['state'], c: SheetContext): Sheet {
  const sheet = emptySheet(name, state, c.defaultFont);
  const mdw = maxDigitWidth(c.defaultFont);

  const sheetPr = element(doc, 'sheetPr');
  sheet.tabColor = sheetPr ? (resolveTab(element(sheetPr, 'tabColor'), c.ctx) ?? undefined) : undefined;

  const view = path(doc, 'sheetViews', 'sheetView');
  sheet.showGridLines = boolAttr(view, 'showGridLines', true);
  sheet.rightToLeft = boolAttr(view, 'rightToLeft');
  const pane = element(view, 'pane');
  const paneState = attr(pane, 'state');
  if (pane && (paneState === 'frozen' || paneState === 'frozenSplit')) {
    sheet.frozenCols = Math.max(0, Math.round(numAttr(pane, 'xSplit') ?? 0));
    sheet.frozenRows = Math.max(0, Math.round(numAttr(pane, 'ySplit') ?? 0));
  }

  const fmt = element(doc, 'sheetFormatPr');
  const defaultColWidth = numAttr(fmt, 'defaultColWidth');
  const baseColWidth = numAttr(fmt, 'baseColWidth') ?? 8;
  sheet.defaultColWidth = defaultColWidth ? widthToPx(defaultColWidth, mdw) : baseColWidth * mdw + 2 * Math.ceil(mdw / 4) + 1 + 4;
  sheet.defaultRowHeight = ptToPx(numAttr(fmt, 'defaultRowHeight') ?? c.defaultFont.size * (15 / 11));

  for (const col of elements(element(doc, 'cols'), 'col')) {
    const min = (numAttr(col, 'min') ?? 1) - 1;
    const max = Math.min((numAttr(col, 'max') ?? min + 1) - 1, 16383);
    const width = numAttr(col, 'width');
    const info: ColInfo = {
      width: width !== undefined ? widthToPx(width, mdw) : undefined,
      hidden: boolAttr(col, 'hidden') || width === 0,
      style: numAttr(col, 'style'),
    };
    for (let i = min; i <= max; i++) sheet.cols.set(i, info);
  }

  // Built as row → column → cell, then packed (see cells.ts).
  const cells = new Map<number, Map<number, Cell>>();
  let rowCount = 0;
  let colCount = 0;
  let nextRow = 0;
  const isTrue = (v: string | undefined) => v === '1' || v === 'true';
  if (sheetData !== undefined) {
    scanSheetData(sheetData, (ra, rawCells) => {
      const r = (ra.r ? Number(ra.r) : nextRow + 1) - 1;
      nextRow = r + 1;
      if (r >= c.maxRows) return false;
      const ht = ra.ht !== undefined ? Number(ra.ht) : undefined;
      const info: RowInfo = {
        height: ht !== undefined && (isTrue(ra.customHeight) || ht > 0) ? ptToPx(ht) : undefined,
        hidden: isTrue(ra.hidden),
        style: isTrue(ra.customFormat) && ra.s !== undefined ? Number(ra.s) : undefined,
      };
      if (info.height !== undefined || info.hidden || info.style !== undefined) sheet.rows.set(r, info);
      let rowCells: Map<number, Cell> | undefined;
      let nextCol = 0;
      for (const raw of rawCells) {
        const col = raw.attrs.r ? (parseCellRef(raw.attrs.r)?.col ?? nextCol) : nextCol;
        nextCol = col + 1;
        const cell = readRawCell(raw, c);
        if (!cell) continue;
        rowCells ??= new Map();
        rowCells.set(col, cell);
        if (col + 1 > colCount) colCount = col + 1;
        if (r + 1 > rowCount) rowCount = r + 1;
      }
      if (rowCells) cells.set(r, rowCells);
      return true;
    });
  }
  for (const rowEl of elements(element(doc, 'sheetData'), 'row')) {
    const r = (numAttr(rowEl, 'r') ?? nextRow + 1) - 1;
    nextRow = r + 1;
    if (r >= c.maxRows) break;
    const ht = numAttr(rowEl, 'ht');
    const info: RowInfo = {
      height: ht !== undefined && (boolAttr(rowEl, 'customHeight') || ht > 0) ? ptToPx(ht) : undefined,
      hidden: boolAttr(rowEl, 'hidden'),
      style: boolAttr(rowEl, 'customFormat') ? numAttr(rowEl, 's') : undefined,
    };
    if (info.height !== undefined || info.hidden || info.style !== undefined) sheet.rows.set(r, info);

    let rowCells: Map<number, Cell> | undefined;
    let nextCol = 0;
    for (const cEl of elements(rowEl, 'c')) {
      const ref = attr(cEl, 'r');
      const col = ref ? (parseCellRef(ref)?.col ?? nextCol) : nextCol;
      nextCol = col + 1;
      const cell = readCell(cEl, c);
      if (!cell) continue;
      rowCells ??= new Map();
      rowCells.set(col, cell);
      if (col + 1 > colCount) colCount = col + 1;
      if (r + 1 > rowCount) rowCount = r + 1;
    }
    if (rowCells) cells.set(r, rowCells);
  }

  for (const m of elements(element(doc, 'mergeCells'), 'mergeCell')) {
    const range = parseRange(attr(m, 'ref') ?? '');
    if (!range) continue;
    sheet.merges.push(range);
    rowCount = Math.max(rowCount, range.r2 + 1);
    colCount = Math.max(colCount, range.c2 + 1);
  }

  const sheetRels = c.pkg.rels(c.sheetPath);
  for (const h of elements(element(doc, 'hyperlinks'), 'hyperlink')) {
    const range = parseRange(attr(h, 'ref') ?? '');
    if (!range) continue;
    const rel = sheetRels.get(relId(h) ?? '');
    const location = attr(h, 'location');
    const target = safeHref(rel?.external ? rel.target + (location ? `#${location}` : '') : location ? `#${location}` : undefined);
    if (!target) continue;
    for (let r = range.r1; r <= range.r2; r++) {
      for (let col = range.c1; col <= range.c2; col++) {
        const cell = cells.get(r)?.get(col);
        if (cell) cell.link = target;
      }
    }
  }

  const unsupported = new Set<string>();
  if (element(doc, 'dataValidations')) unsupported.add('data validation');

  sheet.comments = readComments(c, sheetRels);
  sheet.tables = readTables(doc, c, sheetRels);
  for (const t of sheet.tables) {
    rowCount = Math.max(rowCount, t.ref.r2 + 1);
    colCount = Math.max(colCount, t.ref.c2 + 1);
  }
  for (const cm of sheet.comments) {
    rowCount = Math.max(rowCount, cm.row + 1);
    colCount = Math.max(colCount, cm.col + 1);
  }

  sheet.rowCount = rowCount;
  sheet.colCount = colCount;
  sheet.cells = packCells(cells);

  sheet.conditionalFormats = readConditionalFormats(doc, c.ctx, parseRange);
  if (sheet.conditionalFormats.length) {
    const { results, unsupported: cfUnsupported } = evaluateConditionalFormats(sheet, { dxfs: c.dxfs, date1904: c.date1904 });
    sheet.conditional = results;
    for (const u of cfUnsupported) unsupported.add(u);
  }
  sheet.unsupported = [...unsupported];
  return sheet;
}

/** Legacy notes plus threaded comments (Excel 365). A threaded comment replaces the note Excel writes for older versions. */
function readComments(c: SheetContext, sheetRels: ReturnType<OpcPackage['rels']>): SheetComment[] {
  const byRef = new Map<string, SheetComment>();
  for (const rel of sheetRels.values()) {
    if (!rel.type.endsWith('/threadedComment')) continue;
    const doc = c.pkg.xml(rel.target);
    const roots = new Map<string, SheetComment>();
    for (const tc of elements(doc, 'threadedComment')) {
      const ref = parseCellRef(attr(tc, 'ref') ?? '');
      if (!ref) continue;
      const entry = {
        author: c.persons.get(attr(tc, 'personId') ?? '') || undefined,
        text: textContent(element(tc, 'text')),
        date: attr(tc, 'dT'),
      };
      const parent = attr(tc, 'parentId');
      const root = parent ? roots.get(parent) : undefined;
      if (root) {
        root.thread.push(entry);
        continue;
      }
      const comment: SheetComment = { row: ref.row, col: ref.col, thread: [entry], threaded: true };
      roots.set(attr(tc, 'id') ?? '', comment);
      byRef.set(`${ref.row},${ref.col}`, comment);
    }
  }
  for (const rel of sheetRels.values()) {
    if (!rel.type.endsWith('/comments')) continue;
    const doc = c.pkg.xml(rel.target);
    const authors = elements(element(doc, 'authors'), 'author').map((a) => textContent(a));
    for (const cm of elements(element(doc, 'commentList'), 'comment')) {
      const ref = parseCellRef(attr(cm, 'ref') ?? '');
      if (!ref || byRef.has(`${ref.row},${ref.col}`)) continue;
      const s = readStringItem(element(cm, 'text') ?? cm, c.ctx);
      const author = authors[numAttr(cm, 'authorId') ?? -1];
      byRef.set(`${ref.row},${ref.col}`, {
        row: ref.row,
        col: ref.col,
        thread: [{ author: author || undefined, text: s.text, runs: s.runs }],
        threaded: false,
      });
    }
  }
  return [...byRef.values()].sort((a, b) => a.row - b.row || a.col - b.col);
}

/** The sheet's tables, from its `<tableParts>`. */
function readTables(doc: XmlElement, c: SheetContext, sheetRels: Map<string, Relationship>): SheetTable[] {
  const out: SheetTable[] = [];
  for (const part of elements(element(doc, 'tableParts'), 'tablePart')) {
    const rel = sheetRels.get(relId(part) ?? '');
    if (!rel || rel.external || !rel.type.endsWith('/table')) continue;
    const table = readTable(c.pkg.xml(rel.target), parseRange, c.tableStyles, c.ctx.theme);
    if (table) out.push(table);
  }
  return out;
}

function resolveTab(el: XmlElement | undefined, ctx: ColorContext): string | undefined {
  if (!el) return undefined;
  const rgb = attr(el, 'rgb');
  if (rgb) return `#${rgb.slice(-6).toLowerCase()}`;
  const theme = attr(el, 'theme');
  if (theme !== undefined && ctx.theme[Number(theme)]) return `#${ctx.theme[Number(theme)]!.toLowerCase()}`;
  return undefined;
}

function readCell(el: XmlElement, c: SheetContext): Cell | undefined {
  const formulaEl = element(el, 'f');
  const v = element(el, 'v');
  return cellFrom(attr(el, 't') ?? 'n', numAttr(el, 's') ?? 0, formulaEl ? textContent(formulaEl) || undefined : undefined, v ? textContent(v) : undefined, element(el, 'is'), c);
}

/** A streamed cell (see sheetData.ts): same rules as readCell. */
function readRawCell(cell: RawCell, c: SheetContext): Cell | undefined {
  const s = cell.attrs.s !== undefined ? Number(cell.attrs.s) : 0;
  return cellFrom(cell.attrs.t ?? 'n', Number.isFinite(s) ? s : 0, cell.formula || undefined, cell.value, cell.inline, c);
}

/** Optional parts set only when present (no undefined-valued keys on every cell). */
function extras(cell: Cell, color: string | undefined, runs?: TextRun[]): Cell {
  if (color) cell.formatColor = color;
  if (runs) cell.runs = runs;
  return cell;
}

/** A cell's value and shown text from its type, style, formula, raw value and inline string. */
function cellFrom(t: string, style: number, formula: string | undefined, raw: string | undefined, isEl: XmlElement | undefined, c: SheetContext): Cell | undefined {
  const fmt = c.styles[style]?.numFmt ?? 'General';
  // Only set keys that have values: a large sheet holds hundreds of thousands of these.
  const base: { style: number; formula?: string } = formula ? { style, formula } : { style };
  switch (t) {
    case 's': {
      const s = c.shared[Number(raw)];
      if (!s) return undefined;
      const r = formatValue(s.text, fmt);
      return extras({ ...base, type: 'string', value: s.text, text: r.text }, r.color, r.text === s.text ? s.runs : undefined);
    }
    case 'inlineStr': {
      const s = isEl ? readStringItem(isEl, c.ctx) : { text: '' };
      const r = formatValue(s.text, fmt);
      return extras({ ...base, type: 'string', value: s.text, text: r.text }, r.color, r.text === s.text ? s.runs : undefined);
    }
    case 'str': {
      const s = unescapeOoxml(raw ?? '');
      const r = formatValue(s, fmt);
      return extras({ ...base, type: 'string', value: s, text: r.text }, r.color);
    }
    case 'b': {
      const b = raw === '1' || raw === 'true';
      return { ...base, type: 'boolean', value: b, text: b ? 'TRUE' : 'FALSE' };
    }
    case 'e':
      return { ...base, type: 'error', value: raw ?? '#VALUE!', text: raw ?? '#VALUE!' };
    case 'd': {
      const serial = raw ? isoToSerial(raw, c.date1904) : undefined;
      if (serial === undefined) return raw ? { ...base, type: 'string', value: raw, text: raw } : undefined;
      const r = formatValue(serial, isDateFormat(fmt) ? fmt : 'yyyy-mm-dd', { date1904: c.date1904 });
      return extras({ ...base, type: 'date', value: serial, text: r.text }, r.color);
    }
    default: {
      if (raw === undefined || raw === '') {
        // A styled empty cell still matters: it can carry a fill or borders.
        return style !== 0 || formula ? { ...base, type: 'string', value: '', text: '' } : undefined;
      }
      const num = Number(raw);
      if (!Number.isFinite(num)) return { ...base, type: 'string', value: raw, text: raw };
      const r = formatValue(num, fmt, { date1904: c.date1904 });
      return extras({ ...base, type: isDateFormat(fmt) ? 'date' : 'number', value: num, text: r.text }, r.color);
    }
  }
}
