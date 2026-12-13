import { useEffect, useRef, useState } from 'react';
import { PixelsPerInch, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import { useLatest } from '../../useLatest';
import { warn } from '../../util';
import { pageSearchText } from './worker';

/** A page's size at 100% (CSS px), with its own rotation. */
interface PageSize {
  w: number;
  h: number;
  rotate: number;
}

/**
 * Reads something from every page in the background, handing over what there is every 25 pages (and
 * letting the page breathe then, on long documents). Returns how to stop.
 */
function readPages<T>(doc: PDFDocumentProxy, read: (page: PDFPageProxy) => T | Promise<T>, publish: (values: Array<T | undefined>) => void, failed: string): () => void {
  let alive = true;
  const values: Array<T | undefined> = [];
  (async () => {
    for (let n = 1; n <= doc.numPages && alive; n++) {
      values[n - 1] = await read(await doc.getPage(n));
      if (n % 25 === 0 || n === doc.numPages) {
        if (!alive) return;
        publish([...values]);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  })().catch((err: unknown) => warn(failed, err));
  return () => {
    alive = false;
  };
}

/** What is known of pages that are not drawn: sizes, text, and where their lines start. */
export function usePdfPages(doc: PDFDocumentProxy, remote: boolean) {
  // Background passes read every page's size (placeholders get their real size) and text (search
  // counts matches on pages that are not drawn). For a file read in pieces, reading all the text
  // would download nearly all of it, so the text pass waits for the first search, and sizes are
  // not read ahead at all.
  const [pages, setPages] = useState<{ sizes: Array<PageSize | undefined>; texts: Array<string | undefined>; version: number }>({ sizes: [], texts: [], version: 0 });
  const [wantText, setWantText] = useState(!remote);
  const wantTextRef = useLatest(wantText);
  useEffect(() => {
    setWantText(!remote);
    setPages({ sizes: [], texts: [], version: 0 });
  }, [doc, remote]);
  useEffect(() => {
    // A remote file's pages are often spread through the whole file, so reading every size would
    // fetch most of it: undrawn pages keep page 1's size and take their own as they are drawn.
    if (remote) return;
    return readPages(
      doc,
      (page) => {
        const vp = page.getViewport({ scale: PixelsPerInch.PDF_TO_CSS_UNITS, rotation: page.rotate });
        return { w: vp.width, h: vp.height, rotate: page.rotate };
      },
      (sizes) => setPages((p) => ({ ...p, sizes, version: p.version + 1 })),
      'could not read PDF page sizes',
    );
  }, [doc, remote]);
  useEffect(() => {
    if (!wantText) return;
    return readPages(
      doc,
      async (page) => pageSearchText(await page.getTextContent()),
      (texts) => setPages((p) => ({ ...p, texts, version: p.version + 1 })),
      'could not read PDF page text',
    );
  }, [doc, wantText]);

  // Where each page's text lines start (C5C), read on demand for pages that citations land on:
  // citations order text on pages that are not drawn by it. Nothing is read without citations.
  const lineTopsCache = useRef({ doc, map: new Map<number, Promise<{ tops: Uint32Array; topAt: typeof import('./tops').topAt } | undefined>>() });
  if (lineTopsCache.current.doc !== doc) lineTopsCache.current = { doc, map: new Map() };
  const lineTopsOf = (u: number) => {
    const cache = lineTopsCache.current.map;
    let p = cache.get(u);
    if (!p) {
      p = Promise.all([import('./tops'), doc.getPage(u + 1)])
        .then(async ([m, page]) => ({ tops: m.lineTops(await page.getTextContent(), page.view, page.rotate), topAt: m.topAt }))
        .catch((err: unknown) => {
          warn('could not read PDF text positions', err);
          return undefined;
        });
      cache.set(u, p);
    }
    return p;
  };

  return {
    /** Changes as sizes and texts arrive. */
    version: pages.version,
    sizes: pages.sizes,
    /** A page's text (0-based) once read; asking starts the text pass for a remote file. */
    text: (u: number): string | undefined => {
      if (!wantTextRef.current) setWantText(true);
      return pages.texts[u];
    },
    /** How far down its page the line at a text offset starts. */
    top: (u: number, offset: number) => lineTopsOf(u).then((t) => t && t.topAt(t.tops, offset)),
  };
}
