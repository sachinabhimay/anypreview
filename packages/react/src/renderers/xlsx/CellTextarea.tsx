import { useLayoutEffect, useRef } from 'react';
import type { GridEdit } from './grid-types';

/** The editor inside a cell (Excel's keys: Enter / Tab commit and move, Alt+Enter a line break, Escape cancels, F2 switches how arrows behave). */
export function CellTextarea({ edit, label }: { edit: GridEdit; label: string }) {
  const editor = edit.editor!;
  const ref = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (caret.current === undefined) return;
    ref.current?.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
  }, [editor.value]);
  return (
    <textarea
      ref={ref}
      className="dp-cell-editor"
      aria-label={label}
      value={editor.value}
      autoFocus // NOSONAR: the user opened this editor (typing, F2, Enter), so focus moves into it
      rows={Math.max(1, editor.value.split('\n').length)}
      onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
      onChange={(e) => edit.change(e.target.value)}
      onBlur={() => edit.commit()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        const mod = e.ctrlKey || e.metaKey;
        const t = e.currentTarget;
        switch (e.key) {
          case 'Enter':
            e.preventDefault();
            if (e.altKey) {
              caret.current = t.selectionStart + 1;
              edit.change(`${t.value.slice(0, t.selectionStart)}\n${t.value.slice(t.selectionEnd)}`);
              return;
            }
            edit.commit(mod ? undefined : [e.shiftKey ? -1 : 1, 0]);
            return;
          case 'Tab':
            e.preventDefault();
            edit.commit([0, e.shiftKey ? -1 : 1]);
            return;
          case 'Escape':
            e.preventDefault();
            edit.cancel();
            return;
          case 'F2':
            e.preventDefault();
            edit.toggleMode();
            return;
          case 'ArrowUp':
          case 'ArrowDown':
          case 'ArrowLeft':
          case 'ArrowRight':
            if (editor.mode !== 'enter') return;
            e.preventDefault();
            edit.commit([e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0, e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0]);
            return;
        }
        // Saving while typing keeps what was typed: commit first, the viewer's save runs next.
        if (mod && e.key.toLowerCase() === 's') edit.commit();
      }}
    />
  );
}
