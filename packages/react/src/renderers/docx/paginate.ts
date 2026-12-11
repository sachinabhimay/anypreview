/**
 * Word pagination: lays the document's blocks out on pages from measured heights. Pure (no DOM),
 * so it can be tested on its own and, later, run in a worker.
 */
import type { Block, DocxDocument, DocxSection, Inline } from '@anypreview/core';

/** A piece of a block placed on a page: a whole block, some table rows, or a vertical slice of a paragraph. */
export interface PageItem {
  section: number;
  block: number;
  rows?: [start: number, end: number];
  repeatHeader?: boolean;
  /** Paragraph slice in px from the top of the block: [from, to). */
  clip?: [number, number];
  /**
   * A paragraph continued from an earlier page: floating pictures of earlier blocks it wrapped
   * around, drawn as empty floats so its lines break where they were measured.
   */
  wraps?: Wrap[];
  /**
   * Tables with vertically merged cells: the height of each drawn row (repeated header rows
   * first, as `TableView` draws them), so the browser lays the rows out as paginated.
   */
  heights?: number[];
  /** Merged cells whose content this piece shows only part of. */
  cells?: CellClip[];
}

/** A vertically merged cell measured on its own (DOCX `w:vMerge`, RTF `\clvmrg`). */
export interface MergedCell {
  /** Row and grid column where the merge starts, and the rows it spans. */
  row: number;
  col: number;
  span: number;
  /** Height of its content, and of its top plus bottom padding (and borders). */
  height: number;
  pad: number;
  /** Where its content may be cut (between lines and blocks, not through floats), from the content's top. */
  cuts: number[];
}

/** The part of a merged cell's content shown in one table piece: [from, to) in px from the content's top. */
export interface CellClip {
  row: number;
  col: number;
  from: number;
  /** Where the content is cut at the bottom of this piece; unset when the rest of it is shown. */
  to?: number;
}

/** A floating picture's margin box beside a block, in px from the block's top-left. */
export interface Wrap {
  side: 'left' | 'right';
  top: number;
  height: number;
  /** From the picture's inner edge to the side of the flow it floats on. */
  width: number;
}

/** A band of the page laid out in one section's columns (a page holds several after continuous section breaks). */
export interface Region {
  section: number;
  columns: PageItem[][];
  /** Height used in each column. */
  heights: number[];
  /** A column break was used: the author chose where columns end, so don't balance. */
  forced?: boolean;
}

export interface PageModel {
  section: number;
  /** Index of this page within its section (for "first page" headers). */
  indexInSection: number;
  regions: Region[];
  /** Footnote labels shown at the bottom of this page. */
  footnotes: string[];
}

export interface Measurements {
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
  /** A block's own floating pictures: [top, bottom] in px from its top; the bottom may lie below the block. */
  floats?: Map<string, Array<[number, number]>>;
  /** Floating pictures of earlier blocks that a block wraps around, by "section:block". */
  wraps?: Map<string, Wrap[]>;
  /** Vertically merged cells of a table, by "section:block". `rows` then holds the heights from `mergedRowHeights`. */
  merges?: Map<string, MergedCell[]>;
  /**
   * Cells of table rows tall enough that they may have to break across pages (W1C), measured like
   * merged cells (`span` 1), by "section:block".
   */
  rowCells?: Map<string, MergedCell[]>;
}

/**
 * Row heights of a table with vertically merged cells, as Word lays them out: each row as tall as
 * its own cells need (`own`), and a merged cell's content that needs more than the rows it spans
 * makes the last of those rows taller.
 */
export function mergedRowHeights(own: number[], merges: MergedCell[]): number[] {
  const rows = [...own];
  // Shorter merges first: a long one ending on the same row then counts their growth.
  for (const c of [...merges].sort((a, b) => a.span - b.span)) {
    const last = Math.min(rows.length, c.row + c.span) - 1;
    if (last < c.row) continue;
    let sum = 0;
    for (let r = c.row; r <= last; r++) sum += rows[r]!;
    const need = c.height + c.pad - sum;
    if (need > 0) rows[last]! += need;
  }
  return rows;
}

/**
 * Lay out the body rows `[start, end)` of a table piece: how much of each merged cell's content
 * they show, and how tall each row is drawn. A merge that continues below `end` is cut at its last
 * line that fits; one that ends inside the piece shows the rest of its content and, if that needs
 * more room than its rows on this page, makes its last row taller (as Word does).
 * `shown` holds how much of each merge earlier pieces showed, and is updated.
 */
export function mergedPiece(rows: number[], merges: MergedCell[], start: number, end: number, shown: Map<MergedCell, number>): { heights: number[]; cells: CellClip[] } {
  const heights = rows.slice(start, end);
  const cells: CellClip[] = [];
  // By the row they end on, as the rows are laid out top to bottom.
  for (const c of [...merges].sort((x, y) => x.row + x.span - (y.row + y.span))) {
    const a = Math.max(start, c.row);
    const b = Math.min(end, c.row + c.span);
    if (a >= b) continue;
    const from = shown.get(c) ?? 0;
    let room = -c.pad;
    for (let r = a; r < b; r++) room += heights[r - start]!;
    if (c.row + c.span <= end) {
      // Ends here: the rest of the content, the last row grown to hold it.
      if (c.height - from > room) heights[b - 1 - start]! += c.height - from - room;
      // A continuation with content left to show (one without draws empty).
      if (c.row < start && from < c.height) cells.push({ row: c.row, col: c.col, from });
      shown.set(c, c.height);
      continue;
    }
    let to = from;
    if (c.height - from <= room + 0.5) to = c.height;
    else for (const cut of c.cuts) if (cut > from && cut - from <= room + 0.5) to = cut;
    if (from < c.height) cells.push({ row: c.row, col: c.col, from, to: to < c.height ? to : undefined });
    shown.set(c, to);
  }
  return { heights, cells };
}

/** Height of the separator line above a page's footnotes. */
const NOTE_SEPARATOR = 18;

export const contentHeight = (s: DocxSection) => s.page.height - s.page.marginTop - s.page.marginBottom;

export const contentWidth = (s: DocxSection) => s.page.width - s.page.marginLeft - s.page.marginRight;

/** Column widths and the gaps between them for a section (one column when they wouldn't fit). */
export function columnLayout(s: DocxSection): { widths: number[]; gaps: number[] } {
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
export function footnotesIn(block: Block): string[] {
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
export function paginate(doc: DocxDocument, m: Measurements): PageModel[] {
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
  /** Where a block's own floating pictures end: a block and its pictures go on one page. */
  const floatsOf = (si: number, bi: number) => m.floats?.get(`${si}:${bi}`) ?? [];
  const floatEnd = (si: number, bi: number) => Math.max(0, ...floatsOf(si, bi).map(([, b]) => b));
  /** Lowest point reached in the current column by pictures hanging below their blocks. */
  let floatBottom = 0;
  const startRegion = (section: number) => {
    region = { section, columns: [[]], heights: [0] };
    page.regions.push(region);
    col = 0;
    used = 0;
    floatBottom = 0;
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
      region.heights[col] = Math.max(used, floatBottom);
      col++;
      region.columns.push([]);
      region.heights.push(0);
      used = 0;
      floatBottom = 0;
    } else newPage(section);
  };
  const column = () => region.columns[col]!;
  /** Nothing placed yet at the top of the page: a block that doesn't fit here won't fit anywhere. */
  const fresh = () => !column().length && regionTop === 0;
  const place = (item: PageItem, h: number, reach = h) => {
    column().push(item);
    floatBottom = Math.max(floatBottom, used + reach);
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
      region.heights[col] = Math.max(used, floatBottom);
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
        const merged = m.merges?.get(`${si}:${bi}`)?.length;
        place({ section: si, block: bi, heights: merged ? m.rows.get(`${si}:${bi}`) : undefined }, h);
        page.footnotes.push(...notes);
        return;
      }

      // "Keep with next": this block must share the column with the start of the next one.
      // Floating pictures hanging below the block must fit on the page with it.
      const reach = Math.max(h, floatEnd(si, bi));
      const need = Math.max(reach, h + (block.keepNext ? firstChunk(si, bi + 1) : 0));
      if (block.keepNext && need > room(si, notes) && column().length) advance(si);
      if (need <= room(si, notes) || (block.keepNext && reach <= room(si, notes))) {
        place({ section: si, block: bi }, h, reach);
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
    // Tables with merged cells: how much of each merge was shown before each original piece.
    const shownBy = new Map<PageItem, Map<MergedCell, number>>();
    const mergesOf = (it: PageItem) => m.merges?.get(`${it.section}:${it.block}`) ?? [];
    for (const it of r.columns.flat())
      if (it.heights && mergesOf(it).length)
        shownBy.set(it, new Map(mergesOf(it).flatMap((c) => {
          const clip = it.cells?.find((k) => k.row === c.row && k.col === c.col);
          return clip ? [[c, clip.from] as const] : [];
        })));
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
      for (const it of items) {
        const orig = atomsIn.find((a) => a.item.block === it.block && a.item.section === it.section)?.item;
        const shown = orig && shownBy.get(orig);
        if (!shown || !it.rows) continue;
        const rows = m.rows.get(`${it.section}:${it.block}`) ?? [];
        const piece = mergedPiece(rows, mergesOf(it), it.rows[0], it.rows[1], shown);
        const block = doc.sections[it.section]!.blocks[it.block] as Extract<Block, { type: 'table' }>;
        const headers = it.repeatHeader ? block.rows.flatMap((row, i) => (row.header && i < it.rows![0] ? [rows[i] ?? 0] : [])) : [];
        it.heights = [...headers, ...piece.heights];
        if (piece.cells.length) it.cells = piece.cells;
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
    // Floating pictures that start within its first lines come along with them.
    let chunk = next.style.keepLines || cuts.length < lines ? h : cuts[lines - 1]!;
    for (const [t, b] of floatsOf(si, bi)) if (t < chunk) chunk = Math.max(chunk, b);
    return chunk;
  }

  /** Cut a paragraph between lines across as many pages as it needs. */
  function placeParagraph(si: number, bi: number, h: number, widowControl: boolean, keepTogether: boolean) {
    const key = `${si}:${bi}`;
    // No cuts through the block's own floating pictures (they would be sliced in two).
    const floats = floatsOf(si, bi);
    const cuts = keepTogether ? [] : (m.cuts.get(key) ?? []).filter((c) => !floats.some(([t, b]) => c > t + 0.5 && c < b - 0.5));
    const reachOf = (from: number) => Math.max(h, floatEnd(si, bi)) - from;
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
      if (reachOf(from) <= room(si, tailNotes)) {
        place({ section: si, block: bi, clip: from ? [from, h] : undefined }, rest, reachOf(from));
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
          place({ section: si, block: bi, clip: from ? [from, h] : undefined }, rest, reachOf(from));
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
    const key = `${si}:${bi}`;
    const rows = m.rows.get(key) ?? [];
    const merges = m.merges?.get(key) ?? [];
    const headers = table.rows.flatMap((r, i) => (r.header ? [i] : []));
    const headerHeight = headers.reduce((a, i) => a + (rows[i] ?? 0), 0);
    // How much of each merged cell's content the pieces so far showed.
    const shown = new Map<MergedCell, number>();
    const endsAt = new Map<number, MergedCell[]>();
    for (const c of merges) {
      const last = c.row + c.span - 1;
      endsAt.set(last, [...(endsAt.get(last) ?? []), c]);
    }
    // W1C: a row taller than a page breaks across pages between its cells' lines, as Word does
    // unless the row is marked cantSplit (or has an exact height, or is part of a vertical merge).
    const tallCells = m.rowCells?.get(key) ?? [];
    const cellsOf = (r: number) => tallCells.filter((c) => c.row === r);
    const canCut = (r: number) => {
      const row = table.rows[r]!;
      return !row.cantSplit && row.height?.rule !== 'exact' && !merges.some((c) => c.row <= r && r < c.row + c.span) && cellsOf(r).length > 0;
    };
    /** A row cut on an earlier page: how much of each cell's content was shown. */
    let cont: { row: number; shown: Map<MergedCell, number> } | undefined;
    const contHeight = (c: NonNullable<typeof cont>) => Math.max(0, ...cellsOf(c.row).map((k) => Math.max(0, k.height - (c.shown.get(k) ?? 0)) + k.pad));
    const headerHeights = (before: number) => headers.filter((i) => i < before).map((i) => rows[i] ?? 0);
    let start = 0;
    let first = true;
    while (start < table.rows.length) {
      const avail = room(si, first ? notes : []);
      // Rows of this piece as drawn: a merge cut on an earlier page that ends on a row here makes
      // that row taller when the rest of its content needs more room (see `mergedPiece`).
      const drawn: number[] = [];
      const rowHeight = (r: number) => {
        if (cont && r === cont.row) return contHeight(cont);
        let h = rows[r] ?? 0;
        for (const c of endsAt.get(r) ?? []) {
          let space = h - c.pad;
          for (let k = Math.max(start, c.row); k < r; k++) space += drawn[k - start]!;
          const rest = c.height - (shown.get(c) ?? 0);
          if (rest > space) h += rest - space;
        }
        return h;
      };
      let end = start;
      let h = first ? 0 : headerHeight;
      while (end < table.rows.length) {
        const rh = rowHeight(end);
        if (h + rh > avail) break;
        drawn.push(rh);
        h += rh;
        end++;
      }
      // Don't strand header rows (or nothing at all) at the bottom of a page.
      const leadingHeaders = table.rows.findIndex((r) => !r.header);
      const onlyHeaders = first && end <= (leadingHeaders < 0 ? table.rows.length : leadingHeaders) && end < table.rows.length;
      const strand = end === start || (onlyHeaders && column().length > 0);
      // W1C: a row that doesn't fit (alone, or after header rows) is cut on a fresh page; one taller
      // than any page is cut where it starts, as Word does. Others move to the next page whole.
      const space = avail - h;
      const cuttable = end < table.rows.length && (end === start || onlyHeaders) && space > 24 && canCut(end) && (end === start || !merges.length);
      const tooTall = cuttable && rowHeight(end) + (first ? 0 : headerHeight) > contentHeight(doc.sections[si]!);
      if (strand && !fresh() && !tooTall) {
        advance(si);
        continue;
      }
      if (cuttable) {
        // Each cell shows its content up to the last line that fits.
        const r = end;
        const was = cont?.row === r ? cont.shown : undefined;
        const shown = new Map(was ?? []);
        const clips: CellClip[] = [];
        let done = true;
        for (const c of cellsOf(r)) {
          const from = Math.min(c.height, was?.get(c) ?? 0);
          const budget = space - c.pad;
          let to = from;
          if (c.height - from <= budget + 0.5) to = c.height;
          else {
            for (const cut of c.cuts) if (cut > from && cut - from <= budget + 0.5) to = cut;
            // No line fits (a picture taller than the page): cut through it.
            if (to === from) to = Math.min(c.height, from + Math.max(1, budget));
          }
          clips.push({ row: r, col: c.col, from, to: to < c.height ? to : undefined });
          shown.set(c, to);
          if (to < c.height) done = false;
        }
        place({ section: si, block: bi, rows: [start, r + 1], repeatHeader: !first, heights: [...(first ? [] : headerHeights(start)), ...drawn, space], cells: clips }, avail);
        if (first) page.footnotes.push(...notes);
        first = false;
        if (done) {
          cont = undefined;
          start = r + 1;
        } else {
          cont = { row: r, shown };
          start = r;
        }
        if (start < table.rows.length) advance(si);
        continue;
      }
      if (strand) h += rowHeight(end++); // a single row taller than a page, kept whole
      const item: PageItem = { section: si, block: bi, rows: [start, end], repeatHeader: !first };
      if (merges.length) {
        const piece = mergedPiece(rows, merges, start, end, shown);
        item.heights = [...(first ? [] : headerHeights(start)), ...piece.heights];
        if (piece.cells.length) item.cells = piece.cells;
      }
      if (cont && cont.row === start) {
        // The rest of a row cut on the page before: drawn first here, at the height it needs.
        const heights = item.heights ?? [...(first ? [] : headerHeights(start)), ...rows.slice(start, end)];
        heights[first ? 0 : headerHeights(start).length] = contHeight(cont);
        item.heights = heights;
        const c0 = cont;
        item.cells = [...(item.cells ?? []), ...cellsOf(start).map((c) => ({ row: start, col: c.col, from: Math.min(c.height, c0.shown.get(c) ?? 0) }))];
        cont = undefined;
      }
      place(item, h);
      if (first) page.footnotes.push(...notes);
      start = end;
      first = false;
      if (start < table.rows.length) advance(si);
    }
  }

  // Paragraphs continued from an earlier page keep the pictures they wrapped around there.
  if (m.wraps?.size)
    for (const p of pages)
      for (const r of p.regions)
        for (const item of r.columns.flat()) {
          const wraps = item.clip && item.clip[0] > 0 ? m.wraps.get(`${item.section}:${item.block}`) : undefined;
          if (wraps) item.wraps = wraps;
        }

  return pages.length ? pages : [{ section: 0, indexInSection: 0, regions: [], footnotes: [] }];
}
