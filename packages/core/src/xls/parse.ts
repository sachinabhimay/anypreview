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
import { Problems } from '../legacy/reader';
import { definedNameAreas } from '../xlsx/names';
import { readAllSheets, sheetReader, type SheetReader } from '../xlsx/sheet';
import type { DefinedName, Sheet, Workbook } from '../xlsx/types';
import { decompile } from './formula';
import { readGlobals, XlsUnsupportedError } from './globals';
import { FALLBACK_FONT, plainStyle, readXf } from './styles';
import { blankSheet, readWorksheet } from './worksheet';

/** A workbook opened for reading one sheet at a time. */
export type XlsReader = SheetReader;

export interface ParseXlsOptions {
  /** Skip cells beyond this many rows per sheet. */
  maxRows?: number;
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
    sheets: sources.map((s) => Object.assign(blankSheet(s.name, s.state, defaultFont), { pending: true, isChartSheet: s.type === 2 })),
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

  return sheetReader(workbook, (index) => {
    const src = sources[index]!;
    let sheet: Sheet;
    if (src.type === 2) {
      sheet = blankSheet(src.name, src.state, defaultFont, ['charts']);
    } else if (src.type !== 0) {
      sheet = blankSheet(src.name, src.state, defaultFont, ['non-worksheet sheet']);
    } else {
      const problems = new Problems();
      sheet = problems.guard('sheet', () => readWorksheet(stream, src, { globals: g, styles, font: defaultFont, problems, maxRows: options.maxRows ?? Infinity }), undefined) ?? blankSheet(src.name, src.state, defaultFont);
      if (problems.list.length || globalProblems.list.length) sheet.unsupported.push('parts of this file couldn’t be read');
    }
    return { sheet, media: new Map() };
  });
}

/** Read an .xls workbook, every sheet included. */
export function parseXls(bytes: Uint8Array, options: ParseXlsOptions = {}): Workbook {
  return readAllSheets(openXls(bytes, options));
}
