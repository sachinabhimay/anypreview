/**
 * The citations slice of the controller (CIT-1 to CIT-6, CIT-14, CIT-17): the list, each
 * citation's status, the active one, highlights, and going to a citation. Matching is loaded on
 * demand (`citations/resolve`), so viewers without citations never load it.
 */
import { useCallback, useEffect, useReducer, useRef, useState, type RefObject } from 'react';
import type { MarkHandlers } from '../../citations/marks';
import { domText, indexText } from '../../citations/text';
import type { Citation, CitationText } from '../../citations/types';
import type { Messages, PageKind } from '../../messages';
import type { RendererInfo } from '../../types';
import { useLatest } from '../../useLatest';
import { useCitationDrawing } from './drawing';
import { useCitationNavigation } from './navigation';
import { useCitationResults, useHosts } from './results';
import type { CitationOptions, CitationsState } from './types';
import { useDocumentChanges } from './watch';

export type { CitationOptions, CitationsState } from './types';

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

const EMPTY: Citation[] = [];

export function useCitationsState({ id, bodyRef, ready, hasText, ownText, info, pageCount, resetKey, scale, rotation, goToPage, callbacks, m, pageKind }: Inputs) {
  const prop = useStableList(callbacks.current.citations);
  const [own, setOwn] = useState<{ list: Citation[]; prop: Citation[] | undefined }>();
  // A new prop list replaces one set through the controller.
  const list = own && own.prop === prop ? own.list : (prop ?? EMPTY);
  const propRef = useLatest(prop);
  const set = useCallback((next: Citation[]) => setOwn({ list: next, prop: propRef.current }), [propRef]);

  // Bumped when the drawn document changes (pages drawn, re-layout): resolve or paint again.
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  const [active, setActive] = useState<string>();
  const hosts = useHosts(info);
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

  useEffect(() => setActive(undefined), [resetKey]);
  // The click handler (below), for clicks inside frames.
  const clickRef = useRef<(x: number, y: number) => boolean>(() => false);
  useDocumentChanges({ bodyRef, watching: list.length > 0, ready, onChange: bump, clickRef });
  const resolution = useCitationResults({
    list,
    source,
    hosts,
    searchIndex: info.searchIndex,
    version,
    pageCount,
    rotation,
    resetKey,
    callbacks,
    // The active citation stays if it is still in the list (CIT-2).
    onResolved: (results) => setActive((a) => (a && results.some((r) => r.id === a) ? a : undefined)),
  });
  const { results } = resolution;
  const pendingReveal = useRef<string>(undefined);
  const markHandlers = useRef<MarkHandlers>(undefined);
  const drawing = useCitationDrawing({ id, bodyRef, list, source, resolution, hosts, active, pendingReveal, version, scale, rotation, markHandlers, m, pageKind });
  const { goTo, step, stepFromKeys, announcement, activeRef } = useCitationNavigation({ bodyRef, list, results, active, setActive, hosts, source, drawing, pendingReveal, bump, goToPage, resetKey, m, pageKind });

  /** A citation picked by a click on its highlight, or through its keyboard mark (CIT-6). */
  const activate = (cid: string): boolean => {
    const citation = list.find((c) => c.id === cid);
    const result = results.find((r) => r.id === cid);
    if (!citation || !result) return false;
    setActive(cid);
    callbacks.current.onCitationClick?.(citation, result);
    return true;
  };
  // Focusing a mark goes to its citation; the screen reader already reads the mark's name.
  markHandlers.current = { focus: (cid) => goTo(cid, false), activate: (cid) => void activate(cid) };
  const activateRef = useLatest(activate);
  const resultsRef = useLatest(results);
  const drawingRef = useLatest(drawing);

  /** A click in the document: report the citation under it, if any (CIT-6). */
  const onClick = useCallback(
    (x: number, y: number) => {
      if (!callbacks.current.onCitationClick) return false;
      const cid = drawingRef.current.at(x, y, activeRef.current, resultsRef.current);
      return cid !== undefined && activateRef.current(cid);
    },
    [callbacks, drawingRef, activeRef, resultsRef, activateRef],
  );
  clickRef.current = onClick;

  const state: CitationsState = {
    list,
    results,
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
