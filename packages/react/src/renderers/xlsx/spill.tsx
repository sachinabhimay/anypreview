/** Text that overflows its cell into empty neighbours (XL-1…XL-6): what overflow.ts needs to know of a sheet, and the box the text is drawn in. */
import type { CSSProperties, ReactNode } from 'react';
import type { Cell, Sheet } from '@anypreview/core';
import { CELL_CHROME, measureText } from './cellFit';
import type { GridGeometry } from './geometry';
import type { Layout } from './layout';
import { textAnchor, type OverflowModel, type Spill } from './overflow';
import type { CellScene } from './scene';
import type { SheetStyles } from './tables';

/** The sheet as overflow.ts sees it: from the model, not the drawn cells. */
export function overflowModel({ sheet, layout, geometry, styler, cellView }: { sheet: Sheet; layout: Layout; geometry: GridGeometry; styler: SheetStyles; cellView: (r: number, c: number) => Cell | undefined }): OverflowModel {
  return {
    cols: layout.cols,
    lefts: geometry.colLefts,
    frozen: geometry.frozenCols,
    cell: cellView,
    style: (r, c, cell) => styler.styles[styler.of(r, c, cell)] ?? styler.styles[0]!,
    merged: (r, c) => layout.spans.has(`${r},${c}`) || layout.covered.has(`${r},${c}`),
    need: (r, c, cell, style) => {
      const text = sheet.conditional.get(r)?.get(c)?.text ?? cell.text;
      return measureText(text, styler.fonts[styler.of(r, c, cell)]!) + CELL_CHROME + (style.align.indent ? style.align.indent * 9 - 1 : 0);
    },
    decorated: (r, c) => {
      const cf = sheet.conditional.get(r)?.get(c);
      return !!(cf?.dataBar || cf?.icon || cf?.showValue === false);
    },
    rtl: sheet.rightToLeft,
  };
}

/** Text styles a copy of an overflowing text takes from the cell that owns it. */
const COPIED = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'textDecoration', 'textDecorationStyle', 'color'] as const;

/**
 * The box an overflowing text is drawn in, placed from the cell `host` (its column's place in the
 * layout; sheet px, so any zoom). `copy`: drawn by a cell at the edge of the column window, for an
 * owner that is not mounted.
 */
export function SpillBox({ scene, row: r, spill: s, host, copy = false, children }: { scene: CellScene; row: number; spill: Spill; host: number; copy?: boolean; children: ReactNode }) {
  const { sheet, layout, geometry, styler, cellView } = scene;
  const { colLefts } = geometry;
  const c = layout.cols[s.owner]!;
  const cell = cellView(r, c);
  const si = styler.of(r, c, cell);
  const { align } = styler.styles[si] ?? styler.styles[0]!;
  // Padding on screen (physical sides), then in column order: right-to-left sheets mirror it.
  const indent = align.indent ? 2 + align.indent * 9 : 3;
  const padLeft = align.horizontal === 'right' ? 3 : indent;
  const padRight = align.horizontal === 'right' ? indent : 3;
  const rtl = sheet.rightToLeft;
  const at = textAnchor(s, colLefts, rtl ? { left: padRight, right: padLeft } : { left: padLeft, right: padRight });
  // The box and its text stay in the flow, so a tall overflowing text (a big rich-text run, say)
  // still sizes its row. The host cell has no horizontal padding; the box starts at the column
  // where the overflow starts (a negative margin) and takes no room on the line itself, so two
  // boxes in one cell each start at the cell's edge. Offsets are along the line: mirrored in
  // right-to-left sheets.
  const width = colLefts[s.b + 1]! - colLefts[s.a]!;
  const shift = colLefts[s.a]! - colLefts[host]!;
  const [x, k] = at.center !== undefined ? [at.center, 50] : at.left !== undefined ? [at.left, 0] : [width - at.right!, 100];
  const textCss: CSSProperties = { [rtl ? 'right' : 'left']: x, transform: k ? `translateX(${rtl ? k : -k}%)` : undefined };
  const boxCss: CSSProperties = { width, marginInlineStart: shift, marginInlineEnd: -(width + shift) };
  if (copy) {
    const own = styler.css[si] ?? {};
    for (const p of COPIED) if (own[p] !== undefined) Object.assign(boxCss, { [p]: own[p] });
    const color = sheet.conditional.get(r)?.get(c)?.textColor ?? cell?.formatColor;
    if (color) boxCss.color = color;
  }
  return (
    <span className="dp-xl__spillbox" data-spill={`${r},${c}`} data-spill-mode={s.mode} aria-hidden={copy || undefined} data-search-skip={copy || undefined} style={boxCss}>
      <span className="dp-xl__spilltext" style={textCss}>
        {children}
      </span>
    </span>
  );
}
