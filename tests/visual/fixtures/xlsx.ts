/**
 * A small XLSX workbook builder for behaviour tests (and the demo's `titles.xlsx`): cells, styles and
 * alignment, merges, frozen panes, column widths and hidden columns, tables and table styles, straight from ECMA-376
 * SpreadsheetML. Tests build the workbook they need inside the test and serve it with `page.route`.
 *
 * Plain, erasable TypeScript only, so `apps/demo/scripts` can import it with Node's type stripping.
 *
 *   const wb = new WorkbookBuilder();
 *   wb.sheet('Titles').set('D3', 'Quarterly report', { align: { horizontal: 'center' }, bold: true }).merge('A9:H9');
 *   const bytes = wb.build();
 */
import { strToU8, zipSync } from 'fflate';

export type Horizontal = 'general' | 'left' | 'center' | 'right' | 'fill' | 'justify' | 'centerContinuous' | 'distributed';
export type Vertical = 'top' | 'center' | 'bottom';

export interface Align {
  horizontal?: Horizontal;
  vertical?: Vertical;
  wrap?: boolean;
  shrink?: boolean;
  indent?: number;
  /** Degrees (0–180), or 255 for stacked text. */
  rotation?: number;
}

export interface CellStyleSpec {
  bold?: boolean;
  italic?: boolean;
  /** Points. */
  size?: number;
  font?: string;
  /** RGB hex, e.g. "C00000". */
  color?: string;
  /** Solid fill, RGB hex. */
  fill?: string;
  /** A thin border on all four sides, RGB hex. */
  border?: string;
  /** A built-in format id, or a format code. */
  numFmt?: number | string;
  align?: Align;
}

/**
 * A cell's value: text, a number, a boolean, an empty styled cell (`null`), a formula with its cached
 * result, or an error.
 */
export type CellValue = string | number | boolean | null | { formula: string; result?: string | number | boolean } | { error: string };

/** Table style elements a custom table style can set (ECMA-376 §18.18.80). */
export type TableStyleElementType =
  | 'wholeTable' | 'headerRow' | 'totalRow' | 'firstColumn' | 'lastColumn'
  | 'firstRowStripe' | 'secondRowStripe' | 'firstColumnStripe' | 'secondColumnStripe'
  | 'firstHeaderCell' | 'lastHeaderCell' | 'firstTotalCell' | 'lastTotalCell';

/** One element of a custom table style: a differential format. Colours are RGB hex. */
export interface TableStyleElementSpec {
  fill?: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  /** Edges: "C00000" (thin) or "medium:C00000"; horizontal / vertical are the inside lines. */
  border?: Partial<Record<'top' | 'right' | 'bottom' | 'left' | 'horizontal' | 'vertical', string>>;
  /** Rows or columns in one stripe. */
  size?: number;
}

/** A table (ListObject) over a range whose first row holds the column names. */
export interface TableSpec {
  name?: string;
  /** A built-in style ("TableStyleMedium2") or a custom one; null for none. Default TableStyleMedium2. */
  style?: string | null;
  /** Default true. */
  header?: boolean;
  /** A totals row at the bottom of the range. Default false. */
  totals?: boolean;
  firstColumn?: boolean;
  lastColumn?: boolean;
  /** Default true. */
  rowStripes?: boolean;
  columnStripes?: boolean;
  /** An AutoFilter, with buttons on the header. Default true when there is a header. */
  filter?: boolean;
  /** Table columns (0-based) whose filter button is hidden. */
  hiddenButtons?: number[];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Column letters ("A", "AB") → 0-based index. */
export function colIndex(letters: string): number {
  return letters.toUpperCase().split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}
/** 0-based index → column letters. */
export function colName(index: number): string {
  let s = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
/** "B3" → { row: 2, col: 1 } (0-based). */
export function parseRef(ref: string): { row: number; col: number } {
  const m = /^([A-Z]+)(\d+)$/i.exec(ref);
  if (!m) throw new Error(`Bad cell reference: ${ref}`);
  return { row: Number(m[2]) - 1, col: colIndex(m[1]!) };
}

class Styles {
  #fonts = ['<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>'];
  #fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  #borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  #xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  #numFmts: Array<{ id: number; code: string }> = [];
  #dxfs: string[] = [];
  #tableStyles: string[] = [];

  /** Adds a custom table style, its elements written as `<dxf>`s. */
  tableStyle(name: string, elements: Partial<Record<TableStyleElementType, TableStyleElementSpec>>): void {
    const els = Object.entries(elements).map(([type, e]) => {
      const font = e.bold || e.italic || e.color ? `<font>${e.bold ? '<b/>' : ''}${e.italic ? '<i/>' : ''}${e.color ? `<color rgb="FF${e.color}"/>` : ''}</font>` : '';
      const fill = e.fill ? `<fill><patternFill patternType="solid"><bgColor rgb="FF${e.fill}"/></patternFill></fill>` : '';
      const edge = (n: string) => {
        const v = e.border?.[n as keyof NonNullable<TableStyleElementSpec['border']>];
        if (!v) return '';
        const [style, color] = v.includes(':') ? v.split(':') : ['thin', v];
        return `<${n} style="${style}"><color rgb="FF${color}"/></${n}>`;
      };
      const border = e.border ? `<border>${['left', 'right', 'top', 'bottom', 'vertical', 'horizontal'].map(edge).join('')}</border>` : '';
      const id = this.#dxfs.push(`<dxf>${font}${fill}${border}</dxf>`) - 1;
      return `<tableStyleElement type="${type}"${e.size ? ` size="${e.size}"` : ''} dxfId="${id}"/>`;
    });
    this.#tableStyles.push(`<tableStyle name="${esc(name)}" pivot="0" count="${els.length}">${els.join('')}</tableStyle>`);
  }

  #add(list: string[], xml: string): number {
    const i = list.indexOf(xml);
    if (i >= 0) return i;
    list.push(xml);
    return list.length - 1;
  }

  id(spec: CellStyleSpec | undefined): number {
    if (!spec) return 0;
    const { bold, italic, size, font, color, fill, border, numFmt = 0, align } = spec;
    const fontId =
      bold || italic || size || font || color
        ? this.#add(
            this.#fonts,
            `<font>${bold ? '<b/>' : ''}${italic ? '<i/>' : ''}<sz val="${size ?? 11}"/>${color ? `<color rgb="FF${color}"/>` : '<color theme="1"/>'}<name val="${esc(font ?? 'Calibri')}"/><family val="2"/></font>`,
          )
        : 0;
    const fillId = fill ? this.#add(this.#fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (n: string) => (border ? `<${n} style="thin"><color rgb="FF${border}"/></${n}>` : `<${n}/>`);
    const borderId = border ? this.#add(this.#borders, `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`) : 0;
    let fmtId = typeof numFmt === 'number' ? numFmt : 0;
    if (typeof numFmt === 'string') {
      const found = this.#numFmts.find((f) => f.code === numFmt);
      fmtId = found?.id ?? 164 + this.#numFmts.length;
      if (!found) this.#numFmts.push({ id: fmtId, code: numFmt });
    }
    const a = align
      ? Object.entries({
          horizontal: align.horizontal,
          vertical: align.vertical,
          wrapText: align.wrap ? 1 : undefined,
          shrinkToFit: align.shrink ? 1 : undefined,
          indent: align.indent,
          textRotation: align.rotation,
        })
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${k}="${v}"`)
          .join(' ')
      : '';
    const attrs = `numFmtId="${fmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"${fontId ? ' applyFont="1"' : ''}${fillId ? ' applyFill="1"' : ''}${fmtId ? ' applyNumberFormat="1"' : ''}`;
    return this.#add(this.#xfs, a ? `<xf ${attrs} applyAlignment="1"><alignment ${a}/></xf>` : `<xf ${attrs}/>`);
  }

  xml(): string {
    const nf = this.#numFmts.length
      ? `<numFmts count="${this.#numFmts.length}">${this.#numFmts.map((f) => `<numFmt numFmtId="${f.id}" formatCode="${esc(f.code)}"/>`).join('')}</numFmts>`
      : '';
    return (
      `${XML}<styleSheet ${NS}>${nf}<fonts count="${this.#fonts.length}">${this.#fonts.join('')}</fonts>` +
      `<fills count="${this.#fills.length}">${this.#fills.join('')}</fills><borders count="${this.#borders.length}">${this.#borders.join('')}</borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${this.#xfs.length}">${this.#xfs.join('')}</cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
      `<dxfs count="${this.#dxfs.length}">${this.#dxfs.join('')}</dxfs>` +
      `<tableStyles count="${this.#tableStyles.length}" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16">${this.#tableStyles.join('')}</tableStyles></styleSheet>`
    );
  }
}

interface CellEntry {
  row: number;
  col: number;
  value: CellValue;
  style: number;
}

export class SheetBuilder {
  readonly name: string;
  #styles: Styles;
  #strings: string[];
  #cells = new Map<string, CellEntry>();
  #merges: string[] = [];
  #cols = new Map<number, { width?: number; hidden?: boolean }>();
  #rows = new Map<number, { height?: number; hidden?: boolean }>();
  #frozen?: { rows: number; cols: number };
  #defaultWidth?: number;
  #gridLines = true;
  #rtl = false;
  #tables: Array<{ ref: string; spec: TableSpec }> = [];

  constructor(name: string, styles: Styles, strings: string[]) {
    this.name = name;
    this.#styles = styles;
    this.#strings = strings;
  }

  /** Sets a cell: `set('B2', 'text', { bold: true })`. A later call on the same cell replaces it. */
  set(ref: string, value: CellValue, style?: CellStyleSpec): this {
    const { row, col } = parseRef(ref);
    this.#cells.set(`${row},${col}`, { row, col, value, style: this.#styles.id(style) });
    return this;
  }

  /** Sets a row of cells starting at `ref`: `row('A1', ['a', 1, true])`. */
  row(ref: string, values: CellValue[], style?: CellStyleSpec): this {
    const { row, col } = parseRef(ref);
    values.forEach((v, i) => this.set(`${colName(col + i)}${row + 1}`, v, style));
    return this;
  }

  /** Merges a range, e.g. "A9:H9". */
  merge(range: string): this {
    this.#merges.push(range);
    return this;
  }

  /** Makes `range` (e.g. "B2:D7") a table; its first row's text names the columns. */
  table(range: string, spec: TableSpec = {}): this {
    this.#tables.push({ ref: range, spec });
    return this;
  }

  /** Tables added so far (for the workbook to write their parts). */
  get tables(): ReadonlyArray<{ ref: string; spec: TableSpec }> {
    return this.#tables;
  }

  /** The XML of table `i` of this sheet, numbered `id` in the workbook. */
  tableXml(i: number, id: number): string {
    const { ref, spec } = this.#tables[i]!;
    const [a, b] = ref.split(':') as [string, string];
    const start = parseRef(a);
    const end = parseRef(b);
    const header = spec.header ?? true;
    const names = new Set<string>();
    const columns = [];
    for (let c = start.col; c <= end.col; c++) {
      const v = header ? this.#cells.get(`${start.row},${c}`)?.value : undefined;
      let name = typeof v === 'string' ? v : `Column${c - start.col + 1}`;
      while (names.has(name)) name += '_';
      names.add(name);
      columns.push(`<tableColumn id="${c - start.col + 1}" name="${esc(name)}"/>`);
    }
    const name = spec.name ?? `Table${id}`;
    const dataEnd = spec.totals ? `${colName(end.col)}${end.row}` : b;
    const filter =
      header && (spec.filter ?? true)
        ? `<autoFilter ref="${a}:${dataEnd}">${(spec.hiddenButtons ?? []).map((c) => `<filterColumn colId="${c}" hiddenButton="1"/>`).join('')}</autoFilter>`
        : '';
    const flag = (v: boolean | undefined) => (v ? 1 : 0);
    const style =
      spec.style === null
        ? ''
        : `<tableStyleInfo name="${esc(spec.style ?? 'TableStyleMedium2')}" showFirstColumn="${flag(spec.firstColumn)}" showLastColumn="${flag(spec.lastColumn)}" showRowStripes="${flag(spec.rowStripes ?? true)}" showColumnStripes="${flag(spec.columnStripes)}"/>`;
    return (
      `${XML}<table ${NS} id="${id}" name="${esc(name)}" displayName="${esc(name)}" ref="${ref}"${header ? '' : ' headerRowCount="0"'}${spec.totals ? ' totalsRowCount="1"' : ' totalsRowShown="0"'}>` +
      `${filter}<tableColumns count="${columns.length}">${columns.join('')}</tableColumns>${style}</table>`
    );
  }

  /** Freezes the first `rows` rows and `cols` columns. */
  freeze(rows: number, cols: number): this {
    this.#frozen = { rows, cols };
    return this;
  }

  /** Column width in characters (Excel's unit; 8.43 is the default, about 64 px). `cols` is "C" or "C:F". */
  width(cols: string, width: number): this {
    for (const c of this.#colSpan(cols)) this.#cols.set(c, { ...this.#cols.get(c), width });
    return this;
  }

  hideCols(cols: string): this {
    for (const c of this.#colSpan(cols)) this.#cols.set(c, { ...this.#cols.get(c), hidden: true });
    return this;
  }

  /** Row height in points (1-based row number, as in Excel). */
  height(row: number, height: number): this {
    this.#rows.set(row - 1, { ...this.#rows.get(row - 1), height });
    return this;
  }

  defaultWidth(width: number): this {
    this.#defaultWidth = width;
    return this;
  }

  gridLines(on: boolean): this {
    this.#gridLines = on;
    return this;
  }

  /** A right-to-left sheet (column A on the right). */
  rightToLeft(on = true): this {
    this.#rtl = on;
    return this;
  }

  #colSpan(cols: string): number[] {
    const [a, b = a] = cols.split(':') as [string, string?];
    const out: number[] = [];
    for (let c = colIndex(a); c <= colIndex(b); c++) out.push(c);
    return out;
  }

  #cellXml({ row, col, value, style }: CellEntry): string {
    const r = `${colName(col)}${row + 1}`;
    const s = style ? ` s="${style}"` : '';
    if (value === null) return `<c r="${r}"${s}/>`;
    if (typeof value === 'string') {
      let i = this.#strings.indexOf(value);
      if (i < 0) i = this.#strings.push(value) - 1;
      return `<c r="${r}"${s} t="s"><v>${i}</v></c>`;
    }
    if (typeof value === 'number') return `<c r="${r}"${s}><v>${value}</v></c>`;
    if (typeof value === 'boolean') return `<c r="${r}"${s} t="b"><v>${value ? 1 : 0}</v></c>`;
    if ('error' in value) return `<c r="${r}"${s} t="e"><v>${esc(value.error)}</v></c>`;
    const f = `<f>${esc(value.formula)}</f>`;
    const res = value.result;
    if (res === undefined) return `<c r="${r}"${s}>${f}</c>`;
    if (typeof res === 'string') return `<c r="${r}"${s} t="str">${f}<v>${esc(res)}</v></c>`;
    if (typeof res === 'boolean') return `<c r="${r}"${s} t="b">${f}<v>${res ? 1 : 0}</v></c>`;
    return `<c r="${r}"${s}>${f}<v>${res}</v></c>`;
  }

  xml(): string {
    const byRow = new Map<number, CellEntry[]>();
    for (const e of this.#cells.values()) byRow.set(e.row, [...(byRow.get(e.row) ?? []), e]);
    for (const r of this.#rows.keys()) if (!byRow.has(r)) byRow.set(r, []);
    const rows = [...byRow.keys()]
      .sort((a, b) => a - b)
      .map((r) => {
        const p = this.#rows.get(r);
        const attrs = `${p?.height ? ` ht="${p.height}" customHeight="1"` : ''}${p?.hidden ? ' hidden="1"' : ''}`;
        const cells = byRow.get(r)!.sort((a, b) => a.col - b.col);
        return `<row r="${r + 1}"${attrs}>${cells.map((e) => this.#cellXml(e)).join('')}</row>`;
      });
    const cols = [...this.#cols.entries()].sort(([a], [b]) => a - b);
    const colsXml = cols.length
      ? `<cols>${cols
          .map(([c, p]) => `<col min="${c + 1}" max="${c + 1}" width="${p.width ?? this.#defaultWidth ?? 8.43}"${p.width ? ' customWidth="1"' : ''}${p.hidden ? ' hidden="1"' : ''}/>`)
          .join('')}</cols>`
      : '';
    const f = this.#frozen;
    const pane =
      f && (f.rows || f.cols)
        ? `<pane${f.cols ? ` xSplit="${f.cols}"` : ''}${f.rows ? ` ySplit="${f.rows}"` : ''} topLeftCell="${colName(f.cols)}${f.rows + 1}" activePane="bottomRight" state="frozen"/>`
        : '';
    const merges = this.#merges.length ? `<mergeCells count="${this.#merges.length}">${this.#merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
    const tables = this.#tables.length ? `<tableParts count="${this.#tables.length}">${this.#tables.map((_, i) => `<tablePart r:id="rIdT${i + 1}"/>`).join('')}</tableParts>` : '';
    return (
      `${XML}<worksheet ${NS}><sheetViews><sheetView workbookViewId="0"${this.#gridLines ? '' : ' showGridLines="0"'}${this.#rtl ? ' rightToLeft="1"' : ''}>${pane}</sheetView></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="15"${this.#defaultWidth ? ` defaultColWidth="${this.#defaultWidth}"` : ''}/>${colsXml}<sheetData>${rows.join('')}</sheetData>${merges}${tables}</worksheet>`
    );
  }
}

interface DefinedNameSpec {
  name: string;
  formula: string;
  sheet?: string;
  hidden?: boolean;
}

export class WorkbookBuilder {
  #styles = new Styles();
  #strings: string[] = [];
  #sheets: SheetBuilder[] = [];

  /** Adds a sheet (or returns the one with this name). */
  sheet(name = `Sheet${this.#sheets.length + 1}`): SheetBuilder {
    const found = this.#sheets.find((s) => s.name === name);
    if (found) return found;
    const s = new SheetBuilder(name, this.#styles, this.#strings);
    this.#sheets.push(s);
    return s;
  }

  #definedNamesXml(): string {
    if (!this.#names.length) return '';
    const one = (n: DefinedNameSpec) => {
      const scope = n.sheet === undefined ? -1 : this.#sheets.findIndex((s) => s.name === n.sheet);
      if (n.sheet !== undefined && scope < 0) throw new Error(`No sheet ${n.sheet}`);
      return `<definedName name="${esc(n.name)}"${scope >= 0 ? ` localSheetId="${scope}"` : ''}${n.hidden ? ' hidden="1"' : ''}>${esc(n.formula)}</definedName>`;
    };
    return `<definedNames>${this.#names.map(one).join('')}</definedNames>`;
  }

  /** Adds a custom table style for `SheetBuilder.table(…, { style: name })`. */
  tableStyle(name: string, elements: Partial<Record<TableStyleElementType, TableStyleElementSpec>>): this {
    this.#styles.tableStyle(name, elements);
    return this;
  }

  #names: DefinedNameSpec[] = [];

  /** Adds a defined name; `sheet` scopes it to that sheet (localSheetId). */
  name(name: string, formula: string, opts: { sheet?: string; hidden?: boolean } = {}): this {
    this.#names.push({ name, formula, ...opts });
    return this;
  }

  build(): Uint8Array {
    if (!this.#sheets.length) this.sheet();
    const files: Record<string, Uint8Array> = {};
    const put = (path: string, xml: string) => (files[path] = strToU8(xml));
    // Tables are numbered across the workbook; each sheet's part points at its own.
    let tableCount = 0;
    const tableOverrides: string[] = [];
    this.#sheets.forEach((s, si) => {
      if (!s.tables.length) return;
      const rels = s.tables.map((_, i) => {
        const id = ++tableCount;
        put(`xl/tables/table${id}.xml`, s.tableXml(i, id));
        tableOverrides.push(`<Override PartName="/xl/tables/table${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`);
        return `<Relationship Id="rIdT${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table${id}.xml"/>`;
      });
      put(`xl/worksheets/_rels/sheet${si + 1}.xml.rels`, `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
    });
    put(
      '[Content_Types].xml',
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        this.#sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
        tableOverrides.join('') +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`,
    );
    put('_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
    put(
      'xl/workbook.xml',
      `${XML}<workbook ${NS}><bookViews><workbookView/></bookViews><sheets>${this.#sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${this.#definedNamesXml()}</workbook>`,
    );
    const n = this.#sheets.length;
    put(
      'xl/_rels/workbook.xml.rels',
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        this.#sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `<Relationship Id="rId${n + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    );
    // Sheets first: they add their strings as they are written.
    this.#sheets.forEach((s, i) => put(`xl/worksheets/sheet${i + 1}.xml`, s.xml()));
    put('xl/styles.xml', this.#styles.xml());
    put(
      'xl/sharedStrings.xml',
      `${XML}<sst ${NS} count="${this.#strings.length}" uniqueCount="${this.#strings.length}">${this.#strings.map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`).join('')}</sst>`,
    );
    return zipSync(files);
  }
}

/** The demo's `titles.xlsx` (spec: docs/specs/excel.spec.md, acceptance criterion 1). */
export function titlesWorkbook(): Uint8Array {
  const wb = new WorkbookBuilder();
  const s = wb.sheet('Titles');
  const title = { bold: true, size: 14 } as const;
  s.set('A1', 'Text overflow as Excel draws it', { bold: true, size: 16, color: '1F4E79' });
  s.set('D3', 'Centred title spills both ways', { ...title, align: { horizontal: 'center' } });
  s.set('F5', 'Right-aligned title spills left', { ...title, align: { horizontal: 'right' } });
  s.set('A7', 'Center Across Selection over A7:H7', { ...title, fill: 'DDEBF7', align: { horizontal: 'centerContinuous' } });
  for (const c of 'BCDEFGH') s.set(`${c}7`, null, { fill: 'DDEBF7', align: { horizontal: 'centerContinuous' } });
  s.set('A9', 'Merged A9:H9, centred', { ...title, align: { horizontal: 'center' } }).merge('A9:H9');
  s.set('A11', 'Left-aligned text stops at the next value', title);
  s.set('D11', 42);
  s.set('A13', { formula: '"Formula result: "&"text spills too"', result: 'Formula result: text spills too' });
  s.set('A15', 1234567890123, { numFmt: '#,##0' });
  s.set('A17', 'Wrapped text stays in its own cell', { align: { wrap: true } });
  s.height(17, 45);
  return wb.build();
}
