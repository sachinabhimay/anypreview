/**
 * The citations slice of the controller (CIT-1 to CIT-6, CIT-14, CIT-17): the list, each
 * citation's status, the active one, highlights, and going to a citation. Matching is loaded on
 * demand (`citations/matcher`), so viewers without citations never load it.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import { revealRange } from '../search';
import { domText, indexText } from '../citations/text';
import { clearCitations, isOverlayNode, paintCitations, rangesHit, supportsHighlights } from '../citations/paint';
import { clearRegions, paintRegions, regionHit, revealRegion, type RegionShape } from '../citations/overlay';
import type { Citation, CitationResult, CitationText } from '../citations/types';
import type { RendererInfo } from '../types';
import type { RegionPages } from '../citations/region';

export interface CitationsState {
  /** The citations shown, from the `citations` prop or `set()`. */
  list: Citation[];
  /** Each citation's status and place, in list order (`pending` until the text is ready). */
  results: CitationResult[];
  /** The active citation's id. */
  active?: string;
  /** Show these citations instead (replaces the prop's list until the prop changes). */
  set: (list: Citation[]) => void;
  /** Go to a citation: its page comes into view, scrolled to the cited text, and it becomes active. */
  goTo: (id: string) => void;
  /** The next or previous citation in document order (skipping ones not found), wrapping around. */
  next: () => void;
  prev: () => void;
}

const SHOWN = new Set(['found', 'approximate', 'ambiguous']);
const EMPTY: Citation[] = [];

export interface CitationOptions {
  citations?: Citation[];
  onCitationsResolved?: (results: CitationResult[]) => void;
  onCitationClick?: (citation: Citation, result: CitationResult) => void;
}

interface Inputs {
  id: string;
  bodyRef: RefObject<HTMLDivElement | null>;
  /** The document is drawn and has text that search can read. */
  ready: boolean;
  hasText: boolean;
  /** The renderer reports its own citation text (Word): wait for it instead of reading the DOM. */
  ownText: boolean;
  info: RendererInfo;
  pageCount: number;
  resetKey: unknown;
  scale: number;
  /** The viewer's rotation of drawn pages (degrees clockwise). */
  rotation: number;
  goToPage: (page: number) => void;
  callbacks: RefObject<CitationOptions>;
}

/** What makes two lists the same for resolving: ids, labels and targets (not app data). */
const signature = (list: Citation[] | undefined) => (list ? JSON.stringify(list.map((c) => [c.id, c.label, c.target])) : '');

/** The same array while the list's content is the same, so an inline array prop does not re-resolve on every render. */
function useStableList(list: Citation[] | undefined): Citation[] | undefined {
  const ref = useRef<{ list: Citation[] | undefined; sig: string }>({ list: undefined, sig: '' });
  if (ref.current.list !== list) {
    const sig = signature(list);
    if (sig !== ref.current.sig || !ref.current.list !== !list) ref.current = { list, sig };
  }
  return ref.current.list;
}

/** A whole page, for outlining the pages of `pages` citations. */
const WHOLE_PAGE = [0, 0, 1, 0, 1, 1, 0, 1];

export function useCitationsState({ id, bodyRef, ready, hasText, ownText, info, pageCount, resetKey, scale, rotation, goToPage, callbacks }: Inputs) {
  const prop = useStableList(callbacks.current.citations);
  const [own, setOwn] = useState<{ list: Citation[]; prop: Citation[] | undefined }>();
  // A new prop list replaces one set through the controller.
  const list = own && own.prop === prop ? own.list : (prop ?? EMPTY);
  const [results, setResults] = useState<{ list: Citation[]; map: Map<string, CitationResult> }>({ list: EMPTY, map: new Map() });
  const [active, setActive] = useState<string>();
  // Bumped when the drawn document changes (pages drawn, re-layout): resolve or paint again.
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  const pendingReveal = useRef<string>(undefined);
  const resolved = useRef<{ list: Citation[]; text: string | undefined; regions?: RegionPages }>(undefined);
  const inflight = useRef<{ list: Citation[]; text: string | undefined; regions?: RegionPages; ac: AbortController }>(undefined);
  const regions = info.regionPages;
  const painted = useRef(new Map<string, Range[]>());

  const source = useCallback((): CitationText | null | undefined => {
    if (!ready) return undefined;
    if (!hasText) return null;
    if (info.citationText) return info.citationText;
    if (ownText) return undefined;
    if (info.searchIndex) return indexText(info.searchIndex, pageCount);
    const body = bodyRef.current;
    if (!body) return undefined;
    const t = domText(body);
    return t.text ? t : undefined;
  }, [ready, hasText, ownText, info.citationText, info.searchIndex, pageCount, bodyRef]);

  // A new document: nothing resolved yet.
  useEffect(() => {
    resolved.current = undefined;
    inflight.current?.ac.abort();
    inflight.current = undefined;
    setResults({ list: EMPTY, map: new Map() });
    setActive(undefined);
  }, [resetKey]);

  // Watch the drawn document while there are citations.
  const watching = list.length > 0;
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !watching) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver((records) => {
      if (records.every((r) => isOverlayNode(r.target) || [...r.addedNodes, ...r.removedNodes].every(isOverlayNode))) return;
      clearTimeout(timer);
      timer = setTimeout(bump, 120);
    });
    observer.observe(body, { subtree: true, childList: true, characterData: true });
    // Overlay boxes (no Highlight API) are placed in px: place them again when the view resizes.
    const resize = supportsHighlights() ? undefined : new ResizeObserver(() => bump());
    resize?.observe(body);
    return () => {
      observer.disconnect();
      resize?.disconnect();
      clearTimeout(timer);
    };
  }, [bodyRef, watching, ready]);

  // Resolve whenever the list or the text changes.
  useEffect(() => {
    if (!list.length) {
      inflight.current?.ac.abort();
      inflight.current = undefined;
      resolved.current = { list, text: undefined };
      setResults({ list, map: new Map() });
      return;
    }
    const src = source();
    if (src === undefined) return; // not ready: pending
    const text = src?.text;
    const same = (r?: { list: Citation[]; text: string | undefined; regions?: RegionPages }) => r && r.list === list && r.text === text && r.regions === regions;
    if (same(resolved.current) || same(inflight.current)) return;
    inflight.current?.ac.abort();
    const ac = new AbortController();
    const run = { list, text, regions, ac };
    inflight.current = run;
    if (resolved.current?.list !== list) setResults({ list, map: new Map() });
    void import('../citations/matcher')
      .then(({ resolveCitations }) => resolveCitations(list, src ? { text: src.text, spans: src.spans } : undefined, { pageCount, regions, signal: ac.signal }))
      .then(
        (res) => {
          if (ac.signal.aborted || inflight.current !== run) return;
          inflight.current = undefined;
          resolved.current = { list, text, regions };
          setResults({ list, map: new Map(res.map((r) => [r.id, r])) });
          // The active citation stays if it is still in the list (CIT-2).
          setActive((a) => (a && res.some((r) => r.id === a) ? a : undefined));
          callbacks.current.onCitationsResolved?.(res);
        },
        (e: unknown) => {
          if ((e as Error)?.name !== 'AbortError') console.error(e);
        },
      );
  }, [list, version, source, pageCount, regions, callbacks]);

  useEffect(
    () => () => {
      inflight.current?.ac.abort();
    },
    [],
  );

  const resultList = useMemo(() => list.map((c) => (results.list === list ? results.map.get(c.id) : undefined) ?? { id: c.id, status: 'pending' as const }), [list, results]);

  // Paint the found citations that are drawn; reveal the active one once it is.
  useEffect(() => {
    const body = bodyRef.current;
    const src = source();
    painted.current = new Map();
    if (!src || !resolved.current || resolved.current.text !== src.text || results.list !== list) {
      clearCitations(id, body);
      return;
    }
    const others: Range[] = [];
    const current: Range[] = [];
    for (const r of resultList) {
      if (!SHOWN.has(r.status) || r.start === undefined || r.end === undefined || r.end <= r.start) continue;
      const ranges = src.ranges(r.start, r.end);
      painted.current.set(r.id, ranges);
      (r.id === active ? current : others).push(...ranges);
    }
    paintCitations(id, body, others, current);
    if (pendingReveal.current && pendingReveal.current === active && current.length && body) {
      revealRange(current[0]!, body);
      pendingReveal.current = undefined;
    }
  }, [id, bodyRef, source, resultList, results, list, active, version, scale]);

  // Regions and cited pages: drawn in a layer on each page (CIT-14), revealed once drawn.
  useEffect(() => {
    if (!regions || results.list !== list) {
      clearRegions(id);
      return;
    }
    const shapes: RegionShape[] = [];
    list.forEach((c, i) => {
      const r = resultList[i]!;
      if (!SHOWN.has(r.status) || !r.page) return;
      const isActive = r.id === active;
      if (r.region) shapes.push({ id: r.id, page: r.page - 1, points: r.region, kind: 'region', active: isActive });
      else if (c.target.type === 'pages')
        for (let p = r.page; p <= (r.pageEnd ?? r.page) && p <= regions.count; p++) shapes.push({ id: r.id, page: p - 1, points: WHOLE_PAGE, kind: 'page', active: isActive });
    });
    paintRegions(id, regions, shapes, rotation);
    const body = bodyRef.current;
    if (pendingReveal.current && pendingReveal.current === active && body && revealRegion(id, active, body)) pendingReveal.current = undefined;
  }, [id, bodyRef, regions, resultList, results, list, active, version, rotation]);

  useEffect(
    () => () => {
      clearCitations(id, bodyRef.current);
      clearRegions(id);
    },
    [id, bodyRef],
  );
  const regionsRef = useRef(regions);
  regionsRef.current = regions;

  const resultsRef = useRef(resultList);
  resultsRef.current = resultList;
  const activeRef = useRef(active);
  activeRef.current = active;

  const goTo = useCallback(
    (cid: string) => {
      const r = resultsRef.current.find((x) => x.id === cid);
      if (!r) return;
      setActive(cid);
      activeRef.current = cid;
      if (!SHOWN.has(r.status)) return;
      const body = bodyRef.current;
      const src = source();
      if (r.region && r.page) {
        // A region: scroll it into view, or bring its page into view and reveal it once drawn.
        if (body && revealRegion(id, cid, body)) {
          pendingReveal.current = undefined;
          return;
        }
        pendingReveal.current = cid;
        if (regionsRef.current) regionsRef.current.reveal(r.page - 1);
        else goToPage(r.page);
        setTimeout(bump, 300);
        setTimeout(bump, 1000);
        return;
      }
      if (r.start !== undefined && r.end !== undefined && r.end > r.start && src && body) {
        const ranges = src.ranges(r.start, r.end);
        if (ranges.length) {
          pendingReveal.current = undefined;
          revealRange(ranges[0]!, body);
          return;
        }
        // Not drawn yet: bring its page into view; it is revealed once drawn.
        pendingReveal.current = cid;
        src.reveal(r.start);
        // Pages may draw before the observer sees it (or without changing the DOM): look again.
        setTimeout(bump, 300);
        setTimeout(bump, 1000);
      } else if (r.page) {
        pendingReveal.current = undefined;
        goToPage(r.page);
      }
    },
    [id, bodyRef, source, goToPage],
  );

  /** Shown citations in document order. */
  const ordered = useCallback(() => {
    const shown = resultsRef.current.map((r, i) => ({ r, i })).filter(({ r }) => SHOWN.has(r.status));
    return shown.sort((a, b) => (a.r.page ?? 0) - (b.r.page ?? 0) || (a.r.start ?? 0) - (b.r.start ?? 0) || a.i - b.i).map(({ r }) => r.id);
  }, []);

  const step = useCallback(
    (dir: 1 | -1) => {
      const ids = ordered();
      if (!ids.length) return;
      const at = activeRef.current ? ids.indexOf(activeRef.current) : -1;
      const next = at < 0 ? (dir > 0 ? 0 : ids.length - 1) : (at + dir + ids.length) % ids.length;
      goTo(ids[next]!);
    },
    [ordered, goTo],
  );

  const propRef = useRef(prop);
  propRef.current = prop;
  const set = useCallback((next: Citation[]) => setOwn({ list: next, prop: propRef.current }), []);

  /** A click in the document: report the citation under it, if any (CIT-6). */
  const onClick = useCallback(
    (x: number, y: number) => {
      const handler = callbacks.current.onCitationClick;
      if (!handler) return false;
      const ids = [activeRef.current, ...painted.current.keys(), ...resultsRef.current.filter((r) => r.region).map((r) => r.id)].filter((k): k is string => !!k);
      for (const cid of ids) {
        const ranges = painted.current.get(cid);
        if (!(ranges && rangesHit(ranges, x, y)) && !regionHit(id, cid, x, y)) continue;
        const citation = list.find((c) => c.id === cid);
        const result = resultsRef.current.find((r) => r.id === cid);
        if (citation && result) {
          setActive(cid);
          handler(citation, result);
          return true;
        }
      }
      return false;
    },
    [id, callbacks, list],
  );

  const state: CitationsState = { list, results: resultList, active, set, goTo, next: () => step(1), prev: () => step(-1) };
  return { state, onClick };
}
