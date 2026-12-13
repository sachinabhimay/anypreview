/** Pages drawn outside the page list: for printing and for the thumbnails. */
import { AnnotationMode, PixelsPerInch, RenderingCancelledException, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import type { PrintJob } from '../../print';
import { warn } from '../../util';

/** Above this the canvas gets too large on phones; text stays sharp enough. */
export const MAX_DEVICE_PIXEL_RATIO = 2;

/** Print resolution: about 2× CSS pixels (~190 dpi), capped so huge pages stay within canvas limits. */
const PRINT_SCALE = 2;
const MAX_PRINT_EDGE = 6000;

/** Every page rendered at print resolution with pdf.js's print intent (form fields included). */
export async function pdfPrintJob(doc: PDFDocumentProxy): Promise<PrintJob> {
  const urls: string[] = [];
  const pages: PrintJob['pages'] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const css = page.getViewport({ scale: PixelsPerInch.PDF_TO_CSS_UNITS, rotation: page.rotate });
    const k = Math.min(PRINT_SCALE, MAX_PRINT_EDGE / Math.max(css.width, css.height));
    const viewport = page.getViewport({ scale: PixelsPerInch.PDF_TO_CSS_UNITS * k, rotation: page.rotate });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, viewport, intent: 'print', annotationMode: AnnotationMode.ENABLE_STORAGE }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    canvas.width = canvas.height = 0;
    page.cleanup();
    if (!blob) continue;
    const url = URL.createObjectURL(blob);
    urls.push(url);
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    img.style.cssText = 'display:block;width:100%;height:100%';
    pages.push({ node: img, width: css.width, height: css.height });
  }
  return { pages, cleanup: () => urls.forEach((u) => URL.revokeObjectURL(u)) };
}

/** Draws a page as a thumbnail into `container`; returns how to stop and clear it. */
export function renderPdfThumbnail(doc: PDFDocumentProxy, pageNumber: number, rotation: number, container: HTMLElement, width: number) {
  let cancelled = false;
  let task: RenderTask | undefined;
  void doc
    .getPage(pageNumber)
    .then((page) => {
      if (cancelled) return;
      const rot = (page.rotate + rotation) % 360;
      const base = page.getViewport({ scale: 1, rotation: rot });
      const viewport = page.getViewport({ scale: width / base.width, rotation: rot });
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      container.style.height = `${viewport.height}px`;
      container.replaceChildren(canvas);
      task = page.render({ canvas, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      return task.promise;
    })
    .catch((err: unknown) => {
      if (!(err instanceof RenderingCancelledException) && !cancelled) warn(`thumbnail ${pageNumber} failed`, err);
    });
  return () => {
    cancelled = true;
    task?.cancel();
    container.replaceChildren();
  };
}
