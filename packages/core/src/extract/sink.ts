import { chartText } from '../chart/text';
import type { ChartModel } from '../chart/types';

/**
 * Builds text the way in-viewer search reads it from the DOM (`collectText` in
 * `@anypreview/react`): text nodes in document order, one "\n" where text moves to another block
 * element (paragraph, cell, list item…), one "\n" for every line break (`<br>`). An empty block
 * adds nothing, so empty paragraphs and cells leave no blank line.
 *
 * Extractors walk a document model and mirror the elements its renderer draws: `block()` for each
 * block element, `text()` for each text node, `br()` for each `<br>`.
 */
export class SearchText {
  private out = '';
  /** Ids of the open block elements, innermost last; 0 is the root. */
  private readonly stack: number[] = [0];
  private nextId = 1;
  private lastBlock = -1;
  /** Open `span()` calls still waiting for their first character. */
  private readonly waiting: Array<{ start: number }> = [];

  /** A text node. Empty text adds nothing, as an empty text node does. */
  text(s: string | undefined): void {
    if (!s || s === ZWSP) return;
    const block = this.stack[this.stack.length - 1]!;
    if (this.lastBlock !== -1 && block !== this.lastBlock) this.out += '\n';
    this.lastBlock = block;
    this.started();
    this.out += s;
  }

  /** A line break (`<br>`). */
  br(): void {
    this.started();
    this.out += '\n';
  }

  /** Text was just added: every open span that had none starts here. */
  private started(): void {
    for (const w of this.waiting) w.start = this.out.length;
    this.waiting.length = 0;
  }

  /**
   * Where the text `fill` adds lands: from its first character (after any separator before it) to
   * its end. Text that adds nothing gives an empty span where it would have started.
   */
  span(fill: () => void): { start: number; end: number } {
    const w = { start: -1 };
    this.waiting.push(w);
    try {
      fill();
    } finally {
      const i = this.waiting.indexOf(w);
      if (i >= 0) this.waiting.splice(i, 1);
    }
    return w.start < 0 ? { start: this.out.length, end: this.out.length } : { start: w.start, end: this.out.length };
  }

  /** A block element around whatever `fill` adds. */
  block(fill: () => void): void {
    this.stack.push(this.nextId++);
    try {
      fill();
    } finally {
      this.stack.pop();
    }
  }

  toString(): string {
    return this.out;
  }
}

/** A chart's title, axis titles and data labels, each a block (an SVG `<text>`), as search reads them (C0C). */
export function chartLines(t: SearchText, chart: ChartModel): void {
  for (const line of chartText(chart)) t.block(() => t.text(line));
}

/**
 * The zero-width space renderers put in empty paragraphs so they keep a line's height. Search
 * skips a text node that holds only this character.
 */
export const ZWSP = '​';
