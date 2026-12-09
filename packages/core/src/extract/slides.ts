/**
 * Search text from parsed document models, mirroring what each renderer of `@anypreview/react`
 * draws (see `SearchText`). Keep these in step with the renderers: the Playwright test
 * `tests/visual/extract-text.spec.ts` compares them with the DOM for every demo sample.
 * One module per format, so a renderer that reuses one (long decks use `slideText`) loads only it.
 */
import type { Presentation, Slide, SlideElement, TextBody } from '../pptx/types';
import { chartLines, SearchText } from './sink';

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

export function slideElement(t: SearchText, el: SlideElement): void {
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
    case 'chart':
      t.block(() => chartLines(t, el.chart));
      break;
    case 'picture':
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
