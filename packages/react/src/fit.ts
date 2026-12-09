import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { NavigationHandle, RendererInfo, Zoom } from './types';

/** Turn a zoom request into a scale, given the content's natural size and the space available. */
export function resolveScale(zoom: Zoom, natural: { w: number; h: number }, available: { w: number; h: number }, auto: 'width' | 'page' = 'width'): number {
  if (typeof zoom === 'number') return zoom;
  const fitW = available.w / Math.max(1, natural.w);
  const fitH = available.h / Math.max(1, natural.h);
  switch (zoom) {
    case 'fit-width':
      return fitW;
    case 'fit-page':
      return Math.min(fitW, fitH);
    case 'actual':
      return 1;
    default:
      // Automatic: shrink to fit (width for paged documents, whole page for images), never enlarge.
      return Math.min(1, auto === 'page' ? Math.min(fitW, fitH) : fitW);
  }
}

/** Size of an element's scroll container (the viewer body), kept up to date. */
const DEFAULT_PADDING = { x: 32, y: 40 };

function useScrollerSize(ref: RefObject<HTMLElement | null>, padding = DEFAULT_PADDING): { w: number; h: number } {
  const [size, setSize] = useState({ w: 800, h: 600 });
  useLayoutEffect(() => {
    const scroller = ref.current?.closest('.dp-body') ?? ref.current?.parentElement;
    if (!scroller) return;
    const update = () => setSize({ w: Math.max(50, scroller.clientWidth - padding.x), h: Math.max(50, scroller.clientHeight - padding.y) });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [ref, padding.x, padding.y]);
  return size;
}

/**
 * Resolve the zoom against a natural content size and report the effective scale to the shell.
 * Returns the scale to apply.
 */
export function useFitScale(
  ref: RefObject<HTMLElement | null>,
  zoom: Zoom,
  natural: { w: number; h: number } | undefined,
  onInfo: ((i: RendererInfo) => void) | undefined,
  padding?: { x: number; y: number },
  auto: 'width' | 'page' = 'width',
): number {
  const available = useScrollerSize(ref, padding);
  const scale = natural ? resolveScale(zoom, natural, available, auto) : 1;
  // Report when the scale changes, not when the caller passes a new but equal size object: onInfo
  // updates the shell's state, which renders the caller again, so an identity dependency loops.
  const known = !!natural;
  useEffect(() => {
    if (known) onInfo?.({ scale });
  }, [scale, known, onInfo]);
  return scale;
}

/**
 * Track which page is in view (the last one whose top has passed the upper third of the view),
 * report it, and register `goTo` with the shell.
 */
export function usePageTracking(
  rootRef: RefObject<HTMLElement | null>,
  selector: string,
  pageCount: number,
  onInfo: ((i: RendererInfo) => void) | undefined,
  registerNavigation: ((h: NavigationHandle | null) => void) | undefined,
  label: RendererInfo['pageLabel'] = 'page',
) {
  const current = useRef(0);
  useEffect(() => {
    const root = rootRef.current;
    const scroller = root?.closest<HTMLElement>('.dp-body') ?? root?.parentElement;
    if (!root || !scroller || !pageCount) return;
    onInfo?.({ pageCount, pageLabel: label });
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = scroller.getBoundingClientRect().top + scroller.clientHeight / 3;
      let n = 1;
      const pages = root.querySelectorAll<HTMLElement>(selector);
      for (let i = 0; i < pages.length; i++) {
        if (pages[i]!.getBoundingClientRect().top <= line) n = i + 1;
        else break;
      }
      // At the very bottom, the last page is current even if it never reaches the line.
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) n = pages.length;
      if (n !== current.current) {
        current.current = n;
        onInfo?.({ currentPage: n });
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(root);
    registerNavigation?.({
      goTo: (page, offset = 0) => {
        const pages = root.querySelectorAll<HTMLElement>(selector);
        const el = pages[Math.min(Math.max(page, 1), pages.length) - 1];
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const into = offset > 0 ? offset * rect.height : -8;
        scroller.scrollTop += rect.top - scroller.getBoundingClientRect().top + into;
      },
      getPosition: () => {
        const pages = root.querySelectorAll<HTMLElement>(selector);
        const top = scroller.getBoundingClientRect().top;
        // The page under the top edge of the view, and how far down it that edge is.
        for (let i = 0; i < pages.length; i++) {
          const r = pages[i]!.getBoundingClientRect();
          const next = pages[i + 1]?.getBoundingClientRect().top ?? Infinity;
          if (next > top) return { page: i + 1, offset: r.height ? Math.min(1, Math.max(0, (top - r.top) / r.height)) : 0 };
        }
        return undefined;
      },
    });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      ro.disconnect();
      cancelAnimationFrame(frame);
      registerNavigation?.(null);
    };
  }, [rootRef, selector, pageCount, onInfo, registerNavigation, label]);
}
