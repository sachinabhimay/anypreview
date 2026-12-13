import type { BaseOp, EditSession, EditSessionOptions } from '@anypreview/core/edit';
import type { ComponentType } from 'react';
import type { DetectionResult, DocKind, RemoteFile } from '@anypreview/core';
import type { PrintJob } from './print';
import type { CitationLocation, CitationText } from './citations/types';
import type { RegionPages } from './citations/region';
import type { CitationAttachments, CitationCells, CitationSlides } from './citations/hosts';

export type ThemeMode = 'light' | 'dark' | 'auto';

/**
 * Zoom: a fit mode, or an exact scale (1 = 100%).
 * - `auto`: fit the width but never enlarge past 100% (the default)
 * - `fit-width`, `fit-page`: fit the first page's width / whole page into the view
 * - `actual`: 100%
 */
export type ZoomMode = 'auto' | 'fit-width' | 'fit-page' | 'actual';
export type Zoom = ZoomMode | number;

/** What the shell can ask a renderer to do. */
export interface NavigationHandle {
  /**
   * Go to a page, slide or sheet (1-based). `offset` (0–1) is how far down that page the view
   * starts, for renderers that scroll through pages.
   */
  goTo: (page: number, offset?: number) => void;
  /** Where the view is: the page in view and how far down it (0–1). Used to remember position. */
  getPosition?: () => { page: number; offset: number } | undefined;
  /** Go to an outline destination the renderer created (e.g. a PDF named destination). */
  goToDestination?: (dest: unknown) => void;
}

/** An entry in the document's outline (PDF bookmarks, headings, slide titles). */
export interface OutlineItem {
  title: string;
  /** 1-based page, slide or sheet, when known. */
  page?: number;
  /**
   * Where the entry points. A string is a CSS selector inside the viewer body; anything else is
   * handed back to the renderer's `goToDestination`. Without one, `page` is used.
   */
  dest?: unknown;
  items?: OutlineItem[];
}

/**
 * Search text for a renderer that only keeps part of the document in the DOM. Units are pages
 * (0-based). Each unit's text must match its rendered DOM text in order, with "\n" wherever the DOM
 * has a block or line break, so matches line up once the unit is drawn.
 */
export interface SearchIndex {
  units: number;
  /** The unit's text, or undefined while it is still being read. */
  text: (unit: number) => string | undefined;
  /** The unit's element (always present, drawn or not). */
  element: (unit: number) => Element | null;
  /** Bring the unit into view so it gets drawn. */
  reveal: (unit: number) => void;
  /**
   * For units whose text is drawn in parts that mount separately (spreadsheet cells in windowed
   * columns): the unit's text part by part, in the same order as `text`, each with its element
   * (null while not drawn) and a way to bring it into view. Parts are separated by line breaks in
   * `text`, so no match spans two parts.
   */
  parts?: (unit: number) => Array<{ text: string; element: () => Element | null; reveal: () => void }>;
  /**
   * For units that are pages: how far down the page the text at `offset` (in the unit's text)
   * starts, from 0 (top) to 1 (bottom) of the page as laid out (before the viewer's rotation), read
   * from the layout without drawing the page. Citations order text on pages that are not drawn by
   * it (C5C). Undefined when it is not known.
   */
  top?: (unit: number, offset: number) => Promise<number | undefined> | number | undefined;
}

/** Draws small previews of pages for the sidebar. */
export interface ThumbnailProvider {
  count: number;
  /** Height / width of page `index` (0-based), so placeholders have the right shape. */
  aspect: (index: number) => number;
  /** Draw page `index` into `container` at `width` CSS px. May return a cleanup function. */
  render: (index: number, container: HTMLElement, width: number) => void | (() => void);
}
export type ResolvedTheme = 'light' | 'dark';

export interface PdfOptions {
  /**
   * Base URL where pdf.js assets are served (`cmaps/`, `standard_fonts/`, `wasm/`, `iccs/`
   * copied from `pdfjs-dist`). Without it most PDFs still render, but ones relying on
   * non-embedded fonts, CJK CMaps or JBIG2/JPX images may not.
   */
  assetsUrl?: string;
  /** Supply your own pdf.js worker (for strict CSPs or custom bundlers). */
  createWorker?: () => Worker;
  /**
   * Open large PDFs from a URL in pieces with HTTP range requests, instead of downloading the whole
   * file first (default true). Needs a server that supports ranges and, cross-origin, exposes
   * `Content-Range` (and `Accept-Ranges`) through CORS; otherwise the file is downloaded as usual.
   */
  rangeRequests?: boolean;
  /** Only PDFs at least this large are opened in pieces (default 1 MB). */
  rangeMinBytes?: number;
}

export interface HtmlOptions {
  /** Run scripts inside the sandboxed iframe. Off by default. */
  allowScripts?: boolean;
  /** Let the document load images, styles and fonts from the network. Off by default. */
  allowExternalResources?: boolean;
}

export interface ViewerOptions {
  pdf?: PdfOptions;
  html?: HtmlOptions;
  /**
   * Parse large Office, OpenDocument and CSV files, highlight large code files, and match citations
   * in texts over 1 MB, in Web Workers (default true). Turn off where workers are not allowed; the viewer also falls back by itself if
   * a worker cannot start (code is then highlighted on the main thread, in short slices).
   */
  workers?: boolean;
  /** Supply your own parse worker (strict CSPs, custom bundlers); it must run `parse.worker`. */
  createParseWorker?: () => Worker;
  /** Supply your own highlight worker (strict CSPs, custom bundlers); it must run `highlight.worker`. */
  createHighlightWorker?: () => Worker;
  /**
   * Supply your own citation matching worker (strict CSPs, custom bundlers); it must run
   * `citations/matcher.worker`. Used for texts over 1 MB; without a worker they are matched on the
   * main thread in slices.
   */
  createMatchWorker?: () => Worker;
  /** Password for protected PDFs and Office files, tried before asking the user. */
  password?: string;
}

/** Everything a renderer receives from the viewer shell. */
export interface RendererProps {
  /** The file's bytes; for a remote file (see `remote`), only its first part. */
  data: Uint8Array;
  /** Set when the file stays on its server and is read in pieces (large PDFs from a URL). */
  remote?: RemoteFile;
  detection: DetectionResult;
  fileName?: string;
  /**
   * Requested zoom. Renderers with `zoom: 'native'` resolve fit modes themselves and report the
   * resulting scale through `onInfo({ scale })`; `css` renderers always get a number.
   */
  zoom: Zoom;
  /** Degrees clockwise: 0, 90, 180 or 270. */
  rotation: number;
  theme: ResolvedTheme;
  options: ViewerOptions;
  /** Report facts back to the shell (page count, current page, effective scale...). */
  onInfo?: (info: RendererInfo) => void;
  /** Paged renderers register how to jump to a page. */
  registerNavigation?: (handle: NavigationHandle | null) => void;
  /** Set when the app turned editing on: editable renderers create a session and report `editor`. */
  editing?: RendererEditing;
}

/** Viewing, editing, or (Word) suggesting changes as tracked changes. */
export type EditMode = 'view' | 'edit' | 'suggest';

/** What an editable renderer gets from the shell. */
export interface RendererEditing {
  /** Accept edits only outside `view`. */
  mode: EditMode;
  /** Pass to `createEditSession` (author, history limit). */
  sessionOptions: EditSessionOptions;
  /** Tables: what Enter does on a selected cell. */
  enterBehavior: 'edit' | 'moveDown';
}

/** An editable renderer's session, reported through `onInfo({ editor })`. */
export interface EditorHandle {
  session: EditSession<unknown, BaseOp>;
  /** Modes this format offers (default view and edit). */
  modes?: EditMode[];
  /** Tools this format offers in Editing mode (e.g. PDF: select, highlight, text, draw, image). */
  tools?: EditTool[];
  /** The active tool. */
  tool?: EditTool;
  setTool?: (tool: EditTool) => void;
}

/** Editing tools; `select` is the default one. */
export type EditTool = 'select' | 'highlight' | 'freeText' | 'ink' | 'stamp' | 'signature';

export interface RendererInfo {
  pageCount?: number;
  /** 1-based page / slide / sheet in view. */
  currentPage?: number;
  /** What a "page" is called in this document. */
  pageLabel?: 'page' | 'slide' | 'sheet';
  /** Effective scale after resolving fit modes (1 = 100%). */
  scale?: number;
  /** Bookmarks / headings / slide titles; an empty array means the document has none. */
  outline?: OutlineItem[];
  thumbnails?: ThumbnailProvider;
  /**
   * Text of every unit (PDF page) for search, when not all of them are in the DOM at once
   * (virtualized renderers). Send a new object when more text becomes available.
   */
  searchIndex?: SearchIndex;
  /**
   * The document's text for citations (as `extractText` gives it) and how it maps to the drawn
   * pages, for renderers that lay text out themselves (Word). Others use the DOM or `searchIndex`.
   */
  citationText?: CitationText;
  /**
   * Where text in the citation text is, for formats without pages (C6): lines of code and XML,
   * JSON paths. Renderers that mark their parts in the DOM (`data-citation-part`) need not.
   */
  citationLocate?: (start: number, end: number, text: string) => CitationLocation | undefined;
  /** The pages region citations can be drawn on, and their sizes (PDF, pictures, Word and PowerPoint pages). */
  regionPages?: RegionPages;
  /** The sheets cell citations can point at, and how to draw them (spreadsheets, CSV). */
  citationCells?: CitationCells;
  /** The slides and shapes slide citations can point at (decks). */
  citationSlides?: CitationSlides;
  /** An email's attachments, which `attachment` citations point into (C6). */
  citationAttachments?: CitationAttachments;
  /** What to print. Without it the viewer prints a copy of what is on screen. */
  print?: () => PrintJob | Promise<PrintJob>;
  /** The editing session, when editing is on and the renderer can edit this document. */
  editor?: EditorHandle;
}

export interface RendererDefinition {
  id: string;
  /** Document kinds this renderer handles. */
  kinds: DocKind[];
  /** Optional finer check, e.g. only some image MIME types. */
  test?: (detection: DetectionResult) => boolean;
  /** Lazy loader so each renderer becomes its own chunk. */
  load: () => Promise<{ default: ComponentType<RendererProps> }>;
  /** `native`: renderer handles zoom; `css`: the shell scales its output; `none`: no zoom controls. */
  zoom?: 'native' | 'css' | 'none';
  rotate?: boolean;
  /** Supports fit-width / fit-page / actual-size zoom modes. */
  fit?: boolean;
  /**
   * Text can be found with the search bar, and cited (default true). A function decides per viewer
   * options (HTML pages: only without scripts).
   */
  search?: boolean | ((options: ViewerOptions) => boolean);
  /**
   * Reports its own text for citations (`onInfo({ citationText })`); the viewer waits for it instead
   * of reading the text as drawn. Defaults to false.
   */
  ownText?: boolean;
  /** Higher wins when several renderers match. Defaults to 0. */
  priority?: number;
}
