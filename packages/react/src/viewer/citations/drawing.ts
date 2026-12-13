import { useEffect, useRef, useState, type RefObject } from 'react';
import type { MarkHandlers } from '../../citations/marks';
import { citationName, documentOrder, SHOWN } from '../../citations/order';
import { clearCitations, paintCitations, rangesHit } from '../../citations/paint';
import type { Citation, CitationResult, CitationText } from '../../citations/types';
import type { Messages, PageKind } from '../../messages';
import { rangeRect, revealRange } from '../../search';
import { useLatest } from '../../useLatest';
import { warn } from '../../util';
import type { Hosts } from './results';

interface Options {
  id: string;
  bodyRef: RefObject<HTMLDivElement | null>;
  list: Citation[];
  source: () => CitationText | null | undefined;
  resolution: { results: CitationResult[]; settled: boolean; isFor: (src: CitationText) => boolean };
  hosts: Hosts;
  active: string | undefined;
  /** A citation to bring into view once it is drawn. */
  pendingReveal: RefObject<string | undefined>;
  /** Changes with the drawn document. */
  version: number;
  scale: number;
  rotation: number;
  markHandlers: RefObject<MarkHandlers | undefined>;
  m: Messages;
  pageKind: PageKind;
}

/** Draws the found citations: text highlights, regions and cited pages, cells, and keyboard marks. The layers load when first needed. */
export function useCitationDrawing({ id, bodyRef, list, source, resolution, hosts, active, pendingReveal, version, scale, rotation, markHandlers, m, pageKind }: Options) {
  const { results, settled, isFor } = resolution;
  const { regions, cells } = hosts;
  // The region layer is loaded the first time there is a region or a cited page to draw.
  const [overlay, setOverlay] = useState<typeof import('../../citations/overlay')>();
  const overlayRef = useLatest(overlay);
  // Keyboard stops for the shown citations (CIT-20), loaded with the first one to show.
  const [marks, setMarks] = useState<typeof import('../../citations/marks')>();
  const marksRef = useLatest(marks);
  const cellsRef = useLatest(cells);
  /** Where each text citation is drawn now. */
  const painted = useRef(new Map<string, Range[]>());

  // Paint the found citations that are drawn; reveal the active one once it is.
  useEffect(() => {
    const body = bodyRef.current;
    // Nothing to paint without citations; source() would join the whole text of an indexed document.
    const src = list.length ? source() : undefined;
    painted.current = new Map();
    if (!src || !settled || !isFor(src)) {
      clearCitations(id, body);
      return;
    }
    const others: Range[] = [];
    const current: Range[] = [];
    for (const r of results) {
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
  }, [id, bodyRef, source, results, settled, list, active, version, scale]); // eslint-disable-line react-hooks/exhaustive-deps

  // Regions and cited pages: drawn in a layer on each page (CIT-14), revealed once drawn.
  useEffect(() => {
    if (!regions || !settled) {
      overlay?.clearRegions(id);
      return;
    }
    if (!overlay) {
      if (results.some((r) => r.region) || list.some((c) => c.target.type === 'pages' || c.target.type === 'slide'))
        import('../../citations/overlay').then(setOverlay, (e: unknown) => warn('The citation overlay failed to load.', e));
      return;
    }
    overlay.paintCitationShapes(id, regions, list, results, active, rotation);
    const body = bodyRef.current;
    if (pendingReveal.current && pendingReveal.current === active && body) {
      const page = results.find((r) => r.id === active)?.page;
      const host = page ? regions.element(page - 1) : undefined;
      if (host !== null && overlay.revealRegion(id, active, body, host)) pendingReveal.current = undefined;
    }
  }, [id, bodyRef, regions, results, settled, list, active, version, rotation, overlay, pendingReveal]);

  // Cited cells (C3): the renderer draws them, including cells that mount later (windowing).
  useEffect(() => cells?.paint(settled ? results : [], active), [cells, results, settled, active]);
  useEffect(() => () => cells?.paint([], undefined), [cells]);

  // Keyboard marks over the shown citations, in document order (CIT-20). After the paint effects,
  // so the highlights and shapes they sit over are drawn.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const ids = settled ? documentOrder(results) : [];
    if (!ids.length) {
      marks?.clearMarks(body);
      return;
    }
    if (!marks) {
      import('../../citations/marks').then(setMarks, (e: unknown) => warn('Citation marks failed to load.', e));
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
  }, [id, bodyRef, results, settled, list, active, version, scale, rotation, overlay, marks, m, pageKind, cellsRef, markHandlers]);

  useEffect(
    () => () => {
      clearCitations(id, bodyRef.current);
      overlayRef.current?.clearRegions(id);
      marksRef.current?.clearMarks(bodyRef.current);
    },
    [id, bodyRef, overlayRef, marksRef],
  );

  return {
    /** Scroll a region into view. False when it is not drawn (`host`: the page's element, if known). */
    revealRegion: (cid: string, host: HTMLElement | null | undefined): boolean => {
      const body = bodyRef.current;
      return !!body && host !== null && !!overlayRef.current?.revealRegion(id, cid, body, host);
    },
    focusMark: (cid: string) => bodyRef.current && marksRef.current?.focusMark(bodyRef.current, cid),
    /** The citation drawn at a point, the active one first. */
    at: (x: number, y: number, current: string | undefined, shown: CitationResult[]): string | undefined => {
      const inCells = (cid: string) => {
        const box = cellsRef.current?.rect(cid);
        return !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
      };
      const isAt = (cid: string) => {
        const ranges = painted.current.get(cid);
        return (!!ranges && rangesHit(ranges, x, y)) || !!overlayRef.current?.regionHit(id, cid, x, y) || inCells(cid);
      };
      const drawn = [...painted.current.keys(), ...shown.filter((r) => r.region || r.cells).map((r) => r.id)];
      return (current ? [current, ...drawn] : drawn).find(isAt);
    },
  };
}

export type CitationDrawing = ReturnType<typeof useCitationDrawing>;
