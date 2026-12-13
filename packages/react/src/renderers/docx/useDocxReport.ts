/** What a Word document reports to the viewer once it is laid out: outline, thumbnails, printing, search, citation text and pages. */
import { useEffect, useMemo, type RefObject } from 'react';
import type { DocxTextMap } from '@anypreview/core';
import { docxTextMap } from '@anypreview/core/internal/extract/docx';
import { useI18n, type I18n } from '../../messages';
import { domOutline, domThumbnails, pageIndexOf } from '../../outline';
import { collectText } from '../../search';
import type { RendererInfo, RendererProps } from '../../types';
import type { DocxRenderContext } from './blocks';
import { docxCitationText, domEdges, pageFlows, type EdgeOffset } from './flow';
import type { DocxLayout } from './measure';
import { docxPrintJob, modelThumbnails, renderedPrintJob } from './offscreen';
import { pageSize } from './Page';

interface Options {
  layout: DocxLayout | undefined;
  /** The element the pages are in. */
  pagesRef: RefObject<HTMLDivElement | null>;
  /** The context of the moment: off-screen pages (thumbnails, printing) use it when they are drawn. */
  ctxRef: RefObject<DocxRenderContext | undefined>;
  onInfo: RendererProps['onInfo'];
}

/** Headings of the drawn pages, each once (one split across pages has a slice on both). */
function headings(root: HTMLElement): HTMLElement[] {
  const heads: HTMLElement[] = [];
  for (const el of root.querySelectorAll<HTMLElement>('.dp-docx__page [role="heading"]')) {
    if (el.closest('.dp-docx__header, .dp-docx__footer, .dp-docx__footnotes')) continue;
    const prev = heads[heads.length - 1];
    if (prev && el.closest('.dp-docx__slice') && prev.closest('.dp-docx__slice') && prev.textContent === el.textContent) continue;
    heads.push(el);
  }
  return heads;
}

/** Short documents: every page is drawn, so everything is read from the DOM. */
const fromDom = (root: HTMLElement, { pages }: DocxLayout): RendererInfo => ({
  outline: domOutline(headings(root), (el) => Number(el.getAttribute('aria-level')) || 1, (el) => pageIndexOf(el, root, '.dp-docx__page')),
  thumbnails: domThumbnails(root, '.dp-docx__page', pages.length),
  print: () => docxPrintJob(root),
});

/** Long documents: from what was read at layout time, as most pages are not drawn. */
function fromLayout(root: HTMLElement, { doc, pages }: DocxLayout, long: NonNullable<DocxLayout['long']>, ctxRef: Options['ctxRef'], i18n: I18n): RendererInfo {
  const ctx = () => ({ ...ctxRef.current!, pageCount: pages.length });
  const notes = () => root.querySelector<HTMLElement>('.dp-docx__notes');
  return {
    outline: long.outline,
    thumbnails: modelThumbnails(doc, pages, ctx, i18n),
    print: () => renderedPrintJob(doc, pages, ctx, i18n, notes()),
    searchIndex: {
      // Every page, then the endnotes (always drawn) as one more unit.
      units: pages.length + (notes() ? 1 : 0),
      text: (u) => (u < pages.length ? long.texts[u] : collectText(notes()!).text),
      element: (u) => (u < pages.length ? root.querySelector(`[data-block="${u}"] > .dp-docx__page[data-drawn]`) : notes()),
      reveal: (u) => (u < pages.length ? root.querySelector(`[data-block="${u}"]`) : notes())?.scrollIntoView({ block: 'start' }),
    },
  };
}

/** The text extractText gives, with where it lies on the pages. */
function citationText(root: HTMLElement, layout: DocxLayout, map: DocxTextMap) {
  const { doc, pages, long, m } = layout;
  const edge: EdgeOffset = long ? (key, y) => long.offsets.get(`${key}@${y}`) : domEdges(root);
  // Where text sits on pages not drawn, from the layout (C5C), loaded when citations ask.
  const top = (page: number, offset: number) => import('./tops').then((t) => t.pageTop({ doc, pages, m, map, edge }, page, offset));
  return docxCitationText(map, pageFlows(map, pages, edge), root, top);
}

export function useDocxReport({ layout, pagesRef, ctxRef, onInfo }: Options): void {
  const i18n = useI18n();
  // Where each block lies in the document's text: citations map it to the pages.
  const textMap = useMemo(() => (layout ? docxTextMap(layout.doc) : undefined), [layout]);
  // All of it follows re-layouts.
  useEffect(() => {
    const root = pagesRef.current;
    if (!root || !layout || !textMap) return;
    onInfo?.({
      ...(layout.long ? fromLayout(root, layout, layout.long, ctxRef, i18n) : fromDom(root, layout)),
      citationText: citationText(root, layout, textMap),
    });
    return () => onInfo?.(layout.long ? { searchIndex: undefined, citationText: undefined } : { citationText: undefined });
  }, [layout, textMap, i18n, pagesRef, ctxRef, onInfo]);

  // Region citations: each laid-out page, in points (the layout is in CSS px).
  useEffect(() => {
    const root = pagesRef.current;
    if (!root || !layout) return;
    const { doc, pages } = layout;
    const row = (u: number) => root.querySelectorAll<HTMLElement>(':scope > .dp-docx__pagerow')[u];
    const size = (u: number) => (pages[u] ? pageSize(doc, pages[u]) : undefined);
    onInfo?.({
      regionPages: {
        count: pages.length,
        geometry: (u) => {
          const s = size(u);
          return s && { width: s.width * 0.75, height: s.height * 0.75, unit: 'pt' };
        },
        element: (u) => row(u)?.querySelector<HTMLElement>(':scope > .dp-docx__page') ?? null,
        // The set page size: a page that grew past it (content that could not break) keeps its own coordinates.
        area: size,
        reveal: (u) => row(u)?.scrollIntoView({ block: 'start' }),
      },
    });
    return () => onInfo?.({ regionPages: undefined });
  }, [layout, pagesRef, onInfo]);
}
