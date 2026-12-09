/**
 * `useCitations`: the state and actions behind the Citations panel, for apps that draw their own
 * list. Entries come in document order with their status in words, ready to render as text.
 */
import { useMemo } from 'react';
import type { DocViewerController } from '../controller';
import type { Messages, PageKind } from '../messages';
import { citationName, describeTarget, documentOrder, SHOWN, type CitationPlace } from './order';
import type { Citation, CitationResult } from './types';

export type { CitationPlace } from './order';

/** One citation, as a list shows it. Every string is plain text: render it as text, never as HTML. */
export interface CitationEntry {
  citation: Citation;
  result: CitationResult;
  /** Highlighted in the document; `next()` and `prev()` step through these. */
  shown: boolean;
  /** Where it is among the shown citations ("Citation 2 of 5"); none when not shown. */
  place?: CitationPlace;
  active: boolean;
  /** The quote, or what the citation points at ("Area on page 2", "Pages 3–4"; a name over several sheets: "Totals (Sheet1, Sheet2)"). */
  text: string;
  /** Where it was found, in formats without pages: "Lines 12–14", "Cell 3, output", "$.orders[0].note" (C6). */
  where?: string;
  /** The status in words: "Found", "Approximate match", "Not found"… */
  statusText: string;
  /** Other pages it was also found on ("Also on pages 3, 5"), for ambiguous and approximate matches. */
  alsoOn?: string;
  /** A short accessible name: "Citation 2 of 5: [2]". */
  name: string;
}

export interface CitationsView {
  /** Every citation: shown ones in document order, then the rest in list order. */
  entries: CitationEntry[];
  /** The active citation's entry. */
  active?: CitationEntry;
  /** How many citations are shown (the "of 5" in "Citation 2 of 5"). */
  count: number;
  /** Some citations are still being looked for. */
  pending: boolean;
  goTo: (id: string) => void;
  next: () => void;
  prev: () => void;
  set: (list: Citation[]) => void;
}

/** The entries for a list of citations and their results (in list order). */
export function citationEntries(list: readonly Citation[], results: readonly CitationResult[], active: string | undefined, kind: PageKind, m: Messages): CitationEntry[] {
  const byId = new Map(results.map((r) => [r.id, r]));
  const order = documentOrder(results);
  const rank = new Map(order.map((id, i) => [id, i]));
  const entries = list.map((citation): CitationEntry => {
    const result = byId.get(citation.id) ?? { id: citation.id, status: 'pending' };
    const n = rank.get(citation.id);
    const place = n === undefined ? undefined : { n: n + 1, count: order.length };
    const others = result.alsoOn?.filter((p) => p !== result.page);
    return {
      citation,
      result,
      shown: SHOWN.has(result.status),
      place,
      active: citation.id === active,
      // A name over several sheets names them: "Totals (Sheet1, Sheet2)" (C3D).
      text: result.sheets && citation.target.type === 'cells' ? `${citation.target.range.trim()} (${result.sheets.map((s) => s.name).join(', ')})` : describeTarget(citation, kind, m),
      where: result.location && SHOWN.has(result.status) ? m.citationLocation(result.location) : undefined,
      statusText: m.citationStatus(result.status, result.reason),
      alsoOn: others?.length ? m.citationAlsoOn(kind, others) : undefined,
      name: citationName(citation, place, kind, m),
    };
  });
  // Shown ones by their place; the rest keep their order after them (a stable sort).
  return entries.sort((a, b) => (a.place?.n ?? Number.MAX_SAFE_INTEGER) - (b.place?.n ?? Number.MAX_SAFE_INTEGER));
}

/** The citations of a `useDocViewer` controller, for a list of your own. */
export function useCitations(viewer: DocViewerController): CitationsView {
  const { list, results, active, goTo, next, prev, set } = viewer.citations;
  const { m } = viewer.i18n;
  const kind = viewer.pageKind;
  const entries = useMemo(() => citationEntries(list, results, active, kind, m), [list, results, active, kind, m]);
  return {
    entries,
    active: entries.find((e) => e.active),
    count: entries.filter((e) => e.shown).length,
    pending: entries.some((e) => e.result.status === 'pending'),
    goTo,
    next,
    prev,
    set,
  };
}
