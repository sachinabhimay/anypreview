/**
 * The headless viewer: `useDocViewer` holds everything a document viewer knows and can do (loading,
 * page, zoom, rotation, search, side panel, outline, thumbnails, printing, remembered position).
 * Each concern lives in its own hook under `viewer/`; this file composes them. `ViewerBody` (in
 * `viewer/body.tsx`) draws the document for it.
 */
import {
  lazy,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type LazyExoticComponent,
  type RefObject,
} from 'react';
import type { DetectionResult, DocKind, DocSource, RangeOptions } from '@anypreview/core';
import { detect } from '@anypreview/core/internal/detect/index';
import { fingerprint } from '@anypreview/core/internal/fingerprint';
import { isEncryptedOffice } from '@anypreview/core/internal/office/decrypt';
import { prefetchParser } from './parser-loaders';
import { defaultRenderers, pickRenderer } from './registry';
import type { SearchState, useSearch } from './SearchBar';
import type { SidebarTab } from './Sidebar';
import type { SearchOptions } from './search';
import { useResolvedTheme } from './useResolvedTheme';
import { loadPosition, usePositionMemory, type RememberPositionOptions } from './position';
import { createI18n, I18nContext, type I18n, type Messages, type PageKind } from './messages';
import { useDocument, type DocumentState } from './useDocument';
import type { OutlineItem, RendererDefinition, RendererInfo, RendererProps, ResolvedTheme, ThemeMode, ThumbnailProvider, ViewerOptions, Zoom } from './types';
import { useView } from './viewer/view';
import { useNavigation } from './viewer/navigation';
import { useSearchState } from './viewer/search';
import { useSidebarState } from './viewer/sidebar';
import { useOutput } from './viewer/output';
import { handleViewerKey } from './viewer/keyboard';
import { shortcutsFor, type Command, type CommandId, type ShortcutOverrides } from './viewer/commands';
import { useEditing, useEditMode, useRendererEditing, type EditChange, type EditingState, type EditOptions, type SaveInfo, type SaveStatus } from './viewer/editing';
import { useCitationsState, type CitationsState } from './viewer/citations';
import { mergeInfo } from './viewer/merge-info';
import type { Citation, CitationResult } from './citations/types';

export { ZOOM_STEPS } from './viewer/view';
export type { Command, CommandId, Shortcut, ShortcutOverrides } from './viewer/commands';
export type { DraftOffer, DraftOptions, EditChange, EditingState, EditOptions, SaveInfo, SaveStatus } from './viewer/editing';
export type { CitationsState } from './viewer/citations';
export { ViewerBody, rootProps, type BodySlots } from './viewer/body';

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
  /**
   * Change the viewer's keyboard shortcuts: new key combinations for a command, or `false` to turn
   * its keys off (e.g. `{ print: false }` to leave Ctrl/⌘+P to the browser). Experimental.
   */
  shortcuts?: ShortcutOverrides;
  /**
   * Turn editing on for formats that support it (experimental). The viewer opens in Viewing mode
   * unless `initialMode` says otherwise; nothing is stored or sent anywhere unless you handle
   * `onSave`.
   */
  edit?: boolean | EditOptions;
  /** Receives the edited file when the reader saves (or autosave runs). Without it, saving downloads the file. Reject to report a failed save. */
  onSave?: (bytes: Uint8Array, info: SaveInfo) => void | Promise<void>;
  /** Every edit, undo and redo, as JSON operations. */
  onChange?: (change: EditChange) => void;
  /** The save status changed: clean, unsaved, saving, saved or error. */
  onSaveStateChange?: (status: SaveStatus) => void;
  /**
   * Places in the document to highlight, e.g. where an AI answer came from: quoted text, character
   * offsets into `extractText()`'s text, or pages. Keep the array stable, or at least its content.
   */
  citations?: Citation[];
  /** Every citation has a status (found, approximate, ambiguous, not-found, unsupported). */
  onCitationsResolved?: (results: CitationResult[]) => void;
  /** The reader clicked a highlighted citation, or pressed Enter on it. */
  onCitationClick?: (citation: Citation, result: CitationResult) => void;
  /**
   * Add a Citations tab to the side panel, listing each citation with its status; it opens when
   * citations arrive (on wide viewers). The panel loads on demand. Off by default.
   */
  showCitations?: boolean;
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
  can: { zoom: boolean; fit: boolean; rotate: boolean; search: boolean; print: boolean; download: boolean; sidebar: boolean; edit: boolean };
  /** Set while editing is on and this document can be edited. Experimental. */
  editing?: EditingState;

  // ---- navigation aids ----
  outline: OutlineItem[];
  thumbnails?: ThumbnailProvider;
  search: SearchState & { open: boolean };
  sidebar: { open: boolean; tab: SidebarTab };
  /** Citations: their statuses, the active one, and going to them. */
  citations: CitationsState;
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
  /** Every command with its shortcuts and whether it can run now, e.g. for tooltips. Experimental. */
  commands: Record<CommandId, Command>;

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
  /** What the citations live region says (CIT-21). */
  citationAnnouncement: string;
  /** The side panel has a Citations tab. */
  citationsPanel: boolean;
}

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
  const i18n = useMemo(() => createI18n(messages ?? parent.m, locale ?? parent.locale, dir ?? (locale ? undefined : parent.dir)), [messages, locale, dir, parent]);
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

  const {
    state: doc,
    unlock,
    sourceKey,
  } = useDocument(source, {
    fileName,
    mimeType,
    type,
    maxBytes,
    ranges,
    onLoad: (i) => callbacks.current.onLoad?.(i),
    onError: (e) => callbacks.current.onError?.(e),
  });

  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const resolvedTheme = useResolvedTheme(theme);

  // What the renderer reports (page count, scale, outline…). A new source starts from nothing.
  const [info, setInfo] = useState<RendererInfo>({});
  // A fresh object whenever the document or how it is read changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const resetKey = useMemo(() => ({}), [sourceKey, fileName, mimeType, type, maxBytes]);
  useEffect(() => setInfo({}), [resetKey]);
  // Renderers report partial updates; merge them.
  const onInfo = useCallback((next: RendererInfo) => setInfo((prev) => mergeInfo(prev, next)), []);

  // A protected Word / Excel / PowerPoint file is unlocked first, then shown like any other.
  const locked = useMemo(() => doc.status === 'ready' && !!doc.detection.encrypted && doc.detection.kind !== 'pdf' && !doc.original && isEncryptedOffice(doc.bytes), [doc]);
  const ready = doc.status === 'ready';
  const renderer = ready && !locked ? pickRenderer(renderers, doc.detection) : undefined;
  const Renderer = renderer ? lazyFor(renderer) : undefined;
  // A built-in renderer comes with the parser of its usual format; that of another one (.rtf, .xls,
  // .ppt) is fetched alongside it, not after it.
  const kind = renderer && defaultRenderers.includes(renderer) && doc.status === 'ready' ? doc.detection.kind : undefined;
  useEffect(() => {
    if (kind) prefetchParser(kind);
  }, [kind]);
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

  const view = useView(defaultZoom, resetKey, saved, info.scale);
  const nav = useNavigation(info, m, bodyRef);
  const searchable = typeof renderer?.search === 'function' ? renderer.search(viewerOptions) : renderer?.search !== false;
  const canSearch = ready && !locked && searchable;
  const search = useSearchState(bodyRef, canSearch, info.searchIndex, sourceKey, (count, current, query) => callbacks.current.onSearchResults?.(count, current, query));
  const sidebar = useSidebarState(defaultSidebar);
  // Editing: the renderer creates the session (ADR-0001 amendment); the controller drives it.
  const [mode, setMode] = useEditMode(options.edit, resetKey);
  const rendererEditing = useRendererEditing(options.edit, mode);
  const editing = useEditing({
    edit: options.edit,
    editor: info.editor,
    resetKey,
    mode,
    setMode,
    fileName: ready ? doc.fileName : undefined,
    mime: ready ? doc.detection.mime : undefined,
    onSave: options.onSave,
    onChange: (c) => callbacks.current.onChange?.(c),
    onSaveStateChange: (st) => callbacks.current.onSaveStateChange?.(st),
    fingerprint: ready && !doc.remote ? () => fingerprint(doc.bytes) : undefined,
  });
  const editable = !!editing && editing.mode !== 'view';

  const citationsId = useId();
  const citations = useCitationsState({
    id: citationsId,
    bodyRef,
    ready: ready && !!Renderer,
    hasText: canSearch,
    // Word lays out its own text; JSON reports the tree fully expanded, email its subject and body (C6).
    ownText: !!renderer?.ownText,
    info,
    pageCount: nav.pageCount,
    resetKey,
    scale: view.scale,
    rotation: renderer?.rotate ? view.rotation : 0,
    goToPage: nav.goTo,
    callbacks,
    m,
    pageKind: nav.pageKind,
  });
  const citationsPanel = !!options.showCitations && citations.state.list.length > 0;
  // The Citations tab opens when citations arrive, unless the panel would cover a narrow viewer.
  const toggleSidebar = sidebar.toggle;
  useEffect(() => {
    if (citationsPanel && (rootRef.current?.offsetWidth ?? 0) > 560) toggleSidebar(true, 'citations');
  }, [citationsPanel, toggleSidebar]);

  const output = useOutput({ doc, locked, source, info, rootRef, bodyRef, i18n, announce: nav.announce, onError: (e) => callbacks.current.onError?.(e) });

  // Outbound links: the document area's click handler sees every renderer's links.
  const citationClick = citations.onClick;
  const onBodyClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (citationClick(e.clientX, e.clientY)) return;
      const handler = callbacks.current.onLinkClick;
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!handler || !a || !e.currentTarget.contains(a)) return;
      const href = a.getAttribute('href')!;
      if (href.startsWith('#')) return; // inside the document
      handler((a as HTMLAnchorElement).href || href, e.nativeEvent);
    },
    [citationClick],
  );

  const { page, pageCount } = nav;
  usePositionMemory({ enabled: !!rememberPosition, docKey, saved, bodyRef, navRef: nav.navRef, tracked: { zoom: view.zoom, rotation: view.rotation, page }, ready: !!Renderer, options: memory });

  useEffect(() => {
    if (page && pageCount) callbacks.current.onPageChange?.(page, pageCount);
  }, [page, pageCount]);
  useEffect(() => {
    callbacks.current.onZoomChange?.(view.zoom, view.scale);
  }, [view.zoom, view.scale]);

  // Commands: one list for keys, buttons and apps.
  const zoomable = zoomMode !== 'none';
  const pages = pageCount > 1;
  const keys = options.shortcuts;
  const command = (id: CommandId, run: () => void, enabled: boolean, whileTyping?: boolean): Command => ({ id, run, enabled, whileTyping, shortcuts: shortcutsFor(id, keys) });
  const commandList: Command[] = [
    command('print', () => void output.print(), ready),
    command(
      'find',
      () => {
        if (search.rawOpen) (rootRef.current?.querySelector('.dp-search__input') as HTMLInputElement | null)?.select();
        search.setSearchOpen(true);
      },
      canSearch,
      true,
    ),
    command('findPrevious', search.searchApi.prev, search.rawOpen, true),
    command('findNext', search.searchApi.next, search.rawOpen, true),
    command('nextPage', () => nav.goTo((page ?? 1) + 1), pages),
    command('previousPage', () => nav.goTo((page ?? 1) - 1), pages),
    command('firstPage', () => nav.goTo(1), pages),
    command('lastPage', () => nav.goTo(pageCount), pages),
    command('zoomIn', () => view.stepZoom(1), zoomable, true),
    command('zoomOut', () => view.stepZoom(-1), zoomable, true),
    command('zoomReset', () => view.setZoom('auto'), zoomable, true),
    command('undo', () => editing?.undo(), editable && !!editing?.canUndo),
    command('redo', () => editing?.redo(), editable && !!editing?.canRedo),
    command('save', () => void editing?.save().catch(() => undefined), editable, true),
    command('nextCitation', () => citations.stepFromKeys(1), citations.state.list.length > 0),
    command('previousCitation', () => citations.stepFromKeys(-1), citations.state.list.length > 0),
  ];
  const onKeyDown = (e: KeyboardEvent) => handleViewerKey(e, bodyRef, commandList);

  const rendererProps: RendererProps | undefined =
    ready && Renderer
      ? {
          data: doc.bytes,
          remote: doc.remote,
          detection: doc.detection,
          fileName: doc.fileName,
          zoom: zoomMode === 'native' ? view.zoom : 1,
          rotation: view.rotation,
          theme: resolvedTheme,
          options: viewerOptions,
          onInfo,
          registerNavigation: nav.registerNavigation,
          editing: rendererEditing,
        }
      : undefined;

  return {
    status: ready ? (locked ? 'locked' : 'ready') : doc.status,
    progress: doc.status === 'loading' ? { loaded: doc.loaded, total: doc.total } : { loaded: ready ? (doc.remote?.length ?? doc.bytes.length) : 0 },
    error: doc.status === 'error' ? doc.error : undefined,
    detection: ready ? doc.detection : undefined,
    fileName: ready ? doc.fileName : undefined,
    renderer,
    page,
    pageCount,
    pageKind: nav.pageKind,
    zoom: view.zoom,
    scale: view.scale,
    rotation: view.rotation,
    can: {
      zoom: zoomMode !== 'none',
      fit: !!renderer?.fit,
      rotate: !!renderer?.rotate,
      search: canSearch,
      print: ready && !locked,
      download: ready,
      sidebar: ready && (!!info.thumbnails || !!info.outline?.length || citationsPanel),
      edit: !!editing,
    },
    editing,
    outline: info.outline ?? [],
    thumbnails: info.thumbnails,
    search: { ...search.searchApi.state, open: search.open },
    sidebar: { open: sidebar.open, tab: sidebar.tab },
    citations: citations.state,
    printing: output.printing,
    theme: resolvedTheme,
    i18n,
    goTo: nav.goTo,
    next: () => page && nav.goTo(page + 1),
    prev: () => page && nav.goTo(page - 1),
    setZoom: view.setZoom,
    zoomIn: () => view.stepZoom(1),
    zoomOut: () => view.stepZoom(-1),
    rotate: view.rotate,
    download: output.download,
    print: output.print,
    toggleFullscreen: output.toggleFullscreen,
    find: search.find,
    findNext: search.searchApi.next,
    findPrev: search.searchApi.prev,
    setSearchOpen: search.setSearchOpen,
    clearSearch: search.clearSearch,
    toggleSidebar: sidebar.toggle,
    setSidebarTab: sidebar.setTab,
    goToOutline: nav.goToOutline,
    onKeyDown,
    commands: Object.fromEntries(commandList.map((c) => [c.id, c])) as Record<CommandId, Command>,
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
      announcement: nav.announcement,
      onError,
      searchApi: search.searchApi,
      onBodyClick,
      citationAnnouncement: citations.announcement,
      citationsPanel,
    },
  };
}
