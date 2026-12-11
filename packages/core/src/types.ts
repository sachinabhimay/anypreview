/** The document families the viewer knows how to route. */
export type DocKind =
  | 'pdf'
  | 'image'
  | 'svg'
  | 'docx'
  | 'pptx'
  | 'xlsx'
  | 'doc'
  | 'xls'
  | 'ppt'
  | 'odt'
  | 'ods'
  | 'odp'
  | 'rtf'
  | 'epub'
  | 'csv'
  | 'tsv'
  | 'html'
  | 'markdown'
  | 'json'
  | 'xml'
  | 'text'
  | 'code'
  | 'video'
  | 'audio'
  | 'zip'
  | 'notebook'
  | 'email'
  | 'unknown';

/** Which signal produced the final answer, strongest first. */
export type DetectionSource = 'override' | 'magic' | 'container' | 'mime' | 'extension' | 'content';

export interface DetectionResult {
  kind: DocKind;
  /** Best-known MIME type for the detected format. */
  mime: string;
  /** Canonical extension without the dot, e.g. "docx". */
  ext: string;
  source: DetectionSource;
  /** `certain` = structural proof, `high` = strong signal, `low` = heuristic guess. */
  confidence: 'certain' | 'high' | 'low';
  /** Password-protected Office file or encrypted PDF. */
  encrypted?: boolean;
  /**
   * For 97–2003 Office files written by an older version than the viewer reads: that version,
   * e.g. "Word 6/95", "Excel 5/95" or "PowerPoint 95".
   */
  unsupportedVersion?: string;
  /** Macro-enabled Office variant (docm, xlsm, pptm). */
  macroEnabled?: boolean;
  /** Programming language id for `code` (Shiki ids). */
  language?: string;
  /** Text encoding for text-like kinds. */
  encoding?: string;
  /** Free-form notes useful for debugging detection. */
  notes?: string[];
}

export interface DetectInput {
  /** The whole file, or at least the first ~4 KB (containers need the whole file for now). */
  bytes: Uint8Array;
  fileName?: string;
  /** MIME type reported by a server or a File object. */
  mimeType?: string;
  /** Caller override; wins over every other signal. */
  override?: DocKind;
}
