/** An opened PDF: its pages (drawn near the view only), and what it reports to the viewer. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PixelsPerInch, type PDFDocumentProxy } from 'pdfjs-dist';
import { useFitScale, usePageTracking } from '../../fit';
import { useI18n } from '../../messages';
import type { NavigationHandle, RendererProps } from '../../types';
import { useLatest } from '../../useLatest';
import { warn } from '../../util';
import { goToPdfDestination, pdfOutline } from './destinations';
import { pdfPrintJob, renderPdfThumbnail } from './drawing';
import { createLinkService } from './links';
import { PdfPage } from './PdfPage';
import { usePdfEditing } from './usePdfEditing';
import { usePdfPages } from './usePdfPages';

export function PdfDocumentView({
  doc,
  data,
  remote,
  zoom,
  rotation,
  onInfo,
  registerNavigation,
  editing,
}: { doc: PDFDocumentProxy; data: Uint8Array; remote: boolean } & Pick<RendererProps, 'zoom' | 'rotation' | 'onInfo' | 'registerNavigation' | 'editing'>) {
  const rootRef = useRef<HTMLDivElement>(null);

  const { editors, formsVersion, dialogs } = usePdfEditing({ doc, data, remote, rootRef, editing, onInfo });

  const { m } = useI18n();
  // Fit modes are computed from the first page's size at 100%.
  const [natural, setNatural] = useState<{ w: number; h: number }>();
  useEffect(() => {
    let alive = true;
    void doc.getPage(1).then((page) => {
      if (!alive) return;
      const vp = page.getViewport({ scale: PixelsPerInch.PDF_TO_CSS_UNITS, rotation: (page.rotate + rotation) % 360 });
      setNatural({ w: vp.width, h: vp.height });
    });
    return () => {
      alive = false;
    };
  }, [doc, rotation]);
  const scale = useFitScale(rootRef, zoom, natural, onInfo);
  // Editors size and place themselves from the zoom.
  useEffect(() => editors?.setScale(scale), [editors, scale]);

  // Outline destinations scroll to the exact spot on the page, which needs the current scale.
  const destRef = useRef<(dest: unknown) => void>(undefined);
  destRef.current = (dest) => void goToPdfDestination(doc, dest, rootRef.current, scale, rotation);
  const register = useCallback(
    (h: NavigationHandle | null) => registerNavigation?.(h ? { ...h, goToDestination: (d) => destRef.current?.(d) } : null),
    [registerNavigation],
  );
  usePageTracking(rootRef, '.dp-pdf__page', doc.numPages, onInfo, register, 'page');

  // Links inside the PDF: in-document jumps use the destination code above.
  const links = useMemo(
    () =>
      createLinkService({
        goToDestination: (d) => destRef.current?.(d),
        goToPage: (to) => {
          const root = rootRef.current;
          if (!root) return;
          const pages = [...root.querySelectorAll<HTMLElement>('.dp-pdf__page')];
          // The page in view: the last one whose top has scrolled past the top of the view.
          const top = root.closest('.dp-body')?.getBoundingClientRect().top ?? 0;
          const current = Math.max(1, pages.filter((el) => el.getBoundingClientRect().top <= top + 1).length);
          const n = Math.min(Math.max(1, typeof to === 'number' ? to : to(current, pages.length)), pages.length);
          pages[n - 1]?.scrollIntoView({ block: 'start' });
        },
      }),
    [],
  );

  // Bookmarks, with the page each one points to.
  useEffect(() => {
    let alive = true;
    onInfo?.({ print: () => pdfPrintJob(doc) });
    void pdfOutline(doc, m.untitledEntry)
      .then((outline) => alive && onInfo?.({ outline }))
      .catch((err: unknown) => warn('could not read the PDF outline', err));
    return () => {
      alive = false;
    };
  }, [doc, onInfo, m.untitledEntry]);

  const pages = usePdfPages(doc, remote);

  // Only pages near the view are drawn; the rest keep their size but release canvas and text.
  const [active, setActive] = useState<Set<number>>(() => new Set([1, 2]));
  useEffect(() => {
    const root = rootRef.current;
    const scroller = root?.closest<HTMLElement>('.dp-body') ?? null;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) =>
        setActive((prev) => {
          const next = new Set(prev);
          for (const e of entries) {
            const n = Number((e.target as HTMLElement).dataset.pageNumber);
            if (e.isIntersecting) next.add(n);
            else next.delete(n);
          }
          return next;
        }),
      { root: scroller, rootMargin: '150% 0px' },
    );
    root.querySelectorAll('.dp-pdf__page').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [doc]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const element = (u: number) => root.querySelector(`.dp-pdf__page[data-page-number="${u + 1}"]`);
    onInfo?.({
      searchIndex: {
        units: doc.numPages,
        text: pages.text,
        element,
        reveal: (u) => {
          const el = element(u);
          const scroller = root.closest<HTMLElement>('.dp-body');
          if (el && scroller) scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
        },
        top: pages.top,
      },
    });
  }, [doc, pages.version, onInfo]); // eslint-disable-line react-hooks/exhaustive-deps

  // Region citations: each page's CropBox, /Rotate and UserUnit, and its element for the overlay.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const element = (u: number) => root.querySelector<HTMLElement>(`.dp-pdf__page[data-page-number="${u + 1}"]`);
    onInfo?.({
      regionPages: {
        count: doc.numPages,
        geometry: async (u) => {
          const page = await doc.getPage(u + 1);
          const [x0, y0, x1, y1] = page.view as [number, number, number, number];
          const sideways = page.rotate % 180 !== 0;
          return { width: sideways ? y1 - y0 : x1 - x0, height: sideways ? x1 - x0 : y1 - y0, unit: 'pt', pdf: { view: [x0, y0, x1, y1], rotate: page.rotate, userUnit: page.userUnit || 1 } };
        },
        element,
        // The bitmap's size: a page smaller than the page box's minimum size leaves blank box around it.
        area: (_u, el) => {
          const width = Number.parseFloat(el.style.width);
          const height = Number.parseFloat(el.style.height);
          return width > 0 && height > 0 ? { width, height } : undefined;
        },
        reveal: (u) => element(u)?.scrollIntoView({ block: 'start' }),
      },
    });
    return () => onInfo?.({ regionPages: undefined });
  }, [doc, onInfo]);

  // Thumbnails read sizes as they arrive without re-creating the provider (which would redraw them).
  const sizesRef = useLatest(pages.sizes);
  useEffect(() => {
    if (!natural) return;
    const fallback = natural.h / natural.w;
    const aspect = (i: number) => {
      const s = sizesRef.current[i];
      if (!s) return fallback;
      return rotation % 180 ? s.w / s.h : s.h / s.w;
    };
    onInfo?.({
      thumbnails: {
        count: doc.numPages,
        aspect,
        render: (i, container, width) => renderPdfThumbnail(doc, i + 1, rotation, container, width),
      },
    });
  }, [doc, natural, rotation, onInfo, sizesRef]);

  /** A page's size at 100% (CSS px, after rotation): known from the background pass, else page 1's. */
  const estimate = (i: number) => {
    const s = pages.sizes[i];
    if (!s) return natural;
    return rotation % 180 ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
  };
  return (
    <div ref={rootRef} className="dp-pdf">
      {Array.from({ length: doc.numPages }, (_, i) => (
        <PdfPage key={i + 1} doc={doc} pageNumber={i + 1} scale={scale} rotation={rotation} active={active.has(i + 1)} estimate={estimate(i)} links={links} forms={!!editors} formsVersion={formsVersion} editors={editors} />
      ))}
      {dialogs}
    </div>
  );
}
