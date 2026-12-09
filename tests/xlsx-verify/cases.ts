/**
 * The edit matrix: every editing operation the library supports, applied to a set of workbooks and
 * saved, one file per scenario.
 *
 * - Cell edits: numbers, text with XML-special and non-Latin characters, booleans, formulas (on the
 *   sheet and across sheets), clearing a cell, a cell past the used range, the anchor of a merge, a
 *   table's body and header.
 * - Rows and columns: insert, delete, hide, and hide-then-unhide, at the start, the middle and the
 *   end of the used range, and at the edges and insides of merges, tables and frozen panes.
 * - A long sequence mixing all of them, with an undo, as a user would.
 *
 * The library is passed in, so the same matrix runs against the sources under vitest and against
 * the built package from the command line (`run.ts`).
 */
import type * as CoreApi from '@anypreview/core';
import type * as EditApi from '@anypreview/core/edit';
import { WorkbookBuilder } from '../visual/fixtures/xlsx.ts';

export interface Library {
  core: Pick<typeof CoreApi, 'parseXlsx'>;
  edit: Pick<typeof EditApi, 'openXlsxForEditing' | 'createEditSession' | 'XlsxEditError'>;
}

export interface Source {
  /** File-name-safe name, e.g. `builder-report` or `poi-SampleSS`. */
  name: string;
  bytes: Uint8Array;
}

type StructureType = 'xlsx.insert' | 'xlsx.delete' | 'xlsx.hide' | 'xlsx.unhide';
type Axis = 'row' | 'col';
export type Step =
  | { type: StructureType; sheet: number; axis: Axis; at: number; count: number }
  | { type: 'xlsx.setCells'; sheet: number; cells: Array<[number, number, EditApi.XlsxCellInput]> }
  | { type: 'undo' };

export interface Scenario {
  /** File-name-safe, e.g. `s0-insert-row-3x1`. */
  name: string;
  steps: Step[];
}

export interface CaseResult {
  source: string;
  scenario: string;
  steps: Step[];
  /** The saved file (undefined when every step was refused or the save failed). */
  saved?: Uint8Array;
  /** Steps the library refused with an XlsxEditError (expected for some positions), with its message. */
  refused: string[];
  /** An unexpected exception: a bug. */
  error?: string;
}

// ---- the workbooks ----

/**
 * A workbook with everything structure edits must keep consistent: a frozen header, a merged title,
 * a table with a totals formula, formulas within and across sheets, defined names (a print area and
 * titles among them), a hidden column, row heights, a chart over the table, and a second table.
 */
export function reportWorkbook(): Uint8Array {
  const wb = new WorkbookBuilder();
  const s = wb.sheet('Report');
  s.set('A1', 'Quarterly sales', { bold: true, size: 14 }).merge('A1:F1');
  s.row('B3', ['Region', 'Q1', 'Q2', 'Q3', 'Total']);
  const regions: Array<[string, number, number, number]> = [
    ['North', 120, 135, 128],
    ['South', 98, 101, 110],
    ['East', 143, 150, 139],
    ['West', 87, 92, 95],
    ['Central', 112, 108, 117],
  ];
  regions.forEach(([name, a, b, c], i) => {
    const r = 4 + i;
    s.row(`B${r}`, [name, a, b, c, { formula: `SUM(C${r}:E${r})`, result: a + b + c }]);
  });
  s.set('B10', 'All').set('F10', { formula: 'SUM(F4:F8)', result: regions.reduce((n, [, a, b, c]) => n + a + b + c, 0) });
  s.table('B3:F8', { name: 'Sales' });
  s.set('H3', 'Note', { bold: true }).set('H4', 'Merged note spanning rows').merge('H4:I6');
  s.row('B13', ['Code', 'Owner']).row('B14', ['A1', 'Ann']).row('B15', ['B2', 'Bo']).table('B13:C15');
  s.freeze(3, 2);
  s.height(1, 24).width('D', 14).hideCols('G');
  s.chart('B18:F30', { title: 'Q1 sales', categories: regions.map(([n]) => n), series: { name: 'Q1', values: regions.map(([, a]) => a) } });
  const s2 = wb.sheet('Summary');
  s2.set('A1', 'Best quarter total').set('B1', { formula: 'MAX(Report!C4:E8)', result: 150 });
  s2.set('A2', 'North total').set('B2', { formula: 'Report!F4', result: 383 });
  s2.set('A3', 'Whole column').set('B3', { formula: 'COUNTA(Report!B:B)', result: 10 });
  s2.set('A4', 'Rows 4 to 8').set('B4', { formula: 'SUM(Report!4:8)', result: 0 });
  wb.name('Regions', 'Report!$B$4:$B$8');
  wb.name('_xlnm.Print_Area', 'Report!$A$1:$I$15', { sheet: 'Report' });
  wb.name('_xlnm.Print_Titles', 'Report!$3:$3', { sheet: 'Report' });
  return wb.build();
}

/** Two tables side by side and one below, with a frozen first column and merges between them. */
export function tablesWorkbook(): Uint8Array {
  const wb = new WorkbookBuilder();
  const s = wb.sheet('Tables');
  s.row('A1', ['Id', 'Name', 'Score']);
  for (let i = 0; i < 6; i++) s.row(`A${2 + i}`, [i + 1, `Item ${i + 1}`, 10 * (i + 1)]);
  s.table('A1:C7');
  s.row('E1', ['Key', 'Value']);
  for (let i = 0; i < 4; i++) s.row(`E${2 + i}`, [`k${i}`, i * i]);
  s.table('E1:F5');
  s.set('A10', 'Between the tables').merge('A10:F10');
  s.row('B12', ['When', 'Amount']).row('B13', [45000, 1.5]).row('B14', [45001, { formula: 'C13*2', result: 3 }]).table('B12:C14');
  s.freeze(0, 1);
  return wb.build();
}

/** A sheet frozen at both rows and columns, with merges inside and across the frozen edge. */
export function frozenWorkbook(): Uint8Array {
  const wb = new WorkbookBuilder();
  const s = wb.sheet('Frozen');
  for (let r = 1; r <= 12; r++) for (let c = 0; c < 6; c++) s.set(`${'ABCDEF'[c]}${r}`, r * 10 + c);
  s.merge('A1:B2').merge('C3:D5').merge('E2:F2');
  s.freeze(2, 1);
  s.set('H1', { formula: 'SUM(A1:F12)', result: 0 }).set('H2', { formula: '$A$1+B$2+$C3', result: 0 });
  wb.sheet('Empty');
  return wb.build();
}

// ---- the scenarios ----

interface SheetShape {
  index: number;
  lastRow: number;
  lastCol: number;
  rows: number[];
  cols: number[];
  /** Cells to edit: an existing cell, a merge anchor, a table body and header cell. */
  cells: { existing?: [number, number]; mergeAnchor?: [number, number]; tableBody?: [number, number]; tableHeader?: [number, number] };
  /** A hidden row or column in the file, to unhide. */
  hiddenRow?: number;
  hiddenCol?: number;
}

const uniq = (xs: number[]) => [...new Set(xs.filter((x) => x >= 0))].sort((a, b) => a - b);

/** Where to edit on each interesting sheet of a parsed workbook. */
export function sheetShapes(wb: ReturnType<typeof CoreApi.parseXlsx>, editable: Array<string | undefined>, maxSheets = 3): SheetShape[] {
  const shapes: SheetShape[] = [];
  wb.sheets.forEach((sheet, index) => {
    if (!editable[index] || sheet.isChartSheet) return;
    const featured = sheet.merges.length || sheet.tables.length || sheet.frozenRows || sheet.frozenCols;
    if (shapes.length && !featured) return;
    if (shapes.length >= maxSheets) return;
    const cells = sheet.cells;
    const lastRow = cells.rows.length ? cells.rows[cells.rows.length - 1]! : 0;
    let lastCol = 0;
    for (const c of cells.cols) lastCol = Math.max(lastCol, c);
    const rows = [0, Math.floor(lastRow / 2), lastRow, lastRow + 1];
    const cols = [0, Math.floor(lastCol / 2), lastCol, lastCol + 1];
    for (const m of sheet.merges.slice(0, 2)) {
      rows.push(m.r1, m.r2 > m.r1 ? m.r1 + 1 : -1, m.r2 + 1);
      cols.push(m.c1, m.c2 > m.c1 ? m.c1 + 1 : -1, m.c2 + 1);
    }
    for (const t of sheet.tables.slice(0, 2)) {
      rows.push(t.ref.r1, t.ref.r1 + 1, t.ref.r2, t.ref.r2 + 1);
      cols.push(t.ref.c1, t.ref.c1 + 1, t.ref.c2, t.ref.c2 + 1);
    }
    if (sheet.frozenRows) rows.push(sheet.frozenRows - 1, sheet.frozenRows);
    if (sheet.frozenCols) cols.push(sheet.frozenCols - 1, sheet.frozenCols);
    const first = cells.rows.length ? ([cells.rows[0]!, cells.cols[0]!] as [number, number]) : undefined;
    const m = sheet.merges[0];
    const t = sheet.tables.find((x) => x.headerRowCount && x.ref.r2 > x.ref.r1);
    const hiddenRow = [...sheet.rows].find(([, info]) => info.hidden)?.[0];
    const hiddenCol = [...sheet.cols].find(([, info]) => info.hidden)?.[0];
    shapes.push({
      index,
      lastRow,
      lastCol,
      rows: uniq(rows),
      cols: uniq(cols),
      cells: {
        existing: first,
        mergeAnchor: m ? [m.r1, m.c1] : undefined,
        tableBody: t ? [t.ref.r1 + 1, t.ref.c1] : undefined,
        tableHeader: t ? [t.ref.r1, t.ref.c1] : undefined,
      },
      hiddenRow,
      hiddenCol,
    });
  });
  return shapes;
}

/** Every scenario for a workbook's sheets. */
export function scenarios(shapes: SheetShape[], sheetNames: string[]): Scenario[] {
  const out: Scenario[] = [];
  for (const sh of shapes) {
    const s = sh.index;
    const p = `s${s}`;
    const other = sheetNames.find((_, i) => i !== s);
    const quoted = (name: string) => (/^[A-Za-z_][\w.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
    // Cell edits.
    const cells: Array<[number, number, EditApi.XlsxCellInput]> = [
      [sh.lastRow + 2, 0, { kind: 'number', value: 1234.5 }],
      [sh.lastRow + 2, 1, { kind: 'string', value: 'Text with <tags> & "quotes" — ünïcødé 日本' }],
      [sh.lastRow + 2, 2, { kind: 'boolean', value: true }],
      [sh.lastRow + 3, 0, { kind: 'formula', formula: `SUM(A1:A${sh.lastRow + 3})` }],
      [sh.lastRow + 3, 1, { kind: 'formula', formula: `IF(A${sh.lastRow + 3}>0,"pos","neg")` }],
      [sh.lastRow + 3, 2, { kind: 'number', value: -0.000123 }],
      [sh.lastRow + 40, sh.lastCol + 5, { kind: 'string', value: 'far away' }],
    ];
    if (other) cells.push([sh.lastRow + 4, 0, { kind: 'formula', formula: `${quoted(other)}!A1` }]);
    if (sh.cells.existing) cells.push([...sh.cells.existing, { kind: 'number', value: 42 }]);
    if (sh.cells.mergeAnchor) cells.push([...sh.cells.mergeAnchor, { kind: 'string', value: 'Edited merge' }]);
    if (sh.cells.tableBody) cells.push([...sh.cells.tableBody, { kind: 'number', value: 7 }]);
    out.push({ name: `${p}-cells`, steps: [{ type: 'xlsx.setCells', sheet: s, cells }] });
    if (sh.cells.existing) out.push({ name: `${p}-clear`, steps: [{ type: 'xlsx.setCells', sheet: s, cells: [[...sh.cells.existing, { kind: 'blank' }]] }] });
    if (sh.cells.tableHeader) {
      out.push({ name: `${p}-table-header-text`, steps: [{ type: 'xlsx.setCells', sheet: s, cells: [[...sh.cells.tableHeader, { kind: 'string', value: 'Renamed column' }]] }] });
      out.push({ name: `${p}-table-header-number`, steps: [{ type: 'xlsx.setCells', sheet: s, cells: [[...sh.cells.tableHeader, { kind: 'number', value: 2024 }]] }] });
    }

    // Rows and columns, one change at a time.
    for (const axis of ['row', 'col'] as const) {
      const at = axis === 'row' ? sh.rows : sh.cols;
      const mid = Math.floor((axis === 'row' ? sh.lastRow : sh.lastCol) / 2);
      for (const i of at) {
        out.push({ name: `${p}-insert-${axis}-${i}x1`, steps: [{ type: 'xlsx.insert', sheet: s, axis, at: i, count: 1 }] });
        out.push({ name: `${p}-delete-${axis}-${i}x1`, steps: [{ type: 'xlsx.delete', sheet: s, axis, at: i, count: 1 }] });
        out.push({ name: `${p}-hide-${axis}-${i}`, steps: [{ type: 'xlsx.hide', sheet: s, axis, at: i, count: 1 }] });
      }
      out.push({ name: `${p}-insert-${axis}-${mid}x3`, steps: [{ type: 'xlsx.insert', sheet: s, axis, at: mid, count: 3 }] });
      out.push({ name: `${p}-delete-${axis}-${mid}x2`, steps: [{ type: 'xlsx.delete', sheet: s, axis, at: mid, count: 2 }] });
      out.push({
        name: `${p}-hide-unhide-${axis}-${mid}`,
        steps: [
          { type: 'xlsx.hide', sheet: s, axis, at: mid, count: 2 },
          { type: 'xlsx.unhide', sheet: s, axis, at: mid, count: 1 },
        ],
      });
      const hidden = axis === 'row' ? sh.hiddenRow : sh.hiddenCol;
      if (hidden !== undefined) out.push({ name: `${p}-unhide-${axis}-${hidden}`, steps: [{ type: 'xlsx.unhide', sheet: s, axis, at: hidden, count: 1 }] });
    }

    // A user's session: several kinds of change, one undone.
    const mid = Math.floor(sh.lastRow / 2);
    const midC = Math.floor(sh.lastCol / 2);
    out.push({
      name: `${p}-sequence`,
      steps: [
        { type: 'xlsx.insert', sheet: s, axis: 'row', at: mid, count: 2 },
        { type: 'xlsx.setCells', sheet: s, cells: [[mid, 0, { kind: 'string', value: 'new row' }], [mid + 1, 0, { kind: 'formula', formula: `A${mid + 1}&"!"` }]] },
        { type: 'xlsx.delete', sheet: s, axis: 'col', at: 0, count: 1 },
        { type: 'xlsx.hide', sheet: s, axis: 'row', at: 0, count: 1 },
        { type: 'xlsx.insert', sheet: s, axis: 'col', at: midC, count: 1 },
        { type: 'xlsx.delete', sheet: s, axis: 'row', at: sh.lastRow + 1, count: 1 },
        { type: 'undo' },
        { type: 'xlsx.unhide', sheet: s, axis: 'row', at: 0, count: 1 },
        { type: 'xlsx.delete', sheet: s, axis: 'row', at: mid + 2, count: 1 },
        { type: 'xlsx.setCells', sheet: s, cells: [[0, 0, { kind: 'number', value: 1 }]] },
      ],
    });
  }
  return out;
}

// ---- running ----

/** The scenarios for one workbook. */
export function planFor(lib: Library, source: Source): { scenarios: Scenario[]; error?: string } {
  try {
    const wb = lib.core.parseXlsx(source.bytes);
    const file = lib.edit.openXlsxForEditing(source.bytes);
    const shapes = sheetShapes(wb, file.sheetPaths);
    return { scenarios: scenarios(shapes, wb.sheets.map((s) => s.name)) };
  } catch (e) {
    return { scenarios: [], error: `could not open: ${(e as Error).message}` };
  }
}

/** Applies a scenario's steps in a fresh session and saves. */
export async function runScenario(lib: Library, source: Source, scenario: Scenario): Promise<CaseResult> {
  const result: CaseResult = { source: source.name, scenario: scenario.name, steps: scenario.steps, refused: [] };
  try {
    const file = lib.edit.openXlsxForEditing(source.bytes);
    await file.ready();
    const session = lib.edit.createEditSession(file.driver, source.bytes, file.model);
    let applied = 0;
    for (const step of scenario.steps) {
      if (step.type === 'undo') {
        session.undo();
        continue;
      }
      try {
        session.dispatch(step as EditApi.XlsxOp);
        applied++;
      } catch (e) {
        if (!(e instanceof lib.edit.XlsxEditError)) throw e;
        result.refused.push(`${describe(step)}: ${e.message}`);
      }
    }
    if (applied) result.saved = await session.save();
  } catch (e) {
    result.error = (e as Error).stack ?? String(e);
  }
  return result;
}

export function describe(step: Step): string {
  if (step.type === 'undo') return 'undo';
  if (step.type === 'xlsx.setCells') return `set ${step.cells.length} cell(s) on sheet ${step.sheet}`;
  return `${step.type.slice(5)} ${step.count} ${step.axis}(s) at ${step.at} on sheet ${step.sheet}`;
}
