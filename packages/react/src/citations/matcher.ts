/**
 * Resolves citations against a document's text (CIT-7 to CIT-11): exact matching after
 * normalisation, prefix and suffix to choose between matches, then approximate matching (Myers'
 * bit-parallel edit distance, at most 10% of the quote). Long texts are worked through in slices
 * that yield to the browser, so the page stays responsive. Loaded only by viewers with citations.
 */
import { normalize, normalizeLong, type Normalized } from './normalize';
import type { RegionPages } from './region';
import type { CitationAttachments, CitationCells, CitationSlides } from './hosts';
import { MAX_CITATIONS, MAX_QUOTE, type CharsTarget, type Citation, type CitationResult, type QuoteTarget } from './types';

export interface MatchText {
  text: string;
  spans: Array<{ page: number; start: number; end: number }>;
}

export interface ResolveOptions {
  /** Pages, slides or sheets in the document (0 when it has none). */
  pageCount: number;
  signal?: AbortSignal;
  /** Yield to the browser after this long (ms). */
  sliceMs?: number;
  /** The pages region citations can be drawn on (renderers with pages). */
  regions?: RegionPages;
  /** The sheets cell citations can be drawn on (spreadsheets, CSV). */
  cells?: CitationCells;
  /** The slides and shapes slide citations can be drawn on (decks). */
  slides?: CitationSlides;
  /** An email's attachments (C6). */
  attachments?: CitationAttachments;
  /**
   * Resolves cell and slide targets (`citations/resolve` gives it). Passed in rather than imported
   * here, so the matcher's worker does not carry chunks it never loads.
   */
  hosted?: (c: Citation, options: ResolveOptions) => Promise<CitationResult>;
}

export class AbortError extends Error {
  constructor() {
    super('Citation resolving was cancelled');
    this.name = 'AbortError';
  }
}

/** Keeps a slice under its time budget: `tick()` yields once the budget is spent. */
class Slicer {
  private started = performance.now();
  constructor(
    readonly ms: number,
    private readonly signal?: AbortSignal,
  ) {}
  check() {
    if (this.signal?.aborted) throw new AbortError();
  }
  due() {
    return performance.now() - this.started > this.ms;
  }
  pause = async () => {
    this.check();
    await new Promise<void>((r) => setTimeout(r, 0));
    this.check();
    this.started = performance.now();
  };
  async tick() {
    if (this.due()) await this.pause();
  }
}

// ---------- the document's normalised text, cached for the last text seen ----------

let cache: { text: string; norm: Promise<Normalized>; ac: AbortController } | undefined;

/**
 * The normalised text. It is shared by the runs over the same text, so it is not cancelled with
 * the run that started it (a run cancelled for a new list would otherwise fail the next one): only
 * when a different text replaces it. Each run still stops waiting when it is cancelled.
 */
async function normalizedDoc(text: string, slicer: Slicer): Promise<Normalized> {
  if (cache?.text !== text) {
    cache?.ac.abort();
    const ac = new AbortController();
    const own = new Slicer(slicer.ms, ac.signal);
    const norm = normalizeLong(text, () => own.tick());
    const entry = { text, norm, ac };
    cache = entry;
    // A cancelled normalisation must not leave a broken entry behind.
    norm.catch(() => {
      if (cache === entry) cache = undefined;
    });
  }
  const norm = cache.norm;
  const n = await norm;
  slicer.check();
  return n;
}

/** First normalised index whose source starts at or after `src`. */
function normAt(n: Normalized, src: number): number {
  let lo = 0;
  let hi = n.from.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (n.from[mid]! < src) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ---------- approximate matching ----------

/**
 * Myers' bit-parallel approximate matching, over blocks of 32 pattern characters. Calls `hit(end,
 * distance)` for every text position where the pattern ends with at most `k` edits.
 */
async function approximate(text: string, from: number, to: number, pattern: string, k: number, slicer: Slicer, hit: (end: number, d: number) => void) {
  const m = pattern.length;
  const words = Math.ceil(m / 32);
  const peq = new Map<number, Uint32Array>();
  for (let i = 0; i < m; i++) {
    const c = pattern.charCodeAt(i);
    let v = peq.get(c);
    if (!v) peq.set(c, (v = new Uint32Array(words)));
    v[i >> 5]! |= 1 << (i & 31);
  }
  const zero = new Uint32Array(words);
  const P = new Uint32Array(words).fill(0xffffffff);
  const M = new Uint32Array(words);
  const lastHigh = 1 << ((m - 1) & 31);
  let score = m;
  for (let j = from; j < to; j++) {
    if ((j & 4095) === 0) await slicer.tick();
    const eqs = peq.get(text.charCodeAt(j)) ?? zero;
    // `hin`: the horizontal delta carried into each block (0 into the first: a match may start anywhere).
    let hin = 0;
    for (let w = 0; w < words; w++) {
      const high = w === words - 1 ? lastHigh : 0x80000000;
      const pv = P[w]!;
      const mv = M[w]!;
      const hinNeg = hin < 0 ? 1 : 0;
      let eq = eqs[w]!;
      const xv = eq | mv;
      eq |= hinNeg;
      const xh = ((((eq & pv) + pv) >>> 0) ^ pv) | eq;
      let ph = mv | ~(xh | pv);
      let mh = pv & xh;
      const hout = ph & high ? 1 : mh & high ? -1 : 0;
      ph = (ph << 1) | (hin > 0 ? 1 : 0);
      mh = (mh << 1) | hinNeg;
      P[w] = mh | ~(xv | ph);
      M[w] = ph & xv;
      hin = hout;
    }
    score += hin;
    if (score <= k) hit(j + 1, score);
  }
}

/**
 * Edit distance and start of the best match of `pattern` ending exactly at `end`, with at most `k`
 * edits. A DP over the pattern reversed and the text before `end`, kept to the band of cells within
 * `k` of the diagonal (any cell further out costs more than `k`): O(m·k) rather than O(m²), and it
 * yields every few rows, so a 4,000-character quote never holds the thread for long.
 */
async function matchStart(text: string, end: number, pattern: string, k: number, slicer: Slicer): Promise<{ start: number; d: number }> {
  const m = pattern.length;
  const n = Math.min(end, m + k);
  const OUT = k + 1;
  let prev = new Int32Array(m + 2);
  let cur = new Int32Array(m + 2);
  // D[i][j]: edits between the last i pattern characters and the j text characters before `end`.
  for (let i = 0; i <= m + 1; i++) prev[i] = i <= k ? i : OUT;
  let best = { start: end, d: m <= k ? m : OUT };
  for (let j = 1; j <= n; j++) {
    if ((j & 63) === 0) await slicer.tick();
    const tc = text.charCodeAt(end - j);
    const lo = Math.max(1, j - k);
    const hi = Math.min(m, j + k);
    cur[0] = j <= k ? j : OUT;
    cur[lo - 1] = lo === 1 ? cur[0]! : OUT;
    for (let i = lo; i <= hi; i++) {
      const cost = pattern.charCodeAt(m - i) === tc ? 0 : 1;
      const v = Math.min(prev[i - 1]! + cost, prev[i]! + 1, cur[i - 1]! + 1);
      cur[i] = v > OUT ? OUT : v;
    }
    // The next row reads one cell further right: outside the band.
    cur[hi + 1] = OUT;
    if (hi === m) {
      const d = cur[m]!;
      if (d < best.d || (d === best.d && Math.abs(j - m) < Math.abs(end - best.start - m))) best = { start: end - j, d };
    }
    [prev, cur] = [cur, prev];
  }
  return best;
}

// ---------- choosing between matches ----------

interface Candidate {
  start: number;
  end: number;
  d: number;
}

/** How many characters of `a`'s end and `b`'s end agree. */
function commonSuffix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i;
}
function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

function contextScore(doc: string, c: Candidate, prefix: string, suffix: string): number {
  let s = 0;
  if (prefix) s += commonSuffix(doc.slice(Math.max(0, c.start - prefix.length - 1), c.start).trimEnd(), prefix);
  if (suffix) s += commonPrefix(doc.slice(c.end, c.end + suffix.length + 1).trimStart(), suffix);
  return s;
}

// ---------- resolving ----------

function pageAt(spans: MatchText['spans'], offset: number): number | undefined {
  let best: number | undefined;
  for (const s of spans) if (offset >= s.start && offset <= s.end && (best === undefined || s.page < best)) best = s.page;
  if (best !== undefined) return best;
  // Between spans (a separator): the page of the next span.
  let next: { page: number; start: number } | undefined;
  for (const s of spans) if (s.start > offset && (!next || s.start < next.start)) next = s;
  return next?.page;
}

/** How far into its page's text `offset` is (0 to 1): where it starts on the page, as an estimate. */
function topAt(spans: MatchText['spans'], page: number, offset: number): number {
  let total = 0;
  let before = 0;
  for (const s of spans) {
    if (s.page !== page) continue;
    total += s.end - s.start;
    if (s.end <= offset) before += s.end - s.start;
    else if (s.start < offset) before += offset - s.start;
  }
  return total ? Math.round((before / total) * 1e4) / 1e4 : 0;
}

function located(t: MatchText, id: string, status: CitationResult['status'], start: number, end: number, extra: Partial<CitationResult> = {}): CitationResult {
  const p = pageAt(t.spans, start);
  const pe = pageAt(t.spans, Math.max(start, end - 1));
  return { id, status, start, end, page: p === undefined ? undefined : p + 1, pageEnd: pe === undefined ? undefined : pe + 1, ...(p === undefined ? {} : { top: topAt(t.spans, p, start) }), ...extra };
}

/**
 * `near`: an offset the quote is expected around (a `chars` target's start). Among matches that are
 * otherwise equally good, the closest to it is shown.
 */
async function resolveQuote(id: string, target: QuoteTarget, t: MatchText, doc: Normalized, pageCount: number, slicer: Slicer, near?: number): Promise<CitationResult> {
  if (typeof target.quote !== 'string' || target.quote.length > MAX_QUOTE) return { id, status: 'not-found', reason: 'limit' };
  const q = normalize(target.quote).text;
  if (!q) return { id, status: 'not-found', reason: 'no-match' };
  const prefix = normalize(target.prefix ?? '').text.slice(-64);
  const suffix = normalize(target.suffix ?? '').text.slice(0, 64);
  const text = doc.text;

  // The hinted pages, in normalised offsets; a hint out of range is ignored.
  const first = target.page;
  const last = target.pageEnd ?? first;
  let hint: [number, number] | undefined;
  if (first !== undefined && Number.isInteger(first) && first >= 1 && first <= Math.max(pageCount, 1)) {
    const lastPage = Math.max(first, Math.min(last ?? first, Math.max(pageCount, first)));
    const spans = t.spans.filter((s) => s.page + 1 >= first && s.page + 1 <= lastPage);
    if (spans.length) hint = [normAt(doc, Math.min(...spans.map((s) => s.start))), normAt(doc, Math.max(...spans.map((s) => s.end)))];
  }
  const toSource = (c: Candidate): [number, number] => [doc.from[c.start]!, doc.to[c.end - 1]!];

  const pick = (list: Candidate[], approx: boolean): CitationResult => {
    let best = list;
    if (list.length > 1 && (prefix || suffix)) {
      const scores = list.map((c) => contextScore(text, c, prefix, suffix));
      const top = Math.max(...scores);
      best = list.filter((_, i) => scores[i] === top);
    }
    if (approx && best.length > 1) {
      const d = Math.min(...best.map((c) => c.d));
      best = best.filter((c) => c.d === d);
    }
    const chosen = near === undefined ? best[0]! : best.reduce((a, c) => (Math.abs(toSource(c)[0] - near) < Math.abs(toSource(a)[0] - near) ? c : a), best[0]!);
    const [s, e] = toSource(chosen);
    const others = best.filter((c) => c !== chosen).map((c) => pageAt(t.spans, toSource(c)[0]));
    const alsoOn = [...new Set(others.filter((p): p is number => p !== undefined).map((p) => p + 1))];
    const status = approx ? 'approximate' : best.length > 1 ? 'ambiguous' : 'found';
    return located(t, id, status, s, e, { ...(alsoOn.length ? { alsoOn } : {}), ...(approx ? { distance: chosen.d } : {}) });
  };

  // Exact: hinted pages first (a quote may run on past their end), then the whole document.
  const exact = async (from: number, to: number): Promise<Candidate[]> => {
    const out: Candidate[] = [];
    for (let i = text.indexOf(q, from); i >= 0 && i < to && out.length < 1000; i = text.indexOf(q, i + 1)) {
      out.push({ start: i, end: i + q.length, d: 0 });
      await slicer.tick();
    }
    return out;
  };
  if (hint) {
    const found = await exact(hint[0], hint[1]);
    if (found.length) return pick(found, false);
  }
  const all = await exact(0, text.length);
  if (all.length) return pick(all, false);

  // Approximately: at most 10% of the quote's characters differ.
  const approximateMatch = async (q: string): Promise<CitationResult> => {
    const k = Math.floor(q.length / 10);
    if (k < 1) return { id, status: 'not-found', reason: 'no-match' };
    const approx = async (from: number, to: number): Promise<Candidate[]> => {
      // Best end in each run of hits (hits within a quote's length belong to one place).
      const ends: Array<{ end: number; d: number }> = [];
      await approximate(text, from, Math.min(text.length, to), q, k, slicer, (end, d) => {
        const last = ends[ends.length - 1];
        if (last && end - last.end < q.length) {
          if (d < last.d) Object.assign(last, { end, d });
        } else if (ends.length < 1000) ends.push({ end, d });
      });
      const out: Candidate[] = [];
      for (const { end } of ends) {
        const { start, d } = await matchStart(text, end, q, k, slicer);
        if (d <= k) out.push({ start, end, d });
      }
      return out;
    };
    if (hint) {
      const found = await approx(Math.max(0, hint[0] - q.length - k), hint[1] + q.length + k);
      const inHint = found.filter((c) => c.start >= hint[0] - k && c.start < hint[1]);
      if (inHint.length) return pick(inHint, true);
    }
    const found = await approx(0, text.length);
    if (found.length) return pick(found, true);
    return { id, status: 'not-found', reason: 'no-match' };
  };

  // As quoted, not as written (C6): wrapped in quote marks, or cut short with an ellipsis at
  // either end or in the middle ("…", "...", "[…]"). The parts are found in order, close together.
  const parts = quoteParts(q);
  if (parts.join(' ') !== q) {
    const inOrder = async (from: number, to: number): Promise<Candidate[]> => {
      const out: Candidate[] = [];
      const head = parts[0]!;
      const gap = Math.max(400, q.length * 4);
      for (let i = text.indexOf(head, from); i >= 0 && i < to && out.length < 1000; i = text.indexOf(head, i + 1)) {
        let end = i + head.length;
        for (let p = 1; p < parts.length && end >= 0; p++) {
          const at = text.indexOf(parts[p]!, end);
          end = at >= 0 && at - end <= gap ? at + parts[p]!.length : -1;
        }
        if (end >= 0) out.push({ start: i, end, d: 0 });
        await slicer.tick();
      }
      return out;
    };
    if (hint) {
      const found = await inOrder(hint[0], hint[1]);
      if (found.length) return pick(found, false);
    }
    const found = await inOrder(0, text.length);
    if (found.length) return pick(found, false);
  }
  // Approximately, the longest part when the quote was cut in pieces.
  const longest = parts.reduce((a, b) => (b.length > a.length ? b : a), '');
  return approximateMatch(longest || q);

}

/**
 * The pieces of a quote as a model quotes it: without quote marks around the whole of it, split at
 * ellipses ("...", "…" and "[...]" after normalising). Pieces are never empty; a quote that is all
 * ellipsis keeps its text.
 */
export function quoteParts(q: string): string[] {
  let s = q;
  const wrap = s[0];
  if (s.length > 2 && (wrap === '"' || wrap === "'") && s[s.length - 1] === wrap) s = s.slice(1, -1).trim();
  // Without regexes (no backtracking on long runs of brackets): "[" or "(" before an ellipsis and
  // "]" or ")" after it go with it.
  const parts = s
    .split('...')
    .map((p) => {
      let a = 0;
      let b = p.length;
      while (a < b && ' ]).'.includes(p[a]!)) a++;
      while (b > a && ' [('.includes(p[b - 1]!)) b--;
      return p.slice(a, b);
    })
    .filter(Boolean);
  return parts.length ? parts : [q];
}

/**
 * Character offsets (CIT-11). With a quote (C4B), the offsets are used when the text there matches
 * the quote after normalising; otherwise the quote is matched, nearest the offsets when it is found
 * in several places. `via` says which placed it.
 */
async function resolveChars(id: string, target: CharsTarget, t: MatchText, docOf: (t: MatchText) => Promise<Normalized>, pageCount: number, slicer: Slicer): Promise<CitationResult> {
  const { start, end } = target;
  const valid = Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= t.text.length;
  const quote = typeof target.quote === 'string' && target.quote.length <= MAX_QUOTE ? normalize(target.quote).text : '';
  if (!quote) return valid ? located(t, id, 'found', start, end) : { id, status: 'not-found', reason: 'out-of-range' };
  if (valid && normalize(t.text.slice(start, end)).text === quote) return located(t, id, 'found', start, end, { via: 'chars' });
  const r = await resolveQuote(id, { type: 'quote', quote: target.quote! }, t, await docOf(t), pageCount, slicer, Number.isInteger(start) ? start : undefined);
  return { ...r, via: 'quote' };
}

/**
 * Resolve every citation against the document text. `t` is undefined for documents without text
 * (images, media): text targets then resolve as `unsupported`.
 */
export async function resolveCitations(list: Citation[], t: MatchText | undefined, options: ResolveOptions): Promise<CitationResult[]> {
  const slicer = new Slicer(options.sliceMs ?? 12, options.signal);
  // Normalised once, when the first target needs it.
  let norm: Normalized | undefined;
  const docOf = async (m: MatchText) => (norm ??= await normalizedDoc(m.text, slicer));
  const out: CitationResult[] = [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i]!;
    slicer.check();
    if (i >= MAX_CITATIONS) {
      out.push({ id: c.id, status: 'not-found', reason: 'limit' });
      continue;
    }
    const target = c.target;
    switch (target?.type) {
      case 'quote':
        out.push(t ? await resolveQuote(c.id, target, t, await docOf(t), options.pageCount, slicer) : { id: c.id, status: 'unsupported', reason: 'no-text' });
        break;
      case 'chars':
        out.push(t ? await resolveChars(c.id, target, t, docOf, options.pageCount, slicer) : { id: c.id, status: 'unsupported', reason: 'no-text' });
        break;
      case 'pages': {
        const to = target.to ?? target.from;
        if (!options.pageCount) out.push({ id: c.id, status: 'unsupported', reason: 'target' });
        else if (!Number.isInteger(target.from) || !Number.isInteger(to) || target.from < 1 || to < target.from || target.from > options.pageCount)
          out.push({ id: c.id, status: 'not-found', reason: 'out-of-range' });
        else {
          const span = t?.spans.find((s) => s.page === target.from - 1);
          out.push({ id: c.id, status: 'found', page: target.from, pageEnd: Math.min(to, options.pageCount), ...(span ? { start: span.start, end: span.start } : {}) });
        }
        break;
      }
      case 'region': {
        // Its own chunk (shared with the region layer): documents without regions never load it.
        const { resolveRegion } = await import('./region');
        out.push(await resolveRegion(c.id, target, options.regions));
        break;
      }
      default:
        out.push(options.hosted ? await options.hosted(c, options) : { id: c.id, status: 'unsupported', reason: 'target' });
    }
    await slicer.tick();
  }
  return out;
}
