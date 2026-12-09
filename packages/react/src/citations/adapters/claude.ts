import type { CitationTarget } from '../types';
import { arr, clampQuote, Collector, hasText, isIndex, isObject, shownSource, str, type AdapterOptions, type AdapterResult, type SourceOptions } from './common';

/**
 * Claude citations (CIT-25): the `citations` arrays on the text blocks of a Messages API response,
 * when the request's `document` blocks had `citations: { enabled: true }`.
 *
 * Shapes (https://platform.claude.com/docs/en/build-with-claude/citations):
 * - `char_location`: `start_char_index` and `end_char_index`, 0-based, end exclusive, into the
 *   plain text document the app sent.
 * - `page_location`: `start_page_number` and `end_page_number`, 1-based, end exclusive (PDF).
 * - `content_block_location`: `start_block_index` and `end_block_index`, 0-based, end exclusive,
 *   into the custom content document's blocks.
 * Each one also has `cited_text`, `document_index` and `document_title`.
 *
 * Search results and web search results (`search_result_location`, `web_search_result_location`)
 * become quotes of `cited_text` when `sources` says the viewer shows that result or page (C4C).
 */
export interface ClaudeOptions extends AdapterOptions, SourceOptions {
  /**
   * Which of the request's documents the viewer shows (0-based `document_index`). Citations of
   * other documents are skipped as `other-document`. Leave out to keep every citation.
   */
  documentIndex?: number | number[];
  /**
   * How to map `char_location`:
   * - `'both'` (default): the character offsets with `cited_text` as their quote. The offsets are
   *   used when the text there matches `cited_text`, and `cited_text` is matched otherwise, so it
   *   works whatever text the app sent Claude and is exact when that was `extractText()`'s text.
   * - `'quote'`: a quote of `cited_text` only.
   * - `'chars'`: the character offsets only. Only right when the app sent Claude exactly the text
   *   `extractText()` returns for this document.
   */
  charLocation?: 'both' | 'quote' | 'chars';
  /**
   * For `content_block_location`: the 1-based page each content block of the document is on
   * (index = block index). Gives the quote a page hint; with no `cited_text`, the citation becomes
   * that page range.
   */
  blockPages?: ReadonlyArray<number | undefined>;
}

/** What `fromClaude` puts in each citation's `data`. */
export interface ClaudeCitationData {
  provider: 'claude';
  /** The text block the citation supports: the claim. */
  claim?: string;
  documentIndex?: number;
  documentTitle?: string;
  /** Web search results: the page's URL; search results: the result's `source`. */
  url?: string;
  /** Search results: `search_result_index`. */
  searchResultIndex?: number;
  /** The citation as Claude sent it. */
  citation: Record<string, unknown>;
}

/** Text blocks from `message.content`, or the message itself. */
function textBlocks(input: unknown): Record<string, unknown>[] {
  const content = isObject(input) && Array.isArray(input.content) ? input.content : arr(input);
  return content.filter((b): b is Record<string, unknown> => isObject(b) && b.type === 'text');
}

/** Turn a Claude response's citations into AnyPreview citations. Pass `message` or `message.content`. */
export function fromClaude(content: unknown, options?: ClaudeOptions): AdapterResult {
  const out = new Collector('claude', options);
  const docs = options?.documentIndex;
  const wanted = docs === undefined ? undefined : new Set(Array.isArray(docs) ? docs : [docs]);

  for (const block of textBlocks(content)) {
    const claim = str(block.text);
    for (const c of arr(block.citations)) {
      if (!isObject(c)) {
        out.skip(c, 'bad-value', 'not an object');
        continue;
      }
      const documentIndex = isIndex(c.document_index) ? c.document_index : undefined;
      const data: ClaudeCitationData = { provider: 'claude', citation: c };
      if (hasText(claim)) data.claim = claim;
      if (documentIndex !== undefined) data.documentIndex = documentIndex;
      const title = str(c.document_title);
      if (title) data.documentTitle = title;

      if (c.type === 'search_result_location' || c.type === 'web_search_result_location') {
        const web = c.type === 'web_search_result_location';
        const url = str(web ? c.url : c.source);
        const index = !web && isIndex(c.search_result_index) ? c.search_result_index : undefined;
        if (url) data.url = url;
        if (index !== undefined) data.searchResultIndex = index;
        const source = shownSource(options?.sources, { url, index });
        if (!source) {
          if (options?.sources?.length) out.skip(c, 'other-document', `${c.type} ${url ?? String(index)}`);
          else out.skip(c, 'unsupported-type', `${c.type} points at a search result, not a document: pass it in sources when the viewer shows it`);
          continue;
        }
        const cited = str(c.cited_text);
        if (hasText(cited)) out.add({ type: 'quote', quote: clampQuote(cited).quote }, data);
        else if (source.target) out.add(source.target, data);
        else out.skip(c, 'no-text', 'no cited_text');
        continue;
      }
      if (wanted && (documentIndex === undefined || !wanted.has(documentIndex))) {
        out.skip(c, 'other-document', `document_index ${String(c.document_index)}`);
        continue;
      }
      const target = claudeTarget(c, options);
      if (typeof target === 'string') out.skip(c, target === 'unknown' ? 'unsupported-type' : target, target === 'unknown' ? `type ${String(c.type)}` : undefined);
      else out.add(target, data);
    }
  }
  return out.result();
}

function claudeTarget(c: Record<string, unknown>, options: ClaudeOptions | undefined): CitationTarget | 'no-text' | 'bad-value' | 'unknown' {
  const cited = str(c.cited_text);
  const quote = hasText(cited) ? clampQuote(cited).quote : undefined;
  switch (c.type) {
    case 'page_location': {
      const start = c.start_page_number, end = c.end_page_number;
      if (!isIndex(start) || start < 1) return 'bad-value';
      // The end is exclusive; a missing or equal end means the one page.
      const last = isIndex(end) && end > start ? end - 1 : start;
      if (quote) return last > start ? { type: 'quote', quote, page: start, pageEnd: last } : { type: 'quote', quote, page: start };
      return last > start ? { type: 'pages', from: start, to: last } : { type: 'pages', from: start };
    }
    case 'char_location': {
      const start = c.start_char_index, end = c.end_char_index;
      const offsets = isIndex(start) && isIndex(end) && end > start;
      const mode = options?.charLocation ?? 'both';
      if (mode === 'chars' && offsets) return { type: 'chars', start, end };
      if (mode === 'both' && offsets && quote) return { type: 'chars', start, end, quote };
      if (quote) return { type: 'quote', quote };
      // No text to quote: the offsets are all there is.
      return offsets ? { type: 'chars', start, end } : hasText(cited) ? 'bad-value' : 'no-text';
    }
    case 'content_block_location': {
      const start = c.start_block_index, end = c.end_block_index;
      if (!isIndex(start)) return 'bad-value';
      const lastBlock = isIndex(end) && end > start ? end - 1 : start;
      // The pages of the cited blocks that the table knows.
      const known: number[] = [];
      for (let b = start; b <= lastBlock; b++) {
        const p = options?.blockPages?.[b];
        if (isIndex(p) && p >= 1) known.push(p);
      }
      const first = known.length ? Math.min(...known) : undefined, hi = known.length ? Math.max(...known) : undefined;
      if (first === undefined || hi === undefined) return quote ? { type: 'quote', quote } : 'no-text';
      if (quote) return hi > first ? { type: 'quote', quote, page: first, pageEnd: hi } : { type: 'quote', quote, page: first };
      return hi > first ? { type: 'pages', from: first, to: hi } : { type: 'pages', from: first };
    }
    default:
      return 'unknown';
  }
}

