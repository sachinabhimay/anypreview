/**
 * Excel editing in the viewer (E3): the session (loaded only when editing is on), and how edited
 * cells are shown. Edits live in the session's model as a layer over the sheet's packed cells; the
 * grid reads through `cellView`, so a 100,000-row sheet is never repacked.
 */
import type { Cell, Sheet, Workbook } from '@anypreview/core';
import { cellAt } from '@anypreview/core/internal/xlsx/cells';
import { evaluateFormula } from '@anypreview/core/internal/xlsx/formula';
import { formatValue, isDateFormat } from '@anypreview/core/internal/xlsx/numfmt';
import type { EditSession, XlsxCellInput, XlsxModel, XlsxOp } from '@anypreview/core/edit';
import type { RendererEditing, RendererProps } from '../../types';
import { useEditingSession, useSessionModel } from '../useEditingSession';

export interface XlsxEditing {
  session: EditSession<XlsxModel, XlsxOp>;
  /** Package path of each sheet (undefined: not editable, e.g. a chart sheet). */
  sheetPaths: Array<string | undefined>;
  parse: typeof import('@anypreview/core/edit').parseCellInput;
  /** The file to show for a model: restructured once rows or columns change (XE1). */
  viewBytes: (model: XlsxModel) => Uint8Array;
  /** Whether an error is one the editor explains to the user (a refused change). */
  isEditError: (err: unknown) => err is Error;
}

const openXlsx = (edit: typeof import('@anypreview/core/edit'), data: Uint8Array, options: RendererEditing['sessionOptions']): XlsxEditing => {
  const { model, driver, sheetPaths, viewBytes } = edit.openXlsxForEditing(data);
  return {
    session: edit.createEditSession(driver, data, model, options),
    sheetPaths,
    parse: edit.parseCellInput,
    viewBytes,
    isEditError: (err): err is Error => err instanceof edit.XlsxEditError,
  };
};

/** Start editing an XLSX file when editing is on (ODS is not editable). */
export const useXlsxEditing = (data: Uint8Array, kind: string, editing: RendererEditing | undefined, onInfo: RendererProps['onInfo']) => useEditingSession(kind === 'xlsx', data, editing, onInfo, openXlsx);

const NO_EDITS: XlsxModel = { edits: new Map() };
/** The model (cell edits and row and column changes), re-rendering on every change. */
export const useXlsxModel = (session: EditSession<XlsxModel, XlsxOp> | undefined): XlsxModel => useSessionModel(session, NO_EDITS);

/** Excel serial for today, for TODAY() in edited formulas. */
const today = () => {
  const now = new Date();
  return Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(1899, 11, 30)) / 86_400_000);
};

/**
 * A sheet's cells as edited: the edit layer over the packed cells. Once a sheet has edits, formulas
 * (edited ones and those already in the file) are computed with the built-in evaluator where it can,
 * reading other cells as edited, so totals follow the edits. Formulas it cannot compute (other
 * sheets, functions it does not know) keep the result saved in the file, or show their formula if
 * they are new; Excel recalculates everything when the file opens. `recompute` does the same for a
 * sheet without edits (after rows or columns changed, saved results can be out of date).
 */
export function cellViewFor(wb: Workbook, sheet: Sheet, edits: ReadonlyMap<string, XlsxCellInput> | undefined, recompute = false): (r: number, c: number) => Cell | undefined {
  if (!edits?.size && !recompute) return (r, c) => cellAt(sheet.cells, r, c);
  const cache = new Map<string, Cell | undefined>();
  const view = (r: number, c: number, depth = 0): Cell | undefined => {
    const k = `${r},${c}`;
    if (cache.has(k)) return cache.get(k);
    const input = edits?.get(k);
    if (!input) {
      const orig = cellAt(sheet.cells, r, c);
      if (!orig?.formula) return orig;
      // A formula from the file: follow the edits if it can be computed, else keep its saved result.
      cache.set(k, orig);
      const result = compute(orig.formula, r, c, depth);
      let cell = orig;
      if (result !== undefined && result !== orig.value) {
        const numFmt = wb.styles[orig.style]?.numFmt || 'General';
        if (typeof result === 'number') {
          const f = formatValue(result, numFmt, { date1904: wb.date1904 });
          cell = { ...orig, type: orig.type === 'date' || isDateFormat(numFmt) ? 'date' : 'number', value: result, text: f.text, formatColor: f.color };
        } else if (typeof result === 'string') cell = { ...orig, type: 'string', value: result, text: result };
        else if (typeof result === 'boolean') cell = { ...orig, type: 'boolean', value: result, text: result ? 'TRUE' : 'FALSE' };
      }
      cache.set(k, cell);
      return cell;
    }
    const orig = cellAt(sheet.cells, r, c);
    const style = orig?.style ?? 0;
    const numFmt = wb.styles[style]?.numFmt || 'General';
    const date = isDateFormat(numFmt);
    const show = (value: number | string | boolean): Pick<Cell, 'text' | 'formatColor'> => {
      const f = formatValue(value, numFmt, { date1904: wb.date1904 });
      return { text: f.text, formatColor: f.color };
    };
    let cell: Cell | undefined;
    switch (input.kind) {
      case 'blank':
        cell = orig?.style ? { type: 'string', value: '', text: '', style } : undefined;
        break;
      case 'number':
        cell = { type: date ? 'date' : 'number', value: input.value, style, ...show(input.value) };
        break;
      case 'boolean':
        cell = { type: 'boolean', value: input.value, text: input.value ? 'TRUE' : 'FALSE', style };
        break;
      case 'string':
        cell = { type: 'string', value: input.value, text: input.value, style };
        break;
      case 'formula': {
        cache.set(k, undefined); // a reference to itself reads as empty
        const result: unknown = compute(input.formula, r, c, depth);
        const err = result && typeof result === 'object' && 'error' in result ? String((result as { error: string }).error) : undefined;
        if (err) cell = { type: 'error', value: err, text: err, style, formula: input.formula };
        else if (typeof result === 'number') cell = { type: date ? 'date' : 'number', value: result, style, formula: input.formula, ...show(result) };
        else if (typeof result === 'string' || typeof result === 'boolean') cell = { type: typeof result === 'string' ? 'string' : 'boolean', value: result, text: typeof result === 'boolean' ? (result ? 'TRUE' : 'FALSE') : result, style, formula: input.formula };
        else cell = { type: 'string', value: `=${input.formula}`, text: `=${input.formula}`, style, formula: input.formula };
        break;
      }
    }
    cache.set(k, cell);
    return cell;
  };
  /** A formula's value with the built-in evaluator, or undefined when it cannot compute it. */
  const compute = (formula: string, r: number, c: number, depth: number): unknown => {
    if (depth >= 50) return undefined;
    try {
      return evaluateFormula(formula, {
        value: (rr, cc) => {
          const v = view(rr, cc, depth + 1);
          return v ? (v.type === 'error' ? { error: String(v.value) } : (v.value as number | string | boolean)) : null;
        },
        row: r,
        col: c,
        baseRow: r,
        baseCol: c,
        today: today(),
      });
    } catch {
      return undefined;
    }
  };
  return (r, c) => view(r, c);
}

/** What the formula bar and the cell editor start from: the formula, or the value as typed. */
export function inputText(cell: Cell | undefined, wb: Workbook): string {
  if (!cell) return '';
  if (cell.formula) return `=${cell.formula}`;
  if (cell.type === 'string') return String(cell.value);
  if (cell.type === 'boolean') return cell.value ? 'TRUE' : 'FALSE';
  if (cell.type === 'error') return String(cell.value);
  const numFmt = wb.styles[cell.style]?.numFmt || 'General';
  if (cell.type === 'date' || isDateFormat(numFmt)) return cell.text;
  if (/%/.test(numFmt.replace(/"[^"]*"/g, ''))) return `${+((cell.value as number) * 100).toPrecision(15)}%`;
  return String(cell.value);
}
