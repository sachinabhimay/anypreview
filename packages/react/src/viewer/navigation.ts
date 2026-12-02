/** Pages: which one is in view, jumping to one or to an outline entry, and announcing jumps. */
import { useCallback, useRef, useState, type RefObject } from 'react';
import type { Messages, PageKind } from '../messages';
import type { NavigationHandle, OutlineItem, RendererInfo } from '../types';

export interface NavigationState {
  navRef: RefObject<NavigationHandle | null>;
  registerNavigation: (handle: NavigationHandle | null) => void;
  page?: number;
  pageCount: number;
  pageKind: PageKind;
  goTo: (page: number) => void;
  goToOutline: (item: OutlineItem) => void;
  /** Text for the screen-reader live region. */
  announcement: string;
  announce: (text: string) => void;
}

export function useNavigation(info: RendererInfo, m: Messages, bodyRef: RefObject<HTMLDivElement | null>): NavigationState {
  const navRef = useRef<NavigationHandle | null>(null);
  const registerNavigation = useCallback((h: NavigationHandle | null) => {
    navRef.current = h;
  }, []);

  const pageCount = info.pageCount ?? 0;
  const page = info.currentPage ?? (pageCount ? 1 : undefined);
  const pageKind = info.pageLabel ?? 'page';
  // Explicit jumps (keys, buttons, page box) are announced to screen readers; scrolling is not.
  const [announcement, announce] = useState('');
  const goTo = useCallback(
    (n: number) => {
      if (!pageCount) return;
      const to = Math.min(Math.max(1, Math.round(n)), pageCount);
      navRef.current?.goTo(to);
      announce(m.pageAnnouncement(pageKind, to, pageCount));
    },
    [pageCount, pageKind, m],
  );

  const goToOutline = useCallback(
    (item: OutlineItem) => {
      const dest = item.dest;
      if (typeof dest === 'string') {
        const el = bodyRef.current?.querySelector<HTMLElement>(dest);
        if (el) {
          el.scrollIntoView({ block: 'start' });
          return;
        }
      } else if (dest !== undefined && navRef.current?.goToDestination) {
        navRef.current.goToDestination(dest);
        return;
      }
      if (item.page !== undefined) goTo(item.page);
    },
    [goTo, bodyRef],
  );

  return { navRef, registerNavigation, page, pageCount, pageKind, goTo, goToOutline, announcement, announce };
}
