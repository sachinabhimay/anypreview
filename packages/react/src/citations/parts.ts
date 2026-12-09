/** Citation text made of some parts of what is drawn (C6): email. In the email chunk. */
import { collectText } from '../search';
import { partLocation } from './part';
import { rangeFromText } from './text';
import type { CitationText } from './types';

/**
 * A document whose text is some of what is drawn (C6): the text of each part in turn, joined with
 * "\n" (empty parts left out), as `extractText` gives it. Email: the subject, then the body (its
 * frame included), without the header fields and attachments drawn between them. Each part says
 * where it is with `data-citation-part`.
 */
export function partsText(parts: Element[]): CitationText {
  const read = parts.map((el) => ({ el, t: collectText(el) })).filter((p) => p.t.text);
  const starts: number[] = [];
  let at = 0;
  for (const p of read) {
    starts.push(at);
    at += p.t.text.length + 1;
  }
  const text = read.map((p) => p.t.text).join('\n');
  const partAt = (offset: number) => {
    let i = 0;
    while (i + 1 < read.length && starts[i + 1]! <= offset) i++;
    return i;
  };
  return {
    text,
    spans: [{ page: 0, start: 0, end: text.length }],
    ranges: (start, end) => {
      const out: Range[] = [];
      for (let i = partAt(start); i < read.length && starts[i]! < end; i++) {
        const { t } = read[i]!;
        const r = rangeFromText(t, Math.max(0, start - starts[i]!), Math.min(t.text.length, end - starts[i]!));
        if (r) out.push(r);
      }
      return out;
    },
    reveal: () => undefined,
    locate: (start) => (read.length ? partLocation(read[partAt(start)]!.el.getAttribute('data-citation-part')) : undefined),
  };
}

