/**
 * Word text offsets and laid-out pages (C0D). `extractText` gives a Word document as one flow (the
 * body blocks, then footnotes, then endnotes; see `docxTextMap` in core); the layout decides which
 * page shows which part of it. This maps one to the other both ways: each page's place in the flow,
 * and the drawn ranges of any part of the flow, for citations.
 */
import type { DocxTextMap, FlowSpan } from '@anypreview/core';
import { collectText } from '../../search';
import { rangeFromText } from '../../citations/text';
import type { CitationText } from '../../citations/types';
import { offsetAtY } from './long';
import type { PageItem, PageModel } from './paginate';

/** Where one laid-out page's text lies in the flow. */
export interface PageFlow {
  /** The body text on the page: [start, end). Empty (start === end) when the page has none. */
  start: number;
  end: number;
  /** The page's footnotes. */
  notes: FlowSpan[];
}

/**
 * Text offset, in its block's text, where a paragraph slice clipped at `y` px from the block's top
 * starts showing text. Long documents measure these at layout time; short ones read the drawn page.
 */
export type EdgeOffset = (key: string, y: number) => number | undefined;

/** The part of the flow one placed piece of a block shows. */
export function itemSpan(map: DocxTextMap, item: PageItem, edge: EdgeOffset): FlowSpan | undefined {
  const block = map.blocks[item.section]?.[item.block];
  if (!block || block.end <= block.start) return undefined;
  if (item.rows && block.rows) {
    // Only this piece's own rows: header rows repeated at its top belong to the first piece.
    const rows = block.rows.slice(item.rows[0], item.rows[1]).filter((r) => r.end > r.start);
    if (!rows.length) return undefined;
    return { start: rows[0]!.start, end: rows[rows.length - 1]!.end };
  }
  if (!item.clip) return block;
  const key = `${item.section}:${item.block}`;
  const length = block.end - block.start;
  const from = item.clip[0] > 0 ? (edge(key, item.clip[0]) ?? 0) : 0;
  const to = edge(key, item.clip[1]) ?? length;
  if (to <= from) return undefined;
  return { start: block.start + Math.min(from, length), end: block.start + Math.min(to, length) };
}

/**
 * Each laid-out page's start and end in the `extractText` flow, and its footnotes. Pages follow the
 * flow in order: a paragraph split over two pages ends one page and starts the next at the same
 * offset; a table split over pages gives each page its own rows.
 */
export function pageFlows(map: DocxTextMap, pages: PageModel[], edge: EdgeOffset): PageFlow[] {
  let carry = 0;
  return pages.map((page) => {
    let start = Infinity;
    let end = -Infinity;
    for (const region of page.regions)
      for (const item of region.columns.flat()) {
        const span = itemSpan(map, item, edge);
        if (!span) continue;
        start = Math.min(start, span.start);
        end = Math.max(end, span.end);
      }
    if (start > end) start = end = carry;
    carry = end;
    const notes = page.footnotes.map((l) => map.footnotes.get(l)).filter((s): s is FlowSpan => !!s && s.end > s.start);
    return { start, end, notes };
  });
}

/** Edge offsets read from the drawn pages (every page of a short document is drawn). */
export function domEdges(root: Element): EdgeOffset {
  const cache = new Map<string, number | undefined>();
  return (key, y) => {
    const id = `${key}@${y}`;
    if (!cache.has(id)) {
      const el = root.querySelector(`.dp-docx__page [data-key="${CSS.escape(key)}"]`);
      cache.set(id, el ? offsetAtY(el, y * scaleOf(el)) : undefined);
    }
    return cache.get(id);
  };
}

/** Screen px per layout px of a drawn element (pages are scaled with a transform). */
function scaleOf(el: Element): number {
  const h = (el as HTMLElement).offsetHeight;
  return h ? el.getBoundingClientRect().height / h : 1;
}

/** Rows of a drawn table piece that are its own (not header rows repeated at its top). */
function ownRows(table: Element): HTMLElement[] {
  const rows = [...table.querySelectorAll<HTMLElement>(':scope > tbody > tr[data-row]')];
  // Own rows run on without a gap to the end; repeated header rows come before a jump.
  let first = rows.length - 1;
  while (first > 0 && Number(rows[first - 1]!.dataset.row) === Number(rows[first]!.dataset.row) - 1) first--;
  return rows.slice(Math.max(first, 0));
}

/** The visible part of a paragraph slice, as offsets in its block's text. */
function visibleSlice(el: Element, t: ReturnType<typeof collectText>): [number, number] {
  const slice = el.closest('.dp-docx__slice');
  if (!slice) return [0, t.text.length];
  const s = slice.getBoundingClientRect();
  const top = el.getBoundingClientRect().top;
  return [offsetAtY(el, s.top - top, t), offsetAtY(el, s.bottom - top, t)];
}

/** Ranges over `el`'s text for `[from, to)` of it, cut to `[lo, hi)`. */
function rangesIn(out: Range[], t: ReturnType<typeof collectText>, from: number, to: number, lo = 0, hi = t.text.length) {
  const r = rangeFromText(t, Math.max(from, lo), Math.min(to, hi));
  if (r) out.push(r);
}

/**
 * Citations over a laid-out Word document: the flow's text, each page's spans, and ranges over the
 * drawn pages. `root` holds the pages (`.dp-docx__page`, in order) and the endnotes.
 */
export function docxCitationText(map: DocxTextMap, flows: PageFlow[], root: HTMLElement, top?: CitationText['top']): CitationText {
  const spans: CitationText['spans'] = [];
  flows.forEach((f, page) => {
    if (f.end > f.start) spans.push({ page, start: f.start, end: f.end });
    for (const n of f.notes) spans.push({ page, start: n.start, end: n.end });
  });
  const lastPage = Math.max(0, flows.length - 1);
  for (const n of map.endnotes.values()) if (n.end > n.start) spans.push({ page: lastPage, start: n.start, end: n.end });

  // Body blocks in flow order, for finding those a range touches.
  const blocks: Array<{ key: string; start: number; end: number; rows?: FlowSpan[] }> = [];
  map.blocks.forEach((section, si) => section.forEach((b, bi) => b.end > b.start && blocks.push({ key: `${si}:${bi}`, ...b })));
  const notes = [...[...map.footnotes].map(([l, s]) => ({ id: `dp-note-footnote-${l}`, ...s })), ...[...map.endnotes].map(([l, s]) => ({ id: `dp-note-endnote-${l}`, ...s }))];

  const ranges = (start: number, end: number): Range[] => {
    const out: Range[] = [];
    let lo = 0;
    let hi = blocks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (blocks[mid]!.end <= start) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < blocks.length && blocks[i]!.start < end; i++) {
      const b = blocks[i]!;
      for (const el of root.querySelectorAll(`.dp-docx__page [data-key="${CSS.escape(b.key)}"]`)) {
        const table = el.querySelector(':scope > table');
        if (table && b.rows) {
          for (const tr of ownRows(table)) {
            const row = b.rows[Number(tr.dataset.row)];
            if (!row || row.end <= start || row.start >= end) continue;
            rangesIn(out, collectText(tr), start - row.start, end - row.start);
          }
          continue;
        }
        const t = collectText(el);
        const [vlo, vhi] = visibleSlice(el, t);
        rangesIn(out, t, start - b.start, end - b.start, vlo, vhi);
      }
    }
    for (const n of notes) {
      if (n.end <= start || n.start >= end) continue;
      const el = root.querySelector(`[id="${CSS.escape(n.id)}"]`);
      if (el) rangesIn(out, collectText(el), start - n.start, end - n.start);
    }
    return out;
  };

  const reveal = (offset: number) => {
    const note = notes.find((n) => offset >= n.start && offset < n.end && n.id.startsWith('dp-note-endnote-'));
    if (note) {
      root.querySelector(`[id="${CSS.escape(note.id)}"]`)?.scrollIntoView({ block: 'center' });
      return;
    }
    const span = spans.find((s) => offset >= s.start && offset < s.end) ?? spans.find((s) => s.start >= offset);
    if (span) root.querySelectorAll('.dp-docx__page')[span.page]?.scrollIntoView({ block: 'start' });
  };

  return { text: map.text, spans, ranges, reveal, top };
}
