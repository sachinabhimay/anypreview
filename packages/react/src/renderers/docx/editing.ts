/**
 * Word editing in the viewer: text inside paragraphs (E4a); splitting and joining paragraphs, and
 * bold, italic and underline (E4b). Paragraphs made of plain runs (see `parseDocx` `sources`) open in
 * an editor laid over the page (ParagraphEditor). This file has the session, the document with its
 * edits, and which paragraphs can be edited.
 */
import type { Block, DocxDocument, Inline, Paragraph, RunStyle } from '@anypreview/core';
import type { DocxModel, DocxOp, DocxPart, DocxRun, EditSession } from '@anypreview/core/edit';
import type { RendererEditing, RendererProps } from '../../types';
import { useEditingSession, useSessionModel } from '../useEditingSession';

export interface DocxEditing {
  session: EditSession<DocxModel, DocxOp>;
  paragraphPart: typeof import('@anypreview/core/edit').paragraphPart;
}

const openDocx = (edit: typeof import('@anypreview/core/edit'), data: Uint8Array, options: RendererEditing['sessionOptions']): DocxEditing => {
  const { model, driver } = edit.openDocxForEditing(data);
  return { session: edit.createEditSession(driver, data, model, options), paragraphPart: edit.paragraphPart };
};

/** Start editing when editing is on and the file is a DOCX (it is then read with sources). */
export const useDocxEditing = (data: Uint8Array, kind: string, editing: RendererEditing | undefined, onInfo: RendererProps['onInfo']) => useEditingSession(kind === 'docx', data, editing, onInfo, openDocx);

const NO_EDITS: DocxModel = { paragraphs: new Map(), revisions: new Map() };
export const useDocxEdits = (session: EditSession<DocxModel, DocxOp> | undefined): DocxModel['paragraphs'] => useSessionModel(session, NO_EDITS).paragraphs;
/** Tracked changes accepted or rejected in the session, by `DocxRevision.at`. */
export const useDocxDecisions = (session: EditSession<DocxModel, DocxOp> | undefined): DocxModel['revisions'] => useSessionModel(session, NO_EDITS).revisions;

// ---- the file's own paragraphs and run styles ----

/** Run styles of the document as opened, by paragraph (`source.start`) and run. */
export interface Originals {
  style(at: number, k: number): RunStyle;
}

export function originalsOf(doc: DocxDocument): Originals {
  const styles = new Map<number, Map<number, RunStyle>>();
  const marks = new Map<number, RunStyle>();
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.type === 'paragraph' && b.source) {
        const own = new Map<number, RunStyle>();
        for (const i of b.inlines) if ((i.type === 'text' || i.type === 'tab') && i.run !== undefined && !own.has(i.run)) own.set(i.run, i.style);
        styles.set(b.source.start, own);
        marks.set(b.source.start, b.markStyle);
      } else if (b.type === 'table') for (const row of b.rows) for (const cell of row.cells) walk(cell.blocks);
    }
  };
  for (const s of doc.sections) walk(s.blocks);
  return {
    style(at, k) {
      const own = styles.get(at);
      if (own) {
        // A run with no text of its own (or new text, k = -1) looks like the run before it, or the first one.
        for (let j = k; j >= 0; j--) if (own.has(j)) return own.get(j)!;
        const first = own.values().next();
        if (!first.done) return first.value;
      }
      return marks.get(at) ?? {};
    },
  };
}

/** A run's style with its switched formatting. */
export function runStyleOf(o: Originals, run: Pick<DocxRun, 'at' | 'k' | 'bold' | 'italic' | 'underline'>): RunStyle {
  const base = o.style(run.at, run.k);
  if (run.bold === undefined && run.italic === undefined && run.underline === undefined) return base;
  const out: RunStyle = { ...base };
  if (run.bold !== undefined) out.bold = run.bold;
  if (run.italic !== undefined) out.italic = run.italic;
  if (run.underline !== undefined) out.underline = run.underline ? 'single' : undefined;
  return out;
}

function inlinesOf(o: Originals, part: DocxPart): Inline[] {
  const out: Inline[] = [];
  for (const run of part.runs) {
    const style = runStyleOf(o, run);
    for (const item of run.items) {
      if (item.t === 'text') out.push({ type: 'text', text: item.v, style });
      else if (item.t === 'tab') out.push({ type: 'tab', style });
      else out.push({ type: 'break' });
    }
  }
  return out;
}

/** The document as edited: edited paragraphs replaced by their parts (other blocks shared). */
export function applyEdits(doc: DocxDocument, o: Originals, edits: DocxModel['paragraphs']): DocxDocument {
  if (!edits.size) return doc;
  const walk = (blocks: Block[]): Block[] => {
    let changed = false;
    const out = blocks.flatMap((b): Block[] => {
      if (b.type === 'paragraph' && b.source && edits.has(b.source.start)) {
        changed = true;
        const parts = edits.get(b.source.start)!;
        return parts.map(
          (part, j): Paragraph => ({
            ...b,
            inlines: inlinesOf(o, part),
            source: { ...b.source!, part: j },
            // Later parts are new paragraphs in the same style: no bookmarks, and no page break before.
            ...(j > 0 ? { anchors: undefined, pageBreakBefore: undefined } : {}),
            // A section break stays with the last part.
            ...(j < parts.length - 1 ? { sectionBreak: undefined } : {}),
          }),
        );
      }
      if (b.type === 'table') {
        let rowsChanged = false;
        const rows = b.rows.map((row) => {
          let cellsChanged = false;
          const cells = row.cells.map((cell) => {
            const inner = walk(cell.blocks);
            if (inner === cell.blocks) return cell;
            cellsChanged = true;
            return { ...cell, blocks: inner };
          });
          if (!cellsChanged) return row;
          rowsChanged = true;
          return { ...row, cells };
        });
        if (!rowsChanged) return [b];
        changed = true;
        return [{ ...b, rows }];
      }
      return [b];
    });
    return changed ? out : blocks;
  };
  return { ...doc, sections: doc.sections.map((s) => ({ ...s, blocks: walk(s.blocks) })) };
}

// ---- what can be edited, and what it can join ----

/** A shown paragraph: `source.start` and part, as "at:part". */
export type EditKey = string;
export const editKey = (at: number, part = 0): EditKey => `${at}:${part}`;

export interface EditableEntry {
  key: EditKey;
  at: number;
  part: number;
  paragraph: Paragraph;
  /** The editable paragraph just before / after it in the same list of blocks (what it can join). */
  prev?: EditKey;
  next?: EditKey;
}

/** Every editable paragraph (or part) shown, in order, with what it can join. */
export function editableEntries(doc: DocxDocument): Map<EditKey, EditableEntry> {
  const out = new Map<EditKey, EditableEntry>();
  const walk = (blocks: Block[]) => {
    let prev: EditableEntry | undefined;
    for (const b of blocks) {
      if (b.type === 'paragraph' && b.source) {
        const part = b.source.part ?? 0;
        const entry: EditableEntry = { key: editKey(b.source.start, part), at: b.source.start, part, paragraph: b };
        // Never across a section break: neither out of one, nor joining away the paragraph that holds one.
        const blocked = prev && (prev.paragraph.sectionBreak || (b.sectionBreak && prev.at !== entry.at));
        if (prev && !blocked) {
          entry.prev = prev.key;
          prev.next = entry.key;
        }
        out.set(entry.key, entry);
        prev = entry;
        continue;
      }
      prev = undefined;
      if (b.type === 'table') for (const row of b.rows) for (const cell of row.cells) walk(cell.blocks);
    }
  };
  for (const s of doc.sections) walk(s.blocks);
  return out;
}

/** Caret length of runs (what `placeCaret` counts: text, and a tab as one). */
export const caretLength = (runs: ReadonlyArray<DocxRun>) => runs.reduce((n, r) => n + r.items.reduce((m, i) => m + (i.t === 'text' ? i.v.length : i.t === 'tab' ? 1 : 0), 0), 0);
