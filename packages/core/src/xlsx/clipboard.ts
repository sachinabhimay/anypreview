/**
 * Copying cell ranges: tab-separated text (what spreadsheets paste as cells) and an HTML table with
 * basic formatting (what rich editors and spreadsheets prefer when it is there).
 */
import type { Cell, CellStyle, MergeRange, Sheet } from './types';
import { cellAt } from './cells';
import { escapeHtml } from '../util/html';

/** Inclusive cell range, 0-based. */
export type CellRange = MergeRange;

/** Normalise two corners into a range with r1 ≤ r2 and c1 ≤ c2. */
export function rangeOf(a: { row: number; col: number }, b: { row: number; col: number }): CellRange {
  return { r1: Math.min(a.row, b.row), c1: Math.min(a.col, b.col), r2: Math.max(a.row, b.row), c2: Math.max(a.col, b.col) };
}

/** Grow a range until every merge it touches lies fully inside it, as Excel does when selecting. */
export function expandToMerges(range: CellRange, merges: MergeRange[]): CellRange {
  const out = { ...range };
  for (let changed = true; changed; ) {
    changed = false;
    for (const m of merges) {
      const touches = m.r1 <= out.r2 && m.r2 >= out.r1 && m.c1 <= out.c2 && m.c2 >= out.c1;
      if (!touches) continue;
      if (m.r1 < out.r1 || m.c1 < out.c1 || m.r2 > out.r2 || m.c2 > out.c2) {
        out.r1 = Math.min(out.r1, m.r1);
        out.c1 = Math.min(out.c1, m.c1);
        out.r2 = Math.max(out.r2, m.r2);
        out.c2 = Math.max(out.c2, m.c2);
        changed = true;
      }
    }
  }
  return out;
}

/** "A1:C4" (or "B2" for a single cell). */
export function rangeLabel(range: CellRange, letters: (c: number) => string): string {
  const a = `${letters(range.c1)}${range.r1 + 1}`;
  return range.r1 === range.r2 && range.c1 === range.c2 ? a : `${a}:${letters(range.c2)}${range.r2 + 1}`;
}

/** Text of a value for TSV: quoted when it holds a tab, line break or quote. */
function tsvField(v: string): string {
  return /[\t\r\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Rows of strings → tab-separated text with CRLF line ends (Excel's own clipboard format). */
export function rowsToTsv(rows: string[][]): string {
  return rows.map((r) => r.map(tsvField).join('\t')).join('\r\n');
}


export interface HtmlCell {
  text: string;
  css?: string;
  rowSpan?: number;
  colSpan?: number;
}

/** Rows of cells (null = covered by a span) → an HTML table fragment. */
export function rowsToHtml(rows: Array<Array<HtmlCell | null>>): string {
  const body = rows
    .map(
      (r) =>
        `<tr>${r
          .map((c) => {
            if (!c) return '';
            const span = `${c.rowSpan && c.rowSpan > 1 ? ` rowspan="${c.rowSpan}"` : ''}${c.colSpan && c.colSpan > 1 ? ` colspan="${c.colSpan}"` : ''}`;
            const style = c.css ? ` style="${escapeHtml(c.css)}"` : '';
            return `<td${span}${style}>${escapeHtml(c.text).replace(/\r?\n/g, '<br>')}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('');
  return `<table style="border-collapse:collapse">${body}</table>`;
}

/** Inline CSS for a copied cell: the parts other apps understand. */
function styleCss(st: CellStyle | undefined, color?: string): string {
  if (!st) return '';
  const out: string[] = [];
  const f = st.font;
  if (f.name) out.push(`font-family:'${f.name.replace(/'/g, '')}'`);
  if (f.size) out.push(`font-size:${f.size}pt`);
  if (f.bold) out.push('font-weight:bold');
  if (f.italic) out.push('font-style:italic');
  const deco = [f.underline !== 'none' && 'underline', f.strike && 'line-through'].filter(Boolean);
  if (deco.length) out.push(`text-decoration:${deco.join(' ')}`);
  const c = color ?? f.color;
  if (c) out.push(`color:${c}`);
  if (st.fill?.color) out.push(`background-color:${st.fill.color}`);
  const h = st.align.horizontal;
  if (h === 'center' || h === 'right' || h === 'left' || h === 'justify') out.push(`text-align:${h}`);
  if (st.align.wrap) out.push('white-space:normal');
  return out.join(';');
}

/**
 * A sheet range as TSV and HTML. Hidden rows and columns are left out (as when copying a filtered
 * range); merges inside the range become spans in the HTML. `cellView` gives the cells as they are
 * shown, when that differs from the sheet (edits).
 */
export function copyRange(sheet: Sheet, styles: CellStyle[], range: CellRange, cellView: (r: number, c: number) => Cell | undefined = (r, c) => cellAt(sheet.cells, r, c)): { text: string; html: string } {
  const rows: number[] = [];
  for (let r = range.r1; r <= range.r2; r++) if (!sheet.rows.get(r)?.hidden) rows.push(r);
  const cols: number[] = [];
  for (let c = range.c1; c <= range.c2; c++) if (!sheet.cols.get(c)?.hidden) cols.push(c);

  const covered = new Set<string>();
  const spans = new Map<string, { rowSpan: number; colSpan: number }>();
  for (const m of sheet.merges) {
    if (m.r1 < range.r1 || m.c1 < range.c1 || m.r2 > range.r2 || m.c2 > range.c2) continue;
    const rowSpan = rows.filter((r) => r >= m.r1 && r <= m.r2).length;
    const colSpan = cols.filter((c) => c >= m.c1 && c <= m.c2).length;
    if (!rowSpan || !colSpan) continue;
    const top = rows.find((r) => r >= m.r1)!;
    const left = cols.find((c) => c >= m.c1)!;
    spans.set(`${top},${left}`, { rowSpan, colSpan });
    for (const r of rows) for (const c of cols) if (r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2 && !(r === top && c === left)) covered.add(`${r},${c}`);
  }

  const text: string[][] = [];
  const html: Array<Array<HtmlCell | null>> = [];
  for (const r of rows) {
    const tRow: string[] = [];
    const hRow: Array<HtmlCell | null> = [];
    for (const c of cols) {
      const cell = cellView(r, c);
      // Number formats pad with spaces (`_)`); pasted values read better without them.
      const raw = cell?.text ?? '';
      const value = cell?.type === 'number' || cell?.type === 'date' ? raw.trim() : raw;
      tRow.push(covered.has(`${r},${c}`) ? '' : value);
      if (covered.has(`${r},${c}`)) {
        hRow.push(null);
        continue;
      }
      const styleIndex = cell?.style ?? sheet.rows.get(r)?.style ?? sheet.cols.get(c)?.style ?? 0;
      hRow.push({ text: value, css: styleCss(styles[styleIndex], cell?.formatColor) || undefined, ...spans.get(`${r},${c}`) });
    }
    text.push(tRow);
    html.push(hRow);
  }
  return { text: rowsToTsv(text), html: rowsToHtml(html) };
}
