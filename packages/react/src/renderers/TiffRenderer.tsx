import { useEffect, useMemo, useRef, useState } from 'react';
import type { DecodedTiffPage, TiffPageInfo } from '@anypreview/core';
import { decodeTiffPage, readTiff } from '@anypreview/core/internal/tiff/decode';
import type { RendererProps } from '../types';
import { useFitScale, usePageTracking } from '../fit';
import { domThumbnails } from '../outline';
import { useI18n } from '../messages';
import type { PrintJob } from '../print';
import { toError } from '../util';

/** Upright size of a page after its EXIF-style orientation (5–8 swap width and height). */
const upright = (p: { width: number; height: number; orientation: number }) => (p.orientation >= 5 ? { w: p.height, h: p.width } : { w: p.width, h: p.height });

/** Canvas transform that draws a w×h image upright for each orientation value. */
function orientationTransform(o: number, w: number, h: number): [number, number, number, number, number, number] {
  switch (o) {
    case 2:
      return [-1, 0, 0, 1, w, 0];
    case 3:
      return [-1, 0, 0, -1, w, h];
    case 4:
      return [1, 0, 0, -1, 0, h];
    case 5:
      return [0, 1, 1, 0, 0, 0];
    case 6:
      return [0, 1, -1, 0, h, 0];
    case 7:
      return [0, -1, -1, 0, h, w];
    case 8:
      return [0, -1, 1, 0, 0, w];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
}

/** Decoded page → upright PNG blob URL. JPEG tiles are decoded by the browser. */
async function pageToUrl(page: DecodedTiffPage): Promise<string> {
  const src = document.createElement('canvas');
  src.width = page.width;
  src.height = page.height;
  const ctx = src.getContext('2d')!;
  if (page.rgba) ctx.putImageData(new ImageData(page.rgba as Uint8ClampedArray<ArrayBuffer>, page.width, page.height), 0, 0);
  else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, page.width, page.height);
    for (const t of page.jpegTiles ?? []) {
      const bmp = await createImageBitmap(new Blob([t.data as BlobPart], { type: 'image/jpeg' }));
      ctx.drawImage(bmp, t.x, t.y);
      bmp.close();
    }
  }
  let out = src;
  if (page.orientation > 1 && page.orientation <= 8) {
    const { w, h } = upright(page);
    out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const o = out.getContext('2d')!;
    o.setTransform(...orientationTransform(page.orientation, page.width, page.height));
    o.drawImage(src, 0, 0);
  }
  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not draw this page.');
  return URL.createObjectURL(blob);
}

/** Paper size in CSS px: from the resolution, else scaled to fit a letter / A4 sheet. */
function printSize(w: number, h: number, dpi: { x: number; y: number } | undefined) {
  if (dpi) return { w: (w * 96) / dpi.x, h: (h * 96) / dpi.y };
  const k = Math.min(1, (w > h ? 1056 : 816) / w, (w > h ? 816 : 1056) / h);
  return { w: w * k, h: h * k };
}

type PageState = { url: string } | { error: string } | undefined;

/** Shared, so a file that fails to parse doesn't give the effects a new array every render. */
const NO_PAGES: TiffPageInfo[] = [];

export default function TiffRenderer({ data, zoom, rotation, onInfo, registerNavigation }: RendererProps) {
  const parsed = useMemo((): { pages: TiffPageInfo[] } | { error: string } => {
    try {
      return readTiff(data);
    } catch (err) {
      return { error: toError(err).message };
    }
  }, [data]);
  const pages = 'pages' in parsed ? parsed.pages : NO_PAGES;
  const [states, setStates] = useState<PageState[]>([]);
  const { m } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);

  // Decode pages one after another, yielding between them so the page stays responsive.
  useEffect(() => {
    if (!pages.length) return;
    let alive = true;
    const urls: string[] = [];
    setStates([]);
    void (async () => {
      for (let i = 0; i < pages.length && alive; i++) {
        let state: PageState;
        try {
          const url = await pageToUrl(decodeTiffPage(data, pages[i]!));
          urls.push(url);
          state = { url };
        } catch (err) {
          state = { error: toError(err).message };
        }
        if (!alive) break;
        setStates((s) => {
          const next = [...s];
          next[i] = state;
          return next;
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    })();
    return () => {
      alive = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [data, pages]);

  const sideways = rotation % 180 !== 0;
  const first = pages[0] ? upright(pages[0]) : undefined;
  const natural = useMemo(() => (first ? (sideways ? { w: first.h, h: first.w } : { w: first.w, h: first.h }) : undefined), [first?.w, first?.h, sideways]); // eslint-disable-line react-hooks/exhaustive-deps
  // Default padding matches the page column's own padding.
  const scale = useFitScale(rootRef, zoom, natural, onInfo, undefined, pages.length > 1 ? 'width' : 'page');
  usePageTracking(rootRef, '.dp-tiff__page', pages.length, onInfo, registerNavigation, 'page');

  // Region citations: each page in its own pixels (upright, as shown).
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !pages.length) return;
    const element = (u: number) => root.querySelector<HTMLElement>(`.dp-tiff__page[data-page-number="${u + 1}"]`);
    onInfo?.({
      regionPages: {
        count: pages.length,
        geometry: (u) => {
          const p = pages[u];
          if (!p) return undefined;
          const { w, h } = upright(p);
          // The scan's own resolution, so inches map exactly (C2B); turned with the page.
          const dpi = p.dpi && (p.orientation >= 5 ? { x: p.dpi.y, y: p.dpi.x } : p.dpi);
          return { width: w, height: h, unit: 'px', ...(dpi ? { dpi } : {}) };
        },
        element,
        reveal: (u) => element(u)?.scrollIntoView({ block: 'start' }),
      },
    });
    return () => onInfo?.({ regionPages: undefined });
  }, [pages, onInfo]);

  const decodedCount = states.filter((s) => s && 'url' in s).length;
  useEffect(() => {
    const root = rootRef.current;
    if (root && pages.length > 1 && decodedCount === pages.length) onInfo?.({ thumbnails: domThumbnails(root, '.dp-tiff__page', pages.length) });
  }, [decodedCount, pages.length, onInfo]);
  // Each page prints at its physical size where the file states a resolution (faxes, scans).
  useEffect(() => {
    if (!pages.length || decodedCount !== pages.length) return;
    onInfo?.({
      print: (): PrintJob => ({
        pages: pages.flatMap((p, i) => {
          const state = states[i];
          if (!state || !('url' in state)) return [];
          const { w, h } = upright(p);
          const turned = p.orientation >= 5;
          const size = printSize(w, h, p.dpi && (turned ? { x: p.dpi.y, y: p.dpi.x } : p.dpi));
          const img = document.createElement('img');
          img.src = state.url;
          img.alt = '';
          img.style.cssText = 'display:block;width:100%;height:100%';
          return [{ node: img, width: size.w, height: size.h }];
        }),
      }),
    });
  }, [decodedCount, pages, states, onInfo]);

  if ('error' in parsed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.readFailed('tiff')}</strong>
        <span>{parsed.error}</span>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="dp-pdf dp-tiff">
      {pages.map((p, i) => {
        const { w, h } = upright(p);
        const [bw, bh] = sideways ? [h * scale, w * scale] : [w * scale, h * scale];
        const state = states[i];
        return (
          <div key={i} className="dp-tiff__page" data-page-number={i + 1} role="group" aria-label={m.pageImage(i + 1)} style={{ width: bw, height: bh }}>
            {state && 'url' in state && (
              <img
                src={state.url}
                alt={m.pageImage(i + 1)}
                draggable={false}
                style={{ width: w * scale, height: h * scale, transform: `translate(-50%, -50%) rotate(${rotation}deg)` }}
              />
            )}
            {state && 'error' in state && (
              <div className="dp-message dp-message--error" role="alert">
                <strong>Page {i + 1} could not be decoded.</strong>
                <span>{state.error}</span>
              </div>
            )}
            {!state && <div className="dp-spinner" aria-hidden />}
          </div>
        );
      })}
    </div>
  );
}
