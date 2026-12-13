import { useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { useLatest } from '../../useLatest';

interface Options {
  /** Where the menu goes (viewport px), given its size; it is then kept inside the window. */
  place: (size: { width: number; height: number }) => { left: number; top: number };
  /** The menu's items. */
  items: string;
  /** The button that opens and closes the menu: pressing it is left to the button. */
  opener?: string;
  /** Closes the menu; `refocus` when it closes from the keyboard. */
  onClose: (refocus: boolean) => void;
}

/**
 * A WAI-ARIA menu opened at a point: its first item is focused, arrows, Home and End move, and
 * Escape, Tab or a press outside close it.
 */
export function usePopupMenu(x: number, y: number, options: Options): { ref: RefObject<HTMLDivElement | null>; onKeyDown: (e: ReactKeyboardEvent) => void } {
  const ref = useRef<HTMLDivElement>(null);
  const now = useLatest(options);
  const itemsOf = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>(now.current.items) ?? [])];
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const size = el.getBoundingClientRect();
    const { left, top } = now.current.place(size);
    el.style.left = `${Math.max(4, Math.min(left, window.innerWidth - size.width - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(top, window.innerHeight - size.height - 4))}px`;
    el.querySelector<HTMLButtonElement>(now.current.items)?.focus();
  }, [x, y, now]);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      const target = e.target as Element;
      const { opener, onClose } = now.current;
      if (!ref.current?.contains(target) && !(opener && target.closest?.(opener))) onClose(false);
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [now]);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const list = itemsOf();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : undefined;
    e.stopPropagation();
    if (to !== undefined) {
      e.preventDefault();
      list[(to + list.length) % list.length]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      now.current.onClose(true);
    }
  };
  return { ref, onKeyDown };
}
