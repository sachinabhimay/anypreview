/**
 * Remembering where the reader was: page, offset within it, zoom and rotation per document, kept
 * in local storage (or storage the host provides) for the most recently opened documents.
 */
import { useEffect, useRef, type RefObject } from 'react';
import type { NavigationHandle, Zoom } from './types';

/** The subset of the Web Storage API we use; pass your own to keep positions elsewhere. */
export type PositionStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface RememberPositionOptions {
  /** Identify the document yourself (e.g. a file id). Defaults to a fingerprint of its bytes. */
  key?: string;
  /** Where to keep positions. Defaults to `localStorage`. */
  storage?: PositionStorage;
  /** How many documents to remember (oldest are dropped). Defaults to 50. */
  limit?: number;
}

export interface SavedPosition {
  /** 1-based page / slide / sheet. */
  page?: number;
  /** How far down that page the view started (0–1). */
  offset?: number;
  /** Scroll position as a fraction, for documents without pages. */
  scroll?: number;
  zoom?: Zoom;
  rotation?: number;
  /** When it was saved (ms since epoch). */
  t: number;
}

const STORE_KEY = 'anypreview:positions';
/** Where 0.1 saved positions (before the rename); read once and moved. */
const OLD_STORE_KEY = 'doc-preview:positions';

function defaultStorage(): PositionStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined; // blocked storage (privacy settings, sandboxed frames)
  }
}

function readAll(storage: PositionStorage): Record<string, SavedPosition> {
  try {
    let raw = storage.getItem(STORE_KEY);
    if (raw === null) {
      raw = storage.getItem(OLD_STORE_KEY);
      if (raw !== null) {
        storage.setItem(STORE_KEY, raw);
        // Custom storages need only get and set; remove where possible.
        (storage as Partial<Storage>).removeItem?.(OLD_STORE_KEY);
      }
    }
    const parsed = JSON.parse(raw ?? '{}') as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, SavedPosition>) : {};
  } catch {
    return {};
  }
}

const validZoom = (z: unknown): Zoom | undefined =>
  z === 'auto' || z === 'fit-width' || z === 'fit-page' || z === 'actual' || (typeof z === 'number' && z >= 0.1 && z <= 10) ? (z as Zoom) : undefined;
const fraction = (v: unknown) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : undefined);

export function loadPosition(key: string, storage = defaultStorage()): SavedPosition | undefined {
  if (!storage) return undefined;
  const raw = readAll(storage)[key];
  if (!raw || typeof raw !== 'object') return undefined;
  // Stored data is untrusted: keep only well-formed fields.
  return {
    page: Number.isInteger(raw.page) && raw.page! >= 1 ? raw.page : undefined,
    offset: fraction(raw.offset),
    scroll: fraction(raw.scroll),
    zoom: validZoom(raw.zoom),
    rotation: raw.rotation === 90 || raw.rotation === 180 || raw.rotation === 270 ? raw.rotation : 0,
    t: typeof raw.t === 'number' ? raw.t : 0,
  };
}

export function savePosition(key: string, pos: Omit<SavedPosition, 't'>, storage = defaultStorage(), limit = 50) {
  if (!storage) return;
  try {
    const all = readAll(storage);
    all[key] = { ...pos, t: Date.now() };
    const keep = Object.entries(all)
      .filter(([, v]) => v && typeof v === 'object' && typeof v.t === 'number')
      .sort((a, b) => (b[1]?.t ?? 0) - (a[1]?.t ?? 0))
      .slice(0, Math.max(1, limit));
    storage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    // Full or blocked storage: remembering is best-effort.
  }
}

interface Tracked {
  zoom: Zoom;
  rotation: number;
  page?: number;
}

/**
 * Restores a saved position once the document has laid out, then keeps saving the position as the
 * reader moves. Restoring waits for the content to stop growing and is abandoned if the reader
 * scrolls, clicks or types first.
 */
export function usePositionMemory(opts: {
  enabled: boolean;
  docKey: string | undefined;
  saved: SavedPosition | undefined;
  bodyRef: RefObject<HTMLElement | null>;
  navRef: RefObject<NavigationHandle | null>;
  tracked: Tracked;
  ready: boolean;
  options?: RememberPositionOptions;
}) {
  const { enabled, docKey, saved, bodyRef, navRef, tracked, ready, options } = opts;
  const restoring = useRef(false);
  const trackedRef = useRef(tracked);
  trackedRef.current = tracked;

  // Restore.
  useEffect(() => {
    const body = bodyRef.current;
    if (!enabled || !docKey || !ready || !body) return;
    if (!saved || (!saved.page && !saved.scroll)) return;
    restoring.current = true;
    let cancelled = false;
    let timer = 0;
    const stop = () => {
      cancelled = true;
      restoring.current = false;
      window.clearTimeout(timer);
      body.removeEventListener('wheel', stop);
      body.removeEventListener('pointerdown', stop);
      body.removeEventListener('keydown', stop);
      body.removeEventListener('touchstart', stop);
    };
    body.addEventListener('wheel', stop, { passive: true });
    body.addEventListener('pointerdown', stop);
    body.addEventListener('keydown', stop);
    body.addEventListener('touchstart', stop, { passive: true });
    const started = performance.now();
    let lastHeight = -1;
    let stableSince = 0;
    const apply = () => {
      const nav = navRef.current;
      if (saved.page && nav) nav.goTo(saved.page, saved.offset);
      else if (saved.scroll !== undefined) body.scrollTop = saved.scroll * Math.max(0, body.scrollHeight - body.clientHeight);
    };
    // Wait until the layout settles (pages laid out, fonts loaded), then jump. For a short while
    // after, jump again if late content (highlighting, images, fonts) moves or resets the view.
    let appliedAt = 0;
    let appliedTop = 0;
    let appliedHeight = 0;
    const jump = (now: number) => {
      apply();
      appliedAt = now;
      appliedTop = body.scrollTop;
      appliedHeight = body.scrollHeight;
    };
    const tick = () => {
      if (cancelled) return;
      const h = body.scrollHeight;
      const now = performance.now();
      if (appliedAt) {
        if (now - appliedAt > 1500) {
          stop();
          return;
        }
        if (h !== appliedHeight || Math.abs(body.scrollTop - appliedTop) > 2) jump(now);
        timer = window.setTimeout(tick, 80);
        return;
      }
      if (h !== lastHeight) {
        lastHeight = h;
        stableSince = now;
      }
      // Content is in (no loading spinner), its height has held still, and pages can be navigated.
      const loaded = !body.querySelector('.dp-spinner');
      const settled = loaded && now - stableSince > 400 && (navRef.current || !saved.page);
      if (settled || now - started > 8000) jump(now);
      timer = window.setTimeout(tick, 80);
    };
    timer = window.setTimeout(tick, 80);
    return stop;
  }, [enabled, docKey, ready, saved, bodyRef, navRef]);

  // Save. A snapshot is taken while this document is on screen (on scroll, and when the page, zoom
  // or rotation change) and written shortly after; the last one is flushed when it closes.
  const { zoom, rotation, page } = tracked;
  const snapshot = useRef<Omit<SavedPosition, 't'> | undefined>(undefined);
  const flush = useRef<() => void>(() => {});
  useEffect(() => {
    const body = bodyRef.current;
    if (!enabled || !docKey || !ready || !body) return;
    let timer = 0;
    let trailing = 0;
    let lastTake = 0;
    const write = () => {
      window.clearTimeout(timer);
      timer = 0;
      if (snapshot.current) savePosition(docKey, snapshot.current, options?.storage, options?.limit);
    };
    const take = () => {
      window.clearTimeout(trailing);
      trailing = 0;
      lastTake = performance.now();
      if (restoring.current) return;
      const { zoom, rotation, page } = trackedRef.current;
      const pos = navRef.current?.getPosition?.();
      const max = body.scrollHeight - body.clientHeight;
      snapshot.current = {
        page: pos?.page ?? page,
        offset: pos ? Math.round(pos.offset * 1e4) / 1e4 : undefined,
        scroll: max > 0 ? Math.round((body.scrollTop / max) * 1e4) / 1e4 : 0,
        zoom,
        rotation,
      };
      window.clearTimeout(timer);
      timer = window.setTimeout(write, 400);
    };
    // Timers, not animation frames: frames pause in background tabs, and a scroll there still counts.
    flush.current = () => {
      if (performance.now() - lastTake > 150) take();
      else if (!trailing) trailing = window.setTimeout(take, 150);
    };
    const onScroll = () => flush.current();
    body.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pagehide', write);
    const onVisibility = () => document.visibilityState === 'hidden' && write();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      body.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', write);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(trailing);
      flush.current = () => {};
      if (timer) write();
      snapshot.current = undefined;
    };
  }, [enabled, docKey, ready, bodyRef, navRef, options?.storage, options?.limit]);

  // Sheets, zoom and rotation change without scrolling the body.
  useEffect(() => {
    flush.current();
  }, [zoom, rotation, page]);
}
