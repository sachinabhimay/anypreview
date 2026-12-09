/**
 * Where citations are in formats without pages (C6): lines of code and text, and the element path
 * in XML. Used by the code renderer's `citationLocate`; pure, no DOM.
 */
import type { CitationLocation } from './types';

let cached: { text: string; starts: Uint32Array } | undefined;

/** Where each line starts (cached for the last text: a document's citations share it). */
function lineStarts(text: string): Uint32Array {
  if (cached?.text === text) return cached.starts;
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  cached = { text, starts: Uint32Array.from(starts) };
  return cached.starts;
}

/** 1-based line of `offset`. */
function lineAt(starts: Uint32Array, offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** The lines [start, end) covers (a range ending just after a line's "\n" ends on that line). */
export function lineLocation(text: string, start: number, end: number): CitationLocation {
  const starts = lineStarts(text);
  const from = lineAt(starts, start);
  return { kind: 'lines', from, to: Math.max(from, lineAt(starts, Math.max(start, end - 1))) };
}

/** XML larger than this gets lines only (finding a path reads the text up to the citation). */
const XML_PATH_MAX = 4 << 20;

const isNameEnd = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '/' || c === '>';

/**
 * The element `offset` is in, as a path from the root: `/rss/channel/item[2]/title`. A step gets
 * its place among same-named siblings (`[2]`) from the second on. A scan of the text up to the
 * offset, without regular expressions: comments, CDATA, processing instructions and declarations
 * are skipped, and the text need not be well-formed.
 */
export function xmlPath(text: string, offset: number): string | undefined {
  if (text.length > XML_PATH_MAX) return undefined;
  const stack: Array<{ name: string; counts: Map<string, number> }> = [{ name: '', counts: new Map() }];
  const path: string[] = [];
  let i = text.indexOf('<');
  while (i >= 0 && i < offset) {
    const skip = (open: string, close: string) => (text.startsWith(open, i) ? text.indexOf(close, i + open.length) : -2);
    let end = skip('<!--', '-->');
    if (end === -2) end = skip('<![CDATA[', ']]>');
    if (end === -2) end = skip('<?', '?>');
    if (end === -2 && text[i + 1] === '!') end = text.indexOf('>', i);
    if (end !== -2) {
      if (end < 0) break;
      i = text.indexOf('<', end + 1);
      continue;
    }
    const close = text.indexOf('>', i);
    if (close < 0) break;
    if (text[i + 1] === '/') {
      // An end tag: back out to its element (unclosed ones inside it are closed with it).
      let n = i + 2;
      while (n < close && !isNameEnd(text[n]!)) n++;
      const name = text.slice(i + 2, n);
      let at = stack.length - 1;
      while (at > 0 && stack[at]!.name !== name) at--;
      if (at > 0 && close < offset) {
        stack.length = at;
        path.length = at - 1;
      }
    } else {
      let n = i + 1;
      while (n < close && !isNameEnd(text[n]!)) n++;
      const name = text.slice(i + 1, n);
      if (name) {
        const parent = stack[stack.length - 1]!;
        const count = (parent.counts.get(name) ?? 0) + 1;
        parent.counts.set(name, count);
        const selfClosing = text[close - 1] === '/';
        // An empty element ends before the offset unless the offset is inside its tag.
        if (!selfClosing || close >= offset) {
          path.push(count > 1 ? `${name}[${count}]` : name);
          stack.push({ name, counts: new Map() });
          if (selfClosing) break;
        }
      }
    }
    i = text.indexOf('<', close + 1);
  }
  return path.length ? `/${path.join('/')}` : undefined;
}
