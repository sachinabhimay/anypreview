/**
 * Citations: places in the document an answer came from (see docs/specs/citations.spec.md). One
 * shape for every format; `target` says where a citation points.
 */

/** Quoted text. Works in every format with text. */
export interface QuoteTarget {
  type: 'quote';
  /** The cited text. Matched after normalising whitespace, quotes, dashes, hyphenation and case. */
  quote: string;
  /** Text just before the quote, to choose between several matches. */
  prefix?: string;
  /** Text just after the quote, to choose between several matches. */
  suffix?: string;
  /** 1-based page, slide or sheet to look on first. */
  page?: number;
  /** Last page of the hint (inclusive); defaults to `page`. */
  pageEnd?: number;
}

/**
 * Character offsets into the text `extractText()` returns: [start, end). With `quote`, the offsets
 * are trusted only when the text there matches the quote (after normalising); otherwise the quote
 * is matched instead (offsets into text the app sent a model are often not into this text).
 */
export interface CharsTarget {
  type: 'chars';
  start: number;
  end: number;
  /** The text expected at the offsets, matched instead when they point elsewhere. */
  quote?: string;
}

/** A whole page range (1-based, inclusive). */
export interface PagesTarget {
  type: 'pages';
  from: number;
  to?: number;
}

/**
 * A box or polygon on a page or picture (PDF, images, TIFF, Word and PowerPoint pages).
 * `origin` defaults to `bottom-left` for `pt` on PDF (PDF coordinates) and `top-left` otherwise.
 */
export interface RegionTarget {
  type: 'region';
  /** 1-based page, slide or picture page (1 for a single picture). */
  page: number;
  /** `[x, y, width, height]`. */
  box?: [x: number, y: number, w: number, h: number];
  /** Flat `[x1, y1, x2, y2, …]`, at least three points. */
  polygon?: number[];
  units: 'fraction' | 'pt' | 'px' | 'in';
  origin?: 'top-left' | 'bottom-left';
}

/**
 * Spreadsheet cells (Excel, ODS, CSV and TSV).
 * - `sheet`: the sheet's name, or its 1-based place among the sheet tabs shown (hidden sheets are
 *   not counted). A CSV file has one sheet: any name, or 1.
 * - `range`: `B2`, `A1:C5`, whole columns `C:E`, whole rows `3:5`, several areas `A1,C3:D4`, a
 *   sheet-qualified reference `'Q1 data'!B2:B9` (its sheet wins over `sheet`), or a defined name,
 *   workbook- or sheet-scoped (`Totals`, `Data!LocalName`).
 */
export interface CellsTarget {
  type: 'cells';
  sheet: string | number;
  range: string;
}

/**
 * A slide (1-based), optionally one shape on it: by name (`"Title 1"`, case-insensitive) or id
 * (`"4"`, the shape's id in the file; a SmartArt shape's `modelId` GUID, braces optional) as a
 * string, or by 0-based place among the slide's own shapes (master and layout decorations are not
 * counted) as a number. Group and diagram members are found by name or id only.
 */
export interface SlideTarget {
  type: 'slide';
  slide: number;
  shape?: string | number;
}

/** A block of cells: 0-based rows and columns, inclusive. */
export interface CitationCellRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

/** One sheet's part of a cell citation over several sheets. */
export interface CitationSheetCells {
  /** 1-based sheet, as `page`. */
  page: number;
  /** The sheet's name. */
  name: string;
  cells: CitationCellRange[];
}

/**
 * Somewhere in an email's attachment (C6): the email opens it in its nested viewer, which resolves
 * and shows `target` as it would in a document of its own.
 */
export interface AttachmentTarget {
  type: 'attachment';
  /** The attachment's file name (case-insensitive), or its 0-based place among the attachments listed. */
  attachment: string | number;
  /** Where in the attachment: any target its format supports. */
  target: Exclude<CitationTarget, AttachmentTarget>;
}

export type CitationTarget = QuoteTarget | CharsTarget | PagesTarget | RegionTarget | CellsTarget | SlideTarget | AttachmentTarget;

export interface Citation {
  id: string;
  /** Short text for lists and tooltips (e.g. "[2]" or the claim it supports). Shown as plain text. */
  label?: string;
  target: CitationTarget;
  /** App data handed back in events (e.g. the message id). */
  data?: unknown;
}

/**
 * - `pending`: the document's text is not ready yet
 * - `found`: shown where it was found
 * - `approximate`: found with small differences (typos, changed characters)
 * - `ambiguous`: found in several places; the first on the hinted page (or in the document) is shown
 * - `not-found`: not in the document, or over the limits (`reason: 'limit'`)
 * - `unsupported`: a target this format can't show
 */
export type CitationStatus = 'pending' | 'found' | 'approximate' | 'ambiguous' | 'not-found' | 'unsupported';

export interface CitationResult {
  id: string;
  status: CitationStatus;
  /** 1-based page, slide or sheet where the citation starts, and where it ends. */
  page?: number;
  pageEnd?: number;
  /** Where the cited text lies in the document's text (`extractText()` offsets): [start, end). */
  start?: number;
  end?: number;
  /** `ambiguous`, `approximate`: other pages the text was also found on. */
  alsoOn?: number[];
  /** `approximate`: how many characters differ (edit distance after normalising). */
  distance?: number;
  /** `region`: the shape drawn, clipped to the page, as flat `[x1, y1, …]` fractions of the page as shown (top-left origin). */
  region?: number[];
  /**
   * `cells`: the cells shown on the sheet (`page`), widened to whole merged areas and clipped to the
   * sheet's used range.
   */
  cells?: CitationCellRange[];
  /**
   * `cells`, a defined name with ranges on several sheets (C3D): each sheet's cells, in workbook
   * order. The first is `page` and `cells`; `pageEnd` is the last. Absent for one sheet.
   */
  sheets?: CitationSheetCells[];
  /**
   * Where it starts on its page, from the top (0) to the bottom (1): a region's top edge; for text,
   * where it is on the drawn page, or an estimate from its place in the page's text when the page
   * was not drawn. Orders citations on the same page (C5B).
   */
  top?: number;
  /** `chars` with a quote: whether the offsets (`'chars'`) or a match of the quote (`'quote'`) placed it. */
  via?: 'chars' | 'quote';
  /**
   * Where it is, in the terms of a format without pages (C6): lines of code, text and XML; a JSON
   * path; a notebook cell; the subject or body of an email, or one of its attachments.
   */
  location?: CitationLocation;
  /** Why it is `not-found` or `unsupported`. */
  reason?: 'limit' | 'out-of-range' | 'no-match' | 'no-text' | 'target' | 'invalid';
}

/**
 * Where a citation is, for formats whose places are not pages (C6). The Citations panel shows it in
 * words ("Lines 12–14", "Cell 3, output", "$.orders[0].note").
 */
export type CitationLocation =
  /** Lines of code, text or XML (1-based, inclusive); in XML, the element path where it starts (`/rss/channel/item[2]/title`). */
  | { kind: 'lines'; from: number; to: number; path?: string }
  /** A JSON value, as a path from the root (`$.orders[0].note`). */
  | { kind: 'path'; path: string }
  /** A notebook cell (1-based): its source, or its output. */
  | { kind: 'cell'; cell: number; output?: boolean }
  /** The subject or body of an email. */
  | { kind: 'email'; part: 'subject' | 'body' }
  /** An email attachment, and where the citation is inside it. */
  | { kind: 'attachment'; name: string; page?: number; location?: CitationLocation };

/** At most this many citations a document; later ones resolve as `not-found` with reason `limit`. */
export const MAX_CITATIONS = 1000;
/** At most this many characters a quote. */
export const MAX_QUOTE = 4000;

/**
 * A document's text for citations, as `extractText()` gives it, and how it maps to what is drawn.
 * The viewer builds one from the DOM or the search index; renderers with their own layout (Word)
 * report one through `onInfo({ citationText })`.
 */
export interface CitationText {
  text: string;
  /** Where each page's text lies (0-based page). A page may have several spans (Word footnotes). */
  spans: Array<{ page: number; start: number; end: number }>;
  /** The drawn parts of [start, end): ranges over text nodes. Parts not drawn are left out. */
  ranges: (start: number, end: number) => Range[];
  /** Bring the text at `offset` into view so it gets drawn. */
  reveal: (offset: number) => void;
  /** Where [start, end) is, for formats without pages (C6). */
  locate?: (start: number, end: number) => CitationLocation | undefined;
  /** The `data-citation-part` the text at `offset` is drawn in (notebook cells), read into a location by `locate`'s absence. */
  partAt?: (offset: number) => string | undefined;
  /**
   * How far down page `page` (0-based) the text at `offset` starts, from 0 (top) to 1 (bottom) of
   * the page as laid out, from the layout without drawing the page (C5C). Undefined when not known.
   */
  top?: (page: number, offset: number) => Promise<number | undefined> | number | undefined;
}
