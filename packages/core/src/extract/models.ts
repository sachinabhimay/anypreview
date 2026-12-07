/**
 * Search text from parsed document models, mirroring what each renderer of `@anypreview/react`
 * draws (see `SearchText`). Keep these in step with the renderers: the Playwright test
 * `tests/visual/extract-text.spec.ts` compares them with the DOM for every demo sample.
 */
import type { Block, DocxDocument, Inline } from '../docx/types';
import type { Presentation, Slide, SlideElement, TextBody } from '../pptx/types';
import type { Sheet, Workbook } from '../xlsx/types';
import type { JsonTree } from '../json/tree';
import { jsonTreeToText } from '../json/tree';
import { SearchText } from './sink';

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

// ---------- PowerPoint, OpenDocument presentations (renderers/pptx/slide.tsx) ----------

function textBody(t: SearchText, body: TextBody | undefined): void {
  if (!body) return;
  for (const p of body.paragraphs) {
    t.block(() => {
      if (p.bullet) {
        t.text(p.bullet.text);
        t.text('\t');
      }
      for (const r of p.runs) {
        if (r.isBreak) t.br();
        else t.text(r.text);
      }
    });
  }
}

function slideElement(t: SearchText, el: SlideElement): void {
  switch (el.type) {
    case 'shape':
      textBody(t, el.text);
      break;
    case 'table':
      t.block(() => {
        for (const row of el.rows) t.block(() => row.cells.forEach((cell) => cell && t.block(() => textBody(t, cell.text))));
      });
      break;
    case 'group':
      for (const c of el.children) slideElement(t, c);
      break;
    case 'placeholder':
      t.block(() => t.text(el.label));
      break;
    case 'picture':
    case 'chart':
      break;
  }
}

/** One slide's text as drawn: shape text paragraph by paragraph, table cells, placeholders. Speaker notes are left out. */
export function slideText(slide: Slide): string {
  const t = new SearchText();
  for (const el of slide.elements) slideElement(t, el);
  return t.toString();
}

export function presentationTexts(pres: Presentation): string[] {
  return pres.slides.map(slideText);
}

// ---------- Excel, OpenDocument spreadsheets (renderers/xlsx) ----------

/**
 * One sheet's text as the grid shows it: every cell's shown text, row by row, left to right, each
 * on its own line. Hidden rows and columns, and cells covered by a merge, are left out; a merged
 * area shows the text of its first visible cell. Numbers too wide for their column are drawn
 * shortened ("1.2E+07", "####"); the text has the full value.
 */
export function sheetText(sheet: Sheet): string {
  const store = sheet.cells;
  const rowHidden = (r: number) => !!sheet.rows.get(r)?.hidden;
  const colHidden = (c: number) => !!sheet.cols.get(c)?.hidden;

  // Merges: the first visible cell of each range is its anchor; the other cells are covered.
  const covered = new Set<string>();
  for (const m of sheet.merges) {
    let anchor: string | undefined;
    for (let r = m.r1; r <= m.r2; r++) {
      if (rowHidden(r)) continue;
      for (let c = m.c1; c <= m.c2; c++) {
        if (colHidden(c)) continue;
        const key = `${r},${c}`;
        if (anchor === undefined) anchor = key;
        else covered.add(key);
      }
    }
  }

  const lines: string[] = [];
  for (let ri = 0; ri < store.rows.length; ri++) {
    const r = store.rows[ri]!;
    if (rowHidden(r)) continue;
    const cf = sheet.conditional.get(r);
    for (let i = store.rowStart[ri]!; i < store.rowStart[ri + 1]!; i++) {
      const c = store.cols[i]!;
      if (colHidden(c) || covered.has(`${r},${c}`)) continue;
      const rule = cf?.get(c);
      if (rule?.showValue === false) continue;
      const text = rule?.text ?? store.text[i];
      if (text) lines.push(text);
    }
  }
  return lines.join('\n');
}

/** The sheets the workbook shows as tabs (hidden ones are left out), with their workbook index. */
export function workbookTexts(wb: Workbook): Array<{ index: number; name: string; text: string }> {
  const out: Array<{ index: number; name: string; text: string }> = [];
  wb.sheets.forEach((sheet, index) => {
    if (sheet.state === 'visible') out.push({ index, name: sheet.name, text: sheet.isChartSheet ? '' : sheetText(sheet) });
  });
  return out;
}

// ---------- CSV, JSON ----------

/** CSV rows as the table shows them: the non-empty cells, one per line (the header row first). */
export function csvText(rows: readonly (readonly string[])[]): string {
  const out: string[] = [];
  for (const row of rows) for (const v of row) if (v) out.push(v);
  return out.join('\n');
}

/** JSON as the tree view shows it fully expanded: one line per row, without indentation. */
export function jsonText(tree: JsonTree): string {
  return jsonTreeToText(tree, 0);
}
