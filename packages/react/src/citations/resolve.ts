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

let worker: Worker | undefined;
let broken = false;
/** The text the worker holds, so it is sent only when it changes. */
let sent: string | undefined;
let nextId = 1;
const jobs = new Map<number, { resolve: (r: CitationResult[]) => void; reject: (e: Error) => void; fallback: () => void }>();

function getWorker(create?: () => Worker): Worker | undefined {
  if (broken || typeof Worker === 'undefined') return undefined;
  if (worker) return worker;
  try {
    // The app's own worker (createMatchWorker: strict CSPs, custom bundlers), else the bundled one (C1E).
    worker = create ? create() : new Worker(new URL('./matcher.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    broken = true;
    return undefined;
  }
  worker.onmessage = (e: MessageEvent<MatchResponse>) => {
    const job = jobs.get(e.data.id);
    if (!job) return;
    jobs.delete(e.data.id);
    if ('error' in e.data) {
      const err = e.data.error.name === 'AbortError' ? abortError() : new Error(e.data.error.message);
      job.reject(err);
    } else job.resolve(e.data.results);
  };
  // The worker could not load: match on the main thread from now on.
  worker.onerror = (e) => {
    e.preventDefault?.();
    broken = true;
    worker?.terminate();
    worker = undefined;
    sent = undefined;
    for (const job of jobs.values()) job.fallback();
    jobs.clear();
  };
  return worker;
}

/** Whether a text is matched in the worker. */
export const usesWorker = (t: MatchText | undefined, workers = true) => !!t && workers && t.text.length >= WORKER_MIN_CHARS && !broken && typeof Worker !== 'undefined';

/** Cell and slide targets (C3), each kind in its own chunk, loaded by documents that cite one. */
async function hosted(c: Citation, o: ResolveOptions): Promise<CitationResult> {
  const t = c.target;
  if (t?.type === 'cells') return (await import('./cells')).resolveCells(c.id, t, o.cells);
  if (t?.type === 'slide') return (await import('./slides')).resolveSlide(c.id, t, o.slides);
  if (t?.type === 'attachment') return (await import('./attachments')).resolveAttachment(c, t, o.attachments);
  return { id: c.id, status: 'unsupported', reason: 'target' };
}

/** Like the matcher's `resolveCitations`, with quote and character targets of large texts matched in a worker. */
export async function resolveCitations(list: Citation[], t: MatchText | undefined, opts: ResolveOptions & { workers?: boolean; createMatchWorker?: () => Worker }): Promise<CitationResult[]> {
  const options = { ...opts, hosted };
  const textual = (c: Citation) => c.target?.type === 'quote' || c.target?.type === 'chars';
  const w = usesWorker(t, options.workers) && list.some(textual) ? getWorker(options.createMatchWorker) : undefined;
  if (!w || !t) return resolveHere(list, t, options);
  // The worker takes the textual targets; the list's order is kept. Over the limit is reported here.
  const within = list.slice(0, MAX_CITATIONS);
  const remote = within.filter(textual);
  const local = within.filter((c) => !textual(c));
  const signal = options.signal;
  const fromWorker = new Promise<CitationResult[]>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const id = nextId++;
    const fallback = () => resolveHere(remote, t, options).then(resolve, reject);
    jobs.set(id, { resolve, reject, fallback });
    const text = sent === t.text ? undefined : t.text;
    sent = t.text;
    w.postMessage({ type: 'resolve', id, list: remote, spans: t.spans, pageCount: options.pageCount, text } satisfies MatchRequest);
    signal?.addEventListener(
      'abort',
      () => {
        if (!jobs.delete(id)) return;
        w.postMessage({ type: 'cancel', id } satisfies MatchRequest);
        reject(abortError());
      },
      { once: true },
    );
  });
  const [there, here] = await Promise.all([fromWorker, local.length ? resolveHere(local, t, options) : Promise.resolve([])]);
  // Each part comes back in its own order: take them in turn by target kind.
  let r = 0;
  let h = 0;
  return list.map((c, i): CitationResult => (i >= MAX_CITATIONS ? { id: c.id, status: 'not-found', reason: 'limit' } : textual(c) ? there[r++]! : here[h++]!));
}

/**
 * Where text citations start on their page, measured on the drawn page (C5B): replaces the
 * matcher's estimate for text on pages that are drawn, so a region is ordered against where the
 * text really is. Pages not drawn keep the estimate. Only for pages as laid out (no rotation).
 */
export function measureTops(results: CitationResult[], ranges: (start: number, end: number) => Range[], pageElement: (page: number) => HTMLElement | null): CitationResult[] {
  return results.map((r) => {
    if (r.top === undefined || r.start === undefined || r.end === undefined || r.end <= r.start || !r.page) return r;
    const page = pageElement(r.page - 1);
    const range = page && ranges(r.start, r.end)[0];
    if (!page || !range) return r;
    const box = page.getBoundingClientRect();
    const rect = range.getBoundingClientRect();
    if (!box.height || !rect.height) return r;
    return { ...r, top: Math.round(Math.min(1, Math.max(0, (rect.top - box.top) / box.height)) * 1e4) / 1e4 };
  });
}

/**
 * Resolve the viewer's citations against its text (`null`: a document without text), then measure
 * where text on drawn pages starts, to order regions against it.
 */
export async function resolveInView(
  list: Citation[],
  src: CitationText | null,
  options: ResolveOptions & { workers?: boolean; createMatchWorker?: () => Worker; rotation: number; locate?: (start: number, end: number, text: string) => CitationLocation | undefined },
): Promise<CitationResult[]> {
  const res = await resolveCitations(list, src ? { text: src.text, spans: src.spans } : undefined, options);
  const measured = src && options.regions && !options.rotation ? measureTops(res, src.ranges, options.regions.element) : res;
  return src ? withLocations(measured, src, options.locate) : measured;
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
