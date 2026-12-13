/** Spreadsheets: .xlsx, .xls and .ods read into one workbook model, sheet by sheet. */
import { useMemo, useState } from 'react';
import { parserKind } from '../../parse';
import type { RendererProps } from '../../types';
import { useWorkbook } from '../../useWorkbook';
import { Loading, ReadFailed } from '../Message';
import { useXlsxEditing, useXlsxModel } from './editing';
import { WorkbookView } from './WorkbookView';

export default function XlsxRenderer({ data, detection, zoom, options, onInfo, registerNavigation, editing }: RendererProps) {
  // The sheet on screen (undefined: the first visible one). Kept here so the workbook hook can read
  // it in place during render.
  const [active, setActive] = useState<number>();
  // Editing (E3): XLSX values and formulas, loaded only when editing is on.
  const xl = useXlsxEditing(data, detection.kind, editing, onInfo);
  // Once rows or columns change (XE1), the grid reads the restructured file, in place so the view
  // (selection, scroll) stays as it is.
  const model = useXlsxModel(xl?.session);
  const shown = xl && model.structure?.length ? xl.viewBytes(model) : data;
  const restructured = shown !== data;
  const parseOptions = useMemo(() => (restructured ? { ...options, workers: false } : options), [restructured, options]);
  const book = useWorkbook(parserKind(detection.kind, ['xlsx', 'xls', 'ods']), shown, parseOptions, active);
  if (book.workbook) {
    return (
      <WorkbookView
        wb={book.workbook}
        book={book}
        active={active}
        setActive={setActive}
        // Spreadsheets have no page to fit: fit modes mean 100%.
        zoom={typeof zoom === 'number' ? zoom : 1}
        onInfo={onInfo}
        registerNavigation={registerNavigation}
        xl={xl}
        editing={editing}
      />
    );
  }
  return book.error ? <ReadFailed what="spreadsheet" error={book.error} /> : <Loading />;
}
