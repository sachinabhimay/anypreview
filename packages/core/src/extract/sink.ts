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

  /** A text node. Empty text adds nothing, as an empty text node does. */
  text(s: string | undefined): void {
    if (!s || s === ZWSP) return;
    const block = this.stack[this.stack.length - 1]!;
    if (this.lastBlock !== -1 && block !== this.lastBlock) this.out += '\n';
    this.lastBlock = block;
    this.out += s;
  }

  /** A line break (`<br>`). */
  br(): void {
    this.out += '\n';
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

/**
 * The zero-width space renderers put in empty paragraphs so they keep a line's height. Search
 * skips a text node that holds only this character.
 */
export const ZWSP = '​';
