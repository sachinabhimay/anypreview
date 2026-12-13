/** OpenDocument list styles: each level's definition, and the numbers of the items so far. */
import { formatNumber } from '../docx/numbering';
import { attr, elements, localName, type XmlElement } from '../xml/parse';
import type { OdfStyles } from './common';

export class OdfLists {
  /** The last number at each level, by list. */
  private readonly counters = new Map<string, number[]>();
  private count = 0;

  constructor(private readonly st: OdfStyles) {}

  /** An id for a list that starts its own numbering. */
  newId(): string {
    return `l${this.count++}`;
  }

  /** A list style's definition of a level (1-based). */
  level(styleName: string | undefined, level: number): XmlElement | undefined {
    const style = styleName ? this.st.listStyles.get(styleName) ?? this.st.element(styleName, 'list') : undefined;
    return elements(style).find((e) => Number(attr(e, 'level') ?? 0) === level);
  }

  /** The marker of the next item at `level` of a list, advancing its counter. */
  nextMarker(listId: string, styleName: string | undefined, level: number): string | undefined {
    const lv = this.level(styleName, level);
    if (!lv) return '•';
    if (localName(lv.name) === 'list-level-style-bullet') return attr(lv, 'bullet-char') ?? '•';
    if (localName(lv.name) !== 'list-level-style-number') return undefined;
    const counters = this.counters.get(listId) ?? [];
    counters[level] = (counters[level] ?? Number(attr(lv, 'start-value') ?? 1) - 1) + 1;
    counters.length = level + 1;
    this.counters.set(listId, counters);
    const fmt = attr(lv, 'num-format') ?? '1';
    const word = fmt === 'a' ? 'lowerLetter' : fmt === 'A' ? 'upperLetter' : fmt === 'i' ? 'lowerRoman' : fmt === 'I' ? 'upperRoman' : fmt === '' ? 'none' : 'decimal';
    const shown = Math.min(Number(attr(lv, 'display-levels') ?? 1), level);
    const parts: string[] = [];
    for (let l = level - shown + 1; l <= level; l++) parts.push(formatNumber(counters[l] ?? 1, word));
    return `${attr(lv, 'num-prefix') ?? ''}${parts.join('.')}${attr(lv, 'num-suffix') ?? ''}`;
  }
}
