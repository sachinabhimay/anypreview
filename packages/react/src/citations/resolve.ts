/**
 * Where citations are resolved (C1B): on the main thread in slices, or, for a text over 1 MB, in a
 * worker so the page stays responsive. Quote and character targets go to the worker; the rest
 * (pages, regions, which need the renderer) resolve here. Falls back to the main thread when a
 * worker cannot start (a Content-Security-Policy, server rendering) or with `workers: false`.
 * The viewer's one entry into citation matching: loaded only by viewers with citations.
 */
import { partLocation } from './part';
import { resolveCitations as resolveHere, type MatchText, type ResolveOptions } from './matcher';
import { MAX_CITATIONS, type Citation, type CitationLocation, type CitationResult, type CitationText } from './types';
import type { SearchIndex } from '../types';
import { WorkerClient } from '../worker-client';

/** Texts at least this long (UTF-16 code units, about 1 MB) are matched in the worker. */
export const WORKER_MIN_CHARS = 1 << 20;

export type MatchRequest =
  | { type: 'resolve'; id: number; list: Citation[]; spans: MatchText['spans']; pageCount: number; text?: string }
  | { type: 'cancel'; id: number };
export type MatchResponse = { id: number; results: CitationResult[] } | { id: number; error: { name: string; message: string } };

/** Like the matcher's `AbortError` (the worker's errors come back by name). */
function abortError(): Error {
  const e = new Error('Citation resolving was cancelled');
  e.name = 'AbortError';
  return e;
}

/** The text the worker holds, so it is sent only when it changes. */
let sent: string | undefined;

const client = new WorkerClient<MatchRequest, MatchResponse>({
  spawn: () => new Worker(new URL('./matcher.worker.ts', import.meta.url), { type: 'module' }),
  jobOf: (reply) => reply.id,
  onStopped: () => {
    sent = undefined;
  },
});

/** The results in a reply, or the matcher's error. */
function resultsOf(reply: MatchResponse): CitationResult[] {
  if (!('error' in reply)) return reply.results;
  throw reply.error.name === 'AbortError' ? abortError() : new Error(reply.error.message);
}

/** Whether a text is matched in the worker. */
export const usesWorker = (t: MatchText | undefined, workers = true) => !!t && workers && t.text.length >= WORKER_MIN_CHARS && client.usable;

/** Cell and slide targets (C3), each kind in its own chunk, loaded by documents that cite one. */
async function hosted(c: Citation, o: ResolveOptions): Promise<CitationResult> {
  const t = c.target;
  if (t?.type === 'cells') return (await import('./cells')).resolveCells(c.id, t, o.cells);
  if (t?.type === 'slide') return (await import('./slides')).resolveSlide(c.id, t, o.slides);
  if (t?.type === 'attachment') return (await import('./attachments')).resolveAttachment(c, t, o.attachments);
  return { id: c.id, status: 'unsupported', reason: 'target' };
}

/** Match `list` in the worker; `here` does it on this thread if the worker stops. */
function matchInWorker(list: Citation[], t: MatchText, pageCount: number, here: () => Promise<CitationResult[]>, signal?: AbortSignal): Promise<CitationResult[]> {
  if (signal?.aborted) return Promise.reject(abortError());
  let job = 0;
  const results = client.request(
    (id) => {
      job = id;
      const text = sent === t.text ? undefined : t.text;
      sent = t.text;
      return { type: 'resolve', id, list, spans: t.spans, pageCount, text };
    },
    resultsOf,
    here,
  );
  if (!signal) return results;
  return new Promise((resolve, reject) => {
    results.then(resolve, reject);
    signal.addEventListener(
      'abort',
      () => {
        if (!client.finish(job)) return;
        client.post({ type: 'cancel', id: job });
        reject(abortError());
      },
      { once: true },
    );
  });
}

/** Like the matcher's `resolveCitations`, with quote and character targets of large texts matched in a worker. */
export async function resolveCitations(list: Citation[], t: MatchText | undefined, opts: ResolveOptions & { workers?: boolean; createMatchWorker?: () => Worker }): Promise<CitationResult[]> {
  const options = { ...opts, hosted };
  const textual = (c: Citation) => c.target?.type === 'quote' || c.target?.type === 'chars';
  // With the app's own worker (createMatchWorker: strict CSPs, custom bundlers), else the bundled one (C1E).
  if (!t || !usesWorker(t, options.workers) || !list.some(textual) || !client.start(options.createMatchWorker)) return resolveHere(list, t, options);
  // The worker takes the textual targets; the list's order is kept. Over the limit is reported here.
  const within = list.slice(0, MAX_CITATIONS);
  const remote = within.filter(textual);
  const local = within.filter((c) => !textual(c));
  const fromWorker = matchInWorker(remote, t, options.pageCount, () => resolveHere(remote, t, options), options.signal);
  const [there, here] = await Promise.all([fromWorker, local.length ? resolveHere(local, t, options) : Promise.resolve([])]);
  // Each part comes back in its own order: take them in turn by target kind.
  let r = 0;
  let h = 0;
  return list.map((c, i): CitationResult => (i >= MAX_CITATIONS ? { id: c.id, status: 'not-found', reason: 'limit' } : textual(c) ? there[r++]! : here[h++]!));
}

/** Tops are kept to this many places (fractions of the page). */
const round = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1e4) / 1e4;

/** A drawn measure differing from the top already known by less than this keeps the known one. */
export const REMEASURE_TOLERANCE = 0.01;

const isText = (r: CitationResult) => r.top !== undefined && r.start !== undefined && r.end !== undefined && r.end > r.start && !!r.page;

/**
 * How far down its page (0 to 1, the page as laid out, before the viewer's rotation) a range is
 * drawn: the top of its first box, turned back by `rotation` when the viewer turns pages.
 */
function rangeTop(range: Range, page: HTMLElement, rotation: number): number | undefined {
  const box = page.getBoundingClientRect();
  const rect = range.getBoundingClientRect();
  if (!box.height || !box.width || !rect.height) return undefined;
  const x0 = (rect.left - box.left) / box.width;
  const x1 = (rect.right - box.left) / box.width;
  const y0 = (rect.top - box.top) / box.height;
  const y1 = (rect.bottom - box.top) / box.height;
  // Back to the page as laid out: the shown page is the page turned clockwise by `rotation`.
  const q = (((Math.round(rotation / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
  return [y0, 1 - x1, 1 - y1, x0][q];
}

/**
 * Where text citations start on their page, measured on the drawn page (C5B): replaces the layout's
 * top or the matcher's estimate for text on pages that are drawn, so a region is ordered against
 * where the text really is. Pages not drawn, and pages in `skip`, keep what they had. With `tolerance`, a top is replaced only when the drawn
 * one differs by more than it (C5C: a re-measure on draw does not shuffle close calls).
 */
export function measureTops(
  results: CitationResult[],
  ranges: (start: number, end: number) => Range[],
  pageElement: (page: number) => HTMLElement | null,
  rotation = 0,
  skip?: Set<number>,
  tolerance = 0,
): CitationResult[] {
  return results.map((r) => {
    if (!isText(r) || skip?.has(r.page!)) return r;
    const page = pageElement(r.page! - 1);
    const range = page && ranges(r.start!, r.end!)[0];
    const top = page && range ? rangeTop(range, page, rotation) : undefined;
    if (top === undefined) return r;
    return Math.abs(top - r.top!) > tolerance ? { ...r, top: round(top) } : r;
  });
}

/** Pages of `results` whose text citations are all drawn now. */
function drawnPages(results: CitationResult[], ranges: (start: number, end: number) => Range[], pageElement: (page: number) => HTMLElement | null): Set<number> {
  const pages = new Map<number, boolean>();
  for (const r of results) {
    if (!isText(r) || pages.get(r.page!) === false) continue;
    pages.set(r.page!, !!pageElement(r.page! - 1) && ranges(r.start!, r.end!).length > 0);
  }
  return new Set([...pages].filter(([, drawn]) => drawn).map(([p]) => p));
}

/**
 * Measure text citations on pages drawn since the last measure (C5C), once per page: called when
 * the drawn document changes. Returns the new results when a top moved (by more than
 * `REMEASURE_TOLERANCE`), else undefined. Pages whose text is not all drawn yet wait for the next
 * call; `measured` collects the pages done.
 */
export function remeasure(results: CitationResult[], ranges: (start: number, end: number) => Range[], pageElement: (page: number) => HTMLElement | null, rotation: number, measured: Set<number>): CitationResult[] | undefined {
  const fresh = [...drawnPages(results, ranges, pageElement)].filter((p) => !measured.has(p));
  if (!fresh.length) return undefined;
  const skip = new Set(results.filter((r) => r.page && !fresh.includes(r.page)).map((r) => r.page!));
  const next = measureTops(results, ranges, pageElement, rotation, skip, REMEASURE_TOLERANCE);
  for (const p of fresh) measured.add(p);
  return next.some((r, i) => r !== results[i]) ? next : undefined;
}

/**
 * The layout's top for text at document `offset` on 0-based `page`, without drawing it (C5C): the
 * renderer's own (Word), or the search index's per page (PDF), whose offsets are in the page's text.
 */
function layoutTop(src: CitationText, index: SearchIndex | undefined): CitationText['top'] {
  if (src.top) return src.top;
  const top = index?.top;
  if (!top) return undefined;
  return (page, offset) => {
    const span = src.spans.find((s) => s.page === page && offset >= s.start && offset <= s.end);
    return span ? top(page, offset - span.start) : undefined;
  };
}

/** Text citations' tops from the layout, where it knows them (the matcher's estimate stays otherwise). */
async function layoutTops(results: CitationResult[], top: NonNullable<CitationText['top']>): Promise<CitationResult[]> {
  return Promise.all(
    results.map(async (r) => {
      if (!isText(r)) return r;
      const t = await top(r.page! - 1, r.start!);
      return t === undefined || !Number.isFinite(t) ? r : { ...r, top: round(t) };
    }),
  );
}

/**
 * Resolve the viewer's citations against its text (`null`: a document without text), then place
 * text on its page: from the layout (C5C), then measured where the page is drawn (C5B), to order
 * regions against it. `measured` collects the pages measured drawn (see `remeasure`).
 */
export async function resolveInView(
  list: Citation[],
  src: CitationText | null,
  options: ResolveOptions & {
    workers?: boolean;
    createMatchWorker?: () => Worker;
    rotation: number;
    index?: SearchIndex;
    measured?: Set<number>;
    locate?: (start: number, end: number, text: string) => CitationLocation | undefined;
  },
): Promise<CitationResult[]> {
  let res = await resolveCitations(list, src ? { text: src.text, spans: src.spans } : undefined, options);
  if (!src) return res;
  res = withLocations(res, src, options.locate);
  const top = layoutTop(src, options.index);
  if (top) res = await layoutTops(res, top);
  if (!options.regions) return res;
  const drawn = drawnPages(res, src.ranges, options.regions.element);
  for (const p of drawn) options.measured?.add(p);
  const skip = new Set(res.filter((r) => r.page && !drawn.has(r.page)).map((r) => r.page!));
  return measureTops(res, src.ranges, options.regions.element, options.rotation, skip);
}

/** Where each text citation is, for formats without pages (C6): the renderer's own terms, or the DOM's marked parts. */
export function withLocations(results: CitationResult[], src: CitationText, locate?: (start: number, end: number, text: string) => CitationLocation | undefined): CitationResult[] {
  const { partAt } = src;
  const at = locate ? (s: number, e: number) => locate(s, e, src.text) : (src.locate ?? (partAt && ((s: number) => partLocation(partAt(s)))));
  if (!at) return results;
  return results.map((r) => {
    if (r.location || r.start === undefined || r.end === undefined || !SHOWN_STATUS.has(r.status)) return r;
    const location = at(r.start, r.end);
    return location ? { ...r, location } : r;
  });
}

const SHOWN_STATUS = new Set(['found', 'approximate', 'ambiguous']);
