import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Citation, CitationResult, CitationText } from '../../citations/types';
import type { RendererInfo } from '../../types';
import { useLatest } from '../../useLatest';
import { warn } from '../../util';
import type { CitationOptions } from './types';

/** What the renderer offers citations beyond text: pages, cells (C3), slides, attachments, and places in formats without pages (C6). */
export function useHosts({ regionPages: regions, citationCells: cells, citationSlides: slides, citationAttachments: attachments, citationLocate: locate }: RendererInfo) {
  return useMemo(() => ({ regions, cells, slides, attachments, locate }), [regions, cells, slides, attachments, locate]);
}

export type Hosts = ReturnType<typeof useHosts>;

/** What a resolve was for: anything else needs another one. */
interface Run {
  list: Citation[];
  text: string | undefined;
  hosts?: Hosts;
}

interface Options {
  list: Citation[];
  /** The document's text; null: it has none; undefined: not ready. */
  source: () => CitationText | null | undefined;
  hosts: Hosts;
  searchIndex: RendererInfo['searchIndex'];
  /** Changes with the drawn document. */
  version: number;
  pageCount: number;
  rotation: number;
  resetKey: unknown;
  callbacks: RefObject<CitationOptions>;
  onResolved: (results: CitationResult[]) => void;
}

const NONE: Citation[] = [];

/** Each citation's status and place, resolved again whenever the list, the text or the hosts change. */
export function useCitationResults({ list, source, hosts, searchIndex, version, pageCount, rotation, resetKey, callbacks, onResolved }: Options) {
  const [found, setFound] = useState<{ list: Citation[]; map: Map<string, CitationResult> }>({ list: NONE, map: new Map() });
  const keep = (results: CitationResult[]) => setFound({ list, map: new Map(results.map((r) => [r.id, r])) });
  const resolver = useRef<typeof import('../../citations/resolve')>(undefined);
  // `measured`: pages whose text citations were measured drawn (C5C).
  const resolved = useRef<Run & { measured?: Set<number> }>(undefined);
  const inflight = useRef<Run & { ac: AbortController }>(undefined);
  const rotationRef = useLatest(rotation);
  const cancel = () => {
    inflight.current?.ac.abort();
    inflight.current = undefined;
  };

  // A new document: nothing resolved yet.
  useEffect(() => {
    resolved.current = undefined;
    cancel();
    setFound({ list: NONE, map: new Map() });
  }, [resetKey]);

  useEffect(() => {
    if (!list.length) {
      cancel();
      resolved.current = { list, text: undefined };
      keep([]);
      return;
    }
    const src = source();
    if (src === undefined) return; // not ready: pending
    const text = src?.text;
    const same = (r?: Run) => r && r.list === list && r.text === text && r.hosts === hosts;
    if (same(resolved.current) || same(inflight.current)) return;
    cancel();
    const ac = new AbortController();
    const run = { list, text, hosts, ac };
    inflight.current = run;
    if (resolved.current?.list !== list) keep([]);
    const measured = new Set<number>();
    void import('../../citations/resolve')
      .then((mod) => {
        resolver.current = mod;
        const { workers, createMatchWorker } = callbacks.current;
        return mod.resolveInView(list, src, { pageCount, ...hosts, signal: ac.signal, workers, createMatchWorker, rotation: rotationRef.current, index: searchIndex, measured });
      })
      .then(
        (results) => {
          if (ac.signal.aborted || inflight.current !== run) return;
          inflight.current = undefined;
          resolved.current = { list, text, hosts, measured };
          keep(results);
          onResolved(results);
          callbacks.current.onCitationsResolved?.(results);
        },
        (e: unknown) => {
          if ((e as Error)?.name !== 'AbortError') warn('Citations could not be resolved.', e);
        },
      );
  }, [list, version, source, pageCount, hosts, callbacks]); // eslint-disable-line react-hooks/exhaustive-deps

  // Text on pages drawn since resolving is measured there, once per page (C5C): its order may
  // change then, quietly (nothing is announced), and never again for that page.
  const { regions } = hosts;
  useEffect(() => {
    const run = resolved.current;
    // source() joins the whole text of an indexed document: only after the cheap checks.
    if (!run?.measured || !regions || found.list !== list) return;
    const src = source();
    if (!src || src.text !== run.text) return;
    const next = resolver.current?.remeasure([...found.map.values()], src.ranges, regions.element, rotation, run.measured);
    if (next) keep(next);
  }, [version, found, list, regions, rotation, source]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => cancel, []);

  const settled = found.list === list;
  const results = useMemo(() => list.map((c) => (settled ? found.map.get(c.id) : undefined) ?? { id: c.id, status: 'pending' as const }), [list, found, settled]);
  return {
    /** In list order; `pending` until the text is ready. */
    results,
    /** The results are for this list. */
    settled,
    /** Whether the offsets in the results are offsets in this text. */
    isFor: (src: CitationText) => !!resolved.current && resolved.current.text === src.text,
  };
}
