/**
 * Tracked changes shown as Word's Review > Display for Review modes. `revisionView` turns a document
 * read with `revisions: true` into the document as it should be drawn (and laid out, and searched) in
 * one mode, so pagination and text follow the mode.
 *
 * - `all` (All Markup): inserted and deleted text both shown, each piece naming its change (`rev`),
 *   paragraphs with changes `changed` (change bars).
 * - `simple` (Simple Markup): the text as if every change were accepted, changed paragraphs still
 *   `changed`.
 * - `final` (No Markup): as if every change were accepted.
 * - `original`: as if every change were rejected.
 *
 * Changes already accepted or rejected (`decide`) are shown as decided in every mode.
 */
import type { Block, DocxDocument, DocxRevision, Inline, Paragraph, Table, TableRow } from './types';

export type MarkupMode = 'all' | 'simple' | 'final' | 'original';
export type RevisionDecision = 'accept' | 'reject';

/** Whether a change's content (inserted text, or the paragraph mark, or the row) stays when accepted. */
const addsContent = (r: DocxRevision) => r.kind === 'ins' || r.kind === 'moveTo';

/**
 * The document as shown in `mode`. Returns `doc` itself when it has no tracked changes.
 * `decide` gives the decision taken on a change, if any (by the change; see `DocxRevision.at`).
 */
export function revisionView(doc: DocxDocument, mode: MarkupMode, decide?: (rev: DocxRevision) => RevisionDecision | undefined): DocxDocument {
  const revs = doc.revisions;
  if (!revs?.length) return doc;
  const markup = mode === 'all' || mode === 'simple';
  /** What happens to each change here: accepted, rejected, shown with markup, or (Simple Markup) accepted but still marked. */
  const state = revs.map((r): RevisionDecision | 'show' | 'simple' => decide?.(r) ?? (mode === 'all' ? 'show' : mode === 'simple' ? 'simple' : mode === 'original' ? 'reject' : 'accept'));
  /** Is the change still to be decided, and marked in this mode? */
  const pending = (rev: number | undefined) => rev !== undefined && (state[rev] === 'show' || state[rev] === 'simple');
  /** Is the change shown with its markup (its content kept, and naming it)? */
  const shown = (rev: number | undefined) => rev !== undefined && state[rev] === 'show';
  /** Does content under this change stay? */
  const keeps = (rev: number | undefined) => {
    if (rev === undefined || state[rev] === 'show') return true;
    return addsContent(revs[rev]!) === (state[rev] !== 'reject');
  };

  const inline = (i: Inline, changed: { v: boolean }): Inline | undefined => {
    if (i.type === 'link') {
      const children = i.children.map((c) => inline(c, changed)).filter((c): c is Inline => !!c);
      return children.length ? { ...i, children } : undefined;
    }
    const rev = 'rev' in i ? i.rev : undefined;
    if (!keeps(rev)) {
      if (pending(rev)) changed.v = true;
      return undefined;
    }
    let out: Inline = i;
    if (pending(rev)) changed.v = true;
    if (rev !== undefined && !shown(rev)) out = { ...out, rev: undefined } as Inline;
    if (out.type === 'text' && out.former) {
      const s = state[out.former.rev];
      if (pending(out.former.rev)) changed.v = true;
      if (s === 'reject') out = { ...out, style: out.former.style, former: undefined };
      else if (s !== 'show') out = { ...out, former: undefined };
    }
    return out;
  };

  /** Is the paragraph's mark gone (it joins the next paragraph)? */
  const markGone = (p: Paragraph) => p.markRev !== undefined && !keeps(p.markRev);

  const paragraph = (p: Paragraph): Paragraph => {
    const changed = { v: false };
    let inlines = p.inlines;
    if (p.inlines.some((i) => i.type === 'link' || ('rev' in i && i.rev !== undefined) || (i.type === 'text' && i.former))) {
      inlines = p.inlines.map((i) => inline(i, changed)).filter((i): i is Inline => !!i);
    }
    let out: Paragraph = inlines === p.inlines ? p : { ...p, inlines };
    if (p.markRev !== undefined) {
      if (pending(p.markRev)) changed.v = true;
      if (!shown(p.markRev)) out = { ...out, markRev: undefined };
    }
    if (p.former) {
      const s = state[p.former.rev];
      if (pending(p.former.rev)) changed.v = true;
      if (s === 'reject') out = { ...out, style: p.former.style, former: undefined };
      else if (s !== 'show') out = { ...out, former: undefined };
    }
    if (changed.v && markup) out = { ...out, changed: true };
    return out;
  };

  const blocks = (list: Block[]): Block[] => {
    const out: Block[] = [];
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      if (b.type === 'table') {
        out.push(table(b));
        continue;
      }
      if (b.type !== 'paragraph') {
        out.push(b);
        continue;
      }
      // A paragraph whose mark is gone joins the next one: the first keeps its properties, the last
      // its mark. Its text is no longer the file's paragraph, so it is not edited as text.
      let p = paragraph(b);
      let last = b;
      while (markGone(last) && list[i + 1]?.type === 'paragraph') {
        const next = list[++i] as Paragraph;
        const q = paragraph(next);
        p = { ...p, inlines: [...p.inlines, ...q.inlines], markRev: q.markRev, sectionBreak: q.sectionBreak, changed: p.changed || q.changed || (markup && pending(last.markRev)) || undefined, source: undefined };
        last = next;
      }
      if (p.source && p !== b && (p.inlines !== b.inlines || p.style !== b.style)) p = { ...p, source: undefined };
      out.push(p);
    }
    return out;
  };

  const table = (t: Table): Table => {
    const rows: TableRow[] = t.rows.map((row) => ({ ...row, cells: row.cells.map((c) => ({ ...c, blocks: blocks(c.blocks) })) }));
    // Rows whose insertion is rejected, or whose deletion is accepted, go: merged cells crossing them
    // span one row less, and a merge that starts in one starts in the next row instead.
    const gone = rows.map((r) => r.rev !== undefined && !keeps(r.rev));
    for (const [r, row] of rows.entries()) {
      if (row.rev === undefined) continue;
      if (pending(row.rev) && markup) for (const c of row.cells) c.blocks = c.blocks.map((b) => (b.type === 'paragraph' ? { ...b, changed: true } : b));
      if (!shown(row.rev)) rows[r] = { ...row, rev: undefined };
    }
    if (!gone.some(Boolean)) return { ...t, rows };
    const grid = gridOf(rows);
    for (let r = rows.length - 1; r >= 0; r--) {
      if (!gone[r]) continue;
      const seen = new Set<object>();
      for (const owner of grid[r] ?? []) {
        if (!owner || seen.has(owner.cell)) continue;
        seen.add(owner.cell);
        if (owner.row < r) owner.cell.rowSpan--;
        else if (owner.cell.rowSpan > 1 && rows[r + 1]) {
          // Move the merge's start to the next row, before the cell that follows it there.
          const moved = { ...owner.cell, rowSpan: owner.cell.rowSpan - 1 };
          const nextRow = rows[r + 1]!;
          const at = nextRow.cells.findIndex((c) => (grid[r + 1]!.find((o) => o?.cell === c)?.col ?? 0) > owner.col);
          nextRow.cells.splice(at < 0 ? nextRow.cells.length : at, 0, moved);
        }
      }
      rows.splice(r, 1);
      grid.splice(r, 1);
    }
    return { ...t, rows };
  };

  const sections = doc.sections.map((s) => ({ ...s, blocks: blocks(s.blocks) }));
  const notes = doc.notes.map((n) => ({ ...n, blocks: blocks(n.blocks) }));
  const hf = (set: DocxDocument['sections'][number]['headers']) => ({ default: set.default && blocks(set.default), first: set.first && blocks(set.first), even: set.even && blocks(set.even) });
  return {
    ...doc,
    sections: sections.map((s, i) => ({ ...s, headers: hf(doc.sections[i]!.headers), footers: hf(doc.sections[i]!.footers) })),
    notes,
  };
}

/** The cell covering each grid position, by row (cells are copied so their spans can change). */
function gridOf(rows: TableRow[]): Array<Array<{ cell: TableRow['cells'][number]; row: number; col: number } | undefined>> {
  const grid: Array<Array<{ cell: TableRow['cells'][number]; row: number; col: number } | undefined>> = rows.map(() => []);
  rows.forEach((row, r) => {
    row.cells = row.cells.map((c) => ({ ...c }));
    let col = 0;
    for (const cell of row.cells) {
      while (grid[r]![col]) col++;
      const owner = { cell, row: r, col };
      for (let dr = 0; dr < Math.max(1, cell.rowSpan) && r + dr < rows.length; dr++) for (let dc = 0; dc < cell.colSpan; dc++) grid[r + dr]![col + dc] = owner;
      col += cell.colSpan;
    }
  });
  return grid;
}

/** Authors of the changes, in order of first appearance (for one colour each). */
export function revisionAuthors(doc: DocxDocument): string[] {
  const out: string[] = [];
  for (const r of doc.revisions ?? []) {
    const a = r.author ?? '';
    if (!out.includes(a)) out.push(a);
  }
  return out;
}
