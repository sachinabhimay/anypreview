import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { type Block, type DocxComment, type DocxDocument, type DocxSection, type Inline } from '@doc-preview/core';
import type { RendererProps } from '../../types';
import { BlockBox, Blocks, DocxContext, TableView, type DocxRenderContext } from './blocks';
import { useBlobUrls } from '../../useObjectUrl';
import { useFitScale, usePageTracking } from '../../fit';
import { domOutline, domThumbnails, pageIndexOf } from '../../outline';
import { useI18n } from '../../messages';
import { cloneForPrint, type PrintJob } from '../../print';
import { useParsed } from '../../parse';

/** A piece of a block placed on a page: a whole block, some table rows, or a vertical slice of a paragraph. */
interface PageItem {
  section: number;
  block: number;
  rows?: [start: number, end: number];
  repeatHeader?: boolean;
  /** Paragraph slice in px from the top of the block: [from, to). */
  clip?: [number, number];
}

/** A band of the page laid out in one section's columns (a page holds several after continuous section breaks). */
interface Region {
  section: number;
  columns: PageItem[][];
  /** Height used in each column. */
  heights: number[];
  /** A column break was used: the author chose where columns end, so don't balance. */
  forced?: boolean;
}

interface PageModel {
  section: number;
  /** Index of this page within its section (for "first page" headers). */
  indexInSection: number;
  regions: Region[];
  /** Footnote labels shown at the bottom of this page. */
  footnotes: string[];
}

interface Measurements {
  /** Height per section, per block. */
  blocks: number[][];
  /** Table row heights by "section:block". */
  rows: Map<string, number[]>;
  /** Paragraph line break positions by "section:block": y offsets where the block may be cut. */
  cuts: Map<string, number[]>;
  /** Footnote body heights by label. */
  notes: Map<string, number>;
  /** Footnote references inside each paragraph ("section:block"): label and y offset in the block. */
  refs: Map<string, Array<{ label: string; y: number }>>;
}

/** Width of the comment margin beside each page, and its gap. */
const COMMENTS_WIDTH = 248;
const COMMENTS_GAP = 16;

/** Height of the separator line above a page's footnotes. */
const NOTE_SEPARATOR = 18;
const contentHeight = (s: DocxSection) => s.page.height - s.page.marginTop - s.page.marginBottom;
const contentWidth = (s: DocxSection) => s.page.width - s.page.marginLeft - s.page.marginRight;

/** Column widths and the gaps between them for a section (one column when they wouldn't fit). */
function columnLayout(s: DocxSection): { widths: number[]; gaps: number[] } {
  const total = contentWidth(s);
  const p = s.page;
  if (p.columnWidths?.length && p.columnWidths.every((w) => w > 20)) {
    return { widths: p.columnWidths, gaps: p.columnWidths.slice(1).map((_, i) => p.columnGaps?.[i] ?? p.columnGap) };
  }
  const n = p.columns;
  const w = (total - p.columnGap * (n - 1)) / n;
  if (n <= 1 || w < 24) return { widths: [total], gaps: [] };
  return { widths: Array.from({ length: n }, () => w), gaps: Array.from({ length: n - 1 }, () => p.columnGap) };
}

/** Footnote labels referenced anywhere inside a block. */
function footnotesIn(block: Block): string[] {
  const out: string[] = [];
  const walk = (inlines: Inline[]) => {
    for (const i of inlines) {
      if (i.type === 'noteRef' && i.kind === 'footnote') out.push(i.label);
      else if (i.type === 'link') walk(i.children);
      else if (i.type === 'textbox') i.blocks.forEach((b) => out.push(...footnotesIn(b)));
    }
  };
  if (block.type === 'paragraph') walk(block.inlines);
  else if (block.type === 'table') for (const r of block.rows) for (const c of r.cells) for (const b of c.blocks) out.push(...footnotesIn(b));
  return out;
}

/**
 * Pagination. Blocks are placed in order; a paragraph that doesn't fit is cut between lines
 * (respecting widow/orphan control and "keep lines together"), tables split between rows and repeat
 * header rows, `keepNext` paragraphs travel with what follows, footnotes reserve room at the bottom
 * of the page that references them, and page breaks / new sections start new pages.
 */
function paginate(doc: DocxDocument, m: Measurements): PageModel[] {
  const pages: PageModel[] = [];
  let page!: PageModel;
  let region!: Region;
  /** Current column in the region, height used in it, and where the region starts on the page. */
  let col = 0;
  let used = 0;
  let regionTop = 0;
  let pageInSection = 0;
  const columnCount = (si: number) => columnLayout(doc.sections[si]!).widths.length;

  const notesHeight = (labels: string[]) => (labels.length ? NOTE_SEPARATOR + labels.reduce((a, l) => a + (m.notes.get(l) ?? 0), 0) : 0);
  const startRegion = (section: number) => {
    region = { section, columns: [[]], heights: [0] };
    page.regions.push(region);
    col = 0;
    used = 0;
  };
  const newPage = (section: number) => {
    page = { section, indexInSection: pageInSection++, regions: [], footnotes: [] };
    pages.push(page);
    regionTop = 0;
    startRegion(section);
  };
  /** Continue in the next column, or on a new page after the last one. */
  const advance = (section: number) => {
    if (col + 1 < columnCount(region.section)) {
      region.heights[col] = used;
      col++;
      region.columns.push([]);
      region.heights.push(0);
      used = 0;
    } else newPage(section);
  };
  const column = () => region.columns[col]!;
  /** Nothing placed yet at the top of the page: a block that doesn't fit here won't fit anywhere. */
  const fresh = () => !column().length && regionTop === 0;
  const place = (item: PageItem, h: number) => {
    column().push(item);
    used += h;
  };
  /** Room left in the current column if these extra footnotes were added. */
  const room = (si: number, extraNotes: string[]) => contentHeight(doc.sections[si]!) - regionTop - used - notesHeight([...page.footnotes, ...extraNotes]);

  doc.sections.forEach((section, si) => {
    pageInSection = 0;
    if (section.startsNewPage || !pages.length) newPage(si);
    else {
      // Continuous section break: the new section continues below on the same page. Columns of
      // the section that ended are balanced first, as Word does.
      region.heights[col] = used;
      if (!region.forced && columnCount(region.section) > 1) balance(region);
      regionTop += Math.max(0, ...region.heights);
      startRegion(si);
    }

    section.blocks.forEach((block, bi) => {
      if (block.type === 'pageBreak') {
        if (block.column) {
          region.forced = true;
          advance(si);
        } else newPage(si);
        return;
      }
      const h = m.blocks[si]?.[bi] ?? 0;
      const notes = footnotesIn(block);
      if (block.type === 'paragraph' && block.pageBreakBefore && page.regions.some((r) => r.columns.some((c) => c.length))) newPage(si);

      if (block.type === 'table') {
        if (h > room(si, notes)) return placeTable(si, bi, notes);
        place({ section: si, block: bi }, h);
        page.footnotes.push(...notes);
        return;
      }

      // "Keep with next": this block must share the column with the start of the next one.
      const need = h + (block.keepNext ? firstChunk(si, bi + 1) : 0);
      if (block.keepNext && need > room(si, notes) && column().length) advance(si);
      if (need <= room(si, notes) || (block.keepNext && h <= room(si, notes))) {
        place({ section: si, block: bi }, h);
        page.footnotes.push(...notes);
        return;
      }
      placeParagraph(si, bi, h, block.style.widowControl, !!block.style.keepLines || !!block.keepNext);
    });
  });

  /**
   * Even out a region's columns: split its content into lines (paragraphs) and rows (tables), then
   * find the smallest column height that holds everything in the section's columns.
   */
  function balance(r: Region) {
    const n = columnCount(r.section);
    type Atom = { item: PageItem; from: number; to: number; h: number };
    const atoms: Atom[] = [];
    for (const item of r.columns.flat()) {
      const block = doc.sections[item.section]!.blocks[item.block]!;
      const key = `${item.section}:${item.block}`;
      if (block.type === 'table') {
        const rows = m.rows.get(key) ?? [];
        const [a, b] = item.rows ?? [0, block.rows.length];
        for (let i = a; i < b; i++) atoms.push({ item, from: i, to: i + 1, h: rows[i] ?? 0 });
        continue;
      }
      const h = m.blocks[item.section]?.[item.block] ?? 0;
      const [a, b] = item.clip ?? [0, h];
      const cuts = block.type === 'paragraph' && !block.style.keepLines ? (m.cuts.get(key) ?? []).filter((c) => c > a && c < b) : [];
      let from = a;
      for (const c of [...cuts, b]) {
        atoms.push({ item, from, to: c, h: c - from });
        from = c;
      }
    }
    if (!atoms.length) return;
    const fill = (limit: number) => {
      const cols: Atom[][] = [[]];
      let h = 0;
      for (const a of atoms) {
        if (h + a.h > limit + 0.5 && cols[cols.length - 1]!.length) {
          cols.push([]);
          h = 0;
        }
        cols[cols.length - 1]!.push(a);
        h += a.h;
      }
      return cols;
    };
    const total = atoms.reduce((s, a) => s + a.h, 0);
    let lo = Math.max(...atoms.map((a) => a.h));
    let hi = Math.max(lo, total);
    for (let i = 0; i < 24 && hi - lo > 0.5; i++) {
      const mid = (lo + hi) / 2;
      if (fill(mid).length <= n) hi = mid;
      else lo = mid;
    }
    const cols = fill(hi);
    // Merge consecutive atoms of the same item back into one piece.
    r.columns = cols.map((atomsIn) => {
      const items: PageItem[] = [];
      let last: { item: PageItem; piece: PageItem } | undefined;
      for (const a of atomsIn) {
        const block = doc.sections[a.item.section]!.blocks[a.item.block]!;
        if (last && last.item === a.item) {
          if (last.piece.rows) last.piece.rows = [last.piece.rows[0], a.to];
          else if (last.piece.clip) last.piece.clip = [last.piece.clip[0], a.to];
          continue;
        }
        let piece: PageItem;
        if (block.type === 'table') piece = { section: a.item.section, block: a.item.block, rows: [a.from, a.to], repeatHeader: a.from > 0 && block.rows[0]?.header };
        else piece = { section: a.item.section, block: a.item.block, clip: [a.from, a.to] };
        items.push(piece);
        last = { item: a.item, piece };
      }
      // Whole paragraphs don't need a clip.
      for (const it of items) {
        const h = m.blocks[it.section]?.[it.block] ?? 0;
        if (it.clip && it.clip[0] <= 0 && it.clip[1] >= h - 0.5) delete it.clip;
      }
      return items;
    });
    r.heights = cols.map((c) => c.reduce((s, a) => s + a.h, 0));
  }

  /** Smallest piece of a block that may start a page: two lines, or a table's header rows plus one row. */
  function firstChunk(si: number, bi: number): number {
    const next = doc.sections[si]?.blocks[bi];
    const h = m.blocks[si]?.[bi] ?? 0;
    if (!next || next.type === 'pageBreak') return 0;
    if (next.type === 'table') {
      const rows = m.rows.get(`${si}:${bi}`) ?? [];
      let sum = 0;
      for (let i = 0; i < next.rows.length; i++) {
        sum += rows[i] ?? 0;
        if (!next.rows[i]!.header) break;
      }
      return sum;
    }
    const cuts = m.cuts.get(`${si}:${bi}`) ?? [];
    const lines = next.style.widowControl ? 2 : 1;
    return next.style.keepLines || cuts.length < lines ? h : cuts[lines - 1]!;
  }

  /** Cut a paragraph between lines across as many pages as it needs. */
  function placeParagraph(si: number, bi: number, h: number, widowControl: boolean, keepTogether: boolean) {
    const key = `${si}:${bi}`;
    const cuts = keepTogether ? [] : (m.cuts.get(key) ?? []);
    const refs = m.refs.get(key) ?? [];
    // Footnotes go on the page holding their reference, i.e. with the slice containing it.
    const notesIn = (from: number, to: number) => refs.filter((r) => r.y >= from && r.y < to).map((r) => r.label);
    const lines = cuts.length + 1;
    const minLines = widowControl ? 2 : 1;
    let from = 0;
    let lineFrom = 0;
    for (;;) {
      const rest = h - from;
      const tailNotes = notesIn(from, Infinity);
      if (rest <= room(si, tailNotes)) {
        place({ section: si, block: bi, clip: from ? [from, h] : undefined }, rest);
        page.footnotes.push(...tailNotes);
        return;
      }
      // Furthest line break that fits together with the footnotes referenced above it.
      let k = lineFrom;
      while (k < cuts.length && cuts[k]! - from <= room(si, notesIn(from, cuts[k]!))) k++;
      if (widowControl && lines - k < minLines) k = lines - minLines;
      if (k - lineFrom < (lineFrom === 0 ? minLines : 1)) {
        if (fresh()) {
          // Nothing fits even at the top of an empty page (e.g. a huge image): let it overflow.
          place({ section: si, block: bi, clip: from ? [from, h] : undefined }, rest);
          page.footnotes.push(...tailNotes);
          return;
        }
        advance(si);
        continue;
      }
      const cut = cuts[k - 1]!;
      place({ section: si, block: bi, clip: [from, cut] }, cut - from);
      page.footnotes.push(...notesIn(from, cut));
      from = cut;
      lineFrom = k;
      advance(si);
    }
  }

  function placeTable(si: number, bi: number, notes: string[]) {
    const table = doc.sections[si]!.blocks[bi] as Extract<Block, { type: 'table' }>;
    const rows = m.rows.get(`${si}:${bi}`) ?? [];
    const headerHeight = table.rows.reduce((a, r, i) => a + (r.header ? (rows[i] ?? 0) : 0), 0);
    let start = 0;
    let first = true;
    while (start < table.rows.length) {
      const avail = room(si, first ? notes : []);
      let end = start;
      let h = first ? 0 : headerHeight;
      while (end < table.rows.length && h + (rows[end] ?? 0) <= avail) h += rows[end++] ?? 0;
      // Don't strand header rows (or nothing at all) at the bottom of a page.
      const leadingHeaders = table.rows.findIndex((r) => !r.header);
      const onlyHeaders = first && end <= (leadingHeaders < 0 ? table.rows.length : leadingHeaders) && end < table.rows.length;
      if (end === start || (onlyHeaders && column().length)) {
        if (!fresh()) {
          advance(si);
          continue;
        }
        h += rows[end++] ?? 0; // a single row taller than a page
      }
      place({ section: si, block: bi, rows: [start, end], repeatHeader: !first }, h);
      if (first) page.footnotes.push(...notes);
      start = end;
      first = false;
      if (start < table.rows.length) advance(si);
    }
  }

  return pages.length ? pages : [{ section: 0, indexInSection: 0, regions: [], footnotes: [] }];
}

/** Positions between lines of a paragraph where it can be cut, relative to its block box. */
function lineCuts(block: HTMLElement): number[] {
  const p = block.querySelector<HTMLElement>(':scope > p');
  if (!p) return [];
  const top = block.getBoundingClientRect().top;
  const range = document.createRange();
  range.selectNodeContents(p);
  const rects = [...range.getClientRects()].filter((r) => r.height > 0).sort((a, b) => a.top - b.top);
  // Group fragments into lines by vertical overlap.
  const lines: Array<{ top: number; bottom: number }> = [];
  for (const r of rects) {
    const last = lines[lines.length - 1];
    if (last && r.top < last.bottom - 2) last.bottom = Math.max(last.bottom, r.bottom);
    else lines.push({ top: r.top, bottom: r.bottom });
  }
  const cuts: number[] = [];
  for (let i = 0; i + 1 < lines.length; i++) cuts.push((lines[i]!.bottom + lines[i + 1]!.top) / 2 - top);
  return cuts;
}

export default function DocxRenderer({ data, detection, zoom, options, onInfo, registerNavigation }: RendererProps) {
  const { m } = useI18n();
  const result = useParsed(detection.kind === 'odt' ? 'odt' : 'docx', data, options);
  if (result.status === 'pending') {
    return (
      <div className="dp-message" role="status">
        <div className="dp-spinner" aria-hidden />
        <span>{m.reading}</span>
      </div>
    );
  }
  const parsed: { doc: DocxDocument } | { error: Error } = result.status === 'ready' ? { doc: result.model as DocxDocument } : { error: result.error };

  if ('error' in parsed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.readFailed('document')}</strong>
        <span>{parsed.error.message}</span>
      </div>
    );
  }
  return <DocxView doc={parsed.doc} zoom={zoom} onInfo={onInfo} registerNavigation={registerNavigation} />;
}

/** blob: URLs for embedded images (shared, reference-counted cache). */
function useMediaUrls(doc: DocxDocument): Map<string, string> {
  return useBlobUrls(doc.media, () =>
    [...doc.media].map(([path, m]) => [path, new Blob([m.bytes as BlobPart], { type: m.mime })] as [string, Blob]),
  );
}

function DocxView({ doc, zoom, onInfo, registerNavigation }: { doc: DocxDocument } & Pick<RendererProps, 'zoom' | 'onInfo' | 'registerNavigation'>) {
  const media = useMediaUrls(doc);
  const measureRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Re-measure whenever web fonts finish loading: they change line breaks.
  const [fontEpoch, setFontEpoch] = useState(0);
  const [layout, setLayout] = useState<{ epoch: number; pages: PageModel[] }>();

  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts) return;
    let alive = true;
    const bump = () => alive && setFontEpoch((e) => e + 1);
    void fonts.ready.then(bump);
    fonts.addEventListener?.('loadingdone', bump);
    return () => {
      alive = false;
      fonts.removeEventListener?.('loadingdone', bump);
    };
  }, []);

  const needsMeasure = layout?.epoch !== fontEpoch;
  const [showComments, setShowComments] = useState(doc.comments.length > 0);
  const { m } = useI18n();
  const comments = useMemo(() => new Map(doc.comments.map((c) => [c.id, c])), [doc]);
  const footnotes = useMemo(() => doc.notes.filter((n) => n.kind === 'footnote'), [doc]);
  const endnotes = useMemo(() => doc.notes.filter((n) => n.kind === 'endnote'), [doc]);

  useLayoutEffect(() => {
    if (!needsMeasure || !measureRef.current) return;
    const root = measureRef.current;
    const m: Measurements = { blocks: [], rows: new Map(), cuts: new Map(), notes: new Map(), refs: new Map() };
    root.querySelectorAll<HTMLElement>('[data-measure-block]').forEach((el) => {
      const key = el.dataset.measureBlock!;
      const [si, bi] = key.split(':').map(Number) as [number, number];
      (m.blocks[si] ??= [])[bi] = el.getBoundingClientRect().height;
      const table = el.querySelector(':scope > table');
      if (table) m.rows.set(key, [...table.querySelectorAll(':scope > tbody > tr')].map((tr) => tr.getBoundingClientRect().height));
      else {
        m.cuts.set(key, lineCuts(el));
        const top = el.getBoundingClientRect().top;
        const refs = [...el.querySelectorAll<HTMLElement>('[data-footnote]')].map((r) => ({ label: r.dataset.footnote!, y: r.getBoundingClientRect().top - top }));
        if (refs.length) m.refs.set(key, refs);
      }
    });
    root.querySelectorAll<HTMLElement>('[data-measure-note]').forEach((el) => m.notes.set(el.dataset.measureNote!, el.getBoundingClientRect().height));
    setLayout({ epoch: fontEpoch, pages: paginate(doc, m) });
  }, [needsMeasure, fontEpoch, doc]);

  // Fit modes use the widest page (plus the gutter around pages) and the first page's height.
  const natural = useMemo(() => {
    const first = doc.sections[0]!.page;
    const margin = showComments ? COMMENTS_WIDTH + COMMENTS_GAP : 0;
    return { w: Math.max(...doc.sections.map((s) => s.page.width)) + margin + 32, h: first.height + 40 };
  }, [doc, showComments]);
  // Scale with a transform, not CSS zoom: zoom can re-wrap text differently from the measured
  // layout, while a transform is purely visual. The outer box reserves the scaled size for scrolling.
  const scale = useFitScale(rootRef, zoom, natural, onInfo, { x: 8, y: 0 });
  const hasLayout = !!layout;
  const pagesRef = useRef<HTMLDivElement>(null);
  const [pagesSize, setPagesSize] = useState<{ w: number; h: number }>();
  useLayoutEffect(() => {
    const el = pagesRef.current;
    if (!el) return;
    const update = () => setPagesSize({ w: el.offsetWidth, h: el.offsetHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasLayout]);

  const pages = layout?.pages;
  usePageTracking(rootRef, '.dp-docx__page', pages?.length ?? 0, onInfo, registerNavigation, 'page');

  // Headings make the outline; laid-out pages make the thumbnails. Both follow re-layouts.
  useEffect(() => {
    const root = pagesRef.current;
    if (!root || !pages) return;
    const heads: HTMLElement[] = [];
    for (const el of root.querySelectorAll<HTMLElement>('.dp-docx__page [role="heading"]')) {
      if (el.closest('.dp-docx__header, .dp-docx__footer, .dp-docx__footnotes')) continue;
      // A heading split across pages appears once per slice; keep the first.
      const prev = heads[heads.length - 1];
      if (prev && el.closest('.dp-docx__slice') && prev.closest('.dp-docx__slice') && prev.textContent === el.textContent) continue;
      heads.push(el);
    }
    onInfo?.({
      outline: domOutline(heads, (el) => Number(el.getAttribute('aria-level')) || 1, (el) => pageIndexOf(el, root, '.dp-docx__page')),
      thumbnails: domThumbnails(root, '.dp-docx__page', pages.length),
      print: () => docxPrintJob(root),
    });
  }, [pages, onInfo]);

  const onInternalLink = useCallback((anchor: string) => {
    const root = rootRef.current?.querySelector('.dp-docx__pages');
    const target =
      root?.querySelector<HTMLElement>(`[id="${CSS.escape(anchor)}"]`) ??
      [...(root?.querySelectorAll<HTMLElement>('[data-anchor]') ?? [])].find((el) => el.dataset.anchor!.split(' ').includes(anchor));
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const baseCtx: DocxRenderContext = {
    media,
    pageNumber: 1,
    pageCount: pages?.length ?? 1,
    tabSize: doc.defaultTabStop,
    onInternalLink,
    layoutEpoch: fontEpoch,
  };
  const noteWidth = contentWidth(doc.sections[0]!);

  return (
    <div ref={rootRef} className="dp-docx">
      {needsMeasure && (
        <DocxContext.Provider value={baseCtx}>
          <div ref={measureRef} className="dp-docx__measure" aria-hidden>
            {doc.sections.map((s, si) => (
              <div key={si} className="dp-docx__flow" style={{ width: columnLayout(s).widths[0] }}>
                {s.blocks.map((b, bi) => (b.type === 'pageBreak' ? null : <BlockBox key={bi} block={b} data-measure-block={`${si}:${bi}`} />))}
              </div>
            ))}
            <div className="dp-docx__flow dp-docx__footnotes" style={{ width: noteWidth }}>
              {footnotes.map((n) => (
                <div key={n.label} data-measure-note={n.label}>
                  <Blocks blocks={n.blocks} />
                </div>
              ))}
            </div>
          </div>
        </DocxContext.Provider>
      )}
      {doc.unsupported.length > 0 && <div className="dp-docx__notice">{m.notShownYet(doc.unsupported)}</div>}
      {doc.comments.length > 0 && (
        <div className="dp-subbar">
          <span>
            {m.commentCount(doc.comments.length)}
          </span>
          <label className="dp-check">
            <input type="checkbox" checked={showComments} onChange={(e) => setShowComments(e.target.checked)} /> {m.showComments}
          </label>
        </div>
      )}
      {pages ? (
        <div className="dp-docx__scaler" style={pagesSize ? { width: pagesSize.w * scale, height: pagesSize.h * scale } : undefined}>
        <div ref={pagesRef} className="dp-docx__pages" style={{ transform: scale !== 1 ? `scale(${scale})` : undefined }}>
          {pages.map((page, pi) => (
            <DocxContext.Provider key={pi} value={{ ...baseCtx, pageNumber: pi + 1 }}>
              <Page doc={doc} page={page} comments={showComments ? comments : undefined} />
            </DocxContext.Provider>
          ))}
          {endnotes.length > 0 && (
            <DocxContext.Provider value={baseCtx}>
              <section className="dp-docx__notes" style={{ width: doc.sections[doc.sections.length - 1]!.page.width }} aria-label={m.endnotes}>
                <h2>{m.endnotes}</h2>
                {endnotes.map((n) => (
                  <div key={n.label} id={`dp-note-endnote-${n.label}`} className="dp-docx__note">
                    <Blocks blocks={n.blocks} />
                  </div>
                ))}
              </section>
            </DocxContext.Provider>
          )}
        </div>
        </div>
      ) : (
        <div className="dp-message" role="status">
          <div className="dp-spinner" aria-hidden />
          <span>{m.layingOut}</span>
        </div>
      )}
    </div>
  );
}

/** Each laid-out page at its section's paper size; endnotes follow on a page of their own. */
function docxPrintJob(root: HTMLElement): PrintJob {
  const pages: NonNullable<PrintJob['pages']> = [];
  let last = { w: 816, h: 1056 };
  for (const el of root.querySelectorAll<HTMLElement>('.dp-docx__page')) {
    const w = parseFloat(el.style.width) || el.offsetWidth;
    const h = parseFloat(el.style.minHeight) || el.offsetHeight;
    last = { w, h };
    const copy = cloneForPrint(el);
    // Review highlights are for the screen; the printout shows the document.
    copy.querySelectorAll('.dp-docx__commented').forEach((s) => s.classList.remove('dp-docx__commented', 'dp-docx__commented--active'));
    copy.style.boxShadow = 'none';
    copy.style.margin = '0';
    pages.push({ node: copy, width: w, height: h });
  }
  const notes = root.querySelector<HTMLElement>('.dp-docx__notes');
  if (notes) {
    const copy = cloneForPrint(notes);
    copy.style.padding = '72px';
    copy.style.width = `${last.w}px`;
    copy.style.boxSizing = 'border-box';
    pages.push({ node: copy, width: last.w, height: last.h });
  }
  return { pages };
}

function Page({ doc, page, comments }: { doc: DocxDocument; page: PageModel; comments?: Map<string, DocxComment> }) {
  const pageRef = useRef<HTMLDivElement>(null);
  const { pageNumber, pageCount } = useContext(DocxContext);
  const { m } = useI18n();
  const section = doc.sections[page.section]!;
  const { page: setup } = section;
  const useFirst = section.titlePage && page.indexInSection === 0;
  const header = useFirst ? section.headers.first : section.headers.default;
  const footer = useFirst ? section.footers.first : section.footers.default;
  const style: CSSProperties = {
    width: setup.width,
    minHeight: setup.height,
    padding: `${setup.marginTop}px ${setup.marginRight}px ${setup.marginBottom}px ${setup.marginLeft}px`,
    backgroundColor: doc.background,
  };
  const notes = page.footnotes.map((l) => doc.notes.find((n) => n.kind === 'footnote' && n.label === l)).filter((n) => !!n);
  return (
    // Off-screen pages skip layout and paint (they stay in the DOM for search, copy and print).
    <div className="dp-docx__pagerow" style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${setup.width}px auto ${setup.height}px` }}>
    <div ref={pageRef} className="dp-docx__page" style={style} role="region" aria-label={m.pageLabel(pageNumber, pageCount)}>
      {header && (
        <div className="dp-docx__header" style={{ top: setup.headerDistance, left: setup.marginLeft, right: setup.marginRight }}>
          <Blocks blocks={header} />
        </div>
      )}
      {page.regions.map((region, ri) => {
        const { widths, gaps } = columnLayout(doc.sections[region.section]!);
        if (widths.length === 1) return <Fragment key={ri}>{region.columns.flat().map((item, i) => <PageItemView key={i} doc={doc} item={item} />)}</Fragment>;
        const sep = doc.sections[region.section]!.page.columnSeparator;
        return (
          <div key={ri} className="dp-docx__columns">
            {widths.map((w, ci) => (
              <Fragment key={ci}>
                {ci > 0 && <div className="dp-docx__colgap" data-sep={sep || undefined} style={{ width: gaps[ci - 1] }} />}
                <div className="dp-docx__column" style={{ width: w }}>
                  {(region.columns[ci] ?? []).map((item, i) => (
                    <PageItemView key={i} doc={doc} item={item} />
                  ))}
                </div>
              </Fragment>
            ))}
          </div>
        );
      })}
      {notes.length > 0 && (
        <div className="dp-docx__footnotes dp-docx__footnotes--page" style={{ left: setup.marginLeft, right: setup.marginRight, bottom: setup.marginBottom }}>
          {notes.map((n) => (
            <div key={n.label} id={`dp-note-footnote-${n.label}`}>
              <Blocks blocks={n.blocks} />
            </div>
          ))}
        </div>
      )}
      {footer && (
        <div className="dp-docx__footer" style={{ bottom: setup.footerDistance, left: setup.marginLeft, right: setup.marginRight }}>
          <Blocks blocks={footer} />
        </div>
      )}
    </div>
    {comments && <CommentsMargin pageRef={pageRef} comments={comments} />}
    </div>
  );
}

/** Is `el` actually visible on its page (not in the clipped-away part of a paragraph slice)? */
function shownOnPage(el: HTMLElement): boolean {
  const slice = el.closest('.dp-docx__slice');
  if (!slice) return true;
  const r = el.getBoundingClientRect();
  const s = slice.getBoundingClientRect();
  const y = (r.top + r.bottom) / 2;
  return y >= s.top && y <= s.bottom;
}

/**
 * Comment cards beside a page, each lined up with its comment mark in the text and pushed down
 * so they never overlap. Replies are shown inside their parent's card.
 */
function CommentsMargin({ pageRef, comments }: { pageRef: React.RefObject<HTMLDivElement | null>; comments: Map<string, DocxComment> }) {
  const [anchors, setAnchors] = useState<Array<{ id: string; y: number }>>([]);
  const { m, locale } = useI18n();
  const [tops, setTops] = useState<number[]>([]);
  const cardRefs = useRef<Array<HTMLDivElement | null>>([]);

  // Find comment marks on the page after every render (layout and fonts can move them).
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const box = page.getBoundingClientRect();
    const scale = page.offsetHeight ? box.height / page.offsetHeight : 1;
    const seen = new Set<string>();
    const found: Array<{ id: string; y: number }> = [];
    for (const el of page.querySelectorAll<HTMLElement>('[data-comment-ref]')) {
      const id = el.dataset.commentRef!;
      if (seen.has(id) || !shownOnPage(el)) continue;
      seen.add(id);
      found.push({ id, y: (el.getBoundingClientRect().top - box.top) / scale });
    }
    // Replies go inside their parent's card when the parent is on this page.
    const roots = found.filter((a) => {
      const parent = comments.get(a.id)?.parentId;
      return !(parent && seen.has(parent));
    });
    roots.sort((a, b) => a.y - b.y);
    setAnchors((prev) => (JSON.stringify(prev) === JSON.stringify(roots) ? prev : roots));
  });

  useLayoutEffect(() => {
    let next = 0;
    const out = anchors.map((a, i) => {
      const top = Math.max(a.y - 4, next);
      next = top + (cardRefs.current[i]?.offsetHeight ?? 60) + 8;
      return top;
    });
    setTops((prev) => (prev.length === out.length && prev.every((v, i) => Math.abs(v - out[i]!) < 0.5) ? prev : out));
  }, [anchors]);

  const highlight = (id: string, on: boolean) => {
    pageRef.current?.querySelectorAll(`[data-comments~="${CSS.escape(id)}"]`).forEach((el) => el.classList.toggle('dp-docx__commented--active', on));
  };
  const date = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  };
  const entry = (c: DocxComment) => (
    <div className="dp-docx__comment-entry" data-done={c.done || undefined}>
      <div className="dp-docx__comment-head">
        <strong>{c.author ?? m.unknownAuthor}</strong>
        {c.date && <span>{date(c.date)}</span>}
        {c.done && <span className="dp-badge">{m.resolved}</span>}
      </div>
      <Blocks blocks={c.blocks} />
    </div>
  );

  return (
    <aside className="dp-docx__comments" style={{ width: COMMENTS_WIDTH, marginLeft: COMMENTS_GAP }} aria-label={m.comments}>
      {anchors.map((a, i) => {
        const c = comments.get(a.id);
        if (!c) return null;
        const replies = [...comments.values()].filter((r) => r.parentId === c.id);
        return (
          <div
            key={a.id}
            ref={(el) => {
              cardRefs.current[i] = el;
            }}
            className="dp-docx__comment"
            style={{ top: tops[i] ?? a.y }}
            onMouseEnter={() => highlight(c.id, true)}
            onMouseLeave={() => highlight(c.id, false)}
          >
            {entry(c)}
            {replies.map((r) => (
              <Fragment key={r.id}>{entry(r)}</Fragment>
            ))}
          </div>
        );
      })}
    </aside>
  );
}

/** One placed piece: a block, some table rows, or a slice of a paragraph that continues elsewhere. */
function PageItemView({ doc, item }: { doc: DocxDocument; item: PageItem }) {
  const block = doc.sections[item.section]!.blocks[item.block] as Block;
  if (item.rows && block.type === 'table') {
    return (
      <BlockBox block={block}>
        <TableView table={block} rowStart={item.rows[0]} rowEnd={item.rows[1]} repeatHeader={item.repeatHeader} />
      </BlockBox>
    );
  }
  if (item.clip) {
    return (
      <div className="dp-docx__slice" style={{ height: item.clip[1] - item.clip[0] }}>
        <div style={{ marginTop: -item.clip[0] }}>
          <BlockBox block={block} />
        </div>
      </div>
    );
  }
  return <BlockBox block={block} />;
}
