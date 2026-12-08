/**
 * Text overflow as Excel draws it (XL-1…XL-6), computed from the sheet model rather than from the
 * drawn cells, so it is the same with windowed rows and columns and at every zoom.
 *
 * A text cell that doesn't fit its column lends its text to empty neighbours:
 * - left / general text spills right, right-aligned text spills left, centred text both ways;
 * - Center Across Selection (`centerContinuous`) centres across its run of empty
 *   `centerContinuous` cells;
 * - the overflow stops at the next cell with a value (or a formula), a merged cell, or the
 *   frozen-pane edge, and the text is clipped there;
 * - numbers, dates, booleans and errors never overflow.
 *
 * Column positions are indexes into the layout's visible columns (hidden columns are skipped).
 */
import type { Cell, CellStyle } from '@anypreview/core';

export type SpillMode = 'left' | 'right' | 'center' | 'across';

export interface Spill {
  /** Index of the cell that owns the text. */
  owner: number;
  /** First and last index of the columns the text may be drawn over (owner included). */
  a: number;
  b: number;
  mode: SpillMode;
  /** For `across`: the last index of the Center Across Selection run the text is centred on. */
  runEnd: number;
}

export interface OverflowModel {
  /** Visible columns, in order. */
  cols: readonly number[];
  /** Left edge of each visible column (index), in sheet px; one more entry than `cols`. */
  lefts: ArrayLike<number>;
  /** Columns before this index are frozen; overflow never crosses this edge. */
  frozen: number;
  cell: (r: number, c: number) => Cell | undefined;
  /** Style of the cell at (r, c), falling back to its row and column styles. */
  style: (r: number, c: number, cell: Cell | undefined) => CellStyle;
  /** Cell (r, c) is part of a merge (its anchor or a covered cell). */
  merged: (r: number, c: number) => boolean;
  /** Width the text needs in sheet px (CSS px at 100%), padding and indent included. */
  need: (r: number, c: number, cell: Cell, style: CellStyle) => number;
  /** The cell shows something else instead of its plain text (a data bar, an icon, a hidden value). */
  decorated?: (r: number, c: number) => boolean;
  /**
   * Right-to-left sheet: columns run right to left on screen while alignment stays physical, so
   * left-aligned text overflows towards lower columns and right-aligned text towards higher ones.
   */
  rtl?: boolean;
}

/** How a cell's text overflows, or undefined when it can't (wrong type, wrapped, rotated…). */
export function spillMode(style: CellStyle, cell: Cell | undefined): SpillMode | undefined {
  // XL-1, XL-6: text only, including a formula with a text result (parsed as type "string").
  if (!cell || cell.type !== 'string' || !cell.text) return undefined;
  const al = style.align;
  if (al.wrap || al.shrink || al.rotation) return undefined;
  if (cell.text.includes('\n')) return undefined;
  switch (al.horizontal) {
    case undefined:
    case 'general':
    case 'left':
      return 'left';
    case 'right':
      return 'right';
    case 'center':
      return 'center';
    case 'centerContinuous':
      return 'across';
    default:
      // fill, justify, distributed: never.
      return undefined;
  }
}

/** XL-2: a cell overflow stops at: one with a value or a formula, or part of a merge. */
export function blocks(m: OverflowModel, r: number, c: number): boolean {
  if (m.merged(r, c)) return true;
  const cell = m.cell(r, c);
  return !!cell && (!!cell.text || cell.formula !== undefined);
}

/** The overflow of the cell at visible column index `ci` in row `r`, or undefined if it stays in its cell. */
export function spillAt(m: OverflowModel, r: number, ci: number): Spill | undefined {
  const c = m.cols[ci];
  if (c === undefined || m.merged(r, c)) return undefined;
  const cell = m.cell(r, c);
  const style = m.style(r, c, cell);
  let mode = spillMode(style, cell);
  if (!mode || m.decorated?.(r, c)) return undefined;
  // From here on, "left" and "right" are column order (towards lower / higher columns).
  if (m.rtl && (mode === 'left' || mode === 'right')) mode = mode === 'left' ? 'right' : 'left';
  // The pane the cell is in: overflow never crosses the frozen edge.
  const lo = ci < m.frozen ? 0 : m.frozen;
  const hi = ci < m.frozen ? m.frozen - 1 : m.cols.length - 1;
  const left = (i: number) => m.lefts[i]!;
  const free = (i: number) => i >= lo && i <= hi && !blocks(m, r, m.cols[i]!);
  const need = m.need(r, c, cell!, style);

  let a = ci;
  let b = ci;
  let runEnd = ci;
  if (mode === 'across') {
    // XL-3: the run is this cell plus the following empty centerContinuous cells.
    while (runEnd < hi && free(runEnd + 1)) {
      const nc = m.cols[runEnd + 1]!;
      if (m.style(r, nc, m.cell(r, nc)).align.horizontal !== 'centerContinuous') break;
      runEnd++;
    }
    b = runEnd;
    // Text wider than the run overflows both ways from it, as centred text does.
    const extra = (need - (left(runEnd + 1) - left(ci))) / 2;
    if (extra > 0) {
      while (a > lo && left(ci) - left(a) < extra && free(a - 1)) a--;
      while (b < hi && left(b + 1) - left(runEnd + 1) < extra && free(b + 1)) b++;
    }
    return a === b ? undefined : { owner: ci, a, b, mode, runEnd };
  }

  const own = left(ci + 1) - left(ci);
  if (need <= own) return undefined;
  if (mode === 'left') {
    while (b < hi && left(b + 1) - left(ci) < need && free(b + 1)) b++;
  } else if (mode === 'right') {
    while (a > lo && left(ci + 1) - left(a) < need && free(a - 1)) a--;
  } else {
    const extra = (need - own) / 2;
    while (a > lo && left(ci) - left(a) < extra && free(a - 1)) a--;
    while (b < hi && left(b + 1) - left(ci + 1) < extra && free(b + 1)) b++;
  }
  // Even with nowhere to go, the text is drawn through the overflow box so it is clipped the same way.
  return { owner: ci, a, b, mode, runEnd };
}

/**
 * Overflows from cells outside the mounted window [w0, w1) that reach into it: the nearest cell
 * with a value on each side is the only one whose text can (overflow stops at cells with values).
 */
export function spillsFromOutside(m: OverflowModel, r: number, w0: number, w1: number): Spill[] {
  const out: Spill[] = [];
  const lo = w0 < m.frozen ? 0 : m.frozen;
  const hi = w0 < m.frozen ? m.frozen - 1 : m.cols.length - 1;
  for (let i = w0 - 1; i >= lo; i--) {
    if (!blocks(m, r, m.cols[i]!)) continue;
    const s = spillAt(m, r, i);
    if (s && s.b >= w0) out.push(s);
    break;
  }
  for (let i = w1; i <= hi; i++) {
    if (!blocks(m, r, m.cols[i]!)) continue;
    const s = spillAt(m, r, i);
    if (s && s.a < w1) out.push(s);
    break;
  }
  return out;
}

/**
 * Where the text sits inside the overflow box, in sheet px from the box's edge at its lowest column
 * (`left` and `right` in column order; a right-to-left sheet draws them mirrored).
 */
export function textAnchor(s: Spill, lefts: ArrayLike<number>, pad: { left: number; right: number }): { left?: number; right?: number; center?: number } {
  const L = (i: number) => lefts[i]!;
  const box = L(s.a);
  switch (s.mode) {
    case 'left':
      return { left: L(s.owner) - box + pad.left };
    case 'right':
      return { right: L(s.b + 1) - L(s.owner + 1) + pad.right };
    case 'center':
      return { center: (L(s.owner) + L(s.owner + 1)) / 2 - box };
    case 'across':
      return { center: (L(s.owner) + L(s.runEnd + 1)) / 2 - box };
  }
}
