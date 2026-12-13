/** A worksheet substream: cells, layout, merges, panes, links and notes. */
import { ByteReader, checkLength, LegacyReadError, Problems, StepLimit } from '../legacy/reader';
import { biffRecords, ContinuedReader, MAX_RECORDS, type BiffRecord } from '../legacy/records';
import { packCells } from '../xlsx/cells';
import { formatValue, isDateFormat } from '../xlsx/numfmt';
import { emptySheet } from '../xlsx/sheet';
import type { Cell, CellStyle, ColInfo, FontStyle, MergeRange, RowInfo, Sheet, SheetComment } from '../xlsx/types';
import { baseWidthToPx, maxDigitWidth, ptToPx, widthToPx } from '../xlsx/units';
import { f64, MAX_COL, need, readLabel, readString, rkValue, T, twipsToPx, u16, u32 } from './biff';
import { decompile, errorText, expAnchor } from './formula';
import type { BoundSheet, Globals, SharedString } from './globals';
import { readHyperlink } from './hyperlink';
import { icvColor, visible } from './styles';

/** A blank sheet at the sizes Excel 97–2003 uses when the file does not say. */
export const blankSheet = (name: string, state: Sheet['state'], font: FontStyle, unsupported?: string[]): Sheet => ({
  ...emptySheet(name, state, font, unsupported),
  defaultColWidth: baseWidthToPx(8, maxDigitWidth(font)),
  defaultRowHeight: ptToPx(12.75),
});


/** What a worksheet's reader needs from the workbook. */
export interface WorksheetContext {
  globals: Globals;
  styles: CellStyle[];
  font: FontStyle;
  problems: Problems;
  /** Skip cells beyond this many rows. */
  maxRows: number;
}

/** Reads one kind of record into the sheet being built. `d` is the record's data. */
type RecordHandler = (w: WorksheetBuilder, d: Uint8Array, rec: BiffRecord) => void;

/** Cells with a row, a column and an XF in front of their value. */
const cellAt = (d: Uint8Array): [row: number, col: number, xf: number] => [u16(d, 0), u16(d, 2), u16(d, 4)];

/** How each record changes the sheet. Records not listed are skipped. */
const HANDLERS = new Map<number, RecordHandler>([
  // ---- cells ----
  [
    T.number,
    (w, d) => {
      need(d, 14);
      const [row, col, xf] = cellAt(d);
      w.put(row, col, w.numberCell(xf, f64(d, 6)));
    },
  ],
  [
    T.rk,
    (w, d) => {
      need(d, 10);
      const [row, col, xf] = cellAt(d);
      w.put(row, col, w.numberCell(xf, rkValue(u32(d, 6))));
    },
  ],
  [
    T.mulRk,
    (w, d) => {
      need(d, 6);
      const row = u16(d, 0);
      const first = u16(d, 2);
      const n = Math.floor((d.length - 6) / 6);
      for (let i = 0; i < n; i++) w.put(row, first + i, w.numberCell(u16(d, 4 + i * 6), rkValue(u32(d, 6 + i * 6))));
    },
  ],
  [
    T.labelSst,
    (w, d) => {
      need(d, 10);
      const [row, col, xf] = cellAt(d);
      const s = w.context.globals.sst[u32(d, 6)];
      if (s) w.put(row, col, w.stringCell(xf, s));
    },
  ],
  [T.label, (w, _d, rec) => w.label(rec)],
  [T.rString, (w, _d, rec) => w.label(rec)],
  [
    T.boolErr,
    (w, d) => {
      need(d, 8);
      const [row, col, xf] = cellAt(d);
      w.put(row, col, w.boolErrCell(xf, d[6]!, d[7] === 1));
    },
  ],
  [
    T.blank,
    (w, d) => {
      need(d, 6);
      w.blank(...cellAt(d));
    },
  ],
  [
    T.mulBlank,
    (w, d) => {
      need(d, 6);
      const row = u16(d, 0);
      const first = u16(d, 2);
      const n = Math.floor((d.length - 6) / 2);
      for (let i = 0; i < n; i++) w.blank(row, first + i, u16(d, 4 + i * 2));
    },
  ],

  // ---- formulas (a data table's cells keep their values; they have no formula text of their own) ----
  [T.formula, (w, d) => w.formula(d)],
  [T.string, (w, _d, rec) => w.formulaString(rec)],
  [T.shrFmla, (w, d) => w.sharedFormula(d, 8, true)],
  [T.array, (w, d) => w.sharedFormula(d, 12, false)],

  // ---- rows, columns, merges and the view ----
  [T.row, (w, d) => w.row(d)],
  [T.colInfo, (w, d) => w.columns(d)],
  [
    T.defColWidth,
    (w, d) => {
      need(d, 2);
      if (!w.sheet.cols.size) w.sheet.defaultColWidth = baseWidthToPx(u16(d, 0), w.digitWidth);
    },
  ],
  [
    T.standardWidth,
    (w, d) => {
      need(d, 2);
      w.sheet.defaultColWidth = widthToPx(u16(d, 0) / 256, w.digitWidth);
    },
  ],
  [
    T.defaultRowHeight,
    (w, d) => {
      need(d, 4);
      const h = u16(d, 2);
      if (h > 0 && h < 0x8000) w.sheet.defaultRowHeight = twipsToPx(h);
    },
  ],
  [
    T.mergedCells,
    (w, d) => {
      need(d, 2);
      const n = Math.min(u16(d, 0), Math.floor((d.length - 2) / 8));
      for (let i = 0; i < n; i++) {
        const o = 2 + i * 8;
        const range = { r1: u16(d, o), r2: u16(d, o + 2), c1: u16(d, o + 4), c2: Math.min(u16(d, o + 6), MAX_COL) };
        if (range.r2 >= range.r1 && range.c2 >= range.c1) w.sheet.merges.push(range);
      }
    },
  ],
  [
    T.window2,
    (w, d) => {
      need(d, 2);
      const flags = u16(d, 0);
      w.sheet.showGridLines = (flags & 0x02) !== 0;
      w.frozen = (flags & 0x08) !== 0;
      w.sheet.rightToLeft = (flags & 0x40) !== 0;
    },
  ],
  [
    T.pane,
    (w, d) => {
      need(d, 4);
      w.pane = { x: u16(d, 0), y: u16(d, 2) };
    },
  ],
  [
    T.sheetExt,
    (w, d) => {
      // SheetExt (Excel 2002+): the tab colour, an indexed colour.
      const color = d.length >= 20 ? icvColor(w.context.globals.palette, u32(d, 16) & 0x7f) : undefined;
      if (color) w.sheet.tabColor = color;
    },
  ],

  // ---- links, notes and drawn objects ----
  [
    T.hlink,
    (w, d) => {
      const link = readHyperlink(d);
      if (link) w.links.push(link);
    },
  ],
  [T.obj, (w, d) => w.object(d)],
  [T.txo, (w, d, rec) => w.objectText(d, rec)],
  [T.note, (w, d) => w.note(d)],
  [T.condFmt, (w) => void w.unsupported.add('conditional formatting')],
  [T.dval, (w) => void w.unsupported.add('data validation')],
]);

/** The sheet as its records are read, and what can only be settled once they all have been. */
class WorksheetBuilder {
  readonly sheet: Sheet;
  readonly digitWidth: number;
  readonly unsupported = new Set<string>();
  readonly links: Array<{ range: MergeRange; href: string }> = [];
  frozen = false;
  pane: { x: number; y: number } | undefined;

  private readonly cells = new Map<number, Map<number, Cell>>();
  private rowCount = 0;
  private colCount = 0;
  private readonly notes: Array<{ row: number; col: number; obj: number; author: string }> = [];
  /** Text of drawn objects (a note's text box), by object id. */
  private readonly objectTexts = new Map<number, string>();
  private lastObject = -1;
  /** The formula cell whose text result comes in the next STRING record. */
  private awaitingString: Cell | undefined;
  /** Formula cells waiting for their shared or array formula's text, by its anchor. */
  private readonly waiting = new Map<string, Array<{ row: number; col: number }>>();
  private readonly shared = new Map<string, { rgce: Uint8Array; extra: Uint8Array; relative: boolean }>();

  constructor(
    src: BoundSheet,
    readonly context: WorksheetContext,
  ) {
    this.sheet = blankSheet(src.name, src.state, context.font);
    this.digitWidth = maxDigitWidth(context.font);
  }

  // ---- cells ----

  put(row: number, col: number, cell: Cell): void {
    if (row >= this.context.maxRows || col > MAX_COL) return;
    let r = this.cells.get(row);
    if (!r) this.cells.set(row, (r = new Map()));
    r.set(col, cell);
    this.reach(row, col);
  }

  /** The sheet extends at least to this cell. */
  private reach(row: number, col: number): void {
    if (row + 1 > this.rowCount) this.rowCount = row + 1;
    if (col + 1 > this.colCount) this.colCount = col + 1;
  }

  private numFmt(xf: number): string {
    return this.context.styles[xf]?.numFmt ?? 'General';
  }

  numberCell(xf: number, value: number, formula?: string): Cell {
    const fmt = this.numFmt(xf);
    const r = formatValue(value, fmt, { date1904: this.context.globals.date1904 });
    const cell: Cell = { type: isDateFormat(fmt) ? 'date' : 'number', value, text: r.text, style: xf };
    if (r.color) cell.formatColor = r.color;
    if (formula) cell.formula = formula;
    return cell;
  }

  stringCell(xf: number, s: SharedString, formula?: string): Cell {
    const r = formatValue(s.text, this.numFmt(xf));
    const cell: Cell = { type: 'string', value: s.text, text: r.text, style: xf };
    if (r.color) cell.formatColor = r.color;
    if (s.runs && r.text === s.text) cell.runs = s.runs;
    if (formula) cell.formula = formula;
    return cell;
  }

  boolErrCell(xf: number, value: number, isError: boolean, formula?: string): Cell {
    const cell: Cell = isError ? { type: 'error', value: errorText(value), text: errorText(value), style: xf } : { type: 'boolean', value: value !== 0, text: value ? 'TRUE' : 'FALSE', style: xf };
    if (formula) cell.formula = formula;
    return cell;
  }

  blank(row: number, col: number, xf: number): void {
    if (visible(this.context.styles[xf])) this.put(row, col, { type: 'string', value: '', text: '', style: xf });
  }

  label(rec: BiffRecord): void {
    const text = readLabel(rec);
    const [row, col, xf] = cellAt(rec.data);
    this.put(row, col, this.stringCell(xf, { text }));
  }

  // ---- formulas ----

  private formulaText(rgce: Uint8Array, row: number, col: number, extra?: Uint8Array): string | undefined {
    return this.context.problems.guard('formula', () => decompile(rgce, this.context.globals.formula, { row, col, extra }), undefined);
  }

  formula(d: Uint8Array): void {
    need(d, 22);
    const [row, col, xf] = cellAt(d);
    const cce = u16(d, 20);
    checkLength(cce, d.length - 22, 'Formula');
    const rgce = d.subarray(22, 22 + cce);
    const anchor = expAnchor(rgce);
    let text: string | undefined;
    if (anchor) {
      const key = `${anchor.row},${anchor.col}`;
      const list = this.waiting.get(key);
      if (list) list.push({ row, col });
      else this.waiting.set(key, [{ row, col }]);
    } else text = this.formulaText(rgce, row, col, d.subarray(22 + cce));
    this.put(row, col, this.resultCell(d, xf, text));
  }

  /** A formula's cached result: a number, or (marked by 0xFFFF) a text, a boolean, an error or nothing. */
  private resultCell(d: Uint8Array, xf: number, formula: string | undefined): Cell {
    if (u16(d, 12) !== 0xffff) return this.numberCell(xf, f64(d, 6), formula);
    const kind = d[6]!;
    if (kind === 1 || kind === 2) return this.boolErrCell(xf, d[8]!, kind === 2, formula);
    const cell = this.stringCell(xf, { text: '' }, formula);
    // The text itself follows in a STRING record.
    if (kind === 0) this.awaitingString = cell;
    return cell;
  }

  formulaString(rec: BiffRecord): void {
    const cell = this.awaitingString;
    if (!cell) return;
    const d = rec.data;
    need(d, 3);
    const text = new ContinuedReader({ data: d.subarray(3), continues: rec.continues }).string(u16(d, 0), (d[2]! & 1) === 1);
    Object.assign(cell, this.stringCell(cell.style, { text }, cell.formula));
    this.awaitingString = undefined;
  }

  /** SHRFMLA and ARRAY: RefU (6 bytes), then reserved and cUse or flags and chn; `at` is where cce follows. */
  sharedFormula(d: Uint8Array, at: number, relative: boolean): void {
    need(d, at + 2);
    const cce = u16(d, at);
    checkLength(cce, d.length - at - 2, 'Shared formula');
    this.shared.set(`${u16(d, 0)},${d[4]!}`, { rgce: d.subarray(at + 2, at + 2 + cce), extra: d.subarray(at + 2 + cce), relative });
  }

  // ---- rows and columns ----

  row(d: Uint8Array): void {
    need(d, 16);
    const row = u16(d, 0);
    if (row >= this.context.maxRows) return;
    const height = twipsToPx(u16(d, 6) & 0x7fff);
    const flags = u16(d, 12);
    const info: RowInfo = {};
    if (flags & 0x40 || height !== this.sheet.defaultRowHeight) info.height = height;
    if (flags & 0x20) info.hidden = true;
    if (flags & 0x80) info.style = u16(d, 14) & 0x0fff;
    if (info.height !== undefined || info.hidden || info.style !== undefined) this.sheet.rows.set(row, info);
  }

  columns(d: Uint8Array): void {
    need(d, 10);
    const first = u16(d, 0);
    const last = Math.min(u16(d, 2), MAX_COL);
    const width = u16(d, 4);
    const xf = u16(d, 6);
    const info: ColInfo = { width: widthToPx(width / 256, this.digitWidth), hidden: (u16(d, 8) & 1) !== 0 || width === 0 };
    if (xf !== 15 && this.context.styles[xf]) info.style = xf;
    for (let c = first; c <= last; c++) this.sheet.cols.set(c, info);
  }

  // ---- drawn objects and notes ----

  /** OBJ: its first sub-record (FtCmo) has the object's type and id. */
  object(d: Uint8Array): void {
    need(d, 8);
    if (u16(d, 0) !== 0x15) return;
    const type = u16(d, 4);
    this.lastObject = u16(d, 6);
    if (type === 5) this.unsupported.add('charts');
    else if (type === 8) this.unsupported.add('pictures');
  }

  /** TXO: the text of the object before it (a note's text box); its characters are in the first CONTINUE. */
  objectText(d: Uint8Array, rec: BiffRecord): void {
    need(d, 14);
    const cch = u16(d, 10);
    if (!cch || !rec.continues.length || this.lastObject < 0) return;
    const r = new ContinuedReader({ data: rec.continues[0]!, continues: rec.continues.slice(1) });
    const wide = (r.u8() & 1) === 1;
    this.objectTexts.set(this.lastObject, r.string(cch, wide));
  }

  note(d: Uint8Array): void {
    need(d, 8);
    const author = d.length > 8 ? this.context.problems.guard('note author', () => readString(d, 8, true).text, '') : '';
    this.notes.push({ row: u16(d, 0), col: u16(d, 2), obj: u16(d, 6), author: author.replace(/\0+$/, '') });
  }

  // ---- once every record is read ----

  finish(): Sheet {
    this.fillSharedFormulas();
    this.linkCells();
    const { sheet, pane } = this;
    if (this.frozen && pane) {
      sheet.frozenCols = pane.x;
      sheet.frozenRows = pane.y;
    }
    sheet.comments = this.notes.map((n) => this.comment(n)).sort((a, b) => a.row - b.row || a.col - b.col);
    for (const m of sheet.merges) this.reach(m.r2, m.c2);
    for (const c of sheet.comments) this.reach(c.row, c.col);
    sheet.rowCount = Math.min(this.rowCount, this.context.maxRows);
    sheet.colCount = this.colCount;
    sheet.cells = packCells(this.cells);
    sheet.unsupported = [...this.unsupported];
    return sheet;
  }

  private comment({ row, col, obj, author }: WorksheetBuilder['notes'][number]): SheetComment {
    const text = this.objectTexts.get(obj) ?? '';
    return { row, col, threaded: false, thread: [author ? { author, text } : { text }] };
  }

  /** Each cell of a shared or array formula gets the text, with relative references moved to it. */
  private fillSharedFormulas(): void {
    for (const [key, cells] of this.waiting) {
      const f = this.shared.get(key);
      if (!f) continue;
      for (const { row, col } of cells) {
        const cell = this.cells.get(row)?.get(col);
        if (!cell) continue;
        const text = f.relative ? this.formulaText(f.rgce, row, col, f.extra) : this.formulaText(f.rgce, 0, 0, f.extra);
        if (text) cell.formula = text;
      }
    }
  }

  private linkCells(): void {
    for (const { range, href } of this.links) {
      for (let row = range.r1; row <= Math.min(range.r2, range.r1 + 10_000); row++) {
        const cells = this.cells.get(row);
        if (!cells) continue;
        for (let col = range.c1; col <= range.c2; col++) {
          const cell = cells.get(col);
          if (cell) cell.link = href;
        }
      }
    }
  }
}

/** The records of the sheet itself: embedded substreams (charts) are skipped and reported. */
function* worksheetRecords(stream: Uint8Array, src: BoundSheet, unsupported: Set<string>): Generator<BiffRecord> {
  const r = new ByteReader(stream);
  if (!r.has(4, src.offset)) throw new LegacyReadError(`Sheet “${src.name}” starts outside the workbook stream`);
  r.seek(src.offset);
  let depth = 0;
  for (const rec of biffRecords(r, { continues: true, limit: new StepLimit(MAX_RECORDS) })) {
    if (rec.type === T.bof) {
      if (++depth > 1) unsupported.add('charts');
    } else if (rec.type === T.eof) {
      if (--depth <= 0) return;
    } else if (depth === 0) throw new LegacyReadError(`Sheet “${src.name}” does not start with a BOF record`);
    else if (depth === 1) yield rec;
  }
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Read a worksheet's records. One that cannot be read is reported and skipped; records that end
 * early leave what was read.
 */
export function readWorksheet(stream: Uint8Array, src: BoundSheet, context: WorksheetContext): Sheet {
  const builder = new WorksheetBuilder(src, context);
  const { problems } = context;
  try {
    for (const rec of worksheetRecords(stream, src, builder.unsupported)) {
      try {
        HANDLERS.get(rec.type)?.(builder, rec.data, rec);
      } catch (err) {
        problems.add(`record 0x${rec.type.toString(16)}`, messageOf(err));
      }
    }
  } catch (err) {
    problems.add(`sheet ${src.name}`, messageOf(err));
  }
  return builder.finish();
}
