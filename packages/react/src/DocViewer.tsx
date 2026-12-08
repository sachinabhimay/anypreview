import { forwardRef, useImperativeHandle, type CSSProperties, type ReactNode } from 'react';
import { rootProps, useDocViewer, ViewerBody, type CitationsState, type DocViewerController, type DocViewerOptions } from './controller';
import type { CitationResult } from './citations/types';
import { I18nContext } from './messages';
import { DocViewerDraftBar, DocViewerEditBanner, DocViewerSearchBar, DocViewerSidebar, DocViewerToolbar } from './parts';
import type { SidebarTab } from './Sidebar';
import type { SearchOptions } from './search';
import type { OutlineItem, Zoom } from './types';
import type { ToolbarLayout } from './Toolbar';

export { ZOOM_STEPS } from './controller';

/** Replace parts of the stock UI; each gets the viewer's controller. Return `null` to drop a part. */
export interface DocViewerSlots {
  toolbar?: (viewer: DocViewerController) => ReactNode;
  searchBar?: (viewer: DocViewerController) => ReactNode;
  sidebar?: (viewer: DocViewerController) => ReactNode;
  loading?: (viewer: DocViewerController) => ReactNode;
  error?: (viewer: DocViewerController) => ReactNode;
}

export interface DocViewerProps extends DocViewerOptions {
  /**
   * Show the toolbar (default true), or choose and order its items: built-ins by id, separators and
   * your own `{ id, render }` items, in `start`, `center` and `end` regions. See `DEFAULT_TOOLBAR`.
   */
  toolbar?: boolean | ToolbarLayout;
  className?: string;
  style?: CSSProperties;
  slots?: DocViewerSlots;
}

/** Imperative controls, for apps that drive the stock viewer from outside. */
export interface DocViewerHandle {
  goTo: (page: number) => void;
  next: () => void;
  prev: () => void;
  setZoom: (zoom: Zoom) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  rotate: () => void;
  download: () => void;
  /** Print the document (opens the browser's print dialog). */
  print: () => Promise<void>;
  /** Find text; returns the number of matches and highlights them. */
  search: (query: string, options?: SearchOptions) => number;
  findNext: () => void;
  findPrev: () => void;
  clearSearch: () => void;
  /** Open or close the side panel (thumbnails / outline); toggles without an argument. */
  toggleSidebar: (open?: boolean, tab?: SidebarTab) => void;
  /** Go to an outline entry from `getState().outline`. */
  goToOutline: (item: OutlineItem) => void;
  /** Citations: show a list, go to one, step through them in document order. */
  citations: Pick<CitationsState, 'set' | 'goTo' | 'next' | 'prev'>;
  getState: () => {
    page?: number;
    pageCount?: number;
    zoom: Zoom;
    scale?: number;
    rotation: number;
    search: { query: string; count: number; current: number };
    sidebar: { open: boolean; tab: SidebarTab };
    outline: OutlineItem[];
    citations: { results: CitationResult[]; active?: string };
  };
}

/** The complete viewer: toolbar, search bar, side panel and document, built on `useDocViewer`. */
export const DocViewer = forwardRef<DocViewerHandle, DocViewerProps>(function DocViewer({ toolbar = true, className, style, slots, ...options }, ref) {
  const viewer = useDocViewer(options);
  const v = viewer;

  useImperativeHandle(
    ref,
    () => ({
      goTo: v.goTo,
      next: v.next,
      prev: v.prev,
      setZoom: v.setZoom,
      zoomIn: v.zoomIn,
      zoomOut: v.zoomOut,
      rotate: v.rotate,
      download: v.download,
      print: v.print,
      search: (query, opts) => {
        if (!v.can.search) return 0;
        v.setSearchOpen(!!query);
        return v.find(query, opts);
      },
      findNext: v.findNext,
      findPrev: v.findPrev,
      clearSearch: v.clearSearch,
      toggleSidebar: v.toggleSidebar,
      goToOutline: v.goToOutline,
      citations: { set: v.citations.set, goTo: v.citations.goTo, next: v.citations.next, prev: v.citations.prev },
      getState: () => ({
        page: v.page,
        pageCount: v.pageCount || undefined,
        zoom: v.zoom,
        scale: v.scale,
        rotation: v.rotation,
        search: { query: v.search.query, count: v.search.count, current: v.search.current },
        sidebar: v.sidebar,
        outline: v.outline,
        citations: { results: v.citations.results, active: v.citations.active },
      }),
    }),
    [v],
  );

  const part = (name: 'toolbar' | 'searchBar' | 'sidebar', stock: ReactNode) => (slots?.[name] ? slots[name]!(viewer) : stock);
  return (
    <I18nContext.Provider value={viewer.i18n}>
      <div {...rootProps(viewer, className)} style={style}>
        {toolbar !== false && part('toolbar', <DocViewerToolbar viewer={viewer} layout={toolbar === true ? undefined : toolbar} />)}
        <DocViewerEditBanner viewer={viewer} />
        <DocViewerDraftBar viewer={viewer} />
        {part('searchBar', <DocViewerSearchBar viewer={viewer} />)}
        <div className="dp-main">
          {part('sidebar', <DocViewerSidebar viewer={viewer} />)}
          <ViewerBody viewer={viewer} slots={slots} />
        </div>
      </div>
    </I18nContext.Provider>
  );
});
