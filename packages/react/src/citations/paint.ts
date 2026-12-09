/**
 * Draws citation highlights without touching the document's text (CIT-14): the CSS Custom
 * Highlight API (`::highlight(dp-citation)` and `dp-citation-active`), or, where the browser has no
 * such API, boxes in an overlay layer inside the scrolling viewer body.
 */

import { frameOffset, setHighlight } from '../search';

/** A range's line boxes in the top document's client coordinates (moved by its frame's place). */
function rangeRects(range: Range): DOMRect[] {
  const [x, y] = frameOffset(range.startContainer);
  const list = [...range.getClientRects()];
  return x || y ? list.map((r) => new DOMRect(r.left + x, r.top + y, r.width, r.height)) : list;
}

type HighlightWindow = { CSS?: { highlights?: unknown }; Highlight?: unknown };

export const supportsHighlights = () => !!(globalThis as HighlightWindow).CSS?.highlights && !!(globalThis as HighlightWindow).Highlight;

/** Every viewer's citation ranges (CSS can only style fixed highlight names). */
const all = new Map<string, { others: Range[]; active: Range[] }>();

function repaint() {
  if (!supportsHighlights()) return;
  const others: Range[] = [];
  const active: Range[] = [];
  for (const v of all.values()) {
    others.push(...v.others);
    active.push(...v.active);
  }
  // Below search highlights, so both show where they overlap (CIT-19). Ranges in an email body
  // frame are drawn in the frame's own registry (C0B).
  setHighlight('dp-citation', others, -2);
  setHighlight('dp-citation-active', active, -1);
}

const OVERLAY = 'dp-citations-overlay';

/** Is the node in a citation layer (the text fallback, or the region layer of a page)? */
export function isOverlayNode(node: Node): boolean {
  const el = node instanceof Element ? node : node.parentElement;
  return !!el?.closest(`.${OVERLAY}, .dp-citation-regions, .dp-citation-marks`);
}

function drawOverlay(body: HTMLElement, others: Range[], active: Range[]) {
  let layer = body.querySelector<HTMLElement>(`:scope > .${OVERLAY}`);
  if (!others.length && !active.length) {
    layer?.remove();
    return;
  }
  if (!layer) {
    layer = document.createElement('div');
    layer.className = OVERLAY;
    layer.setAttribute('aria-hidden', 'true');
    body.appendChild(layer);
  }
  const box = body.getBoundingClientRect();
  const frag = document.createDocumentFragment();
  const add = (ranges: Range[], cls: string) => {
    for (const r of ranges)
      for (const rect of rangeRects(r)) {
        if (!rect.width || !rect.height) continue;
        const d = document.createElement('div');
        d.className = cls;
        d.style.cssText = `left:${rect.left - box.left + body.scrollLeft}px;top:${rect.top - box.top + body.scrollTop}px;width:${rect.width}px;height:${rect.height}px`;
        frag.appendChild(d);
      }
  };
  add(others, 'dp-citation-box');
  add(active, 'dp-citation-box dp-citation-box--active');
  layer.replaceChildren(frag);
}

/** Show a viewer's citations; `active` are the active citation's ranges. */
export function paintCitations(id: string, body: HTMLElement | null, others: Range[], active: Range[]) {
  if (supportsHighlights()) {
    if (others.length || active.length) all.set(id, { others, active });
    else all.delete(id);
    repaint();
  } else if (body) drawOverlay(body, others, active);
}

export function clearCitations(id: string, body: HTMLElement | null) {
  all.delete(id);
  if (supportsHighlights()) repaint();
  body?.querySelector(`:scope > .${OVERLAY}`)?.remove();
}

/** Is the point (client coordinates) on one of the ranges? */
export function rangesHit(ranges: Range[], x: number, y: number): boolean {
  for (const r of ranges) for (const rect of rangeRects(r)) if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return true;
  return false;
}
