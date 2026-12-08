/**
 * OpenDocument spreadsheets (.ods) → our Workbook model, so the Excel grid renders them. ODS stores
 * each cell's formatted text next to its value, which we show as is.
 */
import { attr, element, elements, localName, type XmlElement } from '../xml/parse';
import { isoToSerial } from '../xlsx/numfmt';
import { emptySheet } from '../xlsx/parse';
import { packCells } from '../xlsx/cells';
import { FALLBACK_FONT } from '../xlsx/styles';
import type { BorderEdge, Cell, CellStyle, FontStyle, Sheet, Workbook } from '../xlsx/types';
import { border, color, lengthPx, odfText, OdfPackage, OdfStyles, sizePt } from './common';

/** Repeated empty rows/columns (often to the sheet's limit) are cut here. */
const MAX_ROWS = 100_000;
const MAX_COLS = 1024;

const BORDER_STYLE = (b: { width: number; style: string }): BorderEdge['style'] => {
  if (b.style === 'double') return 'double';
  if (b.style === 'dotted') return 'dotted';
  if (b.style === 'dashed') return b.width > 1.5 ? 'mediumDashed' : 'dashed';
  return b.width > 2.5 ? 'thick' : b.width > 1.3 ? 'medium' : 'thin';
};

function edge(v: string | undefined): BorderEdge | undefined {
  const b = border(v);
  return b ? { style: BORDER_STYLE(b), color: b.color } : undefined;
}

/** "PT12H30M15S" → fraction of a day. */
function durationDays(v: string): number {
  const m = /^-?P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/.exec(v);
  if (!m) return 0;
  return Number(m[1] ?? 0) + (Number(m[2] ?? 0) + (Number(m[3] ?? 0) + Number(m[4] ?? 0) / 60) / 60) / 24;
}

export function parseOds(bytes: Uint8Array): Workbook {
  const pkg = new OdfPackage(bytes);
  const st = new OdfStyles(pkg);
  const defaults = st.props(undefined, 'table-cell');
  const defaultFont: FontStyle = {
    ...FALLBACK_FONT,
    name: st.fontFamily(defaults.text) ?? 'Liberation Sans',
    size: sizePt(defaults.text['font-size'], 10) ?? 10,
  };

  // One CellStyle per ODF cell style, created on first use.
  const styles: CellStyle[] = [{ font: defaultFont, border: {}, numFmt: 'General', align: { wrap: false, indent: 0, rotation: 0, shrink: false } }];
  const styleIndex = new Map<string, number>();
  const cellStyle = (name: string | undefined): number => {
    if (!name) return 0;
    const hit = styleIndex.get(name);
    if (hit !== undefined) return hit;
    const p = st.props(name, 'table-cell');
    const t = p.text;
    const font: FontStyle = {
      name: st.fontFamily(t) ?? defaultFont.name,
      size: sizePt(t['font-size'], defaultFont.size) ?? defaultFont.size,
      bold: t['font-weight'] === 'bold' || Number(t['font-weight']) >= 600,
      italic: t['font-style'] === 'italic' || t['font-style'] === 'oblique',
      underline: t['text-underline-style'] && t['text-underline-style'] !== 'none' ? (t['text-underline-type'] === 'double' ? 'double' : 'single') : 'none',
      strike: !!t['text-line-through-style'] && t['text-line-through-style'] !== 'none',
      color: color(t.color),
    };
    const c = p.cell;
    const all = c.border;
    const align = p.paragraph['text-align'];
    const style: CellStyle = {
      font,
      fill: color(c['background-color']) ? { color: color(c['background-color'])! } : undefined,
      border: {
        top: edge(c['border-top'] ?? all),
        right: edge(c['border-right'] ?? all),
        bottom: edge(c['border-bottom'] ?? all),
        left: edge(c['border-left'] ?? all),
      },
      numFmt: 'General',
      align: {
        horizontal: align === 'center' ? 'center' : align === 'end' || align === 'right' ? 'right' : align === 'justify' ? 'justify' : align === 'start' || align === 'left' ? 'left' : undefined,
        vertical: c['vertical-align'] === 'top' ? 'top' : c['vertical-align'] === 'middle' ? 'center' : c['vertical-align'] === 'bottom' ? 'bottom' : undefined,
        wrap: c['wrap-option'] === 'wrap',
        indent: 0,
        rotation: Number(c['rotation-angle'] ?? 0) % 360 || 0,
        shrink: c['shrink-to-fit'] === 'true',
      },
    };
    styles.push(style);
    styleIndex.set(name, styles.length - 1);
    return styles.length - 1;
  };

  const body = element(element(pkg.content, 'body'), 'spreadsheet');
  const sheets: Sheet[] = [];
  for (const table of elements(body, 'table')) {
    const sheet = emptySheet(attr(table, 'name') ?? `Sheet${sheets.length + 1}`, 'visible', defaultFont);
    const tableStyle = st.props(attr(table, 'style-name'), 'table').table;
    if (tableStyle.display === 'false') sheet.state = 'hidden';
    sheet.defaultRowHeight = Math.round(defaultFont.size * 1.7);
    const unsupported = new Set<string>();
    const byRow = new Map<number, Map<number, Cell>>();

    // Columns (possibly inside header / group containers).
    const columnDefaults: Array<string | undefined> = [];
    let col = 0;
    const walkColumns = (parent: XmlElement) => {
      for (const c of elements(parent)) {
        const n = localName(c.name);
        if (n === 'table-column') {
          const repeat = Math.min(Number(attr(c, 'number-columns-repeated') ?? 1), MAX_COLS - col);
          const w = lengthPx(st.props(attr(c, 'style-name'), 'table-column').column['column-width']);
          const hidden = attr(c, 'visibility') === 'collapse';
          for (let k = 0; k < repeat; k++, col++) {
            if (w || hidden) sheet.cols.set(col, { width: w || undefined, hidden });
            columnDefaults[col] = attr(c, 'default-cell-style-name');
          }
        } else if (n.endsWith('-columns') || n === 'table-column-group') walkColumns(c);
      }
    };
    walkColumns(table);

    // Rows (also inside header-rows / row-group containers).
    let row = 0;
    let rowCount = 0;
    let colCount = 0;
    const walkRows = (parent: XmlElement) => {
      for (const r of elements(parent)) {
        if (row >= MAX_ROWS) return;
        const n = localName(r.name);
        if (n === 'table-row-group' || n === 'table-header-rows' || n === 'table-rows') {
          walkRows(r);
          continue;
        }
        if (n !== 'table-row') continue;
        const repeat = Number(attr(r, 'number-rows-repeated') ?? 1);
        const rowProps = st.props(attr(r, 'style-name'), 'table-row').row;
        const height = lengthPx(rowProps['row-height']);
        const hidden = attr(r, 'visibility') === 'collapse' || attr(r, 'visibility') === 'filter';
        // Read the row's cells once; repeated rows are identical copies.
        const cells = new Map<number, Cell>();
        let c = 0;
        for (const cellEl of elements(r)) {
          const cn = localName(cellEl.name);
          if (cn !== 'table-cell' && cn !== 'covered-table-cell') continue;
          const cRepeat = Math.min(Number(attr(cellEl, 'number-columns-repeated') ?? 1), MAX_COLS - c);
          const cell = cn === 'table-cell' ? readCell(cellEl, attr(cellEl, 'style-name') ?? columnDefaults[c]) : undefined;
          const spanC = Number(attr(cellEl, 'number-columns-spanned') ?? 1);
          const spanR = Number(attr(cellEl, 'number-rows-spanned') ?? 1);
          if (cell && (spanC > 1 || spanR > 1)) sheet.merges.push({ r1: row, c1: c, r2: row + spanR - 1, c2: c + spanC - 1 });
          if (element(cellEl, 'annotation')) unsupported.add('comments');
          if (element(cellEl, 'frame')) unsupported.add('images and charts');
          // Styled empty cells matter (borders, fills) unless they are a huge repeated run.
          const keep = cell && (cell.text || (cell.style && cRepeat <= 64));
          for (let k = 0; k < cRepeat; k++, c++) if (keep) cells.set(c, { ...cell });
          if (c >= MAX_COLS) break;
        }
        const hasText = [...cells.values()].some((x) => x.text);
        const hasContent = hasText || (cells.size > 0 && repeat <= 1000);
        // Empty or style-only repeats (often a million rows) are skipped; their count still advances.
        const copies = hasContent || ((height || hidden) && repeat <= 1000) ? Math.min(repeat, MAX_ROWS - row) : 0;
        for (let k = 0; k < copies; k++) {
          const at = row + k;
          if (cells.size) byRow.set(at, new Map([...cells].map(([ci, cell]) => [ci, { ...cell }])));
          if (height || hidden) sheet.rows.set(at, { height: height || undefined, hidden });
          if (hasContent) {
            rowCount = Math.max(rowCount, at + 1);
            for (const ci of cells.keys()) colCount = Math.max(colCount, ci + 1);
          }
        }
        row += repeat;
      }
    };
    const readCell = (el: XmlElement, styleName: string | undefined): Cell | undefined => {
      const style = cellStyle(styleName);
      const paras = elements(el, 'p');
      const text = paras.map(odfText).join('\n');
      const type = attr(el, 'value-type');
      const formula = attr(el, 'formula')?.replace(/^of:=/, '').replace(/\[\.([A-Z]+\d+)\]/g, '$1').replace(/\[\.([A-Z]+\d+):\.([A-Z]+\d+)\]/g, '$1:$2');
      const base = { style, text, formula };
      switch (type) {
        case 'float':
        case 'percentage':
        case 'currency':
          return { ...base, type: 'number', value: Number(attr(el, 'value') ?? text) };
        case 'date': {
          const serial = isoToSerial(attr(el, 'date-value') ?? '');
          return serial === undefined ? { ...base, type: 'string', value: text } : { ...base, type: 'date', value: serial };
        }
        case 'time':
          return { ...base, type: 'date', value: durationDays(attr(el, 'time-value') ?? '') };
        case 'boolean':
          return { ...base, type: 'boolean', value: attr(el, 'boolean-value') === 'true', text: text || (attr(el, 'boolean-value') === 'true' ? 'TRUE' : 'FALSE') };
        default:
          if (!text && !styleName) return undefined;
          return { ...base, type: 'string', value: text };
      }
    };
    walkRows(table);
    for (const m of sheet.merges) {
      rowCount = Math.max(rowCount, m.r2 + 1);
      colCount = Math.max(colCount, m.c2 + 1);
    }
    sheet.rowCount = rowCount;
    sheet.colCount = colCount;
    sheet.unsupported = [...unsupported];
    sheet.cells = packCells(byRow);
    sheets.push(sheet);
  }
  if (!sheets.length) throw new Error('This spreadsheet has no tables.');
  return { sheets, styles, dxfs: [], date1904: false, defaultFont, media: new Map(), tableStyles: new Map(), definedNames: [] };
}
