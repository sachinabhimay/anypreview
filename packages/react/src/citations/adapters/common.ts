import { MAX_QUOTE, type Citation, type CitationTarget } from '../types';

/**
 * Shared shapes and helpers for the provider adapters. Adapters are pure functions: plain JSON in,
 * citations out, no SDK types and no network. Anything they can't turn into a target is listed in
 * `skipped` with a reason, never dropped silently.
 */

export type SkipReason =
  /** Cites another document than the one shown (`documentIndex`, `fileId`, `uri` options). */
  | 'other-document'
  /** Points at a document, chunk or block id the response doesn't contain. */
  | 'unknown-source'
  /** Has no text to quote and no location we can use. */
  | 'no-text'
  /** A citation kind the viewer can't show (web results, search results). */
  | 'unsupported-type'
  /** Numbers that are missing, not finite, negative or out of order. */
  | 'bad-value';

export interface SkippedCitation {
  /** The provider's own item (citation, annotation, support, region or block), as given. */
  source: unknown;
  reason: SkipReason;
  /** A short explanation for logs. */
  detail?: string;
}

export interface AdapterResult {
  citations: Citation[];
  skipped: SkippedCitation[];
}

export interface AdapterOptions {
  /** Prefix for citation ids (`<prefix>-1`, `<prefix>-2`…). Defaults to the provider's name. */
  idPrefix?: string;
  /** Builds a citation's label from its 1-based number. Defaults to `[n]`. */
  label?: (n: number) => string;
}

/** Collects citations with sequential ids and labels, and skipped items with reasons. */
export class Collector {
  readonly citations: Citation[] = [];
  readonly skipped: SkippedCitation[] = [];
  private readonly prefix: string;
  private readonly label: (n: number) => string;

  constructor(provider: string, options: AdapterOptions | undefined) {
    this.prefix = options?.idPrefix ?? provider;
    this.label = options?.label ?? ((n) => `[${n}]`);
  }

  add(target: CitationTarget, data: unknown): void {
    const n = this.citations.length + 1;
    this.citations.push({ id: `${this.prefix}-${n}`, label: this.label(n), target, data });
  }

  skip(source: unknown, reason: SkipReason, detail?: string): void {
    this.skipped.push(detail ? { source, reason, detail } : { source, reason });
  }

  result(): AdapterResult {
    return { citations: this.citations, skipped: this.skipped };
  }
}

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
export const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Text worth quoting: something other than whitespace. */
export const hasText = (s: string | undefined): s is string => !!s && /\S/.test(s);

/**
 * A quote no longer than the matcher's limit. Retrieved chunks can be longer (OpenAI's default
 * chunk is 800 tokens); the start of a chunk is still a run of the document's text, so it is cut
 * at the last whitespace before the limit.
 */
export function clampQuote(text: string): { quote: string; truncated: boolean } {
  const t = text.trim();
  if (t.length <= MAX_QUOTE) return { quote: t, truncated: false };
  const cut = t.slice(0, MAX_QUOTE);
  const space = cut.search(/\s\S*$/);
  return { quote: (space > MAX_QUOTE / 2 ? cut.slice(0, space) : cut).trimEnd(), truncated: true };
}

/**
 * Slice a string by UTF-8 byte offsets, as Gemini reports them. A boundary inside a multi-byte
 * character moves to the start of that character. Returns undefined for offsets out of range.
 */
export function sliceUtf8(text: string, startByte: number, endByte: number): string | undefined {
  const bytes = new TextEncoder().encode(text);
  if (!isIndex(startByte) || !isIndex(endByte) || endByte < startByte || endByte > bytes.length) return undefined;
  // Continuation bytes are 0b10xxxxxx: step back to the character's lead byte.
  const lead = (i: number) => {
    while (i > 0 && i < bytes.length && (bytes[i]! & 0xc0) === 0x80) i--;
    return i;
  };
  return new TextDecoder().decode(bytes.subarray(lead(startByte), lead(endByte)));
}

/** The bounding box [x, y, w, h] of a flat polygon [x1, y1, x2, y2, …]. */
export function polygonBox(polygon: number[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < polygon.length; i += 2) {
    const x = polygon[i]!, y = polygon[i + 1]!;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  // Round away float noise from the subtraction (3.5 - 3.1 is 0.3999999999999999).
  const r = (n: number) => Math.round(n * 1e9) / 1e9;
  return [x0, y0, r(x1 - x0), r(y1 - y0)];
}

/**
 * A web page or search result the viewer is showing, for citations that point at one (C4C): Claude
 * `web_search_result_location` and `search_result_location`, OpenAI `url_citation`, Gemini `web`
 * chunks. Without a matching entry they are skipped (`unsupported-type`, or `other-document` when
 * the table names other sources).
 */
export interface ShownSource {
  /**
   * The page's URL (Claude `url`, OpenAI `url`, Gemini `web.uri`), or a Claude search result's
   * `source`. Compared without the fragment, `utm_*` parameters or a trailing slash.
   */
  url?: string;
  /** Claude search results: the result's `search_result_index`. */
  searchResultIndex?: number;
  /**
   * Where a citation that quotes nothing points: OpenAI `url_citation` and Gemini web chunks carry
   * no text from the page. For example `{ type: 'pages', from: 1 }`. Without it they are skipped as
   * `no-text`.
   */
  target?: CitationTarget;
}

export interface SourceOptions {
  /** The web pages or search results the viewer shows (C4C). */
  sources?: ReadonlyArray<ShownSource>;
}

/** A URL in a form two spellings of the same page share; the string itself when it isn't a URL. */
export function urlKey(url: string): string {
  const raw = url.trim();
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return raw;
  }
  u.hash = '';
  for (const k of Array.from(u.searchParams.keys())) if (k.toLowerCase().startsWith('utm_')) u.searchParams.delete(k);
  let s = u.toString();
  if (!u.search && s.endsWith('/') && u.pathname !== '/') s = s.slice(0, -1);
  return s;
}

/** The shown source a cited page or search result is, if any. */
export function shownSource(sources: ReadonlyArray<ShownSource> | undefined, cited: { url?: string; index?: number }): ShownSource | undefined {
  if (!sources) return undefined;
  const key = cited.url !== undefined ? urlKey(cited.url) : undefined;
  return sources.find((s) => (key !== undefined && s.url !== undefined && urlKey(s.url) === key) || (cited.index !== undefined && s.searchResultIndex === cited.index));
}
