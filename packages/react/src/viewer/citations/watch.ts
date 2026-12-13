import { useEffect, type RefObject } from 'react';
import { isOverlayNode, supportsHighlights } from '../../citations/paint';

interface Options {
  bodyRef: RefObject<HTMLDivElement | null>;
  /** There are citations to keep in place. */
  watching: boolean;
  ready: boolean;
  onChange: () => void;
  /** A click inside a frame, in the viewer's coordinates. True: a citation took it. */
  clickRef: RefObject<(x: number, y: number) => boolean>;
}

/** Calls `onChange` when the drawn document changes: pages drawn, frames loaded, the view resized. */
export function useDocumentChanges({ bodyRef, watching, ready, onChange, clickRef }: Options): void {
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !watching) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = (wait: number) => {
      clearTimeout(timer);
      timer = setTimeout(onChange, wait);
    };
    const observer = new MutationObserver((records) => {
      if (records.every((r) => isOverlayNode(r.target) || [...r.addedNodes, ...r.removedNodes].every(isOverlayNode))) return;
      changed(120);
    });
    observer.observe(body, { subtree: true, childList: true, characterData: true });
    // A frame search reads (an email's HTML body, an HTML page) has its text once it loads; its
    // load event fires on the frame element here, not as a change to the DOM.
    const onLoad = (e: Event) => {
      if (!(e.target instanceof HTMLIFrameElement) || !e.target.hasAttribute('data-search-frame')) return;
      changed(0);
      listenInFrames();
    };
    body.addEventListener('load', onLoad, true);
    // A click on a highlight inside such a frame goes where a click in the viewer goes (C0F): its
    // point moved into the viewer's coordinates, where the highlights' boxes are measured.
    const docs = new Map<Document, (e: MouseEvent) => void>();
    const listenInFrames = () => {
      for (const frame of body.querySelectorAll<HTMLIFrameElement>('iframe[data-search-frame]')) {
        let doc: Document | null = null;
        try {
          doc = frame.contentDocument;
        } catch {
          doc = null;
        }
        if (!doc || docs.has(doc)) continue;
        const onFrameClick = (e: MouseEvent) => {
          const box = frame.getBoundingClientRect();
          if (clickRef.current(e.clientX + box.left + frame.clientLeft, e.clientY + box.top + frame.clientTop)) e.preventDefault();
        };
        doc.addEventListener('click', onFrameClick);
        docs.set(doc, onFrameClick);
      }
    };
    listenInFrames();
    // Overlay boxes (no Highlight API) and keyboard marks are placed in px: place them again when the view resizes.
    const resize = new ResizeObserver(() => changed(supportsHighlights() ? 120 : 0));
    resize.observe(body);
    return () => {
      observer.disconnect();
      resize.disconnect();
      clearTimeout(timer);
      body.removeEventListener('load', onLoad, true);
      for (const [doc, fn] of docs) doc.removeEventListener('click', fn);
    };
  }, [bodyRef, watching, ready, onChange, clickRef]);
}
