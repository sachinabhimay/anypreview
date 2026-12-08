/**
 * The row and column header menu in editing mode (XE1): insert, delete, hide and unhide, as Excel's
 * header context menu offers them. A WAI-ARIA menu: arrows move, Enter runs, Escape closes.
 */
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useI18n } from '../../messages';

export type StructureAction = 'insertBefore' | 'insertAfter' | 'delete' | 'hide' | 'unhide';

export interface HeaderMenuProps {
  axis: 'row' | 'col';
  /** Where it opens (viewport px). */
  x: number;
  y: number;
  /** Rows or columns selected. */
  count: number;
  /** Some of the selected rows or columns are hidden. */
  canUnhide: boolean;
  onAction: (action: StructureAction) => void;
  /** Closes the menu; `refocus` when it closes from the keyboard. */
  onClose: (refocus: boolean) => void;
}

export function HeaderMenu({ axis, x, y, count, canUnhide, onAction, onClose }: HeaderMenuProps) {
  const { m } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const items = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [])];
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Kept inside the window.
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(y, window.innerHeight - r.height - 4))}px`;
    items()[0]?.focus();
  }, [x, y]);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose(false);
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [onClose]);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : undefined;
    e.stopPropagation();
    if (to !== undefined) {
      e.preventDefault();
      list[(to + list.length) % list.length]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      onClose(true);
    }
  };
  const rows = axis === 'row';
  const entries: Array<{ action: StructureAction; label: string; disabled?: boolean }> = [
    { action: 'insertBefore', label: rows ? m.insertRowsAbove(count) : m.insertColumnsLeft(count) },
    { action: 'insertAfter', label: rows ? m.insertRowsBelow(count) : m.insertColumnsRight(count) },
    { action: 'delete', label: rows ? m.deleteRowsCount(count) : m.deleteColumnsCount(count) },
    { action: 'hide', label: rows ? m.hideRows(count) : m.hideColumns(count) },
    { action: 'unhide', label: rows ? m.unhideRows : m.unhideColumns, disabled: !canUnhide },
  ];
  const label = rows ? m.rowActions : m.columnActions;
  return (
    <div ref={ref} className="dp-more__menu dp-xl__menu" role="menu" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown} style={{ left: x, top: y }}>
      {entries.map((entry) => [
        entry.action === 'hide' && <div key="sep" className="dp-more__sep" role="separator" />,
        <button
          key={entry.action}
          type="button"
          className="dp-more__item"
          role="menuitem"
          tabIndex={-1}
          disabled={entry.disabled}
          onClick={() => {
            onClose(true);
            onAction(entry.action);
          }}
        >
          {entry.label}
        </button>,
      ])}
    </div>
  );
}
