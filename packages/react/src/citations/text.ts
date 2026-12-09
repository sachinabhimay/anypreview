/**
 * Where citations find a document's text, and how offsets in it become ranges over what is drawn:
 * the whole drawn document (search's `collectText`), or a renderer's search index (pages that are
 * drawn as they come into view). Word lays out its own (`renderers/docx/flow.ts`).
 */
import { collectText } from '../search';
import type { SearchIndex } from '../types';
import type { CitationLocation, CitationText } from './types';

type Collected = ReturnType<typeof collectText>;

/** A range over `[start, end)` of text read by `collectText`, or undefined if nothing there is drawn. */
export function rangeFromText(t: Collected, start: number, end: number): Range | undefined {
  const { nodes } = t;
  if (!nodes.length || end <= start) return undefined;
  // Last node starting at or before `offset`.
  const nodeAt = (offset: number) => {
    let lo = 0;
    let hi = nodes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (nodes[mid]!.start <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  let si = nodeAt(start);
  let so = start - nodes[si]!.start;
  // In a separator after the node: start at the next one.
  if (so >= nodes[si]!.node.length) {
    if (si + 1 >= nodes.length) return undefined;
    si++;
    so = 0;
  }
  const ei = nodeAt(end - 1);
  const eo = Math.min(end - nodes[ei]!.start, nodes[ei]!.node.length);
  if (ei < si || (ei === si && eo <= so)) return undefined;
  const range = document.createRange();
  range.setStart(nodes[si]!.node, Math.max(0, so));
  range.setEnd(nodes[ei]!.node, eo);
  return range;
}

/**
 * Each text node's 0-based page, for documents drawn whole in pages: the nearest `[data-slide]`
 * (1-based, as slides are drawn) holding it. Text outside any is left to the page after it.
 */
function pageSpans(t: Collected, root: Element): CitationText['spans'] {
  const spans: CitationText['spans'] = [];
  const pageOf = new Map<Element, number | undefined>();
  for (const { node, start } of t.nodes) {
    const el = node.parentElement;
    let page: number | undefined;
    if (el) {
      if (!pageOf.has(el)) {
        const n = Number(el.closest('[data-slide]')?.getAttribute('data-slide'));
        pageOf.set(el, Number.isInteger(n) && n > 0 && root.contains(el) ? n - 1 : undefined);
      }
      page = pageOf.get(el);
    }
    if (page === undefined) continue;
    const end = start + node.length;
    const last = spans[spans.length - 1];
    if (last?.page === page) last.end = end;
    else spans.push({ page, start, end });
  }
  return spans;
}

/**
 * A part a renderer marks with `data-citation-part` (C6): `cell:3`, `output:3` (notebook cells,
 * 1-based), `subject` or `body` (email).
 */
export function partLocation(value: string | null | undefined): CitationLocation | undefined {
  if (!value) return undefined;
  if (value === 'subject' || value === 'body') return { kind: 'email', part: value };
  const [kind, n] = value.split(':');
  const cell = Number(n);
  if ((kind === 'cell' || kind === 'output') && Number.isInteger(cell) && cell > 0) return { kind: 'cell', cell, ...(kind === 'output' ? { output: true } : {}) };
  return undefined;
}

function frameOf(node: Node): Element | null | undefined {
  try {
    return node.ownerDocument && node.ownerDocument !== document ? node.ownerDocument.defaultView?.frameElement : undefined;
  } catch {
    return undefined;
  }
}

/** The part of the drawn document text at `offset` is in, from the nearest `data-citation-part`. */
function locateIn(t: Collected, offset: number): CitationLocation | undefined {
  const { nodes } = t;
  if (!nodes.length) return undefined;
  let lo = 0;
  let hi = nodes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (nodes[mid]!.start <= offset) lo = mid;
    else hi = mid - 1;
  }
  // In a separator after a node: the next node's part.
  const n = offset >= nodes[lo]!.start + nodes[lo]!.node.length && lo + 1 < nodes.length ? nodes[lo + 1]! : nodes[lo]!;
  // Text in a frame (an email's HTML body) is in the part around the frame.
  const el = n.node.parentElement?.closest('[data-citation-part]') ?? frameOf(n.node)?.closest('[data-citation-part]');
  return partLocation(el?.getAttribute('data-citation-part'));
}

/** Documents drawn whole: the text search reads from the viewer body. */
export function domText(root: Element): CitationText {
  const t = collectText(root);
  const paged = pageSpans(t, root);
  const parts = !!root.querySelector('[data-citation-part]');
  return {
    text: t.text,
    spans: paged.length ? paged : [{ page: 0, start: 0, end: t.text.length }],
    ranges: (start, end) => {
      const r = rangeFromText(t, start, end);
      return r ? [r] : [];
    },
    reveal: () => undefined,
    ...(parts ? { locate: (start: number) => locateIn(t, start) } : {}),
  };
}

/**
 * A document whose text is some of what is drawn (C6): the text of each part in turn, joined with
 * "\n" (empty parts left out), as `extractText` gives it. Email: the subject, then the body (its
 * frame included), without the header fields and attachments drawn between them. Each part says
 * where it is with `data-citation-part`.
 */
export function partsText(parts: Element[]): CitationText {
  const read = parts.map((el) => ({ el, t: collectText(el) })).filter((p) => p.t.text);
  const starts: number[] = [];
  let at = 0;
  for (const p of read) {
    starts.push(at);
    at += p.t.text.length + 1;
  }
  const text = read.map((p) => p.t.text).join('\n');
  const partAt = (offset: number) => {
    let i = 0;
    while (i + 1 < read.length && starts[i + 1]! <= offset) i++;
    return i;
  };
  return {
    text,
    spans: [{ page: 0, start: 0, end: text.length }],
    ranges: (start, end) => {
      const out: Range[] = [];
      for (let i = partAt(start); i < read.length && starts[i]! < end; i++) {
        const { t } = read[i]!;
        const r = rangeFromText(t, Math.max(0, start - starts[i]!), Math.min(t.text.length, end - starts[i]!));
        if (r) out.push(r);
      }
      return out;
    },
    reveal: () => undefined,
    locate: (start) => (read.length ? partLocation(read[partAt(start)]!.el.getAttribute('data-citation-part')) : undefined),
  };
}

/**
 * Renderers that draw only part of the document (long PDFs, large code files): the text from their
 * search index, units in order. Units that are pages are joined with "\n" (as `extractText` joins
 * pages); other units (blocks of code lines) already end with one. Undefined while any unit's text
 * is still being read.
 */
export function indexText(idx: SearchIndex, pageCount: number): CitationText | undefined {
  const paged = pageCount > 0 && idx.units === pageCount && !idx.parts;
  const texts: string[] = [];
  for (let u = 0; u < idx.units; u++) {
    const t = idx.text(u);
    if (t === undefined) return undefined;
    texts.push(t);
  }
  const starts: number[] = [];
  let at = 0;
  for (const t of texts) {
    starts.push(at);
    at += t.length + (paged ? 1 : 0);
  }
  const text = texts.join(paged ? '\n' : '');
  const spans = texts.map((t, u) => ({ page: paged ? u : 0, start: starts[u]!, end: starts[u]! + t.length }));
  const unitAt = (offset: number) => {
    let lo = 0;
    let hi = texts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  return {
    text,
    spans,
    ranges: (start, end) => {
      const out: Range[] = [];
      if (!texts.length) return out;
      for (let u = unitAt(start); u < texts.length && starts[u]! < end; u++) {
        const el = idx.element(u);
        if (!el) continue;
        const t = collectText(el);
        // Not drawn yet (or drawn differently from its text): nothing to show.
        if (t.text.length !== texts[u]!.length) continue;
        const r = rangeFromText(t, Math.max(0, start - starts[u]!), Math.min(texts[u]!.length, end - starts[u]!));
        if (r) out.push(r);
      }
      return out;
    },
    reveal: (offset) => idx.reveal(unitAt(offset)),
  };
}
