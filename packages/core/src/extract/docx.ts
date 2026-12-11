/**
 * Search text from parsed document models, mirroring what each renderer of `@anypreview/react`
 * draws (see `SearchText`). Keep these in step with the renderers: the Playwright test
 * `tests/visual/extract-text.spec.ts` compares them with the DOM for every demo sample.
 * One module per format, so a renderer that reuses one (long decks use `slideText`) loads only it.
 */
import type { Block, DocxDocument, Inline } from '../docx/types';
import { chartLines, SearchText } from './sink';
import { slideElement } from './slides';

// ---------- Word, OpenDocument text, RTF (renderers/docx/blocks.tsx) ----------

function inlines(t: SearchText, list: Inline[]): void {
  for (const inl of list) {
    switch (inl.type) {
      case 'text':
        t.text(inl.text);
        break;
      case 'tab':
        t.text('\t');
        break;
      case 'break':
        t.br();
        break;
      case 'noteRef':
        t.text(inl.label);
        break;
      case 'link':
        inlines(t, inl.children);
        break;
      case 'placeholder':
        t.text(inl.label);
        break;
      case 'textbox':
        docxBlocks(t, inl.blocks);
        break;
      case 'drawing':
        // Pre-drawn shapes (SmartArt) are drawn by the slide renderer.
        for (const el of inl.elements) slideElement(t, el);
        break;
      case 'chart':
        chartLines(t, inl.chart);
        break;
      // Pictures hold no searchable text; page fields are left out (search skips them, their
      // value depends on the layout); comment marks are empty.
      case 'image':
      case 'field':
      case 'commentRef':
        break;
    }
  }
}

/** Blocks as `Blocks` draws them: one block box per paragraph or table. */
export function docxBlocks(t: SearchText, blocks: Block[]): void {
  for (const b of blocks) {
    if (b.type === 'paragraph') {
      t.block(() => {
        if (b.marker) {
          t.text(b.marker.text);
          if (b.marker.suffix === 'space') t.text(' ');
          else if (b.marker.suffix === 'tab') t.text('\t');
        }
        inlines(t, b.inlines);
      });
    } else if (b.type === 'table') {
      t.block(() => {
        for (const row of b.rows) t.block(() => row.cells.forEach((cell) => t.block(() => docxBlocks(t, cell.blocks))));
      });
    }
  }
}

/**
 * A Word document's text as one flow: the body blocks of every section, then the footnotes, then
 * the endnotes. Headers and footers are left out (long-document search leaves them out too, since
 * they repeat on every page). Page boundaries come from the layout, so they are not part of it.
 */
export function docxText(doc: DocxDocument): string {
  return docxTextMap(doc).text;
}

/** Where a piece of the flow lies in `docxText`: [start, end). */
export interface FlowSpan {
  start: number;
  end: number;
}

/** A body block's place in the flow; tables also give each row's. */
export interface FlowBlock extends FlowSpan {
  rows?: FlowSpan[];
}

/** `docxText` and where each body block, table row and note lies in it. */
export interface DocxTextMap {
  text: string;
  /** By section, then block index (page breaks get an empty span). */
  blocks: FlowBlock[][];
  /** Footnotes and endnotes by label. */
  footnotes: Map<string, FlowSpan>;
  endnotes: Map<string, FlowSpan>;
}

/**
 * The flow `docxText` returns, with the span of every body block (as drawn with `data-key`), every
 * table row (`data-row`) and every note, so offsets in it can be mapped to the laid-out pages.
 */
export function docxTextMap(doc: DocxDocument): DocxTextMap {
  const t = new SearchText();
  const blocks = doc.sections.map((s) =>
    s.blocks.map((b): FlowBlock => {
      if (b.type !== 'table') return t.span(() => docxBlocks(t, [b]));
      const rows: FlowSpan[] = [];
      const span = t.span(() =>
        t.block(() => {
          for (const row of b.rows) rows.push(t.span(() => t.block(() => row.cells.forEach((cell) => t.block(() => docxBlocks(t, cell.blocks))))));
        }),
      );
      return { ...span, rows };
    }),
  );
  const notes = { footnote: new Map<string, FlowSpan>(), endnote: new Map<string, FlowSpan>() };
  for (const kind of ['footnote', 'endnote'] as const)
    for (const n of doc.notes)
      if (n.kind === kind)
        notes[kind].set(
          n.label,
          t.span(() => t.block(() => docxBlocks(t, n.blocks))),
        );
  return { text: t.toString(), blocks, footnotes: notes.footnote, endnotes: notes.endnote };
}
