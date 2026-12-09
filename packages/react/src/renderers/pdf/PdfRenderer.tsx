import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AnnotationLayer,
  AnnotationMode,
  getDocument,
  PasswordResponses,
  PixelsPerInch,
  RenderingCancelledException,
  TextLayer,
  type PageViewport,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from 'pdfjs-dist';
import type { NavigationHandle, OutlineItem, RendererProps } from '../../types';
import { useFitScale, usePageTracking } from '../../fit';
import { PasswordForm } from '../../PasswordForm';
import { RemoteRangeTransport } from './remote';
import { useI18n } from '../../messages';
import type { PrintJob } from '../../print';
import { toError, warn } from '../../util';
import { createLinkService, NOTE_ICON_PATH, type ViewerLinkService } from './links';
import type { BaseOp, EditSession } from '@anypreview/core/edit';
import type { PdfEditing, PdfTool } from './editing';
import type { PdfEditors } from './editors';
import type { EditTool } from '../../types';
import { SignatureDialog, type SignatureResult } from './SignatureDialog';
import { assetUrls, getWorker, pageSearchText } from './worker';

/** Tools offered in Editing mode. Image and Signature ask for their picture, then place it. */
const PDF_TOOL_LIST: EditTool[] = ['select', 'highlight', 'freeText', 'ink', 'stamp', 'signature'];
/** Images pdf.js can put in a stamp annotation. */
const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml';

/** Above this the canvas gets too large on phones; text stays sharp enough. */
const MAX_DEVICE_PIXEL_RATIO = 2;

interface PasswordRequest {
  submit: (password: string) => void;
  incorrect: boolean;
}

/** Remote PDFs are read in chunks of this size (pdf.js's default). */
const RANGE_CHUNK = 64 * 1024;

export default function PdfRenderer({ data, remote, zoom, rotation, options, onInfo, registerNavigation, editing }: RendererProps) {
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<Error>();
  const [passwordRequest, setPasswordRequest] = useState<PasswordRequest>();
  const { m } = useI18n();
  const assetsUrl = options.pdf?.assetsUrl;

  useEffect(() => {
    setDoc(undefined);
    setError(undefined);
    const common = { worker: getWorker(options.pdf), password: options.password, ...assetUrls(assetsUrl) };
    // pdf.js transfers the buffer to its worker; copy so the caller's bytes stay usable (e.g. for download).
    // A remote file is read in pieces: pdf.js asks for byte ranges as pages need them, starting
    // from the bytes already fetched, with no background download of the rest.
    const task = remote
      ? getDocument({
          ...common,
          range: new RemoteRangeTransport(remote, data.slice()),
          rangeChunkSize: RANGE_CHUNK,
          disableStream: true,
          disableAutoFetch: true,
        })
      : getDocument({ ...common, data: data.slice() });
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
        if (active) setError(toError(err));
      },
    );
    return () => {
      active = false;
      void task.destroy();
    };
    // options.pdf.createWorker is only read once per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, remote, assetsUrl]);

  if (passwordRequest && !doc) return <PasswordForm title={m.pdfProtected} incorrect={passwordRequest.incorrect} onSubmit={passwordRequest.submit} />;
  if (error) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.readFailed('pdf')}</strong>
        <span>{error.message}</span>
      </div>
    );
  }
  if (!doc) {
    return (
      <div className="dp-message" role="status">
        <div className="dp-spinner" aria-hidden />
        <span>{m.openingPdf}</span>
      </div>
    );
  }
  return <PdfDocumentView doc={doc} data={data} remote={!!remote} zoom={zoom} rotation={rotation} onInfo={onInfo} registerNavigation={registerNavigation} editing={editing} />;
}

function PdfDocumentView({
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

  // Editing (E1a forms, E1b annotations): loaded only when editing is on. Every PDF can then be
  // annotated, and form fields are fillable in every mode, as in Acrobat and Preview. PDFs read in
  // pieces from a URL are not editable (the original bytes are not all here).
  const [pdfEditing, setPdfEditing] = useState<PdfEditing>();
  const [formsVersion, setFormsVersion] = useState(0);
  const [tool, setToolState] = useState<EditTool>('select');
  const editingOn = !!editing && !remote;
  useEffect(() => {
    const root = rootRef.current;
    const scroller = root?.closest<HTMLElement>('.dp-body');
    if (!editingOn || !root || !scroller) return;
    let alive = true;
    let made: PdfEditing | undefined;
    import('./editing')
      .then(({ createPdfEditing }) => {
        if (!alive) return;
        made = createPdfEditing(doc, data, root, scroller, () => setFormsVersion((v) => v + 1));
        setPdfEditing(made);
      })
      .catch((err: unknown) => warn('PDF editing could not start', err));
    return () => {
      alive = false;
      made?.destroy();
      setPdfEditing(undefined);
      setToolState('select');
    };
  }, [doc, data, editingOn]);
  const writable = !!editing && editing.mode !== 'view';
  // Image and Signature first ask for the picture (a file, or the signature dialog), then place it
  // on the page in view as a stamp annotation; it stays selected to move, resize or delete.
  const [signing, setSigning] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const setTool = useCallback(
    (next: EditTool) => {
      if (!pdfEditing) return;
      setToolState(next);
      setSigning(next === 'signature');
      if (next === 'signature') return;
      if (next === 'stamp') imageInputRef.current?.click();
      else void pdfEditing.editors.setTool(next as PdfTool);
    },
    [pdfEditing],
  );
  const placeSignature = useCallback(
    (s: SignatureResult) => {
      setSigning(false);
      void pdfEditing?.editors.placeImage(s.file, { tool: 'signature', altText: s.description, aspect: s.aspect });
    },
    [pdfEditing],
  );
  // Closing the file chooser without a file goes back to selecting.
  useEffect(() => {
    const input = imageInputRef.current;
    if (!input) return;
    const cancel = () => setTool('select');
    input.addEventListener('cancel', cancel);
    return () => input.removeEventListener('cancel', cancel);
  }, [setTool]);
  // Leaving Editing mode goes back to selecting.
  useEffect(() => {
    if (!writable && tool !== 'select') setTool('select');
  }, [writable]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pdfEditing) return;
    onInfo?.({ editor: { session: pdfEditing.session as unknown as EditSession<unknown, BaseOp>, modes: ['view', 'edit'], tools: PDF_TOOL_LIST, tool, setTool } });
  }, [pdfEditing, tool, setTool, onInfo]);
  useEffect(() => () => onInfo?.({ editor: undefined }), [pdfEditing, onInfo]);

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
  useEffect(() => pdfEditing?.editors.setScale(scale), [pdfEditing, scale]);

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

  // Background passes read every page's size (placeholders get their real size) and text (search
  // counts matches on pages that are not drawn). For a file read in pieces, reading all the text
  // would download nearly all of it, so the text pass waits for the first search, and sizes are
  // not read ahead at all.
  const [pages, setPages] = useState<{ sizes: Array<{ w: number; h: number; rotate: number } | undefined>; texts: Array<string | undefined>; version: number }>({ sizes: [], texts: [], version: 0 });
  const [wantText, setWantText] = useState(!remote);
  const wantTextRef = useRef(wantText);
  wantTextRef.current = wantText;
  useEffect(() => {
    setWantText(!remote);
    setPages({ sizes: [], texts: [], version: 0 });
  }, [doc, remote]);
  useEffect(() => {
    // A remote file's pages are often spread through the whole file, so reading every size would
    // fetch most of it: undrawn pages keep page 1's size and take their own as they are drawn.
    if (remote) return;
    let alive = true;
    const sizes: Array<{ w: number; h: number; rotate: number } | undefined> = [];
    (async () => {
      for (let n = 1; n <= doc.numPages && alive; n++) {
        const page = await doc.getPage(n);
        const vp = page.getViewport({ scale: PixelsPerInch.PDF_TO_CSS_UNITS, rotation: page.rotate });
        sizes[n - 1] = { w: vp.width, h: vp.height, rotate: page.rotate };
        if (n % 25 === 0 || n === doc.numPages) {
          if (!alive) return;
          setPages((p) => ({ ...p, sizes: [...sizes], version: p.version + 1 }));
          await new Promise((r) => setTimeout(r, 0)); // let the page breathe on long documents
        }
      }
    })().catch((err: unknown) => warn('could not read PDF page sizes', err));
    return () => {
      alive = false;
    };
  }, [doc, remote]);
  useEffect(() => {
    if (!wantText) return;
    let alive = true;
    const texts: Array<string | undefined> = [];
    (async () => {
      for (let n = 1; n <= doc.numPages && alive; n++) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        texts[n - 1] = pageSearchText(content);
        if (n % 25 === 0 || n === doc.numPages) {
          if (!alive) return;
          setPages((p) => ({ ...p, texts: [...texts], version: p.version + 1 }));
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    })().catch((err: unknown) => warn('could not read PDF page text', err));
    return () => {
      alive = false;
    };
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
        text: (u) => {
          // The first search starts the text pass for a remote file.
          if (!wantTextRef.current) setWantText(true);
          return pages.texts[u];
        },
        element,
        reveal: (u) => {
          const el = element(u);
          const scroller = root.closest<HTMLElement>('.dp-body');
          if (el && scroller) scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
        },
        top: (u, offset) => lineTopsOf(u).then((t) => t && t.topAt(t.tops, offset)),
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
  const sizesRef = useRef(pages.sizes);
  sizesRef.current = pages.sizes;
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
  }, [doc, natural, rotation, onInfo]);

  /** A page's size at 100% (CSS px, after rotation): known from the background pass, else page 1's. */
  const estimate = (i: number) => {
    const s = pages.sizes[i];
    if (!s) return natural;
    return rotation % 180 ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
  };
  return (
    <div ref={rootRef} className="dp-pdf">
      {Array.from({ length: doc.numPages }, (_, i) => (
        <PdfPage key={i + 1} doc={doc} pageNumber={i + 1} scale={scale} rotation={rotation} active={active.has(i + 1)} estimate={estimate(i)} links={links} forms={!!pdfEditing} formsVersion={formsVersion} editors={pdfEditing?.editors} />
      ))}
      {pdfEditing && (
        <input
          ref={imageInputRef}
          type="file"
          accept={IMAGE_TYPES}
          hidden
          aria-label={m.toolStamp}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ''; // choosing the same file again still places it
            if (file) void pdfEditing.editors.placeImage(file);
            else setTool('select');
          }}
        />
      )}
      {pdfEditing && signing && (
        <SignatureDialog
          onDone={placeSignature}
          onCancel={() => {
            setSigning(false);
            setTool('select');
          }}
        />
      )}
    </div>
  );
}

/** A PDF destination: a name, or an explicit array [pageRef, { name: 'XYZ' | 'FitH' | ... }, ...args]. */
type PdfDest = string | unknown[];

async function resolveDest(doc: PDFDocumentProxy, dest: PdfDest): Promise<{ page: number; explicit: unknown[] } | undefined> {
  const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
  if (!Array.isArray(explicit)) return undefined;
  const ref = explicit[0];
  const index = typeof ref === 'number' ? ref : await doc.getPageIndex(ref as never);
  return { page: index + 1, explicit };
}

async function pdfOutline(doc: PDFDocumentProxy, untitled: string): Promise<OutlineItem[]> {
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

async function goToPdfDestination(doc: PDFDocumentProxy, dest: unknown, root: HTMLElement | null, scale: number, rotation: number) {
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

/** Print resolution: about 2× CSS pixels (~190 dpi), capped so huge pages stay within canvas limits. */
const PRINT_SCALE = 2;
const MAX_PRINT_EDGE = 6000;

/** Every page rendered at print resolution with pdf.js's print intent (form fields included). */
async function pdfPrintJob(doc: PDFDocumentProxy): Promise<PrintJob> {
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

function renderPdfThumbnail(doc: PDFDocumentProxy, pageNumber: number, rotation: number, container: HTMLElement, width: number) {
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

function PdfPage({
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
            } as React.CSSProperties)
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
