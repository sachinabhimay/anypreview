/**
 * PowerPoint 97–2003 tables: a group shape with table properties (the tableProperties and
 * tableRowProperties shape properties, 0x03A0 and 0x03A1) whose children are the cells (rectangles with text) and the borders
 * (lines along the cell edges). Rebuilt here as a table so it reads and selects like one.
 */
import type { Box, ShapeElement, SlideElement, SlideTableCell, TableCellBorder, TableElement } from '../pptx/types';
import type { Props } from './escher';

const TABLE_PROPERTIES = 0x03a0;
const TABLE_ROW_PROPERTIES = 0x03a1;
const EPS = 1.5;

const isLine = (s: ShapeElement) => s.path.length > 0 && s.path.every((p) => !p.fill) && (s.w < EPS || s.h < EPS);

/** The table a group draws, or undefined if the group isn't a table. */
export function readTable(children: SlideElement[], props: Props, box: Box): TableElement | undefined {
  if (!props.has(TABLE_PROPERTIES) && !props.has(TABLE_ROW_PROPERTIES)) return undefined;
  const shapes = children.filter((c): c is ShapeElement => c.type === 'shape');
  if (shapes.length !== children.length) return undefined;
  const cells = shapes.filter((s) => !isLine(s) && s.w >= EPS && s.h >= EPS);
  const lines = shapes.filter(isLine);
  if (!cells.length) return undefined;

  const edges = (values: number[]) => {
    const out: number[] = [];
    for (const v of [...values].sort((a, b) => a - b)) if (!out.length || v - out[out.length - 1]! > EPS) out.push(v);
    return out;
  };
  const xs = edges(cells.flatMap((c) => [c.x, c.x + c.w]));
  const ys = edges(cells.flatMap((c) => [c.y, c.y + c.h]));
  const index = (list: number[], v: number) => {
    let best = 0;
    for (let i = 1; i < list.length; i++) if (Math.abs(list[i]! - v) < Math.abs(list[best]! - v)) best = i;
    return best;
  };
  const columns = xs.slice(1).map((x, i) => x - xs[i]!);
  const rows: TableElement['rows'] = ys.slice(1).map((y, i) => ({ height: y - ys[i]!, cells: columns.map(() => null) }));
  const covered = new Set<string>();

  for (const c of cells) {
    const c0 = index(xs, c.x);
    const c1 = Math.max(c0 + 1, index(xs, c.x + c.w));
    const r0 = index(ys, c.y);
    const r1 = Math.max(r0 + 1, index(ys, c.y + c.h));
    if (r0 >= rows.length || c0 >= columns.length || covered.has(`${r0},${c0}`)) continue;
    const borders: SlideTableCell['borders'] = {};
    const near = (a: number, b: number) => Math.abs(a - b) < EPS;
    for (const l of lines) {
      const border: TableCellBorder = { color: l.line?.color ?? '#000000', width: l.line?.width ?? 0 };
      if (!l.line) continue;
      if (l.h < EPS) {
        // Horizontal: covers the cell's top or bottom edge.
        if (l.x <= c.x + c.w - EPS && l.x + l.w >= c.x + EPS) {
          if (near(l.y, c.y)) borders.t = border;
          if (near(l.y, c.y + c.h)) borders.b = border;
        }
      } else if (l.y <= c.y + c.h - EPS && l.y + l.h >= c.y + EPS) {
        if (near(l.x, c.x)) borders.l = border;
        if (near(l.x, c.x + c.w)) borders.r = border;
      }
    }
    rows[r0]!.cells[c0] = {
      text: c.text ?? emptyCell().text,
      fill: c.fill.type === 'none' ? undefined : c.fill,
      borders,
      colSpan: Math.min(c1, columns.length) - c0,
      rowSpan: Math.min(r1, rows.length) - r0,
    };
    for (let r = r0; r < r1; r++) for (let k = c0; k < c1; k++) covered.add(`${r},${k}`);
  }
  // A grid position no cell covers still needs a cell, or the row's cells would shift left.
  rows.forEach((row, r) =>
    row.cells.forEach((cell, k) => {
      if (!cell && !covered.has(`${r},${k}`)) row.cells[k] = { ...emptyCell(), borders: {}, colSpan: 1, rowSpan: 1 };
    }),
  );
  return { type: 'table', ...box, columns, rows };
}

const emptyCell = (): Pick<SlideTableCell, 'text'> => ({
  text: { insets: { l: 9.6, t: 4.8, r: 9.6, b: 4.8 }, anchor: 'top', anchorCenter: false, wrap: true, fontScale: 1, lineReduction: 0, columns: 1, paragraphs: [] },
});
