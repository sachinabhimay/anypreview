/**
 * A spreadsheet read one sheet at a time: in the parse worker when the file is large (see parse.ts),
 * which keeps it open, otherwise in place.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Workbook } from '@anypreview/core';
import type { SessionRequest, SheetResult, WorkbookKind, WorkbookReader } from './parsers';
import { loadedOpener, preloadParser } from './parser-loaders';
import { modelOf, parsesInPlace, parseWorker } from './parse';
import type { ViewerOptions } from './types';
import { toError } from './util';

/** Raised when the worker stops while a workbook is open in it; the hook reopens it in place. */
class WorkerLost extends Error {
  override name = 'WorkerLost';
}

function ask<T>(message: (id: number) => SessionRequest): Promise<T> {
  return parseWorker.request(
    message,
    (reply) => modelOf<T>(reply),
    () => {
      throw new WorkerLost();
    },
  );
}

const closeSession = (handle: number) => parseWorker.post({ id: 0, session: 'close', handle });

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

/** Nothing read yet. */
const blank = (key: object): Loaded => ({ key, media: new Map(), sheetErrors: new Map() });

const failed = (key: object, err: unknown): Loaded => ({ ...blank(key), error: toError(err) });

/** The workbook as opened, with its first sheet when that came along. */
const opened = (key: object, r: { workbook: Workbook; first?: SheetResult }): Loaded => {
  const base: Loaded = { ...blank(key), workbook: r.workbook };
  return r.first ? merge(base, r.first) : base;
};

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
export function useWorkbook(kind: WorkbookKind, bytes: Uint8Array, options: ViewerOptions, active?: number): WorkbookState {
  const inPlace = parsesInPlace(bytes, options);
  const key = useMemo(() => ({}), [kind, bytes, inPlace]); // eslint-disable-line react-hooks/exhaustive-deps
  // In place: opened during render (no spinner flash), sheets read on demand.
  const local = useRef<{ key: object; reader?: WorkbookReader }>(undefined);
  const openHere = useCallback((): Loaded => {
    const open = loadedOpener(kind);
    // Not loaded yet (normally it comes with the renderer): pending until openLater has it.
    if (!open) return blank(key);
    try {
      const reader = open(bytes);
      local.current = { key, reader };
      return opened(key, reader);
    } catch (err) {
      return failed(key, err);
    }
  }, [kind, bytes, key]);
  /** Open here once the spreadsheet parsers have loaded. */
  const openLater = useCallback(() => {
    preloadParser(kind).then(
      () => setState((s) => (s.key === key ? openHere() : s)),
      (err: unknown) => setState((s) => (s.key === key ? failed(key, err) : s)),
    );
  }, [kind, key, openHere]);
  const [state, setState] = useState<Loaded>(() => (inPlace ? openHere() : blank(key)));
  let current = state;
  if (state.key !== key) {
    current = inPlace ? openHere() : blank(key);
    setState(current);
  }
  // Read in place, the sheet on screen is read during render, so switching tabs never shows a spinner.
  const reader = local.current?.key === key ? local.current.reader : undefined;
  if (reader && active !== undefined && current.workbook?.sheets[active]?.pending && !current.sheetErrors.has(active)) {
    try {
      current = merge(current, reader.readSheet(active));
    } catch (err) {
      current = { ...current, sheetErrors: new Map(current.sheetErrors).set(active, toError(err)) };
    }
    setState(current);
  }
  const handle = useRef<{ key: object; handle: number; asked: Set<number> } | undefined>(undefined);

  useEffect(() => {
    if (inPlace) {
      if (!loadedOpener(kind)) openLater();
      return;
    }
    if (!parseWorker.start(options.createParseWorker)) {
      openLater();
      return;
    }
    let alive = true;
    ask<{ handle: number; workbook: Workbook; first?: SheetResult }>((id) => ({ id, session: 'open', kind, bytes })).then(
      (r) => {
        if (!alive) return closeSession(r.handle);
        handle.current = { key, handle: r.handle, asked: new Set(r.first ? [r.first.index] : []) };
        setState(opened(key, r));
      },
      (err: unknown) => {
        if (!alive) return;
        if (err instanceof WorkerLost) openLater();
        else setState(failed(key, err));
      },
    );
    return () => {
      alive = false;
      const h = handle.current;
      if (h?.key === key) {
        handle.current = undefined;
        closeSession(h.handle);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, inPlace]);

  const load = useCallback(
    (index: number) => {
      const sheet = current.workbook?.sheets[index];
      if (!sheet?.pending || current.sheetErrors.has(index)) return;
      const fail = (err: unknown) =>
        setState((s) => (s.key === key ? { ...s, sheetErrors: new Map(s.sheetErrors).set(index, toError(err)) } : s));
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
      ask<SheetResult>((id) => ({ id, session: 'sheet', handle: h.handle, index })).then(
        (r) => setState((s) => (s.key === key ? merge(s, r) : s)),
        (err: unknown) => {
          if (!(err instanceof WorkerLost)) return fail(err);
          // The worker went away: reopen the file here. Its sheets are then read in place on demand.
          handle.current = undefined;
          openLater();
        },
      );
    },
    [current, key, openLater],
  );

  const sheetError = useCallback((index: number) => current.sheetErrors.get(index), [current]);
  const status = current.error ? 'error' : current.workbook ? 'ready' : 'pending';
  return { status, error: current.error, workbook: current.workbook, media: current.media, load, sheetError };
}
