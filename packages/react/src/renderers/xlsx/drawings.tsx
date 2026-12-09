/** Charts, pictures and shapes floating over a sheet. */
import type { CSSProperties } from 'react';
import type { Sheet, SheetDrawing } from '@anypreview/core';
import { ChartView } from '../../chart/ChartView';
import { useI18n } from '../../messages';
import { ElementView, SlideContext } from '../pptx/slide';
import { HEADER_HEIGHT } from './layout';

/** Pixel position of a drawing over the grid, from its cell anchors and the visible column/row sizes. */
export function drawingBox(
  d: SheetDrawing,
  sheet: Sheet,
  layout: { rows: number[]; cols: number[] },
  rowHeaderWidth: number,
  colWidth: (c: number) => number,
  rowHeight: (r: number) => number,
): { x: number; y: number; w: number; h: number } | undefined {
  const xOf = (col: number, off: number) => {
    let x = rowHeaderWidth;
    for (const c of layout.cols) {
      if (c >= col) break;
      x += colWidth(c);
    }
    // Beyond the rendered columns: extend with default widths.
    const last = layout.cols[layout.cols.length - 1] ?? -1;
    if (col > last + 1) x += (col - last - 1) * sheet.defaultColWidth;
    return x + (sheet.cols.get(col)?.hidden ? 0 : off);
  };
  const yOf = (row: number, off: number) => {
    let y = HEADER_HEIGHT;
    for (const r of layout.rows) {
      if (r >= row) break;
      y += rowHeight(r);
    }
    const last = layout.rows[layout.rows.length - 1] ?? -1;
    if (row > last + 1) y += (row - last - 1) * sheet.defaultRowHeight;
    return y + (sheet.rows.get(row)?.hidden ? 0 : off);
  };
  if (d.from) {
    const x = xOf(d.from.col, d.from.colOff);
    const y = yOf(d.from.row, d.from.rowOff);
    if (d.to) return { x, y, w: Math.max(1, xOf(d.to.col, d.to.colOff) - x), h: Math.max(1, yOf(d.to.row, d.to.rowOff) - y) };
    if (d.size) return { x, y, w: d.size.w, h: d.size.h };
  }
  if (d.pos && d.size) return { x: rowHeaderWidth + d.pos.x, y: HEADER_HEIGHT + d.pos.y, w: d.size.w, h: d.size.h };
  return undefined;
}

/**
 * A drawing over the grid. Charts are searchable (C0G): their title, axis titles and data labels
 * come after the cells in the sheet's text. `index` is the drawing's place in `sheet.drawings`.
 */
export function DrawingView({ d, box, media, index }: { d: SheetDrawing; box: { x: number; y: number; w: number; h: number }; media: Map<string, string>; index?: number }) {
  const style: CSSProperties = { position: 'absolute', left: box.x, top: box.y, width: box.w, height: box.h };
  const { m } = useI18n();
  if (d.kind === 'chart' && d.chart) {
    return (
      <div className="dp-xl__drawing" data-drawing={index} style={style}>
        <ChartView chart={d.chart} width={box.w} height={box.h} label={d.name} />
      </div>
    );
  }
  if (d.kind === 'shapes' && d.elements && d.frame) {
    // The shapes keep their own coordinates; map their bounding frame onto the anchor box.
    const sx = d.frame.w ? box.w / d.frame.w : 1;
    const sy = d.frame.h ? box.h / d.frame.h : 1;
    return (
      <div className="dp-xl__drawing dp-xl__shapes" style={style}>
        <div style={{ position: 'absolute', left: 0, top: 0, width: d.frame.w, height: d.frame.h, transform: `scale(${sx}, ${sy})`, transformOrigin: 'top left' }}>
          <div style={{ position: 'absolute', left: -d.frame.x, top: -d.frame.y }}>
            <SlideContext.Provider value={{ media, onSlideLink: () => {} }}>
              {d.elements.map((el, i) => (
                <ElementView key={i} el={el} />
              ))}
            </SlideContext.Provider>
          </div>
        </div>
      </div>
    );
  }
  const url = d.src ? media.get(d.src) : undefined;
  if (d.kind === 'image' && url) {
    return <img className="dp-xl__drawing" src={url} alt={d.name ?? ''} style={{ ...style, objectFit: 'fill' }} draggable={false} />;
  }
  return (
    <div className="dp-xl__drawing dp-xl__drawing--placeholder" style={style}>
      {d.name ?? m.drawing}
    </div>
  );
}
