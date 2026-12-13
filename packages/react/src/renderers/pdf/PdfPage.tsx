import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { AnnotationLayer, AnnotationMode, PixelsPerInch, RenderingCancelledException, TextLayer, type PageViewport, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist';
import { useI18n } from '../../messages';
import { warn } from '../../util';
import { MAX_DEVICE_PIXEL_RATIO } from './drawing';
import type { PdfEditors } from './editors';
import { NOTE_ICON_PATH, type ViewerLinkService } from './links';

/** One page: its bitmap, text layer, links and form fields. Away from the view (`active` false) only its size is kept. */
export function PdfPage({
  doc,
  pageNumber,
  scale,
  rotation,
  active,
  estimate,
  links,
  forms,
  formsVersion,
  editors,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  rotation: number;
  active: boolean;
  estimate?: { w: number; h: number };
  links: ViewerLinkService;
  /** Draw form fields as fillable inputs (editing on and the PDF has a form). */
  forms: boolean;
  /** Bumped when form values changed underneath the fields (undo, redo): redraw them. */
  formsVersion: number;
  /** Annotation editors, while editing: each drawn page gets its editor layer. */
  editors?: PdfEditors;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const annotationRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const drawnRef = useRef<{ page: PDFPageProxy; viewport: PageViewport; canvases: Map<string, HTMLCanvasElement> }>(undefined);

  const drawAnnotations = async (isCancelled: () => boolean) => {
    const div = annotationRef.current;
    const drawn = drawnRef.current;
    if (!div || !drawn) return;
    const { page, viewport, canvases } = drawn;
    const annotations = await page.getAnnotations({ intent: 'display' });
    if (isCancelled()) return;
    div.replaceChildren();
    if (!annotations.length) return undefined;
    const layer = new AnnotationLayer({ div, page, viewport, linkService: links as never, annotationStorage: doc.annotationStorage, accessibilityManager: undefined, annotationCanvasMap: canvases, annotationEditorUIManager: undefined, structTreeLayer: undefined, commentManager: undefined });
    await layer.render({ viewport: viewport.clone({ dontFlip: true }), div, annotations, page, linkService: links as never, annotationStorage: doc.annotationStorage, renderForms: forms, enableScripting: false, imageResourcesPath: NOTE_ICON_PATH });
    return layer;
  };
  const [size, setSize] = useState<{ w: number; h: number; scale: number }>();
  const { m } = useI18n();

  useEffect(() => {
    let cancelled = false;
    let renderTask: RenderTask | undefined;
    let textLayer: TextLayer | undefined;
    // `data-state` says whether the page is being drawn or has been ("drawing" / "drawn"), so apps
    // and tests can wait for the bitmap: drawing into a canvas changes nothing else in the DOM.
    const setState = (state?: 'drawing' | 'drawn') => {
      const el = pageRef.current;
      if (!el) return;
      if (state) el.dataset.state = state;
      else delete el.dataset.state;
    };
    if (!active) {
      // Far from the view: free the bitmap and the text layer, keep the size.
      const canvas = canvasRef.current;
      if (canvas) canvas.width = canvas.height = 0;
      textRef.current?.replaceChildren();
      annotationRef.current?.replaceChildren();
      drawnRef.current = undefined;
      setState();
      return;
    }

    setState('drawing');
    (async () => {
      const page = await doc.getPage(pageNumber);
      if (cancelled) return;
      const cssScale = scale * PixelsPerInch.PDF_TO_CSS_UNITS;
      const viewport = page.getViewport({ scale: cssScale, rotation: (page.rotate + rotation) % 360 });
      setSize({ w: viewport.width, h: viewport.height, scale: cssScale });

      const canvas = canvasRef.current;
      const textDiv = textRef.current;
      if (!canvas || !textDiv) return;
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      // Check boxes and radio buttons get their own small canvases (checked and unchecked looks),
      // which the annotation layer places over its inputs.
      const canvases = new Map<string, HTMLCanvasElement>();
      renderTask = page.render({
        annotationCanvasMap: canvases,
        canvas,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        // Fillable fields are drawn by the annotation layer as inputs, not into the bitmap.
        annotationMode: forms ? AnnotationMode.ENABLE_FORMS : AnnotationMode.ENABLE,
      });
      await renderTask.promise;
      if (cancelled) return;

      textDiv.replaceChildren();
      textLayer = new TextLayer({ textContentSource: page.streamTextContent(), container: textDiv, viewport });
      await textLayer.render();
      if (cancelled) return;

      // Links, notes and (when fillable) form fields over the page.
      drawnRef.current = { page, viewport, canvases };
      const annotationLayer = await drawAnnotations(() => cancelled);
      if (cancelled) return;
      // Annotation editors on this page (kept across redraws; updated to the new viewport).
      if (editors && pageRef.current) await editors.attachPage(pageNumber - 1, { pageDiv: pageRef.current, textLayerDiv: textDiv, annotationLayer, viewport });
      if (!cancelled) setState('drawn');
    })().catch((err: unknown) => {
      if (err instanceof RenderingCancelledException || cancelled) return;
      setState();
      warn(`PDF page ${pageNumber} failed to render`, err);
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
    // `formsVersion`: form values changed underneath the fields (undo, redo). The whole page is
    // drawn again, because check boxes and radio buttons take their looks from the page render.
  }, [doc, pageNumber, scale, rotation, active, links, forms, formsVersion, editors]); // eslint-disable-line react-hooks/exhaustive-deps

  // Until drawn at this scale, the page takes its estimated size.
  const shown = size && size.scale === scale * PixelsPerInch.PDF_TO_CSS_UNITS ? size : estimate ? { w: estimate.w * scale, h: estimate.h * scale, scale: scale * PixelsPerInch.PDF_TO_CSS_UNITS } : size;
  return (
    <div
      ref={pageRef}
      className="dp-pdf__page"
      data-page-number={pageNumber}
      role="group"
      aria-label={m.pageImage(pageNumber)}
      style={
        shown
          ? ({
              width: shown.w,
              height: shown.h,
              '--total-scale-factor': shown.scale,
              '--scale-round-x': '1px',
              '--scale-round-y': '1px',
            } as CSSProperties)
          : undefined
      }
    >
      {/* pdf.js's draw layer (highlights, drawings) goes in here, over the bitmap. */}
      <div className="canvasWrapper">
        <canvas ref={canvasRef} style={shown ? { width: shown.w, height: shown.h } : undefined} />
      </div>
      <div ref={textRef} className="textLayer" />
      <div ref={annotationRef} className="annotationLayer" />
    </div>
  );
}
