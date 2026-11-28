/**
 * The headless viewer: `useDocViewer` holds everything a document viewer knows and can do (loading,
 * page, zoom, rotation, search, side panel, outline, thumbnails, printing, remembered position) and
 * `ViewerBody` draws the document for it. `<DocViewer>` and `<DocumentSurface>` are built on these.
 */
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type LazyExoticComponent,
  type ReactNode,
  type RefObject,
} from 'react';
import { decryptOffice, detect, fingerprint, isEncryptedOffice, loadSource, WrongPasswordError, type DetectionResult, type DocKind, type DocSource, type RangeOptions } from '@anypreview/core';
import { PasswordForm } from './PasswordForm';
import { defaultRenderers, pickRenderer } from './registry';
import { useSearch, type SearchState } from './SearchBar';
import type { SidebarTab } from './Sidebar';
import type { SearchOptions } from './search';
import { useResolvedTheme } from './useResolvedTheme';
import { loadPosition, usePositionMemory, type RememberPositionOptions } from './position';
import { createI18n, I18nContext, useI18n, type I18n, type Messages, type PageKind } from './messages';
import { cloneForPrint, printJob, type PrintJob } from './print';
import { useDocument, type DocumentState } from './useDocument';
import type { NavigationHandle, OutlineItem, RendererDefinition, RendererInfo, RendererProps, ResolvedTheme, ThemeMode, ThumbnailProvider, ViewerOptions, Zoom } from './types';

/** Everything that configures a viewer (all `<DocViewer>` props except its layout and look). */
export interface DocViewerOptions extends ViewerOptions {
  /** URL, `{ url, headers }`, File, Blob, ArrayBuffer or Uint8Array. Keep it stable between renders. */
  source: DocSource;
  /** Helps detection when the source has no name (Blob, ArrayBuffer). */
  fileName?: string;
  mimeType?: string;
  /** Skip detection and force a document kind. */
  type?: DocKind;
  theme?: ThemeMode;
  /** Replace or extend the built-in renderers. */
  renderers?: RendererDefinition[];
  /** Refuse files bigger than this (bytes). */
  maxBytes?: number;
  /**
   * Password for protected PDFs and Word / Excel / PowerPoint files. Tried first; if it is missing
   * or wrong, the viewer asks. Decryption happens in the browser.
   */
  password?: string;
  /** Initial zoom: a fit mode or an exact scale (1 = 100%). Defaults to `auto`. */
  defaultZoom?: Zoom;
  /**
   * Open the side panel with page thumbnails / the outline when a document loads: `true` picks
   * thumbnails, or name the tab. Closed by default.
   */
  defaultSidebar?: boolean | SidebarTab;
  /**
   * Reopen documents where the reader left off: page, position on the page, zoom and rotation.
   * Kept in `localStorage` by default, keyed by a fingerprint of the file's bytes. Off by default.
   */
  rememberPosition?: boolean | RememberPositionOptions;
  /** Replace any of the viewer's own text; anything left out stays English. See `Messages`. */
  messages?: Partial<Messages>;
  /** BCP 47 locale for numbers and sizes in the viewer's UI, e.g. `"de"` or `"ar-EG"`. */
  locale?: string;
  /** Direction of the viewer's UI. Defaults to the locale's. Documents keep their own direction. */
  dir?: 'ltr' | 'rtl';
  onLoad?: (info: { detection: DetectionResult; byteLength: number; fileName?: string }) => void;
  onError?: (error: Error) => void;
  /** The page, slide or sheet in view changed (1-based). */
  onPageChange?: (page: number, pageCount: number) => void;
  /** The zoom request or the resulting scale changed. */
  onZoomChange?: (zoom: Zoom, scale: number) => void;
  /** A search finished: how many matches, and which one is current (0-based, -1 for none). */
  onSearchResults?: (count: number, current: number, query: string) => void;
  /**
   * A link in the document to somewhere outside it was clicked (web, mail, file links). Call
   * `event.preventDefault()` to handle it yourself, e.g. to route in-app or confirm first. Links
   * inside sandboxed HTML pages and email bodies are not reported.
   */
  onLinkClick?: (href: string, event: MouseEvent) => void;
}

/** What a viewer knows and can do. Re-created on every change; read it during render. */
export interface DocViewerController {
  // ---- the document ----
  status: 'loading' | 'locked' | 'ready' | 'error';
  /** Bytes received so far while loading, and the total when known. */
  progress: { loaded: number; total?: number };
  error?: Error;
  detection?: DetectionResult;
  fileName?: string;
  /** The renderer chosen for the document. */
  renderer?: RendererDefinition;

  // ---- position and view ----
  /** 1-based page, slide or sheet in view. */
  page?: number;
  pageCount: number;
  pageKind: PageKind;
  zoom: Zoom;
  /** The scale actually shown (1 = 100%), after fit modes. */
  scale: number;
  rotation: number;
  can: { zoom: boolean; fit: boolean; rotate: boolean; search: boolean; print: boolean; download: boolean; sidebar: boolean };

  // ---- navigation aids ----
  outline: OutlineItem[];
  thumbnails?: ThumbnailProvider;
  search: SearchState & { open: boolean };
  sidebar: { open: boolean; tab: SidebarTab };
  printing: boolean;
  theme: ResolvedTheme;
  i18n: I18n;

  // ---- commands ----
  goTo: (page: number) => void;
  next: () => void;
  prev: () => void;
  setZoom: (zoom: Zoom) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  rotate: () => void;
  download: () => void;
  print: () => Promise<void>;
  /** Enter or leave full screen (the viewer's root element, or the document surface). */
  toggleFullscreen: () => void;
  /** Find text: highlights every match and returns how many there are. */
  find: (query: string, options?: SearchOptions) => number;
  findNext: () => void;
  findPrev: () => void;
  /** Show or hide the built-in search bar (closing it clears the highlights). */
  setSearchOpen: (open: boolean) => void;
  clearSearch: () => void;
  /** Open or close the side panel; toggles without an argument. */
  toggleSidebar: (open?: boolean, tab?: SidebarTab) => void;
  setSidebarTab: (tab: SidebarTab) => void;
  goToOutline: (item: OutlineItem) => void;
  /** The viewer's keyboard shortcuts; attach to the element that wraps your UI. */
  onKeyDown: (e: KeyboardEvent) => void;

  /** @internal wiring between the controller and the components that draw it. */
  internal: ViewerInternals;
}

/** @internal */
export interface ViewerInternals {
  rootRef: RefObject<HTMLDivElement | null>;
  bodyRef: RefObject<HTMLDivElement | null>;
  doc: DocumentState;
  locked: boolean;
  Renderer?: LazyExoticComponent<ComponentType<RendererProps>>;
  rendererProps?: RendererProps;
  zoomMode: 'native' | 'css' | 'none';
  sourceKey: unknown;
  password?: string;
  unlock: (plain: Uint8Array) => void;
  announcement: string;
  onError?: (error: Error) => void;
  searchApi: ReturnType<typeof useSearch>;
  onBodyClick: (e: ReactMouseEvent<HTMLDivElement>) => void;
}

export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

/** Layout for printing a copy of the document area: scroll boxes open up, sticky bits stay put. */
const FLOW_PRINT_CSS = `
.dp-print :is(.dp-body, .dp-table-wrap, .dp-table-scroll, .dp-code, .dp-markdown-wrap, .dp-markdown, .dp-json, .dp-nb, .dp-zip, .dp-zip__main, .dp-zip__preview, .dp-email, .dp-media, .dp-html, .dp-message) {
  overflow: visible !important; height: auto !important; max-height: none !important; min-height: 0 !important;
}
.dp-print :is(th, .dp-subbar) { position: static !important; }
.dp-print .dp-table thead { display: table-header-group; }
.dp-print .dp-table tr { break-inside: avoid; }
.dp-print .dp-code pre, .dp-print .dp-code code, .dp-print .dp-markdown-source { white-space: pre-wrap !important; overflow-wrap: anywhere; }
.dp-print :is(pre, figure, img, .dp-nb__cell) { break-inside: avoid; }
.dp-print img { max-width: 100%; }
`;

// One lazy component per renderer definition, so React keeps component identity stable.
const lazyCache = new WeakMap<RendererDefinition, LazyExoticComponent<ComponentType<RendererProps>>>();
function lazyFor(def: RendererDefinition) {
  let c = lazyCache.get(def);
  if (!c) {
    c = lazy(def.load);
    lazyCache.set(def, c);
  }
  return c;
}

/** The headless viewer. Render the document with `<DocumentSurface viewer={…} />`. */
export function useDocViewer(options: DocViewerOptions): DocViewerController {
  const {
    source,
    fileName,
    mimeType,
    type,
    theme = 'auto',
    renderers = defaultRenderers,
    maxBytes,
    onError,
    defaultZoom = 'auto',
    defaultSidebar = false,
    rememberPosition = false,
    messages,
    locale,
    dir,
    pdf,
    html,
    password,
    workers,
    createParseWorker,
    createHighlightWorker,
  } = options;

  // A viewer nested in another (a file in a ZIP, an email attachment) speaks the outer one's language.
  const parent = useContext(I18nContext);
  const i18n = useMemo(
    () => createI18n(messages ?? parent.m, locale ?? parent.locale, dir ?? (locale ? undefined : parent.dir)),
    [messages, locale, dir, parent],
  );
  const { m } = i18n;
  const callbacks = useRef(options);
  callbacks.current = options;

  // Large PDFs from a URL stay on the server and are read in pieces, when the server allows it and
  // the built-in PDF renderer will show them (a custom PDF renderer gets the whole file).
  const rangeMinBytes = pdf?.rangeMinBytes ?? 1024 * 1024;
  const ranges = useMemo<RangeOptions | undefined>(
    () =>
      pdf?.rangeRequests === false
        ? undefined
        : {
            accept: (head, info) => {
              if (info.length < rangeMinBytes) return false;
              const detection = detect({ bytes: head, fileName: fileName ?? info.fileName, mimeType: mimeType ?? info.mimeType, override: type });
              return detection.kind === 'pdf' && pickRenderer(renderers, detection).id === 'pdf';
            },
          },
    [pdf?.rangeRequests, rangeMinBytes, fileName, mimeType, type, renderers],
  );

  const { state: doc, unlock, sourceKey } = useDocument(source, {
    fileName,
    mimeType,
    type,
    maxBytes,
    ranges,
    onLoad: (i) => callbacks.current.onLoad?.(i),
    onError: (e) => callbacks.current.onError?.(e),
  });

  const [zoom, setZoom] = useState<Zoom>(defaultZoom);
  const [rotation, setRotation] = useState(0);
  const [info, setInfo] = useState<RendererInfo>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [searchOpen, setSearchOpenState] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(!!defaultSidebar);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(defaultSidebar === 'outline' ? 'outline' : 'pages');
  const resolvedTheme = useResolvedTheme(theme);
  const navRef = useRef<NavigationHandle | null>(null);

  // A new source starts from the default view.
  useEffect(() => {
    setZoom(defaultZoom);
    setRotation(0);
    setInfo({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey, fileName, mimeType, type, maxBytes]);

  // Renderers report partial updates; merge them.
  const onInfo = useCallback((next: RendererInfo) => setInfo((prev) => ({ ...prev, ...next })), []);
  const registerNavigation = useCallback((h: NavigationHandle | null) => {
    navRef.current = h;
  }, []);

  // A protected Word / Excel / PowerPoint file is unlocked first, then shown like any other.
  const locked = useMemo(
    () => doc.status === 'ready' && !!doc.detection.encrypted && doc.detection.kind !== 'pdf' && !doc.original && isEncryptedOffice(doc.bytes),
    [doc],
  );
  const renderer = doc.status === 'ready' && !locked ? pickRenderer(renderers, doc.detection) : undefined;
  const Renderer = renderer ? lazyFor(renderer) : undefined;
  const zoomMode = renderer?.zoom ?? 'none';
  const viewerOptions = useMemo<ViewerOptions>(
    () => ({ pdf, html, password, workers, createParseWorker, createHighlightWorker }),
    [pdf, html, password, workers, createParseWorker, createHighlightWorker],
  );

  // Remembered position: looked up when a document is ready, restored once it has laid out.
  const memory = typeof rememberPosition === 'object' ? rememberPosition : undefined;
  const docKey = useMemo(
    () => (rememberPosition && doc.status === 'ready' && !locked ? (memory?.key ?? (doc.remote ? `${doc.remote.url}#${doc.remote.length}` : fingerprint(doc.bytes))) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [!!rememberPosition, memory?.key, doc, locked],
  );
  const saved = useMemo(() => (docKey ? loadPosition(docKey, memory?.storage) : undefined), [docKey, memory?.storage]);
  useEffect(() => {
    if (saved?.zoom !== undefined) setZoom(saved.zoom);
    if (saved?.rotation) setRotation(saved.rotation);
  }, [saved]);

  const canSearch = doc.status === 'ready' && !locked && renderer?.search !== false;
  const searchApi = useSearch(bodyRef, canSearch, info.searchIndex);
  const clearSearch = useCallback(() => {
    setSearchOpenState(false);
    searchApi.clear();
    bodyRef.current?.focus();
  }, [searchApi]);
  // A new document starts with search closed.
  useEffect(() => {
    setSearchOpenState(false);
    searchApi.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);
  useEffect(() => {
    if (searchApi.state.query) callbacks.current.onSearchResults?.(searchApi.state.count, searchApi.state.current, searchApi.state.query);
  }, [searchApi.state]);

  // Zoom steps start from the scale actually shown, so "zoom in" from fit-width is smooth.
  const currentScale = info.scale ?? (typeof zoom === 'number' ? zoom : 1);
  const stepZoom = useCallback(
    (d: 1 | -1) => {
      const next = d > 0 ? ZOOM_STEPS.find((s) => s > currentScale + 1e-3) : [...ZOOM_STEPS].reverse().find((s) => s < currentScale - 1e-3);
      if (next !== undefined) setZoom(next);
    },
    [currentScale],
  );

  const pageCount = info.pageCount ?? 0;
  const page = info.currentPage ?? (pageCount ? 1 : undefined);
  // Explicit jumps (keys, buttons, page box) are announced to screen readers; scrolling is not.
  const [announcement, setAnnouncement] = useState('');
  const pageKind = info.pageLabel ?? 'page';
  const goTo = useCallback(
    (n: number) => {
      if (!pageCount) return;
      const to = Math.min(Math.max(1, Math.round(n)), pageCount);
      navRef.current?.goTo(to);
      setAnnouncement(m.pageAnnouncement(pageKind, to, pageCount));
    },
    [pageCount, pageKind, m],
  );

  // Outbound links: the document area's click handler sees every renderer's links.
  const onBodyClick = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    const handler = callbacks.current.onLinkClick;
    const a = (e.target as Element | null)?.closest?.('a[href]');
    if (!handler || !a || !e.currentTarget.contains(a)) return;
    const href = a.getAttribute('href')!;
    if (href.startsWith('#')) return; // inside the document
    handler((a as HTMLAnchorElement).href || href, e.nativeEvent);
  }, []);

  usePositionMemory({ enabled: !!rememberPosition, docKey, saved, bodyRef, navRef, tracked: { zoom, rotation, page }, ready: !!Renderer, options: memory });

  useEffect(() => {
    if (page && pageCount) callbacks.current.onPageChange?.(page, pageCount);
  }, [page, pageCount]);
  useEffect(() => {
    callbacks.current.onZoomChange?.(zoom, currentScale);
  }, [zoom, currentScale]);

  const canSidebar = doc.status === 'ready' && (!!info.thumbnails || !!info.outline?.length);
  const toggleSidebar = useCallback((open?: boolean, tab?: SidebarTab) => {
    setSidebarOpen((o) => open ?? !o);
    if (tab) setSidebarTab(tab);
  }, []);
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
    [goTo],
  );

  // Printing: the renderer says what to print; otherwise a copy of the document area flows onto paper.
  const [printing, setPrinting] = useState(false);
  const print = useCallback(async () => {
    if (doc.status !== 'ready' || locked || printing) return;
    setPrinting(true);
    setAnnouncement(m.preparingPrint);
    try {
      let job: PrintJob;
      if (info.print) job = await info.print();
      else {
        const body = bodyRef.current;
        if (!body) return;
        const flow = cloneForPrint(body);
        flow.querySelectorAll('.dp-toolbar, .dp-search, .dp-sidebar, .dp-zip__tree, [role="status"]').forEach((n) => n.remove());
        job = { flow, css: FLOW_PRINT_CSS };
      }
      await printJob(job, { title: doc.fileName, lang: i18n.locale, dir: i18n.dir });
      setAnnouncement('');
    } catch (err) {
      console.error('[doc-preview] printing failed', err);
      setAnnouncement(m.printFailed);
    } finally {
      setPrinting(false);
    }
  }, [doc, locked, printing, info, m, i18n.locale, i18n.dir]);

  const download = useCallback(() => {
    if (doc.status !== 'ready') return;
    const save = (bytes: Uint8Array, type: string) => {
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.fileName ?? `document.${doc.detection.ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    // A file read in pieces is fetched whole only when someone asks to keep it.
    if (doc.remote) {
      loadSource(source).then(
        (file) => save(file.bytes, doc.detection.mime),
        (err: unknown) => callbacks.current.onError?.(err instanceof Error ? err : new Error(String(err))),
      );
      return;
    }
    // A file that was unlocked downloads as the protected original, never decrypted.
    save(doc.original ?? doc.bytes, doc.original ? 'application/octet-stream' : doc.detection.mime);
    // `source` changes with `doc` (a new source loads a new document).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  }, []);

  const setSearchOpen = useCallback(
    (open: boolean) => {
      if (open) setSearchOpenState(canSearch);
      else clearSearch();
    },
    [canSearch, clearSearch],
  );
  const find = useCallback(
    (query: string, opts?: SearchOptions) => {
      if (!canSearch) return 0;
      return searchApi.search(query, opts);
    },
    [canSearch, searchApi],
  );

  // Keyboard shortcuts while focus is inside the viewer.
  const onKeyDown = (e: KeyboardEvent) => {
    // A viewer nested inside this one (a file in a ZIP, an email attachment) already handled it.
    if (e.defaultPrevented) return;
    const target = e.target as HTMLElement;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
    // Arrow keys scroll the focused document area. Most browsers do this on their own, but not all
    // (WebKit on Linux leaves a focused scroll box still), so do it here the same way everywhere.
    const body = bodyRef.current;
    if (body && target === body && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      const step = 40;
      const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
      const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
      const canScroll = dy ? body.scrollHeight > body.clientHeight : dx ? body.scrollWidth > body.clientWidth : false;
      if (canScroll) {
        e.preventDefault();
        body.scrollBy({ top: dy, left: dx });
        return;
      }
    }
    // Ctrl/Cmd+P inside the viewer prints the document, not the whole page.
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p' && doc.status === 'ready') {
      e.preventDefault();
      void print();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && canSearch) {
      e.preventDefault();
      if (searchOpen) (rootRef.current?.querySelector('.dp-search__input') as HTMLInputElement | null)?.select();
      setSearchOpenState(true);
      return;
    }
    if (e.key === 'F3' && searchOpen) {
      e.preventDefault();
      if (e.shiftKey) searchApi.prev();
      else searchApi.next();
      return;
    }
    if (!typing && pageCount > 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const to = e.key === 'PageDown' ? (page ?? 1) + 1 : e.key === 'PageUp' ? (page ?? 1) - 1 : e.key === 'Home' ? 1 : e.key === 'End' ? pageCount : undefined;
      if (to !== undefined) {
        e.preventDefault();
        goTo(to);
        return;
      }
    }
    if (!(e.ctrlKey || e.metaKey) || zoomMode === 'none') return;
    if (e.key === '=' || e.key === '+') {
      e.preventDefault();
      stepZoom(1);
    } else if (e.key === '-') {
      e.preventDefault();
      stepZoom(-1);
    } else if (e.key === '0') {
      e.preventDefault();
      setZoom('auto');
    }
  };

  const ready = doc.status === 'ready';
  const rendererProps: RendererProps | undefined =
    ready && Renderer
      ? {
          data: doc.bytes,
          remote: doc.remote,
          detection: doc.detection,
          fileName: doc.fileName,
          zoom: zoomMode === 'native' ? zoom : 1,
          rotation,
          theme: resolvedTheme,
          options: viewerOptions,
          onInfo,
          registerNavigation,
        }
      : undefined;

  return {
    status: doc.status === 'ready' ? (locked ? 'locked' : 'ready') : doc.status,
    progress: doc.status === 'loading' ? { loaded: doc.loaded, total: doc.total } : { loaded: ready ? (doc.remote?.length ?? doc.bytes.length) : 0 },
    error: doc.status === 'error' ? doc.error : undefined,
    detection: ready ? doc.detection : undefined,
    fileName: ready ? doc.fileName : undefined,
    renderer,
    page,
    pageCount,
    pageKind,
    zoom,
    scale: currentScale,
    rotation,
    can: {
      zoom: zoomMode !== 'none',
      fit: !!renderer?.fit,
      rotate: !!renderer?.rotate,
      search: canSearch,
      print: ready && !locked,
      download: ready,
      sidebar: canSidebar,
    },
    outline: info.outline ?? [],
    thumbnails: info.thumbnails,
    search: { ...searchApi.state, open: searchOpen && canSearch },
    sidebar: { open: sidebarOpen, tab: sidebarTab },
    printing,
    theme: resolvedTheme,
    i18n,
    goTo,
    next: () => page && goTo(page + 1),
    prev: () => page && goTo(page - 1),
    setZoom,
    zoomIn: () => stepZoom(1),
    zoomOut: () => stepZoom(-1),
    rotate: () => setRotation((r) => (r + 90) % 360),
    download,
    print,
    toggleFullscreen,
    find,
    findNext: searchApi.next,
    findPrev: searchApi.prev,
    setSearchOpen,
    clearSearch,
    toggleSidebar,
    setSidebarTab,
    goToOutline,
    onKeyDown,
    internal: {
      rootRef,
      bodyRef,
      doc,
      locked,
      Renderer,
      rendererProps,
      zoomMode,
      sourceKey,
      password,
      unlock,
      announcement,
      onError,
      searchApi,
      onBodyClick,
    },
  };
}

class RendererBoundary extends Component<{ children: ReactNode; onError?: (e: Error) => void }, { error?: Error }> {
  static override contextType = I18nContext;
  declare context: React.ContextType<typeof I18nContext>;
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error) {
    this.props.onError?.(error);
  }
  override render() {
    if (this.state.error) {
      return (
        <div className="dp-message dp-message--error" role="alert">
          <strong>{this.context.m.displayFailed}</strong>
          <span>{this.state.error.message}</span>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Slots for the states before a document shows; each gets the controller. */
export interface BodySlots {
  loading?: (viewer: DocViewerController) => ReactNode;
  error?: (viewer: DocViewerController) => ReactNode;
}

/**
 * The document area for a controller: loading and error states, the password prompt for protected
 * Office files, then the renderer. Also carries the screen-reader live region.
 */
export function ViewerBody({ viewer, slots }: { viewer: DocViewerController; slots?: BodySlots }) {
  const { m, bytes } = viewer.i18n;
  const { doc, locked, Renderer, rendererProps, zoomMode, sourceKey, password, unlock, onError, bodyRef, announcement } = viewer.internal;
  let body: ReactNode;
  if (doc.status === 'loading') {
    const pct = doc.total ? Math.round((doc.loaded / doc.total) * 100) : undefined;
    body = slots?.loading?.(viewer) ?? (
      <div className="dp-message" role="status" aria-live="polite">
        <div className="dp-spinner" aria-hidden />
        <span>{pct !== undefined ? m.loadingProgress(pct) : doc.loaded ? m.loadingBytes(bytes(doc.loaded)) : m.loading}</span>
      </div>
    );
  } else if (doc.status === 'error') {
    body = slots?.error?.(viewer) ?? (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.openFailed}</strong>
        <span>{doc.error.message}</span>
      </div>
    );
  } else if (locked) {
    body = <OfficeUnlock data={doc.bytes} password={password} onUnlocked={unlock} />;
  } else if (Renderer && rendererProps) {
    const content = <Renderer {...rendererProps} />;
    const cssZoom = typeof viewer.zoom === 'number' ? viewer.zoom : 1;
    body = (
      <RendererBoundary key={String(sourceKey)} onError={onError}>
        <Suspense
          fallback={
            <div className="dp-message" role="status">
              <div className="dp-spinner" aria-hidden />
              <span>{m.preparing}</span>
            </div>
          }
        >
          {zoomMode === 'css' ? (
            // The wrapper fills the view (at any zoom), so views with their own scroll box (tables) keep it.
            <div className="dp-css-zoom" style={{ zoom: cssZoom, height: `${100 / cssZoom}%` }}>
              {content}
            </div>
          ) : (
            content
          )}
        </Suspense>
      </RendererBoundary>
    );
  }
  return (
    <>
      <div ref={bodyRef} className="dp-body" tabIndex={0} role="document" aria-label={m.documentContent} dir="ltr" onClick={viewer.internal.onBodyClick}>
        {body}
      </div>
      <div className="dp-sr" role="status" aria-live="polite">
        {announcement}
      </div>
    </>
  );
}

/** Root element attributes shared by every viewer layout (theme, direction, label, shortcuts). */
export function rootProps(viewer: DocViewerController, className?: string) {
  const { m } = viewer.i18n;
  return {
    ref: viewer.internal.rootRef,
    className: ['dp-root', className].filter(Boolean).join(' '),
    'data-theme': viewer.theme,
    dir: viewer.i18n.dir,
    lang: viewer.i18n.locale,
    role: 'region' as const,
    'aria-label': viewer.fileName ? m.viewerFor(viewer.fileName) : m.viewer,
    onKeyDown: viewer.onKeyDown,
  };
}

/** Excel's default password: files saved "encrypted" without a user password open with it. */
const DEFAULT_PASSWORD = 'VelvetSweatshop';

/** Unlocks a protected Office file: tries the host's password and Excel's default, then asks. */
function OfficeUnlock({ data, password, onUnlocked }: { data: Uint8Array; password?: string; onUnlocked: (plain: Uint8Array) => void }) {
  const { m } = useI18n();
  const [phase, setPhase] = useState<'auto' | 'ask' | 'busy'>('auto');
  const [incorrect, setIncorrect] = useState(false);
  const [error, setError] = useState<string>();

  const attempt = useCallback(
    async (pw: string): Promise<'ok' | 'wrong' | 'failed'> => {
      try {
        onUnlocked(await decryptOffice(data, pw));
        return 'ok';
      } catch (err) {
        if (err instanceof WrongPasswordError) return 'wrong';
        setError(err instanceof Error ? err.message : String(err));
        return 'failed';
      }
    },
    [data, onUnlocked],
  );

  useEffect(() => {
    let alive = true;
    (async () => {
      for (const pw of [password, DEFAULT_PASSWORD]) {
        if (pw === undefined || !alive) continue;
        const result = await attempt(pw);
        if (result === 'ok') return;
        if (result === 'failed') break;
      }
      if (alive) {
        setIncorrect(password !== undefined);
        setPhase('ask');
      }
    })();
    return () => {
      alive = false;
    };
  }, [attempt, password]);

  if (phase === 'auto') {
    return (
      <div className="dp-message" role="status">
        <div className="dp-spinner" aria-hidden />
        <span>{m.unlocking}</span>
      </div>
    );
  }
  return (
    <PasswordForm
      title={m.protectedFile}
      incorrect={incorrect}
      busy={phase === 'busy'}
      error={error}
      onSubmit={async (pw) => {
        setPhase('busy');
        setError(undefined);
        const result = await attempt(pw);
        if (result !== 'ok') {
          setIncorrect(result === 'wrong');
          setPhase('ask');
        }
      }}
    />
  );
}
