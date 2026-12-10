import { arr, clampQuote, Collector, hasText, isObject, shownSource, str, type AdapterOptions, type AdapterResult, type SourceOptions } from './common';

/**
 * OpenAI file search citations (CIT-26).
 *
 * The Responses API marks cited files with `file_citation` annotations on `output_text` parts:
 * `{ type, file_id, filename, index }`. `index` is documented both as a position in the answer and
 * as a position in the file, so it is never used to find the passage. The passage comes from the
 * retrieved chunks instead, which the response carries when the request asks for them:
 * `include: ['file_search_call.results']` adds `results: [{ file_id, filename, score, text }]` to
 * each `file_search_call` output item.
 *
 * The older Assistants API put the quote on the annotation (`file_citation: { file_id, quote }`);
 * that quote is used when present.
 *
 * Web search's `url_citation` annotations (`{ url, title, start_index, end_index }`, the indexes
 * into the answer) carry no text from the page: when `sources` lists the page with a `target`,
 * they cite that target (C4C).
 */
export interface OpenAIOptions extends AdapterOptions, SourceOptions {
  /**
   * The retrieved chunks (`file_search_call.results`). Found in the response automatically when
   * `fromOpenAI` gets the whole response; pass them when you pass annotations alone.
   */
  results?: ReadonlyArray<unknown>;
  /** The file the viewer shows. Citations of other files are skipped as `other-document`. */
  fileId?: string;
  /**
   * An annotation names a file, not a chunk. `'best'` (default) quotes the cited file's
   * highest-scoring chunk; `'all'` makes one citation for every chunk retrieved from it.
   */
  chunks?: 'best' | 'all';
}

/** What `fromOpenAI` puts in each citation's `data`. */
export interface OpenAICitationData {
  provider: 'openai';
  fileId: string;
  filename?: string;
  /** The chunk's retrieval score. */
  score?: number;
  /** The chunk was longer than a quote may be; the quote is its start. */
  truncated?: boolean;
  /** The annotations that cite this passage. */
  annotations: Record<string, unknown>[];
}

/** What `fromOpenAI` puts in the `data` of a `url_citation`'s citation. */
export interface OpenAIUrlCitationData {
  provider: 'openai';
  url: string;
  title?: string;
  annotations: Record<string, unknown>[];
}

interface Chunk {
  fileId: string;
  filename?: string;
  score?: number;
  text: string;
}

/** Annotations and retrieved chunks from a response, its output items, or a list of annotations. */
function collect(input: unknown): { annotations: unknown[]; results: unknown[] } {
  const annotations: unknown[] = [];
  const results: unknown[] = [];
  const items = isObject(input) && Array.isArray(input.output) ? input.output : arr(input);
  const visitPart = (part: unknown) => {
    if (isObject(part) && Array.isArray(part.annotations)) annotations.push(...part.annotations);
    else annotations.push(part);
  };
  for (const item of items) {
    if (isObject(item) && item.type === 'file_search_call') results.push(...arr(item.results));
    else if (isObject(item) && item.type === 'message') arr(item.content).forEach(visitPart);
    else visitPart(item);
  }
  return { annotations, results };
}

function toChunk(r: unknown): Chunk | undefined {
  if (!isObject(r)) return undefined;
  const fileId = str(r.file_id), text = str(r.text);
  if (!fileId || !hasText(text)) return undefined;
  const chunk: Chunk = { fileId, text };
  const filename = str(r.filename);
  if (filename) chunk.filename = filename;
  if (typeof r.score === 'number' && Number.isFinite(r.score)) chunk.score = r.score;
  return chunk;
}

/** Turn OpenAI `file_citation` annotations into quote citations built from the retrieved text. */
export function fromOpenAI(input: unknown, options?: OpenAIOptions): AdapterResult {
  const out = new Collector('openai', options);
  const found = collect(input);
  const results = (options?.results ? [...options.results] : found.results).map(toChunk).filter((c): c is Chunk => !!c);
  // One citation per passage: several annotations of the same file share it.
  const byPassage = new Map<string, OpenAICitationData>();

  for (const a of found.annotations) {
    if (!isObject(a)) {
      out.skip(a, 'bad-value', 'not an object');
      continue;
    }
    if (a.type === 'url_citation') {
      const url = str(a.url);
      const source = url ? shownSource(options?.sources, { url }) : undefined;
      if (!url || !source) {
        if (url && options?.sources?.length) out.skip(a, 'other-document', `url ${url}`);
        else out.skip(a, url ? 'unsupported-type' : 'bad-value', url ? 'a web page: pass it in sources when the viewer shows it' : 'no url');
        continue;
      }
      if (!source.target) {
        out.skip(a, 'no-text', 'url_citation has no text from the page: give the source a target');
        continue;
      }
      const data: OpenAIUrlCitationData = { provider: 'openai', url, annotations: [a] };
      const title = str(a.title);
      if (title) data.title = title;
      out.add(source.target, data);
      continue;
    }
    if (a.type !== 'file_citation') {
      out.skip(a, 'unsupported-type', `type ${String(a.type)}`);
      continue;
    }
    const legacy = isObject(a.file_citation) ? a.file_citation : undefined;
    const fileId = str(a.file_id) ?? str(legacy?.file_id);
    if (!fileId) {
      out.skip(a, 'bad-value', 'no file_id');
      continue;
    }
    if (options?.fileId !== undefined && fileId !== options.fileId) {
      out.skip(a, 'other-document', `file_id ${fileId}`);
      continue;
    }

    let chunks: Chunk[];
    const legacyQuote = str(legacy?.quote);
    if (hasText(legacyQuote)) chunks = [{ fileId, text: legacyQuote }];
    else {
      chunks = results.filter((c) => c.fileId === fileId);
      if (!chunks.length) {
        if (results.length) out.skip(a, 'unknown-source', `no retrieved chunk from ${fileId}`);
        else out.skip(a, 'no-text', "no retrieved text: request with include: ['file_search_call.results']");
        continue;
      }
      if (options?.chunks !== 'all') chunks = [chunks.reduce((best, c) => ((c.score ?? 0) > (best.score ?? 0) ? c : best), chunks[0]!)];
    }

    const filename = str(a.filename) ?? chunks[0]?.filename;
    for (const chunk of chunks) {
      const { quote, truncated } = clampQuote(chunk.text);
      const key = `${fileId}\u0000${quote}`;
      const seen = byPassage.get(key);
      if (seen) {
        seen.annotations.push(a);
        continue;
      }
      const data: OpenAICitationData = { provider: 'openai', fileId, annotations: [a] };
      if (filename) data.filename = filename;
      if (chunk.score !== undefined) data.score = chunk.score;
      if (truncated) data.truncated = true;
      byPassage.set(key, data);
      out.add({ type: 'quote', quote }, data);
    }
  }
  return out.result();
}
