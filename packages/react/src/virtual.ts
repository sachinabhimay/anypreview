/**
 * Windowing for long content split into blocks (runs of lines, groups of table rows): only blocks
 * near the view are mounted, the rest are placeholders of the right height. Heights are remembered
 * once a block has been seen, so the scroll bar stays honest.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Which blocks (elements with `data-block="i"` under `containerRef`) are within `margin` of the
 * viewer's scroll area. Starts with the first `initial` blocks.
 */
export function useNearBlocks(containerRef: RefObject<HTMLElement | null>, count: number, margin = '100%', initial = 2): Set<number> {
  return useNearBlockState(containerRef, count, margin, initial)[0];
}

/**
 * `useNearBlocks`, with its setter for a caller that has just scrolled far (a Go To): it mounts what
 * the new position shows in the same update as the scroll, instead of a render later when the
 * observer reports. The observer still corrects the set as blocks are laid out.
 */
export function useNearBlockState(
  containerRef: RefObject<HTMLElement | null>,
  count: number,
  margin = '100%',
  initial = 2,
): [Set<number>, (near: Set<number>) => void] {
  const [near, setNear] = useState<Set<number>>(() => new Set(Array.from({ length: Math.min(initial, count) }, (_, i) => i)));
  useEffect(() => {
    const root = containerRef.current;
    if (!root || !count) return;
    const scroller = scrollParent(root);
    const io = new IntersectionObserver(
      (entries) =>
        setNear((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const e of entries) {
            const i = Number((e.target as HTMLElement).dataset.block);
            if (e.isIntersecting && !next.has(i)) {
              next.add(i);
              changed = true;
            } else if (!e.isIntersecting && next.has(i)) {
              next.delete(i);
              changed = true;
            }
          }
          return changed ? next : prev;
        }),
      { root: scroller, rootMargin: `${margin} 0px` },
    );
    // Blocks are re-rendered as they mount and unmount; observe whatever is there now and later.
    const observeAll = () => root.querySelectorAll('[data-block]').forEach((el) => io.observe(el));
    observeAll();
    const mo = new MutationObserver(observeAll);
    mo.observe(root, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, [containerRef, count, margin]);
  return [near, setNear];
}

/**
 * The nearest ancestor that actually scrolls vertically (where "near the view" is measured): an
 * overflow box that is shorter than its content. Falls back to the viewer body.
 */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
    if (p.classList.contains('dp-body')) return p;
  }
  return null;
}

/** Remembered heights of blocks that have been mounted (for their placeholders later). */
export function useBlockHeights(estimate: (i: number) => number) {
  const heights = useRef(new Map<number, number>());
  const [, bump] = useState(0);
  const height = useCallback((i: number) => heights.current.get(i) ?? estimate(i), [estimate]);
  /** Ref callback for a mounted block: records its height. */
  const measure = useCallback((i: number) => (el: HTMLElement | null) => {
    if (!el) return;
    const h = el.offsetHeight;
    if (h && Math.abs((heights.current.get(i) ?? -1) - h) > 0.5) {
      heights.current.set(i, h);
      bump((n) => n + 1);
    }
  }, []);
  const reset = useCallback(() => heights.current.clear(), []);
  return { height, measure, reset };
}
