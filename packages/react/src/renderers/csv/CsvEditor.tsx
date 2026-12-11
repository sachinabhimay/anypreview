/**
 * Editing CSV and TSV files (E2), loaded only when editing is on. The table follows the spreadsheet
 * conventions in docs/editing/ux.md: a selected cell and range, typing replaces the cell ("Enter"
 * mode, arrows commit and move), F2, double-click or Enter edits inside it ("Edit" mode, arrows
 * move the caret), Enter and Tab commit and move, Escape cancels, Delete clears the selection,
 * Backspace clears and types. Copy and cut write TSV and an HTML table; paste fills from the
 * active cell (a single value fills the whole selection). The WAI-ARIA grid pattern: the table
 * keeps focus and points at the active cell with aria-activedescendant.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react';
import type { CsvParseResult } from '@anypreview/core';
import { parseCsv } from '@anypreview/core/internal/csv/parse';
import type { BaseOp, CsvModel, CsvOp, EditSession } from '@anypreview/core/edit';
import { createEditSession } from '@anypreview/core/internal/edit/session';
import { csvFromParsed } from '@anypreview/core/internal/edit/csv';
import type { RendererEditing, RendererProps } from '../../types';
import { useI18n } from '../../messages';
import { columnName, CsvTable, type TableHandle } from './CsvTable';

interface Cell {
  r: number;
  c: number;
}
interface CellEditor extends Cell {
  value: string;
  /** "enter": typing replaced the cell, arrows commit and move. "edit": arrows move the caret. */
  mode: 'enter' | 'edit';
}

const PAGE_ROWS = 20;

/** The cells of a range that hold something, as blanks to write (only those need an edit). */
function filledCells(rows: readonly (readonly string[])[], g: { r1: number; r2: number; c1: number; c2: number }): Array<[number, number, string]> {
  const cells: Array<[number, number, string]> = [];
  for (let r = g.r1; r <= Math.min(g.r2, rows.length - 1); r++) {
    const row = rows[r]!;
    for (let c = g.c1; c <= Math.min(g.c2, row.length - 1); c++) if (row[c]) cells.push([r, c, '']);
  }
  return cells;
}
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
const toTsv = (rows: string[][]) => rows.map((row) => row.map((v) => (/[\t\n\r"]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)).join('\t')).join('\n');
const toHtml = (rows: string[][]) => `<table>${rows.map((row) => `<tr>${row.map((v) => `<td>${escapeHtml(v).replaceAll('\n', '<br>')}</td>`).join('')}</tr>`).join('')}</table>`;

export interface CsvEditorProps {
  data: Uint8Array;
  parsed: CsvParseResult;
  encoding?: string;
  hasHeader: boolean;
  editing: RendererEditing;
  onInfo: RendererProps['onInfo'];
}

export default function CsvEditor({ data, parsed, encoding, hasHeader, editing, onInfo }: CsvEditorProps) {
  const { m } = useI18n();
  const uid = useId();

  // ---- the session ----
  const session = useMemo(() => {
    const { model, driver } = csvFromParsed(data, parsed, encoding);
    return createEditSession(driver, data, model, editing.sessionOptions);
  }, [data, parsed, encoding, editing.sessionOptions]);
  useEffect(() => {
    onInfo?.({ editor: { session: session as unknown as EditSession<unknown, BaseOp> } });
    return () => onInfo?.({ editor: undefined });
  }, [session, onInfo]);
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const model: CsvModel = state.model;
  const writable = editing.mode !== 'view';

  // ---- what is shown: the header row is not part of the grid ----
  const offset = hasHeader ? 1 : 0;
  const header = hasHeader ? model.rows[0] : undefined;
  const body = useMemo(() => model.rows.slice(offset), [model.rows, offset]);
  const cols = useMemo(() => model.rows.reduce((n, row) => Math.max(n, row.length), 0), [model.rows]);
  const lastRow = body.length - 1;
  const lastCol = cols - 1;

  // ---- selection: the active cell and the other corner of the range ----
  const [active, setActive] = useState<Cell>({ r: 0, c: 0 });
  const [anchor, setAnchor] = useState<Cell>({ r: 0, c: 0 });
  const [editor, setEditorState] = useState<CellEditor>();
  // The open editor, also as a ref: closing it moves focus, and the blur that follows must not
  // commit again (or commit what Escape meant to drop).
  const editorRef = useRef<CellEditor | undefined>(undefined);
  const setEditor = (next: CellEditor | undefined) => {
    editorRef.current = next;
    setEditorState(next);
  };
  const clamp = (cell: Cell): Cell => ({ r: Math.max(0, Math.min(lastRow, cell.r)), c: Math.max(0, Math.min(lastCol, cell.c)) });
  const range = { r1: Math.min(active.r, anchor.r), r2: Math.max(active.r, anchor.r), c1: Math.min(active.c, anchor.c), c2: Math.max(active.c, anchor.c) };
  const inRange = (r: number, c: number) => r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2;
  // Rows or columns removed: keep the selection inside the table.
  useEffect(() => {
    setActive((a) => clamp(a));
    setAnchor((a) => clamp(a));
  }, [lastRow, lastCol]); // eslint-disable-line react-hooks/exhaustive-deps

  const tableRef = useRef<HTMLTableElement>(null);
  const handle = useRef<TableHandle>(null);
  const focusGrid = () => tableRef.current?.focus({ preventScroll: true });
  const select = (to: Cell, extend = false) => {
    const cell = clamp(to);
    setActive(cell);
    if (!extend) setAnchor(cell);
    handle.current?.reveal(cell.r, cell.c);
  };
  const value = (r: number, c: number) => body[r]?.[c] ?? '';
  const cellId = (r: number, c: number) => `${uid}-${r}-${c}`;

  // ---- editing cells ----
  const dispatch = (op: CsvOp) => {
    try {
      session.dispatch(op);
    } catch {
      // Out of range (the table changed underneath): nothing to do.
    }
  };
  const setCells = (cells: Array<[number, number, string]>) => {
    const changed = cells.filter(([r, c, v]) => value(r, c) !== v).map(([r, c, v]): [number, number, string] => [r + offset, c, v]);
    if (changed.length) dispatch({ type: 'csv.setCells', cells: changed });
  };
  const startEdit = (mode: CellEditor['mode'], initial?: string) => {
    if (!writable) return;
    setAnchor(active);
    setEditor({ ...active, mode, value: initial ?? value(active.r, active.c) });
  };
  const commit = (move?: Cell) => {
    const open = editorRef.current;
    if (!open) return;
    setEditor(undefined);
    setCells([[open.r, open.c, open.value]]);
    if (move) select({ r: open.r + move.r, c: open.c + move.c });
    focusGrid();
  };
  const cancel = () => {
    setEditor(undefined);
    focusGrid();
  };
  const clearRange = () => setCells(filledCells(body, range));
  // Leaving Editing mode closes the cell editor, keeping what was typed.
  useEffect(() => {
    if (!writable && editor) commit();
  }, [writable]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- rows and columns ----
  const insertRows = (at: number) => {
    dispatch({ type: 'csv.insertRows', at: at + offset, rows: [new Array<string>(cols).fill('')] });
    // The new row is not in `body` until the next render, so the selection is set directly.
    setActive({ r: at, c: active.c });
    setAnchor({ r: at, c: active.c });
    focusGrid();
  };
  const deleteRows = () => {
    if (body.length - (range.r2 - range.r1 + 1) < 1) return;
    dispatch({ type: 'csv.deleteRows', at: range.r1 + offset, count: range.r2 - range.r1 + 1 });
    select({ r: range.r1, c: active.c });
    focusGrid();
  };
  const insertColumns = (at: number) => {
    dispatch({ type: 'csv.insertColumns', at, count: 1 });
    setActive({ r: active.r, c: at });
    setAnchor({ r: active.r, c: at });
    focusGrid();
  };
  const deleteColumns = () => {
    if (cols - (range.c2 - range.c1 + 1) < 1) return;
    dispatch({ type: 'csv.deleteColumns', at: range.c1, count: range.c2 - range.c1 + 1 });
    select({ r: active.r, c: range.c1 });
    focusGrid();
  };

  // ---- clipboard: copy, cut and paste while the grid has focus ----
  const live = useRef({ range, body, writable, offset, cols, setCells, active, select });
  live.current = { range, body, writable, offset, cols, setCells, active, select };
  useEffect(() => {
    const inGrid = () => {
      const t = tableRef.current;
      const el = document.activeElement;
      return !!t && el === t;
    };
    const copy = (e: ClipboardEvent, cut: boolean) => {
      if (!inGrid()) return;
      const { range: g, body: rows, writable: w, setCells: set } = live.current;
      const out: string[][] = [];
      for (let r = g.r1; r <= g.r2; r++) {
        const line: string[] = [];
        for (let c = g.c1; c <= g.c2; c++) line.push(rows[r]?.[c] ?? '');
        out.push(line);
      }
      e.clipboardData?.setData('text/plain', toTsv(out));
      e.clipboardData?.setData('text/html', toHtml(out));
      e.preventDefault();
      if (cut && w) set(filledCells(rows, g));
    };
    const onCopy = (e: ClipboardEvent) => copy(e, false);
    const onCut = (e: ClipboardEvent) => copy(e, true);
    const onPaste = (e: ClipboardEvent) => {
      if (!inGrid() || !live.current.writable) return;
      const text = e.clipboardData?.getData('text/plain');
      if (!text) return;
      e.preventDefault();
      const { range: g, body: rows, cols: n, setCells: set, select: sel } = live.current;
      const pasted = parseCsv(text.replace(/\r?\n$/, ''), { delimiter: '\t' }).rows;
      const cells: Array<[number, number, string]> = [];
      if (pasted.length === 1 && pasted[0]!.length === 1) {
        // One value fills the whole selection.
        for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) cells.push([r, c, pasted[0]![0]!]);
        set(cells);
        return;
      }
      // A block, from the top-left of the selection; what falls outside the table is left out.
      pasted.forEach((line, i) => line.forEach((v, j) => g.r1 + i < rows.length && g.c1 + j < n && cells.push([g.r1 + i, g.c1 + j, v])));
      set(cells);
      const r2 = Math.min(rows.length - 1, g.r1 + pasted.length - 1);
      const c2 = Math.min(n - 1, g.c1 + Math.max(...pasted.map((l) => l.length)) - 1);
      sel({ r: g.r1, c: g.c1 });
      setActive({ r: r2, c: c2 });
    };
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCut);
    document.addEventListener('paste', onPaste);
    return () => {
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCut);
      document.removeEventListener('paste', onPaste);
    };
  }, []);

  // ---- keys on the grid ----
  const onGridKeyDown = (e: KeyboardEvent<HTMLTableElement>) => {
    if (e.target !== e.currentTarget) return; // the cell editor handles its own keys
    const mod = e.ctrlKey || e.metaKey;
    const go = (to: Cell, extend = e.shiftKey) => {
      e.preventDefault();
      select(to, extend);
    };
    const { r, c } = active;
    switch (e.key) {
      case 'ArrowUp':
        return go({ r: mod ? 0 : r - 1, c });
      case 'ArrowDown':
        return go({ r: mod ? lastRow : r + 1, c });
      case 'ArrowLeft':
        return go({ r, c: mod ? 0 : c - 1 });
      case 'ArrowRight':
        return go({ r, c: mod ? lastCol : c + 1 });
      case 'Home':
        return go({ r: mod ? 0 : r, c: 0 });
      case 'End':
        return go({ r: mod ? lastRow : r, c: lastCol });
      case 'PageUp':
        return go({ r: r - PAGE_ROWS, c });
      case 'PageDown':
        return go({ r: r + PAGE_ROWS, c });
      case 'Tab':
        return go({ r, c: c + (e.shiftKey ? -1 : 1) }, false);
      case 'Enter':
        if (writable && editing.enterBehavior === 'edit' && !e.shiftKey && !mod) {
          e.preventDefault();
          return startEdit('edit');
        }
        return go({ r: r + (e.shiftKey ? -1 : 1), c }, false);
      case 'F2':
        e.preventDefault();
        return startEdit('edit');
      case 'Escape':
        if (anchor.r !== r || anchor.c !== c) {
          e.preventDefault();
          setAnchor(active);
        }
        return;
      case 'Delete':
        if (!writable) return;
        e.preventDefault();
        return clearRange();
      case 'Backspace':
        if (!writable) return;
        e.preventDefault();
        return startEdit('enter', '');
    }
    if (mod && !e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setAnchor({ r: 0, c: 0 });
      setActive({ r: lastRow, c: lastCol });
      return;
    }
    // A printable character replaces the cell and starts typing.
    if (writable && e.key.length === 1 && !mod && !e.altKey) {
      e.preventDefault();
      startEdit('enter', e.key);
    }
  };

  // ---- keys in the cell editor ----
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (caretRef.current === undefined) return;
    textareaRef.current?.setSelectionRange(caretRef.current, caretRef.current);
    caretRef.current = undefined;
  }, [editor]);
  const onEditorKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!editor) return;
    const mod = e.ctrlKey || e.metaKey;
    const enter = editor.mode === 'enter';
    const done = (move?: Cell) => {
      e.preventDefault();
      commit(move);
    };
    switch (e.key) {
      case 'Enter':
        if (e.altKey) {
          // A line break inside the cell.
          e.preventDefault();
          const t = e.currentTarget;
          const next = `${t.value.slice(0, t.selectionStart)}\n${t.value.slice(t.selectionEnd)}`;
          // The caret goes after the break as soon as React has updated the text (not a frame later,
          // when more keys may already have been typed).
          caretRef.current = t.selectionStart + 1;
          setEditor({ ...editor, value: next, mode: 'edit' });
          return;
        }
        return done(mod ? { r: 0, c: 0 } : { r: e.shiftKey ? -1 : 1, c: 0 });
      case 'Tab':
        return done({ r: 0, c: e.shiftKey ? -1 : 1 });
      case 'Escape':
        e.preventDefault();
        return cancel();
      case 'F2':
        e.preventDefault();
        setEditor({ ...editor, mode: enter ? 'edit' : 'enter' });
        return;
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight':
        if (!enter) return;
        return done({ r: e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0, c: e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0 });
    }
    // Saving while typing keeps what was typed: commit first, the viewer's save runs next.
    if (mod && e.key.toLowerCase() === 's') commit();
  };

  // ---- pointer: click selects, shift-click and drag extend, double-click edits ----
  const dragging = useRef(false);
  useEffect(() => {
    const up = () => (dragging.current = false);
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);
  const onCellPointerDown = (r: number, c: number) => (e: PointerEvent) => {
    if (editor && editor.r === r && editor.c === c) return;
    if (e.button !== 0) return;
    if (editor) commit();
    e.preventDefault();
    setActive({ r, c });
    if (!e.shiftKey) setAnchor({ r, c });
    dragging.current = true;
    focusGrid();
  };

  const address = (r: number, c: number) => `${columnName(c)}${r + 1}`;
  return (
    <>
      {writable && (
        <div className="dp-subbar dp-csv-tools" role="toolbar" aria-label={m.tableGrid}>
          <button type="button" className="dp-btn dp-btn--text" onClick={() => insertRows(range.r1)}>
            {m.insertRowAbove}
          </button>
          <button type="button" className="dp-btn dp-btn--text" onClick={() => insertRows(range.r2 + 1)}>
            {m.insertRowBelow}
          </button>
          <button type="button" className="dp-btn dp-btn--text" onClick={deleteRows} disabled={range.r2 - range.r1 + 1 >= body.length}>
            {m.deleteRows}
          </button>
          <span className="dp-toolbar__sep" role="separator" aria-orientation="vertical" />
          <button type="button" className="dp-btn dp-btn--text" onClick={() => insertColumns(range.c1)}>
            {m.insertColumnLeft}
          </button>
          <button type="button" className="dp-btn dp-btn--text" onClick={() => insertColumns(range.c2 + 1)}>
            {m.insertColumnRight}
          </button>
          <button type="button" className="dp-btn dp-btn--text" onClick={deleteColumns} disabled={range.c2 - range.c1 + 1 >= cols}>
            {m.deleteColumns}
          </button>
        </div>
      )}
      <CsvTable
        header={header}
        body={body}
        cols={cols}
        onInfo={onInfo}
        handle={handle}
        grid={{
          tableRef,
          table: {
            role: 'grid',
            tabIndex: 0,
            'aria-label': m.tableGrid,
            'aria-rowcount': body.length + 1,
            'aria-colcount': cols,
            'aria-multiselectable': true,
            'aria-readonly': !writable || undefined,
            'aria-activedescendant': editor ? undefined : cellId(active.r, active.c),
            onKeyDown: onGridKeyDown,
          } as React.HTMLAttributes<HTMLTableElement>,
          cell: (r, c) => ({
            id: cellId(r, c),
            role: 'gridcell',
            'aria-colindex': c + 1,
            'aria-selected': inRange(r, c),
            'data-active': r === active.r && c === active.c ? true : undefined,
            'data-selected': inRange(r, c) && (range.r1 !== range.r2 || range.c1 !== range.c2) ? true : undefined,
            onPointerDown: onCellPointerDown(r, c),
            onPointerEnter: (e) => {
              if (dragging.current && e.buttons === 1) setActive({ r, c });
            },
            onDoubleClick: () => {
              if (!writable) return;
              setActive({ r, c });
              setAnchor({ r, c });
              setEditor({ r, c, mode: 'edit', value: value(r, c) });
            },
          }),
          content: (r, c) =>
            editor && editor.r === r && editor.c === c ? (
              <textarea
                ref={textareaRef}
                className="dp-cell-editor"
                aria-label={m.cellEditor(address(r, c))}
                value={editor.value}
                autoFocus // NOSONAR: the user opened this editor (typing, F2, Enter), so focus moves into it
                rows={Math.max(1, editor.value.split('\n').length)}
                onChange={(e) => setEditor({ ...editor, value: e.target.value })}
                onKeyDown={onEditorKeyDown}
                onBlur={() => commit()}
                onFocus={(e) => {
                  // "Edit" mode puts the caret at the end; "Enter" mode keeps the typed character's caret.
                  const end = e.currentTarget.value.length;
                  e.currentTarget.setSelectionRange(end, end);
                }}
              />
            ) : undefined,
        }}
      />
    </>
  );
}
