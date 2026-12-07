/**
 * Long Word documents draw only the pages near the view. What the rest of the viewer needs from
 * every page (search text, outline, link targets) is read once, from the hidden copy the document
 * is measured in, right after pagination.
 */
import type { DocxDocument } from '@anypreview/core';
import type { OutlineItem } from '../../types';
import { collectText } from '../../search';
import { domOutline } from '../../outline';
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
}

type Text = ReturnType<typeof collectText>;

/**
 * Offset in `t.text` of the first character whose middle is at or below `y` (px from the top of
 * `el`): where a paragraph slice clipped at `y` starts showing text. Characters are laid out top to
 * bottom, so this is a binary search over offsets.
 */
export function offsetAtY(el: Element, t: Text, y: number): number {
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

/** Read search text, outline and anchors for every page from the measured copy under `measure`. */
export function buildLongIndex(measure: HTMLElement, doc: DocxDocument, pages: PageModel[]): LongIndex {
  const blocks = new Map<string, HTMLElement>();
  measure.querySelectorAll<HTMLElement>('[data-measure-block]').forEach((el) => blocks.set(el.dataset.measureBlock!, el));
  const notes = new Map<string, HTMLElement>();
  measure.querySelectorAll<HTMLElement>('[data-measure-note]').forEach((el) => notes.set(el.dataset.measureNote!, el));

  const texts = new Map<string, Text>();
  const textOf = (key: string, el: HTMLElement) => {
    let t = texts.get(key);
    if (!t) texts.set(key, (t = collectText(el)));
    return t;
  };
  const rowTexts = new Map<string, string[]>();
  const rowsOf = (key: string, el: HTMLElement) => {
    let rows = rowTexts.get(key);
    if (!rows) rowTexts.set(key, (rows = [...el.querySelectorAll(':scope > table > tbody > tr')].map((tr) => collectText(tr).text)));
    return rows;
  };

  const itemText = (item: PageItem): string => {
    const key = `${item.section}:${item.block}`;
    const el = blocks.get(key);
    if (!el) return '';
    const block = doc.sections[item.section]!.blocks[item.block]!;
    if (item.rows && block.type === 'table') {
      // As TableView draws it: repeated header rows first, then this piece's other rows.
      const rows = rowsOf(key, el);
      const headers = item.repeatHeader ? block.rows.flatMap((r, i) => (r.header ? [i] : [])) : [];
      const own = Array.from({ length: item.rows[1] - item.rows[0] }, (_, k) => item.rows![0] + k).filter((i) => !headers.includes(i));
      return [...headers, ...own].map((i) => rows[i] ?? '').join('\n');
    }
    const t = textOf(key, el);
    if (!item.clip) return t.text;
    const from = item.clip[0] > 0 ? offsetAtY(el, t, item.clip[0]) : 0;
    const to = offsetAtY(el, t, item.clip[1]);
    return t.text.slice(from, to);
  };

  const firstPage = new Map<string, number>();
  const pageTexts = pages.map((page, pi) => {
    const parts: string[] = [];
    for (const region of page.regions)
      for (const item of region.columns.flat()) {
        const key = `${item.section}:${item.block}`;
        if (!firstPage.has(key)) firstPage.set(key, pi);
        parts.push(itemText(item));
      }
    for (const label of page.footnotes) {
      const el = notes.get(label);
      if (el) parts.push(collectText(el).text);
    }
    return parts.join('\n');
  });

  const pageOfEl = (el: Element) => {
    const key = el.closest<HTMLElement>('[data-measure-block]')?.dataset.measureBlock;
    return key === undefined ? undefined : firstPage.get(key);
  };

  // The outline from the measured headings, in page order. Entries go to their page (the heading
  // itself may not be drawn).
  const heads = [...blocks.values()].flatMap((el) => [...el.querySelectorAll<HTMLElement>('[role="heading"]')]).filter((el) => pageOfEl(el) !== undefined);
  heads.sort((a, b) => pageOfEl(a)! - pageOfEl(b)!);
  const strip = (items: OutlineItem[]): OutlineItem[] => items.map(({ dest: _dest, items: sub, ...rest }) => (sub ? { ...rest, items: strip(sub) } : rest));
  const outline = strip(domOutline(heads, (el) => Number(el.getAttribute('aria-level')) || 1, (el) => pageOfEl(el)! + 1));
  heads.forEach((el) => delete el.dataset.dpOutline);

  const anchors = new Map<string, number>();
  for (const el of blocks.values()) {
    const page = pageOfEl(el);
    if (page === undefined) continue;
    for (const a of el.querySelectorAll<HTMLElement>('[id], [data-anchor]')) {
      for (const name of [a.id, ...(a.dataset.anchor?.split(' ') ?? [])]) if (name && !anchors.has(name)) anchors.set(name, page);
    }
  }
  pages.forEach((page, pi) => page.footnotes.forEach((label) => anchors.set(`dp-note-footnote-${label}`, pi)));

  return { texts: pageTexts, outline, anchors };
}
