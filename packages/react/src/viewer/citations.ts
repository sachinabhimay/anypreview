/**
 * The citations slice of the controller (CIT-1 to CIT-6, CIT-14, CIT-17): the list, each
 * citation's status, the active one, highlights, and going to a citation. Matching is loaded on
 * demand (`citations/resolve`), so viewers without citations never load it.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import { rangeRect, revealRange } from '../search';
import { domText, indexText } from '../citations/text';
import { clearCitations, isOverlayNode, paintCitations, rangesHit, supportsHighlights } from '../citations/paint';
import type { Citation, CitationResult, CitationText } from '../citations/types';
import type { RendererInfo } from '../types';
import { warn } from '../util';
import type { RegionPages } from '../citations/region';
import type { CitationAttachments, CitationCells, CitationSlides } from '../citations/hosts';
import { citationName, citationSpeech, documentOrder, SHOWN } from '../citations/order';
import type { Messages, PageKind } from '../messages';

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

const EMPTY: Citation[] = [];

export interface CitationOptions {
  citations?: Citation[];
  onCitationsResolved?: (results: CitationResult[]) => void;
  onCitationClick?: (citation: Citation, result: CitationResult) => void;
  /** `false`: match large texts on the main thread too (the viewer's `workers` option). */
  workers?: boolean;
  /** The app's own matching worker (the viewer's `createMatchWorker` option, C1E). */
  createMatchWorker?: () => Worker;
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
  /** For what screen readers hear (CIT-21). */
  m: Messages;
  pageKind: PageKind;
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

export function useCitationsState({ id, bodyRef, ready, hasText, ownText, info, pageCount, resetKey, scale, rotation, goToPage, callbacks, m, pageKind }: Inputs) {
  const prop = useStableList(callbacks.current.citations);
  const [own, setOwn] = useState<{ list: Citation[]; prop: Citation[] | undefined }>();
  // A new prop list replaces one set through the controller.
  const list = own && own.prop === prop ? own.list : (prop ?? EMPTY);
  const [results, setResults] = useState<{ list: Citation[]; map: Map<string, CitationResult> }>({ list: EMPTY, map: new Map() });
  const [active, setActive] = useState<string>();
  // Bumped when the drawn document changes (pages drawn, re-layout): resolve or paint again.
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  const pendingReveal = useRef<string>(undefined);
  // `measured`: pages whose text citations were measured drawn (C5C).
  type Run = {
    list: Citation[];
    text: string | undefined;
    regions?: RegionPages;
    cells?: CitationCells;
    slides?: CitationSlides;
    attachments?: CitationAttachments;
    locate?: RendererInfo['citationLocate'];
    measured?: Set<number>;
  };
  const resolver = useRef<typeof import('../citations/resolve')>(undefined);
  const resolved = useRef<Run>(undefined);
  const inflight = useRef<Run & { ac: AbortController }>(undefined);
  const regions = info.regionPages;
  // Sheets and slides that cell and slide citations (C3) point at.
  const cells = info.citationCells;
  const slides = info.citationSlides;
  // Where text is in formats without pages (C6): lines, JSON paths.
  const locate = info.citationLocate;
  // An email's attachments, for citations inside them (C6).
  const attachments = info.citationAttachments;
  // The region layer is loaded the first time there is a region or a cited page to draw.
  type Overlay = typeof import('../citations/overlay');
  const [overlay, setOverlay] = useState<Overlay>();
  const overlayRef = useRef<Overlay>(undefined);
  overlayRef.current = overlay;
  const painted = useRef(new Map<string, Range[]>());
  // Keyboard stops for the shown citations (CIT-20), loaded with the first one to show.
  type Marks = typeof import('../citations/marks');
  const [marks, setMarks] = useState<Marks>();
  const marksRef = useRef<Marks>(undefined);
  marksRef.current = marks;
  // What the polite live region says after going to a citation (CIT-21).
  const [announcement, setAnnouncement] = useState('');
  const saying = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The click handler (below), for clicks inside frames.
  const clickRef = useRef<(x: number, y: number) => boolean>(() => false);
  const rotationRef = useRef(rotation);
  rotationRef.current = rotation;

  const source = useCallback((): CitationText | null | undefined => {
    if (!ready) return undefined;
    if (!hasText) return null;
    if (info.citationText) return info.citationText;
    if (ownText) return undefined;
    if (info.searchIndex) return indexText(info.searchIndex, pageCount);
    const body = bodyRef.current;
    if (!body) return undefined;
    const t = domText(body);
    // A sheet or deck with no text at all (an empty file) is drawn: its cells and slides can still resolve.
    return t.text ? t : info.citationCells || info.citationSlides ? null : undefined;
  }, [ready, hasText, ownText, info.citationText, info.searchIndex, info.citationCells, info.citationSlides, pageCount, bodyRef]);

  // A new document: nothing resolved yet.
  useEffect(() => {
    resolved.current = undefined;
    inflight.current?.ac.abort();
    inflight.current = undefined;
    setResults({ list: EMPTY, map: new Map() });
    setActive(undefined);
    setAnnouncement('');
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
    // A frame search reads (an email's HTML body, an HTML page) has its text once it loads; its
    // load event fires on the frame element here, not as a change to the DOM.
    const isFrame = (t: EventTarget | null): t is HTMLIFrameElement => t instanceof HTMLIFrameElement && t.hasAttribute('data-search-frame');
    const onLoad = (e: Event) => {
      if (!isFrame(e.target)) return;
      clearTimeout(timer);
      timer = setTimeout(bump, 0);
      listenInFrames();
    };
    body.addEventListener('load', onLoad, true);
    // A click on a highlight inside such a frame goes where a click in the viewer goes (C0F): its
    // point moved into the viewer's coordinates, where the highlights' boxes are measured.
    const docs = new Map<Document, (e: MouseEvent) => void>();
    const listenInFrames = () => {
      for (const frame of body.querySelectorAll<HTMLIFrameElement>('iframe[data-search-frame]')) {
        let doc: Document | null = null;
        try {
          doc = frame.contentDocument;
        } catch {
          doc = null;
        }
        if (!doc || docs.has(doc)) continue;
        const onFrameClick = (e: MouseEvent) => {
          const box = frame.getBoundingClientRect();
          if (clickRef.current(e.clientX + box.left + frame.clientLeft, e.clientY + box.top + frame.clientTop)) e.preventDefault();
        };
        doc.addEventListener('click', onFrameClick);
        docs.set(doc, onFrameClick);
      }
    };
    listenInFrames();
    // Overlay boxes (no Highlight API) and keyboard marks are placed in px: place them again when the view resizes.
    const resize = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(bump, supportsHighlights() ? 120 : 0);
    });
    resize.observe(body);
    return () => {
      observer.disconnect();
      resize.disconnect();
      clearTimeout(timer);
      body.removeEventListener('load', onLoad, true);
      for (const [doc, fn] of docs) doc.removeEventListener('click', fn);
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
    const same = (r?: Run) => r && r.list === list && r.text === text && r.regions === regions && r.cells === cells && r.slides === slides && r.attachments === attachments && r.locate === locate;
    if (same(resolved.current) || same(inflight.current)) return;
    inflight.current?.ac.abort();
    const ac = new AbortController();
    const run = { list, text, regions, cells, slides, attachments, locate, ac };
    inflight.current = run;
    if (resolved.current?.list !== list) setResults({ list, map: new Map() });
    // Texts over 1 MB are matched in a worker.
    const measured = new Set<number>();
    void import('../citations/resolve')
      .then((mod) => {
        resolver.current = mod;
        return mod.resolveInView(list, src, {
          pageCount,
          regions,
          cells,
          slides,
          signal: ac.signal,
          workers: callbacks.current.workers,
          createMatchWorker: callbacks.current.createMatchWorker,
          rotation: rotationRef.current,
          index: info.searchIndex,
          measured,
          attachments,
          locate,
        });
      })
      .then(
        (res) => {
          if (ac.signal.aborted || inflight.current !== run) return;
          inflight.current = undefined;
          resolved.current = { list, text, regions, cells, slides, attachments, locate, measured };
          setResults({ list, map: new Map(res.map((r) => [r.id, r])) });
          // The active citation stays if it is still in the list (CIT-2).
          setActive((a) => (a && res.some((r) => r.id === a) ? a : undefined));
          callbacks.current.onCitationsResolved?.(res);
        },
        (e: unknown) => {
          if ((e as Error)?.name !== 'AbortError') warn('Citations could not be resolved.', e);
        },
      );
  }, [list, version, source, pageCount, regions, cells, slides, attachments, locate, callbacks]); // eslint-disable-line react-hooks/exhaustive-deps

  // Text on pages drawn since resolving is measured there, once per page (C5C): its order may
  // change then, quietly (nothing is announced), and never again for that page.
  useEffect(() => {
    const run = resolved.current;
    // source() joins the whole text of an indexed document: only after the cheap checks.
    if (!run?.measured || !regions || results.list !== list) return;
    const src = source();
    if (!src || src.text !== run.text) return;
    const next = resolver.current?.remeasure([...results.map.values()], src.ranges, regions.element, rotation, run.measured);
    if (next) setResults({ list, map: new Map(next.map((r) => [r.id, r])) });
  }, [version, results, list, regions, rotation, source]);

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
    // Nothing to paint without citations; source() would join the whole text of an indexed document.
    const src = list.length ? source() : undefined;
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
      overlay?.clearRegions(id);
      return;
    }
    if (!overlay) {
      if (resultList.some((r) => r.region) || list.some((c) => c.target.type === 'pages' || c.target.type === 'slide'))
        import('../citations/overlay').then(setOverlay, (e: unknown) => warn('The citation overlay failed to load.', e));
      return;
    }
    overlay.paintCitationShapes(id, regions, list, resultList, active, rotation);
    const body = bodyRef.current;
    if (pendingReveal.current && pendingReveal.current === active && body) {
      const page = resultList.find((r) => r.id === active)?.page;
      const host = page ? regions.element(page - 1) : undefined;
      if (host !== null && overlay.revealRegion(id, active, body, host)) pendingReveal.current = undefined;
    }
  }, [id, bodyRef, regions, resultList, results, list, active, version, rotation, overlay]);

  // Cited cells (C3): the renderer draws them, including cells that mount later (windowing).
  useEffect(() => cells?.paint(results.list === list ? resultList : [], active), [cells, resultList, results, list, active]);
  useEffect(() => () => cells?.paint([], undefined), [cells]);
  const cellsRef = useRef(cells);
  cellsRef.current = cells;
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  const listRef = useRef(list);
  listRef.current = list;
  const textRef = useRef({ m, pageKind });
  textRef.current = { m, pageKind };

  /** Where a citation is among the shown ones, for "Citation 2 of 5". */
  const placeOf = useCallback((cid: string) => {
    const ids = documentOrder(resultsRef.current);
    const n = ids.indexOf(cid);
    return n < 0 ? undefined : { n: n + 1, count: ids.length };
  }, []);

  // Keyboard marks over the shown citations, in document order (CIT-20). After the paint effects,
  // so the highlights and shapes they sit over are drawn.
  const markHandlers = useRef<import('../citations/marks').MarkHandlers>(undefined);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const ids = results.list === list ? documentOrder(resultList) : [];
    if (!ids.length) {
      marks?.clearMarks(body);
      return;
    }
    if (!marks) {
      import('../citations/marks').then(setMarks, (e: unknown) => warn('Citation marks failed to load.', e));
      return;
    }
    const byId = new Map(list.map((c) => [c.id, c]));
    const rectOf = (cid: string): DOMRect | undefined => {
      const range = painted.current.get(cid)?.[0];
      if (range) return rangeRect(range);
      const shape = overlay?.regionShapes(id, cid)[0];
      return shape ? overlay!.shapeRect(shape) : cellsRef.current?.rect(cid);
    };
    marks.drawMarks(
      body,
      ids.map((cid, i) => ({ id: cid, name: citationName(byId.get(cid)!, { n: i + 1, count: ids.length }, pageKind, m), rect: rectOf(cid) })),
      markHandlers.current!,
    );
  }, [id, bodyRef, resultList, results, list, active, version, scale, rotation, overlay, marks, m, pageKind]);

  useEffect(
    () => () => {
      clearCitations(id, bodyRef.current);
      overlayRef.current?.clearRegions(id);
      marksRef.current?.clearMarks(bodyRef.current);
    },
    [id, bodyRef],
  );
  const regionsRef = useRef(regions);
  regionsRef.current = regions;

  const resultsRef = useRef(resultList);
  resultsRef.current = resultList;
  const activeRef = useRef(active);
  activeRef.current = active;

  // The sheet shown of the active cell citation over several sheets (C3D).
  const partRef = useRef(0);
  const goTo = useCallback(
    /** `part`: the sheet to show of a cell citation over several, -1 for its last. */
    (cid: string, announce = true, part = 0) => {
      const r = resultsRef.current.find((x) => x.id === cid);
      const c = listRef.current.find((x) => x.id === cid);
      if (!r || !c) return;
      setActive(cid);
      activeRef.current = cid;
      if (announce) {
        // A live region does not repeat text that did not change (C5B): clear it, and say it once the
        // cleared region is drawn (well after React's render), so a citation chosen again is announced again.
        const speech = citationSpeech(c, r, placeOf(cid), textRef.current.pageKind, textRef.current.m);
        setAnnouncement('');
        clearTimeout(saying.current);
        saying.current = setTimeout(() => setAnnouncement(speech), 100);
      }
      if (!SHOWN.has(r.status)) return;
      const body = bodyRef.current;
      const src = source();
      if (c.target.type === 'attachment' && attachmentsRef.current) {
        // Inside an attachment: the email opens it in its nested viewer and goes there (C6).
        pendingReveal.current = undefined;
        attachmentsRef.current.show(c.target.attachment, { ...c, target: c.target.target });
        return;
      }
      if (r.cells && cellsRef.current) {
        // Cells: the renderer shows the sheet and scrolls them into view.
        pendingReveal.current = undefined;
        const parts = r.sheets?.length ?? 1;
        partRef.current = part < 0 ? parts - 1 : Math.min(part, parts - 1);
        cellsRef.current.show(r, partRef.current);
        return;
      }
      if (r.region && r.page) {
        // A region: scroll it into view, or bring its page into view and reveal it once drawn.
        // Where the page is shown now; none means it isn't drawn (or another slide is presented).
        const host = regionsRef.current ? regionsRef.current.element(r.page - 1) : undefined;
        if (body && host !== null && overlayRef.current?.revealRegion(id, cid, body, host)) {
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
    [id, bodyRef, source, goToPage, placeOf],
  );

  /** Go to the next or previous shown citation; returns its id. */
  const step = useCallback(
    (dir: 1 | -1) => {
      const ids = documentOrder(resultsRef.current);
      if (!ids.length) return undefined;
      const at = activeRef.current ? ids.indexOf(activeRef.current) : -1;
      // A cell citation over several sheets: its other sheets first (C3D).
      const cur = at < 0 ? undefined : resultsRef.current.find((x) => x.id === ids[at]);
      const part = partRef.current + dir;
      if (cur?.sheets && part >= 0 && part < cur.sheets.length && cellsRef.current) {
        partRef.current = part;
        cellsRef.current.show(cur, part);
        return cur.id;
      }
      const next = at < 0 ? (dir > 0 ? 0 : ids.length - 1) : (at + dir + ids.length) % ids.length;
      goTo(ids[next]!, true, dir < 0 ? -1 : 0);
      return ids[next];
    },
    [goTo],
  );

  /**
   * The next / previous citation keys: like `next()` and `prev()`, and when focus is in the
   * document it moves to the citation's mark, so Tab and Enter carry on from there.
   */
  const stepFromKeys = useCallback(
    (dir: 1 | -1) => {
      const body = bodyRef.current;
      const inDocument = !!body && body.contains(document.activeElement);
      const cid = step(dir);
      if (cid && inDocument && body) marksRef.current?.focusMark(body, cid);
    },
    [bodyRef, step],
  );

  /** A citation picked through its keyboard mark: report it like a click on its highlight (CIT-6). */
  const activate = useCallback(
    (cid: string) => {
      const citation = listRef.current.find((c) => c.id === cid);
      const result = resultsRef.current.find((r) => r.id === cid);
      if (!citation || !result) return;
      setActive(cid);
      callbacks.current.onCitationClick?.(citation, result);
    },
    [callbacks],
  );
  // Focusing a mark goes to its citation; the screen reader already reads the mark's name.
  markHandlers.current = { focus: (cid) => goTo(cid, false), activate };

  const propRef = useRef(prop);
  propRef.current = prop;
  const set = useCallback((next: Citation[]) => setOwn({ list: next, prop: propRef.current }), []);

  /** A click in the document: report the citation under it, if any (CIT-6). */
  const onClick = useCallback(
    (x: number, y: number) => {
      const handler = callbacks.current.onCitationClick;
      if (!handler) return false;
      const ids = [activeRef.current, ...painted.current.keys(), ...resultsRef.current.filter((r) => r.region || r.cells).map((r) => r.id)].filter((k): k is string => !!k);
      const inCells = (cid: string) => {
        const box = cellsRef.current?.rect(cid);
        return !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
      };
      for (const cid of ids) {
        const ranges = painted.current.get(cid);
        if (!(ranges && rangesHit(ranges, x, y)) && !overlayRef.current?.regionHit(id, cid, x, y) && !inCells(cid)) continue;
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

  clickRef.current = onClick;

  const state: CitationsState = {
    list,
    results: resultList,
    set,
    goTo: (cid: string) => goTo(cid),
    next: () => void step(1),
    prev: () => void step(-1),
    // Live, not this render's (C5E): goTo() (and so next() and prev()) moves activeRef at once, and the
    // handle's getState() reads this right after, before React has rendered the move.
    get active() {
      return activeRef.current;
    },
  };
  return { state, onClick, announcement, stepFromKeys };
}
