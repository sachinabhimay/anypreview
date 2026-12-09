import type { QuoteTarget } from '../types';
import { arr, clampQuote, Collector, hasText, isIndex, isObject, shownSource, sliceUtf8, str, type AdapterOptions, type AdapterResult, type SourceOptions } from './common';

/**
 * Gemini grounding (CIT-26): `groundingMetadata` from a Gemini or Vertex AI response grounded on
 * documents (RAG Engine, Vertex AI Search, the File Search tool).
 *
 * - `groundingChunks[i].retrievedContext` holds the retrieved passage: `text` (or `ragChunk.text`),
 *   `uri`, `title`, and for RAG Engine `ragChunk.pageSpan` (`firstPage`, `lastPage`).
 * - `groundingSupports[j]` ties a `segment` of the *answer* to the chunks behind it
 *   (`groundingChunkIndices`). The segment's `startIndex` and `endIndex` are UTF-8 byte offsets
 *   into the answer, not character offsets, and never offsets into the document.
 *
 * Each cited chunk becomes one quote citation; the answer segments that cite it become its claims.
 *
 * Grounding with Google Search gives `web` chunks (`{ uri, title }`) with no text from the page:
 * when `sources` lists the page with a `target`, they cite that target (C4C).
 */
export interface GeminiOptions extends AdapterOptions, SourceOptions {
  /** The document the viewer shows, by `retrievedContext.uri`. Other chunks are skipped as `other-document`. */
  uri?: string | ((uri: string) => boolean);
  /**
   * The answer text of the part the supports refer to. Used to read a segment's claim from its
   * byte offsets when the segment has no `text`.
   */
  responseText?: string;
  /** With a whole response: which candidate to read. Default 0. */
  candidate?: number;
}

/** What `fromGemini` puts in each citation's `data`. */
export interface GeminiCitationData {
  provider: 'gemini';
  /** Index into `groundingChunks`. */
  chunkIndex: number;
  uri?: string;
  title?: string;
  /** The answer segments that cite this chunk. */
  claims: string[];
  /** Their confidence scores, where Gemini gave them. */
  confidence: number[];
  truncated?: boolean;
}

function metadata(input: unknown, candidate: number): Record<string, unknown> | undefined {
  if (!isObject(input)) return undefined;
  if (Array.isArray(input.candidates)) return metadata(input.candidates[candidate], 0);
  if (isObject(input.groundingMetadata)) return input.groundingMetadata;
  return input;
}

/** Turn Gemini grounding metadata into quote citations built from the retrieved text. */
export function fromGemini(groundingMetadata: unknown, options?: GeminiOptions): AdapterResult {
  const out = new Collector('gemini', options);
  const meta = metadata(groundingMetadata, options?.candidate ?? 0);
  const chunks = arr(meta?.groundingChunks);
  const supports = arr(meta?.groundingSupports);
  const uriOk = (uri: string | undefined) => {
    const want = options?.uri;
    if (want === undefined) return true;
    return uri !== undefined && (typeof want === 'string' ? uri === want : want(uri));
  };

  // Which chunks are cited, in order of first citation, with the claims that cite them.
  const cited = new Map<number, { claims: string[]; confidence: number[] }>();
  const cite = (i: number) => {
    let c = cited.get(i);
    if (!c) cited.set(i, (c = { claims: [], confidence: [] }));
    return c;
  };
  for (const s of supports) {
    if (!isObject(s)) {
      out.skip(s, 'bad-value', 'not an object');
      continue;
    }
    const seg = isObject(s.segment) ? s.segment : {};
    // proto3 JSON leaves out zero values, so a missing startIndex is 0.
    const claim = str(seg.text) ?? (options?.responseText !== undefined ? sliceUtf8(options.responseText, isIndex(seg.startIndex) ? seg.startIndex : 0, seg.endIndex as number) : undefined);
    const scores = arr(s.confidenceScores);
    arr(s.groundingChunkIndices).forEach((i, k) => {
      if (!isIndex(i) || i >= chunks.length) {
        out.skip(s, 'unknown-source', `groundingChunkIndices has ${String(i)}, there are ${chunks.length} chunks`);
        return;
      }
      const c = cite(i);
      if (hasText(claim) && !c.claims.includes(claim)) c.claims.push(claim);
      const score = scores[k];
      if (typeof score === 'number' && Number.isFinite(score)) c.confidence.push(score);
    });
  }
  // Grounding with no supports (some tools only list chunks): cite every chunk.
  if (!supports.length) chunks.forEach((_, i) => cite(i));

  for (const [i, { claims, confidence }] of cited) {
    const chunk = chunks[i];
    if (!isObject(chunk)) {
      out.skip(chunk, 'bad-value', `chunk ${i} is not an object`);
      continue;
    }
    const ctx = isObject(chunk.retrievedContext) ? chunk.retrievedContext : undefined;
    if (!ctx && isObject(chunk.web)) {
      const uri = str(chunk.web.uri);
      const source = uri ? shownSource(options?.sources, { url: uri }) : undefined;
      if (!source) {
        if (uri && options?.sources?.length) out.skip(chunk, 'other-document', `web ${uri}`);
        else out.skip(chunk, 'unsupported-type', 'a web result: pass it in sources when the viewer shows it');
      } else if (!source.target) out.skip(chunk, 'no-text', 'a web chunk has no text from the page: give the source a target');
      else {
        const data: GeminiCitationData = { provider: 'gemini', chunkIndex: i, claims, confidence };
        if (uri) data.uri = uri;
        const title = str(chunk.web.title);
        if (title) data.title = title;
        out.add(source.target, data);
      }
      continue;
    }
    if (!ctx) {
      out.skip(chunk, 'unsupported-type', 'not a retrieved document');
      continue;
    }
    const uri = str(ctx.uri);
    if (!uriOk(uri)) {
      out.skip(chunk, 'other-document', `uri ${uri ?? '(none)'}`);
      continue;
    }
    const rag = isObject(ctx.ragChunk) ? ctx.ragChunk : undefined;
    const text = str(ctx.text) ?? str(rag?.text);
    if (!hasText(text)) {
      out.skip(chunk, 'no-text', `chunk ${i} has no retrieved text`);
      continue;
    }
    const { quote, truncated } = clampQuote(text);
    const target: QuoteTarget = { type: 'quote', quote };
    const span = isObject(rag?.pageSpan) ? rag.pageSpan : undefined;
    if (span && isIndex(span.firstPage) && span.firstPage >= 1) {
      target.page = span.firstPage;
      if (isIndex(span.lastPage) && span.lastPage > span.firstPage) target.pageEnd = span.lastPage;
    }
    const data: GeminiCitationData = { provider: 'gemini', chunkIndex: i, claims, confidence };
    if (uri) data.uri = uri;
    const title = str(ctx.title);
    if (title) data.title = title;
    if (truncated) data.truncated = true;
    out.add(target, data);
  }
  return out.result();
}
