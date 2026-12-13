/** Pages drawn outside the page list: for the thumbnails and for printing. */
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { DocxDocument } from '@anypreview/core';
import { I18nContext, type I18n } from '../../messages';
import { cloneForPrint, type PrintJob } from '../../print';
import type { ThumbnailProvider } from '../../types';
import { DocxContext, type DocxRenderContext } from './blocks';
import { Page, pageSize } from './Page';
import type { PageModel } from './paginate';

/** Each laid-out page at its section's paper size; endnotes follow on a page of their own. */
export function docxPrintJob(root: HTMLElement): PrintJob {
  const pages: NonNullable<PrintJob['pages']> = [];
  let last = { w: 816, h: 1056 };
  for (const el of root.querySelectorAll<HTMLElement>('.dp-docx__page')) {
    const w = Number.parseFloat(el.style.width) || el.offsetWidth;
    const h = Number.parseFloat(el.style.minHeight) || el.offsetHeight;
    last = { w, h };
    const copy = cloneForPrint(el);
    // Review highlights are for the screen; the printout shows the document.
    copy.querySelectorAll('.dp-docx__commented').forEach((s) => s.classList.remove('dp-docx__commented', 'dp-docx__commented--active'));
    copy.style.boxShadow = 'none';
    copy.style.margin = '0';
    pages.push({ node: copy, width: w, height: h });
  }
  const notes = root.querySelector<HTMLElement>('.dp-docx__notes');
  if (notes) {
    const copy = cloneForPrint(notes);
    copy.style.padding = '72px';
    copy.style.width = `${last.w}px`;
    copy.style.boxSizing = 'border-box';
    pages.push({ node: copy, width: last.w, height: last.h });
  }
  return { pages };
}

/** Pages with the viewer's contexts, which a React root of their own does not inherit. */
function OffscreenPages({ doc, pages, indexes, ctx, i18n }: { doc: DocxDocument; pages: PageModel[]; indexes: number[]; ctx: DocxRenderContext; i18n: I18n }) {
  return (
    <I18nContext.Provider value={i18n}>
      {indexes.map((i) => (
        <DocxContext.Provider key={i} value={{ ...ctx, pageNumber: i + 1 }}>
          <Page doc={doc} page={pages[i]!} />
        </DocxContext.Provider>
      ))}
    </I18nContext.Provider>
  );
}

/** Thumbnails drawn from the layout, so pages that are not drawn in the list get one too. */
export function modelThumbnails(doc: DocxDocument, pages: PageModel[], ctx: () => DocxRenderContext, i18n: I18n): ThumbnailProvider {
  return {
    count: pages.length,
    aspect: (i) => {
      const p = pages[i] && pageSize(doc, pages[i]);
      return p ? p.height / p.width : 1.294;
    },
    render: (i, container, width) => {
      const page = pages[i];
      if (!page) return;
      const { width: w, height: h } = pageSize(doc, page);
      const s = width / w;
      const host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = `width:${w * s}px;height:${h * s}px;overflow:hidden`;
      const inner = document.createElement('div');
      inner.className = 'dp-docx__pages';
      inner.style.cssText = `transform:scale(${s});transform-origin:top left;padding:0;gap:0`;
      host.appendChild(inner);
      container.appendChild(host);
      const root = createRoot(inner);
      root.render(<OffscreenPages doc={doc} pages={pages} indexes={[i]} ctx={ctx()} i18n={i18n} />);
      return () => {
        host.remove();
        // The sidebar may drop a thumbnail while React is rendering; unmount once that is done.
        setTimeout(() => root.unmount(), 0);
      };
    },
  };
}

/** Every page drawn off screen for printing (long documents do not have them all drawn). */
export function renderedPrintJob(doc: DocxDocument, pages: PageModel[], ctx: () => DocxRenderContext, i18n: I18n, notes: HTMLElement | null): PrintJob {
  const host = document.createElement('div');
  const root = createRoot(host);
  flushSync(() => root.render(<OffscreenPages doc={doc} pages={pages} indexes={pages.map((_, i) => i)} ctx={ctx()} i18n={i18n} />));
  // The endnotes are always drawn in the list; print them after the pages, as for short documents.
  if (notes) host.appendChild(notes.cloneNode(true));
  const job = docxPrintJob(host);
  root.unmount();
  return job;
}
