import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  getDocument,
  PasswordResponses,
  PDFWorker,
  PixelsPerInch,
  RenderingCancelledException,
  TextLayer,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist';
import type { PdfOptions, RendererProps } from '../../types';
import { useFitScale, usePageTracking } from '../../fit';

/** Above this the canvas gets too large on phones; text stays sharp enough. */
const MAX_DEVICE_PIXEL_RATIO = 2;

let sharedWorker: PDFWorker | undefined;

/**
 * One pdf.js worker for every document. Passing it to `getDocument` explicitly means destroying
 * a document (e.g. on unmount, or React StrictMode's double effect) never tears the worker down.
 */
function getWorker(opts: PdfOptions | undefined): PDFWorker {
  if (!sharedWorker || sharedWorker.destroyed) {
    const port = opts?.createWorker
      ? opts.createWorker()
      : new Worker(new URL('./pdf.worker.ts', import.meta.url), { type: 'module' });
    sharedWorker = PDFWorker.create({ port: port as never });
  }
  return sharedWorker;
}

function assetUrls(base: string | undefined) {
  if (!base) return {};
  const root = base.endsWith('/') ? base : `${base}/`;
  return {
    cMapUrl: `${root}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${root}standard_fonts/`,
    wasmUrl: `${root}wasm/`,
    iccUrl: `${root}iccs/`,
  };
}

interface PasswordRequest {
  submit: (password: string) => void;
  incorrect: boolean;
}

export default function PdfRenderer({ data, zoom, rotation, options, onInfo, registerNavigation }: RendererProps) {
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<Error>();
  const [passwordRequest, setPasswordRequest] = useState<PasswordRequest>();
  const assetsUrl = options.pdf?.assetsUrl;

  useEffect(() => {
    setDoc(undefined);
    setError(undefined);
    // pdf.js transfers the buffer to its worker; copy so the caller's bytes stay usable (e.g. for download).
    const task = getDocument({ data: data.slice(), worker: getWorker(options.pdf), ...assetUrls(assetsUrl) });
    let active = true;
    task.onPassword = (submit: (pw: string) => void, reason: number) => {
      if (active) setPasswordRequest({ submit, incorrect: reason === PasswordResponses.INCORRECT_PASSWORD });
    };
    task.promise.then(
      (d) => {
        if (!active) return;
        setPasswordRequest(undefined);
        setDoc(d);
      },
      (err: unknown) => {
        // A destroyed task rejects with "Loading aborted"; that is expected after cleanup.
        if (active) setError(err instanceof Error ? err : new Error(String(err)));
      },
    );
    return () => {
      active = false;
      void task.destroy();
    };
    // options.pdf.createWorker is only read once per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, assetsUrl]);

  if (passwordRequest && !doc) return <PasswordForm request={passwordRequest} />;
  if (error) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>The PDF could not be opened.</strong>
        <span>{error.message}</span>
      </div>
    );
  }
  if (!doc) {
    return (
      <div className="dp-message" role="status">
        <div className="dp-spinner" aria-hidden />
        <span>Opening PDF…</span>
      </div>
    );
  }
  return <PdfDocumentView doc={doc} zoom={zoom} rotation={rotation} onInfo={onInfo} registerNavigation={registerNavigation} />;
}

function PdfDocumentView({ doc, zoom, rotation, onInfo, registerNavigation }: { doc: PDFDocumentProxy } & Pick<RendererProps, 'zoom' | 'rotation' | 'onInfo' | 'registerNavigation'>) {
  const rootRef = useRef<HTMLDivElement>(null);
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
  usePageTracking(rootRef, '.dp-pdf__page', doc.numPages, onInfo, registerNavigation, 'page');
  return (
    <div ref={rootRef} className="dp-pdf">
      {Array.from({ length: doc.numPages }, (_, i) => (
        <PdfPage key={i + 1} doc={doc} pageNumber={i + 1} scale={scale} rotation={rotation} />
      ))}
    </div>
  );
}

function PdfPage({ doc, pageNumber, scale, rotation }: { doc: PDFDocumentProxy; pageNumber: number; scale: number; rotation: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number; scale: number }>();

  useEffect(() => {
    let cancelled = false;
    let renderTask: RenderTask | undefined;
    let textLayer: TextLayer | undefined;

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
      renderTask = page.render({
        canvas,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      });
      await renderTask.promise;
      if (cancelled) return;

      textDiv.replaceChildren();
      textLayer = new TextLayer({ textContentSource: page.streamTextContent(), container: textDiv, viewport });
      await textLayer.render();
    })().catch((err: unknown) => {
      if (err instanceof RenderingCancelledException || cancelled) return;
      console.error(`[doc-preview] PDF page ${pageNumber} failed to render`, err);
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [doc, pageNumber, scale, rotation]);

  return (
    <div
      className="dp-pdf__page"
      data-page-number={pageNumber}
      aria-label={`Page ${pageNumber}`}
      style={
        size
          ? ({
              width: size.w,
              height: size.h,
              '--total-scale-factor': size.scale,
              '--scale-round-x': '1px',
              '--scale-round-y': '1px',
            } as React.CSSProperties)
          : undefined
      }
    >
      <canvas ref={canvasRef} style={size ? { width: size.w, height: size.h } : undefined} />
      <div ref={textRef} className="textLayer" />
    </div>
  );
}

function PasswordForm({ request }: { request: PasswordRequest }) {
  const [value, setValue] = useState('');
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    request.submit(value);
  };
  return (
    <form className="dp-message" onSubmit={onSubmit}>
      <strong>This PDF is password-protected.</strong>
      {request.incorrect && <span className="dp-text-error">Incorrect password, try again.</span>}
      <div className="dp-row">
        <input
          className="dp-input"
          type="password"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label="PDF password"
          placeholder="Password"
        />
        <button className="dp-btn dp-btn--primary" type="submit">
          Open
        </button>
      </div>
    </form>
  );
}
