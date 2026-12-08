/**
 * Keyboard and screen-reader stops for citations (CIT-20, CIT-21): one button per shown citation,
 * in document order, laid over the citation's first highlight or shape. Highlights drawn with the
 * Custom Highlight API and the SVG region layers can't take focus themselves; these can.
 *
 * Tab reaches them in document order; focusing one goes to its citation and Enter (a click)
 * reports it through `onCitationClick`. Each is named "Citation 2 of 5: [2]". The buttons ignore
 * the mouse (clicks reach the document as before) and hold no text, so search never sees them.
 * Loaded on demand, the first time a document has a citation to show.
 */

export const MARKS_LAYER = 'dp-citation-marks';

export interface Mark {
  id: string;
  /** The accessible name. */
  name: string;
  /** The citation's first highlight or shape, in client px; none while it is not drawn. */
  rect?: DOMRect;
}

export interface MarkHandlers {
  /** A mark got focus: go to its citation. */
  focus: (id: string) => void;
  /** A mark was activated (Enter, Space, or a click from assistive technology). */
  activate: (id: string) => void;
}

interface LayerState {
  buttons: Map<string, HTMLButtonElement>;
  handlers: MarkHandlers;
  detach: () => void;
}

const layers = new WeakMap<HTMLElement, LayerState>();

function layerOf(body: HTMLElement, handlers: MarkHandlers): { layer: HTMLElement; state: LayerState } {
  let layer = body.querySelector<HTMLElement>(`:scope > .${MARKS_LAYER}`);
  let state = layer ? layers.get(layer) : undefined;
  if (!layer || !state) {
    layer?.remove();
    layer = document.createElement('div');
    layer.className = MARKS_LAYER;
    layer.dataset.searchSkip = '';
    const el = layer;
    const idOf = (e: Event) => (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-citation]')?.dataset.citation;
    const onFocus = (e: Event) => {
      const id = idOf(e);
      if (id) layers.get(el)?.handlers.focus(id);
    };
    const onClick = (e: Event) => {
      const id = idOf(e);
      if (!id) return;
      e.stopPropagation(); // not a click on the document
      layers.get(el)?.handlers.activate(id);
    };
    // Marks not drawn yet stay at the top of the view, so focusing one never jumps the scroll.
    const onScroll = () => el.style.setProperty('--dp-marks-top', `${body.scrollTop}px`);
    layer.addEventListener('focusin', onFocus);
    layer.addEventListener('click', onClick);
    body.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    state = { buttons: new Map(), handlers, detach: () => body.removeEventListener('scroll', onScroll) };
    layers.set(layer, state);
    body.appendChild(layer);
  }
  state.handlers = handlers;
  return { layer, state };
}

/** Lay out the marks of a viewer's shown citations, in document order. */
export function drawMarks(body: HTMLElement, marks: Mark[], handlers: MarkHandlers): void {
  if (!marks.length) return clearMarks(body);
  const { layer, state } = layerOf(body, handlers);
  const box = body.getBoundingClientRect();
  const keep = new Set(marks.map((m) => m.id));
  for (const [id, b] of state.buttons)
    if (!keep.has(id)) {
      b.remove();
      state.buttons.delete(id);
    }
  marks.forEach((m, i) => {
    let b = state.buttons.get(m.id);
    if (!b) {
      b = document.createElement('button');
      b.type = 'button';
      // Explicit, so Safari's default Tab order (text fields and tabindex only) includes it too.
      b.tabIndex = 0;
      b.className = 'dp-citation-mark';
      b.dataset.citation = m.id;
      state.buttons.set(m.id, b);
    }
    if (b.getAttribute('aria-label') !== m.name) b.setAttribute('aria-label', m.name);
    const r = m.rect;
    if (r && (r.width || r.height)) {
      b.classList.remove('dp-citation-mark--away');
      b.style.cssText = `left:${r.left - box.left + body.scrollLeft}px;top:${r.top - box.top + body.scrollTop}px;width:${Math.max(r.width, 2)}px;height:${Math.max(r.height, 2)}px`;
    } else {
      b.classList.add('dp-citation-mark--away');
      b.style.cssText = '';
    }
    // Keep document order without moving a button that need not move (moving one drops its focus).
    if (layer.children[i] !== b) layer.insertBefore(b, layer.children[i] ?? null);
  });
}

export function clearMarks(body: HTMLElement | null): void {
  const layer = body?.querySelector<HTMLElement>(`:scope > .${MARKS_LAYER}`);
  if (!layer) return;
  layers.get(layer)?.detach();
  layers.delete(layer);
  layer.remove();
}

/** Move focus to a citation's mark, without scrolling (going to the citation scrolls). */
export function focusMark(body: HTMLElement, id: string): boolean {
  const layer = body.querySelector<HTMLElement>(`:scope > .${MARKS_LAYER}`);
  const b = layer && layers.get(layer)?.buttons.get(id);
  if (!b) return false;
  b.focus({ preventScroll: true });
  return true;
}
