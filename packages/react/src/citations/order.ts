/**
 * Citations in document order, and how they are named for lists and screen readers (CIT-18,
 * CIT-21). Shared by the controller, the keyboard marks, the Citations panel and `useCitations`.
 */
import type { Messages, PageKind } from '../messages';
import type { Citation, CitationResult, CitationStatus } from './types';

/** Statuses that are highlighted, and that `next()` / `prev()` step through. */
export const SHOWN: ReadonlySet<CitationStatus> = new Set<CitationStatus>(['found', 'approximate', 'ambiguous']);

/**
 * How far down its page a citation starts (0 to 1): a region's top edge, text's `top`, and the top
 * of the page for a page citation (it covers all of it).
 */
function topOf(r: CitationResult): number {
  if (r.region) {
    let y = 1;
    for (let i = 1; i < r.region.length; i += 2) y = Math.min(y, r.region[i]!);
    return y;
  }
  return r.top ?? 0;
}

/**
 * The ids of the shown citations in document order: by page, then from the top of the page down
 * (so a box lower on the page comes after the text above it, C5B), then by place in the text, then
 * by list order.
 */
export function documentOrder(results: readonly CitationResult[]): string[] {
  return results
    .map((r, i) => ({ r, i, top: topOf(r) }))
    .filter(({ r }) => SHOWN.has(r.status))
    .sort((a, b) => (a.r.page ?? 0) - (b.r.page ?? 0) || a.top - b.top || (a.r.start ?? 0) - (b.r.start ?? 0) || a.i - b.i)
    .map(({ r }) => r.id);
}

/** What a citation points at, as text: the quote itself, or a description of the place. */
export function describeTarget(c: Citation, kind: PageKind, m: Messages): string {
  return c.target.type === 'quote' ? c.target.quote : m.citationTarget(kind, c.target);
}

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** 1-based place among the shown citations, and how many there are. */
export interface CitationPlace {
  n: number;
  count: number;
}

/** A short accessible name: "Citation 2 of 5: [2]" (or the start of the quote when there is no label). */
export function citationName(c: Citation, place: CitationPlace | undefined, kind: PageKind, m: Messages): string {
  const what = c.label ?? clip(describeTarget(c, kind, m), 80);
  return place ? `${m.citationPosition(place.n, place.count)}: ${what}` : what;
}

/** What a screen reader hears on going to a citation: its name, then the quote or its status. */
export function citationSpeech(c: Citation, r: CitationResult, place: CitationPlace | undefined, kind: PageKind, m: Messages): string {
  const head = [place && m.citationPosition(place.n, place.count), c.label].filter(Boolean).join(': ');
  const desc = describeTarget(c, kind, m);
  const detail = SHOWN.has(r.status) ? (c.target.type === 'quote' ? `“${clip(desc, 200)}”` : desc) : `${clip(desc, 80)}: ${m.citationStatus(r.status, r.reason)}`;
  return head ? `${head}. ${detail}` : detail;
}
