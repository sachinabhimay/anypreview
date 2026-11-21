import { useEffect } from 'react';

interface Entry {
  urls: Map<string, string>;
  refs: number;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * blob: URLs cached per source object and reference-counted. Revocation is deferred, so React
 * StrictMode's mount → unmount → mount (and quick re-renders) never see a revoked URL.
 */
const cache = new WeakMap<object, Entry>();
const RELEASE_DELAY = 1000;

function release(key: object, entry: Entry) {
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    if (entry.refs > 0) return;
    entry.urls.forEach((u) => URL.revokeObjectURL(u));
    cache.delete(key);
  }, RELEASE_DELAY);
}

function acquire(key: object, make: () => Iterable<[string, Blob]>): Entry {
  let entry = cache.get(key);
  if (!entry) {
    entry = { urls: new Map(), refs: 0 };
    for (const [id, blob] of make()) entry.urls.set(id, URL.createObjectURL(blob));
    cache.set(key, entry);
    // If no component ever mounts with it (render discarded), clean up anyway.
    release(key, entry);
  }
  return entry;
}

/** Several blob: URLs for one source object (e.g. all images inside a document). */
export function useBlobUrls(key: object, make: () => Iterable<[string, Blob]>): Map<string, string> {
  const entry = acquire(key, make);
  useEffect(() => {
    const e = acquire(key, make);
    e.refs++;
    clearTimeout(e.timer);
    return () => {
      e.refs--;
      if (e.refs <= 0) release(key, e);
    };
    // `make` is only used the first time a key is seen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return entry.urls;
}

/** A blob: URL for some bytes, revoked after the last user unmounts. */
export function useObjectUrl(data: Uint8Array, mime: string): string | undefined {
  return useBlobUrls(data, () => [['url', new Blob([data as BlobPart], { type: mime })]]).get('url');
}
