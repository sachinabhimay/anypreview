/**
 * Parsing off the main thread. Large Office / OpenDocument / CSV files are parsed in one shared
 * module worker, so the page stays responsive while they load; small files parse in place (a
 * worker round trip costs more than it saves). Falls back to the main thread wherever workers are
 * unavailable (blocked by a Content-Security-Policy, server rendering) or turned off. Workbooks,
 * which are read sheet by sheet, have a hook of their own (see useWorkbook.ts).
 */
import { useEffect, useMemo, useState } from 'react';
import type { DocKind } from '@anypreview/core';
import type { ParseArgs, ParseKind, ParseRequest, ParseResponse, ParseResult, Parsers, SessionRequest } from './parsers';
import { loadedParser, loadParser } from './parser-loaders';
import type { ViewerOptions } from './types';
import { toError } from './util';
import { WorkerClient } from './worker-client';

/** Files at least this big are parsed in the worker. */
const WORKER_MIN_BYTES = 512 * 1024;

/** Whether a file is parsed on this thread. */
export const parsesInPlace = (bytes: Uint8Array, options: ViewerOptions): boolean => options.workers === false || bytes.length < WORKER_MIN_BYTES || typeof Worker === 'undefined';

/** The kind a renderer asks the parsers for: the document's own, or the first of `kinds` for one it was handed under another name. */
export const parserKind = <K extends ParseKind>(kind: DocKind, kinds: readonly [K, ...K[]]): K => kinds.find((k) => k === kind) ?? kinds[0];

export const parseWorker = new WorkerClient<ParseRequest | SessionRequest, ParseResponse>({
  spawn: () => new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' }),
  jobOf: (reply) => reply.id,
});

/** The model in a reply, or the parser's error as it was thrown in the worker. */
export function modelOf<T>(reply: ParseResponse): T {
  if (!('error' in reply)) return reply.model as T;
  const err = new Error(reply.error.message);
  err.name = reply.error.name;
  throw err;
}

function run<K extends ParseKind>(parser: Parsers[K], bytes: Uint8Array, args?: ParseArgs<K>): ParseResult<K> {
  return (parser as (b: Uint8Array, a: unknown) => ParseResult<K>)(bytes, args ?? {});
}

/** Parse on this thread, once the parser's chunk has loaded. */
function parseHere<K extends ParseKind>(kind: K, bytes: Uint8Array, args?: ParseArgs<K>): Promise<ParseResult<K>> {
  return loadParser(kind).then((parser) => run(parser, bytes, args));
}

/** Parse a document, in the worker when it is large enough and workers are allowed. */
export function parseDocument<K extends ParseKind>(kind: K, bytes: Uint8Array, args: ParseArgs<K> | undefined, options: ViewerOptions = {}): Promise<ParseResult<K>> {
  if (parsesInPlace(bytes, options) || !parseWorker.start(options.createParseWorker)) return parseHere(kind, bytes, args);
  // The renderer keeps its bytes (download, print), so they are copied, not transferred.
  return parseWorker.request(
    (id) => ({ id, kind, bytes, args }),
    (reply) => modelOf<ParseResult<K>>(reply),
    () => parseHere(kind, bytes, args),
  );
}

export type Parsed<T> = { status: 'pending' } | { status: 'ready'; model: T } | { status: 'error'; error: Error };

/**
 * A renderer's parsed document. Small inputs are parsed during render (no flash of a spinner);
 * large ones resolve from the worker.
 */
export function useParsed<K extends ParseKind>(kind: K, bytes: Uint8Array, options: ViewerOptions, args?: ParseArgs<K>): Parsed<ParseResult<K>> {
  const argsKey = JSON.stringify(args ?? {});
  const inPlace = parsesInPlace(bytes, options);
  const key = useMemo(() => ({}), [kind, bytes, argsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // The registry loads a renderer's parsers with its chunk, so this is normally there. Decided once
  // per document: if it arrives later, the effect below parses, and this must not parse again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const parser = useMemo(() => (inPlace ? loadedParser(kind) : undefined), [key, inPlace]);
  const sync = useMemo((): Parsed<ParseResult<K>> | undefined => {
    if (!parser) return undefined;
    try {
      return { status: 'ready', model: run(parser, bytes, args) };
    } catch (err) {
      return { status: 'error', error: toError(err) };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parser, key]);
  const [async, setAsync] = useState<{ key: unknown; result: Parsed<ParseResult<K>> }>();
  useEffect(() => {
    if (parser) return;
    let alive = true;
    parseDocument(kind, bytes, args, options).then(
      (model) => alive && setAsync({ key, result: { status: 'ready', model } }),
      (err: unknown) => alive && setAsync({ key, result: { status: 'error', error: toError(err) } }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, parser]);
  if (sync) return sync;
  return async && async.key === key ? async.result : { status: 'pending' };
}
