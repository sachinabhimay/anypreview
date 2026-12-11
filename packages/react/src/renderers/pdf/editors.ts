/**
 * PDF annotation tools (E1b) on pdf.js's own editors (ADR-0003): highlight, free text, ink, stamps
 * and signatures, created and edited in our page renderer. pdf.js keeps the editors, their undo
 * history and their data (in `annotationStorage`); saving writes them with `saveDocument()`.
 *
 * pdf.js's editors expect parts of its viewer around them. This module provides the smallest
 * stand-ins: an event bus, labels for the editors' controls (pdf.js leaves them as `data-l10n-id`
 * for its viewer to fill in), the per-page draw and editor layers, and the editors' stylesheet
 * (generated from pdf.js's CSS, adopted only while editing). It is the only module that touches
 * pdf.js's editor classes, so a pdf.js upgrade that changes them breaks here, loudly.
 */
import { AnnotationEditorLayer, AnnotationEditorParamsType, AnnotationEditorType, AnnotationEditorUIManager, DrawLayer, type AnnotationLayer, type PageViewport, type PDFDocumentProxy } from 'pdfjs-dist';
import editorCss from './editors.css?inline';

export type PdfTool = 'select' | 'highlight' | 'freeText' | 'ink' | 'stamp' | 'signature';

export const PDF_TOOLS: Record<PdfTool, number> = {
  select: AnnotationEditorType.NONE,
  highlight: AnnotationEditorType.HIGHLIGHT,
  freeText: AnnotationEditorType.FREETEXT,
  ink: AnnotationEditorType.INK,
  stamp: AnnotationEditorType.STAMP,
  signature: AnnotationEditorType.SIGNATURE,
};

/** What the editors report after every change (pdf.js's "editingstateschanged"). */
export interface EditorStates {
  hasSomethingToUndo: boolean;
  hasSomethingToRedo: boolean;
  hasSelectedEditor: boolean;
  isEmpty: boolean;
}

/** The part of pdf.js's EventBus the editors use. */
class EventBus {
  #listeners = new Map<string, Set<(e: Record<string, unknown>) => void>>();
  on(name: string, fn: (e: Record<string, unknown>) => void, options?: { signal?: AbortSignal }) {
    let set = this.#listeners.get(name);
    if (!set) this.#listeners.set(name, (set = new Set()));
    set.add(fn);
    options?.signal?.addEventListener('abort', () => set.delete(fn), { once: true });
  }
  off(name: string, fn: (e: Record<string, unknown>) => void) {
    this.#listeners.get(name)?.delete(fn);
  }
  _on = this.on;
  _off = this.off;
  dispatch(name: string, data: Record<string, unknown> = {}) {
    for (const fn of this.#listeners.get(name) ?? []) fn({ ...data, source: data.source ?? this });
  }
}

/**
 * Labels for the editors' own controls, by pdf.js message id: `text` fills the element, the rest
 * are attributes. pdf.js's viewer would fill these in from its translation files, which we do not
 * ship.
 */
const LABELS: Record<string, { text?: string; title?: string; 'aria-label'?: string; 'default-content'?: string }> = {
  'pdfjs-editor-remove-freetext-button': { title: 'Remove text', 'aria-label': 'Remove text' },
  'pdfjs-editor-remove-highlight-button': { title: 'Remove highlight', 'aria-label': 'Remove highlight' },
  'pdfjs-editor-remove-ink-button': { title: 'Remove drawing', 'aria-label': 'Remove drawing' },
  'pdfjs-editor-remove-stamp-button': { title: 'Remove image', 'aria-label': 'Remove image' },
  'pdfjs-editor-remove-signature-button': { title: 'Remove signature', 'aria-label': 'Remove signature' },
  'pdfjs-editor-resizer-top-left': { 'aria-label': 'Top left corner — resize' },
  'pdfjs-editor-resizer-top-middle': { 'aria-label': 'Top middle — resize' },
  'pdfjs-editor-resizer-top-right': { 'aria-label': 'Top right corner — resize' },
  'pdfjs-editor-resizer-middle-right': { 'aria-label': 'Middle right — resize' },
  'pdfjs-editor-resizer-bottom-right': { 'aria-label': 'Bottom right corner — resize' },
  'pdfjs-editor-resizer-bottom-middle': { 'aria-label': 'Bottom middle — resize' },
  'pdfjs-editor-resizer-bottom-left': { 'aria-label': 'Bottom left corner — resize' },
  'pdfjs-editor-resizer-middle-left': { 'aria-label': 'Middle left — resize' },
  'pdfjs-editor-colorpicker-button': { title: 'Change colour', 'aria-label': 'Change colour' },
  'pdfjs-editor-colorpicker-dropdown': { 'aria-label': 'Colour choices' },
  'pdfjs-editor-colorpicker-yellow': { title: 'Yellow', 'aria-label': 'Yellow' },
  'pdfjs-editor-colorpicker-green': { title: 'Green', 'aria-label': 'Green' },
  'pdfjs-editor-colorpicker-blue': { title: 'Blue', 'aria-label': 'Blue' },
  'pdfjs-editor-colorpicker-pink': { title: 'Pink', 'aria-label': 'Pink' },
  'pdfjs-editor-colorpicker-red': { title: 'Red', 'aria-label': 'Red' },
  'pdfjs-editor-highlight-editor': { 'aria-label': 'Highlight editor' },
  'pdfjs-editor-ink-editor': { 'aria-label': 'Drawing editor' },
  'pdfjs-editor-stamp-editor': { 'aria-label': 'Image editor' },
  'pdfjs-editor-signature-editor1': { 'aria-label': 'Signature editor' },
  'pdfjs-free-text2': { 'aria-label': 'Text editor', 'default-content': 'Start typing…' },
  'pdfjs-editor-freetext-added-alert': { text: 'Text added' },
  'pdfjs-editor-highlight-added-alert': { text: 'Highlight added' },
  'pdfjs-editor-ink-added-alert': { text: 'Drawing added' },
  'pdfjs-editor-stamp-added-alert': { text: 'Image added' },
  'pdfjs-editor-signature-added-alert': { text: 'Signature added' },
  'pdfjs-highlight-floating-button-label': { text: 'Highlight' },
};

function label(el: Element) {
  const entry = LABELS[el.getAttribute('data-l10n-id') ?? ''];
  if (!entry) return;
  for (const [attr, value] of Object.entries(entry)) {
    if (attr === 'text') el.textContent = value;
    else el.setAttribute(attr, value);
  }
}
const labelTree = (root: Element) => {
  if (root.hasAttribute('data-l10n-id')) label(root);
  root.querySelectorAll('[data-l10n-id]').forEach(label);
};

const l10n = {
  get: async (id: string, _args?: unknown, fallback?: string) => LABELS[id]?.text ?? LABELS[id]?.['aria-label'] ?? fallback ?? '',
  translate: async (el: Element) => labelTree(el),
  translateOnce: async (el: Element) => labelTree(el),
  getLanguage: () => document.documentElement.lang || 'en',
  getDirection: () => 'ltr',
  pause: () => {},
  resume: () => {},
  destroy: async () => {},
};

/** pdf.js's default highlight colours. */
const HIGHLIGHT_COLORS = 'yellow=#FFFF98,green=#53FFBC,blue=#80EBFF,pink=#FFCBE6,red=#FF4F5F';

let sheet: CSSStyleSheet | undefined;
let sheetUsers = 0;
/** The editors' stylesheet, adopted while at least one PDF is being edited. */
function adoptStyles(): () => void {
  if (typeof CSSStyleSheet === 'undefined' || !('adoptedStyleSheets' in document)) return () => {};
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(editorCss);
  }
  if (sheetUsers++ === 0) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  return () => {
    if (--sheetUsers === 0) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
  };
}

/** The parts of pdf.js's StampEditor that placing an image sets. */
interface StampLike {
  width: number;
  height: number;
  altTextData: { altText: string; decorative: boolean };
}

export interface PageEditorParts {
  pageDiv: HTMLElement;
  textLayerDiv: HTMLElement;
  annotationLayer?: AnnotationLayer;
  viewport: PageViewport;
}

export interface PdfEditors {
  ui: AnnotationEditorUIManager;
  setTool(tool: PdfTool): Promise<void>;
  /** Create (or update to a new viewport) a page's editor layer, after its text layer is drawn. */
  attachPage(pageIndex: number, parts: PageEditorParts): Promise<void>;
  setScale(scale: number): void;
  setColor(tool: PdfTool, color: string): void;
  /**
   * Put an image on the page most in view, as a stamp annotation (the Image tool and signatures
   * both come here): centred in the visible part of the page, selected, ready to move, resize or
   * delete. `altText` is saved as the image's description; `aspect` (height / width) sizes it to
   * signature size instead of the image's own size.
   */
  placeImage(file: File, options?: { tool?: PdfTool; altText?: string; aspect?: number }): Promise<void>;
  undo(): void;
  redo(): void;
  onStates(fn: (s: EditorStates) => void): () => void;
  destroy(): void;
}

/**
 * Start pdf.js's editors for a document. `scroller` is the element that scrolls the pages;
 * `container` holds them.
 */
export function createPdfEditors(doc: PDFDocumentProxy, container: HTMLElement, scroller: HTMLElement): PdfEditors {
  const bus = new EventBus();
  const releaseStyles = adoptStyles();
  // Label the editors' controls as pdf.js adds them.
  const observer = new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) if (n instanceof Element) labelTree(n);
  });
  observer.observe(container, { childList: true, subtree: true });

  const ui = new AnnotationEditorUIManager(scroller, container, null, null, null, null, bus, doc, null, HIGHLIGHT_COLORS, false, false, false, null, null, false, false);
  const pages = new Map<number, { layer: AnnotationEditorLayer; draw: DrawLayer; div: HTMLDivElement }>();
  // PDF-INK1: a stroke's window listeners (pointerup, a capture-phase pointerdown, …) are removed
  // through a signal from the layer's combinedSignal, an AbortSignal.any() of the stroke's own.
  // WebKit can garbage-collect that combined signal when only the listeners refer to it; aborting
  // the stroke then never reaches them, and the pointerdown listener throws on every later click
  // (pdf.js 6.5: 'DrawingEditor.#currentDraw.isCancellable'). Hold each one until its stroke ends.
  const held = new Set<AbortSignal>();
  const holdStrokeSignals = (layer: AnnotationEditorLayer) => {
    const own = layer as unknown as { combinedSignal(ac: AbortController): AbortSignal };
    const combined = own.combinedSignal.bind(layer);
    own.combinedSignal = (ac) => {
      const signal = combined(ac);
      held.add(signal);
      signal.addEventListener('abort', () => held.delete(signal), { once: true });
      return signal;
    };
  };

  const states = new Set<(s: EditorStates) => void>();
  bus.on('editingstateschanged', (e) => {
    const d = e.details as Partial<EditorStates> | undefined;
    if (!d) return;
    last = { ...last, ...d };
    for (const fn of states) fn(last);
  });
  let last: EditorStates = { hasSomethingToUndo: false, hasSomethingToRedo: false, hasSelectedEditor: false, isEmpty: true };

  return {
    ui,
    async setTool(tool) {
      await ui.updateMode(PDF_TOOLS[tool]);
      container.dataset.tool = tool;
    },
    async attachPage(pageIndex, { pageDiv, textLayerDiv, annotationLayer, viewport }) {
      const view = viewport.clone({ dontFlip: true });
      const existing = pages.get(pageIndex);
      if (existing) {
        if (!existing.div.isConnected) pageDiv.append(existing.div);
        existing.draw.setParent(pageDiv.querySelector('.canvasWrapper') as HTMLDivElement);
        existing.layer.update({ viewport: view });
        return;
      }
      const draw = new DrawLayer({ pageIndex });
      draw.setParent(pageDiv.querySelector('.canvasWrapper') as HTMLDivElement);
      const div = document.createElement('div');
      div.className = 'annotationEditorLayer';
      div.dir = ui.direction;
      pageDiv.append(div);
      const layer = new AnnotationEditorLayer({
        uiManager: ui,
        div,
        structTreeLayer: null,
        accessibilityManager: null,
        pageIndex,
        l10n,
        viewport: view,
        annotationLayer: annotationLayer ?? null,
        textLayer: { div: textLayerDiv },
        drawLayer: draw,
      } as never);
      holdStrokeSignals(layer);
      pages.set(pageIndex, { layer, draw, div });
      await layer.render({ viewport: view, div, annotations: null, intent: 'display' } as never);
    },
    setScale(scale) {
      ui.onScaleChanging({ scale });
    },
    setColor(tool, color) {
      const type = { highlight: AnnotationEditorParamsType.HIGHLIGHT_COLOR, freeText: AnnotationEditorParamsType.FREETEXT_COLOR, ink: AnnotationEditorParamsType.INK_COLOR }[tool as 'highlight' | 'freeText' | 'ink'];
      if (type !== undefined) ui.updateParams(type, color);
    },
    async placeImage(file, { tool = 'stamp', altText, aspect } = {}) {
      await ui.updateMode(AnnotationEditorType.STAMP);
      container.dataset.tool = tool;
      const view = scroller.getBoundingClientRect();
      let best: { layer: AnnotationEditorLayer; rect: DOMRect; area: number } | undefined;
      for (const { layer, div } of pages.values()) {
        if (!div.isConnected) continue;
        const rect = div.getBoundingClientRect();
        const area = Math.max(0, Math.min(rect.right, view.right) - Math.max(rect.left, view.left)) * Math.max(0, Math.min(rect.bottom, view.bottom) - Math.max(rect.top, view.top));
        if (!best || area > best.area) best = { layer, rect, area };
      }
      if (!best) return;
      const { layer, rect } = best;
      // The centre of the page's visible part, in the layer's own (unrotated) coordinates, as
      // pdf.js does when it pastes an image.
      const cx = (Math.max(rect.left, view.left) + Math.min(rect.right, view.right)) / 2 - rect.left;
      const cy = (Math.max(rect.top, view.top) + Math.min(rect.bottom, view.bottom)) / 2 - rect.top;
      const rotated = (layer as unknown as { viewport: PageViewport }).viewport.rotation % 180 !== 0;
      const [offsetX, offsetY] = rotated ? [cy, cx] : [cx, cy];
      const editor = (layer as unknown as { createAndAddNewEditor(e: { offsetX: number; offsetY: number }, centered: boolean, data: object): StampLike | null }).createAndAddNewEditor({ offsetX, offsetY }, true, { bitmapFile: file });
      if (!editor) return;
      if (aspect && aspect > 0) {
        // 30% of the page's width, at most a sixth of its height (fractions of the page, set
        // before the image loads so pdf.js uses them instead of the image's own size).
        const pageAspect = rect.width / rect.height;
        let width = 0.3;
        let height = width * aspect * pageAspect;
        if (height > 1 / 6) {
          width *= 1 / 6 / height;
          height = 1 / 6;
        }
        editor.width = width;
        editor.height = height;
      }
      if (altText) editor.altTextData = { altText, decorative: false };
    },
    undo: () => ui.undo(),
    redo: () => ui.redo(),
    onStates(fn) {
      states.add(fn);
      fn(last);
      return () => states.delete(fn);
    },
    destroy() {
      observer.disconnect();
      for (const { layer, draw, div } of pages.values()) {
        layer.destroy();
        draw.destroy();
        div.remove();
      }
      pages.clear();
      ui.destroy();
      releaseStyles();
      delete container.dataset.tool;
    },
  };
}
