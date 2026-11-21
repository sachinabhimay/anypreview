import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { parseDocx, type Block, type DocxDocument, type DocxSection, type Inline } from '@doc-preview/core';
import type { RendererProps } from '../../types';
import { BlockBox, Blocks, DocxContext, TableView, type DocxRenderContext } from './blocks';
import { useBlobUrls } from '../../useObjectUrl';
import { useFitScale, usePageTracking } from '../../fit';
import { domOutline, domThumbnails, pageIndexOf } from '../../outline';

/** A piece of a block placed on a page: a whole block, some table rows, or a vertical slice of a paragraph. */
interface PageItem {
  section: number;
  block: number;
  rows?: [start: number, end: number];
  repeatHeader?: boolean;
  /** Paragraph slice in px from the top of the block: [from, to). */
  clip?: [number, number];
}

interface PageModel {
  section: number;
  /** Index of this page within its section (for "first page" headers). */
  indexInSection: number;
  items: PageItem[];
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

/** Height of the separator line above a page's footnotes. */
const NOTE_SEPARATOR = 18;
const contentHeight = (s: DocxSection) => s.page.height - s.page.marginTop - s.page.marginBottom;
const contentWidth = (s: DocxSection) => s.page.width - s.page.marginLeft - s.page.marginRight;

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
  let used = 0;
  let pageInSection = 0;

  const notesHeight = (labels: string[]) => (labels.length ? NOTE_SEPARATOR + labels.reduce((a, l) => a + (m.notes.get(l) ?? 0), 0) : 0);
  const newPage = (section: number) => {
    page = { section, indexInSection: pageInSection++, items: [], footnotes: [] };
    pages.push(page);
    used = 0;
  };
  /** Room left on the page if these extra footnotes were added. */
  const room = (limit: number, extraNotes: string[]) => limit - used - notesHeight([...page.footnotes, ...extraNotes]);

  doc.sections.forEach((section, si) => {
    pageInSection = 0;
    if (section.startsNewPage || !pages.length) newPage(si);
    const limit = contentHeight(section);

    section.blocks.forEach((block, bi) => {
      if (block.type === 'pageBreak') {
        newPage(si);
        return;
      }
      const h = m.blocks[si]?.[bi] ?? 0;
      const notes = footnotesIn(block);
      if (block.type === 'paragraph' && block.pageBreakBefore && page.items.length) newPage(si);

      if (block.type === 'table') {
        if (h > room(limit, notes)) return placeTable(si, bi, notes);
        page.items.push({ section: si, block: bi });
        page.footnotes.push(...notes);
        used += h;
        return;
      }

      // "Keep with next": this block must share the page with the start of the next one.
      const need = h + (block.keepNext ? firstChunk(si, bi + 1) : 0);
      if (block.keepNext && need > room(limit, notes) && page.items.length) newPage(si);
      if (need <= room(limit, notes) || (block.keepNext && h <= room(limit, notes))) {
        page.items.push({ section: si, block: bi });
        page.footnotes.push(...notes);
        used += h;
        return;
      }
      placeParagraph(si, bi, h, block.style.widowControl, !!block.style.keepLines || !!block.keepNext);
    });
  });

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
    const limit = contentHeight(doc.sections[si]!);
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
      if (rest <= room(limit, tailNotes)) {
        page.items.push({ section: si, block: bi, clip: from ? [from, h] : undefined });
        page.footnotes.push(...tailNotes);
        used += rest;
        return;
      }
      // Furthest line break that fits together with the footnotes referenced above it.
      let k = lineFrom;
      while (k < cuts.length && cuts[k]! - from <= room(limit, notesIn(from, cuts[k]!))) k++;
      if (widowControl && lines - k < minLines) k = lines - minLines;
      if (k - lineFrom < (lineFrom === 0 ? minLines : 1)) {
        if (!page.items.length) {
          // Nothing fits even on an empty page (e.g. a huge image): let it overflow.
          page.items.push({ section: si, block: bi, clip: from ? [from, h] : undefined });
          page.footnotes.push(...tailNotes);
          used += rest;
          return;
        }
        newPage(si);
        continue;
      }
      const cut = cuts[k - 1]!;
      page.items.push({ section: si, block: bi, clip: [from, cut] });
      page.footnotes.push(...notesIn(from, cut));
      used += cut - from;
      from = cut;
      lineFrom = k;
      newPage(si);
    }
  }

  function placeTable(si: number, bi: number, notes: string[]) {
    const limit = contentHeight(doc.sections[si]!);
    const table = doc.sections[si]!.blocks[bi] as Extract<Block, { type: 'table' }>;
    const rows = m.rows.get(`${si}:${bi}`) ?? [];
    const headerHeight = table.rows.reduce((a, r, i) => a + (r.header ? (rows[i] ?? 0) : 0), 0);
    let start = 0;
    let first = true;
    while (start < table.rows.length) {
      const avail = room(limit, first ? notes : []);
      let end = start;
      let h = first ? 0 : headerHeight;
      while (end < table.rows.length && h + (rows[end] ?? 0) <= avail) h += rows[end++] ?? 0;
      // Don't strand header rows (or nothing at all) at the bottom of a page.
      const leadingHeaders = table.rows.findIndex((r) => !r.header);
      const onlyHeaders = first && end <= (leadingHeaders < 0 ? table.rows.length : leadingHeaders) && end < table.rows.length;
      if (end === start || (onlyHeaders && page.items.length)) {
        if (page.items.length) {
          newPage(si);
          continue;
        }
        h += rows[end++] ?? 0; // a single row taller than a page
      }
      page.items.push({ section: si, block: bi, rows: [start, end], repeatHeader: !first });
      if (first) page.footnotes.push(...notes);
      used += h;
      start = end;
      first = false;
      if (start < table.rows.length) newPage(si);
    }
  }

  return pages.length ? pages : [{ section: 0, indexInSection: 0, items: [], footnotes: [] }];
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

export default function DocxRenderer({ data, zoom, onInfo, registerNavigation }: RendererProps) {
  const parsed = useMemo((): { doc: DocxDocument } | { error: Error } => {
    try {
      return { doc: parseDocx(data) };
    } catch (err) {
      return { error: err instanceof Error ? err : new Error(String(err)) };
    }
  }, [data]);

  if ('error' in parsed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>The document could not be read.</strong>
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
    return { w: Math.max(...doc.sections.map((s) => s.page.width)) + 32, h: first.height + 40 };
  }, [doc]);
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
              <div key={si} className="dp-docx__flow" style={{ width: contentWidth(s) }}>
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
      {doc.unsupported.length > 0 && <div className="dp-docx__notice">Not shown yet: {doc.unsupported.join(', ')}.</div>}
      {pages ? (
        <div className="dp-docx__scaler" style={pagesSize ? { width: pagesSize.w * scale, height: pagesSize.h * scale } : undefined}>
        <div ref={pagesRef} className="dp-docx__pages" style={{ transform: scale !== 1 ? `scale(${scale})` : undefined }}>
          {pages.map((page, pi) => (
            <DocxContext.Provider key={pi} value={{ ...baseCtx, pageNumber: pi + 1 }}>
              <Page doc={doc} page={page} />
            </DocxContext.Provider>
          ))}
          {endnotes.length > 0 && (
            <DocxContext.Provider value={baseCtx}>
              <section className="dp-docx__notes" style={{ width: doc.sections[doc.sections.length - 1]!.page.width }} aria-label="Endnotes">
                <h2>Endnotes</h2>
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
          <span>Laying out pages…</span>
        </div>
      )}
    </div>
  );
}

function Page({ doc, page }: { doc: DocxDocument; page: PageModel }) {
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
    <div className="dp-docx__page" style={style} role="region" aria-label="Page">
      {header && (
        <div className="dp-docx__header" style={{ top: setup.headerDistance, left: setup.marginLeft, right: setup.marginRight }}>
          <Blocks blocks={header} />
        </div>
      )}
      {page.items.map((item, i) => {
        const block = doc.sections[item.section]!.blocks[item.block] as Block;
        if (item.rows && block.type === 'table') {
          return (
            <BlockBox key={i} block={block}>
              <TableView table={block} rowStart={item.rows[0]} rowEnd={item.rows[1]} repeatHeader={item.repeatHeader} />
            </BlockBox>
          );
        }
        if (item.clip) {
          // A slice of a paragraph that continues on another page.
          return (
            <div key={i} className="dp-docx__slice" style={{ height: item.clip[1] - item.clip[0] }}>
              <div style={{ marginTop: -item.clip[0] }}>
                <BlockBox block={block} />
              </div>
            </div>
          );
        }
        return <BlockBox key={i} block={block} />;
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
  );
}

