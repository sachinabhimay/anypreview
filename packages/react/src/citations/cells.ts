/**
 * Cell citations (CIT-13): an A1 range, whole rows or columns, a sheet-qualified reference or a
 * defined name (over several sheets too, C3D), on a sheet named or numbered by the citation. References are parsed by core's
 * hand-written scanner (the name box's Go To, X6). Ranges are clipped to the sheet's used range
 * and widened to the merged areas they touch. Loaded on demand by the matcher.
 */
import { expandToMerges } from '@anypreview/core/internal/xlsx/clipboard';
import { resolveGoTo, sheetIndexByName, splitSheetPrefix } from '@anypreview/core/internal/xlsx/names';
import type { CitationCells, CitationSheetGrid } from './hosts';
import type { CellsTarget, CitationCellRange, CitationResult, CitationSheetCells } from './types';

/** The part of `r` inside the used range, or undefined when none of it is. */
export function clipToGrid(r: CitationCellRange, grid: Pick<CitationSheetGrid, 'rows' | 'cols'>): CitationCellRange | undefined {
  const out = { r1: Math.max(0, r.r1), c1: Math.max(0, r.c1), r2: Math.min(grid.rows - 1, r.r2), c2: Math.min(grid.cols - 1, r.c2) };
  return out.r1 <= out.r2 && out.c1 <= out.c2 ? out : undefined;
}

/** The sheet a citation names (index into `host.sheets`), or why it can't be used. */
function baseSheet(t: CellsTarget, host: CitationCells, shown: number[]): number | Pick<CitationResult, 'reason'> {
  const sheet: unknown = t.sheet;
  if (typeof sheet === 'number') {
    if (!Number.isInteger(sheet) || sheet < 1 || sheet > shown.length) return { reason: 'out-of-range' };
    return shown[sheet - 1]!;
  }
  if (typeof sheet !== 'string' || !sheet.trim() || host.anySheetName) return shown[0]!;
  const i = sheetIndexByName(host.sheets, sheet.trim());
  return i < 0 || host.sheets[i]!.hidden ? { reason: 'no-match' } : i;
}

/** Resolve a cell citation against the renderer's sheets (§6: unknown sheet or name, out of bounds, empty). */
export async function resolveCells(id: string, t: CellsTarget, host: CitationCells | undefined): Promise<CitationResult> {
  if (!host) return { id, status: 'unsupported', reason: 'target' };
  if (typeof t.range !== 'string' || !t.range.trim() || t.range.length > 2000) return { id, status: 'not-found', reason: 'invalid' };
  const shown = host.sheets.flatMap((s, i) => (s.hidden ? [] : [i]));
  // An empty workbook or file.
  if (!shown.length) return { id, status: 'not-found', reason: 'out-of-range' };
  const base = baseSheet(t, host, shown);
  if (typeof base !== 'number') return { id, status: 'not-found', ...base };

  let text = t.range;
  if (host.anySheetName) {
    // One sheet: a prefix (any name) means it.
    const split = splitSheetPrefix(text);
    if (!split) return { id, status: 'not-found', reason: 'invalid' };
    text = split.rest;
  }
  const sheets = host.sheets.map((s) => ({ name: s.name, state: s.hidden ? ('hidden' as const) : ('visible' as const) }));
  const found = resolveGoTo(text, sheets, host.names ?? [], base, { manySheets: true });
  if (!found.ok) return { id, status: 'not-found', reason: found.error === 'unknownSheet' || found.error === 'unknownName' ? 'no-match' : 'invalid' };

  // One part a sheet, in workbook order (C3D); parts with no cells in the sheet's used range are left out.
  const bySheet = new Map<number, CitationCellRange[]>();
  for (const a of found.areas ?? found.ranges.map((range) => ({ sheet: found.sheet, range }))) bySheet.set(a.sheet, [...(bySheet.get(a.sheet) ?? []), a.range]);
  const parts: CitationSheetCells[] = [];
  let firstGrid: CitationSheetGrid | undefined;
  for (const [index, ranges] of bySheet) {
    const grid = await host.sheet(index);
    if (!grid) continue;
    const merges = [...grid.merges];
    const cells: CitationCellRange[] = [];
    for (const r of ranges) {
      const clipped = clipToGrid(r, grid);
      if (clipped) cells.push(expandToMerges(clipped, merges));
    }
    if (!cells.length) continue;
    firstGrid ??= grid;
    parts.push({ page: shown.indexOf(index) + 1, name: host.sheets[index]!.name, cells });
  }
  const page = shown.indexOf(found.sheet) + 1;
  const head = parts[0];
  if (!head || !firstGrid) return { id, status: 'not-found', reason: 'out-of-range', page };
  const { cells } = head;
  // Ordered on the sheet by its top-left cell: row first, then column (C5B's `top`).
  const first = cells.reduce((a, c) => (c.r1 < a.r1 || (c.r1 === a.r1 && c.c1 < a.c1) ? c : a), cells[0]!);
  const top = (first.r1 + first.c1 / Math.max(1, firstGrid.cols)) / Math.max(1, firstGrid.rows);
  const out: CitationResult = { id, status: 'found', page: head.page, pageEnd: parts[parts.length - 1]!.page, cells, top };
  if (parts.length > 1) out.sheets = parts;
  return out;
}
