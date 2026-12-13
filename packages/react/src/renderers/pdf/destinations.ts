/** Places inside a PDF: its outline (bookmarks), and going to where an entry or link points. */
import { PixelsPerInch, type PDFDocumentProxy } from 'pdfjs-dist';
import type { OutlineItem } from '../../types';

/** A PDF destination: a name, or an explicit array [pageRef, { name: 'XYZ' | 'FitH' | ... }, ...args]. */
type PdfDest = string | unknown[];

async function resolveDest(doc: PDFDocumentProxy, dest: PdfDest): Promise<{ page: number; explicit: unknown[] } | undefined> {
  const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
  if (!Array.isArray(explicit)) return undefined;
  const ref = explicit[0];
  const index = typeof ref === 'number' ? ref : await doc.getPageIndex(ref as never);
  return { page: index + 1, explicit };
}

/** The bookmarks, with the page each one points to. */
export async function pdfOutline(doc: PDFDocumentProxy, untitled: string): Promise<OutlineItem[]> {
  const raw = await doc.getOutline();
  if (!raw) return [];
  type Raw = (typeof raw)[number];
  const map = (items: Raw[]): Promise<OutlineItem[]> =>
    Promise.all(
      items.map(async (it) => {
        let page: number | undefined;
        if (it.dest) page = (await resolveDest(doc, it.dest as PdfDest).catch(() => undefined))?.page;
        return {
          title: it.title || untitled,
          page,
          dest: it.dest ? { pdf: it.dest } : undefined,
          items: it.items?.length ? await map(it.items) : undefined,
        };
      }),
    );
  return map(raw);
}

/** Scrolls to an outline entry's or link's exact spot on its page. */
export async function goToPdfDestination(doc: PDFDocumentProxy, dest: unknown, root: HTMLElement | null, scale: number, rotation: number) {
  const target = (dest as { pdf?: PdfDest } | undefined)?.pdf;
  const scroller = root?.closest<HTMLElement>('.dp-body');
  if (!target || !root || !scroller) return;
  const resolved = await resolveDest(doc, target);
  if (!resolved) return;
  const el = root.querySelector<HTMLElement>(`.dp-pdf__page[data-page-number="${resolved.page}"]`);
  if (!el) return;
  // XYZ / FitH / FitBH carry a "top" in PDF units; convert it to a y offset inside the page.
  let y = 0;
  const kind = (resolved.explicit[1] as { name?: string } | undefined)?.name;
  const top = kind === 'XYZ' ? resolved.explicit[3] : kind === 'FitH' || kind === 'FitBH' ? resolved.explicit[2] : undefined;
  if (typeof top === 'number') {
    const page = await doc.getPage(resolved.page);
    const left = kind === 'XYZ' && typeof resolved.explicit[2] === 'number' ? resolved.explicit[2] : 0;
    const vp = page.getViewport({ scale: scale * PixelsPerInch.PDF_TO_CSS_UNITS, rotation: (page.rotate + rotation) % 360 });
    y = Math.max(0, vp.convertToViewportPoint(left, top)[1]!);
  }
  scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + y - 8;
}
