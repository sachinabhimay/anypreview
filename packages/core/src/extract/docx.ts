/**
 * Search text from parsed document models, mirroring what each renderer of `@anypreview/react`
 * draws (see `SearchText`). Keep these in step with the renderers: the Playwright test
 * `tests/visual/extract-text.spec.ts` compares them with the DOM for every demo sample.
 * One module per format, so a renderer that reuses one (long decks use `slideText`) loads only it.
 */
import type { Block, DocxDocument, Inline } from '../docx/types';
import { SearchText } from './sink';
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
      // Pictures and charts hold no searchable text; page fields are left out (search skips them,
      // their value depends on the layout); comment marks are empty.
      case 'image':
      case 'chart':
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
  const t = new SearchText();
  for (const s of doc.sections) docxBlocks(t, s.blocks);
  for (const kind of ['footnote', 'endnote'] as const)
    for (const n of doc.notes) if (n.kind === kind) t.block(() => docxBlocks(t, n.blocks));
  return t.toString();
}
