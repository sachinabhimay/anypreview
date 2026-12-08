/**
 * Building blocks for custom viewer UIs, all driven by a `useDocViewer` controller: the document
 * surface, the stock toolbar / search bar / side panel, thumbnails, and small hooks.
 */
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { rootProps, ViewerBody, type BodySlots, type DocViewerController } from './controller';
import { I18nContext } from './messages';
import { SearchBar } from './SearchBar';
import { Sidebar } from './Sidebar';
import { Toolbar, type ToolbarEditing, type ToolbarLayout } from './Toolbar';
import { shortcutLabel, type CommandId } from './viewer/commands';
import type { SearchOptions } from './search';
import type { OutlineItem, ThumbnailProvider } from './types';

/**
 * Just the document, for apps that bring their own controls. Keyboard shortcuts (page keys,
 * Ctrl+F, Ctrl+P, zoom keys), theme and language work inside it.
 */
export function DocumentSurface({ viewer, className, style, children, slots }: { viewer: DocViewerController; className?: string; style?: CSSProperties; children?: ReactNode; slots?: BodySlots }) {
  return (
    <I18nContext.Provider value={viewer.i18n}>
      <div {...rootProps(viewer, ['dp-surface', className].filter(Boolean).join(' '))} style={style}>
        {children}
        <div className="dp-main">
          <ViewerBody viewer={viewer} slots={slots} />
        </div>
      </div>
    </I18nContext.Provider>
  );
}

/** The stock toolbar for a controller. */
export function DocViewerToolbar({ viewer, layout }: { viewer: DocViewerController; layout?: ToolbarLayout }) {
  const v = viewer;
  return (
    <I18nContext.Provider value={v.i18n}>
      <Toolbar
        layout={layout}
        fileName={v.fileName}
        detection={v.detection}
        page={v.page}
        pageCount={v.pageCount || undefined}
        pageLabel={v.pageKind}
        onGoTo={v.goTo}
        zoom={v.zoom}
        scale={v.scale}
        canZoom={v.can.zoom}
        canFit={v.can.fit}
        canRotate={v.can.rotate}
        canSearch={v.can.search}
        searchOpen={v.search.open}
        canSidebar={v.can.sidebar}
        sidebarOpen={v.sidebar.open}
        onToggleSidebar={() => v.toggleSidebar()}
        onToggleSearch={() => v.setSearchOpen(!v.search.open)}
        onZoomIn={v.zoomIn}
        onZoomOut={v.zoomOut}
        onZoom={v.setZoom}
        onRotate={v.rotate}
        onDownload={v.can.download ? v.download : undefined}
        onPrint={v.can.print ? () => void v.print() : undefined}
        printing={v.printing}
        onFullscreen={v.toggleFullscreen}
        editing={toolbarEditing(v)}
      />
    </I18nContext.Provider>
  );
}

function toolbarEditing(v: DocViewerController): ToolbarEditing | undefined {
  const e = v.editing;
  if (!e) return undefined;
  const { m } = v.i18n;
  const title = (label: string, id: CommandId) => {
    const keys = v.commands[id].shortcuts;
    return keys.length ? `${label} (${shortcutLabel(keys[0]!)})` : label;
  };
  return {
    mode: e.mode,
    modes: e.modes,
    onMode: e.setMode,
    canUndo: e.canUndo,
    canRedo: e.canRedo,
    onUndo: e.undo,
    onRedo: e.redo,
    dirty: e.dirty,
    status: e.saveStatus,
    onSave: () => void e.save().catch(() => undefined),
    titles: { undo: title(m.undo, 'undo'), redo: title(m.redo, 'redo'), save: title(m.save, 'save') },
    tools: e.tools,
    tool: e.tool,
    onTool: e.setTool,
  };
}

/**
 * Shown under the toolbar when saving failed: the reason, Retry and Dismiss. It stays until the
 * reader acts or a save succeeds (never a toast that disappears by itself).
 */
export function DocViewerEditBanner({ viewer }: { viewer: DocViewerController }) {
  const e = viewer.editing;
  const error = e?.saveStatus === 'error' ? e.saveError : undefined;
  const [dismissed, setDismissed] = useState<Error>();
  if (!e || !error || dismissed === error) return null;
  const { m } = viewer.i18n;
  return (
    <div className="dp-banner" role="alert">
      <span className="dp-banner__text">
        {m.saveFailed} {error.message}
      </span>
      <button type="button" className="dp-btn" onClick={() => void e.save().catch(() => undefined)}>
        {m.retry}
      </button>
      <button type="button" className="dp-btn" onClick={() => setDismissed(error)}>
        {m.dismiss}
      </button>
    </div>
  );
}

/**
 * Shown under the toolbar when a draft from earlier was found for this file: restore it or discard
 * it. Never applied without asking.
 */
export function DocViewerDraftBar({ viewer }: { viewer: DocViewerController }) {
  const offer = viewer.editing?.draft;
  if (!offer) return null;
  const { m, locale } = viewer.i18n;
  const when = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(offer.savedAt);
  return (
    <div className="dp-banner dp-banner--info" role="status">
      <span className="dp-banner__text">{m.draftFound(when)}</span>
      <button type="button" className="dp-btn dp-btn--primary" onClick={offer.restore}>
        {m.draftRestore}
      </button>
      <button type="button" className="dp-btn" onClick={offer.discard}>
        {m.draftDiscard}
      </button>
    </div>
  );
}

/** The stock search bar; shows while the controller's search is open. */
export function DocViewerSearchBar({ viewer }: { viewer: DocViewerController }) {
  if (!viewer.search.open) return null;
  const api = viewer.internal.searchApi;
  return (
    <I18nContext.Provider value={viewer.i18n}>
      <SearchBar state={api.state} onSearch={(q, o) => api.search(q, o)} onNext={api.next} onPrev={api.prev} onClose={viewer.clearSearch} />
    </I18nContext.Provider>
  );
}

// The Citations panel is its own chunk: viewers without `showCitations` never load it.
const LazyCitationsPanel = lazy(() => import('./citations/CitationsPanel'));

/**
 * The citations list on its own, for custom layouts: each citation's label, text and status, with
 * next and previous. Clicking an entry goes to it. Loads on demand. Build your own with `useCitations`.
 */
export function DocViewerCitations({ viewer, onJump }: { viewer: DocViewerController; onJump?: () => void }) {
  return (
    <I18nContext.Provider value={viewer.i18n}>
      <Suspense fallback={null}>
        <LazyCitationsPanel viewer={viewer} onJump={onJump} />
      </Suspense>
    </I18nContext.Provider>
  );
}

/** The stock side panel (thumbnails, outline, citations); shows while open and the document has any. */
export function DocViewerSidebar({ viewer }: { viewer: DocViewerController }) {
  const v = viewer;
  if (!v.sidebar.open || !v.can.sidebar) return null;
  // On narrow viewers the panel floats over the document (see styles.css): close it after a jump.
  const closeIfFloating = () => {
    if ((v.internal.rootRef.current?.offsetWidth ?? Infinity) <= 560) v.toggleSidebar(false);
  };
  return (
    <I18nContext.Provider value={v.i18n}>
      <Sidebar
        tab={v.sidebar.tab}
        onTab={v.setSidebarTab}
        thumbnails={v.thumbnails}
        outline={v.outline}
        currentPage={v.page}
        pageLabel={v.pageKind}
        onGoTo={(n) => {
          v.goTo(n);
          closeIfFloating();
        }}
        onOutline={(item) => {
          v.goToOutline(item);
          closeIfFloating();
        }}
        citations={v.internal.citationsPanel ? <DocViewerCitations viewer={v} onJump={closeIfFloating} /> : undefined}
      />
    </I18nContext.Provider>
  );
}

/** The document's outline (bookmarks, headings, slide titles); empty if it has none. */
export function useOutline(viewer: DocViewerController): OutlineItem[] {
  return viewer.outline;
}

/** Page previews for a custom thumbnail strip: draw them with `<Thumbnail>`. */
export function useThumbnails(viewer: DocViewerController): ThumbnailProvider | undefined {
  return viewer.thumbnails;
}

/** One page preview, drawn when it scrolls into view (`index` is 0-based). */
export function Thumbnail({ viewer, index, width = 120, className, style }: { viewer: DocViewerController; index: number; width?: number; className?: string; style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const provider = viewer.thumbnails;
  useEffect(() => {
    const el = ref.current;
    if (!el || !provider) return;
    let cleanup: void | (() => void);
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting) || cleanup !== undefined) return;
        cleanup = provider.render(index, el, width) ?? (() => {});
        io.disconnect();
      },
      { rootMargin: '200px' },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      if (typeof cleanup === 'function') cleanup();
    };
  }, [provider, index, width]);
  if (!provider) return null;
  return <div ref={ref} className={className} style={{ width, height: Math.round(width * provider.aspect(index)), overflow: 'hidden', ...style }} aria-hidden />;
}

/**
 * Search driven by your own input: runs whenever `query` or the options change and returns the
 * results with next / previous.
 */
export function useDocumentSearch(viewer: DocViewerController, query: string, options: SearchOptions = {}) {
  const { find, clearSearch } = viewer;
  const findRef = useRef(find);
  findRef.current = find;
  useEffect(() => {
    if (query) findRef.current(query, options);
    else viewer.internal.searchApi.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, options.matchCase, options.wholeWord, viewer.status]);
  return {
    count: viewer.search.count,
    /** 0-based index of the current match, or -1. */
    current: viewer.search.current,
    next: viewer.findNext,
    prev: viewer.findPrev,
    clear: clearSearch,
  };
}
