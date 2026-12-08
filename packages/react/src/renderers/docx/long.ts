/**
 * Long Word documents draw only the pages near the view. What the rest of the viewer needs from
 * every page (search text, outline, link targets) is read from the hidden copy the document is
 * measured in, block by block, and put together per page once the layout is known.
 */
import type { DocxDocument } from '@anypreview/core';
import type { OutlineItem } from '../../types';
import { collectText } from '../../search';
import type { PageItem, PageModel } from './paginate';

/** Documents with more pages than this draw only the pages near the view. */
export const LONG_DOC = 30;

export interface LongIndex {
  /** Each page's search text, as search reads the drawn page (headers and footers left out). */
  texts: string[];
  /** Headings, each with the page it starts on. */
  outline: OutlineItem[];
  /** Bookmark, heading and note anchors → 0-based page. */
  anchors: Map<string, number>;
  /** Text offset in its block of each paragraph slice edge, by "key@y" (see `offsetAtY`). */
  offsets: Map<string, number>;
}

/** What one measured block holds, read while it is drawn in the measured copy. */
export interface BlockRead {
  /** Search text of the whole block. */
  text: string;
  /** Tables: search text of each row. */
  rows?: string[];
  heads: Array<{ title: string; level: number }>;
  anchors: string[];
}

type Text = ReturnType<typeof collectText>;

/** Read a measured block's search text, headings and anchors. */
export function readBlock(el: HTMLElement): BlockRead {
  const table = el.querySelector(':scope > table');
  const rows = table ? [...table.querySelectorAll(':scope > tbody > tr')].map((tr) => collectText(tr).text) : undefined;
  const heads = [...el.querySelectorAll<HTMLElement>('[role="heading"]')]
    .map((h) => ({ title: (h.textContent ?? '').replace(/\s+/g, ' ').trim(), level: Number(h.getAttribute('aria-level')) || 1 }))
    .filter((h) => h.title);
  const anchors: string[] = [];
  for (const a of el.querySelectorAll<HTMLElement>('[id], [data-anchor]')) {
    if (a.id) anchors.push(a.id);
    if (a.dataset.anchor) anchors.push(...a.dataset.anchor.split(' ').filter(Boolean));
  }
  return { text: collectText(el).text, rows, heads, anchors };
}

/**
 * Offset in the block's search text of the first character whose middle is at or below `y` (px
 * from the top of `el`): where a paragraph slice clipped at `y` starts showing text. Characters are
 * laid out top to bottom, so this is a binary search over offsets.
 */
export function offsetAtY(el: Element, y: number, t: Text = collectText(el)): number {
  if (!t.nodes.length) return 0;
  const top = el.getBoundingClientRect().top;
  const range = document.createRange();
  const midY = (o: number): number => {
    // Characters that are not drawn (collapsed spaces, separators) take the next drawn one's place.
    for (let tries = 0, at = o; tries < 8 && at < t.text.length; tries++, at++) {
      let lo = 0;
      let hi = t.nodes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (t.nodes[mid]!.start <= at) lo = mid;
        else hi = mid - 1;
      }
      const { node, start } = t.nodes[lo]!;
      const k = at - start;
      if (k < 0 || k >= node.length) continue;
      range.setStart(node, k);
      range.setEnd(node, k + 1);
      const r = range.getBoundingClientRect();
      if (r.height > 0) return (r.top + r.bottom) / 2 - top;
    }
    return Infinity;
  };
  let lo = 0;
  let hi = t.text.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (midY(mid) >= y) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Where paragraphs are cut across pages: block key → the y offsets of its slice edges (0 and the full height left out). */
export function clipEdges(pages: PageModel[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const page of pages)
    for (const region of page.regions)
      for (const item of region.columns.flat()) {
        if (!item.clip) continue;
        const key = `${item.section}:${item.block}`;
        const edges = out.get(key) ?? [];
        for (const y of item.clip) if (y > 0 && !edges.includes(y)) edges.push(y);
        out.set(key, edges);
      }
  return out;
}

/** Nest headings by level into an outline; entries go to their page. */
export function nestOutline(heads: Array<{ title: string; level: number; page: number }>): OutlineItem[] {
  const root: OutlineItem[] = [];
  const stack: Array<{ level: number; item: OutlineItem }> = [];
  for (const h of heads) {
    const item: OutlineItem = { title: h.title, page: h.page };
    while (stack.length && stack[stack.length - 1]!.level >= h.level) stack.pop();
    const parent = stack[stack.length - 1]?.item;
    if (parent) (parent.items ??= []).push(item);
    else root.push(item);
    stack.push({ level: h.level, item });
  }
  return root;
}

/**
 * Put the long-document index together from what was read per block: `reads` by block key,
 * `notes` (footnote search text by label) and `offsets` (text offset of each slice edge, by
 * "key@y"). Blocks are walked in document order.
 */
export function assembleLongIndex(
  doc: DocxDocument,
  pages: PageModel[],
  reads: Map<string, BlockRead>,
  notes: Map<string, string>,
  offsets: Map<string, number>,
): LongIndex {
  const itemText = (item: PageItem): string => {
    const key = `${item.section}:${item.block}`;
    const read = reads.get(key);
    if (!read) return '';
    const block = doc.sections[item.section]!.blocks[item.block]!;
    if (item.rows && block.type === 'table') {
      // As TableView draws it: repeated header rows first, then this piece's other rows.
      const headers = item.repeatHeader ? block.rows.flatMap((r, i) => (r.header ? [i] : [])) : [];
      const own = Array.from({ length: item.rows[1] - item.rows[0] }, (_, k) => item.rows![0] + k).filter((i) => !headers.includes(i));
      // Empty rows add no line, as search over the drawn table reads it.
      return [...headers, ...own].map((i) => read.rows?.[i] ?? '').filter(Boolean).join('\n');
    }
    if (!item.clip) return read.text;
    const at = (y: number) => offsets.get(`${key}@${y}`);
    const from = item.clip[0] > 0 ? (at(item.clip[0]) ?? 0) : 0;
    const to = at(item.clip[1]) ?? read.text.length;
    return read.text.slice(from, to);
  };

  const firstPage = new Map<string, number>();
  const texts = pages.map((page, pi) => {
    const parts: string[] = [];
    for (const region of page.regions)
      for (const item of region.columns.flat()) {
        const key = `${item.section}:${item.block}`;
        if (!firstPage.has(key)) firstPage.set(key, pi);
        parts.push(itemText(item));
      }
    for (const label of page.footnotes) parts.push(notes.get(label) ?? '');
    return parts.filter(Boolean).join('\n');
  });

  const heads: Array<{ title: string; level: number; page: number }> = [];
  const anchors = new Map<string, number>();
  doc.sections.forEach((s, si) =>
    s.blocks.forEach((_, bi) => {
      const key = `${si}:${bi}`;
      const page = firstPage.get(key);
      const read = reads.get(key);
      if (page === undefined || !read) return;
      for (const h of read.heads) heads.push({ ...h, page: page + 1 });
      for (const a of read.anchors) if (!anchors.has(a)) anchors.set(a, page);
    }),
  );
  pages.forEach((page, pi) => page.footnotes.forEach((label) => anchors.set(`dp-note-footnote-${label}`, pi)));

  return { texts, outline: nestOutline(heads), anchors, offsets };
}
