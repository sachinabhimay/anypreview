/** OpenDocument tables → the Word model's tables. */
import type { Block, Table, TableCell, TableRow } from '../docx/types';
import { attr, elements, localName, type XmlElement } from '../xml/parse';
import { color, lengthPx, type OdfStyles } from './common';
import { borders } from './odt-styles';

/** `textWidth`: the page's text area, which the table is sized against; `blocksOf` reads a cell's content. */
export function readTable(el: XmlElement, st: OdfStyles, textWidth: number, blocksOf: (cell: XmlElement) => Block[]): Table {
  const tp = st.props(attr(el, 'style-name'), 'table').table;
  const align = tp.align;
  return {
    type: 'table',
    columns: columnWidths(el, st, textWidth),
    align: align === 'center' ? 'center' : align === 'right' ? 'right' : 'left',
    indent: lengthPx(tp['margin-left']),
    rows: tableRows(el, st, blocksOf),
  };
}

function columnWidths(el: XmlElement, st: OdfStyles, textWidth: number): number[] {
  let columns: number[] = [];
  const rel: number[] = [];
  const walkCols = (p: XmlElement) => {
    for (const c of elements(p)) {
      const n = localName(c.name);
      if (n === 'table-column') {
        const cp = st.props(attr(c, 'style-name'), 'table-column').column;
        const w = lengthPx(cp['column-width'], 96);
        const r = Number.parseFloat(cp['rel-column-width'] ?? '');
        for (let k = 0; k < Math.min(Number(attr(c, 'number-columns-repeated') ?? 1), 256); k++) {
          columns.push(w);
          rel.push(r);
        }
      } else if (n.endsWith('-columns') || n === 'table-column-group') walkCols(c);
    }
  };
  walkCols(el);
  // Columns follow the table's width (relative widths when given), as LibreOffice lays them out.
  const tps = st.props(attr(el, 'style-name'), 'table').table;
  const avail = textWidth - lengthPx(tps['margin-left']) - lengthPx(tps['margin-right']);
  const target = tps.align === 'margins' || !tps.width ? avail : Math.min(lengthPx(tps.width), avail);
  const sum = columns.reduce((a, b) => a + b, 0);
  if (columns.length && rel.every((r) => r > 0)) {
    const total = rel.reduce((a, b) => a + b, 0);
    const width = tps.align === 'margins' || tps.width ? target : Math.min(sum, target);
    columns = rel.map((r) => (r / total) * width);
  } else if (sum > target && target > 0) columns = columns.map((w) => (w / sum) * target);
  return columns;
}

function tableRows(table: XmlElement, st: OdfStyles, blocksOf: (cell: XmlElement) => Block[]): TableRow[] {
  const tableCell = (c: XmlElement): TableCell => {
    const cp = st.props(attr(c, 'style-name'), 'table-cell').cell;
    const pad = lengthPx(cp.padding, 2);
    const va = cp['vertical-align'];
    return {
      colSpan: Number(attr(c, 'number-columns-spanned') ?? 1),
      rowSpan: Number(attr(c, 'number-rows-spanned') ?? 1),
      blocks: blocksOf(c),
      shading: cp['background-color'] && cp['background-color'] !== 'transparent' ? color(cp['background-color']) : undefined,
      borders: borders(cp) ?? {},
      vAlign: va === 'middle' ? 'middle' : va === 'bottom' ? 'bottom' : 'top',
      padding: {
        top: lengthPx(cp['padding-top'], pad),
        right: lengthPx(cp['padding-right'], pad),
        bottom: lengthPx(cp['padding-bottom'], pad),
        left: lengthPx(cp['padding-left'], pad),
      },
    };
  };
  const rows: TableRow[] = [];
  const walkRows = (p: XmlElement, header: boolean) => {
    for (const r of elements(p)) {
      const n = localName(r.name);
      if (n === 'table-header-rows') walkRows(r, true);
      else if (n === 'table-rows' || n === 'table-row-group') walkRows(r, header);
      else if (n === 'table-row') {
        const rp = st.props(attr(r, 'style-name'), 'table-row').row;
        const cells: TableCell[] = [];
        for (const c of elements(r)) {
          if (localName(c.name) !== 'table-cell') continue;
          cells.push(tableCell(c));
        }
        const h = lengthPx(rp['row-height'] ?? rp['min-row-height']);
        rows.push({ header, cells, height: h ? { px: h, rule: rp['row-height'] ? 'exact' : 'atLeast' } : undefined });
      }
    }
  };
  walkRows(table, false);
  return rows;
}
