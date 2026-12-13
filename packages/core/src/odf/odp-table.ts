/** OpenDocument tables on slides → the slide model's tables. */
import type { Box, SlideTableCell, TableElement } from '../pptx/types';
import { attr, elements, localName, type XmlElement } from '../xml/parse';
import { color, lengthPx, type OdfStyles } from './common';
import { textBody } from './odp-text';

export function readTable(tbl: XmlElement, box: Box, st: OdfStyles): TableElement {
  const columns: number[] = [];
  for (const c of elements(tbl, 'table-column')) {
    const w = lengthPx(st.props(attr(c, 'style-name'), 'table-column').column['column-width'], 96);
    for (let k = 0; k < Number(attr(c, 'number-columns-repeated') ?? 1); k++) columns.push(w);
  }
  const rows: TableElement['rows'] = [];
  for (const r of elements(tbl, 'table-row')) {
    const h = lengthPx(st.props(attr(r, 'style-name'), 'table-row').row['row-height'], 30);
    const cells: Array<SlideTableCell | null> = [];
    for (const c of elements(r)) {
      if (localName(c.name) === 'covered-table-cell') {
        cells.push(null);
        continue;
      }
      if (localName(c.name) !== 'table-cell') continue;
      const cp = st.props(attr(c, 'style-name'), 'table-cell');
      const g = { ...cp.graphic, ...cp.cell };
      const bg = color(g['fill-color'] ?? g['background-color']);
      cells.push({
        text: textBody(c, cp, st) ?? { insets: { l: 4, t: 2, r: 4, b: 2 }, anchor: 'top', anchorCenter: false, wrap: true, fontScale: 1, lineReduction: 0, columns: 1, paragraphs: [] },
        fill: g.fill === 'none' ? undefined : bg ? { type: 'solid', color: bg } : undefined,
        borders: {},
        colSpan: Number(attr(c, 'number-columns-spanned') ?? 1),
        rowSpan: Number(attr(c, 'number-rows-spanned') ?? 1),
      });
    }
    rows.push({ height: h, cells });
  }
  if (!columns.length && rows[0]) for (let i = 0; i < rows[0].cells.length; i++) columns.push(box.w / rows[0].cells.length);
  return { type: 'table', ...box, columns, rows };
}
