/**
 * Parsing off the main thread. Large Office / OpenDocument / CSV files are parsed in one shared
 * module worker, so the page stays responsive while they load; small files parse in place (a
 * worker round trip costs more than it saves). Falls back to the main thread wherever workers are
 * unavailable (blocked by a Content-Security-Policy, server rendering) or turned off.
 */
import { useEffect, useMemo, useState } from 'react';
import { PARSERS, type ParseArgs, type ParseKind, type ParseRequest, type ParseResponse, type ParseResult } from './parsers';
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
