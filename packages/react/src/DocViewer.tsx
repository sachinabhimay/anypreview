import {
  Component,
  forwardRef,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useImperativeHandle,
  useState,
  type ComponentType,
  type CSSProperties,
  type LazyExoticComponent,
  type ReactNode,
} from 'react';
import { decryptOffice, detect, fingerprint, isEncryptedOffice, loadSource, WrongPasswordError, type DetectionResult, type DocKind, type DocSource } from '@doc-preview/core';
import { PasswordForm } from './PasswordForm';
import { defaultRenderers, pickRenderer } from './registry';
import { Toolbar } from './Toolbar';
import { SearchBar, useSearch } from './SearchBar';
import { Sidebar, type SidebarTab } from './Sidebar';
import type { SearchOptions } from './search';
import { useResolvedTheme } from './useResolvedTheme';
import { loadPosition, usePositionMemory, type RememberPositionOptions } from './position';
import { createI18n, I18nContext, useI18n, type Messages } from './messages';
import { cloneForPrint, printJob, type PrintJob } from './print';
import type { NavigationHandle, OutlineItem, RendererDefinition, RendererInfo, RendererProps, ThemeMode, ViewerOptions, Zoom } from './types';

export interface DocViewerProps extends ViewerOptions {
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
  toolbar?: boolean;
  /** Refuse files bigger than this (bytes). */
  maxBytes?: number;
  className?: string;
  style?: CSSProperties;
  /**
   * Password for protected PDFs and Word / Excel / PowerPoint files. Tried first; if it is missing
   * or wrong, the viewer asks. Decryption happens in the browser.
   */
  password?: string;
  /** Initial zoom: a fit mode or an exact scale (1 = 100%). Defaults to `auto`. */
  defaultZoom?: Zoom;
  /**
   * Open the side panel with page thumbnails / the outline when a document loads: `true` picks
   * thumbnails, or name the tab. Closed by default; users can toggle it from the toolbar.
   */
  defaultSidebar?: boolean | SidebarTab;
  /**
   * Reopen documents where the reader left off: page, position on the page, zoom and rotation.
   * Kept in `localStorage` by default, keyed by a fingerprint of the file's bytes. Off by default.
   */
  rememberPosition?: boolean | RememberPositionOptions;
  /**
   * Replace any of the viewer's own text (labels, tooltips, messages, announcements); anything left
   * out stays English. See `Messages` for the keys.
   */
  messages?: Partial<Messages>;
  /** BCP 47 locale for numbers and sizes in the viewer's UI, e.g. `"de"` or `"ar-EG"`. */
  locale?: string;
  /**
   * Direction of the viewer's UI. Defaults to the locale's direction. Documents keep their own
   * direction either way.
   */
  dir?: 'ltr' | 'rtl';
  onLoad?: (info: { detection: DetectionResult; byteLength: number; fileName?: string }) => void;
  onError?: (error: Error) => void;
  /** Fires when the page, slide or sheet in view changes (1-based). */
  onPageChange?: (page: number, pageCount: number) => void;
  /** Fires when the zoom request or the resulting scale changes. */
  onZoomChange?: (zoom: Zoom, scale: number) => void;
}

/** Imperative controls, for apps that build their own toolbar. */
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
  getState: () => {
    page?: number;
    pageCount?: number;
    zoom: Zoom;
    scale?: number;
    rotation: number;
    search: { query: string; count: number; current: number };
    sidebar: { open: boolean; tab: SidebarTab };
    outline: OutlineItem[];
  };
}

type State =
  | { status: 'loading'; loaded: number; total?: number }
  | { status: 'ready'; data: Uint8Array; detection: DetectionResult; fileName?: string; /** The encrypted original, kept for download. */ original?: Uint8Array }
  | { status: 'error'; error: Error };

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

export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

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

function sourceKey(source: DocSource): unknown {
  if (typeof source === 'string') return source;
  if (source instanceof URL) return source.href;
  return source;
}

export const DocViewer = forwardRef<DocViewerHandle, DocViewerProps>(function DocViewer(props, ref) {
  const {
    source,
    fileName,
    mimeType,
    type,
    theme = 'auto',
    renderers = defaultRenderers,
    toolbar = true,
    maxBytes,
    className,
    style,
    onLoad,
    onError,
    onPageChange,
    onZoomChange,
    defaultZoom = 'auto',
    defaultSidebar = false,
    rememberPosition = false,
    messages,
    locale,
    dir,
    pdf,
    html,
    password,
  } = props;

  // A viewer nested in another (a file in a ZIP, an email attachment) speaks the outer one's language.
  const parent = useContext(I18nContext);
  const i18n = useMemo(
    () => createI18n(messages ?? parent.m, locale ?? parent.locale, dir ?? (locale ? undefined : parent.dir)),
    [messages, locale, dir, parent],
  );
  const { m } = i18n;
  const [state, setState] = useState<State>({ status: 'loading', loaded: 0 });
  const [zoom, setZoom] = useState<Zoom>(defaultZoom);
  const [rotation, setRotation] = useState(0);
  const [info, setInfo] = useState<RendererInfo>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(!!defaultSidebar);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(defaultSidebar === 'outline' ? 'outline' : 'pages');
  const resolvedTheme = useResolvedTheme(theme);

  const navRef = useRef<NavigationHandle | null>(null);

  // Keep callbacks out of the effect's dependencies.
  const callbacks = useRef({ onLoad, onError, onPageChange, onZoomChange });
  callbacks.current = { onLoad, onError, onPageChange, onZoomChange };

  // Renderers report partial updates; merge them.
  const onInfo = useCallback((next: RendererInfo) => setInfo((prev) => ({ ...prev, ...next })), []);
  const registerNavigation = useCallback((h: NavigationHandle | null) => {
    navRef.current = h;
  }, []);

  const key = sourceKey(source);
  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading', loaded: 0 });
    setZoom(defaultZoom);
    setRotation(0);
    setInfo({});
    (async () => {
      const file = await loadSource(source, {
        signal: controller.signal,
        maxBytes,
        onProgress: (loaded, total) => {
          if (!controller.signal.aborted) setState({ status: 'loading', loaded, total });
        },
      });
      const name = fileName ?? file.fileName;
      const detection = detect({ bytes: file.bytes, fileName: name, mimeType: mimeType ?? file.mimeType, override: type });
      if (controller.signal.aborted) return;
      setState({ status: 'ready', data: file.bytes, detection, fileName: name });
      callbacks.current.onLoad?.({ detection, byteLength: file.bytes.length, fileName: name });
    })().catch((err: unknown) => {
      if (controller.signal.aborted) return;
      const error = err instanceof Error ? err : new Error(String(err));
      setState({ status: 'error', error });
      callbacks.current.onError?.(error);
    });
    return () => controller.abort();
    // `source` is tracked through `key` so equal URL strings don't refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, fileName, mimeType, type, maxBytes]);

  // A protected Word / Excel / PowerPoint file is unlocked first, then shown like any other.
  const locked = useMemo(
    () => state.status === 'ready' && !!state.detection.encrypted && state.detection.kind !== 'pdf' && !state.original && isEncryptedOffice(state.data),
    [state],
  );
  const renderer = state.status === 'ready' && !locked ? pickRenderer(renderers, state.detection) : undefined;
  const Renderer = renderer ? lazyFor(renderer) : undefined;
  const zoomMode = renderer?.zoom ?? 'none';
  const options = useMemo<ViewerOptions>(() => ({ pdf, html, password }), [pdf, html, password]);
  const onUnlocked = useCallback(
    (plain: Uint8Array) =>
      setState((s) => {
        if (s.status !== 'ready') return s;
        const detection = detect({ bytes: plain, fileName: s.fileName });
        return { status: 'ready', data: plain, detection, fileName: s.fileName, original: s.data };
      }),
    [],
  );
  // Remembered position: looked up when a document is ready, restored once it has laid out.
  const memory = typeof rememberPosition === 'object' ? rememberPosition : undefined;
  const docKey = useMemo(
    () => (rememberPosition && state.status === 'ready' && !locked ? (memory?.key ?? fingerprint(state.data)) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [!!rememberPosition, memory?.key, state, locked],
  );
  const saved = useMemo(() => (docKey ? loadPosition(docKey, memory?.storage) : undefined), [docKey, memory?.storage]);
  useEffect(() => {
    if (saved?.zoom !== undefined) setZoom(saved.zoom);
    if (saved?.rotation) setRotation(saved.rotation);
  }, [saved]);

  const canSearch = state.status === 'ready' && renderer?.search !== false;
  const search = useSearch(bodyRef, canSearch);
  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    search.clear();
    bodyRef.current?.focus();
  }, [search]);
  // A new document starts with search closed.
  useEffect(() => {
    setSearchOpen(false);
    search.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Zoom steps start from the scale actually shown, so "zoom in" from fit-width is smooth.
  const currentScale = info.scale ?? (typeof zoom === 'number' ? zoom : 1);
  const stepZoom = useCallback(
    (dir: 1 | -1) => {
      const next = dir > 0 ? ZOOM_STEPS.find((s) => s > currentScale + 1e-3) : [...ZOOM_STEPS].reverse().find((s) => s < currentScale - 1e-3);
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

  usePositionMemory({
    enabled: !!rememberPosition,
    docKey,
    saved,
    bodyRef,
    navRef,
    tracked: { zoom, rotation, page },
    ready: !!Renderer,
    options: memory,
  });

  useEffect(() => {
    if (page && pageCount) callbacks.current.onPageChange?.(page, pageCount);
  }, [page, pageCount]);
  useEffect(() => {
    callbacks.current.onZoomChange?.(zoom, currentScale);
  }, [zoom, currentScale]);

  const canSidebar = state.status === 'ready' && (!!info.thumbnails || !!info.outline?.length);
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

  // On narrow viewers the panel floats over the document (see styles.css): close it after a jump.
  const closeSidebarIfFloating = () => {
    if ((rootRef.current?.offsetWidth ?? Infinity) <= 560) setSidebarOpen(false);
  };

  // Printing: the renderer says what to print; otherwise a copy of the document area flows onto paper.
  const [printing, setPrinting] = useState(false);
  const print = useCallback(async () => {
    if (state.status !== 'ready' || printing) return;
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
      await printJob(job, { title: state.fileName, lang: i18n.locale, dir: i18n.dir });
      setAnnouncement('');
    } catch (err) {
      console.error('[doc-preview] printing failed', err);
      setAnnouncement(m.printFailed);
    } finally {
      setPrinting(false);
    }
  }, [state, printing, info, m, i18n.locale, i18n.dir]);

  const download = useCallback(() => {
    if (state.status !== 'ready') return;
    // A file that was unlocked downloads as the protected original, never decrypted.
    const blob = new Blob([(state.original ?? state.data) as BlobPart], { type: state.original ? 'application/octet-stream' : state.detection.mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = state.fileName ?? `document.${state.detection.ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [state]);

  const fullscreen = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      goTo,
      next: () => page && goTo(page + 1),
      prev: () => page && goTo(page - 1),
      setZoom,
      zoomIn: () => stepZoom(1),
      zoomOut: () => stepZoom(-1),
      rotate: () => setRotation((r) => (r + 90) % 360),
      download,
      print,
      search: (query, opts) => {
        if (!canSearch) return 0;
        setSearchOpen(!!query);
        return search.search(query, opts);
      },
      findNext: search.next,
      findPrev: search.prev,
      clearSearch: closeSearch,
      toggleSidebar,
      goToOutline,
      getState: () => ({
        page,
        pageCount: pageCount || undefined,
        zoom,
        scale: info.scale,
        rotation,
        search: { query: search.state.query, count: search.state.count, current: search.state.current },
        sidebar: { open: sidebarOpen, tab: sidebarTab },
        outline: info.outline ?? [],
      }),
    }),
    [goTo, page, pageCount, stepZoom, download, print, zoom, info.scale, info.outline, rotation, canSearch, search, closeSearch, toggleSidebar, goToOutline, sidebarOpen, sidebarTab],
  );

  // Keyboard shortcuts while focus is inside the viewer.
  const onKeyDown = (e: React.KeyboardEvent) => {
    // A viewer nested inside this one (a file in a ZIP, an email attachment) already handled it.
    if (e.defaultPrevented) return;
    const target = e.target as HTMLElement;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
    // Ctrl/Cmd+P inside the viewer prints the document, not the whole page.
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p' && state.status === 'ready') {
      e.preventDefault();
      void print();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && canSearch) {
      e.preventDefault();
      if (searchOpen) (rootRef.current?.querySelector('.dp-search__input') as HTMLInputElement | null)?.select();
      setSearchOpen(true);
      return;
    }
    if (e.key === 'F3' && searchOpen) {
      e.preventDefault();
      if (e.shiftKey) search.prev();
      else search.next();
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

  let body: ReactNode;
  if (state.status === 'loading') {
    const pct = state.total ? Math.round((state.loaded / state.total) * 100) : undefined;
    body = (
      <div className="dp-message" role="status" aria-live="polite">
        <div className="dp-spinner" aria-hidden />
        <span>{pct !== undefined ? m.loadingProgress(pct) : state.loaded ? m.loadingBytes(i18n.bytes(state.loaded)) : m.loading}</span>
      </div>
    );
  } else if (state.status === 'error') {
    body = (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.openFailed}</strong>
        <span>{state.error.message}</span>
      </div>
    );
  } else if (locked) {
    body = <OfficeUnlock data={state.data} password={password} onUnlocked={onUnlocked} />;
  } else if (Renderer) {
    const content = (
      <Renderer
        data={state.data}
        detection={state.detection}
        fileName={state.fileName}
        zoom={zoomMode === 'native' ? zoom : 1}
        rotation={rotation}
        theme={resolvedTheme}
        options={options}
        onInfo={onInfo}
        registerNavigation={registerNavigation}
      />
    );
    body = (
      <RendererBoundary key={String(key)} onError={onError}>
        <Suspense
          fallback={
            <div className="dp-message" role="status">
              <div className="dp-spinner" aria-hidden />
              <span>{m.preparing}</span>
            </div>
          }
        >
          {zoomMode === 'css' ? <div className="dp-css-zoom" style={{ zoom: typeof zoom === 'number' ? zoom : 1 }}>{content}</div> : content}
        </Suspense>
      </RendererBoundary>
    );
  }

  return (
    <I18nContext.Provider value={i18n}>
    <div
      ref={rootRef}
      className={['dp-root', className].filter(Boolean).join(' ')}
      data-theme={resolvedTheme}
      dir={i18n.dir}
      lang={i18n.locale}
      role="region"
      aria-label={state.status === 'ready' && state.fileName ? m.viewerFor(state.fileName) : m.viewer}
      style={style}
      onKeyDown={onKeyDown}
    >
      {toolbar && (
        <Toolbar
          fileName={state.status === 'ready' ? state.fileName : undefined}
          detection={state.status === 'ready' ? state.detection : undefined}
          page={page}
          pageCount={pageCount || undefined}
          pageLabel={info.pageLabel ?? 'page'}
          onGoTo={goTo}
          zoom={zoom}
          scale={currentScale}
          canZoom={zoomMode !== 'none'}
          canFit={!!renderer?.fit}
          canRotate={!!renderer?.rotate}
          canSearch={canSearch}
          searchOpen={searchOpen}
          canSidebar={canSidebar}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => toggleSidebar()}
          onToggleSearch={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
          onZoomIn={() => stepZoom(1)}
          onZoomOut={() => stepZoom(-1)}
          onZoom={setZoom}
          onRotate={() => setRotation((r) => (r + 90) % 360)}
          onDownload={state.status === 'ready' ? download : undefined}
          onPrint={state.status === 'ready' && !locked ? () => void print() : undefined}
          printing={printing}
          onFullscreen={fullscreen}
        />
      )}
      {searchOpen && canSearch && (
        <SearchBar state={search.state} onSearch={(q, o) => search.search(q, o)} onNext={search.next} onPrev={search.prev} onClose={closeSearch} />
      )}
      <div className="dp-main">
        {sidebarOpen && canSidebar && (
          <Sidebar
            tab={sidebarTab}
            onTab={setSidebarTab}
            thumbnails={info.thumbnails}
            outline={info.outline}
            currentPage={page}
            pageLabel={info.pageLabel ?? 'page'}
            onGoTo={(n) => {
              goTo(n);
              closeSidebarIfFloating();
            }}
            onOutline={(item) => {
              goToOutline(item);
              closeSidebarIfFloating();
            }}
          />
        )}
        <div ref={bodyRef} className="dp-body" tabIndex={0} role="document" aria-label={m.documentContent} dir="ltr">
          {body}
        </div>
        <div className="dp-sr" role="status" aria-live="polite">
          {announcement}
        </div>
      </div>
    </div>
    </I18nContext.Provider>
  );
});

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
