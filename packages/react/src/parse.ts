/**
 * Parsing off the main thread. Large Office / OpenDocument / CSV files are parsed in one shared
 * module worker, so the page stays responsive while they load; small files parse in place (a
 * worker round trip costs more than it saves). Falls back to the main thread wherever workers are
 * unavailable (blocked by a Content-Security-Policy, server rendering) or turned off.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Sheet, Workbook } from '@anypreview/core';
import { openWorkbook, PARSERS, type ParseArgs, type ParseKind, type ParseRequest, type ParseResponse, type ParseResult, type SessionRequest, type SheetResult, type WorkbookReader } from './parsers';
import type { ViewerOptions } from './types';

/** Files at least this big are parsed in the worker. */
export const WORKER_MIN_BYTES = 512 * 1024;

let worker: Worker | undefined;
let workerBroken = false;
let nextId = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; fallback: () => void }>();

function getWorker(create?: () => Worker): Worker | undefined {
  if (workerBroken || typeof Worker === 'undefined') return undefined;
  if (worker) return worker;
  try {
    worker = create ? create() : new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    workerBroken = true;
    return undefined;
  }
  worker.onmessage = (e: MessageEvent<ParseResponse>) => {
    const job = pending.get(e.data.id);
    if (!job) return;
    pending.delete(e.data.id);
    if ('error' in e.data) {
      const err = new Error(e.data.error.message);
      err.name = e.data.error.name;
      job.reject(err);
    } else job.resolve(e.data.model);
  };
  // The worker could not load (CSP, bundler setup): parse everything in place from now on.
  worker.onerror = (e) => {
    e.preventDefault?.();
    workerBroken = true;
    worker?.terminate();
    worker = undefined;
    for (const job of pending.values()) job.fallback();
    pending.clear();
  };
  return worker;
}

function parseHere<K extends ParseKind>(kind: K, bytes: Uint8Array, args?: ParseArgs<K>): ParseResult<K> {
  return (PARSERS[kind] as (b: Uint8Array, a: unknown) => ParseResult<K>)(bytes, args ?? {});
}

/** Parse a document, in the worker when it is large enough and workers are allowed. */
export function parseDocument<K extends ParseKind>(kind: K, bytes: Uint8Array, args: ParseArgs<K> | undefined, options: ViewerOptions = {}): Promise<ParseResult<K>> {
  const w = options.workers !== false && bytes.length >= WORKER_MIN_BYTES ? getWorker(options.createParseWorker) : undefined;
  if (!w) {
    try {
      return Promise.resolve(parseHere(kind, bytes, args));
    } catch (err) {
      return Promise.reject(err);
    }
  }
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const fallback = () => {
      try {
        resolve(parseHere(kind, bytes, args));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, fallback });
    // The renderer keeps its bytes (download, print), so they are copied, not transferred.
    w.postMessage({ id, kind, bytes, args } satisfies ParseRequest);
  });
}

export type Parsed<T> = { status: 'pending' } | { status: 'ready'; model: T } | { status: 'error'; error: Error };

/**
 * A renderer's parsed document. Small inputs are parsed during render (no flash of a spinner);
 * large ones resolve from the worker.
 */
export function useParsed<K extends ParseKind>(kind: K, bytes: Uint8Array, options: ViewerOptions, args?: ParseArgs<K>): Parsed<ParseResult<K>> {
  const argsKey = JSON.stringify(args ?? {});
  const inPlace = options.workers === false || bytes.length < WORKER_MIN_BYTES || typeof Worker === 'undefined';
  const sync = useMemo((): Parsed<ParseResult<K>> | undefined => {
    if (!inPlace) return undefined;
    try {
      return { status: 'ready', model: parseHere(kind, bytes, args) };
    } catch (err) {
      return { status: 'error', error: err instanceof Error ? err : new Error(String(err)) };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inPlace, kind, bytes, argsKey]);
  const [async, setAsync] = useState<{ key: unknown; result: Parsed<ParseResult<K>> }>();
  const key = useMemo(() => ({}), [kind, bytes, argsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (inPlace) return;
    let alive = true;
    parseDocument(kind, bytes, args, options).then(
      (model) => alive && setAsync({ key, result: { status: 'ready', model } }),
      (err: unknown) => alive && setAsync({ key, result: { status: 'error', error: err instanceof Error ? err : new Error(String(err)) } }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, inPlace]);
  if (sync) return sync;
  return async && async.key === key ? async.result : { status: 'pending' };
}

/** Raised when the worker stops while a workbook is open in it; the hook reopens it in place. */
class WorkerLost extends Error {
  override name = 'WorkerLost';
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

function ask<T>(w: Worker, msg: WithoutId<SessionRequest>, transfer?: Transferable[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, fallback: () => reject(new WorkerLost()) });
    w.postMessage({ ...msg, id }, transfer ?? []);
  });
}

export interface WorkbookState {
  status: 'pending' | 'ready' | 'error';
  error?: Error;
  /** Sheet names, states and styles; sheets not read yet have `pending: true`. */
  workbook?: Workbook;
  /** Images of the sheets read so far. */
  media: Workbook['media'];
  /** Ask for a sheet that is still pending (does nothing when it is read or on its way). */
  load(index: number): void;
  /** A sheet that could not be read. */
  sheetError(index: number): Error | undefined;
}

interface Loaded {
  key: object;
  workbook?: Workbook;
  media: Workbook['media'];
  error?: Error;
  sheetErrors: Map<number, Error>;
}

const merge = (cur: Loaded, r: SheetResult): Loaded => {
  if (!cur.workbook) return cur;
  const sheets = [...cur.workbook.sheets];
  sheets[r.index] = r.sheet;
  const media = r.media.size ? new Map([...cur.media, ...r.media]) : cur.media;
  return { ...cur, workbook: { ...cur.workbook, sheets, media }, media };
};

/**
 * A spreadsheet opened for reading one sheet at a time. Large files are opened in the worker, which
 * keeps the file and reads each sheet when its tab is first shown; the first visible sheet comes
 * with the workbook. Small files (and anywhere workers are unavailable) are read in place.
 */
export function useWorkbook(kind: 'xlsx' | 'ods', bytes: Uint8Array, options: ViewerOptions, active?: number): WorkbookState {
  const inPlace = options.workers === false || bytes.length < WORKER_MIN_BYTES || typeof Worker === 'undefined';
  const key = useMemo(() => ({}), [kind, bytes, inPlace]); // eslint-disable-line react-hooks/exhaustive-deps
  // In place: opened during render (no spinner flash), sheets read on demand.
  const local = useRef<{ key: object; reader?: WorkbookReader }>(undefined);
  const openHere = useCallback((): Loaded => {
    try {
      const reader = openWorkbook(kind, bytes);
      local.current = { key, reader };
      const base: Loaded = { key, workbook: reader.workbook, media: new Map(), sheetErrors: new Map() };
      return reader.first ? merge(base, reader.first) : base;
    } catch (err) {
      return { key, error: err instanceof Error ? err : new Error(String(err)), media: new Map(), sheetErrors: new Map() };
    }
  }, [kind, bytes, key]);
  const [state, setState] = useState<Loaded>(() => (inPlace ? openHere() : { key, media: new Map(), sheetErrors: new Map() }));
  let current = state;
  if (state.key !== key) {
    current = inPlace ? openHere() : { key, media: new Map(), sheetErrors: new Map() };
    setState(current);
  }
  // Read in place, the sheet on screen is read during render, so switching tabs never shows a spinner.
  const reader = local.current?.key === key ? local.current.reader : undefined;
  if (reader && active !== undefined && current.workbook?.sheets[active]?.pending && !current.sheetErrors.has(active)) {
    try {
      current = merge(current, reader.readSheet(active));
    } catch (err) {
      current = { ...current, sheetErrors: new Map(current.sheetErrors).set(active, err instanceof Error ? err : new Error(String(err))) };
    }
    setState(current);
  }
  const handle = useRef<{ key: object; w: Worker; handle: number; asked: Set<number> } | undefined>(undefined);

  useEffect(() => {
    if (inPlace) return;
    const w = getWorker(options.createParseWorker);
    if (!w) {
      setState(openHere());
      return;
    }
    let alive = true;
    ask<{ handle: number; workbook: Workbook; first?: SheetResult }>(w, { session: 'open', kind, bytes }).then(
      (r) => {
        if (!alive) return void w.postMessage({ id: 0, session: 'close', handle: r.handle } satisfies SessionRequest);
        handle.current = { key, w, handle: r.handle, asked: new Set(r.first ? [r.first.index] : []) };
        const base: Loaded = { key, workbook: r.workbook, media: new Map(), sheetErrors: new Map() };
        setState(r.first ? merge(base, r.first) : base);
      },
      (err: unknown) => {
        if (!alive) return;
        if (err instanceof WorkerLost) setState(openHere());
        else setState({ key, error: err instanceof Error ? err : new Error(String(err)), media: new Map(), sheetErrors: new Map() });
      },
    );
    return () => {
      alive = false;
      const h = handle.current;
      if (h?.key === key) {
        handle.current = undefined;
        h.w.postMessage({ id: 0, session: 'close', handle: h.handle } satisfies SessionRequest);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, inPlace]);

  const load = useCallback(
    (index: number) => {
      const sheet = current.workbook?.sheets[index];
      if (!sheet?.pending || current.sheetErrors.has(index)) return;
      const fail = (err: unknown) =>
        setState((s) => (s.key === key ? { ...s, sheetErrors: new Map(s.sheetErrors).set(index, err instanceof Error ? err : new Error(String(err))) } : s));
      const reader = local.current?.key === key ? local.current.reader : undefined;
      if (reader) {
        // Normally read during render already (see above).
        try {
          const r = reader.readSheet(index);
          setState((s) => (s.key === key ? merge(s, r) : s));
        } catch (err) {
          fail(err);
        }
        return;
      }
      const h = handle.current;
      if (!h || h.key !== key || h.asked.has(index)) return;
      h.asked.add(index);
      ask<SheetResult>(h.w, { session: 'sheet', handle: h.handle, index }).then(
        (r) => setState((s) => (s.key === key ? merge(s, r) : s)),
        (err: unknown) => {
          if (!(err instanceof WorkerLost)) return fail(err);
          // The worker went away: reopen the file here. Its sheets are then read in place on demand.
          handle.current = undefined;
          setState(openHere());
        },
      );
    },
    [current, key, openHere],
  );

  const sheetError = useCallback((index: number) => current.sheetErrors.get(index), [current]);
  const status = current.error ? 'error' : current.workbook ? 'ready' : 'pending';
  return { status, error: current.error, workbook: current.workbook, media: current.media, load, sheetError };
}

export type { Sheet };
