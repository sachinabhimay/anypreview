/**
 * Word layout: blocks are drawn in a hidden copy, measured, then laid out on pages. Long documents
 * are measured a slice at a time, yielding to the browser between slices, so opening one never
 * freezes the page for long; only the blocks of the current slice are in the copy.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { DocxDocument } from '@anypreview/core';
import { BlockBox, Blocks, DocxContext, TableView, type DocxRenderContext } from './blocks';
import { columnLayout, mergedRowHeights, paginate, type Measurements, type MergedCell, type PageModel } from './paginate';
import { assembleLongIndex, clipEdges, LONG_DOC, offsetAtY, readBlock, type BlockRead, type LongIndex } from './long';
import { collectText } from '../../search';

export interface DocxLayout {
  epoch: number;
  doc: DocxDocument;
  pages: PageModel[];
  /** Set for long documents, which draw only the pages near the view. */
  long?: LongIndex;
  /** The heights, rows and line cuts the pages were laid out from (where text sits on pages not drawn, C5C). */
  m: Measurements;
}

/** Aim for slices that keep the main thread busy for about this long (ms). */
const SLICE_MS = 40;
/** Blocks in the first slice (short documents are measured in one go). */
const FIRST_SLICE = 300;

interface Job {
  doc: DocxDocument;
  epoch: number;
  /** Blocks that are measured (page breaks are not), in document order: [section, block]. */
  flat: Array<[number, number]>;
  m: Measurements;
  reads: Map<string, BlockRead>;
  notes: Map<string, string>;
  /** For each measured block, the first block drawn with it (earlier blocks whose floats reach it). */
  ctx: number[];
  /** Next block to measure, and the earliest block whose floats reach past the last slice. */
  next: number;
  carry?: number;
  size: number;
  pages?: PageModel[];
  /** Long documents: paragraphs cut across pages, and the y offsets of their cuts. */
  edges?: Array<{ i: number; ys: number[] }>;
  edgeNext: number;
  edgeSize: number;
  offsets: Map<string, number>;
}

/** A floating picture that hangs below its block, in viewport px. */
interface Float {
  i: number;
  top: number;
  bottom: number;
  side: 'left' | 'right';
  width: number;
}

interface Slice {
  job: Job;
  /** Runs of blocks drawn together, [from, to) in `job.flat`; each in its own float-containing box. */
  groups: Array<[number, number]>;
  /** Blocks to read in this slice. */
  read: number[];
  /** Footnotes are measured with the first slice. */
  notes: boolean;
  phase: 'measure' | 'edges';
  started: number;
}

/** Positions between lines of a paragraph where it can be cut, relative to its block box. */
function lineCuts(block: HTMLElement): number[] {
  const p = block.querySelector<HTMLElement>(':scope > .dp-docx__p');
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

/**
 * Where a cell's content may be cut, relative to `top`: between blocks, between lines, between the
 * rows of a nested table, and inside a nested row where every one of its cells can be cut (or has
 * ended), to any depth (W1C).
 */
function contentCuts(container: Element, top: number, depth = 0): number[] {
  const cuts: number[] = [];
  for (const block of container.querySelectorAll<HTMLElement>(':scope > .dp-docx__block, :scope > [data-cell-measure] > .dp-docx__block')) {
    const y = block.getBoundingClientRect().top - top;
    if (y > 0.5) cuts.push(y);
    const rows = block.querySelectorAll<HTMLTableRowElement>(':scope > table > tbody > tr');
    if (!rows.length) {
      cuts.push(...lineCuts(block).map((c) => c + y));
      continue;
    }
    rows.forEach((tr, i) => {
      if (i > 0) cuts.push(tr.getBoundingClientRect().top - top);
      if (depth < 64) cuts.push(...rowCuts(tr, top, depth + 1));
    });
  }
  return cuts;
}

/** Cuts inside a nested table row: places where each of its cells can be cut, or has ended. */
function rowCuts(tr: HTMLTableRowElement, top: number, depth: number): number[] {
  const cells = [...tr.cells].map((td) => ({ end: td.getBoundingClientRect().bottom - top, cuts: contentCuts(td, top, depth) }));
  if (!cells.length) return [];
  const [first, ...rest] = [...cells].sort((a, b) => b.end - a.end);
  return first!.cuts.filter((y) => rest.every((c) => y >= c.end - 0.5 || c.cuts.some((z) => Math.abs(z - y) <= 1)));
}

/**
 * A vertically merged cell, drawn for measuring with its content out of the flow (`TableView`'s
 * `measure`): the content's height, the cell's padding and borders, and where the content may be
 * cut across pages (between lines and blocks, not through floating pictures).
 */
function mergedCell(box: HTMLElement): MergedCell {
  const td = box.parentElement as HTMLTableCellElement;
  const [row, col] = (box.dataset.merge ?? box.dataset.cellMeasure)!.split(':').map(Number) as [number, number];
  const cs = getComputedStyle(td);
  const pad = td.getBoundingClientRect().height - td.clientHeight + (Number.parseFloat(cs.paddingTop) || 0) + (Number.parseFloat(cs.paddingBottom) || 0);
  const top = box.getBoundingClientRect().top;
  const cuts = contentCuts(box, top);
  const floats: Array<[number, number]> = [];
  for (const f of box.querySelectorAll<HTMLElement>('[style*="float"]')) {
    const fs = getComputedStyle(f);
    if (fs.float !== 'left' && fs.float !== 'right') continue;
    const r = f.getBoundingClientRect();
    floats.push([r.top - (Number.parseFloat(fs.marginTop) || 0) - top, r.bottom + (Number.parseFloat(fs.marginBottom) || 0) - top]);
  }
  return {
    row,
    col,
    span: td.rowSpan,
    height: box.getBoundingClientRect().height,
    pad,
    cuts: cuts.filter((c) => !floats.some(([t, b]) => c > t + 0.5 && c < b - 0.5)).sort((a, b) => a - b),
  };
}

/** Rows at least this tall (px) have their cells' line cuts measured, so a page break can cut them. */
const TALL_ROW = 100;

/** Heights, table rows, line cuts and footnote positions of one measured block. */
function measureBlock(m: Measurements, key: string, el: HTMLElement) {
  const [si, bi] = key.split(':').map(Number) as [number, number];
  (m.blocks[si] ??= [])[bi] = el.getBoundingClientRect().height;
  const table = el.querySelector(':scope > table');
  if (table) {
    const own = [...table.querySelectorAll(':scope > tbody > tr')].map((tr) => tr.getBoundingClientRect().height);
    const merges = [...table.querySelectorAll<HTMLElement>(':scope > tbody > tr > td > [data-merge]')].map(mergedCell);
    // Rows that may need to break across pages (W1C): their cells' heights and line cuts.
    const tall = [...table.querySelectorAll<HTMLElement>(':scope > tbody > tr > td > [data-cell-measure]')]
      .filter((box) => (own[Number(box.dataset.cellMeasure!.split(':')[0])] ?? 0) > TALL_ROW)
      .map(mergedCell);
    if (tall.length) (m.rowCells ??= new Map()).set(key, tall);
    if (!merges.length) return void m.rows.set(key, own);
    // The rows as Word lays them out, the merged content's extra height on each merge's last row.
    const rows = mergedRowHeights(own, merges);
    m.rows.set(key, rows);
    (m.merges ??= new Map()).set(key, merges);
    m.blocks[si]![bi]! += rows.reduce((a, b) => a + b, 0) - own.reduce((a, b) => a + b, 0);
  } else {
    m.cuts.set(key, lineCuts(el));
    const top = el.getBoundingClientRect().top;
    const refs = [...el.querySelectorAll<HTMLElement>('[data-footnote]')].map((r) => ({ label: r.dataset.footnote!, y: r.getBoundingClientRect().top - top }));
    if (refs.length) m.refs.set(key, refs);
  }
}

/**
 * Measure `doc` and lay it out on pages, again whenever `epoch` changes (fonts loaded). The
 * previous layout stays until the new one is ready. Render `<MeasureCopy>` with the returned slice.
 */
export function useDocxLayout(doc: DocxDocument, epoch: number) {
  const [layout, setLayout] = useState<DocxLayout>();
  const [slice, setSlice] = useState<Slice>();
  const measureRef = useRef<HTMLDivElement>(null);
  const jobRef = useRef<Job>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const measureNext = (job: Job, first: boolean) => {
    const from = job.next;
    const to = Math.min(job.flat.length, from + job.size);
    const start = Math.min(job.carry ?? from, from);
    setSlice({ job, groups: [[start, to]], read: Array.from({ length: to - from }, (_, k) => from + k), notes: first, phase: 'measure', started: performance.now() });
  };

  /** Next slice, or the layout once everything is measured. */
  const step = (job: Job) => {
    if (jobRef.current !== job) return;
    if (job.next < job.flat.length) return measureNext(job, false);
    if (!job.pages) {
      job.pages = paginate(job.doc, job.m);
      if (job.pages.length > LONG_DOC) {
        // Long documents search each page's text: find where the paragraphs cut across pages
        // start and end showing text.
        const flatOf = new Map(job.flat.map(([si, bi], i) => [`${si}:${bi}`, i]));
        job.edges = [...clipEdges(job.pages)].map(([key, ys]) => ({ i: flatOf.get(key)!, ys })).filter((e) => e.i !== undefined).sort((a, b) => a.i - b.i);
      }
    }
    if (job.edges && job.edgeNext < job.edges.length) {
      const batch = job.edges.slice(job.edgeNext, job.edgeNext + job.edgeSize);
      setSlice({ job, groups: batch.map((e) => [job.ctx[e.i] ?? e.i, e.i + 1]), read: batch.map((e) => e.i), notes: false, phase: 'edges', started: performance.now() });
      return;
    }
    const pages = job.pages;
    const long = pages.length > LONG_DOC ? assembleLongIndex(job.doc, pages, job.reads, job.notes, job.offsets) : undefined;
    setSlice(undefined);
    setLayout({ epoch: job.epoch, doc: job.doc, pages, long, m: job.m });
  };

  // Start measuring when the document changes (an edit) or fonts load.
  useLayoutEffect(() => {
    if (layout?.doc === doc && layout.epoch === epoch) return;
    if (jobRef.current?.doc === doc && jobRef.current.epoch === epoch) return;
    clearTimeout(timer.current);
    const flat: Array<[number, number]> = [];
    doc.sections.forEach((s, si) => s.blocks.forEach((b, bi) => b.type !== 'pageBreak' && flat.push([si, bi])));
    const job: Job = {
      doc,
      epoch,
      flat,
      m: { blocks: [], rows: new Map(), cuts: new Map(), notes: new Map(), refs: new Map() },
      reads: new Map(),
      notes: new Map(),
      ctx: [],
      next: 0,
      size: FIRST_SLICE,
      edgeNext: 0,
      edgeSize: 50,
      offsets: new Map(),
    };
    jobRef.current = job;
    measureNext(job, true);
  }, [doc, epoch, layout]);

  // Read the slice that was just drawn, then go on.
  useLayoutEffect(() => {
    const root = measureRef.current;
    if (!slice || !root || jobRef.current !== slice.job) return;
    const job = slice.job;
    const els = new Map<number, HTMLElement>();
    root.querySelectorAll<HTMLElement>('[data-measure-flat]').forEach((el) => els.set(Number(el.dataset.measureFlat), el));
    if (slice.phase === 'measure') {
      // Each block's floating pictures (margin boxes); those that reach below their own block flow
      // on into the blocks after it.
      const floats: Float[] = [];
      for (const [i, el] of els) {
        const box = el.getBoundingClientRect();
        const flow = (el.parentElement ?? el).getBoundingClientRect();
        const own: Array<[number, number]> = [];
        for (const f of el.querySelectorAll<HTMLElement>('[style*="float"]')) {
          const r = f.getBoundingClientRect();
          const cs = getComputedStyle(f);
          if (cs.float !== 'left' && cs.float !== 'right') continue;
          const px = (v: string) => Number.parseFloat(v) || 0;
          const top = r.top - px(cs.marginTop);
          const bottom = r.bottom + px(cs.marginBottom);
          own.push([top - box.top, bottom - box.top]);
          if (bottom > box.bottom + 0.5)
            floats.push({ i, top, bottom, side: cs.float, width: cs.float === 'right' ? flow.right - (r.left - px(cs.marginLeft)) : r.right + px(cs.marginRight) - flow.left });
        }
        if (own.length) (job.m.floats ??= new Map()).set(el.dataset.measureBlock!, own);
      }
      for (const i of slice.read) {
        const el = els.get(i);
        if (!el) continue;
        const key = el.dataset.measureBlock!;
        measureBlock(job.m, key, el);
        job.reads.set(key, readBlock(el));
        // Drawn again later (paragraphs cut across pages) with the earlier blocks whose floats reach
        // it; a slice continued on a later page draws those floats as empty boxes.
        const top = floats.length ? el.getBoundingClientRect().top : 0;
        const beside = floats.filter((f) => f.i < i && f.bottom > top + 0.5);
        job.ctx[i] = beside.reduce((c, f) => Math.min(c, f.i), i);
        if (beside.length)
          (job.m.wraps ??= new Map()).set(
            key,
            beside.map((f) => ({ side: f.side, top: Math.max(0, f.top - top), height: f.bottom - Math.max(f.top, top), width: f.width })),
          );
      }
      if (slice.notes)
        root.querySelectorAll<HTMLElement>('[data-measure-note]').forEach((el) => {
          job.m.notes.set(el.dataset.measureNote!, el.getBoundingClientRect().height);
          job.notes.set(el.dataset.measureNote!, collectText(el).text);
        });
      // Floats that reach below the slice's last block flow on into the next blocks: the next
      // slice starts with the block they belong to.
      const last = els.get(slice.read[slice.read.length - 1]!);
      job.carry = undefined;
      if (last) {
        const bottom = last.getBoundingClientRect().bottom;
        for (const f of floats) if (f.bottom > bottom + 0.5) job.carry = Math.min(job.carry ?? f.i, f.i);
      }
      job.next = slice.groups[0]![1];
      const spent = performance.now() - slice.started;
      job.size = Math.max(20, Math.min(4000, Math.round((job.size * SLICE_MS) / Math.max(spent, 1))));
    } else {
      const edges = new Map(job.edges!.map((e) => [e.i, e.ys]));
      for (const i of slice.read) {
        const el = els.get(i);
        if (!el) continue;
        const key = el.dataset.measureBlock!;
        const t = collectText(el);
        for (const y of edges.get(i) ?? []) job.offsets.set(`${key}@${y}`, offsetAtY(el, y, t));
      }
      job.edgeNext += slice.read.length;
      const spent = performance.now() - slice.started;
      job.edgeSize = Math.max(5, Math.min(1000, Math.round((job.edgeSize * SLICE_MS) / Math.max(spent, 1))));
    }
    // A document measured in one slice (and not long) is laid out right away, before the browser
    // paints; otherwise yield first.
    if (job.next >= job.flat.length && slice.phase === 'measure' && !job.pages && slice.notes) {
      step(job);
      return;
    }
    timer.current = setTimeout(() => step(job), 0);
  }, [slice]);

  return { layout, slice, measureRef };
}

/** The hidden copy blocks are measured in: only the current slice's blocks. */
export function MeasureCopy({ slice, ctx, measureRef, noteWidth }: { slice: Slice | undefined; ctx: DocxRenderContext; measureRef: RefObject<HTMLDivElement | null>; noteWidth: number }) {
  if (!slice) return null;
  const { doc, flat } = slice.job;
  const footnotes = slice.notes ? doc.notes.filter((n) => n.kind === 'footnote') : [];
  return (
    <DocxContext.Provider value={ctx}>
      <div ref={measureRef} className="dp-docx__measure" aria-hidden>
        {slice.groups.map(([from, to]) => {
          // Consecutive blocks of one section share a flow at that section's column width.
          const runs: Array<{ si: number; items: number[] }> = [];
          for (let i = from; i < to; i++) {
            const si = flat[i]![0];
            const run = runs[runs.length - 1];
            if (run?.si === si) run.items.push(i);
            else runs.push({ si, items: [i] });
          }
          return (
            <div key={`${from}-${to}`} className="dp-docx__measure-group">
              {runs.map(({ si, items }) => (
                <div key={items[0]} className="dp-docx__flow" style={{ width: columnLayout(doc.sections[si]!).widths[0] }}>
                  {items.map((i) => {
                    const bi = flat[i]![1];
                    const block = doc.sections[si]!.blocks[bi]!;
                    return (
                      <BlockBox key={i} block={block} data-measure-block={`${si}:${bi}`} data-measure-flat={i}>
                        {block.type === 'table' ? <TableView table={block} measure /> : undefined}
                      </BlockBox>
                    );
                  })}
                </div>
              ))}
            </div>
          );
        })}
        {footnotes.length > 0 && (
          <div className="dp-docx__flow dp-docx__footnotes" style={{ width: noteWidth }}>
            {footnotes.map((n) => (
              <div key={n.label} data-measure-note={n.label}>
                <Blocks blocks={n.blocks} />
              </div>
            ))}
          </div>
        )}
      </div>
    </DocxContext.Provider>
  );
}
